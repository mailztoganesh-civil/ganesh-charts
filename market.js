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

// daily market breadth video (shown only once /media/daily/latest.json exists)
(async () => {
  const w = $("dayWrap"), d = $("dayDlg"), v = $("dayEl");
  if (!w || !d || !v) return;
  let j = null;
  try { const r = await fetch(`/media/daily/latest.json?t=${Math.floor(Date.now() / 600000)}`); if (r.ok) j = await r.json(); } catch {}
  if (!j || !j.video) return;
  v.poster = `/media/daily/${j.poster}?d=${j.date}`; v.src = `/media/daily/${j.video}?d=${j.date}`;
  $("dayDate").textContent = j.label || j.date; w.hidden = false;
  $("dayOpen").onclick = () => { v.preload = "auto"; if (d.showModal) d.showModal(); else d.setAttribute("open", ""); v.play().catch(() => {}); };
  const close = () => { v.pause(); if (d.close) d.close(); else d.removeAttribute("open"); };
  $("dayClose").onclick = close; d.addEventListener("close", () => v.pause());
  d.addEventListener("click", e => { if (e.target === d) close(); });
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
// the ONE breadth read: score / word / % fields written into data/breadth.json by breadth_read.py — never recomputed here
function readOf(r) { return { p50: r.p50, score: r.score, word: r.word || "—" }; }

function renderAll() {
  const R = rows();
  if (!R.length) return;
  renderHero(R); renderPulse(R); renderMM(R); renderTable(); renderArchive(R); renderHl(R); renderHeat(R); renderInd(); renderTurn(); renderRsUp(); renderMom(); renderRs(); renderShortlist(); renderScans();
  renderSteps(R); renderUniverse(R);
}

/* ── universes: which stocks each panel counts, from the data itself ── */
function renderUniverse(R) {
  // The "Counted:" notes are written into the HTML by build_site.py from the same nightly files (one universe table,
  // /methodology/#universes), so they are not rewritten here.
}

/* ── the 4-step read: Market → Sectors → Stocks → Setups ── */
const V = {};
const TABS = ["market", "sectors", "stocks", "setups"];
const TAB_OF = { mm: "market", shortlist: "setups", newrs: "stocks", pulse: "market", table: "market", hl: "market", heat60: "market", archive: "market", ind: "sectors", turn: "sectors", rs: "stocks", rsu: "stocks", mom: "stocks", scans: "setups" };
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
const setNavH = () => { const n = document.querySelector("nav.tabs"); if (n) document.documentElement.style.setProperty("--navh", `${n.offsetHeight}px`); };
setNavH(); addEventListener("resize", setNavH);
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
  const was = $("rdScore") ? $("rdScore").textContent.trim() : "";
  if (was && /^\d+$/.test(was) && $("rdDate") && $("rdDate").textContent.trim() === fmtD(t.d) && +was !== score)
    console.error(`Ganesh Charts: static breadth ${was} differs from data/breadth.json ${score} for ${t.d}`);
  setText("condWord", word); $("condWord").className = cls; setText("condText", text);
  setText("rdDate", fmtD(t.d)); setText("rdScore", score); $("condBar").style.left = `${score}%`; setText("condPct", `${score}/100`);
  setText("rsP50", `${p50}%`); $("rsP50").className = p50 >= 50 ? "up" : "down";
  setText("rsHL", `${nIN(t.h1m)} / ${nIN(t.l1m)}`); $("rsHL").className = t.h1m >= t.l1m ? "up" : "down";
  if (R[1]) setText("rdCmp", `Breadth ${score}, was ${readOf(R[1]).score} on ${fmtD(R[1].d)}. ${indexRead(t, word)}`);
}
function renderPulse(R) {
  const t = R[0], p50 = t.p50, p200 = t.p200, p20 = t.p20, th = t.thU - t.thD;
  const y = R[1], dl = (now, was, unit) => y == null ? "" : `${sgn(now - was)}${unit || ""} vs ${fmtS(y.d)}`;
  $("pulseNote").textContent = `${fmtD(t.d)} · ${nIN(t.n)} NSE-listed companies traded.`;
  const box = $("tiles"); box.innerHTML = "";
  const tile = (lab, val, sub, cls, term, delta) => { const d = el("div", "tile"), sm = el("small"); sm.append(term ? termEl(lab, term) : lab); d.append(sm); d.append(el("b", cls, val), el("span", null, sub)); if (delta) d.append(el("span", "vdelta", delta)); box.append(d); };
  if (y) { const a = readOf(t), b = readOf(y); tile("Breadth score", `${a.score}/100`, a.word, a.word === "Strong" ? "up" : a.word === "Weak" ? "down" : "", "breadth score", dl(a.score, b.score)); }
  const pcN = (x, p) => p != null ? `${p}%` : `${Math.round(x / Math.max(1, t.n) * 1000) / 10}%`;
  tile("Up 4.5%+ today", pcN(t.up45, t.up45p), `${nIN(t.up45)} up · ${nIN(t.dn45)} (${pcN(t.dn45, t.dn45p)}) down`, t.up45 > t.dn45 ? "up" : "down", "Up / down 4.5%");
  tile("1-month highs vs lows", `${nIN(t.h1m)} / ${nIN(t.l1m)}`, t.h1m > t.l1m ? "highs lead" : "lows lead", t.h1m > t.l1m ? "up" : "down", null, y ? `was ${nIN(y.h1m)} / ${nIN(y.l1m)}` : "");
  tile("52-week highs vs lows", `${nIN(t.h52)} / ${nIN(t.l52)}`, "intraday", t.h52 > t.l52 ? "up" : "down");
  tile("Above 20-day avg", `${p20}%`, `${nIN(t.a20)} of ${nIN(t.a20 + t.b20)}`, p20 >= 50 ? "up" : "down");
  tile("Above 50-day avg", `${p50}%`, `${nIN(t.a50)} of ${nIN(t.a50 + t.b50)}`, p50 >= 50 ? "up" : "down", null, y ? dl(p50, y.p50, " pts") : "");
  tile("Above 200-day avg", `${p200}%`, `${nIN(t.a200)} of ${nIN(t.a200 + t.b200)}`, p200 >= 50 ? "up" : "down");
  const thp = t.thUp != null ? Math.round((t.thUp - t.thDp) * 10) / 10 : Math.round(th / Math.max(1, t.n) * 1000) / 10;
  tile("Monthly thrust", `${thp > 0 ? "+" : ""}${thp}%`, `${t.thU} up 25% − ${t.thD} down 25% (${sgn(th)} stocks)`, th > 0 ? "up" : th < 0 ? "down" : "", "Monthly thrust");
  if (t.nL != null && t.scoreL != null) { const lp = t.p50L, ls = t.scoreL; tile("Liquid breadth", `${ls}/100`, `₹1 Cr+ turnover · ${nIN(t.nL)} companies · ${lp}% > 50-day`, ls >= 60 ? "up" : ls <= 40 ? "down" : "", "breadth score"); }
  if (t.ix != null && t.ix50 != null) tile("Nifty 500", nIN(Math.round(t.ix)), `${t.ix > t.ix50 ? "above" : "below"} 50-day${t.ix200 != null ? ` · ${t.ix > t.ix200 ? "above" : "below"} 200-day` : ""}${t.dd != null ? ` · ${t.dd} dist. days` : ""}`, t.ix > t.ix50 ? "up" : "down");
}

/* ── Market Monitor (Stockbee, Pradeep Bonde — situational awareness) ── */
let mmShown = 20;
const lvlCls = l => l === "extreme" || l === "very high" ? " r" : l === "high" ? " w" : "";
function renderMM(R) {
  const T = $("mmT"); if (!T) return;
  const rs = R.filter(r => r.mm && r.mm.read); if (!rs.length) { $("mmNow").textContent = "The Market Monitor appears after the next nightly run."; $("mmMore").hidden = true; return; }
  const m = rs[0].mm, rd = m.read, now = $("mmNow"); now.innerHTML = "";
  const chip = (txt, cls) => now.append(el("span", "mmlab" + (cls || ""), txt));
  chip(`Primary trend: ${rd.trend}`, rd.trend === "bullish" ? " g" : " r");
  chip(`10-day ratio ${m.r10 ?? "—"}: ${rd.r10s || "—"}`, rd.r10s === "bullish thrust" ? " g" : rd.r10s === "bearish" ? " r" : "");
  chip(`5-day ratio ${m.r5 ?? "—"}: ${rd.r5s || "—"}`, rd.r5s === "bullish thrust" ? " g" : rd.r5s === "bearish" ? " r" : "");
  chip(`Buying ${m.up4}: ${rd.buy}`, rd.buy === "normal" ? "" : " g");
  chip(`Selling ${m.dn4}: ${rd.sell}`, rd.sell === "normal" ? "" : " r");
  const fl = $("mmFlags"); fl.innerHTML = "";
  (rd.flags.length ? rd.flags : ["No breadth extreme today."]).forEach(f => fl.append(el("li", null, f)));
  const k = rd.scale, th = n => Math.round(n * k);
  $("mmScale").textContent = `Stockbee's thresholds are counts on a US universe of about 6,000 stocks; on our ${nIN(m.n)} liquid companies they scale to: 4% days ${th(300)} high, ${th(500)} very high, ${th(1000)} extreme; 25%-in-a-quarter extreme below ${th(200)}; 50%-in-a-month extreme above ${th(20)}.`;
  const cols = ["Date", "Up 4%", "Down 4%", "5-day ratio", "10-day ratio", "Up 25% qtr", "Down 25% qtr", "Up 25% month", "Down 25% month", "Up 50% month", "Down 50% month", "Up 13% 34d", "Down 13% 34d", "Above 40-day", "Universe"];
  T.innerHTML = "";
  const h = T.createTHead().insertRow(); cols.forEach(n => { const th_ = el("th", null, n); th_.scope = "col"; h.append(th_); });
  const b = T.createTBody();
  rs.slice(0, mmShown).forEach(r => {
    const x = r.mm, q = x.read, tr = b.insertRow();
    const td = (v, cls) => { const c = tr.insertCell(); c.textContent = v ?? "—"; if (cls) c.className = cls.trim(); return c; };
    td(fmtS(r.d));
    td(x.up4, lvlCls(q.buy).replace("r", "g")); td(x.dn4, lvlCls(q.sell));
    td(x.r5, q.r5s === "bullish thrust" ? "g" : q.r5s === "bearish" ? "r" : ""); td(x.r10, q.r10s === "bullish thrust" ? "g" : q.r10s === "bearish" ? "r" : "");
    td(x.up25q, x.up25q > x.dn25q ? "g" : ""); td(x.dn25q, x.dn25q > x.up25q ? "r" : "");
    td(x.up25m); td(x.dn25m); td(x.up50m); td(x.dn50m); td(x.up13); td(x.dn13);
    td(x.t40 != null ? `${x.t40}%` : "—", x.t40 != null && x.t40 < 10 ? "r" : ""); td(nIN(x.n));
  });
  $("mmMore").hidden = mmShown >= rs.length;
}
$("mmMore") && ($("mmMore").onclick = () => { mmShown += 40; renderMM(rows()); });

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
    names.forEach(([n, k]) => sel.append(new Option(id === "indPick" ? `${n} (${k} tracked)` : n, n)));
    sel.value = cur;
  }
  const st = G.filter(([, a]) => a.length >= IND_MIN).map(([i, a]) => ({ i, n: a.length, p3: a.filter(([, e]) => (e.hb || 0) & 14).length / a.length * 100, p1: a.filter(([, e]) => e.hb).length / a.length * 100 }))
    .filter(x => x.p1 > 0).sort((x, y) => y.p3 - x.p3 || y.p1 - x.p1);
  const small = G.filter(([, a]) => a.length < IND_MIN).length, unc = stocks(e => !e.i).length;
  $("indNote").textContent = `${fmtD(S.d)} · ${st.length} industries with ${IND_MIN}+ companies and at least one fresh high, ranked by the share at a 3-month high (dark) and a 1-month high (pale). ${small} smaller industries (3–${IND_MIN - 1} companies) are not ranked — one stock would swing them — but stay in the picker. Tap one for all its stocks.`;
  if (!$("uncBtn")) { const b = el("button", "more", ""); b.id = "uncBtn"; b.type = "button"; $("indMore").after(b); b.onclick = () => panel($("indPanel"), `Unclassified · ${stocks(e => !e.i).length} companies with no Yahoo industry`, stocks(e => !e.i).map(([s, e]) => [s, e]).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)), e => `₹${Math.round(e.t || 0)} Cr/day${e.hb ? " · ★" : ""}`, "Biggest by turnover first. They are left out of the industry panels; an override table (site/universe_overrides.json) can map them."); }
  $("uncBtn").textContent = `Unclassified companies (${unc}) — no Yahoo industry`;
  const box = $("indList"); box.innerHTML = "";
  st.slice(0, indShown).forEach(x => barRow(box, x.i, `${x.n} tracked companies`, x.p3, x.p1, Math.round(x.p3) === Math.round(x.p1) ? `${Math.round(x.p1)}%` : `${Math.round(x.p3)}% · ${Math.round(x.p1)}%`, () => openIndustry($("indPanel"), x.i)));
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
  $("turnNote").textContent = `${st.length} industries that were weak (lagging over 6 months, or mostly below the 50-day) and are now turning: share above the 50-day up ${g}+ points in 20 sessions and beating the market (median ${sgn(m.r20)}% in 20 days). Counts are liquid companies (₹0.5 Cr+ turnover), so they are smaller than the picker's; industries with fewer than ${IND_MIN} are flagged low sample (the leadership ranking needs ${IND_MIN}+). Grey bar = 20 sessions ago, teal = the gain; the numbers on the right say the same.`;
  V.turn = st;
  const box = $("turnList"); box.innerHTML = "";
  st.slice(0, 20).forEach(x => {
    const ew = x.r20eq, tw = x.r20w, clash = ew != null && tw != null && (Math.sign(ew) !== Math.sign(tw) || Math.abs(ew - tw) > 5);
    barRow(box, x.i, `${x.stage} · 20d median ${sgn(x.r20)}%${ew != null ? ` · equal-wt ${sgn(ew)}% vs turnover-wt ${sgn(tw)}%${clash ? " ⚠ disagree" : ""}` : ""} · ${x.n} liquid companies${x.n < IND_MIN ? " · ⚠ low sample" : ""}`, x.gain, x.gain, `${x.a50p}% → ${x.a50}%`, () => openIndustry($("turnPanel"), x.i), x.a50p);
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
const STATE_TXT = { watching: "Watching", triggered: "Triggered", fellBack: "Triggered, fell back", extended: "Extended", study: "Study only", stale: "Expired", noTrigger: "No trigger yet" };
const STATE_ORDER = ["watching", "triggered", "fellBack", "extended", "study", "stale", "noTrigger"];
function earnTxt(x) {
  const e = x.earn, days = SU && SU.config ? SU.config.EARNINGS_GATE_DAYS : 21;
  if (!e || e.s === "unknown") return ["Unknown ⚠", "ev", "NSE's event calendar did not answer: results date unknown"];
  if (e.s === "date") return [`Results ${fmtS(e.d)}`, "ev", e.what || "Results"];
  return [`None in ${days}d`, "", e.next ? `Next results announced: ${fmtD(e.next)}` : `No results date announced on NSE's calendar within ${days} days`];
}
function setupTable(list, opts = {}) {
  const tb = el("table", "st2" + ($("slAll") && $("slAll").checked ? " all" : ""));
  const ranked = list.some(x => x.rank != null);
  // essential columns (always shown, phones included) are the ones the regime gate is checked against
  const cols = [["#", null], ["Stock", null], ["State", null], ...(ranked ? [["Rank", null]] : []), ["Close", null], ["Trigger", "Trigger"], ["Stop", null], ["Risk", "Risk"],
    ["RS", "RS"], ["Turnover", null], ["Valid until", null], ["Earnings", null],
    ["Risk / ADR", null, "x1"], ["To trigger", null, "x1"], ["ADR", null, "x2"], ["Rel. vol", "RVOL", "x2"]];
  const h = tb.createTHead().insertRow();
  cols.forEach(([n, term, cls]) => { const th = el("th"); th.scope = "col"; if (cls) th.className = cls; if (term && GLOSS[term]) th.append(termEl(n, term)); else th.textContent = n; h.append(th); });
  const body = tb.createTBody(), L = list.map(x => x.symbol);
  list.forEach((x, i) => {
    const tr = body.insertRow();
    let ci = 0;
    const td = (v, cls) => { const col = cols[ci++], c = tr.insertCell(), k = [cls, col[2]].filter(Boolean).join(" "); if (k) c.className = k; c.dataset.l = col[0]; if (v instanceof Node) c.append(v); else c.textContent = v ?? "—"; return c; };
    td(String(i + 1));
    const c1 = el("div", "stk"), a = stockLink(el("a", null, x.symbol), x.symbol, L); c1.append(a);
    const nm = coName(x.symbol); if (nm) { const co = el("span", "co", nm); co.title = nm; c1.append(co); }
    const bd = el("div", "badges");
    (x.scanners || [x.scanner]).forEach(k => { const b = el("span", "bdg" + (k === (x.stopFrom || x.scanner) ? " src" : ""), (SU.names || {})[k] || k); b.title = k === (x.stopFrom || x.scanner) ? "Trigger and stop come from this scanner (tightest valid stop)" : "Also found by this scanner"; bd.append(b); });
    c1.append(bd);
    if (x.events && x.events.length) c1.append(el("span", "ev", "⚑ " + x.events.join(" · ")));
    (x.fellBackAlso || []).forEach(t => c1.append(el("span", "ev", `↩ ${t}`)));
    if (x.note) c1.append(el("span", "ev", x.note));
    td(c1);
    const stt = el("span", x.state === "triggered" ? "st-t" : x.state === "fellBack" ? "st-f" : "st-w", STATE_TXT[x.state] || x.state);
    const sc = td(stt);
    if (x.state === "fellBack") sc.append(el("span", "co", `triggered ${fmtS(x.trigDate)} · ${x.since} session${x.since === 1 ? "" : "s"} ago · ${Math.abs(x.ext)}% below trigger`));
    else if ((x.state === "triggered" || x.state === "extended") && x.ext != null) sc.append(el("span", "co", `${x.ext >= 0 ? "+" : ""}${x.ext}% vs trigger${x.trigDate ? ` · since ${fmtS(x.trigDate)}` : ""}`));
    if (ranked) { const rc = td(x.rank != null ? String(x.rank) : "—", "rk"); if (x.parts) rc.title = Object.entries(x.parts).map(([k, v]) => `${k} ${v}`).join(" + "); }
    td(`₹${(+x.close).toFixed(1)}`);
    td(x.trigger ? `₹${(+x.trigger).toFixed(1)}` : "—");
    const s2 = td(x.stop ? `₹${(+x.stop).toFixed(1)}` : "—"); if (x.stopSrc) s2.append(el("span", "co", x.stopSrc));
    td(x.risk != null ? `${x.risk}%` : "—", "down");
    td(x.rs ?? "—");
    td(x.t != null ? `₹${nIN(Math.round(x.t))} Cr/day` : "—");
    const vu = td(x.validUntil ? fmtS(x.validUntil) : "—"); if (x.validUntil && x.valid) vu.append(el("span", "co", `session ${Math.min(x.age || 1, x.valid)} of ${x.valid}`));
    const [et, ec, etl] = earnTxt(x), ecell = td(et, ec); ecell.title = etl;
    td(x.riskAdr != null ? `${x.riskAdr}×` : "—");
    td(x.state === "watching" && x.dist != null ? `${x.dist}% below` : x.ext != null && x.state !== "noTrigger" ? `${x.ext >= 0 ? "+" : ""}${x.ext}%` : "—");
    td(x.adr != null ? `${x.adr}%` : "—");
    td(x.rv != null ? `${x.rv}×` : "—");
  });
  return tb;
}
function renderShortlist() {
  const box = $("slTable").parentNode, grp = $("slGroups"); grp.innerHTML = "";
  if (!SU) { $("slRules").textContent = "Tonight's shortlist is not ready yet — it is built after the evening scan. The raw scanner lists are below."; box.innerHTML = ""; $("slCounts").textContent = ""; return; }
  const R = SU.regime, rr = R.rules, c = SU.counts, cfg = SU.config, T = SU.text || {}, ed = rr.earnings_days || cfg.EARNINGS_GATE_DAYS;
  $("slRules").innerHTML = `Step 1 says <b>${R.word}</b> (breadth ${R.score}/100), so the default list keeps only: RS <b>${rr.rs}+</b>, risk <b>${rr.risk}% or less</b>, turnover <b>₹${rr.turnover} Cr+</b>, <b>no results announced within ${ed} days</b> (unknown ${cfg.EARNINGS_UNKNOWN === "pass" ? "passes, labelled" : "fails"}), at most <b>${rr.max}</b> stocks${rr.countertrend === "separate" ? ", and countertrend scanners (bottoms, first base, CHoCH, undercut) shown apart — they fail more often in a weak market" : ""}. One row per stock: the badges are every scanner that found it; the gold badge gave the trigger and the tightest valid structural stop. ${escH(T.rank || "")} A setup triggers when a session <b>closes</b> at or above the trigger. ${escH(T.validity || "")}`;
  if (T.regimeNote && !$("slNote")) { const p = el("p", "small slnote"); p.id = "slNote"; $("slCounts").after(p); }
  if ($("slNote")) $("slNote").textContent = T.regimeNote || "";
  const q = c.qualified != null ? c.qualified : c.shortlist;
  $("slCounts").innerHTML = `${fmtD(SU.date)}: <b>${nIN(c.rows)}</b> scanner rows (<b>${nIN(c.unique)}</b> unique stocks) → <b>${nIN(c.gatedRows)}</b> rows (<b>${nIN(c.gatedUnique)}</b> unique stocks) pass the tradability gate → <b>${nIN(c.actionableUnique)}</b> unique stocks with a live, in-cap setup → <b>${q}</b> stocks pass the ${R.word.toLowerCase()}-market gate${q > c.shortlist ? `; the top <b>${c.shortlist}</b> by rank are shown below (the other ${q - c.shortlist} qualified but are not shown)` : ", all shown below"}.`;
  box.innerHTML = ""; box.append(setupTable(SU.shortlist));
  if (!SU.shortlist.length) box.append(el("p", "empty", `No stock passes tonight's ${R.word.toLowerCase()}-market gate. That is an answer too: there is nothing worth the risk.`));
  const add = (title, note, list) => {
    if (!list || !list.length) return;
    const ns = new Set(list.map(x => x.symbol)).size;
    const d = el("details", "grp"), sm = el("summary", null, `${title} — ${list.length} scanner row${list.length === 1 ? "" : "s"}, ${ns} unique stock${ns === 1 ? "" : "s"}`); d.append(sm, el("p", null, note));
    const w = el("div", "twrap sl"); d.addEventListener("toggle", () => { if (d.open && !w.childNodes.length) w.append(setupTable(list)); }, { once: false }); d.append(w); grp.append(d);
  };
  const S_ = T.states || {}, G = SU.groups;
  add("Countertrend setups", "Bottoms, first base after the turn, CHoCH and undercuts — they buy weakness and have a higher failure rate in a weak market. Shown apart, not hidden. One row per stock.", SU.countertrend);
  add("Triggered, within reach", `${S_.triggered || ""} All scanners, before the regime gate.`, G.triggered);
  add("Triggered, fell back", `${S_.fellBack || ""} All scanners, before the regime gate.`, G.fellBack);
  add("Extended — too far past the trigger", `${S_.extended || ""} Chasing here means a wider real stop: wait for a new setup.`, G.extended);
  add("Study only — stop too far", `${S_.study || ""} Includes same-day episodic pivots, where the EP-day low is usually too far: the tradeable EP is the delayed one.`, G.study);
  add("Expired", S_.stale || "", G.stale);
  add("No trigger yet", S_.noTrigger || "", G.noTrigger);
  const rm = {}; Object.values(SU.perScanner).forEach(p => Object.entries(p.removed).forEach(([k, v]) => rm[k] = (rm[k] || 0) + v));
  $("uniGate").innerHTML = `the tradability gate: companies only (no ETFs, index funds, REITs / InvITs), 20-day turnover ₹${cfg.MIN_TURNOVER_CR} Cr+, price ₹${cfg.MIN_PRICE}+, not under ASM / GSM surveillance or trade-to-trade, not apparently locked at a circuit, and enough history for the scanner's lookbacks. Scanner rows removed tonight: ${escH(Object.entries(rm).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(" · ") || "none")}. ${escH(T.earnings || "")} Calendar: ${escH(SU.events)}. <a href="/methodology/#universes">All counts →</a>`;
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

    const hb = el("button"); hb.type = "button"; hb.append(nb, el("span", null, `${res.length} rows`)); h.append(hb);
    if (GLOSS[gk]) { const i = el("span", "tinfo", "i"); i.dataset.term = gk; i.tabIndex = 0; i.setAttribute("role", "button"); i.setAttribute("aria-label", `What is ${name}?`); h.append(i); }
    const narrow = matchMedia("(max-width: 640px)").matches, idx = grid.children.length;
    if (narrow && idx >= 2 && location.hash.slice(1) !== box.id) box.classList.add("fold");
    hb.setAttribute("aria-expanded", String(!box.classList.contains("fold")));
    hb.onclick = () => { box.classList.toggle("fold"); hb.setAttribute("aria-expanded", String(!box.classList.contains("fold"))); };
    box.append(h, el("p", null, desc));
    if (SU && SU.perScanner[k]) { const p = SU.perScanner[k], rmv = Object.entries(p.removed).map(([a, b]) => `${a} ${b}`).join(", ");
      box.append(el("p", "gate", `${p.rows} rows found → ${p.afterGate} after the gate${rmv ? ` (removed: ${rmv})` : ""}. Status of those ${p.afterGate} rows:`));
      const tt = el("table", "stc"), hr = tt.createTHead().insertRow(), br = tt.createTBody().insertRow();
      STATE_ORDER.forEach(s => { const th = el("th", null, STATE_TXT[s]); th.scope = "col"; hr.append(th); const c = br.insertCell(); c.textContent = p[s] || 0; if (!p[s]) c.className = "z"; });
      const th = el("th", null, "Total"); th.scope = "col"; hr.append(th); const tc = br.insertCell(); tc.textContent = STATE_ORDER.reduce((a, s) => a + (p[s] || 0), 0); tc.className = "tot";
      const tw = el("div", "twrap"); tw.append(tt); box.append(tw); }
    if (!res.length) { box.append(el("div", "empty", "Nothing passes tonight.")); grid.append(box); continue; }
    if (SU && SU.rows[k]) { const w = el("div", "twrap sl"), lst = [...res].sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || (a.risk ?? 99) - (b.risk ?? 99));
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
  }  renderTightBase(grid);
}
/* ── tight-base: pre-breakout VCP screen (data/setups.json → tightbase, built by tightbase.py) ── */
function tbTable(list, lane) {
  const tb = el("table", "tbt"), cols = [
    ["Rank"], ["Symbol", "m"], ["Sector (rank)"], ["Close", "m"], ["Pivot20 (trigger)"], ["Dist. pivot %", "m", "To pivot"], ["% below 52w high", "m", "Below high"],
    ["RS"], ["Score /6"], ["VCP /5", "m", "VCP"], ["Range15 %"], ["Contr 10/20"], ["Vol 5/50"], ["Ret20 %"], ["Ret60 %"], ["Turnover ₹Cr"], ["Days to results"], ["Also in"]];
  const h = tb.createTHead().insertRow();
  cols.forEach(([n, c, sh]) => { const th = el("th", c || null); th.scope = "col"; if (sh) { th.append(el("span", "lg", n), el("span", "sm", sh)); th.title = n; } else th.textContent = n; h.append(th); });
  const body = tb.createTBody(), L = list.map(x => x.symbol), sg = v => v == null ? "—" : `${v > 0 ? "+" : ""}${v}`;
  list.forEach((x, i) => {
    const tr = body.insertRow(); tr.className = "tbr"; tr.tabIndex = 0; tr.setAttribute("aria-expanded", "false");
    const vals = [];
    const td = (v, c, lab) => { const k = tr.insertCell(); if (c) k.className = c; if (v instanceof Node) k.append(v); else k.textContent = v ?? "—"; vals.push([lab, k.textContent]); return k; };
    td(lane === "TRIGGERED" ? "—" : String(x.rank ?? i + 1), null, "Rank");
    const s0 = el("div"), a = stockLink(el("a", null, x.symbol), x.symbol, L); s0.append(a);
    const nm = coName(x.symbol); if (nm) { const co = el("span", "co", nm); co.title = nm; s0.append(co); }
    if (x.lowFloat) s0.append(el("span", "lf", "low-float style"));
    td(s0, "m sym", "Symbol");
    td(x.industry ? `${x.industry}${x.sectorRank ? ` (#${x.sectorRank} of ${x.sectorOf})` : " (unranked)"}` : "—", "wrap", "Sector (rank)");
    td(`₹${(+x.close).toFixed(1)}`, "m", "Close");
    td(`₹${(+x.pivot20).toFixed(1)}`, null, "Pivot20 (trigger)");
    td(lane === "TRIGGERED" && x.overPivotY != null ? `+${x.overPivotY} vs yday` : sg(x.distPivot), "m" + (lane === "TRIGGERED" ? " up" : ""), "Dist. pivot %");
    td(sg(x.pct52wh), "m", "% below 52w high");
    td(x.rs ?? "—", null, "RS"); td(`${x.score}/6`, null, "Score /6");
    td(`${x.vcpPoints}/5`, "m" + (x.vcpPoints === 5 ? " up" : ""), "VCP /5");
    td(x.range15, null, "Range15 %"); td(x.contr10_20 ?? "—", null, "Contr 10/20"); td(x.volRatio ?? "—", null, "Vol 5/50");
    td(sg(x.ret20), null, "Ret20 %"); td(sg(x.ret60), null, "Ret60 %"); td(x.turnoverCr, null, "Turnover ₹Cr");
    td(x.daysToResults === "unknown" ? "unknown" : x.daysToResults == null ? "none announced" : String(x.daysToResults), null, "Days to results");
    td(x.alsoIn && x.alsoIn.length ? x.alsoIn.join(", ") : "—", "wrap", "Also in");
    const dr = body.insertRow(); dr.className = "tbd"; dr.hidden = true; const dc = dr.insertCell(); dc.colSpan = cols.length;
    const dl = el("dl");
    vals.filter(([lab]) => !["Symbol", "Close", "Dist. pivot %", "% below 52w high", "VCP /5"].includes(lab)).forEach(([lab, v]) => dl.append(el("dt", null, lab), el("dd", null, v)));
    dl.append(el("dt", null, "Shortlist"), el("dd", null, x.promote ? "Promoted" : `Not promoted: ${(x.notPromoted || []).join(", ")}`));
    dc.append(dl);
    const tog = e => { if (e.target.closest("a")) return; if (!matchMedia("(max-width: 640px)").matches) return; dr.hidden = !dr.hidden; tr.setAttribute("aria-expanded", String(!dr.hidden)); };
    tr.addEventListener("click", tog); tr.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tog(e); } });
  });
  return tb;
}
function renderTightBase(grid) {
  const T = SU && SU.tightbase; if (!T || !T.counts || T.counts.poolTotal == null) return;
  const box = el("div", "scan tbase"); box.id = "scan-tbase";
  const c = T.counts;
  box.append(el("h4", "tbname", T.name), el("p", null, T.subtitle), el("p", "tbhead", T.header));
  if (T.regime.banner) box.append(el("p", "tbban", T.regime.banner));
  if (T.rows.length) { const w = el("div", "twrap tbw" + (T.regime.grey ? " grey" : "")); w.append(tbTable(T.rows, "POOL")); box.append(w); }
  else box.append(el("div", "empty", "No stock is in the pool tonight. An empty list is information too."));
  if (c.notShown > 0) box.append(el("p", "gate", `+${c.notShown} more in pool — not shown.`));
  box.append(el("p", "gate", `${T.regime.promote ? `${c.promoted} headline rows pass the shortlist gates.` : `No shortlist promotion below breadth ${T.config.PROMOTE_MIN_BREADTH}.`} Ranked by VCP points, then a quality composite (${T.rankNote}). On a phone, tap a row for the other columns.`));
  if (T.triggered.length) {
    box.append(el("p", "tbtrig", `${T.triggeredLabel} (${c.triggeredShown}${c.triggeredTotal > c.triggeredShown ? ` of ${c.triggeredTotal}` : ""})`));
    const w2 = el("div", "twrap tbw"); w2.append(tbTable(T.triggered, "TRIGGERED")); box.append(w2);
  }
  box.append(el("p", "disc", T.disclaimer));
  grid.append(box);
}
/* ── end tight-base ── */
