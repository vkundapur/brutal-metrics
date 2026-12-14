"""Tests of the Claude, Grok Build, Antigravity and pi providers of mods/agent-metrics/collect.py.

Builds a throwaway home with synthetic sessions (no real conversation content), runs the collector as a
subprocess through an extra root and checks the numbers.

    python -I tests/test_providers.py
"""
import json, os, sqlite3, subprocess, sys, tempfile, time, unittest
from datetime import datetime, timezone
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
COLLECT = os.path.join(HERE, "..", "mods", "agent-metrics", "collect.py")
sys.path.insert(0, os.path.join(HERE, "..", "mods", "agent-metrics"))  # providers/, for the pid_alive unit tests
from providers import claude  # noqa: E402
from providers.common import VERSION  # noqa: E402
GID, AID, CWD = "01a00000-0000-7000-8000-000000000001", "2b000000-0000-4000-8000-000000000002", "F:/work/proj"
PID, BID = "3c000000-0000-4000-8000-000000000003", "3d000000-0000-4000-8000-000000000004"
XID = "3e000000-0000-4000-8000-000000000005"
T0 = 1_700_000_000_000


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def write_lines(path, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, separators=(",", ":")) + "\n")


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f)


def grok_usage(i, cached, o, ticks, model="grok-4.7"):
    u = {"inputTokens": i, "outputTokens": o, "totalTokens": i + o, "cachedReadTokens": cached, "cacheCreationTokens": 0,
         "costUsdTicks": ticks}
    return {**u, "modelUsage": {model: dict(u)}}


