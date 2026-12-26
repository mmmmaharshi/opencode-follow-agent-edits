# OpenCode Follow Agent Edits

An OpenCode Desktop plugin that follows the agent's file edits live in the session side panel.

## Features

- **Per-session toggle** with a composer pill:
  - Off: **Follow Agent**
  - On: **Following Agent** (accent tone + bullseye icon)
  - Tooltip and the **Toggle follow agent edits** command show the action for the current session.
- **Live file diffs** in the **Follow** side-panel tab:
  - Shows the edited file path, `+N -M` totals, and `Line N` / line range in the header.
  - Token-level code changes animate with host presence transitions (`slide-*`, `spring:0.3:0`).
  - Added rows slide in; removed rows slide out; modified rows morph tokens and layout.
  - Switching files uses the host's slide transition (`slide-left` / `slide-right` on `spring:0.3:0`).
  - Uses `ui.virtualList` with `scrollToIndex` to scroll to the changed row.
  - Lightweight syntax coloring for keywords, strings, numbers, comments, and function/type names.
- **Edit sources**:
  - `edit` tool: parses the tool's unified diff patch.
  - `write` tool and shell writes: diffs against the previous file content (snapshotted before the tool runs, or the last text seen).
  - Shell writes detected: `>`, `>>`, heredocs, `tee`, `sed -i`, `cp`/`mv` destinations, Python `open(..., "w")` and `Path.write_text`.
  - Shell deletions: `rm` shows a deletion diff (or "File deleted.").
- **Scope**: follows edits in the routed session and its subagent sessions.
- **Fully off when toggled off**: closes the Follow panel and disables all event handling, file reads, and diff updates for that session.

## Install

Official package plugin:

```sh
opencode plugin add github:mmmmaharshi/opencode-follow-agent-edits
```

Manual install: copy the `gui/` folder into `~/.config/opencode/plugins/opencode-follow-agent-edits/`, then enable the plugin when OpenCode Desktop asks.

Requires OpenCode Desktop supporting plugin contract `1.22` (OpenCode 2.6.x).

## Usage

1. Click the **Follow Agent** pill above the composer for the session you want to follow, or run **Toggle follow agent edits** from the command palette.
2. The **Follow** panel opens in the side region.
3. Edit files through the agent; the panel updates the diff live.
4. Click **Following Agent** to stop and close the panel.

## Permissions

- `plugin.toml` declares the `process` capability.
- The plugin runs `head -c 4194304 -- <path>` to read target files (including files outside the workspace, such as `/tmp`) for diffing.
- No network access, no workspace writes, no terminal control.

## Limits

- File reads are capped at 4 MB; larger files are truncated.
- Shell write detection is pattern-based. Writes from arbitrary compilers/scripts not matching the patterns above are not detected.
- Syntax coloring is heuristic, not a full parser; block comments are only tracked within a line.
- Scroll-to-edit uses native `scrollToIndex`; re-editing the same row after manually scrolling away may not scroll back if the index value is unchanged.
- First-touch baseline snapshots are best-effort reads started when `session.tool.called` fires; a race can still fall back to an empty diff base.
- No automated tests; built-in desktop plugins are verified by running the app.

## Layout

```text
gui/
├── plugin.toml       # manifest: id, name, contract, process capability, session store
├── init.js           # window half: pill, command, panel, watchers, diff/layout rendering
├── locales/en.json   # UI strings
└── icons/bullseye.svg
```
