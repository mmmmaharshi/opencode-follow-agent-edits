# OpenCode Follow Agent Edits

A standalone OpenCode Desktop plugin that follows the agent's edits in the session side panel.

## Features

- Opens edited files in the Follow panel with animated diff rows (token-level Magic Move, syntax colors, native slide/spring transitions).
- Works with `edit` and `write` tools, plus common shell writes (`>`, heredocs, `tee`, `sed -i`, `cp`/`mv`, Python writes) and `rm` deletions.
- Per-session toggle: **Agent Follow** pill (bullseye icon) above the composer, plus the "Toggle follow agent edits" command.
- Turns off completely when toggled off (closes panel, stops file reads and watching).

## Install

Install as a package plugin with the OpenCode CLI:

```sh
opencode plugin add github:mmmmaharshi/opencode-follow-agent-edits
```

Or copy the `gui/` folder into `~/.config/opencode/plugins/opencode-follow-agent-edits/` and enable it when OpenCode Desktop asks.
