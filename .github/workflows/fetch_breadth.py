"""
Market breadth for NSE (like Manas Arora's daily breadth table).

Runs on GitHub Actions after the market closes. Downloads 2 years of daily prices from Yahoo
for every symbol in symbols.js and counts, for each of the last ~250 trading days:

  up45 / dn45     stocks up / down 4.5%+ that day
  up20 / dn20     stocks up / down 20%+ over 5 days
  a20 / b20       stocks closing above / below their 20-day average (also 50 and 200)
  hi52 / lo52     stocks closing at a 52-week high / low
  n               stocks that traded that day

Writes data/breadth.json (newest day first). For the last 10 days it also keeps the stock
lists behind the main counts, so the app can open their charts.

Also (like Manas Arora's Breadth Ledger):
  h1m/l1m, h6m/l6m, h52/l52   stocks trading past their 1-month / 6-month / 52-week high (low),
                              intraday high/low vs the previous N sessions
  thU / thD                   "monthly thrust": stocks up / down 25%+ in 20 sessions
and data/stocks.json for the latest day, one entry per stock: industry, returns over 1-60 days,
which highs/lows it made today, distance from the 52-week high, and an RS rating 1-99
(weighted 12-month performance, the latest 3 months counting double, ranked across liquid stocks).
"""
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

import pandas as pd
import yfinance as yf

ROOT = os.environ.get("GITHUB_WORKSPACE") or os.getcwd()
OUT = os.path.join(ROOT, "data", "breadth.json")
OUT_STOCKS = os.path.join(ROOT, "data", "stocks.json")
BATCH = int(os.environ.get("BATCH", "150"))
KEEP_DAYS = 250
LIST_DAYS = 10
FUND_RE = re.compile(r"ETF|BEES|IETF|BETF|LIQUID|LIQID|GILT|GSEC|NIFTY|SENSEX|^GROWW.|NEXT\d0|NXT\d0|MIDCAP|SMALLCAP|MID150|MID100|SML\d|SC250|MC150|N200|LOWVOL|LOVOL|MOMENTUM|MOM\d|MOMMID|NV20|EQUAL|MON100|MONQ50|MONIFTY|MAFANG|MASPTOP|HNGSNG|QUAL30|QUALITY30|VAL30|TOP\d|ADD$|CASE$|BETA$|INVIT|^GOLD\d|GOLD(BEES|ETF|CASE|BETA|ADD|AXIS|BND|IETF|360|HALF)|^[A-Z]{2,5}GOLD$|^SILVER|SILVER(BEES|ETF|CASE|BETA|ADD|AXIS|BND|IETF|AG|360|TUC)|SLVR$|^(HDFC|ICICI|SBI|MO|ABSL|AONE|IVZ|LICN|GROWW)(BSE|NIF|NIFTY|SML|MID|NEXT|PSU|PVT|QUAL|VALUE|GOLD|SILVER|LOWVOL|MOMENT|SENSEX|BANK|ALPHA|QUALITY|SMALL|PSE|DEFENCE|ENERGY|HEALTH|INFRA|METAL|OILGAS|REALTY|SERVICE|CAPITAL|IPO|MGF|NC|SBELIEF|TOUR|GSEC|10BANK|BANETF|LIQUID|NN50|MSCIN|TMMQ50|TOTAL)", re.I)
FILERS = set()      # symbols that file results with NSE: always real companies, never funds


def is_fund(sym, ind):
    """Index funds / ETFs are left out of the stock lists and the RS rating: no industry, no NSE results, fund-like name."""
    return not ind.get(sym) and sym not in FILERS and bool(FUND_RE.search(sym))


def load_symbols():
    src = open(os.path.join(ROOT, "symbols.js"), encoding="utf-8").read()
    return sorted(set(re.findall(r'\[\s*"([^"]+)"\s*,', src)))


def download(symbols):
    closes, vols, highs, lows = {}, {}, {}, {}
    fetch_batches(symbols, BATCH, closes, vols, highs, lows)
    # Yahoo throttles: retry whatever came back empty, in smaller batches with pauses
    for rnd, size in enumerate((60, 30, 15)):
        missing = [s for s in symbols if s not in closes]
        if len(missing) < 0.03 * len(symbols):
            break
        print(f"retry round {rnd + 1}: {len(missing)} symbols without data", flush=True)
        time.sleep(30 * (rnd + 1))
        fetch_batches(missing, size, closes, vols, highs, lows, pause=3 + 2 * rnd)
    return frames(closes, vols, highs, lows)


