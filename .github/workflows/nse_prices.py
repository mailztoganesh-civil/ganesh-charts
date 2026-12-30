"""
NSE bhavcopy price source (official end-of-day files, one per trading day) for the nightly breadth job.

  build_panel(symbols)  -> P = {"C","O","H","L","V": DataFrame dates x symbols}, split/bonus-adjusted
  index_series(name, index) -> (close, volume) of an NSE index (e.g. "Nifty 500") aligned to `index`

Files (cached in .cache/bhav/, restored between runs by actions/cache, so a normal night downloads one file):
  CM bhavcopy  https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip
  index closes https://nsearchives.nseindia.com/content/indices/ind_close_all_DDMMYYYY.csv

Adjustment: on an ex-date NSE publishes the previous close already adjusted for the split / bonus / rights. So for each
security (keyed by ISIN, which survives symbol renames) factor = NSE's previous close / our last close; every earlier
price is multiplied by the product of later factors and volume divided by it. No guessing from price jumps.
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
    f = piv["pc"] / prev
    f = f.where(C.notna() & prev.notna() & ((f - 1).abs() > ADJ_TOL) & (f > 0.02) & (f < 50))
    events = int(f.notna().sum().sum())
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
