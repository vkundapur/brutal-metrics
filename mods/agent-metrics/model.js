// Pure logic of the Metrics panel: no Herdr imports, so it runs under `node --test` (see scripts/).
// Prices, window and agent-kind rules, formatting, and the pairing of terminals with sessions.

// Anthropic API list prices, USD per million tokens: [input, output, cache read, cache write 5m, cache write 1h].
// Source: platform.claude.com/docs/en/about-claude/pricing (checked 2026-11-12). Keyed by model id without a
// date suffix; "@long" is a request over the model's long-prompt size (the collector tags those).
export const PRICES = {
  "claude-fable-5-2": [8, 40, 0.2, 10, 16],
  "claude-mythos-5-2": [8, 40, 0.2, 10, 16],
  "claude-fable-5-1": [10, 50, 0.25, 12.5, 20],
  "claude-mythos-5-1": [10, 50, 0.25, 12.5, 20],
  "claude-fable-5": [10, 50, 1, 12.5, 20],
  "claude-mythos-5": [10, 50, 1, 12.5, 20],
  "claude-opus-5-5": [4, 20, 0.2, 5, 8],
  "claude-opus-5": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-8": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-7": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-6": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-5": [5, 25, 0.5, 6.25, 10],
  "claude-opus-4-1": [15, 75, 1.5, 18.75, 30],
  "claude-opus-4": [15, 75, 1.5, 18.75, 30],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5, 4],
  "claude-sonnet-5": [2, 10, 0.2, 2.5, 4],
  "claude-sonnet-4-6": [3, 15, 0.3, 3.75, 6],
  "claude-sonnet-4-5": [3, 15, 0.3, 3.75, 6],
  "claude-sonnet-4": [3, 15, 0.3, 3.75, 6],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125, 0.2],
  "claude-haiku-5-5@long": [0.5, 2.5, 0.05, 0.625, 1],
  "claude-haiku-4-5": [1, 5, 0.1, 1.25, 2],
};
// A model not in the table: priced by its family's current model, and the cost is shown as an estimate (~).
export const FAMILY = [[/fable|mythos/, "claude-fable-5-2"], [/opus/, "claude-opus-5-5"], [/haiku/, "claude-haiku-5-5"], [/./, "claude-sonnet-5-5"]];
export const COST_TIP = "API-equivalent cost at Anthropic list prices, not what a subscription is billed";
export const WARN = 0.6, HIGH = 0.8;
// Context window: Claude Code reports no limit, so infer it (ever over 200k means the 1M window).
export const windowOf = (ctx) => (ctx > 200_000 ? 1_000_000 : 200_000);
// A session's window: Codex reports its own; Claude's is inferred from the context size; pi reports its own only
// for models listed in its models.json, so a missing window means unknown — the panel shows the context size
// without a limit.
export const winOf = (s) => (s?.agent === "pi" && !s.window ? null : s?.window || windowOf(Math.max(s?.ctx ?? 0, s?.peak ?? 0)));
// Which agent a session or a terminal is: "claude", "codex", "grok", "pi", or null when the terminal doesn't say.
// pi matches the whole name only, so an app called `api` or `copilot` is not read as pi.
export const kindOfApp = (app) => (/codex/i.test(app ?? "") ? "codex" : /claude/i.test(app ?? "") ? "claude" : /grok/i.test(app ?? "") ? "grok" : /antigravity|^agy$/i.test(app ?? "") ? "antigravity" : /^pi$/i.test(app ?? "") ? "pi" : null);
// How an agent kind is shown: its name (tooltip) and logo (the SVGs Herdr ships in ~/.config/herdr-app/icons).
// `tint` is a color for a one-color logo drawn with currentColor; a logo with its own colors has none.
export const KINDS = {
  claude: { name: "Claude Code", icon: "mods/agent-metrics/kind-claude.svg", tint: null },
  codex: { name: "Codex", icon: "mods/agent-metrics/kind-codex.svg", tint: "#e8eef2" },
  grok: { name: "Grok Build", icon: "mods/agent-metrics/kind-grok.svg", tint: "#adc1cc" },
  antigravity: { name: "Antigravity", icon: "mods/agent-metrics/kind-antigravity.svg", tint: null },
  pi: { name: "pi", icon: "mods/agent-metrics/kind-pi.svg", tint: null },
};
export const kindInfo = (kind) => KINDS[kind] ?? null;
export const isCodex = (s) => s?.agent === "codex";

