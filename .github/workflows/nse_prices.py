"""
NSE bhavcopy price source (official end-of-day files, one per trading day) for the nightly breadth job.

  build_panel(symbols)  -> P = {"C","O","H","L","V": DataFrame dates x symbols}, split/bonus-adjusted
  index_series(name, index) -> (close, volume) of an NSE index (e.g. "Nifty 500") aligned to `index`

Files (cached in .cache/bhav/, restored between runs by actions/cache, so a normal night downloads one file):
  CM bhavcopy  https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip
  index closes https://nsearchives.nseindia.com/content/indices/ind_close_all_DDMMYYYY.csv

Adjustment: bhavcopy prices are raw (its "previous close" is NOT adjusted on a bonus / split ex-date — checked on
TECHM's 1:1 bonus, 30 Nov 2026). Splits, bonuses and consolidations come from NSE's corporate-actions list
(api/corporates-corporateActions, cached in .cache/bhav/ca.json): bonus a:b -> b / (a + b); face-value split from
Rs X to Rs Y -> Y / X. A factor is applied only if the ex-date price jump confirms it (so nothing is adjusted twice).
Every earlier price is multiplied by the product of later factors and volume divided by it. Securities are keyed by
ISIN, so a renamed symbol keeps its history. Any leftover >35% jump is still cut by fetch_breadth's integrity check.
Series kept: EQ, BE, BZ (main board) and SM, ST (SME); one row per security per day, in that order of preference.
"""
import gzip
import io
import os
import sys
import time
import zipfile
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd
import requests

ROOT = os.environ.get("GITHUB_WORKSPACE") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE = os.path.join(ROOT, ".cache", "bhav")
SERIES = {"EQ": 0, "BE": 1, "BZ": 2, "SM": 3, "ST": 4}
SESSIONS = 500                      # about two years, like the old Yahoo "2y" download
ADJ_TOL = 0.0005                    # previous-close mismatch below this is rounding, not a corporate action
HDR = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
       "Accept": "*/*", "Referer": "https://www.nseindia.com/"}
_S = requests.Session()
_S.headers.update(HDR)


def _get(url):
    for attempt in range(3):
        try:
            r = _S.get(url, timeout=30)
            if r.status_code == 200 and r.content:
                return r.content
            if r.status_code == 404:
                return None
            print(f"bhav {url.rsplit('/', 1)[-1]}: HTTP {r.status_code}", file=sys.stderr)
        except Exception as e:
            print(f"bhav {url.rsplit('/', 1)[-1]}: {e}", file=sys.stderr)
        time.sleep(2 * (attempt + 1))
    raise IOError("unreachable: " + url)


def _missing_path():
    return os.path.join(CACHE, "missing.txt")


def _missing():
    try:
        return set(open(_missing_path()).read().split())
    except FileNotFoundError:
        return set()


