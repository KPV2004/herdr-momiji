// The dashboards the sidebar card opens (props {detail, bins, cache, at}), in Agent Usage's style.
//
// antigravity — plan quota, from `agy usage --json` (handed over by the card, then read again):
//   a forecast line per group ("Gemini is heading for N%"), a bar per limit across its window
//   with an even-pace marker and the projection hatched, the week's samples as a line (the card
//   records one every read in data/ai-usage/agy-samples.json; agy keeps no history), then activity
//   from ~/.gemini/antigravity-cli: prompts by day/project (history.jsonl), biggest conversations
//   by steps (conversation_summaries.db), a year of daily cells.
// opencode — local history, from ~/.local/share/opencode/opencode.db (read-only): tokens by
//   day (or hour for 24 hours), the change from the range before, projects, biggest sessions,
//   models and a year of daily cells. Tokens are input + output + reasoning; cost is what
//   OpenCode recorded.
// Everything is read off the UI thread with `sqlite3 -readonly`; nothing heavy runs in render.
import { div, image, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, home, appHome, theme, props, closeOverlay } from "herdr";

const DAY = 86400000, HOUR = 3600000, WEEK = 7 * DAY;
const RANGES = [[1, "24 hours"], [7, "7 days"], [30, "30 days"], [0, "All"]];
const OC_DB = () => `${home()}/.local/share/opencode/opencode.db`;
const AG_DIR = () => `${home()}/.gemini/antigravity-cli`;
const SAMPLES = () => `${appHome()}/data/ai-usage/agy-samples.json`;
const CHART_W = 760, CHART_H = 150, BAR_H = 14;

const pctColor = (t, used) => (used == null ? t.dim : used >= 80 ? t.working : used >= 50 ? t.blocked : t.done);
const compact = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n ?? 0)));
const money = (n) => (n > 0 ? `$${n.toFixed(n < 1 ? 3 : 2)}` : "$0");
const base = (p) => (p ?? "").replace(/\/+$/, "").split("/").pop() || p || "";
// OpenBot agent folders read "OpenBot · <role>" (the role from each agent's AGENTS.md heading).
const ROLES = new Map();
const ROLES_SCRIPT = 'for d in "$HOME"/OpenBot/Agents/agent-*; do [ -d "$d" ] || continue; '
  + 'h=$(grep -m1 "^# " "$d/AGENTS.md" 2>/dev/null | sed "s/^# *//"); printf "%s\\t%s\\n" "${d##*/agent-}" "$h"; done; true';
