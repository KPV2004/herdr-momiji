# AI Usage

Every AI tool's plan usage in one sidebar card: Claude Code's 5-hour and weekly limits, Antigravity's limits per model group, and OpenCode's tokens. Each row opens a dashboard: forecasts, limit bars across their window, a week chart, projects, sessions, models and a year of daily cells.

![AI Usage](preview.png)

## What you see

- **Sidebar card**, sized to its rows (about 34 + 30px per row):
  - an "AI usage" heading with ↻, and "near a limit" in `working` once anything passes 80%;
  - rows of a 14px icon, a 58px name and two thin bars, `5h` and `wk`, with the percent used: `done` under 50%, `blocked` from 50%, `working` from 80%;
  - OpenCode's row reads `today 50k  7d 25.1M` (and `$` when it has a cost);
  - narrower than 160px, it shows "AI" and the highest percent.
- **Antigravity dashboard** (dialog 820px × 93%):
  - a headline with a 4px color bar: "Gemini is heading for 21%." / "Using 2.6% a day. Up to 14.0% a day would last.", or "… runs out Thu 21:30" in `working`;
  - a 14px bar per limit across its window (day or hour labels under it), with the used part, the projection hatched (`pattern_slash`), a 2px even-pace tick, "N points over pace", the percent and the reset;
  - the week as a line from recorded samples, with the even-pace diagonal and a dashed projection;
  - tabs 24 hours / 7 days / 30 days / All: prompts by project, prompts by day (by hour for 24 hours), the biggest conversations by steps;
  - a 53-week heat map of prompts.
- **OpenCode dashboard**: a headline ("25.1M tokens in the last 7 days." / replies, change from the range before, recorded cost), the same tabs, then projects, models, tokens by day, the biggest sessions, and a heat map of tokens.

## How it behaves

- **Card refresh**: reads the Claude file every 30s and the CLIs every 5 minutes while the window shows. ↻ reads now. Each source shows as soon as it's in.
- **Fast start**: the last readings are kept in localStorage, so a reload shows numbers at once, and a dialog opens with the card's data (props `cache`, `at`) and reads again behind it ("updating…", then "updated 2m ago").
- **Clicks**: the Claude row opens `agent-usage` if that mod is installed; the Antigravity rows and the OpenCode row open their dashboards.
- **Forecasts** count at least one day of a week (one hour of 5 hours) as gone, so a fresh window isn't projected from minutes of use.

## Built from

- `mods/ai-usage/main.js` (the card) and `detail.js` (the dashboards, props `{detail: "antigravity" | "opencode", bins, cache, at}`), in a layout block `{"id": "usage-side", "content": {"mod": "ai-usage"}}`. The card resizes `usage-side` with `layout.resize`.
- **Claude Code**: `~/.claude/statusline/.usage-cache.json` (`fiveHour`, `sevenDay` used %, and their resets in ms), written by the statusline in `extras/claude-statusline/limits.mjs`. Enable it in `~/.claude/settings.json`: `"statusLine": {"type": "command", "command": "node ~/.claude/statusline/limits.mjs"}`. Claude Code sends `rate_limits` to statuslines for subscribers, after a session's first reply. The script also writes `sessions/<HC_TERMINAL_ID>.json`, which Momiji Pane reads.
- **Antigravity**:
  - `agy usage --json` (`.command.data.groups[].buckets[]`: `window`, `remaining_fraction`, `reset_time`), about 4s because it asks Google;
  - the card appends a sample per read to `data/ai-usage/agy-samples.json` (15 days), since agy keeps no history;
  - activity from `~/.gemini/antigravity-cli/history.jsonl` (one prompt per line: `timestamp`, `workspace`) and `conversation_summaries.db` (opened `?immutable=1`).
- **OpenCode**: `opencode stats --days N --models --cost --json` for the card. The dashboard reads `~/.local/share/opencode/opencode.db` with `/usr/bin/sqlite3 -readonly -json`: assistant replies in `session_message` (`type='assistant'`, `data.tokens`, `data.cost`, `data.model.id`) and the older `message` table, and sessions in `session_v2` / `session` (`directory`, `COALESCE(title, slug)`).
- **Charts**: `PathBuilder` and `window.paint_path`, as Agent Usage draws.

## Watch out

- This engine has no locale date formatting: weekday names, `HH:MM` and `Mon D` are made by hand.
- Tokens are input + output + reasoning; cache reads are listed apart. Cost is what OpenCode recorded, or Claude's API-price figure.
- Antigravity records no tokens, so its activity counts prompts and steps.
- The week line starts the day the card is installed.
- macOS paths: `/usr/bin/sqlite3`. CLIs are found with a login `zsh`.

## Done when

- `herdr-app check mods/ai-usage` passes, and the card shows Claude, the Antigravity groups and OpenCode after one Claude Code reply.
- The Gemini row opens a headline whose projection is about used ÷ (days gone, at least 1) × 7.
- OpenCode's 7 days total matches `opencode stats --days 7` within a few percent.
- A reload shows the last numbers at once, and a dashboard opens in under a second with "updating…".
