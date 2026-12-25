/* Ganesh Charts — public, read-only NSE market read. Reads /data/breadth.json, stocks.json, scans.json
 * (written every weekday evening by the repo's GitHub Actions). The pages are pre-built with tonight's read
 * (.github/workflows/build_site.py); this script fills in the interactive parts and keeps the numbers live.
 * No storage needed except the theme choice. */
"use strict";
const $ = id => document.getElementById(id);
let B = null, S = null, SC = null, SU = null;
let btShown = 20, hlWin = "1m", hlRange = 63, indShown = 15, rsShown = 60, archShown = 10;
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const fmtD = d => { const [y, m, dd] = d.split("-"); return `${+dd} ${MON[+m - 1]} ${y}`; };      // 24 Dec 2026
const fmtS = d => { const [, m, dd] = d.split("-"); return `${+dd} ${MON[+m - 1]}`; };             // chart axis only
const sgn = v => (v > 0 ? "+" : "") + v;
const nIN = v => (+v).toLocaleString("en-IN");
const css = (n, f) => (getComputedStyle(document.documentElement).getPropertyValue(n).trim() || f);
const tv = s => `https://www.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(s)}`;

// company names (/names.json, written by the nightly site build from Yahoo Finance and the NSE list)
let NAME = {};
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
const GLOSS = (() => { try { return JSON.parse(document.getElementById("glossData").textContent); } catch { return {}; } })();   // site/glossary.json, put in the page by the build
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
  let N;
  [B, S, SC, N, SU] = await Promise.all([getJson("/data/breadth.json"), getJson("/data/stocks.json"), getJson("/data/scans.json"), getJson("/names.json"), getJson("/data/setups.json")]);
  if (SU && SC && SU.date !== SC.dataDate) SU = null;                      // stale shortlist: fall back to the raw scans
  NAME = N || {};
  renderAll();
  if (pendingSec) { const s = pendingSec; pendingSec = null; scrollToSec(s); }
})();

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function chip(sym, label, list) {
  const a = stockLink(el("a"), sym, list), id = el("span", "sym"), nm = coName(sym);
  id.append(el("b", null, sym)); if (nm) id.append(el("small", null, nm));
  a.append(id); if (label) a.append(el("span", "v", label)); return a;
}
// compact rows (symbol, company, value); long lists get a "Show more" button instead of an endless wall
function chips(box, arr, fmt, limit, step) {
  box.innerHTML = ""; const L = arr.map(x => x[0]); let n = limit || arr.length;
  const more = el("button", "more"); more.type = "button";
  const draw = () => {
    box.querySelectorAll("a").forEach(a => a.remove());
    arr.slice(0, n).forEach(([s, v]) => box.insertBefore(chip(s, fmt(v), L), more));
    more.hidden = n >= arr.length; more.textContent = `Show more (${arr.length - n} more)`;
  };
  more.onclick = () => { n += step || 48; draw(); };
  box.append(more); draw();
}
function panel(host, title, arr, fmt, note) {
  host.innerHTML = "";
  const p = el("div", "panel"), h = el("div", "ph"), x = el("button", null, "Close");
  h.append(el("b", null, title), x); x.onclick = () => { host.innerHTML = ""; };
  const c = el("div", "chips"); chips(c, arr, fmt, 30);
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
  renderHero(R); renderPulse(R); renderTable(); renderArchive(R); renderHl(R); renderHeat(R); renderInd(); renderTurn(); renderRsUp(); renderMom(); renderRs(); renderShortlist(); renderScans();
  renderSteps(R); renderUniverse(R);
}

