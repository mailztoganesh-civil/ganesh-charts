"""Acceptance tests for the pre-breakout tight-base screen (v3).  Run:  python3 tests/test_tightbase.py"""
import copy
import datetime as dt
import json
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
    d, out = dt.date(2025, 1, 1), []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += dt.timedelta(days=1)
    return out


def base_series(n=300, base=25, vol=1_000_000):
    """0.4%/day uptrend from 100, then a quiet base (~3% wide, about 2% under its high) for `base` sessions."""
    c, p = [], 100.0
    for _ in range(n - base):
        p *= 1.004; c.append(p)
    top = p
    for k in range(base):
        c.append(top * (0.975 + 0.001 * k + 0.004 * (k % 3) / 2))   # drifting gently up inside the base
    h = [x * 1.006 for x in c]; l = [x * 0.994 for x in c]; v = [vol] * n
    return c, h, l, v


# 7. no lookahead
c, h, l, v = base_series(320)
D = 300
full = T.features(c, h, l, v, D)
check("7 no lookahead: truncated series gives identical features", full == T.features(c[:D + 1], h[:D + 1], l[:D + 1], v[:D + 1], D))
c2 = c[:D + 1] + [x * 5 for x in c[D + 1:]]
check("7 no lookahead: changing later bars does not change date D", T.features(c2, h, l, v, D) == full)

c, h, l, v = base_series(300)
f = T.features(c, h, l, v, 299)
check("fixture: quiet base under the pivot is READY", T.lane_of(f) == "READY",
      json.dumps({k: round(f[k], 2) if isinstance(f[k], float) else f[k] for k in ("score", "distPivot", "range15", "volRatio", "ret20", "toMa10")}))

# 4. triggered separation
ds = dates(300)
y = T.features(c, h, l, v, 298)
check("4 fixture: READY yesterday", T.lane_of(y) == "READY")
cT = c[:-1] + [y["pivot20"] * 1.03]; hT = h[:-1] + [cT[-1] * 1.005]; lT = l[:-1] + [c[-2]]
r = T.scan_symbol(ds, cT, hT, lT, v, ds[-1])
check("4 triggered: READY yesterday + close above yesterday's pivot -> TRIGGERED only", r and r["lane"] == "TRIGGERED" and r["laneY"] == "READY", r and r["lane"])
cd = T.card({"date": ds[-1], "rows": {"TRG": r}}, 65, {"TRG": {"rs": 99}}, {}, lambda s: None, {})
check("4 triggered: in the TRIGGERED strip, absent from READY / FORMING and their counts",
      [x["symbol"] for x in cd["triggered"]] == ["TRG"] and not cd["ready"] and not cd["forming"] and cd["counts"]["ready"] == 0 and cd["counts"]["forming"] == 0)
check("4 triggered: never promoted", not cd["promote"])

# 3. pre-move purity: each guard rail on its own
for k, bad in (("distPivot", 1.6), ("ret20", 20.5), ("toMa10", 6.2), ("range15", 20.5), ("volRatio", 1.2)):
    g = dict(f); g[k] = bad
    check(f"3 purity: {k} = {bad} leaves READY and FORMING", T.lane_of(g) is None)
g = dict(f); g["score"] = 4
check("lanes: score 4 inside the band is FORMING, not READY", T.lane_of(g) == "FORMING")
g = dict(f); g["distPivot"] = -9.0
check("lanes: 9% below the pivot is FORMING (READY band starts at -8%)", T.lane_of(g) == "FORMING")


def row(lane="READY", score=6, dist=-2.0, turnover=50.0, low15=96.0, pivot=101.0, rng=8.0, vr=0.8):
    return {"lane": lane, "laneY": None, "close": 100.0, "score": score, "points": [True] * score + [False] * (6 - score), "pivot20": pivot,
            "distPivot": dist, "range15": rng, "volRatio": vr, "ret20": 5.0, "toMa10": 1.0, "turnoverCr": turnover, "risk15": 4.0,
            "low15": low15, "fromHigh": -3.0, "aboveLow": 80.0, "lowFloat": turnover < 10}


