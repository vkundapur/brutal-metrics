"""Tests of the Grok Build, Antigravity and pi providers of mods/agent-metrics/collect.py.

Builds a throwaway home with one synthetic Grok session, one synthetic Antigravity conversation and two synthetic
pi sessions (no real conversation content), runs the collector as a subprocess through an extra root and checks
the numbers.

    python -I tests/test_providers.py
"""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
COLLECT = os.path.join(HERE, "..", "mods", "agent-metrics", "collect.py")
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


def run(base, *extra):
    # HOME points at an empty folder: the machine's own agents (a real ~/.grok, ~/.gemini) must not leak in
    home = os.path.join(base, "home"); os.makedirs(home, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if k != "GROK_HOME"}
    env.update(HERDR_METRICS_CACHE=os.path.join(base, "cache.json"), HOME=home, USERPROFILE=home)
    p = subprocess.run([sys.executable, "-I", COLLECT, *extra, os.path.join(base, "other", ".claude")], capture_output=True, text=True, env=env, timeout=60)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout), p.stderr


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


if __name__ == "__main__":
    unittest.main()
