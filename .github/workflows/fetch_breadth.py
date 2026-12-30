"""
Market breadth, stock data, grading and validation for Ganesh Charts (NSE, end of day).

Runs on GitHub Actions after the close. Downloads 2 years of daily prices from Yahoo (split- and
dividend-adjusted, auto_adjust=True) for every symbol in symbols.js and writes:

  data/breadth.json    one row per session (last 250), COMPANIES ONLY (ETFs, index funds, REITs/InvITs left out):
                         n            companies that traded
                         up45/dn45    up / down 4.5%+ that day (also as % of n: up45p, dn45p)
                         up20/dn20    up / down 20%+ over 5 sessions
                         a20/b20 ...  above / below the 20 / 50 / 200-day average (only stocks with that much history)
                         hi52/lo52    close at a 52-week high / low (full 252-session history required)
                         h1m/l1m, h6m/l6m, h52/l52   intraday high (low) past the previous 21 / 126 / 252 sessions'
                                      highest high (lowest low); the stock must have the FULL window of history
                         thU/thD      up / down 25%+ in 20 sessions (also as % of n: thUp, thDp)
                         nL, a50L, b50L, h1mL, l1mL   the same on liquid companies only (20-day turnover >= Rs 1 Cr)
                         ix, ix50, ix200, dd          Nifty 500 close, its 50 / 200-day averages, distribution days (25)
  data/stocks.json     latest session, one entry per company: returns, fresh highs/lows, RS rating (and new-issue RS),
                       ADR %, relative volume, 20-day turnover, history length, surveillance flags; industry stats
  data/quality.json    data-quality report: symbols with no data, corporate-action breaks, classification counts
  data/grading.json    forward grading of every setup recorded in data/setup_history/ (5 / 10 / 20 sessions)
  data/validation.json do the breadth bands separate forward returns? (Nifty 500 and equal-weight companies)

All tunable thresholds are in CFG below.
"""
import glob
import json
import math
import os
import re
import sys
import time
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import yfinance as yf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# breadth.yml runs a copy from scripts/, so also look in the repo's .github/workflows/
sys.path.insert(0, os.path.join(os.environ.get("GITHUB_WORKSPACE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."), ".github", "workflows"))
import breadth_read as BR
import nse_prices as NP  # noqa: E402  official NSE bhavcopy (primary price source); Yahoo is the fallback
SOURCE = {"prices": None}  # noqa: E402

# ───────────────────────────── settings (tune here) ─────────────────────────────
CFG = {
    "keep_days": 250,                 # breadth rows kept
    "fresh_windows": {"1m": 21, "3m": 63, "6m": 126, "52": 252},
    "fresh_full_history": True,       # fresh highs/lows need the full window of history (no partial windows)
    "liquid_turnover_cr": 1.0,        # "liquid breadth": 20-day average turnover >= Rs 1 Cr
    "rs_min_turnover_cr": 1.0,        # RS rating eligibility (main list)
    "rs_min_price": 10.0,
    "rs_min_sessions": 240,           # ~1 year of the last 253 sessions
    "new_issue_min_sessions": 63,     # new-issue RS list: 3 to 12 months of history
    "rs_improve_sessions": 10,        # RS improving: relative line change over 10 sessions vs the 10 before
    "ind_min_companies": 3,           # industries kept in stocks.json (the site ranks only those with 8+, see market.js)
    "ca_jump_pct": 35.0,              # |close-to-close| move above this = suspected unadjusted corporate action
    "adr_days": 20,
    "rvol_days": 50,
    "grade_horizons": [5, 10, 20],
    # Stockbee Market Monitor ("situational awareness"), per Pradeep Bonde's published scans (stockbee.blogspot.com,
    # "How to use market breadth to avoid market corrections" 2011 and "Market Monitor Scans" 2018). US $ filters mapped to NSE:
    #   4% scans: V > V1 (and V >= 100k shares)          -> V > V1, liquid companies (below)
    #   25% quarter / 34-13: AVGC20 * AVGV20 >= $250,000 -> 20-day average turnover >= Rs 2 Cr (about $250k)
    #   25% / 50% month: C20 >= $5 (a penny-stock filter) -> close 20 sessions ago >= Rs 20 (the site's own penny filter)
    "mm": {"move_pct": 4.0, "liq_cr": 2.0, "price20_min": 20.0, "ratio_days": [5, 10],
           "q_days": 65, "q_pct": 25, "m_days": 20, "m_pct": 25, "m50_pct": 50, "s_days": 34, "s_pct": 13, "t_days": 40,
           # Stockbee's thresholds are counts on a US universe of roughly 6,000 common stocks; they are scaled by universe
           # size here (our adaptation, stated on the site): count / 6000 x our universe
           "us_universe": 6000, "pressure": [300, 500, 1000],      # up / down 4%: normal < 300 <= high < 500 <= very high < 1000 <= extreme
           "ratio_bull": 2.0, "ratio_bear": 0.5,                  # 5- / 10-day ratio: > 2 bullish thrust, < 0.5 bearish
           "q_extreme": 200,                                       # up-25%-quarter < 200: capitulation (bullish zone); down-25%-quarter < 200: extreme bullishness (topping zone)
           "m50_extreme": 20,                                      # up-50%-month > 20: froth (bearish zone); down-50%-month > 20: reflex-rally zone
           "t_extreme": 10},                                       # % above 40-day (T2108) < 10: same kind of extreme as up-25%-quarter < 200
}
ROOT = os.environ.get("GITHUB_WORKSPACE") or os.getcwd()
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(DATA, "breadth.json")
OUT_STOCKS = os.path.join(DATA, "stocks.json")
BATCH = int(os.environ.get("BATCH", "150"))
LIST_DAYS = 10
RESTATED = "2026-12-25"              # breadth restated on the companies-only basis from this build on
FUND_RE = re.compile(r"ETF|BEES|IETF|BETF|LIQUID|LIQID|GILT|GSEC|NIFTY|SENSEX|^GROWW.|NEXT\d0|NXT\d0|MIDCAP|SMALLCAP|MID150|MID100|SML\d|SC250|MC150|N200|LOWVOL|LOVOL|MOMENTUM|MOM\d|MOMMID|NV20|EQUAL|MON100|MONQ50|MONIFTY|MAFANG|MASPTOP|HNGSNG|QUAL30|QUALITY30|VAL30|TOP\d|ADD$|CASE$|BETA$|INVIT|^GOLD\d|GOLD(BEES|ETF|CASE|BETA|ADD|AXIS|BND|IETF|360|HALF)|^[A-Z]{2,5}GOLD$|^SILVER|SILVER(BEES|ETF|CASE|BETA|ADD|AXIS|BND|IETF|AG|360|TUC)|SLVR$|^(HDFC|ICICI|SBI|MO|ABSL|AONE|IVZ|LICN|GROWW)(BSE|NIF|NIFTY|SML|MID|NEXT|PSU|PVT|QUAL|VALUE|GOLD|SILVER|LOWVOL|MOMENT|SENSEX|BANK|ALPHA|QUALITY|SMALL|PSE|DEFENCE|ENERGY|HEALTH|INFRA|METAL|OILGAS|REALTY|SERVICE|CAPITAL|IPO|MGF|NC|SBELIEF|TOUR|GSEC|10BANK|BANETF|LIQUID|NN50|MSCIN|TMMQ50|TOTAL)", re.I)
FILERS = set()


