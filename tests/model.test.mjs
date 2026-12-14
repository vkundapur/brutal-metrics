// Unit tests of mods/agent-metrics/model.js (pure logic). Run: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const M = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "..", "mods", "agent-metrics", "model.js")).href);

test("fmt scales k, M and B", () => {
  assert.equal(M.fmt(950), "950");
  assert.equal(M.fmt(12_400), "12k");
  assert.equal(M.fmt(1_250_000), "1.3M");
  assert.equal(M.fmt(2_000_000_000), "2.0B");
});

test("window is inferred: over 200k means 1M; a reported window wins", () => {
  assert.equal(M.winOf({ ctx: 150_000 }), 200_000);
  assert.equal(M.winOf({ ctx: 250_000 }), 1_000_000);
  assert.equal(M.winOf({ ctx: 10, window: 400_000 }), 400_000);
  // after a compaction the context is small again, but the window it once needed has not shrunk
  assert.equal(M.winOf({ ctx: 133_000, peak: 313_000 }), 1_000_000);
});

test("kindOfApp and isCodex", () => {
  assert.equal(M.kindOfApp("claude-code"), "claude");
  assert.equal(M.kindOfApp("codex"), "codex");
  assert.equal(M.kindOfApp("grok"), "grok");
  assert.equal(M.kindOfApp("pi"), "pi");
  assert.notEqual(M.kindOfApp("api"), "pi");      // the whole name matches, not a part of it
  assert.notEqual(M.kindOfApp("copilot"), "pi");
  assert.equal(M.isCodex({ agent: "codex" }), true);
  assert.equal(M.isCodex({}), false);
});

test("account names", () => {
  assert.equal(M.acctName({ kind: "login", email: "a@b.c" }), "a@b.c");
  assert.equal(M.acctName({ kind: "env", label: "API KEY" }), "API KEY");
  assert.equal(M.acctKey(null), "?");
});

test("turnOf maps the turn object to a session-shaped usage", () => {
  const s = { turn: { in: 1, out: 2, cr: 3, cw: 4, by: { m: [1] } } };
  assert.deepEqual(M.turnOf(s), { in: 1, out: 2, cache_read: 3, cache_write: 4, by_model: { m: [1] } });
  const bare = { in: 9 };
  assert.equal(M.turnOf(bare), bare);
});

test("turnsLeft: null when not growing, else turns until the 80% line", () => {
  assert.equal(M.turnsLeft({ hist: [10, 10, 10], ctx: 10 }), null);
  assert.equal(M.turnsLeft({ hist: [1000] , ctx: 1000 }), null);
  // grows 10k a turn, 100k used of 200k: the 80% line (160k) is 6 turns away
  assert.equal(M.turnsLeft({ hist: [80_000, 90_000, 100_000], ctx: 100_000 }), 6);
  // no window, no line to count to, however it grows
  assert.equal(M.turnsLeft({ agent: "pi", hist: [80_000, 90_000, 100_000], ctx: 100_000 }), null);
  // at or past the line there is nothing left to gain
  assert.equal(M.turnsLeft({ hist: [140_000, 150_000, 170_000], ctx: 170_000 }), 0);
});

test("detail: NOW at the line even with no growth history", () => {
  const d = M.detailOf({ ctx: 160_000, window: 200_000, hist: [160_000], in: 0, out: 0, cache_read: 0, cache_write: 0 });
  assert.equal(Object.fromEntries(M.detailRows(d, 0))["TO COMPACT"], "NOW");
});

test("barSegments: 20 cells, ceil fill, orange only past the 16th", () => {
  const seg = (ctx, over = {}) => M.barSegments({ ctx, base: 0, window: 200_000, ...over });
  const count = (a, k) => a.filter((x) => x === k).length;
  const below = seg(158_000);  // 79%
  assert.equal(below.length, 20);
  assert.equal(count(below, "conv"), 16);
  assert.equal(count(below, "high"), 0);
  const at = seg(160_000);  // exactly 80%: 16 filled, nothing orange
  assert.equal(count(at, "conv"), 16);
  assert.equal(count(at, "high"), 0);
  const past = seg(160_200);  // 80.1%: ceil fills 17, one orange
  assert.equal(count(past, "high"), 1);
  assert.equal(count(past, "conv"), 16);
  const full = seg(200_000);  // 20 filled, the last four orange
  assert.equal(count(full, "high"), 4);
  assert.equal(count(full, "free"), 0);
  // base first (system prompt, tools, rules, MCP), then the conversation
  const based = seg(30_000, { base: 20_000 });
  assert.equal(count(based, "base"), 2);
  assert.equal(based[2], "conv");
  // a base larger than the context never overfills the bar
  const clamped = seg(1_000, { base: 5_000 });
  assert.equal(count(clamped, "base"), 1);
  assert.equal(count(clamped, "free"), 19);
  // a system context that itself passes the line is orange past it, not gray
  assert.equal(count(seg(180_000, { base: 180_000 }), "high"), 2);
  // unknown window: no limit to fill against, so no marker and an empty bar
  const unknown = M.barSegments({ agent: "pi", ctx: 10 });
  assert.deepEqual(unknown, Array(20).fill("free"));
});

