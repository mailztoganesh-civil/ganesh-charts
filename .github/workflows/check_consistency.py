"""
Build-time assertion: the breadth read is IDENTICAL on every page for the same date.

Checks home, /market/, /sectors/, /stocks/, /setups/, /methodology/, the archive rows and data/setups.json against
data/breadth.json (written by breadth_read.py): breadth score, word, % above the 50-day, 1-month highs / lows, the
counted universe and the date. Exits 1 with every mismatch listed, so site.yml stops before committing and the run
shows red; yesterday's pages stay live.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import breadth_read as BR  # noqa: E402

ROOT = os.environ.get("GITHUB_WORKSPACE") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def n_in(v):
    s = str(int(v))
    if len(s) > 3:
        head, tail, parts = s[:-3], s[-3:], []
        while len(head) > 2:
            parts.insert(0, head[-2:]); head = head[:-2]
        if head: parts.insert(0, head)
        s = ",".join(parts + [tail])
    return s


def txt(h):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h)).strip()


def by_id(page, i):
    m = re.search(r'<([a-z0-9]+)[^>]*\bid="%s"[^>]*>(.*?)</\1>' % re.escape(i), page, re.S)
    return txt(m.group(2)) if m else None


def main():
    B = json.load(open(os.path.join(ROOT, "data", "breadth.json"), encoding="utf-8"))
    rows = [r for r in B["rows"] if r.get("h1m") is not None]
    t = rows[0]
    errs = []
    # 1. every archive row carries the read, and it is the read (not a stale copy)
    for r in rows:
        want = BR.read(r)
        for k in ("score", "word", "p50"):
            if r.get(k) != want[k]:
                errs.append(f"archive {r['d']}: {k} {r.get(k)} != {want[k]}")
    sc, word, p50, h, l, n = t["score"], t["word"], t["p50"], n_in(t["h1m"]), n_in(t["l1m"]), n_in(t["n"])
    y, m, d = t["d"].split("-"); date = f"{int(d)} {MON[int(m) - 1]} {y}"
    expect_step = {
        "rdDate": date, "rdScore": str(sc), "condPct": f"{sc}/100", "condWord": word, "rsP50": f"{p50}%", "rsHL": f"{h} / {l}",
    }
    for rel in ("index.html", "market/index.html", "sectors/index.html", "stocks/index.html", "setups/index.html"):
        p = os.path.join(ROOT, rel)
        if not os.path.exists(p):
            errs.append(f"{rel}: missing"); continue
        page = open(p, encoding="utf-8").read()
        for i, want in expect_step.items():
            got = by_id(page, i)
            if got != want:
                errs.append(f"{rel} #{i}: '{got}' != '{want}'")
        vm = by_id(page, "v_market") or ""
        if f"breadth score {sc}/100" not in vm or f"{h} stocks at a fresh 1-month high against {l}" not in vm or f"{p50}% are above the 50-day" not in vm:
            errs.append(f"{rel} #v_market: '{vm[:120]}'")
        for meta in re.findall(r'<meta (?:name|property)="(?:description|og:description|twitter:description)" content="([^"]*)"', page):
            if "breadth" in meta and f"breadth {sc}/100" not in meta:
                errs.append(f"{rel} meta: '{meta[:90]}'")
        up = by_id(page, "uniPulse") or ""
        if f"the {n} NSE-listed companies that traded on {date}" not in up:
            errs.append(f"{rel} #uniPulse: '{up[:90]}'")
        if re.search(r"every (NSE )?stock and ETF|stocks and ETFs that traded", page, re.I):
            errs.append(f"{rel}: old 'stocks and ETFs' copy still in the static HTML")
    mp = os.path.join(ROOT, "methodology", "index.html")
    if os.path.exists(mp):
        mt = txt(open(mp, encoding="utf-8").read())
        if f"Tonight: {n_in(t['a50'])} of {n_in(t['a50'] + t['b50'])} companies above the 50-day" not in mt or f"→ {sc}/100, {word}" not in mt or f"{h} highs vs {l} lows" not in mt:
            errs.append("methodology worked example does not match data/breadth.json")
        if f"Companies traded today {n}" not in mt:
            errs.append("methodology universe table: companies traded today != breadth n")
    else:
        errs.append("methodology/index.html missing")
    try:
        SU = json.load(open(os.path.join(ROOT, "data", "setups.json"), encoding="utf-8"))
        if SU.get("breadthDate") == t["d"] and (SU["regime"]["score"] != sc or SU["regime"]["word"] != word):
            errs.append(f"setups.json regime {SU['regime']} != breadth {sc} {word}")
        for m_, p_ in SU.get("perScanner", {}).items():
            parts = sum(p_.get(k, 0) for k in ("watching", "triggered", "fellBack", "extended", "study", "stale", "noTrigger"))
            if parts != p_["afterGate"]:
                errs.append(f"setups.json {m_}: states sum {parts} != after gate {p_['afterGate']}")
        for x in SU.get("shortlist", []):
            if x.get("state") == "triggered" and x["close"] < x["trigger"]:
                errs.append(f"setups.json {x['symbol']}: 'triggered' but close {x['close']} < trigger {x['trigger']}")
    except FileNotFoundError:
        pass
    if errs:
        print("CONSISTENCY CHECK FAILED (%d):" % len(errs))
        for e in errs[:60]:
            print("  -", e)
        sys.exit(1)
    print(f"consistency OK: {t['d']} breadth {sc}/100 {word}, {p50}% > 50-day, {h} / {l}, {n} companies — same on every page, archive and setups.json")


if __name__ == "__main__":
    main()
