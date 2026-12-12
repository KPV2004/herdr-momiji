// Momiji pane header: Herdr's sheet-pane header (program, name, folder · branch, agent status,
// split/zoom/close on hover) plus what the agent in the pane has used:
// - Claude Code: cost (at API prices), tokens and context use of this session, from
//   ~/.claude/statusline/sessions/<terminal>.json, which the statusline writes on every update.
// - OpenCode: tokens and recorded cost of the newest session in the pane's folder, from its
//   database (read-only).
// - Antigravity: steps of the newest conversation in the pane's folder (it records no tokens).
// Read every 10 s for agent panes only, off the UI thread. Layouts use it as the tab block's
// pane header: content.pane.header.content = { "mod": "momiji-pane" }.
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, exec, readTextFile, checking, window } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

const compact = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n ?? 0)));
const money = (n) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);
const q = (s) => String(s).replace(/'/g, "''");

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    this.usage = null; // { text, tip, warn }
    this.pane = props()?.pane;
    if (checking()) return;
    this.read(cx);
    cx.timer.every(10000, (cx) => { if (!window() || window().visible !== false) this.read(cx); });
  }

  // What the agent in this pane has used. Never from render.
  read(cx) {
    const p = panes().find((x) => x.pane === this.pane);
    const kind = p?.app ?? p?.program?.key ?? null;
    if (!p?.terminal || !kind) { if (this.usage) { this.usage = null; cx.notify(); } return; }
    cx.spawn(async (cx) => {
      let u = null;
      try {
        if (/claude/.test(kind) && !p.terminal.includes("/")) {
          const text = await readTextFile(`${home()}/.claude/statusline/sessions/${p.terminal}.json`).catch(() => null);
          const s = text ? JSON.parse(text) : null;
          if (s) {
            const ctx = s.context != null && s.contextSize ? Math.round((s.context / s.contextSize) * 100) : null;
            const parts = [s.cost != null ? money(s.cost) : null, s.input != null ? `${compact((s.input ?? 0) + (s.output ?? 0))} tok` : null, ctx != null ? `ctx ${ctx}%` : null].filter(Boolean);
            u = { text: parts.join(" · "), warn: ctx != null && ctx >= 80,
              tip: `${s.model ?? "Claude"} · this session: ${s.cost != null ? money(s.cost) + " at API prices" : ""}${s.input != null ? ` · ${compact(s.input)} in, ${compact(s.output ?? 0)} out` : ""}${ctx != null ? ` · context ${ctx}% of ${compact(s.contextSize)}` : ""}` };
          }
        } else if (/opencode/.test(kind) && p.cwd) {
          const r = await exec("/usr/bin/sqlite3", ["-readonly", "-json", `${home()}/.local/share/opencode/opencode.db`,
            `SELECT COALESCE(title, slug) AS title, tokens_input+tokens_output+tokens_reasoning AS tok, cost FROM session_v2 WHERE directory='${q(p.cwd)}' AND parent_id IS NULL ORDER BY time_updated DESC LIMIT 1`], { timeout: 10000 });
          const s = r.code === 0 && r.stdout.trim() ? JSON.parse(r.stdout)[0] : null;
          if (s) u = { text: [`${compact(s.tok)} tok`, s.cost > 0 ? money(s.cost) : null].filter(Boolean).join(" · "), tip: `OpenCode · ${s.title}: ${compact(s.tok)} tokens${s.cost > 0 ? ", " + money(s.cost) : ""}` };
        } else if (/antigravity|agy/.test(kind) && p.cwd) {
          const r = await exec("/usr/bin/sqlite3", ["-json", `file:${home()}/.gemini/antigravity-cli/conversation_summaries.db?immutable=1`,
            `SELECT title, step_count AS steps FROM conversation_summaries WHERE parent_conversation_id='' AND workspace_uris LIKE '%"file://${q(p.cwd)}"%' ORDER BY last_modified_time DESC LIMIT 1`], { timeout: 10000 });
          const s = r.code === 0 && r.stdout.trim() ? JSON.parse(r.stdout)[0] : null;
          if (s) u = { text: `${s.steps} steps`, tip: `Antigravity · ${s.title}: ${s.steps} steps (Antigravity records no tokens)` };
        }
      } catch {}
      if (JSON.stringify(u) !== JSON.stringify(this.usage)) { this.usage = u; cx.notify(); }
    });
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane/${icon}.svg`).size(14));
  }

  render() {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find(p => p.pane === pane);
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    // A program that sets no title leaves the terminal's address ("t16"): that isn't a name.
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    const u = this.usage;
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(14)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12.5)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(folder(p.cwd)))
      // Branch as a chip, so it reads at a glance.
      .when(Boolean(p.branch), el => el.child(h_flex().flex_none().max_w(180).h(18).px(6).gap(4).items_center().rounded(5)
        .bg(t.raised).text_size(11).text_color(t.muted)
        .child(svg("mods/workspace-chrome/git-branch.svg").size(11)).child(div().truncate().child(p.branch))))
      // What this agent has used.
      .when(Boolean(u?.text) && !this.hovered, el => el.child(div().id(`ph-usage-${pane}`).flex_none().h(18).px(6).flex().items_center().rounded(5)
        .bg(u.warn ? t.blocked + "22" : t.raised).text_size(11).text_color(u.warn ? t.blocked : t.muted).tooltip(u.tip).child(u.text)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