def fetch_batches(symbols, BATCH, closes, vols, highs, lows, pause=1):
    for i in range(0, len(symbols), BATCH):
        chunk = symbols[i:i + BATCH]
        tick = [s + ".NS" for s in chunk]
        for attempt in range(3):
            try:
                df = yf.download(tick, period="2y", interval="1d", group_by="ticker",
                                 auto_adjust=True, threads=True, progress=False)
                break
            except Exception as e:  # network / throttling
                print("retry", i, e, file=sys.stderr)
                time.sleep(10 * (attempt + 1))
        else:
            continue
        for s, t in zip(chunk, tick):
            try:
                sub = df[t] if isinstance(df.columns, pd.MultiIndex) else df
                c = sub["Close"].dropna()
                if len(c) < 30:
                    continue
                closes[s] = sub["Close"]
                vols[s] = sub["Volume"]
                highs[s] = sub["High"]
                lows[s] = sub["Low"]
            except Exception:
                pass
        print(f"{min(i + BATCH, len(symbols))}/{len(symbols)} downloaded, {len(closes)} with data", flush=True)
        time.sleep(pause)


def frames(closes, vols, highs, lows):
    C = pd.DataFrame(closes).sort_index()
    V = pd.DataFrame(vols).reindex(C.index)
    Hh = pd.DataFrame(highs).reindex(C.index)
    Ll = pd.DataFrame(lows).reindex(C.index)
    idx = pd.to_datetime(C.index)
    if idx.tz is not None:
        idx = idx.tz_localize(None)
    idx = idx.normalize()
    for X in (C, V, Hh, Ll):
        X.index = idx
    keep = ~C.index.duplicated(keep="last")
    return C[keep], V[keep], Hh[keep], Ll[keep]


def compute(C, V, Hh, Ll):
    traded = C.notna() & (V.fillna(0) > 0)
    # drop half-empty rows (holidays / bad Yahoo rows)
    good = traded.sum(axis=1) >= 0.5 * traded.sum(axis=1).max()
    C, V, Hh, Ll, traded = C[good], V[good], Hh[good], Ll[good], traded[good]
    Hh = Hh.where(Hh.notna(), C)
    Ll = Ll.where(Ll.notna(), C)
    # fresh highs / lows: today's intraday high (low) past the previous N sessions' highest high (lowest low)
    Hf, Lf = Hh.ffill(), Ll.ffill()
    fresh = {}
    for key, nwin in (("1m", 21), ("3m", 63), ("6m", 126), ("52", 252)):
        pmx = Hf.rolling(nwin, min_periods=int(nwin * 0.8)).max().shift(1)
        pmn = Lf.rolling(nwin, min_periods=int(nwin * 0.8)).min().shift(1)
        fresh["h" + key] = (Hh > pmx) & traded
        fresh["l" + key] = (Ll < pmn) & traded
    fcount = {k: v.sum(axis=1) for k, v in fresh.items()}
    Cf = C.ffill()
    r1 = (C / Cf.shift(1) - 1) * 100
    r5 = (C / Cf.shift(5) - 1) * 100
    r20 = (C / Cf.shift(20) - 1) * 100
    thU = ((r20 >= 25) & traded).sum(axis=1)
    thD = ((r20 <= -25) & traded).sum(axis=1)
    s20 = Cf.rolling(20, min_periods=20).mean()
    s50 = Cf.rolling(50, min_periods=50).mean()
    s200 = Cf.rolling(200, min_periods=200).mean()
    mx = Cf.rolling(252, min_periods=120).max()
    mn = Cf.rolling(252, min_periods=120).min()

    rows, lists = [], {}
    dates = C.index[-KEEP_DAYS:]
    for d in dates:
        t = traded.loc[d]
        c = C.loc[d]
        def cnt(mask):
            return int((mask & t).sum())
        up45 = (r1.loc[d] >= 4.5) & t
        dn45 = (r1.loc[d] <= -4.5) & t
        up20 = (r5.loc[d] >= 20) & t
        dn20 = (r5.loc[d] <= -20) & t
        hi = (c >= mx.loc[d]) & t
        lo = (c <= mn.loc[d]) & t
        row = {
            "d": d.strftime("%Y-%m-%d"),
            "n": int(t.sum()),
            "up45": int(up45.sum()), "dn45": int(dn45.sum()),
            "up20": int(up20.sum()), "dn20": int(dn20.sum()),
            "a20": cnt(c > s20.loc[d]), "b20": cnt(c <= s20.loc[d]),
            "a50": cnt(c > s50.loc[d]), "b50": cnt(c <= s50.loc[d]),
            "a200": cnt(c > s200.loc[d]), "b200": cnt(c <= s200.loc[d]),
            "hi52": int(hi.sum()), "lo52": int(lo.sum()),
            "h1m": int(fcount["h1m"].loc[d]), "l1m": int(fcount["l1m"].loc[d]),
            "h6m": int(fcount["h6m"].loc[d]), "l6m": int(fcount["l6m"].loc[d]),
            "h52": int(fcount["h52"].loc[d]), "l52": int(fcount["l52"].loc[d]),
            "thU": int(thU.loc[d]), "thD": int(thD.loc[d]),
        }
        rows.append(row)
        if d in dates[-LIST_DAYS:]:
            def top(mask, key, desc=True):
                v = key[mask].sort_values(ascending=not desc)
                return [[s, round(float(x), 1)] for s, x in v.items()]
            lists[row["d"]] = {
                "up45": top(up45, r1.loc[d]), "dn45": top(dn45, r1.loc[d], False),
                "up20": top(up20, r5.loc[d]), "dn20": top(dn20, r5.loc[d], False),
                "hi52": top(hi, r1.loc[d]),
            }
    rows.reverse()
    stocks = latest_stocks(C, V, Hh, traded, fresh)
    return rows, lists, stocks


