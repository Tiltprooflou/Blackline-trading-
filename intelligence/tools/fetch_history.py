"""Downloads real 5M futures history from Databento for `blackline backtest`.

    pip install databento
    export DATABENTO_API_KEY=...          # from your Databento account, never in a file you commit
    python tools/fetch_history.py NQ 2024-01-01 2026-12-01            # prints the price, buys nothing
    python tools/fetch_history.py NQ 2024-01-01 2026-12-01 --buy      # spends your credit and writes var/NQ-5m.csv

Status: the request matches the databento 0.94.0 client and the bar logic is tested. It has never run against the live service.
"""
import argparse
import sys
from pathlib import Path

import pandas as pd


def to_5m(m1: pd.DataFrame) -> tuple[pd.DataFrame, list[dict]]:
    """1M bars of a continuous contract to 5M bars, back-adjusted at every roll.

    The continuous series jumps when it switches contract, which would look like a gap or a sweep.
    Older prices are shifted by that jump, so distances are right and old absolute prices are not."""
    x = m1.sort_index().copy()
    x = x[~x.index.duplicated()]
    price = ["open", "high", "low", "close"]
    rolls = []
    for at in x.index[x.instrument_id != x.instrument_id.shift()][1:]:
        jump = float(x.open[at] - x.close[x.index < at].iloc[-1])
        rolls.append({"at": at.isoformat(), "jump": jump})
        x.loc[x.index < at, price] += jump
    out = x.resample("5min").agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}).dropna()
    out.index.name = "time"
    return out, rolls


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("market", choices=["NQ", "ES", "YM", "GC"])
    p.add_argument("start")
    p.add_argument("end")
    p.add_argument("--buy", action="store_true", help="download, which spends credit or money")
    a = p.parse_args()
    import databento as db
    client = db.Historical()                                  # reads DATABENTO_API_KEY
    want = dict(dataset="GLBX.MDP3", schema="ohlcv-1m", symbols=f"{a.market}.v.0", stype_in="continuous", start=a.start, end=a.end)
    print(f"Databento quotes ${client.metadata.get_cost(**want):.2f} for this request.")
    if not a.buy:
        sys.exit("Nothing downloaded. Add --buy to buy it.")
    bars, rolls = to_5m(client.timeseries.get_range(**want).to_df())
    folder = Path(__file__).resolve().parents[1] / "var"
    folder.mkdir(exist_ok=True)
    bars.to_csv(folder / f"{a.market}-5m.csv")
    pd.DataFrame(rolls, columns=["at", "jump"]).to_csv(folder / f"{a.market}-rolls.csv", index=False)
    print(f"{len(bars)} bars, {len(rolls)} rolls back-adjusted. Written to {folder}.")


if __name__ == "__main__":
    main()
