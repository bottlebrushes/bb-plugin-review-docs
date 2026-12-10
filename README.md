# bb-plugin-review-docs

Chat links to the documents a human must review (a spec diff, a plan), each
opening the file's diff in bb's diff viewer, readable while the workspace's
machine is suspended.

- `server.ts` — `bb review-docs pin <path>...` reads each changed file's patch
  against the merge base and both file sides through the bundled Git plugin
  (`bb--git`) and stores them in the plugin's SQLite database on the bb
  server. It prints one `::review-doc{id="rd_…" path="…"}` directive per
  file. RPC `summary` and `doc` serve the stored copies. Pins are kept until
  the plugin's data is removed.
- `app.tsx` — the `review-doc` message directive draws a link row (path,
  `+/−` counts); clicking it opens a **Review doc** side-panel tab drawing the
  stored patch with `experimental_Diff`, with context expansion from the
  stored file sides.
- `skills/review-docs/SKILL.md` — tells agents when and how to pin and post.

```sh
npm install
npx tsc -p .
bb plugin install .
```
