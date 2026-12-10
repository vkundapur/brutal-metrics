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

test("the helper's JSON is found behind the login shell's terminal escapes", () => {
  // An interactive zsh with iTerm2 shell integration prints OSC 1337 sequences on the
  // JSON's own line, so a line-start match misses it and the stream address is lost.
  const json = '{"running":true,"streamUrl":"http://127.0.0.1:3200/stream.mjpeg"}';
  const stdout = "  banner art\n\x1b]1337;RemoteHost=me@host\x07\x1b]1337;CurrentDir=/Users/me\x07" + json + "\n";
  assert.equal(H.replyJson(stdout), json);
  assert.equal(H.replyJson("no json here\n"), "{}");
});

test("a drag sends only the newest move while a write is in flight", async () => {
  // serve-sim's socket takes ~40 ms a write; queueing every mouse move left a swipe
  // 1-1.5 s behind the hand. Begin and end must still go out, in order.
  const sent = [];
  const send = H.writeQueue(async (p) => { sent.push(p); await new Promise((r) => setTimeout(r, 20)); });
  send("begin");
  for (let i = 1; i <= 10; i++) send(`move${i}`, true);
  await send("end");
  assert.deepEqual(sent, ["begin", "move10", "end"]);
});

test("a failed write does not stop the ones after it", async () => {
  const sent = [], errors = [];
  const send = H.writeQueue(async (p) => { if (p === "bad") throw new Error("x"); sent.push(p); }, (e) => errors.push(e.message));
  send("bad");
  await send("ok");
  assert.deepEqual(sent, ["ok"]);
  assert.deepEqual(errors, ["x"]);
});

test("a move never jumps over a begin or end queued after it", async () => {
  // Two quick gestures while the socket is busy: gesture 1's move must not take
  // gesture 2's point, nor be sent after gesture 1 ended.
  const sent = [];
  const send = H.writeQueue(async (p) => { sent.push(p); await new Promise((r) => setTimeout(r, 20)); });
  send("begin1");
  send("move1", true);
  send("end1");
  send("begin2");
  await send("move2", true);
  assert.deepEqual(sent, ["begin1", "move1", "end1", "begin2", "move2"]);
});

test("a refused simctl command is an error, not done", () => {
  // simctl boot/shutdown return a nonzero code instead of throwing; treated as done,
  // the panel stayed on "booting" or "stopping" and could not retry.
  assert.throws(() => H.checked({ code: 149, stdout: "", stderr: "Unable to boot device in current state: Booted\n" }),
    { message: "Unable to boot device in current state: Booted" });
  assert.throws(() => H.checked({ code: 1, stdout: "", stderr: "" }), { message: "exited with 1" });
  assert.equal(H.checked({ code: 0, stdout: "ok", stderr: "" }).stdout, "ok");
});