export const fmt = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n));

export const money = (x) => (x >= 100 ? "$" + Math.round(x) : x >= 10 ? "$" + x.toFixed(1) : "$" + x.toFixed(2));

// Account of a session as the collector resolved it: login email, or the credential kind (API KEY, BEDROCK...).
export const acctName = (a) => (a ? (a.kind === "login" ? a.email : a.label) : null);
export const acctKey = (a) => acctName(a) ?? "?";

// Usage of the current turn (everything since the person's last prompt), in the same shape as a session.
export function turnOf(s) {
  const t = s?.turn;
  return t ? { in: t.in, out: t.out, cache_read: t.cr, cache_write: t.cw, by_model: t.by } : s;
}

// Price row of a collector model key: exact id, then the id without a date suffix (-20251001), else null.
export function priceOf(key) {
  const [id, tier] = key.split("@"), base = id.replace(/-\d{8}$/, ""), sfx = tier ? "@" + tier : "";
  return PRICES[id + sfx] ?? PRICES[base + sfx] ?? PRICES[base] ?? null;
}

// USD of a by-model usage map ({model: [in, out, cache read, write 5m, write 1h]}; an older 4-long row's write
// counts as 5m). `estimated` is true when some model with usage had no price of its own.
export function costOf(by) {
  let usd = 0, estimated = false;
  for (const [key, [i = 0, o = 0, cr = 0, w5 = 0, w1 = 0]] of Object.entries(by ?? {})) {
    let p = priceOf(key);
    if (!p) {
      p = PRICES[FAMILY.find(([re]) => re.test(key))[1]];
      if (i || o || cr || w5 || w1) estimated = true;
    }
    usd += (i * p[0] + o * p[1] + cr * p[2] + w5 * p[3] + w1 * p[4]) / 1e6;
  }
  return { usd, estimated };
}
// USD of a whole session, or null when no price applies. An agent that reports its own cost (Grok: cost_usd) is
// trusted; Claude is priced from the table; Codex (a plan) and Antigravity (no price published) have none.
export function sessionCost(s) {
  if (!s) return null;
  if (s.cost_usd != null) return { usd: s.cost_usd, estimated: false };
  return (s.agent ?? "claude") === "claude" ? costOf(s.by_model) : null;
}
export const moneyOf = (usd, estimated) => (estimated ? "~" : "") + money(usd);
export const AGENT_COST_TIP = "Cost reported by the agent";
export const costTip = (estimated) => COST_TIP + (estimated ? ". Estimated: a model here has no list price in the table, so its family's price is used" : "");
// Only pi and Grok sessions carry cost_usd (their own figure); Claude is priced from the table.
export const costTipOf = (s, estimated) => (s?.cost_usd != null ? AGENT_COST_TIP : costTip(estimated));

