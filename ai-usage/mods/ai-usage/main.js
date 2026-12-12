// AI usage: every AI tool's plan usage in one sidebar card, so it reads at a glance.
//
// - Claude Code: 5-hour and weekly limits, from ~/.claude/statusline/.usage-cache.json, which the
//   statusline (~/.claude/statusline/limits.mjs) writes after each reply. A click opens Agent Usage.
// - Antigravity: each model group's 5-hour and weekly limits, from `agy usage --json`.
// - OpenCode: tokens today and over 7 days (and cost when there is one), from `opencode stats --json`.
// Bars show how much is USED: dim until half, ochre past half, red past 80%. Hover a bar for its reset.
// Reads: the Claude file every 30 s, the CLIs every 5 min while the window shows; ↻ reads now.
// Programs are found once through a login zsh, so Homebrew and ~/.local/bin are on PATH.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, writeTextFile, home, appHome, theme, run, checking, window, props, openOverlay, closeOverlay } from "herdr";
import { Detail } from "./detail.js";

const BLOCK = "usage-side";
const RAIL = 160;
const CLI_MS = 5 * 60 * 1000;

const pctColor = (t, used) => (used == null ? t.dim : used >= 80 ? t.working : used >= 50 ? t.blocked : t.done);
function until(ms) {
  if (!ms) return "";
  const m = Math.round((ms - Date.now()) / 60000);
  if (m <= 0) return "resets now";
  if (m < 60) return `resets in ${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `resets in ${h}h ${m % 60}m` : `resets in ${Math.floor(h / 24)}d ${h % 24}h`;
}
const compact = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n ?? 0));
const tokensOf = (s) => (s?.tokens ? (s.tokens.input ?? 0) + (s.tokens.output ?? 0) + (s.tokens.reasoning ?? 0) : null);

export default class AiUsage extends View {
  init(given, cx) {
    // The same mod draws the detail dialogs: props {detail: "antigravity" | "opencode"}.
    if (props()?.detail) { this.detail = new Detail(); this.detail.init(given, cx); return; }
    this.width = 268;
    this.bins = {};          // cmd -> absolute path
    this.claude = null;      // { fiveHour, fiveHourResets, sevenDay, sevenDayResets }
    this.agyRaw = null;      // `agy usage --json` .command.data, as read
    this.ocRaw = {};         // days -> `opencode stats --json` (7 days includes models)
    this.agy = null;         // [{ name, five: {used, reset}, week: {used, reset} }]
    this.opencode = null;    // { today, week, cost, sessions }
    this.at = {};            // what -> when it was read
    this.errors = {};
    this.loading = false;
    this.lastCli = 0;
    this.height = 0;
    if (checking()) return;
    // The last readings, so a reload or restart shows numbers at once instead of after agy's ~4 s.
    try {
      const c = JSON.parse(localStorage.getItem("cache") ?? "null");
      if (c) { this.bins = c.bins ?? {}; this.agyRaw = c.agyRaw ?? null; this.ocRaw = c.ocRaw ?? {}; this.at = c.at ?? {}; this.derive(); }
    } catch {}
    cx.spawn(async (cx) => {
      await this.readClaude(); this.fit(); cx.notify();
      if (!this.bins.agy && !this.bins.opencode) await this.findBins();
      await this.readAll(cx, true);
      await this.findBins(); // a program installed or moved since
    });
    cx.timer.every(30000, (cx) => {
      if (window() && window().visible === false) return;
      cx.spawn(async (cx) => { await this.readClaude(); this.fit(); cx.notify(); });
      if (Date.now() - this.lastCli > CLI_MS) cx.spawn(async (cx) => this.readAll(cx, false));
    });
  }

  async findBins() {
    const r = await exec("zsh", ["-lc", "for c in agy opencode claude; do p=$(whence -p $c) && printf '%s %s\\n' $c $p; done; true"], { timeout: 15000 }).catch(() => null);
    const found = {};
    for (const line of (r?.stdout ?? "").split("\n").filter(Boolean)) found[line.split(" ")[0]] = line.slice(line.indexOf(" ") + 1);
    if (r?.code === 0) this.bins = found;
  }

  save() {
    try { localStorage.setItem("cache", JSON.stringify({ bins: this.bins, agyRaw: this.agyRaw, ocRaw: this.ocRaw, at: this.at })); } catch {}
  }

  // The card's rows from the raw readings.
  derive() {
    this.agy = this.agyRaw?.groups ? this.agyRaw.groups.map((g) => {
      const bucket = (w) => {
        const b = (g.buckets ?? []).find((x) => x.window === w);
        return b ? { used: Math.round((1 - (b.remaining_fraction ?? 1)) * 100), reset: b.reset_time ? Date.parse(b.reset_time) : null } : null;
      };
      return { name: g.name.replace(/ models$/i, ""), five: bucket("5h"), week: bucket("weekly") };
    }) : null;
    const today = this.ocRaw[0], week = this.ocRaw[7];
    this.opencode = today || week ? { today: tokensOf(today), week: tokensOf(week), cost: week?.cost ?? 0, sessions: week?.sessions ?? 0 } : null;
  }

  async readClaude() {
    const text = await readTextFile(`${home()}/.claude/statusline/.usage-cache.json`).catch(() => null);
    try { this.claude = text ? JSON.parse(text) : null; } catch { this.claude = null; }
  }

  async readAgy() {
    if (!this.bins.agy) return;
    const r = await exec(this.bins.agy, ["usage", "--json"], { timeout: 45000 }).catch((e) => ({ code: -1, stderr: String(e) }));
    let data = null;
    try { data = JSON.parse(r.stdout).command?.data ?? null; } catch {}
    if (!data?.groups) { this.errors.agy = (r.stderr || "agy usage failed").split("\n")[0]; return; }
    delete this.errors.agy;
    this.agyRaw = data;
    this.at.agy = Date.now();
    await this.recordSample(data).catch(() => null);
  }

  // One reading per read (at most every 4 minutes) into data/ai-usage/agy-samples.json, kept 15 days:
  // { t, g: { <group id>: { w: weekly % used, f: 5-hour % used } } }. agy keeps no history itself.
  async recordSample(data) {
    const file = `${appHome()}/data/ai-usage/agy-samples.json`;
    const text = await readTextFile(file).catch(() => null);
    let list = [];
    try { list = text ? JSON.parse(text) : []; } catch {}
    const now = Date.now();
    if (list.length && now - list[list.length - 1].t < 4 * 60000) return;
    const g = {};
    for (const grp of data.groups ?? []) {
      const id = (grp.buckets?.[0]?.id ?? grp.name).replace(/-(weekly|5h)$/, "");
      const used = (w) => { const b = (grp.buckets ?? []).find((x) => x.window === w); return b ? Math.round((1 - (b.remaining_fraction ?? 1)) * 1000) / 10 : null; };
      g[id] = { w: used("weekly"), f: used("5h") };
    }
    list.push({ t: now, g });
    list = list.filter((s) => s.t > now - 15 * 86400000);
    if (!text) await exec("mkdir", ["-p", `${appHome()}/data/ai-usage`]).catch(() => null);
    await writeTextFile(file, JSON.stringify(list), text ?? null);
  }

  async readOpencode() {
    if (!this.bins.opencode) return;
    const stat = async (days, models) => {
      const r = await exec(this.bins.opencode, ["stats", "--days", String(days), ...(models ? ["--models"] : []), "--cost", "--json"], { timeout: 60000 }).catch(() => null);
      try { return JSON.parse(r?.stdout ?? ""); } catch { return null; }
    };
    const [today, week] = await Promise.all([stat(0, true), stat(7, true)]);
    if (!today && !week) { this.errors.opencode = "opencode stats failed"; return; }
    delete this.errors.opencode;
    if (today) this.ocRaw[0] = today;
    if (week) this.ocRaw[7] = week;
    this.at.opencode = Date.now();
  }

  async readAll(cx, first) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    this.lastCli = Date.now();
    // Each source shows as soon as it's in: OpenCode and Claude in well under a second, agy after ~4 s.
    const show = (cx) => { this.derive(); this.fit(); cx.notify(); };
    await Promise.all([
      this.readClaude().then(() => show(cx)),
      this.readOpencode().then(() => show(cx)),
      this.readAgy().then(() => show(cx)),
    ]);
    this.loading = false;
    this.save();
    cx.notify();
  }

  // The dialog opens with what the card already has, then reads again behind it.
  open(detail) {
    const cache = detail === "antigravity" ? this.agyRaw : this.ocRaw;
    openOverlay({ mod: "ai-usage", kind: "dialog", width: 820, height: 0.93,
      props: { detail, bins: this.bins, cache, at: this.at[detail === "antigravity" ? "agy" : "opencode"] ?? null } });
  }

  // Grow or shrink the sidebar block to the rows there are. Never from render.
  fit() {
    const rows = 1 + (this.agy?.length ?? 0) + (this.bins.opencode ? 1 : 0);
    const want = Math.max(62, 34 + rows * 30);
    if (want !== this.height) { this.height = want; run("layout.resize", { id: BLOCK, px: want }); }
  }

  bar(t, id, label, b) {
    const used = b?.used ?? null;
    return h_flex().id(id).flex_1().min_w(0).gap(4).items_center().tooltip(b ? `${label}: ${used}% used${b.reset ? " · " + until(b.reset) : ""}` : `${label}: no reading yet`)
      .child(div().flex_none().text_size(10).text_color(t.dim).child(label))
      .child(div().flex_1().min_w(14).h(4).rounded(2).bg(t.border).child(
        div().h_full().rounded(2).bg(pctColor(t, used)).w(`${Math.max(used ?? 0, used ? 3 : 0)}%`)))
      .child(div().flex_none().w(24).text_right().text_size(10).text_color(pctColor(t, used)).child(used == null ? "–" : `${used}%`));
  }

  row(t, id, icon, tint, name, content, onClick, tip) {
    return h_flex().id(id).h(28).px(4).gap(6).items_center().rounded(6).flex_none()
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(tint ? svg(icon).size(14).flex_none().text_color(t.foreground) : image(icon).size(14).flex_none())
      .child(div().w(58).flex_none().truncate().text_size(11).text_color(t.muted).child(name))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().children(content));
  }

  render(cx) {
    if (this.detail) return this.detail.render(cx);
    const t = theme();
    const rail = this.width < RAIL;
    const c = this.claude;
    const claude = { five: c?.fiveHour != null ? { used: c.fiveHour, reset: c.fiveHourResets } : null, week: c?.sevenDay != null ? { used: c.sevenDay, reset: c.sevenDayResets } : null };
    const worst = Math.max(claude.five?.used ?? 0, claude.week?.used ?? 0, ...(this.agy ?? []).flatMap((g) => [g.five?.used ?? 0, g.week?.used ?? 0]));

    if (rail) {
      return v_flex().id("ai-usage").size_full().items_center().justify_center().gap(2)
        .on_size_change((s, cx) => { if (Math.abs(s.width - this.width) > 1) { this.width = s.width; cx.notify(); } })
        .tooltip("AI usage: the most used limit")
        .child(div().text_size(10).text_color(t.dim).child("AI"))
        .child(div().text_size(11.5).font_semibold().text_color(pctColor(t, worst)).child(`${worst}%`));
    }

    const rows = [
      this.row(t, "u-claude", "icons/claude.svg", false, "Claude",
        c ? [this.bar(t, "u-claude-5h", "5h", claude.five), this.bar(t, "u-claude-wk", "wk", claude.week)]
          : [div().text_size(10.5).text_color(t.dim).truncate().child("Fills in after Claude Code's next reply")],
        () => run("mod.open", { name: "agent-usage" }), "Claude Code plan limits · click for details"),
      ...(this.agy ?? []).map((g, i) => this.row(t, `u-agy-${i}`, "icons/antigravity.svg", false, g.name.replace(/ and /, "·"),
        [this.bar(t, `u-agy-${i}-5h`, "5h", g.five), this.bar(t, `u-agy-${i}-wk`, "wk", g.week)], () => this.open("antigravity"), `Antigravity · ${g.name} models · click for details`)),
      ...(this.bins.opencode ? [this.row(t, "u-opencode", "icons/opencode.svg", true, "OpenCode",
        this.opencode
          ? [h_flex().gap(8).text_size(10.5)
              .child(h_flex().gap(4).child(div().text_color(t.dim).child("today")).child(div().text_color(t.foreground).child(compact(this.opencode.today))))
              .child(h_flex().gap(4).child(div().text_color(t.dim).child("7d")).child(div().text_color(t.foreground).child(compact(this.opencode.week))))
              .when(this.opencode.cost > 0, (el) => el.child(div().text_color(t.muted).child(`$${this.opencode.cost.toFixed(2)}`)))]
          : [div().text_size(10.5).text_color(t.dim).child(this.errors.opencode ?? "reading…")],
        () => this.open("opencode"), `OpenCode tokens (input + output + reasoning) · ${this.opencode?.sessions ?? 0} sessions in 7 days · click for details`)] : []),
    ];

    return v_flex().id("ai-usage").size_full().min_h(0).px(8).pt(4).gap(1)
      .on_size_change((s, cx) => { if (Math.abs(s.width - this.width) > 1) { this.width = s.width; cx.notify(); } })
      .child(h_flex().h(24).px(8).items_center().justify_between().text_size(11.5).font_medium().text_color(t.dim)
        .child(h_flex().gap(6).child("AI usage").when(worst >= 80, (el) => el.child(div().text_color(t.working).child("near a limit"))))
        .child(div().id("u-refresh").p(3).rounded(4).cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Read again now").on_click((_e, cx) => cx.spawn(async (cx) => this.readAll(cx, false)))
          .child(this.loading ? svg("mods/workspace-chrome/spinner.svg").size(11).spin(900) : div().text_size(12).child("↻"))))
      .children(rows)
      .when(Boolean(this.errors.agy), (el) => el.child(div().px(8).text_size(10).text_color(t.dim).truncate().child(`Antigravity: ${this.errors.agy}`)));
  }
}
