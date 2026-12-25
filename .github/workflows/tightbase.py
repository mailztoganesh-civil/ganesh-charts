"""
Tight-base momentum breakout screen (Step 4 scanner card).

Strong uptrends forming tight bases near their highs. Computed nightly from the breadth job's own Yahoo EOD prices
(split/dividend-adjusted, corporate-action breaks already cut), companies only. Features for date D use bars <= D only.

  features()  per symbol, per date index        -> template score 0-6, setup, pivot20, range15, turnover, risk, vol ratio
  scan()      every company, tonight + yesterday -> data/tightbase.json (raw rows with state New / Triggered / Fell back)
  card()      site context (breadth, RS, sectors, results calendar, other scanners) -> what the card shows and what may
              be promoted to the shortlist (setups.py calls it)

All thresholds are in CFG. Do not retune them to chase alignment with any trader's past picks.
"""
import math

CFG = {
    "MIN_BARS": 260,            # sessions of history needed (fewer: excluded silently)
    "LOOKBACK": 252,            # 52-week window for high / low
    "HI_FRAC": 0.75,            # 1. close >= 0.75 x 52-week high (within 25%)
    "MA_FAST": 10, "MA_SLOW": 30,
    "SLOPE_LAG": 21,            # 3. 30-day average above its value 21 sessions ago
    "LOW_MULT": 1.5,            # 5. close >= 1.5 x 52-week low
    "EXT_MAX": 1.12,            # 6. close <= 1.12 x 10-day average
    "PIVOT_N": 20,              # pivot20 = highest high of the prior 20 sessions (today excluded)
    "RANGE_N": 15,              # range15 = (15-session high - 15-session low) / close
    "NEAR_PIVOT": 0.90,         # setup: close >= 0.90 x pivot20
    "RANGE_MAX": 18.0,          # setup: range15 <= 18%
    "SETUP_MIN_SCORE": 5,       # setup: score >= 5
    "WATCH_MIN_SCORE": 4,       # watchlist lane: score >= 4 and not a setup
    "TURN_N": 50, "TURN_MIN_CR": 1.0,   # median 50-session turnover; below Rs 1 Cr excluded
    "LOWFLOAT_CR": 10.0,        # below Rs 10 Cr: "low-float style" tag, never promoted
    "VOL_FAST": 5, "VOL_SLOW": 50,
    # regime (Step 1 breadth score) and shortlist promotion
    "PROMOTE_MIN_BREADTH": 60,  # promotion only when breadth >= 60
    "SELECTIVE_MIN_BREADTH": 40,  # 40-59: only score 6 rows shown; < 40: list greyed, study only
    "PROMOTE": {"rs": 90, "risk": 6.0, "turnover": 10.0, "earnings_days": 21},
    "TRIGGER_BUFFER": 0.001,    # shortlist trigger = pivot20 x (1 + 0.1%), stop = 15-session low (same plan rules as Step 4)
    "FLOAT_CHIP_CR": 5000,      # optional chip: free-float market cap < Rs 5,000 Cr
}
NAME = "Tight-base momentum breakout screen"
SUBTITLE = "Strong uptrends forming tight bases near their highs — inspired by public swing-trading methods."
DISCLAIMER = ("This screen looks for stocks in strong uptrends forming tight bases near their highs — a pattern family described "
              "in public swing-trading literature. It is an educational shortlist, not a recommendation to buy or sell any security, "
              "and it is not affiliated with or endorsed by any individual trader. Breakouts can fail; low-liquidity stocks can gap "
              "through stop levels. Do your own research.")


def _sma(a, n, end):
    """Simple average of a[end-n+1 .. end] (inclusive end index); None if not enough bars."""
    if end - n + 1 < 0:
        return None
    s = a[end - n + 1:end + 1]
    return sum(s) / n