// A Windows path as WSL sees it (C:\Users\you -> /mnt/c/Users/you); other paths unchanged.
export function wslPath(p) {
  const u = p.replaceAll("\\", "/"), m = u.match(/^([A-Za-z]):\/(.*)$/);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2]}` : u;
}

// ~N turns until the 80% line, where the card asks for /compact (null when not growing or the window is unknown).
// An estimate from the average growth of recent positive context samples: several providers record per request.
export function turnsLeft(s) {
  if (winOf(s) === null) return null;
  const h = s?.hist ?? [], d = [];
  for (let i = 1; i < h.length; i++) if (h[i] > h[i - 1]) d.push(h[i] - h[i - 1]);
  if (d.length < 2) return null;
  const avg = d.reduce((x, y) => x + y, 0) / d.length;
  return Math.max(0, Math.ceil((winOf(s) * HIGH - s.ctx) / avg));
}

// A card's context bar: 20 segments, filled = ceil(ctx / win * 20); the filled ones past the line are orange.
export const BAR_SEGS = 20;
export const HIGH_SEG = Math.round(BAR_SEGS * HIGH);  // 16: the marker sits after this segment
// Whether /compact is due: at or past the line, on the unrounded ratio.
export const atLine = (s) => winOf(s) !== null && (s?.ctx ?? 0) / winOf(s) >= HIGH;

// One segment per cell: "base" (system prompt, tools, rules, MCP), "conv", "high" (past the line) or "free".
// An unknown window has no limit to fill against: an empty bar and no marker.
export function barSegments(s) {
  const win = winOf(s);
  if (win === null) return Array(BAR_SEGS).fill("free");
  const ctx = s?.ctx ?? 0;
  const n = Math.min(BAR_SEGS, Math.ceil((ctx / win) * BAR_SEGS));
  const base = Math.min(s?.base ?? 0, ctx);
  const nb = base > 0 ? Math.min(n, Math.max(1, Math.round((base / win) * BAR_SEGS))) : 0;
  return Array.from({ length: BAR_SEGS }, (_, i) => (i >= n ? "free" : i >= HIGH_SEG ? "high" : i < nb ? "base" : "conv"));
}

// The panel's headline: what the agents in scope are doing, in one line.
//   working: N WORKING, plus · N WAITING when a parent waits; waiting alone: N WAITING; neither: ALL IDLE.
export function headlineOf({ count = 0, working = 0, waiting = 0, loading = false, failed = false } = {}) {
  if (loading) return "READING…";
  if (failed) return "READ FAILED";
  if (!count) return "NO AGENTS";
  const w = (n, word) => `${n} ${word}`;
  if (working) return w(working, "WORKING") + (waiting ? ` · ${w(waiting, "WAITING")}` : "");
  return waiting ? w(waiting, "WAITING") : "ALL IDLE";
}

// The status badge: NEEDS YOU, WAITING N, or the state in caps with how long it has been so (AgentInfo.since).
// An idle or done agent keeps its time from DONE to IDLE (acknowledging does not reset `since`); a child
// terminal reports no `since`, so it shows the word alone.
export function statusLabel(state, { wait = 0, since = null, now = Date.now() } = {}) {
  if (state === "blocked") return "NEEDS YOU";
  if (state === "waiting") return `WAITING ${wait}`;
  const word = String(state ?? "idle").toUpperCase();
  return (state === "idle" || state === "done") && Number.isFinite(since) ? `${word} ${age(now - since)}` : word;
}

// Whole-session cost of the agents in scope, in both views. A row is priced when it has a session and
// sessionCost() is not null (a reported 0 is a price); PARTIAL when any row, session or not, is unpriced;
// "—" when none is priced at all.
export function costSummary(rows) {
  let usd = 0, estimated = false, priced = 0, unpriced = 0;
  for (const s of rows ?? []) {
    const c = s ? sessionCost(s) : null;
    if (!c) { unpriced++; continue; }
    priced++; usd += c.usd; if (c.estimated) estimated = true;
  }
  return { usd, estimated, priced, unpriced };
}
export const costLine = (rows) => {
  const c = costSummary(rows);
  if (!c.priced) return "SESSION —";
  return `SESSION ${moneyOf(c.usd, c.estimated)}` + (c.unpriced ? " · PARTIAL" : "");
};

// Time since the last activity: now, 5m, 2h, 3d.
export const age = (ms) => { const m = Math.floor(ms / 60000); return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };

// A duration as the card shows it: 45s, 1m12, 35m, 1h05. Unknown (missing, zero or negative) is null, never 0s.
export function durText(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 1000) return null;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m${String(s % 60).padStart(2, "0")}` : `${m}m`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