none = lambda s: None
# 2. cap
big = {"date": "d", "eligible": 2000, "rows": {f"S{k:03d}": row(dist=-(k % 8)) for k in range(500)}}
stk = {s: {"rs": 95} for s in big["rows"]}
for b, cap in ((65, 30), (50, 15), (30, 10)):
    cd = T.card(big, b, stk, {}, none, {})
    check(f"2 cap: breadth {b} shows exactly {cap} of 500 and the header says so",
          len(cd["ready"]) == cap and cd["header"].startswith(f"Top {cap} of 500 ready") and cd["counts"]["ready"] == 500, cd["header"])
cfg2 = copy.deepcopy(T.CFG); cfg2["CAPS"] = [[0, 999]]
check("2 cap: headline never > 60 even with misconfigured caps", len(T.card(big, 80, stk, {}, none, {}, cfg=cfg2)["ready"]) == 60)

# 1. counts
fx = {"date": "d", "eligible": 2000, "rows": {**{f"R{k}": row() for k in range(12)}, **{f"F{k}": row("FORMING", 4) for k in range(7)},
                                               **{f"T{k}": row("TRIGGERED") for k in range(13)}}}
stk = {s: {"rs": 95} for s in fx["rows"]}
for b in (65, 50, 30):
    cd = T.card(fx, b, stk, {}, none, {})
    c_ = cd["counts"]
    ok = (c_["readyShown"] == len(cd["ready"]) and c_["formingShown"] == len(cd["forming"]) and c_["triggeredShown"] == len(cd["triggered"])
          and cd["header"] == f"Top {c_['readyShown']} of {c_['ready']} ready · {c_['forming']} forming (watchlist) · breadth {b}/100"
          and c_["ready"] == 12 and c_["forming"] == 7 and c_["triggered"] == 13 and c_["triggeredShown"] == 10)
    sy = [set(x["symbol"] for x in cd[k]) for k in ("ready", "forming", "triggered")]
    check(f"1 counts at breadth {b}: header = lane objects = table rows; lanes disjoint", ok and not (sy[0] & sy[1] or sy[0] & sy[2] or sy[1] & sy[2]), cd["header"])
check("1 counts: no summed total in the card's counts", "total" not in json.dumps(T.card(fx, 65, stk, {}, none, {})["counts"]))

# 5. regime
for b, cap, ban, prom, form in ((65, 30, None, True, True), (50, 15, "Selective regime", False, False), (30, 10, "Counter-trend regime", False, False)):
    cd = T.card(fx, b, stk, {}, none, {})
    banner_ok = cd["regime"]["banner"] is None if ban is None else ban in (cd["regime"]["banner"] or "")
    check(f"5 regime {b}: cap {cap}, banner, promotion {'on' if prom else 'off'}, FORMING {'shown' if form else 'hidden (count kept)'}",
          cd["counts"]["cap"] == cap and banner_ok and bool(cd["promote"]) == prom and bool(cd["forming"]) == form and cd["counts"]["forming"] == 7)
check("5 regime 30: list greyed", T.card(fx, 30, stk, {}, none, {})["regime"]["grey"])

# 6. shortlist gates
g6 = {"date": "d", "rows": {"GOOD": row(), "LOWTURN": row(turnover=5.0), "LOWRS": row(), "RESULTS": row(), "WIDE": row(low15=90.0), "FORM": row("FORMING", 4)}}
st6 = {s: {"rs": 95} for s in g6["rows"]}; st6["LOWRS"]["rs"] = 85
cd = T.card(g6, 65, st6, {}, lambda s: 10 if s == "RESULTS" else None, {})
prom = {x["symbol"] for x in cd["promote"]}
by = {x["symbol"]: x for x in cd["ready"] + cd["forming"]}
check("6 gates: only the READY row passing every gate is promoted", prom == {"GOOD"}, str(prom))
check("6 gates: turnover Rs 5 Cr not promoted, tagged low-float", by["LOWTURN"]["lowFloat"] and "LOWTURN" not in prom)
check("6 gates: RS 85 / results in 10 days / risk > 6% not promoted",
      "RS < 90" in by["LOWRS"]["notPromoted"] and any("results" in w for w in by["RESULTS"]["notPromoted"]) and "risk > 6%" in by["WIDE"]["notPromoted"])
