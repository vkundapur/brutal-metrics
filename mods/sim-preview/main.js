// Modified for brutal-metrics (2026-12-10): paths, shared keys and the pane marker renamed from over9k-preview.
// Modified for brutal-metrics (2026-12-10): the iPhone's own frame from Xcode, drawn around the stream.
// The Simulator panel: what you're building, live, beside the panes. Two
// sources, picked at the left of its bar:
//   Web: a page (your dev server, usually) in a headless Chrome of its own
//        (web.js). Click, scroll and type in it as in a browser.
//   App: an iOS simulator or Android emulator (devices.js). Click to tap, drag
//        to swipe, type with your keyboard.
// It runs as the brutal-metrics layout's child of the "panel-body" stack (mod
// place "none", no props): always on show, with neither the side/full buttons
// nor the close button, and the tabs mod's Simulator button shows the panel.
// Each space keeps its own address and source (shared "sim-preview").
//
// Frames go to another mod's folder (sim-preview-screen): Herdr refreshes
// images under mods/ when they change, but a write inside this mod's own folder
// would reload this mod. A changed image keeps its old picture for ~110 ms
// (measured: 100 to 135), then reloads, blank for ~40 ms meanwhile. So frames
// rotate through a ring of files stacked under the one on show, and each moves
// to the top once Herdr has let go of its last picture: the frame under it
// shows until its own is up, ~0.19 s after it arrived. That wait is Herdr's;
// a file shown the moment it is written is up in ~0.05 s, but Herdr reloads
// it all the same ~110 ms later, and it flickers. The ring, the stream reader
// and the device half are adapted from Herdr Simulator (MIT, see
// LICENSE-herdr-simulator.txt).
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, appHome, shared, setShared, nextCommand, props, layout, window, spaces, run, checking, exec } from "herdr";
import net from "net";
import { writeFile } from "fs/promises";
import { Buffer } from "buffer";
import { WebSession, address, shortAddress, keyFields, devServers } from "./web.js";
import { PLATFORMS, platformOf, listDevices, headerEnd, imageAspect } from "./devices.js";
import { frameLayout } from "./frames.js";
import { serveSim, keyUsages, touchEdge } from "./serve-sim.js";

const RING = 10;
// Sooner, and a slot can go on show with the picture it had RING frames ago.
const RELOAD_MS = 140;
// At most a frame every 30 ms: a file in the ring is rewritten (RING - 1) frames
// after its last write at the soonest, well after it stopped being on show.
const FRAME_MS = 30;
const frameFiles = (set) => Array.from({ length: RING }, (_, i) => `mods/sim-preview-screen/${set}-${i}.jpg`);
// The device body from Xcode, written once per iPhone and shown behind the stream.
const chromeFile = (id) => `mods/sim-preview-screen/chrome-${id}.png`;
// Frame descriptors already fetched, by device id: one fetch per device, not per stream.
const chromes = new Map();
const STATE = "sim-preview";
// Each view's tab in the preview's browser, so a tab left behind is closed.
const TABS = "sim-preview.tabs";
// Slots taken by open panes. globalThis is shared by every copy and starts
// empty when Herdr does.
const paneSlots = () => (globalThis.__simPreviewPanes ??= new Set());

const ROW = 30;
const TOOL = 26;
const PAD = 8;
const GAP = 8;
const BEZEL = 5;
const ICONS = "mods/sim-preview/icons";
// Pixels per line, for a wheel that reports lines.
const LINE = 40;
// The HID consumer page, where volume up is 233 and down 234.
const CONSUMER = 12;
// A phone's page, for the web source's phone size.
const PHONE = { width: 390, height: 844 };
// The most device pixels a web frame has: more costs memory in every ring file.
const MAX_PIXELS = 3.2e6;

const DEVICE_BUTTONS = [
  { id: "home", icon: "house", tip: "Home", press: (input) => input.button("home") },
  { id: "lock", icon: "lock", tip: "Lock", press: (input) => input.button("lock") },
  // One button for both volume keys: click or scroll up raises, right-click or scroll down lowers.
  { id: "volume", icon: "volume-2", tip: "click or scroll up to raise, right-click or scroll down to lower",
    press: (input) => input.hid(CONSUMER, 233), lower: (input) => input.hid(CONSUMER, 234) },
  { id: "rotate", icon: "rotate-ccw", tip: "Rotate", press: (input) => input.rotate() },
  { id: "keyboard", icon: "keyboard", tip: "Show or hide the software keyboard", press: (input) => input.softwareKeyboard(), only: "ios" },
];

