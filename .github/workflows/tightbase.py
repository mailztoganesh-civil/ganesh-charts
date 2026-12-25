"""
Pre-breakout VCP screen (lower-level bases), v4 STRICT.

Uptrends still in a contracting base, 5-25% below their 52-week highs, below the pivot — before any breakout. One pool
(8 hard gates incl. VCP points >= 4), a ranked headline capped at 20 (10 below breadth 40), the rest of the pool as a
count only, and a separate TRIGGERED strip of at most 5. Computed nightly from the breadth job's own Yahoo EOD prices
(adjusted, corporate-action breaks cut), companies only. Features for date D use bars <= D only.

  features()  per symbol, per date index     scan()  every company -> data/tightbase.json     card()  what the site shows
All thresholds are in CFG. Do not retune them to chase alignment with any trader's past picks.
"""

CFG = {
    "MIN_BARS": 260, "LOOKBACK": 252,
    "HI_FRAC": 0.75, "MA_FAST": 10, "MA_SLOW": 30, "SLOPE_LAG": 21, "LOW_MULT": 1.5, "EXT_MAX": 1.12,   # template score 0-6
    "PIVOT_N": 20, "VOL_FAST": 5, "VOL_SLOW": 50, "TURN_N": 50, "ATR_FAST": 5, "ATR_SLOW": 20, "HL_N": 10,
    "LOWFLOAT_CR": 10.0,
    # VCP points (0-5), one each (the 5th is a higher low: last 10 sessions' low above the 10 before)
    "VCP": {"contr10_20": 0.85, "contr20_40": 0.90, "atr_ratio": 1.05, "range15": 18.0},
    # the pool: 8 hard gates
    "POOL": {"score": 4, "pct52wh_lo": -25.0, "pct52wh_hi": -5.0, "pivot_lo": -12.0, "pivot_hi": 0.0, "ret20": 15.0, "ret60": 18.0,
             "ma10": 5.0, "vol": 1.1, "turnover": 5.0, "ret126": 0.0, "rs": 70, "range15": 25.0, "vcp": 4},
    "CAPS": [[40, 20], [0, 10]],       # breadth >= 40: top 20 · < 40: top 10
    "HARD_MAX": 20,                    # headline never more than this
    "TRIGGERED_MAX": 5,
    "CARD_MAX": 30, "CARD_MAX_WEAK": 15,   # headline + triggered, every section of the card
    "PROMOTE_MIN_BREADTH": 60,
    "PROMOTE": {"rs": 90, "risk": 6.0, "turnover": 10.0, "earnings_days": 21},
    "TRIGGER_BUFFER": 0.001,           # shortlist plan: trigger = pivot20 x (1 + 0.1%), stop = 15-session low
    "RS_SHIFT_FLAG_PCT": 20,           # flag if the RS >= 70 gate changes the pool by more than this
}
NAME = "Pre-breakout VCP screen (lower-level bases)"
SUBTITLE = "Uptrends still in a contracting base, 5–25% below their highs — before any breakout. Inspired by public swing-trading methods."
DISCLAIMER = ("This screen looks for stocks in uptrends still forming contracting bases 5–25% below their 52-week highs — before any "
              "breakout — a pattern family described in public swing-trading literature. Only the top-ranked names are shown. Most "
              "such stocks will not break out soon, or at all; a listing here is not a signal to buy. It is an educational watchlist, "
              "not a recommendation, and is not affiliated with or endorsed by any individual trader. Breakouts can fail; "
              "low-liquidity stocks can gap through stop levels. Do your own research.")
TRIGGERED_LABEL = "Triggered today — already moved, grading only"
RANK_NOTE = "the composite uses the 126-session return term (not the site RS)"


def _sma(a, n, end):
    if end - n + 1 < 0:
        return None
    return sum(a[end - n + 1:end + 1]) / n


