// Modified for brutal-metrics (2026-12-10): the Chrome profile lives under ~/.cache/sim-preview.
// The Preview's web source: a page in a headless Chrome of its own, driven over
// Chrome's DevTools protocol. Chrome sends the page as JPEG frames whenever it
// changes (a screencast), and takes the mouse, the wheel and the keyboard back,
// so the page is used in place. One Chrome serves every Preview on this
// computer, with its own profile (~/.cache/sim-preview/preview-chrome), listening on
// 127.0.0.1 only; each view has its own tab in it. It quits with the last tab.
import { exec, home } from "herdr";
import { WebSocket } from "websocket";

const PORT = 19339;
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = () => `${home()}/.cache/sim-preview/preview-chrome`;

// Starts that Chrome unless it's up, with the first browser found: Chrome,
// Chromium, Brave or Edge. Exits 3 when there's none.
const START = `port=$1; dir=$2
up() { curl -s -m 1 "http://127.0.0.1:$port/json/version" >/dev/null 2>&1; }
up && exit 0
bin=
for b in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \\
  "$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \\
  "/Applications/Chromium.app/Contents/MacOS/Chromium" \\
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" \\
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \\
  "/c/Program Files/Google/Chrome/Application/chrome.exe" \\
  "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \\
  google-chrome google-chrome-stable chromium chromium-browser brave-browser microsoft-edge; do
  if [ -x "$b" ]; then bin=$b; break; fi
  p=$(command -v "$b" 2>/dev/null) && { bin=$p; break; }
done
[ -n "$bin" ] || exit 3
mkdir -p "$dir"
nohup "$bin" --headless=new --remote-debugging-port="$port" --user-data-dir="$dir" \\
  --no-first-run --no-default-browser-check --mute-audio about:blank >/dev/null 2>&1 &
for i in $(seq 80); do sleep 0.1; up && exit 0; done
exit 1`;

// Closes a tab, and Chrome itself once no tab is left.
const STOP = `port=$1; id=$2; dir=$3
curl -s -m 1 "http://127.0.0.1:$port/json/close/$id" >/dev/null 2>&1
left=$(curl -s -m 1 "http://127.0.0.1:$port/json/list" 2>/dev/null | grep -c '"type": *"page"')
# (Chrome keeps the blank tab it started with.)
[ "$left" -le 1 ] 2>/dev/null && pkill -f -- "--user-data-dir=$dir" >/dev/null 2>&1
exit 0`;