/* ── universes: which stocks each panel counts, from the data itself ── */
function renderUniverse(R) {
  const t = R[0], nStocks = S && S.s ? Object.keys(S.s).length : 0;
  const nInd = S && S.s ? new Set(Object.values(S.s).map(e => e.i).filter(Boolean)).size : 0, noInd = S && S.s ? Object.values(S.s).filter(e => !e.i).length : 0;
  const g3 = indGroups().length, nLiqInd = S && S.ind ? Object.keys(S.ind).filter(k => k !== "_market").length : 0;
  const liq1 = stocks(e => e.t >= 1).length;
  const co = B.basis === "companies";
  $("uniPulse").textContent = co ? `the ${nIN(t.n)} NSE-listed companies that traded on ${fmtD(t.d)} — ETFs, index funds, REITs and InvITs are left out (series restated on this basis on ${fmtD(B.restated)}). % above an average counts only companies with enough history for it; fresh highs / lows need the full window of history.`
    : `the ${nIN(t.n)} NSE stocks and ETFs that traded on ${fmtD(t.d)}. Breadth includes ETFs and index funds; the stock lists elsewhere on this page leave them out. % above an average counts only stocks with enough history for that average.`;
  const funds = t.h1m - stocks(e => (e.hb || 0) & 1).length;
  $("uniHl").textContent = co ? `the ${nIN(t.n)} companies that traded, intraday high / low past the previous 21 / 126 / 252 sessions, full window of history required. Tapping a number lists the same companies.`
    : `the ${nIN(t.n)} stocks and ETFs that traded. Tapping a number lists companies only (${nIN(nStocks)} traded in the last 5 sessions), so the list can be shorter than the count — tonight ${funds >= 0 ? nIN(funds) : 0} of the ${nIN(t.h1m)} 1-month highs are ETFs or index funds.`;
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
const TAB_OF = { shortlist: "setups", newrs: "stocks", pulse: "market", table: "market", hl: "market", heat60: "market", archive: "market", ind: "sectors", turn: "sectors", rs: "stocks", rsu: "stocks", mom: "stocks", scans: "setups" };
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
  if (!$(id) && /^read-/.test(id) && rows().length) { archShown = rows().length; renderArchive(rows()); }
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
  if (/^read-\d{4}-\d\d-\d\d$/.test(h)) return showTab("market", h);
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

function indexRead(t, word) {
  if (t.ix == null || t.ix50 == null) return "";
  const a50 = t.ix > t.ix50, a200 = t.ix200 != null ? t.ix > t.ix200 : null;
  const txt = `Nifty 500 ${a50 ? "above" : "below"} its 50-day${a200 == null ? "" : ` and ${a200 ? "above" : "below"} its 200-day`}${t.dd != null ? ` · ${t.dd} distribution days in 25` : ""}.`;
  const bull = a50 && a200 !== false, bear = !a50 && a200 === false;
  const clash = (word === "Weak" && a50) || (word === "Strong" && !a50);
  return txt + (clash ? ` Breadth ${word.toLowerCase()} but the index is ${a50 ? "above" : "below"} its 50-day — mixed signals.` : bull && word === "Strong" ? " Breadth and index agree." : bear && word === "Weak" ? " Breadth and index agree." : "");
}
function renderHero(R) {
  const t = R[0], { p50, score, word } = readOf(t);
  const [cls, text] = word === "Strong" ? ["s", "Breadth is broad: most stocks are above the 50-day and fresh highs lead lows. Conditions favour pressing quality breakouts."]
    : word === "Weak" ? ["w", "Lows outnumber highs and most stocks sit below the 50-day. Protect capital — smaller size, fewer trades."]
    : ["m", "A split tape. Be selective: focus on leaders with high RS and industries making fresh highs."];
  setText("condWord", word); $("condWord").className = cls; setText("condText", text);
  setText("rdDate", fmtD(t.d)); setText("rdScore", score); $("condBar").style.left = `${score}%`; setText("condPct", `${score}/100`);
  setText("rsP50", `${p50}%`); $("rsP50").className = p50 >= 50 ? "up" : "down";
  setText("rsHL", `${nIN(t.h1m)} / ${nIN(t.l1m)}`); $("rsHL").className = t.h1m >= t.l1m ? "up" : "down";
  if (R[1]) setText("rdCmp", `Breadth ${score}, was ${readOf(R[1]).score} on ${fmtD(R[1].d)}. ${indexRead(t, word)}`);
}
function renderPulse(R) {
  const t = R[0], p50 = pct(t.a50, t.b50), p200 = pct(t.a200, t.b200), p20 = pct(t.a20, t.b20), th = t.thU - t.thD;
  const y = R[1], dl = (now, was, unit) => y == null ? "" : `${sgn(now - was)}${unit || ""} vs ${fmtS(y.d)}`;
  $("pulseNote").textContent = `${fmtD(t.d)} · ${nIN(t.n)} NSE stocks and ETFs traded.`;
  const box = $("tiles"); box.innerHTML = "";
  const tile = (lab, val, sub, cls, term, delta) => { const d = el("div", "tile"), sm = el("small"); sm.append(term ? termEl(lab, term) : lab); d.append(sm); d.append(el("b", cls, val), el("span", null, sub)); if (delta) d.append(el("span", "vdelta", delta)); box.append(d); };
  if (y) { const a = readOf(t), b = readOf(y); tile("Breadth score", `${a.score}/100`, a.word, a.word === "Strong" ? "up" : a.word === "Weak" ? "down" : "", "breadth score", dl(a.score, b.score)); }
  const pcN = (x, p) => p != null ? `${p}%` : `${Math.round(x / Math.max(1, t.n) * 1000) / 10}%`;
  tile("Up 4.5%+ today", pcN(t.up45, t.up45p), `${nIN(t.up45)} up · ${nIN(t.dn45)} (${pcN(t.dn45, t.dn45p)}) down`, t.up45 > t.dn45 ? "up" : "down", "Up / down 4.5%");
  tile("1-month highs vs lows", `${nIN(t.h1m)} / ${nIN(t.l1m)}`, t.h1m > t.l1m ? "highs lead" : "lows lead", t.h1m > t.l1m ? "up" : "down", null, y ? `was ${nIN(y.h1m)} / ${nIN(y.l1m)}` : "");
  tile("52-week highs vs lows", `${nIN(t.h52)} / ${nIN(t.l52)}`, "intraday", t.h52 > t.l52 ? "up" : "down");
  tile("Above 20-day avg", `${p20}%`, `${nIN(t.a20)} of ${nIN(t.a20 + t.b20)}`, p20 >= 50 ? "up" : "down");
  tile("Above 50-day avg", `${p50}%`, `${nIN(t.a50)} of ${nIN(t.a50 + t.b50)}`, p50 >= 50 ? "up" : "down", null, y ? dl(p50, pct(y.a50, y.b50), " pts") : "");
  tile("Above 200-day avg", `${p200}%`, `${nIN(t.a200)} of ${nIN(t.a200 + t.b200)}`, p200 >= 50 ? "up" : "down");
  const thp = t.thUp != null ? Math.round((t.thUp - t.thDp) * 10) / 10 : Math.round(th / Math.max(1, t.n) * 1000) / 10;
  tile("Monthly thrust", `${thp > 0 ? "+" : ""}${thp}%`, `${t.thU} up 25% − ${t.thD} down 25% (${sgn(th)} stocks)`, th > 0 ? "up" : th < 0 ? "down" : "", "Monthly thrust");
  if (t.nL != null) { const lp = pct(t.a50L, t.b50L), ls = Math.round(0.5 * lp + 0.5 * pct(t.h1mL, t.l1mL)); tile("Liquid breadth", `${ls}/100`, `₹1 Cr+ turnover · ${nIN(t.nL)} companies · ${lp}% > 50-day`, ls >= 60 ? "up" : ls <= 40 ? "down" : "", "breadth score"); }
  if (t.ix != null && t.ix50 != null) tile("Nifty 500", nIN(Math.round(t.ix)), `${t.ix > t.ix50 ? "above" : "below"} 50-day${t.ix200 != null ? ` · ${t.ix > t.ix200 ? "above" : "below"} 200-day` : ""}${t.dd != null ? ` · ${t.dd} dist. days` : ""}`, t.ix > t.ix50 ? "up" : "down");
}

function renderArchive(R) {
  const tb = $("arch"); tb.innerHTML = "";
  const h = tb.createTHead().insertRow();
  for (const n of ["Date", "Read", "Breadth", "> 50-day", "1M highs / lows", "Thrust"]) { const th = el("th", null, n); th.scope = "col"; h.append(th); }
  const body = tb.createTBody();
  R.slice(0, archShown).forEach((r, i) => {
    const o = readOf(r), tr = body.insertRow(); tr.id = `read-${r.d}`; if (!i) tr.className = "today";
    const a = el("a", null, fmtD(r.d)); a.href = `/market/#read-${r.d}`; tr.insertCell().append(a);
    const w = tr.insertCell(); w.textContent = o.word; w.className = o.word === "Strong" ? "up" : o.word === "Weak" ? "down" : "";
    tr.insertCell().textContent = `${o.score}/100`; tr.insertCell().textContent = `${o.p50}%`;
    const hl = tr.insertCell(); hl.textContent = `${nIN(r.h1m)} / ${nIN(r.l1m)}`; hl.className = r.h1m >= r.l1m ? "up" : "down";
    tr.insertCell().textContent = sgn(r.thU - r.thD);
  });
  $("archMore").hidden = archShown >= R.length;
}
$("archMore").onclick = () => { archShown += 30; renderArchive(rows()); };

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

const IND_MIN = 8;     // industries need this many companies to be ranked (fewer = one stock swings the share)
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
  const st = G.filter(([, a]) => a.length >= IND_MIN).map(([i, a]) => ({ i, n: a.length, p3: a.filter(([, e]) => (e.hb || 0) & 14).length / a.length * 100, p1: a.filter(([, e]) => e.hb).length / a.length * 100 }))
    .filter(x => x.p1 > 0).sort((x, y) => y.p3 - x.p3 || y.p1 - x.p1);
  const small = G.filter(([, a]) => a.length < IND_MIN).length, unc = stocks(e => !e.i).length;
  $("indNote").textContent = `${fmtD(S.d)} · ${st.length} industries with ${IND_MIN}+ companies and at least one fresh high, ranked by the share at a 3-month high (dark) and a 1-month high (pale). ${small} smaller industries (3–${IND_MIN - 1} companies) are not ranked — one stock would swing them — but stay in the picker. Tap one for all its stocks.`;
  if (!$("uncBtn")) { const b = el("button", "more", ""); b.id = "uncBtn"; b.type = "button"; $("indMore").after(b); b.onclick = () => panel($("indPanel"), `Unclassified · ${stocks(e => !e.i).length} companies with no Yahoo industry`, stocks(e => !e.i).map(([s, e]) => [s, e]).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)), e => `₹${Math.round(e.t || 0)} Cr/day${e.hb ? " · ★" : ""}`, "Biggest by turnover first. They are left out of the industry panels; an override table (site/universe_overrides.json) can map them."); }
  $("uncBtn").textContent = `Unclassified companies (${unc}) — no Yahoo industry`;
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
  st.slice(0, 20).forEach(x => {
    const ew = x.r20eq, tw = x.r20w, clash = ew != null && tw != null && (Math.sign(ew) !== Math.sign(tw) || Math.abs(ew - tw) > 5);
    barRow(box, x.i, `${x.stage} · 20d median ${sgn(x.r20)}%${ew != null ? ` · equal-wt ${sgn(ew)}% vs turnover-wt ${sgn(tw)}%${clash ? " ⚠ disagree" : ""}` : ""} · ${x.n} companies`, x.gain, x.gain, `${x.a50p}% → ${x.a50}%`, () => openIndustry($("turnPanel"), x.i), x.a50p);
  });
  if (!st.length) box.append(el("div", "empty", "No turnaround industries right now — try a smaller gain."));
}
$("turnGain").onchange = () => { renderTurn(); renderSteps(rows()); };

