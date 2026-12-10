// Modified for brutal-metrics (2026-12-10): simctl boot and shutdown fail on a nonzero exit.
// The Preview's app source: the iOS simulators and Android emulators on this
// computer, and how each boots, stops and starts streaming. Adapted from Herdr
// Simulator (github.com/alok-debnath/herdr-simulator, a fork of
// wobsoriano/herdr-sim), MIT: see LICENSE-herdr-simulator.txt. serve-sim.js,
// android.js and android-stream.mjs are its files.
import { exec, window } from "herdr";
import { startHelper } from "./serve-sim.js";
import { checked } from "./helper-reply.js";
import { SDK, startAndroid, serialOf } from "./android.js";

// com.apple.CoreSimulator.SimRuntime.iOS-27-2 -> "iOS 27.2"
function runtimeLabel(key) {
  const m = /SimRuntime\.iOS-(\d+)-(\d+)/.exec(key);
  return m ? `iOS ${m[1]}.${m[2]}` : null;
}

async function listSimulators() {
  const r = await exec("xcrun", ["simctl", "list", "devices", "available", "-j"]).catch(() => null);
  // No Xcode: no simulators, and Android still lists.
  if (!r || r.code !== 0) return [];
  return Object.entries(JSON.parse(r.stdout).devices)
    .flatMap(([key, devices]) => {
      const os = runtimeLabel(key);
      return os ? devices.map((d) => ({ platform: "ios", id: d.udid, name: d.name, os, booted: d.state === "Booted" })) : [];
    })
    .sort((a, b) => b.os.localeCompare(a.os, undefined, { numeric: true }) || a.name.localeCompare(b.name));
}

// Prints "host <arch>", "avd <name> <abi> <api level>" per emulator, then
// "on <name>" per running one.
const LIST_AVDS = `${SDK}
[ -x "$sdk/emulator/emulator" ] || exit 0
echo "host $(uname -m)"
for a in $("$sdk/emulator/emulator" -list-avds 2>/dev/null | grep -E '^[A-Za-z0-9._-]+$'); do
  c="$HOME/.android/avd/$a.avd/config.ini"
  echo "avd $a $(sed -n 's|^abi.type=||p' "$c" 2>/dev/null) $(sed -n 's|^image.sysdir.1=system-images/android-\\([0-9]*\\).*|\\1|p' "$c" 2>/dev/null)"
done
for s in $("$sdk/platform-tools/adb" devices 2>/dev/null | awk '/^emulator-/ {print $1}'); do
  echo "on $("$sdk/platform-tools/adb" -s "$s" emu avd name 2>/dev/null | head -1 | tr -d '\\r')"
done`;

async function listEmulators() {
  const r = await exec("sh", ["-c", LIST_AVDS]).catch(() => null);
  const lines = (r?.stdout ?? "").split("\n").map((l) => l.trim().split(" "));
  const running = new Set(lines.filter(([kind]) => kind === "on").map(([, name]) => name));
  // The emulator only runs images built for this computer's own CPU.
  const host = lines.find(([kind]) => kind === "host")?.[1] === "arm64" ? "arm" : "x86";
  return lines.filter(([kind]) => kind === "avd").map(([, name, abi, api]) => ({
    platform: "android", id: `avd:${name}`, avd: name, name: name.replaceAll("_", " "),
    os: api ? `Android API ${api}` : "Android", booted: running.has(name),
    unusable: abi && !abi.startsWith(host) ? `${abi} image, can't run on this machine` : null,
  }));
}

// Grouped in the picker in this order. `start` opens a session: the device, its
// input, and the host, port and path of a multipart stream of its frames.
export const PLATFORMS = [
  { id: "android", label: "Android", icon: "android", list: listEmulators,
    boot: (d) => exec("sh", ["-c", `${SDK}; nohup "$sdk/emulator/emulator" -avd "$1" -no-window -no-audio >/dev/null 2>&1 &`, "sh", d.avd]),
    // The emulator's console kill shuts it down cleanly, as closing its window would.
    stop: async (d) => {
      const serial = await serialOf(d.avd);
      if (serial) await exec("sh", ["-c", `${SDK}; exec "$sdk/platform-tools/adb" -s "$1" emu kill`, "sh", serial]);
    },
    start: startAndroid },
  { id: "ios", label: "iOS", icon: "apple", list: listSimulators,
    boot: async (d) => checked(await exec("xcrun", ["simctl", "boot", d.id])),
    stop: async (d) => checked(await exec("xcrun", ["simctl", "shutdown", d.id])),
    start: startHelper },
];
export const platformOf = (d) => PLATFORMS.find((p) => p.id === d.platform);

export async function listDevices() {
  const macos = window()?.platform === "macos";
  return (await Promise.all(PLATFORMS.filter((p) => macos || p.id !== "ios").map((p) => p.list()))).flat();
}

export function headerEnd(buf, len) {
  for (let i = 0; i + 3 < len; i++) {
    if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) return i;
  }
  return -1;
}

// Width over height, from a PNG's IHDR or a JPEG's start-of-frame.
export function imageAspect(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const u32 = (i) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    return u32(16) / u32(20);
  }
  for (let i = 2; i + 9 < bytes.length; ) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return ((bytes[i + 7] << 8) | bytes[i + 8]) / ((bytes[i + 5] << 8) | bytes[i + 6]);
    }
    i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
  }
  return null;
}