def build_grok(other, signals=True):
    folder = os.path.join(other, ".grok", "sessions", "F%3A%5Cwork%5Cproj", GID)
    write_json(os.path.join(folder, "summary.json"), {
        "info": {"id": GID, "cwd": "F:\\work\\proj"}, "created_at": iso(T0), "current_model_id": "grok-4.7",
        "generated_title": "Grok title"})
    meta = lambda n: {"eventId": f"e{n}", "agentTimestampMs": T0 + n * 1000}
    write_lines(os.path.join(folder, "updates.jsonl"), [
        {"method": "session/update", "params": {"update": {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": '<hc from="t1a orch">check the build</hc>'}}, "_meta": meta(1)}},
        {"method": "session/update", "params": {"update": {"sessionUpdate": "tool_call", "title": "run_terminal_command", "rawInput": {"command": "ls -la"}}, "_meta": meta(2)}},
        {"method": "_x.ai/session/update", "params": {"update": {"sessionUpdate": "turn_completed", "usage": grok_usage(1000, 600, 50, 20_000_000_000)}}},
        {"method": "_x.ai/session/update", "params": {"update": {"sessionUpdate": "turn_completed", "usage": grok_usage(500, 100, 30, 5_000_000_000)}}},
    ])
    if signals:
        write_json(os.path.join(folder, "signals.json"), {"contextTokensUsed": 4200, "contextWindowTokens": 256000})
    with open(os.path.join(other, ".grok", "config.toml"), "w") as f:
        f.write('[mcp_servers.srv]\ncommand = "x"\n')


def build_agy(other):
    home = os.path.join(other, ".gemini", "antigravity-cli")
    logs = os.path.join(home, "brain", AID, ".system_generated", "logs")
    step = lambda i, typ, **kw: {"step_index": i, "type": typ, "created_at": iso(T0 + i * 1000), **kw}
    write_lines(os.path.join(logs, "transcript_full.jsonl"), [
        step(0, "USER_INPUT", source="USER_EXPLICIT", content='<USER_REQUEST>\n<hc from="t2b">look at the logs</hc>\n</USER_REQUEST>'),
        step(1, "PLANNER_RESPONSE", model="gemini-x", input_tokens=1000, cache_read_tokens=0, output_tokens=10,
             tool_calls=[{"name": "read_file", "args": {"Path": "F:\\work\\proj\\a.txt"}}]),
        step(2, "GENERIC", content="result"),
        step(3, "USER_INPUT", source="USER_EXPLICIT", content="second prompt"),
        step(4, "PLANNER_RESPONSE", model="gemini-x", input_tokens=200, cache_read_tokens=900, output_tokens=20,
             tool_calls=[{"name": "run_command", "args": {"CommandLine": "dir"}}]),
    ])
    con = sqlite3.connect(os.path.join(home, "conversation_summaries.db"))
    con.execute("create table conversation_summaries (conversation_id text, title text, workspace_uris text, last_modified_time text, parent_conversation_id text)")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S+00:00")
    con.execute("insert into conversation_summaries values (?,?,?,?,?)", (AID, "Agy title", '["file:///F:/work/proj"]', now, ""))
    con.execute("insert into conversation_summaries values (?,?,?,?,?)", ("child", "Child", '["file:///F:/work/proj"]', now, AID))
    con.commit(); con.close()
    os.makedirs(os.path.join(home, "brain", "child", ".system_generated", "logs"), exist_ok=True)


def pi_name(sid):
    # pi's file name: <ISO time with - for : and .>_<session id>.jsonl
    return iso(T0).replace(":", "-").replace(".", "-") + "_" + sid + ".jsonl"


def pi_usage(i, o, cr, cw, cost):
    return {"input": i, "output": o, "cacheRead": cr, "cacheWrite": cw, "totalTokens": i + o + cr + cw,
            "cost": {"total": cost}}


def pi_assistant(n, usage, tools=(), model="glm-5.2", provider="opencode-go"):
    content = [{"type": "text", "text": "ok"}] + [{"type": "toolCall", "name": k, "arguments": a} for k, a in tools]
    return {"type": "message", "id": f"a{n}", "timestamp": iso(T0 + n * 1000),
            "message": {"role": "assistant", "provider": provider, "model": model, "usage": usage,
                        "content": content}}


def build_pi(other):
    """A pi home with two sessions: one model listed in models.json, one built-in model that is not."""
    home = os.path.join(other, ".pi", "agent")
    folder = os.path.join(home, "sessions", "F%3A%5Cwork%5Cproj")
    path = os.path.join(folder, pi_name(PID))
    write_lines(path, [
        {"type": "session", "version": 3, "id": PID, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
        {"type": "model_change", "id": "m1", "provider": "opencode-go", "modelId": "glm-5.2", "timestamp": iso(T0 + 500)},
        {"type": "message", "id": "u1", "timestamp": iso(T0 + 1000), "message": {"role": "user", "content": "start the build"}},
        pi_assistant(1, pi_usage(1000, 100, 200, 50, 0.5), [("bash", {"command": "npm test"})]),
        pi_assistant(2, pi_usage(2000, 200, 400, 0, 1.0), [("read", {"path": "F:\\work\\proj\\a.txt"})]),
        {"type": "compaction", "id": "c1", "timestamp": iso(T0 + 3000), "tokensBefore": 3900},
        {"type": "message", "id": "u2", "timestamp": iso(T0 + 4000), "message": {
            "role": "user", "content": [{"type": "text", "text": '<hc from="t1a orch">check the build</hc>'}]}},
        pi_assistant(5, pi_usage(500, 50, 100, 0, 0.25), [("bash", {"command": "ls"})]),
    ])
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        f.write('{"type":"message","message":{truncated\n')  # a line that fails to parse is skipped
    write_lines(os.path.join(folder, pi_name(BID)), [
        {"type": "session", "version": 3, "id": BID, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
        pi_assistant(1, {"input": 10, "output": 1, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 11},
                     model="claude-sonnet-4-6", provider="anthropic"),
    ])
    write_json(os.path.join(home, "models.json"),
               {"providers": {"opencode-go": {"models": [{"id": "glm-5.2", "contextWindow": 200000}]}}})
    write_json(os.path.join(home, "mcp.json"), {"mcpServers": {"srv": {"command": "x"}}})
    write_json(os.path.join(home, "settings.json"), {"packages": ["npm:pi-web-access"]})
    return path


def collect(base, roots):
    # HOME points at an empty folder: the machine's own agents (a real ~/.grok, ~/.gemini) must not leak in
    home = os.path.join(base, "home"); os.makedirs(home, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if k != "GROK_HOME"}
    env.update(HERDR_METRICS_CACHE=os.path.join(base, "cache.json"), HOME=home, USERPROFILE=home)
    p = subprocess.run([sys.executable, "-I", COLLECT, *roots], capture_output=True, text=True, env=env, timeout=60)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout), p.stderr


def run(base, *extra):
    return collect(base, [*extra, os.path.join(base, "other", ".claude")])


def claude_home(base, name="home"):
    root = os.path.join(base, name, ".claude")
    os.makedirs(os.path.join(root, "sessions"), exist_ok=True)
    return root


def write_transcript(root, sid, cwd="/work/proj"):
    # Claude Code names the folder after the cwd with separators and dots replaced by -
    enc = "".join("-" if ch in r"/\.:" else ch for ch in cwd)
    write_lines(os.path.join(root, "projects", enc, sid + ".jsonl"), [
        {"type": "user", "uuid": "u1", "timestamp": iso(T0 + 1000), "message": {"role": "user", "content": "hello"}},
        {"type": "assistant", "message": {"id": "m1", "model": "claude-sonnet-5-5", "content": [{"type": "text", "text": "ok"}],
                                          "usage": {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 100,
                                                    "cache_creation_input_tokens": 20}}},
    ])


def claude_session(root, pid, sid, name=None):
    """One session record in a Claude config folder, with its transcript."""
    write_json(os.path.join(root, "sessions", (name or str(pid)) + ".json"),
               {"pid": pid, "sessionId": sid, "cwd": "/work/proj", "startedAt": T0})
    write_transcript(root, sid)


def dead_pid():
    p = subprocess.Popen([sys.executable, "-c", "pass"])
    p.wait()
    return p.pid


class ProviderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = self.tmp.name
        os.makedirs(os.path.join(self.base, "other", ".claude"))

    def tearDown(self):
        self.tmp.cleanup()

    def by_agent(self, out, agent):
        found = [s for s in out["sessions"] if s["agent"] == agent]
        self.assertEqual(len(found), 1, agent)
        return found[0]

    def by_session(self, out, sid):
        found = [s for s in out["sessions"] if s["session"] == sid]
        self.assertEqual(len(found), 1, sid)
        return found[0]

    def test_grok_totals_cost_and_signals(self):
        build_grok(os.path.join(self.base, "other"))
        out, err = run(self.base)
        s = self.by_agent(out, "grok")
        # inputTokens includes the cached part: 1000-600 and 500-100 are the uncached input
        self.assertEqual((s["in"], s["out"], s["cache_read"], s["cache_write"]), (800, 80, 700, 0))
        self.assertEqual((s["turn"]["in"], s["turn"]["out"], s["turn"]["cr"]), (400, 30, 100))
        self.assertEqual(s["turns"], 2)
        self.assertEqual(s["tools"], 1)
        self.assertEqual(s["tool"], "run_terminal_command ls -la")
        self.assertAlmostEqual(s["cost_usd"], 2.5)  # 25e9 ticks, 1e10 per dollar
        self.assertEqual((s["ctx"], s["window"]), (4200, 256000))
        self.assertEqual((s["model"], s["title"], s["cwd"]), ("grok-4.7", "Grok title", "F:\\work\\proj"))
        self.assertEqual(s["by_model"], {"grok-4.7": [800, 80, 700, 0]})
        self.assertEqual(s["config"]["mcp"], ["grok:srv"])
        self.assertEqual(err, "")

    def test_grok_without_signals_invents_no_context(self):
        build_grok(os.path.join(self.base, "other"), signals=False)
        s = self.by_agent(run(self.base)[0], "grok")
        self.assertEqual((s["ctx"], s["window"]), (0, None))
        self.assertEqual(s["in"], 800)

    def test_grok_hc_event_and_incremental_run(self):
        build_grok(os.path.join(self.base, "other"))
        first, _ = run(self.base)
        self.assertEqual([(e["from"], e["from_name"], e["summary"], e["to_session"]) for e in first["events"]], [("t1a", "orch", "check the build", GID)])
        second, _ = run(self.base)
        s1, s2 = self.by_agent(first, "grok"), self.by_agent(second, "grok")
        self.assertEqual((s1["in"], s1["cost_usd"], s1["turns"]), (s2["in"], s2["cost_usd"], s2["turns"]))
        self.assertEqual(len(second["events"]), len(first["events"]))

    def test_antigravity_totals_and_subagent_skipped(self):
        build_agy(os.path.join(self.base, "other"))
        out, err = run(self.base)
        s = self.by_agent(out, "antigravity")  # the child conversation (a sub-agent) is not listed
        self.assertEqual((s["in"], s["out"], s["cache_read"]), (1200, 30, 900))   # input and cache read are separate
        self.assertEqual((s["turn"]["in"], s["turn"]["out"], s["turn"]["cr"]), (200, 20, 900))  # since the last prompt
        self.assertEqual((s["turns"], s["tools"]), (2, 2))
        self.assertEqual(s["tool"], "run_command dir")
        self.assertEqual((s["ctx"], s["base"], s["hist"]), (1100, 1000, [1000, 1100]))
        self.assertEqual((s["model"], s["title"], s["cwd"]), ("gemini-x", "Agy title", "F:/work/proj"))
        self.assertNotIn("cost_usd", s)
        self.assertEqual(err, "")

    def test_antigravity_hc_event(self):
        build_agy(os.path.join(self.base, "other"))
        out, _ = run(self.base)
        self.assertEqual([(e["from"], e["summary"], e["to_session"]) for e in out["events"]], [("t2b", "look at the logs", AID)])

    def test_pi_totals_turn_cost_and_window(self):
        build_pi(os.path.join(self.base, "other"))
        out, err = run(self.base)
        s = self.by_session(out, PID)
        # a request's usage is its own, not a running total: the four sums are over the three assistant messages
        self.assertEqual((s["in"], s["out"], s["cache_read"], s["cache_write"]), (3500, 350, 700, 50))
        self.assertEqual((s["turn"]["in"], s["turn"]["out"], s["turn"]["cr"], s["turn"]["cw"]), (500, 50, 100, 0))  # since the hc message
        self.assertEqual((s["turns"], s["tools"], s["tool"]), (3, 3, "bash ls"))
        self.assertEqual((s["ctx"], s["base"], s["hist"]), (650, 1250, [1350, 2600, 650]))
        self.assertAlmostEqual(s["cost_usd"], 1.75)  # pi's own cost: 0.5 + 1.0 + 0.25
        self.assertEqual((s["model"], s["window"]), ("glm-5.2", 200000))
        self.assertEqual(s["by_model"], {"glm-5.2": [3500, 350, 700, 50]})
        self.assertEqual((s["session"], s["cwd"], s["started"]), (PID, "F:\\work\\proj", T0))
        self.assertEqual(s["cache_key"], "pi:" + pi_name(PID))
        self.assertEqual(s["account"], {"kind": "api", "label": "OPENCODE-GO", "email": None, "org": None})
        self.assertEqual((s["title"], s["plan"], s["pid"]), (None, None, None))
        self.assertIsInstance(s["mtime"], int)
        self.assertEqual(s["config"], {"mcp": ["pi:srv"], "hooks": [], "plugins": ["pi:npm:pi-web-access"]})
        self.assertEqual(err, "")

    def test_pi_model_missing_from_models_json_has_no_window(self):
        build_pi(os.path.join(self.base, "other"))
        out, err = run(self.base)
        self.assertEqual(sorted(s["session"] for s in out["sessions"]), sorted([PID, BID]))
        s = self.by_session(out, BID)
        self.assertEqual((s["model"], s["window"]), ("claude-sonnet-4-6", None))
        self.assertEqual((s["in"], s["turns"]), (10, 1))
        self.assertEqual(s["cost_usd"], None)  # usage without a cost line: unknown, not zero
        self.assertEqual(err, "")

    def test_pi_hc_event(self):
        build_pi(os.path.join(self.base, "other"))
        out, _ = run(self.base)
        self.assertEqual([(e["from"], e["from_name"], e["summary"], e["to_session"]) for e in out["events"]],
                         [("t1a", "orch", "check the build", PID)])

    def test_pi_incremental_offsets_and_shrunk_file(self):
        path = build_pi(os.path.join(self.base, "other"))
        first, _ = run(self.base)
        with open(path, "a", encoding="utf-8", newline="\n") as f:  # a second run adds only the new lines
            f.write(json.dumps(pi_assistant(6, pi_usage(100, 10, 0, 0, 0.1)), separators=(",", ":")) + "\n")
        second, _ = run(self.base)
        s1, s2 = self.by_session(first, PID), self.by_session(second, PID)
        self.assertEqual((s1["in"], s1["turns"]), (3500, 3))
        self.assertEqual((s2["in"], s2["out"], s2["turns"], s2["ctx"]), (3600, 360, 4, 110))
        self.assertAlmostEqual(s2["cost_usd"], 1.85)
        self.assertEqual(len(second["events"]), len(first["events"]))
        write_lines(path, [  # a file that shrank is read again from the start
            {"type": "session", "version": 3, "id": PID, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
            pi_assistant(1, pi_usage(7, 3, 0, 0, 0.01))])
        s = self.by_session(run(self.base)[0], PID)
        self.assertEqual((s["in"], s["out"], s["turns"]), (7, 3, 1))

    def test_pi_agent_turn_by_and_zero_values(self):
        other = os.path.join(self.base, "other")
        build_pi(other)
        write_lines(os.path.join(other, ".pi", "agent", "sessions", "F%3A%5Cwork%5Cproj", pi_name(XID)), [
            {"type": "session", "version": 3, "id": XID, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
            pi_assistant(1, pi_usage(0, 0, 0, 0, 0)),
            pi_assistant(2, pi_usage(10, 0, 0, 0, 0.1))])
        out, err = run(self.base)
        s = self.by_session(out, XID)
        self.assertEqual(s["agent"], "pi")
        self.assertEqual(s["turn"]["by"], {"glm-5.2": [10, 0, 0, 0]})  # the whole turn under the newest model
        self.assertEqual(s["ctx"], 10)
        self.assertEqual(s["base"], 0)  # the first request's base is 0 and stays: a later request does not replace it
        self.assertEqual(s["hist"], [0, 10])  # totalTokens 0 is a value, not a missing one
        self.assertEqual(err, "")

    def test_pi_offset_persisted_and_appended_line(self):
        path = build_pi(os.path.join(self.base, "other"))
        run(self.base)
        with open(os.path.join(self.base, "cache.json")) as f:
            off1 = json.load(f)["pi:" + pi_name(PID)]["off"]
        self.assertEqual(off1, os.path.getsize(path))  # the persisted offset is the whole file after the scan
        line = json.dumps(pi_assistant(6, pi_usage(100, 10, 0, 0, 0.1)), separators=(",", ":")) + "\n"
        with open(path, "a", encoding="utf-8", newline="\n") as f:
            f.write(line)
        second, _ = run(self.base)
        s2 = self.by_session(second, PID)
        self.assertEqual((s2["in"], s2["out"], s2["turns"]), (3600, 360, 4))  # only the appended line was read
        with open(os.path.join(self.base, "cache.json")) as f:
            off2 = json.load(f)["pi:" + pi_name(PID)]["off"]
        self.assertEqual(off2 - off1, len(line.encode("utf-8")))

    def test_pi_bad_line_does_not_drop_the_rest(self):
        other = os.path.join(self.base, "other")
        build_pi(other)
        sid = "3f000000-0000-4000-8000-000000000006"
        write_lines(os.path.join(other, ".pi", "agent", "sessions", "F%3A%5Cwork%5Cproj", pi_name(sid)), [
            {"type": "session", "version": 3, "id": sid, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
            {"type": "message", "message": {"role": "assistant", "provider": 123, "model": ["m"], "usage": {
                "input": "1000", "output": True, "cacheRead": -5, "cacheWrite": None, "totalTokens": "big",
                "cost": {"total": "1"}}, "content": [["toolCall"]]}},
            pi_assistant(1, pi_usage(100, 10, 20, 5, 0.5), [("bash", {"command": "npm test"})], provider=None),
        ])
        out, err = run(self.base)
        s = self.by_session(out, sid)
        self.assertEqual((s["in"], s["out"], s["turns"], s["tools"]), (100, 10, 1, 1))  # the valid line still counts
        self.assertEqual((s["ctx"], s["base"]), (135, 125))  # totalTokens "big" is not a number: the fallback sum
        self.assertAlmostEqual(s["cost_usd"], 0.5)  # the bad line's string cost contributes 0
        self.assertEqual(s["account"]["label"], "PI")  # a numeric provider never reaches .upper()
        self.assertEqual(err, "")

    def test_pi_models_json_malformed_gives_no_window(self):
        other = os.path.join(self.base, "other")
        build_pi(other)
        write_json(os.path.join(other, ".pi", "agent", "models.json"), {"providers": {"opencode-go": {"models": [
            {"id": ["glm-5.2"], "contextWindow": 200000}, {"id": "glm-5.2", "contextWindow": -5},
            {"id": "glm-5.2", "contextWindow": True}]}}})
        out, err = run(self.base)
        s = self.by_session(out, PID)
        self.assertEqual((s["model"], s["window"]), ("glm-5.2", None))
        self.assertEqual(err, "")

    def test_pi_late_model_change_loses_to_the_assistant(self):
        other = os.path.join(self.base, "other")
        build_pi(other)
        sid = "3e000000-0000-4000-8000-000000000007"
        write_lines(os.path.join(other, ".pi", "agent", "sessions", "F%3A%5Cwork%5Cproj", pi_name(sid)), [
            {"type": "session", "version": 3, "id": sid, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
            {"type": "model_change", "id": "m1", "provider": "opencode-go", "modelId": "glm-5.2"},
            pi_assistant(1, pi_usage(100, 10, 0, 0, 0.1)),
            {"type": "model_change", "id": "m2", "provider": "opencode-go", "modelId": "glm-4.7"}])
        out, err = run(self.base)
        s = self.by_session(out, sid)
        self.assertEqual((s["model"], s["window"]), ("glm-5.2", 200000))  # the last assistant's model wins
        self.assertEqual(s["account"]["label"], "OPENCODE-GO")
        self.assertEqual(err, "")

    def test_pi_model_change_from_another_provider_keeps_the_running_one(self):
        other = os.path.join(self.base, "other")
        build_pi(other)
        sid = "3f000000-0000-4000-8000-000000000008"
        write_lines(os.path.join(other, ".pi", "agent", "sessions", "F%3A%5Cwork%5Cproj", pi_name(sid)), [
            {"type": "session", "version": 3, "id": sid, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
            {"type": "model_change", "id": "m1", "provider": "opencode-go", "modelId": "glm-5.2"},
            pi_assistant(1, pi_usage(100, 10, 0, 0, 0.1)),
            {"type": "model_change", "id": "m2", "provider": "otherprov", "modelId": "other-m"}])
        write_json(os.path.join(other, ".pi", "agent", "models.json"), {"providers": {
            "opencode-go": {"models": [{"id": "glm-5.2", "contextWindow": 200000}]},
            "otherprov": {"models": [{"id": "other-m", "contextWindow": 100000}]}}})
        out, err = run(self.base)
        s = self.by_session(out, sid)
        # a late model_change sets no model, so it sets no provider either: the pair stays glm-5.2/opencode-go
        self.assertEqual((s["model"], s["window"]), ("glm-5.2", 200000))
        self.assertEqual(s["account"]["label"], "OPENCODE-GO")
        self.assertEqual(err, "")

    def test_missing_homes_cost_nothing(self):
        out, err = run(self.base)
        self.assertEqual([s["agent"] for s in out["sessions"]], [])
        self.assertEqual(err, "")


TSID = "4e000000-0000-4000-8000-000000000009"
TCX, TPI = "4f000000-0000-4000-8000-000000000010", "5a000000-0000-4000-8000-000000000011"


# ---- TURN and RUN times: line builders, one per agent ----
def c_prompt(ts, uuid, text="hello"):
    return {"type": "user", "uuid": uuid, "timestamp": iso(ts), "message": {"role": "user", "content": text}}


def c_result(ts, uuid):
    return {"type": "user", "uuid": uuid, "timestamp": iso(ts),
            "message": {"role": "user", "content": [{"type": "tool_result", "content": "ok"}]}}


def c_reply(ts, mid, sidechain=False):
    return {"type": "assistant", "isSidechain": sidechain, "timestamp": iso(ts),
            "message": {"id": mid, "model": "claude-sonnet-5-5", "content": [{"type": "text", "text": "ok"}],
                        "usage": {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 0,
                                  "cache_creation_input_tokens": 0}}}


def c_duration(ts, ms):
    return {"type": "system", "subtype": "turn_duration", "durationMs": ms, "isSidechain": False, "timestamp": iso(ts)}


def cx_task(typ, ts, tid, **payload):
    return {"type": "event_msg", "timestamp": iso(ts), "payload": {"type": typ, "turn_id": tid, **payload}}


def cx_reply(ts, text="ok"):
    return {"type": "response_item", "timestamp": iso(ts),
            "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}}


def pi_prompt(ts, mid="u1"):
    return {"type": "message", "id": mid, "timestamp": iso(ts), "message": {"role": "user", "content": "go"}}


def pi_result(ts, mid="r1"):
    return {"type": "message", "id": mid, "timestamp": iso(ts),
            "message": {"role": "toolResult", "content": [{"type": "text", "text": "ok"}], "durationMs": 100}}


def pi_reply(ts, mid="a1"):
    return {"type": "message", "id": mid, "timestamp": iso(ts),
            "message": {"role": "assistant", "provider": "opencode-go", "model": "glm-5.2",
                        "usage": pi_usage(100, 10, 0, 0, 0.1), "content": [{"type": "text", "text": "ok"}]}}


SID = "4a000000-0000-4000-8000-000000000001"
SID2 = "4b000000-0000-4000-8000-000000000002"
SID3 = "4c000000-0000-4000-8000-000000000003"
SID4 = "4d000000-0000-4000-8000-000000000004"


class PidAliveTests(unittest.TestCase):
    def test_permission_error_means_alive(self):
        with mock.patch.object(claude.os, "kill") as k:
            k.return_value = None
            self.assertTrue(claude.pid_alive(4242))
        k.assert_called_once_with(4242, 0)

    def test_process_lookup_error_means_dead(self):
        with mock.patch.object(claude.os, "kill", side_effect=ProcessLookupError):
            self.assertFalse(claude.pid_alive(4242))

    def test_windows_keeps_the_proc_test(self):
        with mock.patch.object(claude.os, "name", "nt"), \
                mock.patch.object(claude.os.path, "exists", return_value=True) as ex, \
                mock.patch.object(claude.os, "kill") as k:
            self.assertTrue(claude.pid_alive(4242))
            ex.assert_called_once_with("/proc/4242")
            k.assert_not_called()

    def test_malformed_pids_never_reach_kill(self):
        with mock.patch.object(claude.os, "kill") as k:
            for bad in ("4242", None, 0, -1, True, 4242.0, 2 ** 40):
                self.assertFalse(claude.pid_alive(bad), bad)
            k.assert_not_called()


class ClaudeSessionTests(unittest.TestCase):
    """The native root on macOS: liveness by signal 0, one listing per folder, native plugin config."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = self.tmp.name
        self.home = claude_home(self.base)

    def tearDown(self):
        self.tmp.cleanup()

    def claude(self, out):
        return [s for s in out["sessions"] if s["agent"] == "claude"]

    def test_live_native_session_is_listed_once_when_the_folder_is_passed_twice(self):
        claude_session(self.home, os.getpid(), SID)
        out, err = collect(self.base, [self.home])
        self.assertEqual([s["session"] for s in self.claude(out)], [SID])
        self.assertEqual(self.claude(out)[0]["in"], 10)
        self.assertEqual(err, "")

    def test_dead_native_pid_is_not_listed(self):
        claude_session(self.home, dead_pid(), SID)
        out, err = collect(self.base, [self.home])
        self.assertEqual(self.claude(out), [])
        self.assertEqual(err, "")

    def test_malformed_pid_is_skipped_and_the_next_record_still_counts(self):
        claude_session(self.home, "4242", SID, name="1-bad")
        claude_session(self.home, os.getpid(), SID2)
        out, err = collect(self.base, [self.home])
        self.assertEqual([s["session"] for s in self.claude(out)], [SID2])
        self.assertEqual(err, "")

    def test_native_session_counts_its_enabled_plugins_mcp_servers_and_hooks(self):
        claude_session(self.home, os.getpid(), SID)
        write_json(os.path.join(self.home, "settings.json"), {"enabledPlugins": {"p@market": True}})
        plugin = os.path.join(self.home, "plugins", "p")
        write_json(os.path.join(self.home, "plugins", "installed_plugins.json"),
                   {"plugins": {"p@market": [{"scope": "user", "installPath": plugin}]}})
        write_json(os.path.join(plugin, ".mcp.json"), {"mcpServers": {"srv": {"command": "x"}}})
        write_json(os.path.join(plugin, "hooks", "hooks.json"),
                   {"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x"}]}]}})
        cfg = self.claude(collect(self.base, [self.home])[0])[0]["config"]
        self.assertEqual(cfg["plugins"], ["p@market"])
        self.assertIn("p:srv", cfg["mcp"])
        self.assertEqual(len(cfg["hooks"]), 1)

    def test_symlinked_claude_extra_home_still_yields_that_homes_other_sessions(self):
        claude_session(self.home, os.getpid(), SID)
        other = os.path.join(self.base, "other", "home2")
        os.makedirs(other)
        os.symlink(self.home, os.path.join(other, ".claude"))  # the same folder under another home
        build_pi(other)
        out, err = collect(self.base, [os.path.join(other, ".claude")])
        self.assertEqual([s["session"] for s in self.claude(out)], [SID])
        self.assertIn(PID, [s["session"] for s in out["sessions"]])  # the pi home beside it still counts
        self.assertEqual(err, "")

    def test_warm_cache_keeps_the_pinned_account_and_lists_the_session_once(self):
        claude_session(self.home, os.getpid(), SID3)
        account = lambda who: write_json(os.path.join(self.base, "home", ".claude.json"),
                                         {"oauthAccount": {"emailAddress": who, "organizationName": "ORG"}})
        account("dev@example.test")
        first = self.claude(collect(self.base, [self.home])[0])
        self.assertEqual(first[0]["account"]["email"], "dev@example.test")
        account("other@example.test")  # a later /login must not relabel a running session
        second = self.claude(collect(self.base, [self.home])[0])
        self.assertEqual([s["session"] for s in second], [SID3])
        self.assertEqual(second[0]["account"]["email"], "dev@example.test")


class TurnTimeTests(unittest.TestCase):
    """A session's TURN (its current or last user turn) and RUN (the turns before it): Claude, Codex and pi."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = self.tmp.name
        self.claude = os.path.join(self.base, "other", ".claude")
        os.makedirs(os.path.join(self.claude, "sessions"))
        self.codex = os.path.join(self.base, "other", ".codex")
        self.pi = os.path.join(self.base, "other", ".pi", "agent", "sessions", "F%3A%5Cwork%5Cproj")

    def tearDown(self):
        self.tmp.cleanup()

    def claude_rows(self, rows, sid=TSID):
        write_json(os.path.join(self.claude, "sessions", "4242.json"),
                   {"pid": 4242, "sessionId": sid, "cwd": "/work/proj", "startedAt": T0})
        enc = "".join("-" if ch in r"/\." else ch for ch in "/work/proj")
        path = os.path.join(self.claude, "projects", enc, sid + ".jsonl")
        write_lines(path, rows)
        return path

    def codex_rows(self, rows, sid=TCX):
        day = time.strftime("%Y/%m/%d", time.localtime())
        path = os.path.join(self.codex, "sessions", day, "rollout-2026-01-01T00-00-00-" + sid + ".jsonl")
        write_lines(path, rows)
        return path

    def pi_rows(self, rows, sid=TPI):
        path = os.path.join(self.pi, pi_name(sid))
        write_lines(path, rows)
        return path

    def one(self, out, sid):
        found = [s for s in out["sessions"] if s["session"] == sid]
        self.assertEqual(len(found), 1, sid)
        return found[0]

    def times(self, s):
        return (s["turn_start"], s["turn_ms"], s["run_ms"])

    def fresh(self):
        """A run that reads every file from the start, to compare an incremental read with."""
        try:
            os.remove(os.path.join(self.base, "cache.json"))
        except OSError:
            pass
        return run(self.base)[0]

    def test_claude_two_turns_open_and_interrupted(self):
        # turn 1: a prompt, a reply and a tool result (its last activity); turn 2: its prompt only
        rows = [c_prompt(T0, "u1"), c_reply(T0 + 10_000, "m1"), c_result(T0 + 20_000, "r1"),
                c_prompt(T0 + 100_000, "u2")]
        self.claude_rows(rows)
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID)), (T0 + 100_000, None, 20_000))
        rows.append(c_reply(T0 + 130_000, "m2"))  # the open turn's last activity
        self.claude_rows(rows)
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID)), (T0 + 100_000, 30_000, 20_000))

    def test_claude_interrupted_turn_counts_up_to_its_last_activity(self):
        # no recorded duration: the first turn ends at its last reply, 7s after its prompt
        self.claude_rows([c_prompt(T0, "u1"), c_reply(T0 + 7_000, "m1"), c_prompt(T0 + 60_000, "u2")])
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID)), (T0 + 60_000, None, 7_000))

    def test_claude_recorded_duration_wins_over_the_timestamps(self):
        rows = [c_prompt(T0, "u1"), c_reply(T0 + 10_000, "m1"), c_duration(T0 + 12_000, 9_000)]
        self.claude_rows(rows)
        # the open turn: the recorded 9s, not the 10s its reply's timestamp gives
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID)), (T0, 9_000, 0))
        self.claude_rows(rows + [c_prompt(T0 + 100_000, "u2")])  # and the closed turn keeps it too
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID)), (T0 + 100_000, None, 9_000))

    def test_claude_sidechain_lines_do_not_count(self):
        self.claude_rows([c_prompt(T0, "u1"), c_reply(T0 + 5_000, "m1"), c_reply(T0 + 50_000, "s1", sidechain=True)])
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID))[1], 5_000)

    def test_claude_incremental_read_matches_a_full_read(self):
        rows = [c_prompt(T0, "u1"), c_reply(T0 + 10_000, "m1"), c_result(T0 + 20_000, "r1"),
                c_prompt(T0 + 100_000, "u2"), c_reply(T0 + 130_000, "m2")]
        self.claude_rows(rows[:3])
        run(self.base)
        self.claude_rows(rows)  # the rest of the session arrives later
        incremental = self.one(run(self.base)[0], TSID)
        self.assertEqual(self.times(incremental), self.times(self.one(self.fresh(), TSID)))
        self.assertEqual(self.times(incremental), (T0 + 100_000, 30_000, 20_000))

    def test_codex_two_turns_with_a_recorded_duration(self):
        rows = [{"type": "session_meta", "timestamp": iso(T0), "payload": {"id": TCX, "cwd": "/work/proj", "timestamp": iso(T0)}},
                cx_task("task_started", T0, "t1"),
                cx_reply(T0 + 40_000),
                # the recorded 33s wins over the 40s the timestamps give
                cx_task("task_complete", T0 + 45_000, "t1", duration_ms=33_000),
                cx_task("task_started", T0 + 200_000, "t2"),
                cx_reply(T0 + 215_000)]
        self.codex_rows(rows)
        self.assertEqual(self.times(self.one(run(self.base)[0], TCX)), (T0 + 200_000, 15_000, 33_000))

    def test_codex_open_turn_and_unpaired_duration(self):
        rows = [{"type": "session_meta", "timestamp": iso(T0), "payload": {"id": TCX, "cwd": "/work/proj", "timestamp": iso(T0)}},
                cx_task("task_started", T0, "t1"),
                cx_reply(T0 + 10_000),
                # a completion of another turn: its duration is not this turn's
                cx_task("task_complete", T0 + 12_000, "other", duration_ms=9_000)]
        self.codex_rows(rows)
        s = self.one(run(self.base)[0], TCX)
        self.assertEqual(self.times(s), (T0, 10_000, 0))  # an open turn: counted up to its last activity
        self.codex_rows(rows + [cx_task("task_started", T0 + 60_000, "t2")])
        self.assertEqual(self.times(self.one(run(self.base)[0], TCX)), (T0 + 60_000, None, 10_000))

    def test_codex_incremental_read_matches_a_full_read(self):
        rows = [{"type": "session_meta", "timestamp": iso(T0), "payload": {"id": TCX, "cwd": "/work/proj", "timestamp": iso(T0)}},
                cx_task("task_started", T0, "t1"), cx_reply(T0 + 20_000), cx_task("task_complete", T0 + 21_000, "t1", duration_ms=18_000),
                cx_task("task_started", T0 + 90_000, "t2"), cx_reply(T0 + 95_000)]
        self.codex_rows(rows[:4])
        run(self.base)
        self.codex_rows(rows)
        incremental = self.one(run(self.base)[0], TCX)
        self.assertEqual(self.times(incremental), self.times(self.one(self.fresh(), TCX)))
        self.assertEqual(self.times(incremental), (T0 + 90_000, 5_000, 18_000))

    def test_pi_two_turns_a_tool_result_is_the_last_activity(self):
        rows = [{"type": "session", "id": TPI, "timestamp": iso(T0), "cwd": "F:\\work\\proj"},
                pi_prompt(T0, "u1"), pi_reply(T0 + 2_000, "a1"), pi_result(T0 + 5_000, "r1"),
                pi_prompt(T0 + 60_000, "u2"), pi_reply(T0 + 63_000, "a2")]
        self.pi_rows(rows)
        self.assertEqual(self.times(self.one(run(self.base)[0], TPI)), (T0 + 60_000, 3_000, 5_000))

    def test_pi_open_turn_and_incremental_read(self):
        rows = [{"type": "session", "id": TPI, "timestamp": iso(T0), "cwd": "F:\\work\\proj"}, pi_prompt(T0, "u1")]
        self.pi_rows(rows)
        self.assertEqual(self.times(self.one(run(self.base)[0], TPI)), (T0, None, 0))
        self.pi_rows(rows + [pi_reply(T0 + 8_000, "a1"), pi_prompt(T0 + 30_000, "u2")])
        incremental = self.one(run(self.base)[0], TPI)
        self.assertEqual(self.times(incremental), (T0 + 30_000, None, 8_000))
        self.assertEqual(self.times(incremental), self.times(self.one(self.fresh(), TPI)))

    def test_claude_peak_context_survives_a_compaction(self):
        import tempfile
        from providers import claude
        lines = [{"type": "assistant", "message": {"id": str(n), "model": "m", "usage": {"input_tokens": n}}}
                 for n in (313000, 133000)]
        lines.insert(1, {"type": "assistant", "isSidechain": True,  # a sub-agent's context is not this window's
                         "message": {"id": "s", "model": "m", "usage": {"input_tokens": 900000}}})
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl") as f:
            f.write("".join(json.dumps(x, separators=(",", ":")) + "\n" for x in lines))
            f.flush()
            st = claude.zero()
            claude.scan(f.name, st)
        self.assertEqual((st["ctx"], st["peak"]), (133000, 313000))

    def test_claude_cached_session_without_a_transcript_is_still_listed(self):
        import tempfile
        from providers import claude
        with tempfile.TemporaryDirectory() as home:
            root = os.path.join(home, ".claude")
            os.makedirs(os.path.join(root, "sessions"))
            with open(os.path.join(root, "sessions", "s.json"), "w") as f:
                json.dump({"pid": os.getpid(), "sessionId": "gone", "cwd": home}, f)
            old = claude.zero()  # cached before the time fields existed; its transcript is gone
            for k in ("turn_start", "turn_ms", "run_ms", "turn_rec", "peak"):
                del old[k]
            out = claude.ClaudeProvider().sessions([(root, True)], {"gone": old}, [])
        self.assertEqual([s["session"] for s in out], ["gone"])

    def test_codex_background_turn_and_unnamed_completion_add_no_time(self):
        beat = cx_task("task_started", T0 + 3_600_000, "bg")
        beat["payload"]["turn_attribution"] = {"turn_trigger": "automation"}
        rows = [{"type": "session_meta", "timestamp": iso(T0), "payload": {"id": TCX, "cwd": "/work/proj", "timestamp": iso(T0)}},
                cx_task("task_started", T0, "t1"),
                cx_reply(T0 + 10_000),
                cx_task("task_complete", T0 + 11_000, None, duration_ms=9_000),  # names no turn
                cx_task("turn_aborted", T0 + 12_000, "t1"),
                beat, cx_reply(T0 + 3_605_000)]
        self.codex_rows(rows)
        self.assertEqual(self.times(self.one(run(self.base)[0], TCX)), (T0, 10_000, 0))

    def test_claude_prompt_reading_turn_duration_still_starts_a_turn(self):
        second = c_prompt(T0 + 60_000, "u2")
        second["message"]["content"] = "turn_duration"
        self.claude_rows([c_prompt(T0, "u1"), c_reply(T0 + 7_000, "m1"), second])
        self.assertEqual(self.times(self.one(run(self.base)[0], TSID)), (T0 + 60_000, None, 7_000))

    def test_stale_cache_entry_is_backfilled(self):
        rows = [c_prompt(T0, "u1"), c_reply(T0 + 10_000, "m1"), c_prompt(T0 + 60_000, "u2"), c_reply(T0 + 65_000, "m2")]
        path = self.claude_rows(rows)
        first = self.one(run(self.base)[0], TSID)
        self.assertEqual((first["in"], first["turns"]), (20, 2))
        cache_path = os.path.join(self.base, "cache.json")
        with open(cache_path) as f:
            cache = json.load(f)
        # what an older collector left: the whole file consumed, no turn fields at all
        cache[TSID] = {"v": VERSION - 1, "off": os.path.getsize(path), "in": 0, "out": 0, "turns": 0,
                       "turn": {"in": 0, "out": 0, "cr": 0, "cw": 0, "by": {}}}
        write_json(cache_path, cache)
        second = self.one(run(self.base)[0], TSID)
        self.assertEqual((second["in"], second["turns"]), (first["in"], first["turns"]))  # read from the start again
        self.assertEqual(self.times(second), self.times(first))
        self.assertEqual(self.times(second), (T0 + 60_000, 5_000, 10_000))


if __name__ == "__main__":
    unittest.main()