// TURN and RUN of one card (text, null when unknown). A working agent's turn has lasted from turn_start to now and
// RUN is the earlier turns plus it; otherwise the turn it recorded is shown. pi records no duration: ~ (estimated).
export function turnRun(s, { working = false, now = Date.now() } = {}) {
  const live = working && Number.isFinite(s?.turn_start) ? Math.max(0, now - s.turn_start) : null;
  const turn = live ?? (Number.isFinite(s?.turn_ms) ? s.turn_ms : null);
  const run = turn !== null && Number.isFinite(s?.run_ms) ? s.run_ms + turn : null;
  const est = s?.agent === "pi" ? "~" : "";
  const t = durText(turn), r = durText(run);
  return { turn: t && est + t, run: r && est + r };
}

// A path as comparable text: slashes, no \wsl.localhost\<distro> prefix, no trailing slash, lower case.
export const normPath = (p) => (p ?? "").replaceAll("\\", "/").replace(/^\/\/wsl[.]localhost\/[^/]+/i, "").replace(/\/+$/, "").toLowerCase();

// Pairs terminals with collector sessions. Pure: everything it needs about the terminals is passed in.
//   sessions: the collector's list; list: [{ address, depth }]; created: address -> created_ms;
//   titleOf(address): the terminal's title; folderOf(address): its normalized folder; kinds: address -> "claude" | "codex";
//   rolled: address -> ms a /new was sent there (pi starts a fresh session in the same terminal).
// Returns { address: session }.
export function matchSessions(sessions, list, { created, titleOf, folderOf, kinds, rolled }) {
  const out = {}, used = new Set();
  // 0) Same title: Claude Code sets the terminal title to its session title (ai-title, or the /rename),
  // which survives restarts and resumes, when terminal creation times say nothing. Sub-agents first, so
  // a parent whose title went stale and matches a sub-agent's falls through to the rules below.
  const clean = (x) => (x ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim().toLowerCase();
  // A Claude session never goes to a Codex terminal, nor the reverse; a terminal that reports no app takes either.
  const fits = (addr, s) => !kinds[addr] || kinds[addr] === (s.agent ?? "claude");
  // Codex titles its terminal "<thread name> | <folder>"; Claude Code uses the session title as is.
  const sameTitle = (term, sess) => Boolean(sess) && (term === sess || term.startsWith(sess + " | "));
  // A rolled pi terminal pairs the newest session in its folder that started around/after the /new;
  // the older session's file is still discoverable, so the other rules would keep it. Until such a
  // session shows up the terminal stays unpaired (no fallback to the stale one). Skipped by every
  // rule below, so several pi terminals in one folder stay separate.
  const rolledSet = new Set(list.filter((a) => rolled?.[a.address]).map((a) => a.address));
  for (const a of list) {
    const r = rolled?.[a.address];
    if (!r) continue;
    const here = folderOf(a.address);
    const s = sessions.filter((s) => !used.has(s.session) && fits(a.address, s) && here && normPath(s.cwd) === here && (s.started ?? 0) >= r - 10000)
      .sort((x, y) => (y.mtime ?? 0) - (x.mtime ?? 0))[0];
    if (s) { out[a.address] = s; used.add(s.session); }
  }
  // Two sessions can share a title (two agents named after the same AGENTS.md). Pair title plus folder
  // first, then title alone, so a terminal in that folder isn't robbed by one elsewhere with the newer mtime.
  for (const sameFolder of [true, false]) {
    for (const a of [...list].sort((x, y) => y.depth - x.depth)) {
      if (out[a.address] || rolledSet.has(a.address)) continue;
      const t = clean(titleOf(a.address)), here = folderOf(a.address);
      if (!t || (sameFolder && !here)) continue;
      const s = sessions.filter((s) => !used.has(s.session) && fits(a.address, s) && sameTitle(t, clean(s.title)) && (!sameFolder || normPath(s.cwd) === here))
        .sort((x, y) => (y.mtime ?? 0) - (x.mtime ?? 0))[0];
      if (s) { out[a.address] = s; used.add(s.session); }
    }
  }
  // Terminals started together launch their agents in the same order, so pair them in order:
  // the earliest unused session that started within a minute after each terminal's creation.
  const byStart = [...sessions].sort((x, y) => x.started - y.started);
  for (const a of [...list].filter((a) => created[a.address] && !out[a.address] && !rolledSet.has(a.address)).sort((x, y) => created[x.address] - created[y.address])) {
    const c = created[a.address];
    const s = byStart.find((s) => !used.has(s.session) && fits(a.address, s) && s.started - c >= -2000 && s.started - c < 60000);
    if (s) { out[a.address] = s; used.add(s.session); }
  }
  // Last: the newest unused session running in the same folder (an agent typed into a shell).
  for (const a of list) {
    if (out[a.address] || rolledSet.has(a.address)) continue;
    const here = folderOf(a.address);
    const cand = sessions.filter((s) => !used.has(s.session) && fits(a.address, s) && here && normPath(s.cwd) === here).sort((x, y) => (y.mtime ?? 0) - (x.mtime ?? 0))[0];
    if (cand) { out[a.address] = cand; used.add(cand.session); }
  }
  return out;
}

// What the detail dialog shows about one session: a plain, JSON-safe snapshot (it travels through shared
// state, from the Metrics tab that owns the collector to the dialog, which runs in its own view).
export function detailOf(s) {
  if (!s) return null;
  const win = winOf(s), used = s.in + s.cache_read + s.cache_write;
  const t = turnOf(s);
  return {
    kind: s.agent ?? "claude", model: s.model ?? null, account: acctName(s.account), cwd: s.cwd ?? null,
    session: s.session ?? null, title: s.title ?? null, started: s.started ?? null, mtime: s.mtime ?? null,
    ctx: s.ctx ?? 0, win, base: Math.min(s.base ?? 0, s.ctx ?? 0),
    cachePct: Math.round((s.cache_read / Math.max(1, used)) * 100), left: turnsLeft(s),
    tokens: { in: s.in, out: s.out, cw: s.cache_write, cr: s.cache_read },
    turn: { in: t.in, out: t.out, cw: t.cache_write, cr: t.cache_read },
    turns: s.turns ?? 0, tools: s.tools ?? 0, tool: s.tool ?? null,
    planUsed: s.agent === "codex" && s.plan?.used != null ? Math.round(s.plan.used) : null,
    config: { plugins: s.config?.plugins ?? [], mcp: s.config?.mcp ?? [], hooks: s.config?.hooks ?? [] },
  };
}

// The dialog's label/value rows for a detailOf() snapshot. `now` (ms) is passed in so it stays pure.
export function detailRows(d, now) {
  if (!d) return [];
  const tok = (x) => fmt((x?.in ?? 0) + (x?.out ?? 0) + (x?.cw ?? 0));
  const rows = [
    ["MODEL", d.model ?? "—"],
    ["ACCOUNT", d.account ?? "?"],
    ["FOLDER", d.cwd ?? "—"],
    ["SESSION", d.session ? d.session.slice(0, 8) : "—"],
    ["CONTEXT", d.win === null ? fmt(d.ctx) : `${fmt(d.ctx)} / ${fmt(d.win)} (${Math.round((d.ctx / d.win) * 100)}%)`],
    ["BASE", `${fmt(d.base)} (system prompt, tools, rules, MCP)`],
    ["CACHE HIT", `${d.cachePct}%`],
    // past the line is a fact of this snapshot; turns left needs a growth history, the line does not
    ["TO COMPACT", d.win !== null && d.ctx / d.win >= HIGH ? "NOW" : d.left === null ? "—" : `~${d.left > 99 ? "99+" : d.left}`],
    ["TOKENS · SESSION", tok(d.tokens)],
    ["TOKENS · LAST TURN", tok(d.turn)],
    ["TURNS", String(d.turns)],
    ["TOOL CALLS", String(d.tools)],
    ["LAST TOOL", d.tool ?? "—"],
    ["STARTED", d.started ? `${age(now - d.started)} ago` : "—"],
    ["LAST ACTIVITY", d.mtime ? age(now - d.mtime) : "—"],
    ["CONFIGURED", `${d.config.plugins.length} plugins · ${d.config.mcp.length} MCP · ${d.config.hooks.length} hooks`],
  ];
  if (d.planUsed !== null) rows.splice(8, 0, ["PLAN USED", `${d.planUsed}%`]);
  return rows;
}
