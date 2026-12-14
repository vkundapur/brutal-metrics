"""pi provider.

One JSON file per session: <pi home>/agent/sessions/<cwd slug>/<ISO time>_<session id>.jsonl, read incrementally
from a stored byte offset. Read-only, and never auth.json. A line says:
  session            id, cwd, timestamp of the first line
  model_change       provider and modelId in use from here on
  message            role assistant: provider, model, usage of that request (input, output, cacheRead,
                     cacheWrite, totalTokens, cost.total) and content items; a toolCall item has name and arguments
                     role user: the prompts (hc messages arrive as text that starts with <hc from="tN">)
  compaction         the context shrank; the next assistant usage shows the new size
pi counts its own cost (usage.cost.total, summed) and knows its context window only for models listed in
~/.pi/agent/models.json, so a built-in model shows no window (none is invented).
"""
import glob, json, math, os, sys, time

from . import Provider
from .common import LIVE_S, epoch_ms, hc_message, mcp_names, read_json, sibling_homes, turn_act, turn_open

PI_V = "pi4"      # cache layout of a pi entry
TOOL_ARGS = ("command", "path", "file_path")  # a toolCall's argument naming what it works on


def pi_ok(x):
    """A usable usage counter: a finite non-negative number (zero is a value, not missing)."""
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x >= 0


def pi_num(x):
    """A usage counter: a finite non-negative number, else 0 (zero is a value, not missing)."""
    return x if pi_ok(x) else 0


def pi_zero():
    return {"v": PI_V, "off": 0, "id": None, "cwd": None, "started": None, "provider": None, "model": None,
            "tot": [0, 0, 0, 0], "snap": [0, 0, 0, 0], "by": {}, "turns": 0, "tools": 0, "tool": None,
            "ctx": 0, "base": None, "hist": [], "cost": 0.0, "costed": False,
            "turn_start": None, "turn_ms": None, "run_ms": 0, "turn_rec": False}


def pi_tool(call):
    args = call.get("arguments") if isinstance(call.get("arguments"), dict) else {}
    target = next((args[k] for k in TOOL_ARGS if isinstance(args.get(k), str) and args[k]), "")
    name = call.get("name") if isinstance(call.get("name"), str) and call.get("name") else "tool"
    return (name + " " + " ".join(target.split())[:40]).strip()


def scan_pi(path, st, events):
    if st.get("v") != PI_V or os.path.getsize(path) < st["off"]:
        st.clear(); st.update(pi_zero())
    with open(path, "rb") as f:
        f.seek(st["off"])
        data = f.read()
    end = data.rfind(b"\n")
    if end < 0:
        return
    st["off"] += end + 1
    for line in data[: end + 1].split(b"\n"):
        if not line.strip():
            continue
        try:
            d = json.loads(line)
            if not isinstance(d, dict):
                continue
            t = d.get("type")
            if t == "session":
                st["id"] = d["id"] if isinstance(d.get("id"), str) and d["id"] else st["id"]
                st["cwd"] = d["cwd"] if isinstance(d.get("cwd"), str) and d["cwd"] else st["cwd"]
                st["started"] = st["started"] or epoch_ms(d.get("timestamp"))
            elif t == "model_change":
                # the provider is set together with the model, so a late model_change alone keeps the running one
                if st["model"] is None and isinstance(d.get("modelId"), str) and d["modelId"]:
                    st["model"] = d["modelId"]
                    if isinstance(d.get("provider"), str) and d["provider"]:
                        st["provider"] = d["provider"]
            elif t == "message":
                m = d.get("message") if isinstance(d.get("message"), dict) else {}
                u = m.get("usage") if isinstance(m.get("usage"), dict) else {}
                role = m.get("role")
                # pi records no turn duration: the turn's last assistant or tool-result entry ends it
                if role in ("assistant", "toolResult"):
                    turn_act(st, epoch_ms(d.get("timestamp")))
                if role == "user":
                    st["snap"] = list(st["tot"])  # a turn starts here: turn = totals since this prompt
                    turn_open(st, epoch_ms(d.get("timestamp")))
                    if events is not None and b"<hc from=" in line:
                        c = m.get("content")
                        text = c if isinstance(c, str) else "".join(
                            x["text"] for x in c if isinstance(x, dict) and x.get("type") == "text"
                            and isinstance(x.get("text"), str)) if isinstance(c, list) else ""
                        ev = hc_message(text, d.get("timestamp"), d.get("id"), st["id"] or "?")
                        if ev:
                            events.append(ev)
                elif role == "assistant" and u:
                    raw = [u.get(k) for k in ("input", "output", "cacheRead", "cacheWrite")]
                    if not any(pi_ok(v) for v in raw):
                        continue  # no usable counter at all: a malformed usage is not a request
                    row = [pi_num(v) for v in raw]
                    st["turns"] += 1
                    st["tot"] = [a + b for a, b in zip(st["tot"], row)]
                    if isinstance(m.get("provider"), str) and m["provider"]:
                        st["provider"] = m["provider"]
                    if isinstance(m.get("model"), str) and m["model"]:
                        st["model"] = m["model"]
                    if st["model"]:
                        st["by"][st["model"]] = [a + b for a, b in zip(st["by"].get(st["model"], [0, 0, 0, 0]), row)]
                    tt = u.get("totalTokens")
                    st["ctx"] = pi_num(tt) if isinstance(tt, (int, float)) and not isinstance(tt, bool) else sum(row)
                    if st["base"] is None:
                        st["base"] = row[0] + row[2] + row[3]
                    st["hist"] = (st["hist"] + [st["ctx"]])[-24:]
                    cost = (u.get("cost") or {}).get("total") if isinstance(u.get("cost"), dict) else None
                    if pi_ok(cost):
                        st["cost"] += cost
                        st["costed"] = True  # an explicit cost.total of 0 is a value; a missing one is not
                    for c in m.get("content") if isinstance(m.get("content"), list) else []:
                        if isinstance(c, dict) and c.get("type") == "toolCall":
                            st["tools"] += 1
                            st["tool"] = pi_tool(c)
        except Exception:
            continue  # a malformed or unknown line says nothing about the session