# ───────────────────────────── universe / classification ─────────────────────────────
def load_json(path, default):
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return default


UNI = load_json(os.path.join(DATA, "universe.json"), {})
OVR = load_json(os.path.join(ROOT, "site", "universe_overrides.json"), {})


def classify(sym, ind):
    """company / etf / reit (REIT, InvIT) / fund (index fund by name) / other (not in NSE's equity master)."""
    if sym in set(OVR.get("company", [])):
        return "company"
    if sym in set(OVR.get("fund", [])):
        return "fund"
    if sym in _ETFS:
        return "etf"
    ser = (UNI.get("series") or {}).get(sym)
    if ser in ("RR", "IV"):
        return "reit"
    if _COMPANIES:                                   # NSE's equity master is the main classifier
        if sym in _COMPANIES:
            return "company"
        return "fund" if (FUND_RE.search(sym) or not ind.get(sym)) and sym not in FILERS else "other"
    # fallback when NSE's lists are unavailable: the old heuristic
    return "fund" if (not ind.get(sym) and sym not in FILERS and FUND_RE.search(sym)) else "company"


_ETFS = set(UNI.get("etfs") or [])
_COMPANIES = set(UNI.get("companies") or [])


def load_symbols():
    src = open(os.path.join(ROOT, "symbols.js"), encoding="utf-8").read()
    return sorted(set(re.findall(r'\[\s*"([^"]+)"\s*,', src)))


def load_industries():
    d = load_json(os.path.join(DATA, "fundamentals.json"), {}).get("data", {})
    FILERS.update(s for s, v in d.items() if "nseStale" in v or v.get("sales") or v.get("qEps") is not None)
    ind = {s: (v.get("industry") or v.get("sector") or "") for s, v in d.items()}
    for s, i in (OVR.get("industry") or {}).items():        # manual industry overrides for unclassified names
        ind[s] = i
    return ind


# ───────────────────────────── download ─────────────────────────────
def download(symbols):
    """NSE bhavcopy first (seconds, official, split/bonus-adjusted via NSE's previous close); Yahoo if that fails."""
    if os.environ.get("PRICE_SOURCE", "nse") == "nse":
        try:
            P = NP.build_panel(symbols)
            SOURCE["prices"] = "NSE bhavcopy"
            return P
        except Exception as e:
            print("bhavcopy failed, falling back to Yahoo:", repr(e), file=sys.stderr)
    SOURCE["prices"] = "Yahoo Finance"
    store = {k: {} for k in ("C", "V", "H", "L", "O")}
    fetch_batches(symbols, BATCH, store)
    for rnd, size in enumerate((60, 30, 15)):
        missing = [s for s in symbols if s not in store["C"]]
        if len(missing) < 0.03 * len(symbols):
            break
        print(f"retry round {rnd + 1}: {len(missing)} symbols without data", flush=True)
        time.sleep(30 * (rnd + 1))
        fetch_batches(missing, size, store, pause=3 + 2 * rnd)
    return frames(store)


def fetch_batches(symbols, batch, store, pause=1):
    for i in range(0, len(symbols), batch):
        chunk = symbols[i:i + batch]
        tick = [s + ".NS" for s in chunk]
        for attempt in range(3):
            try:
                df = yf.download(tick, period="2y", interval="1d", group_by="ticker", auto_adjust=True, threads=True, progress=False)
                break
            except Exception as e:
                print("retry", i, e, file=sys.stderr)
                time.sleep(10 * (attempt + 1))
        else:
            continue
        for s, t in zip(chunk, tick):
            try:
                sub = df[t] if isinstance(df.columns, pd.MultiIndex) else df
                if len(sub["Close"].dropna()) < 30:
                    continue
                for k, col in (("C", "Close"), ("V", "Volume"), ("H", "High"), ("L", "Low"), ("O", "Open")):
                    store[k][s] = sub[col]
            except Exception:
                pass
        print(f"{min(i + batch, len(symbols))}/{len(symbols)} downloaded, {len(store['C'])} with data", flush=True)
        time.sleep(pause)


