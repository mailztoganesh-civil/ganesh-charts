/* Ganesh Charts — public, read-only NSE market read. Reads /data/breadth.json, stocks.json, scans.json
 * (written every weekday evening by the repo's GitHub Actions). The pages are pre-built with tonight's read
 * (.github/workflows/build_site.py); this script fills in the interactive parts and keeps the numbers live.
 * No storage needed except the theme choice. */
"use strict";
const $ = id => document.getElementById(id);
let B = null, S = null, SC = null;
let btShown = 20, hlWin = "1m", hlRange = 63, indShown = 15, rsShown = 60;
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const fmtD = d => { const [y, m, dd] = d.split("-"); return `${+dd} ${MON[+m - 1]} ${y}`; };      // 24 Dec 2026
const fmtS = d => { const [, m, dd] = d.split("-"); return `${+dd} ${MON[+m - 1]}`; };             // chart axis only
const sgn = v => (v > 0 ? "+" : "") + v;
const nIN = v => (+v).toLocaleString("en-IN");
const css = (n, f) => (getComputedStyle(document.documentElement).getPropertyValue(n).trim() || f);
const tv = s => `https://www.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(s)}`;

// company names from the NSE symbol list (symbols.js, loaded before this file)
const NAME = (() => { const m = {}; try { for (const [s, n] of NSE_SYMBOLS) m[s] = n.replace(/\s+limited$/i, "").replace(/\s+ltd\.?$/i, ""); } catch {} return m; })();
const coName = s => { const n = NAME[s] || ""; return n && n.replace(/[^a-z0-9]/gi, "").toUpperCase() !== s.replace(/[^a-z0-9]/gi, "").toUpperCase() ? n : ""; };

// members (this device has the app's access key) open stocks in their own Ganesh Charts chart, with ‹ › through the list;
// visitors open TradingView in a new tab (marked ↗)
const MEMBER = (() => { try { return !!localStorage.getItem("gc:apiKey"); } catch { return false; } })();
function stockLink(a, sym, list) {
  const nm = coName(sym);
  if (MEMBER) {
    const L = (list && list.length ? list : [sym]).slice(0, 300);
    a.href = `/app.html#chart=${encodeURIComponent(sym)}&list=${encodeURIComponent(L.join(","))}`;
    a.title = nm ? `${nm} — open in your Ganesh Charts app` : "Open in your Ganesh Charts app";
  } else {
    a.href = tv(sym); a.target = "_blank"; a.rel = "noopener"; a.classList.add("ext");
    a.title = `${nm ? nm + " — " : ""}opens TradingView in a new tab`;
  }
  return a;
}
const BITS = { "1m": 1, "3m": 2, "6m": 4, "52": 8 };
const WIN = { "1m": ["h1m", "l1m", "1-month"], "6m": ["h6m", "l6m", "6-month"], "52": ["h52", "l52", "52-week"] };

