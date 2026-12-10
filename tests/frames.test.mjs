// Unit tests of mods/sim-preview/frames.js (pure logic). Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const F = await import(pathToFileURL(join(here, "..", "mods", "sim-preview", "frames.js")).href);

// Measured with serve-sim 0.1.49 on this Mac, for the leased iPhone (iOS 27.2).
const CHROME = {
  identifier: "phone11",
  compositeImage: "PhoneComposite",
  frame: { width: 454, height: 908 },
  screen: { x: 26, y: 17, width: 402, height: 874 },
  screenRadius: 61,
};

test("the measured descriptor in a 300x700 panel fits by its width", () => {
  const scale = Math.min(300 / 454, 700 / 908);
  const layout = F.frameLayout(CHROME, 300, 700);
  assert.equal(layout.scale, scale);
  assert.deepEqual(layout.frame, { x: 0, y: 0, width: 454 * scale, height: 908 * scale });
  assert.deepEqual(layout.screen, { x: 26 * scale, y: 17 * scale, width: 402 * scale, height: 874 * scale });
  assert.equal(layout.radius, 61 * scale);
});

test("a panel wider than tall fits by its height", () => {
  const scale = Math.min(1000 / 454, 300 / 908);
  const layout = F.frameLayout(CHROME, 1000, 300);
  assert.equal(layout.scale, scale);
  assert.equal(layout.frame.width, 454 * (300 / 908));
  assert.equal(layout.frame.height, 300);
  assert.deepEqual(layout.screen, { x: 26 * scale, y: 17 * scale, width: 402 * scale, height: 874 * scale });
});

test("the screen opening keeps its place and size in the frame", () => {
  const layout = F.frameLayout(CHROME, 227, 454);
  assert.equal(layout.scale, 0.5);
  assert.deepEqual(layout.frame, { x: 0, y: 0, width: 227, height: 454 });
  assert.deepEqual(layout.screen, { x: 13, y: 8.5, width: 201, height: 437 });
  assert.equal(layout.radius, 30.5);
});

test("no descriptor, or no frame in it, means no frame layout", () => {
  assert.equal(F.frameLayout(null, 300, 700), null);
  assert.equal(F.frameLayout(undefined, 300, 700), null);
  assert.equal(F.frameLayout({ identifier: "phone11" }, 300, 700), null);
  assert.equal(F.frameLayout({ frame: CHROME.frame }, 300, 700), null);
  assert.equal(F.frameLayout({ screen: CHROME.screen }, 300, 700), null);
});

test("nonsense numbers give null, never NaN", () => {
  const bad = (patch) => ({ ...CHROME, ...patch });
  assert.equal(F.frameLayout(bad({ frame: { width: 0, height: 908 } }), 300, 700), null);
  assert.equal(F.frameLayout(bad({ frame: { width: "454", height: 908 } }), 300, 700), null);
  assert.equal(F.frameLayout(bad({ frame: { width: 454, height: null } }), 300, 700), null);
  assert.equal(F.frameLayout(bad({ frame: { width: NaN, height: 908 } }), 300, 700), null);
  assert.equal(F.frameLayout(bad({ screen: { ...CHROME.screen, x: undefined } }), 300, 700), null);
  assert.equal(F.frameLayout(bad({ screen: { ...CHROME.screen, height: Infinity } }), 300, 700), null);
  assert.equal(F.frameLayout(CHROME, 0, 700), null);
  assert.equal(F.frameLayout(CHROME, 300, NaN), null);
  // A wobbling radius only costs the corners.
  assert.equal(F.frameLayout(bad({ screenRadius: null }), 300, 700).radius, 0);
});

test("a landscape stream gets the thin bezel, not the portrait frame", () => {
  // The cached chrome is portrait; after Rotate the stream is landscape and would be
  // squeezed into the portrait screen opening.
  const chrome = { frame: { width: 454, height: 908 }, screen: { x: 26, y: 17, width: 402, height: 874 }, screenRadius: 61 };
  assert.equal(F.frameLayout(chrome, 300, 600, 874 / 402), null);
  assert.ok(F.frameLayout(chrome, 300, 600, 402 / 874));
});
