// Review Docs: pin a thread's review documents (spec diff, plan) on the bb
// server and serve them to the chat links and the side-panel diff tab, so they
// stay readable while the workspace's machine is suspended.
import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import type { BbPluginApi, JsonValue } from "@get-bb/plugin-sdk";
import { PluginCliError, cliCommand, defineCli } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  REVIEW_DOC_ID,
  reviewDocSchema,
  reviewDocSummarySchema,
  reviewDocsContract,
  type ReviewDoc,
  type ReviewDocSummary,
} from "./shared";

const GIT_PLUGIN_ID = "bb--git";
const MAX_PATHS_PER_PIN = 20;

const MIGRATIONS = [
  `CREATE TABLE review_docs (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    path TEXT NOT NULL,
    previous_path TEXT,
    change_kind TEXT NOT NULL,
    additions INTEGER NOT NULL,
    deletions INTEGER NOT NULL,
    base TEXT NOT NULL,
    base_ref TEXT NOT NULL,
    patch TEXT NOT NULL,
    patch_truncated INTEGER NOT NULL,
    old_content TEXT,
    new_content TEXT,
    pinned_at INTEGER NOT NULL
  )`,
];

const gitStatusRowsSchema = z.record(
  z.string(),
  z.object({
    outcome: z.string(),
    workspace: z
      .object({
        mergeBase: z
          .object({ mergeBaseBranch: z.string(), baseRef: z.string() })
          .nullable()
          .optional(),
      })
      .optional(),
  }),
);

const gitFileSchema = z.object({
  path: z.string(),
  previousPath: z.string().nullable(),
  changeKind: z.string(),
  additions: z.number(),
  deletions: z.number(),
  binary: z.boolean(),
  revision: z.string(),
});
type GitFile = z.infer<typeof gitFileSchema>;

const gitPatchEntrySchema = z.object({
  path: z.string(),
  patch: z.string(),
  truncated: z.boolean(),
});

const gitFilesResultSchema = z.union([
  z.object({
    outcome: z.literal("available"),
    files: z.array(gitFileSchema),
    initialPatches: z.array(gitPatchEntrySchema),
  }),
  z.object({ outcome: z.enum(["not_applicable", "unavailable"]) }),
]);

const gitPatchRowsSchema = z.record(
  z.string(),
  z.union([
    z.object({ outcome: z.literal("available"), patch: gitPatchEntrySchema }),
    z.object({ outcome: z.enum(["not_applicable", "unavailable"]) }),
  ]),
);

const gitFileSideSchema = z.union([
  z.object({
    outcome: z.literal("available"),
    file: z.object({ content: z.string(), contentEncoding: z.string() }),
  }),
  z.object({ outcome: z.literal("unavailable") }),
]);

const rowSchema = z.object({
  id: z.string(),
  thread_id: z.string(),
  path: z.string(),
  previous_path: z.string().nullable(),
  change_kind: z.string(),
  additions: z.number(),
  deletions: z.number(),
  base: z.string(),
  base_ref: z.string(),
  patch: z.string(),
  patch_truncated: z.number(),
  old_content: z.string().nullable(),
  new_content: z.string().nullable(),
  pinned_at: z.number(),
});
type Row = z.infer<typeof rowSchema>;

function summaryOf(row: Row): ReviewDocSummary {
  return reviewDocSummarySchema.parse({
    id: row.id,
    threadId: row.thread_id,
    path: row.path,
    previousPath: row.previous_path,
    changeKind: row.change_kind,
    additions: row.additions,
    deletions: row.deletions,
    base: row.base,
    baseRef: row.base_ref,
    pinnedAt: row.pinned_at,
  });
}

function docOf(row: Row): ReviewDoc {
  const oldPath = row.previous_path ?? row.path;
  return reviewDocSchema.parse({
    ...summaryOf(row),
    patch: row.patch,
    patchTruncated: row.patch_truncated === 1,
    oldContent:
      row.old_content === null ? null : { path: oldPath, content: row.old_content },
    newContent:
      row.new_content === null ? null : { path: row.path, content: row.new_content },
  });
}

function inside(root: string, path: string): string | null {
  const relative = posix.relative(root, path);
  return relative === ".." || relative.startsWith("../") || posix.isAbsolute(relative)
    ? null
    : relative;
}

/**
 * Turn a CLI path argument into a path relative to the workspace root. A
 * relative argument resolves against the invoking directory when that lies in
 * the workspace, else against the workspace root (e.g. `--thread` from
 * another thread).
 */