/* ── glossary: tap / hover / focus any dotted term ── */
const GLOSS = {
  "breadth score": ["Breadth score (0–100)", "Half from the share of stocks above their 50-day average, half from fresh 1-month highs ÷ (highs + lows). 60+ = Strong, 40 or less = Weak, in between = Mixed."],
  "RS": ["RS rating (1–99)", "Relative strength: each liquid company's 12-month return ranked against all others, the latest 3 months counting double. 99 = it beat 99% of them."],
  "Monthly thrust": ["Monthly thrust", "Stocks up 25%+ in the last 20 sessions minus stocks down 25%+. Strongly positive = momentum is broad; negative = most big moves are down."],
  "Up / down 4.5%": ["Up / down 4.5%", "How many stocks rose (fell) 4.5% or more in a single day — a quick read of buying versus selling pressure."],
  "IB": ["IB · inside bar", "Today's high is below yesterday's high and today's low is above yesterday's low: a pause that often comes before a move. Trigger = the prior bar's high."],
  "IB2": ["IB2 · two inside bars", "Two inside bars in a row — an even tighter pause. Trigger = the prior bar's high, stop = its low."],
  "Purple dot": ["Purple dot", "A strong up day on unusually heavy volume (high relative volume) that closes above a recent base. On charts it is drawn as a purple dot; here it is written out."],
  "Watch": ["Watch · score", "Manas Arora 'strong start' watchlist score, 0–100: a tight, quiet last few days, near the 21-day EMA and the high, on drying volume, from a stock that has made strong starts before. Higher = better candidate for the next session."],
  "Smart Money": ["Smart Money (CHoCH + gap)", "CHoCH = change of character: after a downtrend, price breaks above its last swing high. The plan is to buy a pullback into the gap (fair value gap) or order block that move left behind."],
  "VCP": ["VCP · volatility contraction pattern", "Mark Minervini: in a Stage-2 uptrend, each pullback inside the base is smaller than the one before and volume dries up — then price breaks the pivot."],
  "Qullamaggie": ["Qullamaggie", "Kristjan Kullamägi's swing setups: a big prior move, then a tight, orderly base above rising short-term averages; the trigger is the break of the base high."],
  "Manas": ["Manas Arora setups", "Momentum leaders: A = breakout from a tight base, B = pullback to the 10 / 21-day EMA, C = reversal confirmation. The watchlist lists strong-start candidates for the next session; 'entries' are strong starts from the last 3 days."],
  "Episodic pivot": ["Episodic pivot (EP)", "Pradeep Bonde (Stockbee): a neglected stock jumps on a surprise — earnings, news — with the biggest volume in months. Delayed EP (DEP) = it rests above the EP-day low, then breaks out later."],
  "Kell": ["First base after the turn", "Oliver Kell's cycle: a beaten-down stock turns up through its 9 / 21 / 50-day EMAs and forms its first or second base."],
  "CAN SLIM": ["CAN SLIM", "William O'Neil: strong current and annual earnings growth, a new high, leadership and institutional demand — near a buy point (pivot)."],
  "Bottom finder": ["Bottom finder", "A stock that fell in steps (bases) reaches its 4th base, or has a selling climax — the sharpest fall on the highest volume. Trigger = the base high, stop = its low."],
  "Undercut": ["Undercut & rally", "Price dips below a support level, then reclaims it — trapping late sellers."],
  "RVOL": ["Relative volume (RVOL)", "Today's volume ÷ its 50-day average. 2× or more = unusual interest."],
  "Flag": ["Flag", "A short, tight drift sideways or down after a sharp rise (the pole). Trigger = the flag's high."],
  "Tight": ["Tight near highs", "The last few days trade in a narrow range just under the high — the breakout is anticipated before it happens."],
  "Trigger": ["Trigger", "The price at which a setup would be confirmed — usually the base or pivot high. It is not a recommendation to buy."],
  "Risk": ["Risk", "Distance from the trigger down to the scanner's own stop, in %. Smaller = a tighter setup."],
  "India": ["India momentum", "High-momentum Indian stocks trading close to their highs in a tight range."],
  "Bases": ["Bases (cup / flat)", "Classic consolidation shapes near the pivot: a rounded cup or a flat base."],
};
function termKey(t) {
  if (/^IB2\b/.test(t)) return "IB2"; if (/^IB\b/.test(t)) return "IB";
  if (/^Purple dot/.test(t)) return "Purple dot"; if (/^Watch\b/.test(t)) return "Watch";
  if (/CHoCH|In the gap|Bought ·/.test(t)) return "Smart Money"; if (/\bDEP\b|\bEP\b/.test(t)) return "Episodic pivot";
  if (/^RVOL/.test(t)) return "RVOL"; return null;
}
function termEl(text, key) {
  const s = el("span", "term", text); s.dataset.term = key; s.tabIndex = 0; return s;
}
const tip = $("tip"); let tipPinned = null;
function showTip(t) {
  const g = GLOSS[t.dataset.term]; if (!g) return;
  tip.innerHTML = ""; tip.append(el("b", null, g[0]), document.createTextNode(g[1])); tip.hidden = false;
  t.setAttribute("aria-describedby", "tip");
  const r = t.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  let x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8), y = r.bottom + 8;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 8);
  tip.style.left = `${x}px`; tip.style.top = `${y}px`;
}
function hideTip() { tip.hidden = true; document.querySelectorAll("[aria-describedby=tip]").forEach(e => e.removeAttribute("aria-describedby")); tipPinned = null; }
document.addEventListener("pointerover", e => { const t = e.target.closest("[data-term]"); if (t && e.pointerType === "mouse" && !tipPinned) showTip(t); });
document.addEventListener("pointerout", e => { const t = e.target.closest("[data-term]"); if (t && e.pointerType === "mouse" && !tipPinned) hideTip(); });
document.addEventListener("focusin", e => { const t = e.target.closest("[data-term]"); if (t) showTip(t); });
document.addEventListener("focusout", e => { if (e.target.closest("[data-term]") && !tipPinned) hideTip(); });
document.addEventListener("click", e => {
  const t = e.target.closest("[data-term]");
  if (t) { e.preventDefault(); e.stopPropagation(); if (tipPinned === t) hideTip(); else { showTip(t); tipPinned = t; } return; }
  if (!tip.hidden && !e.target.closest("#tip")) hideTip();
}, true);
document.addEventListener("keydown", e => { if (e.key === "Escape") hideTip(); });
addEventListener("scroll", () => { if (!tip.hidden && !tipPinned) hideTip(); }, { passive: true });

// theme: follows the device unless the visitor picks one
(() => { try { const t = localStorage.getItem("gm:theme"); if (t) document.documentElement.dataset.theme = t; } catch {} })();
$("themeBtn").onclick = () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const t = dark ? "light" : "dark"; document.documentElement.dataset.theme = t;
  try { localStorage.setItem("gm:theme", t); } catch {}
  renderAll();
};

// walkthrough video in a dialog
(() => {
  const d = $("vidDlg"), v = $("vidEl");
  $("vidOpen").onclick = () => { v.preload = "auto"; if (d.showModal) d.showModal(); else d.setAttribute("open", ""); v.play().catch(() => {}); };
  const close = () => { v.pause(); if (d.close) d.close(); else d.removeAttribute("open"); };
  $("vidClose").onclick = close; d.addEventListener("close", () => v.pause());
  d.addEventListener("click", e => { if (e.target === d) close(); });
  v.addEventListener("loadedmetadata", () => { const s = Math.round(v.duration); if (s) { const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; $("vidLen").textContent = t; $("vidOpen").textContent = `Watch the ${t} walkthrough`; } });
})();

