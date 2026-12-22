/* Ganesh Markets — public, read-only NSE breadth site. Reads ../data/breadth.json, stocks.json, scans.json
 * (written every weekday evening by the repo's GitHub Actions). No storage needed except the theme choice. */
"use strict";
const $ = id => document.getElementById(id);
let B = null, S = null, SC = null;
let btShown = 20, hlWin = "1m", hlRange = 63, indShown = 15, rsShown = 80;
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const fmtD = d => { const [y, m, dd] = d.split("-"); return `${+dd} ${MON[+m - 1]} ${y.slice(2)}`; };
const sgn = v => (v > 0 ? "+" : "") + v;
const css = (n, f) => (getComputedStyle(document.documentElement).getPropertyValue(n).trim() || f);
const tv = s => `https://www.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(s)}`;
// members (this device has the app's access key) open stocks in their own Ganesh Charts chart, with ‹ › through the list;
// visitors open TradingView
const MEMBER = (() => { try { return !!localStorage.getItem("gc:apiKey"); } catch { return false; } })();
function stockLink(a, sym, list) {
  if (MEMBER) {
    const L = (list && list.length ? list : [sym]).slice(0, 300);
    a.href = `app.html#chart=${encodeURIComponent(sym)}&list=${encodeURIComponent(L.join(","))}`;
  } else { a.href = tv(sym); a.target = "_blank"; a.rel = "noopener"; }
  return a;
}
const BITS = { "1m": 1, "3m": 2, "6m": 4, "52": 8 };
const WIN = { "1m": ["h1m", "l1m", "1-month"], "6m": ["h6m", "l6m", "6-month"], "52": ["h52", "l52", "52-week"] };

// theme: follows the device unless the visitor picks one
(() => { try { const t = localStorage.getItem("gm:theme"); if (t) document.documentElement.dataset.theme = t; } catch {} })();
$("themeBtn").onclick = () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const t = dark ? "light" : "dark"; document.documentElement.dataset.theme = t;
  try { localStorage.setItem("gm:theme", t); } catch {}
  renderAll();
};