export function workspaceRelative(
  argument: string,
  workspaceRoot: string,
  cwd: string | undefined,
): string | null {
  const base =
    cwd !== undefined && inside(workspaceRoot, cwd) !== null ? cwd : workspaceRoot;
  const relative = inside(workspaceRoot, posix.resolve(base, argument));
  return relative === null || relative === "" ? null : relative;
}

function directive(doc: ReviewDocSummary): string {
  return `::review-doc{id="${doc.id}" path="${doc.path.replaceAll('"', "")}"}`;
}

export default function plugin(bb: BbPluginApi): void {
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);

  const insert = db.prepare(
    `INSERT INTO review_docs
       (id, thread_id, environment_id, path, previous_path, change_kind,
        additions, deletions, base, base_ref, patch, patch_truncated,
        old_content, new_content, pinned_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const select = db.prepare("SELECT * FROM review_docs WHERE id = ?");

  function read(id: string): Row | null {
    const row = select.get(id);
    return row === undefined ? null : rowSchema.parse(row);
  }

  function callGit<T>(method: string, input: JsonValue, outputSchema: z.ZodType<T>) {
    return bb.sdk.plugins.callRpc({
      pluginId: GIT_PLUGIN_ID,
      method,
      input,
      outputSchema,
    });
  }

  async function fileSide(
    environmentId: string,
    baseRef: string,
    path: string,
    side: "old" | "new",
  ): Promise<string | null> {
    const result = await callGit(
      "fileSide",
      { environmentId, query: { target: "all", mergeBaseRef: baseRef, path, side } },
      gitFileSideSchema,
    );
    if (result.outcome !== "available") return null;
    return result.file.contentEncoding === "utf8" ? result.file.content : null;
  }

  async function pin(
    threadId: string,
    paths: string[],
    cwd: string | undefined,
  ): Promise<ReviewDocSummary[]> {
    const thread = await bb.sdk.threads.get({ threadId });
    if (thread.environmentId === null) {
      throw new PluginCliError("This thread has no environment.", {
        code: "no_environment",
      });
    }
    const environmentId = thread.environmentId;
    const environment = await bb.sdk.environments.get({ environmentId });
    const workspaceRoot = environment.path;
    if (!environment.isGitRepo || workspaceRoot === null) {
      throw new PluginCliError("The thread's workspace is not a git repository.", {
        code: "not_git",
      });
    }
    const statusRows = await callGit(
      "status",
      { keys: [environmentId] },
      gitStatusRowsSchema,
    );
    const mergeBase = statusRows[environmentId]?.workspace?.mergeBase;
    if (mergeBase === undefined || mergeBase === null) {
      throw new PluginCliError(
        "Git status is unavailable or the branch has no merge base.",
        { code: "git_unavailable", hint: "Is the workspace's machine connected?" },
      );
    }
    const target = { type: "all", mergeBaseBranch: mergeBase.mergeBaseBranch };
    const filesResult = await callGit(
      "files",
      { environmentId, target, ignoreWhitespace: false },
      gitFilesResultSchema,
    );
    if (filesResult.outcome !== "available") {
      throw new PluginCliError("The workspace's changed files are unavailable.", {
        code: "git_unavailable",
      });
    }
    const byPath = new Map(filesResult.files.map((file) => [file.path, file]));
    const wanted: GitFile[] = [];
    for (const argument of paths) {
      const relative = workspaceRelative(argument, workspaceRoot, cwd);
      const file = relative === null ? undefined : byPath.get(relative);
      if (file === undefined) {
        throw new PluginCliError(
          `${argument} has no changes against ${mergeBase.mergeBaseBranch}.`,
          {
            code: "not_changed",
            hint: "Pin files this branch adds or changes; commit or save them first.",
          },
        );
      }
      if (file.binary) {
        throw new PluginCliError(`${file.path} is binary.`, { code: "binary" });
      }
      wanted.push(file);
    }
    const inline = new Map(
      filesResult.initialPatches.map((patch) => [patch.path, patch]),
    );
    const missing = wanted.filter((file) => !inline.has(file.path));
    if (missing.length > 0) {
      const keys = missing.map((file) =>
        JSON.stringify([environmentId, target, false, file.path, file.revision]),
      );
      const rows = await callGit("patches", { keys }, gitPatchRowsSchema);
      for (const key of keys) {
        const row = rows[key];
        if (row?.outcome === "available") inline.set(row.patch.path, row.patch);
      }
    }
    const pinnedAt = Date.now();
    const rows: Row[] = [];
    for (const file of wanted) {
      const patch = inline.get(file.path);
      if (patch === undefined) {
        throw new PluginCliError(`Could not read the diff of ${file.path}.`, {
          code: "patch_unavailable",
        });
      }
      const [oldContent, newContent] = await Promise.all([
        file.changeKind === "added"
          ? Promise.resolve("")
          : fileSide(environmentId, mergeBase.baseRef, file.previousPath ?? file.path, "old"),
        file.changeKind === "deleted"
          ? Promise.resolve("")
          : fileSide(environmentId, mergeBase.baseRef, file.path, "new"),
      ]);
      rows.push({
        id: `rd_${randomBytes(12).toString("base64url")}`,
        thread_id: threadId,
        path: file.path,
        previous_path: file.previousPath,
        change_kind: file.changeKind,
        additions: file.additions,
        deletions: file.deletions,
        base: mergeBase.mergeBaseBranch,
        base_ref: mergeBase.baseRef,
        patch: patch.patch,
        patch_truncated: patch.truncated ? 1 : 0,
        // Both sides or neither: the diff viewer expands context only with both.
        old_content: oldContent === null || newContent === null ? null : oldContent,
        new_content: oldContent === null || newContent === null ? null : newContent,
        pinned_at: pinnedAt,
      });
    }
    db.transaction(() => {
      for (const row of rows) {
        insert.run(
          row.id,
          row.thread_id,
          environmentId,
          row.path,
          row.previous_path,
          row.change_kind,
          row.additions,
          row.deletions,
          row.base,
          row.base_ref,
          row.patch,
          row.patch_truncated,
          row.old_content,
          row.new_content,
          row.pinned_at,
        );
      }
    })();
    return rows.map(summaryOf);
  }

  bb.rpc.register(
    reviewDocsContract,
    {
      summary: ({ id }) => {
        const row = read(id);
        return row === null ? null : summaryOf(row);
      },
      doc: ({ id }) => {
        const row = read(id);
        return row === null ? null : docOf(row);
      },
    },
    {
      experimental_discoverable: true,
      experimental_description:
        "Review documents (spec diffs, plans) pinned on the bb server for chat links.",
    },
  );

  bb.cli.register(
    defineCli({
      name: "review-docs",
      summary:
        "Pin review documents (spec, plan) on the bb server and print chat links that open their diffs, also while the machine is suspended",
      commands: {
        pin: cliCommand({
          summary:
            "Save the current diff of changed files against the merge base and print one ::review-doc link per file",
          positionals: [
            {
              name: "paths",
              description: `Changed files, relative to the current directory or absolute (at most ${MAX_PATHS_PER_PIN})`,
              required: true,
              variadic: true,
            },
          ],
          options: {
            thread: {
              type: "string",
              description: "Thread whose workspace holds the files (default: this thread)",
            },
            json: { type: "boolean", description: "Print the pinned documents as JSON" },
          },
          async run(input, ctx) {
            const threadId = input.options.thread ?? ctx.threadId;
            if (threadId === undefined) {
              throw new PluginCliError("No thread to pin from.", {
                code: "no_thread",
                hint: "Run inside a bb thread or pass --thread <thread-id>.",
              });
            }
            const paths = input.positionals.paths;
            if (paths.length > MAX_PATHS_PER_PIN) {
              throw new PluginCliError(`Pin at most ${MAX_PATHS_PER_PIN} files at once.`, {
                code: "too_many_paths",
              });
            }
            const docs = await pin(threadId, paths, ctx.cwd);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? `${JSON.stringify(docs, null, 2)}\n`
                : `${docs.map(directive).join("\n")}\n`,
            };
          },
        }),
        show: cliCommand({
          summary: "Print a pinned document's saved patch",
          positionals: [
            { name: "id", description: "Review document id (rd_…)", required: true },
          ],
          options: {
            json: { type: "boolean", description: "Print the document as JSON" },
          },
          async run(input) {
            const id = input.positionals.id;
            const row = REVIEW_DOC_ID.test(id) ? read(id) : null;
            if (row === null) {
              throw new PluginCliError(`No review document ${id}.`, {
                code: "not_found",
              });
            }
            const doc = docOf(row);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? `${JSON.stringify(doc, null, 2)}\n`
                : `${doc.patch}${doc.patch.endsWith("\n") ? "" : "\n"}`,
            };
          },
        }),
      },
    }),
  );
}
