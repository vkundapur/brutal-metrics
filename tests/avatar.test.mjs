// Unit tests of the Mayaloka avatar pack logic (pure, no gpui/herdr).
// Run: node --test tests/avatar.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const MODS = join(dirname(fileURLToPath(import.meta.url)), "..", "mods");
const load = (p) => import(pathToFileURL(join(MODS, p)).href);

// Load the helper from one mod (all three copies are identical).
const P = await load("agent-metrics/avatar-pack.js");
const { MAYALOKA, creatures } = P;

// ---- packFromLayout: only the exact string "mayaloka" opts in ----
test("packFromLayout: missing agents block returns classic", () => {
  const layout = { id: "root", children: [] };
  assert.equal(P.packFromLayout(layout), "classic");
});

test("packFromLayout: agents block without props returns classic", () => {
  const layout = { id: "root", children: [{ id: "agents", content: { mod: "agents-metrics" } }] };
  assert.equal(P.packFromLayout(layout), "classic");
});

test("packFromLayout: agents block with props but no avatars returns classic", () => {
  const layout = { id: "root", children: [{ id: "agents", content: { mod: "agents-metrics", props: { other: "value" } } }] };
  assert.equal(P.packFromLayout(layout), "classic");
});

test("packFromLayout: agents block with avatars 'Mayaloka' (wrong case) returns classic", () => {
  const layout = { id: "root", children: [{ id: "agents", content: { mod: "agents-metrics", props: { avatars: "Mayaloka" } } }] };
  assert.equal(P.packFromLayout(layout), "classic");
});

test("packFromLayout: agents block with avatars 'mayaloka' returns mayaloka", () => {
  const layout = { id: "root", children: [{ id: "agents", content: { mod: "agents-metrics", props: { avatars: "mayaloka" } } }] };
  assert.equal(P.packFromLayout(layout), "mayaloka");
});

test("packFromLayout: agents block nested deeper returns mayaloka when prop set", () => {
  const layout = {
    id: "root",
    children: [
      { id: "sidebar", children: [{ id: "agents", content: { mod: "agents-metrics", props: { avatars: "mayaloka" } } }] }
    ]
  };
  assert.equal(P.packFromLayout(layout), "mayaloka");
});

// ---- creatureForRecord: same seed → same creature in every mod ----
test("creatureForRecord: deterministic from record seed s", () => {
  const record = { s: 42 };
  const c1 = P.creatureForRecord(record);
  const c2 = P.creatureForRecord(record);
  assert.equal(c1.id, c2.id);
  assert.equal(c1.id, creatures[42 % creatures.length].id);
});

test("creatureForRecord: different seeds give different creatures (modulo 12)", () => {
  const c0 = P.creatureForRecord({ s: 0 });
  const c1 = P.creatureForRecord({ s: 1 });
  const c12 = P.creatureForRecord({ s: 12 });
  assert.equal(c0.id, c12.id); // wraps around
  assert.notEqual(c0.id, c1.id);
});

test("creatureForRecord: missing or undefined record falls back to first creature", () => {
  const c = P.creatureForRecord({});
  assert.equal(c.id, creatures[0].id);
  const c2 = P.creatureForRecord(null);
  assert.equal(c2.id, creatures[0].id);
});

// ---- scaleAndOffsets: footprint unchanged so layout does not shift (criterion 4) ----
test("scaleAndOffsets: px 2 → s 1, (2, 3)", () => {
  const { s, x, y } = P.scaleAndOffsets(2);
  assert.equal(s, 1);
  assert.equal(x, 2);
  assert.equal(y, 3);
});

test("scaleAndOffsets: px 3 → s 2, (0, 1)", () => {
  const { s, x, y } = P.scaleAndOffsets(3);
  assert.equal(s, 2);
  assert.equal(x, 0);
  assert.equal(y, 1);
});

test("scaleAndOffsets: px 4 → s 2, (4, 6)", () => {
  const { s, x, y } = P.scaleAndOffsets(4);
  assert.equal(s, 2);
  assert.equal(x, 4);
  assert.equal(y, 6);
});

