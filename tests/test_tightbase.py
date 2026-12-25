"""Acceptance tests for the pre-breakout VCP screen (v4 STRICT).  Run:  python3 tests/test_tightbase.py"""
import copy
import datetime as dt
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
    d, out = dt.date(2025, 1, 1), []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += dt.timedelta(days=1)
    return out


def vcp_series(n=320, vol=2_000_000):
    """Uptrend to a high, a ~15% pullback, then a contracting, rising-low base ~10% under the high (lower-level VCP)."""
    c, p = [], 100.0
    for _ in range(n - 70):
        p *= 1.003; c.append(p)
    top = p
    for k in range(20):
        c.append(top * (1 - 0.15 * (k + 1) / 20))
    for k in range(50):
        amp = 0.05 * (1 - k / 50) + 0.005
        mid = 0.86 + 0.04 * k / 50
        c.append(top * (mid + amp * math.sin(k / 2.2)))
    h = [x * 1.004 for x in c]; l = [x * 0.996 for x in c]; v = [vol] * n
    v[-5:] = [int(vol * 0.7)] * 5
    return c, h, l, v


# 7. no lookahead
c, h, l, v = vcp_series(340)
D = 315
full = T.features(c, h, l, v, D)
check("7 no lookahead: truncated series gives identical features", full == T.features(c[:D + 1], h[:D + 1], l[:D + 1], v[:D + 1], D))
check("7 no lookahead: changing later bars does not change date D", T.features(c[:D + 1] + [x * 5 for x in c[D + 1:]], h, l, v, D) == full)

c, h, l, v = vcp_series()
f = T.features(c, h, l, v, len(c) - 1)
info = {k: (round(f[k], 2) if isinstance(f[k], float) else f[k]) for k in ("score", "pct52wh", "distPivot", "ret20", "ret60", "ret126", "toMa10", "volRatio", "range15", "vcpPoints", "vcpFlags", "turnoverCr")}
check("fixture: lower-level contracting base is in the pool", not T.gates(f), f"{T.gates(f)} {info}")

# 2. purity: each gate on its own throws a pool row out
for k, val in (("pct52wh", -4.9), ("pct52wh", -25.1), ("distPivot", 0.1), ("distPivot", -12.1), ("ret20", 15.1), ("ret60", 18.1), ("toMa10", 5.1),
               ("volRatio", 1.11), ("turnoverCr", 4.9), ("ret126", -0.1), ("range15", 25.1), ("vcpPoints", 3), ("score", 3)):
    g = dict(f); g[k] = val
    check(f"2 purity: {k} = {val} is out of the pool", bool(T.gates(g)))
check("2 purity: site RS 69 is out (gate 6), RS 70 in", bool(T.gates(f, rs=69)) and not T.gates(f, rs=70))

# 5. triggered separation
ds = dates(len(c))
y = T.features(c, h, l, v, len(c) - 2)
if not T.gates(y):
    cT = c[:-1] + [y["pivot20"] * 1.02]; hT = h[:-1] + [cT[-1] * 1.004]; lT = l[:-1] + [c[-2]]
    r = T.scan_symbol(ds, cT, hT, lT, v, ds[-1])
    check("5 triggered: pool yesterday + close above yesterday's pivot -> TRIGGERED only", r and r["lane"] == "TRIGGERED", r and r["lane"])
    cd = T.card({"date": ds[-1], "rows": {"TRG": r}}, 65, {"TRG": {"rs": 99}}, {}, lambda s: None, {})
    check("5 triggered: in the strip only, not in the pool count or headline", [x["symbol"] for x in cd["triggered"]] == ["TRG"] and not cd["rows"] and cd["counts"]["poolTotal"] == 0)
    check("5 triggered: never promoted", not cd["promote"])
else:
    check("5 fixture: in the pool yesterday", False, str(T.gates(y)))


