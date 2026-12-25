"""Builds the public pages from site/index.template.html and the latest data files.

Writes index.html (step 1 open) and market/, sectors/, stocks/, setups/ index.html, with tonight's read
rendered as plain HTML so search engines and slow connections see real text, not "loading…".
Every number comes from data/breadth.json, data/stocks.json and data/scans.json — nothing is typed in.
Also writes sitemap.xml. Safe to run any time; on any error it leaves the existing pages untouched.
"""
import html, json, os, sys, datetime as dt

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SITE = "https://ganeshcharts.com"
VER = "10"
MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
# scanner modes shown on the site (must match SCANS in market.js)
SCAN_KEYS = ["ep", "bottom", "kell", "qulla", "tight", "vcp", "manas", "start", "startlive", "flag", "base", "india", "undercut", "smc", "rvol", "canslim"]


def load(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return json.load(f)


def fmt_date(d):
    y, m, dd = d.split("-")
    return f"{int(dd)} {MON[int(m) - 1]} {y}"


def n_in(v):
    """Indian digit grouping, like toLocaleString('en-IN')."""
    s = str(int(v)); neg = s.startswith("-"); s = s.lstrip("-")
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:]); head = head[:-2]
        if head: parts.insert(0, head)
        s = ",".join(parts + [tail])
    return ("-" if neg else "") + s


def pct(a, b):
    return round(a / max(1, a + b) * 100)


def market_read(r):
    p50 = pct(r["a50"], r["b50"])
    score = round(0.5 * p50 + 0.5 * pct(r["h1m"], r["l1m"]))
    return p50, score


WORD = {
    "Strong": ("s", "Breadth is broad: most stocks are above the 50-day and fresh highs lead lows. Conditions favour pressing quality breakouts.",
               "Conditions favour pressing quality breakouts."),
    "Weak": ("w", "Lows outnumber highs and most stocks sit below the 50-day. Protect capital — smaller size, fewer trades.",
             "Protect capital: smaller size, fewer trades, only the very best setups."),
    "Mixed": ("m", "A split tape. Be selective: focus on leaders with high RS and industries making fresh highs.",
              "Be selective: leaders with high RS in leading industries only."),
}


def word_of(score):
    return "Strong" if score >= 60 else "Weak" if score <= 40 else "Mixed"