check("6 gates: FORMING never promoted", "FORM" not in prom)

# ranking
rk = {"date": "d", "rows": {"A": row(dist=-6), "B": row(dist=-2.2), "C": row(score=5, dist=-2), "D": row(dist=-2.2, rng=5)}}
order = [x["symbol"] for x in T.card(rk, 65, {s: {"rs": 95} for s in rk["rows"]}, {}, none, {})["ready"]]
check("ranking: score, RS, closest to 2% below pivot, range, volume", order == ["D", "B", "A", "C"], str(order))

# 8. edge cases
c, h, l, v = base_series(259)
check("8 edge: < 260 bars excluded silently", T.scan_symbol(dates(259), c, h, l, v, dates(259)[-1]) is None)
c, h, l, v = base_series(300); v = [0] * 300
fz = T.features(c, h, l, v, 299)
check("8 edge: all-zero volume is safe (no lane, no crash)", fz["volRatio"] is None and T.lane_of(fz) is None)
c, h, l, v = base_series(300); v[-30:] = [0] * 30
check("8 edge: zero-volume days inside the window are fine", T.features(c, h, l, v, 299)["volRatio"] is not None)
check("8 edge: no bar tonight (delisted / suspended) -> excluded", T.scan_symbol(dates(300), c, h, l, v, "2099-01-01") is None)
try:
    import numpy as np
    import pandas as pd
    idx = pd.to_datetime(dates(300)); cc, hh, ll, vv = base_series(300)
    P = {k: pd.DataFrame({"AAA": a, "NEW": [np.nan] * 290 + a[-10:], "ETF1": a, "DEAD": a[:-5] + [np.nan] * 5}, index=idx)
         for k, a in (("C", cc), ("H", hh), ("L", ll), ("V", vv))}
    out = T.scan(P, pd.Series({"AAA": True, "NEW": True, "ETF1": False, "DEAD": True}))
    check("8 edge: panel scan keeps the company, skips new listing / ETF / delisted", list(out["rows"]) == ["AAA"], str(list(out["rows"])))
except ImportError:
    print("SKIP pandas panel test")

# 3 + 1 over tonight's full output, if present
p = os.path.join(ROOT, "data", "tightbase.json")
if os.path.exists(p):
    TBj = json.load(open(p, encoding="utf-8"))
    if TBj.get("version") == 3:
        bad = [s for s, x in TBj["rows"].items() if x["lane"] in ("READY", "FORMING") and (x["distPivot"] > 1.5 or x["ret20"] > 20 or x["toMa10"] > 6)]
        check(f"3 purity over tonight's {TBj['date']} output ({len(TBj['rows'])} rows): no READY/FORMING row past the guard rails", not bad, str(bad[:5]))
        check("1 tonight: every row in exactly one lane", all(x["lane"] in ("READY", "FORMING", "TRIGGERED") for x in TBj["rows"].values()))
    else:
        print("SKIP tonight's purity check (data/tightbase.json is still the v2 file; runs after the nightly job)")

# 8. copy
src = open(os.path.join(ROOT, ".github", "workflows", "tightbase.py"), encoding="utf-8").read()
js = open(os.path.join(ROOT, "market.js"), encoding="utf-8").read()
m = re.search(r"/\* ── tight-base.*?/\* ── end tight-base ── \*/", js, re.S)
appjs = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()
m2 = re.search(r"/\* ─+ Pre-breakout tight-base screen.*?// tonight's results come from the website", appjs, re.S)
check("8 copy: UI blocks found in market.js and app.js", bool(m) and bool(m2))
ui = (m.group(0) if m else "") + (m2.group(0) if m2 else "") + json.dumps({k: getattr(T, k) for k in ("NAME", "SUBTITLE", "DISCLAIMER", "TRIGGERED_LABEL")})
check("8 copy: no trader's name or handle in the new UI or module", not re.search(r"manas|arora|@\w+", src + ui, re.I))

print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
