"""
Pre-breakout tight-base screen (Step 4 scanner card), v3.

Strong uptrends still in their base, BELOW the pivot — before any breakout. Computed nightly from the breadth job's own
Yahoo EOD prices (adjusted, corporate-action breaks cut), companies only. Features for date D use bars <= D only.

Three disjoint lanes (a stock is in exactly one, or none):
  READY      headline, pre-breakout: score >= 5, pivot band -8%..+1.5%, tight, quiet, not run up, near the 10-day
  FORMING    watchlist: same but score >= 4 and pivot band -10%..+1.5%, and not READY
  TRIGGERED  READY / FORMING yesterday and closed above yesterday's pivot today — already moved, follow-through only
Anything more than 1.5% above its pivot is in no lane (unless TRIGGERED today).

  features()  per symbol, per date index    scan()  every company -> data/tightbase.json    card()  what the site shows
All thresholds are in CFG. Do not retune them to chase alignment with any trader's past picks.
"""

CFG = {
    "MIN_BARS": 260, "LOOKBACK": 252,
    "HI_FRAC": 0.75, "MA_FAST": 10, "MA_SLOW": 30, "SLOPE_LAG": 21, "LOW_MULT": 1.5, "EXT_MAX": 1.12,   # template score 0-6
    "PIVOT_N": 20, "RANGE_N": 15, "RET_N": 21, "VOL_FAST": 5, "VOL_SLOW": 50, "TURN_N": 50,
    "TURN_MIN_CR": 1.0, "LOWFLOAT_CR": 10.0,
    "READY": {"score": 5, "pivot_lo": -8.0, "pivot_hi": 1.5, "range": 20.0, "vol": 1.1, "ret20": 20.0, "ma10": 6.0},
    "FORMING": {"score": 4, "pivot_lo": -10.0, "pivot_hi": 1.5, "range": 20.0, "vol": 1.1, "ret20": 20.0, "ma10": 6.0},
    "RANK_TARGET_DIST": -2.0,          # READY rank: closest to ~2% below the pivot first (after score and RS)
    "CAPS": [[60, 30], [40, 15], [0, 10]],   # breadth >= 60: top 30 · 40-59: top 15 · < 40: top 10
    "HARD_MAX": 60,                    # the headline table can never exceed this
    "TRIGGERED_MAX": 10,
    "PROMOTE_MIN_BREADTH": 60,
    "PROMOTE": {"rs": 90, "risk": 6.0, "turnover": 10.0, "earnings_days": 21},
    "TRIGGER_BUFFER": 0.001,           # shortlist plan: trigger = pivot20 x (1 + 0.1%), stop = 15-session low
    "FLOAT_CHIP_CR": 5000,
}
NAME = "Pre-breakout tight-base screen"
SUBTITLE = "Strong uptrends still in their base, below the pivot — before any breakout. Inspired by public swing-trading methods."
DISCLAIMER = ("This screen looks for stocks in strong uptrends still forming tight bases below their pivot — before any breakout — "
              "a pattern family described in public swing-trading literature. Most such stocks will not break out soon, or at all; "
              "a listing here is not a signal to buy. It is an educational watchlist, not a recommendation, and is not affiliated "
              "with or endorsed by any individual trader. Breakouts can fail; low-liquidity stocks can gap through stop levels. "
              "Do your own research.")
TRIGGERED_LABEL = "Triggered today — already moved, shown for follow-through grading only."


def _sma(a, n, end):
    if end - n + 1 < 0:
        return None
    return sum(a[end - n + 1:end + 1]) / n


