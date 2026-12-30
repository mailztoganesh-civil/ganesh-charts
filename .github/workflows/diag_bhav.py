"""Diagnose the previous-close adjustment factors in the cached bhavcopy files."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd, numpy as np
import nse_prices as NP
days = NP.trading_days(500)
fr = []
for d, p in days:
    x = pd.read_csv(p, dtype={"sym": str, "isin": str, "ser": str}); x["d"] = pd.Timestamp(d); fr.append(x)
A = pd.concat(fr, ignore_index=True)
for k in ("c", "pc"): A[k] = pd.to_numeric(A[k], errors="coerce")
A["pri"] = A["ser"].map(NP.SERIES)
A = A.sort_values(["d", "isin", "pri"]).drop_duplicates(["d", "isin"], keep="first").sort_values(["isin", "d"])
A["prevc"] = A.groupby("isin")["c"].shift(1); A["prevser"] = A.groupby("isin")["ser"].shift(1); A["prevd"] = A.groupby("isin")["d"].shift(1)
A["f"] = A["pc"] / A["prevc"]
E = A[(A["f"] - 1).abs() > NP.ADJ_TOL].copy()
print("events", len(E), "securities", E["isin"].nunique())
print("series switch share", round((E["ser"] != E["prevser"]).mean(), 3))
print("by series", E["ser"].value_counts().head(8).to_dict())
gap = (E["d"] - E["prevd"]).dt.days
print("gap days quantiles", gap.quantile([.25, .5, .75, .9]).to_dict())
print("f quantiles", E["f"].quantile([.01, .05, .1, .25, .5, .75, .9, .95, .99]).round(4).to_dict())
print("abs(f-1) < 1%:", int(((E['f']-1).abs() < 0.01).sum()), " 1-5%:", int((((E['f']-1).abs() >= 0.01) & ((E['f']-1).abs() < 0.05)).sum()), " >=5%:", int(((E['f']-1).abs() >= 0.05).sum()))
print(E.sort_values("f").head(8)[["d", "sym", "ser", "prevser", "prevc", "pc", "c", "f"]].to_string())
print(E[(E["f"] - 1).abs() < 0.01].sample(min(12, len(E)), random_state=1)[["d", "sym", "ser", "prevser", "prevd", "prevc", "pc", "c", "f"]].to_string())
for s in ("RELIANCE", "TCS", "INFY"):
    print(s, E[E["sym"] == s][["d", "prevc", "pc", "f"]].to_string())