async function getJson(p) { try { const r = await fetch(`${p}?t=${Math.floor(Date.now() / 600000)}`); return r.ok ? await r.json() : null; } catch { return null; } }
(async () => {
  [B, S, SC] = await Promise.all([getJson("/data/breadth.json"), getJson("/data/stocks.json"), getJson("/data/scans.json")]);
  renderAll();
  if (pendingSec) { const s = pendingSec; pendingSec = null; scrollToSec(s); }
})();

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function chip(sym, label, list) {
  const a = stockLink(el("a"), sym, list);
  a.append(el("b", null, sym)); if (label) a.append(" ", el("span", null, label)); return a;
}
function chips(box, arr, fmt, limit) { box.innerHTML = ""; const L = arr.map(x => x[0]); arr.slice(0, limit || arr.length).forEach(([s, v]) => box.append(chip(s, fmt(v), L))); }
function panel(host, title, arr, fmt, note) {
  host.innerHTML = "";
  const p = el("div", "panel"), h = el("div", "ph"), x = el("button", null, "Close");
  h.append(el("b", null, title), x); x.onclick = () => { host.innerHTML = ""; };
  const c = el("div", "chips"); chips(c, arr, fmt);
  if (!arr.length) c.append(el("span", "empty", "No stocks."));
  p.append(h); if (note) p.append(el("p", "small", note)); p.append(c); host.append(p); p.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
const stocks = pred => S && S.s ? Object.entries(S.s).filter(([s, e]) => pred(e, s)) : [];
const rows = () => (B && B.rows ? B.rows.filter(r => r.h1m != null) : []);
const pct = (a, b) => Math.round(a / Math.max(1, a + b) * 100);
function readOf(r) { const p50 = pct(r.a50, r.b50), score = Math.round(0.5 * p50 + 0.5 * pct(r.h1m, r.l1m)); return { p50, score, word: score >= 60 ? "Strong" : score <= 40 ? "Weak" : "Mixed" }; }

function renderAll() {
  const R = rows();
  if (!R.length) return;
  renderHero(R); renderPulse(R); renderTable(); renderHl(R); renderHeat(R); renderInd(); renderTurn(); renderRsUp(); renderMom(); renderRs(); renderScans();
  renderSteps(R); renderUniverse(R);
}

/* ── universes: which stocks each panel counts, from the data itself ── */
function renderUniverse(R) {
  const t = R[0], nStocks = S && S.s ? Object.keys(S.s).length : 0;
  const nInd = S && S.s ? new Set(Object.values(S.s).map(e => e.i).filter(Boolean)).size : 0, noInd = S && S.s ? Object.values(S.s).filter(e => !e.i).length : 0;
  const g3 = indGroups().length, nLiqInd = S && S.ind ? Object.keys(S.ind).filter(k => k !== "_market").length : 0;
  const liq1 = stocks(e => e.t >= 1).length;
  $("uniPulse").textContent = `the ${nIN(t.n)} NSE stocks and ETFs that traded on ${fmtD(t.d)}. Breadth includes ETFs and index funds; the stock lists elsewhere on this page leave them out. % above an average counts only stocks with enough history for that average.`;
  const funds = t.h1m - stocks(e => (e.hb || 0) & 1).length;
  $("uniHl").textContent = `the ${nIN(t.n)} stocks and ETFs that traded. Tapping a number lists companies only (${nIN(nStocks)} traded in the last 5 sessions), so the list can be shorter than the count — tonight ${funds >= 0 ? nIN(funds) : 0} of the ${nIN(t.h1m)} 1-month highs are ETFs or index funds.`;
  $("uniInd").textContent = `${g3} industries with 3+ companies, out of ${nInd} Yahoo Finance industries across ${nIN(nStocks)} companies (${nIN(noInd)} have no industry label and are left out).`;
  $("uniTurn").textContent = `${nLiqInd} industries with 3+ liquid companies (₹0.5 Cr+ average daily turnover), compared with the median of all of them.`;
  if (S) $("uniRs").textContent = `${nIN(S.rsUniverse)} liquid companies rated: ₹1 Cr+ average daily turnover, price ₹10+, about a year of history. ETFs and index funds are left out.`;
  $("uniMom").textContent = `${nIN(liq1)} companies with ₹1 Cr+ average daily turnover (out of ${nIN(nStocks)}).`;
  $("uniRsu").textContent = `RS-rated companies with ₹1 Cr+ average daily turnover, measured against the Nifty 500.`;
  if (SC) $("uniScan").textContent = `${nIN(SC.scanned - (SC.noData || 0))} of the ${nIN(SC.universe || SC.scanned)} symbols in the NSE list had price data on ${fmtD(SC.dataDate)} and were scanned (${nIN(SC.noData || 0)} had none). ETFs are scanned too; each scanner applies its own liquidity and price rules.`;
}

/* ── the 4-step read: Market → Sectors → Stocks → Setups ── */
const V = {};
const TABS = ["market", "sectors", "stocks", "setups"];
const TAB_OF = { pulse: "market", table: "market", hl: "market", heat60: "market", ind: "sectors", turn: "sectors", rs: "stocks", rsu: "stocks", mom: "stocks", scans: "setups" };
const TITLES = { market: "Step 1 · Market breadth tonight — Ganesh Charts", sectors: "Step 2 · Leading and turnaround industries — Ganesh Charts", stocks: "Step 3 · Relative-strength leaders — Ganesh Charts", setups: "Step 4 · Tonight's breakout setups — Ganesh Charts" };
function setHtml(id, h) { const e = $(id); if (e) e.innerHTML = h; }
function setText(id, t) { const e = $(id); if (e) e.textContent = t; }
const escH = t => String(t).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function renderSteps(R) {
  const t = R[0], { p50, score, word } = readOf(t);
  const advice = { Strong: "Conditions favour pressing quality breakouts.", Weak: "Protect capital: smaller size, fewer trades, only the very best setups.", Mixed: "Be selective: leaders with high RS in leading industries only." }[word];
  setHtml("v_market", `<b>${word}</b> — breadth score ${score}/100. ${nIN(t.h1m)} stocks at a fresh 1-month high against ${nIN(t.l1m)} at a 1-month low, and ${p50}% are above the 50-day. ${advice}`);
  setText("b_market", word);
  const lead = (V.lead || []).slice(0, 3).map(x => escH(x.i)), turn = (V.turn || []).slice(0, 3).map(x => escH(x.i));
  setHtml("v_sectors", `${lead.length ? `Leading now: <b>${lead.join(", ")}</b>. ` : ""}${turn.length ? `Turning around: <b>${turn.join(", ")}</b>` : "No industry is turning around yet"}${V.turn && V.turn.length > 3 ? ` and ${V.turn.length - 3} more` : ""}. Look for your stocks inside these groups.`);
  if (V.turn) setText("b_sectors", `${V.turn.length} turning`);
  const all = S && S.s ? Object.values(S.s) : [], n90 = all.filter(e => e.rs >= 90).length;
  setHtml("v_stocks", `<b>${nIN(n90)}</b> stocks have an RS rating of 90+, <b>${nIN(V.rsu || 0)}</b> improved their RS this week and <b>${nIN(all.filter(e => e.r20 >= 20 && e.t >= 1).length)}</b> are up 20%+ in a month. Leaders come from these lists.`);
  setText("b_stocks", `${nIN(n90)} at RS 90+`);
  if (SC && SC.modes) {
    const n = k => (SC.modes[k] && SC.modes[k].results ? SC.modes[k].results.length : 0);
    const nscan = SCANS.filter(([k]) => SC.modes[k]).length;
    setHtml("v_setups", `${nscan} scanners run on the ${nIN(SC.scanned - (SC.noData || 0))} NSE symbols with price data on ${fmtD(SC.dataDate)}: <b>${n("ep")}</b> episodic pivots, <b>${n("bottom")}</b> bottoms, <b>${n("kell")}</b> first bases after the turn, <b>${n("qulla")}</b> Qullamaggie setups, <b>${n("tight")}</b> tight near highs and more. In a ${word.toLowerCase()} market, take only the best.`);
  }
}

/* ── routing: /market/ /sectors/ /stocks/ /setups/ (real URLs) and the old #market … #scans links ── */
let navTop = 0, pendingSec = null;
function scrollToSec(id) {
  const t = $(id); if (!t) return false;
  const nav = document.querySelector("nav.tabs");
  window.scrollTo({ top: t.getBoundingClientRect().top + scrollY - nav.offsetHeight - 12, behavior: "smooth" }); return true;
}
function showTab(tab, section, scrollTop) {
  if (!TABS.includes(tab)) return;
  const nav = document.querySelector("nav.tabs");
  if (!navTop || !$(tab).hidden) navTop = nav.getBoundingClientRect().top + scrollY;
  const wasHidden = $(tab).hidden;
  for (const k of TABS) $(k).hidden = k !== tab;
  document.querySelectorAll(".tabs a").forEach(a => a.setAttribute("aria-selected", a.dataset.tab === tab ? "true" : "false"));
  document.documentElement.dataset.tab = tab;
  if (tab === "market" && wasHidden && B) renderAll();     // charts need a visible canvas to size themselves
  if (section && section !== tab) { if (!scrollToSec(section)) pendingSec = section; }
  else if (scrollTop || scrollY > navTop) window.scrollTo({ top: navTop, behavior: "smooth" });   // start the step at its top
}
function tabFromPath() { const m = location.pathname.match(/^\/(market|sectors|stocks|setups)\/?/); return m ? m[1] : null; }
function route(first) {
  const h = decodeURIComponent(location.hash.slice(1)), p = tabFromPath();
  if (TABS.includes(h)) return showTab(h, null, true);
  if (TAB_OF[h]) return showTab(TAB_OF[h], h);
  if (/^scan-/.test(h)) return showTab("setups", h);
  if (p) return showTab(p, null, first);           // a shared /sectors/ link opens at step 2
  if (first) showTab(document.documentElement.dataset.tab || "market", null, false);
  else showTab("market", null, false);
}
function go(tab, sec, scroll) {
  const url = `/${tab}/${sec && sec !== tab ? "#" + sec : ""}`;
  if (location.pathname + location.hash !== url) history.pushState({ tab }, "", url);
  document.title = TITLES[tab] || document.title;
  showTab(tab, sec, scroll);
}
document.addEventListener("click", e => {
  const a = e.target.closest("a[data-go], .tabs a[data-tab]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.dataset.go || a.dataset.tab, a.dataset.sec, a.dataset.scroll === "1" || !!a.dataset.tab);
});
addEventListener("popstate", () => route(false));
addEventListener("hashchange", () => route(false));
route(true);

function renderHero(R) {
  const t = R[0], { p50, score, word } = readOf(t);
  const [cls, text] = word === "Strong" ? ["s", "Breadth is broad: most stocks are above the 50-day and fresh highs lead lows. Conditions favour pressing quality breakouts."]
    : word === "Weak" ? ["w", "Lows outnumber highs and most stocks sit below the 50-day. Protect capital — smaller size, fewer trades."]
    : ["m", "A split tape. Be selective: focus on leaders with high RS and industries making fresh highs."];
  setText("condWord", word); $("condWord").className = cls; setText("condText", text);
  setText("rdDate", fmtD(t.d)); setText("rdScore", score); $("condBar").style.left = `${score}%`; setText("condPct", `${score}/100`);
  setText("rsP50", `${p50}%`); $("rsP50").className = p50 >= 50 ? "up" : "down";
  setText("rsHL", `${nIN(t.h1m)} / ${nIN(t.l1m)}`); $("rsHL").className = t.h1m >= t.l1m ? "up" : "down";
  if (R[1]) setText("rdCmp", `Breadth ${score}, was ${readOf(R[1]).score} on ${fmtD(R[1].d)}.`);
}
function renderPulse(R) {
  const t = R[0], p50 = pct(t.a50, t.b50), p200 = pct(t.a200, t.b200), p20 = pct(t.a20, t.b20), th = t.thU - t.thD;
  $("pulseNote").textContent = `${fmtD(t.d)} · ${nIN(t.n)} NSE stocks and ETFs traded.`;
  const box = $("tiles"); box.innerHTML = "";
  const tile = (lab, val, sub, cls, term) => { const d = el("div", "tile"), sm = el("small"); sm.append(term ? termEl(lab, term) : lab); d.append(sm); d.append(el("b", cls, val), el("span", null, sub)); box.append(d); };
  tile("Up 4.5%+ today", nIN(t.up45), `down 4.5%+: ${nIN(t.dn45)}`, t.up45 > t.dn45 ? "up" : "down", "Up / down 4.5%");
  tile("1-month highs vs lows", `${nIN(t.h1m)} / ${nIN(t.l1m)}`, t.h1m > t.l1m ? "highs lead" : "lows lead", t.h1m > t.l1m ? "up" : "down");
  tile("52-week highs vs lows", `${nIN(t.h52)} / ${nIN(t.l52)}`, "intraday", t.h52 > t.l52 ? "up" : "down");
  tile("Above 20-day avg", `${p20}%`, `${nIN(t.a20)} of ${nIN(t.a20 + t.b20)}`, p20 >= 50 ? "up" : "down");
  tile("Above 50-day avg", `${p50}%`, `${nIN(t.a50)} of ${nIN(t.a50 + t.b50)}`, p50 >= 50 ? "up" : "down");
  tile("Above 200-day avg", `${p200}%`, `${nIN(t.a200)} of ${nIN(t.a200 + t.b200)}`, p200 >= 50 ? "up" : "down");
  tile("Monthly thrust", sgn(th), `${t.thU} up 25% · ${t.thD} down 25%`, th > 0 ? "up" : th < 0 ? "down" : "", "Monthly thrust");
}

function renderTable() {
  const R = B.rows, tb = $("bt"); tb.innerHTML = "";
  const cols = [["Date", r => fmtD(r.d)], ["Up 4.5%", r => r.up45, r => r.up45 > r.dn45 ? "up" : ""], ["Down 4.5%", r => r.dn45, r => r.dn45 > r.up45 ? "down" : ""],
    ["Up 20%/5d", r => r.up20], ["Down 20%/5d", r => r.dn20],
    ["> 20-day", r => pc(r.a20, r.b20), r => cls50(r.a20, r.b20)], ["> 50-day", r => pc(r.a50, r.b50), r => cls50(r.a50, r.b50)], ["> 200-day", r => pc(r.a200, r.b200), r => cls50(r.a200, r.b200)],
    ["1M hi", r => r.h1m ?? "n/a", r => r.h1m > r.l1m ? "up" : ""], ["1M lo", r => r.l1m ?? "n/a", r => r.l1m > r.h1m ? "down" : ""],
    ["52W hi", r => r.h52 ?? r.hi52], ["52W lo", r => r.l52 ?? r.lo52], ["Thrust", r => r.thU != null ? sgn(r.thU - r.thD) : "n/a", r => r.thU - r.thD > 0 ? "up" : r.thU - r.thD < 0 ? "down" : ""]];
  function pc(a, b) { return `${Math.round(a / Math.max(1, a + b) * 100)}%`; }
  function cls50(a, b) { const p = a / Math.max(1, a + b); return p >= 0.6 ? "up" : p <= 0.4 ? "down" : ""; }
  const thead = tb.createTHead().insertRow(); cols.forEach(([n]) => { const th = el("th", null, n); th.scope = "col"; thead.append(th); });
  const body = tb.createTBody();
  R.slice(0, btShown).forEach(r => { const tr = body.insertRow(); cols.forEach(([, f, c]) => { const td = tr.insertCell(); td.textContent = f(r); if (c) td.className = c(r) || ""; }); });
  $("btMore").hidden = btShown >= R.length;
}
$("btMore").onclick = () => { btShown += 40; renderTable(); };

function renderHl(R) {
  const t = R[0], box = $("hlBars"); box.innerHTML = "";
  $("hlNote").textContent = `${fmtD(t.d)} · stocks trading past their 1-month, 6-month and 52-week high (teal, right) or low (clay, left), on the intraday high / low. Tap a number for the companies.`;
  const mx = Math.max(1, ...["1m", "6m", "52"].flatMap(w => [t[WIN[w][0]], t[WIN[w][1]]]));
  for (const w of ["1m", "6m", "52"]) {
    const [hk, lk, name] = WIN[w], row = el("div", "hlrow");
    const bl = el("button", "pill lo", `${nIN(t[lk])} ›`), bh = el("button", "pill hi", `${nIN(t[hk])} ›`);
    bl.setAttribute("aria-label", `${nIN(t[lk])} at a fresh ${name} low — show the companies`); bh.setAttribute("aria-label", `${nIN(t[hk])} at a fresh ${name} high — show the companies`);
    const lb = el("div", "hlbar lo"), hb = el("div", "hlbar hi"), li = el("i"), hi = el("i");
    li.style.width = `${t[lk] / mx * 100}%`; hi.style.width = `${t[hk] / mx * 100}%`; lb.append(li); hb.append(hi);
    row.append(bl, lb, el("span", "hllab", name), hb, bh); box.append(row);
    const open = high => {
      const arr = stocks(e => ((high ? e.hb : e.lb) || 0) & BITS[w]).map(([s, e]) => [s, e.r1]).sort((a, b) => high ? b[1] - a[1] : a[1] - b[1]);
      const cnt = t[high ? hk : lk], diff = cnt - arr.length;
      panel($("hlPanel"), `${name} ${high ? "highs" : "lows"} · ${arr.length} companies (today's change)`, arr, v => `${sgn(v)}%`,
        diff > 0 ? `The count of ${nIN(cnt)} includes ${nIN(diff)} ETFs / index funds, which this list leaves out.` : diff < 0 ? `${nIN(-diff)} more here than the count: companies that traded in the last 5 sessions but not today.` : null);
    };
    bh.onclick = () => open(true); bl.onclick = () => open(false);
  }
  drawHl(R);
}
function drawHl(R, pick) {
  const cv = $("hlChart"), D = R.slice(0, hlRange).reverse(), [hk, lk, name] = WIN[hlWin];
  const dpr = devicePixelRatio || 1, W = cv.clientWidth || 600, H = 190;
  cv.width = W * dpr; cv.height = H * dpr;
  const c = cv.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const L = 36, Rr = W - 8, T = 8, Bt = H - 18, mx = Math.max(5, ...D.map(r => Math.max(r[hk], r[lk])));
  const X = i => L + (D.length > 1 ? i / (D.length - 1) : 0.5) * (Rr - L), Y = v => Bt - v / mx * (Bt - T);
  c.font = "10px -apple-system, Segoe UI, Arial, sans-serif"; c.fillStyle = css("--sec", "#6B6478"); c.textAlign = "right"; c.textBaseline = "middle";
  for (let g = 0; g <= 4; g++) { const v = Math.round(mx * g / 4); c.strokeStyle = css("--line", "#E7E2EF"); c.lineWidth = 1; c.beginPath(); c.moveTo(L, Y(v)); c.lineTo(Rr, Y(v)); c.stroke(); c.fillText(v, L - 4, Y(v)); }
  c.textBaseline = "top"; c.textAlign = "left"; c.fillText(fmtD(D[0].d), L, Bt + 4); c.textAlign = "right"; c.fillText(fmtD(D[D.length - 1].d), Rr, Bt + 4);
  const line = (k, col) => { c.strokeStyle = col; c.lineWidth = 2; c.lineJoin = "round"; c.beginPath(); D.forEach((r, i) => i ? c.lineTo(X(i), Y(r[k])) : c.moveTo(X(i), Y(r[k]))); c.stroke(); };
  line(lk, css("--clay", "#B4532A")); line(hk, css("--teal", "#0F766E"));
  if (pick != null) { c.strokeStyle = "#9CA3AF"; c.lineWidth = 1; c.beginPath(); c.moveTo(X(pick), T); c.lineTo(X(pick), Bt); c.stroke();
    const r = D[pick]; $("hlCap").textContent = `${fmtD(r.d)}: ${r[hk]} ${name} highs · ${r[lk]} lows`; }
  else $("hlCap").textContent = `${name} highs (teal line) vs lows (clay line), last ${D.length} sessions. Tap the chart for a day.`;
  cv.onpointerdown = e => { const b = cv.getBoundingClientRect(); drawHl(R, Math.max(0, Math.min(D.length - 1, Math.round((e.clientX - b.left - L) / ((Rr - L) / Math.max(1, D.length - 1)))))); };
}
$("hlWin").onclick = e => { const b = e.target.closest("button"); if (!b) return; hlWin = b.dataset.w; [...$("hlWin").children].forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); drawHl(rows()); };
$("hlRange").onclick = e => { const b = e.target.closest("button"); if (!b) return; hlRange = +b.dataset.r; [...$("hlRange").children].forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); drawHl(rows()); };
addEventListener("resize", () => { if (rows().length && !$("market").hidden) drawHl(rows()); });

