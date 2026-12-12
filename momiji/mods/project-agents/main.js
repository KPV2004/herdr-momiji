// Agents by project: the sidebar's agent list, grouped by the git repository each agent
// works in (a repo's worktrees count as the repo), wherever their spaces are.
//
// - A project header shows a summary ("1 needs you · 2 working"), folds on click, and its +
//   opens a row of agent CLIs to start a new one in that project.
// - Projects with an agent that needs you come first; inside a project, pinned agents, then
//   needs you, done, working, idle. Rows that need you are tinted.
// - A row focuses its agent; hover shows a pin button; right-click renames its pane.
// - A narrow (rail) sidebar shows one icon per agent, projects split by a thin line.
//
// Each new folder costs one `git rev-parse` (cached for the copy's life). Program discovery runs
// once, through a login zsh so Homebrew and ~/.local/bin are on PATH.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { agents, panes, spaces, theme, run, exec, hc, home, readTextFile, writeTextFile, setAgentOrder, setBadge, focused, props, nextCommand, openOverlay, closeOverlay, window, checking, knownAgents } from "herdr";

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = (status) => RANK[status] ?? 0;
const WORDS = { blocked: "needs you", done: "done", working: "working", idle: "idle" };
const RAIL = 160;

// Agent CLIs offered by +, in this order, when found on PATH.
const LAUNCHERS = [
  { cmd: "claude", label: "Claude Code", icon: "icons/claude.svg" },
  { cmd: "codex", label: "Codex", icon: "icons/codex.svg" },
  { cmd: "agy", label: "Antigravity", icon: "icons/antigravity.svg" },
  { cmd: "opencode", label: "OpenCode", icon: "icons/opencode.svg", tint: true },
  { cmd: "gemini", label: "Gemini", icon: "icons/gemini.svg" },
];

// One exec per folder: the repo's top and its common git dir (the same for every worktree).
const ROOT_SCRIPT = 'cd "$1" 2>/dev/null || exit 3; top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 4; '
  + 'common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null); printf "%s\\n%s\\n" "$top" "$common"';

const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();
const base = (path) => (path ?? "").replace(/\/+$/, "").split("/").pop() || path || "";

// OpenBot keeps one folder per agent, ~/OpenBot/Agents/agent-<uuid>, its role on the first line of
// AGENTS.md ("# Frontend Dev – …"). Such folders show as "OpenBot · <role>" with a robot icon.
const OPENBOT = /\/OpenBot\/Agents\/agent-([0-9a-f]{8})[0-9a-f-]*\/?$/i;
const OPENBOT_ROLES = 'for d in "$HOME"/OpenBot/Agents/agent-*; do [ -d "$d" ] || continue; '
  + 'h=$(grep -m1 "^# " "$d/AGENTS.md" 2>/dev/null | sed "s/^# *//"); printf "%s\\t%s\\n" "${d##*/agent-}" "$h"; done; true';

// What an agent is doing, from its screen text (`hc read`): the last message or action line
// (Claude Code marks them ⏺/●), else the last line that isn't chrome. Waiting on you: its
// question. Only what sits above the input box counts.
const NOISE = /^(?:[✢✻✳✶✽·*⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s.*…|.*esc to (?:interrupt|dismiss|cancel).*|.*shift\+tab.*|\? for shortcuts.*|.*Tip:.*|.*press shift\+tab.*|>|❯|\$)$/i;
function taskLine(text, blocked) {
  let lines = String(text ?? "").split("\n").filter((l) => !l.startsWith("[hc]"));
  if (blocked) {
    const q = [...lines].reverse().find((l) => /\?\s*$/.test(l.trim()) && !/^\? for shortcuts/.test(l.trim()));
    if (q) return tidy(q);
  }
  const rules = lines.map((l, i) => (/^\s*[─━]{8,}\s*$/.test(l) ? i : -1)).filter((i) => i >= 0);
  if (rules.length >= 2) lines = lines.slice(0, rules[rules.length - 2]);
  const kept = lines.map((l) => l.trim()).filter((l) => l && !NOISE.test(l) && !/^[─━│┃╭╮╰╯▄▀\s]+$/.test(l));
  const said = [...kept].reverse().find((l) => /^[⏺●]/.test(l));
  return tidy(said ?? kept.at(-1) ?? "");
}
const tidy = (s) => s.replace(/^[⏺●⎿┃│>❯\s]+/, "").replace(/\s+/g, " ").trim().slice(0, 160);

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.foreground) : image(program.icon).size(size).flex_none();
}