const sleep = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Whether two frames are the same bytes, four at a time (slices start aligned).
function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const words = a.byteOffset % 4 || b.byteOffset % 4 ? 0 : a.length >> 2;
  const x = new Uint32Array(a.buffer, a.byteOffset, words), y = new Uint32Array(b.buffer, b.byteOffset, words);
  for (let i = 0; i < words; i++) if (x[i] !== y[i]) return false;
  for (let i = words << 2; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// The pointer as a 0..1 fraction of the element it is over.
function fraction(e) {
  const p = e.local_position;
  const b = e.bounds;
  return p && b ? { x: clamp(p.x / b.width, 0, 1), y: clamp(p.y / b.height, 0, 1) } : null;
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function claimPaneSlot() {
  const taken = paneSlots();
  for (let i = 1; ; i++) {
    if (!taken.has(`pane-${i}`)) {
      taken.add(`pane-${i}`);
      return `pane-${i}`;
    }
  }
}

// The device's frame from the helper, from its descriptor to its PNG on disk:
// null for Android and for an Apple device whose helper has no chrome for it.
async function fetchChrome(device, base) {
  // The grid API sits at the helper's root, not under its /helper/<udid> path.
  const root = new URL(base).origin;
  if (device.platform !== "ios") return null;
  const api = await (await fetch(`${root}/grid/api`)).json();
  const chrome = api.devices?.find((d) => d.device === device.id)?.chrome ?? null;
  if (!chrome?.identifier || !chrome.compositeImage) return null;
  const query = `chrome=${encodeURIComponent(chrome.identifier)}&image=${encodeURIComponent(chrome.compositeImage)}`;
  // Herdr's fetch reads text only, so curl writes the PNG.
  const r = await exec("curl", ["-sf", "-o", `${appHome()}/${chromeFile(chrome.identifier)}`, `${root}/grid/api/devicekit-chrome?${query}`]);
  if (r.code !== 0) return null;
  return chrome;
}

// Base64 to bytes: Buffer's, else by hand.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
let b64Table = null;
function fromBase64(text) {
  try {
    const b = Buffer.from(text, "base64");
    // A Buffer that ignored the encoding is as long as the text.
    if (b.length && b.length < text.length) return b;
  } catch {}
  if (!b64Table) { b64Table = new Uint8Array(128); for (let i = 0; i < 64; i++) b64Table[B64.charCodeAt(i)] = i; }
  let len = text.length;
  while (len && text[len - 1] === "=") len--;
  const out = new Uint8Array((len * 3) >> 2);
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < len; i++) {
    acc = (acc << 6) | b64Table[text.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return out;
}

// Where the layout shows this view, and what the tab bar's button does.
function places() {
  const root = layout();
  const panel = findNode(root, "panel"), body = findNode(root, "panel-body"), main = findNode(root, "work-main");
  const has = { side: Boolean(findNode(body, "preview")), full: Boolean(findNode(main, "preview-full")) };
  const side = has.side && panel && !panel.hidden && body?.active === "preview";
  const full = has.full && main?.active === "preview-full";
  return { has, side, full };
}
function showPlace(mode) {
  const at = places();
  setShared(STATE, { ...(shared(STATE) ?? {}), mode });
  if (mode === "full") {
    if (at.side) run("layout.hide", { id: "panel" });
    run("layout.select", { stack: "work-main", child: "preview-full" });
  } else {
    if (at.full) run("layout.select", { stack: "work-main", child: "main" });
    run("layout.select", { stack: "panel-body", child: "preview" });
    run("layout.show", { id: "panel" });
  }
}
function hidePlace(mode) {
  if (mode === "full") run("layout.select", { stack: "work-main", child: "main" });
  else run("layout.hide", { id: "panel" });
}

export default class Preview extends View {
  init(_props, cx) {
    // "side" or "full" in the layout, else a pane's own slot.
    this.place = ["side", "full"].includes(props()?.view) ? props().view : null;
    this.view = this.place ?? claimPaneSlot();
    this.frames = frameFiles(this.view);
    // Indexes into this.frames, bottom to top; the last is on show.
    this.stack = this.frames.map((_, i) => i);
    this.next = 0;
    this.due = 0;
    this.size = { width: 360, height: 720 };
    this.focus = cx.focus_handle();
    this.closed = false;
    // phase: idle | no-url | starting | unreachable | live | error, and for a
    // device: no-device | shutdown | booting | stopping | repairing | starting | live.
    this.phase = { kind: "idle" };

    // Web.
    this.web = null; // the tab's session
    this.viewport = null; // { width, height, scale, mobile } the page has now
    this.going = null; // the address the tab was last sent to
    this.navId = 0; // that navigation's command, whose result says whether it loaded
    this.mainFrame = null;
    this.retryAt = 0;
    this.copyId = 0;
    this.servers = [];
    this.typing = false;
    this.pressed = null; // the mouse button held on the page
    this.input = InputState.new({ placeholder: "localhost:3000" });
    this.input.on("submit", (_e, cx) => { this.setUrl(this.input.value()); this.focus.focus(); cx.notify(); });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", (_e, cx) => { this.typing = false; this.fillBar(); cx.notify(); });

    // App.
    this.aspect = 1260 / 2736;
    this.touch = null; // the pressed point of the gesture in progress
    this.keys = new Map(); // held key usage -> the modifier usages pressed with it
    this.devices = [];
    this.picking = false;
    this.booting = new Set();
    this.stopping = new Set(); // asked to shut down, until the list stops calling them booted
    this.repairing = null;
    this.session = null;
    this.socket = null;
    this.chrome = null; // the descriptor of the frame drawn around the stream, when there is one
    this.volume = null; // { level, max } of the media volume, when readable (Android)

    // The tab and space on show when the full view opened: another one means
    // you went somewhere, so the panes come back.
    this.cameFrom = null;
    this.hiddenSince = 0;
    this.fillBar();
    if (checking()) return;
    cx.spawn((cx) => this.run(cx));
    cx.timer.every(400, (cx) => this.sync(cx));
    cx.timer.every(5000, (cx) => { if (this.phase.kind === "live" && this.session) this.readVolume(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "focus") this.focus.focus();
        cx.notify();
      }
    });
  }

  async close() {
    this.closed = true;
    paneSlots().delete(this.view);
    this.socket?.close();
    const web = this.web;
    this.web = null;
    await Promise.all([web?.close(), this.release()]);
  }

  // The shown space's own choices.
  space() { return spaces().find((p) => p.active) ?? null; }
  state() { return shared(STATE) ?? {}; }
  mine() { return this.state().spaces?.[this.space()?.id] ?? {}; }
  put(patch) {
    const s = this.state(), id = this.space()?.id;
    if (!id) return;
    setShared(STATE, { ...s, spaces: { ...(s.spaces ?? {}), [id]: { ...(s.spaces?.[id] ?? {}), ...patch } } });
  }
  source() { return this.mine().source === "web" ? "web" : "app"; } // brutal-metrics: the Simulator tab opens on the device
  url() { return this.mine().url || null; }
  phone() { return Boolean(this.mine().phone); }

  setUrl(text) {
    const url = address(text);
    this.put({ url });
    this.retryAt = 0;
  }
  // The bar shows where the page is, unless you're typing in it.
  fillBar() {
    if (this.typing) return;
    const text = shortAddress(this.url());
    if (this.input.value() !== text) this.input.set_value(text);
  }

  // Herdr keeps a copy running once it has shown, so this one goes on while its
  // place is closed or showing something else; it stops streaming then. A pane
  // can't tell whether its tab shows, so panes always stream.
  hidden() {
    if (window()?.visible === false) return true;
    if (!this.place) return false;
    return !places()[this.place];
  }

  set(phase, cx) {
    this.phase = phase;
    if (phase.kind !== "live") {
      this.touch = null;
      this.keys.clear();
    }
    cx.notify();
  }

  async run(cx) {
    while (!this.closed) {
      try {
        if (this.hidden()) {
          this.socket?.close();
          this.paused = true;
          await sleep(cx, 400);
          continue;
        }
        // Another source: the last one's picture and state go first.
        if (this.source() !== this.ran) { this.ran = this.source(); this.set({ kind: "idle" }, cx); }
        if (this.source() === "web") {
          // The device's stream helper ends with its turn.
          if (this.session) await this.release();
          await this.runWeb(cx);
        } else await this.runDevice(cx);
      } catch (e) {
        if (this.closed) return;
        this.set({ kind: "error", message: String(e?.message ?? e) }, cx);
        await sleep(cx, 4000);
      }
    }
  }

  // Every 400 ms: what a loop waiting on its stream can't see for itself.
  sync(cx) {
    const hidden = this.hidden();
    const now = Date.now();
    if (hidden) this.hiddenSince ||= now; else this.hiddenSince = 0;
    this.fillBar();
    // The full view: a tab or space other than the one it opened over.
    if (this.place === "full") {
      const space = this.space(), here = `${space?.id}/${space?.tabs?.find((x) => x.active)?.id}`;
      if (hidden) this.cameFrom = null;
      else if (this.cameFrom == null) this.cameFrom = here;
      else if (this.cameFrom !== here) { this.cameFrom = null; hidePlace("full"); return; }
    }
    const web = this.web;
    if (web) {
      const gone = this.source() !== "web" || !this.url();
      // Its tab closes when it's no longer wanted, or after two minutes unseen.
      if (gone || (hidden && now - this.hiddenSince > 120000)) { this.web = null; web.close(); return; }
      if (hidden !== !web.casting) web.cast(!hidden);
      if (hidden) return;
      this.fit(web);
      const url = this.url();
      if (url !== this.going) this.go(web, url, cx);
      else if (this.retryAt && now >= this.retryAt) { this.retryAt = 0; this.navId = web.navigate(url); }
    } else if (!hidden && this.session && this.source() !== "app") this.socket?.close();
  }

  // ---- Web ----

  // The space the page has, in logical pixels.
  area() {
    return { width: Math.max(160, Math.floor(this.size.width - 2 * PAD)), height: Math.max(160, Math.floor(this.size.height - this.barHeight() - 2 * PAD - GAP)) };
  }
  // Too narrow for one row: the address gets a row of its own, and the device
  // picker and the device's buttons one each.
  narrow() { return this.size.width < 460; }
  barRows() { return !this.narrow() ? 1 : this.source() === "web" ? 2 : 3; }
  barHeight() { return this.barRows() * ROW + (this.barRows() - 1) * 6; }
  // The page's size: the area's, or a phone's.
  wanted() {
    const a = this.area(), mobile = this.phone();
    const width = mobile ? PHONE.width : a.width, height = mobile ? PHONE.height : a.height;
    const dpr = window()?.scale_factor ?? (window()?.platform === "macos" ? 2 : 1);
    const scale = Math.max(1, Math.min(dpr, Math.floor(Math.sqrt(MAX_PIXELS / (width * height)) * 4) / 4));
    return { width, height, scale, mobile };
  }
  fit(web) {
    const w = this.wanted(), v = this.viewport;
    if (v && v.width === w.width && v.height === w.height && v.scale === w.scale && v.mobile === w.mobile) return;
    // A drag of the panel's edge settles first: sized on the second look alike.
    const key = `${w.width}x${w.height}x${w.scale}x${w.mobile}`;
    if (v && this.fitting !== key) { this.fitting = key; return; }
    this.fitting = null;
    this.viewport = w;
    web.resize(w.width, w.height, w.scale, w.mobile);
  }

  go(web, url, cx) {
    this.going = url;
    this.retryAt = 0;
    this.navId = web.navigate(url);
    if (this.phase.kind !== "live") this.set({ kind: "starting", url }, cx);
    this.fillBar();
  }

  async runWeb(cx) {
    const url = this.url();
    if (!url) {
      this.servers = await devServers(this.space()?.folder);
      this.set({ kind: "no-url" }, cx);
      await sleep(cx, 2000);
      return;
    }
    this.set({ kind: "starting", url }, cx);
    const web = await WebSession.open(shared(TABS)?.[this.view]);
    setShared(TABS, { ...(shared(TABS) ?? {}), [this.view]: web.id });
    if (this.closed) return void web.close();
    this.web = web;
    this.viewport = null;
    this.mainFrame = null;
    this.pressed = null;
    try {
      web.send("Page.enable");
      this.fit(web);
      web.cast(true);
      this.go(web, url, cx);
      for (;;) {
        const m = await web.read();
        if (this.web !== web) break;
        await this.webMessage(web, m, cx);
      }
    } catch (e) {
      // Closed here (another source, no address, the view going): not an error.
      if (this.web === web) throw e;
    } finally {
      if (this.web === web) this.web = null;
      await web.close();
    }
  }

  async webMessage(web, m, cx) {
    if (m.method === "Page.screencastFrame") {
      web.send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
      const now = Date.now();
      // Chrome's own "can't be reached" page stays off screen.
      if (this.retryAt || now < this.due) return;
      this.due = Math.max(this.due, now - FRAME_MS) + FRAME_MS;
      await this.show(fromBase64(m.params.data), cx);
      if (this.phase.kind !== "live") this.set({ kind: "live" }, cx);
    } else if (m.id && m.id === this.navId) {
      const failed = m.result?.errorText;
      if (failed && failed !== "net::ERR_ABORTED") {
        this.retryAt = Date.now() + 2000;
        this.set({ kind: "unreachable", url: this.going }, cx);
      }
    } else if (m.id && m.id === this.copyId) {
      const text = m.result?.result?.value;
      if (text) cx.write_to_clipboard(text);
    } else if (m.method === "Page.frameNavigated" && !m.params.frame.parentId) {
      this.mainFrame = m.params.frame.id;
      this.moved(m.params.frame.url, cx);
    } else if (m.method === "Page.navigatedWithinDocument" && m.params.frameId === this.mainFrame) {
      this.moved(m.params.url, cx);
    }
  }

  // The page went somewhere itself (a link, a redirect): the space keeps it.
  moved(url, cx) {
    if (!/^https?:|^file:/.test(url) || url === this.going) return;
    this.going = url;
    this.put({ url });
    this.fillBar();
    cx.notify();
  }

  // A point on the screen as the page's CSS pixels.
  at(e) {
    const p = fraction(e), v = this.viewport;
    return p && v ? { x: Math.round(p.x * v.width), y: Math.round(p.y * v.height) } : null;
  }

  webKeyDown(e, cx) {
    const web = this.web;
    if (!web) return;
    const mac = window()?.platform === "macos";
    const chord = mac ? e.modifiers.platform : e.modifiers.control && !e.modifiers.alt;
    if (chord) {
      const k = e.key;
      if (k === "v") { const text = cx.read_from_clipboard(); if (text) web.insert(text); }
      else if (k === "c" || k === "x") { this.copyId = web.send("Runtime.evaluate", { expression: "String(window.getSelection())", returnByValue: true }); if (k === "x") web.key("rawKeyDown", { key: "x", code: "KeyX", windowsVirtualKeyCode: 88 }, ["cut"]); }
      else if (k === "a") web.key("rawKeyDown", { key: "a", code: "KeyA", windowsVirtualKeyCode: 65 }, ["selectAll"]);
      else if (k === "z") web.key("rawKeyDown", { key: "z", code: "KeyZ", windowsVirtualKeyCode: 90 }, [e.modifiers.shift ? "redo" : "undo"]);
      else if (k === "r") web.reload();
      else if (k === "l") this.input.focus();
      else if (k === "[" || k === "left") web.history(-1);
      else if (k === "]" || k === "right") web.history(1);
      // Any other chord stays Herdr's.
      else return;
      cx.stop_propagation();
      return;
    }
    if (e.modifiers.platform) return;
    const f = keyFields(e);
    if (!f) return;
    cx.stop_propagation();
    web.key(f.text ? "keyDown" : "rawKeyDown", f);
  }

  webKeyUp(e, cx) {
    const web = this.web;
    if (!web || e.modifiers.platform) return;
    const f = keyFields(e);
    if (!f) return;
    cx.stop_propagation();
    web.key("keyUp", { ...f, text: undefined });
  }

  webScreen(t, w, h) {
    const down = (button) => (e) => {
      this.focus.focus();
      const p = this.at(e);
      if (!p || !this.web) return;
      this.pressed = button;
      this.web.mouse("mousePressed", p, { button, clicks: e.click_count ?? 1, modifiers: e.modifiers });
    };
    const up = (button) => (e) => {
      const p = this.at(e);
      if (!p || !this.web || this.pressed !== button) return;
      this.pressed = null;
      this.last = p;
      this.web.mouse("mouseReleased", p, { button, clicks: e.click_count ?? 1, modifiers: e.modifiers });
    };
    return div().id("page").relative().w(w).h(h).rounded(8).overflow_hidden()
      .children(this.stack.map((i) => image(this.frames[i]).absolute().top(0).left(0).w(w).h(h)))
      .on_mouse_down("left", down("left")).on_mouse_up("left", up("left"))
      .on_mouse_down("right", down("right")).on_mouse_up("right", up("right"))
      .on_mouse_move((e) => {
        const p = this.at(e);
        if (!p || !this.web) return;
        this.last = p;
        this.web.mouse("mouseMoved", p, { button: this.pressed ?? "none", modifiers: e.modifiers });
      })
      // Let go outside the page: the press ends where the pointer last was.
      .on_hover((hovered) => {
        if (hovered || !this.pressed || !this.web) return;
        this.web.mouse("mouseReleased", this.last ?? { x: 0, y: 0 }, { button: this.pressed, clicks: 1 });
        this.pressed = null;
      })
      .on_scroll_wheel((e) => {
        const p = this.at(e);
        if (!p || !this.web) return;
        const d = e.delta_lines ? { x: e.delta_lines.x * LINE, y: e.delta_lines.y * LINE } : e.delta;
        this.web.wheel(p, -d.x, -d.y, e.modifiers);
      });
  }

  // ---- App ----

  async release(kill = false) {
    const session = this.session;
    this.session = null;
    this.chrome = null;
    session?.input.close();
    if (session?.device.platform === "ios" && (session.owned || kill)) await serveSim(["--kill", session.device.id]).catch(() => {});
  }

  // The iPhone's own frame from Xcode, fetched once per device after its helper
  // starts: its descriptor from /grid/api, then its PNG, written once for image()
  // to show. Any of that failing leaves the thin bezel; the stream waits for none
  // of it.
  async loadChrome(device, session, cx) {
    try {
      const chrome = chromes.has(device.id) ? chromes.get(device.id) : await fetchChrome(device, session.base);
      if (chrome) chromes.set(device.id, chrome);
      if (this.session !== session) return;
      this.chrome = chrome;
      cx.notify();
    } catch {
      // The thin bezel stays, and the next turn tries again.
    }
  }

  // The device to show: the picked one, else the first booted one.
  target() {
    const picked = this.state().device;
    return this.devices.find((d) => d.id === picked) ?? this.devices.find((d) => d.booted) ?? null;
  }

  async pick(device, cx) {
    this.picking = false;
    setShared(STATE, { ...this.state(), device: device.id });
    this.socket?.close();
    if (!device.booted && !this.booting.has(device.id)) {
      this.booting.add(device.id);
      cx.notify();
      try {
        await platformOf(device).boot(device);
      } catch (e) {
        // A refused boot can be picked again.
        this.booting.delete(device.id);
        this.set({ kind: "error", device, message: String(e.message ?? e) }, cx);
      }
    }
  }

  // Stop: the stream ends first so nothing restarts it, then the device shuts
  // down. Picking it again boots it.
  async stop(device, cx) {
    if (this.stopping.has(device.id)) return;
    this.stopping.add(device.id);
    this.socket?.close();
    this.set({ kind: "stopping", device }, cx);
    try {
      await this.release(true);
      await platformOf(device).stop(device);
    } catch (e) {
      this.stopping.delete(device.id);
      this.set({ kind: "error", device, message: String(e.message ?? e) }, cx);
    }
  }

  repairInput(device) {
    this.picking = false;
    this.repairing = device.id;
    this.socket?.close();
  }

  // One turn of the device loop: find the device, bring its stream up, show it
  // until it ends.
  async runDevice(cx) {
    let device = null;
    try {
      this.devices = await listDevices();
      device = this.target();
      if (!device) {
        this.set({ kind: "no-device" }, cx);
        return void (await sleep(cx, 2000));
      }
      if (this.stopping.has(device.id)) {
        if (device.booted) {
          this.set({ kind: "stopping", device }, cx);
          return void (await sleep(cx, 500));
        }
        this.stopping.delete(device.id);
      }
      if (!device.booted) {
        this.set({ kind: this.booting.has(device.id) ? "booting" : "shutdown", device }, cx);
        return void (await sleep(cx, 1000));
      }
      this.booting.delete(device.id);
      if (this.repairing === device.id) {
        this.repairing = null;
        this.set({ kind: "repairing", device }, cx);
        await serveSim(["repair-input", "-d", device.id]);
        // A running serve-sim keeps the input it opened before the repair.
        await this.release(true);
      }
      const platform = platformOf(device);
      if (this.session?.device.id !== device.id) {
        await this.release();
        this.set({ kind: "starting", device }, cx);
        this.session = await platform.start(device);
      } else if (this.paused && device.platform === "android") {
        // Its frame helper exits once nothing watches; starting again reuses it if it didn't.
        this.session.input.close();
        this.session = await platform.start(device);
      }
      this.paused = false;
      this.loadChrome(device, this.session, cx);
      this.readVolume(cx);
      await this.stream(cx);
    } catch (e) {
      if (this.closed) return;
      await this.release();
      this.set({ kind: "error", device, message: String(e.message ?? e) }, cx);
      await sleep(cx, 5000);
    }
  }

  // The frame socket is closed however reading ends, a failed frame write included.
  async stream(cx) {
    const { host, port } = this.session;
    const socket = await net.connect(host, port);
    this.socket = socket;
    try {
      await this.readFrames(socket, cx);
    } finally {
      socket.close();
      if (this.socket === socket) this.socket = null;
    }
  }

  async readFrames(socket, cx) {
    const { device, host, path } = this.session;
    // HTTP/1.0: to a 1.1 request serve-sim (node:http) answers chunked, and the
    // chunk sizes land inside every frame, which then can't be decoded.
    await socket.write(`GET ${path} HTTP/1.0\r\nHost: ${host}\r\n\r\n`);
    let buf = new Uint8Array(1 << 20);
    let len = 0;
    // The frame on show: a still screen sends it again several times a second.
    let last = null;
    read: for (;;) {
      // A read on a socket closed here (a pick, a repair, another source) ends the stream like EOF.
      const chunk = await socket.read(1 << 16).catch(() => null);
      if (chunk == null || this.closed || this.repairing || this.stopping.has(device.id) || this.source() !== "app" || this.target()?.id !== device.id) break;
      if (len + chunk.length > buf.length) {
        const grown = new Uint8Array((len + chunk.length) * 2);
        grown.set(buf.subarray(0, len));
        buf = grown;
      }
      buf.set(chunk, len);
      len += chunk.length;
      for (;;) {
        const head = headerEnd(buf, Math.min(len, 4096));
        if (head < 0) break;
        const length = /Content-Length: (\d+)/i.exec(String.fromCharCode(...buf.subarray(0, head)));
        const start = head + 4;
        const end = length ? start + Number(length[1]) : start;
        if (len < end) break;
        const now = Date.now();
        // When the next frame is due: a schedule rather than a gap since the
        // last write, or uneven arrivals skip two frames where one would do.
        if (length && now >= this.due) {
          if (this.hidden()) break read;
          const frame = buf.slice(start, end);
          if (!sameBytes(frame, last)) {
            last = frame;
            this.due = Math.max(this.due, now - FRAME_MS) + FRAME_MS;
            const aspect = imageAspect(frame) ?? this.aspect;
            // The frame turned: the device did, so read its rotations for touches again.
            if ((aspect > 1) !== (this.aspect > 1)) this.session?.input.orient?.();
            this.aspect = aspect;
            await this.show(frame, cx);
            if (this.phase.kind !== "live") this.phase = { kind: "live", device };
          }
        }
        buf.copyWithin(0, end, len);
        len -= end;
      }
    }
  }

  async readVolume(cx) {
    const read = await this.session?.input.volume?.().catch(() => null);
    const next = read ?? null;
    if (next?.level === this.volume?.level && next?.max === this.volume?.max) return;
    this.volume = next;
    cx.notify();
  }

  // Muted, low, mid or high, as the speaker icon shows it.
  volumeIcon() {
    const v = this.volume;
    if (!v || !v.max) return "volume-2";
    if (v.level === 0) return "volume-x";
    return v.level <= v.max / 3 ? "volume" : v.level <= (2 * v.max) / 3 ? "volume-1" : "volume-2";
  }

  volumeTip(tip) {
    const v = this.volume;
    return v ? `Volume ${v.level === 0 ? "muted" : `${v.level}/${v.max}`}: ${tip}` : `Volume: ${tip}`;
  }

  // Ends the gesture where the pointer let go, or where it last was.
  lift(p) {
    const touch = this.touch;
    if (!touch) return;
    this.touch = null;
    this.session?.input.touch("end", p ?? touch, touch.edge);
  }

  deviceKeyDown(e, cx) {
    const input = this.session?.input;
    const k = input && keyUsages(e);
    if (!k) return;
    cx.stop_propagation();
    // A held key repeats here; iOS repeats it on its own.
    if (this.keys.has(k.usage)) return;
    this.keys.set(k.usage, k.modifiers);
    for (const m of k.modifiers) input.key("down", m);
    input.key("down", k.usage);
  }

  deviceKeyUp(e, cx) {
    const input = this.session?.input;
    const k = input && keyUsages(e);
    const modifiers = k && this.keys.get(k.usage);
    if (!modifiers) return;
    cx.stop_propagation();
    this.keys.delete(k.usage);
    input.key("up", k.usage);
    for (const m of [...modifiers].reverse()) input.key("up", m);
  }

  // Wheel notches as whole steps: a mouse reports lines, a touchpad many small
  // pixel moves, about 20px a step. Positive is up.
  wheelSteps(e) {
    if (e.delta_lines) return Math.sign(e.delta_lines.y);
    const now = Date.now();
    if (!this.wheel || now - this.wheel.at > 250 || e.delta.y * this.wheel.acc < 0) this.wheel = { acc: 0 };
    this.wheel.at = now;
    this.wheel.acc += e.delta.y;
    const steps = Math.trunc(this.wheel.acc / 20);
    this.wheel.acc -= steps * 20;
    return steps;
  }

  // The stream inside the iPhone's own frame from Xcode: the PNG of the whole
  // device behind, the stream in its screen opening, corners from screenRadius.
  framedScreen(layout) {
    const f = layout.frame, s = layout.screen;
    const w = Math.round(f.width), h = Math.round(f.height);
    return div().relative().w(w).h(h)
      .child(image(chromeFile(this.chrome.identifier)).w(w).h(h))
      .child(div().absolute().top(Math.round(s.y)).left(Math.round(s.x))
        .child(this.deviceScreen(Math.round(s.width), Math.round(s.height), Math.round(layout.radius))));
  }

  // Press, drag and release are one finger, as in Maestro's device view.
  deviceScreen(w, h, radius) {
    return div().id("screen").relative().w(w).h(h)
      .children(this.stack.map((i) => image(this.frames[i]).absolute().top(0).left(0).w(w).h(h).rounded(radius)))
      .on_mouse_down("left", (e) => {
        this.focus.focus();
        const p = fraction(e);
        const input = this.session?.input;
        if (!p || !input) return;
        this.touch = { ...p, edge: touchEdge(p) };
        input.touch("begin", p, this.touch.edge);
      })
      .on_mouse_move((e) => {
        const p = fraction(e);
        if (!this.touch || !p) return;
        Object.assign(this.touch, p);
        this.session?.input.touch("move", p, this.touch.edge);
      })
      .on_mouse_up("left", (e) => this.lift(fraction(e)))
      .on_hover((hovered) => { if (!hovered) this.lift(null); })
      .on_scroll_wheel((e) => {
        const p = fraction(e);
        const input = this.session?.input;
        if (!p || !input) return;
        const d = e.delta_lines ? { x: e.delta_lines.x * 20, y: e.delta_lines.y * 20 } : e.delta;
        input.scroll(-d.x / e.bounds.width, -d.y / e.bounds.height, p);
      });
  }

  // ---- Both ----

  // A frame, to the ring: it goes on show once Herdr has reloaded its file.
  async show(bytes, cx) {
    const slot = this.next;
    this.next = (slot + 1) % RING;
    await writeFile(`${appHome()}/${this.frames[slot]}`, bytes);
    cx.timer.after(RELOAD_MS, (cx) => {
      this.stack = [...this.stack.filter((i) => i !== slot), slot];
      cx.notify();
    });
  }

  // What shows in place of the picture, or null while there is one.
  note() {
    const p = this.phase;
    switch (p.kind) {
      case "live": return null;
      case "idle": return "";
      case "no-url": return "";
      case "unreachable": return `Can't reach ${shortAddress(p.url)}. Start its server and it shows here.`;
      case "starting": return p.device ? `Connecting to ${p.device.name}…` : p.url ? `Opening ${shortAddress(p.url)}…` : "Starting…";
      case "repairing": return `Repairing input on ${p.device.name}. SpringBoard restarts and apps close.`;
      case "booting": return `Booting ${p.device.name}…`;
      case "stopping": return `Stopping ${p.device.name}…`;
      case "shutdown": return `${p.device.name} is shut down. Pick it again to boot it.`;
      case "no-device": return this.devices.length ? "Pick a device above" : "No simulators or emulators here. Create one in Xcode or Android Studio.";
      case "error": return p.message;
    }
    return "";
  }

  tool(t, id, icon, tip, enabled, action, hoverColor) {
    return h_flex().id(`tool-${id}`).size(TOOL).flex_none().items_center().justify_center().rounded(6)
      .text_color(enabled ? t.muted : t.dim).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(hoverColor ?? t.foreground))
        .on_click((_e, cx) => action(cx)))
      .when(!enabled, (el) => el.opacity(0.5))
      .child(svg(`${ICONS}/${icon}.svg`).size(14));
  }

  // Web | App, the picked one on `raised`.
  sources(t) {
    const now = this.source();
    const one = (id, icon, tip) => h_flex().id(`source-${id}`).w(TOOL).h(TOOL - 4).flex_none().items_center().justify_center().rounded(5)
      .tooltip(tip).cursor_pointer().bg(now === id ? t.raised : t.chrome).text_color(now === id ? t.foreground : t.dim)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.picking = false; this.put({ source: id }); cx.notify(); })
      .child(svg(`${ICONS}/${icon}.svg`).size(14));
    return h_flex().flex_none().h(TOOL).px(2).gap(2).items_center().rounded(7).bg(t.chrome).border(1).border_color(t.border)
      .child(one("web", "globe", "Web: a page, such as your dev server"))
      .child(one("app", "smartphone", "App: an iOS simulator or Android emulator"));
  }

  addressBar(t) {
    return h_flex().id("address").flex_1().min_w(0).h(ROW).items_center().rounded(8).border(1).border_color(t.border).bg(t.surface)
      .child(Input.new(this.input).flex_1().min_w(0).h(ROW - 2).px(9).text_size(12.5).text_color(t.foreground));
  }

  webTools(t, narrow) {
    const on = Boolean(this.web);
    const url = this.url();
    return [
      this.tool(t, "back", "arrow-left", "Back", on, () => this.web?.history(-1)),
      ...(narrow ? [] : [this.tool(t, "forward", "arrow-right", "Forward", on, () => this.web?.history(1))]),
      this.tool(t, "reload", "rotate-cw", "Reload", on, () => { this.retryAt = 0; this.navId = this.web?.reload() ?? 0; }),
      narrow ? div().flex_1() : this.addressBar(t),
      this.tool(t, "phone", "phone-portrait", this.phone() ? "Phone size: on. Click for the size of this view" : "Show at a phone's size", true,
        (cx) => { this.put({ phone: !this.phone() }); cx.notify(); })
        .when(this.phone(), (el) => el.bg(t.selected).text_color(t.foreground)),
      this.tool(t, "open", "external-link", "Open in your browser", Boolean(url), (cx) => cx.open_url(url)),
    ];
  }

  selector(t) {
    const device = this.phase.device ?? this.target();
    const status = this.phase.kind === "live" ? t.ansi2 : this.phase.kind === "error" ? t.blocked : t.dim;
    return h_flex().id("device-select").flex_1().min_w(0).h(ROW).px(8).gap(6).items_center().rounded(8)
      .border(1).border_color(t.border).bg(t.surface).cursor_pointer()
      .hover((el) => el.border_color(t.input ?? t.accent))
      .on_click((_e, cx) => {
        this.picking = !this.picking;
        cx.notify();
        if (this.picking) cx.spawn(async (cx) => { this.devices = await listDevices(); cx.notify(); });
      })
      .child(svg(`${ICONS}/circle-check.svg`).size(14).flex_none().text_color(status))
      .child(div().flex_1().min_w(0).truncate().text_center().text_size(12.5).text_color(device ? t.foreground : t.muted)
        .child(device ? `${device.name} • ${device.os.replace(/^Android /, "")}` : "Select device"))
      .child(svg(`${ICONS}/chevrons-up-down.svg`).size(14).flex_none().text_color(t.dim));
  }

  stopTool(t) {
    const device = this.phase.device;
    const running = device && this.devices.find((d) => d.id === device.id)?.booted && !this.stopping.has(device.id);
    return this.tool(t, "stop", "power", running ? `Stop ${device.name}` : "Stop", Boolean(running), (cx) => { cx.spawn((cx) => this.stop(device, cx)); }, t.ansi1);
  }

  deviceButtons(t) {
    const live = this.phase.kind === "live";
    const device = this.phase.device;
    return [
      ...DEVICE_BUTTONS.filter((b) => !b.only || b.only === device?.platform).map((b) => {
        const press = (key, cx) => {
          const input = this.session?.input;
          if (!input) return;
          cx.spawn(async (cx) => {
            await key(input);
            if (b.lower) await this.readVolume(cx);
          });
        };
        // Volume and Rotate show the device's state: the volume's level, and a
        // phone drawn the way the device is held now.
        const landscape = this.aspect > 1;
        const icon = b.lower ? this.volumeIcon() : b.id === "rotate" ? (landscape ? "phone-landscape" : "phone-portrait") : b.icon;
        const tip = b.lower ? this.volumeTip(b.tip) : b.id === "rotate" ? (landscape ? "Rotate to portrait" : "Rotate to landscape") : b.tip;
        const tool = this.tool(t, b.id, icon, tip, live, (cx) => press(b.press, cx));
        if (!b.lower || !live) return tool;
        return tool
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); press(b.lower, cx); })
          .on_scroll_wheel((e, cx) => {
            const step = this.wheelSteps(e);
            for (let i = 0; i < Math.abs(step); i++) press(step > 0 ? b.press : b.lower, cx);
          });
      }),
    ];
  }

  menu(t) {
    const target = this.target();
    const groups = PLATFORMS
      .map((p) => ({ platform: p, devices: this.devices.filter((d) => d.platform === p.id) }))
      .filter((g) => g.devices.length);
    const rows = groups.flatMap(({ platform, devices }) => [
      div().px(10).pt(8).pb(4).text_size(11).text_color(t.dim).child(platform.label),
      ...devices.map((d) => h_flex().id(`device-${d.id}`).mx(4).px(8).py(6).gap(10).items_start().rounded(6).cursor_pointer()
        .when(d.id === target?.id, (el) => el.bg(t.selected))
        .when(Boolean(d.unusable), (el) => el.opacity(0.5).cursor_default())
        .when(!d.unusable, (el) => el.hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { cx.spawn((cx) => this.pick(d, cx)); cx.notify(); }))
        .child(svg(`${ICONS}/${platform.icon}.svg`).size(15).mt(2).flex_none().text_color(t.muted))
        .child(v_flex().flex_1().min_w(0)
          .child(h_flex().gap(6).items_center()
            .child(div().truncate().text_size(13).text_color(t.foreground).child(d.name))
            .when(d.booted, (el) => el.child(div().w(7).h(7).flex_none().rounded(4).bg(t.ansi2)))
            .when(this.booting.has(d.id), (el) => el.child(div().text_size(11).text_color(t.dim).child("booting"))))
          .child(div().text_size(11).text_color(t.dim).child(d.unusable ? `${d.os} · ${d.unusable}` : d.os)))
        .when(d.id === target?.id, (el) => el.child(svg(`${ICONS}/check.svg`).size(14).mt(2).flex_none().text_color(t.foreground)))),
    ]);
    const repair = target?.booted && target.platform === "ios" ? [
      div().h(1).mx(4).my(4).bg(t.border),
      h_flex().id("repair-input").mx(4).px(8).py(6).gap(8).items_center().rounded(6).cursor_pointer()
        .hover((el) => el.bg(t.hover))
        .tooltip("For when taps do nothing: repairs the simulator's input, then restarts its stream")
        .on_click((_e, cx) => { this.repairInput(target); cx.notify(); })
        .child(div().flex_1().truncate().text_size(13).text_color(t.foreground).child("Repair input"))
        .child(div().text_size(11).text_color(t.dim).child("restarts SpringBoard")),
    ] : [];
    // The list scrolls, and a scrolling element is laid out in the flow whatever
    // its own position says: the wrapper is what floats over the view.
    const top = this.barHeight() + PAD + 4;
    return div().absolute().top(top).left(PAD).right(PAD)
      .child(v_flex().id("device-menu").pb(4).max_h(Math.max(120, this.size.height - top - PAD)).overflow_y_scrollbar()
        .rounded(8).border(1).border_color(t.border).bg(t.popover ?? t.raised).shadow_md()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .children(rows.length ? rows : [div().p(10).text_size(12).text_color(t.dim).child("No simulators or emulators here. Create one in Xcode or Android Studio.")])
        .children(repair));
  }

  // No address yet: what to type, and the dev servers running in this project.
  welcome(t) {
    const name = this.space()?.name;
    return v_flex().size_full().items_center().justify_center().gap(10).p(20)
      .child(svg(`${ICONS}/globe.svg`).size(22).text_color(t.dim))
      .child(div().text_size(13).text_color(t.foreground).child("Preview a web app"))
      .child(div().max_w(300).text_center().text_size(12).text_color(t.dim).child("Type its address above: 3000 is enough for localhost:3000."))
      .when(this.servers.length > 0, (el) => el
        .child(div().pt(6).text_size(11).text_color(t.dim).child(name ? `Running in ${name}` : "Running here"))
        .children(this.servers.slice(0, 6).map((s) => h_flex().id(`server-${s.port}`).h(28).px(10).gap(8).items_center().rounded(7).cursor_pointer()
          .border(1).border_color(t.border).bg(t.surface).hover((x) => x.bg(t.hover))
          .on_click((_e, cx) => { this.setUrl(String(s.port)); this.fillBar(); cx.notify(); })
          .child(div().text_size(12.5).text_color(t.foreground).child(`localhost:${s.port}`))
          .child(div().text_size(11).text_color(t.dim).child(s.command)))));
  }

  render() {
    const t = theme();
    const web = this.source() === "web";
    const at = this.place ? places() : null;
    const note = this.note();
    const narrow = this.narrow();

    let screen;
    if (web) {
      const a = this.area(), v = this.viewport ?? this.wanted();
      // The page at its own size, or as large as fits for a phone's.
      const k = Math.min(a.width / v.width, a.height / v.height, 1);
      const w = Math.round(v.width * k), h = Math.round(v.height * k);
      const body = this.phase.kind === "no-url" ? this.welcome(t)
        : note == null ? this.webScreen(t, w, h)
        : v_flex().size_full().items_center().justify_center().p(24).child(div().max_w(340).text_center().text_size(12).text_color(t.dim).child(note));
      screen = v_flex().id("page-frame").flex_1().min_h(0).items_center().justify_center().rounded(8)
        .border(1).border_color(t.border).bg(note == null && !v.mobile ? t.background : t.surface).overflow_hidden().child(body);
    } else {
      const maxH = this.size.height - this.barHeight() - 2 * PAD - GAP - 2 * BEZEL - 2;
      const maxW = this.size.width - 2 * PAD - 2 * BEZEL - 2;
      // The whole frame from Xcode fits the panel; without one, the thin bezel does.
      const layout = frameLayout(this.chrome, maxW, maxH, this.aspect);
      const screenH = Math.max(120, Math.min(maxH, maxW / this.aspect));
      const screenW = Math.round(screenH * this.aspect);
      // Corners from the short side, so a landscape screen keeps the phone's corners.
      const radius = Math.round(Math.min(screenW, screenH) * 0.13);
      const inner = note == null
        ? layout ? this.framedScreen(layout) : this.deviceScreen(screenW, screenH, radius)
        : v_flex().w(screenW).h(screenH).rounded(radius).bg("#000000").items_center().justify_center().p(24)
            .child(div().text_center().text_size(12).text_color(t.dim).child(note));
      const body = layout && note == null
        ? inner
        : div().p(BEZEL).rounded(radius + BEZEL).bg("#1c1c1e").border(1).border_color("#3a3a3c").child(inner);
      screen = v_flex().flex_1().min_h(0).items_center().justify_center().child(body);
    }

    // Side or full, and close: only where the layout has both places.
    const ends = [
      ...(at?.has.side && at?.has.full ? [this.tool(t, "place", this.place === "full" ? "panel-right" : "maximize", this.place === "full" ? "Show beside the panes" : "Show in full", true,
        () => showPlace(this.place === "full" ? "side" : "full"))] : []),
      ...(this.place ? [this.tool(t, "close", "x", "Close the preview", true, () => hidePlace(this.place))] : []),
    ];
    const row = (...items) => h_flex().h(ROW).flex_none().items_center().gap(3).children(items);
    const spacer = () => div().flex_1();
    const rows = !narrow
      ? [row(this.sources(t), ...(web ? this.webTools(t, false) : [this.stopTool(t), this.selector(t), ...this.deviceButtons(t)]), ...ends)]
      : web
        ? [row(this.sources(t), ...this.webTools(t, true), ...ends), row(this.addressBar(t))]
        : [row(this.sources(t), spacer(), ...ends), row(this.stopTool(t), this.selector(t)), row(spacer(), ...this.deviceButtons(t), spacer())];

    return v_flex().id("over9k-preview").relative().size_full().p(PAD).gap(GAP).bg(t.background)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(v_flex().flex_none().gap(6).children(rows))
      .child(v_flex().id("preview-keys").flex_1().min_h(0).track_focus(this.focus)
        .on_key_down((e, cx) => (web ? this.webKeyDown(e, cx) : this.deviceKeyDown(e, cx)))
        .on_key_up((e, cx) => (web ? this.webKeyUp(e, cx) : this.deviceKeyUp(e, cx)))
        .child(screen))
      .when(this.picking && !web, (el) => el.child(this.menu(t)));
  }
}