test("scaleAndOffsets: px 5 → s 3, (2, 4)", () => {
  const { s, x, y } = P.scaleAndOffsets(5);
  assert.equal(s, 3);
  assert.equal(x, 2);
  assert.equal(y, 4);
});

// ---- frameAndOpacity: blocked never flashes, even in Flow; working/waiting at tick 0 and later; unknown status ----
test("frameAndOpacity: blocked always uses marker frame (last frame) at any tick", () => {
  const creature = creatures[0];
  // blocked animation has frames [0, 4], ticksPerFrame 1, opacity 1
  // At any tick, it should use frame index 4 (the last frame, index 1 in the array)
  const r0 = P.frameAndOpacity(creature, "blocked", 0);
  const r1 = P.frameAndOpacity(creature, "blocked", 1);
  const r100 = P.frameAndOpacity(creature, "blocked", 100);
  assert.equal(r0.frameIndex, 4);
  assert.equal(r1.frameIndex, 4);
  assert.equal(r100.frameIndex, 4);
  assert.equal(r0.opacity, 1);
  assert.equal(r1.opacity, 1);
  assert.equal(r100.opacity, 1);
});

test("frameAndOpacity: idle is static at frame 0, opacity 0.6", () => {
  const creature = creatures[0];
  const r0 = P.frameAndOpacity(creature, "idle", 0);
  const r10 = P.frameAndOpacity(creature, "idle", 10);
  assert.equal(r0.frameIndex, 0);
  assert.equal(r10.frameIndex, 0);
  assert.equal(r0.opacity, 0.6);
  assert.equal(r10.opacity, 0.6);
});

test("frameAndOpacity: done is static at frame 0, opacity 1.0", () => {
  const creature = creatures[0];
  const r = P.frameAndOpacity(creature, "done", 0);
  assert.equal(r.frameIndex, 0);
  assert.equal(r.opacity, 1);
});

test("frameAndOpacity: working advances frames based on ticksPerFrame", () => {
  const creature = creatures[0];
  // working animation: frames [0,1,2,3], ticksPerFrame 2
  const r0 = P.frameAndOpacity(creature, "working", 0);
  const r1 = P.frameAndOpacity(creature, "working", 1);
  const r2 = P.frameAndOpacity(creature, "working", 2);
  const r3 = P.frameAndOpacity(creature, "working", 3);
  const r4 = P.frameAndOpacity(creature, "working", 4);
  const r7 = P.frameAndOpacity(creature, "working", 7);
  const r8 = P.frameAndOpacity(creature, "working", 8);
  assert.equal(r0.frameIndex, 0);
  assert.equal(r1.frameIndex, 0);
  assert.equal(r2.frameIndex, 1);
  assert.equal(r3.frameIndex, 1);
  assert.equal(r4.frameIndex, 2);
  assert.equal(r7.frameIndex, 3);
  assert.equal(r8.frameIndex, 0);
});

test("frameAndOpacity: waiting uses its own frames at ticksPerFrame 4", () => {
  const creature = creatures[0];
  // waiting animation: frames [0,1,0,3], ticksPerFrame 4
  const r0 = P.frameAndOpacity(creature, "waiting", 0);
  const r3 = P.frameAndOpacity(creature, "waiting", 3);
  const r4 = P.frameAndOpacity(creature, "waiting", 4);
  const r7 = P.frameAndOpacity(creature, "waiting", 7);
  const r8 = P.frameAndOpacity(creature, "waiting", 8);
  const r12 = P.frameAndOpacity(creature, "waiting", 12);
  const r15 = P.frameAndOpacity(creature, "waiting", 15);
  const r16 = P.frameAndOpacity(creature, "waiting", 16);
  assert.equal(r0.frameIndex, 0);
  assert.equal(r3.frameIndex, 0);
  assert.equal(r4.frameIndex, 1);
  assert.equal(r7.frameIndex, 1);
  assert.equal(r8.frameIndex, 0);
  assert.equal(r12.frameIndex, 3);
  assert.equal(r15.frameIndex, 3);
  assert.equal(r16.frameIndex, 0);
});

