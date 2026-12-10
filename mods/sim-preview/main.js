// A live mirror of one booted iOS simulator: a screenshot about once a second, while this panel is the one shown.
// No taps or keys. Devices come from `simctl list devices booted -j` (parsed in devices.js); the frame is a PNG
// renamed over frame.png, which Herdr re-reads when it changes.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, exec, layout, settings, theme, window } from "herdr";
import { readFile } from "fs/promises";
import { parseDevices, deviceState, connectingText } from "./devices.js";

const LIST_MS = 5000, FRAME_MS = 1000, PAD = 14;
const STORED = "sim-device";
const FRAME = "mods/sim-preview/frame.png";
const TMP = "frame.png.tmp"; // renamed over FRAME: exec has no rename, and a rename is one asset change
// PNG: IHDR width and height are big-endian u32 at bytes 16 and 20. readFile gives a Uint8Array (no Buffer methods).
const aspectOf = (path) => readFile(path).then((b) => { const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return v.getUint32(16) / v.getUint32(20); }).catch(() => null);

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Herdr keeps a copy of a shown mod running; this is the panel, and only the shown panel captures.
function shown() {
  if (window()?.visible === false) return false;
  const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
  return Boolean(panel && !panel.hidden && body?.active === "simulator");
}

export default class Simulator extends View {
  init(_props, cx) {
    this.stored = localStorage.getItem(STORED);
    this.devices = undefined; // unchecked; null = not macOS or no xcrun
    this.device = null;
    this.text = null;
    this.picking = false;
    this.width = 300;
    this.height = 400;
    this.error = null;
    this.aspect = null;
    this.frameUdid = null;
    this.frameAt = 0;
    this.busy = false;
    this.closed = false;
    cx.timer.every(LIST_MS, (cx) => this.check(cx));
    this.check(cx);
    cx.spawn((cx) => this.captureLoop(cx));
  }

  async close() { this.closed = true; }

  async check(cx) {
    if (window()?.platform !== "macos") this.devices = null;
    else {
      const r = await exec("xcrun", ["simctl", "list", "devices", "booted", "-j"], { timeout: 10000 }).catch(() => null);
      this.devices = r && r.code === 0 ? parseDevices(r.stdout) : null;
    }
    const { device, text } = deviceState(this.devices, this.stored);
    // Another device: the last picture is not its, so the panel connects again.
    if (device?.udid !== this.device?.udid) {
      this.device = device;
      this.error = null;
      this.aspect = null;
      this.frameUdid = null;
    }
    this.text = text;
    cx.notify();
  }

  // One capture at a time, the next 1 s after the last ends; nothing at all while another panel is shown.
  async captureLoop(cx) {
    while (!this.closed) {
      await cx.sleep(FRAME_MS);
      if (this.closed) return;
      try { if (shown() && !this.busy) await this.capture(cx); } catch {}
    }
  }

  async capture(cx) {
    const device = this.device;
    if (!device || this.busy) return;
    this.busy = true;
    const tmp = `${appHome()}/mods/sim-preview/${TMP}`, frame = `${appHome()}/${FRAME}`;
    try {
      const r = await exec("xcrun", ["simctl", "io", device.udid, "screenshot", "--type=png", tmp], { timeout: 10000 }).catch((e) => ({ code: -1, stderr: String(e?.message ?? e) }));
      const moved = r.code === 0 ? await exec("mv", ["-f", tmp, frame]).catch((e) => ({ code: -1, stderr: String(e?.message ?? e) })) : r;
      // A capture that ended after the picker moved away belongs to no shown device.
      if (this.device?.udid !== device.udid) return;
      if (moved.code !== 0) this.error = (moved.stderr || "Capture failed").split("\n")[0];
      else {
        this.error = null;
        this.frameUdid = device.udid;
        this.frameAt = Date.now();
        this.aspect = await aspectOf(frame);
      }
    } finally {
      this.busy = false;
    }
    cx.notify();
  }

  render(cx) {
    const t = theme();
    return v_flex().id("sim").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      // on_size_change reports window px: the zoom divides it back to panel px.
      .on_size_change((size, cx) => {
        const zoom = settings().zoom || 1, width = size.width / zoom, height = size.height / zoom;
        if (width !== this.width || height !== this.height) { this.width = width; this.height = height; cx.notify(); }
      })
      .when(this.devices?.length > 0, (el) => el.child(this.picker(t)))
      .child(this.page(t));
  }

  page(t) {
    if (this.devices === undefined) return div().flex_1();
    if (this.text) return this.note(t, this.text);
    const device = this.device;
    if (this.error) return this.note(t, this.error, true);
    if (this.frameUdid !== device.udid || !this.aspect) return this.note(t, connectingText(device.name));
    // The panel width, unless that would push the name and the age of the frame under it off the panel.
    // Room below the picker (42 + 1 border, plus the open list: 32 per row up to 220, + 1 border).
    const picker = 43 + (this.picking ? Math.min(32 * this.devices.length, 220) + 1 : 0);
    const avail = Math.max(80, this.height - picker - 2 * PAD - 26);
    const w = Math.max(80, Math.floor(Math.min(this.width - 2 * PAD, avail * this.aspect))), h = Math.round(w / this.aspect);
    const age = Math.max(0, Math.round((Date.now() - this.frameAt) / 1000));
    return v_flex().flex_1().min_h(0).pt(PAD).items_center()
      .child(image(FRAME).w(w).h(h).flex_none())
      .child(h_flex().pt(8).text_size(11.5).gap(4)
        .child(div().text_color(t.foreground).child(device.name))
        .child(div().text_color(t.dim).child(`· ${age}s ago`)));
  }

  note(t, text, retry) {
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(10).p(20)
      .child(div().text_center().text_size(12.5).text_color(t.muted).child(text))
      .when(Boolean(retry), (el) => el.child(h_flex().id("sim-retry").h(26).px(12).rounded(6).border_1().border_color(t.border).bg(t.surface)
        .cursor_pointer().text_size(12).hover((s) => s.bg(t.hover))
        // Clears the error only: the capture loop takes the next frame, with its visibility check and 1 s gap.
        // frameUdid cleared too: until a new frame lands the panel says Connecting, not the stale picture.
        .on_click((_e, cx) => { this.error = null; this.frameUdid = null; cx.notify(); }).child("RETRY")));
  }

  picker(t) {
    const open = this.picking, now = this.device;
    return v_flex().flex_none()
      .child(h_flex().id("sim-picker").h(42).flex_none().px(PAD).gap(8).items_center().border_b(1).border_color(t.border).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.picking = !open; cx.notify(); })
        .child(div().font_semibold().child("Simulator"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(now ? t.foreground : t.dim).child(now?.label ?? "No device"))
        .child(div().text_color(t.dim).child("▾")))
      .when(open, (el) => el.child(v_flex().id("sim-devices").flex_none().max_h(220).overflow_y_scrollbar().border_b(1).border_color(t.border)
        .children(this.devices.map((d) => h_flex().id(`sim-${d.udid}`).h(32).flex_none().px(PAD).gap(8).items_center().cursor_pointer()
          .when(d.udid === now?.udid, (item) => item.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            this.stored = d.udid;
            localStorage.setItem(STORED, d.udid);
            this.device = d;
            this.picking = false;
            this.error = null;
            this.aspect = null;
            this.frameUdid = null;
            cx.notify();
          })
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(d.label))))));
  }
}