def features(c, h, l, v, i, cfg=CFG):
    """Features as of bar i, from c/h/l/v[0..i] only (the symbol's own sessions, no gaps)."""
    if i + 1 < cfg["MIN_BARS"]:
        return None
    close = c[i]
    if not close or close <= 0:
        return None
    lb = cfg["LOOKBACK"]
    hi52, lo52 = max(h[i - lb + 1:i + 1]), min(l[i - lb + 1:i + 1])
    ma10, ma30 = _sma(c, cfg["MA_FAST"], i), _sma(c, cfg["MA_SLOW"], i)
    ma30_then = _sma(c, cfg["MA_SLOW"], i - cfg["SLOPE_LAG"])
    pts = [close >= cfg["HI_FRAC"] * hi52, close > ma30, ma30_then is not None and ma30 > ma30_then, ma10 > ma30,
           close >= cfg["LOW_MULT"] * lo52, close <= cfg["EXT_MAX"] * ma10]
    pivot = max(h[i - cfg["PIVOT_N"]:i])
    rn = cfg["RANGE_N"]
    h15, l15 = max(h[i - rn + 1:i + 1]), min(l[i - rn + 1:i + 1])
    tv = sorted(c[k] * v[k] for k in range(i - cfg["TURN_N"] + 1, i + 1))
    m = len(tv)
    med = tv[m // 2] if m % 2 else (tv[m // 2 - 1] + tv[m // 2]) / 2
    vs = sum(v[i - cfg["VOL_SLOW"] + 1:i + 1]) / cfg["VOL_SLOW"]
    vf = sum(v[i - cfg["VOL_FAST"] + 1:i + 1]) / cfg["VOL_FAST"]
    return {"close": close, "score": sum(1 for p in pts if p), "points": [bool(p) for p in pts], "pivot20": pivot,
            "distPivot": (close / pivot - 1) * 100, "range15": (h15 - l15) / close * 100, "low15": l15,
            "volRatio": (vf / vs) if vs > 0 else None, "ret20": (close / c[i - cfg["RET_N"]] - 1) * 100,
            "toMa10": (close / ma10 - 1) * 100, "turnoverCr": med / 1e7, "risk15": (close - l15) / close * 100,
            "fromHigh": (close / hi52 - 1) * 100, "aboveLow": (close / lo52 - 1) * 100}


def _passes(f, rule, cfg):
    return (f["score"] >= rule["score"] and rule["pivot_lo"] <= f["distPivot"] <= rule["pivot_hi"] and f["range15"] <= rule["range"]
            and f["volRatio"] is not None and f["volRatio"] <= rule["vol"] and f["ret20"] <= rule["ret20"] and f["toMa10"] <= rule["ma10"]
            and f["turnoverCr"] >= cfg["TURN_MIN_CR"])


def lane_of(f, cfg=CFG):
    """READY / FORMING / None for one day's features (TRIGGERED needs yesterday too: see lanes())."""
    if f is None:
        return None
    if _passes(f, cfg["READY"], cfg):
        return "READY"
    if _passes(f, cfg["FORMING"], cfg):
        return "FORMING"
    return None


def lanes(today, yday, cfg=CFG):
    """The one lane for tonight. TRIGGERED wins: READY/FORMING yesterday and close above yesterday's pivot20."""
    ly = lane_of(yday, cfg)
    if ly and today["close"] > yday["pivot20"] and today["turnoverCr"] >= cfg["TURN_MIN_CR"]:
        return "TRIGGERED", ly
    return lane_of(today, cfg), ly


def scan_symbol(dates, c, h, l, v, last_date, cfg=CFG):
    if not dates or dates[-1] != last_date or len(c) < cfg["MIN_BARS"]:
        return None                                        # no bar tonight / too short: excluded silently
    i = len(c) - 1
    t = features(c, h, l, v, i, cfg)
    if t is None:
        return None
    y = features(c, h, l, v, i - 1, cfg)
    ln, ly = lanes(t, y, cfg)
    if not ln:
        return None
    r1 = lambda x: None if x is None else round(x, 1)
    r2 = lambda x: None if x is None else round(x, 2)
    out = {"lane": ln, "laneY": ly, "close": r2(t["close"]), "score": t["score"], "points": t["points"], "pivot20": r2(t["pivot20"]),
           "distPivot": r1(t["distPivot"]), "range15": r1(t["range15"]), "volRatio": r2(t["volRatio"]), "ret20": r1(t["ret20"]),
           "toMa10": r1(t["toMa10"]), "turnoverCr": r1(t["turnoverCr"]), "risk15": r1(t["risk15"]), "low15": r2(t["low15"]),
           "fromHigh": r1(t["fromHigh"]), "aboveLow": r1(t["aboveLow"]), "lowFloat": t["turnoverCr"] < cfg["LOWFLOAT_CR"]}
    if ln == "TRIGGERED":
        out["pivotY"] = r2(y["pivot20"]); out["overPivotY"] = r1((t["close"] / y["pivot20"] - 1) * 100)
    return out


def scan(P, comp, cfg=CFG):
    """Every company in the breadth job's price panel P (DataFrames C/H/L/V, dates x symbols)."""
    C, H, L, V = P["C"], P["H"], P["L"], P["V"]
    last = C.index[-1].strftime("%Y-%m-%d")
    rows, n_eligible = {}, 0
    for s in C.columns:
        if not bool(comp.get(s, False)):
            continue
        ok = C[s].notna() & H[s].notna() & L[s].notna()
        if int(ok.sum()) < cfg["MIN_BARS"]:
            continue
        cs, hs, ls = C[s][ok], H[s][ok], L[s][ok]
        vs = V[s][ok].fillna(0).clip(lower=0)
        n_eligible += 1
        try:
            r = scan_symbol([d.strftime("%Y-%m-%d") for d in cs.index], cs.tolist(), hs.tolist(), ls.tolist(), vs.tolist(), last, cfg)
        except Exception as e:                              # one bad series never breaks the nightly run
            print("tightbase:", s, repr(e))
            r = None
        if r:
            rows[s] = r
    return {"version": 3, "date": last, "eligible": n_eligible, "rows": rows}


def cap_for(breadth, cfg=CFG):
    for lo, n in cfg["CAPS"]:
        if breadth >= lo:
            return min(n, cfg["HARD_MAX"])
    return min(cfg["CAPS"][-1][1], cfg["HARD_MAX"])


def regime_of(breadth, cfg=CFG):
    if breadth >= cfg["PROMOTE_MIN_BREADTH"]:
        return {"key": "full", "label": "Normal regime", "banner": None, "promote": True, "forming": True, "grey": False}
    if breadth >= 40:
        return {"key": "selective", "label": "Selective regime", "banner": "Selective regime — top pre-breakout setups only.",
                "promote": False, "forming": False, "grey": False}
    return {"key": "counter", "label": "Counter-trend regime", "banner": "Counter-trend regime — pre-breakout list shown for study, not promotion.",
            "promote": False, "forming": False, "grey": True}


def card(TB, breadth, stocks, also_in, results_days, sector_rank, ff=None, cfg=CFG):
    """One object per lane; the header, banner, methodology text and tables all read their counts from here."""
    rg = regime_of(breadth, cfg)
    P = cfg["PROMOTE"]
    lanes_ = {"READY": [], "FORMING": [], "TRIGGERED": []}
    for s, r in (TB.get("rows") or {}).items():
        if r.get("lane") not in lanes_:
            continue
        e = stocks.get(s) or {}
        ind = e.get("i") or ""
        rk = sector_rank.get(ind)
        row = {"symbol": s, **r, "rs": e.get("rs"), "industry": ind, "sectorRank": rk[0] if rk else None, "sectorOf": rk[1] if rk else None,
               "daysToResults": results_days(s), "alsoIn": sorted(set(also_in.get(s, []))), "ffCr": (ff or {}).get(s)}
        trig = r["pivot20"] * (1 + cfg["TRIGGER_BUFFER"]); stop = r["low15"]
        risk = (trig - stop) / trig * 100 if trig > stop else None
        row["plan"] = {"trigger": round(trig, 2), "stop": stop, "risk": None if risk is None else round(risk, 1)}
        why = []
        if r["lane"] != "READY": why.append(f"{r['lane'].lower()} rows never promote")
        if not rg["promote"]: why.append(f"breadth < {cfg['PROMOTE_MIN_BREADTH']}")
        if (row["rs"] or 0) < P["rs"]: why.append(f"RS < {P['rs']}")
        if r["turnoverCr"] < P["turnover"]: why.append(f"turnover < ₹{P['turnover']:g} Cr")
        if risk is None or risk > P["risk"]: why.append(f"risk > {P['risk']:g}%")
        dtr = row["daysToResults"]
        if isinstance(dtr, int) and dtr <= P["earnings_days"]: why.append(f"results within {P['earnings_days']} days")
        row["promote"], row["notPromoted"] = not why, why
        lanes_[r["lane"]].append(row)
    rs = lambda x: -(x["rs"] or 0)
    lanes_["READY"].sort(key=lambda x: (-x["score"], rs(x), abs(x["distPivot"] - cfg["RANK_TARGET_DIST"]), x["range15"], x["volRatio"]))
    lanes_["FORMING"].sort(key=lambda x: (-x["score"], rs(x), abs(x["distPivot"] - cfg["RANK_TARGET_DIST"]), x["range15"], x["volRatio"]))
    lanes_["TRIGGERED"].sort(key=lambda x: (-x["score"], rs(x), x.get("overPivotY") or 0))
    cap = cap_for(breadth, cfg)
    ready_shown = lanes_["READY"][:cap]
    for k, x in enumerate(lanes_["READY"]):
        x["rank"] = k + 1
    assert len(ready_shown) <= cfg["HARD_MAX"], "headline cap broken"
    trig_shown = lanes_["TRIGGERED"][:cfg["TRIGGERED_MAX"]]
    form_shown = lanes_["FORMING"] if rg["forming"] else []
    n = {k: len(v) for k, v in lanes_.items()}
    promote = [x for x in lanes_["READY"] if x["promote"]]
    counts = {"ready": n["READY"], "readyShown": len(ready_shown), "readyStocks": len({x["symbol"] for x in ready_shown}),
              "forming": n["FORMING"], "formingShown": len(form_shown), "triggered": n["TRIGGERED"], "triggeredShown": len(trig_shown),
              "cap": cap, "eligible": TB.get("eligible"), "promoted": len(promote)}
    header = (f"Top {counts['readyShown']} of {counts['ready']} ready · {counts['forming']} forming (watchlist) · breadth {breadth}/100")
    return {"name": NAME, "subtitle": SUBTITLE, "disclaimer": DISCLAIMER, "triggeredLabel": TRIGGERED_LABEL, "date": TB.get("date"),
            "breadth": breadth, "regime": rg, "header": header, "counts": counts,
            "ready": ready_shown, "forming": form_shown, "triggered": trig_shown, "promote": promote, "cfg": cfg}
