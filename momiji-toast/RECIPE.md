# Momiji Toast

Herdr's notifications, such as an agent finishing, an agent waiting on you, errors, and anything `notify()` posts, in a quieter card with a colored edge. While Herdr isn't the front app, the same notification also goes to macOS Notification Center, so you see it from anywhere.

![Momiji Toast](preview.png)

## What you see

- The toast Herdr places (size, spot and timing are Herdr's), filled with `popover`:
  - a 4px bar down the left edge: `done` for success, `blocked` for warning (needs you), `working` for error, `accent` otherwise;
  - a 28px rounded tile with the notification's icon, or a dot in the bar's color;
  - the title in 13px semibold, a pill "Done" / "Needs you" / "Error" in the bar's color, the body in 12px `muted` on one line (wrapped when Herdr asks for `fitHeight`), and a ✕ on the right.
- In Notification Center: the title, the body, and a subtitle "Herdr · Done" or similar.

## How it behaves

- Clicking runs the notification's action (e.g. `agent.focus`) and dismisses it. ✕ only dismisses it.
- When Herdr isn't the active app (`window().active === false` on macOS), the toast also runs `osascript` `display notification`, with the title, body and subtitle passed as arguments, never spliced into the script.
- "needs login" notices keep Herdr's Copy button for the `hc machine login` command.
- Sounds stay Herdr's (settings.json `sounds`), so nothing plays twice.

## Built from

- `mods/momiji-toast/main.js`, picked by the layout root: `"toast": "momiji-toast"`.
- **Props**: Herdr's toast props `{title, body, level, icon, action, timeout, overlay, fitHeight}`.
- **Herdr APIs**: `run`, `closeOverlay`, `exec("osascript", …)`, `window()`, `theme()`.

## Watch out

- The Notification Center copy appears once per toast. Its sound is left off on purpose.
- The first `osascript` notification may ask macOS for permission ("Script Editor" or the terminal app).

## Done when

- `herdr-app check mods/momiji-toast` passes, and `notify({title: "Done", level: "success"})` from any mod shows the toast with a `done`-colored edge and a "Done" pill.
- With another app in front, an agent finishing shows a macOS notification.
- Clicking the toast goes to the agent.