test("atLine: at or past 80% of a known window", () => {
  assert.equal(M.atLine({ ctx: 158_000 }), false);
  assert.equal(M.atLine({ ctx: 160_000 }), true);
  assert.equal(M.atLine({ ctx: 160_200 }), true);
  assert.equal(M.atLine({ agent: "pi", ctx: 10 }), false);
  assert.equal(M.atLine(null), false);
});

test("headline: working, waiting, both, neither, and the read states", () => {
  const h = M.headlineOf;
  assert.equal(h({ count: 2, working: 2 }), "2 WORKING");
  assert.equal(h({ count: 3, working: 2, waiting: 1 }), "2 WORKING · 1 WAITING");
  assert.equal(h({ count: 1, working: 0, waiting: 1 }), "1 WAITING");
  assert.equal(h({ count: 2, working: 0, waiting: 0 }), "ALL IDLE");
  assert.equal(h({ count: 0, loading: true }), "READING…");
  assert.equal(h({ count: 0, failed: true }), "READ FAILED");
  assert.equal(h({ count: 0 }), "NO AGENTS");
});

test("statusLabel: idle and done carry how long, a child without a time shows the word", () => {
  const now = 1_700_000_000_000;
  assert.equal(M.statusLabel("idle", { since: now - 4 * 60_000, now }), "IDLE 4m");
  assert.equal(M.statusLabel("done", { since: now - 4 * 60_000, now }), "DONE 4m");
  assert.equal(M.statusLabel("idle", { since: null, now }), "IDLE");
  assert.equal(M.statusLabel("idle"), "IDLE");
  assert.equal(M.statusLabel("blocked", { since: now, now }), "NEEDS YOU");
  assert.equal(M.statusLabel("waiting", { wait: 2 }), "WAITING 2");
  assert.equal(M.statusLabel("working", { since: now - 60_000, now }), "WORKING");
});

test("cost: all priced, mixed, none; a reported zero and an estimate", () => {
  const claude = { agent: "claude", by_model: { "claude-sonnet-5-5": [1_000_000, 0, 0, 0, 0] } };
  const codex = { agent: "codex", by_model: {} };
  assert.equal(M.costLine([claude]), "SESSION $2.00");
  assert.equal(M.costLine([claude, codex, null]), "SESSION $2.00 · PARTIAL");  // an agent with no session is unpriced
  assert.equal(M.costLine([codex, null]), "SESSION —");
  assert.equal(M.costLine([]), "SESSION —");
  assert.equal(M.costLine([{ agent: "pi", cost_usd: 0, by_model: {} }]), "SESSION $0.00");  // a reported 0 is a price
  assert.equal(M.costLine([{ agent: "claude", by_model: { "claude-sonnet-9-9": [1_000_000, 0, 0, 0, 0] } }]), "SESSION ~$2.00");
  // the whole session, whatever the card shows: a turn's tokens never change the total
  const withTurn = { ...claude, turn: { in: 1, out: 1, cr: 0, cw: 0, by: { "claude-sonnet-5-5": [5_000_000, 0, 0, 0, 0] } } };
  assert.equal(M.costLine([withTurn]), M.costLine([claude]));
});

test("age", () => {
  assert.equal(M.age(10_000), "now");
  assert.equal(M.age(5 * 60_000), "5m");
  assert.equal(M.age(2 * 3_600_000), "2h");
  assert.equal(M.age(3 * 86_400_000), "3d");
});

test("normPath drops the WSL prefix, trailing slash and case", () => {
  assert.equal(M.normPath(String.raw`\\wsl.localhost\Ubuntu\home\Ale\proj` + "\\"), "/home/ale/proj");
  assert.equal(M.normPath(null), "");
});

test("cost: a family fallback is an estimate, a known model is not", () => {
  const known = M.costOf({ "claude-sonnet-5-5": [1_000_000, 0, 0, 0, 0] });
  assert.equal(known.usd, 2);
  assert.equal(known.estimated, false);
  const unknown = M.costOf({ "claude-sonnet-9-9": [1_000_000, 0, 0, 0, 0] });
  assert.equal(unknown.estimated, true);
  assert.equal(M.moneyOf(1.2, true), "~$1.20");
  assert.equal(M.moneyOf(120, false), "$120");
});