def frames(store):
    C = pd.DataFrame(store["C"]).sort_index()
    out = {"C": C}
    for k in ("V", "H", "L", "O"):
        out[k] = pd.DataFrame(store[k]).reindex(C.index)
    idx = pd.to_datetime(C.index)
    if idx.tz is not None:
        idx = idx.tz_localize(None)
    idx = idx.normalize()
    keep = ~idx.duplicated(keep="last")
    for k in out:
        out[k].index = idx
        out[k] = out[k][keep]
    return out


def load_index(ticker, index):
    """Daily close and volume of an index (^CRSLDX = Nifty 500), aligned to the stock dates."""
    if SOURCE["prices"] == "NSE bhavcopy" and ticker == "^CRSLDX":
        c, v = NP.index_series("Nifty 500", index)
        if c is not None and c.notna().sum() >= 200:
            return c, v
        print("NSE index files incomplete, using Yahoo for the index", file=sys.stderr)
    for attempt in range(3):
        try:
            df = yf.download(ticker, period="2y", interval="1d", auto_adjust=True, progress=False)
            c, v = df["Close"], df["Volume"]
            if isinstance(c, pd.DataFrame):
                c, v = c.iloc[:, 0], v.iloc[:, 0]
            ix = pd.to_datetime(c.index)
            if ix.tz is not None:
                ix = ix.tz_localize(None)
            c.index = v.index = ix.normalize()
            c, v = c[~c.index.duplicated(keep="last")], v[~v.index.duplicated(keep="last")]
            return c.reindex(index), v.reindex(index)
        except Exception as e:
            print("index retry", ticker, e, file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    return None, None


# ───────────────────────────── data integrity ─────────────────────────────
def corporate_action_breaks(P):
    """Suspected unadjusted corporate actions: a close-to-close jump beyond CFG['ca_jump_pct'] (NSE price bands
    are 20% at most, so such a move is almost always a split / bonus / relisting the data did not adjust).
    The series before the last such jump is dropped, so highs/lows, averages, thrust and RS restart from there."""
    C = P["C"]
    r = (C / C.ffill().shift(1) - 1).abs() * 100
    hits = r > CFG["ca_jump_pct"]
    breaks = {}
    for s in C.columns[hits.any()]:
        d = hits[s][hits[s]].index[-1]
        breaks[s] = d.strftime("%Y-%m-%d")
        for k in P:
            P[k].loc[P[k].index < d, s] = np.nan
    return breaks


# ───────────────────────────── breadth ─────────────────────────────
def compute(P, comp, n500, n500v):
    C, V, Hh, Ll = P["C"], P["V"], P["H"], P["L"]
    traded_all = C.notna() & (V.fillna(0) > 0)
    good = traded_all.sum(axis=1) >= 0.5 * traded_all.sum(axis=1).max()        # drop half-empty (holiday / bad) rows
    C, V, Hh, Ll, traded_all = C[good], V[good], Hh[good], Ll[good], traded_all[good]
    Hh = Hh.where(Hh.notna(), C)
    Ll = Ll.where(Ll.notna(), C)
    traded = traded_all & comp                                                    # companies only
    Cf, Hf, Lf = C.ffill(), Hh.ffill(), Ll.ffill()
    fresh = {}
    for key, nwin in CFG["fresh_windows"].items():
        mp = nwin if CFG["fresh_full_history"] else int(nwin * 0.8)
        pmx = Hf.rolling(nwin, min_periods=mp).max().shift(1)
        pmn = Lf.rolling(nwin, min_periods=mp).min().shift(1)
        fresh["h" + key] = (Hh > pmx) & traded
        fresh["l" + key] = (Ll < pmn) & traded
    turn20 = (Cf * V.fillna(0)).rolling(20, min_periods=20).mean() / 1e7
    liquid = traded & (turn20 >= CFG["liquid_turnover_cr"])
    r1 = (C / Cf.shift(1) - 1) * 100
    r5 = (C / Cf.shift(5) - 1) * 100
    r20 = (C / Cf.shift(20) - 1) * 100
    s20 = Cf.rolling(20, min_periods=20).mean()
    s50 = Cf.rolling(50, min_periods=50).mean()
    s200 = Cf.rolling(200, min_periods=200).mean()
    mx = Cf.rolling(252, min_periods=252).max()
    mn = Cf.rolling(252, min_periods=252).min()
    ixc = n500.reindex(C.index).ffill() if n500 is not None else None
    ixv = n500v.reindex(C.index) if n500v is not None else None
    ix50 = ixc.rolling(50, min_periods=50).mean() if ixc is not None else None
    ix200 = ixc.rolling(200, min_periods=200).mean() if ixc is not None else None
    dd_ok = ixv is not None and float(ixv.fillna(0).iloc[-60:].sum()) > 0
    if dd_ok:   # distribution day: index down 0.2%+ on higher volume than the day before
        dist = ((ixc.pct_change() <= -0.002) & (ixv > ixv.shift(1))).astype(int)
        dd25 = dist.rolling(25, min_periods=25).sum()

    # Stockbee Market Monitor (definitions in CFG["mm"])
    M = CFG["mm"]
    U = traded & (turn20 >= M["liq_cr"])
    up4 = (r1 >= M["move_pct"]) & (V > V.shift(1)) & U
    dn4 = (r1 <= -M["move_pct"]) & (V > V.shift(1)) & U
    up4n, dn4n = up4.sum(axis=1), dn4.sum(axis=1)
    rsum = {k: (up4n.rolling(k).sum(), dn4n.rolling(k).sum()) for k in M["ratio_days"]}
    qlo, qhi = Cf.rolling(M["q_days"], min_periods=M["q_days"]).min(), Cf.rolling(M["q_days"], min_periods=M["q_days"]).max()
    slo, shi = Cf.rolling(M["s_days"], min_periods=M["s_days"]).min(), Cf.rolling(M["s_days"], min_periods=M["s_days"]).max()
    c20 = Cf.shift(M["m_days"])
    U20 = U & (c20 >= M["price20_min"])
    rm = (C / c20 - 1) * 100
    s40 = Cf.rolling(M["t_days"], min_periods=M["t_days"]).mean()
    mmc = {
        "up25q": ((C / qlo - 1) * 100 >= M["q_pct"]) & U, "dn25q": ((C / qhi - 1) * 100 <= -M["q_pct"]) & U,
        "up25m": (rm >= M["m_pct"]) & U20, "dn25m": (rm <= -M["m_pct"]) & U20,
        "up50m": (rm >= M["m50_pct"]) & U20, "dn50m": (rm <= -M["m50_pct"]) & U20,
        "up13": ((C / slo - 1) * 100 >= M["s_pct"]) & U, "dn13": ((C / shi - 1) * 100 <= -M["s_pct"]) & U,
    }
    mmc = {k: v.sum(axis=1) for k, v in mmc.items()}
    t40 = ((C > s40) & U).sum(axis=1) / U.sum(axis=1).clip(lower=1) * 100

    def mm_read(m):
        """Stockbee's own rules, thresholds scaled from his ~6,000-stock US universe to ours."""
        k = m["n"] / M["us_universe"] if m["n"] else 0
        lvl = lambda x: "extreme" if x >= M["pressure"][2] * k else "very high" if x >= M["pressure"][1] * k else "high" if x >= M["pressure"][0] * k else "normal"
        out = {"buy": lvl(m["up4"]), "sell": lvl(m["dn4"]),
               "trend": "bullish" if m["up25q"] > m["dn25q"] else "bearish",
               "scale": round(k, 3), "flags": []}
        for r in ("r5", "r10"):
            v = m.get(r)
            out[r + "s"] = None if v is None else "bullish thrust" if v > M["ratio_bull"] else "bearish" if v < M["ratio_bear"] else "neutral"
        if m["up25q"] < M["q_extreme"] * k: out["flags"].append("Up 25% in a quarter below extreme: seller capitulation zone (bullish)")
        if m["dn25q"] < M["q_extreme"] * k: out["flags"].append("Down 25% in a quarter below extreme: extreme bullishness, topping zone")
        if m["up50m"] > M["m50_extreme"] * k: out["flags"].append("Up 50% in a month above extreme: froth (bearish zone)")
        if m["dn50m"] > M["m50_extreme"] * k: out["flags"].append("Down 50% in a month above extreme: reflex-rally zone")
        if m["t40"] is not None and m["t40"] < M["t_extreme"]: out["flags"].append("Under 10% above the 40-day: extreme oversold")
        if out["sell"] == "extreme": out["flags"].append("Extreme selling day: after 5-10 days of selling this is short-term bullish")
        if out["buy"] == "extreme": out["flags"].append("Extreme buying day: most major trend turns start with one")
        return out

    rows, lists = [], {}
    dates = C.index[-CFG["keep_days"]:]
    for d in dates:
        t = traded.loc[d]
        c = C.loc[d]
        def cnt(mask, base=t):
            return int((mask & base).sum())
        n = int(t.sum())
        up45, dn45 = (r1.loc[d] >= 4.5) & t, (r1.loc[d] <= -4.5) & t
        up20, dn20 = (r5.loc[d] >= 20) & t, (r5.loc[d] <= -20) & t
        hi, lo = (c >= mx.loc[d]) & t, (c <= mn.loc[d]) & t
        thU, thD = int(((r20.loc[d] >= 25) & t).sum()), int(((r20.loc[d] <= -25) & t).sum())
        lq = liquid.loc[d]
        pc = lambda x: round(x / max(1, n) * 100, 1)
        row = {
            "d": d.strftime("%Y-%m-%d"), "n": n,
            "up45": int(up45.sum()), "dn45": int(dn45.sum()), "up45p": pc(int(up45.sum())), "dn45p": pc(int(dn45.sum())),
            "up20": int(up20.sum()), "dn20": int(dn20.sum()),
            "a20": cnt(c > s20.loc[d]), "b20": cnt(c <= s20.loc[d]),
            "a50": cnt(c > s50.loc[d]), "b50": cnt(c <= s50.loc[d]),
            "a200": cnt(c > s200.loc[d]), "b200": cnt(c <= s200.loc[d]),
            "hi52": int(hi.sum()), "lo52": int(lo.sum()),
            "h1m": cnt(fresh["h1m"].loc[d]), "l1m": cnt(fresh["l1m"].loc[d]),
            "h6m": cnt(fresh["h6m"].loc[d]), "l6m": cnt(fresh["l6m"].loc[d]),
            "h52": cnt(fresh["h52"].loc[d]), "l52": cnt(fresh["l52"].loc[d]),
            "thU": thU, "thD": thD, "thUp": pc(thU), "thDp": pc(thD),
            "nL": int(lq.sum()), "a50L": cnt(c > s50.loc[d], lq), "b50L": cnt(c <= s50.loc[d], lq),
            "h1mL": cnt(fresh["h1m"].loc[d], lq), "l1mL": cnt(fresh["l1m"].loc[d], lq),
        }
        nu = int(U.loc[d].sum())
        mm = {"n": nu, "up4": int(up4n.loc[d]), "dn4": int(dn4n.loc[d]), "t40": round(float(t40.loc[d]), 1) if nu else None}
        for k in M["ratio_days"]:
            u_, d_ = rsum[k][0].loc[d], rsum[k][1].loc[d]
            mm[f"r{k}"] = round(float(u_ / d_), 2) if pd.notna(u_) and pd.notna(d_) and d_ > 0 else None
        mm.update({k: int(v.loc[d]) for k, v in mmc.items()})
        mm["read"] = mm_read(mm)
        row["mm"] = mm
        if ixc is not None and pd.notna(ixc.loc[d]):
            row["ix"] = round(float(ixc.loc[d]), 1)
            if pd.notna(ix50.loc[d]):
                row["ix50"] = round(float(ix50.loc[d]), 1)
            if pd.notna(ix200.loc[d]):
                row["ix200"] = round(float(ix200.loc[d]), 1)
            if dd_ok and pd.notna(dd25.loc[d]):
                row["dd"] = int(dd25.loc[d])
        rows.append(row)
        if d in dates[-LIST_DAYS:]:
            def top(mask, key, desc=True):
                v = key[mask].sort_values(ascending=not desc)
                return [[s, round(float(x), 1)] for s, x in v.items()]
            lists[row["d"]] = {"up45": top(up45, r1.loc[d]), "dn45": top(dn45, r1.loc[d], False),
                               "up20": top(up20, r5.loc[d]), "dn20": top(dn20, r5.loc[d], False), "hi52": top(hi, r1.loc[d])}
    rows.reverse()
    meta = {"distribution_days": "computed" if dd_ok else "not available (no index volume from the data source)"}
    return rows, lists, fresh, traded_all, meta


# ───────────────────────────── stocks.json ─────────────────────────────
def latest_stocks(P, traded_all, fresh, ind, comp, n500):
    C, V, Hh, Ll = P["C"], P["V"], P["H"], P["L"]
    Cf = C.ffill()
    d = C.index[-1]
    last5 = traded_all.iloc[-5:].any()
    close = Cf.iloc[-1]
    def ret(n):
        return (Cf.iloc[-1] / Cf.iloc[-1 - n] - 1) * 100 if len(Cf) > n else close * float("nan")
    rets = {n: ret(n) for n in (1, 5, 10, 20, 40, 60)}
    hi52 = Hh.ffill().iloc[-252:].max()
    off = (1 - close / hi52) * 100
    turn = (Cf * V.fillna(0)).iloc[-20:].mean() / 1e7                  # 20-day average daily turnover, Rs crore
    adr = ((Hh / Ll).iloc[-CFG["adr_days"]:].mean() - 1) * 100            # average daily range %
    rvol = V.iloc[-1] / V.iloc[-CFG["rvol_days"] - 1:-1].mean()           # today's volume / 50-day average
    hist = C.notna().sum()                                               # sessions of history (max ~500)
    nvalid = C.iloc[-253:].notna().sum()
    lock = (Hh.iloc[-1] == Ll.iloc[-1]) & ((C.iloc[-1] / Cf.iloc[-2] - 1).abs() * 100 >= 4.9)   # heuristic, see methodology
    lr = np.log(Cf)

    def perf_at(e):
        """Compounded RS performance: 2 x log-return of the latest 63 sessions + the three quarters before."""
        q = [lr.iloc[e - 63 * i] - lr.iloc[e - 63 * (i + 1)] for i in range(4)]
        return 2 * q[0] + q[1] + q[2] + q[3]

    def rs_at(at):
        if len(Cf) <= 253 + at:
            return pd.Series(dtype=float)
        e = -1 - at
        perf = perf_at(e)
        ok = last5 & comp & (nvalid >= CFG["rs_min_sessions"]) & (turn >= CFG["rs_min_turnover_cr"]) & (close >= CFG["rs_min_price"]) & perf.notna()
        p = perf[ok]
        return (p.rank(pct=True) * 98 + 1).clip(1, 99).round().astype(int) if len(p) else pd.Series(dtype=float)

    rs, rs_week, rs_10 = rs_at(0), rs_at(5), rs_at(CFG["rs_improve_sessions"])
    # new issues: 3-12 months of history, ranked among themselves on compounded return since listing (latest quarter double)
    young = last5 & comp & (hist >= CFG["new_issue_min_sessions"]) & (hist < CFG["rs_min_sessions"]) & (turn >= CFG["rs_min_turnover_cr"]) & (close >= CFG["rs_min_price"])
    first = Cf.apply(lambda s: s.dropna().iloc[0] if s.notna().any() else np.nan)
    q0 = lr.iloc[-1] - lr.iloc[-64]
    life = lr.iloc[-1] - np.log(first)
    perf_new = (q0 + life)[young].dropna()
    rs_new = (perf_new.rank(pct=True) * 98 + 1).clip(1, 99).round().astype(int) if len(perf_new) else pd.Series(dtype=float)
    # relative line vs the Nifty 500
    rel = {}
    if n500 is not None and n500.notna().sum() > 30:
        ratio = Cf.div(n500.ffill(), axis=0)
        k = CFG["rs_improve_sessions"]
        rel["x5"] = (ratio.iloc[-1] / ratio.iloc[-6] - 1) * 100
        rel["x5p"] = (ratio.iloc[-6] / ratio.iloc[-11] - 1) * 100
        rel["x10"] = (ratio.iloc[-1] / ratio.iloc[-1 - k] - 1) * 100
        rel["x10p"] = (ratio.iloc[-1 - k] / ratio.iloc[-1 - 2 * k] - 1) * 100
    asm, gsm = set(UNI.get("asm") or []), set(UNI.get("gsm") or [])
    series, band = UNI.get("series") or {}, UNI.get("band") or {}
    bits = {"1m": 1, "3m": 2, "6m": 4, "52": 8}
    out = {}
    for s in C.columns:
        if not bool(last5.get(s, False)) or pd.isna(close.get(s)) or not bool(comp.get(s, False)):
            continue
        hb = sum(b for k, b in bits.items() if bool(fresh["h" + k][s].iloc[-1]))
        lb = sum(b for k, b in bits.items() if bool(fresh["l" + k][s].iloc[-1]))
        f1 = lambda x: round(float(x), 1) if pd.notna(x) else None
        e = {"c": round(float(close[s]), 2), "i": ind.get(s, ""), "t": f1(turn[s]) or 0, "off": f1(off[s]),
             "adr": f1(adr[s]), "rv": round(float(rvol[s]), 2) if pd.notna(rvol[s]) and np.isfinite(rvol[s]) else None, "h": int(hist[s])}
        for n, r in rets.items():
            e["r%d" % n] = f1(r.get(s))
        if hb: e["hb"] = hb
        if lb: e["lb"] = lb
        if s in rs.index:
            e["rs"] = int(rs[s])
            if s in rs_week.index: e["rsw"] = int(rs_week[s])
            if s in rs_10.index: e["rs10"] = int(rs_10[s])
        if s in rs_new.index:
            e["rsn"] = int(rs_new[s])
        for k, ser in rel.items():
            if pd.notna(ser.get(s)): e[k] = f1(ser[s])
        flags = []
        if s in asm: flags.append("ASM")
        if s in gsm: flags.append("GSM")
        if series.get(s) in ("BE", "BZ"): flags.append("T2T")
        if bool(lock.get(s, False)): flags.append("LOCK?")
        if flags: e["fl"] = flags
        if band.get(s): e["band"] = band[s]
        out[s] = e
    inds = industry_turns(Cf, V, out)
    print(f"stocks.json: {len(out)} companies, {len(rs)} RS-rated, {len(rs_new)} new issues rated, {len(inds) - 1} industries, latest {d.date()}")
    return {"d": d.strftime("%Y-%m-%d"), "rsUniverse": int(len(rs)), "rsNewUniverse": int(len(rs_new)), "s": out, "ind": inds,
            "cfg": {k: CFG[k] for k in ("rs_min_turnover_cr", "rs_min_price", "rs_min_sessions", "new_issue_min_sessions", "rs_improve_sessions", "liquid_turnover_cr")}}


def industry_turns(Cf, V, out):
    """Per industry (3+ liquid companies): share above the 50 / 200-day now and 20 sessions ago, median returns,
    and the 20-day return equal-weighted vs turnover-weighted."""
    s50 = Cf.rolling(50, min_periods=50).mean()
    s200 = Cf.rolling(200, min_periods=200).mean()
    above50_now, above50_then = Cf.iloc[-1] > s50.iloc[-1], Cf.iloc[-21] > s50.iloc[-21]
    above200_now, above200_then = Cf.iloc[-1] > s200.iloc[-1], Cf.iloc[-21] > s200.iloc[-21]
    def r(n, at=-1):
        return (Cf.iloc[at] / Cf.iloc[at - n] - 1) * 100
    r20, r126, r126_then = r(20), r(126), r(126, -21)
    members = {}
    for sym, e in out.items():
        if e.get("i") and e.get("t", 0) >= 0.5:
            members.setdefault(e["i"], []).append(sym)
    allsyms = [s for a in members.values() for s in a]
    mkt = {"r20": float(r20[allsyms].median()), "r126": float(r126[allsyms].median())}
    res = {}
    for name, syms in members.items():
        if len(syms) < CFG["ind_min_companies"]:
            continue
        pct = lambda m: round(float(m[syms].mean()) * 100)
        w = pd.Series({s: out[s]["t"] for s in syms})
        rr = r20[syms]
        ok = rr.notna() & (w > 0)
        res[name] = {
            "n": len(syms), "a50": pct(above50_now), "a50p": pct(above50_then), "a200": pct(above200_now), "a200p": pct(above200_then),
            "r20": round(float(rr.median()), 1), "r126": round(float(r126[syms].median()), 1), "r126p": round(float(r126_then[syms].median()), 1),
            "r20eq": round(float(rr[ok].mean()), 1) if ok.any() else None,
            "r20w": round(float((rr[ok] * w[ok]).sum() / w[ok].sum()), 1) if ok.any() else None,
        }
    res["_market"] = {k: round(v, 1) for k, v in mkt.items()}
    return res


# ───────────────────────────── grading (forward, from the nightly setup archive) ─────────────────────────────
def grade(P):
    """Grade every setup in data/setup_history/*.json at 5 / 10 / 20 sessions.
    Rule (same as the site): the setup TRIGGERS on the first session that CLOSES at or above the trigger; entry = that
    close. After entry the stop is hit if a later session's low reaches it; exit = the stop, or the open if the
    session gapped below it. R = trigger - stop. Untriggered setups are counted (trigger rate) and expire."""
    files = sorted(glob.glob(os.path.join(DATA, "setup_history", "*.json")))
    C, H, L, O = P["C"], P["H"], P["L"], P["O"]
    dates = list(C.index)
    pos = {d.strftime("%Y-%m-%d"): i for i, d in enumerate(dates)}
    recs = []
    for f in files:
        snap = load_json(f, {})
        d0 = snap.get("date")
        if d0 not in pos:
            continue
        i0 = pos[d0]
        for row in snap.get("rows", []):
            s, T, S = row.get("symbol"), row.get("trigger"), row.get("stop")
            if s not in C.columns or not T or not S or S >= T:
                continue
            R = T - S
            for h in CFG["grade_horizons"]:
                if i0 + h >= len(dates):
                    continue
                g = {"date": d0, "h": h, "scanners": row.get("scanners") or [row.get("scanner")], "regime": snap.get("regime"),
                     "shortlist": bool(row.get("shortlist")), "triggered": False, "state": row.get("state") or "?"}
                entry = None
                for j in range(i0 + 1, i0 + h + 1):
                    c = C[s].iloc[j]
                    if pd.notna(c) and c >= T:
                        entry, je = float(c), j
                        break
                if entry is not None:
                    g.update(triggered=True, days=je - i0)
                    mfe = mae = 0.0
                    exitp = None
                    for j in range(je + 1, i0 + h + 1):
                        hi, lo, op = H[s].iloc[j], L[s].iloc[j], O[s].iloc[j]
                        if pd.notna(lo) and lo <= S:
                            exitp = float(min(op, S)) if pd.notna(op) else S
                            mae = min(mae, (exitp - entry) / R)
                            break
                        if pd.notna(hi): mfe = max(mfe, (float(hi) - entry) / R)
                        if pd.notna(lo): mae = min(mae, (float(lo) - entry) / R)
                    last = C[s].iloc[min(i0 + h, len(dates) - 1)]
                    g["stopped"] = exitp is not None
                    g["r"] = round(((exitp if exitp is not None else float(last)) - entry) / R, 2)
                    g["mfe"], g["mae"] = round(mfe, 2), round(mae, 2)
                recs.append(g)
    def agg(sel):
        n = len(sel); tr = [x for x in sel if x["triggered"]]
        if not n:
            return None
        return {"setups": n, "triggered": len(tr), "triggerRate": round(len(tr) / n * 100, 1),
                "hit1R": round(sum(1 for x in tr if x["mfe"] >= 1) / max(1, len(tr)) * 100, 1),
                "hit2R": round(sum(1 for x in tr if x["mfe"] >= 2) / max(1, len(tr)) * 100, 1),
                "stopped": round(sum(1 for x in tr if x["stopped"]) / max(1, len(tr)) * 100, 1),
                "avgR": round(sum(x["r"] for x in tr) / len(tr), 2) if tr else None,
                "expectancyPerSetup": round(sum(x["r"] for x in tr) / n, 2)}
    out = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "snapshots": len(files),
           "firstSnapshot": os.path.basename(files[0])[:10] if files else None, "byHorizon": {}}
    for h in CFG["grade_horizons"]:
        sel = [x for x in recs if x["h"] == h]
        by_scan, by_reg, by_state = {}, {}, {}
        for x in sel:
            by_state.setdefault(x["state"], []).append(x)
            for sc in x["scanners"]:
                by_scan.setdefault(sc, []).append(x)
            by_reg.setdefault(x["regime"] or "?", []).append(x)
        out["byHorizon"][str(h)] = {"all": agg(sel), "shortlist": agg([x for x in sel if x["shortlist"]]),
                                    "byScanner": {k: agg(v) for k, v in sorted(by_scan.items())},
                                    "byRegime": {k: agg(v) for k, v in sorted(by_reg.items())},
                                    "byState": {k: agg(v) for k, v in sorted(by_state.items())}}
    with open(os.path.join(DATA, "grading.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"grading.json: {len(files)} snapshots, {len(recs)} graded records")


# ───────────────────────────── validation of the breadth bands ─────────────────────────────
def validate(rows, P, comp, n500):
    """Forward 5 / 10 / 20-session returns of the Nifty 500 and of an equal-weight basket of companies, grouped by
    breadth band (<=40, 41-59, >=60) and by breadth-score decile. Uses only data available on each date (the
    breadth row for that date) and the index / prices after it. Overlapping windows: not independent samples."""
    C = P["C"]
    Cf = C.ffill()
    ew = (C.loc[:, comp[comp].index] / Cf.loc[:, comp[comp].index].shift(1) - 1).clip(-0.35, 0.35).mean(axis=1).fillna(0)
    ewi = (1 + ew).cumprod()
    ix = n500.ffill() if n500 is not None else None
    def score(r):
        return BR.read(r)["score"]                   # same read as the site
    idx = {d.strftime("%Y-%m-%d"): i for i, d in enumerate(C.index)}
    samples = []
    for r in rows:
        i = idx.get(r["d"])
        if i is None:
            continue
        s = {"d": r["d"], "score": score(r)}
        for h in (5, 10, 20):
            if i + h < len(C.index):
                s[f"ew{h}"] = (ewi.iloc[i + h] / ewi.iloc[i] - 1) * 100
                if ix is not None and pd.notna(ix.iloc[i]) and pd.notna(ix.iloc[i + h]):
                    s[f"ix{h}"] = (ix.iloc[i + h] / ix.iloc[i] - 1) * 100
        samples.append(s)
    def summ(sel):
        o = {"days": len(sel)}
        for h in (5, 10, 20):
            for k in ("ix", "ew"):
                v = [x[f"{k}{h}"] for x in sel if f"{k}{h}" in x]
                if v:
                    o[f"{k}{h}"] = {"n": len(v), "mean": round(float(np.mean(v)), 2), "median": round(float(np.median(v)), 2),
                                    "up": round(sum(1 for x in v if x > 0) / len(v) * 100, 1)}
        return o
    bands = {"Weak (<=40)": [x for x in samples if x["score"] <= 40], "Mixed (41-59)": [x for x in samples if 40 < x["score"] < 60],
             "Strong (>=60)": [x for x in samples if x["score"] >= 60]}
    srt = sorted(samples, key=lambda x: x["score"])
    deciles = []
    if len(srt) >= 50:
        for q in range(10):
            sel = srt[q * len(srt) // 10:(q + 1) * len(srt) // 10]
            deciles.append({"from": sel[0]["score"], "to": sel[-1]["score"], **summ(sel)})
    out = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "from": samples[-1]["d"] if samples else None,
           "to": samples[0]["d"] if samples else None, "sessions": len(samples),
           "bands": {k: summ(v) for k, v in bands.items()}, "deciles": deciles,
           "note": "Overlapping forward windows from about one year of history; a small sample, not a test of significance."}
    with open(os.path.join(DATA, "validation.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("validation.json:", json.dumps({k: v.get("days") for k, v in out["bands"].items()}))


# ───────────────────────────── main ─────────────────────────────
def main():
    syms = load_symbols()
    limit = int(os.environ.get("LIMIT", "0"))
    if limit:
        syms = syms[:limit]
    print(f"{len(syms)} symbols")
    P = download(syms)
    if P["C"].empty:
        print("No data downloaded", file=sys.stderr)
        sys.exit(1)
    ind = load_industries()
    breaks = corporate_action_breaks(P)
    cls = {s: classify(s, ind) for s in P["C"].columns}
    comp = pd.Series({s: cls[s] == "company" for s in P["C"].columns})
    n500, n500v = load_index("^CRSLDX", P["C"].index)
    rows, lists, fresh, traded_all, meta = compute(P, comp, n500, n500v)
    os.makedirs(DATA, exist_ok=True)
    counts = {}
    for v in cls.values():
        counts[v] = counts.get(v, 0) + 1
    out = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "universe": int(P["C"].shape[1]),
           "basis": "companies", "priceSource": SOURCE["prices"], "restated": RESTATED, "classes": counts, "freshRule": "intraday high/low, full window of history",
           **meta, "rows": rows, "lists": lists}
    BR.enrich(out)                                   # the ONE breadth read (score / word / % fields) every page uses
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    stocks = latest_stocks(P, traded_all, fresh, ind, comp, n500)
    stocks["updated"] = out["updated"]
    stocks["nonCompany"] = {s: c for s, c in cls.items() if c != "company"}
    with open(OUT_STOCKS, "w", encoding="utf-8") as f:
        json.dump(stocks, f, separators=(",", ":"))
    # data-quality report
    traded5 = P["C"].iloc[-5:].notna().any()
    nodata = [s for s in syms if s not in P["C"].columns]
    stale = [s for s in P["C"].columns if not bool(traded5.get(s, False))]
    q = {"updated": out["updated"], "symbols": len(syms), "withData": int(P["C"].shape[1]), "noData": nodata, "noRecentTrade": stale,
         "classes": counts, "nonCompanyExamples": {c: [s for s, k in cls.items() if k == c][:40] for c in set(cls.values()) if c != "company"},
         "corporateActionBreaks": breaks, "adjusted": "Yahoo Finance auto_adjust=True: open/high/low/close adjusted for splits and dividends; volume split-adjusted",
         "universeSources": UNI.get("sources") or "universe.json missing: fallback heuristic used",
         "unclassifiedTop": sorted([[s, e["t"]] for s, e in stocks["s"].items() if not e.get("i")], key=lambda x: -x[1])[:40]}
    with open(os.path.join(DATA, "quality.json"), "w", encoding="utf-8") as f:
        json.dump(q, f, separators=(",", ":"))
    print(f"Wrote breadth ({len(rows)} days, latest {rows[0]['d'] if rows else '-'}); classes {counts}; {len(breaks)} corporate-action breaks; {len(nodata)} no data")
    try:                                             # Step 4: tight-base momentum breakout screen (same prices)
        import tightbase as TBM
        tb = TBM.scan(P, comp)
        with open(os.path.join(DATA, "tightbase.json"), "w", encoding="utf-8") as f:
            json.dump(tb, f, separators=(",", ":"))
        print(f"tightbase.json: {len(tb['rows'])} rows of {tb['eligible']} companies with {TBM.CFG['MIN_BARS']}+ sessions")
    except Exception as e:
        print("tightbase failed:", repr(e), file=sys.stderr)
    try:
        grade(P)
    except Exception as e:
        print("grading failed:", repr(e), file=sys.stderr)
    try:
        validate(rows, P, comp, n500)
    except Exception as e:
        print("validation failed:", repr(e), file=sys.stderr)


if __name__ == "__main__":
    main()
