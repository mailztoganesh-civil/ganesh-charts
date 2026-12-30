"""One-off probe: can GitHub Actions download NSE bhavcopy files, how fast, and what is in them."""
import collections
import io
import time
import zipfile
from datetime import date, timedelta

import requests

H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
     "Accept": "*/*", "Referer": "https://www.nseindia.com/"}
S = requests.Session()
S.headers.update(H)
try:
    S.get("https://www.nseindia.com", timeout=15)
except Exception as e:
    print("warm", e)
for d in (date(2026, 12, 30), date(2026, 12, 29), date(2026, 12, 24), date(2025, 1, 2)):
    for u in (f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip",
              f"https://archives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip",
              f"https://nsearchives.nseindia.com/content/indices/ind_close_all_{d:%d%m%Y}.csv"):
        t = time.time()
        try:
            r = S.get(u, timeout=30)
            print(d, u.split("/")[2], u.split("/")[-1], r.status_code, len(r.content), f"{time.time() - t:.1f}s")
            if r.status_code == 200 and u.endswith(".zip"):
                z = zipfile.ZipFile(io.BytesIO(r.content))
                lines = z.read(z.namelist()[0]).decode().splitlines()
                print("  ", lines[0][:420])
                print("   rows", len(lines))
                for l in lines[1:]:
                    if ",RELIANCE," in l or ",SANSERA," in l:
                        print("  ", l[:320])
                print("   series", collections.Counter(l.split(",")[8] for l in lines[1:]).most_common(14))
            elif r.status_code == 200:
                lines = r.text.splitlines()
                print("  ", lines[0][:300])
                print("  ", [l for l in lines if l.lower().startswith("nifty 500,")][:1])
        except Exception as e:
            print(d, u, "ERR", e)
t = time.time()
ok = n = 0
d = date(2026, 12, 30)
for k in range(30):
    dd = d - timedelta(days=k)
    if dd.weekday() > 4:
        continue
    n += 1
    r = S.get(f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{dd:%Y%m%d}_F_0000.csv.zip", timeout=30)
    ok += r.status_code == 200
print("batch", ok, "of", n, "files", f"{time.time() - t:.1f}s")