// ---- matchSessions ----
const ctx = (over = {}) => ({ created: {}, titleOf: () => null, folderOf: () => "", kinds: {}, ...over });

test("match by title and folder, ahead of a newer session elsewhere", () => {
  const sessions = [
    { session: "s1", title: "Fix login", cwd: "/home/ale/a", mtime: 1, started: 0 },
    { session: "s2", title: "Fix login", cwd: "/home/ale/b", mtime: 9, started: 0 },
  ];
  const out = M.matchSessions(sessions, [{ address: "t1", depth: 0 }], ctx({ titleOf: () => "Fix login", folderOf: () => "/home/ale/a" }));
  assert.equal(out.t1.session, "s1");
});

test("a Claude session never goes to a Codex terminal", () => {
  const sessions = [{ session: "s1", title: "x", cwd: "/p", mtime: 1, started: 0 }];
  const out = M.matchSessions(sessions, [{ address: "t1", depth: 0 }], ctx({ titleOf: () => "x", folderOf: () => "/p", kinds: { t1: "codex" } }));
  assert.deepEqual(out, {});
});

test("terminals started together pair with sessions in order of start", () => {
  const sessions = [
    { session: "a", title: "", cwd: "/x", started: 1000, mtime: 1 },
    { session: "b", title: "", cwd: "/x", started: 2000, mtime: 1 },
  ];
  const list = [{ address: "t2", depth: 0 }, { address: "t1", depth: 0 }];
  const out = M.matchSessions(sessions, list, ctx({ created: { t1: 900, t2: 1900 } }));
  assert.equal(out.t1.session, "a");
  assert.equal(out.t2.session, "b");
});

test("last resort: the newest unused session in the same folder", () => {
  const sessions = [
    { session: "old", cwd: "/p", mtime: 1, started: 0 },
    { session: "new", cwd: "/p", mtime: 5, started: 0 },
  ];
  const out = M.matchSessions(sessions, [{ address: "t1", depth: 0 }], ctx({ folderOf: () => "/p" }));
  assert.equal(out.t1.session, "new");
});

test("rollover: /new moves a pi terminal to the session that starts after it", () => {
  // both session files stay discoverable; created-time pairing would keep the old one
  const sessions = [
    { session: "old", title: "", cwd: "/p", mtime: 100, started: 1000 },
    { session: "new", title: "", cwd: "/p", mtime: 101, started: 121_000 },
  ];
  const out = M.matchSessions(sessions, [{ address: "t1", depth: 0 }],
    ctx({ created: { t1: 900 }, folderOf: () => "/p", rolled: { t1: 120_000 } }));
  assert.equal(out.t1.session, "new");
  // until the new session shows up the terminal stays unpaired instead of falling back to the old one
  const none = M.matchSessions(sessions, [{ address: "t1", depth: 0 }],
    ctx({ created: { t1: 900 }, folderOf: () => "/p", rolled: { t1: 200_000 } }));
  assert.deepEqual(none, {});
});

test("rollover: another pi terminal in the folder keeps its own session", () => {
  const sessions = [
    { session: "old", title: "", cwd: "/p", mtime: 100, started: 1000 },
    { session: "new", title: "", cwd: "/p", mtime: 101, started: 121_000 },
  ];
  const list = [{ address: "t1", depth: 0 }, { address: "t2", depth: 0 }];
  const out = M.matchSessions(sessions, list,
    ctx({ created: { t1: 900, t2: 950 }, folderOf: () => "/p", rolled: { t1: 120_000 } }));
  assert.equal(out.t1.session, "new");
  assert.equal(out.t2.session, "old");
});