def compute():
    B, S, SC = load("data/breadth.json"), load("data/stocks.json"), load("data/scans.json")
    R = [r for r in B["rows"] if r.get("h1m") is not None]
    t = R[0]
    p50, score = market_read(t)
    word = word_of(score)
    cls, gloss, advice = WORD[word]
    cmp = ""
    if len(R) > 1:
        _, ps = market_read(R[1])
        cmp = f"Breadth {score}, was {ps} on {fmt_date(R[1]['d'])}."
    st = S["s"]
    rs90 = sum(1 for e in st.values() if (e.get("rs") or 0) >= 90)
    # industries: 3+ companies, ranked by share at a 3-month high (same rule as market.js renderInd)
    by = {}
    for s, e in st.items():
        if e.get("i"):
            by.setdefault(e["i"], []).append(e)
    lead = []
    for i, a in by.items():
        if len(a) < 3:
            continue
        p3 = sum(1 for e in a if (e.get("hb") or 0) & 14) / len(a) * 100
        p1 = sum(1 for e in a if e.get("hb")) / len(a) * 100
        if p1 > 0:
            lead.append((p3, p1, i))
    lead.sort(key=lambda x: (-x[0], -x[1]))
    # turnaround industries, default gain 15 (same rule as market.js renderTurn)
    I = S.get("ind") or {}
    m = I.get("_market") or {"r20": 0, "r126": 0}
    turn = []
    for i, x in I.items():
        if i == "_market":
            continue
        gain, rel = x["a50"] - x["a50p"], x["r20"] - m["r20"]
        if (x["r126p"] < m["r126"] or x["a50p"] <= 40) and gain >= 15 and rel > 0:
            turn.append((gain + 2 * rel, i))
    turn.sort(reverse=True)
    # RS improving (same rule as market.js renderRsUp defaults: up 5+, now 50+, turnover 1 Cr+)
    rsu = sum(1 for e in st.values() if e.get("x5") is not None and e.get("rsw") is not None and e["x5"] > 0 and e["x5"] > e.get("x5p", 0)
              and e["rs"] - e["rsw"] >= 5 and e["rs"] >= 50 and (e.get("t") or 0) >= 1)
    mom = sum(1 for e in st.values() if (e.get("r20") is not None and e["r20"] >= 20) and (e.get("t") or 0) >= 1)
    modes = SC.get("modes") or {}
    n = lambda k: len((modes.get(k) or {}).get("results") or [])
    scanned = SC.get("scanned", 0) - SC.get("noData", 0)
    nscan = sum(1 for k in SCAN_KEYS if k in modes)
    hl = f"{n_in(t['h1m'])} / {n_in(t['l1m'])}"
    lead3 = ", ".join(html.escape(x[2]) for x in lead[:3])
    turn3 = ", ".join(html.escape(x[1]) for x in turn[:3])
    v = {
        "date": fmt_date(t["d"]), "word": word, "wordCls": cls, "score": str(score), "gloss": gloss, "cmp": cmp,
        "p50": str(p50), "p50Cls": "up" if p50 >= 50 else "down", "hl": hl, "hlCls": "up" if t["h1m"] >= t["l1m"] else "down",
        "turn": str(len(turn)), "rs90": n_in(rs90), "nscan": str(nscan),
        "b_market": word, "b_sectors": f"{len(turn)} turning", "b_stocks": f"{n_in(rs90)} at RS 90+", "b_setups": "Tonight's scans",
        "v_market": f"<b>{word}</b> — breadth score {score}/100. {n_in(t['h1m'])} stocks at a fresh 1-month high against {n_in(t['l1m'])} at a 1-month low, and {p50}% are above the 50-day. {advice}",
        "v_sectors": (f"Leading now: <b>{lead3}</b>. " if lead3 else "") + (f"Turning around: <b>{turn3}</b>" if turn3 else "No industry is turning around yet")
                     + (f" and {len(turn) - 3} more" if len(turn) > 3 else "") + ". Look for your stocks inside these groups.",
        "v_stocks": f"<b>{n_in(rs90)}</b> stocks have an RS rating of 90+, <b>{n_in(rsu)}</b> improved their RS this week and <b>{n_in(mom)}</b> are up 20%+ in a month. Leaders come from these lists.",
        "v_setups": f"{nscan} scanners run on the {n_in(scanned)} NSE symbols with price data on {fmt_date(SC.get('dataDate', t['d']))}: <b>{n('ep')}</b> episodic pivots, <b>{n('bottom')}</b> bottoms, <b>{n('kell')}</b> first bases after the turn, <b>{n('qulla')}</b> Qullamaggie setups, <b>{n('tight')}</b> tight near highs and more. In a {word.lower()} market, take only the best.",
    }
    return v, t["d"]


PAGES = {
    "": ("market", "Ganesh Charts · Tonight's NSE market read", "/"),
    "market": ("market", "Step 1 · Market breadth tonight — Ganesh Charts", "/market/"),
    "sectors": ("sectors", "Step 2 · Leading and turnaround industries — Ganesh Charts", "/sectors/"),
    "stocks": ("stocks", "Step 3 · Relative-strength leaders — Ganesh Charts", "/stocks/"),
    "setups": ("setups", "Step 4 · Tonight's breakout setups — Ganesh Charts", "/setups/"),
}


CONTACT_LABEL = {"telegram": "Telegram", "whatsapp": "WhatsApp", "email": "Email", "x": "X", "youtube": "YouTube"}