function renderHeat(R) {
  const D = R.slice(0, 60).reverse(), box = $("heat"); box.innerHTML = "";
  const tR = css("--tealRgb", "15,118,110"), cR = css("--clayRgb", "180,83,42");
  D.forEach(r => {
    const net = (r.h1m - r.l1m) / Math.max(1, r.n) * 100, a = Math.min(1, Math.abs(net) / 8) * 0.85 + 0.12;
    const b = el("button", "hcell"), lab = `${fmtD(r.d)}: ${r.h1m} highs vs ${r.l1m} lows — ${net > 0.3 ? "strength" : net < -0.3 ? "weakness" : "even"}`;
    b.title = lab; b.setAttribute("aria-label", lab);
    b.style.background = Math.abs(net) < 0.3 ? "var(--line)" : `rgba(${net > 0 ? tR : cR},${a.toFixed(2)})`;
    b.onclick = () => { box.querySelectorAll(".sel").forEach(x => x.classList.remove("sel")); b.classList.add("sel");
      $("heatCap").textContent = `${fmtD(r.d)}: ${r.h1m} one-month highs vs ${r.l1m} lows (net ${net >= 0 ? "+" : ""}${net.toFixed(1)}% of ${r.n}) · 52-week ${r.h52} / ${r.l52} · thrust ${sgn(r.thU - r.thD)}`; };
    box.append(b);
  });
  const t = R[0], th = t.thU - t.thD, avg = Math.round(R.slice(0, 20).reduce((a, r) => a + r.thU - r.thD, 0) / Math.min(20, R.length));
  const box2 = $("thr"); box2.innerHTML = "";
  for (const [lab, val, sub, cls] of [["Thrust today", sgn(th), `20-day avg ${sgn(avg)}`, th > 0 ? "up" : "down"], ["Up 25%+ in 20d", t.thU, "stocks", "up"], ["Down 25%+ in 20d", t.thD, "stocks", "down"]]) {
    const d = el("div", "tile"); d.append(el("small", null, lab), el("b", cls, val), el("span", null, sub)); box2.append(d);
  }
}

