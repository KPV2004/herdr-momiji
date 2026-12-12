// Claude Code statusline: shows the model, folder and plan limits, and saves the limits for Herdr.
//
// Claude Code sends `rate_limits` (five_hour, seven_day: used_percentage, resets_at in seconds)
// to the statusline command, for subscribers, after a session's first reply. They're written to
// ~/.claude/statusline/.usage-cache.json, the file Herdr's agent-usage and ai-usage mods read:
// { fiveHour, fiveHourResets, sevenDay, sevenDayResets } (percent used; resets in ms).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

let input = {};
try { input = JSON.parse(readFileSync(0, "utf8")); } catch {}
const { five_hour: five, seven_day: week } = input.rate_limits ?? {};

// Per terminal, for Herdr's pane header: this session's cost and tokens, keyed by HC_TERMINAL_ID.
try {
  const term = process.env.HC_TERMINAL_ID;
  if (term && /^[\w.-]+$/.test(term)) {
    const dir = join(homedir(), ".claude", "statusline", "sessions");
    mkdirSync(dir, { recursive: true });
    const ctx = input.context_window ?? {};
    const row = {
      at: Date.now(), session: input.session_id ?? null, model: input.model?.display_name ?? null,
      cost: input.cost?.total_cost_usd ?? null,
      input: ctx.total_input_tokens ?? null, output: ctx.total_output_tokens ?? null,
      context: ctx.current_usage ? (ctx.current_usage.input_tokens ?? 0) + (ctx.current_usage.cache_read_input_tokens ?? 0) + (ctx.current_usage.cache_creation_input_tokens ?? 0) : null,
      contextSize: ctx.context_window_size ?? null,
    };
    const f = join(dir, `${term}.json`);
    writeFileSync(`${f}.${process.pid}`, JSON.stringify(row));
    renameSync(`${f}.${process.pid}`, f);
  }
} catch {}

if (five || week) {
  const dir = join(homedir(), ".claude", "statusline");
  const file = join(dir, ".usage-cache.json");
  const reading = {};
  if (week) Object.assign(reading, { sevenDay: Math.round(week.used_percentage), sevenDayResets: week.resets_at * 1000 });
  if (five) Object.assign(reading, { fiveHour: Math.round(five.used_percentage), fiveHourResets: five.resets_at * 1000 });
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify(reading));
    renameSync(`${file}.${process.pid}`, file);
  } catch {}
}

// The line itself: model · folder · 5h N% · week N%, colored by how much is used.
const color = (pct) => (pct >= 80 ? 31 : pct >= 50 ? 33 : 32);
const limit = (label, l) => (l ? `\x1b[${color(l.used_percentage)}m${label} ${Math.round(l.used_percentage)}%\x1b[0m` : null);
const parts = [
  input.model?.display_name ? `\x1b[2m${input.model.display_name}\x1b[0m` : null,
  input.workspace?.current_dir ? basename(input.workspace.current_dir) : null,
  limit("5h", five),
  limit("week", week),
].filter(Boolean);
console.log(parts.join(" · "));