def contact_html(m):
    """A configured link, or a 'coming soon' chip while site/config.json still holds the YOUR_… placeholder."""
    import re
    key = m.group(1)
    cfg = json.load(open(os.path.join(ROOT, "site", "config.json"), encoding="utf-8")).get("contact", {})
    url = (cfg.get(key) or "").strip()
    label = CONTACT_LABEL.get(key, key)
    if not url or url.startswith("YOUR_"):
        return f'<span class="cbtn" aria-disabled="true" title="{label}: coming soon">{label} <small>· soon</small></span>'
    href = ("mailto:" + url) if key == "email" and not url.startswith("mailto:") else url
    ext = "" if href.startswith("mailto:") else ' target="_blank" rel="noopener"'
    return f'<a class="cbtn" href="{html.escape(href)}"{ext}>{label}</a>'


def main():
    import re
    v, d = compute()
    tpl = open(os.path.join(ROOT, "site", "index.template.html"), encoding="utf-8").read()
    tpl = re.sub(r'<a class="cbtn" data-contact="(\w+)">[^<]*</a>', contact_html, tpl)
    share = f"Tonight: {v['word']}, breadth {v['score']} — Ganesh Charts"
    out = {}
    for slug, (tab, title, path) in PAGES.items():
        desc = {
            "market": f"Data to {v['date']}: market {v['word'].lower()}, breadth {v['score']}/100, {v['p50']}% of NSE stocks above the 50-day, {v['hl']} fresh 1-month highs vs lows. A free 4-step nightly read for swing traders.",
            "sectors": f"Data to {v['date']}: industries where NSE fresh highs cluster and {v['turn']} turnaround industries. Step 2 of the Ganesh Charts nightly read.",
            "stocks": f"Data to {v['date']}: {v['rs90']} NSE stocks at RS 90+, broad momentum and RS improving this week. Step 3 of the Ganesh Charts nightly read.",
            "setups": f"Data to {v['date']}: tonight's NSE breakout setups from {v['nscan']} scanners — episodic pivots, bottoms, Kell, Qullamaggie, VCP and more, with triggers and risk.",
        }[tab]
        ld = {"@context": "https://schema.org", "@graph": [
            {"@type": "WebSite", "name": "Ganesh Charts", "url": SITE + "/"},
            {"@type": "WebApplication", "name": "Ganesh Charts", "url": SITE + path, "applicationCategory": "FinanceApplication",
             "operatingSystem": "Any (web browser)", "isAccessibleForFree": True, "dateModified": d,
             "description": "Free end-of-day NSE market dashboard for swing traders: breadth, industry leadership, RS leaders and nightly breakout setups.",
             "offers": {"@type": "Offer", "price": "0", "priceCurrency": "INR"}}]}
        page = tpl
        rep = dict(v)
        rep.update({"tab": tab, "title": html.escape(title), "desc": html.escape(desc), "canonical": SITE + path, "ogTitle": html.escape(share),
                    "jsonld": json.dumps(ld).replace("</", "<\\/"), "ver": VER})
        for k in PAGES:
            if k:
                rep["hid_" + k] = "" if k == tab else " hidden"
        for k, val in rep.items():
            page = page.replace("{{" + k + "}}", val)
        if "{{" in page:
            raise ValueError("unfilled placeholder: " + page[page.index("{{"):page.index("{{") + 30])
        out["index.html" if not slug else f"{slug}/index.html"] = page
    for rel, page in out.items():
        p = os.path.join(ROOT, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(page)
    urls = ["/", "/market/", "/sectors/", "/stocks/", "/setups/", "/methodology/"]
    sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for u in urls:
        if u == "/methodology/" and not os.path.exists(os.path.join(ROOT, "methodology", "index.html")):
            continue
        sm.append(f"  <url><loc>{SITE}{u}</loc><lastmod>{d}</lastmod><changefreq>daily</changefreq></url>")
    sm.append("</urlset>")
    with open(os.path.join(ROOT, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write("\n".join(sm) + "\n")
    print("built", ", ".join(out), "· data", d, "·", share)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:                       # never break the nightly data jobs
        print("build_site: skipped —", repr(e))
        sys.exit(0 if os.environ.get("GITHUB_ACTIONS") else 1)
