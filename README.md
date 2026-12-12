# herdr-momiji

A Herdr layout and five mods. Each folder can be added on its own: ask Herdr's agent to "add this mod: <folder URL>", or copy `mods/<name>/` into `~/.config/herdr-app/mods/` and merge its `keys.json`. Each `RECIPE.md` says what it does and how it is built.

| Folder | What it is |
|---|---|
| [`momiji/`](momiji) | **Layout.** Your wallpaper behind see-through terminals, sidebar and panels; japan-dark / japan-light themes; Focus mode. Includes the five mods below. |
| [`project-agents/`](project-agents) | Agents grouped by git project, with a live "what it's doing" line, a Dock badge for agents that need you, ⌘⇧N for a new agent in this project, and role agents. |
| [`ai-usage/`](ai-usage) | Claude Code, Antigravity and OpenCode usage in one sidebar card, with Agent-Usage-style dashboards. |
| [`appearance/`](appearance) | One popup for wallpaper, frosted glass, themes, font, sounds and transparency (⌘⇧A), and Focus mode (⌘⇧F). |
| [`momiji-pane/`](momiji-pane) | Pane headers with the branch and the agent's cost, tokens and context. |
| [`momiji-toast/`](momiji-toast) | Notifications in the momiji look, also sent to macOS Notification Center while Herdr is in the background. |

Built for Herdr 0.1.21 on macOS. These mods run programs (`git`, `hc`, `sqlite3`, `osascript`, the AI CLIs) and read the AI tools' local history; none of them uses the network except `agy usage`, which asks Google for your quota.
