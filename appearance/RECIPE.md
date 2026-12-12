# Appearance

A palette button beside This computer that opens one popup for the look of the shown layout: wallpaper, frosted glass, dimming, themes for light and dark mode, the terminal font and size, notification sounds, and how see-through terminals, panels, menus and the sidebar are. It also gives the layout a Focus mode (⌘⇧F) that leaves only the terminals.

![Appearance](preview.png)

## What you see

- **Footer button**: a 34px block at the end of the sidebar footer, with a 15px palette icon in `muted` and the tooltip "Appearance (⌘⇧A)".
- **Popup**: 380 × 680 on `popover`, titled "Appearance", with "Layout: <name>" under it and ✕. Sections scroll:
  - **Wallpaper**: 102×58 tiles, None (or "Glass"), every image in `backgrounds/`, and "+ Add image". The chosen one has a 2px `accent` border. Fill / Fit sit on the right.
  - **Frosted glass** Off / On, and the **Dim wallpaper** slider.
  - **Theme**: System / Light / Dark, then a chip row of dark themes and one of light themes (built-in ones and `themes/*.json`, split by background brightness).
  - **Sounds**: "When an agent finishes" and "When an agent needs you", each a row of Default, the MP3s in `sounds/`, and "+ Add…". "Test done" and "Test needs you" sit in the header.
  - **Terminal font**: Default, Nerd Font (icons), JetBrains Mono, Geist Mono, SF Mono, Menlo; and a Size slider, 10–22px.
  - **Transparency**: sliders for Terminal, Panels ("menus +20%") and Sidebar, and Reset.
- Sliders are a 4px `border` track with an `accent` fill and a 14px thumb.

## How it behaves

- **What it writes**: it edits `layouts/<shown>.json` with `writeTextFile(path, text, theTextJustRead)`, retrying once if Herdr wrote meanwhile. Sliders save on release. Herdr's own layouts are refused with a note to duplicate first.
- **Wallpaper**:
  - sets root `background: {image, fit}`;
  - a wallpaper (or glass) clears the fills that would hide it: `sheet`, the `main` tab block and its pane frames, and gives a bare `files` block `"background": "background"`.
- **Frosted glass**: sets `window_blur`, and with no image a transparent `background` and `colors.canvas`.
- **Dim wallpaper**: the `sheet` fill is the theme background at that alpha.
- **Transparency**:
  - Terminal: `terminal_opacity`;
  - Panels: `colors.background`;
  - menus: `colors.popover` at Panels + 20%;
  - Sidebar: `colors.chrome`.
  - The base color comes from the theme file of the mode on screen. Layout `colors` apply in both modes, so the footer button watches `settings().dark` and rewrites the base colors when the mode changes, keeping each alpha.
- **Theme**: sets root `theme: {light, dark}`. System / Light / Dark set settings.json `appearance`.
- **Sounds**: set settings.json `sounds.done` / `sounds.blocked` and play the choice. "+ Add…" copies an MP3, or converts other audio with `afconvert` + `lame`, into `sounds/`.
- **Focus mode**: the layout's `focus` switch (Settings > Look). ⌘⇧F and the palette entry run `appearance.focus`, which flips settings.json `layouts.<layout>.focus`. That command is taken by an invisible floating block of this mod, so it still works while the sidebar is hidden.

## Built from

- `mods/appearance/main.js` and `palette.svg`. Roles from props:
  - `role: "button"`: the footer button;
  - `role: "keys"`: the floating command taker, which renders nothing;
  - none: the popup.
- **Layout additions** (see the Momiji layout):
  - the footer row `sidebar-footer` = sheet-side `part: foot` + `{"id": "appearance-button", "size": {"px": 34}, "content": {"mod": "appearance", "props": {"role": "button"}}}`;
  - root `floating: [{"id": "appearance-keys", "content": {"mod": "appearance", "props": {"role": "keys"}}, "edge": "bottom", "align": "start"}]`;
  - option `focus`: a switch whose `set.on` hides `sidebar`, the tab block and `panel`, and shows `sheet-left-margin`.
- **Herdr APIs**: `readTextFile`, `writeTextFile`, `pickFiles`, `watchFolder(backgrounds/)`, `playSound`, `notify`, `settings()`, `shared("layout")`, `nextCommand`, `openOverlay`; `Slider` from gpui-base.
- **Programs**: `ls`, `cp`, `mkdir`, `/usr/bin/afconvert`, `/opt/homebrew/bin/lame`.
- **Keys**: `keys.json`, ⌘⇧A opens it and ⌘⇧F toggles Focus mode.

## Watch out

- **Sliders**: read the value from the `SliderState` in the handlers. The release callback's own arguments aren't the value, and a missing number once wrote `terminal_opacity: null`. Never write a non-number.
- **Option conflicts**: an older layout option that sets `terminal_opacity` overrides the panel; it removes `options.transparency`.
- **Sounds**: Herdr's `playSound` plays MP3, and Apple's system sounds aren't included. Convert your own: `afconvert -f WAVE -d LEI16 /System/Library/Sounds/Glass.aiff g.wav && lame g.wav ~/.config/herdr-app/sounds/Glass.mp3`.
- **Focus mode and dragging**: Focus mode hides the tab bar, the window's drag area.

## Done when

- `herdr-app check mods/appearance` passes, and the button opens the popup with the shown layout's current values.
- Choosing a wallpaper shows it behind see-through terminals.
- The Terminal slider changes `terminal_opacity` on release, and nothing else.
- Switching macOS to light mode rebases the panel colors on the light theme.
- ⌘⇧F hides the sidebar, tab bar and panels, and ⌘⇧F again brings them back.
- Choosing a sound plays it and "Test done" posts a toast with it.