def features(c, h, l, v, i, cfg=CFG):
    """Features as of bar i (uses c/h/l/v[0..i] only). Lists of floats with no gaps (the symbol's own sessions)."""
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
    score = sum(1 for p in pts if p)
    pivot = max(h[i - cfg["PIVOT_N"]:i])
    rn = cfg["RANGE_N"]
    h15, l15 = max(h[i - rn + 1:i + 1]), min(l[i - rn + 1:i + 1])
    range15 = (h15 - l15) / close * 100
    tv = sorted(c[k] * v[k] for k in range(i - cfg["TURN_N"] + 1, i + 1))
    m = len(tv)
    med = tv[m // 2] if m % 2 else (tv[m // 2 - 1] + tv[m // 2]) / 2
    vs = sum(v[i - cfg["VOL_SLOW"] + 1:i + 1]) / cfg["VOL_SLOW"]
    vf = sum(v[i - cfg["VOL_FAST"] + 1:i + 1]) / cfg["VOL_FAST"]
    setup = score >= cfg["SETUP_MIN_SCORE"] and close >= cfg["NEAR_PIVOT"] * pivot and range15 <= cfg["RANGE_MAX"]
    return {"close": close, "score": score, "points": [bool(p) for p in pts], "template": score == 6, "setup": bool(setup),
            "pivot20": pivot, "range15": range15, "low15": l15, "hi52": hi52, "lo52": lo52, "ma10": ma10, "ma30": ma30,
            "turnoverCr": med / 1e7, "risk15": (close - l15) / close * 100, "volRatio": (vf / vs) if vs > 0 else None}


def state_of(today, yday, cfg=CFG):
    """New / Triggered / Fell back / Watching, from tonight's and yesterday's features (spec definitions)."""
    if yday and yday["setup"]:
        if today["close"] > yday["pivot20"]:
            return "Triggered"
        if today["close"] < cfg["NEAR_PIVOT"] * yday["pivot20"]:
            return "Fell back"
        return "Watching" if today["setup"] else None
    return "New" if today["setup"] else None


def scan_symbol(dates, c, h, l, v, last_date, cfg=CFG):
    """One symbol's row for last_date, or None. Inputs: the symbol's own sessions (no NaNs), oldest first."""
    if not dates or dates[-1] != last_date or len(c) < cfg["MIN_BARS"]:
        return None                                        # no bar tonight / too short: excluded silently
    i = len(c) - 1
    t = features(c, h, l, v, i, cfg)
    if t is None or t["turnoverCr"] < cfg["TURN_MIN_CR"]:
        return None
    y = features(c, h, l, v, i - 1, cfg)
    st = state_of(t, y, cfg)
    if not (t["setup"] or st in ("Triggered", "Fell back") or t["score"] >= cfg["WATCH_MIN_SCORE"]):
        return None
    r2 = lambda x: None if x is None else round(x, 2)
    return {"close": r2(t["close"]), "score": t["score"], "points": t["points"], "setup": t["setup"], "template": t["template"],
            "state": st, "pivot20": r2(t["pivot20"]), "pivotY": r2(y["pivot20"]) if y else None, "low15": r2(t["low15"]),
            "range15": round(t["range15"], 1), "fromHigh": round((t["close"] / t["hi52"] - 1) * 100, 1),
            "aboveLow": round((t["close"] / t["lo52"] - 1) * 100, 1), "toMa10": round((t["close"] / t["ma10"] - 1) * 100, 1),
            "volRatio": r2(t["volRatio"]), "turnoverCr": round(t["turnoverCr"], 1), "risk15": round(t["risk15"], 1),
            "lowFloat": t["turnoverCr"] < cfg["LOWFLOAT_CR"]}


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
        dates = [d.strftime("%Y-%m-%d") for d in cs.index]
        n_eligible += 1
        try:
            r = scan_symbol(dates, cs.tolist(), hs.tolist(), ls.tolist(), vs.tolist(), last, cfg)
        except Exception as e:                              # one bad series never breaks the nightly run
            print("tightbase:", s, repr(e))
            r = None
        if r:
            rows[s] = r
    return {"date": last, "cfg": cfg, "eligible": n_eligible, "rows": rows}


def regime_of(score, cfg=CFG):
    if score >= cfg["PROMOTE_MIN_BREADTH"]:
        return {"key": "full", "label": "Full list", "banner": None, "promote": True, "watchlist": True, "grey": False}
    if score >= cfg["SELECTIVE_MIN_BREADTH"]:
        return {"key": "selective", "label": "Selective regime", "banner": "Selective regime — showing highest-quality setups only",
                "promote": False, "watchlist": False, "grey": False}
    return {"key": "counter", "label": "Counter-trend regime",
            "banner": "Counter-trend regime — tight-base breakouts are historically scarce here; list shown for study, not promotion.",
            "promote": False, "watchlist": False, "grey": True}


def card(TB, breadth_score, stocks, also_in, results_days, sector_rank, ff=None, cfg=CFG):
    """What the card shows, and which rows may be promoted to the shortlist.
    also_in: symbol -> list of other scanner / "Shortlist" names; results_days: symbol -> days to next results
    (None = none announced, "unknown" = calendar unavailable); sector_rank: industry -> (rank, of)."""
    rg = regime_of(breadth_score, cfg)
    P = cfg["PROMOTE"]
    main, watch, promote = [], [], []
    for s, r in (TB.get("rows") or {}).items():
        e = stocks.get(s) or {}
        ind = e.get("i") or ""
        rk = sector_rank.get(ind)
        row = {"symbol": s, **r, "rs": e.get("rs"), "industry": ind, "sectorRank": rk[0] if rk else None, "sectorOf": rk[1] if rk else None,
               "daysToResults": results_days(s), "alsoIn": sorted(set(also_in.get(s, []))), "ffCr": (ff or {}).get(s)}
        in_main = r["setup"] or r["state"] in ("Triggered", "Fell back")
        if in_main:
            if rg["key"] == "selective" and r["score"] != 6:
                continue
            main.append(row)
        elif r["score"] >= cfg["WATCH_MIN_SCORE"]:
            watch.append(row)
        # shortlist promotion (all gates; the regime gate first)
        why = []
        if not rg["promote"]: why.append(f"breadth < {cfg['PROMOTE_MIN_BREADTH']}")
        if not r["setup"] or r["state"] == "Fell back": why.append("not a live setup")
        if (row["rs"] or 0) < P["rs"]: why.append(f"RS < {P['rs']}")
        if r["turnoverCr"] < P["turnover"]: why.append(f"turnover < ₹{P['turnover']:g} Cr")
        trig = r["pivot20"] * (1 + cfg["TRIGGER_BUFFER"]); stop = r["low15"]
        risk = (trig - stop) / trig * 100 if trig > stop else None
        row["plan"] = {"trigger": round(trig, 2), "stop": stop, "risk": None if risk is None else round(risk, 1)}
        if risk is None or risk > P["risk"]: why.append(f"risk > {P['risk']:g}%")
        dtr = row["daysToResults"]
        if isinstance(dtr, int) and dtr <= P["earnings_days"]: why.append(f"results within {P['earnings_days']} days")
        row["promote"] = not why
        row["notPromoted"] = why
        if not why:
            promote.append(row)
    key = lambda x: (not x["setup"], -x["score"], -(x["rs"] or 0), x["range15"])
    main.sort(key=key); watch.sort(key=key)
    shown_watch = watch if rg["watchlist"] else []
    uniq = lambda a: len({x["symbol"] for x in a})
    return {"name": NAME, "subtitle": SUBTITLE, "disclaimer": DISCLAIMER, "date": TB.get("date"), "breadth": breadth_score, "regime": rg,
            "rows": main, "watchlist": shown_watch, "watchHidden": len(watch) if not rg["watchlist"] else 0,
            "counts": {"rows": len(main), "stocks": uniq(main), "watchRows": len(shown_watch), "watchStocks": uniq(shown_watch),
                       "setups": sum(1 for x in main if x["setup"]), "template": sum(1 for x in main if x["template"]),
                       "eligible": TB.get("eligible"), "promoted": len(promote)},
            "floatChip": bool(ff), "promote": promote, "cfg": cfg}
