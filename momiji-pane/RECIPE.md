# Momiji Pane

Herdr's pane header, plus a git branch chip and what the agent in the pane has used: a Claude Code session's cost, tokens and context, an OpenCode session's tokens and cost, or an Antigravity conversation's steps.

![Momiji Pane](preview.png)

## What you see

- **Left**: the program icon, then its name (pane name, agent or shell name, title), and the Zoomed pill when zoomed, as in Herdr's `sheet-pane`. Then the folder (`~/…`) in `dim`.
- **Right**:
  - a branch chip: 18px, `raised`, with a branch icon and the branch;
  - a usage chip in 11px `muted`, e.g. `$55.20 · 792k tok · ctx 79%`. It turns `blocked` when the context is 80% full or more. The tooltip spells it out;
  - the status: spinner, "Needs you", or a `done` dot.
- **On hover**: split right, split down, zoom and close, in place of the usage chip.

## How it behaves

- It reads every 10s while the window shows, and only for panes running an agent.
- **Claude Code**: `~/.claude/statusline/sessions/<terminal>.json` — `cost` (Claude's API-price total), `input`/`output` tokens, `context`/`contextSize`. The AI Usage statusline (`extras/claude-statusline/limits.mjs`) writes it on every update, keyed by `HC_TERMINAL_ID`, which Herdr sets in every terminal.
- **OpenCode**: the newest top-level `session_v2` whose `directory` is the pane's folder, from `~/.local/share/opencode/opencode.db` (`sqlite3 -readonly`): input + output + reasoning tokens, and cost.
- **Antigravity**: the newest conversation whose `workspace_uris` holds the pane's folder (`conversation_summaries.db`, `?immutable=1`): its step count. It records no tokens.

## Built from

- `mods/momiji-pane/main.js`, as the tab block's pane header: `content.pane.header.content = {"mod": "momiji-pane"}`. Keep the header's `"program_background": true`; the mod keeps sheet-side's ink-on-program-background colors.
- Herdr's `mods/pane` and `mods/workspace-chrome` icons.
- **Herdr APIs**: `panes()` (`app`, `program`, `terminal`, `cwd`, `branch`, `status`), `props().pane`, `readTextFile`, `exec`.

## Watch out

- Remote terminals (`machine/t7`) are skipped for Claude: the statusline file is on their machine.
- An SQL string is built from the pane's folder with `'` doubled. Nothing else from outside goes into it.

## Done when

- `herdr-app check mods/momiji-pane` passes, and a Claude Code pane shows `$… · …k tok · ctx …%` within 10s of a reply.
- A pane in a git repo shows the branch chip.
- Hovering swaps the chip for the four buttons.
