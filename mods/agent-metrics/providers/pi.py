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
import glob, json, os, sys, time

from . import Provider
from .common import LIVE_S, epoch_ms, hc_message, mcp_names, read_json, sibling_homes

PI_V = "pi1"      # cache layout of a pi entry
TOOL_ARGS = ("command", "path", "file_path")  # a toolCall's argument naming what it works on


def pi_zero():
    return {"v": PI_V, "off": 0, "id": None, "cwd": None, "started": None, "provider": None, "model": None,
            "tot": [0, 0, 0, 0], "snap": [0, 0, 0, 0], "by": {}, "turns": 0, "tools": 0, "tool": None,
            "ctx": 0, "base": 0, "hist": [], "cost": 0.0}


def pi_tool(call):
    args = call.get("arguments") if isinstance(call.get("arguments"), dict) else {}
    target = next((str(args[k]) for k in TOOL_ARGS if args.get(k)), "")
    return ((call.get("name") or "tool") + " " + " ".join(target.split())[:40]).strip()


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
        except Exception:
            continue  # a half-written or unknown line says nothing about the session
        if not isinstance(d, dict):
            continue
        t = d.get("type")
        if t == "session":
            st["id"] = d.get("id") or st["id"]
            st["cwd"] = d.get("cwd") or st["cwd"]
            st["started"] = st["started"] or epoch_ms(d.get("timestamp"))
        elif t == "model_change":
            st["provider"] = d.get("provider") or st["provider"]
            st["model"] = d.get("modelId") or st["model"]
        elif t == "message":
            m = d.get("message") if isinstance(d.get("message"), dict) else {}
            u = m.get("usage") if isinstance(m.get("usage"), dict) else {}
            if m.get("role") == "user":
                st["snap"] = list(st["tot"])  # a turn starts here: turn = totals since this prompt
                if events is not None and b"<hc from=" in line:
                    c = m.get("content")
                    text = c if isinstance(c, str) else "".join(
                        x.get("text") or "" for x in c if isinstance(x, dict) and x.get("type") == "text") if isinstance(c, list) else ""
                    ev = hc_message(text, d.get("timestamp"), d.get("id"), st["id"] or "?")
                    if ev:
                        events.append(ev)
            elif m.get("role") == "assistant" and u:
                st["turns"] += 1
                row = [u.get("input") or 0, u.get("output") or 0, u.get("cacheRead") or 0, u.get("cacheWrite") or 0]
                st["tot"] = [a + b for a, b in zip(st["tot"], row)]
                st["provider"] = m.get("provider") or st["provider"]
                st["model"] = m.get("model") or st["model"]
                if st["model"]:
                    st["by"][st["model"]] = [a + b for a, b in zip(st["by"].get(st["model"], [0, 0, 0, 0]), row)]
                st["ctx"] = u.get("totalTokens") or sum(row)
                st["base"] = st["base"] or (row[0] + row[2] + row[3])
                st["hist"] = (st["hist"] + [st["ctx"]])[-24:]
                cost = (u.get("cost") or {}).get("total") if isinstance(u.get("cost"), dict) else None
                if isinstance(cost, (int, float)):
                    st["cost"] += cost
                for c in m.get("content") or []:
                    if isinstance(c, dict) and c.get("type") == "toolCall":
                        st["tools"] += 1
                        st["tool"] = pi_tool(c)


def pi_windows(home):
    """(provider, model id) -> context window, from ~/.pi/agent/models.json (built-in models are not in it)."""
    out = {}
    providers = read_json(os.path.join(home, "agent", "models.json")).get("providers")
    for pname, cfg in (providers.items() if isinstance(providers, dict) else []):
        models = cfg.get("models") if isinstance(cfg, dict) else None
        for m in models if isinstance(models, list) else []:
            if isinstance(m, dict) and m.get("id") and isinstance(m.get("contextWindow"), int):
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
                            "account": {"kind": "api", "label": (st["provider"] or "pi").upper(),
                                        "email": None, "org": None},
                            "in": tot[0], "out": tot[1], "cache_read": tot[2], "cache_write": tot[3],
                            "turn": {"in": turn[0], "out": turn[1], "cr": turn[2], "cw": turn[3], "by": {model: turn}},
                            "turns": st["turns"], "tools": st["tools"], "model": st["model"], "ctx": st["ctx"],
                            "base": st["base"], "hist": st["hist"], "tool": st["tool"],
                            "by_model": st["by"] or {model: list(tot)},
                            "window": windows.get((st["provider"], st["model"])) if st["model"] else None,
                            "cost_usd": st["cost"] if st["turns"] else None,
                            "title": None, "config": config, "plan": None})
        return out


PROVIDER = PiProvider()
