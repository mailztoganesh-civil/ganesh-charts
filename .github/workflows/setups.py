"""
Step 4 engine: turns tonight's raw scanner results (data/scans.json) into tradeable, honest setups.

  1. Tradability gate (all scanners): companies only, 20-day turnover, price, surveillance / trade-to-trade /
     circuit flags, and enough history for each scanner's own lookbacks.
  2. Honest plan per row: trigger (pivot + buffer), the scanner's STRUCTURAL stop, risk %, risk / ADR,
     distance to trigger; caps (risk and risk / ADR) -> rows above the caps go to "study only".
     Watching (close below the trigger) vs triggered (closed at or above it) vs extended (too far past it).
     Expiry: a setup is valid for N sessions from the night it first appeared (data/setup_history/).
  3. Regime gating and merging: the Step 1 regime (Weak / Mixed / Strong) sets the RS, risk and turnover bars;
     one row per stock with confluence badges, the tightest valid structural stop, and a composite rank.

Writes data/setups.json (what the site shows) and data/setup_history/<date>.json (what the grading uses).
All thresholds are in CFG below.
"""
import glob
import json
import math
import os
import sys
from datetime import datetime, timedelta, timezone

ROOT = os.environ.get("GITHUB_WORKSPACE") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA = os.path.join(ROOT, "data")

# ───────────────────────────── settings (tune here) ─────────────────────────────
CFG = {
    # tradability gate
    "MIN_TURNOVER_CR": 5.0,            # 20-day average daily turnover, Rs crore
    "MIN_PRICE": 50.0,                 # last close, Rs
    "EXCLUDE_FLAGS": ["ASM", "GSM", "T2T", "LOCK?"],
    # history each scanner's lookbacks need (sessions)
    "MIN_HISTORY": {"ep": 130, "bottom": 252, "kell": 200, "qulla": 120, "tight": 200, "vcp": 252, "manas": 200, "start": 100,
                    "startlive": 100, "flag": 60, "base": 200, "india": 252, "undercut": 120, "smc": 120, "rvol": 60, "canslim": 252},
    # plan
    "TRIGGER_BUFFER": 0.001,           # trigger = pivot x (1 + 0.1%) for pivot-based scanners
    "CONFIRM": "close",                # a setup counts as triggered when a session CLOSES at or above the trigger
    "MAX_RISK_PCT": 8.0,               # risk = (trigger - stop) / trigger
    "MAX_RISK_ADR": 1.0,               # risk <= 1.0 x ADR %
    "MAX_EXT_PCT": 3.0,                # triggered rows further past the trigger than min(3%, 0.5 x ADR) are "extended"
    "MAX_EXT_ADR": 0.5,
    "VALID_SESSIONS": 5,               # a setup is valid this many sessions from the night it first appeared
    "VALID_SESSIONS_BY_SCANNER": {"startlive": 3},
    "EVENT_DAYS": 7,                   # flag results / ex-dates within this many calendar days (~5 sessions)
    # regime gating (Step 1 breadth score); the 40 / 60 bands are NOT yet validated (see data/validation.json)
    "REGIME": {
        "Weak":   {"rs": 90, "risk": 6.0, "turnover": 10.0, "max": 20, "countertrend": "separate"},
        "Mixed":  {"rs": 80, "risk": 8.0, "turnover": 5.0, "max": 30, "countertrend": "label"},
        "Strong": {"rs": 70, "risk": 8.0, "turnover": 5.0, "max": 40, "countertrend": "label"},
    },
    "COUNTERTREND": ["bottom", "kell", "smc", "undercut"],
    # composite rank weights (sum 100)
    "RANK": {"rs": 25, "risk_adr": 20, "proximity": 15, "liquidity": 15, "confluence": 15, "sector": 10},
    "SECTOR_MIN_COMPANIES": 8,
}
NAMES = {"ep": "Episodic pivot", "bottom": "Bottom finder", "kell": "First base after the turn", "qulla": "Qullamaggie-style base",
         "tight": "Tight near highs", "vcp": "VCP-style contraction", "manas": "Manas momentum", "start": "Strong-start watch",
         "startlive": "Strong-start entries (3d)", "flag": "Flag", "base": "Cup / flat base", "india": "India momentum",
         "undercut": "Undercut & rally", "smc": "CHoCH + gap", "rvol": "Purple dot (RVOL)", "canslim": "CAN SLIM-style"}


def load(p, default=None):
    try:
        return json.load(open(os.path.join(DATA, p), encoding="utf-8"))
    except Exception:
        return default