function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

const launcherIcon = (l, size, t) => (l.icon ? (l.tint ? svg(l.icon).size(size).flex_none().text_color(t.foreground) : image(l.icon).size(size).flex_none()) : chrome("terminal", size, t.muted));
const chrome = (name, size, color) => svg(`mods/workspace-chrome/${name}.svg`).size(size).text_color(color);

function parseTemplateBody(text) {
  if (!text) return "";
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return (m ? m[1] : text).trim();
}

export default class ProjectAgents extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.pick = p.pick ? { folder: p.folder ?? null, space: p.space ?? null, name: p.name ?? "", overlay: p.overlay ?? null } : null;
    this.create = p.create ? { overlay: p.overlay ?? null } : null;
    this.width = 268;
    this.roots = new Map(); // "machine|folder" -> { root, name } once known, "pending" while asked
    this.launchers = [];
    this.templates = [];
    this.adding = null;     // project key whose launcher row is open
    this.hovered = null;
    this.tasks = new Map(); // agent address -> its task line
    this.roles = new Map(); // OpenBot agent id (8 hex) -> its role
    this.badge = undefined;
    try { this.folded = new Set(JSON.parse(localStorage.getItem("folded") ?? "[]")); } catch { this.folded = new Set(); }
    if (this.pick || this.create) this.keys = cx.focus_handle();
    if (this.create) this.initCreate(cx);
    if (checking()) return;
    if (this.pick) cx.timer.after(30, () => this.keys.focus());
    this.findLaunchers(cx);
    if (this.create) return;
    this.findTemplates(cx);
    if (this.pick) return;
    this.readRoles(cx);
    this.resolve(cx);
    this.readTasks(cx);
    cx.timer.every(1500, (cx) => this.resolve(cx));
    cx.timer.every(5 * 60000, (cx) => this.readRoles(cx));
    cx.timer.every(10000, (cx) => this.readTasks(cx));
    cx.timer.every(15000, (cx) => { if (window()?.visible) this.findTemplates(cx); });
    cx.timer.every(30000, (cx) => { if (window()?.visible && agents().length) cx.notify(); });
    // cmd-shift-n (keys.json: "project-agents.new"): a new agent in the project you're in.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "project-agents.new" || c === "new") await this.newHere();
        else if (c === "project-agents.create" || c === "create") this.openCreate();
      }
    });
  }

  findLaunchers(cx) {
    cx.spawn(async (cx) => {
      const r = await exec("zsh", ["-lc", `for c in ${LAUNCHERS.map((l) => l.cmd).join(" ")}; do p=$(whence -p $c) && printf "%s %s\\n" "$c" "$p"; done; true`], { timeout: 15000 })
        .catch(() => null);
      const found = new Map((r?.stdout ?? "").split("\n").filter(Boolean).map((line) => [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)]));
      const plain = LAUNCHERS.filter((l) => found.has(l.cmd)).map((l) => ({ ...l, path: found.get(l.cmd) }));
      // programs.json presets ("Claude · Sonnet", "OpenCode · DeepSeek"…), after the plain CLIs.
      const known = await knownAgents().catch(() => []);
      const presets = known.filter((a) => a.installed && Array.isArray(a.run) && a.run.length && !LAUNCHERS.some((l) => l.cmd === a.key))
        .map((a) => ({ cmd: a.key, label: a.name, icon: a.icon, tint: a.tint, argv: a.run, preset: true }));
      this.launchers = [...plain, ...presets];
      cx.notify();
    });
  }

  readRoles(cx) {
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", OPENBOT_ROLES], { timeout: 10000 }).catch(() => null);
      const roles = new Map();
      for (const line of (r?.stdout ?? "").split("\n").filter(Boolean)) {
        const [id, head] = line.split("\t");
        const role = (head ?? "").split(/\s+[–—-]\s+/)[0].trim();
        if (id) roles.set(id.slice(0, 8).toLowerCase(), role);
      }
      this.roles = roles;
      // Show the new names in the existing groups too.
      for (const [key, info] of this.roots) if (info && info !== "pending") info.name = this.nameOf(info.root);
      cx.notify();
    });
  }

  // A project's display name: "~", "OpenBot · <role>", else the folder's name.
  nameOf(root) {
    if (!root) return "";
    if (root === home()) return "~";
    const m = OPENBOT.exec(root);
    if (m) return `OpenBot · ${this.roles.get(m[1].toLowerCase()) || m[1].toLowerCase()}`;
    return base(root);
  }

  // Spaces Herdr named after an OpenBot folder ("agent-0a9d…") get the role instead. Only unnamed ones.
  nameSpaces() {
    for (const s of spaces()) {
      if (s.named || !/^agent-[0-9a-f]{8}/i.test(s.name)) continue;
      const id = s.name.slice(6, 14).toLowerCase();
      if (!this.roles.has(id)) continue;
      run("space.rename", { id: s.id, name: `OpenBot · ${this.roles.get(id) || id}` });
    }
  }

  findTemplates(cx) {
    cx.spawn(async (cx) => {
      const r = await hc(["templates", "--json"]).catch(() => null);
      if (!r || r.code !== 0) return;
      let list = [];
      try { list = JSON.parse(r.stdout)?.templates ?? []; } catch { return; }
      const dir = `${home()}/.config/herdr-core/templates`;
      const items = await Promise.all(list.map(async (tpl) => {
        const raw = await readTextFile(`${dir}/${tpl.name}.md`).catch(() => null);
        const argvParts = String(tpl.command ?? "").trim().split(/\s+/).filter(Boolean);
        const baseCmd = argvParts[0] ?? "";
        const match = LAUNCHERS.find((l) => l.cmd === baseCmd);
        return {
          kind: "template",
          name: tpl.name,
          label: tpl.name,
          description: tpl.description ?? "",
          command: tpl.command ?? "",
          argvParts,
          body: parseTemplateBody(raw),
          icon: match?.icon ?? null,
          tint: match?.tint ?? false,
        };
      }));
      this.templates = items;
      cx.notify();
    });
  }

  // Each agent's task line, every 10 s while the window shows. Idle agents are read once.
  readTasks(cx) {
    if (window() && window().visible === false) return;
    for (const a of agents()) {
      if (a.status === "idle" && this.tasks.has(a.address)) continue;
      cx.spawn(async (cx) => {
        const r = await hc(["read", a.address, "--lines", "60"]).catch(() => null);
        if (!r || r.code !== 0) return;
        const line = taskLine(r.stdout, a.status === "blocked");
        if (line && this.tasks.get(a.address) !== line) { this.tasks.set(a.address, line); cx.notify(); }
      });
    }
    const live = new Set(agents().map((a) => a.address));
    for (const k of [...this.tasks.keys()]) if (!live.has(k)) this.tasks.delete(k);
  }

  // The project of the focused terminal, then a popup to pick which agent to start there.
  async newHere() {
    const f = focused();
    if (!f) return;
    const space = spaces().find((s) => s.id === f.space) ?? null;
    const folder = f.cwd || space?.folder || home();
    const r = await exec("sh", ["-c", ROOT_SCRIPT, "sh", folder], { on: space?.machine ?? null, timeout: 10000 }).catch(() => null);
    const [top, common] = (r?.code === 0 ? r.stdout : "").split("\n");
    const root = common && /\/\.git\/?$/.test(common) ? common.replace(/\/\.git\/?$/, "") : top || folder;
    const h = 104 + 34 * Math.max(1, this.launchers.length) + 44 * this.templates.length;
    openOverlay({ mod: "project-agents", kind: "popup", width: 340, height: Math.min(540, h),
      props: { pick: true, folder: root, space: space?.id ?? null, name: this.nameOf(root) } });
  }

  // Where each agent works: its pane's live folder, else its space's folder.
  places() {
    const paneBy = new Map(panes().map((p) => [p.pane, p]));
    const spaceBy = new Map(spaces().map((s) => [s.id, s]));
    return agents().map((a) => {
      const pane = paneBy.get(a.pane) ?? null;
      const space = spaceBy.get(a.space) ?? null;
      const machine = space?.machine ?? null;
      const folder = pane?.cwd || space?.folder || null;
      return { agent: a, pane, space, machine, folder, key: `${machine ?? ""}|${folder ?? ""}` };
    });
  }

  // Ask git about folders not seen yet. Runs from a timer, never from render.
  resolve(cx) {
    if (this.roles.size) this.nameSpaces();
    for (const { machine, folder, key } of this.places()) {
      if (!folder || this.roots.has(key)) continue;
      this.roots.set(key, "pending");
      cx.spawn(async (cx) => {
        const r = await exec("sh", ["-c", ROOT_SCRIPT, "sh", folder], { on: machine, timeout: 10000 }).catch(() => null);
        const [top, common] = (r?.code === 0 ? r.stdout : "").split("\n");
        const root = common && /\/\.git\/?$/.test(common) ? common.replace(/\/\.git\/?$/, "") : top || folder;
        this.roots.set(key, { root, name: this.nameOf(root) });
        cx.notify();
      });
    }
  }

  groups() {
    const byKey = new Map();
    for (const place of this.places()) {
      const info = this.roots.get(place.key);
      const known = info && info !== "pending";
      const root = known ? info.root : place.folder;
      const key = root ? `${place.machine ?? ""}|${root}` : `space|${place.agent.space}`;
      const name = known ? info.name : root ? this.nameOf(root) : place.agent.space_name;
      if (!byKey.has(key)) byKey.set(key, { key, name, root, machine: place.machine, members: [] });
      byKey.get(key).members.push(place);
    }
    const recent = (p) => p.agent.since ?? 0;
    const list = [...byKey.values()];
    for (const g of list) {
      g.members.sort((a, b) => (b.agent.pinned - a.agent.pinned) || (urgency(b.agent.status) - urgency(a.agent.status))
        || (recent(b) - recent(a)) || (b.agent.seq - a.agent.seq));
      g.top = g.members.reduce((top, p) => (urgency(p.agent.status) > urgency(top) ? p.agent.status : top), null);
      g.recent = Math.max(...g.members.map(recent));
      g.branches = new Set(g.members.map((p) => p.pane?.branch).filter(Boolean));
      // New agents open in the space that already lives in this project, else this group's first one.
      g.space = (spaces().find((s) => s.folder && s.folder === g.root) ?? g.members[0].space)?.id ?? null;
    }
    list.sort((a, b) => (urgency(b.top) - urgency(a.top)) || (b.recent - a.recent) || a.name.localeCompare(b.name));
    return list;
  }

  fold(key, cx) {
    if (this.folded.has(key)) this.folded.delete(key); else this.folded.add(key);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  launchArgs(target, item) {
    const baseArgs = { ...(target.space ? { space: target.space } : {}), ...(target.folder ? { folder: target.folder } : {}), focus: true };
    if (item.kind === "template") {
      const baseCmd = item.argvParts[0] ?? "agy";
      const found = this.launchers.find((l) => l.cmd === baseCmd);
      const rest = item.argvParts.slice(1);
      if (baseCmd === "agy" && item.body) {
        return { ...baseArgs, name: item.name, argv: [found?.path ?? baseCmd, ...rest, "-i", item.body] };
      }
      const argv = [found?.path ?? baseCmd, ...rest];
      return { ...baseArgs, name: item.name, argv, ...(item.body ? { task: item.body } : {}) };
    }
    return { ...baseArgs, argv: item.argv ?? [item.path] };
  }

  launch(group, item, cx) {
    this.adding = null;
    run("tab.new", this.launchArgs({ space: group.space, folder: group.root }, item));
    cx.notify();
  }

  summary(t, group) {
    const counts = {};
    for (const p of group.members) counts[p.agent.status] = (counts[p.agent.status] ?? 0) + 1;
    const parts = ["blocked", "working", "done"].filter((s) => counts[s]);
    if (!parts.length) return div().text_color(t.dim).child(`${group.members.length} idle`);
    return h_flex().gap(4).items_center().children(parts.flatMap((s, i) => [
      ...(i ? [div().text_color(t.dim).child("·")] : []),
      div().text_color(t[s] ?? t.dim).child(`${counts[s]} ${WORDS[s]}`),
    ]));
  }

  header(t, group, open) {
    const adding = this.adding === group.key;
    return h_flex().id(`proj-${group.key}`).mt(6).h(28).px(6).gap(6).flex_none().items_center().rounded(7)
      .text_size(12).hover((s) => s.bg(t.hover)).cursor_pointer()
      .tooltip([group.root, group.machine].filter(Boolean).join(" · "))
      .on_click((_e, cx) => this.fold(group.key, cx))
      .child(chrome(open ? "chevron-down" : "chevron-right", 12, t.dim))
      .child(OPENBOT.test(group.root ?? "") ? svg("mods/project-agents/openbot.svg").size(13).text_color(group.top === "blocked" ? t.blocked : t.accent)
        : chrome("folder", 13, group.top === "blocked" ? t.blocked : t.muted))
      .child(div().min_w(0).flex_shrink_1().truncate().font_medium().text_color(group.top === "blocked" ? t.blocked : t.foreground).child(group.name))
      .child(div().flex_1())
      .child(div().flex_none().text_size(11).child(this.summary(t, group)))
      .child(div().id(`proj-add-${group.key}`).flex_none().p(2).rounded(4).text_color(adding ? t.accent : t.dim)
        .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("New agent in this project")
        .on_click((_e, cx) => { cx.stop_propagation(); this.adding = adding ? null : group.key; cx.notify(); })
        .child(chrome("plus", 13, adding ? t.accent : t.dim)));
  }

  launcherRow(t, group) {
    if (!this.launchers.length && !this.templates.length) return div().px(12).py(4).text_size(11.5).text_color(t.dim).child("No agent CLIs found on PATH.");
    return h_flex().flex_wrap().gap(4).pl(24).pr(6).py(4).flex_none().children([
      ...this.launchers.map((l) =>
        h_flex().id(`launch-${group.key}-${l.cmd}`).h(24).px(8).gap(5).items_center().rounded(6).text_size(11.5)
          .border_1().border_color(t.border).bg(t.raised).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .tooltip(`Start ${l.label} in ${group.root ?? group.name}`)
          .on_click((_e, cx) => this.launch(group, l, cx))
          .child(launcherIcon(l, 13, t)).child(l.label)),
      ...this.templates.map((tpl) =>
        h_flex().id(`launch-tpl-${group.key}-${tpl.name}`).h(24).px(8).gap(5).items_center().rounded(6).text_size(11.5)
          .border_1().border_color(t.accent + "66").bg(t.raised).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .tooltip(`${tpl.name}: ${tpl.description || tpl.command}`)
          .on_click((_e, cx) => this.launch(group, tpl, cx))
          .child(launcherIcon(tpl, 13, t)).child(tpl.name)),
    ]);
  }

  row(t, group, place, now) {
    const a = place.agent;
    const tab = spaces().flatMap((s) => s.tabs).find((x) => x.id === a.tab);
    const title = a.pane_name || (tab?.named ? tab.name : clean(a.title)) || a.program?.name || a.address;
    const branch = group.branches.size > 1 ? place.pane?.branch : null;
    const hovered = this.hovered === a.address;
    const pic = appIcon(a.program, 15, t);
    const task = this.tasks.get(a.address);
    const shown = task && clean(task) !== clean(title) ? task : null;
    return h_flex().id(`pa-${a.address}`).h(shown ? 44 : 30).pl(22).pr(6).gap(7).rounded(7).flex_none().items_center()
      .when(a.status === "blocked", (el) => el.bg(t.blocked + "1f"))
      .when(a.focused, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover)).cursor_pointer()
      .tooltip([title, a.space_name, place.pane?.branch, place.folder].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address; else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); run("pane.rename", { pane: a.pane }); })
      .when(Boolean(pic), (el) => el.child(pic))
      .child(v_flex().flex_1().min_w(0).justify_center()
        .child(h_flex().min_w(0).gap(5).items_center()
          .child(div().min_w(0).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground).child(title))
          .when(Boolean(branch), (el) => el.child(div().flex_shrink_1().min_w(0).truncate().text_color(t.dim).child(`· ${branch}`))))
        .when(Boolean(shown), (el) => el.child(div().min_w(0).truncate().text_size(11).line_height("14px")
          .text_color(a.status === "blocked" ? t.blocked : t.dim).child(shown))))
      .when(a.pinned && !hovered, (el) => el.child(chrome("pin", 11, t.dim)))
      .when(hovered, (el) => el.child(div().id(`pa-pin-${a.address}`).p(2).rounded(4).flex_none().cursor_pointer()
        .hover((s) => s.bg(t.raised)).tooltip(a.pinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => { cx.stop_propagation(); run("terminal.pin", { terminal: a.address, pinned: !a.pinned }); })
        .child(chrome(a.pinned ? "pin-off" : "pin", 13, t.dim))))
      .when(!hovered && a.since != null, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(now - a.since))))
      .child(mark(t, a.status));
  }

  railRows(t, groups) {
    return groups.flatMap((g, i) => [
      ...(i ? [div().mx(10).my(4).h(1).flex_none().bg(t.border)] : []),
      ...g.members.map(({ agent: a }) => h_flex().flex_none().justify_center().child(
        h_flex().id(`pa-rail-${a.address}`).w(36).h(26).px(1).gap(3).rounded(6).items_center()
          .when(a.focused, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
          .tooltip(`${g.name} · ${a.pane_name || a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
          .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().child("•")))
          .child(mark(t, a.status, true)))),
    ]);
  }

  openCreate() {
    openOverlay({ mod: "project-agents", kind: "dialog", width: 460, height: 500, props: { create: true } });
  }

  initCreate(cx) {
    this.form = {
      id: "",
      desc: "",
      cmd: "agy",
      persona: "",
      focus: "id",
      saving: false,
      error: "",
    };
    this.inId = InputState.new({ placeholder: "e.g. sql-analyst, pr-reviewer" });
    this.inDesc = InputState.new({ placeholder: "Short description of this agent's role" });
    this.inPersona = TextareaState.new({ placeholder: "Describe role, rules, style, language...", rows: 6 });
    const wire = (st, key, field) => {
      st.on("change", (_e, cx) => { this.form[field] = st.value(); this.form.error = ""; cx.notify(); });
      st.on("focus", (_e, cx) => { this.form.focus = key; cx.notify(); });
      st.on("blur", (_e, cx) => { if (this.form.focus === key) this.form.focus = null; cx.notify(); });
    };
    wire(this.inId, "id", "id");
    wire(this.inDesc, "desc", "desc");
    wire(this.inPersona, "persona", "persona");
    if (!checking()) {
      this.inId.focus();
      cx.timer.after(120, () => this.inId?.focus());
    }
  }

  closeCreate() {
    this.inId?.release();
    this.inDesc?.release();
    this.inPersona?.release();
    this.inId = this.inDesc = this.inPersona = null;
    if (this.create?.overlay) closeOverlay(this.create.overlay);
  }

  saveCreate(cx) {
    if (this.form.saving) return;
    const rawId = (this.form.id ?? "").trim().toLowerCase().replace(/\s+/g, "-");
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(rawId)) {
      this.form.error = "Agent ID must be lowercase letters, numbers, - or _ (e.g. sql-analyst)";
      cx.notify();
      return;
    }
    const desc = (this.form.desc ?? "").trim() || `${rawId} role agent`;
    const cmd = this.form.cmd || this.launchers[0]?.cmd || "agy";
    const persona = (this.form.persona ?? "").trim() || `คุณคือ ${rawId} — ${desc}`;
    this.form.saving = true;
    this.form.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const coreDir = `${home()}/.config/herdr-core`;
        const agentDir = `${coreDir}/agents/${rawId}`;
        const tplPath = `${coreDir}/templates/${rawId}.md`;
        const mk = await exec("mkdir", ["-p", `${coreDir}/templates`, `${agentDir}/knowledge`], { timeout: 10000 });
        if (mk.code !== 0) throw new Error(mk.stderr || "Failed to create agent folders");
        const tplContent = [
          "---",
          `name: ${rawId}`,
          `description: ${desc}`,
          `command: ${cmd}`,
          "---",
          "",
          `คุณคือ **${rawId}** (Agent ID: \`${rawId}\`)`,
          "",
          "## Agent Home (Config / Knowledge / Memory)",
          "ก่อนเริ่มทำงานทุกครั้ง ให้อ่านไฟล์บริบทและความจำของตัวเองที่:",
          `- Persona & Rules: \`${agentDir}/persona.md\``,
          `- Knowledge: \`${agentDir}/knowledge/\``,
          `- Memory: \`${agentDir}/memory.md\``,
          "",
          "## วิธีทำงาน",
          "1. อ่าน `persona.md` และ `memory.md` ก่อนเริ่มงานเสมอ",
          "2. ทำงานตามบทบาทที่กำหนดไว้ และบันทึกความจำสำคัญลง `memory.md` เมื่อจบงาน",
          "3. ทักทายผู้ใช้สั้นๆ บอกว่าพร้อมช่วยงานในโปรเจกต์ปัจจุบันแล้ว",
          "",
        ].join("\n");
        const configContent = [
          `id = "${rawId}"`,
          `name = "${rawId}"`,
          `default_command = "${cmd}"`,
          `description = ${JSON.stringify(desc)}`,
          "",
        ].join("\n");
        const personaContent = `# Persona: ${rawId}\n\n${persona}\n`;
        const memoryContent = `# Memory: ${rawId}\n\n## Notes & Progress\n- (อัปเดตความจำสำคัญที่นี่)\n`;
        const knowledgeContent = `# Knowledge: ${rawId}\n\n- (เพิ่มเอกสาร/กฎเฉพาะทางของ Agent นี้ในโฟลเดอร์นี้)\n`;

        const writeOrReplace = async (path, content) => {
          const prev = await readTextFile(path).catch(() => null);
          await writeTextFile(path, content, prev);
        };
        await writeOrReplace(tplPath, tplContent);
        await writeOrReplace(`${agentDir}/config.toml`, configContent);
        await writeOrReplace(`${agentDir}/persona.md`, personaContent);
        await writeOrReplace(`${agentDir}/memory.md`, memoryContent);
        await writeOrReplace(`${agentDir}/knowledge/notes.md`, knowledgeContent);
        this.closeCreate();
      } catch (err) {
        this.form.saving = false;
        this.form.error = String(err?.message ?? err ?? "Failed to save agent");
        cx.notify();
      }
    });
  }

  createRender() {
    const t = theme();
    const f = this.form;
    const cmds = this.launchers.filter((l) => !l.preset).length ? this.launchers.filter((l) => !l.preset) : LAUNCHERS.slice(0, 3);
    const label = (text) => div().pt(10).pb(5).text_size(11.5).font_medium().text_color(t.dim).child(text);
    const btn = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("pa-create").size_full().p(18).bg(t.popover).text_color(t.foreground).text_size(13)
      .track_focus(this.keys)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); this.closeCreate(); }
      })
      .child(h_flex().items_center().pb(4)
        .child(div().flex_1().text_size(15).font_semibold().child("New Role Agent"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().text_size(11.5).text_color(t.dim).child("Creates template + OpenBot-style folder (config, persona, knowledge, memory)"))
      .child(label("Agent ID"))
      .child(Input.new(this.inId).h(34).px(10).rounded(8).border_1().border_color(f.focus === "id" ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(label("Description"))
      .child(Input.new(this.inDesc).h(34).px(10).rounded(8).border_1().border_color(f.focus === "desc" ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(label("CLI Engine"))
      .child(h_flex().flex_wrap().gap(6).children(cmds.map((l) => {
        const active = f.cmd === l.cmd;
        return h_flex().id(`pa-create-cmd-${l.cmd}`).h(28).px(10).gap(6).items_center().rounded(7).text_size(12)
          .border_1().border_color(active ? t.accent : t.border).bg(active ? t.selected : t.raised)
          .text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { f.cmd = l.cmd; cx.notify(); })
          .child(launcherIcon(l, 14, t)).child(l.label);
      })))
      .child(label("Persona & Instructions"))
      .child(Textarea.new(this.inPersona).flex_1().min_h(100).p(8).rounded(8).border_1().border_color(f.focus === "persona" ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .when(Boolean(f.error), (el) => el.child(div().pt(6).text_size(11.5).text_color(t.blocked).child(f.error)))
      .child(h_flex().pt(14).gap(8).justify_end()
        .child(btn("pa-create-cancel", "Cancel", false, () => this.closeCreate()))
        .child(btn("pa-create-save", f.saving ? "Creating…" : "Create Agent", true, (_e, cx) => this.saveCreate(cx))));
  }

  // The cmd-shift-n popup: which agent or template to start in the project. 1–9 picks, Enter takes the first.
  pickRender() {
    const t = theme();
    const p = this.pick;
    const items = [...this.launchers, ...this.templates];
    const start = (item) => {
      run("tab.new", this.launchArgs({ space: p.space, folder: p.folder }, item));
      if (p.overlay) closeOverlay(p.overlay);
    };
    const keyBadge = (idx) => idx < 9
      ? div().px(5).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.dim).child(String(idx + 1))
      : null;
    return v_flex().id("pa-pick").size_full().p(12).gap(4).bg(t.popover).text_size(13).text_color(t.foreground)
      .track_focus(this.keys)
      .on_key_down((e, cx) => {
        const i = e.key === "enter" ? 0 : /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
        if (i >= 0 && items[i]) { cx.stop_propagation(); start(items[i]); }
      })
      .child(div().mb(4).text_size(11.5).text_color(t.dim).child(`New agent in ${p.name || p.folder || "this project"}`))
      .children(this.launchers.length ? this.launchers.map((l, i) => h_flex().id(`pa-pick-${l.cmd}`).h(30).px(8).gap(8).items_center()
        .rounded(6).cursor_pointer().when(i === 0, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click(() => start(l))
        .child(launcherIcon(l, 15, t))
        .child(div().flex_1().child(l.label))
        .when(i < 9, (el) => el.child(keyBadge(i))))
        : [div().text_color(t.dim).child("Looking for agent CLIs…")])
      .child(h_flex().mt(6).mb(2).items_center()
        .child(div().flex_1().text_size(11).font_medium().text_color(t.dim).child("Templates (Role Agents)"))
        .child(h_flex().id("pa-pick-new-tpl").h(22).px(7).gap(4).items_center().rounded(5).text_size(11)
          .border_1().border_color(t.border).bg(t.raised).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .on_click(() => { if (p.overlay) closeOverlay(p.overlay); this.openCreate(); })
          .child(chrome("plus", 11, t.accent)).child("New Role")))
      .children(this.templates.map((tpl, j) => {
        const idx = this.launchers.length + j;
        return h_flex().id(`pa-pick-tpl-${tpl.name}`).h(40).px(8).gap(8).items_center()
          .rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => start(tpl))
          .child(launcherIcon(tpl, 15, t))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_size(12.5).font_medium().child(tpl.name))
            .when(Boolean(tpl.description), (sub) => sub.child(div().truncate().text_size(11).text_color(t.dim).child(tpl.description))))
          .when(idx < 9, (badge) => badge.child(keyBadge(idx)));
      }));
  }

  render() {
    if (this.create) return this.createRender();
    if (this.pick) return this.pickRender();
    const t = theme();
    const groups = this.groups();
    setAgentOrder(groups.flatMap((g) => g.members.map((p) => p.agent.address)));
    const rail = this.width < RAIL;
    const all = groups.flatMap((g) => g.members);
    const needs = all.filter((p) => p.agent.status === "blocked").length;
    const now = Date.now();
    // The Dock icon shows how many agents need you (macOS); only when the count changes.
    const badge = needs > 0 ? String(needs) : null;
    if (badge !== this.badge && !checking()) { this.badge = badge; setBadge(badge); }

    const heading = h_flex().h(30).flex_none().mx(8).px(8).items_center().gap(6).text_size(11.5).font_medium().text_color(t.dim)
      .child("Projects")
      .when(groups.length > 0, (el) => el.child(div().opacity(0.8).child(`${groups.length} · ${all.length} agents`)))
      .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)))
      .child(div().flex_1())
      .child(h_flex().id("pa-sidebar-new-role").h(20).px(6).gap(3).items_center().rounded(5).text_size(11)
        .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
        .tooltip("Create a new Role Agent (template + memory folder)")
        .on_click(() => this.openCreate())
        .child(chrome("plus", 11, t.accent)).child("Role"));

    const body = rail ? this.railRows(t, groups) : groups.flatMap((g) => {
      const open = !this.folded.has(g.key);
      return [
        this.header(t, g, open),
        ...(this.adding === g.key ? [this.launcherRow(t, g)] : []),
        ...(open ? g.members.map((p) => this.row(t, g, p, now)) : []),
      ];
    });

    return v_flex().id("project-agents").size_full().min_h(0).text_size(13)
      .on_size_change((size, cx) => { if (Math.abs((this.width ?? 0) - size.width) > 1) { this.width = size.width; cx.notify(); } })
      .when(!rail, (el) => el.child(heading))
      .when(!rail && all.length === 0, (el) => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .child("Agents show up here, grouped by project, once they report their status.")))
      .child(v_flex().id("project-agents-list").flex_1().min_h(0).px(rail ? 0 : 8).pb(6)
        .overflow_y_scrollbar().mode("hover").children(body));
  }
}