def row(lane="POOL", comp=50.0, vcp=5, turnover=50.0, low15=96.0, pivot=101.0):
    return {"lane": lane, "close": 100.0, "score": 6, "points": [True] * 6, "vcpPoints": vcp, "vcpFlags": [True] * vcp + [False] * (5 - vcp),
            "pivot20": pivot, "distPivot": -1.0, "pct52wh": -12.0, "range10": 5.0, "range15": 8.0, "range20": 9.0, "range40": 14.0,
            "contr10_20": 0.6, "contr20_40": 0.6, "atrRatio": 0.8, "higherLow": True, "volRatio": 0.7, "ret20": 3.0, "ret60": 5.0, "ret126": 20.0,
            "toMa10": 1.0, "turnoverCr": turnover, "low15": low15, "lowFloat": turnover < 10, "composite": comp}


none = lambda s: None
# 1. cap
big = {"date": "d", "rows": {f"S{k:03d}": row(comp=k) for k in range(500)}, "eligible": 2400}
big["rows"].update({f"T{k}": row("TRIGGERED") for k in range(12)})
stk = {s: {"rs": 95} for s in big["rows"]}
for b, cap, cmax in ((65, 20, 30), (50, 20, 30), (30, 10, 15)):
    cd = T.card(big, b, stk, {}, none, {})
    c_ = cd["counts"]
    check(f"1 cap: breadth {b} shows exactly {cap} of 500, header 'Top {cap} of 500', card rows ≤ {cmax}",
          len(cd["rows"]) == cap and cd["header"].startswith(f"Top {cap} of 500 in pool") and len(cd["rows"]) + len(cd["triggered"]) <= cmax
          and len(cd["triggered"]) == 5 and c_["notShown"] == 500 - cap, cd["header"])
cfg2 = copy.deepcopy(T.CFG); cfg2["CAPS"] = [[0, 999]]
check("1 cap: headline never > 20 even with misconfigured caps", len(T.card(big, 80, stk, {}, none, {}, cfg=cfg2)["rows"]) == 20)
check("ranking: VCP points, then composite", [x["symbol"] for x in T.card(big, 65, stk, {}, none, {})["rows"]][:3] == ["S499", "S498", "S497"])

# 4. counts
cd = T.card(big, 65, stk, {}, none, {})
c_ = cd["counts"]
check("4 counts: shown = min(cap, pool) = table rows; header built from the same object",
      c_["shown"] == min(c_["cap"], c_["poolTotal"]) == len(cd["rows"]) and cd["header"] == f"Top {c_['shown']} of {c_['poolTotal']} in pool · breadth 65/100 · Normal")
check("4 counts: no summed total in the counts object", not any(k.lower() == "total" for k in c_))

# 6. regime / promotion
g6 = {"date": "d", "rows": {"GOOD": row(comp=9), "LOWTURN": row(comp=8, turnover=5.0), "LOWRS": row(comp=7), "RESULTS": row(comp=6),
                            "WIDE": row(comp=5, low15=90.0), "TRG": row("TRIGGERED")}}
st6 = {s: {"rs": 95} for s in g6["rows"]}; st6["LOWRS"]["rs"] = 85
for b, cap, ban, prom in ((65, 20, None, {"GOOD"}), (50, 20, "Selective regime — top 20", set()), (30, 10, "Counter-trend regime — top 10", set())):
    cd = T.card(g6, b, st6, {}, lambda s: 10 if s == "RESULTS" else None, {})
    bok = cd["regime"]["banner"] is None if ban is None else (cd["regime"]["banner"] or "").startswith(ban)
    check(f"6 regime {b}: cap {cap}, banner, promoted = {sorted(prom) or 'none'}", cd["counts"]["cap"] == cap and bok and {x["symbol"] for x in cd["promote"]} == prom,
          str([x["symbol"] for x in cd["promote"]]))
cd = T.card(g6, 65, st6, {}, lambda s: 10 if s == "RESULTS" else None, {})
by = {x["symbol"]: x for x in cd["rows"] + cd["triggered"]}
check("6 gates: turnover 5 Cr / RS 85 / results in 10 days / risk > 6% / triggered not promoted",
      not by["LOWTURN"]["promote"] and by["LOWTURN"]["lowFloat"] and "RS < 90" in by["LOWRS"]["notPromoted"]
      and any("results" in w for w in by["RESULTS"]["notPromoted"]) and "risk > 6%" in by["WIDE"]["notPromoted"] and not by["TRG"]["promote"])
