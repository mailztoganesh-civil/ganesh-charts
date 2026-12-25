"""Acceptance tests for the tight-base momentum breakout screen.  Run:  python3 tests/test_tightbase.py"""
import json
import math
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, ".github", "workflows"))
import tightbase as T  # noqa: E402

PASS, FAIL = [], []


def check(name, cond, info=""):
    (PASS if cond else FAIL).append(name)
    print(("PASS " if cond else "FAIL ") + name + (f"  [{info}]" if info and not cond else ""))


def dates(n):
    import datetime as dt
    d, out = dt.date(2025, 1, 1), []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += dt.timedelta(days=1)
    return out


def uptrend_base(n=300, base=15, vol=1_000_000, last=None):
    """Steady 0.4%/day uptrend from 100, then a tight 3% base for `base` sessions under the high."""
    c = []
    p = 100.0
    for k in range(n - base):
        p *= 1.004; c.append(p)
    top = p
    for k in range(base):
        c.append(top * (0.985 + 0.01 * ((k % 3) / 2)))
    if last is not None:
        c[-1] = last
    h = [x * 1.01 for x in c]; l = [x * 0.99 for x in c]; v = [vol] * n
    return c, h, l, v


# 2. no lookahead: features for D from a truncated series == from the full series at index D
c, h, l, v = uptrend_base(320)
D = 290
full = T.features(c, h, l, v, D)
trunc = T.features(c[:D + 1], h[:D + 1], l[:D + 1], v[:D + 1], D)
check("no lookahead: truncated series gives identical features", full == trunc)
c2 = c[:D + 1] + [x * 5 for x in c[D + 1:]]                    # wild future bars must not change D
check("no lookahead: changing future bars does not change date D", T.features(c2, h, l, v, D) == full)

# the base fixture is a template setup
c, h, l, v = uptrend_base(300)
f = T.features(c, h, l, v, 299)
check("fixture: 6/6 template, setup", f["score"] == 6 and f["setup"], json.dumps({k: f[k] for k in ("score", "range15")}))

# 5. state transitions
ds = dates(300)
c, h, l, v = uptrend_base(300)
yday = T.features(c, h, l, v, 298)
r = T.scan_symbol(ds, c, h, l, v, ds[-1])
check("state: setup yesterday, still a setup today -> Watching", r and r["state"] == "Watching", r and r["state"])
cT = c[:-1] + [yday["pivot20"] * 1.02]; hT = h[:-1] + [cT[-1] * 1.005]; lT = l[:-1] + [cT[-2]]
r = T.scan_symbol(ds, cT, hT, lT, v, ds[-1])
check("state: New -> Triggered (close above yesterday's pivot20)", r and r["state"] == "Triggered", r and r["state"])
cF = c[:-1] + [yday["pivot20"] * 0.85]; hF = h[:-1] + [c[-2]]; lF = l[:-1] + [cF[-1] * 0.99]
r = T.scan_symbol(ds, cF, hF, lF, v, ds[-1])
check("state: New -> Fell back (close below 0.90 x yesterday's pivot20)", r and r["state"] == "Fell back", r and r["state"])
# New: yesterday not a setup (range too wide), today it is
cN, hN, lN, vN = uptrend_base(301, base=16)
lN[-16] = lN[-16] * 0.80                                        # one deep low 16 sessions back: inside yesterday's 15-day range only
yN, tN = T.features(cN, hN, lN, vN, 299), T.features(cN, hN, lN, vN, 300)
r = T.scan_symbol(dates(301), cN, hN, lN, vN, dates(301)[-1])
check("state: first day as a setup -> New", (not yN["setup"]) and tN["setup"] and r["state"] == "New",
      f"y {yN['setup']} {yN['range15']:.1f} t {tN['setup']} {tN['range15']:.1f} {r and r['state']}")

# 6. edge cases
c, h, l, v = uptrend_base(259)
check("edge: < 260 bars excluded silently", T.scan_symbol(dates(259), c, h, l, v, dates(259)[-1]) is None)
c, h, l, v = uptrend_base(300, vol=0)
v = [0] * 300
r = T.features(c, h, l, v, 299)
check("edge: zero volume does not crash (vol ratio None, turnover 0)", r["volRatio"] is None and r["turnoverCr"] == 0)
c, h, l, v = uptrend_base(300)
v[-30:] = [0] * 30
check("edge: zero-volume days inside the window are fine", T.features(c, h, l, v, 299)["volRatio"] is not None)
check("edge: no bar tonight (delisted / suspended) -> excluded", T.scan_symbol(dates(300), c, h, l, v, "2099-01-01") is None)
try:
    import pandas as pd
    import numpy as np
    idx = pd.to_datetime(dates(300))
    cc, hh, ll, vv = uptrend_base(300)
    P = {"C": pd.DataFrame({"AAA": cc, "BBB": [np.nan] * 290 + cc[-10:], "ETF1": cc}, index=idx)}
    P["H"] = pd.DataFrame({"AAA": hh, "BBB": [np.nan] * 290 + hh[-10:], "ETF1": hh}, index=idx)
    P["L"] = pd.DataFrame({"AAA": ll, "BBB": [np.nan] * 290 + ll[-10:], "ETF1": ll}, index=idx)
    P["V"] = pd.DataFrame({"AAA": vv, "BBB": [np.nan] * 300, "ETF1": vv}, index=idx)
    out = T.scan(P, pd.Series({"AAA": True, "BBB": True, "ETF1": False}))
    check("edge: panel scan — new listing and ETF skipped, company kept", list(out["rows"]) == ["AAA"] and out["eligible"] == 1, str(list(out["rows"])))
