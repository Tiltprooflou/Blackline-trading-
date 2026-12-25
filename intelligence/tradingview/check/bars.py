"""Writes SYNTHETIC bars plus the engine's own markers and levels, for run.mjs to compare with the Pine scanner."""
import json,sys
from blackline.contracts import spec
from blackline.data import synthetic
from blackline.demo import LEVELS
from blackline.features import Ctx
from blackline.setups import MODELS, Params
out=sys.argv[1]
for m,seed,start in (("NQ",3,"2026-10-19"),("GC",4,"2026-03-02")):
    p,t,v=LEVELS[m]; d=synthetic(14,seed=seed,start=start,price=p,tick=t,daily_vol=v); x=Ctx(d,spec(m))
    for L in (x.levels_hi,x.levels_lo):
        for k in list(L):
            if k.startswith(("equal","15M")): del L[k]
    x.sweep_lo,x.sweep_hi=x._sweeps(1),x._sweeps(-1)
    marks={f"{k}{'L' if s==1 else 'S'}":[i for i in range(30,x.n) if MODELS[k].detect(x,i,s,Params())] for k in ("M1","M2","M4","M5") for s in (1,-1)}
    nn=lambda a:[None if q!=q else float(q) for q in a]
    json.dump({"tick":t,"bars":[{"openTime":int(ts.timestamp()*1000),"closeTime":int(ts.timestamp()*1000)+300000-1,"open":float(o),"high":float(h),"low":float(l),"close":float(c),"volume":float(vv)} for ts,o,h,l,c,vv in zip(d.index,d.open,d.high,d.low,d.close,d.volume)],
      "marks":marks,"lines":{"Previous day high":nn(x.pdh),"Previous week low":nn(x.pwl),"Asia high":nn(x.levels_hi["Asia high"]),"London low":nn(x.levels_lo["London low"]),"Opening range high":nn(x.orh),"VWAP":nn(x.vwap)}},open(f"{out}/cmp-{m}.json","w"))
    print(m,x.n,{k:len(v) for k,v in marks.items()})