function indGroups() {
  const by = new Map();
  for (const [s, e] of stocks(e => e.i)) { if (!by.has(e.i)) by.set(e.i, []); by.get(e.i).push([s, e]); }
  return [...by.entries()].filter(([, a]) => a.length >= 3);
}
function openIndustry(host, name) {
  const arr = stocks(e => e.i === name).sort((a, b) => (!!b[1].hb - !!a[1].hb) || ((b[1].rs || 0) - (a[1].rs || 0)));
  const nh = arr.filter(([, e]) => e.hb).length;
  panel(host, `${name} · ${arr.length} companies · ${nh} at fresh highs (★)`, arr, e => `${e.hb ? "★ " : ""}${e.rs ? `RS ${e.rs} ` : ""}${sgn(e.r1)}%`);
}
function barRow(box, name, sub, a, b, right, onclick, was) {
  const r = el("button", "irow"), n = el("span", "iname"), bars = el("span", "ibars");
  n.append(el("b", null, name), el("small", null, sub));
  if (was != null) { const w = el("i", "was"); w.style.width = `${was}%`; bars.append(w); }
  const d = el("i", "d"); d.style.width = `${a}%`; bars.append(d);
  if (b > a) { const p = el("i", "p"); p.style.width = `${b - a}%`; bars.append(p); }
  r.append(n, bars, el("span", "ipct", right)); r.onclick = onclick; box.append(r);
}
function renderInd() {
  if (!S) return;
  const G = indGroups(), names = G.map(([i, a]) => [i, a.length]).sort((a, b) => a[0].localeCompare(b[0]));
  for (const id of ["indPick", "momInd", "rsInd"]) {
    const sel = $(id), cur = sel.value; sel.innerHTML = "";
    sel.append(new Option(id === "indPick" ? `Pick any industry (${names.length})` : "All industries", ""));
    names.forEach(([n, k]) => sel.append(new Option(id === "indPick" ? `${n} (${k})` : n, n)));
    sel.value = cur;
  }
  const st = G.map(([i, a]) => ({ i, n: a.length, p3: a.filter(([, e]) => (e.hb || 0) & 14).length / a.length * 100, p1: a.filter(([, e]) => e.hb).length / a.length * 100 }))
    .filter(x => x.p1 > 0).sort((x, y) => y.p3 - x.p3 || y.p1 - x.p1);
  $("indNote").textContent = `${fmtD(S.d)} · ${st.length} industries with at least one fresh high, ranked by the share of their companies at a 3-month high (dark) and a 1-month high (pale). Tap one for all its stocks.`;
  const box = $("indList"); box.innerHTML = "";
  st.slice(0, indShown).forEach(x => barRow(box, x.i, `${x.n} companies`, x.p3, x.p1, Math.round(x.p3) === Math.round(x.p1) ? `${Math.round(x.p1)}%` : `${Math.round(x.p3)}% · ${Math.round(x.p1)}%`, () => openIndustry($("indPanel"), x.i)));
  $("indMore").hidden = st.length <= indShown; V.lead = st;
}
$("indMore").onclick = () => { indShown += 20; renderInd(); };
$("indPick").onchange = () => { if ($("indPick").value) openIndustry($("indPanel"), $("indPick").value); };