// What you typed, as an address: "3000" and "localhost:3000" are this computer,
// a bare domain is https.
export function address(text) {
  const s = (text ?? "").trim();
  if (!s) return null;
  if (/^\d{2,5}(\/.*)?$/.test(s)) return `http://localhost:${s}`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(about|data|file):/i.test(s)) return s;
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|[^/]*\.local(host)?\b)/i.test(s) || /^[^/.]+(:\d+)?(\/|$)/.test(s)) return `http://${s}`;
  return `https://${s}`;
}
// An address as the bar shows it: no "http://", no lone trailing slash.
export const shortAddress = (url) => (url ?? "").replace(/^http:\/\//, "").replace(/^([^/]+)\/$/, "$1");

// gpui key names -> the DOM's `key`, `code` and Windows virtual key code.
const KEYS = {
  enter: ["Enter", "Enter", 13, "\r"], tab: ["Tab", "Tab", 9], escape: ["Escape", "Escape", 27],
  backspace: ["Backspace", "Backspace", 8], delete: ["Delete", "Delete", 46], space: [" ", "Space", 32, " "],
  left: ["ArrowLeft", "ArrowLeft", 37], up: ["ArrowUp", "ArrowUp", 38], right: ["ArrowRight", "ArrowRight", 39], down: ["ArrowDown", "ArrowDown", 40],
  home: ["Home", "Home", 36], end: ["End", "End", 35], pageup: ["PageUp", "PageUp", 33], pagedown: ["PageDown", "PageDown", 34],
};
for (let i = 1; i <= 12; i++) KEYS[`f${i}`] = [`F${i}`, `F${i}`, 111 + i];
const PUNCTUATION = { "-": ["Minus", 189], "=": ["Equal", 187], "[": ["BracketLeft", 219], "]": ["BracketRight", 221], "\\": ["Backslash", 220], ";": ["Semicolon", 186], "'": ["Quote", 222], "`": ["Backquote", 192], ",": ["Comma", 188], ".": ["Period", 190], "/": ["Slash", 191] };

// Alt 1, Ctrl 2, Meta 4, Shift 8, as the protocol counts them.
const mods = (m) => (m?.alt ? 1 : 0) | (m?.control ? 2 : 0) | (m?.platform ? 4 : 0) | (m?.shift ? 8 : 0);

// A gpui key event as Input.dispatchKeyEvent's fields, or null for a key the
// page has no use for.
export function keyFields(e) {
  const k = e.key ?? "";
  const named = KEYS[k];
  const chord = e.modifiers?.control || e.modifiers?.platform;
  if (named) return { key: named[0], code: named[1], windowsVirtualKeyCode: named[2], text: chord ? undefined : named[3], modifiers: mods(e.modifiers) };
  if (k.length !== 1) return null;
  const typed = e.key_char ?? (e.modifiers?.shift ? k.toUpperCase() : k);
  const code = /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : /\d/.test(k) ? `Digit${k}` : PUNCTUATION[k]?.[0];
  const vk = /[a-z]/i.test(k) ? k.toUpperCase().charCodeAt(0) : /\d/.test(k) ? k.charCodeAt(0) : PUNCTUATION[k]?.[1];
  return { key: typed, code, windowsVirtualKeyCode: vk, text: chord ? undefined : typed, modifiers: mods(e.modifiers) };
}

export async function startChrome() {
  const r = await exec("sh", ["-c", START, "sh", String(PORT), PROFILE()]);
  if (r.code === 3) throw new Error("Web preview needs Chrome, Chromium, Brave or Edge on this computer.");
  if (r.code !== 0) throw new Error("The preview's browser didn't start.");
}

// One tab. Commands go out in order and aren't awaited: `read()` hands back
// every message, a command's result (by the id `send` returned) and events alike,
// to the one loop that reads.
export class WebSession {
  // `stale`: the tab an earlier run of the same view left open (a reload of the
  // mod, or a Herdr that didn't quit cleanly), closed first.
  static async open(stale) {
    await startChrome();
    if (stale) await fetch(`${BASE}/json/close/${stale}`).catch(() => {});
    const tab = await (await fetch(`${BASE}/json/new?about:blank`, { method: "PUT" })).json();
    const socket = await WebSocket.connect(tab.webSocketDebuggerUrl);
    return new WebSession(tab.id, socket);
  }

  constructor(id, socket) {
    this.id = id;
    this.socket = socket;
    this.seq = 0;
    this.closed = false;
    this.queue = Promise.resolve();
    this.buttons = 0;
  }

  send(method, params = {}) {
    const id = ++this.seq;
    if (this.closed) return id;
    const text = JSON.stringify({ id, method, params });
    this.queue = this.queue.then(() => this.socket.write(text)).catch(() => {});
    return id;
  }

  // The next message, parsed. Throws once the tab or Chrome is gone.
  async read() {
    const m = await this.socket.read();
    return JSON.parse(typeof m === "string" ? m : String.fromCharCode(...m));
  }

  // The page's size in CSS pixels, and how many device pixels each is.
  resize(width, height, scale, mobile) {
    this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: Boolean(mobile) });
  }

  // Frames only come while the page is watched.
  cast(on) {
    this.casting = on;
    if (on) this.send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 });
    else this.send("Page.stopScreencast");
  }

  navigate(url) { return this.send("Page.navigate", { url }); }
  reload() { return this.send("Page.reload", {}); }
  history(step) { return this.send("Runtime.evaluate", { expression: `history.go(${step})` }); }

  // x, y in CSS pixels of the page.
  mouse(type, p, { button = "none", clicks = 0, modifiers } = {}) {
    if (type === "mousePressed") this.buttons |= button === "right" ? 2 : 1;
    if (type === "mouseReleased") this.buttons &= ~(button === "right" ? 2 : 1);
    this.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button, buttons: this.buttons, clickCount: clicks, modifiers: mods(modifiers) });
  }

  wheel(p, dx, dy, modifiers) {
    this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: p.x, y: p.y, deltaX: dx, deltaY: dy, modifiers: mods(modifiers) });
  }

  key(type, fields, commands) {
    this.send("Input.dispatchKeyEvent", { type, ...fields, ...(commands ? { commands } : {}) });
  }

  insert(text) { this.send("Input.insertText", { text }); }

  // Ends the tab; `kill` waits for it (and for Chrome to quit with the last one).
  close() {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    this.socket.close().catch(() => {});
    return exec("sh", ["-c", STOP, "sh", String(PORT), this.id, PROFILE()]);
  }
}

// Dev servers listening on this computer from inside a folder: "port command"
// per line, by lsof (macOS and Linux).
const SERVERS = `folder=$1
command -v lsof >/dev/null 2>&1 || exit 0
lsof -nP -iTCP -sTCP:LISTEN -Fpcn 2>/dev/null | awk '/^p/{pid=substr($0,2)} /^c/{cmd=substr($0,2)} /^n/{n=$0; sub(/.*:/,"",n); print pid, n, cmd}' | sort -u | while read -r pid port cmd; do
  cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
  case "$cwd/" in "$folder"/*) echo "$port $cmd" ;; esac
done | sort -n -u`;

export async function devServers(folder) {
  if (!folder) return [];
  const r = await exec("sh", ["-c", SERVERS, "sh", folder.replace(/\/$/, "")]).catch(() => null);
  const seen = new Set();
  return (r?.stdout ?? "").split("\n").map((l) => l.trim().split(" ")).filter(([port]) => /^\d+$/.test(port) && !seen.has(port) && seen.add(port))
    .map(([port, ...cmd]) => ({ port: Number(port), command: cmd.join(" ") }));
}