def pi_windows(home):
    """(provider, model id) -> context window, from ~/.pi/agent/models.json (built-in models are not in it)."""
    out = {}
    providers = read_json(os.path.join(home, "agent", "models.json")).get("providers")
    for pname, cfg in (providers.items() if isinstance(providers, dict) else []):
        models = cfg.get("models") if isinstance(cfg, dict) else None
        for m in models if isinstance(models, list) else []:
            # a list-valued model id would be an unhashable key and a non-int window no limit: both are skipped
            if (isinstance(pname, str) and isinstance(m, dict) and isinstance(m.get("id"), str) and m["id"]
                    and isinstance(m.get("contextWindow"), int) and not isinstance(m["contextWindow"], bool)
                    and m["contextWindow"] > 0):
                out[(pname, m["id"])] = m["contextWindow"]
    return out


def pi_config(home):
    """pi's configured MCP servers (mcp.json) and installed packages (settings.json), named apart from Claude's."""
    agent = os.path.join(home, "agent")
    plugins = read_json(os.path.join(agent, "settings.json")).get("packages")
    return {"mcp": sorted("pi:" + k for k in mcp_names(read_json(os.path.join(agent, "mcp.json")))),
            "hooks": [],
            "plugins": sorted("pi:" + p for p in plugins if isinstance(p, str)) if isinstance(plugins, list) else []}


def pi_files(home):
    """Session files changed within LIVE_S: stat first, so a home with thousands of sessions costs no reads."""
    now, out = time.time(), []
    for p in glob.glob(os.path.join(home, "agent", "sessions", "*", "*.jsonl")):
        try:
            if now - os.path.getmtime(p) <= LIVE_S:
                out.append(p)
        except OSError:
            pass
    return sorted(out)


class PiProvider(Provider):
    name = "pi"

    def sessions(self, roots, cache, found):
        out = []
        # pi's home sits next to each Claude config folder (~/.pi beside ~/.claude), on either OS.
        for home in sibling_homes(roots, ".pi", os.path.join("agent", "sessions")):
            config, windows = None, pi_windows(home)
            for path in pi_files(home):
                key = "pi:" + os.path.basename(path)
                st = cache.setdefault(key, pi_zero())
                try:
                    scan_pi(path, st, found)
                    mtime = int(os.path.getmtime(path) * 1000)
                except Exception as e:
                    print(f"scan {path}: {e}", file=sys.stderr)
                    continue
                if not st["id"]:
                    continue
                if config is None:
                    config = pi_config(home)
                tot, snap = st["tot"], st["snap"]
                turn = [a - b for a, b in zip(tot, snap)]
                model = st["model"] or "pi"
                out.append({"agent": "pi", "cache_key": key, "pid": None, "session": st["id"], "cwd": st["cwd"],
                            "started": st["started"], "mtime": mtime,
                            "account": {"kind": "api",
                                        "label": st["provider"].upper() if isinstance(st["provider"], str) and st["provider"] else "PI",
                                        "email": None, "org": None},
                            "in": tot[0], "out": tot[1], "cache_read": tot[2], "cache_write": tot[3],
                            # the whole turn is attributed to the newest model (an approximation: a turn can span a model change)
                            "turn": {"in": turn[0], "out": turn[1], "cr": turn[2], "cw": turn[3], "by": {model: turn}},
                            "turn_start": st["turn_start"], "turn_ms": st["turn_ms"], "run_ms": st["run_ms"],
                            "turns": st["turns"], "tools": st["tools"], "model": st["model"], "ctx": st["ctx"],
                            "base": st["base"] if st["base"] is not None else 0,
                            "hist": st["hist"], "tool": st["tool"],
                            "by_model": st["by"] or {model: list(tot)},
                            "window": windows.get((st["provider"], st["model"])) if st["model"] else None,
                            "cost_usd": st["cost"] if st["turns"] and st["costed"] else None,
                            "title": None, "config": config, "plan": None})
        return out


PROVIDER = PiProvider()