test("frameAndOpacity: unknown status falls back to idle", () => {
  const creature = creatures[0];
  const r = P.frameAndOpacity(creature, "unknown-status", 5);
  assert.equal(r.frameIndex, 0);
  assert.equal(r.opacity, 0.6);
});

// A sidebar sub-agent row passes its program's raw status word, so a word every object inherits must not throw.
test("frameAndOpacity: a status named like an Object property falls back to idle", () => {
  const creature = creatures[0];
  for (const status of ["constructor", "__proto__", "toString"]) {
    assert.deepEqual(P.frameAndOpacity(creature, status, 5), P.frameAndOpacity(creature, "idle", 5), status);
  }
});

// ---- frameRuns: transparent cells (.) draw nothing and keep their space; other symbols draw palette color ----
test("frameRuns: transparent cells omitted, gaps keep position through x", () => {
  const creature = creatures[0];
  const runs = P.frameRuns(creature, 0);
  // Frame 0 has 12 rows
  assert.equal(runs.length, 12);
  // First row: "....2......." → one run at x=4, w=1, color palette["2"]
  const row0 = runs[0];
  assert.equal(row0.length, 1);
  assert.equal(row0[0].x, 4);
  assert.equal(row0[0].w, 1);
  assert.equal(row0[0].color, creature.palette["2"]);
});

test("frameRuns: adjacent same-colour cells merged into one run", () => {
  const creature = creatures[0];
  const runs = P.frameRuns(creature, 0);
  // Row 1: ".....22....." → one run at x=5, w=2
  const row1 = runs[1];
  assert.equal(row1.length, 1);
  assert.equal(row1[0].x, 5);
  assert.equal(row1[0].w, 2);
});

test("frameRuns: internal gaps preserved (multiple runs in a row)", () => {
  const creature = creatures[0];
  const runs = P.frameRuns(creature, 0);
  // Row 2: "..2..22....." → runs at x=2 (w=1), x=5 (w=2)
  const row2 = runs[2];
  assert.equal(row2.length, 2);
  assert.equal(row2[0].x, 2);
  assert.equal(row2[0].w, 1);
  assert.equal(row2[1].x, 5);
  assert.equal(row2[1].w, 2);
});

// ---- Data validation: each creature passes checks ----
test("data: 12 creatures exist", () => {
  assert.equal(creatures.length, 12);
});

test("data: each creature has 12x12 frames, valid symbols, valid animation refs, all 5 statuses", () => {
  const statuses = ["idle", "working", "waiting", "blocked", "done"];
  for (const creature of creatures) {
    // 5 frames per creature
    assert.equal(creature.frames.length, 5, `${creature.id}: 5 frames`);
    for (let fi = 0; fi < 5; fi++) {
      const frame = creature.frames[fi];
      assert.equal(frame.length, 12, `${creature.id} frame ${fi}: 12 rows`);
      for (let y = 0; y < 12; y++) {
        const row = frame[y];
        assert.equal(row.length, 12, `${creature.id} frame ${fi} row ${y}: 12 chars`);
        for (const ch of row) {
          assert.ok(ch === "." || creature.palette[ch], `${creature.id} frame ${fi} row ${y}: invalid symbol '${ch}'`);
        }
      }
    }
    // Animations: all 5 statuses present
    for (const status of statuses) {
      assert.ok(creature.animations[status], `${creature.id}: missing animation for ${status}`);
      const anim = creature.animations[status];
      assert.ok(Array.isArray(anim.frames) && anim.frames.length > 0, `${creature.id} ${status}: frames array`);
      assert.ok(typeof anim.ticksPerFrame === "number" && anim.ticksPerFrame > 0, `${creature.id} ${status}: ticksPerFrame`);
      assert.ok(typeof anim.opacity === "number" && anim.opacity >= 0 && anim.opacity <= 1, `${creature.id} ${status}: opacity`);
      // All frame indices valid
      for (const fi of anim.frames) {
        assert.ok(fi >= 0 && fi < 5, `${creature.id} ${status}: frame index ${fi} out of range`);
      }
    }
  }
});