except ImportError:
    print("SKIP pandas panel test (pandas missing)")


# fixtures for card(): 3 rows
def row(score=6, setup=True, state="New", turnover=50.0, close=100.0, pivot=101.0, low15=96.0, rng=8.0):
    return {"close": close, "score": score, "points": [True] * score + [False] * (6 - score), "setup": setup, "template": score == 6,
            "state": state, "pivot20": pivot, "pivotY": pivot, "low15": low15, "range15": rng, "fromHigh": -1.0, "aboveLow": 80.0,
            "toMa10": 2.0, "volRatio": 0.8, "turnoverCr": turnover, "risk15": 4.0, "lowFloat": turnover < 10}


TB = {"date": "2026-12-24", "eligible": 2000, "rows": {
    "GOOD": row(), "LOWTURN": row(turnover=5.0), "LOWRS": row(), "RESULTS": row(), "WIDE": row(low15=90.0),
    "FIVE": row(score=5), "WATCH": row(score=4, setup=False, state=None)}}
stocks = {s: {"rs": 95, "i": "Ind A"} for s in TB["rows"]}
stocks["LOWRS"]["rs"] = 85
also = {"GOOD": ["Flag", "Cup / flat base", "Flag"]}
rd = lambda s: 10 if s == "RESULTS" else None
sr = {"Ind A": (3, 70)}

# 3. regime gate
c65 = T.card(TB, 65, stocks, also, rd, sr)
c50 = T.card(TB, 50, stocks, also, rd, sr)
c30 = T.card(TB, 30, stocks, also, rd, sr)
check("regime 65: no banner, full list, watchlist shown", c65["regime"]["banner"] is None and len(c65["rows"]) == 6 and len(c65["watchlist"]) == 1)
check("regime 50: selective banner, only 6/6 rows, watchlist hidden, no promotion",
      c50["regime"]["banner"].startswith("Selective regime") and all(r["score"] == 6 for r in c50["rows"]) and not c50["watchlist"] and not c50["promote"])
check("regime 30: counter-trend banner, greyed, no promotion even for RS 95 setups",
      c30["regime"]["banner"].startswith("Counter-trend regime") and c30["regime"]["grey"] and not c30["promote"] and len(c30["rows"]) == 6)
# 4. shortlist gates unchanged
prom = {r["symbol"] for r in c65["promote"]}
check("gates at 65: only rows passing RS 90 / risk 6% / Rs 10 Cr / no results in 21d are promoted", prom == {"GOOD", "FIVE"}, str(prom))
byS = {r["symbol"]: r for r in c65["rows"]}
check("gates: turnover Rs 5 Cr not promoted and tagged low-float", "LOWTURN" not in prom and byS["LOWTURN"]["lowFloat"])
check("gates: RS 85 not promoted", "LOWRS" not in prom and "RS < 90" in byS["LOWRS"]["notPromoted"])
check("gates: results in 10 days not promoted", "RESULTS" not in prom and any("results" in x for x in byS["RESULTS"]["notPromoted"]))
check("gates: risk > 6% not promoted", "WIDE" not in prom and "risk > 6%" in byS["WIDE"]["notPromoted"])
check("gates: watchlist rows never promoted", "WATCH" not in prom)
# 1. counts reconcile + dedupe
check("counts: header rows = table rows, stocks = distinct symbols",
      c65["counts"]["rows"] == len(c65["rows"]) and c65["counts"]["stocks"] == len({r["symbol"] for r in c65["rows"]}))
check("dedupe: 'Also in' lists each other scanner once", byS["GOOD"]["alsoIn"] == ["Cup / flat base", "Flag"], str(byS["GOOD"]["alsoIn"]))
dup = dict(c65); dup_rows = c65["rows"] + [c65["rows"][0]]
check("counts: a duplicated symbol makes unique < rows", len({r["symbol"] for r in dup_rows}) == len(dup_rows) - 1)
# ranking: setup first, score desc, RS desc, range asc
c_ = T.card({"date": "x", "rows": {"A": row(score=5, rng=5), "B": row(score=6, rng=12), "C": row(score=6, rng=6)}}, 65, {k: {"rs": 95} for k in "ABC"}, {}, lambda s: None, {})
check("ranking: setup, then score desc, then RS, then range15 asc", [r["symbol"] for r in c_["rows"]] == ["C", "B", "A"], str([r["symbol"] for r in c_["rows"]]))

# 8. copy check: no individual trader named in the new UI / module
src = open(os.path.join(ROOT, ".github", "workflows", "tightbase.py"), encoding="utf-8").read()
js = open(os.path.join(ROOT, "market.js"), encoding="utf-8").read()
m = re.search(r"/\* ── tight-base.*?/\* ── end tight-base ── \*/", js, re.S)
ui = (m.group(0) if m else "") + json.dumps({k: getattr(T, k) for k in ("NAME", "SUBTITLE", "DISCLAIMER")})
check("copy: tight-base UI block found in market.js", bool(m))
check("copy: no trader's name or handle in the new UI or module", not re.search(r"manas|arora|@\w+", (src + ui), re.I))

print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
