An agent that wrote a spec or a plan can post it as a link in its reply. Click the link and the file's diff opens in bb's side panel, read from a copy on the bb server, so it still opens after the agent's machine has gone to sleep.

## What you get

- A link row in chat for each document, with its path and added and removed line counts.
- A **Review doc** side-panel tab that draws the diff in bb's own viewer, with the surrounding lines to expand.
- Snapshots: a link keeps showing the version it was made from. After a change, the agent pins the file again and posts a new link.

## For agents

`bb review-docs pin <path>...` saves the diff of each changed file against the branch's merge base and prints one link line per file. `bb review-docs show <id>` prints a pinned diff. The bundled `review-docs` skill explains when to use them.

## Requirements

- bb 0.49 or later, with the bundled Git plugin enabled.
- Text files that differ from the branch's merge base. Unchanged and binary files can't be pinned.

Copies stay in the plugin's storage on your bb server. No account or outside service is involved.