def plan_of(m, r):
    """(trigger, stop, stop_source) from a scanner row, using each scanner's own structural stop."""
    b = 1 + CFG["TRIGGER_BUFFER"]
    if m in ("base", "canslim"):
        return (r["pivot"] * b if r.get("pivot") else None), r.get("stop"), r.get("stopType") or "Base low"
    if m == "vcp":
        return (r["pivot"] * b if r.get("pivot") else None), r.get("sl"), "Last contraction low"
    if m == "rvol":
        return (r["level"] * b if r.get("level") else None), r.get("sl"), "Purple-dot day low"
    if m == "india":
        return (r["entry"] * b if r.get("entry") else None), r.get("sl"), "Inside-bar / 5-day low"
    if m in ("smc", "undercut"):
        return r.get("entry"), r.get("sl"), {"smc": "Higher-low (swing) low", "undercut": "Undercut low"}[m]
    src = {"ep": "EP-day low" if not r.get("depBase") else "DEP rest low", "bottom": "Base / climax low", "kell": "Base low / 21 EMA",
           "qulla": "Entry-day low", "tight": "Tight-area low", "manas": r.get("stopType") or "Day low", "start": "Day low",
           "startlive": "Entry-day low", "flag": r.get("stopType") or "Flag low"}.get(m, "Stop")
    return r.get("trigger"), r.get("sl"), src


