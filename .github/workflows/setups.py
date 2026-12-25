"""
Step 4 engine: turns tonight's raw scanner results (data/scans.json) into tradeable, honest setups.

  1. Tradability gate (all scanners): companies only, 20-day turnover, price, surveillance / trade-to-trade /
     circuit flags, and enough history for each scanner's own lookbacks.
  2. Honest plan per row: trigger (pivot + buffer), the scanner's STRUCTURAL stop, risk %, risk / ADR,
     distance to trigger; caps (risk and risk / ADR) -> rows above the caps go to "study only".
     States (one set, used by the shortlist, the scanner groups, the archive and the grading):
       watching   close below the trigger, not triggered yet, still valid
       triggered  the LATEST session closed at or above the trigger, no further past it than the extension cap
       fellBack   closed at or above the trigger within its validity, but the latest close is back below it
       extended   the latest close is further past the trigger than the extension cap
       study      risk above the caps (stop too far)          stale  past its validity ("Expired")
       noTrigger  the scanner found a base / pattern but there is no trigger yet (e.g. undercut still in its base)
     Expiry: a setup is valid for N sessions from the night it first appeared (data/setup_history/), N per scanner.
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
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import breadth_read as BR  # noqa: E402
import tightbase as TBM  # noqa: E402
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
    "VALID_SESSIONS": 5,               # a setup is valid this many sessions from the night it first appeared (that night = 1)
    "VALID_SESSIONS_BY_SCANNER": {"startlive": 3},   # strong-start entries: 3 sessions from the entry day
    "HOLIDAYS_FALLBACK": ["2026-12-25", "2027-01-26"],   # used only if NSE's holiday list (universe.json) is unavailable
    "FELL_BACK": "separate",           # "Triggered, fell back" rows are NOT in the shortlist; they get their own group
    # events (NSE event calendar). Two different jobs, two windows:
    "EARNINGS_GATE_DAYS": 21,          # shortlist GATE: a results announcement within this many calendar days excludes the stock
    "EARNINGS_UNKNOWN": "pass",        # NSE calendar unavailable -> "pass" (row kept, labelled "earnings unknown") or "fail"
    "EVENT_DAYS": 7,                   # INFO flag only: other corporate events (dividend / ex-date, buyback, fund raising) within 7 days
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
         "undercut": "Undercut & rally", "smc": "CHoCH + gap", "rvol": "Purple dot (RVOL)", "canslim": "CAN SLIM-style",
         "tbase": TBM.NAME}


def texts(cfg):
    """The wording the site AND the methodology page both print (one source, so they cannot drift)."""
    W, vb = cfg["RANK"], cfg["VALID_SESSIONS_BY_SCANNER"]
    return {
        "rank": (f"Ranked by a composite score (0–100) = {W['rs']} × (RS − 1) ÷ 98 + {W['risk_adr']} × (1 − min(risk ÷ ADR, 1))"
                 f" + {W['proximity']} × (1 − min(|distance to trigger|, 5%) ÷ 5%) + {W['liquidity']} × min(log10(turnover ₹ Cr) ÷ log10(500), 1)"
                 f" + {W['confluence']} × min(scanners − 1, 3) ÷ 3 + {W['sector']} × industry leadership percentile (industries with"
                 f" {cfg['SECTOR_MIN_COMPANIES']}+ companies; 0.5 if unranked). Highest first; the score is shown on every row. Weights are a starting point, not fitted to results."),
        "states": {
            "watching": "Watching — the latest close is below the trigger and it has not triggered yet; still within its validity.",
            "triggered": f"Triggered — the latest session closed at or above the trigger, by no more than min({cfg['MAX_EXT_PCT']:g}%, {cfg['MAX_EXT_ADR']:g}× ADR).",
            "fellBack": "Triggered, fell back — it closed at or above the trigger within its validity, but the latest close is back below it. Shown with the trigger date, sessions since and % below. Not in the shortlist: a failed trigger is different information from a live entry.",
            "extended": f"Extended — the latest close is more than min({cfg['MAX_EXT_PCT']:g}%, {cfg['MAX_EXT_ADR']:g}× ADR) past the trigger.",
            "study": f"Study only — risk above {cfg['MAX_RISK_PCT']:g}% or above {cfg['MAX_RISK_ADR']:g}× the stock's ADR (stop too far).",
            "stale": "Expired — past its validity without a live trigger.",
            "noTrigger": "No trigger yet — the scanner found the pattern (e.g. an undercut still inside its base) but there is no trigger to act on.",
        },
        "validity": (f"Valid for {cfg['VALID_SESSIONS']} sessions counting the night the setup first appeared as session 1"
                     + "".join(f"; {NAMES.get(k, k)}: {v} sessions from the entry day" for k, v in vb.items())
                     + ". Each row shows “valid until <date>” (NSE trading days; holidays skipped)."),
        "earnings": (f"Two different windows. Gate: a results announcement on NSE's event calendar within {cfg['EARNINGS_GATE_DAYS']} calendar days"
                     f" keeps a stock out of the shortlist. If the calendar did not answer, the status is “unknown” and the row "
                     + ("passes, labelled unknown" if cfg["EARNINGS_UNKNOWN"] == "pass" else "fails the gate")
                     + f". Flag only: other corporate events (dividend / ex-date, buyback, fund raising) within {cfg['EVENT_DAYS']} days are shown ⚑ but do not exclude."
                     " “None in 21d” means none announced on NSE's calendar — companies announce results dates only a few weeks ahead."),
        "regimeNote": ("Why the gate is tighter in a weak market: its purpose is setup quality and failure-rate control, not a call on the index. "
                       "In the 250-session band test the Nifty 500's 20-session forward returns were best after Weak readings and worst after Strong ones "
                       "— index returns have been mean-reverting in this sample — so the 40 / 60 bands are not validated. The thresholds are unchanged; "
                       "forward grading of setup outcomes by regime (separate from index returns) will test whether tightening in Weak helps."),
    }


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
    rd = t if t.get("score") is not None else {**t, **BR.read(t)}       # the ONE breadth read (data/breadth.json)
    score, regime = rd["score"], rd["word"]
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
    first_seen, trig_seen = {}, {}
    for snap in prev:                                              # oldest -> newest
        keys = {(x["scanner"], x["symbol"]) for x in snap.get("rows", [])}
        for k in list(first_seen):
            if k not in keys:
                del first_seen[k]                                  # broken run: forget
                trig_seen.pop(k, None)
        for x in snap.get("rows", []):
            k = (x["scanner"], x["symbol"])
            first_seen.setdefault(k, x.get("firstSeen") or snap.get("date"))
            if x.get("state") in ("triggered", "extended", "fellBack"):
                trig_seen.setdefault(k, x.get("trigDate") or snap.get("date"))
    prev_dates = [p.get("date") for p in prev]
    events = U.get("events")
    ev_ok = bool(U.get("sources", {}).get("event_calendar", "").startswith("ok") or U.get("sources", {}).get("corporate_actions", "").startswith("ok"))
    d0 = datetime.strptime(date, "%Y-%m-%d").date()
    sessions = sorted({r["d"] for r in rows_b})                     # real past sessions
    holidays = set(U.get("holidays") or CFG["HOLIDAYS_FALLBACK"])

    def nth_session(start, k):
        """The k-th session counting `start` as session 1: real sessions up to tonight, then weekdays (an NSE holiday pushes it out)."""
        seq = [d for d in sessions if d >= start]
        if len(seq) >= k:
            return seq[k - 1]
        d, left = datetime.strptime(seq[-1] if seq else start, "%Y-%m-%d").date(), k - max(1, len(seq))
        while left > 0:
            d += timedelta(days=1)
            if d.weekday() < 5 and d.isoformat() not in holidays:
                left -= 1
        return d.isoformat()

    def _d(txt):
        for fmt in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d"):
            try:
                return datetime.strptime(txt, fmt).date()
            except Exception:
                pass
        return None

    def earnings_for(sym):
        """Results announcement status for the shortlist gate: {s: date|none|unknown, d, what, next}."""
        if not ev_ok:
            return {"s": "unknown"}
        res = sorted((dd, e["what"]) for e in (events or {}).get(sym, []) if "result" in e.get("what", "").lower() and (dd := _d(e["date"])) and dd > d0)
        near = [x for x in res if x[0] <= d0 + timedelta(days=CFG["EARNINGS_GATE_DAYS"])]
        if near:
            return {"s": "date", "d": near[0][0].isoformat(), "what": near[0][1]}
        return {"s": "none", "next": res[0][0].isoformat() if res else None}

    def events_for(sym):
        """Other corporate events within EVENT_DAYS (information only, not a gate)."""
        if not ev_ok:
            return None
        out = []
        for e in (events or {}).get(sym, []):
            dd = _d(e["date"])
            if dd and d0 < dd <= d0 + timedelta(days=CFG["EVENT_DAYS"]) and "result" not in e.get("what", "").lower():
                out.append(f"{dd.strftime('%-d %b')}: {e['what']}")
        return out

    per, all_rows, gated_rows = {}, [], []
    for m, block in SC["modes"].items():
        res = block.get("results") or []
        st = {"rows": len(res), "removed": {}, "afterGate": 0, "watching": 0, "triggered": 0, "extended": 0, "fellBack": 0, "study": 0, "stale": 0, "noTrigger": 0}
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
            row["earn"] = earnings_for(sym)
            if not trig or not stop or stop >= trig:
                row["state"] = "noTrigger"; st["noTrigger"] += 1; gated_rows.append(row); continue
            risk = (trig - stop) / trig * 100
            row.update(trigger=round(trig, 2), stop=round(stop, 2), stopSrc=src, risk=round(risk, 1),
                       riskAdr=round(risk / adr, 2) if adr else None, dist=round((trig / close - 1) * 100, 1))
            ext_cap = min(CFG["MAX_EXT_PCT"], CFG["MAX_EXT_ADR"] * adr) if adr else CFG["MAX_EXT_PCT"]
            fs = first_seen.get((m, sym), date)
            valid = CFG["VALID_SESSIONS_BY_SCANNER"].get(m, CFG["VALID_SESSIONS"])
            # when did it trigger? strong-start entries carry their entry day; others from the nightly archive / tonight
            td = r.get("entryDate") if m == "startlive" else trig_seen.get((m, sym))
            if m == "startlive" and r.get("entryDate"):
                fs = min(fs, r["entryDate"])                               # validity counts from the entry day
            age = sum(1 for d in sessions if fs <= d <= date) or 1          # sessions including tonight
            row.update(firstSeen=fs, age=age, valid=valid, validUntil=nth_session(fs, valid))
            row["ext"] = round((close / trig - 1) * 100, 1)
            if close >= trig and not td:
                td = date
            if risk > CFG["MAX_RISK_PCT"] or (adr and risk > CFG["MAX_RISK_ADR"] * adr):
                state = "study"
                if m == "ep" and r.get("status") in ("ep", "holdhigh", "hold"):
                    row["note"] = "Same-day / early EP: stop at the EP-day low is too wide — wait for a delayed EP"
            elif close >= trig:
                state = "extended" if row["ext"] > ext_cap else "triggered"
            elif td:
                state = "fellBack"                                         # triggered earlier, latest close back below
            else:
                state = "watching"
            if td and state in ("triggered", "extended", "fellBack"):
                row.update(trigDate=td, since=sum(1 for d in sessions if td < d <= date))
            if state in ("watching", "triggered", "fellBack") and age > valid:
                state = "stale"
            row["state"] = state
            st[state] += 1
            ev = events_for(sym)
            row["events"] = ev
            gated_rows.append(row)
        parts = sum(st[k] for k in ("watching", "triggered", "fellBack", "extended", "study", "stale", "noTrigger"))
        assert parts == st["afterGate"], f"{m}: states {parts} != after gate {st['afterGate']}"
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
        ern = best.get("earn") or {"s": "unknown"}
        if ern["s"] == "date": reasons.append(f"results within {CFG['EARNINGS_GATE_DAYS']} days")
        if ern["s"] == "unknown" and CFG["EARNINGS_UNKNOWN"] == "fail": reasons.append("earnings date unknown")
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
        item = {**{k: best[k] for k in ("symbol", "close", "trigger", "stop", "stopSrc", "risk", "riskAdr", "dist", "state", "rs", "adr", "t", "rv", "i", "events", "earn", "firstSeen", "age", "valid", "validUntil")},
                "ext": best.get("ext"), "trigDate": best.get("trigDate"), "since": best.get("since"), "stopFrom": best["scanner"], "scanners": scs, "rank": round(rank, 1),
                "parts": {"rs": round(W["rs"] * rs_n, 1), "riskAdr": round(W["risk_adr"] * ra, 1), "proximity": round(W["proximity"] * prox, 1),
                          "liquidity": round(W["liquidity"] * liq, 1), "confluence": round(W["confluence"] * cf, 1), "sector": round(W["sector"] * sec, 1)},
                "countertrend": only_ct,
                "fellBackAlso": [f"{NAMES.get(r['scanner'], r['scanner'])}: triggered {r['trigDate']}, now {r['ext']}%" for r in gated_rows
                                 if r["symbol"] == sym and r["state"] == "fellBack"]}
        (counter if (only_ct and RG["countertrend"] == "separate") else short).append(item)
    # ── tight-base momentum breakout screen: its own card; setup rows may join the shortlist only when breadth >= 60 ──
    TB = load("tightbase.json")
    tb_card = None
    if TB and TB.get("date") == date and TB.get("version") == 3:
        def results_days(sym):
            if not ev_ok:
                return "unknown"
            ds = sorted(dd for e in (events or {}).get(sym, []) if "result" in e.get("what", "").lower() and (dd := _d(e["date"])) and dd > d0)
            return (ds[0] - d0).days if ds else None
        led = []
        for i_, a_ in by.items():
            if len(a_) >= CFG["SECTOR_MIN_COMPANIES"]:
                p3 = sum(1 for e_ in a_ if (e_.get("hb") or 0) & 14) / len(a_); p1 = sum(1 for e_ in a_ if e_.get("hb")) / len(a_)
                if p1 > 0:
                    led.append((p3, p1, i_))
        led.sort(key=lambda x: (-x[0], -x[1]))
        srank = {x[2]: (k + 1, len(led)) for k, x in enumerate(led)}       # same ranking as Step 2 (8+ companies)
        also = {}
        for r in gated_rows:
            if r["state"] != "noTrigger":
                also.setdefault(r["symbol"], set()).add(NAMES.get(r["scanner"], r["scanner"]))
        F = (load("fundamentals.json", {}) or {}).get("data") or {}
        ffm = {k: v["ff"] for k, v in F.items() if v.get("ff")}
        tb_card = TBM.card(TB, score, S, {k: sorted(v) for k, v in also.items()}, results_days, srank, ffm)
        have = {x["symbol"]: x for x in short + counter}
        for r in tb_card["promote"]:
            e = S[r["symbol"]]
            if r["symbol"] in have:                                         # already shortlisted: one row, one more badge
                it = have[r["symbol"]]
                if "tbase" not in it["scanners"]:
                    it["scanners"] = sorted(it["scanners"] + ["tbase"])
                continue
            pl = r["plan"]; adr = e.get("adr")
            dist = round((pl["trigger"] / r["close"] - 1) * 100, 1)
            ra = round(pl["risk"] / adr, 2) if adr else None
            rs_n = ((e.get("rs") or 1) - 1) / 98; raw = 1 - min(ra if ra is not None else 1, 1)
            prox = 1 - min(abs(dist), 5) / 5; liq = min(1.0, max(0.0, math.log10(max(e.get("t") or 1, 1)) / math.log10(500)))
            sec = sect_pct.get(e.get("i"), 0.5)
            rank = W["rs"] * rs_n + W["risk_adr"] * raw + W["proximity"] * prox + W["liquidity"] * liq + W["sector"] * sec
            st_ = "triggered" if r["close"] >= pl["trigger"] else "watching"
            short.append({"symbol": r["symbol"], "close": r["close"], "trigger": pl["trigger"], "stop": pl["stop"], "stopSrc": "15-session low",
                          "risk": pl["risk"], "riskAdr": ra, "dist": dist, "state": st_, "rs": e.get("rs"), "adr": adr, "t": e.get("t"), "rv": e.get("rv"),
                          "i": e.get("i") or "", "events": events_for(r["symbol"]), "earn": earnings_for(r["symbol"]), "firstSeen": date, "age": 1,
                          "valid": CFG["VALID_SESSIONS"], "validUntil": nth_session(date, CFG["VALID_SESSIONS"]),
                          "ext": round((r["close"] / pl["trigger"] - 1) * 100, 1), "trigDate": date if st_ == "triggered" else None, "since": 0 if st_ == "triggered" else None,
                          "stopFrom": "tbase", "scanners": ["tbase"], "rank": round(rank, 1),
                          "parts": {"rs": round(W["rs"] * rs_n, 1), "riskAdr": round(W["risk_adr"] * raw, 1), "proximity": round(W["proximity"] * prox, 1),
                                    "liquidity": round(W["liquidity"] * liq, 1), "confluence": 0, "sector": round(W["sector"] * sec, 1)},
                          "countertrend": False, "fellBackAlso": []})
    short.sort(key=lambda x: -x["rank"]); counter.sort(key=lambda x: -x["rank"])
    cut = short[RG["max"]:]
    short = short[:RG["max"]]
    uniq_all = len({s for _, s in all_rows})
    uniq_gate = len({r["symbol"] for r in gated_rows})
    groups = {k: [r for r in gated_rows if r["state"] == k] for k in ("triggered", "fellBack", "extended", "study", "stale", "noTrigger")}
    gcount = {k: {"rows": len(v), "stocks": len({r["symbol"] for r in v})} for k, v in groups.items()}
    q_all = len(short) + len(counter)
    if tb_card:                                                          # "Also in": add Shortlist after the final cut
        fin = {x["symbol"] for x in short}
        for r in tb_card["ready"] + tb_card["forming"] + tb_card["triggered"]:
            if r["symbol"] in fin and "Shortlist" not in r["alsoIn"]:
                r["alsoIn"] = r["alsoIn"] + ["Shortlist"]
        tb_card.pop("promote", None); tb_card.pop("cfg", None)
        tb_card["config"] = TBM.CFG
    out = {
        "date": date, "stocksDate": ST.get("d"), "breadthDate": t["d"], "regime": {"word": regime, "score": score, "rules": RG},
        "config": CFG, "names": NAMES, "text": texts(CFG),
        "counts": {"rows": len(all_rows), "unique": uniq_all, "gatedRows": len(gated_rows), "gatedUnique": uniq_gate,
                   "actionableUnique": len(cand), "qualified": len(short) + len(cut), "shortlist": len(short), "overMax": len(cut),
                   "countertrend": len(counter), "missedRegime": missed, "groups": gcount,
                   "earnings": {k: sum(1 for x in short if (x.get("earn") or {}).get("s") == k) for k in ("none", "date", "unknown")}},
        "perScanner": per, "shortlist": short, "countertrend": counter, "tightbase": tb_card,
        "groups": groups,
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
                      "close": r["close"], "firstSeen": r.get("firstSeen"), "trigDate": r.get("trigDate"),
                      "rs": r["rs"], "adr": r["adr"], "t": r["t"], "shortlist": r["symbol"] in short_syms}
                     for r in gated_rows if r.get("trigger")]}
    with open(os.path.join(DATA, "setup_history", f"{date}.json"), "w", encoding="utf-8") as f:
        json.dump(snap, f, separators=(",", ":"))
    print(f"setups.json {date} [{regime} {score}]: {len(all_rows)} rows / {uniq_all} stocks -> gate {len(gated_rows)} rows / {uniq_gate} stocks"
          f" -> actionable {len(cand)} -> shortlist {len(short)} (+{len(counter)} countertrend)")
    for m, st in per.items():
        print(f"  {m:10s} {st['rows']:4d} -> {st['afterGate']:4d}  watch {st['watching']:3d} trig {st['triggered']:3d} ext {st['extended']:3d} fell {st['fellBack']:3d} study {st['study']:3d} noTrig {st['noTrigger']:3d}  removed {st['removed']}")


if __name__ == "__main__":
    main()