// Bindu's ring changing width while the drop bounced read as the whole avatar resizing.
test("data: bindu keeps its idle ring in every working and waiting frame", () => {
  const { frames, animations } = creatures.find((c) => c.id === "bindu");
  for (const i of [...animations.working.frames, ...animations.waiting.frames]) {
    assert.deepEqual(frames[i].slice(9), frames[0].slice(9), `frame ${i}`);
  }
});

// ---- render: avatar.js draws the pack only when the layout says "mayaloka" ----
// The mod's UI imports (gpui-kit, gpui-base, herdr) are mapped to recording stubs (tests/stubs),
// so avatar() can be rendered in Node and its element tree compared.
const { registerHooks } = await import("node:module");
registerHooks({ resolve: (await import("./stubs/hooks.mjs")).resolve });
const herdrStub = await import("./stubs/herdr.mjs");
const { avatar } = await import(pathToFileURL(join(MODS, "agent-metrics/avatar.js")).href);
const GOLDEN = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "avatar-classic-golden.json"), "utf8"));

const ADDRESS = "t1";
// A persisted record: the same seed in every mod, so every mod picks the same creature (criterion 3).
herdrStub.state.shared["agent.avatars"] = { [ADDRESS]: { c: 3, s: 42 } };

const agentsBlock = (props) => ({ id: "root", children: [{ id: "sidebar", children: [{ id: "agents", content: { mod: "agents-metrics", ...(props === undefined ? {} : { props }) } }] }] });

// What a Classic avatar draws: size, opacity and each cell's colour, in row order.
const grid = (el) => ({
  w: el.style.w,
  h: el.style.h,
  opacity: el.alpha,
  rows: el.kids.map((row) => row.kids.map((cell) => `${cell.style.bg}@${cell.style.size}`)),
});
// Widths of a row's children, left to right.
const widths = (row) => row.kids.map((cell) => cell.style.w);

for (const [name, tree] of [
  ["no layout", null],
  ["no agents block", { id: "root", children: [] }],
  ["agents block without props", agentsBlock(undefined)],
  ["avatars 'Mayaloka' (wrong case)", agentsBlock({ avatars: "Mayaloka" })],
  ["avatars 'other'", agentsBlock({ avatars: "other" })],
]) {
  test(`render: Classic unchanged with ${name}`, () => {
    herdrStub.state.layout = tree;
    let checked = 0;
    for (const [status, ticks] of Object.entries(GOLDEN)) {
      for (const [tick, expected] of Object.entries(ticks)) {
        assert.deepEqual(grid(avatar(ADDRESS, 3, status, Number(tick))), expected);
        checked++;
      }
    }
    assert.ok(checked > 20, `compared ${checked} renders`);
  });
}

// Footprint: a Mayaloka avatar takes exactly the same box as Classic, so nothing shifts (criterion 4).
for (const px of [2, 3, 4, 5]) {
  test(`render: mayaloka keeps the 8*px by 9*px footprint at px ${px}`, () => {
    herdrStub.state.layout = agentsBlock({ avatars: "mayaloka" });
    const el = avatar(ADDRESS, px, "idle", 0);
    assert.equal(el.style.w, px * 8);
    assert.equal(el.style.h, px * 9);
    const { s, x, y } = P.scaleAndOffsets(px);
    assert.equal(el.style.px, x);
    assert.equal(el.style.py, y);
    assert.equal(el.kids.length, 12);
    for (const row of el.kids) assert.equal(row.style.h, s);
  });
}

test("render: mayaloka idle is dimmed to 0.6, done is not", () => {
  herdrStub.state.layout = agentsBlock({ avatars: "mayaloka" });
  assert.equal(avatar(ADDRESS, 3, "idle", 0).alpha, 0.6);
  assert.equal(avatar(ADDRESS, 3, "done", 0).alpha, 1);
});

