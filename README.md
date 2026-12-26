# OpenCode Follow Agent Edits

An OpenCode Desktop plugin that follows the agent's file edits live in the session side panel, using the host's native diff engine and `ui.diffView`.

## Features

- **Per-session toggle** with a composer pill:
  - Off: **Follow Agent**
  - On: **Following Agent** (accent tone + bullseye icon)
  - Tooltip and the **Toggle follow agent edits** command show the action for the current session.
- **Live diffs** in the **Follow** side-panel tab:
  - Native hunk layout, syntax highlighting, intraline diffs, file headers, and `+N -M` totals.
  - Built from the `files` metadata that file tools return with each result.
  - For file tools whose result has no patch (such as `write` in some hosts), snapshots the file before the tool runs and diffs before/after text.
  - For shell commands, the server plugin snapshots likely written paths from the command text (redirections, `tee`, `sed -i`, `cp`/`mv`/`rm`, `open`/`Path` calls, quoted paths in heredoc scripts) before the command runs, then attaches the changed file patches to the shell result as `metadata.files`.
  - For other changes inside the workspace, the GUI falls back to comparing the session's turn snapshot diff before and after the command.
  - Shows every file a multi-file tool call changed, starting at the first changed hunk.
- **Scope**: follows edits in the routed session and its subagent sessions.
- **Fully off when toggled off**: closes the Follow panel and releases its diff documents.

## Install

Official package plugin:

```sh
opencode plugin add github:mmmmaharshi/opencode-follow-agent-edits
```

Manual install: copy the `gui/` folder into `~/.config/opencode/plugins/opencode-follow-agent-edits/`, then enable the plugin when OpenCode Desktop asks.

Requires OpenCode Desktop supporting plugin contract `1.22` (OpenCode 2.6.x).

## Usage

1. Click the **Follow Agent** pill above the composer for the session you want to follow, or run **Toggle follow agent edits** from the command palette.
2. Edit files through the agent; the **Follow** panel updates the native diff live.
3. Click **Following Agent** to stop and close the panel.

## Permissions

- No process spawning, network access, workspace writes, or terminal control.
- The server plugin reads candidate shell-command paths inside the workspace with `node:fs` before and after the command to build patches.
- The GUI builds diff documents in memory from tool result metadata, or from before/after file text read with `Workspace.ReadFileAsync` (confined to the workspace).

## Limits

- Shell path detection is best-effort from the command text; it covers common write/delete forms and literal paths in heredoc scripts, including ignored files. Writes through paths computed at runtime fall back to Git turn snapshots, so non-Git workspaces can miss them.
- Shell edits are captured when the shell call settles. Background commands that keep running after the call returns are not followed.
- Follows file tools that take a `path` with `content`, `oldString`, or `newString`. Snapshot reads are workspace-confined; files outside the workspace need tool result metadata to show.
- Uses `Diff.FromPatch` and `Diff.FromFiles`, so host limits apply: 2 MiB per patch, 512 KiB and 10,000 lines per file for `FromFiles`, and 64 files per document. Oversized diffs are skipped.
- No automated tests; built-in desktop plugins are verified by running the app.

## Layout

```text
server.js             # server half: shell path snapshots and metadata.files patches
shell-diff.js         # shell path extraction and unified-diff helpers
gui/
├── plugin.toml       # manifest: id, name, contract, session store
├── init.js           # window half: pill, command, panel, tool-result watcher
├── locales/en.json   # UI strings
└── icons/bullseye.svg
```