test("kindInfo: every agent kind has a name and a logo that exists", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const root = path.resolve(import.meta.dirname, "..");
  for (const kind of ["claude", "codex", "grok", "antigravity", "pi"]) {
    const k = M.kindInfo(kind);
    assert.ok(k.name, kind);
    assert.ok(fs.existsSync(path.join(root, k.icon.replace(/^mods\//, "mods/"))), `${kind} logo file ${k.icon}`);
  }
  assert.equal(M.kindInfo("claude").tint, null);   // own colors: drawn as an image
  assert.equal(M.kindInfo("pi").tint, null);       // own colors: drawn as an image
  assert.ok(M.kindInfo("grok").tint);              // one color (currentColor): drawn as a tinted svg
  assert.equal(M.kindOfApp("antigravity"), "antigravity");
  assert.equal(M.kindOfApp("agy"), "antigravity");
  assert.equal(M.kindInfo(null), null);
});

test("sessionCost: the agent's own cost, the Claude table, or none", () => {
  assert.deepEqual(M.sessionCost({ agent: "grok", cost_usd: 0.5, by_model: {} }), { usd: 0.5, estimated: false });
  assert.deepEqual(M.sessionCost({ agent: "pi", cost_usd: 0.25, by_model: { "claude-sonnet-5-5": [1_000_000, 0, 0, 0, 0] } }), { usd: 0.25, estimated: false });   // pi's own figure, not the Anthropic table
  assert.equal(M.sessionCost({ agent: "codex", by_model: {} }), null);
  assert.equal(M.sessionCost({ agent: "antigravity", by_model: {} }), null);
  assert.equal(M.sessionCost({ agent: "claude", by_model: { "claude-sonnet-5-5": [1_000_000, 0, 0, 0, 0] } }).estimated, false);
  assert.equal(M.sessionCost(null), null);
});

test("winOf: pi reports its own window only, other agents keep today's rule", () => {
  assert.equal(M.winOf({ agent: "pi", ctx: 10 }), null);                 // no models.json entry: no window is invented
  assert.equal(M.winOf({ agent: "pi", ctx: 10, window: 200_000 }), 200_000);
  assert.equal(M.winOf({ agent: "claude", ctx: 150_000 }), 200_000);     // Claude keeps the inferred window
  assert.equal(M.winOf({ agent: "grok", ctx: 10 }), 200_000);
});

test("turnsLeft: null without a window", () => {
  assert.equal(M.turnsLeft({ agent: "pi", ctx: 10, hist: [1, 5, 10] }), null);
});

test("costTipOf: the agent's own cost says so, the table cost keeps COST_TIP", () => {
  assert.equal(M.costTipOf({ agent: "pi", cost_usd: 0.25 }, false), M.AGENT_COST_TIP);
  assert.equal(M.costTipOf({ agent: "grok", cost_usd: 0.5 }, false), M.AGENT_COST_TIP);
  assert.equal(M.costTipOf({ agent: "claude" }, false), M.COST_TIP);
  assert.equal(M.costTipOf({ agent: "claude" }, true), M.COST_TIP + ". Estimated: a model here has no list price in the table, so its family's price is used");
});

// ---- TURN and RUN times (part p3) ----
test("durText: 45s, 1m12, 35m, 1h05; nothing when unknown, never 0s", () => {
  assert.equal(M.durText(45_000), "45s");
  assert.equal(M.durText(999), null);
  assert.equal(M.durText(72_000), "1m12");
  assert.equal(M.durText(2_100_000), "35m");
  assert.equal(M.durText(3_900_000), "1h05");
  assert.equal(M.durText(59_999), "59s");
  assert.equal(M.durText(3_600_000), "1h00");
  for (const bad of [null, undefined, 0, -5, NaN, Infinity, "5000"]) assert.equal(M.durText(bad), null, String(bad));
});

test("turnRun: a working card counts from turn_start, an idle one shows the turn it had", () => {
  const now = 1_700_000_000_000;
  const s = { turn_start: now - 50_000, turn_ms: 8_000, run_ms: 600_000 };
  assert.deepEqual(M.turnRun(s, { working: true, now }), { turn: "50s", run: "10m50" });
  assert.deepEqual(M.turnRun(s, { working: false, now }), { turn: "8s", run: "10m08" });
  // working with no turn_start either (a session that never saw a prompt) falls back to the recorded turn
  assert.deepEqual(M.turnRun({ turn_ms: 12_000, run_ms: 0 }, { working: true, now }), { turn: "12s", run: "12s" });
});

test("turnRun: unknown is nothing, never 0s, and pi's two figures carry ~", () => {
  // Grok and Antigravity send none of the three fields
  assert.deepEqual(M.turnRun({ agent: "grok" }, { working: true, now: 0 }), { turn: null, run: null });
  assert.deepEqual(M.turnRun(null, {}), { turn: null, run: null });
  // a turn that has not done anything yet is unknown, not 0s
  assert.deepEqual(M.turnRun({ turn_start: 1_000, turn_ms: 0, run_ms: 0 }, { working: false, now: 2_000 }), { turn: null, run: null });
  // an open turn with a known start still counts while working
  assert.deepEqual(M.turnRun({ agent: "pi", turn_start: 0, turn_ms: null, run_ms: 60_000 }, { working: true, now: 30_000 }),
    { turn: "~30s", run: "~1m30" });
  // an unknown turn leaves RUN unknown too: there is nothing to add
  assert.deepEqual(M.turnRun({ agent: "pi", turn_start: null, turn_ms: null, run_ms: 0 }, {}), { turn: null, run: null });
});