function renderTurn() {
  const I = S && S.ind; if (!I || !I._market) { $("turnNote").textContent = "Not available yet."; $("turnList").innerHTML = ""; return; }
  const m = I._market, g = +$("turnGain").value;
  const st = Object.entries(I).filter(([k]) => k !== "_market").map(([i, x]) => ({ i, ...x, gain: x.a50 - x.a50p, rel: x.r20 - m.r20 }))
    .filter(x => (x.r126p < m.r126 || x.a50p <= 40) && x.gain >= g && x.rel > 0)
    .map(x => ({ ...x, score: x.gain + 2 * x.rel, stage: x.a50 >= 60 && x.a200 > x.a200p ? "Turn confirmed" : "Early turn" })).sort((a, b) => b.score - a.score);
  $("turnNote").textContent = `${st.length} industries that were weak (lagging over 6 months, or mostly below the 50-day) and are now turning: share above the 50-day up ${g}+ points in 20 sessions and beating the market (median ${sgn(m.r20)}% in 20 days). Grey bar = 20 sessions ago, teal = the gain; the numbers on the right say the same.`;
  V.turn = st;
  const box = $("turnList"); box.innerHTML = "";
  st.slice(0, 20).forEach(x => barRow(box, x.i, `${x.stage} · 20d ${sgn(x.r20)}% · 6M ${sgn(x.r126)}% · ${x.n} companies`, x.gain, x.gain, `${x.a50p}% → ${x.a50}%`, () => openIndustry($("turnPanel"), x.i), x.a50p));
  if (!st.length) box.append(el("div", "empty", "No turnaround industries right now — try a smaller gain."));
}
$("turnGain").onchange = () => { renderTurn(); renderSteps(rows()); };

