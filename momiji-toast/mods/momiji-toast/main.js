// Momiji notifications: Herdr's toasts (agent done, needs you, errors, anything notify() posts) in
// the momiji look, and the same notification in macOS Notification Center while Herdr isn't the
// front app, so it's seen from anywhere. The layout picks this mod with root `"toast": "momiji-toast"`.
//
// Props are Herdr's toast props: { title, body, level, icon, action, timeout, overlay, fitHeight }.
// A click runs the action (e.g. go to the agent) and dismisses it. Herdr places, sizes and times it.
// Sounds stay Herdr's (settings.json `sounds`), so nothing plays twice.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, exec, checking, window } from "herdr";

// Level -> theme color of the side bar: needs you is ochre, done pine, errors red, the rest maple.
const TONE = { error: "working", warning: "blocked", success: "done", info: "accent" };
const KIND = { error: "Error", warning: "Needs you", success: "Done", info: "" };

// AppleScript reads title and body from argv, so no text is ever spliced into the script.
const NOTIFY = ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)", "-e", "end run"];

export default class MomijiToast extends View {
  init(_props, cx) {
    if (checking()) return;
    const p = props() ?? {};
    // Seen from anywhere: macOS Notification Center, only when Herdr isn't the active app.
    if (window()?.platform === "macos" && window()?.active === false && (p.title || p.body)) {
      const subtitle = KIND[p.level] ? `Herdr · ${KIND[p.level]}` : "Herdr";
      exec("osascript", [...NOTIFY, String(p.title ?? "Herdr"), String(p.body ?? ""), subtitle], { timeout: 10000 }).catch(() => null);
    }
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const tone = t[TONE[p.level] ?? "accent"] ?? t.accent;
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const text = (value) => p.fitHeight
      ? div().child(value)
      : div().truncate().child(typeof value === "string" ? value.split("\n", 1)[0] : value);
    return h_flex()
      .id("momiji-toast")
      .when(p.fitHeight, (el) => el.w_full().min_h(70).flex_none().py(12))
      .when(!p.fitHeight, (el) => el.size_full())
      .pl(0).pr(14).gap(12).items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      // The maple bar: the level's color, full height.
      .child(div().w(4).h_full().flex_none().bg(tone))
      .child(p.icon
        ? div().size(28).flex_none().rounded(7).bg(t.raised).flex().items_center().justify_center().child(image(p.icon).w(16).h(16))
        : div().size(28).flex_none().rounded(7).bg(tone + "22").flex().items_center().justify_center().child(div().size(8).rounded(4).bg(tone)))
      .child(
        v_flex().flex_1().overflow_hidden().gap(1)
          .child(h_flex().gap(6).items_center().min_w(0)
            .child(text(login ? `${login[1]} needs a login: run` : p.title ?? "").font_semibold().text_size(13).text_color(t.foreground))
            .when(Boolean(KIND[p.level]), (el) => el.child(div().flex_none().px(5).rounded(4).bg(tone + "22").text_size(10).text_color(tone).child(KIND[p.level]))))
          .when(!login && Boolean(p.body), (el) => el.child(text(p.body).text_size(12).text_color(t.muted)))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))))
      .child(div().id("toast-close").flex_none().p(3).rounded(4).text_size(11).text_color(t.dim)
        .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip("Dismiss")
        .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(p.overlay); })
        .child("✕"));
  }
}