function renderRsUp() {
  const box = $("rsuList"); box.innerHTML = "";
  if (!S || !Object.values(S.s).some(e => e.x5 != null || e.x10 != null)) { $("rsuNote").textContent = "Not available yet."; return; }
  const up = +$("rsuUp").value, min = parseInt($("rsuMin").value) || 1;
  const k10 = Object.values(S.s).some(e => e.x10 != null);
  const X = e => k10 ? e.x10 : e.x5, XP = e => k10 ? e.x10p : e.x5p, RW = e => k10 ? e.rs10 : e.rsw;
  const arr = stocks(e => X(e) != null && RW(e) != null && X(e) > 0 && X(e) > XP(e) && e.rs - RW(e) >= up && e.rs >= min && e.t >= 1);
  const by = new Map(); for (const [s, e] of arr) { const k = e.i || "Other"; if (!by.has(k)) by.set(k, []); by.get(k).push([s, e]); }
  V.rsu = arr.length;
  const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const nS = k10 && S.cfg ? S.cfg.rs_improve_sessions : 5;
  $("rsuNote").textContent = `${fmtD(S.d)} · ${arr.length} stocks in ${groups.length} industries whose price relative to the Nifty 500 rose over the last ${nS} sessions, and by more than in the ${nS} sessions before, with the RS rating up ${up}+ points versus ${nS} sessions ago (now ${min}+). Grouped by industry, most names first.`;
  groups.slice(0, rsuShown).forEach(([name, list]) => {
    list.sort((a, b) => (b[1].rs - RW(b[1])) - (a[1].rs - RW(a[1])));
    const g = el("div", "rsug"), h = el("h4"); h.append(name, " ", el("span", null, `${list.length}`)); const c = el("div", "chips");
    chips(c, list.map(([s, e]) => [s, e]), e => `RS ${e.rs} (+${e.rs - RW(e)}) · ADR ${e.adr ?? "–"}%`, 6, 50);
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
  chips($("momChips"), arr, v => `+${v}%`, 24);
  const box = $("momIndList"); box.innerHTML = "";
  indGroups().map(([i, a]) => ({ i, n: a.length, k: a.filter(([, e]) => pass(e)).length })).filter(x => x.k).map(x => ({ ...x, p: x.k / x.n * 100 }))
    .sort((a, b) => b.p - a.p).slice(0, 12).forEach(x => barRow(box, x.i, `${x.k} of ${x.n}`, x.p, x.p, `${Math.round(x.p)}%`, () => { $("momInd").value = x.i; renderMom(); }));
}
for (const id of ["momGain", "momDays", "momInd"]) $(id).addEventListener(id === "momGain" ? "input" : "change", renderMom);

function renderRs() {
  if (!S) return;
  const min = parseInt($("rsMin").value) || 1, ind = $("rsInd").value;
  const arr = stocks(e => e.rs >= min && (!ind || e.i === ind)).map(([s, e]) => [s, e]).sort((a, b) => b[1].rs - a[1].rs);
  $("rsNote").textContent = `${arr.length} stocks rated ${min}+${ind ? ` in ${ind}` : ""}, of ${nIN(S.rsUniverse)} rated. 99 = beat 99% of them over 12 months, the latest 3 months counting double.`;
  chips($("rsChips"), arr, e => `RS ${e.rs}${e.adr != null ? ` · ADR ${e.adr}%` : ""}`, 24);
  renderNew();
  $("rsMore").hidden = true;
}
for (const id of ["rsMin", "rsInd"]) $(id).addEventListener("change", () => { rsShown = 60; renderRs(); });
function renderNew() {
  if (!$("newChips")) return;
  const arr = stocks(e => e.rsn != null).map(([s, e]) => [s, e]).sort((a, b) => b[1].rsn - a[1].rsn);
  const c = S && S.cfg ? S.cfg : { new_issue_min_sessions: 63, rs_min_sessions: 240, rs_min_turnover_cr: 1, rs_min_price: 10 };
  $("newNote").textContent = arr.length ? `${arr.length} companies listed for ${Math.round(c.new_issue_min_sessions / 21)}–12 months (${c.new_issue_min_sessions}–${c.rs_min_sessions - 1} sessions of history), ₹${c.rs_min_turnover_cr} Cr+ turnover, price ₹${c.rs_min_price}+, ranked among themselves (1–99) on their return since listing plus the latest quarter. Not comparable with the main RS rating.`
    : "Arrives with the next evening update.";
  chips($("newChips"), arr, e => `New RS ${e.rsn}${e.adr != null ? ` · ADR ${e.adr}%` : ""}`, 12);
}
$("rsMore").onclick = () => { rsShown += 150; renderRs(); };

/* ── Step 4 shortlist (data/setups.json, built nightly by .github/workflows/setups.py) ── */
const STATE_TXT = { watching: "Watching", triggered: "Triggered", extended: "Extended", study: "Study only", stale: "Expired", noTrigger: "No trigger yet" };
function setupTable(list, opts = {}) {
  const tb = el("table", "st2" + ($("slAll") && $("slAll").checked ? " all" : ""));
  const cols = [["#", null], ["Stock", null], ["State", null], ["Close", null], ["Trigger", "Trigger"], ["Stop", null], ["Risk", "Risk"], ["Risk / ADR", null, "x1"],
    ["To trigger", null, "x1"], ["RS", "RS", "x1"], ["ADR", null, "x2"], ["Turnover", null, "x2"], ["Rel. vol", "RVOL", "x2"], ["Valid", null, "x2"]];
  const h = tb.createTHead().insertRow();
  cols.forEach(([n, term, cls]) => { const th = el("th"); th.scope = "col"; if (cls) th.className = cls; if (term && GLOSS[term]) th.append(termEl(n, term)); else th.textContent = n; h.append(th); });
  const body = tb.createTBody(), L = list.map(x => x.symbol);
  list.forEach((x, i) => {
    const tr = body.insertRow();
    let ci = 0;
    const td = (v, cls) => { const c = tr.insertCell(); if (cls) c.className = cls; c.dataset.l = cols[ci++][0]; if (v instanceof Node) c.append(v); else c.textContent = v ?? "—"; return c; };
    td(String(i + 1));
    const c1 = el("div"), a = stockLink(el("a", null, x.symbol), x.symbol, L); c1.append(a);
    const nm = coName(x.symbol); if (nm) c1.append(el("span", "co", nm));
    const bd = el("div", "badges");
    (x.scanners || [x.scanner]).forEach(k => { const b = el("span", "bdg" + (k === (x.stopFrom || x.scanner) ? " src" : ""), (SU.names || {})[k] || k); b.title = k === (x.stopFrom || x.scanner) ? "Trigger and stop come from this scanner (tightest valid stop)" : "Also found by this scanner"; bd.append(b); });
    c1.append(bd);
    if (x.events && x.events.length) c1.append(el("span", "ev", "⚑ " + x.events.join(" · ")));
    if (x.note) c1.append(el("span", "ev", x.note));
    td(c1);
    const stt = el("span", x.state === "triggered" ? "st-t" : "st-w", STATE_TXT[x.state] || x.state);
    const sc = td(stt); if (x.ext != null && x.state !== "watching") sc.append(el("span", "co", `${x.ext >= 0 ? "+" : ""}${x.ext}% vs trigger`));
    td(`₹${(+x.close).toFixed(1)}`);
    td(x.trigger ? `₹${(+x.trigger).toFixed(1)}` : "—");
    const s2 = td(x.stop ? `₹${(+x.stop).toFixed(1)}` : "—"); if (x.stopSrc) s2.append(el("span", "co", x.stopSrc));
    td(x.risk != null ? `${x.risk}%` : "—", "down");
    td(x.riskAdr != null ? `${x.riskAdr}×` : "—", "x1");
    td(x.state === "watching" && x.dist != null ? `${x.dist}%` : x.ext != null ? `${x.ext >= 0 ? "+" : ""}${x.ext}% past` : "—", "x1");
    td(x.rs ?? "—", "x1");
    td(x.adr != null ? `${x.adr}%` : "—", "x2");
    td(x.t != null ? `₹${nIN(Math.round(x.t))} Cr` : "—", "x2");
    td(x.rv != null ? `${x.rv}×` : "—", "x2");
    td(x.valid ? `${x.age || 1} of ${x.valid}` : "—", "x2");
  });
  return tb;
}
function renderShortlist() {
  const box = $("slTable").parentNode, grp = $("slGroups"); grp.innerHTML = "";
  if (!SU) { $("slRules").textContent = "Tonight's shortlist is not ready yet — it is built after the evening scan. The raw scanner lists are below."; box.innerHTML = ""; $("slCounts").textContent = ""; return; }
  const R = SU.regime, rr = R.rules, c = SU.counts, cfg = SU.config;
  $("slRules").innerHTML = `Step 1 says <b>${R.word}</b> (breadth ${R.score}/100), so the default list keeps only: RS <b>${rr.rs}+</b>, risk <b>${rr.risk}% or less</b>, turnover <b>₹${rr.turnover} Cr+</b>, at most <b>${rr.max}</b> stocks${rr.countertrend === "separate" ? ", and countertrend scanners (bottoms, first base, CHoCH, undercut) shown apart — they fail more often in a weak market" : ""}. One row per stock: the badges are every scanner that found it; the gold badge gave the trigger and the tightest valid structural stop. Ranked by the composite score on the methodology page. A setup triggers when a session <b>closes</b> at or above the trigger.`;
  $("slCounts").innerHTML = `${fmtD(SU.date)}: <b>${nIN(c.rows)}</b> scanner rows (<b>${nIN(c.unique)}</b> unique stocks) → <b>${nIN(c.gatedRows)}</b> rows / <b>${nIN(c.gatedUnique)}</b> stocks pass the tradability gate → <b>${nIN(c.actionableUnique)}</b> stocks with a live, in-cap setup → <b>${c.shortlist}</b> pass the ${R.word.toLowerCase()}-market gate${c.overMax ? ` (top ${rr.max} shown, ${c.overMax} more qualified)` : ""}.`;
  box.innerHTML = ""; box.append(setupTable(SU.shortlist));
  if (!SU.shortlist.length) box.append(el("p", "empty", `No stock passes tonight's ${R.word.toLowerCase()}-market gate. That is an answer too: there is nothing worth the risk.`));
  const add = (title, note, list) => {
    if (!list || !list.length) return;
    const d = el("details", "grp"), sm = el("summary", null, `${title} (${list.length})`); d.append(sm, el("p", null, note));
    const w = el("div", "twrap sl"); d.addEventListener("toggle", () => { if (d.open && !w.childNodes.length) w.append(setupTable(list)); }, { once: false }); d.append(w); grp.append(d);
  };
  add("Countertrend setups", "Bottoms, first base after the turn, CHoCH and undercuts — they buy weakness and have a higher failure rate in a weak market. Shown apart, not hidden.", SU.countertrend);
  add("Triggered, within reach", `Closed past the trigger by no more than ${cfg.MAX_EXT_PCT}% or ${cfg.MAX_EXT_ADR}× ADR (whichever is smaller) — all scanners, before the regime gate.`, SU.groups.triggered);
  add("Extended — too far past the trigger", "Already beyond the extension limit: chasing here means a wider real stop. Wait for a new setup.", SU.groups.extended);
  add("Study only — stop too far", `Risk above ${cfg.MAX_RISK_PCT}% or above ${cfg.MAX_RISK_ADR}× the stock's ADR. Includes same-day episodic pivots, where the EP-day low is usually too far: the tradeable EP is the delayed one.`, SU.groups.study);
  add("Expired", `Seen for more than ${cfg.VALID_SESSIONS} sessions without triggering (strong-start entries: ${cfg.VALID_SESSIONS_BY_SCANNER.startlive}).`, SU.groups.stale);
  const rm = {}; Object.values(SU.perScanner).forEach(p => Object.entries(p.removed).forEach(([k, v]) => rm[k] = (rm[k] || 0) + v));
  $("uniGate").textContent = `the tradability gate: companies only (no ETFs, index funds, REITs / InvITs), 20-day turnover ₹${cfg.MIN_TURNOVER_CR} Cr+, price ₹${cfg.MIN_PRICE}+, not under ASM / GSM surveillance or trade-to-trade, not apparently locked at a circuit, and enough history for the scanner's lookbacks. Removed tonight: ${Object.entries(rm).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(" · ") || "none"}. Earnings / ex-dates: ${SU.events}.`;
}
$("slAll") && $("slAll").addEventListener("change", () => renderShortlist());

const SCANS = [
  ["ep", "Episodic pivots (Stockbee)", "Episodic pivot", "A neglected stock jumps 8%+ on the biggest volume in months after a surprise — trigger above the EP-day high, stop at its low."],
  ["bottom", "Bottom finder", "Bottom finder", "4th base of a fall, or a selling climax (sharpest fall on the highest volume) — trigger at the break, stop at the low."],
  ["kell", "First base after the turn", "Kell", "Kell cycle: beaten down, turned up above the 9/21/50 EMA, now in its 1st–2nd base."],
  ["qulla", "Qullamaggie-style base", "Qullamaggie", "Breakouts after a big move, and episodic pivots (10%+ gaps on big volume)."],
  ["tight", "Tight near highs", "Tight", "Tight range just under the high — anticipated breakouts."],
  ["vcp", "VCP (Minervini trend template)", "VCP", "Volatility contraction patterns in Stage-2 uptrends."],
  ["manas", "Manas-style momentum", "Manas", "Momentum leaders in tight bases."],
  ["start", "Strong-start watch (Manas-style)", "Watch", "Strong-start candidates for the next session, with a watch score."],
  ["startlive", "Strong-start entries (3 days)", "Manas", "Strong starts that triggered in the last 3 sessions."],
  ["flag", "Flags", "Flag", "Tight flags after a sharp pole."],
  ["base", "Cup / flat base", "Bases", "Classic bases near the pivot."],
  ["india", "India momentum", "India", "High-momentum stocks near highs."],
  ["undercut", "Undercut & rally", "Undercut", "Undercut of support and reclaim."],
  ["smc", "CHoCH + gap", "Smart Money", "Change of character, then a pullback into the gap / order block."],
  ["rvol", "Purple dot (relative volume)", "RVOL", "Unusual-volume breakouts (purple dot)."],
  ["canslim", "CAN SLIM-style", "CAN SLIM", "Earnings + price leaders."],
];
function renderScans() {
  const grid = $("scanGrid"); grid.innerHTML = "";
  if (!SC || !SC.modes) { $("scanNote").textContent = "Tonight's scan results are not available yet — the scan runs after the close."; return; }
  const shownN = SCANS.filter(([k]) => SC.modes[k]).length;
  $("scanNote").textContent = SU ? `${shownN} scanners, ${fmtD(SC.dataDate)} data, after the tradability gate (counts per scanner show what was removed and why). Every row: close, trigger, the scanner's structural stop, risk, risk ÷ ADR, distance to trigger, RS. Not advice — check every chart.`
    : `${shownN} scanners, ${fmtD(SC.dataDate)} data (raw lists — the gated shortlist is not ready yet). Not advice — check every chart.`;
  for (const [k, name, gk, desc] of SCANS) {
    const m = SC.modes[k]; if (!m) continue;
    const res = SU && SU.rows[k] ? SU.rows[k] : (m.results || []);
    const box = el("div", "scan"); box.id = `scan-${k}`;
    const h = el("h4"), nb = el("b", null, name);

    const hb = el("button"); hb.type = "button"; hb.append(nb, el("span", null, `${res.length} found`)); h.append(hb);
    if (GLOSS[gk]) { const i = el("span", "tinfo", "i"); i.dataset.term = gk; i.tabIndex = 0; i.setAttribute("role", "button"); i.setAttribute("aria-label", `What is ${name}?`); h.append(i); }
    const narrow = matchMedia("(max-width: 640px)").matches, idx = grid.children.length;
    if (narrow && idx >= 2 && location.hash.slice(1) !== box.id) box.classList.add("fold");
    hb.setAttribute("aria-expanded", String(!box.classList.contains("fold")));
    hb.onclick = () => { box.classList.toggle("fold"); hb.setAttribute("aria-expanded", String(!box.classList.contains("fold"))); };
    box.append(h, el("p", null, desc));
    if (SU && SU.perScanner[k]) { const p = SU.perScanner[k], rmv = Object.entries(p.removed).map(([a, b]) => `${a} ${b}`).join(", ");
      box.append(el("p", "gate", `${p.rows} found → ${p.afterGate} after the gate${rmv ? ` (${rmv})` : ""} · watching ${p.watching} · triggered ${p.triggered} · extended ${p.extended} · study ${p.study}${p.stale ? ` · expired ${p.stale}` : ""}${p.noTrigger ? ` · no trigger yet ${p.noTrigger}` : ""}`)); }
    if (!res.length) { box.append(el("div", "empty", "Nothing passes tonight.")); grid.append(box); continue; }
    if (SU && SU.rows[k]) { const w = el("div", "twrap sl"), lst = [...res].sort((a, b) => ["watching", "triggered", "extended", "study", "stale", "noTrigger"].indexOf(a.state) - ["watching", "triggered", "extended", "study", "stale", "noTrigger"].indexOf(b.state) || (a.risk ?? 99) - (b.risk ?? 99));
      let n = 8; const drawS = () => { w.innerHTML = ""; w.append(setupTable(lst.slice(0, n))); }; drawS(); box.append(w);
      if (lst.length > n) { const mb = el("button", "more", `Show all ${lst.length}`); mb.onclick = () => { n = lst.length; drawS(); mb.remove(); }; box.append(mb); }
      grid.append(box); continue; }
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
