// Appearance: the wallpaper, theme, fonts and how see-through the window is, for the layout on screen.
//
// Two roles:
// - props {role: "button"}: a palette button for the sidebar footer, beside This computer. It opens
//   this mod as a popup at the pointer. It also keeps translucent colors right for the system's
//   light/dark mode (see `syncMode`).
// - anything else (the popup, `mod.open appearance`, cmd-shift-a): the panel.
//
// The panel edits the shown layout's file (`layouts/<name>.json`), never a layout Herdr ships:
//   wallpaper   -> root `background` {image, fit}; none: "chrome", or transparent with frosted glass
//   frosted     -> root `window_blur` (+ transparent background/canvas when there's no wallpaper)
//   dim         -> the `sheet` node's fill: the theme background at that alpha, over the wallpaper
//   theme       -> root `theme` {light, dark}; mode -> settings.json `appearance`
//   font, size  -> root `font`, `font_size`
//   terminal    -> root `terminal_opacity`
//   panels      -> root `colors.background` (theme background + alpha): Files, Changes, skillshare…
//   sidebar     -> root `colors.chrome` (theme chrome + alpha): sidebar and tab bar
// Layout `colors` apply in both appearances, so translucent colors take their base from the theme
// file of the mode on screen and are rewritten when the mode changes (alpha kept).
// Writes go through writeTextFile with the text just read; on a clash it reads again, once.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Slider, SliderTrack, SliderIndicator, SliderThumb, SliderState } from "gpui-base";
import { appHome, exec, readTextFile, writeTextFile, pickFiles, shared, settings, theme, props, openOverlay, closeOverlay, checking, watchFolder, playSound, notify, nextCommand } from "herdr";

const SHIPPED = new Set(["main", "terminals", "win98"]);
const IMAGES = /\.(jpe?g|png|webp|gif|bmp|heic)$/i;
const DEFAULTS = { terminal: 45, panels: 60, sidebar: 55, dim: 0, size: 14 };
// Menus, the command palette and dialogs (theme `popover`) stay this much more opaque than the panels.
const MENU_EXTRA = 20;
const menuAlpha = (panels) => Math.min(100, Math.round(panels) + MENU_EXTRA);
const BUILTIN = { graphite: "dark", ink: "dark", moss: "dark", paper: "light" };
const FONTS = [null, "JetBrainsMono Nerd Font Mono", "JetBrains Mono", "Geist Mono", "SF Mono", "Menlo"];
const LAYOUT_THEMES = new Set(["win98"]); // a theme named like a layout belongs to that layout

