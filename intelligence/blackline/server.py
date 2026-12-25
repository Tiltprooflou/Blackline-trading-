"""The command center's local server. Listens on this computer only unless a token is set.

Three doors, kept apart:
- /api      the dashboard and the founder's own notes
- /ingest   closed bars from a licensed source; the only way market data reaches the engine
- /relay    TradingView alert text, shown to the founder and never read by the engine
"""
from __future__ import annotations

import hmac
import os
import threading
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Annotated, Literal

import pandas as pd
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import Field

from . import ROOT, state as st
from .clock import NY, trade_date
from .config import Strict, founder, raw, scoring, var_dir
from .desk import Desk, calendar_confirmed
from .journal import readiness
from .kernel import Kernel
from .ledger import Ledger, digest
from .workspace import Workspace

LOCAL = {"127.0.0.1", "::1", "localhost", "testclient"}


class Bar(Strict):
    time: datetime                  # open time, with an offset
    open: float
    high: float
    low: float
    close: float
    volume: float = Field(ge=0)
    bid_volume: float | None = None
    ask_volume: float | None = None


class Bars(Strict):
    """Send every market's bar in one request, so each setup is judged with its peers present."""
    source: str
    markets: dict[str, Annotated[list[Bar], Field(min_length=1, max_length=20000)]] = Field(min_length=1)


class Choice(Strict):
    plan: str
    action: Literal["TAKEN", "SKIPPED"]
    why: str = Field(min_length=3, max_length=500)


class Size(Strict):
    size: float


class Reviewed(Strict):
    trade_date: str                 # the date the founder saw, so a click at 18:00 cannot confirm the next one


class Ready(Strict):
    sleep: float = Field(ge=0, le=24)
    stress: int = Field(ge=1, le=5)
    plan_written: bool
    distractions: bool


class Control(Strict):
    action: Literal["pause", "resume", "restart", "run"]
    target: str = Field(default="", max_length=60)
    why: str = Field(default="", max_length=300)


class Word(Strict):
    """Something the founder does in the workspace."""
    action: Literal["ask", "done", "reopen", "drop", "pin", "unpin"]
    to: str = Field(default="", max_length=20)
    text: str = Field(default="", max_length=2000)
    id: int = 0


class Removal(Strict):
    id: str
    why: str = Field(max_length=500)


