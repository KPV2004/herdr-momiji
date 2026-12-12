# Project Agents

The sidebar's agent list, grouped by the git project each agent works in instead of by space. A repo and its worktrees are one project. Each header sums up its agents ("1 needs you · 2 working"), the + starts a new agent right there, and a small line under every agent says what it's doing now.

![Project Agents](preview.png)

## What you see

- **Heading row** (30px): "Projects", then `N · M agents` in `dim`. When agents wait on you, "N need you" in `blocked`. On the right, a `+ Role` button.
- **Project headers** (28px):
  - chevron, a folder icon (a robot icon for OpenBot agents), the project name, then the summary in each status's color, and a `+`;
  - a project with an agent that needs you has its name in `blocked`;
  - the tooltip gives the full path.
- **Agent rows** (30px, or 44px with a task line):
  - the program icon and the agent's name: pane name, else tab name, else its title;
  - a `· branch` when the project has agents on several branches;
  - the age since its status changed;
  - the status mark: spinner for working, a `blocked` "Needs you" pill, a `done` dot, an `idle` ring;
  - the task line in 11px `dim`, or `blocked` for its question while it waits;
  - rows that need you are tinted `blocked` at 12%; the focused agent is `selected`.
- **+ row**: buttons for each agent CLI found (Claude Code, Codex, Antigravity, OpenCode, Gemini), the presets in `programs.json`, and herdr-core templates.
- **Rail** (sidebar under 160px): one icon and status mark per agent, projects split by a 1px line.

## How it behaves

- **Order**: projects with an agent that needs you first, then done, working, idle, then the most recent. Inside a project: pinned, then the same status order.
- **Clicks**:
  - a header folds it (kept in localStorage);
  - a row focuses its pane;
  - right-click renames the pane;
  - hover shows a pin button (`terminal.pin`).
- **Task line**: read with `hc read <agent> --lines 60` every 10s while the window shows, idle agents once. It is the last `⏺`/`●` line above the input box, else the last line that isn't chrome (spinners, tips, "esc to interrupt"); a waiting agent's last line ending in `?`.
- **Dock badge** (`setBadge`): the number of agents that need you, only when it changes.
- **⌘⇧N** (`project-agents.new`): finds the focused terminal's project and opens a popup of CLIs, presets and templates. `1`–`9` pick, Enter takes the first.
- **+ Role / "Project Agents: New Role Agent"** in the palette (`project-agents.create`): a dialog that writes a herdr-core template (`~/.config/herdr-core/templates/<id>.md`) and an agent folder (`~/.config/herdr-core/agents/<id>/`: config, persona, memory, knowledge).
- **OpenBot**: agents in `~/OpenBot/Agents/agent-<uuid>` show as "OpenBot · <role>". The role is the first `# ` heading of that folder's `AGENTS.md`, up to " – ". Unnamed spaces called `agent-xxxxxxxx` are renamed to that. Without `~/OpenBot` this does nothing.

## Built from

- `mods/project-agents/main.js` in the `agents` block of a personal layout, `{"mod": "project-agents"}`, in place of `sheet-side` `part: agents`.
- Roles from props:
  - none: the list;
  - `{pick, folder, space, name}`: the ⌘⇧N popup;
  - `{create}`: the role dialog.
- **Herdr data**: `agents()`, `panes()` (each agent's `cwd`, `branch`), `spaces()`, `focused()`, `knownAgents()` (presets with `run`).
- **Commands**: `pane.focus`, `pane.rename`, `terminal.pin`, `tab.new {space, folder, argv | name, task}`, `space.rename`.
- **Also**: `setAgentOrder` (⌘] / ⌘[ follow the drawn order), `setBadge`, `nextCommand`.
- **Programs**: `git rev-parse --show-toplevel --git-common-dir` per new folder (cached); `zsh -lc whence -p` once, to find the CLIs; `hc read`, `hc templates --json`; `sh` + `grep` for OpenBot roles.
- **Art**: Herdr's `mods/workspace-chrome` icons, `icons/<program>.svg`, and `openbot.svg`.
- **Key**: `keys.json`, ⌘⇧N.

## Watch out

- `hc read` only sees the visible screen while an agent works, which is enough for the task line.
- `flex_shrink` needs a number in this engine. Use `flex_shrink_1()`.
- `focus()` can't run during render. The popup focuses itself from a 30ms timer.
- A template's `command` is split on spaces. For `agy`, its body goes as `-i <body>`; otherwise it goes as the tab's `task`.
- The role dialog only offers plain CLIs, not presets: a template's `command` must be a command name.

## Done when

- `herdr-app check mods/project-agents` passes, and agents in the same repo but different spaces appear under one header.
- A worktree's agent sits under its main repo's name.
- A waiting agent puts its project first, tints its row, shows its question, and sets the Dock badge to 1.
- ⌘⇧N in a repo's terminal opens the popup titled with that repo, and `1` starts the first CLI there in a new tab.
- `+ Role` creates the template and the agent folder, and the template then appears in the + row.
