import { useState } from "react";
import {
  definePluginApp,
  experimental_Diff as Diff,
  experimental_Icon as Icon,
  experimental_useAppPanel as useAppPanel,
  experimental_useRpcQuery as useRpcQuery,
  type ExperimentalThreadTabProps,
  type JsonValue,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import {
  REVIEW_DOC_ID,
  basename,
  reviewDocsContract,
  type ReviewDocSummary,
} from "./shared";

const TAB = {
  id: "review-doc",
  context: { kind: "thread" },
  availability: "action",
} as const;

function pinnedTime(pinnedAt: number): string {
  return new Date(pinnedAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function LineCounts({ doc }: { doc: ReviewDocSummary }) {
  return (
    <span className="shrink-0 font-mono text-xs">
      <span className="text-success">+{doc.additions}</span>{" "}
      <span className="text-destructive">−{doc.deletions}</span>
    </span>
  );
}

export function ReviewDocLink({ attributes }: PluginMessageDirectiveProps) {
  const panel = useAppPanel();
  const id = attributes.id ?? "";
  const valid = REVIEW_DOC_ID.test(id);
  const { data, error } = useRpcQuery({
    contract: reviewDocsContract,
    method: "summary",
    input: { id },
    enabled: valid,
  });
  const path = data?.path ?? attributes.path ?? id;
  if (!valid || data === null) {
    return (
      <p className="my-1 text-xs text-destructive">
        Review document {path} is not saved on this bb server.
      </p>
    );
  }
  return (
    <button
      type="button"
      className="my-1 flex w-full max-w-xl items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 py-2 text-left text-sm hover:bg-state-hover"
      title={`Open the diff of ${path}`}
      onClick={() => {
        panel.openTab({ tab: TAB, params: { id }, title: basename(path) });
      }}
    >
      <Icon name="FileDiff" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
        {path}
      </span>
      {data === undefined ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          {error === null ? "…" : "unavailable"}
        </span>
      ) : (
        <LineCounts doc={data} />
      )}
    </button>
  );
}

function docId(params: JsonValue | null): string | null {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return null;
  }
  const id = params.id;
  return typeof id === "string" && REVIEW_DOC_ID.test(id) ? id : null;
}

export function ReviewDocTab({
  params,
}: ExperimentalThreadTabProps & { params: JsonValue | null }) {
  const id = docId(params);
  const [view, setView] = useState<"unified" | "split">("unified");
  const { data, isLoading, error } = useRpcQuery({
    contract: reviewDocsContract,
    method: "doc",
    input: { id: id ?? "" },
    enabled: id !== null,
  });
  if (id === null) {
    return <p className="p-4 text-xs text-destructive">No review document.</p>;
  }
  if (isLoading) {
    return <p className="p-4 text-xs text-muted-foreground">Loading…</p>;
  }
  if (data === undefined) {
    return (
      <p className="p-4 text-xs text-destructive">
        {error?.message ?? "Could not read the review document."}
      </p>
    );
  }
  if (data === null) {
    return (
      <p className="p-4 text-xs text-destructive">
        This review document is not saved on this bb server.
      </p>
    );
  }
  const fullFileContents =
    data.oldContent !== null && data.newContent !== null
      ? { old: data.oldContent, new: data.newContent }
      : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-4">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
          {data.previousPath === null
            ? data.path
            : `${data.previousPath} → ${data.path}`}
        </span>
        <LineCounts doc={data} />
        <button
          type="button"
          className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-state-hover"
          onClick={() => setView(view === "unified" ? "split" : "unified")}
        >
          {view === "unified" ? "Split" : "Unified"}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Against {data.base} ({data.baseRef.slice(0, 8)}), saved{" "}
        {pinnedTime(data.pinnedAt)}.
      </p>
      <div className="shrink-0 overflow-clip rounded-lg border border-border bg-background">
        <Diff
          patch={data.patch}
          path={data.path}
          view={view}
          overflow="wrap"
          experimental_fullFileContents={fullFileContents}
        />
      </div>
      {data.patchTruncated ? (
        <p className="text-xs text-muted-foreground">The diff was truncated.</p>
      ) : null}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.messageDirective({ id: "review-doc", component: ReviewDocLink });
  app.slots.experimental_tab({
    ...TAB,
    title: "Review doc",
    icon: "FileDiff",
    layout: "flush",
    component: ReviewDocTab,
  });
});
