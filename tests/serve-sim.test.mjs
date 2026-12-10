// Unit tests of mods/sim-preview/helper-reply.js (pure logic). Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const H = await import(pathToFileURL(join(here, "..", "mods", "sim-preview", "helper-reply.js")).href);

test("a helper reply with a streamUrl passes", () => {
  const streamUrl = "http://127.0.0.1:3100/stream.mjpeg";
  assert.equal(H.streamUrlOf({ url: "http://127.0.0.1:3100", streamUrl }), streamUrl);
});

test("a helper reply without a streamUrl says so instead of Invalid URL", () => {
  const message = "serve-sim gave no stream address. Retrying…";
  assert.throws(() => H.streamUrlOf({}), { message });
  assert.throws(() => H.streamUrlOf({ streamUrl: "" }), { message });
});