def load_industries():
    try:
        d = json.load(open(os.path.join(ROOT, "data", "fundamentals.json"), encoding="utf-8"))["data"]
        FILERS.update(s for s, v in d.items() if "nseStale" in v or v.get("sales") or v.get("qEps") is not None)
        return {s: (v.get("industry") or v.get("sector") or "") for s, v in d.items()}
    except Exception as e:
        print("no fundamentals.json for industries:", e, file=sys.stderr)
        return {}


def load_index(ticker, index):
    """Daily closes of an index (e.g. ^CRSLDX = Nifty 500), aligned to the stock dates."""
    for attempt in range(3):
        try:
            df = yf.download(ticker, period="2y", interval="1d", auto_adjust=True, progress=False)
            c = df["Close"]
            if isinstance(c, pd.DataFrame):
                c = c.iloc[:, 0]
            c.index = pd.to_datetime(c.index)
            if c.index.tz is not None:
                c.index = c.index.tz_localize(None)
            c.index = c.index.normalize()
            c = c[~c.index.duplicated(keep="last")]
            return c.reindex(index)
        except Exception as e:
            print("index retry", ticker, e, file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    return None


def latest_stocks(C, V, Hh, traded, fresh):
    """One entry per stock for the latest day: returns, today's fresh highs/lows, % off the 52w high, RS 1-99."""
    ind = load_industries()
    Cf = C.ffill()
    d = C.index[-1]
    last5 = traded.iloc[-5:].any()
    close = Cf.iloc[-1]
    def ret(n):
        return (Cf.iloc[-1] / Cf.iloc[-1 - n] - 1) * 100 if len(Cf) > n else close * float("nan")
    rets = {n: ret(n) for n in (1, 5, 10, 20, 40, 60)}
    hi52 = Hh.ffill().iloc[-252:].max()
    off = (1 - close / hi52) * 100
    turn = (Cf * V.fillna(0)).iloc[-20:].mean() / 1e7          # avg daily turnover, Rs crore
    # RS rating: 12-month performance in four quarters, the latest quarter counting double
    nvalid = C.iloc[-253:].notna().sum()
    fund = pd.Series([is_fund(c, ind) for c in C.columns], index=C.columns)
    def rs_at(at):
        """RS rating as of `at` sessions back (0 = today), ranked within the same liquid universe."""
        if len(Cf) <= 253 + at:
            return pd.Series(dtype=float)
        e = -1 - at
        q = [Cf.iloc[e - 63 * i] / Cf.iloc[e - 63 * (i + 1)] - 1 for i in range(4)]
        perf = 2 * q[0] + q[1] + q[2] + q[3]
        liquid = last5 & ~fund & (nvalid >= 240) & (turn >= 1) & (close >= 10) & perf.notna()
        p = perf[liquid]
        return (p.rank(pct=True) * 98 + 1).clip(1, 99).round().astype(int) if len(p) else pd.Series(dtype=float)
    rs, rs_week = rs_at(0), rs_at(5)
    # relative strength vs the Nifty 500 (stock / index ratio): change this week and the week before
    n500 = load_index("^CRSLDX", C.index)
    rel_now = rel_prev = None
    if n500 is not None and n500.notna().sum() > 20:
        nf = n500.ffill()
        ratio = Cf.div(nf, axis=0)
        rel_now = (ratio.iloc[-1] / ratio.iloc[-6] - 1) * 100
        rel_prev = (ratio.iloc[-6] / ratio.iloc[-11] - 1) * 100
    bits = {"1m": 1, "3m": 2, "6m": 4, "52": 8}
    out = {}
    for s in C.columns:
        if not bool(last5.get(s, False)) or pd.isna(close.get(s)) or is_fund(s, ind):
            continue
        hb = sum(b for k, b in bits.items() if bool(fresh["h" + k][s].iloc[-1]))
        lb = sum(b for k, b in bits.items() if bool(fresh["l" + k][s].iloc[-1]))
        e = {"c": round(float(close[s]), 2), "i": ind.get(s, ""), "t": round(float(turn[s]), 1) if pd.notna(turn[s]) else 0,
             "off": round(float(off[s]), 1) if pd.notna(off[s]) else None}
        for n, r in rets.items():
            v = r.get(s)
            e["r%d" % n] = round(float(v), 1) if pd.notna(v) else None
        if hb:
            e["hb"] = hb
        if lb:
            e["lb"] = lb
        if s in rs.index:
            e["rs"] = int(rs[s])
            if s in rs_week.index:
                e["rsw"] = int(rs_week[s])           # RS rating a week (5 sessions) ago
        if rel_now is not None and pd.notna(rel_now.get(s)) and pd.notna(rel_prev.get(s)):
            e["x5"] = round(float(rel_now[s]), 1)    # vs Nifty 500, this week (%)
            e["x5p"] = round(float(rel_prev[s]), 1)  # vs Nifty 500, the week before
        out[s] = e
    inds = industry_turns(C, Cf, out, ind)
    print(f"stocks.json: {len(out)} stocks, {len(rs)} with an RS rating, {len(inds)} industries, latest {d.date()}")
    return {"d": d.strftime("%Y-%m-%d"), "rsUniverse": int(len(rs)), "s": out, "ind": inds}


def industry_turns(C, Cf, out, ind):
    """Per industry (3+ stocks): share above the 50 / 200-day average now and 20 sessions ago, median returns.
    The app uses it to spot improving (turnaround) industries: weak for months, now turning up."""
    s50 = Cf.rolling(50, min_periods=50).mean()
    s200 = Cf.rolling(200, min_periods=200).mean()
    above50_now = Cf.iloc[-1] > s50.iloc[-1]
    above50_then = Cf.iloc[-21] > s50.iloc[-21]
    above200_now = Cf.iloc[-1] > s200.iloc[-1]
    above200_then = Cf.iloc[-21] > s200.iloc[-21]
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
        if len(syms) < 3:
            continue
        pct = lambda m: round(float(m[syms].mean()) * 100)
        res[name] = {
            "n": len(syms),
            "a50": pct(above50_now), "a50p": pct(above50_then),
            "a200": pct(above200_now), "a200p": pct(above200_then),
            "r20": round(float(r20[syms].median()), 1),
            "r126": round(float(r126[syms].median()), 1),
            "r126p": round(float(r126_then[syms].median()), 1),
        }
    res["_market"] = {k: round(v, 1) for k, v in mkt.items()}
    return res


def main():
    syms = load_symbols()
    limit = int(os.environ.get("LIMIT", "0"))
    if limit:
        syms = syms[:limit]
    print(f"{len(syms)} symbols")
    C, V, Hh, Ll = download(syms)
    if C.empty:
        print("No data downloaded", file=sys.stderr)
        sys.exit(1)
    rows, lists, stocks = compute(C, V, Hh, Ll)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    out = {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "universe": int(C.shape[1]),
        "rows": rows,
        "lists": lists,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    stocks["updated"] = out["updated"]
    with open(OUT_STOCKS, "w", encoding="utf-8") as f:
        json.dump(stocks, f, separators=(",", ":"))
    print(f"Wrote {OUT}: {len(rows)} days, latest {rows[0]['d'] if rows else '-'}")


if __name__ == "__main__":
    main()
