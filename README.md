# Brutal Metrics

A [Herdr](https://herdr.dev) layout with a card-style metrics panel. It shows
what each Claude Code, Codex, Grok Build, Antigravity or pi agent in a space is doing: tokens, cache, plan
use (Codex), how full its context window is, and what the session costs.

![Brutal Metrics](preview.png)

## Features

- **Status panel** at the top, on its own navy background, top to bottom:
  - **SPACE**, **PROJECT** and **ALL** buttons (the scope switch) on the left and the
    headline on the right;
  - the **SESSION** / **LAST TURN** switch at the left, the tokens of the space in the
    middle, and the session's cost under that figure;
  - `CACHE` (cache reads as a share of all input tokens), `CTX MAX` (the fullest context
    window among the agents, tinted from 80%) and `AGENTS`, summed over the space;
  - one line `N PLUGINS · N MCP · N HOOKS`, the configured items across the agents.
- **One card per agent**, with sub-agents nested under it:
  - the logo of its agent (Claude Code, Codex, Grok Build, Antigravity or pi) above the terminal code, with the name and model on hover;
  - the status badge: `IDLE 4m` / `DONE 4m`, or `WORKING`, `WAITING N`, `NEEDS YOU`;
  - a thin 20-segment context bar split into base (system prompt, tools,
    MCP), conversation and free space, with a marker at 80%; the segments past
    that line are orange;
  - the context size against the window size, the cache hit rate, and an
    estimate of turns left before /compact is due (`COMPACT NOW` in orange once
    it is);
  - the tool the agent is running;
  - `TURN 1m12 · RUN 35m` at the left of the buttons: how long the current (or last) user turn has
    been going, and the turns before it. TURN counts up while the agent works. A time the agent
    recorded is used as recorded; pi keeps no such record, so its two figures carry `~` (estimated).
    An unknown time shows nothing.
  - a `/COMPACT` button (one click, orange once the line is passed) and a two-click `/CLEAR` button (on a pi
    card the two clicks send pi's `/new`, a new session, instead of `/clear`).
- **Alerts**: when an agent needs you, the panel turns rust and shows a
  blinking `NEEDS YOU`. The headline counts parents waiting on their sub-agents
  (`2 WORKING · 1 WAITING`).
- **Pixel-art avatars**: each agent gets a random sprite, the same in the
  sidebar and in the panel. Active agents' avatars animate, and working agents
  get a moving rainbow border. A second pack, [Mayaloka](#avatar-packs-classic-or-mayaloka),
  can replace every sprite with a creature from the user's own art.
- **Flow tab**: a vertical flowchart of the messages the agents send each
  other with `hc send`. The orchestrator sits on top, linked to every agent;
  a pulse runs from sender to receiver on each message, and the route stays
  lit for a few seconds. Each node shows the status, the terminal code and
  how many messages it sent and received; rest the pointer on the counts for
  the last messages that node took part in. Only real sends are drawn: if the
  feed is missing, failed or stale the tab says so (with RETRY) instead of
  simulating traffic.
- **Files panel**: a lazy file tree of the focused pane's folder, with git
  status marks and a read-only preview.
- **Simulator tab**: the booted simulator's screen, streamed through `serve-sim`, and
  interactive: taps, swipes, typing and the Home, Lock, Volume and Rotate buttons work in
  the panel. An iPhone shows inside its real device frame, generated at runtime from your
  own Xcode (no Apple image in the repo). macOS with Xcode only. iOS simulators only:
  Android emulators are not supported yet (the copied Android code is untested).
- **Files**, **Metrics**, **Flow** and **Simulator** buttons in the tab bar open the side panel. Each
  space remembers which one was open.

## Avatar packs: Classic or Mayaloka

Avatars come in two packs. **Classic** (the random 8×8 sprites) is the default. **Mayaloka** draws one of the twelve creatures of the user's own Mayaloka concept instead: the same seed that picks a Classic sprite picks a creature, so an agent keeps the same one in the Metrics tab, the Flow tab and the Agents sidebar, across restarts. Two agents can share a creature.

The pack is one value in the layout file, on the `agents` block:

```json
{
  "id": "agents",
  "type": "block",
  "content": { "mod": "agents-metrics", "props": { "avatars": "mayaloka" } },
  "size": { "weight": 1 },
  "min": 90
}
```

Only that exact string opts in; remove the `"props"` entry, keeping `"mod"` (or write any other value), for Classic. Nothing is stored elsewhere, so switching needs no restart of a mod and leaves nothing stale behind. Blocked agents hold the creature's marker frame instead of flashing. See [RECIPE.md](RECIPE.md) for how it draws.

## Install

Paste this into your coding agent:

```
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/coldtatooine/brutal-metrics
```

To install it by hand:

1. Copy `layouts/brutal-metrics.json` to `~/.config/herdr-app/layouts/`.
2. Copy the seven folders in `mods/` (`agent-metrics`, `agents-metrics`, `tabs-metrics`,
   `files-metrics`, `agent-flow`, `sim-preview`, `sim-preview-screen`) to
   `~/.config/herdr-app/mods/`.
3. Switch to the layout with `ctrl-shift-l`, or run
   `herdr-app do layout.switch '{"name":"brutal-metrics"}'`.

Your own layout stays as it is. Press `ctrl-shift-l` to switch back.

## Scope, loading and errors

- The **SPACE**, **PROJECT** and **ALL** buttons at the top of the status panel pick the agents
  shown, in both the Metrics and the Flow tabs (one shared switch, the Flow tab has its own
  row of buttons): **SPACE** (the shown space, the default), **PROJECT** (every agent, in any
  space, whose folder is the focused terminal's) or **ALL**.
- Nothing reads zero until the collector has answered once: the numbers show `…`, cards say
  `READING…`, and an empty list shows pulsing placeholders. If a read fails, the last data
  stays and a red bar says `STALE · READ FAILED: …` with a **RETRY** button; the next
  refresh (5 s) retries by itself.
- The side panel is remembered per space; a space that never had a choice starts with the
  last one made anywhere, instead of closed.

## Headline, hover cards and details

- A one-line **headline** tops the status panel: `READING…`, `READ FAILED`, `NO AGENTS`,
  `N WORKING` (plus `· N WAITING` when a parent waits), `N WAITING` or `ALL IDLE`; the
  blinking `NEEDS YOU` chip sits beside it.
- Rest the pointer on a figure for 250 ms for a **hover card**: the big figure lists the tokens
  of the selected view and the session cost of each agent; `AGENTS` the state of each; `CACHE`
  and `CTX MAX` the figure per agent; `PLUGINS`, `MCP` and `HOOKS` the names.
- Click an agent's **name** (Metrics card or Flow node) for its **detail dialog**: model,
  account, folder, session, context and base, cache hit, turns to /compact (or `NOW`), session and last-turn
  tokens, turns, tool calls, last tool, start and last activity, and what is configured.
  Buttons: **ASK STATUS** (types a short status request into the agent), `/COMPACT`,
  **OPEN TERMINAL**, **CLOSE** (Esc too).

## What the numbers mean

- Two tabs at the top of the panel switch the numbers: **SESSION** (the
  default) or **LAST TURN**. They change the big token count and `CACHE`,
  and the tokens and cache of every card. The session's cost under the token
  figure does not change: it is always the whole session.
  - Last turn is everything since your last prompt, including the model calls
    and tool loops it triggered. An idle agent keeps showing its last turn,
    and a new prompt starts the count from zero.
  - Total is the whole session.
- `CTX MAX` is the context size at the last turn.
- `PLUGINS`, `MCP` and `HOOKS` count what is configured, not what is
  connected. They are read from the settings files, `.claude.json`,
  `.mcp.json` and the enabled plugins. claude.ai cloud connectors are not
  counted.

## Requirements

- **Python 3**: the metrics come from `mods/agent-metrics/collect.py`.
  - On Windows it runs inside WSL. The distro is set by
    `DISTRO = "Ubuntu"` in `mods/agent-metrics/main.js`, so edit that if
    yours has another name.
  - On other systems it runs with `python3`.
- **Claude Code**, **Codex CLI**, **Grok Build**, **Antigravity CLI** (`agy`) or **pi**: other agents appear but show `NO DATA`.
  Codex is found next to Claude's folder (`~/.codex` beside `~/.claude`, on
  Windows or in WSL). Only threads started in the last 7 days and active in
  the last 2 are read. Grok Build (`~/.grok`), Antigravity (`~/.gemini`) and pi
  (`~/.pi`) homes are found the same way, beside `~/.claude`; `GROK_HOME` is also
  honored. Of pi's sessions, only those changed in the last 2 days are read.

## What it reads and runs

- `collect.py` only reads Claude Code's files:
  - `~/.claude/sessions/*.json` and the session transcripts;
  - `settings.json`, `settings.local.json`, `.mcp.json` and the enabled
    plugins' `hooks/hooks.json` and `.mcp.json`, to count plugins, MCP
    servers and hooks;
  - `~/.claude.json` or settings `env`, for the account (email, org or
    credential kind, never a token).
- It also reads these Codex files, without changing them:
  - the rollouts in `~/.codex/sessions/YYYY/MM/DD/`, for the folder, model,
    context window, token totals, the last request's usage, the tool in use
    and the plan's rate-limit use;
  - `session_index.jsonl` for thread names, and `config.toml` and
    `hooks.json` to count plugins, MCP servers and hooks. It never reads
    `auth.json`. The account shown is the plan type from the rollout.
- It reads these Grok Build files, without changing them: in
  `~/.grok/sessions/<folder>/<id>/`, `summary.json` (folder, model, title),
  `updates.jsonl` (usage and cost per turn, tools, hc messages) and `signals.json`
  (context in use and window; it only appears after a turn has ended, so a new
  session shows no context yet); plus `config.toml` and `hooks/*.json`. Its cost is
  the one the agent reports, not a price table. Never `auth.json` or the chat history.
- It reads these Antigravity files, without changing them: `conversation_summaries.db`
  (title, folder, sub-agent link) and `brain/<id>/.system_generated/logs/transcript_full.jsonl`
  (model, tokens and tools per step, hc messages). Antigravity publishes no price and no
  context window: the cost shows `—` and the window is estimated from use. Sub-agent
  conversations are not listed. Never the OAuth token or the conversation database.
- It reads these pi files, without changing them: in `~/.pi/agent/sessions/<folder>/`, the
  `<time>_<id>.jsonl` session files (model, tokens and cost per request, tools, hc messages),
  `models.json` for the context window, and `mcp.json` and `settings.json` to count MCP
  servers and packages. Its cost is the one pi reports, not a price table. A model with no
  `models.json` entry shows its context without a limit: no denominator, no percent and no
  fill in the bar. Never `auth.json`.

  From the same transcripts and rollouts it also picks up the messages agents send each
  other with `hc send`. Each one arrives as a line starting with
  `<hc from="tN">`, either as a prompt or absorbed into a running turn. The last
  50 come out as `events`: `id`, `seq`, `ts`, `from` (the sender's hc
  address), `from_name`, `to_session` (the receiver's session; the mod maps it
  to a terminal as `to`), `kind` (`send`) and a one-line `summary` of at most
  60 characters. The full text of the messages is never kept. A `cursor` comes with them, and
  `collect.py --since <cursor>` prints only the events after it.

  It keeps read offsets and the last events in `~/.cache/herdr-metrics.json`
  (`HERDR_METRICS_CACHE` points it at another file, for tests). It makes no
  network requests.
- The mods run `hc get` and `hc send` (`/COMPACT` and `/CLEAR` send `/compact` and `/clear` to the
  agent; `/compact` goes to every agent, and on a pi card `/CLEAR` sends pi's `/new`, a new
  session, instead). They also run `git status` and a folder listing for the Files
  panel.

## Notes

- Cost sits under the token figure in both views, prefixed `SESSION`: the whole session's
  cost of the agents in scope. For Claude it is an estimate:
  what the session's tokens would cost on the Anthropic API at list price (the `PRICES` table
  in `mods/agent-metrics/model.js`), not what a subscription bills. A model missing from the
  table is priced as its family's current model and the figure shows with a `~`. pi and Grok
  Build report their own cost instead, so their sessions show it as reported, not estimated.
  `· PARTIAL` marks a total that leaves an agent out (Codex runs on a plan and Antigravity
  publishes no price); `—` means no agent in scope has a price. Tokens are input +
  output + cache writes. The hover card on the figure lists tokens and cost per agent.
  `node scripts/test-cost.mjs` checks the math.
- Codex on a ChatGPT plan: its card shows the share of the plan's rate limit used
  in place of the token figure.
- A terminal is paired only with a session of its own kind: Claude with
  Claude, Codex with Codex, Grok with Grok, Antigravity with Antigravity, pi with pi. The kind comes from what the agent reports to Herdr.
- The panel shows each session's login email. Keep that in mind before you
  share a screenshot.
- Message events only cover messages that reached a Claude Code, Codex, Grok Build, Antigravity or pi agent
  and were written to its transcript or rollout. These are not seen: messages to other programs, sends that never arrived
  (an agent starting up or blocked), and text typed without an hc tag
  (including with `notes = false` in hc's config). A tag pasted by hand counts
  as a message. A message sent while the receiver is busy shows up when the
  receiver takes it in.
- The **Simulator tab** is a copy of Herdr's `over9k-preview` mod (Apache-2.0, see
  `mods/sim-preview/LICENSE-herdr.txt`); its streaming comes from
  [Herdr Simulator](https://github.com/alok-debnath/herdr-simulator) (MIT, see
  `mods/sim-preview/LICENSE-herdr-simulator.txt`).

See [RECIPE.md](RECIPE.md) for the full spec, which an agent can use to
rebuild the layout from scratch.

## Tests

`python -I tests/test_providers.py` checks the Grok Build, Antigravity and pi providers on synthetic data (cached input taken out of Grok's input, cost ticks, missing `signals.json`, hc events, sub-agents skipped).

`python -I tests/test_collect.py` runs the collector on a synthetic Claude session and Codex thread (the Grok Build, Antigravity and pi providers have their own, `tests/test_providers.py`) and compares it with `tests/fixtures/collect_golden.json`, so a change in how an agent is read shows up as a diff.

`node --test tests/model.test.mjs tests/flow.test.mjs` covers `mods/agent-metrics/model.js` (formatting,
window, cost, segments and turns to /compact, the headline and status labels, pairing terminals with sessions,
 the detail dialog's rows), `scope.js`, and the
Flow tab's `feed.js` and `flow.js` (feed state, replies, orchestrator, geometry); it also checks that the
copies of `avatar.js`, `scope.js`, `avatar-pack.js` and `mayaloka.js` stay identical. `node --test tests/avatar.test.mjs`
covers the Mayaloka pack data and rules, and renders `avatar.js` (the app's UI modules stubbed in `tests/stubs/`)
for both packs. `node scripts/test-cost.mjs` checks the cost
math against Claude Code's `/usage` and the collector's cache-write split. Check a mod with
`herdr-app check <mod folder>`; `node --check` misses QuickJS-only errors.
