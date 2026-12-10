---
name: review-docs
description: Post documents for the user to read (a spec diff, an implementation plan, any changed file) as chat links that open each file's diff in bb's side panel, readable while the workspace's machine is suspended. Use whenever your reply points the user to changed files, such as the spec and plan in your first reply on a task.
---

# Review docs

`bb review-docs pin` saves the current diff of changed files on the bb server
and prints one link directive per file. Each directive, pasted on its own line
in your reply, renders as a link; clicking it opens that file's diff in bb's
diff viewer in the side panel. The saved copy is served by the bb server, so
the link works after the turn ends and while the workspace's machine is
suspended.

```sh
bb review-docs pin <path>... [--thread <id>] [--json]   # prints ::review-doc{...} lines
bb review-docs show <rd_id> [--json]                    # prints a pinned diff
```

- Paths are relative to the current directory or absolute, inside the
  thread's workspace. Each must differ from the branch's merge base
  (committed or not); unchanged and binary files fail.
- A pin is a snapshot. After you change a pinned file, pin it again and post
  the new links; old links keep showing the old version.

## Procedure

1. Commit the files (the repository's rules may require it), then pin them:
   `bb review-docs pin features/x.feature.yaml docs/plans/2026-12-10-x.md`.
2. Paste each printed `::review-doc{id="…" path="…"}` line, unchanged, on its
   own line in your reply, next to one sentence saying what the file is and
   what to look at. Never wrap the directives in code fences or backticks;
   they render as plain text there.
3. Keep the reply short. Do not restate the documents in a summary page; the
   links are how the user reads them.
