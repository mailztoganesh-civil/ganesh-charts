"""Recompute only data/tightbase.json (Step 4 pre-breakout screen) with the breadth job's own download and cleaning.
Breadth, RS and every other data file are left untouched. Run by tightbase.yml (manual)."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd  # noqa: E402
import fetch_breadth as FB  # noqa: E402
import tightbase as TBM  # noqa: E402

P = FB.download(FB.load_symbols())
ind = FB.load_industries()
FB.corporate_action_breaks(P)
comp = pd.Series({s: FB.classify(s, ind) == "company" for s in P["C"].columns})
tb = TBM.scan(P, comp)
with open(os.path.join(FB.DATA, "tightbase.json"), "w", encoding="utf-8") as f:
    json.dump(tb, f, separators=(",", ":"))
L = [r["lane"] for r in tb["rows"].values()]
print(f"tightbase.json {tb['date']}: {L.count('POOL')} in pool, {L.count('TRIGGERED')} triggered, of {tb['eligible']} companies")