const hex2 = (pct) => Math.round(Math.max(0, Math.min(100, pct)) * 2.55).toString(16).padStart(2, "0");
const alphaOf = (color, none = 100) => (typeof color === "string" && /^#[0-9a-f]{8}$/i.test(color) ? Math.round(parseInt(color.slice(7), 16) / 2.55) : none);
const solid = (color, fallback) => (typeof color === "string" && /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : fallback);
const translucent = (color) => typeof color === "string" && /^#[0-9a-f]{8}$/i.test(color);
const lum = (hex) => { const n = parseInt(hex.slice(1, 7), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
const pretty = (name) => name.split(/[-_]/).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = find(child, id); if (f) return f; }
  return null;
}
const themeFor = (tree, mode) => (tree.theme && typeof tree.theme === "object" ? tree.theme[mode] : tree.theme) ?? null;

export default class Appearance extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.role = p.role === "button" ? "button" : p.role === "keys" ? "keys" : "panel";
    // An always-shown, invisible floating block: takes `appearance.focus` (cmd-shift-f, the palette)
    // even while Focus mode hides the sidebar, where the button lives.
    if (this.role === "keys") {
      if (checking()) return;
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          if (c === "appearance.focus" || c === "focus") await this.toggleFocus();
          else if (c === "appearance.open" || c === "open") openOverlay({ mod: "appearance", kind: "popup", width: 380, height: 680 });
        }
      });
      return;
    }
    this.overlay = p.overlay ?? null;
    this.themeFiles = new Map(); // name -> parsed theme file
    if (this.role === "button") {
      if (checking()) return;
      this.lastDark = settings().dark;
      cx.timer.every(2000, (cx) => {
        const dark = settings().dark;
        if (dark === this.lastDark) return;
        this.lastDark = dark;
        cx.spawn(async () => this.syncMode());
      });
      return;
    }
    this.layoutName = shared("layout") ?? "main";
    this.file = `${appHome()}/layouts/${this.layoutName}.json`;
    this.images = [];
    this.sounds = [];
    this.themes = { dark: [], light: [] };
    this.current = null;      // { image, fit } | null
    this.tree = null;         // the layout as last read, for drawing choices
    this.message = null;
    this.ready = false;
    this.terminal = SliderState.new({ min: 10, max: 100, step: 1, value: DEFAULTS.terminal });
    this.panels = SliderState.new({ min: 0, max: 100, step: 1, value: DEFAULTS.panels });
    this.sidebar = SliderState.new({ min: 0, max: 100, step: 1, value: DEFAULTS.sidebar });
    this.dim = SliderState.new({ min: 0, max: 80, step: 1, value: DEFAULTS.dim });
    this.size = SliderState.new({ min: 10, max: 22, step: 1, value: DEFAULTS.size });
    const writers = [
      [this.terminal, (tree, v) => { tree.terminal_opacity = Math.min(1, Math.max(0.1, Math.round(v) / 100)); }],
      [this.panels, async (tree, v) => {
        const b = await this.bases(tree, settings().dark ? "dark" : "light");
        this.setColor(tree, "background", v, b.background);
        this.setColor(tree, "popover", menuAlpha(v), b.popover);
      }],
      [this.sidebar, (tree, v) => this.setColor(tree, "chrome", v)],
      [this.dim, (tree, v) => this.setDim(tree, v)],
      [this.size, (tree, v) => { tree.font_size = Math.round(v); }],
    ];
    // Read the value from the state itself; a release without a number never reaches the file.
    const cxOf = (args) => args.find((a) => a && typeof a.notify === "function");
    for (const [state, write] of writers) {
      state.on("change", (...args) => cxOf(args)?.notify());
      state.on("release", (...args) => {
        const cx = cxOf(args), v = Number(state.value());
        if (!cx || !this.ready || !Number.isFinite(v)) return;
        this.save(cx, (tree) => write(tree, v));
      });
    }
    if (checking()) return;
    cx.spawn(async (cx) => { await this.load(); await this.listSounds(); cx.notify(); });
    cx.spawn(async (cx) => {
      for (;;) { await watchFolder(`${appHome()}/backgrounds`); await this.listImages(); cx.notify(); }
    });
  }

  // ---- reading ----

  // Focus mode is the layout's `focus` switch (Settings > Look); its value lives in settings.json
  // under layouts.<layout>.focus, which this flips.
  async toggleFocus() {
    const name = shared("layout");
    const layoutText = await readTextFile(`${appHome()}/layouts/${name}.json`).catch(() => null);
    let declared = false;
    try { declared = Boolean(JSON.parse(layoutText ?? "{}").options?.focus); } catch {}
    if (!declared) { notify({ title: "Focus mode", body: `The "${name}" layout has no Focus mode.`, level: "info" }); return; }
    const path = `${appHome()}/settings.json`;
    const text = await readTextFile(path).catch(() => null);
    let st = {};
    try { st = text ? JSON.parse(text) : {}; } catch { return; }
    st.layouts = st.layouts ?? {};
    st.layouts[name] = st.layouts[name] ?? {};
    st.layouts[name].focus = !(st.layouts[name].focus === true);
    await writeTextFile(path, JSON.stringify(st, null, 2) + "\n", text).catch(() => null);
  }

  // ---- sounds: settings.json `sounds.done` / `sounds.blocked`, MP3s in sounds/ ----

  async listSounds() {
    const r = await exec("ls", ["-1", `${appHome()}/sounds`]).catch(() => null);
    this.sounds = (r?.code === 0 ? r.stdout : "").split("\n").filter((f) => /\.mp3$/i.test(f)).map((f) => `sounds/${f}`);
  }

  async setSound(kind, file, cx) {
    if (file) playSound(file); else playSound(kind); // preview: the bundled one plays for Default
    const path = `${appHome()}/settings.json`;
    const text = await readTextFile(path).catch(() => null);
    let st = {};
    try { st = text ? JSON.parse(text) : {}; } catch { this.message = "settings.json isn't valid JSON"; cx.notify(); return; }
    st.sounds = { enabled: true, ...(st.sounds ?? {}) };
    if (file) st.sounds[kind] = file; else delete st.sounds[kind];
    await writeTextFile(path, JSON.stringify(st, null, 2) + "\n", text).catch((e) => { this.message = `Couldn't save: ${e}`; });
    cx.notify();
  }

  // Any audio file macOS can read; Herdr plays MP3, so anything else is converted with afconvert + lame.
  addSound(kind, cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFiles({ prompt: "Use sound" }).catch(() => null);
      const file = picked?.[0];
      if (!file) return;
      const name = file.split("/").pop().replace(/\.[^.]+$/, "").replace(/[^\w .-]/g, "_") + ".mp3";
      const out = `${appHome()}/sounds/${name}`;
      const script = 'set -e; case "$1" in *.mp3|*.MP3) cp "$1" "$2";; *) t=$(mktemp -t snd).wav; /usr/bin/afconvert -f WAVE -d LEI16 "$1" "$t"; /opt/homebrew/bin/lame --quiet -b 128 "$t" "$2"; rm -f "$t";; esac';
      const r = await exec("sh", ["-c", script, "sh", file, out], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (r.code !== 0) { this.message = `Couldn't use that sound: ${(r.stderr || "").split("\n")[0]}`; cx.notify(); return; }
      await this.listSounds();
      await this.setSound(kind, `sounds/${name}`, cx);
    });
  }

  soundRow(t, kind, label) {
    const current = settings().sounds?.[kind] ?? null;
    const chip = (id, text, on, click) => div().id(id).px(7).h(22).flex().items_center().rounded(5).text_size(11.5).cursor_pointer().border_1()
      .border_color(on ? t.accent : t.border).when(on, (el) => el.bg(t.selected).text_color(t.foreground)).when(!on, (el) => el.text_color(t.muted))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => click(cx)).child(text);
    return v_flex().gap(4).mt(6)
      .child(div().text_size(11).text_color(t.dim).child(label))
      .child(h_flex().flex_wrap().gap(4)
        .child(chip(`snd-${kind}-default`, "Default", !current, (cx) => this.setSound(kind, null, cx)))
        .children(this.sounds.map((f) => chip(`snd-${kind}-${f}`, f.split("/").pop().replace(/\.mp3$/i, ""), current === f, (cx) => this.setSound(kind, f, cx))))
        .child(chip(`snd-${kind}-add`, "+ Add…", false, (cx) => this.addSound(kind, cx))));
  }

  async listImages() {
    const r = await exec("ls", ["-1t", `${appHome()}/backgrounds`]).catch(() => null);
    this.images = (r?.code === 0 ? r.stdout : "").split("\n").filter((f) => IMAGES.test(f)).map((f) => `backgrounds/${f}`);
  }

  async themeFile(name) {
    if (!name || BUILTIN[name]) return null;
    if (!this.themeFiles.has(name)) {
      const text = await readTextFile(`${appHome()}/themes/${name}.json`).catch(() => null);
      let parsed = null;
      try { parsed = text ? JSON.parse(text) : null; } catch {}
      this.themeFiles.set(name, parsed);
    }
    return this.themeFiles.get(name);
  }

  async listThemes() {
    const r = await exec("ls", ["-1", `${appHome()}/themes`]).catch(() => null);
    const names = (r?.code === 0 ? r.stdout : "").split("\n").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))
      .filter((n) => !LAYOUT_THEMES.has(n) || n === this.layoutName);
    const out = { dark: Object.keys(BUILTIN).filter((n) => BUILTIN[n] === "dark"), light: ["paper"] };
    for (const n of names) {
      const t = await this.themeFile(n);
      if (!t?.background) continue;
      out[lum(t.background) < 128 ? "dark" : "light"].push(n);
    }
    this.themes = out;
  }

  async load() {
    await Promise.all([this.listImages(), this.listThemes()]);
    const text = await readTextFile(this.file).catch(() => null);
    let tree = null;
    try { tree = text ? JSON.parse(text) : null; } catch {}
    if (!tree) { this.message = `Can't read layouts/${this.layoutName}.json`; return; }
    this.tree = tree;
    this.current = tree.background && typeof tree.background === "object" && tree.background.image ? { image: tree.background.image, fit: tree.background.fit ?? "cover" } : null;
    this.terminal.set_value(Math.round((typeof tree.terminal_opacity === "number" ? tree.terminal_opacity : 1) * 100));
    this.panels.set_value(alphaOf(tree.colors?.background));
    this.sidebar.set_value(alphaOf(tree.colors?.chrome));
    this.dim.set_value(alphaOf(find(tree, "sheet")?.background, 0));
    this.size.set_value(typeof tree.font_size === "number" ? tree.font_size : (typeof settings().font_size === "number" ? settings().font_size : DEFAULTS.size));
    this.ready = true;
  }

  // ---- writing ----

  save(cx, change) {
    if (SHIPPED.has(this.layoutName)) {
      this.message = `"${this.layoutName}" ships with Herdr. Duplicate it first (Settings > Look), then try again.`;
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const text = await readTextFile(this.file).catch(() => null);
        if (!text) { this.message = `Can't read layouts/${this.layoutName}.json`; break; }
        const tree = JSON.parse(text);
        await change(tree);
        // The panel owns these values; an older preset option would override them.
        if (tree.options?.transparency) delete tree.options.transparency;
        try {
          await writeTextFile(this.file, JSON.stringify(tree, null, 2) + "\n", text);
          this.tree = tree;
          this.message = null;
          break;
        } catch (e) {
          this.message = attempt ? `Couldn't save: ${String(e?.message ?? e)}` : null;
        }
      }
      cx.notify();
    });
  }

  // The base colors of the theme on screen in `mode`, from its file (built-in themes: what's live).
  async bases(tree, mode) {
    const t = await this.themeFile(themeFor(tree, mode));
    const live = theme();
    const bg = solid(t?.background, solid(live.background, mode === "light" ? "#f3eee4" : "#161314"));
    return { background: bg, chrome: solid(t?.colors?.chrome, solid(t?.colors?.surface, bg)), popover: solid(t?.colors?.popover, bg) };
  }

  setColor(tree, name, pct, base) {
    tree.colors = tree.colors ?? {};
    const fallback = name === "chrome" ? "#100d0e" : name === "popover" ? "#1e191a" : "#161314";
    tree.colors[name] = solid(base ?? tree.colors[name] ?? theme()[name], fallback) + hex2(pct);
  }

  setDim(tree, pct, base) {
    const sheet = find(tree, "sheet");
    if (!sheet) return;
    sheet.background = pct > 0 ? solid(base ?? sheet.background ?? theme().background, "#000000") + hex2(pct) : "#00000000";
  }

  // A wallpaper (or frosted glass) only shows if nothing above it is painted solid.
  seeThrough(tree) {
    const sheet = find(tree, "sheet"); if (sheet && !translucent(sheet.background)) sheet.background = "#00000000";
    const main = find(tree, "main");
    if (main) { main.background = "#00000000"; if (main.content?.pane) main.content.pane.background = "#00000000"; }
    const files = find(tree, "files"); if (files && files.type === "block") files.background = "background";
    if (typeof tree.terminal_opacity !== "number" || tree.terminal_opacity >= 1) tree.terminal_opacity = DEFAULTS.terminal / 100;
    tree.colors = tree.colors ?? {};
    if (!translucent(tree.colors.background)) tree.colors.background = solid(theme().background, "#161314") + hex2(DEFAULTS.panels);
    if (!translucent(tree.colors.chrome)) tree.colors.chrome = solid(theme().chrome, "#100d0e") + hex2(DEFAULTS.sidebar);
    if (!translucent(tree.colors.popover)) tree.colors.popover = solid(theme().popover, "#1e191a") + hex2(menuAlpha(alphaOf(tree.colors.background, DEFAULTS.panels)));
  }

  setWallpaper(tree, img, fit) {
    if (img) {
      tree.background = { image: img, fit };
      this.seeThrough(tree);
    } else if (tree.window_blur) {
      tree.background = "#00000000";
      this.seeThrough(tree);
    } else tree.background = "chrome";
  }

  setBlur(tree, on) {
    tree.window_blur = on;
    tree.colors = tree.colors ?? {};
    const hasImage = tree.background && typeof tree.background === "object";
    if (on) {
      tree.colors.canvas = "#00000000";
      if (!hasImage) { tree.background = "#00000000"; this.seeThrough(tree); }
    } else {
      delete tree.colors.canvas;
      if (!hasImage) tree.background = "chrome";
    }
  }

  // Rewrite translucent colors from the theme of the current mode, keeping each alpha.
  async rebase(tree, mode) {
    const b = await this.bases(tree, mode);
    if (translucent(tree.colors?.background)) this.setColor(tree, "background", alphaOf(tree.colors.background), b.background);
    if (translucent(tree.colors?.chrome)) this.setColor(tree, "chrome", alphaOf(tree.colors.chrome), b.chrome);
    if (translucent(tree.colors?.popover)) this.setColor(tree, "popover", alphaOf(tree.colors.popover), b.popover);
    const sheet = find(tree, "sheet");
    if (sheet && translucent(sheet.background) && alphaOf(sheet.background) > 0) this.setDim(tree, alphaOf(sheet.background), b.background);
  }

  // The button's watcher: the system (or Settings) switched light/dark.
  async syncMode() {
    const name = shared("layout");
    if (!name || SHIPPED.has(name)) return;
    const file = `${appHome()}/layouts/${name}.json`;
    const text = await readTextFile(file).catch(() => null);
    if (!text) return;
    const tree = JSON.parse(text);
    if (!translucent(tree.colors?.background) && !translucent(tree.colors?.chrome) && !translucent(tree.colors?.popover)) return;
    const before = JSON.stringify(tree);
    await this.rebase(tree, settings().dark ? "dark" : "light");
    if (JSON.stringify(tree) !== before) await writeTextFile(file, JSON.stringify(tree, null, 2) + "\n", text).catch(() => null);
  }

  // ---- actions ----

  choose(img, cx) {
    const fit = this.current?.fit ?? "cover";
    this.current = img ? { image: img, fit } : null;
    this.save(cx, (tree) => this.setWallpaper(tree, img, fit));
    cx.notify();
  }

  setFit(fit, cx) {
    if (!this.current) return;
    this.current = { ...this.current, fit };
    this.save(cx, (tree) => this.setWallpaper(tree, this.current.image, fit));
    cx.notify();
  }

  pickTheme(mode, name, cx) {
    this.save(cx, async (tree) => {
      const now = tree.theme && typeof tree.theme === "object" ? { ...tree.theme } : { light: "paper", dark: tree.theme ?? "graphite" };
      now[mode] = name;
      tree.theme = now;
      await this.rebase(tree, settings().dark ? "dark" : "light");
    });
  }

  setMode(mode, cx) {
    cx.spawn(async (cx) => {
      const file = `${appHome()}/settings.json`;
      const text = await readTextFile(file).catch(() => null);
      let s = {};
      try { s = text ? JSON.parse(text) : {}; } catch { this.message = "settings.json isn't valid JSON"; cx.notify(); return; }
      if (mode === "system") delete s.appearance; else s.appearance = mode;
      await writeTextFile(file, JSON.stringify(s, null, 2) + "\n", text).catch((e) => { this.message = `Couldn't save: ${e}`; });
      cx.notify();
    });
  }

  reset(cx) {
    this.terminal.set_value(DEFAULTS.terminal); this.panels.set_value(DEFAULTS.panels);
    this.sidebar.set_value(DEFAULTS.sidebar); this.dim.set_value(DEFAULTS.dim);
    this.save(cx, async (tree) => {
      const b = await this.bases(tree, settings().dark ? "dark" : "light");
      tree.terminal_opacity = DEFAULTS.terminal / 100;
      this.setColor(tree, "background", DEFAULTS.panels, b.background);
      this.setColor(tree, "chrome", DEFAULTS.sidebar, b.chrome);
      this.setColor(tree, "popover", menuAlpha(DEFAULTS.panels), b.popover);
      this.setDim(tree, DEFAULTS.dim, b.background);
    });
    cx.notify();
  }

  addImages(cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFiles({ prompt: "Add", multiple: true }).catch(() => null);
      const files = (picked ?? []).filter((f) => IMAGES.test(f));
      if (!files.length) return;
      const r = await exec("cp", ["-n", ...files, `${appHome()}/backgrounds/`]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (r.code !== 0) { this.message = `Couldn't copy: ${r.stderr}`; cx.notify(); return; }
      await this.listImages();
      this.choose(`backgrounds/${files[0].split("/").pop()}`, cx);
    });
  }

  // ---- drawing ----

  button() {
    const t = theme();
    return h_flex().size_full().items_center().justify_center().border_t(1).border_color(t.border)
      .child(div().id("appearance-open").p(4).rounded(6).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Appearance (⌘⇧A)")
        .on_click(() => openOverlay({ mod: "appearance", kind: "popup", width: 380, height: 680, at: "pointer" }))
        .child(svg("mods/appearance/palette.svg").size(15)));
  }

  section(t, title, right) {
    return h_flex().mt(16).mb(6).items_center().justify_between().text_size(11.5).font_medium().text_color(t.dim)
      .child(title).when(Boolean(right), (el) => el.child(right));
  }

  chip(t, id, label, on, onClick) {
    return div().id(id).px(8).h(24).flex().items_center().rounded(6).text_size(12).cursor_pointer().border_1()
      .border_color(on ? t.accent : t.border).when(on, (el) => el.bg(t.selected).text_color(t.foreground))
      .when(!on, (el) => el.text_color(t.muted)).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => onClick(cx)).child(label);
  }

  segment(t, id, options, value, onPick) {
    return h_flex().gap(2).p(2).rounded(7).bg(t.raised).children(options.map(([v, label]) =>
      div().id(`${id}-${v}`).px(8).h(22).flex().items_center().rounded(5).text_size(11.5).cursor_pointer()
        .when(value === v, (el) => el.bg(t.selected).text_color(t.foreground)).when(value !== v, (el) => el.text_color(t.muted))
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => onPick(v, cx)).child(label)));
  }

  tile(t, id, selected, content, onClick, tip) {
    return div().id(id).w(102).h(58).flex_none().rounded(8).overflow_hidden().cursor_pointer()
      .border_2().border_color(selected ? t.accent : t.border).bg(t.raised)
      .hover((s) => s.border_color(selected ? t.accent : t.input)).tooltip(tip)
      .on_click((_e, cx) => onClick(cx)).child(content);
  }

  slider(t, label, state, hint, unit = "%") {
    const value = Math.round(Number(state.value()));
    return v_flex().gap(4).mt(8)
      .child(h_flex().justify_between().text_size(12.5)
        .child(h_flex().gap(6).child(div().text_color(t.foreground).child(label)).child(div().text_size(11).text_color(t.dim).child(hint)))
        .child(div().text_color(t.muted).child(`${value}${unit}`)))
      .child(Slider.new(state).child(
        SliderTrack.new(state).flex().items_center().h(20).w_full().child(
          SliderIndicator.new(state).relative().w_full().h(4).rounded(2).bg(t.border)
            .range_style((fill) => fill.rounded(2).bg(t.accent))
            .child(SliderThumb.new(state).size(14).rounded(7).bg(t.foreground).border_2().border_color(t.accent).ml(-7)))));
  }

  panel() {
    const t = theme();
    const tree = this.tree ?? {};
    const shipped = SHIPPED.has(this.layoutName);
    const selected = this.current?.image ?? null;
    const blur = tree.window_blur === true;
    const mode = settings().appearance === "light" || settings().appearance === "dark" ? settings().appearance : "system";
    const font = typeof tree.font === "string" ? tree.font : null;
    const tiles = [
      this.tile(t, "bg-none", !selected, h_flex().size_full().items_center().justify_center().text_size(11.5).text_color(t.muted).child(blur ? "Glass" : "None"),
        (cx) => this.choose(null, cx), blur ? "No wallpaper: frosted glass" : "No wallpaper"),
      ...this.images.map((img) => this.tile(t, `bg-${img}`, selected === img, image(img).size_full(), (cx) => this.choose(img, cx), img.split("/").pop())),
      this.tile(t, "bg-add", false, v_flex().size_full().items_center().justify_center().gap(2).text_size(11).text_color(t.muted)
        .child(svg("mods/workspace-chrome/plus.svg").size(14)).child("Add image"), (cx) => this.addImages(cx), "Pick images to add"),
    ];
    const themeRow = (m) => h_flex().flex_wrap().gap(6).children(this.themes[m].map((n) =>
      this.chip(t, `theme-${m}-${n}`, pretty(n), themeFor(tree, m) === n, (cx) => this.pickTheme(m, n, cx))));

    return v_flex().id("appearance").size_full().min_h(0).p(16).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center().justify_between()
        .child(v_flex().child(div().text_size(15).font_semibold().child("Appearance"))
          .child(div().text_size(11.5).text_color(t.dim).child(`Layout: ${this.layoutName}`)))
        .when(Boolean(this.overlay), (el) => el.child(div().id("appearance-close").p(4).rounded(5).cursor_pointer().text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeOverlay(this.overlay)).child("✕"))))
      .when(shipped, (el) => el.child(div().mt(10).p(8).rounded(6).bg(t.blocked + "22").text_size(12).text_color(t.blocked)
        .child(`"${this.layoutName}" ships with Herdr and can't be changed. Duplicate it in Settings > Look first.`)))
      .child(v_flex().id("appearance-body").flex_1().min_h(0).overflow_y_scrollbar().pr(4)
        // Wallpaper
        .child(this.section(t, "Wallpaper", selected ? this.segment(t, "fit", [["cover", "Fill"], ["contain", "Fit"]], this.current.fit, (v, cx) => this.setFit(v, cx)) : null))
        .child(h_flex().flex_wrap().gap(8).children(tiles))
        .child(h_flex().mt(10).gap(10).items_center().justify_between()
          .child(v_flex().flex_1().min_w(0).child(div().text_size(12.5).child("Frosted glass")).child(div().text_size(11).text_color(t.dim).child("Blurred desktop when there's no wallpaper")))
          .child(div().flex_none().child(this.segment(t, "blur", [[false, "Off"], [true, "On"]], blur, (v, cx) => this.save(cx, (tr) => this.setBlur(tr, v))))))
        .child(this.slider(t, "Dim wallpaper", this.dim, "darker work area"))
        // Theme
        .child(this.section(t, "Theme", this.segment(t, "mode", [["system", "System"], ["light", "Light"], ["dark", "Dark"]], mode, (v, cx) => this.setMode(v, cx))))
        .child(div().text_size(11).text_color(t.dim).mb(4).child("Dark mode"))
        .child(themeRow("dark"))
        .child(div().text_size(11).text_color(t.dim).mt(8).mb(4).child("Light mode"))
        .child(themeRow("light"))
        // Sounds and notifications
        .child(this.section(t, "Sounds", h_flex().gap(4)
          .child(div().id("snd-test-done").px(6).h(20).flex().items_center().rounded(5).cursor_pointer().text_size(11.5).text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Post a test notification, as when an agent finishes")
            .on_click(() => { playSound("done"); notify({ title: "Agent finished", body: "This is how a finished agent looks.", level: "success" }); }).child("Test done"))
          .child(div().id("snd-test-blocked").px(6).h(20).flex().items_center().rounded(5).cursor_pointer().text_size(11.5).text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Post a test notification, as when an agent needs you")
            .on_click(() => { playSound("blocked"); notify({ title: "Agent needs you", body: "This is how a waiting agent looks.", level: "warning" }); }).child("Test needs you"))))
        .child(this.soundRow(t, "done", "When an agent finishes"))
        .child(this.soundRow(t, "blocked", "When an agent needs you"))
        .child(div().mt(4).text_size(10.5).text_color(t.dim).child("Notifications also go to macOS Notification Center while Herdr isn't in front."))
        // Font
        .child(this.section(t, "Terminal font"))
        .child(h_flex().flex_wrap().gap(6).children(FONTS.map((f) => this.chip(t, `font-${f ?? "default"}`, f ? f.replace("JetBrainsMono Nerd Font Mono", "Nerd Font (icons)") : "Default", font === f,
          (cx) => this.save(cx, (tr) => { if (f) tr.font = f; else delete tr.font; })))))
        .child(this.slider(t, "Size", this.size, "terminals, preview, diff", "px"))
        // Transparency
        .child(this.section(t, "Transparency", div().id("appearance-reset").px(6).h(20).flex().items_center().rounded(5).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.reset(cx)).child("Reset")))
        .child(this.slider(t, "Terminal", this.terminal, "terminals and nvim"))
        .child(this.slider(t, "Panels", this.panels, "panels; menus +20%"))
        .child(this.slider(t, "Sidebar", this.sidebar, "sidebar and tab bar"))
        .child(div().mt(10).mb(4).text_size(11).text_color(t.dim).line_height("16px")
          .child("Lower is more see-through. Sliders save when you let go.")))
      .when(Boolean(this.message), (el) => el.child(div().mt(8).text_size(11.5).text_color(t.ansi1 ?? t.blocked).child(this.message)));
  }

  render() {
    if (this.role === "keys") return div();
    return this.role === "button" ? this.button() : this.panel();
  }
}
