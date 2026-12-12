# Momiji

A Herdr layout in the colors of an ink-wash autumn scene: a warm charcoal-to-oxblood gradient (or your own wallpaper) shows through see-through terminals, sidebar, panels and menus, with maple red as the one accent. It comes with five mods:
- Project Agents (agents grouped by project);
- AI Usage (every AI tool's limits);
- Appearance (wallpaper, themes, sounds and transparency in one popup, plus Focus mode);
- Momiji Pane (pane headers with each agent's cost);
- Momiji Toast (notifications, also in Notification Center).

![Momiji](preview.png)

## What you see

- **Whole window**: a gradient, `#2b1315` to `#0d0b0c` at 160°, behind everything. Pick your own picture in Appearance (⌘⇧A) to replace it; a dark one works best.
- **Sidebar** (268px, `chrome` at 55%), from top to bottom:
  - sheet-side's top;
  - **AI Usage** (`usage-side`);
  - Spaces (sheet-side);
  - **Project Agents** (`agents`);
  - a footer of This computer plus the **Appearance** button.
- **Tab bar** (`tabs`, 46px): sheet-tabs.
- **Work area**:
  - terminals at `terminal_opacity` 0.45;
  - split panes are 8px-rounded cards, 6px apart, with a 1px `#ffffff12` border and an `accent` focus line, and an 8% veil on the others;
  - pane headers are **Momiji Pane**.
- **Files / Changes** (368px): Herdr's own, on `background` at 60%. Menus and dialogs use `popover` at 80%.
- **Themes**:
  - `japan-dark`: background `#161314`, text `#d8d3cf`, accent `#d8463f`, selection `#4a2427`, muted ink ANSI;
  - `japan-light`: washi `#f3eee4`, ink `#2a2422`, maple `#b8322c`;
  - it follows macOS light and dark.
- **Notifications**: Momiji Toast.

## How it behaves

- **Agent status colors**: working `#e0524b`, blocked (needs you) `#cfa86c`, done `#8a9e7e`, idle `#8496aa`.
- **Settings > Look > Focus mode** (or ⌘⇧F) hides the sidebar, tab bar and panels, leaving only the terminals on the wallpaper. The window can't be dragged meanwhile.
- **Keys**:
  - ⌘⇧A: Appearance;
  - ⌘⇧N: a new agent in this project;
  - ⌘⇧F: Focus mode.
- The other options (pane gaps, sidebar button, space marks, helpers) work as in Herdr's `main`.

## Built from

- **Files**:
  - `layouts/momiji.json`, from Herdr's `main` (0.1.21);
  - `themes/japan-dark.json`, `themes/japan-light.json`;
  - `mods/{project-agents, ai-usage, appearance, momiji-pane, momiji-toast}` (each also has its own folder and recipe in this repo);
  - `keys.json`.
- **Root**:
  - `background: {gradient: ["#2b1315", "#0d0b0c"], angle: 160}`, `theme: {light: "japan-light", dark: "japan-dark"}`, `terminal_opacity: 0.45`;
  - `colors: {chrome: "#100d0e8c", background: "#16131499", popover: "#1e191acc"}`;
  - `toast: "momiji-toast"`;
  - `floating: [appearance-keys]`;
  - option `focus`.
- **Nodes**:
  - `sheet` and the `main` tab block are transparent;
  - the `main` pane style has `gap` 6, `radius` 8, a `#ffffff12` border, an `accent` focus line and `veil` 0.08;
  - the `files` block has `"background": "background"`.
- **Shipped mods**: sheet-side, sheet-tabs, files, changes.

## Watch out

- **Wallpaper**: none is included, only the gradient. Add pictures with Appearance's "+ Add image" (they go to `~/.config/herdr-app/backgrounds/`).
- **Claude limits and costs**: need the statusline in `ai-usage/extras/claude-statusline/` (see AI Usage's recipe).
- **Your own Herdr layouts only**: Appearance edits the shown layout file, never Herdr's own layouts.
- **Translucency**: `colors.background` is translucent, so every mod that paints `background` shows the wallpaper. Programs that paint their own background (a TUI colorscheme) stay solid unless they leave it to the terminal.
- **Updates**: the copy doesn't follow Herdr's updates to `main`.

## Done when

- `layout.switch {name: "momiji"}` shows the gradient behind the sidebar, tab bar and terminals, with no errors in `herdr-app status`.
- The sidebar shows AI Usage, Spaces, Projects and the Appearance button.
- ⌘⇧F hides everything but the terminals, and ⌘⇧F again brings it back.
- Switching macOS to light mode switches to `japan-light`, with the panels still see-through.