def _day(d):
    """Cached parsed rows for one day, or None if NSE has no file (holiday / not published yet)."""
    os.makedirs(CACHE, exist_ok=True)
    p = os.path.join(CACHE, f"{d:%Y%m%d}.csv.gz")
    if os.path.exists(p):
        return p
    key = f"{d:%Y%m%d}"
    if key in _missing():
        return None
    raw = _get(f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{key}_F_0000.csv.zip")
    if raw is None:
        if d < date.today() - timedelta(days=4):          # old and missing = a holiday / weekend; remember it
            with open(_missing_path(), "a") as f:
                f.write(key + "\n")
        return None
    z = zipfile.ZipFile(io.BytesIO(raw))
    df = pd.read_csv(z.open(z.namelist()[0]), dtype=str)
    df = df[df["SctySrs"].isin(SERIES)]
    out = pd.DataFrame({"sym": df["TckrSymb"], "isin": df["ISIN"], "ser": df["SctySrs"],
                        "o": df["OpnPric"], "h": df["HghPric"], "l": df["LwPric"], "c": df["ClsPric"], "pc": df["PrvsClsgPric"], "v": df["TtlTradgVol"]})
    with gzip.open(p, "wt") as f:
        out.to_csv(f, index=False)
    ix = _get(f"https://nsearchives.nseindia.com/content/indices/ind_close_all_{d:%d%m%Y}.csv")
    if ix:
        with gzip.open(os.path.join(CACHE, f"ix{key}.csv.gz"), "wb") as f:
            f.write(ix)
    return p


def _warm():
    for u in ("https://www.nseindia.com", "https://www.nseindia.com/companies-listing/corporate-filings-actions"):
        try:
            _S.get(u, timeout=15)
        except Exception as e:
            print("warm-up", e, file=sys.stderr)


def parse_factor(subject):
    """Price factor for one corporate action text, or None (dividends, rights, etc. are not adjusted)."""
    import re
    t = (subject or "").lower()
    m = re.search(r"bonus[^0-9]*(\d+)\s*:\s*(\d+)", t)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        return b / (a + b) if a > 0 and b > 0 else None
    if re.search(r"split|sub-?division|consolidat", t):
        m = re.search(r"(?:rs|re|inr)\.?\s*([\d.]+)\s*/?-?.*?to\s*(?:rs|re|inr)?\.?\s*([\d.]+)", t)
        if m:
            x, y = float(m.group(1)), float(m.group(2))
            return y / x if x > 0 and y > 0 and y != x else None
    return None


def corporate_actions(days_back=760):
    """[(symbol, exDate, factor, subject)] for splits / bonuses / consolidations over ~2 years (cached; last 60 days refreshed)."""
    import json
    os.makedirs(CACHE, exist_ok=True)
    p = os.path.join(CACHE, "ca.json")
    try:
        C = json.load(open(p))
    except Exception:
        C = {"from": None, "rows": {}}
    today = date.today()
    start = today - timedelta(days=days_back)
    have_from = date.fromisoformat(C["from"]) if C.get("from") else None
    spans, d = [], (start if not have_from or have_from > start else today - timedelta(days=60))
    while d <= today + timedelta(days=7):
        e = min(d + timedelta(days=89), today + timedelta(days=7))
        spans.append((d, e)); d = e + timedelta(days=1)
    _warm()
    ok = 0
    for a, b in spans:
        try:
            r = _S.get(f"https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date={a:%d-%m-%Y}&to_date={b:%d-%m-%Y}", timeout=30)
            j = r.json() if r.status_code == 200 else None
        except Exception as e:
            print("corporate actions", a, e, file=sys.stderr); j = None
        if not isinstance(j, list):
            continue
        ok += 1
        for x in j:
            sym, ex, sub = x.get("symbol"), x.get("exDate"), x.get("subject") or ""
            f = parse_factor(sub)
            if sym and ex and ex != "-" and f:
                C["rows"][f"{sym}|{ex}"] = [sym, ex, f, sub[:90]]
        time.sleep(0.5)
    if ok == len(spans):
        C["from"] = min(start, have_from or start).isoformat()
    with open(p, "w") as fh:
        json.dump(C, fh)
    out = []
    for sym, ex, f, sub in C["rows"].values():
        try:
            out.append((sym, pd.Timestamp(datetime.strptime(ex, "%d-%b-%Y")), f, sub))
        except Exception:
            pass
    print(f"corporate actions: {len(out)} splits / bonuses ({ok}/{len(spans)} NSE requests ok)", flush=True)
    return out


def trading_days(n=SESSIONS, end=None):
    """The last n NSE trading days with a bhavcopy, newest last (downloads what the cache lacks)."""
    d, out, misses = end or date.today(), [], 0
    t0, fetched = time.time(), 0
    while len(out) < n and misses < 45:
        # every calendar day: NSE holds special weekend sessions (Budget-day Saturdays, Diwali Muhurat trading);
        # skipping them would make the next day's previous close look like a split
        had = os.path.exists(os.path.join(CACHE, f"{d:%Y%m%d}.csv.gz"))
        p = _day(d)
        fetched += (not had and p is not None)
        if p:
            out.append((d, p)); misses = 0
        else:
            misses += 1
        d -= timedelta(days=1)
    print(f"bhavcopy: {len(out)} sessions {out[-1][0] if out else '-'}..{out[0][0] if out else '-'}, {fetched} downloaded in {time.time() - t0:.0f}s", flush=True)
    return out[::-1]


def build_panel(symbols, n=SESSIONS):
    days = trading_days(n)
    if len(days) < 260:
        raise RuntimeError(f"only {len(days)} bhavcopy sessions")
    frames = []
    for d, p in days:
        x = pd.read_csv(p, dtype={"sym": str, "isin": str, "ser": str})
        x["d"] = pd.Timestamp(d)
        frames.append(x)
    A = pd.concat(frames, ignore_index=True)
    for k in ("o", "h", "l", "c", "pc", "v"):
        A[k] = pd.to_numeric(A[k], errors="coerce")
    A["pri"] = A["ser"].map(SERIES)
    A = A.sort_values(["d", "isin", "pri"]).drop_duplicates(["d", "isin"], keep="first")
    # one name per security: the symbol it trades under on its latest day (renames keep their history)
    last = A.sort_values("d").drop_duplicates("isin", keep="last").set_index("isin")["sym"]
    want = set(symbols)
    keep = last[last.isin(want)]
    keep = keep[~keep.duplicated(keep="last")]
    A = A[A["isin"].isin(keep.index)]
    piv = {k: A.pivot(index="d", columns="isin", values=k).sort_index() for k in ("o", "h", "l", "c", "pc", "v")}
    C = piv["c"]
    prev = C.ffill().shift(1)                                    # our last close before each day
    # 1) NSE's own previous close, where it differs (rare: capital reductions etc.)
    f = piv["pc"] / prev
    f = f.where(C.notna() & prev.notna() & ((f - 1).abs() > ADJ_TOL) & (f > 0.02) & (f < 50))
    # 2) splits / bonuses from NSE's corporate-actions list, applied only when the ex-date jump confirms them
    sym2isin = {v: k for k, v in keep.items()}
    applied, skipped = 0, 0
    try:
        acts = corporate_actions()
    except Exception as e:
        print("corporate actions unavailable:", repr(e), file=sys.stderr); acts = []
    for sym, ex, fac, sub in acts:
        isin = sym2isin.get(sym)
        if isin is None or isin not in C.columns:
            continue
        pos = C.index.searchsorted(ex)
        if pos >= len(C.index) or pos == 0:
            continue
        d = C.index[pos]                                         # ex-date, or the next session the stock traded
        raw = C.at[d, isin] / prev.at[d, isin] if pd.notna(C.at[d, isin]) and pd.notna(prev.at[d, isin]) else None
        if raw is None or not (fac * 0.6 <= raw <= fac * 1.6):
            skipped += 1
            continue
        f.at[d, isin] = fac
        applied += 1
    events = int(f.notna().sum().sum())
    print(f"corporate actions applied {applied}, not confirmed by the price {skipped}", flush=True)
    F = f.fillna(1.0)
    M = F.iloc[::-1].cumprod().iloc[::-1].shift(-1).fillna(1.0)   # product of the factors strictly after each day
    out = {}
    for k, col in (("O", "o"), ("H", "h"), ("L", "l"), ("C", "c")):
        out[k] = (piv[col] * M).rename(columns=keep)
    out["V"] = (piv["v"] / M).rename(columns=keep)
    idx = pd.DatetimeIndex(C.index).normalize()
    for k in out:
        out[k].index = idx
    print(f"bhavcopy panel: {out['C'].shape[1]} symbols x {len(idx)} sessions, {events} split/bonus adjustments", flush=True)
    return out


def index_series(name, index):
    """Close and volume of an NSE index (official name, e.g. 'Nifty 500') from the cached daily index files."""
    rows = {}
    for p in sorted(os.listdir(CACHE)) if os.path.isdir(CACHE) else []:
        if not p.startswith("ix"):
            continue
        try:
            df = pd.read_csv(os.path.join(CACHE, p), compression="gzip")
            r = df[df["Index Name"].str.strip().str.lower() == name.lower()]
            if len(r):
                d = pd.Timestamp(datetime.strptime(p[2:10], "%Y%m%d"))
                rows[d] = (float(r["Closing Index Value"].iloc[0]), pd.to_numeric(r["Volume"].iloc[0], errors="coerce"))
        except Exception as e:
            print("index file", p, e, file=sys.stderr)
    if not rows:
        return None, None
    s = pd.DataFrame(rows, index=["c", "v"]).T.sort_index()
    return s["c"].reindex(index), s["v"].reindex(index)
