"""Discord alerts. Sends only what needs the founder, once each, with no account details."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from datetime import datetime

from .ledger import Ledger


def messages(result: dict) -> list[tuple[str, str]]:
    """(unique key, text) for every alert this cycle deserves."""
    out = []
    replay = "[SYNTHETIC REPLAY] " if any(d["replay"] for d in result["new"]) else ""
    for d in result["new"]:
        p = d["plan"]
        head = f"{d['symbol']} {p['direction']} {p['entry']:.10g}, stop {p['stop']:.10g}, target {p['target']:.10g}"
        if d["state"] == "QUALIFIED":
            obj = d["reports"]["REAPER"]["summary"]
            out.append((f"{d['id']}:QUALIFIED", f"{replay}QUALIFIED {d['id']}\n{head}\nSize up to {d['risk']['max_qty']}. Score {d['score']['total']:.10g} {d['score']['grade']}. Valid for the next 5M bar only.\nAgainst it: {obj}\nYou decide. No order has been placed."))
        elif d["escalate"] and d["state"] in ("ARMED", "REJECTED"):
            out.append((f"{d['id']}:{d['state']}", f"{replay}{d['state']} {d['id']}\n{head}\n" + "\n".join(d["reasons"])))
    for m, h in result["health"].items():
        if not h["ok"]:
            out.append((f"feed:{m}:{result['trade_date']}:{h['problems'][0].split(' ')[0]}", f"DATA {m}: {'; '.join(h['problems'])}. Recommendations for {m} are suspended."))
    k = result["risk"] or {"stops": [], "alerts": []}
    # The name of the limit, never the amounts.
    for what in [x.split(":")[0] + " reached" for x in k["stops"] if "loss limit" in x] + [x.split(":")[0] for x in k["alerts"]]:
        out.append((f"risk:{result['trade_date']}:{what}", f"RISK: {what}. Open the command center for the figures."))
    return out


def discord(text: str, url: str, timeout: float = 5) -> str:
    """'sent' or the reason it was not. Never raises: an alert failure must not stop the desk."""
    body = json.dumps({"content": text[:1900], "allowed_mentions": {"parse": []}}).encode()
    req = urllib.request.Request(url, body, {"Content-Type": "application/json", "User-Agent": "blackline"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return "sent" if r.status in (200, 204) else f"failed: status {r.status}"
    except urllib.error.HTTPError as e:
        return f"failed: status {e.code}"
    except (OSError, ValueError) as e:
        return f"failed: {type(e).__name__}"           # never the address: it is a secret


def alert(result: dict, led: Ledger, now: datetime, send=None) -> list[tuple[str, str]]:
    """Every alert one desk cycle deserves."""
    return push(messages(result), led, now, send)


def push(items: list[tuple[str, str]], led: Ledger, now: datetime, send=None, actor: str = "ATLAS") -> list[tuple[str, str]]:
    """Sends each (key, text) once. A failed one is tried again the next time it comes up."""
    url = os.environ.get("BLACKLINE_DISCORD_WEBHOOK")
    send = send or ((lambda t: discord(t, url)) if url else None)
    if send is None:
        return []
    done = {r["ref"] for r in led.records("alert") if r["payload"]["status"] == "sent"}
    out = []
    for key, text in items:
        if key in done:
            continue
        status = send(text)
        led.append("alert", {"status": status, "text": text}, actor, ref=key, ts=now)
        out.append((key, status))
    return out