async function getJson(p) { try { const r = await fetch(`${p}?t=${Math.floor(Date.now() / 600000)}`); return r.ok ? await r.json() : null; } catch { return null; } }
(async () => {
  [B, S, SC] = await Promise.all([getJson("data/breadth.json"), getJson("data/stocks.json"), getJson("data/scans.json")]);
  renderAll();
})();

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function chip(sym, label, list) {
  const a = stockLink(el("a"), sym, list);
  a.append(el("b", null, sym)); if (label) a.append(" ", el("span", null, label)); return a;
}
function chips(box, arr, fmt, limit) { box.innerHTML = ""; const L = arr.map(x => x[0]); arr.slice(0, limit || arr.length).forEach(([s, v]) => box.append(chip(s, fmt(v), L))); }
function panel(host, title, arr, fmt) {
  host.innerHTML = "";
  const p = el("div", "panel"), h = el("div", "ph"), x = el("button", null, "Close");
  h.append(el("b", null, title), x); x.onclick = () => { host.innerHTML = ""; };
  const c = el("div", "chips"); chips(c, arr, fmt);
  if (!arr.length) c.append(el("span", "empty", "No stocks."));
  p.append(h, c); host.append(p); p.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
const stocks = pred => S && S.s ? Object.entries(S.s).filter(([s, e]) => pred(e, s)) : [];
const rows = () => (B && B.rows ? B.rows.filter(r => r.h1m != null) : []);

function renderAll() {
  const R = rows();
  $("upd").textContent = B ? `data to ${fmtD(B.rows[0].d)}` : "data not available";
  if (!R.length) return;
  renderHero(R); renderPulse(R); renderTable(); renderHl(R); renderHeat(R); renderInd(); renderTurn(); renderRsUp(); renderMom(); renderRs(); renderScans();
  renderSteps(R);
}

/* ── the 4-step read: Market → Sectors → Stocks → Setups ── */
const V = {};
const TABS = ["market", "sectors", "stocks", "setups"];
const TAB_OF = { pulse: "market", table: "market", hl: "market", heat60: "market", ind: "sectors", turn: "sectors", rs: "stocks", rsu: "stocks", mom: "stocks", scans: "setups" };
function setHtml(id, h) { const e = $(id); if (e) e.innerHTML = h; }
const escH = t => String(t).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function renderSteps(R) {
  const t = R[0], pct = (a, b) => Math.round(a / Math.max(1, a + b) * 100);
  const p50 = pct(t.a50, t.b50), score = Math.round(0.5 * p50 + 0.5 * pct(t.h1m, t.l1m));
  const word = score >= 60 ? "Strong" : score <= 40 ? "Weak" : "Mixed";
  const advice = { Strong: "Conditions favour pressing quality breakouts.", Weak: "Protect capital: smaller size, fewer trades, only the very best setups.", Mixed: "Be selective: leaders with high RS in leading industries only." }[word];
  setHtml("v_market", `<b>${word}</b> — breadth score ${score}/100. ${t.h1m.toLocaleString("en-IN")} stocks at a fresh 1-month high against ${t.l1m.toLocaleString("en-IN")} at a 1-month low, and ${p50}% are above the 50-day. ${advice}`);
  setHtml("b_market", word);
  const lead = (V.lead || []).slice(0, 3).map(x => escH(x.i)), turn = (V.turn || []).slice(0, 3).map(x => escH(x.i));
  setHtml("v_sectors", `${lead.length ? `Leading now: <b>${lead.join(", ")}</b>. ` : ""}${turn.length ? `Turning around: <b>${turn.join(", ")}</b>` : "No industry is turning around yet"}${V.turn && V.turn.length > 3 ? ` and ${V.turn.length - 3} more` : ""}. Look for your stocks inside these groups.`);
  setHtml("b_sectors", V.turn ? `${V.turn.length} turning` : "Where is money going?");
  const all = S && S.s ? Object.values(S.s) : [], n90 = all.filter(e => e.rs >= 90).length;
  setHtml("v_stocks", `<b>${n90.toLocaleString("en-IN")}</b> stocks have an RS rating of 90+, <b>${(V.rsu || 0).toLocaleString("en-IN")}</b> improved their RS this week and <b>${all.filter(e => e.r20 >= 20 && e.t >= 1).length.toLocaleString("en-IN")}</b> are up 20%+ in a month. Leaders come from these lists.`);
  setHtml("b_stocks", `${n90} at RS 90+`);
  if (SC && SC.modes) {
    const n = k => (SC.modes[k] && SC.modes[k].results ? SC.modes[k].results.length : 0);
    const tot = SCANS.reduce((a, [k]) => a + n(k), 0);
    setHtml("v_setups", `All ${SC.scanned.toLocaleString("en-IN")} NSE stocks scanned with ${fmtD(SC.dataDate)} data: <b>${n("ep")}</b> episodic pivots, <b>${n("bottom")}</b> bottoms, <b>${n("kell")}</b> first bases after the turn, <b>${n("qulla")}</b> Qullamaggie setups, <b>${n("tight")}</b> tight near highs and more. In a ${word.toLowerCase()} market, take only the best.`);
    setHtml("b_setups", "16 scanners");
  }
}
let navTop = 0;
function showTab(tab, section) {
  if (!TABS.includes(tab)) return;
  const nav = document.querySelector("nav.tabs");
  if (!navTop || !$(tab).hidden) navTop = nav.getBoundingClientRect().top + scrollY;
  for (const k of TABS) $(k).hidden = k !== tab;
  document.querySelectorAll(".tabs a").forEach(a => a.setAttribute("aria-selected", a.dataset.tab === tab ? "true" : "false"));
  if (tab === "market" && B) renderAll();              // charts need a visible canvas to size themselves
  if (section) {
    const t = $(section); window.scrollTo({ top: t.getBoundingClientRect().top + scrollY - nav.offsetHeight - 12, behavior: "smooth" });
  } else if (scrollY > navTop) window.scrollTo({ top: navTop, behavior: "smooth" });   // start the new step at its top
}
function route(first) {
  const h = decodeURIComponent(location.hash.slice(1));
  if (TABS.includes(h)) showTab(h, first ? h : null);
  else if (TAB_OF[h]) showTab(TAB_OF[h], h);
  else if (first) showTab("market", null);
}
addEventListener("hashchange", () => route(false));
route(true);

function renderHero(R) {
  const t = R[0], pct = (a, b) => Math.round(a / Math.max(1, a + b) * 100);
  const p50 = pct(t.a50, t.b50), hl = pct(t.h1m, t.l1m), th = t.thU - t.thD;
  const score = Math.round(0.5 * p50 + 0.5 * hl);           // 0 = every stock weak, 100 = every stock strong
  const [word, cls, text] = score >= 60 ? ["Strong", "s", "Breadth is broad: most stocks are above the 50-day and fresh highs lead lows. Conditions favour pressing quality breakouts."]
    : score <= 40 ? ["Weak", "w", "Lows outnumber highs and most stocks sit below the 50-day. Protect capital — smaller size, fewer trades."]
    : ["Mixed", "m", "A split tape. Be selective: focus on leaders with high RS and industries making fresh highs."];
  $("condWord").textContent = word; $("condWord").className = "condword " + cls; $("condText").textContent = text;
  $("condDate").textContent = fmtD(t.d); $("condBar").style.left = `${score}%`; $("condPct").textContent = `Breadth score ${score}`;
  const g = $("condGrid"); g.innerHTML = "";
  for (const [lab, val, good] of [["Above 50-day", `${p50}%`, p50 >= 50], ["1M highs / lows", `${t.h1m} / ${t.l1m}`, t.h1m >= t.l1m], ["Monthly thrust", sgn(th), th >= 0], ["Up / down 4.5%", `${t.up45} / ${t.dn45}`, t.up45 >= t.dn45]]) {
    const d = el("div"); d.append(el("small", null, lab), el("b", good ? "up" : "down", val)); g.append(d);
  }
  if (S && S.s) { $("fStocks").textContent = Object.keys(S.s).length.toLocaleString("en-IN"); $("fInd").textContent = new Set(Object.values(S.s).map(e => e.i).filter(Boolean)).size; }
}
function renderPulse(R) {
  const t = R[0], pct = (a, b) => Math.round(a / Math.max(1, a + b) * 100);
  const p50 = pct(t.a50, t.b50), p200 = pct(t.a200, t.b200), p20 = pct(t.a20, t.b20), th = t.thU - t.thD;
  $("pulseNote").textContent = `${fmtD(t.d)} · ${t.n} NSE stocks traded.`;
  const box = $("tiles"); box.innerHTML = "";
  const tile = (lab, val, sub, cls) => { const d = el("div", "tile"); d.append(el("small", null, lab)); const b = el("b", cls, val); d.append(b, el("span", null, sub)); box.append(d); };
  tile("Up 4.5%+ today", t.up45, `down 4.5%+: ${t.dn45}`, t.up45 > t.dn45 ? "up" : "down");
  tile("1-month highs vs lows", `${t.h1m} / ${t.l1m}`, t.h1m > t.l1m ? "highs lead" : "lows lead", t.h1m > t.l1m ? "up" : "down");
  tile("52-week highs vs lows", `${t.h52} / ${t.l52}`, "intraday", t.h52 > t.l52 ? "up" : "down");
  tile("Above 20-day avg", `${p20}%`, `${t.a20} stocks`, p20 >= 50 ? "up" : "down");
  tile("Above 50-day avg", `${p50}%`, `${t.a50} stocks`, p50 >= 50 ? "up" : "down");
  tile("Above 200-day avg", `${p200}%`, `${t.a200} stocks`, p200 >= 50 ? "up" : "down");
  tile("Monthly thrust", sgn(th), `${t.thU} up 25% · ${t.thD} down 25%`, th > 0 ? "up" : th < 0 ? "down" : "");
  const v = t.h1m > t.l1m && th > 0 && p50 >= 50 ? "Broad strength: highs lead lows, momentum is broad and most stocks are above the 50-day. A time to press the best setups."
    : t.l1m > 2 * t.h1m && p50 < 40 ? "Broad weakness: lows far outnumber highs and most stocks are below the 50-day. Smaller size, tighter risk — or sit on your hands."
    : "Mixed tape: be selective — trade only the leaders (high RS, industries at fresh highs, turnaround groups).";
  if ($("verdict")) $("verdict").textContent = v;
}

function renderTable() {
  const R = B.rows, tb = $("bt"); tb.innerHTML = "";
  const cols = [["Date", r => fmtD(r.d)], ["Up 4.5%", r => r.up45, r => r.up45 > r.dn45 ? "up" : ""], ["Down 4.5%", r => r.dn45, r => r.dn45 > r.up45 ? "down" : ""],
    ["Up 20%/5d", r => r.up20], ["Down 20%/5d", r => r.dn20],
    ["> 20-day", r => pc(r.a20, r.b20), r => cls50(r.a20, r.b20)], ["> 50-day", r => pc(r.a50, r.b50), r => cls50(r.a50, r.b50)], ["> 200-day", r => pc(r.a200, r.b200), r => cls50(r.a200, r.b200)],
    ["1M hi", r => r.h1m ?? "–", r => r.h1m > r.l1m ? "up" : ""], ["1M lo", r => r.l1m ?? "–", r => r.l1m > r.h1m ? "down" : ""],
    ["52W hi", r => r.h52 ?? r.hi52], ["52W lo", r => r.l52 ?? r.lo52], ["Thrust", r => r.thU != null ? sgn(r.thU - r.thD) : "–", r => r.thU - r.thD > 0 ? "up" : r.thU - r.thD < 0 ? "down" : ""]];
  function pc(a, b) { return `${Math.round(a / Math.max(1, a + b) * 100)}%`; }
  function cls50(a, b) { const p = a / Math.max(1, a + b); return p >= 0.6 ? "up" : p <= 0.4 ? "down" : ""; }
  const h = tb.insertRow(); cols.forEach(([n]) => h.append(el("th", null, n)));
  R.slice(0, btShown).forEach(r => { const tr = tb.insertRow(); cols.forEach(([, f, c]) => { const td = tr.insertCell(); td.textContent = f(r); if (c) td.className = c(r) || ""; }); });
  $("btMore").hidden = btShown >= R.length;
}
$("btMore").onclick = () => { btShown += 40; renderTable(); };

function renderHl(R) {
  const t = R[0], box = $("hlBars"); box.innerHTML = "";
  $("hlNote").textContent = `${fmtD(t.d)} · stocks trading past their 1-month, 6-month and 52-week high (teal) or low (clay), on the intraday high / low. Tap a number for the stocks.`;
  const mx = Math.max(1, ...["1m", "6m", "52"].flatMap(w => [t[WIN[w][0]], t[WIN[w][1]]]));
  for (const w of ["1m", "6m", "52"]) {
    const [hk, lk, name] = WIN[w], row = el("div", "hlrow");
    const bl = el("button", "pill lo", `${t[lk]} ›`), bh = el("button", "pill hi", `${t[hk]} ›`);
    const lb = el("div", "hlbar lo"), hb = el("div", "hlbar hi"), li = el("i"), hi = el("i");
    li.style.width = `${t[lk] / mx * 100}%`; hi.style.width = `${t[hk] / mx * 100}%`; lb.append(li); hb.append(hi);
    row.append(bl, lb, el("span", "hllab", name), hb, bh); box.append(row);
    const open = high => {
      const arr = stocks(e => ((high ? e.hb : e.lb) || 0) & BITS[w]).map(([s, e]) => [s, e.r1]).sort((a, b) => high ? b[1] - a[1] : a[1] - b[1]);
      panel($("hlPanel"), `${name} ${high ? "highs" : "lows"} · ${arr.length} stocks (today's change)`, arr, v => `${sgn(v)}%`);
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
  else $("hlCap").textContent = `${name} highs (teal) vs lows (clay), last ${D.length} sessions. Tap the chart for a day.`;
  cv.onpointerdown = e => { const b = cv.getBoundingClientRect(); drawHl(R, Math.max(0, Math.min(D.length - 1, Math.round((e.clientX - b.left - L) / ((Rr - L) / Math.max(1, D.length - 1)))))); };
}
$("hlWin").onclick = e => { const b = e.target.closest("button"); if (!b) return; hlWin = b.dataset.w; [...$("hlWin").children].forEach(x => x.classList.toggle("on", x === b)); drawHl(rows()); };
$("hlRange").onclick = e => { const b = e.target.closest("button"); if (!b) return; hlRange = +b.dataset.r; [...$("hlRange").children].forEach(x => x.classList.toggle("on", x === b)); drawHl(rows()); };
addEventListener("resize", () => { if (rows().length) drawHl(rows()); });

function renderHeat(R) {
  const D = R.slice(0, 60).reverse(), box = $("heat"); box.innerHTML = "";
  const tR = css("--tealRgb", "15,118,110"), cR = css("--clayRgb", "180,83,42");
  D.forEach(r => {
    const net = (r.h1m - r.l1m) / Math.max(1, r.n) * 100, a = Math.min(1, Math.abs(net) / 8) * 0.85 + 0.12;
    const b = el("button", "hcell"); b.title = fmtD(r.d); b.setAttribute("aria-label", fmtD(r.d));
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
  panel(host, `${name} · ${arr.length} stocks · ${nh} at fresh highs (★)`, arr, e => `${e.hb ? "★ " : ""}${e.rs ? `RS ${e.rs} ` : ""}${sgn(e.r1)}%`);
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
  $("indNote").textContent = `${fmtD(S.d)} · industries with 3+ stocks, ranked by the share at a 3-month high (dark) and a 1-month high (pale). Tap one for all its stocks.`;
  const box = $("indList"); box.innerHTML = "";
  st.slice(0, indShown).forEach(x => barRow(box, x.i, `${x.n} stocks`, x.p3, x.p1, Math.round(x.p3) === Math.round(x.p1) ? `${Math.round(x.p1)}%` : `${Math.round(x.p3)}% · ${Math.round(x.p1)}%`, () => openIndustry($("indPanel"), x.i)));
  $("indMore").hidden = st.length <= indShown; V.lead = st;
}
$("indMore").onclick = () => { indShown += 20; renderInd(); };
$("indPick").onchange = () => { if ($("indPick").value) openIndustry($("indPanel"), $("indPick").value); };

function renderTurn() {
  const I = S && S.ind; if (!I || !I._market) { $("turnNote").textContent = "Not available yet."; return; }
  const m = I._market, g = +$("turnGain").value;
  const st = Object.entries(I).filter(([k]) => k !== "_market").map(([i, x]) => ({ i, ...x, gain: x.a50 - x.a50p, rel: x.r20 - m.r20 }))
    .filter(x => (x.r126p < m.r126 || x.a50p <= 40) && x.gain >= g && x.rel > 0)
    .map(x => ({ ...x, score: x.gain + 2 * x.rel, stage: x.a50 >= 60 && x.a200 > x.a200p ? "Turn confirmed" : "Early turn" })).sort((a, b) => b.score - a.score);
  $("turnNote").textContent = `${st.length} industries that were weak (lagging over 6 months, or mostly below the 50-day) and are now turning: share above the 50-day up ${g}+ points in 20 sessions and beating the market (median ${sgn(m.r20)}% in 20 days). Grey = 20 sessions ago, teal = the gain.`;
  V.turn = st;
  const box = $("turnList"); box.innerHTML = "";
  st.slice(0, 20).forEach(x => barRow(box, x.i, `${x.stage} · 20d ${sgn(x.r20)}% · 6M ${sgn(x.r126)}% · ${x.n} stocks`, x.gain, x.gain, `${x.a50p}% → ${x.a50}%`, () => openIndustry($("turnPanel"), x.i), x.a50p));
  if (!st.length) box.append(el("div", "empty", "No turnaround industries right now — try a smaller gain."));
}
$("turnGain").onchange = renderTurn;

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
  $("momNote").textContent = `${arr.length} stocks up ${gain}%+ in ${days} trading days${ind ? ` in ${ind}` : ""} (turnover ₹1 Cr+ a day).`;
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
  $("rsNote").textContent = `${arr.length} stocks rated ${min}+${ind ? ` in ${ind}` : ""}, of ${S.rsUniverse} rated (liquid, a year of history). 99 = beat 99% of them over 12 months, the latest 3 months counting double.`;
  chips($("rsChips"), arr, v => `RS ${v}`, rsShown);
  $("rsMore").hidden = arr.length <= rsShown;
}
for (const id of ["rsMin", "rsInd"]) $(id).addEventListener("change", () => { rsShown = 80; renderRs(); });
$("rsMore").onclick = () => { rsShown += 150; renderRs(); };

const SCANS = [
  ["ep", "Episodic pivots (Stockbee)", "A neglected stock jumps 8%+ on the biggest volume in months after a surprise — buy above the EP-day high, stop at its low."],
  ["bottom", "Bottom finder", "4th base of a fall, or a selling climax (sharpest fall on the highest volume) — buy the break, stop at the low."],
  ["kell", "First base after the turn", "Kell cycle: beaten down, turned up above the 9/21/50 EMA, now in its 1st–2nd base."],
  ["qulla", "Qullamaggie setups", "Breakouts after a big move, and episodic pivots (10%+ gaps on big volume)."],
  ["tight", "Tight near highs", "Tight range just under the high — anticipated breakouts."],
  ["vcp", "VCP (Minervini)", "Volatility contraction patterns in Stage-2 uptrends."],
  ["manas", "Manas Arora setups", "Momentum leaders in tight bases."],
  ["start", "Manas · tomorrow's watchlist", "Strong-start candidates for the next session."],
  ["flag", "Flags", "Tight flags after a sharp pole."],
  ["base", "Bases (cup / flat)", "Classic bases near the pivot."],
  ["india", "India momentum", "High-momentum stocks near highs."],
  ["undercut", "Undercut & rally", "Undercut of support and reclaim."],
  ["smc", "Smart Money (CHoCH + gap)", "Change of character, buy the gap / order block."],
  ["rvol", "Relative volume", "Unusual volume breakouts."],
  ["canslim", "CAN SLIM", "Earnings + price leaders."],
];
function renderScans() {
  const grid = $("scanGrid"); grid.innerHTML = "";
  if (!SC || !SC.modes) { $("scanNote").textContent = "Scan results not available."; return; }
  $("scanNote").textContent = `Run on all ${SC.scanned} NSE stocks with ${fmtD(SC.dataDate)} data. Top names per scanner; buy = trigger / pivot, stop and risk from each scanner's own rules. Not advice — check every chart.`;
  for (const [k, name, desc] of SCANS) {
    const m = SC.modes[k]; if (!m || !m.results || !m.results.length) continue;
    const box = el("div", "scan"), h = el("h4"); h.append(el("b", null, name), el("span", null, `${m.results.length} found`));
    box.append(h, el("p", null, desc));
    const tb = el("table", "st"); let shown = 8;
    const draw = () => {
      tb.innerHTML = "";
      const hr = tb.insertRow(); for (const [t, r] of [["Stock"], ["Setup"], ["Buy", 1], ["Risk", 1]]) { const c = hr.insertCell(); c.textContent = t; c.style.color = "var(--sec)"; c.style.fontSize = "11px"; if (r) c.className = "r"; }
      m.results.slice(0, shown).forEach(r => {
        const tr = tb.insertRow(), a = stockLink(el("a", null, r.symbol), r.symbol, m.results.map(x => x.symbol));
        tr.insertCell().append(a);
        const buy = r.trigger ?? r.entry ?? r.pivot ?? r.level, sl = r.sl ?? r.stop, risk = r.risk ?? r.stopPct;
        const tag = (r.tags || []).find(t => !/^Match|^Weak/.test(t)) || r.status || "";
        const t1 = tr.insertCell(); t1.textContent = tag; t1.style.whiteSpace = "normal"; t1.style.color = "var(--sec)";
        const c2 = tr.insertCell(); c2.className = "r"; c2.textContent = buy ? `₹${(+buy).toFixed(1)}` : `₹${(+r.close).toFixed(1)}`;
        const c3 = tr.insertCell(); c3.className = "r down"; c3.textContent = risk != null ? `${(+risk).toFixed(1)}%` : (sl ? `₹${(+sl).toFixed(1)}` : "");
      });
    };
    draw(); box.append(tb);
    if (m.results.length > shown) { const mb = el("button", "more", `Show all ${m.results.length}`); mb.onclick = () => { shown = m.results.length; draw(); mb.remove(); }; box.append(mb); }
    grid.append(box);
  }
}