async function readRoles() {
  const r = await exec("sh", ["-c", ROLES_SCRIPT], { timeout: 10000 }).catch(() => null);
  for (const line of (r?.stdout ?? "").split("\n").filter(Boolean)) {
    const [id, head] = line.split("\t");
    if (id) ROLES.set(id.slice(0, 8).toLowerCase(), (head ?? "").split(/\s+[–—-]\s+/)[0].trim());
  }
}
function project(dir) {
  if (!dir) return "—";
  if (dir === home()) return "~";
  const m = /\/([^/]+)\/Agents\/agent-([0-9a-f]{8})[0-9a-f-]*\/?$/i.exec(dir);
  return m ? `${m[1]} · ${ROLES.get(m[2].toLowerCase()) || m[2]}` : base(dir);
}
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 10 ? "just now" : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n) => String(n).padStart(2, "0");
const clock = (ms) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const dayName = (ms) => WEEKDAYS[new Date(ms).getDay()];
const monthDay = (ms) => { const d = new Date(ms); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
const dayClock = (ms) => `${dayName(ms)} ${clock(ms)}`;
const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function inWords(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${Math.max(m, 0)}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}
const hatch = (w, h) => PathBuilder.fill().add_polygon([[0, 0], [w, 0], [w, h], [0, h]], true).build();
const paint = (path, bg) => globalThis.window.paint_path(path, bg).absolute().top(0).left(0).size_full();
const STEPS = [0.25, 0.45, 0.65, 0.85, 1];
const fade = (c, a) => (typeof c === "string" && /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0") : c);

// One sqlite query, read-only, as rows.
async function sql(db, query) {
  const r = await exec("/usr/bin/sqlite3", ["-readonly", "-json", db, query], { timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || "sqlite3 failed").split("\n")[0]);
  return r.stdout.trim() ? JSON.parse(r.stdout) : [];
}

// An assistant reply's tokens and cost, from both of OpenCode's message tables.
const OC_REPLIES = (from, to) => `
  SELECT m.time_created AS t, m.session_id AS sid,
    COALESCE(json_extract(m.data,'$.tokens.input'),0)+COALESCE(json_extract(m.data,'$.tokens.output'),0)+COALESCE(json_extract(m.data,'$.tokens.reasoning'),0) AS tok,
    COALESCE(json_extract(m.data,'$.cost'),0) AS cost, COALESCE(json_extract(m.data,'$.model.id'),'?') AS model
  FROM session_message m WHERE m.type='assistant' AND m.time_created>=${from} AND m.time_created<${to}
  UNION ALL
  SELECT m.time_created, m.session_id,
    COALESCE(json_extract(m.data,'$.tokens.input'),0)+COALESCE(json_extract(m.data,'$.tokens.output'),0)+COALESCE(json_extract(m.data,'$.tokens.reasoning'),0),
    COALESCE(json_extract(m.data,'$.cost'),0), COALESCE(json_extract(m.data,'$.modelID'),'?')
  FROM message m WHERE json_extract(m.data,'$.role')='assistant' AND m.time_created>=${from} AND m.time_created<${to}`;
const OC_SESSIONS = `SELECT id, COALESCE(title, slug) AS title, directory FROM session_v2 UNION ALL SELECT id, COALESCE(title, slug), directory FROM session`;

export class Detail {
  init(_given, cx) {
    const p = props() ?? {};
    this.kind = p.detail;
    this.bins = p.bins ?? {};
    this.overlay = p.overlay ?? null;
    this.quota = this.kind === "antigravity" ? p.cache ?? null : null;
    this.readAt = p.at ?? null;
    this.range = 7;
    this.byRange = {};     // range -> activity data
    this.year = null;      // [{d, v}] daily values for the heat map
    this.samples = [];     // antigravity quota samples
    this.error = null;
    this.loading = 0;
    // Roles first: project names are worked out while the history is read.
    cx.spawn(async (cx) => { if (!ROLES.size) await readRoles(); this.load(cx, true); });
  }

  // ---- reading ----

  load(cx, all) {
    const range = this.range;
    const job = async (fn) => { this.loading++; cx.notify(); try { await fn(); this.error = null; } catch (e) { this.error = String(e?.message ?? e); } this.loading--; cx.notify(); };
    cx.spawn(async (cx) => {
      if (this.kind === "antigravity") {
        const tasks = [job(async () => { this.byRange[range] = await this.agActivity(range); })];
        if (all) {
          tasks.push(job(async () => { this.year = await this.agYear(); }));
          tasks.push(job(async () => { this.samples = await this.readSamples(); }));
          tasks.push(job(async () => {
            const r = await exec(this.bins.agy ?? "agy", ["usage", "--json"], { timeout: 45000 });
            const d = JSON.parse(r.stdout).command?.data;
            if (!d?.groups) throw new Error((r.stderr || "agy usage returned nothing").split("\n")[0]);
            this.quota = d; this.readAt = Date.now();
          }));
        }
        await Promise.all(tasks);
      } else {
        const tasks = [job(async () => { this.byRange[range] = await this.ocActivity(range); this.readAt = Date.now(); })];
        if (all) tasks.push(job(async () => { this.year = await this.ocYear(); }));
        await Promise.all(tasks);
      }
    });
  }

  bounds(range) {
    const now = Date.now();
    if (range === 1) return { from: now - DAY, to: now, prevFrom: now - 2 * DAY, hourly: true };
    if (range === 0) return { from: 0, to: now, prevFrom: null, hourly: false };
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const from = start.getTime() - (range - 1) * DAY;
    return { from, to: now, prevFrom: from - range * DAY, hourly: false };
  }

  // Buckets: hours for 24 hours, days otherwise (All: from the first day with use).
  buckets(b, firstUse) {
    const out = [];
    if (b.hourly) { for (let t = Math.floor(b.from / HOUR) * HOUR; t <= b.to; t += HOUR) out.push({ key: t, label: new Date(t).getHours() % 6 === 0 ? `${String(new Date(t).getHours()).padStart(2, "0")}` : "" , v: 0 }); return out; }
    let start = b.from || firstUse || Date.now() - 30 * DAY;
    const s = new Date(start); s.setHours(0, 0, 0, 0);
    const days = Math.max(1, Math.ceil((b.to - s.getTime()) / DAY));
    const step = days > 60 ? 7 : 1; // All: by week
    for (let t = s.getTime(); t <= b.to; t += step * DAY) {
      const d = new Date(t);
      out.push({ key: t, step, label: days <= 8 ? dayName(t) : step === 7 ? (out.length % 4 === 0 ? monthDay(t) : "") : (d.getDate() === 1 || out.length % 7 === 0 ? monthDay(t) : ""), v: 0 });
    }
    return out;
  }
  bucketOf(list, t, hourly) {
    if (hourly) return list.find((x) => t >= x.key && t < x.key + HOUR);
    for (let i = list.length - 1; i >= 0; i--) if (t >= list[i].key) return list[i];
    return null;
  }

  async ocActivity(range) {
    const b = this.bounds(range), db = OC_DB();
    const [rows, prev, sessions] = await Promise.all([
      sql(db, `SELECT t, sid, tok, cost, model FROM (${OC_REPLIES(b.from, b.to)})`),
      b.prevFrom != null ? sql(db, `SELECT SUM(tok) AS tok FROM (${OC_REPLIES(b.prevFrom, b.from)})`) : Promise.resolve([]),
      sql(db, OC_SESSIONS),
    ]);
    const info = new Map(sessions.map((s) => [s.id, s]));
    const list = this.buckets(b, rows.length ? Math.min(...rows.map((r) => r.t)) : null);
    const projects = new Map(), bySession = new Map(), models = new Map();
    let total = 0, cost = 0;
    for (const r of rows) {
      total += r.tok; cost += r.cost;
      const bk = this.bucketOf(list, r.t, b.hourly); if (bk) bk.v += r.tok;
      const s = info.get(r.sid), dir = s?.directory ?? null, name = project(dir);
      const pj = projects.get(name) ?? { name, dir, tok: 0, cost: 0 }; pj.tok += r.tok; pj.cost += r.cost; projects.set(name, pj);
      const ss = bySession.get(r.sid) ?? { title: s?.title || "Untitled session", project: name, tok: 0, cost: 0, last: 0 }; ss.tok += r.tok; ss.cost += r.cost; ss.last = Math.max(ss.last, r.t); bySession.set(r.sid, ss);
      const md = models.get(r.model) ?? { name: r.model, tok: 0, cost: 0, n: 0 }; md.tok += r.tok; md.cost += r.cost; md.n++; models.set(r.model, md);
    }
    const prevTok = prev[0]?.tok ?? null;
    return {
      total, cost, replies: rows.length, buckets: list, hourly: b.hourly,
      change: prevTok ? Math.round(((total - prevTok) / prevTok) * 100) : null,
      projects: [...projects.values()].sort((a, c) => c.tok - a.tok),
      sessions: [...bySession.values()].sort((a, c) => c.tok - a.tok).slice(0, 6),
      models: [...models.values()].sort((a, c) => c.tok - a.tok),
    };
  }

  async ocYear() {
    const from = Date.now() - 371 * DAY;
    const rows = await sql(OC_DB(), `SELECT date(t/1000,'unixepoch','localtime') AS d, SUM(tok) AS v FROM (${OC_REPLIES(from, Date.now() + 1)}) GROUP BY d`);
    return rows;
  }

  async agPrompts() {
    const text = await readTextFile(`${AG_DIR()}/history.jsonl`).catch(() => null);
    const out = [];
    for (const line of (text ?? "").split("\n")) {
      if (!line.trim()) continue;
      try { const o = JSON.parse(line); if (o.timestamp) out.push({ t: o.timestamp, dir: o.workspace ?? null, conv: o.conversationId ?? null }); } catch {}
    }
    return out;
  }

  async agActivity(range) {
    const b = this.bounds(range);
    const [prompts, convs] = await Promise.all([
      this.agPrompts(),
      exec("/usr/bin/sqlite3", ["-json", `file:${AG_DIR()}/conversation_summaries.db?immutable=1`,
        "SELECT conversation_id AS id, title, step_count AS steps, last_modified_time AS mod, workspace_uris AS ws FROM conversation_summaries WHERE parent_conversation_id=''"], { timeout: 30000 })
        .then((r) => (r.code === 0 && r.stdout.trim() ? JSON.parse(r.stdout) : [])).catch(() => []),
    ]);
    const inRange = prompts.filter((p) => p.t >= b.from && p.t < b.to);
    const prev = b.prevFrom != null ? prompts.filter((p) => p.t >= b.prevFrom && p.t < b.from).length : null;
    const list = this.buckets(b, inRange.length ? Math.min(...inRange.map((p) => p.t)) : null);
    const projects = new Map();
    for (const p of inRange) {
      const bk = this.bucketOf(list, p.t, b.hourly); if (bk) bk.v += 1;
      const name = project(p.dir);
      const pj = projects.get(name) ?? { name, dir: p.dir, n: 0 }; pj.n++; projects.set(name, pj);
    }
    const sessions = convs.map((c) => {
      let dir = null; try { dir = (JSON.parse(c.ws ?? "[]")[0] ?? "").replace(/^file:\/\//, "") || null; } catch {}
      return { title: c.title || "Untitled", steps: c.steps ?? 0, last: Date.parse(String(c.mod).replace(" ", "T").replace(/\.(\d{3})\d*/, ".$1")), project: project(dir) };
    }).filter((s) => s.last >= b.from).sort((a, c) => c.steps - a.steps).slice(0, 6);
    return {
      total: inRange.length, change: prev ? Math.round(((inRange.length - prev) / prev) * 100) : null, buckets: list, hourly: b.hourly,
      projects: [...projects.values()].sort((a, c) => c.n - a.n), sessions,
    };
  }

  async agYear() {
    const counts = new Map();
    for (const p of await this.agPrompts()) if (p.t > Date.now() - 371 * DAY) { const d = localDay(p.t); counts.set(d, (counts.get(d) ?? 0) + 1); }
    return [...counts].map(([d, v]) => ({ d, v }));
  }

  async readSamples() {
    const text = await readTextFile(SAMPLES()).catch(() => null);
    try { return text ? JSON.parse(text) : []; } catch { return []; }
  }

  // ---- drawing: shared ----

  header(t, icon, tint, title, sub) {
    return h_flex().items_center().gap(10).mb(10)
      .child(tint ? svg(icon).size(20).text_color(t.foreground) : image(icon).size(20))
      .child(div().flex_1().text_size(15).font_semibold().child(title))
      .child(div().text_size(11.5).text_color(t.dim).child(this.loading ? "updating…" : this.readAt ? `updated ${ago(this.readAt)}` : sub))
      .child(div().id("d-refresh").p(5).rounded(5).cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Read again").on_click((_e, cx) => this.load(cx, true))
        .child(this.loading ? svg("mods/workspace-chrome/spinner.svg").size(13).spin(900) : div().child("↻")))
      .when(Boolean(this.overlay), (el) => el.child(div().id("d-close").p(5).rounded(5).cursor_pointer().text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeOverlay(this.overlay)).child("✕")));
  }

  headline(t, color, big, small) {
    return h_flex().mb(12).child(div().w(4).rounded(2).bg(color).mr(12))
      .child(v_flex().gap(2).child(div().text_size(19).font_semibold().child(big)).child(div().text_size(12).text_color(t.muted).child(small)));
  }

  section(t, title, right) {
    return h_flex().mt(18).mb(8).items_center().justify_between()
      .child(div().text_size(13).font_semibold().child(title))
      .when(Boolean(right), (el) => el.child(right));
  }

  tabs(t, cx) {
    return h_flex().gap(4).children(RANGES.map(([n, label]) =>
      div().id(`r-${n}`).px(10).h(26).flex().items_center().rounded(6).text_size(12).cursor_pointer()
        .when(this.range === n, (el) => el.bg(t.selected).text_color(t.foreground)).when(this.range !== n, (el) => el.text_color(t.muted))
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.range = n; if (!this.byRange[n]) this.load(cx, false); cx.notify(); }).child(label)));
  }

  // Bars per bucket, tallest to the top, with labels under.
  columns(t, list, color, fmt) {
    const peak = Math.max(1, ...list.map((b) => b.v));
    return v_flex().gap(4)
      .child(h_flex().h(110).gap(list.length > 40 ? 1 : 3).items_end().children(list.map((b, i) =>
        div().id(`c-${i}`).flex_1().min_w(2).rounded_t(2).bg(b.v ? color : fade(t.foreground, 0.07)).h(Math.max(2, Math.round((b.v / peak) * 104)))
          .tooltip(`${b.step === 7 ? "Week of " : ""}${b.step ? `${dayName(b.key)} ${monthDay(b.key)}` : dayClock(b.key)}: ${fmt(b.v)}`))))
      .child(h_flex().gap(list.length > 40 ? 1 : 3).children(list.map((b) => div().flex_1().min_w(2).text_size(9.5).text_color(t.dim).truncate().child(b.label))));
  }

  // A share row: name, a thin bar of its share, the value, and the percent.
  share(t, id, name, sub, v, of, right, color) {
    const pct = of ? Math.round((v / of) * 100) : 0;
    return h_flex().id(id).h(sub ? 34 : 24).gap(10).items_center().text_size(12)
      .child(div().size(7).rounded_full().bg(color).flex_none())
      .child(v_flex().flex_1().min_w(0).child(div().truncate().child(name)).when(Boolean(sub), (el) => el.child(div().text_size(10.5).text_color(t.dim).truncate().child(sub))))
      .child(div().w(80).h(4).rounded(2).bg(fade(t.foreground, 0.08)).child(div().h_full().rounded(2).bg(color).w(`${Math.max(pct, pct ? 2 : 0)}%`)))
      .child(div().w(62).text_right().font_semibold().child(right))
      .child(div().w(38).text_right().text_color(t.dim).child(`${pct < 1 && v ? "<1" : pct}%`));
  }

  heat(t, rows) {
    if (!rows) return div().text_size(11.5).text_color(t.dim).child("Reading a year of use…");
    const byDay = new Map(rows.map((r) => [r.d, r.v]));
    const peak = Math.max(1, ...rows.map((r) => r.v));
    const end = new Date(); end.setHours(0, 0, 0, 0);
    const start = new Date(end.getTime() - 52 * WEEK); start.setDate(start.getDate() - start.getDay());
    const weeks = [];
    for (let w = 0; w < 53; w++) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const day = new Date(start.getTime() + (w * 7 + d) * DAY);
        if (day > end) { col.push(null); continue; }
        const key = localDay(day.getTime()), v = byDay.get(key) ?? 0;
        col.push({ key, v, lvl: v ? Math.min(4, Math.floor((v / peak) * 4.999)) : -1 });
      }
      weeks.push(col);
    }
    return v_flex().gap(4)
      .child(h_flex().gap(2).children(weeks.map((col, w) => v_flex().gap(2).children(col.map((c, d) => c
        ? div().id(`h-${w}-${d}`).size(10).rounded(2).bg(c.lvl < 0 ? fade(t.foreground, 0.06) : fade(t.accent, STEPS[c.lvl])).tooltip(`${c.key}: ${compact(c.v)}`)
        : div().size(10))))))
      .child(h_flex().gap(3).items_center().justify_end().text_size(10).text_color(t.dim)
        .child("less").children(STEPS.map((s) => div().size(9).rounded(2).bg(fade(t.accent, s)))).child("more"));
  }

  // ---- drawing: antigravity ----

  // A limit's window as a bar: used, the projection to its end hatched, the even pace as a tick.
  limitBar(t, id, title, b, windowMs, tickFor) {
    const used = Math.round((1 - (b.remaining_fraction ?? 1)) * 100);
    const reset = b.reset_time ? Date.parse(b.reset_time) : null;
    const start = reset ? reset - windowMs : null;
    const now = Date.now();
    const floor = windowMs >= WEEK ? 1 / 7 : 1 / 5; // a fresh window would project wildly from minutes of use
    const f = start ? Math.min(1, Math.max(floor, (now - start) / windowMs)) : null;
    const paceAt = start ? Math.min(1, Math.max(0, (now - start) / windowMs)) : null;
    const projected = f ? Math.min(150, Math.round(used / f)) : null;
    const pace = paceAt != null ? Math.round(paceAt * 100) : null;
    const diff = pace != null ? used - pace : null;
    const tone = pctColor(t, projected ?? used);
    const w = CHART_W;
    const ticks = start ? tickFor(start, windowMs) : [];
    return v_flex().gap(4).mb(14)
      .child(h_flex().items_center().gap(10).text_size(12.5)
        .child(div().font_semibold().child(title))
        .child(div().flex_1())
        .when(diff != null, (el) => el.child(div().text_size(11.5).text_color(diff > 0 ? t.blocked : t.dim).child(diff > 0 ? `${diff} points over pace` : `${-diff} under pace`)))
        .child(div().text_size(17).font_semibold().text_color(pctColor(t, used)).child(`${used}%`))
        .child(div().text_size(11.5).text_color(t.dim).child(reset ? `resets ${dayClock(reset)}` : "no use yet")))
      .child(div().id(`${id}-bar`).relative().w_full().h(BAR_H).rounded(3).bg(fade(t.foreground, 0.08)).overflow_hidden()
        .tooltip(projected != null ? `${used}% used · heading for ${Math.min(projected, 100)}%${projected > 100 ? " (runs out early)" : ""}` : `${used}% used`)
        .child(div().absolute().left(0).top(0).h_full().bg(tone).w(`${used}%`))
        .when(projected != null && projected > used, (el) => el.child(div().absolute().top(0).h_full().left(`${used}%`).w(`${Math.min(100, projected) - used}%`)
          .child(paint(hatch(w, BAR_H), Background.pattern_slash(fade(tone, 0.7), 1.5, 6)))))
        .when(pace != null, (el) => el.child(div().absolute().top(0).h_full().w(2).bg(t.foreground).left(`${pace}%`))))
      .child(h_flex().w_full().text_size(10).text_color(t.dim).children(ticks.map((k) => div().flex_1().child(k))));
  }

  forecast(t, g) {
    const week = (g.buckets ?? []).find((b) => b.window === "weekly");
    if (!week) return null;
    const used = (1 - (week.remaining_fraction ?? 1)) * 100;
    const reset = week.reset_time ? Date.parse(week.reset_time) : null;
    if (!reset) return { color: t.done, big: `${g.name.replace(/ models$/i, "")}: no use this week.`, small: "The weekly window starts with your first prompt." };
    const elapsedDays = Math.max(1, (Date.now() - (reset - WEEK)) / DAY), leftDays = Math.max(0.01, (reset - Date.now()) / DAY);
    const perDay = used / elapsedDays, heading = Math.round(used + perDay * leftDays), canDay = (100 - used) / leftDays;
    const name = g.name.replace(/ models$/i, "");
    if (heading >= 100) {
      const dry = Date.now() + ((100 - used) / Math.max(perDay, 0.001)) * DAY;
      return { color: t.working, big: `${name} runs out ${dayClock(dry)}.`, small: `Using ${perDay.toFixed(1)}% a day; up to ${canDay.toFixed(1)}% a day would last to ${dayClock(reset)}.` };
    }
    return { color: heading >= 80 ? t.blocked : t.done, big: `${name} is heading for ${heading}%.`, small: `Using ${perDay.toFixed(1)}% a day. Up to ${canDay.toFixed(1)}% a day would last.` };
  }

  // The week's samples for one group as a line, with the even pace and the projection.
  weekChart(t, gid, g) {
    const week = (g.buckets ?? []).find((b) => b.window === "weekly");
    const reset = week?.reset_time ? Date.parse(week.reset_time) : null;
    if (!reset) return null;
    const start = reset - WEEK, now = Date.now();
    const pts = this.samples.filter((s) => s.t >= start && s.g?.[gid]?.w != null).map((s) => [s.t, s.g[gid].w]);
    const usedNow = (1 - (week.remaining_fraction ?? 1)) * 100;
    pts.push([now, usedNow]);
    const X = (ms) => ((ms - start) / WEEK) * CHART_W, Y = (v) => CHART_H - (Math.min(100, v) / 100) * (CHART_H - 4) - 2;
    const line = PathBuilder.stroke(1.5); line.move_to(X(pts[0][0]), Y(pts[0][1])); for (const [x, y] of pts.slice(1)) line.line_to(X(x), Y(y));
    const area = PathBuilder.fill().add_polygon([[X(pts[0][0]), CHART_H], ...pts.map(([x, y]) => [X(x), Y(y)]), [X(now), CHART_H]], true).build();
    const pace = PathBuilder.stroke(1).move_to(0, Y(0)).line_to(CHART_W, Y(100)).build();
    const elapsed = Math.max(1 / 7, (now - start) / WEEK), heading = Math.min(100, usedNow / elapsed);
    const proj = PathBuilder.stroke(1.25); for (let i = 0; i < 24; i += 2) { const a = now + ((reset - now) * i) / 24, b = now + ((reset - now) * (i + 1)) / 24; const va = usedNow + (heading - usedNow) * (i / 24), vb = usedNow + (heading - usedNow) * ((i + 1) / 24); proj.move_to(X(a), Y(va)).line_to(X(b), Y(vb)); }
    const grid = PathBuilder.stroke(1); for (let d = 1; d < 7; d++) grid.move_to(X(start + d * DAY), 0).line_to(X(start + d * DAY), CHART_H);
    grid.move_to(0, Y(50)).line_to(CHART_W, Y(50));
    const tone = pctColor(t, heading);
    return v_flex().gap(4)
      .child(h_flex().justify_between().text_size(11.5).child(div().text_color(t.muted).child(`${g.name.replace(/ models$/i, "")} week`))
        .child(div().text_size(10.5).text_color(t.dim).child(pts.length > 2 ? `${pts.length - 1} readings` : "readings start now: the line fills in as the card reads every 5 minutes")))
      .child(div().relative().w(CHART_W).h(CHART_H)
        .child(paint(grid.build(), fade(t.border, 0.6)))
        .child(paint(pace, fade(t.muted, 0.8)))
        .child(paint(area, fade(tone, 0.25)))
        .child(paint(line.build(), tone))
        .child(paint(proj.build(), fade(tone, 0.8)))
        .child(div().absolute().right(4).top(Y(100) + 2).text_size(10).text_color(t.dim).child("even pace"))
        .child(div().absolute().right(4).top(Math.max(0, Y(heading) - 14)).text_size(10).text_color(tone).child(`heading for ${Math.round(heading)}%`)))
      .child(h_flex().w(CHART_W).text_size(10).text_color(t.dim).children([0, 1, 2, 3, 4, 5, 6].map((d) => div().flex_1().child(dayName(start + d * DAY)))));
  }

  // The forecast for the group that's furthest through its week; drawn above the scrolling body.
  agHeadline(t) {
    const weekUsed = (g) => 1 - ((g.buckets ?? []).find((x) => x.window === "weekly")?.remaining_fraction ?? 1);
    const top = (this.quota?.groups ?? []).map((g) => ({ g, f: this.forecast(t, g) })).filter((x) => x.f).sort((a, b) => weekUsed(b.g) - weekUsed(a.g))[0];
    return top ? this.headline(t, top.f.color, top.f.big, top.f.small) : null;
  }

  antigravity(t, cx) {
    const q = this.quota;
    const groups = q?.groups ?? [];
    const weekTicks = (s) => [0, 1, 2, 3, 4, 5, 6].map((d) => dayName(s + d * DAY));
    const fiveTicks = (s) => [0, 1, 2, 3, 4].map((h) => clock(s + h * HOUR));
    const a = this.byRange[this.range];
    const colors = [t.accent, t.ansi4 ?? t.idle, t.ansi2 ?? t.done, t.ansi3 ?? t.blocked, t.ansi5 ?? t.muted, t.ansi6 ?? t.dim];
    const gid = (g) => (g.buckets?.[0]?.id ?? g.name).replace(/-(weekly|5h)$/, "");
    return v_flex()
      .children(groups.flatMap((g, i) => {
        const w = (g.buckets ?? []).find((b) => b.window === "weekly"), f = (g.buckets ?? []).find((b) => b.window === "5h");
        const name = g.name.replace(/ models$/i, "");
        return [
          ...(w ? [this.limitBar(t, `w${i}`, `${name} week`, w, WEEK, weekTicks)] : []),
          ...(f ? [this.limitBar(t, `f${i}`, `${name} 5 hours`, f, 5 * HOUR, fiveTicks)] : []),
        ];
      }))
      .children(groups.map((g) => this.weekChart(t, gid(g), g)).filter(Boolean).slice(0, 1))
      .child(div().mt(16).h(1).bg(t.border))
      .child(h_flex().mt(14).items_center().gap(14).child(this.tabs(t, cx))
        .child(div().text_size(16).font_semibold().child(a ? `${a.total} prompts` : "…"))
        .when(a?.change != null, (el) => el.child(div().text_size(12).text_color(t.muted).child(`${a.change >= 0 ? "up" : "down"} ${Math.abs(a.change)}%`))))
      .when(Boolean(a), (el) => el
        .child(h_flex().mt(12).gap(24).items_start()
          .child(v_flex().flex_1().min_w(0)
            .child(this.section(t, "Projects"))
            .children(a.projects.length ? a.projects.slice(0, 8).map((p, i) => this.share(t, `ap-${i}`, p.name, null, p.n, a.total, `${p.n}`, colors[i % colors.length]))
              : [div().text_size(12).text_color(t.dim).child("No prompts in this range.")]))
          .child(v_flex().w(360).flex_none()
            .child(this.section(t, a.hourly ? "Prompts by hour" : "Prompts by day"))
            .child(this.columns(t, a.buckets, t.accent, (v) => `${v} prompts`))
            .child(this.section(t, "Biggest conversations"))
            .children(a.sessions.length ? a.sessions.map((s, i) => h_flex().id(`as-${i}`).h(34).gap(8).items_center().text_size(12)
              .child(v_flex().flex_1().min_w(0).child(div().truncate().child(s.title)).child(div().text_size(10.5).text_color(t.dim).truncate().child(`${s.project}, ${ago(s.last)}`)))
              .child(div().font_semibold().child(`${s.steps} steps`))) : [div().text_size(12).text_color(t.dim).child("None in this range.")]))))
      .child(this.section(t, "Prompts per day, past year"))
      .child(this.heat(t, this.year))
      .when(Boolean(q?.description), (el) => el.child(div().mt(12).text_size(10.5).line_height("15px").text_color(t.dim).child(q.description)));
  }

  // ---- drawing: opencode ----

  ocHeadline(t) {
    const a = this.byRange[this.range];
    if (!a) return null;
    const label = RANGES.find(([n]) => n === this.range)?.[1].toLowerCase();
    return a.total === 0 ? this.headline(t, t.dim, `No OpenCode use in the last ${label}.`, "Sessions show up here as soon as OpenCode answers.")
      : this.headline(t, a.change != null && a.change > 25 ? t.blocked : t.done,
          `${compact(a.total)} tokens in ${this.range === 0 ? "all time" : `the last ${label}`}.`,
          `${a.replies} replies · ${a.change != null ? `${a.change >= 0 ? "up" : "down"} ${Math.abs(a.change)}% from the ${label} before · ` : ""}${money(a.cost)} recorded cost`);
  }

  opencode(t, cx) {
    const a = this.byRange[this.range];
    const colors = [t.accent, t.ansi4 ?? t.idle, t.ansi2 ?? t.done, t.ansi3 ?? t.blocked, t.ansi5 ?? t.muted, t.ansi6 ?? t.dim];
    return v_flex()
      .child(h_flex().items_center().gap(14).child(this.tabs(t, cx))
        .child(div().text_size(16).font_semibold().child(a ? `${compact(a.total)} tokens` : "…"))
        .when(a?.change != null, (el) => el.child(div().text_size(12).text_color(t.muted).child(`${a.change >= 0 ? "up" : "down"} ${Math.abs(a.change)}%`)))
        .child(div().flex_1()).when(Boolean(a), (el) => el.child(div().text_size(12).text_color(t.muted).child(`${money(a.cost)} recorded`))))
      .when(!a, (el) => el.child(div().mt(16).text_size(12).text_color(t.dim).child("Reading OpenCode's history…")))
      .when(Boolean(a), (el) => el
        .child(h_flex().mt(12).gap(24).items_start()
          .child(v_flex().flex_1().min_w(0)
            .child(this.section(t, "Projects"))
            .children(a.projects.length ? a.projects.slice(0, 8).map((p, i) => this.share(t, `op-${i}`, p.name, null, p.tok, a.total, compact(p.tok), colors[i % colors.length]))
              : [div().text_size(12).text_color(t.dim).child("No use in this range.")])
            .child(this.section(t, "Models"))
            .children(a.models.map((m, i) => this.share(t, `om-${i}`, m.name, `${m.n} replies${m.cost ? " · " + money(m.cost) : ""}`, m.tok, a.total, compact(m.tok), colors[(i + 2) % colors.length]))))
          .child(v_flex().w(360).flex_none()
            .child(this.section(t, a.hourly ? "Tokens by hour" : "Tokens by day"))
            .child(this.columns(t, a.buckets, t.accent, (v) => `${compact(v)} tokens`))
            .child(this.section(t, "Biggest sessions"))
            .children(a.sessions.length ? a.sessions.map((s, i) => h_flex().id(`os-${i}`).h(34).gap(8).items_center().text_size(12)
              .child(v_flex().flex_1().min_w(0).child(div().truncate().child(s.title)).child(div().text_size(10.5).text_color(t.dim).truncate().child(`${s.project}, ${ago(s.last)}`)))
              .child(div().font_semibold().child(compact(s.tok)))
              .child(div().w(48).text_right().text_color(t.dim).child(money(s.cost)))) : [div().text_size(12).text_color(t.dim).child("None in this range.")]))))
      .child(this.section(t, "Tokens per day, past year"))
      .child(this.heat(t, this.year));
  }

  render(cx) {
    const t = theme();
    const ag = this.kind === "antigravity";
    return v_flex().id("ai-detail").size_full().min_h(0).p(18).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(ag ? this.header(t, "icons/antigravity.svg", false, "Antigravity usage", "plan quota")
        : this.header(t, "icons/opencode.svg", true, "OpenCode usage", "local history"))
      .child((ag ? this.agHeadline(t) : this.ocHeadline(t)) ?? div())
      .when(Boolean(this.error), (el) => el.child(div().mb(8).p(8).rounded(6).bg(t.raised).text_size(11.5).text_color(t.ansi1 ?? t.working).child(this.error)))
      .child(v_flex().id("ai-detail-body").flex_1().min_h(0).overflow_y_scrollbar().pr(6)
        .child(ag ? this.antigravity(t, cx) : this.opencode(t, cx)));
  }
}