test("render: mayaloka blocked never flashes, even when Flow passes later ticks", () => {
  herdrStub.state.layout = agentsBlock({ avatars: "mayaloka" });
  const creature = P.creatureForRecord({ s: 42 });
  const marker = JSON.stringify(drawnRuns(avatar(ADDRESS, 3, "blocked", 0)));
  for (const tick of [1, 2, 5, 17]) assert.equal(JSON.stringify(drawnRuns(avatar(ADDRESS, 3, "blocked", tick))), marker);
  // and it is the creature's marker frame (frame 4 in every creature)
  const s = P.scaleAndOffsets(3).s;
  assert.deepEqual(drawnRuns(avatar(ADDRESS, 3, "blocked", 0)), P.frameRuns(creature, 4).map((row) => row.map((r) => `${r.x * s}+${r.w * s}`)));
});

// What the pack data says a frame looks like, cell by cell: the palette colour, or null for transparent.
// Read straight from the raw symbols, so the renderer is not checked against its own run builder.
const rawPixels = (creature, frameIndex) =>
  creature.frames[frameIndex].map((row) => [...row].map((ch) => (ch === "." ? null : creature.palette[ch])));
// What a rendered avatar actually paints, expanded back to the 12x12 grid (criterion 6).
const drawnPixels = (el, s) => el.kids.map((row) => {
  const cells = row.kids.flatMap((cell) => Array(cell.style.w / s).fill(cell.style.bg ?? null));
  return [...cells, ...Array(12 - cells.length).fill(null)];
});

test("render: mayaloka paints every frame cell in its palette colour and leaves gaps in place", () => {
  herdrStub.state.layout = agentsBlock({ avatars: "mayaloka" });
  const { s } = P.scaleAndOffsets(3);
  for (let seed = 0; seed < creatures.length; seed++) {
    herdrStub.state.shared["agent.avatars"].seed = { c: 3, s: seed };
    assert.deepEqual(drawnPixels(avatar("seed", 3, "done", 0), s), rawPixels(creatures[seed], creatures[seed].animations.done.frames[0]), creatures[seed].id);
  }
});

// The mods tick the renderer, so the animation has to show in what is drawn, not only in frameAndOpacity.
for (const status of ["working", "waiting"]) {
  test(`render: mayaloka ${status} moves to its next frame on the tick`, () => {
    herdrStub.state.layout = agentsBlock({ avatars: "mayaloka" });
    const { s } = P.scaleAndOffsets(3);
    const creature = P.creatureForRecord({ s: 42 });
    const { frames, ticksPerFrame, opacity } = creature.animations[status];
    assert.notDeepEqual(rawPixels(creature, frames[0]), rawPixels(creature, frames[1]));
    for (const [tick, frame] of [[0, frames[0]], [ticksPerFrame, frames[1]]]) {
      const el = avatar(ADDRESS, 3, status, tick);
      assert.equal(el.alpha, opacity);
      assert.deepEqual(drawnPixels(el, s), rawPixels(creature, frame), `tick ${tick}`);
    }
  });
}

// The setting is read on every call: removing it from the layout must bring Classic back without a reload.
test("render: switching Classic → Mayaloka → Classic on one loaded module", () => {
  const classic = () => grid(avatar(ADDRESS, 3, "idle", 0));
  herdrStub.state.layout = agentsBlock(undefined);
  assert.deepEqual(classic(), GOLDEN.idle[0]);
  herdrStub.state.layout = agentsBlock({ avatars: "mayaloka" });
  assert.equal(avatar(ADDRESS, 3, "idle", 0).kids.length, 12);
  herdrStub.state.layout = agentsBlock(undefined);
  assert.deepEqual(classic(), GOLDEN.idle[0]);
});

// Coloured runs of a rendered avatar as absolute x and width in px, per row.
function drawnRuns(el) {
  return el.kids.map((row) => {
    let at = 0;
    const runs = [];
    for (const cell of row.kids) {
      if (cell.style.bg && cell.style.bg !== "#00000000") runs.push(`${at}+${cell.style.w}`);
      at += cell.style.w;
    }
    return runs;
  });
}