def _rng(h, l, i, n):
    return max(h[i - n + 1:i + 1]) - min(l[i - n + 1:i + 1])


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
    r10, r15, r20, r40 = (_rng(h, l, i, n) / close * 100 for n in (10, 15, 20, 40))
    tr = lambda k: max(h[k] - l[k], abs(h[k] - c[k - 1]), abs(l[k] - c[k - 1]))
    atr5 = sum(tr(k) for k in range(i - cfg["ATR_FAST"] + 1, i + 1)) / cfg["ATR_FAST"]
    atr20 = sum(tr(k) for k in range(i - cfg["ATR_SLOW"] + 1, i + 1)) / cfg["ATR_SLOW"]
    n = cfg["HL_N"]
    higher_low = min(l[i - n + 1:i + 1]) > min(l[i - 2 * n + 1:i - n + 1])
    tv = sorted(c[k] * v[k] for k in range(i - cfg["TURN_N"] + 1, i + 1))
    m = len(tv)
    med = tv[m // 2] if m % 2 else (tv[m // 2 - 1] + tv[m // 2]) / 2
    vs = sum(v[i - cfg["VOL_SLOW"] + 1:i + 1]) / cfg["VOL_SLOW"]
    vf = sum(v[i - cfg["VOL_FAST"] + 1:i + 1]) / cfg["VOL_FAST"]
    f = {"close": close, "score": sum(1 for p in pts if p), "points": [bool(p) for p in pts], "pivot20": pivot,
         "distPivot": (close / pivot - 1) * 100, "pct52wh": (close / hi52 - 1) * 100, "range10": r10, "range15": r15, "range20": r20, "range40": r40,
         "contr10_20": r10 / r20 if r20 > 0 else None, "contr20_40": r20 / r40 if r40 > 0 else None,
         "atrRatio": atr5 / atr20 if atr20 > 0 else None, "higherLow": bool(higher_low),
         "volRatio": (vf / vs) if vs > 0 else None, "ret20": (close / c[i - 20] - 1) * 100, "ret60": (close / c[i - 60] - 1) * 100,
         "ret126": (close / c[i - 126] - 1) * 100, "toMa10": (close / ma10 - 1) * 100, "turnoverCr": med / 1e7,
         "low15": min(l[i - 14:i + 1])}
    V = cfg["VCP"]
    vp = [f["contr10_20"] is not None and f["contr10_20"] <= V["contr10_20"], f["contr20_40"] is not None and f["contr20_40"] <= V["contr20_40"],
          f["atrRatio"] is not None and f["atrRatio"] <= V["atr_ratio"], r15 <= V["range15"], higher_low]
    f["vcpPoints"], f["vcpFlags"] = sum(1 for x in vp if x), [bool(x) for x in vp]
    return f


def gates(f, cfg=CFG, rs=None):
    """The 8 pool gates; returns the gates failed (empty = in the pool). rs=None skips the RS part of gate 6."""
    P, bad = cfg["POOL"], []
    if f is None:
        return ["no data"]
    if f["score"] < P["score"]: bad.append("1 score")
    if not (P["pct52wh_lo"] <= f["pct52wh"] <= P["pct52wh_hi"]): bad.append("2 52w-high band")
    if not (P["pivot_lo"] <= f["distPivot"] <= P["pivot_hi"]): bad.append("3 pivot band")
    if f["ret20"] > P["ret20"] or f["ret60"] > P["ret60"]: bad.append("4 run caps")
    if f["toMa10"] > P["ma10"] or f["volRatio"] is None or f["volRatio"] > P["vol"]: bad.append("5 10-day / volume")
    if f["turnoverCr"] < P["turnover"] or f["ret126"] < P["ret126"] or (rs is not None and rs < P["rs"]): bad.append("6 liquidity / trend / RS")
    if f["range15"] > P["range15"]: bad.append("7 range15")
    if f["vcpPoints"] < P["vcp"]: bad.append("8 VCP points")
    return bad


def composite(f, cfg=CFG):
    return (f["vcpPoints"] * 10 + f["score"] * 3 + (0.85 - f["contr10_20"]) * 20 + (0.90 - f["contr20_40"]) * 15 + (1.05 - f["atrRatio"]) * 10
            + (1.1 - f["volRatio"]) * 8 - abs(f["pct52wh"] + 13) * 0.5 - abs(f["distPivot"] + 6) * 0.8
            + min(max(f["ret126"], 0), 60) * 0.15 - max(f["ret60"], 0) * 0.2)


def scan_symbol(dates, c, h, l, v, last_date, cfg=CFG):
    if not dates or dates[-1] != last_date or len(c) < cfg["MIN_BARS"]:
        return None                                        # no bar tonight / too short: excluded silently
    i = len(c) - 1
    t = features(c, h, l, v, i, cfg)
    if t is None:
        return None
    y = features(c, h, l, v, i - 1, cfg)
    if y is not None and not gates(y, cfg) and t["close"] > y["pivot20"]:
        lane = "TRIGGERED"                                 # in the pool yesterday, closed above yesterday's pivot: already moved
    elif not gates(t, cfg):
        lane = "POOL"
    else:
        return None
    r1 = lambda x: None if x is None else round(x, 1)
    r2 = lambda x: None if x is None else round(x, 2)
    out = {"lane": lane, "close": r2(t["close"]), "score": t["score"], "points": t["points"], "vcpPoints": t["vcpPoints"], "vcpFlags": t["vcpFlags"],
           "pivot20": r2(t["pivot20"]), "distPivot": r1(t["distPivot"]), "pct52wh": r1(t["pct52wh"]), "range10": r1(t["range10"]),
           "range15": r1(t["range15"]), "range20": r1(t["range20"]), "range40": r1(t["range40"]), "contr10_20": r2(t["contr10_20"]),
           "contr20_40": r2(t["contr20_40"]), "atrRatio": r2(t["atrRatio"]), "higherLow": t["higherLow"], "volRatio": r2(t["volRatio"]),
           "ret20": r1(t["ret20"]), "ret60": r1(t["ret60"]), "ret126": r1(t["ret126"]), "toMa10": r1(t["toMa10"]),
           "turnoverCr": r1(t["turnoverCr"]), "low15": r2(t["low15"]), "lowFloat": t["turnoverCr"] < cfg["LOWFLOAT_CR"]}
    if lane == "POOL":
        out["composite"] = round(composite(t, cfg), 2)
    else:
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
    return {"version": 4, "date": last, "eligible": n_eligible, "rows": rows}


def cap_for(breadth, cfg=CFG):
    for lo, n in cfg["CAPS"]:
        if breadth >= lo:
            return min(n, cfg["HARD_MAX"])
    return min(cfg["CAPS"][-1][1], cfg["HARD_MAX"])


def regime_of(breadth, cfg=CFG):
    if breadth >= cfg["PROMOTE_MIN_BREADTH"]:
        return {"key": "full", "label": "Normal", "banner": None, "promote": True, "grey": False}
    if breadth >= 40:
        return {"key": "selective", "label": "Selective", "banner": "Selective regime — top 20 pre-breakout bases only.", "promote": False, "grey": False}
    return {"key": "counter", "label": "Counter-trend", "banner": "Counter-trend regime — top 10 shown for study, not promotion.", "promote": False, "grey": True}


def card(TB, breadth, stocks, also_in, results_days, sector_rank, cfg=CFG):
    """One object per quantity; the header, banner, methodology text and tables all read from it."""
    rg = regime_of(breadth, cfg)
    P = cfg["PROMOTE"]
    pool, trig, pool_pre_rs = [], [], 0
    for s, r in (TB.get("rows") or {}).items():
        e = stocks.get(s) or {}
        if r.get("lane") == "POOL":
            pool_pre_rs += 1
            if e.get("rs") is not None and e["rs"] < cfg["POOL"]["rs"]:
                continue                                    # gate 6: RS >= 70 when the stock has a site RS rating
        elif r.get("lane") != "TRIGGERED":
            continue
        ind = e.get("i") or ""
        rk = sector_rank.get(ind)
        row = {"symbol": s, **r, "rs": e.get("rs"), "industry": ind, "sectorRank": rk[0] if rk else None, "sectorOf": rk[1] if rk else None,
               "daysToResults": results_days(s), "alsoIn": sorted(set(also_in.get(s, [])))}
        (pool if r["lane"] == "POOL" else trig).append(row)
    pool.sort(key=lambda x: (-x["vcpPoints"], -x["composite"]))
    trig.sort(key=lambda x: (-x["vcpPoints"], -x["score"], -(x["rs"] or 0)))
    cap = cap_for(breadth, cfg)
    shown = pool[:cap]
    for k, x in enumerate(shown):
        x["rank"] = k + 1
    trig_shown = trig[:cfg["TRIGGERED_MAX"]]
    for x in shown + trig_shown:
        pl_t = x["pivot20"] * (1 + cfg["TRIGGER_BUFFER"]); stop = x["low15"]
        risk = (pl_t - stop) / pl_t * 100 if pl_t > stop else None
        x["plan"] = {"trigger": round(pl_t, 2), "stop": stop, "risk": None if risk is None else round(risk, 1)}
        why = []
        if x["lane"] != "POOL": why.append("triggered rows never promote")
        if not rg["promote"]: why.append(f"breadth < {cfg['PROMOTE_MIN_BREADTH']}")
        if (x["rs"] or 0) < P["rs"]: why.append(f"RS < {P['rs']}")
        if x["turnoverCr"] < P["turnover"]: why.append(f"turnover < ₹{P['turnover']:g} Cr")
        if risk is None or risk > P["risk"]: why.append(f"risk > {P['risk']:g}%")
        dtr = x["daysToResults"]
        if isinstance(dtr, int) and dtr <= P["earnings_days"]: why.append(f"results within {P['earnings_days']} days")
        x["promote"], x["notPromoted"] = not why, why
    promote = [x for x in shown if x["promote"]]
    counts = {"poolTotal": len(pool), "shown": len(shown), "notShown": len(pool) - len(shown), "cap": cap,
              "triggeredTotal": len(trig), "triggeredShown": len(trig_shown), "eligible": TB.get("eligible"), "promoted": len(promote),
              "poolBeforeRs": pool_pre_rs}
    counts["rsShiftPct"] = round((pool_pre_rs - len(pool)) / pool_pre_rs * 100, 1) if pool_pre_rs else 0.0
    card_max = cfg["CARD_MAX"] if breadth >= 40 else cfg["CARD_MAX_WEAK"]
    # the guarantees, checked every night (a failure stops the Step 4 build; yesterday's page stays live)
    assert counts["shown"] == min(cap, counts["poolTotal"]) and counts["shown"] <= cfg["HARD_MAX"], "headline cap broken"
    assert counts["triggeredShown"] <= cfg["TRIGGERED_MAX"] and counts["shown"] + counts["triggeredShown"] <= card_max, "card row cap broken"
    header = f"Top {counts['shown']} of {counts['poolTotal']} in pool · breadth {breadth}/100 · {rg['label']}"
    return {"name": NAME, "subtitle": SUBTITLE, "disclaimer": DISCLAIMER, "triggeredLabel": TRIGGERED_LABEL, "rankNote": RANK_NOTE,
            "date": TB.get("date"), "breadth": breadth, "regime": rg, "header": header, "counts": counts, "cardMax": card_max,
            "rows": shown, "triggered": trig_shown, "promote": promote, "cfg": cfg}