function renderRsUp() {
  const box = $("rsuList"); box.innerHTML = "";
  if (!S || !Object.values(S.s).some(e => e.x5 != null)) { $("rsuNote").textContent = "Not available yet."; return; }
  const up = +$("rsuUp").value, min = parseInt($("rsuMin").value) || 1;
  const arr = stocks(e => e.x5 != null && e.rsw != null && e.x5 > 0 && e.x5 > e.x5p && e.rs - e.rsw >= up && e.rs >= min && e.t >= 1);
  const by = new Map(); for (const [s, e] of arr) { const k = e.i || "Other"; if (!by.has(k)) by.set(k, []); by.get(k).push([s, e]); }
  V.rsu = arr.length;
  const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  $("rsuNote").textContent = `${fmtD(S.d)} · ${arr.length} stocks in ${groups.length} industries whose relative strength vs the Nifty 500 improved this week compared with last week, with the RS rating up ${up}+ points (now ${min}+). Grouped by industry, most names first.`;
  groups.slice(0, rsuShown).forEach(([name, list]) => {
    list.sort((a, b) => (b[1].rs - b[1].rsw) - (a[1].rs - a[1].rsw));
    const g = el("div", "rsug"), h = el("h4"); h.append(name, " ", el("span", null, `${list.length}`)); const c = el("div", "chips");
    const L = list.map(x => x[0]); list.forEach(([s, e]) => c.append(chip(s, `RS ${e.rs} (+${e.rs - e.rsw})`, L)));
    g.append(h, c); box.append(g);
  });
  if (!arr.length) box.append(el("div", "empty", "No stocks pass — try a smaller rise."));
  $("rsuMore").hidden = groups.length <= rsuShown;
  $("rsuMore").textContent = `Show more industries (${groups.length - rsuShown} more)`;
}
let rsuShown = 12;
$("rsuMore").onclick = () => { rsuShown += 15; renderRsUp(); };
for (const id of ["rsuUp", "rsuMin"]) $(id).addEventListener("change", () => { rsuShown = 12; renderRsUp(); });

function renderMom() {
  if (!S) return;
  const gain = parseFloat($("momGain").value) || 0, days = $("momDays").value, k = "r" + days, ind = $("momInd").value;
  const pass = e => e[k] != null && e[k] >= gain && e.t >= 1;
  const arr = stocks(e => pass(e) && (!ind || e.i === ind)).map(([s, e]) => [s, e[k]]).sort((a, b) => b[1] - a[1]);
  $("momNote").textContent = `${arr.length} stocks up ${gain}%+ in ${days} trading days${ind ? ` in ${ind}` : ""}.`;
  chips($("momChips"), arr, v => `+${v}%`, 200);
  const box = $("momIndList"); box.innerHTML = "";
  indGroups().map(([i, a]) => ({ i, n: a.length, k: a.filter(([, e]) => pass(e)).length })).filter(x => x.k).map(x => ({ ...x, p: x.k / x.n * 100 }))
    .sort((a, b) => b.p - a.p).slice(0, 12).forEach(x => barRow(box, x.i, `${x.k} of ${x.n}`, x.p, x.p, `${Math.round(x.p)}%`, () => { $("momInd").value = x.i; renderMom(); }));
}
for (const id of ["momGain", "momDays", "momInd"]) $(id).addEventListener(id === "momGain" ? "input" : "change", renderMom);