def create(clock=lambda: datetime.now(NY)) -> FastAPI:
    lock = threading.Lock()                 # one desk, one writer
    cfg = founder()
    live, shadow, research = st.books()
    desk = Desk(cfg, scoring(), live, shadow)
    relayed: deque[dict] = deque(maxlen=50)
    seen: deque[str] = deque(maxlen=200)
    council = None
    if raw("agents.yaml")["enabled"]:
        from .agents import Council
        council = Council(live)
    agents = Kernel(desk, Ledger(var_dir() / "os.db", "os"), feeds=lambda now: st.stored_feeds(live, now), stamp=st.bars_stamp, council=council, claude=council)

    room = Workspace(agents)
    agents.extra.append(room.work)

    @asynccontextmanager
    async def lifespan(_):
        """The agents work while the server runs. A second server on the same folder shows them but does not run them."""
        stop = threading.Event()
        if mine := agents.claim(var_dir() / "os.lock"):
            worker = threading.Thread(target=agents.loop, args=(lock, clock, stop), name="agents", daemon=True)
            worker.start()
        else:
            print("The agents already run in another window. This one only shows them.")
        yield
        stop.set()
        if mine: worker.join(5)

    app = FastAPI(title="BLACKLINE", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.live, app.state.agents = live, agents

    def founder_only(request: Request):
        token = os.environ.get("BLACKLINE_TOKEN")
        host = (request.headers.get("host") or "").rsplit(":", 1)[0].strip("[]")
        if token:
            given = request.headers.get("authorization", "").removeprefix("Bearer ")
            if not hmac.compare_digest(given.encode(), token.encode()):
                raise HTTPException(401, "token required")
        # Without a token: this computer only. The host check stops other sites from reaching it through DNS tricks.
        elif (request.client and request.client.host) not in LOCAL or host not in LOCAL | {"testserver"}:
            raise HTTPException(403, "set BLACKLINE_TOKEN to use this from another device")
        # A page on another site cannot set this header, so it cannot act in the founder's name.
        if request.method != "GET" and request.headers.get("x-blackline") != "1":
            raise HTTPException(403, "missing X-Blackline header")

    @app.exception_handler(ValueError)
    def bad_value(_, e):
        return JSONResponse({"detail": str(e)}, 422)

    @app.get("/", response_class=HTMLResponse)
    def page():
        return HTMLResponse((ROOT / "dashboard/index.html").read_text(), headers={
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; font-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
            "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store"})

    @app.get("/font.woff2")
    def font():
        return FileResponse(ROOT / "dashboard/archivo.woff2", media_type="font/woff2")

    @app.get("/healthz")
    def health():
        return {"up": True}

    @app.get("/api/state", dependencies=[Depends(founder_only)])
    def get_state():
        now = clock()
        with lock:
            return st.snapshot(desk, agents.market(now), agents.result, now, research=research, account=st.account(live, cfg, now), integrations=st.integrations()) | {"tradingview": list(relayed), "agents": agents.state(now), "workspace": room.state(now)}

    @app.post("/api/cycle", dependencies=[Depends(founder_only)])
    def cycle():
        with lock:
            return {"floor_state": agents.cycle(clock())["floor_state"]}

    @app.post("/api/agents", dependencies=[Depends(founder_only)])
    def control(c: Control):
        now = clock()
        with lock:
            if c.action == "run":
                return agents.run(c.target, now)
            if c.action == "restart":
                return {"restarted": agents.restart(c.target, now)}
            agents.pause(now, c.why) if c.action == "pause" else agents.resume(now)
            return {"paused": bool(agents.paused)}

    @app.post("/api/workspace", dependencies=[Depends(founder_only)])
    def word(x: Word):
        now = clock()
        with lock:
            if x.action == "ask":
                q = room.ask(x.to, x.text, now)
                return {"id": q["id"], "to": q["to"], "status": q["status"]}
            room.pin(x.text, now) if x.action == "pin" else {"done": room.close, "reopen": room.reopen, "drop": room.drop, "unpin": room.unpin}[x.action](x.id, now)
            return {"recorded": True}

    @app.post("/api/calendar", dependencies=[Depends(founder_only)])
    def reviewed(x: Reviewed):
        now = clock()
        if x.trade_date != trade_date(now).isoformat():
            raise HTTPException(409, "a new trade date has started: look at its events first")
        with lock:
            live.append("calendar.confirmed", {"trade_date": x.trade_date, "by": "founder"}, "FOUNDER", ts=now)
        return {"confirmed": x.trade_date}

    @app.post("/api/readiness", dependencies=[Depends(founder_only)])
    def ready(x: Ready):
        now = clock()
        with lock:
            td = trade_date(now)
            r = readiness(x.sleep, x.stress, x.plan_written, td in calendar_confirmed(live), x.distractions)
            live.append("readiness", r | {"trade_date": td.isoformat()}, "TITAN", ts=now)
        return r

    @app.post("/api/decide", dependencies=[Depends(founder_only)])
    def decide(c: Choice):
        with lock:
            if st.idea(live, c.plan) is None:
                raise HTTPException(404, "no such plan")
            live.append("founder.decision", {"action": c.action, "why": c.why}, "FOUNDER", ref=c.plan, ts=clock())
        return {"recorded": True, "note": "This is a note. No order was placed."}

    @app.post("/api/account", dependencies=[Depends(founder_only)])
    def account(s: Size):
        with lock:
            return {"from": st.set_size(live, cfg, clock(), s.size).isoformat()}

    @app.post("/api/trade", dependencies=[Depends(founder_only)])
    def trade(x: st.Result):
        with lock:
            t = st.log_trade(live, cfg, clock(), x)
            return {"id": t.id, "pnl": t.pnl, "plan": t.decision_id}

    @app.post("/api/trade/remove", dependencies=[Depends(founder_only)])
    def untrade(x: Removal):
        with lock:
            st.remove_trade(live, x.id, x.why)
            return {"removed": x.id}

    @app.post("/ingest/bars", dependencies=[Depends(founder_only)])
    def ingest(b: Bars):
        if b.source not in cfg.data.licensed_sources:
            raise HTTPException(403, f"'{b.source}' is not in data.licensed_sources")
        now = clock()
        frames = {}
        for m, bars in b.markets.items():
            if any(x.time.tzinfo is None for x in bars):
                raise HTTPException(422, "every bar time needs a UTC offset")
            df = pd.DataFrame([x.model_dump() for x in bars])
            df.index = pd.DatetimeIndex(pd.to_datetime(df.pop("time"), utc=True), name="time").tz_convert(NY)
            if (df.index + pd.Timedelta(minutes=5) > pd.Timestamp(now)).any():
                raise HTTPException(422, f"a {m} bar has not closed yet: send closed bars only")
            frames[m] = df.dropna(axis=1, how="all").astype(float)
        with lock:
            stored = [st.store_bars(live, m, df, b.source) for m, df in frames.items()]
            agents.tick(now)                # new bars wake ATLAS at once
            return {"stored": stored, "floor_state": agents.result["floor_state"] if agents.result and not agents.paused else "NO TRADE", "agents": "paused" if agents.paused else "awake"}

    @app.post("/relay/tradingview/{token}")
    async def relay(token: str, request: Request):
        """Shows an alert's text. TradingView data is licensed for display, so nothing here reaches the engine."""
        want = os.environ.get("BLACKLINE_RELAY_TOKEN") or ""
        if not want or not hmac.compare_digest(token.encode(), want.encode()):
            raise HTTPException(404)
        body = await request.body()
        if len(body) > 4000:
            raise HTTPException(413)
        text = body.decode("utf-8", "replace").strip()
        key = digest(text, clock().strftime("%Y%m%d%H%M"))
        if text and key not in seen:                # TradingView retries, so repeats within a minute are dropped
            seen.append(key)
            relayed.appendleft({"at": clock().isoformat(timespec="seconds"), "text": text[:1000]})
        return {"shown": True}

    return app

