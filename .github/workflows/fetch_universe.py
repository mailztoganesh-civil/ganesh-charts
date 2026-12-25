"""
Universe and surveillance lists from NSE, for the Step 4 tradability gate and the companies-only breadth.

Writes data/universe.json:
  companies   symbols in NSE's equity master (EQUITY_L.csv + SME list)  -> real companies
  etfs        symbols in NSE's ETF list                                  -> never a company
  series      symbol -> series (EQ, BE/BZ = trade-to-trade, RR = REIT, IV = InvIT, SM/ST = SME)
  band        symbol -> price band % (2, 5, 10, 20, or "No Band")
  asm / gsm   symbols under NSE additional / graded surveillance
  events      symbol -> upcoming board meetings (results etc.) and corporate actions (ex-dates)
  sources     what each list came from and whether it worked ("ok" / "unavailable")

Every source is optional: if NSE refuses one, the list is left empty and marked unavailable, and the site
says so instead of pretending. Run on GitHub Actions before fetch_breadth.py.
"""
import csv
import io
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import requests

ROOT = os.environ.get("GITHUB_WORKSPACE") or os.getcwd()
OUT = os.path.join(ROOT, "data", "universe.json")
HDR = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9", "Referer": "https://www.nseindia.com/",
}
S = requests.Session()
S.headers.update(HDR)


def warm():
    for u in ("https://www.nseindia.com", "https://www.nseindia.com/market-data/live-equity-market"):
        try:
            S.get(u, timeout=15)
        except Exception as e:
            print("warm-up failed:", e, file=sys.stderr)


def get(url, want="text"):
    for attempt in range(3):
        try:
            r = S.get(url, timeout=25)
            if r.status_code == 200 and r.content:
                return r.json() if want == "json" else r.text
            print(f"{url}: HTTP {r.status_code}", file=sys.stderr)
            if r.status_code in (401, 403):
                warm()
        except Exception as e:
            print(f"{url}: {e}", file=sys.stderr)
        time.sleep(3 * (attempt + 1))
    return None


def csv_rows(text):
    rd = csv.DictReader(io.StringIO(text))
    return [{(k or "").strip().upper(): (v or "").strip() for k, v in row.items()} for row in rd]


def main():
    warm()
    out = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "companies": [], "etfs": [], "series": {},
           "band": {}, "asm": [], "gsm": [], "events": {}, "sources": {}}
    src = out["sources"]
    # equity master: companies (main board + SME)
    comp = set()
    for name, url in (("equity_l", "https://archives.nseindia.com/content/equities/EQUITY_L.csv"),
                      ("sme_l", "https://archives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv")):
        t = get(url)
        rows = csv_rows(t) if t else []
        for r in rows:
            sym = r.get("SYMBOL")
            if sym:
                comp.add(sym)
                if r.get("SERIES"):
                    out["series"][sym] = r["SERIES"]
        src[name] = f"ok ({len(rows)})" if rows else "unavailable"
    out["companies"] = sorted(comp)
    # ETFs
    t = get("https://archives.nseindia.com/content/equities/eq_etfseclist.csv")
    etf = {r.get("SYMBOL") for r in (csv_rows(t) if t else []) if r.get("SYMBOL")}
    if not etf:
        j = get("https://www.nseindia.com/api/etf", "json")
        etf = {x.get("symbol") for x in (j or {}).get("data", []) if x.get("symbol")}
    out["etfs"] = sorted(etf)
    src["etfs"] = f"ok ({len(etf)})" if etf else "unavailable"
    # security list: series and price band (trade-to-trade, REIT/InvIT, circuit band)
    t = get("https://archives.nseindia.com/content/equities/sec_list.csv")
    rows = csv_rows(t) if t else []
    for r in rows:
        sym, ser, band = r.get("SYMBOL"), r.get("SERIES"), r.get("BAND")
        if not sym:
            continue
        if ser and (sym not in out["series"] or ser in ("BE", "BZ", "RR", "IV")):
            out["series"][sym] = ser
        if band:
            out["band"][sym] = band
    src["sec_list"] = f"ok ({len(rows)})" if rows else "unavailable"
    # surveillance
    for key, path in (("asm", "/api/reportASM"), ("gsm", "/api/reportGSM")):
        j = get("https://www.nseindia.com" + path, "json")
        syms = set()
        def walk(o):
            if isinstance(o, dict):
                if isinstance(o.get("symbol"), str):
                    syms.add(o["symbol"].strip())
                for v in o.values():
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        walk(j)
        out[key] = sorted(syms)
        src[key] = f"ok ({len(syms)})" if j is not None else "unavailable"
    # upcoming events: board meetings (results) and corporate actions (ex-dates) in the next ~30 days
    today = datetime.now(timezone.utc).date()
    ev = {}
    j = get("https://www.nseindia.com/api/event-calendar", "json")
    for x in (j if isinstance(j, list) else (j or {}).get("data", []) if j else []):
        sym, d, p = x.get("symbol"), x.get("date") or x.get("bm_date"), x.get("purpose") or x.get("bm_purpose") or "Board meeting"
        if sym and d:
            ev.setdefault(sym, []).append({"date": d, "what": p[:80]})
    src["event_calendar"] = f"ok ({sum(len(v) for v in ev.values())})" if j is not None else "unavailable"
    fr, to = today.strftime("%d-%m-%Y"), (today + timedelta(days=45)).strftime("%d-%m-%Y")
    j = get(f"https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date={fr}&to_date={to}", "json")
    n_ca = 0
    for x in (j if isinstance(j, list) else []):
        sym, d, p = x.get("symbol"), x.get("exDate"), x.get("subject") or "Corporate action"
        if sym and d and d != "-":
            ev.setdefault(sym, []).append({"date": d, "what": ("Ex-date: " + p)[:80]}); n_ca += 1
    src["corporate_actions"] = f"ok ({n_ca})" if j is not None else "unavailable"
    out["events"] = ev
    # trading holidays (for "valid until" dates)
    j = get("https://www.nseindia.com/api/holiday-master?type=trading", "json")
    hol = []
    for x in ((j or {}).get("CM") or []) if isinstance(j, dict) else []:
        try:
            hol.append(datetime.strptime(x.get("tradingDate", ""), "%d-%b-%Y").date().isoformat())
        except Exception:
            pass
    out["holidays"] = sorted(set(hol))
    src["holidays"] = f"ok ({len(hol)})" if hol else "unavailable"
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    # keep the last good lists if NSE refused everything tonight
    if not out["companies"] and os.path.exists(OUT):
        try:
            old = json.load(open(OUT, encoding="utf-8"))
            for k in ("companies", "etfs", "series", "band", "holidays"):
                if not out[k] and old.get(k):
                    out[k] = old[k]; src[k + "_carried"] = "carried over from " + old.get("updated", "?")
        except Exception:
            pass
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("universe.json:", json.dumps(src))


if __name__ == "__main__":
    main()