def main():
    SC, ST, B, U = load("scans.json"), load("stocks.json"), load("breadth.json"), load("universe.json", {})
    if not SC or not ST or not B:
        print("setups: missing inputs, skipped"); return
    S, nonco = ST["s"], ST.get("nonCompany") or {}
    date = SC.get("dataDate")
    rows_b = [r for r in B["rows"] if r.get("h1m") is not None]
    t = rows_b[0]
    p50 = t["a50"] / max(1, t["a50"] + t["b50"]) * 100
    score = round(0.5 * p50 + 0.5 * t["h1m"] / max(1, t["h1m"] + t["l1m"]) * 100)
    regime = "Strong" if score >= 60 else "Weak" if score <= 40 else "Mixed"
    RG = CFG["REGIME"][regime]
    # sector leadership percentile: share at a fresh 3-month high, industries with SECTOR_MIN_COMPANIES+
    by = {}
    for s, e in S.items():
        if e.get("i"):
            by.setdefault(e["i"], []).append(e)
    lead = {i: sum(1 for e in a if (e.get("hb") or 0) & 14) / len(a) for i, a in by.items() if len(a) >= CFG["SECTOR_MIN_COMPANIES"]}
    order = sorted(lead, key=lambda i: lead[i])
    sect_pct = {i: (k + 1) / len(order) for k, i in enumerate(order)}
    # expiry: when did each (scanner, symbol) first appear in the current unbroken run of nights?
    hist_files = sorted(glob.glob(os.path.join(DATA, "setup_history", "*.json")))
    prev = [load(os.path.relpath(f, DATA), {}) for f in hist_files if os.path.basename(f)[:10] < date][-12:]
    first_seen = {}
    for snap in prev:                                              # oldest -> newest
        keys = {(x["scanner"], x["symbol"]) for x in snap.get("rows", [])}
        for k in list(first_seen):
            if k not in keys:
                del first_seen[k]                                  # broken run: forget
        for k in keys:
            first_seen.setdefault(k, snap.get("date"))
    prev_dates = [p.get("date") for p in prev]
    events = U.get("events")
    ev_ok = bool(U.get("sources", {}).get("event_calendar", "").startswith("ok") or U.get("sources", {}).get("corporate_actions", "").startswith("ok"))
    d0 = datetime.strptime(date, "%Y-%m-%d").date()

    def events_for(sym):
        if not ev_ok:
            return None
        out = []
        for e in (events or {}).get(sym, []):
            for fmt in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d"):
                try:
                    dd = datetime.strptime(e["date"], fmt).date(); break
                except Exception:
                    dd = None
            if dd and d0 < dd <= d0 + timedelta(days=CFG["EVENT_DAYS"]):
                out.append(f"{dd.strftime('%-d %b')}: {e['what']}")
        return out

    per, all_rows, gated_rows = {}, [], []
    for m, block in SC["modes"].items():
        res = block.get("results") or []
        st = {"rows": len(res), "removed": {}, "afterGate": 0, "watching": 0, "triggered": 0, "extended": 0, "study": 0, "stale": 0, "noTrigger": 0}
        for r in res:
            sym = r["symbol"]
            all_rows.append((m, sym))
            e = S.get(sym)
            why = None
            if e is None:
                why = {"etf": "ETF", "fund": "Index fund", "reit": "REIT / InvIT", "other": "Not in NSE equity list"}.get(nonco.get(sym), "No recent trade / not a company")
            elif (e.get("t") or 0) < CFG["MIN_TURNOVER_CR"]:
                why = f"Turnover < ₹{CFG['MIN_TURNOVER_CR']:g} Cr"
            elif e["c"] < CFG["MIN_PRICE"]:
                why = f"Price < ₹{CFG['MIN_PRICE']:g}"
            elif any(f in CFG["EXCLUDE_FLAGS"] for f in e.get("fl", [])):
                why = "Surveillance / T2T / circuit"
            elif (e.get("h") or 0) < CFG["MIN_HISTORY"].get(m, 120):
                why = "Not enough history"
            if why:
                st["removed"][why] = st["removed"].get(why, 0) + 1
                continue
            st["afterGate"] += 1
            trig, stop, src = plan_of(m, r)
            close, adr = e["c"], e.get("adr") or None
            row = {"scanner": m, "symbol": sym, "close": close, "rs": e.get("rs"), "adr": adr, "t": e.get("t"), "rv": e.get("rv"),
                   "i": e.get("i") or "", "setup": next((x for x in (r.get("tags") or []) if not x.startswith(("Match", "Weak"))), r.get("status") or "")}
            if not trig or not stop or stop >= trig:
                row["state"] = "noTrigger"; st["noTrigger"] += 1; gated_rows.append(row); continue
            risk = (trig - stop) / trig * 100
            row.update(trigger=round(trig, 2), stop=round(stop, 2), stopSrc=src, risk=round(risk, 1),
                       riskAdr=round(risk / adr, 2) if adr else None, dist=round((trig / close - 1) * 100, 1))
            ext_cap = min(CFG["MAX_EXT_PCT"], CFG["MAX_EXT_ADR"] * adr) if adr else CFG["MAX_EXT_PCT"]
            fs = first_seen.get((m, sym), date)
            age = 1 + sum(1 for d in prev_dates if d and d >= fs)            # nights including tonight
            valid = CFG["VALID_SESSIONS_BY_SCANNER"].get(m, CFG["VALID_SESSIONS"])
            row.update(firstSeen=fs, age=age, valid=valid)
            if close >= trig or m == "startlive":                         # startlive rows are entries that already happened
                row["ext"] = round((close / trig - 1) * 100, 1)
            if m == "startlive" and r.get("days") is not None:
                row["age"] = age = int(r["days"]) + 1
            if risk > CFG["MAX_RISK_PCT"] or (adr and risk > CFG["MAX_RISK_ADR"] * adr):
                state = "study"
                if m == "ep" and r.get("status") in ("ep", "holdhigh", "hold"):
                    row["note"] = "Same-day / early EP: stop at the EP-day low is too wide — wait for a delayed EP"
            elif close >= trig or m == "startlive":
                state = "extended" if row["ext"] > ext_cap else "triggered"
            else:
                state = "watching"
            if state in ("watching", "triggered") and age > valid:
                state = "stale"
            row["state"] = state
            st[state] += 1
            ev = events_for(sym)
            row["events"] = ev
            gated_rows.append(row)
        per[m] = st

    # ── regime shortlist, one row per stock ──
    cand = {}
    for r in gated_rows:
        if r["state"] not in ("watching", "triggered"):
            continue
        cand.setdefault(r["symbol"], []).append(r)
    conf = {}
    for r in gated_rows:
        if r["state"] != "noTrigger":
            conf.setdefault(r["symbol"], set()).add(r["scanner"])
    short, counter, missed = [], [], {}
    W = CFG["RANK"]
    for sym, lst in cand.items():
        best = min(lst, key=lambda x: x["risk"])                            # tightest valid structural stop
        scs = sorted(conf.get(sym, {best["scanner"]}))
        e = S[sym]
        reasons = []
        if (e.get("rs") or 0) < RG["rs"]: reasons.append(f"RS < {RG['rs']}")
        if best["risk"] > RG["risk"]: reasons.append(f"risk > {RG['risk']:g}%")
        if (e.get("t") or 0) < RG["turnover"]: reasons.append(f"turnover < ₹{RG['turnover']:g} Cr")
        only_ct = all(s in CFG["COUNTERTREND"] for s in scs)
        if reasons:
            for x in reasons: missed[x] = missed.get(x, 0) + 1
            continue
        rs_n = ((e.get("rs") or 1) - 1) / 98
        ra = 1 - min(best["riskAdr"] if best["riskAdr"] is not None else 1, 1)
        prox = 1 - min(abs(best.get("ext", best["dist"])), 5) / 5
        liq = min(1.0, max(0.0, math.log10(max(e.get("t") or 1, 1)) / math.log10(500)))
        cf = min(len(scs) - 1, 3) / 3
        sec = sect_pct.get(e.get("i"), 0.5)
        rank = W["rs"] * rs_n + W["risk_adr"] * ra + W["proximity"] * prox + W["liquidity"] * liq + W["confluence"] * cf + W["sector"] * sec
        item = {**{k: best[k] for k in ("symbol", "close", "trigger", "stop", "stopSrc", "risk", "riskAdr", "dist", "state", "rs", "adr", "t", "rv", "i", "events", "firstSeen", "age", "valid")},
                "ext": best.get("ext"), "stopFrom": best["scanner"], "scanners": scs, "rank": round(rank, 1),
                "parts": {"rs": round(W["rs"] * rs_n, 1), "riskAdr": round(W["risk_adr"] * ra, 1), "proximity": round(W["proximity"] * prox, 1),
                          "liquidity": round(W["liquidity"] * liq, 1), "confluence": round(W["confluence"] * cf, 1), "sector": round(W["sector"] * sec, 1)},
                "countertrend": only_ct}
        (counter if (only_ct and RG["countertrend"] == "separate") else short).append(item)
    short.sort(key=lambda x: -x["rank"]); counter.sort(key=lambda x: -x["rank"])
    cut = short[RG["max"]:]
    short = short[:RG["max"]]
    uniq_all = len({s for _, s in all_rows})
    uniq_gate = len({r["symbol"] for r in gated_rows})
    out = {
        "date": date, "stocksDate": ST.get("d"), "breadthDate": t["d"], "regime": {"word": regime, "score": score, "rules": RG},
        "config": CFG, "names": NAMES,
        "counts": {"rows": len(all_rows), "unique": uniq_all, "gatedRows": len(gated_rows), "gatedUnique": uniq_gate,
                   "actionableUnique": len(cand), "shortlist": len(short), "overMax": len(cut), "countertrend": len(counter), "missedRegime": missed},
        "perScanner": per, "shortlist": short, "countertrend": counter,
        "groups": {k: [r for r in gated_rows if r["state"] == k] for k in ("triggered", "extended", "study", "stale")},
        "rows": {m: [r for r in gated_rows if r["scanner"] == m] for m in SC["modes"]},
        "events": "ok" if ev_ok else "not available (NSE event calendar did not answer)",
        "universeSources": U.get("sources") or "universe.json missing",
    }
    for k in out["groups"]:
        out["groups"][k].sort(key=lambda r: (r["symbol"], r["scanner"]))
    with open(os.path.join(DATA, "setups.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    # nightly archive for expiry and grading (compact)
    os.makedirs(os.path.join(DATA, "setup_history"), exist_ok=True)
    short_syms = {x["symbol"] for x in short}
    snap = {"date": date, "regime": regime, "score": score,
            "rows": [{"scanner": r["scanner"], "symbol": r["symbol"], "trigger": r["trigger"], "stop": r["stop"], "state": r["state"],
                      "rs": r["rs"], "adr": r["adr"], "t": r["t"], "shortlist": r["symbol"] in short_syms}
                     for r in gated_rows if r.get("trigger")]}
    with open(os.path.join(DATA, "setup_history", f"{date}.json"), "w", encoding="utf-8") as f:
        json.dump(snap, f, separators=(",", ":"))
    print(f"setups.json {date} [{regime} {score}]: {len(all_rows)} rows / {uniq_all} stocks -> gate {len(gated_rows)} rows / {uniq_gate} stocks"
          f" -> actionable {len(cand)} -> shortlist {len(short)} (+{len(counter)} countertrend)")
    for m, st in per.items():
        print(f"  {m:10s} {st['rows']:4d} -> {st['afterGate']:4d}  watch {st['watching']:3d} trig {st['triggered']:3d} ext {st['extended']:3d} study {st['study']:3d} noTrig {st['noTrigger']:3d}  removed {st['removed']}")


if __name__ == "__main__":
    main()
