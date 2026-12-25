"""
The ONE breadth read. Every page (home, /market/, /setups/, /methodology/, the archive), the Step 4 regime gate and the
band validation take the score, the % above the averages and the Strong / Mixed / Weak word from the fields this
module writes into each row of data/breadth.json. Nothing else computes them.

  score  = round_half_up( ½ × exact % of companies above the 50-day + ½ × exact highs ÷ (highs + lows) × 100 )
  word   = Strong (>= 60) · Weak (<= 40) · Mixed in between            (bands NOT validated — see data/validation.json)

Run directly (python .github/workflows/breadth_read.py) it adds the fields to an existing data/breadth.json in place.
"""
import json
import math
import os

STRONG, WEAK = 60, 40


def half_up(x):
    return int(math.floor(x + 0.5))


def word_of(score):
    return "Strong" if score >= STRONG else "Weak" if score <= WEAK else "Mixed"


def _p(a, b):
    return a / max(1, a + b) * 100


def read(r):
    """Read fields for one breadth row (r needs a50/b50/h1m/l1m; the rest is optional)."""
    p50x, hlx = _p(r["a50"], r["b50"]), _p(r["h1m"], r["l1m"])
    out = {"p50x": round(p50x, 2), "hlx": round(hlx, 2), "p50": half_up(p50x), "hlp": half_up(hlx), "score": half_up(0.5 * p50x + 0.5 * hlx)}
    out["word"] = word_of(out["score"])
    for k in ("20", "200"):
        if r.get("a" + k) is not None and r.get("b" + k) is not None:
            out["p" + k] = half_up(_p(r["a" + k], r["b" + k]))
    if r.get("nL") is not None and r.get("a50L") is not None:
        lp, lh = _p(r["a50L"], r["b50L"]), _p(r["h1mL"], r["l1mL"])
        out["p50L"], out["scoreL"] = half_up(lp), half_up(0.5 * lp + 0.5 * lh)
    return out


def enrich(B):
    for r in B.get("rows") or []:
        if r.get("h1m") is not None and r.get("a50") is not None:
            r.update(read(r))
    B["readRule"] = "score = round_half_up(0.5 x exact % above 50-day + 0.5 x exact highs/(highs+lows) x 100); Strong >= 60, Weak <= 40"
    return B


if __name__ == "__main__":
    root = os.environ.get("GITHUB_WORKSPACE") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    p = os.path.join(root, "data", "breadth.json")
    B = enrich(json.load(open(p, encoding="utf-8")))
    with open(p, "w", encoding="utf-8") as f:
        json.dump(B, f, separators=(",", ":"))
    t = B["rows"][0]
    print("breadth_read:", t["d"], t["score"], t["word"], f"{t['p50']}% > 50-day", t["h1m"], "/", t["l1m"])