small = {"date": "d", "rows": {f"S{k:02d}": row(comp=k) for k in range(30)}}
cd = T.card(small, 65, {s: {"rs": 95} for s in small["rows"]}, {}, none, {})
check("6 promotion: only headline rows can promote (pool rows beyond the cap never do)", all(x in cd["rows"] for x in cd["promote"]) and len(cd["promote"]) <= 20)

# 7. edge cases
c, h, l, v = vcp_series(259)
check("7 edge: < 260 bars excluded silently", T.scan_symbol(dates(259), c, h, l, v, dates(259)[-1]) is None)
c, h, l, v = vcp_series(); v = [0] * len(c)
fz = T.features(c, h, l, v, len(c) - 1)
check("7 edge: all-zero volume is safe (out of the pool, no crash)", fz["volRatio"] is None and bool(T.gates(fz)))
c, h, l, v = vcp_series()
check("7 edge: no bar tonight (delisted / suspended) -> excluded", T.scan_symbol(dates(len(c)), c, h, l, v, "2099-01-01") is None)
try:
    import numpy as np
    import pandas as pd
    n = len(c); idx = pd.to_datetime(dates(n))
    P = {k: pd.DataFrame({"AAA": a, "NEW": [np.nan] * (n - 10) + a[-10:], "ETF1": a, "DEAD": a[:-5] + [np.nan] * 5}, index=idx)
         for k, a in (("C", c), ("H", h), ("L", l), ("V", v))}
    out = T.scan(P, pd.Series({"AAA": True, "NEW": True, "ETF1": False, "DEAD": True}))
    check("7 edge: panel scan keeps the company, skips new listing / ETF / delisted", list(out["rows"]) == ["AAA"], str(list(out["rows"])))
except ImportError:
    print("SKIP pandas panel test")

# 2 + 3 over tonight's output
p = os.path.join(ROOT, "data", "tightbase.json")
TBj = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
if TBj.get("version") == 4:
    pool = {s: x for s, x in TBj["rows"].items() if x["lane"] == "POOL"}
    bad = [s for s, x in pool.items() if x["pct52wh"] > -5 or x["ret60"] > 18 or x["ret20"] > 15 or x["distPivot"] > 0 or x["vcpPoints"] < 4]
    check(f"2 purity over tonight's {TBj['date']} pool ({len(pool)} rows): no row past any gate", not bad, str(bad[:5]))
    check(f"pool size sanity: {len(pool)} ≤ 150", len(pool) <= 150)
    for s in ("MOTILALOFS", "SONACOMS", "LAURUSLABS", "ACUTAAS", "SANSERA", "DIVISLAB"):
        check(f"3 named exclusion: {s} not in the pool", s not in pool, str(pool.get(s)))
    d = TBj["rows"].get("DIACABS")
    check("3 named inclusion: DIACABS in the pool", bool(d) and d["lane"] == "POOL", json.dumps(d)[:300] if d else "not in any lane")
else:
    print("SKIP tonight's checks (data/tightbase.json is not v4 yet; runs after the nightly job)")

# 8. copy, and no show-all control
src = open(os.path.join(ROOT, ".github", "workflows", "tightbase.py"), encoding="utf-8").read()
js = open(os.path.join(ROOT, "market.js"), encoding="utf-8").read()
m = re.search(r"/\* ── tight-base.*?/\* ── end tight-base ── \*/", js, re.S)
appjs = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()
m2 = re.search(r"/\* ─+ Pre-breakout VCP screen.*?// tonight's results come from the website", appjs, re.S)
check("8 copy: UI blocks found in market.js and app.js", bool(m) and bool(m2))
ui = (m.group(0) if m else "") + (m2.group(0) if m2 else "") + json.dumps({k: getattr(T, k) for k in ("NAME", "SUBTITLE", "DISCLAIMER", "TRIGGERED_LABEL")})
check("8 copy: no trader's name or handle in the new UI or module", not re.search(r"manas|arora|@\w+", src + ui, re.I))
check("1 UI: no show-all / expand control for pool rows in the card code", m is not None and not re.search(r"Show all|showAll|tbShown|<details|\"details\"|more\", `Show", m.group(0)))

print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
