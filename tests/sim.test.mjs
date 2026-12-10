// Tests of mods/sim-preview/devices.js (pure logic): simctl JSON to picker entries, the default device, the no-device text.
// Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const D = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "..", "mods", "sim-preview", "devices.js")).href);

// `xcrun simctl list devices booted -j`, hand-built: two runtimes with a booted device, one shut-down device,
// one runtime with an empty list.
const SAMPLE = JSON.stringify({
  devices: {
    "com.apple.CoreSimulator.SimRuntime.iOS-26-0": [
      { name: "iPhone 17 Pro", udid: "9F1C-IPHONE", state: "Booted", isAvailable: true },
      { name: "iPhone 16e", udid: "0B2D-SHUTDOWN", state: "Shutdown", isAvailable: true },
    ],
    "com.apple.CoreSimulator.SimRuntime.watchOS-26-0": [
      { name: "Apple Watch Series 11 (46mm)", udid: "3E7A-WATCH", state: "Booted", isAvailable: true },
    ],
    "com.apple.CoreSimulator.SimRuntime.tvOS-26-0": [],
  },
});

test("parseDevices: booted devices only, each labelled name · runtime", () => {
  assert.deepEqual(D.parseDevices(SAMPLE), [
    { udid: "9F1C-IPHONE", name: "iPhone 17 Pro", runtime: "iOS 26.0", label: "iPhone 17 Pro · iOS 26.0" },
    { udid: "3E7A-WATCH", name: "Apple Watch Series 11 (46mm)", runtime: "watchOS 26.0", label: "Apple Watch Series 11 (46mm) · watchOS 26.0" },
  ]);
});

test("deviceState: a stored UDID that is no longer booted falls back to the first booted device", () => {
  const devices = D.parseDevices(SAMPLE);
  assert.equal(D.deviceState(devices, "3E7A-WATCH").device.udid, "3E7A-WATCH");
  const fallback = D.deviceState(devices, "NO-LONGER-BOOTED");
  assert.equal(fallback.device.udid, "9F1C-IPHONE");
  assert.equal(fallback.text, null);
});

test("deviceState: an empty list gives the No booted simulator state", () => {
  const empty = D.parseDevices(JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-26-0": [] } }));
  assert.deepEqual(empty, []);
  assert.deepEqual(D.deviceState(empty, "0B2D-SHUTDOWN"), { device: null, text: "No booted simulator" });
  assert.deepEqual(D.deviceState(D.parseDevices('{"devices":{}}'), null), { device: null, text: "No booted simulator" });
});

test("deviceState: no xcrun or not macOS asks for macOS; a booted device pending its first frame says Connecting", () => {
  assert.deepEqual(D.deviceState(null, null), { device: null, text: "Simulator needs macOS with Xcode" });
  assert.equal(D.connectingText("iPhone 17 Pro"), "Connecting to iPhone 17 Pro…");
});