function renderRs() {
  if (!S) return;
  const min = parseInt($("rsMin").value) || 1, ind = $("rsInd").value;
  const arr = stocks(e => e.rs >= min && (!ind || e.i === ind)).map(([s, e]) => [s, e.rs]).sort((a, b) => b[1] - a[1]);
  $("rsNote").textContent = `${arr.length} stocks rated ${min}+${ind ? ` in ${ind}` : ""}, of ${nIN(S.rsUniverse)} rated. 99 = beat 99% of them over 12 months, the latest 3 months counting double.`;
  chips($("rsChips"), arr, v => `RS ${v}`, rsShown);
  $("rsMore").hidden = arr.length <= rsShown;
}
for (const id of ["rsMin", "rsInd"]) $(id).addEventListener("change", () => { rsShown = 60; renderRs(); });
$("rsMore").onclick = () => { rsShown += 150; renderRs(); };

const SCANS = [
  ["ep", "Episodic pivots (Stockbee)", "Episodic pivot", "A neglected stock jumps 8%+ on the biggest volume in months after a surprise — trigger above the EP-day high, stop at its low."],
  ["bottom", "Bottom finder", "Bottom finder", "4th base of a fall, or a selling climax (sharpest fall on the highest volume) — trigger at the break, stop at the low."],
  ["kell", "First base after the turn", "Kell", "Kell cycle: beaten down, turned up above the 9/21/50 EMA, now in its 1st–2nd base."],
  ["qulla", "Qullamaggie setups", "Qullamaggie", "Breakouts after a big move, and episodic pivots (10%+ gaps on big volume)."],
  ["tight", "Tight near highs", "Tight", "Tight range just under the high — anticipated breakouts."],
  ["vcp", "VCP (Minervini)", "VCP", "Volatility contraction patterns in Stage-2 uptrends."],
  ["manas", "Manas Arora setups", "Manas", "Momentum leaders in tight bases."],
  ["start", "Manas · tomorrow's watchlist", "Watch", "Strong-start candidates for the next session, with a watch score."],
  ["startlive", "Manas · entries (3 days)", "Manas", "Strong starts that triggered in the last 3 sessions."],
  ["flag", "Flags", "Flag", "Tight flags after a sharp pole."],
  ["base", "Bases (cup / flat)", "Bases", "Classic bases near the pivot."],
  ["india", "India momentum", "India", "High-momentum stocks near highs."],
  ["undercut", "Undercut & rally", "Undercut", "Undercut of support and reclaim."],
  ["smc", "Smart Money (CHoCH + gap)", "Smart Money", "Change of character, then a pullback into the gap / order block."],
  ["rvol", "Relative volume", "RVOL", "Unusual-volume breakouts (purple dot)."],
  ["canslim", "CAN SLIM", "CAN SLIM", "Earnings + price leaders."],
];
function renderScans() {
  const grid = $("scanGrid"); grid.innerHTML = "";
  if (!SC || !SC.modes) { $("scanNote").textContent = "Tonight's scan results are not available yet — the scan runs after the close."; return; }
  const shownN = SCANS.filter(([k]) => SC.modes[k]).length;
  $("scanNote").textContent = `${shownN} scanners, ${fmtD(SC.dataDate)} data. Top names per scanner; trigger = pivot / base high, risk = distance to each scanner's own stop. Not advice — check every chart.`;
  for (const [k, name, gk, desc] of SCANS) {
    const m = SC.modes[k]; if (!m) continue;
    const res = m.results || [];
    const box = el("div", "scan"); box.id = `scan-${k}`;
    const h = el("h4"), nb = el("b", null, name);
    if (GLOSS[gk]) { const i = el("span", "tinfo", "i"); i.dataset.term = gk; i.tabIndex = 0; i.setAttribute("role", "button"); i.setAttribute("aria-label", `What is ${name}?`); nb.append(i); }
    h.append(nb, el("span", null, `${res.length} found`));
    box.append(h, el("p", null, desc));
    if (!res.length) { box.append(el("div", "empty", "Nothing passes tonight.")); grid.append(box); continue; }
    const tb = el("table", "st"); let shown = 8;
    const draw = () => {
      tb.innerHTML = "";
      const hr = tb.createTHead().insertRow();
      for (const [t, r, term] of [["Stock"], ["Setup"], ["Trigger", 1, "Trigger"], ["Risk", 1, "Risk"]]) { const c = el("th"); c.scope = "col"; if (term) c.append(termEl(t, term)); else c.textContent = t; c.style.color = "var(--sec)"; c.style.fontSize = "11px"; c.style.fontWeight = "600"; c.style.textAlign = r ? "right" : "left"; hr.append(c); }
      const body = tb.createTBody();
      res.slice(0, shown).forEach(r => {
        const tr = body.insertRow(), a = stockLink(el("a", null, r.symbol), r.symbol, res.map(x => x.symbol));
        const c0 = tr.insertCell(); c0.append(a); const nm = coName(r.symbol); if (nm) c0.append(el("span", "co", nm));
        const buy = r.trigger ?? r.entry ?? r.pivot ?? r.level, sl = r.sl ?? r.stop, risk = r.risk ?? r.stopPct;
        const tag = (r.tags || []).find(t => !/^Match|^Weak/.test(t)) || r.status || "";
        const t1 = tr.insertCell(); t1.style.whiteSpace = "normal"; t1.style.color = "var(--sec)";
        const tk = termKey(tag); if (tk) t1.append(termEl(tag, tk)); else t1.textContent = tag;
        const c2 = tr.insertCell(); c2.className = "r"; c2.textContent = buy ? `₹${(+buy).toFixed(1)}` : `₹${(+r.close).toFixed(1)}`;
        if (!buy) c2.title = "No trigger: last close shown";
        const c3 = tr.insertCell(); c3.className = "r down"; c3.textContent = risk != null ? `${(+risk).toFixed(1)}%` : (sl ? `₹${(+sl).toFixed(1)}` : "");
      });
    };
    draw(); box.append(tb);
    if (res.length > shown) { const mb = el("button", "more", `Show all ${res.length}`); mb.onclick = () => { shown = res.length; draw(); mb.remove(); }; box.append(mb); }
    grid.append(box);
  }
}
