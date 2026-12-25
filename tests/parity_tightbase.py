"""Parity: the member app's analyseTbase (app.js) and the site's tightbase.py give the same answer on the same prices.
Run: python3 tests/parity_tightbase.py   (needs node)"""
import json, os, random, subprocess, sys, datetime as dt
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, ".github", "workflows"))
import tightbase as T
random.seed(7)
cases = []
for n in range(800):
    L = random.choice([259, 261, 300, 420])
    p, c, h, l, v = 100.0, [], [], [], []
    drift = random.uniform(-0.002, 0.006); vol = random.uniform(0.005, 0.03)
    for k in range(L):
        if L - 70 <= k < L - 50: p *= 1 - random.uniform(0.003, 0.012)
        elif k >= L - 50: p *= 1 + random.uniform(-1, 1) * vol * max(0.1, (L - k) / 50) + 0.0015
        else: p *= 1 + drift + random.gauss(0, vol)
        hi, lo = p * (1 + random.uniform(0, vol)), p * (1 - random.uniform(0, vol))
        c.append(round(p, 4)); h.append(round(hi, 4)); l.append(round(lo, 4)); v.append(0 if random.random() < 0.02 else random.randint(20000, 3000000))
    d0 = dt.date(2025, 1, 1); ds = [(d0 + dt.timedelta(days=k)).isoformat() for k in range(L)]
    cases.append({"d": ds, "c": c, "h": h, "l": l, "v": v})
py = [T.scan_symbol(x["d"], x["c"], x["h"], x["l"], x["v"], x["d"][-1]) for x in cases]
js_src = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()
a, b = js_src.index("const TBASE_CFG"), js_src.index("// tonight's results come from the website")
prog = "const ymd = d => d.toISOString().slice(0,10);\n" + js_src[a:b] + """
const cases = JSON.parse(require('fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(x => { const c = x.d.map((d, i) => ({ date: new Date(d + 'T00:00:00Z'), open: x.c[i], high: x.h[i], low: x.l[i], close: x.c[i], volume: x.v[i] })); return analyseTbase(c); })));"""
out = subprocess.run(["node", "-e", prog], input=json.dumps(cases), capture_output=True, text=True)
if out.returncode: print(out.stderr); sys.exit(1)
js = json.loads(out.stdout)
keys = ["lane", "score", "points", "vcpPoints", "vcpFlags", "pivot20", "distPivot", "pct52wh", "range10", "range15", "range20", "range40", "contr10_20", "contr20_40", "atrRatio", "higherLow", "volRatio", "ret20", "ret60", "ret126", "toMa10", "turnoverCr", "low15", "lowFloat", "composite"]
bad = 0; kinds = {"rows": 0, "lanes": {}}
for i, (p_, j_) in enumerate(zip(py, js)):
    if (p_ is None) != (j_ is None):
        bad += 1; print("presence differs", i, p_ and p_["score"], j_ and j_["score"]); continue
    if p_ is None: continue
    kinds["rows"] += 1; kinds["lanes"][p_["lane"]] = kinds["lanes"].get(p_["lane"], 0) + 1
    for k in keys:
        x, y = p_.get(k), j_.get(k)
        if k in ("points", "vcpFlags"): x = [bool(z) for z in x]; y = [bool(z) for z in y]
        if isinstance(x, float) or isinstance(y, float):
            if x is None or y is None or abs(x - y) > 0.051: bad += 1; print("diff", i, k, x, y)
        elif x != y: bad += 1; print("diff", i, k, x, y)
print(f"{len(cases)} random series: {kinds} — {'IDENTICAL' if not bad else str(bad) + ' differences'}")
sys.exit(1 if bad else 0)
