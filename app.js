/* Ganesh Charts — web version of the SwiftUI app
 * Screener CSV → date filter → daily + weekly charts per stock → PDF (842 × 1190 pt pages).
 * Data via your Cloudflare Worker (nse-charts-proxy) instead of calling Yahoo directly.
 */
const OHLC_API_BASE = "https://nse-charts-proxy.mailztoganesh.workers.dev";
const cssVar = (name, fb) => { try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb; } catch { return fb; } };
const BATCH_SIZE = 5;          // same as the Swift app
let CW = 800; const CH = 460, SCALE = 2;   // CW widens only in the chart window in landscape

const $ = id => document.getElementById(id);
const state = { stocks: [], byDate: {}, dates: [], busy: false, urls: [], mode: "csv", letters: new Set() };

/* ───────── CSV (port of parseCSV) ───────── */
const pad2 = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function parseDate(raw) {
  const s = raw.trim();
  let m;
  // dd-MM-yyyy hh:mm a  /  dd-MM-yyyy HH:mm  /  dd-MM-yyyy
  if ((m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(\s+\d{1,2}:\d{2}(\s*[AaPp][Mm])?)?$/))) return ymd(new Date(+m[3], +m[2] - 1, +m[1]));
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return ymd(new Date(+m[1], +m[2] - 1, +m[3]));
  // MM/dd/yyyy is tried before dd/MM/yyyy in the Swift app
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) {
    const a = +m[1], b = +m[2];
    return a <= 12 ? ymd(new Date(+m[3], a - 1, b)) : ymd(new Date(+m[3], b - 1, a));
  }
  return null;
}

function parseCSV(text) {
  const lines = text.split(/\r?\n|\r/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return { stocks: [], byDate: {} };
  const headers = lines[0].split(",").map(h => h.trim().replace(/"/g, "").toLowerCase());
  let nameIdx = headers.findIndex(h => h === "symbol" || h.includes("symbol") || h.includes("name") || h.includes("stock"));
  if (nameIdx < 0) nameIdx = 1;
  let dateIdx = headers.findIndex(h => h === "date" || h.includes("date"));
  if (dateIdx < 0) dateIdx = 0;
  const stocks = [], byDate = {};
  for (const line of lines.slice(1)) {
    const cols = line.split(",").map(c => c.trim().replace(/"/g, ""));
    if (cols.length <= nameIdx) continue;
    const stock = cols[nameIdx].toUpperCase().trim();
    if (!stock || stock === "SYMBOL" || stock === "NAME") continue;
    if (!stocks.includes(stock)) stocks.push(stock);
    if (cols.length > dateIdx) {
      const d = parseDate(cols[dateIdx]);
      if (d) {
        (byDate[d] = byDate[d] || []);
        if (!byDate[d].includes(stock)) byDate[d].push(stock);
      }
    }
  }
  return { stocks, byDate };
}

function letterKey(sym) { return /^[A-Z]/.test(sym) ? sym[0] : "#"; }
function letterStocks() {
  return NSE_SYMBOLS.map(([s]) => s).filter(s => state.letters.has(letterKey(s)));
}

function filteredStocks() {
  if (state.mode === "letters") return letterStocks();
  if (!$("useFilter").checked || !state.dates.length) return state.stocks;
  const from = $("fromDate").value, to = $("toDate").value;
  const seen = new Set();
  for (const [d, list] of Object.entries(state.byDate)) if (d >= from && d <= to) list.forEach(s => seen.add(s));
  return state.stocks.filter(s => seen.has(s));
}

function refresh() {
  const csvMode = state.mode === "csv";
  $("paneCsv").hidden = !csvMode;
  $("paneLetters").hidden = csvMode;
  $("tabCsv").setAttribute("aria-selected", csvMode);
  $("tabLetters").setAttribute("aria-selected", !csvMode);
  $("step2").hidden = !csvMode || !state.stocks.length;
  const n = filteredStocks().length;
  $("step3").hidden = !n && !(csvMode && state.stocks.length);
  if (!csvMode) {
    const L = [...state.letters].sort((a, b) => (a === "#" ? -1 : b === "#" ? 1 : a.localeCompare(b)));
    $("letterCount").textContent = L.length ? `${n} stocks · ${L.join(", ")}` : "No letters selected";
  }
  $("filterCount").textContent = `${n} stocks in selected range`;
  $("filterCount").className = n ? "count ok" : "count none";
  $("go").textContent = `Generate PDF (${n} stocks)`;
  $("go").disabled = !n || state.busy;
}

function loadCSV(name, text) {
  const p = parseCSV(text);
  state.stocks = p.stocks; state.byDate = p.byDate;
  state.dates = Object.keys(p.byDate).sort();
  $("fileName").textContent = name;
  $("found").textContent = p.stocks.length ? `${p.stocks.length} total stocks found` : "No stocks found in this CSV";
  $("found").className = p.stocks.length ? "ok" : "err";
  $("csvDates").textContent = state.dates.length ? `CSV dates: ${state.dates[0]} to ${state.dates.at(-1)}` : "";
  if (state.dates.length) { $("fromDate").value = state.dates[0]; $("toDate").value = state.dates.at(-1); }
  refresh();
}

/* ───────── Chart length ───────── */
function approx(n, perYear) {
  const y = n / perYear;
  if (y < 1) { const m = Math.round(y * 12); return `\u2248 ${m} month${m === 1 ? "" : "s"}`; }
  return `\u2248 ${Math.round(y * 10) / 10} year${y === 1 ? "" : "s"}`;
}
function barHints() {
  $("dHint").textContent = approx(dailyBars(), 250);
  $("wHint").textContent = approx(weeklyBars(), 52);
  document.querySelectorAll(".chips:not(.stylechips) button").forEach(b => {
    const inp = $(b.parentElement.dataset.for);
    b.setAttribute("aria-pressed", String(parseInt(inp.value, 10) === +b.dataset.v));
  });
}
document.querySelectorAll(".chips:not(.stylechips) button").forEach(b => {
  b.onclick = () => { $(b.parentElement.dataset.for).value = b.dataset.v; barHints(); saveSettings(); };
});
$("dBars").oninput = $("wBars").oninput = barHints;
$("dBars").onchange = $("wBars").onchange = () => { barHints(); saveSettings(); };
barHints();

/* ───────── Base patterns with a pivot (O'Neil / CAN SLIM-style, price & volume only) ─────────
 * Bases: Flat base, Cup with handle, Double bottom. Each needs a prior uptrend of 30%+ into the
 * base and a stock trading above its 200-day average (stage 2).
 * Pivot (buy point): flat base = base high · cup = handle high · double bottom = middle peak.
 * Buy zone = pivot to 5% above. Breakout volume = 40%+ above the 50-day average.
 * Stop = 7–8% below the buy point (O'Neil's loss-cutting rule), or the handle / base low if tighter.
 * RS Rating (1–99) ranks the 12-month weighted performance against every stock scanned.
 * A/D grade (A–E) compares volume on up days vs down days over 13 weeks.
 * Fundamentals (EPS / sales growth etc.) are not available here — check them separately. */
function baseSettings() {
  return {
    types: { flat: $("bFlat").checked, cup: $("bCup").checked, dbl: $("bDbl").checked },
    prior: clampInt($("bPrior").value, 0, 300, 30),
    rsOn: $("bRsOn").checked, rsMin: clampInt($("bRs").value, 1, 99, 70),
    near: clampInt($("bNear").value, 1, 60, 15),
    maxBelow: clampInt($("bBelow").value, 1, 30, 8),
    showExt: $("bExt").checked,
    turn: Math.max(0, parseFloat($("bTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("bMinPrice").value) || 0),
  };
}

function adGrade(c) {
  // 13 weeks: volume on up days vs down days
  const n = c.length; let up = 0, dn = 0;
  for (let j = Math.max(1, n - 65); j < n; j++) {
    if (c[j].close > c[j - 1].close) up += c[j].volume; else if (c[j].close < c[j - 1].close) dn += c[j].volume;
  }
  const r = dn > 0 ? up / dn : 2;
  return { ratio: Math.round(r * 100) / 100, grade: r >= 1.5 ? "A" : r >= 1.2 ? "B" : r >= 0.9 ? "C" : r >= 0.7 ? "D" : "E" };
}

function findBases(c, cfg) {
  const n = c.length, k = n - 1;
  const H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close);
  const out = [];
  const maxIn = (a, b, A) => { let m = -Infinity, i = -1; for (let j = a; j <= b; j++) if (A[j] > m) { m = A[j]; i = j; } return [m, i]; };
  const minIn = (a, b, A) => { let m = Infinity, i = -1; for (let j = a; j <= b; j++) if (A[j] < m) { m = A[j]; i = j; } return [m, i]; };
  const priorOk = startIdx => {
    const [lo] = minIn(Math.max(0, startIdx - 126), startIdx, L);
    return (H[startIdx] / lo - 1) * 100;
  };

  // Flat base: 5–13 weeks, ≤ 15% deep, starts at its own high (left side), nothing above it since
  if (cfg.types.flat) {
    for (let len = 25; len <= 65; len++) {
      const st = k - len;
      if (st < 130) break;
      const [hi, hiIdx] = maxIn(st, k - 1, H);
      if (hiIdx !== st && hiIdx > st + 5) continue;        // the high must be at the left of the base
      const [lo, loIdx] = minIn(st, k, L);
      const depth = (1 - lo / hi) * 100;
      if (depth > 15) continue;
      const pu = priorOk(hiIdx);
      out.push({ type: "Flat base", pivot: hi, baseLow: lo, depth, weeks: Math.round((k - hiIdx) / 5), startIdx: hiIdx, prior: pu, stopRef: lo });
      break;
    }
  }

  // Cup with handle: cup 7–65 weeks, 12–35% deep, bottom in the middle, right side back within
  // 12% of the left lip; handle 1–4 weeks in the upper half, ≤ 12% deep, drifting sideways/down
  if (cfg.types.cup) {
    let best = null;
    {
      // right rim = highest high of the last 4 weeks (excluding today); the handle runs from it
      const [, r] = maxIn(k - 20, k - 1, H);
      const hl = k - r;
      if (hl < 5 || r < 60) { /* no handle yet (or too short) */ } else {
      const [hLow] = minIn(r, k, L);
      const hDepth = (1 - hLow / H[r]) * 100;
      if (hDepth <= 12 && hDepth >= 1)
      for (let p = r - 35; p >= Math.max(1, r - 325); p--) {
        if (H[p] < H[r] * 0.95 || H[p] > H[r] * 1.15) continue;   // left lip roughly level (rim within ~12%)
        const [cupHi] = maxIn(p + 1, r - 1, H);
        if (cupHi > H[p] * 1.001) continue;                // no higher high inside the cup
        const [lo, loIdx] = minIn(p, r, L);
        const depth = (1 - lo / H[p]) * 100;
        if (depth < 12 || depth > 35) continue;
        const pos = (loIdx - p) / (r - p);
        if (pos < 0.25 || pos > 0.75) continue;            // U-shaped: bottom in the middle
        if (hLow < lo + (H[p] - lo) / 2) continue;         // handle in the upper half
        const pu = priorOk(p);
        const cand = { type: "Cup with handle", pivot: H[r], baseLow: lo, depth, weeks: Math.round((k - p) / 5), startIdx: p, prior: pu, stopRef: hLow, handleDepth: hDepth, handleWeeks: Math.max(1, Math.round(hl / 5)) };
        if (!best || cand.depth < best.depth) best = cand;
        break;
      }
      }
    }
    if (best) out.push(best);
  }

  // Double bottom ("W"): two lows within ~5%, the second slightly undercutting the first (or equal),
  // 7+ weeks overall, 15–35% deep; pivot = middle peak
  if (cfg.types.dbl) {
    let dblBest = null;
    for (let p = k - 35; p >= Math.max(1, k - 250); p--) {
      const [hi, hiIdx] = maxIn(p, k - 1, H);
      if (hiIdx !== p) continue;                          // left high starts the base
      const [lo2, lo2Idx] = minIn(Math.max(p + 15, k - 40), k, L);
      if (lo2Idx < p + 15) continue;
      const [lo1, lo1Idx] = minIn(p + 3, lo2Idx - 8, L);
      if (lo1Idx < 0) continue;
      if (lo2 > lo1 * 1.03 || lo2 < lo1 * 0.95) continue;  // second low near / slightly under the first
      const [mid, midIdx] = maxIn(lo1Idx + 1, lo2Idx - 1, H);
      const depth = (1 - Math.min(lo1, lo2) / hi) * 100;
      if (depth < 15 || depth > 35) continue;
      if (mid < Math.min(lo1, lo2) + (hi - Math.min(lo1, lo2)) * 0.4) continue;   // a real middle peak
      if (C[k] < Math.min(lo1, lo2) + (mid - Math.min(lo1, lo2)) * 0.6) continue;   // right side recovering
      const pu = priorOk(p);
      const cand = { type: "Double bottom", pivot: mid, baseLow: Math.min(lo1, lo2), depth, weeks: Math.round((k - p) / 5), startIdx: p, prior: pu, stopRef: lo2 };
      if (!dblBest || H[p] > H[dblBest.startIdx]) dblBest = cand;     // the true left high = the highest valid start
    }
    if (dblBest) out.push(dblBest);
  }
  return out;
}

function analyseBase(c, cfg, niftyMap) {
  const n = c.length;
  if (n < 230) return null;
  const C = c.map(x => x.close), H = c.map(x => x.high), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  if (close < cfg.minPrice) return null;
  const v50 = smaAt(V, k - 1, 50);
  if (close * v50 / 1e7 < cfg.turn) return null;
  const s50 = smaAt(C, k, 50), s200 = smaAt(C, k, 200), s200b = smaAt(C, k - 22, 200);
  if (!(close > s200 && s200 >= s200b * 0.995)) return null;          // stage 2: above a flat-to-rising 200-day
  let hi52 = -Infinity; for (let j = n - 252; j < n; j++) hi52 = Math.max(hi52, H[j]);
  const off52 = (1 - close / hi52) * 100;
  if (off52 > cfg.near) return null;

  const bases = findBases(c, cfg).filter(b => b.prior >= cfg.prior);
  if (!bases.length) return null;
  // closest to its pivot wins
  bases.sort((a, b) => Math.abs(close / a.pivot - 1) - Math.abs(close / b.pivot - 1));
  const b = bases[0];
  const pivot = b.pivot;
  const dist = (close / pivot - 1) * 100;                               // + above pivot
  const volX = v50 > 0 ? V[k] / v50 : 1;
  let status;
  if (close > pivot && dist <= 5) status = volX >= 1.4 ? "Breakout on volume" : "In buy zone";
  else if (dist > 5) status = "Extended";
  else status = "Forming";
  if (status === "Extended" && !cfg.showExt) return null;
  if (status === "Forming" && -dist > cfg.maxBelow) return null;
  const buyPoint = Math.max(pivot, close > pivot ? close : pivot);
  const stop = b.stopRef * 0.995;                                         // structural: just under the base low (no fixed-% floor)
  const ad = adGrade(c);
  let rsNifty = null;
  if (niftyMap && niftyMap.size) {
    const n0 = niftyMap.get(ymd(c[k - 126].date)), n1 = niftyMap.get(ymd(c[k].date));
    if (n0 && n1) rsNifty = ((C[k] / C[k - 126]) - (n1 / n0)) * 100;
  }
  return {
    mode: "base", type: b.type, close, date: ymd(c[k].date), pivot, zoneTop: pivot * 1.05, status,
    dist: Math.round(dist * 10) / 10, depth: Math.round(b.depth * 10) / 10, weeks: b.weeks, prior: Math.round(b.prior),
    handleDepth: b.handleDepth ? Math.round(b.handleDepth * 10) / 10 : null, handleWeeks: b.handleWeeks || null,
    volX: Math.round(volX * 100) / 100, ad: ad.grade, adRatio: ad.ratio, off52: Math.round(off52 * 10) / 10,
    stop, stopType: "Base low", stopPct: Math.round((1 - stop / buyPoint) * 1000) / 10, s50, s200,
    rsScore: rsScoreOf(C), rsNifty: rsNifty === null ? null : Math.round(rsNifty * 10) / 10, others: bases.slice(1).map(x => x.type),
  };
}

// RS rating across the scanned universe (like MarketSmith's 1–99), then the RS filter
function finalizeBase(found, allRs, cfg) {
  const sorted = allRs.filter(x => x !== null).sort((a, b) => a - b);
  const useRank = sorted.length >= 60;
  const out = [];
  for (const r of found) {
    let rsRank = null;
    if (useRank && r.rsScore !== null) {
      let lo = 0, hi = sorted.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= r.rsScore) lo = m + 1; else hi = m; }
      rsRank = Math.max(1, Math.min(99, Math.round(lo / sorted.length * 99)));
    }
    if (cfg.rsOn && ((rsRank !== null && rsRank < cfg.rsMin) || (rsRank === null && r.rsNifty !== null && r.rsNifty < 0))) continue;
    out.push({ ...r, rsRank });
  }
  return out;
}

/* ───────── CAN SLIM (technical part; earnings checked via links) ─────────
 * C  Current quarterly EPS +25%      → not in price data: each result links to Screener.in to check
 * A  Annual EPS growth +25%          → same link
 * N  New high / new base             → within 15% of the 52-week high AND (a new 52-week high in the
 *                                       last 10 days OR a proper base with a pivot near the price)
 * S  Supply & demand                 → A/D grade A or B (more volume on up days), volume up on breakouts
 * L  Leader                          → RS Rating ≥ 80 (ranked across the stocks scanned)
 * I  Institutional sponsorship       → proxy only: accumulation + rising 50-day vs 200-day volume
 * M  Market direction                → Nifty trend (above 50 & 200-day = confirmed uptrend) */
/* Fundamentals (C, A, I) come from data/fundamentals.json, refreshed weekly by the
 * "Update fundamentals" GitHub Action in this repo (scripts/fetch_fundamentals.py). */
let FUND = null, fundTried = false;
async function loadFundamentals(force) {
  if (!force && (FUND || fundTried)) return FUND;
  fundTried = true;
  try {
    const res = await fetch("data/fundamentals.json", { cache: "no-cache" });
    if (res.ok) FUND = await res.json();
  } catch {}
  return FUND;
}

function canslimSettings() {
  return {
    cMin: clampInt($("cC").value, 0, 500, 25),
    salesMin: clampInt($("cSales").value, -100, 500, 20),
    salesOn: $("cSalesOn").checked,
    aMin: clampInt($("cA").value, 0, 500, 25),
    aUpAll: $("cAUp").checked,
    roeMin: clampInt($("cRoe").value, -100, 200, 17),
    iMin: clampInt($("cI").value, 0, 100, 5),
    needFund: $("cNeedFund").checked,
    rsMin: clampInt($("cRs").value, 1, 99, 80),
    near: clampInt($("cNear").value, 1, 40, 15),
    adOn: $("cAd").checked,
    baseOnly: $("cBase").checked,
    mOnly: $("cM").checked,
    turn: Math.max(0, parseFloat($("cTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("cMinPrice").value) || 0),
  };
}

function marketDirection(niftyMap) {
  if (!niftyMap || niftyMap.size < 210) return null;
  const keys = [...niftyMap.keys()].sort();
  const C = keys.map(k => niftyMap.get(k));
  const k = C.length - 1;
  const s50 = smaAt(C, k, 50), s200 = smaAt(C, k, 200), e21 = emaSeries(C, 21)[k];
  const close = C[k];
  let state, cls;
  if (close > s50 && s50 > s200 && close > e21) { state = "Confirmed uptrend"; cls = "up"; }
  else if (close > s200) { state = "Uptrend under pressure"; cls = "warn"; }
  else { state = "Market in correction"; cls = "down"; }
  return { state, cls, close, s50, s200, date: keys[k] };
}

function analyseCanslim(c, cfg, niftyMap) {
  const n = c.length;
  if (n < 260) return null;
  const C = c.map(x => x.close), H = c.map(x => x.high), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  if (close < cfg.minPrice) return null;
  const v50 = smaAt(V, k - 1, 50), v200 = smaAt(V, k - 1, 200);
  if (close * v50 / 1e7 < cfg.turn) return null;
  const s50 = smaAt(C, k, 50), s200 = smaAt(C, k, 200);
  if (!(close > s50 && close > s200)) return null;                  // leaders trade above both
  // N
  let hi52 = -Infinity, hiIdx = -1;
  for (let j = n - 252; j < n; j++) if (H[j] >= hi52) { hi52 = H[j]; hiIdx = j; }
  const off52 = (1 - close / hi52) * 100;
  if (off52 > cfg.near) return null;
  const newHighDaysAgo = k - hiIdx;
  const bases = findBases(c, { types: { flat: true, cup: true, dbl: true } }).filter(b => b.prior >= 20)
    .filter(b => close >= b.pivot * 0.92 && close <= b.pivot * 1.05);
  bases.sort((a, b) => Math.abs(close / a.pivot - 1) - Math.abs(close / b.pivot - 1));
  const base = bases[0] || null;
  const nOk = newHighDaysAgo <= 10 || !!base;
  if (!nOk) return null;
  if (cfg.baseOnly && !base) return null;
  // S
  const ad = adGrade(c);
  if (cfg.adOn && !(ad.grade === "A" || ad.grade === "B")) return null;
  const volX = v50 > 0 ? V[k] / v50 : 1;
  // I (proxy)
  const iProxy = (ad.grade === "A" || ad.grade === "B") && v50 > v200;
  // pivot / plan
  const pivot = base ? base.pivot : hi52;
  const dist = (close / pivot - 1) * 100;
  let status;
  if (close > pivot && dist <= 5) status = volX >= 1.4 ? "Breakout on volume" : "In buy zone";
  else if (dist > 5) status = "Extended";
  else status = "Near pivot";
  const buyPoint = Math.max(pivot, close > pivot ? close : pivot);
  let lo10 = Infinity; for (let j = Math.max(0, k - 9); j <= k; j++) lo10 = Math.min(lo10, c[j].low);
  const stop = (base ? base.stopRef : lo10) * 0.995;                    // structural: base low (or 10-day low), no fixed-% floor
  const stopType = base ? "Base low" : "10-day low";
  let rsNifty = null, rsLineHigh = null;
  if (niftyMap && niftyMap.size) {
    const n0 = niftyMap.get(ymd(c[k - 126].date)), n1 = niftyMap.get(ymd(c[k].date));
    if (n0 && n1) rsNifty = ((C[k] / C[k - 126]) - (n1 / n0)) * 100;
    const ratio = []; let lastN = null;
    for (let j = k - 62; j <= k; j++) { const nv = niftyMap.get(ymd(c[j].date)) || lastN; if (nv) { lastN = nv; ratio.push(C[j] / nv); } }
    if (ratio.length > 20) rsLineHigh = ratio[ratio.length - 1] >= Math.max(...ratio) * 0.995;
  }
  // C · A · I from the weekly fundamentals file
  const f = FUND && FUND.data ? FUND.data[cfg._sym] : null;
  const pct = v => (v === null || v === undefined ? null : Math.round(v * 1000) / 10);
  const fund = f ? {
    q: pct(f.qEps), qPrev: pct(f.qEpsPrev), rev: pct(f.qRev), a: pct(f.aCagr), aUp: f.aUp, aYears: f.aYears,
    roe: pct(f.roe), inst: pct(f.inst), asOf: f.t, src: f.src || {},
  } : null;
  const fails = [];
  if (!fund) { if (cfg.needFund) return null; }
  else {
    if (fund.q === null || fund.q < cfg.cMin) fails.push("C");
    if (cfg.salesOn && (fund.rev === null || fund.rev < cfg.salesMin)) fails.push("C sales");
    if (fund.a === null || fund.a < cfg.aMin || (cfg.aUpAll && fund.aYears && fund.aUp < fund.aYears)) fails.push("A");
    if (fund.roe !== null && fund.roe < cfg.roeMin) fails.push("A ROE");
    if (fund.inst === null || fund.inst < cfg.iMin) fails.push("I");
    if (fails.length) return null;
  }
  return {
    fund, accel: fund && fund.q !== null && fund.qPrev !== null ? fund.q > fund.qPrev : null,
    mode: "canslim", close, date: ymd(c[k].date), pivot, zoneTop: pivot * 1.05, stop, stopType, stopPct: Math.round((1 - stop / buyPoint) * 1000) / 10,
    status, dist: Math.round(dist * 10) / 10, base: base ? base.type : null, baseWeeks: base ? base.weeks : null,
    newHighDaysAgo, off52: Math.round(off52 * 10) / 10, ad: ad.grade, adRatio: ad.ratio, volX: Math.round(volX * 100) / 100,
    iProxy, volTrend: v200 > 0 ? Math.round(v50 / v200 * 100) / 100 : 1, rsScore: rsScoreOf(C),
    rsNifty: rsNifty === null ? null : Math.round(rsNifty * 10) / 10, rsLineHigh,
  };
}

/* ───────── Daily flag (VCPSwing "Trading Flags 101" playbook) ─────────
 * Scanning filters (his list): 1-month performance > 10%, price × 30-day avg volume > ₹10 Cr,
 * ATR(14) > 3%, price > 50% above the 52-week low, 10 EMA > 20 EMA > 50 EMA, price above 20 EMA.
 * (His market-cap > ₹1000 Cr filter can't be checked from price data; the liquidity filter stands in.)
 * Flag: a strong impulse (20%+ within 5 days) in the last ~4 weeks, then a short, shallow,
 * tight pause that holds the 10/20 EMA with volume drying up.
 * Entry: high of the last 2–3 days, or the parent-bar high after an inside day.
 * Stop: day low when that is within 3%, else 2.5%. Prefer Day-1 of expansion; skip if already extended. */
function flagSettings() {
  return {
    m1: clampInt($("fM1").value, 0, 200, 10),
    turn: Math.max(0, parseFloat($("fTurn").value) || 0),
    atr: Math.max(0, parseFloat($("fAtr").value) || 0),
    pole: clampInt($("fPole").value, 5, 100, 15),
    poleDays: clampInt($("fPoleDays").value, 2, 20, 8),
    depth: clampInt($("fDepth").value, 3, 40, 15),
    maxLen: clampInt($("fLen").value, 3, 30, 15),
    tight: Math.max(1, parseFloat($("fTight").value) || 7),
    volOn: $("fVol").checked,
    minPrice: Math.max(0, parseFloat($("fMinPrice").value) || 0),
    nearMiss: $("fNear").checked,
  };
}

const FLAG_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", m1: "1-month performance too low",
  atr: "ATR too low", lo52: "Not 50% above 52-week low", ema: "EMAs not stacked (10 > 20 > 50, price > 20)",
  pole: "No strong pole in the last 3 weeks", broken: "Already made a new high (no flag)", depth: "Flag too deep",
  hold: "Closed below the 20 EMA in the flag", ext: "Already extended (2 expansion days)", gap: "Gapped up too far (don't chase)",
  tight: "Last 3 days not tight", ema10: "Too far from the 10 EMA", vol: "Flag volume not drying up",
};

/* Every rule is checked and failures are collected, so the scan can say why stocks were
 * filtered out and show near misses. The pole is measured to the flag's highest point. */
function analyseFlag(c, cfg) {
  const n = c.length;
  if (n < 60) return { fails: ["data"] };
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  const v30 = smaAt(V, k, 30);
  if (close < cfg.minPrice || close * v30 / 1e7 < cfg.turn) return { fails: ["liq"] };
  const fails = [];
  const m1 = (close / C[k - 21] - 1) * 100;
  if (m1 < cfg.m1) fails.push("m1");
  let tr = 0;
  for (let j = k - 13; j <= k; j++) tr += Math.max(H[j] - L[j], Math.abs(H[j] - C[j - 1]), Math.abs(L[j] - C[j - 1]));
  const atrPct = tr / 14 / close * 100;
  if (atrPct < cfg.atr) fails.push("atr");
  let lo52 = Infinity; for (let j = Math.max(0, k - 251); j <= k; j++) lo52 = Math.min(lo52, L[j]);
  if (close < lo52 * 1.5) fails.push("lo52");
  const e10 = emaSeries(C, 10), e20 = emaSeries(C, 20), e50 = emaSeries(C, 50);
  if (!(e10[k] > e20[k] && e20[k] > e50[k] && close > e20[k])) fails.push("ema");

  // Flag high = highest high 2..maxLen bars ago; pole = rise into it from the lowest low of the
  // poleDays before it
  let peak = -1;
  for (let p = k - cfg.maxLen; p <= k - 2; p++) if (p > cfg.poleDays && (peak < 0 || H[p] > H[peak])) peak = p;
  if (peak < 0) return { fails: [...fails, "pole"] };
  let lo = Infinity, loIdx = -1;
  for (let j = peak - cfg.poleDays; j < peak; j++) if (L[j] < lo) { lo = L[j]; loIdx = j; }
  const pole = (H[peak] / lo - 1) * 100;
  if (pole < cfg.pole) fails.push("pole");
  if (H[k - 1] > H[peak] * 1.005) fails.push("broken");                  // yesterday already above the flag high
  let flagLo = Infinity; for (let j = peak; j <= k; j++) flagLo = Math.min(flagLo, L[j]);
  const depth = (1 - flagLo / H[peak]) * 100;
  if (depth > cfg.depth || (H[peak] - flagLo) > (H[peak] - lo) * 0.5) fails.push("depth");
  let held = true;
  for (let j = peak + 1; j <= k; j++) if (C[j] < e20[j] * 0.99) { held = false; break; }
  if (!held) fails.push("hold");

  let h3 = -Infinity, l3 = Infinity;
  for (let j = k - 2; j <= k; j++) { h3 = Math.max(h3, H[j]); l3 = Math.min(l3, L[j]); }
  const tight3 = (h3 - l3) / close * 100;
  const nearE10 = Math.abs(close / e10[k] - 1) * 100;
  const avgRng = (() => { let s = 0; for (let j = k - 20; j < k; j++) s += H[j] - L[j]; return s / 20; })();
  const expDay = j => (H[j] - L[j]) > 1.5 * avgRng && C[j] > C[j - 1] * 1.025;
  const day1 = expDay(k) && !expDay(k - 1);
  if (expDay(k) && expDay(k - 1)) fails.push("ext");
  const gapUp = (c[k].open / H[k - 1] - 1) * 100;
  if (day1 && gapUp > 3) fails.push("gap");
  if (!day1 && tight3 > cfg.tight) fails.push("tight");
  if (!day1 && nearE10 > 5) fails.push("ema10");
  let vPole = 0, vFlag = 0, nP = 0, nF = 0;
  for (let j = loIdx; j <= peak; j++) { vPole += V[j]; nP++; }
  for (let j = peak + 1; j <= (day1 ? k - 1 : k); j++) { vFlag += V[j]; nF++; }
  const volRatio = nF && nP ? (vFlag / nF) / (vPole / nP) : 1;
  if (cfg.volOn && !day1 && volRatio > 0.85) fails.push("vol");

  const ib = H[k] < H[k - 1] && L[k] > L[k - 1];
  const pivot = ib ? H[k - 1] : h3;
  const trigger = day1 ? close : pivot * 1.001;
  const lodRisk = (trigger - L[k]) / trigger * 100;
  let flagLow = L[k]; for (let j = peak + 1; j <= k; j++) flagLow = Math.min(flagLow, L[j]);
  const sl = lodRisk <= 3 ? L[k] : flagLow * 0.995;                    // structural: day low, else the flag's low
  const risk = (trigger - sl) / trigger * 100;
  const coilEnd = day1 ? k - 1 : k;
  const miniCoil = [0, 1, 2].every(d => (H[coilEnd - d] - L[coilEnd - d]) < 0.6 * avgRng);
  const flagDays = k - peak;
  const near = fails.length ? FLAG_RULES[fails[0]] : null;
  const tags = [near ? `Near miss: ${near}` : day1 ? "Day-1 expansion" : ib ? "Inside day" : "Tight flag", ...(miniCoil ? ["Mini coil"] : []),
    `Pole +${pole.toFixed(0)}%`, `Flag ${flagDays}d, ${depth.toFixed(0)}% deep`, `ATR ${atrPct.toFixed(1)}%`, `1M ${m1 >= 0 ? "+" : ""}${m1.toFixed(0)}%`];
  if (!day1) tags.push(`3-day range ${tight3.toFixed(1)}%`);
  return {
    fails, near, mode: "flag", close, date: ymd(c[k].date), trigger, sl, risk: Math.round(risk * 10) / 10, stopType: lodRisk <= 3 ? "Day low" : "Flag low",
    day1, ib, miniCoil, pole: Math.round(pole), poleDays: peak - loIdx, flagDays, depth: Math.round(depth * 10) / 10, atr: Math.round(atrPct * 10) / 10,
    m1: Math.round(m1), tight3: Math.round(tight3 * 10) / 10, volRatio: Math.round(volRatio * 100) / 100,
    e10: e10[k], e20: e20[k], dist: Math.round((trigger - close) / trigger * 1000) / 10, turn: Math.round(close * v30 / 1e6) / 10, tags,
  };
}

/* ───────── Manas Arora setups (rules distilled from his 41 posted entries) ─────────
 * What the posts show: he buys strong recent movers (many fresh IPOs), intraday, as price
 * breaks out, with a tight stop (low of day or 2%, sometimes 1%), and repeatedly re-enters
 * the same leaders. Charts show two setups:
 *  A. Base breakout: a sharp run-up, then a tight sideways base for 2–6 weeks, bought as it
 *     breaks the top of the base.
 *  B. 21 EMA pullback: a pullback in an uptrend into a rising 21 EMA (higher low), bought as
 *     it turns back up.
 * Works for young listings too (no 200-day average needed). */
function manasSettings() {
  return {
    minTurnover: Math.max(0, parseFloat($("mTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("mMinPrice").value) || 0),
    mom: clampInt($("mMom").value, 0, 300, 30),
    near: clampInt($("mNear").value, 1, 60, 15),
    adrMin: Math.max(0, parseFloat($("mAdr").value) || 0),
    baseMax: clampInt($("mBase").value, 3, 40, 12),
    maxRisk: Math.max(1, parseFloat($("mRisk").value) || 3),
    setups: $("mSetup").value,          // both | A | B
    cOn: $("mC").checked,
    rsLine: $("mRsLine").checked,
  };
}

function analyseManas(c, niftyMap, cfg) {
  const n = c.length;
  if (n < 45) return null;                                   // ~2 months of trading is enough (IPOs)
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  if (close < cfg.minPrice) return null;
  let turn = 0; for (let j = k - 19; j <= k; j++) turn += C[j] * V[j]; turn = turn / 20 / 1e7;
  if (turn < cfg.minTurnover) return null;
  let adr = 0; for (let j = k - 19; j <= k; j++) adr += (H[j] / L[j] - 1) * 100; adr /= 20;
  if (adr < cfg.adrMin) return null;

  // Strong recent mover, still near its highs (setups A / B)
  let mom = 0, minL = Infinity;
  for (let j = Math.max(0, k - 62); j <= k; j++) { minL = Math.min(minL, L[j]); mom = Math.max(mom, (H[j] / minL - 1) * 100); }
  let hiAll = -Infinity; for (let j = Math.max(0, k - 251); j <= k; j++) hiAll = Math.max(hiAll, H[j]);
  const off = (1 - close / hiAll) * 100;
  const e21 = emaSeries(C, 21), e50 = emaSeries(C, Math.min(50, Math.max(10, n - 5)));
  const up21 = e21[k] > e21[k - 5];
  const leader = mom >= cfg.mom && off <= cfg.near && e21[k] > e50[k] && up21;
  if (!leader && !(cfg.cOn && cfg.setups === "both")) return null;

  // RS line (stock ÷ Nifty), like the lower panel on his entry charts: near its 3-month high = leading
  let rsLineHigh = null;
  if (niftyMap && niftyMap.size) {
    const ratio = [];
    let lastN = null;
    for (let j = Math.max(0, k - 62); j <= k; j++) {
      const nv = niftyMap.get(ymd(c[j].date)) || lastN;
      if (nv) { lastN = nv; ratio.push(C[j] / nv); }
    }
    if (ratio.length > 20) rsLineHigh = ratio[ratio.length - 1] >= Math.max(...ratio) * 0.98;
  }
  if (cfg.rsLine && rsLineHigh === false && leader) {
    // leaders must have a leading RS line; setup C (reversals) is exempt
    if (!(cfg.cOn && cfg.setups === "both")) return null;
  }
  const v50 = smaAt(V, k, Math.min(50, n - 1)), v5 = smaAt(V, k, 5);
  const rng = m => { let h = -Infinity, l = Infinity; for (let j = k - m + 1; j <= k; j++) { h = Math.max(h, H[j]); l = Math.min(l, L[j]); } return { h, l, pct: (h - l) / close * 100 }; };
  const r10 = rng(10), r20 = rng(20), r5 = rng(5);

  let setup = null;
  // A. Base breakout: tight 10-day base just under the 20-day high, quiet volume, above the 21 EMA
  const leadOk = leader && !(cfg.rsLine && rsLineHigh === false);
  if (leadOk && cfg.setups !== "B" && r10.pct <= cfg.baseMax && close >= r20.h * 0.95 && close > e21[k] && v5 < v50) setup = "A";
  // B. Pullback to a rising 21 EMA: dipped 6%+ from the 10-day high, low touched the EMA zone
  //    in the last 3 days, close back above the EMA, volume drying up
  if (leadOk && !setup && cfg.setups !== "A") {
    // pullback low in the last 5 days, within 3% of the 21 EMA, now turning up off it
    const low5 = Math.min(L[k], L[k - 1], L[k - 2], L[k - 3], L[k - 4]);
    const pull = (1 - low5 / r10.h) * 100;
    const touched = low5 <= e21[k] * 1.03;
    const turning = close > Math.min(C[k - 1], C[k - 2]);
    if (pull >= 6 && pull <= 20 && touched && turning && close > e21[k] && close <= e21[k] * 1.06 && v5 < v50 * 1.05) setup = "B";
  }
  if (!setup && cfg.setups === "both" && cfg.cOn) {
    // C. Confirmation reversal: fell 20%+ from a recent high within ~3 weeks, then a big up day
    //    (8%+) on heavy volume closing near the high. Breaks the momentum rules above on purpose.
    let h15 = -Infinity; for (let j = k - 15; j < k; j++) h15 = Math.max(h15, H[j]);
    let l5 = Infinity; for (let j = k - 5; j < k; j++) l5 = Math.min(l5, L[j]);
    const fell = (1 - l5 / h15) * 100;
    const dayUp = (C[k] / C[k - 1] - 1) * 100;
    const pos = H[k] > L[k] ? (C[k] - L[k]) / (H[k] - L[k]) : 1;
    if (fell >= 20 && dayUp >= 8 && V[k] >= 2 * v50 && pos >= 0.6) setup = "C";
  }
  if (!setup) return null;

  // Plan like his posts: buy above today's high, stop at the low of the day or 2%
  const trigger = H[k] * 1.001;
  const lodRisk = (trigger - L[k]) / trigger * 100;
  const lo3 = Math.min(L[k], L[k - 1], L[k - 2]);
  const sl = lodRisk <= cfg.maxRisk ? L[k] : lo3 * 0.995;              // structural: day low, else the 3-day low
  const stopType = lodRisk <= cfg.maxRisk ? "LOD" : "3-day low";
  const risk = (trigger - sl) / trigger * 100;
  const ib = H[k] < H[k - 1] && L[k] > L[k - 1];
  let rs = null;
  if (niftyMap && niftyMap.size && k >= 63) {
    const n0 = niftyMap.get(ymd(c[k - 63].date)), n1 = niftyMap.get(ymd(c[k].date));
    if (n0 && n1) rs = ((C[k] / C[k - 63]) - (n1 / n0)) * 100;
  }
  const young = n < 200;
  const tags = [setup === "A" ? "A: Base breakout" : setup === "B" ? "B: 21 EMA pullback" : "C: Reversal confirmation", `Mom ${mom.toFixed(0)}%`, `${off.toFixed(1)}% off high`];
  if (setup === "A") tags.push(`10d base ${r10.pct.toFixed(1)}%`);
  if (rs !== null) tags.push(`RS ${rs >= 0 ? "+" : ""}${rs.toFixed(0)}`);
  if (rsLineHigh) tags.push("RS line \u2191");
  if (ib) tags.push("IB");
  if (young) tags.push("New listing");
  return {
    mode: "manas", setup, close, date: ymd(c[k].date), trigger, sl, stopType, risk: Math.round(risk * 10) / 10,
    dist: Math.round((trigger - close) / trigger * 1000) / 10, mom: Math.round(mom), off: Math.round(off * 10) / 10,
    base: Math.round(r10.pct * 10) / 10, adr: Math.round(adr * 10) / 10, turn: Math.round(turn * 10) / 10,
    rs: rs === null ? null : Math.round(rs * 10) / 10, rsLineHigh, ib, young, volDry: Math.round(v5 / v50 * 100) / 100,
    ema21: e21[k], tags,
  };
}

/* ───────── Smart Money Concepts: bullish Change of Character + gap (FVG) / order block buy ─────────
 * Structure from swing points (3 bars each side). After a downtrend (lower highs) price makes a
 * higher low, then closes above the last lower high = bullish CHoCH. The impulse leaves a gap
 * (fair value gap: candle 3's low above candle 1's high) and an order block (last red candle at the
 * low). Don't buy the break: buy when price comes back into the gap. Stop under the higher low,
 * target 2.5R. Stages: Waiting (not back yet) · In the gap today · In trade (bought, running). */
const SMC_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", nochoch: "No bullish Change of Character recently",
  nogap: "CHoCH without a gap (FVG)", stopped: "Fell below the higher low (setup failed)", target: "Already reached the 2.5R target",
  risk: "Stop too far (risk too big)", trend: "Below the 200-day average", old: "Bought too long ago", stage: "Different stage than chosen in Show",
};
function smcSettings() {
  return {
    show: $("smShow").value,
    look: clampInt($("smLook").value, 5, 120, 30),
    needHL: $("smHL").checked,
    gapOnly: $("smGap").checked,
    above200: $("smTrend").checked,
    maxRisk: Math.max(1, parseFloat($("smRisk").value) || 12),
    rr: Math.max(1, parseFloat($("smRR").value) || 2.5),
    turn: Math.max(0, parseFloat($("smTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("smMinPrice").value) || 0),
  };
}
function smcSwings(H, L, from, to, w = 3) {
  const hs = [], ls = [];
  for (let i = Math.max(w, from); i <= to - w; i++) {
    let isH = true, isL = true;
    for (let j = i - w; j <= i + w; j++) {
      if (j === i) continue;
      if (j < i ? H[j] >= H[i] : H[j] > H[i]) isH = false;
      if (j < i ? L[j] <= L[i] : L[j] < L[i]) isL = false;
    }
    if (isH) hs.push({ i, p: H[i] });
    if (isL) ls.push({ i, p: L[i] });
  }
  return { hs, ls };
}
function analyseSmc(c, cfg) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 120) return fail("data");
  const O = c.map(x => x.open), H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  const turn = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turn < cfg.turn) return fail("liq");
  const from = Math.max(0, k - cfg.look - 120);
  const { hs, ls } = smcSwings(H, L, from, k);
  // latest bullish CHoCH within `look` bars: first close above a lower high, after a higher low
  let ch = null;
  for (let b = k; b >= k - cfg.look + 1 && !ch; b--) {
    const conf = hs.filter(s => s.i + 3 <= b - 1);
    if (conf.length < 3) continue;
    const sh1 = conf[conf.length - 1], sh0 = conf[conf.length - 2], shm = conf[conf.length - 3];
    if (!(shm.p > sh0.p && sh0.p > sh1.p)) continue;                  // two lower highs in a row = a real downtrend
    if (!(C[b] > sh1.p)) continue;
    let first = true; for (let j = sh1.i + 1; j < b; j++) if (C[j] > sh1.p) { first = false; break; }
    if (!first) continue;
    let hlI = sh1.i; for (let j = sh1.i; j < b; j++) if (L[j] < L[hlI]) hlI = j;   // low between LH and break
    const before = ls.filter(s => s.i < sh1.i);
    const prevLow = before.length ? before[before.length - 1] : null;
    if (cfg.needHL && !(prevLow && L[hlI] > prevLow.p)) continue;      // higher low (failed to make a new low)
    ch = { b, sh1, sh0, hlI, prevLow };
  }
  if (!ch) return fail("nochoch");
  const { b, sh1, sh0, hlI, prevLow } = ch;
  // gap (fair value gap) in the impulse: candle j+1's low above candle j-1's high; nearest the break
  let gap = null;
  for (let j = Math.min(b + 1, k - 1); j >= hlI + 1; j--) {
    if (L[j + 1] > H[j - 1]) { gap = { lo: H[j - 1], hi: L[j + 1], i: j - 1 }; break; }
  }
  // order block: last red candle at the low before the move up
  let ob = null;
  for (let j = b - 1; j >= Math.max(0, hlI - 3); j--) if (C[j] < O[j] && L[j] <= L[hlI] * 1.04) { ob = { lo: L[j], hi: Math.max(O[j], C[j]), i: j }; break; }
  if (!gap && cfg.gapOnly) return fail("nogap");
  const zone = gap || ob || { lo: L[hlI], hi: Math.max(O[hlI], C[hlI]), i: hlI };
  const zType = gap ? "Gap (FVG)" : "Order block";
  const sl = L[hlI] * 0.995;
  const entry = zone.hi;
  if (!(entry > sl)) return fail("risk");
  const riskPct = (entry - sl) / entry * 100;
  if (riskPct > cfg.maxRisk) return fail("risk");
  const target = entry + cfg.rr * (entry - sl);
  const s200 = smaAt(C, k, 200);
  if (cfg.above200 && !isNaN(s200) && close < s200) return fail("trend");
  // what happened after the break
  let touch = -1;
  const after = gap ? Math.max(b, gap.i + 2) : b;            // the gap only exists once its 3rd candle has closed
  for (let j = b + 1; j <= k; j++) {
    if (L[j] < sl) return fail("stopped");
    if (touch < 0 && j > after && L[j] < entry) touch = j;
    if (touch >= 0 && j > touch && H[j] >= target) return fail("target");
  }
  let status;
  if (touch < 0) status = "waiting";
  else if (touch === k || (L[k] <= entry && C[k] >= zone.lo)) status = "inzone";
  else {
    if (k - touch > 10) return fail("old");
    status = "intrade";
  }
  if (cfg.show && cfg.show !== "all" && cfg.show !== status) return fail("stage");
  const r = (close - entry) / (entry - sl);
  const dist = (close / entry - 1) * 100;
  const green = C[k] > O[k];
  // structure labels for the chart: recent swings named against the previous swing of the same kind
  const labels = [];
  const lastH = hs.filter(s => s.i >= k - 100).slice(-5), lastL = ls.filter(s => s.i >= k - 100).slice(-5);
  lastH.forEach((s, x) => { if (x) labels.push({ date: ymd(c[s.i].date), price: s.p, text: s.p > lastH[x - 1].p ? "HH" : "LH", above: true }); });
  lastL.forEach((s, x) => { if (x) labels.push({ date: ymd(c[s.i].date), price: s.p, text: s.p > lastL[x - 1].p ? "HL" : "LL", above: false }); });
  labels.push({ date: ymd(c[b].date), price: sh1.p, text: "CHoCH", above: true, strong: true });
  const tags = [{ waiting: "CHoCH · wait for pullback", inzone: green ? "In the gap · bouncing" : "In the gap today", intrade: `Bought · ${r >= 0 ? "+" : ""}${r.toFixed(1)}R` }[status],
    `CHoCH ${k - b === 0 ? "today" : `${k - b}d ago`}`, zType, `Risk ${riskPct.toFixed(1)}%`,
    ...(isNaN(s200) ? [] : [close > s200 ? "Above 200-day" : "Below 200-day"]), ...(prevLow ? [`HL +${((L[hlI] / prevLow.p - 1) * 100).toFixed(1)}%`] : [])];
  return {
    fails: [], mode: "smc", status, close, date: ymd(c[k].date), entry, sl, target, risk: Math.round(riskPct * 10) / 10, r: Math.round(r * 10) / 10,
    rr: cfg.rr, zoneLo: zone.lo, zoneHi: zone.hi, zType, zoneDate: ymd(c[zone.i].date), gap: gap ? { lo: gap.lo, hi: gap.hi, date: ymd(c[gap.i].date) } : null,
    ob: ob ? { lo: ob.lo, hi: ob.hi, date: ymd(c[ob.i].date) } : null, chochDate: ymd(c[b].date), chochLevel: sh1.p, lhPrev: sh0.p,
    hl: L[hlI], hlDate: ymd(c[hlI].date), dist: Math.round(dist * 10) / 10, turn: Math.round(turn * 10) / 10, labels, tags,
  };
}
/* zones (gap / order block boxes) and structure labels on the daily chart */
function drawSmcMarks(ctx, mark, dc, X, Y, xRight, yTop, yBot) {
  if (!mark) return;
  ctx.save();
  for (const z of mark.zones || []) {
    let i0 = dc.findIndex(x => ymd(x.date) >= z.from); if (i0 < 0) continue;
    const y1 = Math.max(yTop, Y(z.hi)), y2 = Math.min(yBot, Y(z.lo));
    if (y2 <= yTop || y1 >= yBot) continue;
    ctx.fillStyle = z.color; ctx.fillRect(X(i0) - 3, y1, xRight - X(i0) + 3, Math.max(2, y2 - y1));
    ctx.fillStyle = z.text || "#555"; ctx.font = `bold 9px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "top";
    ctx.fillText(z.label, xRight - 4, y1 + 2);
  }
  for (const l of mark.labels || []) {
    const i = dc.findIndex(x => ymd(x.date) === l.date); if (i < 0) continue;
    const y = Y(l.price) + (l.above ? -8 : 9);
    if (y < yTop || y > yBot) continue;
    ctx.font = `${l.strong ? "bold " : ""}9px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = l.strong ? "rgb(109,40,217)" : "#444";
    ctx.fillText(l.text, X(i), y);
  }
  ctx.restore();
}

/* ───────── Draw a pattern (like Chartink's pattern search) ─────────
 * Draw a price shape with your finger; each stock's last N closes are scaled to the same box and
 * compared with the drawing. Match % = half shape correlation, half closeness of the two lines. */
const DRAW_KEY = "gc:draw";
let DRAW = [];                                            // [[x 0..1, y 0..1 (1 = top)]]
try { DRAW = JSON.parse(localStorage.getItem(DRAW_KEY) || "[]"); } catch { DRAW = []; }
const DRAW_PRESETS = {
  flat: [0.15, 0.45, 0.7, 0.62, 0.72, 0.63, 0.71, 0.64, 0.7, 0.66, 0.71, 0.95],
  cup: [0.92, 0.72, 0.45, 0.28, 0.22, 0.3, 0.48, 0.72, 0.9, 0.8, 0.83, 0.97],
  dbl: [0.92, 0.55, 0.2, 0.55, 0.72, 0.5, 0.22, 0.52, 0.78, 0.97],
  vcp: [0.25, 0.95, 0.55, 0.9, 0.68, 0.88, 0.77, 0.86, 0.81, 0.85, 0.97],
  undercut: [0.15, 0.9, 0.68, 0.88, 0.68, 0.87, 0.7, 0.86, 0.5, 0.83, 0.88, 0.98],
  pullback: [0.05, 0.25, 0.48, 0.72, 0.95, 0.82, 0.72, 0.76, 0.88],
  tight: [0.1, 0.35, 0.65, 0.9, 0.78, 0.84, 0.86, 0.85, 0.87, 0.86, 0.87],
};
function resampleDraw(pts, n) {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 0 : i / (n - 1);
    if (x <= p[0][0]) { out.push(p[0][1]); continue; }
    if (x >= p[p.length - 1][0]) { out.push(p[p.length - 1][1]); continue; }
    let j = 1; while (j < p.length && p[j][0] < x) j++;
    const a = p[j - 1], b = p[j], t = b[0] === a[0] ? 0 : (x - a[0]) / (b[0] - a[0]);
    out.push(a[1] + (b[1] - a[1]) * t);
  }
  return out;
}
function drawPad() {
  const cv = $("dCanvas"); if (!cv || $("drawBox").hidden) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = cv.clientHeight || 180;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = cssVar("--card", "#fff"); ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = cssVar("--line", "#EEF0F4"); ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, H * i / 4); ctx.lineTo(W, H * i / 4); ctx.stroke(); }
  for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(W * i / 6, 0); ctx.lineTo(W * i / 6, H); ctx.stroke(); }
  if (DRAW.length < 2) {
    ctx.fillStyle = "#9CA3AF"; ctx.font = "14px -apple-system, Helvetica, Arial, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("Draw here: old \u2192 today", W / 2, H / 2);
    return;
  }
  const p = [...DRAW].sort((a, b) => a[0] - b[0]);
  ctx.strokeStyle = cssVar("--blue", "#6D28D9"); ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.lineCap = "round";
  ctx.beginPath(); p.forEach(([x, y], i) => { const X = x * W, Y = (1 - y) * H; i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); ctx.stroke();
}
function setDrawPreset(vals) {
  DRAW = vals.map((v, i) => [i / (vals.length - 1), v]);
  try { localStorage.setItem(DRAW_KEY, JSON.stringify(DRAW)); } catch {}
  drawPad();
}
(function wireDrawPad() {
  const cv = $("dCanvas"); if (!cv) return;
  let drawing = false;
  const pt = e => { const r = cv.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))]; };
  cv.addEventListener("pointerdown", e => { drawing = true; cv.setPointerCapture(e.pointerId); DRAW = [pt(e)]; drawPad(); e.preventDefault(); });
  cv.addEventListener("pointermove", e => {
    if (!drawing) return;
    const q = pt(e), last = DRAW[DRAW.length - 1];
    if (q[0] > last[0] + 0.002) DRAW.push(q);                // keep the line moving left -> right
    else if (Math.abs(q[0] - last[0]) <= 0.002) last[1] = q[1];
    drawPad(); e.preventDefault();
  });
  const stop = () => { if (!drawing) return; drawing = false; try { localStorage.setItem(DRAW_KEY, JSON.stringify(DRAW)); } catch {} };
  cv.addEventListener("pointerup", stop); cv.addEventListener("pointercancel", stop);
  $("dClear").onclick = () => { DRAW = []; try { localStorage.removeItem(DRAW_KEY); } catch {} drawPad(); };
  document.querySelectorAll("#dPresets button").forEach(b => { b.onclick = () => setDrawPreset(DRAW_PRESETS[b.dataset.p]); });
  window.addEventListener("resize", drawPad);
})();
function drawSettings() {
  return {
    win: clampInt($("dWin").value, 10, 400, 60),
    minScore: clampInt($("dScore").value, 30, 100, 75),
    turn: Math.max(0, parseFloat($("dTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("dMinPrice").value) || 0),
    shape: DRAW.length >= 3 ? resampleDraw(DRAW, clampInt($("dWin").value, 10, 400, 60)) : null,
  };
}
function analyseDraw(c, cfg) {
  const n = c.length, W = cfg.win;
  if (!cfg.shape || n < W + 5) return null;
  const C = c.map(x => x.close), V = c.map(x => x.volume), k = n - 1;
  const turn = C[k] * smaAt(V, k, 20) / 1e7;
  if (C[k] < cfg.minPrice || turn < cfg.turn) return null;
  const s = C.slice(n - W);
  let mn = Infinity, mx = -Infinity; for (const v of s) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  if (!(mx > mn)) return null;
  const a = s.map(v => (v - mn) / (mx - mn));
  const d = cfg.shape;
  let dmn = Infinity, dmx = -Infinity; for (const v of d) { dmn = Math.min(dmn, v); dmx = Math.max(dmx, v); }
  const b = dmx > dmn ? d.map(v => (v - dmn) / (dmx - dmn)) : d.map(() => 0.5);
  const ma = a.reduce((x, y) => x + y, 0) / W, mb = b.reduce((x, y) => x + y, 0) / W;
  let sab = 0, saa = 0, sbb = 0, se = 0;
  for (let i = 0; i < W; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; se += (a[i] - b[i]) ** 2; }
  const corr = saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
  const rmse = Math.sqrt(se / W);
  const score = Math.round(100 * (0.5 * Math.max(0, corr) + 0.5 * Math.max(0, 1 - 2.5 * rmse)));
  if (score < cfg.minScore) return null;
  const chg = (C[k] / s[0] - 1) * 100;
  return { mode: "draw", score, close: C[k], date: ymd(c[k].date), win: W, series: a, shape: b, chg: Math.round(chg * 10) / 10,
    hi: mx, lo: mn, turn: Math.round(turn * 10) / 10, corr: Math.round(corr * 100) / 100 };
}
function miniOverlay(cv, a, b) {
  const dpr = window.devicePixelRatio || 1, W = 140, H = 44;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
  const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const line = (arr, col, w, dash) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.beginPath();
    arr.forEach((v, i) => { const X = 2 + i / (arr.length - 1) * (W - 4), Y = 2 + (1 - v) * (H - 4); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); ctx.stroke(); };
  line(b, "#9CA3AF", 2, [4, 3]); line(a, cssVar("--blue", "#6D28D9"), 1.6, []);
}

/* ───────── Tight near the highs — anticipation breakout ("Big move → quiet base → tight pivot → volume breakout")
 * 1. Strength first: a big advance (default 50%+) into the base.
 * 2. Quiet base: a shallow sideways base at the 52-week high, above a rising 21 EMA and 50-day.
 * 3. Tight pivot: the last few days are tiny, pressed just under the breakout line, on drying volume
 *    -> "Ready": buy above the tight-area high (anticipation) or the line; stop under the tight-area low.
 * 4. Volume confirms: today closes above the line on heavy volume -> "Breakout today". */
const TIGHT_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", trend: "Not in an uptrend (below a rising 50-day, or 21 EMA falling)",
  nobase: "No shallow base (too deep or too short)", nottop: "Base not at the 52-week high", strength: "No big move into the base",
  loose: "Last days not tight", far: "Not pressed near the breakout line", vol: "Volume not drying up in the tight area",
  weakbo: "Broke out, but on light volume", extended: "Already extended above the line",
};
const TIGHT_SHORT = { trend: "trend", strength: "move", nobase: "base depth", nottop: "off high", loose: "not tight", far: "far from line", vol: "volume" };
function tightSettings() {
  return {
    show: $("tShow").value,
    mom: clampInt($("tMom").value, 0, 500, 50),
    minR: clampInt($("tMinW").value, 1, 20, 3) * 5,
    maxR: clampInt($("tMaxW").value, 2, 40, 12) * 5,
    depth: clampInt($("tDepth").value, 4, 40, 15),
    days: clampInt($("tDays").value, 2, 15, 5),
    tight: Math.max(0.5, parseFloat($("tTight").value) || 4),
    near: Math.max(0.5, parseFloat($("tNear").value) || 5),
    volDry: Math.max(0.1, parseFloat($("tVolDry").value) || 0.9),
    boVol: Math.max(0.5, parseFloat($("tBoVol").value) || 1.5),
    turn: Math.max(0, parseFloat($("tTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("tMinPrice").value) || 0),
    minScore: clampInt($("tScore").value, 30, 100, 75),
  };
}
function analyseTight(c, cfg) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 120) return fail("data");
  const H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  const turn = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turn < cfg.turn) return fail("liq");
  const e21 = emaSeries(C, 21);
  const s50 = smaAt(C, k, 50), s50p = smaAt(C, k - 15, 50);
  // 0..1 scale: 1 when the value meets the rule, falling to 0 at `bad`
  const part = (v, good, bad) => good === bad ? (v <= good ? 1 : 0) : Math.max(0, Math.min(1, (bad - v) / (bad - good)));
  // breakout line = high of the base (not counting today). Longest window within the depth limit;
  // if none, fall back to the last minR bars so the stock can still be scored
  const end = k - 1;
  let best = null, hi = -Infinity, lo = Infinity;
  for (let R = 1; R <= cfg.maxR && end - R + 1 > 0; R++) {
    const j = end - R + 1;
    hi = Math.max(hi, H[j]); lo = Math.min(lo, L[j]);
    if ((hi / lo - 1) * 100 > cfg.depth) break;
    if (R >= cfg.minR) best = { R, line: hi, low: lo, start: j };
  }
  if (!best) {
    let h2 = -Infinity, l2 = Infinity; const j0 = end - cfg.minR + 1;
    for (let j = j0; j <= end; j++) { h2 = Math.max(h2, H[j]); l2 = Math.min(l2, L[j]); }
    best = { R: cfg.minR, line: h2, low: l2, start: j0 };
  }
  const { R, line, low, start } = best;
  const depth = (line / low - 1) * 100;
  let hi52 = 0; for (let j = Math.max(0, k - 251); j <= end; j++) hi52 = Math.max(hi52, H[j]);
  let pre = Infinity; for (let j = Math.max(0, start - 120); j < start; j++) pre = Math.min(pre, L[j]);
  const runUp = (line / pre - 1) * 100;
  const v50 = smaAt(V, k - 1, 50) || 1;
  const breakout = close > line;
  if (breakout && close > line * 1.05) return fail("extended");
  const tEnd = breakout ? k - 1 : k, tStart = tEnd - cfg.days + 1;
  let tHi = -Infinity, tLo = Infinity, tV = 0;
  for (let j = tStart; j <= tEnd; j++) { tHi = Math.max(tHi, H[j]); tLo = Math.min(tLo, L[j]); tV += V[j]; }
  const tightPct = (tHi / tLo - 1) * 100, volRatio = tV / cfg.days / v50, volToday = V[k] / v50;
  const under = (1 - tLo / line) * 100;
  // trend: rising 50-day, price above it, 21 EMA flat/up and above the 50-day
  const trendOk = s50 > s50p && close >= s50 && e21[k] >= s50 * 0.99 && e21[k] >= e21[k - 5] * 0.995;
  const trendPart = trendOk ? 1 : (s50 > s50p ? 0.5 : 0) * part((1 - close / s50) * 100, 0, 6);
  const parts = {                                   // [score 0..1, weight]: the tight pivot counts most
    trend: [trendPart, 15],
    strength: [part(-runUp, -cfg.mom, 0), 10],
    nobase: [part(depth, cfg.depth, cfg.depth * 2), 10],
    nottop: [part((1 - line / hi52) * 100, 5, 20), 10],
    loose: [part(tightPct, cfg.tight, cfg.tight * 2), 25],
    far: [part(under, cfg.near, cfg.near * 2), 20],
    vol: [part(volRatio, cfg.volDry, cfg.volDry * 2), 10],
  };
  let sc = 0, w = 0;
  for (const [p, wt] of Object.values(parts)) { sc += p * wt; w += wt; }
  const score = Math.round(sc / w * 100);
  const weak = Object.entries(parts).filter(([, [p]]) => p < 0.999).sort((a, b) => a[1][0] * a[1][1] - b[1][0] * b[1][1] || b[1][1] - a[1][1]).map(([key]) => key);
  if (score < cfg.minScore) return fail(weak[0] || "loose");
  const status = breakout ? (volToday >= cfg.boVol ? "breakout" : "weakbo") : "ready";
  if (cfg.show !== "all" && cfg.show !== (status === "weakbo" ? "breakout" : status)) return fail(weak[0] || "loose");
  const near = weak.length ? weak.map(x => TIGHT_SHORT[x]).join(", ") : null;
  const trigger = status === "ready" ? Math.max(tHi, line) * 1.001 : close;
  const sl = tLo * 0.995;
  const risk = (trigger - sl) / trigger * 100;
  const tags = [`Match ${score}%`, status === "breakout" ? "Breakout today" : status === "weakbo" ? "Breakout, light volume" : "Ready",
    `${cfg.days}-day range ${tightPct.toFixed(1)}%`, breakout ? `${((close / line - 1) * 100).toFixed(1)}% over the line` : `${under.toFixed(1)}% under the line`,
    `Vol ${volRatio.toFixed(2)}×`, `${Math.round(R / 5)}w base, ${depth.toFixed(1)}% deep`, `Run-up ${runUp.toFixed(0)}%`, ...(near ? [`Weak: ${near}`] : [])];
  return {
    fails: [], near, score, mode: "tight", status, close, date: ymd(c[k].date), line, baseLow: low, tHi, tLo, trigger, sl, risk: Math.round(risk * 10) / 10,
    tightPct: Math.round(tightPct * 10) / 10, volRatio: Math.round(volRatio * 100) / 100, volToday: Math.round(volToday * 10) / 10,
    weeks: Math.round(R / 5), depth: Math.round(depth * 10) / 10, runUp: Math.round(runUp), e21: e21[k], s50,
    dist: Math.round((trigger - close) / trigger * 1000) / 10, turn: Math.round(turn * 10) / 10, tags,
  };
}

/* ───────── Episodic Pivot (Pradeep Bonde / Stockbee) ─────────
 * A big surprise — results, an order, a policy change — makes a NEGLECTED stock (flat or falling for months)
 * jump 8%+ in a day, usually on a gap, on the biggest volume in months, closing near the high. That re-rating
 * often starts a multi-week move. Buy the next day above the EP-day high (or on day 2–5 while it holds the
 * EP-day low); stop = EP-day low. Strongest when the catalyst is a big earnings jump. */
const EP_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", none: "No 8%+ day on huge volume in the window",
  vol: "Volume not big enough (not the biggest in months)", ran: "Already ran up before (not neglected)", failed: "Closed below the EP-day low (failed)",
};
function epSettings() {
  return {
    show: $("epShow").value,
    gain: Math.max(1, parseFloat($("epGain").value) || 8),
    gap: Math.max(0, parseFloat($("epGap").value) || 0),
    vol: Math.max(0.5, parseFloat($("epVol").value) || 3),
    days: clampInt($("epDays").value, 1, 20, 5),
    dep: clampInt($("epDep").value, 0, 120, 60),
    neglect: clampInt($("epNeglect").value, 0, 500, 20),
    minScore: clampInt($("epScore").value, 0, 100, 60),
    turn: Math.max(0, parseFloat($("epTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("epMinPrice").value) || 0),
  };
}
function analyseEp(c, cfg) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 130) return fail("data");
  const O = c.map(x => x.open || x.close), H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume || 0);
  const k = n - 1, close = C[k];
  const turnover = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turnover < cfg.turn) return fail("liq");
  if (cfg._sym && /ETF|BEES|NIFTY|IETF|LIQUID|GILT/i.test(cfg._sym)) return fail("liq");
  const part = (v, good, bad) => Math.max(0, Math.min(1, (v - bad) / (good - bad)));
  let why = "none";
  // look back for the latest EP: days 1–5 = fresh EP; older (up to cfg.dep days) = possible delayed EP (DEP)
  for (let d = k; d >= Math.max(130, k - Math.max(cfg.days, cfg.dep) + 1); d--) {
    const gain = (C[d] / C[d - 1] - 1) * 100, gap = (O[d] / C[d - 1] - 1) * 100;
    if (gain < cfg.gain || gap < cfg.gap) continue;
    const v50 = smaAt(V, d - 1, 50) || 1, vr = V[d] / v50;
    let vMax = 0; for (let j = d - 120; j < d; j++) vMax = Math.max(vMax, V[j]);
    const biggest = V[d] >= vMax;
    if (vr < cfg.vol * 0.7) { why = "vol"; continue; }
    const before = (C[d - 1] / C[d - 64] - 1) * 100;                    // the 3 months before: neglected?
    const before6 = (C[d - 1] / C[d - 127] - 1) * 100;
    if (before > cfg.neglect * 2.5) { why = "ran"; continue; }
    let held = true; for (let j = d + 1; j <= k; j++) if (C[j] < L[d]) held = false;
    if (!held) { if (k - d < cfg.days) why = "failed"; return fail(why === "none" ? "failed" : why); }
    let vYear = 0; for (let j = Math.max(0, d - 250); j < d; j++) vYear = Math.max(vYear, V[j]);
    const pos = H[d] > L[d] ? (C[d] - L[d]) / (H[d] - L[d]) : 1;          // close near the high?
    const f = cfg._fund || null, q = f && f.qTable && f.qTable.length ? f.qTable[f.qTable.length - 1] : null;
    const pat = q && q.patYoY != null ? q.patYoY : null, sales = q && q.salesYoY != null ? q.salesYoY : null;
    const earn = pat != null && pat >= 25 || sales != null && sales >= 20;
    const parts = {
      gain: [part(gain, cfg.gain * 1.5, cfg.gain * 0.9), 20],
      vol: [Math.min(part(vr, cfg.vol * 1.7, cfg.vol * 0.7), biggest ? 1 : 0.7), 25],
      neglect: [part(-before, -Math.min(0, cfg.neglect * 0.25), -cfg.neglect * 2.5), 20],
      close: [part(pos, 0.7, 0.2), 15],
      gap: [part(gap, Math.max(cfg.gap, 3) * 1.5, 0), 10],
      earn: [pat == null && sales == null ? 0.5 : earn ? 1 : 0.2, 10],
    };
    let sc = 0, w = 0; for (const [p, wt] of Object.values(parts)) { sc += p * wt; w += wt; }
    const score = Math.round(sc / w * 100);
    if (score < cfg.minScore) { why = "vol"; continue; }
    const age = k - d;
    if (cfg.show === "today" && age > 0) return fail("none");
    let hiSince = 0; for (let j = d; j <= k; j++) hiSince = Math.max(hiSince, H[j]);
    let status = age === 0 ? "ep" : close >= hiSince * 0.97 ? "holdhigh" : "hold";
    let depBase = null;
    if (age >= cfg.days) {
      // delayed EP: the EP happened weeks ago, the stock rested above the EP-day low, and now it is
      // breaking out (or pressed under) the high made since the EP
      if (cfg.show === "fresh") return fail("none");
      let hiPrev = 0; for (let j = d; j <= k - 1; j++) hiPrev = Math.max(hiPrev, H[j]);
      let hiAt = d; for (let j = d; j <= k - 1; j++) if (H[j] >= hiPrev * 0.99) { hiAt = j; break; }   // first time it got there
      const rest = k - 1 - hiAt;                                         // days since that high
      let lowRest = Infinity; for (let j = hiAt; j <= k; j++) lowRest = Math.min(lowRest, L[j]);
      const depth = (1 - lowRest / hiPrev) * 100;
      if (rest < 5 || depth > 30) return fail("none");
      if (close > hiPrev && V[k] >= 1.3 * (smaAt(V, k - 1, 50) || 1)) status = "dep";
      else if (close >= hiPrev * 0.95 && close <= hiPrev) status = "depready";
      else return fail("none");
      depBase = { from: ymd(c[hiAt].date), hi: hiPrev, lo: lowRest, days: rest, depth: Math.round(depth * 10) / 10 };
      hiSince = status === "dep" ? close : hiPrev;
    }
    const monster = vr >= 9 && V[d] >= vYear;                              // Bonde's "9 million volume" EP
    const sugar = close <= 150;                                            // low-priced "sugar baby"
    const type = status === "dep" || status === "depready" ? "Delayed EP (DEP)" : earn ? "Classical EP (earnings)" : monster ? "9M-volume EP" : "EP (news / story)";
    const trigger = status === "dep" ? close : hiSince * 1.001;
    const sl = depBase ? Math.max(L[d], depBase.lo) * 0.995 : L[d] * 0.995, risk = (trigger - sl) / trigger * 100;
    const weak = Object.entries(parts).filter(([, [p]]) => p < 0.6).map(([x]) => ({ gain: "small move", vol: "volume", neglect: "ran up before", close: "weak close", gap: "no gap", earn: "no earnings jump" })[x]);
    return {
      fails: [], mode: "ep", status, score, close, date: ymd(c[k].date), epDate: ymd(c[d].date), age, type, monster, sugar, depBase,
      gain: Math.round(gain * 10) / 10, gap: Math.round(gap * 10) / 10, vr: Math.round(vr * 10) / 10, biggest, before: Math.round(before), before6: Math.round(before6),
      pos: Math.round(pos * 100), epHigh: H[d], epLow: L[d], trigger, sl, risk: Math.round(risk * 10) / 10, pat, sales, qd: q ? q.d : null,
      turn: Math.round(turnover * 10) / 10, dist: Math.round((trigger - close) / trigger * 1000) / 10, near: weak.length ? weak.join(", ") : null,
      tags: [`Match ${score}%`, type, status === "dep" ? "DEP breakout today" : status === "depready" ? `Pressed under the high (${depBase.days}-day rest)` : age === 0 ? "EP today" : `EP ${age}d ago \u00B7 holding`,
        ...(monster ? ["Monster volume (9\u00D7+, biggest in a year)"] : []), ...(sugar ? ["Sugar baby (low price)"] : []), `+${gain.toFixed(1)}% day`, gap >= 0.5 ? `Gap +${gap.toFixed(1)}%` : "No gap",
        `Vol ${vr.toFixed(1)}\u00D7${biggest ? " \u00B7 biggest in 6m" : ""}`, before <= cfg.neglect ? `Neglected (${before >= 0 ? "+" : ""}${Math.round(before)}% in 3m)` : `Up ${Math.round(before)}% in 3m before`,
        ...(pat != null ? [`Profit ${pat >= 0 ? "+" : ""}${Math.round(pat)}% YoY`] : []), ...(sales != null ? [`Sales ${sales >= 0 ? "+" : ""}${Math.round(sales)}% YoY`] : []),
        ...(weak.length ? [`Weak: ${weak.join(", ")}`] : [])],
    };
  }
  return fail(why);
}

/* ───────── Bottom finder (Groww price-action video): the 4th base of a downtrend, and the selling climax ─────────
 * A falling stock moves in steps: a new low → a sideways base → a new low → a base… Each base that breaks down is
 * one more step. By the 4th base the sellers are usually exhausted: buy the break above that base's high, stop at
 * the lowest point. Commodities / sharp falls: the sharpest fall — 5-7 red candles in a row into a 52-week low on
 * the highest volume — is a selling climax; buy when price takes out the previous day's high, stop at the climax low. */
const BOTTOM_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", drop: "Not a real downtrend (fell less than the minimum)",
  nolow: "Not near its 52-week low", nobase: "Not in a sideways base now (still making new lows)", count: "Too few bases in the fall (not the 4th yet)",
  wide: "Base too wide / already rallied", extended: "Already ran away from the breakout", none: "No 4th base or selling climax",
};
function bottomSettings() {
  return {
    show: $("btShow").value,
    drop: clampInt($("btDrop").value, 5, 90, 25),
    bases: clampInt($("btBases").value, 1, 8, 3),
    minBase: clampInt($("btMinBase").value, 3, 40, 6),
    range: clampInt($("btRange").value, 3, 40, 15),
    nearLow: clampInt($("btNearLow").value, 3, 60, 20),
    run: clampInt($("btRun").value, 3, 12, 5),
    climaxDays: clampInt($("btClimaxDays").value, 1, 20, 7),
    turn: Math.max(0, parseFloat($("btTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("btMinPrice").value) || 0),
  };
}
function analyseBottom(c, cfg) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 120) return fail("data");
  const O = c.map(x => x.open || x.close), H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume || 0);
  const k = n - 1, close = C[k];
  const turnover = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turnover < cfg.turn) return fail("liq");
  if (cfg._sym && /ETF|BEES|NIFTY|IETF|LIQUID|GILT/i.test(cfg._sym)) return fail("liq");
  const w0 = Math.max(0, k - 250);
  let hiIdx = w0, loIdx = w0;
  for (let j = w0; j <= k; j++) { if (H[j] > H[hiIdx]) hiIdx = j; if (L[j] < L[loIdx]) loIdx = j; }
  const hi52 = H[hiIdx], lo52 = L[loIdx];
  const drop = (1 - lo52 / hi52) * 100;
  if (drop < cfg.drop) return fail("drop");
  if (loIdx < hiIdx) return fail("drop");                           // the high came after the low: not a fall
  const aboveLow = (close / lo52 - 1) * 100;
  const e20 = emaSeries(C, 20);
  const v50 = smaAt(V, k - 1, 50) || 1;
  const out = [];

  /* ── A: the 4th base. Walk the fall from the 52-week high, counting bases that broke to a new low ── */
  if (cfg.show !== "climax") (() => {
    // a base = minBase+ days without a new low; it counts once price later breaks 3%+ below it
    // (small undercuts of a few % are part of the same base, not a new step)
    let runLow = L[hiIdx], lowAt = hiIdx, since = 0, bases = 0, baseHi = H[hiIdx], cand = null;
    const baseLog = [];
    for (let j = hiIdx + 1; j <= k - 1; j++) {
      if (cand && L[j] < cand.lo * 0.97) { bases++; baseLog.push(cand); cand = null; }
      if (L[j] < runLow * 0.997) {                                    // a new low
        if (since >= cfg.minBase && !cand) cand = { from: lowAt, hi: baseHi, lo: runLow };
        if (cand && L[j] >= cand.lo * 0.97) { runLow = L[j]; since = 0; continue; }   // undercut inside the same base
        runLow = L[j]; lowAt = j; since = 0; baseHi = H[j];
      } else { since++; baseHi = Math.max(baseHi, H[j]); }
    }
    if (cand) { lowAt = cand.from; baseHi = Math.max(baseHi, cand.hi); since = k - 1 - cand.from; }
    if (aboveLow > cfg.nearLow + 15) return;
    if (since < cfg.minBase - 1) return;                               // still falling: no base now
    if (L[k] < runLow * 0.997) return;                                 // broke down today
    const width = (baseHi / runLow - 1) * 100;
    if (width > cfg.range || since > 45) return;                       // a base is tight and not months long
    const baseNo = bases + 1;
    if (bases < cfg.bases) return;
    const breakout = close > baseHi;
    const ext = (close / baseHi - 1) * 100, under = (1 - close / baseHi) * 100;
    if (breakout && ext > 6) return;
    const volToday = V[k] / v50;
    const status = breakout ? (volToday >= 1.3 ? "breakout" : "weakbo") : under <= 4 ? "ready" : "forming";
    const trigger = breakout ? close : baseHi * 1.001, sl = runLow * 0.99, risk = (trigger - sl) / trigger * 100;
    out.push({
      fails: [], mode: "bottom", setup: "base", status, close, date: ymd(c[k].date), baseNo, bases, days: since + 1, width: Math.round(width * 10) / 10,
      baseStart: ymd(c[lowAt].date), baseHi, baseLow: runLow, hi52, lo52, drop: Math.round(drop), aboveLow: Math.round(aboveLow * 10) / 10,
      trigger, sl, risk: Math.round(risk * 10) / 10, e20: e20[k], volToday: Math.round(volToday * 10) / 10, ext: Math.round(ext * 10) / 10,
      dist: Math.round((trigger - close) / trigger * 1000) / 10, baseLog: baseLog.slice(-6).map(b => ({ from: ymd(c[b.from].date), hi: b.hi, lo: b.lo })),
      tags: [{ ready: "Ready at the base high", forming: "Base forming", breakout: "Broke out today", weakbo: "Broke out, light volume" }[status],
        `${baseNo}${baseNo === 2 ? "nd" : baseNo === 3 ? "rd" : "th"} base of the fall`, `Fell ${Math.round(drop)}% from the 52-week high`,
        `${since + 1}-day base, ${width.toFixed(1)}% wide`, close > e20[k] ? "Above 20-day" : "Below 20-day",
        breakout ? `Vol ${volToday.toFixed(1)}\u00D7` : `${under.toFixed(1)}% under the base high`],
    });
  })();

  /* ── B: the selling climax: the sharpest fall, red candles in a row into a 52-week low on the highest volume ── */
  if (cfg.show !== "base") (() => {
    for (let e = k; e >= Math.max(cfg.run, k - cfg.climaxDays); e--) {
      if (!(C[e] < O[e] || C[e] < C[e - 1])) continue;
      let s = e; while (s > 1 && e - s < 11 && (C[s - 1] < O[s - 1] || C[s - 1] < C[s - 2]) && C[s - 1] <= C[s - 2] * 1.002) s--;
      const len = e - s + 1;
      if (len < cfg.run) continue;
      const runDrop = (1 - C[e] / C[s - 1]) * 100;
      // "the sharpest fall": the run falls much faster than the stock usually moves
      let mv = 0; for (let j = Math.max(1, s - 60); j < s; j++) mv += Math.abs(C[j] / C[j - 1] - 1) * 100; mv /= Math.max(1, Math.min(60, s - 1));
      if (runDrop / len < 2 * mv) continue;
      let lowIn = Infinity, lowAt = s, vMax = 0; for (let j = s; j <= e; j++) { if (L[j] < lowIn) { lowIn = L[j]; lowAt = j; } vMax = Math.max(vMax, V[j]); }
      let prevLow = Infinity; for (let j = Math.max(0, s - 250); j < s; j++) prevLow = Math.min(prevLow, L[j]);
      let vPrev = 0; for (let j = Math.max(0, s - 60); j < s; j++) vPrev = Math.max(vPrev, V[j]);
      const newLow = lowIn <= prevLow, topVol = vMax >= vPrev;
      if (runDrop < 8 || !newLow || !topVol) continue;
      // after the climax: did price take out a previous day's high (reversal)?
      let rev = -1; for (let j = e + 1; j <= k; j++) if (C[j] > H[j - 1]) { rev = j; break; }
      let lowAfter = lowIn; for (let j = e + 1; j <= k; j++) lowAfter = Math.min(lowAfter, L[j]);
      if (lowAfter < lowIn * 0.98) return;                             // fell further: not the climax
      const status = rev === -1 ? "climax" : rev === k ? "climaxrev" : "climaxheld";
      const trigger = rev === -1 ? H[k] * 1.001 : rev === k ? close : Math.max(...H.slice(rev, k + 1)) * 1.001;
      const sl = Math.min(lowIn, lowAfter) * 0.99, risk = (trigger - sl) / trigger * 100;
      out.push({
        fails: [], mode: "bottom", setup: "climax", status, close, date: ymd(c[k].date), runLen: len, runDrop: Math.round(runDrop * 10) / 10,
        topVol, climaxStart: ymd(c[s].date), climaxEnd: ymd(c[e].date), climaxLow: lowIn, lowDate: ymd(c[lowAt].date), daysAgo: k - e,
        hi52, lo52, drop: Math.round(drop), trigger, sl, risk: Math.round(risk * 10) / 10, e20: e20[k], dist: Math.round((trigger - close) / trigger * 1000) / 10,
        tags: [{ climax: "Selling climax \u2014 watch", climaxrev: "Climax reversal today", climaxheld: "Climax low holding" }[status],
          `${len} red days in a row, \u2212${runDrop.toFixed(1)}%`, topVol ? "Highest volume in 3 months" : "Heavy volume", `Fell ${Math.round(drop)}% from the high`,
          k - e === 0 ? "Climax ended today" : `Climax ${k - e}d ago`],
      });
      return;
    }
  })();
  if (!out.length) return fail(aboveLow > cfg.nearLow + 15 ? "nolow" : "none");
  const ORDER = { breakout: 0, climaxrev: 1, ready: 2, climaxheld: 3, climax: 4, weakbo: 5, forming: 6 };
  out.sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  return out[0];
}

/* ───────── First base after the turn (Oliver Kell's Cycle of Price Action, 9 / 21 / 50 EMA) ─────────
 * Reversal extension: a stock that fell 25%+ makes a low. Wedge pop / EMA crossover: it reclaims the
 * 50 EMA, 9 > 21 and both curl up toward / above the 50. Then the FIRST sideways base of the new trend:
 * tight candles holding above the 9 / 21, volume drying up, 5–25 days, no deeper than ~15%.
 * Base-n-break: buy the break of the base high on expanding volume; stop under the base low or the
 * 21 EMA (whichever is closer). Found BEFORE the break so it can go on tomorrow's list. */
const KELL_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", drop: "No 25%+ fall before the low (no reset)",
  low: "Low too recent or too old", turn: "Not turned up yet (below the 50 EMA / 9 under 21)", base: "No base yet (too short, too deep or too long)",
  count: "Not an early base (3rd base or later)", hold: "Base not holding the 21 EMA", tight: "Candles not tightening / volume not drying up",
  near: "Too far below the base high", extended: "Already ran away from the breakout",
};
const KELL_SHORT = { rs: "RS vs Nifty", drop: "reset", turn: "EMA turn", base: "base", hold: "held 21", tight: "tightness", vol: "volume", near: "far from pivot" };
function kellSettings() {
  return {
    show: $("kShow").value,
    minScore: clampInt($("kScore").value, 30, 100, 75),
    drop: clampInt($("kDrop").value, 5, 90, 25),
    lowMin: clampInt($("kLowMin").value, 5, 200, 15),
    lowMax: clampInt($("kLowMax").value, 20, 250, 120),
    minB: clampInt($("kMinB").value, 2, 40, 5),
    maxB: clampInt($("kMaxB").value, 5, 80, 25),
    depth: clampInt($("kDepth").value, 3, 40, 15),
    near: Math.max(0.5, parseFloat($("kNear").value) || 5),
    maxBase: clampInt($("kMaxBase").value, 1, 5, 2),
    turn: Math.max(0, parseFloat($("kTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("kMinPrice").value) || 0),
  };
}
function analyseKell(c, cfg, nifty) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 150) return fail("data");
  const H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume || 0);
  const k = n - 1, close = C[k];
  if (cfg._sym && /ETF|BEES|NIFTY|IETF|BETA|GILT/i.test(cfg._sym)) return fail("liq");   // funds, not stocks
  const turnover = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turnover < cfg.turn) return fail("liq");
  const e9 = emaSeries(C, 9), e21 = emaSeries(C, 21), e50 = emaSeries(C, 50);
  const part = (v, good, bad) => Math.max(0, Math.min(1, (bad - v) / (bad - good)));

  // 1. the reversal-extension low and the fall into it
  let lo = k - cfg.lowMin; for (let j = k - cfg.lowMin; j >= Math.max(1, k - cfg.lowMax); j--) if (L[j] < L[lo]) lo = j;
  for (let j = lo; j <= k; j++) if (L[j] < L[lo]) return fail("low");       // a lower low came after it
  let ph = lo; for (let j = lo - 1; j >= Math.max(0, lo - 250); j--) if (H[j] > H[ph]) ph = j;
  const drop = (1 - L[lo] / H[ph]) * 100;
  if (drop < cfg.drop * 0.8) return fail("drop");

  // 2. the turn: above the 50 EMA, 9 over 21, 21 rising and curling up to the 50
  const turnOk = close > e50[k] && e9[k] > e21[k] && e21[k] > e21[k - 5];
  if (close < e50[k] * 0.98 || e9[k] < e21[k] * 0.995) return fail("turn");
  let rec = -1; for (let j = lo + 1; j <= k; j++) if (C[j] > e50[j]) { rec = j; break; }
  let cross = -1; for (let j = lo + 1; j <= k; j++) if (e21[j] > e50[j] && e21[j - 1] <= e50[j - 1]) { cross = j; break; }
  let gapUp = false; for (let j = lo + 1; j <= k; j++) if (L[j] > H[j - 1] * 1.02 && C[j] > e50[j]) gapUp = true;

  // 3. the current base: from the highest high of the last maxB days to today
  let hi = k - 1; for (let j = k - 1; j >= Math.max(lo + 3, k - cfg.maxB); j--) if (H[j] > H[hi]) hi = j;
  const line = H[hi], R = k - hi;
  let bLow = Infinity; for (let j = hi; j <= k; j++) bLow = Math.min(bLow, L[j]);
  const depth = (1 - bLow / line) * 100, run = (line / L[lo] - 1) * 100;
  const breakout = close > line;
  if (R < (breakout ? cfg.minB - 1 : cfg.minB) && !breakout) return fail("base");
  if (depth > cfg.depth * 1.5 || run < 10) return fail("base");

  // base count since the low: a pause of 5+ days under a high, then a close above it = one base
  let count = 0, M = H[lo], since = 0;
  for (let j = lo + 1; j < hi; j++) {
    if (C[j] > M && since >= 5) count++;
    if (H[j] > M) { M = H[j]; since = 0; } else since++;
  }
  const baseNo = count + 1;
  if (baseNo > cfg.maxBase) return fail("count");

  // relative strength vs the Nifty: since the low and over the last 20 days ("early strength vs the index")
  let rsLow = null, rs20 = null;
  if (nifty) {
    const nAt = j => nifty.get(ymd(c[j].date));
    const nLo = nAt(lo), nNow = nAt(k), n20 = nAt(k - 20);
    if (nLo && nNow) rsLow = Math.round(((C[k] / C[lo]) / (nNow / nLo) - 1) * 100);
    if (n20 && nNow) rs20 = Math.round(((C[k] / C[k - 20]) / (nNow / n20) - 1) * 100);
  }
  // 4. quality of the base: held the 21, tight candles, volume drying up, near the pivot
  let below21 = 0; for (let j = hi; j <= k; j++) if (C[j] < e21[j] * 0.99) below21++;
  if (below21 > Math.max(1, Math.round(R * 0.25))) return fail("hold");
  let rNow = 0; for (let j = k - 4; j <= k; j++) rNow += H[j] / L[j] - 1; rNow /= 5;
  let rRef = 0; const r0 = Math.max(lo, hi - 10); for (let j = r0; j <= k - 5; j++) rRef += H[j] / L[j] - 1; rRef /= Math.max(1, k - 5 - r0 + 1);
  const contr = rRef > 0 ? rNow / rRef : 1;
  const v50 = smaAt(V, k - 1, 50) || 1;
  let v5 = 0; for (let j = k - 5; j <= k - 1; j++) v5 += V[j]; v5 /= 5;
  const dry = v5 / v50, volToday = V[k] / v50;
  const under = (1 - close / line) * 100, ext = (close / line - 1) * 100;
  if (breakout && ext > 5) return fail("extended");
  if (!breakout && under > cfg.near * 2.5) return fail("near");

  const parts = {
    drop: [part(-drop, -cfg.drop, -cfg.drop * 0.8), 10],
    turn: [(turnOk ? 0.6 : 0.2) + (e21[k] >= e50[k] ? 0.25 : e21[k] >= e50[k] * 0.98 ? 0.1 : 0) + (e50[k] >= e50[k - 5] ? 0.15 : 0), 20],
    base: [Math.min(part(depth, cfg.depth, cfg.depth * 1.5), R >= cfg.minB ? 1 : 0.6), 10],
    hold: [part(below21, 0, Math.max(2, R * 0.25)), 15],
    tight: [part(contr, 0.75, 1.3), 15],
    vol: [breakout ? part(-volToday, -1.5, -0.8) : part(dry, 0.9, 1.6), 15],
    near: [breakout ? 1 : part(under, cfg.near * 0.6, cfg.near * 2.5), 15],
    ...(rs20 != null ? { rs: [part(-rs20, -3, 5), 10] } : {}),
  };
  let sc = 0, w = 0; for (const [p, wt] of Object.values(parts)) { sc += Math.min(1, p) * wt; w += wt; }
  const score = Math.round(sc / w * 100);
  if (score < cfg.minScore) {
    const worst = Object.entries(parts).sort((a, b) => a[1][0] * a[1][1] - b[1][0] * b[1][1])[0][0];
    return fail(worst === "vol" ? "tight" : worst);
  }
  const status = breakout ? (volToday >= 1.5 ? "breakout" : "weakbo") : under <= cfg.near && contr <= 0.9 && dry <= 1 && close >= e21[k] && below21 <= 1 ? "ready" : "forming";
  if (cfg.show === "ready" && status !== "ready") return fail("near");
  if (cfg.show === "bo" && !breakout) return fail("near");
  const trigger = breakout ? close : line * 1.001;
  const st21 = e21[k] < trigger ? e21[k] : 0;
  const sl = Math.max(bLow, st21) * 0.995, risk = (trigger - sl) / trigger * 100;
  const weak = Object.entries(parts).filter(([, [p]]) => p < 0.999).map(([key]) => KELL_SHORT[key]);
  const ago = j => k - j;
  return {
    fails: [], mode: "kell", status, score, close, date: ymd(c[k].date), line, bLow, trigger, sl, risk: Math.round(risk * 10) / 10,
    baseStart: ymd(c[hi].date), days: R, depth: Math.round(depth * 10) / 10, baseNo, lowDate: ymd(c[lo].date), lowPx: L[lo], drop: Math.round(drop),
    run: Math.round(run), rsLow, rs20, e9: e9[k], e21: e21[k], e50: e50[k], recAgo: rec >= 0 ? ago(rec) : null, crossAgo: cross >= 0 ? ago(cross) : null, gapUp,
    contr: Math.round(contr * 100) / 100, dry: Math.round(dry * 100) / 100, volToday: Math.round(volToday * 10) / 10, below21,
    dist: Math.round((trigger - close) / trigger * 1000) / 10, ext: Math.round(ext * 10) / 10, turn: Math.round(turnover * 10) / 10,
    near: weak.length ? weak.join(", ") : null,
    tags: [`Match ${score}%`, { ready: "Ready at the pivot", forming: "Base forming", breakout: "Broke out today", weakbo: "Broke out, light volume" }[status],
      `${baseNo === 1 ? "1st" : baseNo === 2 ? "2nd" : baseNo + "th"} base`, `Fell ${Math.round(drop)}% → low ${ago(lo)}d ago`, `+${Math.round(run)}% off the low`,
      `${R}-day base, ${depth.toFixed(1)}% deep`, e21[k] >= e50[k] ? "9 > 21 > 50" : "9 > 21, curling to 50",
      `Candles ${Math.round(contr * 100)}%`, breakout ? `Vol ${volToday.toFixed(1)}×` : `Vol ${Math.round(dry * 100)}% of avg`,
      ...(rs20 != null ? [`RS ${rs20 >= 0 ? "+" : ""}${rs20}% vs Nifty (20d)`] : []), ...(gapUp ? ["Breakaway gap"] : []), ...(weak.length ? [`Weak: ${weak.join(", ")}`] : [])],
  };
}

/* ───────── Qullamaggie (Kristjan Kullamägi) — his two long setups, found BEFORE the entry ─────────
 * BREAKOUT: a big move (30–100%+ in 1–3 months) → an orderly 2–8 week consolidation with higher lows
 *   and shrinking candles, "surfing" a rising 10 / 20-day average, volume drying up → price pressed
 *   just under the consolidation high. Buy the break of the high (opening-range high), stop = low of
 *   the entry day, never wider than ~1 ADR. Only volatile stocks (ADR 4%+) and liquid ones.
 * EPISODIC PIVOT (EP): a gap up of 10%+ on huge volume (news / results) in a stock that had NOT run
 *   up in the months before (neglected). Buy above the gap day's high, stop = gap day's low.
 * Exits (his rule): sell 1/3–1/2 after 3–5 days, stop to break-even, trail the rest with the 10-day
 *   (fast stocks) or 20-day average and exit on the first close below it. */
const QULLA_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", adr: "Not volatile enough (ADR too small)",
  move: "No big move (30%+) into the base", ma: "Not surfing a rising 10 / 20-day average", base: "Base too deep or too long / short",
  contract: "Candles not shrinking (no higher lows / tightening)", near: "Not pressed near the base high", vol: "Volume not drying up",
  extended: "Already extended above the high", ep: "No episodic pivot", weakbo: "Broke out, but on light volume",
};
const QULLA_SHORT = { move: "move", ma: "10/20 MA", base: "base", contract: "tightening", near: "far from high", vol: "volume", adr: "ADR" };
function qullaSettings() {
  return {
    show: $("qShow").value,
    minScore: clampInt($("qScore").value, 30, 100, 80),
    mom: clampInt($("qMom").value, 0, 500, 30),
    minR: clampInt($("qMinW").value, 1, 20, 2) * 5,
    maxR: clampInt($("qMaxW").value, 2, 40, 8) * 5,
    depth: clampInt($("qDepth").value, 5, 50, 25),
    adr: Math.max(0.5, parseFloat($("qAdr").value) || 4),
    near: Math.max(0.5, parseFloat($("qNear").value) || 5),
    gap: Math.max(1, parseFloat($("qGap").value) || 10),
    epVol: Math.max(0.5, parseFloat($("qEpVol").value) || 3),
    epDays: clampInt($("qEpDays").value, 1, 10, 3),
    neglect: clampInt($("qNeglect").value, 0, 500, 30),
    turn: Math.max(0, parseFloat($("qTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("qMinPrice").value) || 0),
  };
}
function analyseQulla(c, cfg) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 120) return fail("data");
  const O = c.map(x => x.open || x.close), H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume || 0);
  const k = n - 1, close = C[k];
  const turn = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turn < cfg.turn) return fail("liq");
  let adr = 0; for (let j = k - 19; j <= k; j++) adr += (H[j] / L[j] - 1) * 100; adr /= 20;
  const v50 = smaAt(V, k - 1, 50) || 1;
  const part = (v, good, bad) => good === bad ? (v <= good ? 1 : 0) : Math.max(0, Math.min(1, (bad - v) / (bad - good)));
  const sma = (j, w) => smaAt(C, j, w);
  const out = [];

  /* ── EP: a 10%+ gap on heavy volume in the last few days, still holding the gap day's low ── */
  if (cfg.show !== "bo") {
    for (let d = k; d >= Math.max(61, k - cfg.epDays + 1); d--) {
      const gap = (O[d] / C[d - 1] - 1) * 100, dayChg = (C[d] / C[d - 1] - 1) * 100, vr = V[d] / (smaAt(V, d - 1, 50) || 1);
      if (gap < cfg.gap * 0.6 || dayChg < cfg.gap * 0.5) continue;
      let held = true; for (let j = d + 1; j <= k; j++) if (C[j] < L[d]) held = false;
      if (!held) continue;
      const before = (C[d - 1] / Math.min(...C.slice(d - 61, d - 1)) - 1) * 100;   // run-up in the 3 months before
      const closePos = H[d] > L[d] ? (C[d] - L[d]) / (H[d] - L[d]) : 1;
      const parts = {
        gap: [part(-gap, -cfg.gap, -cfg.gap * 0.6), 30],
        vol: [part(-vr, -cfg.epVol, -cfg.epVol * 0.4), 30],
        close: [part(-closePos, -0.5, 0), 15],
        neglect: [part(before, cfg.neglect, cfg.neglect * 3), 15],
        liq: [part(-adr, -cfg.adr * 0.75, 0), 10],
      };
      let sc = 0, w = 0; for (const [p, wt] of Object.values(parts)) { sc += p * wt; w += wt; }
      const score = Math.round(sc / w * 100);
      if (score < cfg.minScore) continue;
      let hiSince = 0; for (let j = d; j <= k; j++) hiSince = Math.max(hiSince, H[j]);
      const trigger = hiSince * 1.001, sl = L[d] * 0.995, risk = (trigger - sl) / trigger * 100;
      const weak = Object.entries(parts).filter(([, [p]]) => p < 0.999).map(([key]) => ({ gap: "gap", vol: "volume", close: "weak close", neglect: "ran up before", liq: "ADR" })[key]);
      out.push({
        fails: [], mode: "qulla", setup: "ep", status: d === k ? "ep" : "ephold", score, close, date: ymd(c[k].date),
        epDate: ymd(c[d].date), epDays: k - d, gap: Math.round(gap * 10) / 10, dayChg: Math.round(dayChg * 10) / 10, epVol: Math.round(vr * 10) / 10,
        before: Math.round(before), epHigh: H[d], epLow: L[d], trigger, sl, risk: Math.round(risk * 10) / 10, adr: Math.round(adr * 10) / 10,
        s10: sma(k, 10), s20: sma(k, 20), dist: Math.round((trigger - close) / trigger * 1000) / 10, turn: Math.round(turn * 10) / 10,
        near: weak.length ? weak.join(", ") : null,
        tags: [`Match ${score}%`, d === k ? "EP today" : `EP ${k - d}d ago`, `Gap +${gap.toFixed(1)}%`, `Vol ${vr.toFixed(1)}×`, `Day +${dayChg.toFixed(1)}%`,
          before <= cfg.neglect ? `Neglected (${Math.round(before)}% in 3m)` : `Ran ${Math.round(before)}% before`, `ADR ${adr.toFixed(1)}%`, ...(weak.length ? [`Weak: ${weak.join(", ")}`] : [])],
      });
      break;
    }
  }

  /* ── BREAKOUT: big move → orderly base surfing the 10/20-day → pressed under the high ── */
  let boFail = null;
  if (cfg.show !== "ep") {
    // base high = highest high of the last maxR days (not counting today)
    let hiIdx = k - 1; for (let j = k - 1; j >= Math.max(1, k - cfg.maxR); j--) if (H[j] > H[hiIdx]) hiIdx = j;
    const line = H[hiIdx], R = k - hiIdx;                   // base length in days (high → today)
    let low = Infinity, lowIdx = hiIdx; for (let j = hiIdx; j <= k - 1; j++) if (L[j] < low) { low = L[j]; lowIdx = j; }
    if (R <= 1) { low = Math.min(L[k - 1], L[k]); }
    const depth = (line / low - 1) * 100;
    let pre = Infinity; for (let j = Math.max(0, hiIdx - 65); j < hiIdx; j++) pre = Math.min(pre, L[j]);
    const move = (line / pre - 1) * 100;
    const s10 = sma(k, 10), s20 = sma(k, 20), s50 = sma(k, 50), s10p = sma(k - 3, 10), s20p = sma(k - 5, 20), s50p = sma(k - 10, 50);
    const maOk = (close >= s10 * 0.98 || close >= s20) && s20 > s20p && s10 >= s20 * 0.98 && close > s50 && s50 > s50p;
    const maPart = maOk ? 1 : (s20 > s20p ? 0.4 : 0) + (close > s20 ? 0.3 : 0) + (s50 > s50p && close > s50 ? 0.3 : 0);
    // tightening: last 5 candles vs the average candle of the base / the move, and higher lows in the base
    let rNow = 0; for (let j = k - 4; j <= k; j++) rNow += (H[j] / L[j] - 1); rNow /= 5;
    let rBase = 0; const b0 = Math.max(hiIdx - 10, 1); for (let j = b0; j <= k - 5; j++) rBase += (H[j] / L[j] - 1); rBase /= Math.max(1, k - 5 - b0 + 1);
    const contr = rBase > 0 ? rNow / rBase : 1;
    const half = Math.floor((hiIdx + k) / 2);
    let l1 = Infinity, l2 = Infinity; for (let j = hiIdx; j <= half; j++) l1 = Math.min(l1, L[j]); for (let j = half + 1; j <= k; j++) l2 = Math.min(l2, L[j]);
    const higherLows = R < 6 || l2 >= l1 * 0.995;
    const under = (1 - close / line) * 100;
    let v5 = 0; for (let j = k - 5; j <= k - 1; j++) v5 += V[j]; v5 /= 5;
    const volRatio = v5 / v50, volToday = V[k] / v50;
    const breakout = close > line;
    const ext = (close / line - 1) * 100;
    const baseLenPart = R >= cfg.minR && R <= cfg.maxR ? 1 : R < cfg.minR ? Math.max(0.4, R / cfg.minR) : 0.5;
    const parts = {
      move: [part(-move, -cfg.mom, 0), 20],
      ma: [maPart, 20],
      base: [Math.min(part(depth, cfg.depth, cfg.depth * 1.8), baseLenPart), 10],
      contract: [Math.min(part(contr, 0.75, 1.3), higherLows ? 1 : 0.4), 15],
      near: [breakout ? part(ext, adr, adr * 2) : part(under, cfg.near, cfg.near * 2.5), 15],
      adr: [part(-adr, -cfg.adr, -cfg.adr * 0.5), 10],
      vol: [breakout ? part(-volToday, -1.5, -0.8) : part(volRatio, 1, 1.8), 10],
    };
    let sc = 0, w = 0; for (const [p, wt] of Object.values(parts)) { sc += p * wt; w += wt; }
    const score = Math.round(sc / w * 100);
    const weak = Object.entries(parts).filter(([, [p]]) => p < 0.999).sort((a, b) => a[1][0] * a[1][1] - b[1][0] * b[1][1]).map(([key]) => key);
    if (R < 5) boFail = "base";                                     // a real pause of a week or more
    else if (adr < cfg.adr * 0.75) boFail = "adr";                      // his must-haves: a volatile stock…
    else if (move < cfg.mom * 0.75) boFail = "move";                // …that already made a big move
    else if (close < s50 || s20 < s20p * 0.995) boFail = "ma";      // …and is still in an uptrend
    else if (breakout && ext > adr) boFail = "extended";              // he buys the break, not 1 ADR above it
    else if (!breakout && under > cfg.near * 2) boFail = "near";        // must be pressed near the high
    else if (!breakout && (contr > 1.15 || !higherLows)) boFail = "contract";   // the base must be quieting down
    else if (score < cfg.minScore) boFail = weak[0] || "near";
    else {
      const status = breakout ? (volToday >= 1.5 ? "breakout" : "weakbo") : "ready";
      // entry = break of the base high; Kris's stop = low of the entry day, capped at about 1 ADR
      const trigger = breakout ? close : line * 1.001;
      const lodToday = L[k];
      const sl = breakout ? lodToday : Math.min(L[k], L[k - 1]);         // structural: entry-day low / 2-day low (no ADR cap)
      const risk = (trigger - sl) / trigger * 100;
      const nearTxt = weak.length ? weak.map(x => QULLA_SHORT[x]).join(", ") : null;
      out.push({
        fails: [], mode: "qulla", setup: "bo", status, score, close, date: ymd(c[k].date), line, baseLow: low, baseStart: ymd(c[hiIdx].date),
        trigger, sl, risk: Math.round(risk * 10) / 10, adr: Math.round(adr * 10) / 10, move: Math.round(move), depth: Math.round(depth * 10) / 10,
        days: R, contr: Math.round(contr * 100) / 100, higherLows, volRatio: Math.round(volRatio * 100) / 100, volToday: Math.round(volToday * 10) / 10,
        s10, s20, s50, dist: Math.round((trigger - close) / trigger * 1000) / 10, ext: Math.round(ext * 10) / 10, turn: Math.round(turn * 10) / 10, near: nearTxt,
        tags: [`Match ${score}%`, status === "breakout" ? "Breakout today" : status === "weakbo" ? "Breakout, light volume" : "Ready (before the break)",
          `Move +${Math.round(move)}%`, `${R}-day base, ${depth.toFixed(1)}% deep`, `ADR ${adr.toFixed(1)}%`,
          close >= s10 ? "Above 10-day" : close >= s20 ? "On the 20-day" : "Below 10/20-day", `Candles ${Math.round(contr * 100)}% of base`,
          breakout ? `${ext.toFixed(1)}% over the high` : `${under.toFixed(1)}% under the high`, ...(nearTxt ? [`Weak: ${nearTxt}`] : [])],
      });
    }
  }
  if (!out.length) return fail(boFail || "ep");
  out.sort((a, b) => b.score - a.score);
  return out[0];
}

/* ───────── Range undercut & rally (TraderLion "Ultimate Trading Guide") ─────────
 * A stock goes sideways in a range after an advance, dips BELOW the range low (a shakeout that
 * runs the stops), then rallies back inside. Two entries:
 *  1. Reclaim: buy as it closes back above the range low; stop under the undercut low.
 *  2. Breakout: buy as it clears the range top and holds; stop just under the range top.
 * "Watch" lists stocks that have just undercut and not yet reclaimed, i.e. before the entry. */
function ucSettings() {
  return {
    show: $("uShow").value,                                          // all | reclaim | watch | breakout
    minR: clampInt($("uMinW").value, 2, 20, 3) * 5,
    maxR: clampInt($("uMaxW").value, 3, 40, 12) * 5,
    depth: clampInt($("uDepth").value, 4, 40, 20),
    uc: Math.max(0.5, parseFloat($("uUc").value) || 8),
    ucMin: Math.max(0.3, parseFloat($("uUcMin").value) || 1.5),
    nearHi: Math.max(0, parseFloat($("uNearHi").value) || 5),
    look: clampInt($("uLook").value, 2, 20, 10),
    mom: clampInt($("uMom").value, 0, 300, 20),
    turn: Math.max(0, parseFloat($("uTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("uMinPrice").value) || 0),
  };
}

const UC_RULES = {
  data: "Not enough history", liq: "Price / liquidity too low", trend: "Not in an uptrend (50-day not rising / below 200-day)",
  norange: "No flat base (range too deep, too short, or low tested < 2 times)", falling: "Range drifting down, not flat",
  nottop: "Base not at the top (range high below the 52-week high)", runup: "No advance into the base",
  noundercut: "No undercut of the base low yet", deep: "Undercut too deep (a breakdown)", slow: "Too long under the range (no quick snap-back)",
  broken: "Undercut low broken again", weak: "Reclaim day weak (red / doji / closed low)", below50: "Too far under the 50-day",
  fellback: "Fell back under the range",
  notup: "Still under the range, not turning up yet", otherstage: "Undercut found, but a different stage than chosen in Show",
  basefalling: "Base at top, but falling hard right now",
  slide: "Slow slide to the low, not a sudden drop from the upper half of the range",
};

function analyseUndercut(c, cfg) {
  const fail = f => ({ fails: [f] });
  const n = c.length;
  if (n < 80) return fail("data");
  const H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close), V = c.map(x => x.volume);
  const k = n - 1, close = C[k];
  const v20 = smaAt(V, k - 1, 20) || 1;
  const turn = close * smaAt(V, k, 20) / 1e7;
  if (close < cfg.minPrice || turn < cfg.turn) return fail("liq");
  const s50 = smaAt(C, k, 50), s50p = smaAt(C, k - 20, 50), s200 = smaAt(C, k, 200);
  if (!(s50 > s50p) || (!isNaN(s200) && !(s50 > s200))) return fail("trend");

  // separate tests of a level (touches at least 5 bars apart)
  const testsAt = (a, b, lv) => { const out = []; for (let j = a; j <= b; j++) if (L[j] <= lv * 1.025 && (!out.length || j - out[out.length - 1] >= 5)) out.push(j); return out; };
  const avgC = (a, b) => { let x = 0; for (let j = a; j <= b; j++) x += C[j]; return x / (b - a + 1); };
  // longest flat window ending at `end`: within the depth limit, low tested twice, low not at the very start
  const findBase = end => {
    let best = null, hi = -Infinity, lo = Infinity, loAt = -1;
    for (let R = 1; R <= cfg.maxR && end - R + 1 > 0; R++) {
      const j = end - R + 1;
      hi = Math.max(hi, H[j]);
      if (L[j] < lo) { lo = L[j]; loAt = j; }
      if ((hi / lo - 1) * 100 > cfg.depth) break;
      if (R < cfg.minR || loAt < j + Math.ceil(R * 0.2)) continue;
      // the floor is tested in BOTH halves of the range (a level held over time, not one falling leg)
      const ts = testsAt(j, end, lo), mid = j + R / 2;
      // ...and the top line is also hit at least twice: price swings between both lines (the zig-zag in the video)
      let tops = 0, lastT = -99; for (let x = j; x <= end; x++) if (H[x] >= hi * 0.975 && x - lastT >= 5) { tops++; lastT = x; }
      if (ts.length >= 2 && ts[0] <= mid && ts[ts.length - 1] >= mid && tops >= 2) best = { R, top: hi, sup: lo, start: j, end, tests: ts.length, tops };
    }
    return best;
  };
  // the base must be AT THE TOP, flat, and come right after an advance
  let hi52 = 0, hiAt = -1; for (let j = Math.max(0, k - 251); j <= k; j++) if (H[j] >= hi52) { hi52 = H[j]; hiAt = j; }
  const checkBase = b => {
    const third = Math.max(3, Math.floor(b.R / 3));
    if ((avgC(b.end - third + 1, b.end) / avgC(b.start, b.start + third - 1) - 1) * 100 < -cfg.depth * 0.2) return "falling";
    if (b.top < hi52 * (1 - cfg.nearHi / 100) || hiAt < b.start - 10) return "nottop";
    let pre = Infinity; for (let j = Math.max(0, b.start - 60); j < b.start; j++) pre = Math.min(pre, L[j]);
    b.runUp = (b.top / pre - 1) * 100;
    if (b.runUp < cfg.mom || C[Math.max(0, b.start - 20)] > b.sup * 1.02) return "runup";
    return null;
  };

  // A) an undercut in the last `look` bars: base = the bars before the drop into it
  let u = k;
  for (let j = k - cfg.look + 1; j <= k; j++) if (L[j] < L[u]) u = j;
  let base = u - 3 - cfg.minR >= 60 ? findBase(u - 3) : null;
  let why = null;
  if (base) why = checkBase(base);
  const ucPct = base ? (1 - L[u] / base.sup) * 100 : 0;
  let isUndercut = !!base && !why && ucPct >= cfg.ucMin;
  if (isUndercut && ucPct > cfg.uc) return fail("deep");
  if (isUndercut) {
    // the undercut is a sudden flush FROM INSIDE the range (as in the video), not a slow slide along the low
    let maxBefore = -Infinity; for (let j = u - 5; j < u; j++) maxBefore = Math.max(maxBefore, C[j]);
    if (maxBefore < base.sup + 0.5 * (base.top - base.sup)) return fail("slide");     // dropped from the upper half
    let inRangeBefore = false;
    for (let j = u - 3; j < u; j++) { if (C[j] < base.sup * (1 - cfg.uc / 100)) return fail("deep"); if (C[j] >= base.sup) inRangeBefore = true; }
    if (!inRangeBefore) isUndercut = false;
  }

  let status, b, r = -1;
  const posK = H[k] > L[k] ? (C[k] - L[k]) / (H[k] - L[k]) : 0;
  if (isUndercut) {
    b = base;
    for (let j = u; j <= k; j++) if (C[j] > b.sup) { r = j; break; }
    for (let j = u + 1; j <= k; j++) if (L[j] < L[u]) return fail("broken");
    if ((r < 0 ? k : r) - u > 3) return fail("slow");
    if (r < 0) {
      if (k - u > 2 || !(C[k] > c[k].open && posK >= 0.5)) return fail("notup");
      status = "watch";
    } else if (r === k) {
      if (posK < 0.5 || !(C[k] > c[k].open) || !(C[k] > C[k - 1])) return fail("weak");
      status = "reclaim";
    } else if (close > b.top) status = "breakout";
    else if (close >= b.sup) status = "inrange";
    else return fail("fellback");
    if (close < s50 * (status === "watch" ? 0.95 : status === "reclaim" ? 0.98 : 1)) return fail("below50");
  } else {
    // B) no undercut yet: is there a base at the top right now, with price in its lower part?
    b = findBase(k);
    if (!b) return fail(base && why ? why : "norange");
    const w = checkBase(b);
    if (w) return fail(w);
    if (close > b.sup + 0.5 * (b.top - b.sup)) return fail("noundercut");
    if (close < b.sup || (C[k] / C[k - 1] - 1) * 100 < -3 || (C[k] / C[k - 3] - 1) * 100 < -6) return fail("basefalling");
    status = "base";
  }
  const shown = cfg.show === "all" || cfg.show === status || (cfg.show === "undercut" && status !== "base") || (cfg.show === "reclaim" && status === "inrange");
  if (!shown) return fail(status === "base" ? "noundercut" : "otherstage");

  const { top, sup, R, tests, runUp } = b;
  const rVol = r >= 0 ? V[r] / v20 : null;
  const ext = (close / top - 1) * 100;
  const ucP = status === "base" ? 0 : ucPct;
  let entry, sl, label;
  if (status === "base") { entry = null; sl = null; label = "Base at the top — no trade yet: wait for an undercut of the low and a snap-back"; }
  else if (status === "watch") { entry = sup * 1.002; sl = L[u]; label = "Undercut and turning up: buy as it closes back above the range low"; }
  else if (status === "reclaim") { entry = close; sl = L[u]; label = "Reclaimed the range low today"; }
  else if (status === "inrange") { entry = top * 1.002; sl = L[u]; label = "Back in the range: next entry above the top"; }
  else { entry = Math.max(close, top); sl = L[u]; label = ext > 6 ? "Broke out — extended, wait for a pullback" : "Broke out above the range"; }
  const risk = entry ? (entry - sl) / entry * 100 : null;
  const tags = [{ base: "Base at top", watch: "Watch: undercut", reclaim: "Reclaim today", inrange: "Reclaimed", breakout: ext > 6 ? "Breakout (extended)" : "Breakout" }[status],
    ...(status === "base" ? [`${((close / sup - 1) * 100).toFixed(1)}% above the low`] : [`Undercut ${ucP.toFixed(1)}%`]),
    `${Math.round(R / 5)}w base, ${((top / sup - 1) * 100).toFixed(0)}% deep`, `${tests} tests of the low, ${b.tops} of the top`,
    ...(rVol !== null && rVol >= 1.3 ? [`Reclaim vol ${rVol.toFixed(1)}×`] : []), `Run-up ${runUp.toFixed(0)}%`];
  return {
    fails: [], mode: "undercut", status, label, close, date: ymd(c[k].date), top, sup, ucLow: status === "base" ? null : L[u], ucDate: status === "base" ? null : ymd(c[u].date),
    reclaimDate: r >= 0 ? ymd(c[r].date) : null, entry, sl, risk: risk === null ? null : Math.round(risk * 10) / 10, stopType: entry ? "Undercut low" : null,
    ucPct: Math.round(ucP * 10) / 10, weeks: Math.round(R / 5), depth: Math.round((top / sup - 1) * 1000) / 10, tests,
    runUp: Math.round(runUp), rVol: rVol === null ? null : Math.round(rVol * 10) / 10, ext: Math.round(ext * 10) / 10,
    dist: entry ? Math.round((entry - close) / entry * 1000) / 10 : null, turn: Math.round(turn * 10) / 10, tags,
  };
}

/* ───────── Manas Arora entry: "strong start" (from 33 of his marked entries, Jun–Oct 2026) ─────────
 * Every marked entry (purple ▲ under the candle) is the same day:
 *  • it opens at or just above the prior close and hardly trades below the open (open ≈ low),
 *  • then rises 2–10% through the prior day's high and closes strong,
 *  • after a short quiet pullback / pause of a few days, close to the recent high, in an uptrend
 *    (often right off the 21 EMA).
 * Stop = the entry day's low (LOD), which is where the ▲ sits. */
function startSettings() {
  return {
    when: $("sWhen").value,                                        // today | 3 | 5 | ready
    minChg: Math.max(0, parseFloat($("sChg").value) || 0),
    olMax: Math.max(0.1, parseFloat($("sOL").value) || 2),
    near: clampInt($("sNear").value, 1, 60, 15),
    mom: clampInt($("sMom").value, 0, 300, 25),
    vol: Math.max(0, parseFloat($("sVol").value) || 0),
    pbMax: clampInt($("sDepth").value, 3, 50, 25),
    needHigh: $("sHigh").checked,
    turn: Math.max(0, parseFloat($("sTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("sMinPrice").value) || 0),
  };
}

// Context on the bars before day k: uptrend, near the high, after a pause/pullback
function startContext(c, k, cfg, e21, e50) {
  const H = c.map(x => x.high), L = c.map(x => x.low), C = c.map(x => x.close);
  if (k < 25) return null;
  // highest high of the 15 bars before k, and how many bars ago it was
  let pk = k - 1;
  for (let j = Math.max(0, k - 15); j < k; j++) if (H[j] >= H[pk]) pk = j;
  const pauseDays = k - pk - 1;                                   // bars between the high and day k
  let pbLo = Infinity; for (let j = pk; j < k; j++) pbLo = Math.min(pbLo, L[j]);
  const pbDepth = (1 - pbLo / H[pk]) * 100;
  let hi63 = 0, lo63 = Infinity;
  for (let j = Math.max(0, k - 63); j < k; j++) { hi63 = Math.max(hi63, H[j]); lo63 = Math.min(lo63, L[j]); }
  const off = (1 - C[k - 1] / hi63) * 100;
  const mom = (hi63 / lo63 - 1) * 100;
  const young = k < 55;
  // uptrend: price above a rising 50 EMA, or still holding near it after a big run (e.g. AEQUS)
  const trend = young ? C[k - 1] > e21[k - 1] * 0.95 : (C[k - 1] > e50[k - 1] * 0.95 && e50[k - 1] > e50[Math.max(0, k - 21)]);
  let atE21 = false;
  for (let j = Math.max(0, k - 3); j <= k; j++) if (L[j] <= e21[j] * 1.02 && C[j] >= e21[j] * 0.98) atE21 = true;
  let r3 = 0, r20 = 0;
  for (let j = k - 3; j < k; j++) r3 += H[j] - L[j];
  for (let j = k - 23; j < k - 3; j++) r20 += H[j] - L[j];
  const quiet = (r3 / 3) < 0.85 * (r20 / 20);
  const ok = pauseDays <= 14 && pbDepth <= cfg.pbMax && off <= cfg.near && mom >= cfg.mom && trend;
  return { ok, pauseDays, pbDepth, off, mom, trend, atE21, quiet, young };
}

// Is day k a strong-start day? (shape of the candle only)
function startDay(c, k, cfg, avgVol) {
  const x = c[k], p = c[k - 1];
  const gap = (x.open / p.close - 1) * 100;
  const ol = (x.open - x.low) / x.open * 100;
  const chg = (x.close / p.close - 1) * 100;
  const pos = x.high > x.low ? (x.close - x.low) / (x.high - x.low) : 0;
  const volX = avgVol ? x.volume / avgVol : 1;
  const brk = x.close > p.high;
  const ok = gap >= -1.5 && gap <= 3.5 && ol <= cfg.olMax && chg >= cfg.minChg && chg <= 12 && x.close > x.open && pos >= 0.6 && volX >= cfg.vol && (brk || !cfg.needHigh);
  return { ok, gap, ol, chg, pos, volX, brk };
}

function analyseStart(c, cfg) {
  const n = c.length;
  if (n < 30) return null;
  const C = c.map(x => x.close), V = c.map(x => x.volume), H = c.map(x => x.high), L = c.map(x => x.low);
  const k = n - 1, close = C[k];
  const v20 = smaAt(V, k, 20);
  const turn = close * v20 / 1e7;
  if (close < cfg.minPrice || turn < cfg.turn) return null;
  const e21 = emaSeries(C, 21), e50 = emaSeries(C, 50);
  // During market hours the last bar is today's live candle: compare its volume with the share of a
  // normal day that has traded so far (session 9:15–15:30 IST = 375 minutes)
  const live = (() => {
    const ist = new Date(Date.now() + 19800000);
    const today = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes() - 555;
    return ymd(c[k].date) === today && mins > 0 && mins < 375 ? Math.max(0.08, mins / 375) : 0;
  })();
  const avgV = j => smaAt(V, j - 1, 20) * (j === k && live ? live : 1);
  // an entry: a strong-start candle after a pause (the high was 2+ days ago), or a second/third
  // strong-start day right after one (he adds again: CONFIPET, SKYGOLD, MEESHO)
  const isEntry = (j, depth = 0) => {
    const d = startDay(c, j, cfg, avgV(j));
    if (!d.ok) return null;
    const cx = startContext(c, j, cfg, e21, e50);
    if (!cx) return null;
    const after = depth < 2 && j > 26 && !!isEntry(j - 1, depth + 1);
    if (!(cx.ok && (cx.pauseDays >= 1 || after))) {
      if (!(after && cx.off <= cfg.near && cx.trend)) return null;
    }
    return { d, cx, add: after };
  };
  // earlier strong-start days in the last ~6 months, for the ▲ markers on the chart
  const history = [];
  for (let j = Math.max(25, n - 130); j <= k; j++) {
    if (isEntry(j)) history.push(ymd(c[j].date));
  }
  const base = { mode: "start", close, date: ymd(c[k].date), turn: Math.round(turn * 10) / 10, e21: e21[k], history, live: !!live };

  if (cfg.when === "ready") {
    // The day BEFORE his ▲: a small, quiet candle inside a pause near the high. In his charts the
    // day before the entry is a doji / small red / inside day (DIAMONDPOW, ATHERENERG, GENUSPOWER,
    // SKIPPER, TATATECH, FCL, SUVEN), often sitting on the 21 EMA (DATAPATTNS, MIDHANI).
    const cc = c.concat([{ ...c[k] }]);
    const ctxT = startContext(cc, k + 1, cfg, e21.concat([e21[k]]), e50.concat([e50[k]]));
    if (!ctxT || !ctxT.ok || ctxT.pauseDays < 1) return null;
    let sr = 0; for (let j = k - 20; j < k; j++) sr += H[j] - L[j];
    const avgR = sr / 20, rng = H[k] - L[k];
    const chgT = (C[k] / C[k - 1] - 1) * 100;
    const body = Math.abs(C[k] - c[k].open);
    const inside = H[k] < H[k - 1] && L[k] > L[k - 1];
    const small = rng <= 1.1 * avgR || inside || body <= 0.5 * rng;
    if (!small || chgT < -3.5 || chgT > 3) return null;           // a big move today isn't a "quiet" day
    let h3 = -Infinity, l3 = Infinity;
    for (let j = k - 2; j <= k; j++) { h3 = Math.max(h3, H[j]); l3 = Math.min(l3, L[j]); }
    const tight3 = (h3 - l3) / C[k] * 100, adr = avgR / C[k] * 100;
    const volDry = V[k] / (smaAt(V, k - 1, 20) || 1);
    const e21d = (C[k] / e21[k] - 1) * 100;
    const recent = history.filter(t => t >= ymd(c[Math.max(0, k - 10)].date)).length;   // strong start in the last 2 weeks
    // score 0-100: tighter, quieter, closer to the 21 EMA and to the high, a leader that has done it before
    let score = 0;
    score += Math.max(0, 25 - 25 * Math.max(0, tight3 / Math.max(adr, 0.5) - 1) / 2);   // 3-day range vs ADR
    score += volDry <= 0.7 ? 15 : volDry <= 1 ? 9 : 0;
    score += Math.abs(e21d) <= 3 ? 15 : e21d > 3 && e21d <= 8 ? 8 : 0;
    score += inside ? 10 : body <= 0.35 * rng ? 7 : 3;
    score += Math.max(0, 15 - ctxT.off);
    score += Math.min(10, history.length * 3) + (recent ? 10 : 0);
    score = Math.round(Math.min(100, score));
    const trigger = H[k] * 1.001;
    const openLo = C[k] * 0.99, openHi = C[k] * 1.03;
    const slEst = L[k] * 0.995;                                     // structural: just under today's low (no fixed 2%)
    const risk = (trigger - slEst) / trigger * 100;
    const tags = [`Watch · ${score}`, ...(inside ? ["Inside day"] : body <= 0.35 * rng ? ["Doji / small"] : []), ...(Math.abs(e21d) <= 3 ? ["At 21 EMA"] : []),
      ...(volDry <= 0.7 ? ["Volume dry"] : []), ...(recent ? ["Strong start <2 wks ago"] : history.length ? [`${history.length} past ▲`] : []),
      `3-day range ${tight3.toFixed(1)}%`, `Pause ${ctxT.pauseDays}d, ${ctxT.pbDepth.toFixed(0)}% deep`, `${ctxT.off.toFixed(0)}% off high`];
    return { ...base, ready: true, days: null, score, trigger, sl: slEst, risk: Math.round(risk * 10) / 10, entryDate: null,
      openLo, openHi, todayLow: L[k], atE21: Math.abs(e21d) <= 3, inside, tight3: Math.round(tight3 * 10) / 10, volDry: Math.round(volDry * 100) / 100,
      pauseDays: ctxT.pauseDays, pbDepth: Math.round(ctxT.pbDepth * 10) / 10, off: Math.round(ctxT.off * 10) / 10,
      mom: Math.round(ctxT.mom), dist: Math.round((trigger - C[k]) / trigger * 1000) / 10, tags };
  }

  const look = cfg.when === "today" || cfg.when === "live" ? 0 : (parseInt(cfg.when) || 1) - 1;
  for (let j = k; j >= k - look; j--) {
    const e = isEntry(j);
    if (!e) continue;
    const d = e.d, ctx = e.cx;
    const entry = C[j], sl = L[j];
    const held = close > sl && Math.min(...L.slice(j + 1, k + 1).concat([Infinity])) > sl;
    if (!held) return null;                                         // stopped out since
    const risk = (entry - sl) / entry * 100;
    const ext = (close / entry - 1) * 100;
    const tags = [k - j === 0 ? (live ? "\u25CF Live now" : "Entry today") : `Entry ${k - j}d ago`, ...(e.add ? ["Add-on day"] : []), ...(d.ol <= 0.3 ? ["Open = Low"] : []), ...(d.brk ? ["Above prior high"] : []), ...(ctx.atE21 ? ["Off 21 EMA"] : []), ...(ctx.quiet ? ["Quiet pause"] : []),
      `+${d.chg.toFixed(1)}%`, `Vol ${d.volX.toFixed(1)}×`, `Pause ${ctx.pauseDays}d, ${ctx.pbDepth.toFixed(0)}% deep`, `${ctx.off.toFixed(0)}% off high`];
    return { ...base, ready: false, days: k - j, entryDate: ymd(c[j].date), trigger: entry, sl, risk: Math.round(risk * 10) / 10,
      chg: Math.round(d.chg * 10) / 10, ol: Math.round(d.ol * 10) / 10, gap: Math.round(d.gap * 10) / 10, volX: Math.round(d.volX * 10) / 10,
      openLow: d.ol <= 0.3, brk: d.brk, add: e.add, atE21: ctx.atE21, quiet: ctx.quiet, pauseDays: ctx.pauseDays, pbDepth: Math.round(ctx.pbDepth * 10) / 10,
      off: Math.round(ctx.off * 10) / 10, mom: Math.round(ctx.mom), ext: Math.round(ext * 10) / 10, dist: Math.round(-ext * 10) / 10, tags };
  }
  return null;
}

// Purple ▲ under a candle (Manas-style entry marker)
function drawEntryTri(ctx, x, y, size) {
  ctx.save(); ctx.fillStyle = "rgb(147,51,234)";
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - size, y + size * 1.6); ctx.lineTo(x + size, y + size * 1.6); ctx.closePath(); ctx.fill();
  ctx.restore();
}

/* ───────── Learned scan: measure real example trades, then find stocks that look the same ─────────
 * For each example (symbol, entry date, entry price) the app loads the chart and measures the
 * setup on the day BEFORE the entry: run-up, RS vs Nifty, distance from highs and the 21 EMA,
 * tightness, ADR, volume dry-up, liquidity. The middle 80% of each measurement (10th–90th
 * percentile) becomes a rule. Today's stocks are scored by how many rules they match, and the
 * example they most resemble is shown. */
const MANAS_EXAMPLES = `ICIL,2026-09-30,453.45
JGCHEM,2026-09-29,639.49
CONFIPET,2026-09-23,90.8
ICIL,2026-09-23,460.99
BLUESTONE,2026-09-22,878.41
EMMVEE,2026-09-10,336.23
MIDHANI,2026-09-08,429.30
GAJA,2026-08-31,152.5
TATATECH,2026-08-31,826.89
ICIL,2026-08-28,430
INOXINDIA,2026-08-27,1989.09
GENUSPOWER,2026-08-26,343.11
BLUEJET,2026-08-24,609.41
RATEGAIN,2026-08-21,955
MEESHO,2026-08-20,198.13
SUVEN,2026-08-20,343.24
DATAPATTNS,2026-08-18,4652.87
GENUSPOWER,2026-07-27,320.45
EIEL,2026-07-20,224.41
SKIPPER,2026-07-16,549.97
GENUSPOWER,2026-07-16,323.93
RAIN,2026-07-06,192.66
EXICOM,2026-07-03,176.48
STALLION,2026-07-03,191.15
AGIIL,2026-07-01,371.94
SKYGOLD,2026-06-30,510.59
CONFIPET,2026-06-30,72.42
ATHERENERG,2026-06-29,1023.84
DIACABS,2026-06-25,208.82
CONFIPET,2026-06-24,71.83
GENUSPOWER,2026-06-23,331.58
SERVOTECH,2026-05-29,95.58
ATHERENERG,2026-05-29,983.78
PREMIERENE,2026-05-27,1039.08
PAISALO,2026-05-27,50.53
GREAVESCOT,2026-05-26,177.25
WALCHANNAG,2026-05-26,255.74
OLAELEC,2026-05-25,37.54
JINDALSAW,2026-05-19,222.46
RAYMONDREL,2026-05-18,554.8
ADANIENSOL,2026-05-11,1325.58
JTLIND,2026-06-09,71.31
GOLDIAM,2026-06-09,429.95
EXICOM,2026-06-08,134.35
HINDOILEXP,2026-06-05,170.05
MIDHANI,2026-06-04,435
HSCL,2026-06-01,599.40
AEQUS,2026-06-15,188.72
# adds on strength (also entries)
OLAELEC,2026-05-26,38.35
OLAELEC,2026-05-27,38.46
OLAELEC,2026-06-23,42.90
SCI,2026-06-24,327.49
MEESHO,2026-09-04,213.31
SHIPROCKET,2026-08-31,137.87
RATEGAIN,2026-08-24,999.81
SKIPPER,2026-08-24,565
DATAPATTNS,2026-08-20,4810
SKYGOLD,2026-06-30,519.9
CONFIPET,2026-06-30,72.90`;

// Approximate dates (from his chart screenshots); the app flags any whose price doesn't match
const VCPS_EXAMPLES = `INOXINDIA,2026-09-10,2230
INOXINDIA,2026-10-01,2048
HSCL,2026-08-12,751
AZAD,2026-07-28,2404
PARAS,2026-08-13,1302
AEQUS,2026-08-13,241
EXICOM,2026-08-03,161.7
FCL,2026-08-07,42
APOLLO,2026-09-26,395
SOUTHBANK,2025-11-18,39.2
TEMPSENS,2026-09-26,531.4`;

const LFEAT = {
  mom:      { label: "3-month run-up", unit: "%" },
  rs:       { label: "RS vs Nifty (3M)", unit: " pts" },
  off52:    { label: "Below 52-week high", unit: "%" },
  aboveE21: { label: "Above 21 EMA", unit: "%" },
  e21slope: { label: "21 EMA slope (5 days)", unit: "%" },
  tight5:   { label: "Last 5 days range", unit: "%" },
  tight10:  { label: "Last 10 days range", unit: "%" },
  adr:      { label: "ADR (20 days)", unit: "%" },
  volDay:   { label: "Volume vs 50-day avg (day before)", unit: "\u00D7" },
  vol10:    { label: "10-day / 50-day volume", unit: "\u00D7" },
  turn:     { label: "20-day turnover", unit: " Cr", minOnly: true },
};
const ENTRY_FEAT = {
  vsPrevHigh: { label: "Entry vs previous day high", unit: "%" },
  vsHigh10:   { label: "Entry vs 10-day high", unit: "%" },
  gap:        { label: "Opening gap on entry day", unit: "%" },
  rvol:       { label: "Entry-day volume vs 50-day avg", unit: "\u00D7" },
};

// Setup measurements at bar k (the day before an entry, or today when scanning)
function setupFeatures(c, k, niftyMap) {
  if (k < 70) return null;
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low), V = c.map(x => x.volume);
  const e21 = emaSeries(C.slice(0, k + 1), 21);
  let turn = 0; for (let j = k - 19; j <= k; j++) turn += C[j] * V[j]; turn = turn / 20 / 1e7;
  let adr = 0; for (let j = k - 19; j <= k; j++) adr += (H[j] / L[j] - 1) * 100; adr /= 20;
  const rangeOf = m => { let h = -Infinity, l = Infinity; for (let j = k - m + 1; j <= k; j++) { h = Math.max(h, H[j]); l = Math.min(l, L[j]); } return (h - l) / C[k] * 100; };
  let mom = 0, minL = Infinity;
  for (let j = Math.max(0, k - 62); j <= k; j++) { minL = Math.min(minL, L[j]); mom = Math.max(mom, (H[j] / minL - 1) * 100); }
  let hi52 = -Infinity; for (let j = Math.max(0, k - 251); j <= k; j++) hi52 = Math.max(hi52, H[j]);
  const v50 = smaAt(V, k, 50), v10 = smaAt(V, k, 10);
  let rs = null;
  if (niftyMap && niftyMap.size && k >= 63) {
    const n0 = niftyMap.get(ymd(c[k - 63].date)), n1 = niftyMap.get(ymd(c[k].date));
    if (n0 && n1) rs = ((C[k] / C[k - 63]) - (n1 / n0)) * 100;
  }
  return {
    mom, rs, off52: (1 - C[k] / hi52) * 100, aboveE21: (C[k] / e21[k] - 1) * 100,
    e21slope: (e21[k] / e21[k - 5] - 1) * 100, tight5: rangeOf(5), tight10: rangeOf(10), adr,
    volDay: v50 > 0 ? V[k] / v50 : 1, vol10: v50 > 0 ? v10 / v50 : 1, turn,
    ib: H[k] < H[k - 1] && L[k] > L[k - 1],
  };
}

function pctile(sorted, p) {
  if (!sorted.length) return NaN;
  const i = (sorted.length - 1) * p, a = Math.floor(i), b = Math.ceil(i);
  return sorted[a] + (sorted[b] - sorted[a]) * (i - a);
}

let learned = null;
try { learned = JSON.parse(localStorage.getItem("gc:learned") || "null"); } catch {}

function parseExamples(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#")).map(l => {
    const [sym, date, entry] = l.split(/[,\s]+/);
    return { symbol: normSym(sym), date: (date || "").trim(), entry: parseFloat(entry) || null };
  }).filter(e => e.symbol && /^\d{4}-\d{2}-\d{2}$/.test(e.date));
}
function normSym(s) { return String(s || "").trim().toUpperCase().replace(/^#/, "").replace(/^NSE:/, "").replace(/\.NS$/, ""); }

async function learnFromExamples() {
  const ex = parseExamples($("lExamples").value);
  if (ex.length < 5) { alert("Add at least 5 examples (one per line: SYMBOL,YYYY-MM-DD,entry price)."); return; }
  try { localStorage.setItem("gc:learnText", $("lExamples").value); } catch {}
  $("lLearn").disabled = true;
  $("lStatus").textContent = "Loading Nifty\u2026";
  const nifty = await fetchNiftyMap();
  const measured = [], skipped = [], mismatched = [];
  const cache = {};
  let done = 0;
  for (const e of ex) {
    $("lStatus").textContent = `Measuring ${++done} / ${ex.length}: ${e.symbol} on ${fmtD(e.date)}\u2026`;
    if (!cache[e.symbol]) cache[e.symbol] = await fetchDaily2y(e.symbol);
    const c = cache[e.symbol];
    const d = c.findIndex(x => ymd(x.date) >= e.date);
    if (!c.length) { skipped.push(`${e.symbol} (no data)`); continue; }
    if (d < 71) { skipped.push(`${e.symbol} ${e.date} (date not in data)`); continue; }
    const f = setupFeatures(c, d - 1, nifty);
    if (!f) { skipped.push(`${e.symbol} (too little history)`); continue; }
    const k = d - 1, H = c.map(x => x.high), V = c.map(x => x.volume);
    // the posted entry price must sit inside that day's range, otherwise the date / symbol is off
    const priceOk = e.entry && e.entry >= c[d].low * 0.97 && e.entry <= c[d].high * 1.03;
    if (e.entry && !priceOk) mismatched.push(`${e.symbol} ${fmtD(e.date)}`);
    let h10 = -Infinity; for (let j = k - 9; j <= k; j++) h10 = Math.max(h10, H[j]);
    const v50 = smaAt(V, k, 50);
    const ent = {
      vsPrevHigh: priceOk ? (e.entry / H[k] - 1) * 100 : NaN, vsHigh10: priceOk ? (e.entry / h10 - 1) * 100 : NaN,
      gap: (c[d].open / c[k].close - 1) * 100, rvol: v50 > 0 ? V[d] / v50 : 1,
    };
    measured.push({ ...e, f, ent });
  }
  if (measured.length < 5) {
    $("lStatus").textContent = `Only ${measured.length} examples could be measured. ${skipped.join(", ")}`;
    $("lLearn").disabled = false;
    return;
  }
  const rules = {}, entryProf = {};
  for (const key of Object.keys(LFEAT)) {
    const vals = measured.map(m => m.f[key]).filter(v => v !== null && isFinite(v)).sort((a, b) => a - b);
    if (vals.length < 5) continue;
    rules[key] = { lo: pctile(vals, 0.1), hi: pctile(vals, 0.9), med: pctile(vals, 0.5), n: vals.length };
  }
  for (const key of Object.keys(ENTRY_FEAT)) {
    const vals = measured.map(m => m.ent[key]).filter(v => isFinite(v)).sort((a, b) => a - b);
    if (vals.length >= 5) entryProf[key] = { lo: pctile(vals, 0.1), hi: pctile(vals, 0.9), med: pctile(vals, 0.5), n: vals.length };
  }
  const ibShare = measured.filter(m => m.f.ib).length / measured.length;
  learned = { at: Date.now(), n: measured.length, total: ex.length, skipped, mismatched, rules, entryProf, ibShare,
    examples: measured.map(m => ({ symbol: m.symbol, date: m.date, f: m.f })) };
  try { localStorage.setItem("gc:learned", JSON.stringify(learned)); } catch {}
  $("lLearn").disabled = false;
  renderLearned();
  vcpUniverseLabels();
}

function fmtF(v, unit) { return `${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}${unit}`; }
function renderLearned() {
  const box = $("lProfile");
  box.innerHTML = "";
  if (!learned) { $("lStatus").textContent = "Not learned yet. Tap \u201CLearn from these trades\u201D."; return; }
  $("lStatus").textContent = `Learned from ${learned.n} of ${learned.total} trades (${new Date(learned.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })})${learned.skipped.length ? `. Skipped: ${learned.skipped.join(", ")}` : ""}${learned.mismatched && learned.mismatched.length ? `. Entry price didn\u2019t match the chart (entry-day stats ignored): ${learned.mismatched.join(", ")}` : ""}.`;
  const tbl = document.createElement("table");
  tbl.className = "ltable";
  tbl.innerHTML = "<thead><tr><th>Day before entry</th><th>Typical</th><th>Range (middle 80%)</th></tr></thead><tbody></tbody>";
  const tb = tbl.querySelector("tbody");
  const addRow = (lab, med, lo, hi, unit, minOnly) => {
    const tr = document.createElement("tr");
    tr.innerHTML = "<td></td><td></td><td></td>";
    tr.children[0].textContent = lab;
    tr.children[1].textContent = fmtF(med, unit);
    tr.children[2].textContent = minOnly ? `\u2265 ${fmtF(lo, unit)}` : `${fmtF(lo, unit)} to ${fmtF(hi, unit)}`;
    tb.appendChild(tr);
  };
  for (const [k, r] of Object.entries(learned.rules)) addRow(LFEAT[k].label, r.med, r.lo, r.hi, LFEAT[k].unit, LFEAT[k].minOnly);
  const tr = document.createElement("tr"); tr.className = "lsep"; tr.innerHTML = "<td colspan=3>On the entry day</td>"; tb.appendChild(tr);
  for (const [k, r] of Object.entries(learned.entryProf)) addRow(ENTRY_FEAT[k].label, r.med, r.lo, r.hi, ENTRY_FEAT[k].unit);
  const tr2 = document.createElement("tr"); tr2.innerHTML = `<td>Inside bar the day before</td><td>${Math.round(learned.ibShare * 100)}% of trades</td><td></td>`; tb.appendChild(tr2);
  box.appendChild(tbl);
}

function analyseLearned(c, niftyMap, cfg) {
  if (!learned) return null;
  const k = c.length - 1;
  const f = setupFeatures(c, k, niftyMap);
  if (!f) return null;
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low);
  if (C[k] < cfg.minPrice) return null;
  const keys = Object.keys(learned.rules);
  let pass = 0, total = 0;
  const misses = [];
  for (const key of keys) {
    const r = learned.rules[key], v = f[key];
    if (v === null || !isFinite(v)) continue;
    const w = (r.hi - r.lo) * cfg.widen / 100;
    total++;
    const ok = LFEAT[key].minOnly ? v >= r.lo - w : v >= r.lo - w && v <= r.hi + w;
    if (ok) pass++; else misses.push(LFEAT[key].label);
  }
  if (!total) return null;
  const sim = Math.round(pass / total * 100);
  if (sim < cfg.minSim) return null;
  // nearest example (scaled distance over the learned ranges)
  let best = null, bestD = Infinity;
  for (const ex of learned.examples) {
    let d = 0, m = 0;
    for (const key of keys) {
      const r = learned.rules[key], a = f[key], b = ex.f[key];
      if (a === null || b === null || !isFinite(a) || !isFinite(b)) continue;
      const span = Math.max(1e-6, r.hi - r.lo);
      d += ((a - b) / span) ** 2; m++;
    }
    if (m && d / m < bestD) { bestD = d / m; best = ex; }
  }
  // trigger like his entries: the typical distance above the previous day's high
  const lift = Math.min(3, Math.max(0, learned.entryProf.vsPrevHigh ? learned.entryProf.vsPrevHigh.med : 0.2));
  const trigger = H[k] * (1 + lift / 100);
  const slLod = trigger * 0.98;
  return {
    mode: "learned", close: C[k], date: ymd(c[k].date), sim, misses, like: best ? `${best.symbol} ${fmtD(best.date)}` : null,
    trigger, sl: slLod, risk: 2, todayLow: L[k], f, ib: f.ib,
    dist: Math.round((trigger - C[k]) / trigger * 1000) / 10,
  };
}

/* ───────── Chart style ───────── */
function setChartStyle(v) {
  try { localStorage.setItem("gc:chartStyle", v); } catch {}
  document.querySelectorAll("[data-style]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.style === v)));
  if ($("cwStyle")) $("cwStyle").value = v;
  if (v === "ms") loadFundamentals();
  if (!$("chartWin").hidden) showChartAt(cwIndex);
}
document.querySelectorAll("[data-style]").forEach(b => (b.onclick = () => setChartStyle(b.dataset.style)));
$("cwStyle").onchange = () => setChartStyle($("cwStyle").value);
setChartStyle(chartStyle());

/* ───────── Purple dot settings ───────── */
["pdOn", "pdDay", "pdWeek", "pdRvol", "pdMinVol"].forEach(id => {
  $(id).addEventListener("change", () => { saveSettings(); $("pdOpts").hidden = !$("pdOn").checked; });
});
$("pdOpts").hidden = !$("pdOn").checked;

/* ───────── By first letter ───────── */
(function buildLetterGrid() {
  const counts = {};
  NSE_SYMBOLS.forEach(([s]) => { const k = letterKey(s); counts[k] = (counts[k] || 0) + 1; });
  const keys = ["#"].concat("ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")).filter(k => counts[k]);
  for (const k of keys) {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.k = k; b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", `${k === "#" ? "Numbers" : k}, ${counts[k]} stocks`);
    b.innerHTML = `${k === "#" ? "0–9" : k}<small>${counts[k]}</small>`;
    b.onclick = () => {
      state.letters.has(k) ? state.letters.delete(k) : state.letters.add(k);
      b.setAttribute("aria-pressed", state.letters.has(k));
      refresh(); saveSettings();
    };
    $("letterGrid").appendChild(b);
  }
})();
function syncLetterButtons() {
  $("letterGrid").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", state.letters.has(b.dataset.k)));
}
$("lAll").onclick = () => { $("letterGrid").querySelectorAll("button").forEach(b => state.letters.add(b.dataset.k)); syncLetterButtons(); refresh(); saveSettings(); };
$("lNone").onclick = () => { state.letters.clear(); syncLetterButtons(); refresh(); saveSettings(); };
$("tabCsv").onclick = () => { state.mode = "csv"; refresh(); saveSettings(); };
$("tabLetters").onclick = () => { state.mode = "letters"; refresh(); saveSettings(); };

$("csvFile").onchange = async () => {
  const f = $("csvFile").files[0];
  if (!f) return;
  const text = await f.text();
  $("csvFile").value = "";
  try { localStorage.setItem("gc:csv", JSON.stringify({ name: f.name, text })); } catch {}
  state.mode = "csv";
  loadCSV(f.name, text);
  saveSettings();
};

/* Remember filter + split settings so a reload restores everything */
function saveSettings() {
  try {
    localStorage.setItem("gc:settings", JSON.stringify({
      useFilter: $("useFilter").checked, from: $("fromDate").value, to: $("toDate").value,
      split: document.querySelector('input[name="split"]:checked').value, splitN: $("splitN").value,
      mode: state.mode, letters: [...state.letters], dBars: $("dBars").value, wBars: $("wBars").value,
      pd: { on: $("pdOn").checked, d: $("pdDay").value, w: $("pdWeek").value, r: $("pdRvol").value, v: $("pdMinVol").value },
    }));
  } catch {}
}
function restore() {
  try {
    const c = JSON.parse(localStorage.getItem("gc:csv") || "null");
    if (c) loadCSV(c.name, c.text);
    const st = JSON.parse(localStorage.getItem("gc:settings") || "null");
    if (st) {
      state.mode = st.mode === "letters" ? "letters" : "csv";
      state.letters = new Set(st.letters || []);
      syncLetterButtons();
      document.querySelector(`input[name="split"][value="${st.split === "split" ? "split" : "single"}"]`).checked = true;
      if (st.splitN) $("splitN").value = st.splitN;
      if (st.dBars) $("dBars").value = st.dBars;
      if (st.wBars) $("wBars").value = st.wBars;
      if (st.pd) { $("pdOn").checked = !!st.pd.on; if (st.pd.d) $("pdDay").value = st.pd.d; if (st.pd.w) $("pdWeek").value = st.pd.w; if (st.pd.r) $("pdRvol").value = st.pd.r; if (st.pd.v) $("pdMinVol").value = st.pd.v; }
      barHints();
    }
    if (c && st) {
      $("useFilter").checked = !!st.useFilter;
      $("dateRow").hidden = !st.useFilter;
      if (st.from) $("fromDate").value = st.from;
      if (st.to) $("toDate").value = st.to;
      document.querySelector(`input[name="split"][value="${st.split === "split" ? "split" : "single"}"]`).checked = true;
      if (st.splitN) $("splitN").value = st.splitN;
      refresh();
    }
  } catch {}
}
document.querySelectorAll('input[name="split"]').forEach(r => (r.onchange = saveSettings));
$("splitN").onchange = saveSettings;
$("useFilter").onchange = () => { $("dateRow").hidden = !$("useFilter").checked; refresh(); saveSettings(); };
$("fromDate").onchange = $("toDate").onchange = () => { refresh(); saveSettings(); };

/* ───────── Data (port of fetchCandles) ───────── */
/* Chart length chosen in Step 3 (candles shown) */
function clampInt(v, lo, hi, def) { const n = parseInt(v, 10); return isNaN(n) ? def : Math.min(hi, Math.max(lo, n)); }
function dailyBars() { return clampInt($("dBars").value, 20, 750, 120); }
function weeklyBars() { return clampInt($("wBars").value, 20, 520, 120); }

/* Yahoo range big enough for the candles shown + 20 extra so SMA 20 starts at the left edge */
function rangeFor(interval, bars) {
  const need = bars + 20;
  if (interval === "W") {
    const years = need / 52;
    return years <= 1 ? "1y" : years <= 2 ? "2y" : years <= 5 ? "5y" : years <= 10 ? "10y" : "max";
  }
  const cal = need * 1.5;                       // trading days → calendar days
  return cal <= 90 ? "3mo" : cal <= 180 ? "6mo" : cal <= 365 ? "1y" : cal <= 730 ? "2y" : "5y";
}

/* One fetcher for all data: retries with back-off, because Yahoo briefly limits the
 * Worker after many requests (e.g. right after a big scan). Remembers the last error. */
const lastFetchError = {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* The price worker is private: every request carries your access key (kept only on this device). */
const KEY_STORE = "gc:apiKey";
const getApiKey = () => { try { return localStorage.getItem(KEY_STORE) || ""; } catch { return ""; } };
let keyAsk = null, keyRefused = false;
function askApiKey(wrong) {
  if (keyRefused) return Promise.resolve("");
  if (!keyAsk) keyAsk = new Promise(res => setTimeout(() => {
    const k = (window.prompt(wrong ? "That access key was not accepted. Enter your Ganesh Charts access key:" : "Ganesh Charts is private. Enter your access key to load charts:", "") || "").trim();
    if (k) { try { localStorage.setItem(KEY_STORE, k); } catch {} } else keyRefused = true;
    keyAsk = null; res(k);
  }, 0));
  return keyAsk;
}
async function fetchOHLC(symbol, range, interval, tries = 3) {
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      const key = getApiKey();
      const res = await fetch(`${OHLC_API_BASE}?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=${interval}${key ? `&key=${encodeURIComponent(key)}` : ""}`, { cache: "no-store", signal: ctrl.signal });
      clearTimeout(t);
      const j = await res.json().catch(() => ({}));
      if (res.status === 401) {                        // locked: ask once for the key, then retry
        if (typeof window !== "undefined" && window.prompt && !keyRefused) {
          const k = await askApiKey(!!key);
          if (k) { attempt--; continue; }
        }
        lastFetchError[symbol] = "Private: access key needed";
        break;
      }
      if (res.ok && Array.isArray(j.candles) && j.candles.length) {
        delete lastFetchError[symbol];
        return j.candles
          .filter(c => c && c.close > 0 && c.high > 0 && c.low > 0)
          .map(c => {
            const d = new Date((c.time + 19800) * 1000);
            return { date: new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()), open: c.open || c.close, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 };
          });
      }
      lastFetchError[symbol] = (j && j.error) || `HTTP ${res.status}`;
      // "no data" for a real symbol isn't worth retrying; throttling / server errors are
      if (res.status === 404 || /not found|no data/i.test(lastFetchError[symbol]) && res.status < 500) break;
    } catch (e) {
      lastFetchError[symbol] = e.name === "AbortError" ? "timeout" : "network error";
    }
    if (attempt < tries - 1) await sleep(1200 * (attempt + 1) + Math.random() * 600);
  }
  return [];
}
function changeApiKey() {
  const cur = getApiKey();
  const k = window.prompt(cur ? "Change the access key (leave empty to remove it from this device):" : "Enter your Ganesh Charts access key:", cur);
  if (k === null) return;
  try { if (k.trim()) localStorage.setItem(KEY_STORE, k.trim()); else localStorage.removeItem(KEY_STORE); } catch {}
  keyRefused = false;
  alert(k.trim() ? "Access key saved on this device." : "Access key removed from this device.");
}

async function fetchCandles(symbol, interval) {
  const range = rangeFor(interval, interval === "W" ? weeklyBars() : dailyBars());
  const c = await fetchOHLC(symbol, range, interval === "W" ? "1wk" : "1d");
  return interval === "W" ? mergeWeeks(c) : c;
}
// Yahoo sometimes returns the current week twice (a weekly bar plus today's bar): merge bars
// that fall in the same Monday-to-Sunday week so the last weekly bar and its change are right
function mergeWeeks(c) {
  const wk = d => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); };
  const out = [];
  for (const b of c) {
    const prev = out[out.length - 1];
    if (prev && wk(prev.date) === wk(b.date)) {
      prev.high = Math.max(prev.high, b.high); prev.low = Math.min(prev.low, b.low);
      prev.close = b.close;
      prev.volume = Math.max(prev.volume, b.volume);
    } else out.push({ ...b });
  }
  return out;
}

function sma(candles, period) {
  const out = {};
  for (let i = period - 1; i < candles.length; i++) {
    let s = 0;
    for (let k = i - period + 1; k <= i; k++) s += candles[k].close;
    out[i] = s / period;
  }
  return out;
}

/* ───────── Chart (port of drawCandlestickChart) ───────── */
const FONT = "-apple-system, Helvetica, Arial, sans-serif";
const GREEN = "rgb(18,166,71)", RED = "rgb(230,46,46)";
const BLUE_SMA = "rgba(26,102,230,0.9)", ORANGE_SMA = "rgba(242,128,13,0.9)";
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function watermark(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(-Math.PI / 6);
  ctx.font = `bold ${size}px ${FONT}`; ctx.fillStyle = color;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("GANESH CHARTS", 0, 0);
  ctx.restore();
}

/* Purple dots on every chart: bullish candle with a big % move on unusually heavy volume */
function pdSettings() {
  const on = !!($("pdOn") && $("pdOn").checked);
  return {
    on,
    dMove: Math.max(0, parseFloat($("pdDay") && $("pdDay").value) || 5),
    wMove: Math.max(0, parseFloat($("pdWeek") && $("pdWeek").value) || 10),
    rvol: Math.max(1, parseFloat($("pdRvol") && $("pdRvol").value) || 2),
    minVol: Math.max(0, parseFloat($("pdMinVol") && $("pdMinVol").value) || 0) * 1e5,
  };
}
function purpleDotIdx(candles, from, interval, cfg) {
  const out = [];
  const move = interval === "W" ? cfg.wMove : cfg.dMove;
  const minVol = interval === "W" ? cfg.minVol * 5 : cfg.minVol;      // a week ≈ 5 sessions
  const look = interval === "W" ? 20 : 50;                              // average volume window
  let sum = 0, cnt = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i >= from && i > 0 && cnt >= Math.min(look, 10)) {
      const avg = sum / cnt;
      const prev = candles[i - 1].close;
      if (c.close > (c.open || prev) && prev > 0 && (c.close / prev - 1) * 100 >= move && avg > 0 && c.volume >= avg * cfg.rvol && c.volume >= minVol) out.push(i);
    }
    sum += c.volume; cnt++;
    if (cnt > look) { sum -= candles[i - look].volume; cnt--; }
  }
  return out;
}

/* ───────── MarketSmith-style chart (alternative template) ─────────
 * OHLC bars (blue = close up, magenta = close down), log price scale, SMA 10 (green) / SMA 20 (orange), 21 EMA (pink) / 50 SMA
 * (yellow) / 200 SMA (purple) on daily — 10 / 40 week on weekly, volume bars (blue up, grey down,
 * white dot on heavy up-volume days), volume stats (Avg ₹Vol, RVol, U/D Vol) and a quarterly
 * results table (PAT, Sales, YoY / QoQ, OPM%) from the weekly fundamentals file. */
function chartStyle() { try { return localStorage.getItem("gc:chartStyle") || "classic"; } catch { return "classic"; } }
function drawAnyChart(canvas, symbol, interval, candles, bars, mark) {
  return chartStyle() === "ms" ? drawMSChart(canvas, symbol, interval, candles, bars, mark) : drawChart(canvas, symbol, interval, candles, bars, mark);
}

function fmtCr(v) {
  if (v === null || v === undefined || !isFinite(v)) return "\u2013";
  const a = Math.abs(v);
  return a >= 1000 ? Math.round(v).toLocaleString("en-IN") : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}
function fmtVolMS(v) { return v >= 1e7 ? (v / 1e6).toFixed(0) + "M" : v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? (v / 1e3).toFixed(1) + "K" : String(Math.round(v)); }

function drawMSChart(canvas, symbol, interval, candles, bars, mark) {
  const ctx = canvas.getContext("2d");
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  const BLUE = "#2B5BFF", MAG = "#F21FCF", GREY = "#5F6368";
  const L = 8, R = CW - 62, T = 30, PB = 330, VT = 338, VB = 424, DB = 440;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, CW, CH);
  const start = Math.max(0, candles.length - bars);
  const dc = candles.slice(start);
  const f = (typeof FUND !== "undefined" && FUND && FUND.data) ? FUND.data[symbol] : null;
  if (!dc.length) {
    ctx.font = `bold 16px ${FONT}`; ctx.fillStyle = "gray"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(`No data for ${symbol}`, CW / 2, CH / 2);
    return false;
  }
  const C = candles.map(x => x.close), n = dc.length;
  const S10 = [sma(candles, 10), "#0E9F6E"], S20 = [sma(candles, 20), "#F2800D"];
  const ma = interval === "W"
    ? [S10, S20, [emaSeries(C, 10), "#F472D0"], [sma(candles, 40), "#5B4CF0"]]
    : [S10, S20, [emaSeries(C, 21), "#F472D0"], [sma(candles, 50), "#F5B800"], [sma(candles, 200), "#5B4CF0"]];
  const maVal = (arr, i) => Array.isArray(arr) ? arr[i] : arr[i];
  // log price scale incl. visible MA values
  let hi = -Infinity, lo = Infinity;
  dc.forEach((x, i) => { hi = Math.max(hi, x.high); lo = Math.min(lo, x.low); });
  for (const [arr] of ma) for (let i = start; i < candles.length; i++) { const v = maVal(arr, i); if (v && isFinite(v)) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }
  if (mark && mark.lines) for (const l of mark.lines) if (l.price > 0 && l.price < hi * 1.15 && l.price > lo * 0.85) { hi = Math.max(hi, l.price); lo = Math.min(lo, l.price); }
  hi *= 1.04; lo *= 0.96;
  const lh = Math.log(hi), ll = Math.log(lo);
  const Y = p => T + (lh - Math.log(p)) / (lh - ll) * (PB - T);
  const sp = (R - L) / (n + 3), X = i => L + sp * (i + 0.5);
  const tick = Math.max(1.2, Math.min(4, sp * 0.38));

  // grid + right price axis (nice log ticks)
  ctx.font = `10px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  const steps = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10];
  const ticks = [];
  for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)); e++)
    for (const st of steps) { const v = st * Math.pow(10, e); if (v >= lo && v <= hi) ticks.push(v); }
  const minGap = 16; let lastY = Infinity;
  for (const v of ticks.sort((a, b) => b - a)) {
    const y = Y(v);
    if (Math.abs(y - lastY) < minGap) continue;
    lastY = y;
    ctx.strokeStyle = "#F1F3F6"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
    ctx.fillStyle = "#333"; ctx.fillText(v >= 1000 ? v.toLocaleString("en-IN") : v >= 100 ? v.toFixed(1) : v.toFixed(2), R + 6, y);
  }

  // moving averages
  for (const [arr, col] of ma) {
    ctx.strokeStyle = col; ctx.lineWidth = 1.1; ctx.beginPath();
    let on = false;
    for (let i = 0; i < n; i++) {
      const v = maVal(arr, start + i);
      if (!v || !isFinite(v)) continue;
      on ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)); on = true;
    }
    ctx.stroke();
  }

  // OHLC bars (colour by close vs previous close)
  ctx.lineWidth = Math.max(1.3, Math.min(2.6, sp * 0.22));
  for (let i = 0; i < n; i++) {
    const x = dc[i], prev = start + i > 0 ? candles[start + i - 1].close : x.open;
    ctx.strokeStyle = x.close >= prev ? BLUE : MAG;
    const cx = X(i);
    ctx.beginPath();
    ctx.moveTo(cx, Y(x.high)); ctx.lineTo(cx, Y(x.low));
    ctx.moveTo(cx - tick, Y(x.open)); ctx.lineTo(cx, Y(x.open));
    ctx.moveTo(cx, Y(x.close)); ctx.lineTo(cx + tick, Y(x.close));
    ctx.stroke();
  }
  if (mark && Array.isArray(mark.triDates) && interval !== "W") {
    for (const t of mark.triDates) {
      const di = dc.findIndex(x => ymd(x.date) === t);
      if (di >= 0) drawEntryTri(ctx, X(di), Math.min(Y(dc[di].low) + 4, PB - 8), t === mark.triMain ? 5 : 3.5);
    }
  }
  if (mark && (mark.zones || mark.labels) && interval !== "W") drawSmcMarks(ctx, mark, dc, X, Y, R, T, PB);

  // level lines from scans / watchlists: dashed line across the chart; the value goes on the
  // price axis and the name in the legend row, so nothing is written over the bars
  const levels = [];
  if (mark && mark.lines) for (const l of mark.lines) if (l.price > lo && l.price < hi) levels.push({ price: l.price, label: l.label, color: l.color });
  if (mark && mark.price && mark.price > lo && mark.price < hi) levels.push({ price: mark.price, label: mark.label || "Added", color: "rgb(124,58,237)" });
  for (const l of levels) {
    const y = Y(l.price);
    ctx.save(); ctx.strokeStyle = l.color; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke(); ctx.restore();
  }

  // last price box + MA value boxes on the axis
  const last = dc[n - 1];
  // axis value boxes (MAs + last price), nudged apart so they never overlap
  const boxes = [];
  for (const [arr, col] of ma) { const v = maVal(arr, candles.length - 1); if (v && isFinite(v) && v > lo && v < hi) boxes.push({ v, y: Y(v), bg: col, fg: col === "#F5B800" ? "#000" : "#fff" }); }
  for (const l of levels) boxes.push({ v: l.price, y: Y(l.price), bg: "#fff", fg: l.color, border: l.color });
  boxes.push({ v: last.close, y: Y(last.close), bg: "#000", fg: "#fff", main: true });
  boxes.sort((a, b) => a.y - b.y);
  for (let i = 1; i < boxes.length; i++) if (boxes[i].y - boxes[i - 1].y < 15) boxes[i].y = boxes[i - 1].y + 15;
  for (const b of boxes.filter(b => !b.main).concat(boxes.filter(b => b.main))) {
    ctx.fillStyle = b.bg; ctx.fillRect(R + 1, b.y - 7, CW - R - 2, 14);
    if (b.border) { ctx.strokeStyle = b.border; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.strokeRect(R + 1.5, b.y - 6.5, CW - R - 3, 13); }
    ctx.fillStyle = b.fg; ctx.font = `bold 10px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(b.v >= 1000 ? b.v.toFixed(1) : b.v.toFixed(2), R + 5, b.y);
  }

  // title line
  const prevC = n > 1 ? dc[n - 2].close : last.open, chg = last.close - prevC;
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.font = `bold 12px ${FONT}`; ctx.fillStyle = "#111";
  const name = (f && f.name && !/\.NS$/.test(f.name) ? f.name : symbol);
  const head = `${name} \u00B7 ${interval === "W" ? "1W" : "1D"} \u00B7 NSE`;
  ctx.fillText(head, L, 12);
  let x0 = L + ctx.measureText(head).width + 10;
  ctx.font = `11px ${FONT}`;
  const ohlc = [["O", last.open], ["H", last.high], ["L", last.low], ["C", last.close]];
  for (const [k, v] of ohlc) { ctx.fillStyle = "#555"; ctx.fillText(k, x0, 12); x0 += 8; ctx.fillStyle = chg >= 0 ? BLUE : MAG; const t = v.toFixed(2); ctx.fillText(t, x0, 12); x0 += ctx.measureText(t).width + 6; }
  ctx.fillStyle = chg >= 0 ? BLUE : MAG;
  ctx.fillText(`${chg >= 0 ? "+" : ""}${chg.toFixed(2)} (${chg >= 0 ? "+" : ""}${(chg / prevC * 100).toFixed(2)}%)`, x0, 12);
  // MA legend line
  ctx.font = `9px ${FONT}`; let lx = L;
  const maNames = interval === "W" ? ["SMA 10", "SMA 20", "10W", "40W"] : ["SMA 10", "SMA 20", "21 EMA", "50 SMA", "200 SMA"];
  ma.forEach(([, col], i) => { ctx.fillStyle = col; ctx.fillRect(lx, 23, 12, 2); ctx.fillStyle = "#666"; ctx.fillText(maNames[i], lx + 15, 24); lx += 15 + ctx.measureText(maNames[i]).width + 10; });
  for (const l of levels) {
    ctx.save(); ctx.strokeStyle = l.color; ctx.setLineDash([3, 2]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(lx, 24); ctx.lineTo(lx + 12, 24); ctx.stroke(); ctx.restore();
    const t = `${l.label} ${l.price.toFixed(2)}`;
    ctx.fillStyle = l.color; ctx.font = `bold 9px ${FONT}`; ctx.fillText(t, lx + 15, 24);
    lx += 15 + ctx.measureText(t).width + 10; ctx.font = `9px ${FONT}`;
  }

  // volume panel
  const V = candles.map(x => x.volume);
  const vis = dc.map(x => x.volume), vmax = Math.max(...vis) || 1;
  const avg50 = i => { let s = 0, c = 0; for (let j = Math.max(0, i - 50); j < i; j++) { s += V[j]; c++; } return c ? s / c : 0; };
  for (let i = 0; i < n; i++) {
    const gi = start + i, x = dc[i], prev = gi > 0 ? candles[gi - 1].close : x.open;
    const up = x.close >= prev, h = (x.volume / vmax) * (VB - VT - 4);
    const heavy = up && x.volume >= 2 * avg50(gi);
    ctx.fillStyle = up ? (heavy ? "#4DA3FF" : "#3D6CF0") : (x.close < prev ? "#9AA0A6" : GREY);
    if (!up) ctx.fillStyle = "#6E7378";
    ctx.fillRect(X(i) - Math.max(1, sp * 0.35), VB - h, Math.max(1.5, sp * 0.7), h);
    if (heavy && h > 10) { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(X(i), VB - h + 6, Math.max(1.6, Math.min(3, sp * 0.3)), 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.fillStyle = "#444"; ctx.font = `9px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(fmtVolMS(vmax), R + 6, VT + 6);
  ctx.fillText(fmtVolMS(last.volume), R + 6, VB - 6);
  // volume stats box (as on MarketSmith charts)
  const k = candles.length - 1;
  let tv = 0, tc = 0, up = 0, dn = 0;
  for (let j = Math.max(1, k - 49); j <= k; j++) {
    tv += candles[j].close * candles[j].volume; tc++;
    if (candles[j].close > candles[j - 1].close) up += candles[j].volume; else if (candles[j].close < candles[j - 1].close) dn += candles[j].volume;
  }
  const a50 = avg50(k);
  const stats = [`Avg\u20B9Vol: ${fmtCr(tv / tc / 1e7)} Cr`, `RVol: ${a50 ? Math.round(last.volume / a50 * 100) : 0} %`, `U/D Vol: ${dn ? (up / dn).toFixed(1) : "\u2013"}`];
  let sx = L + 2;
  ctx.font = `9px ${FONT}`;
  for (const t of stats) {
    const w = ctx.measureText(t).width + 10;
    ctx.fillStyle = "#E8F5E9"; ctx.fillRect(sx, VT - 2, w, 13);
    ctx.fillStyle = "#1B5E20"; ctx.fillText(t, sx + 5, VT + 4.5);
    sx += w + 4;
  }
  // separator + date axis
  ctx.strokeStyle = "#DADCE0"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(L, PB + 4); ctx.lineTo(R, PB + 4); ctx.moveTo(R, T - 4); ctx.lineTo(R, VB); ctx.stroke();
  ctx.fillStyle = "#555"; ctx.font = `9px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "top";
  let lastLbl = -100;
  for (let i = 1; i < n; i++) {
    const a = dc[i].date, b = dc[i - 1].date;
    const newPeriod = interval === "W" ? a.getMonth() !== b.getMonth() && (a.getMonth() % 3 === 0) : a.getMonth() !== b.getMonth();
    if (!newPeriod || X(i) - lastLbl < 34) continue;
    lastLbl = X(i);
    const lbl = a.getMonth() === 0 ? String(a.getFullYear()) : MON[a.getMonth()];
    ctx.fillText(lbl, X(i), VB + 4);
  }

  // quarterly results table (bottom-right of the price panel)
  const qt = f && Array.isArray(f.qTable) ? f.qTable.slice(-5).reverse() : null;
  if (qt && qt.length) {
    const cols = [["FQ", 34], ["PAT", 32], ["YoY", 34], ["QoQ", 34], ["Sales", 38], ["YoY", 34], ["QoQ", 32], ["OPM%", 30]];
    const tw = cols.reduce((a, c) => a + c[1], 0) + 8, rh = 11;
    const th = rh * (qt.length + 3) + 6;
    const tx = R - tw - 4, ty = PB - th - 4;
    ctx.fillStyle = "rgba(255,255,255,0.94)"; ctx.fillRect(tx, ty, tw, th);
    ctx.strokeStyle = "#E3E6EC"; ctx.strokeRect(tx, ty, tw, th);
    ctx.font = `8px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.fillStyle = "#555";
    const headTxt = [f.mcap ? `mcap ${fmtCr(f.mcap)} Cr` : null, f.ff ? `ff ${fmtCr(f.ff)} Cr` : null, f.listed ? `listed ${f.listed}` : null].filter(Boolean).join("  |  ");
    ctx.fillText(headTxt || symbol, tx + tw / 2, ty + 7);
    ctx.fillText([f.sector, f.industry].filter(Boolean).join("  |  "), tx + tw / 2, ty + 7 + rh);
    let cx = tx + 4;
    const hy = ty + 7 + rh * 2;
    for (const [h, w] of cols) { ctx.fillStyle = "#333"; ctx.fillText(h, cx + w / 2, hy); cx += w; }
    const pctTxt = v => v === null || v === undefined || !isFinite(v) ? "\u2013" : `${v >= 0 ? "+" : ""}${Math.round(v)}%`;
    qt.forEach((q, r) => {
      const y = hy + rh * (r + 1);
      const d = new Date(q.d + "T00:00:00");
      const vals = [`${MON[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`, fmtCr(q.pat), pctTxt(q.patYoY), pctTxt(q.patQoQ), fmtCr(q.sales), pctTxt(q.salesYoY), pctTxt(q.salesQoQ), q.opm === null || q.opm === undefined ? "\u2013" : `${q.opm >= 0 ? "+" : ""}${Math.round(q.opm)}%`];
      let x = tx + 4;
      vals.forEach((v, ci) => {
        const isPct = ci === 2 || ci === 3 || ci === 5 || ci === 6;
        ctx.fillStyle = isPct && v !== "\u2013" ? (v.startsWith("-") ? MAG : BLUE) : "#222";
        ctx.fillText(v, x + cols[ci][1] / 2, y);
        x += cols[ci][1];
      });
    });
  }
  return true;
}

function drawChart(canvas, symbol, interval, candles, bars, mark) {
  const ctx = canvas.getContext("2d");
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  const topPad = 44, bottomPad = 24, leftPad = 12, rightPad = 72, volH = 70, gap = 8, dateH = 18;
  const chartH = CH - topPad - bottomPad - volH - gap - dateH;
  const chartW = CW - leftPad - rightPad;
  const start = Math.max(0, candles.length - bars);
  const dc = candles.slice(start);
  const s10All = sma(candles, 10), s20All = sma(candles, 20);

  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, CW, CH);
  watermark(ctx, CW / 2, CH / 2, 38, "rgba(191,217,255,0.35)");

  if (!dc.length) {
    ctx.font = `bold 18px ${FONT}`; ctx.fillStyle = "gray";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(`No data for ${symbol}`, CW / 2, CH / 2);
    return false;
  }

  // SMAs use the extra history, then are shifted to the visible candles
  const s10 = {}, s20 = {};
  dc.forEach((_, i) => { if (s10All[start + i] !== undefined) s10[i] = s10All[start + i]; if (s20All[start + i] !== undefined) s20[i] = s20All[start + i]; });
  const all = dc.flatMap(c => [c.high, c.low]).concat(Object.values(s10), Object.values(s20));
  const maxP = Math.max(...all), minP = Math.min(...all);
  const range = maxP - minP === 0 ? 1 : maxP - minP;
  const maxVol = Math.max(...dc.map(c => c.volume)) || 1;
  const volTop = topPad + chartH + gap;
  const sp = chartW / dc.length, cw = Math.max(1.5, sp * 0.65);
  const X = i => leftPad + i * sp + sp / 2;
  const Y = p => topPad + ((maxP - p) / range) * chartH;

  // Grid + price labels
  ctx.strokeStyle = "rgb(224,224,224)"; ctx.lineWidth = 0.5; ctx.setLineDash([4, 3]);
  ctx.font = `9px ${FONT}`; ctx.fillStyle = "rgb(102,102,102)"; ctx.textAlign = "left"; ctx.textBaseline = "top";
  for (let i = 0; i <= 4; i++) {
    const y = topPad + chartH * i / 4;
    ctx.beginPath(); ctx.moveTo(leftPad, y); ctx.lineTo(CW - rightPad, y); ctx.stroke();
    const p = maxP - range * i / 4;
    ctx.fillText(p >= 100 ? p.toFixed(1) : p.toFixed(2), CW - rightPad + 4, y - 6);
  }
  ctx.setLineDash([]);

  // Volume panel background
  ctx.fillStyle = "rgb(247,247,247)"; ctx.fillRect(leftPad, volTop, chartW, volH);

  // Candles + volume
  dc.forEach((c, i) => {
    const up = c.close >= c.open, col = up ? GREEN : RED, x = X(i);
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, Y(c.high)); ctx.lineTo(x, Y(c.low)); ctx.stroke();
    const top = Y(Math.max(c.open, c.close)), bot = Y(Math.min(c.open, c.close));
    ctx.fillStyle = col; ctx.fillRect(x - cw / 2, top, cw, Math.max(1.5, bot - top));
    const vh = (c.volume / maxVol) * (volH - 4);
    ctx.fillStyle = up ? "rgba(18,166,71,0.55)" : "rgba(230,46,46,0.55)";
    ctx.fillRect(x - cw / 2, volTop + volH - vh, cw, vh);
  });

  // SMA lines
  for (const [s, col] of [[s10, BLUE_SMA], [s20, ORANGE_SMA]]) {
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath();
    let started = false;
    dc.forEach((_, i) => {
      if (s[i] === undefined) return;
      started ? ctx.lineTo(X(i), Y(s[i])) : ctx.moveTo(X(i), Y(s[i]));
      started = true;
    });
    ctx.stroke();
  }

  // Purple dots (all qualifying candles)
  const pd = pdSettings();
  let pdCount = 0;
  if (pd.on) {
    ctx.fillStyle = "rgb(147,51,234)";
    for (const gi of purpleDotIdx(candles, start, interval, pd)) {
      const i = gi - start;
      if (i < 0 || i >= dc.length) continue;
      ctx.beginPath();
      ctx.arc(X(i), Math.min(Y(dc[i].low) + Math.max(5, cw), topPad + chartH - 3), Math.max(2.2, Math.min(4, cw * 0.6)), 0, Math.PI * 2);
      ctx.fill();
      pdCount++;
    }
  }

  // Extra level lines (e.g. Entry / SL from the scanner)
  if (mark && Array.isArray(mark.lines)) {
    for (const ln of mark.lines) {
      if (!(ln.price >= minP && ln.price <= maxP)) continue;
      const y = Y(ln.price);
      ctx.save();
      ctx.strokeStyle = ln.color; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(leftPad, y); ctx.lineTo(CW - rightPad, y); ctx.stroke();
      ctx.restore();
      ctx.font = `bold 9px ${FONT}`; ctx.fillStyle = ln.color; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(`${ln.label} ${ln.price.toFixed(2)}`, CW - rightPad + 4, y);
    }
  }
  // Purple dot under the breakout candle (relative-volume scan)
  if (mark && mark.dotDate && interval !== "W" && !pd.on) {
    const di = dc.findIndex(x => ymd(x.date) === mark.dotDate);
    if (di >= 0) {
      ctx.fillStyle = "rgb(147,51,234)";
      ctx.beginPath(); ctx.arc(X(di), Math.min(Y(dc[di].low) + 9, topPad + chartH - 4), 4, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Purple ▲ under Manas-style strong-start entry candles
  if (mark && Array.isArray(mark.triDates) && interval !== "W") {
    for (const t of mark.triDates) {
      const di = dc.findIndex(x => ymd(x.date) === t);
      if (di >= 0) drawEntryTri(ctx, X(di), Math.min(Y(dc[di].low) + 4, topPad + chartH - 10), t === mark.triMain ? 5 : 3.5);
    }
  }
  if (mark && (mark.zones || mark.labels) && interval !== "W") drawSmcMarks(ctx, mark, dc, X, Y, CW - rightPad, topPad, topPad + chartH);
  // Watchlist entry: dashed line at the added price + star on the added candle
  if (mark && mark.price) {
    if (mark.price >= minP && mark.price <= maxP) {
      const y = Y(mark.price);
      ctx.save();
      ctx.strokeStyle = "rgba(124,58,237,0.9)"; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(leftPad, y); ctx.lineTo(CW - rightPad, y); ctx.stroke();
      ctx.restore();
      ctx.font = `bold 9px ${FONT}`; ctx.fillStyle = "rgb(124,58,237)"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillText(`${mark.label || "Added"} ${mark.price.toFixed(2)}`, CW - rightPad + 4, y);
    }
    if (mark.date) {
      // first visible candle on/after the added date (weekly candles cover the whole week)
      let idx = -1;
      for (let i = 0; i < dc.length; i++) {
        const next = dc[i + 1];
        const dk = ymd(dc[i].date), nk = next ? ymd(next.date) : "9999";
        if (interval === "W" ? (mark.date >= dk && mark.date < nk) : dk >= mark.date) { idx = i; break; }
      }
      if (idx >= 0) {
        ctx.font = `bold 14px ${FONT}`; ctx.fillStyle = "rgb(124,58,237)"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
        ctx.fillText("\u2605", X(idx), Y(dc[idx].high) - 3);
      }
    }
  }

  // Legend (top right, above the plot)
  const lx = CW - rightPad - 120, ly = 6;
  ctx.font = `bold 9px ${FONT}`; ctx.textBaseline = "top"; ctx.textAlign = "left";
  [["SMA 10", BLUE_SMA, "rgb(26,102,230)", 0], ["SMA 20", ORANGE_SMA, "rgb(242,128,13)", 60]].forEach(([t, line, txt, off]) => {
    ctx.strokeStyle = line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(lx + off, ly + 7); ctx.lineTo(lx + off + 16, ly + 7); ctx.stroke();
    ctx.fillStyle = txt; ctx.fillText(t, lx + off + 20, ly + 2);
  });
  if (pd.on) {
    ctx.fillStyle = "rgb(147,51,234)";
    ctx.beginPath(); ctx.arc(lx - 78, ly + 7, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillText(`Purple dot${pdCount ? ` (${pdCount})` : ""}`, lx - 71, ly + 2);
  }

  // Title + last close
  ctx.font = `bold 13px ${FONT}`; ctx.fillStyle = "rgb(26,77,179)";
  ctx.fillText(`NSE:${symbol}  \u2014  ${interval === "W" ? "Weekly" : "Daily"}`, leftPad + 2, 9);
  const last = dc.at(-1);
  ctx.font = `bold 11px ${FONT}`;
  ctx.fillStyle = last.close >= last.open ? "rgb(18,140,51)" : "rgb(217,26,26)";
  ctx.fillText(`\u20B9${last.close.toFixed(2)}`, leftPad + 2, 27);

  // VOL label + date labels
  ctx.font = `8px ${FONT}`; ctx.fillStyle = "rgb(115,115,115)";
  ctx.fillText("VOL", CW - rightPad + 4, volTop + 3);
  const dateY = volTop + volH + 5;
  const shortSpan = (dc.at(-1).date - dc[0].date) / 864e5 < 200;
  for (let step = 0; step < 5; step++) {
    const idx = Math.floor(step * (dc.length - 1) / 4);
    const d = dc[idx].date;
    // Short charts show day + month so labels don't repeat; long charts show month + year
    ctx.fillText(shortSpan ? `${d.getDate()} ${MON[d.getMonth()]}` : `${MON[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, X(idx) - 14, dateY);
  }

  // Border
  ctx.strokeStyle = "rgb(191,191,191)"; ctx.lineWidth = 0.5;
  ctx.strokeRect(leftPad, topPad, chartW, chartH);
  return true;
}

/* ───────── PDF (port of buildPDF) ───────── */
const PW = 842, PH = 1190, M = 24, HDR = 52, FTR = 28;
const CHART_PDF_H = (PH - M * 2 - HDR - FTR - 8) / 2;

function pdfPage(doc, stock, dailyImg, weeklyImg, dN, wN, note) {
  doc.setFillColor(20, 51, 140); doc.rect(0, 0, PW, HDR, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(26); doc.setTextColor(255, 255, 255);
  doc.text(`NSE: ${stock}`, M, 12, { baseline: "top" });

  // Section labels + charts
  const label = (txt, y) => {
    doc.setFillColor(26, 77, 179); doc.rect(M, y + 1, 3, 11, "F");
    doc.setFontSize(11); doc.setTextColor(26, 77, 179);
    doc.text(txt, M + 7, y + 1, { baseline: "top" });
  };
  const dY = M + HDR;
  label(`DAILY CHART  \u00B7  ${dN} days`, dY);
  if (note) {                                   // scanner result (stage, entry, stop) next to the label
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(124, 58, 237);
    const line = doc.splitTextToSize(note, PW - M * 2 - 190)[0];
    doc.text(line, PW - M, dY + 2, { baseline: "top", align: "right" });
  }
  doc.addImage(dailyImg, "JPEG", M, dY + 16, PW - M * 2, CHART_PDF_H);
  const wY = dY + 16 + CHART_PDF_H + 8;
  label(`WEEKLY CHART  \u00B7  ${wN} weeks`, wY);
  doc.addImage(weeklyImg, "JPEG", M, wY + 16, PW - M * 2, CHART_PDF_H);

  // Page watermark (over the charts, very faint — same order as the Swift app's visual result)
  doc.saveGraphicsState();
  doc.setGState(new doc.GState({ opacity: 0.18 }));
  doc.setFontSize(54); doc.setTextColor(179, 209, 255);
  const w = doc.getTextWidth("GANESH CHARTS"), a = Math.PI / 6;
  doc.text("GANESH CHARTS", PW / 2 - (w / 2) * Math.cos(a), PH / 2 + (w / 2) * Math.sin(a), { angle: 30, baseline: "middle" });
  doc.restoreGraphicsState();

  // Footer + border
  doc.setFillColor(242, 242, 242); doc.rect(0, PH - FTR, PW, FTR, "F");
  doc.setFontSize(10); doc.setTextColor(26, 77, 179);
  doc.text("GANESH CHARTS  \u2022  Data: Yahoo Finance  \u2022  SMA 10 | SMA 20", M, PH - FTR + 9, { baseline: "top" });
  doc.setDrawColor(204, 204, 204); doc.setLineWidth(0.5); doc.rect(1, 1, PW - 2, PH - 2);
}

/* ───────── Watchlists (several named lists; stocks picked while studying the PDF) ───────── */
const WLKEY = "gc:watchlists";
const livePrice = {};   // symbol -> { close, date } fetched this session
const priceHist = {};   // symbol -> daily candles (1 year) for position management
let WL = null;          // { lists: [{ id, name, items: [...] }], active }

(function loadWatchlists() {
  try { WL = JSON.parse(localStorage.getItem(WLKEY) || "null"); } catch { WL = null; }
  if (!WL || !Array.isArray(WL.lists) || !WL.lists.length) {
    let old = [];
    try { old = JSON.parse(localStorage.getItem("gc:watch") || "[]"); } catch {}
    WL = { lists: [{ id: "w1", name: "Watchlist 1", items: old }], active: "w1" };
    try { localStorage.setItem(WLKEY, JSON.stringify(WL)); } catch {}
  }
  if (!WL.lists.some(l => l.id === WL.active)) WL.active = WL.lists[0].id;
})();

const newId = () => "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const activeList = () => WL.lists.find(l => l.id === WL.active) || WL.lists[0];
const listById = id => WL.lists.find(l => l.id === id);
const listsWith = sym => WL.lists.filter(l => l.items.some(i => i.symbol === sym));
const allSymbols = () => [...new Set(WL.lists.flatMap(l => l.items.map(i => i.symbol)))];

function wlSave(fromSync) {
  if (!fromSync) WL.updatedAt = Date.now();
  try { localStorage.setItem(WLKEY, JSON.stringify(WL)); } catch {}
  renderWatch();
  if (!fromSync && typeof syncSchedulePush === "function") syncSchedulePush();
}
function tomb(key) { (WL.tomb = WL.tomb || []).push({ key, at: Date.now() }); if (WL.tomb.length > 500) WL.tomb = WL.tomb.slice(-500); }
function watchHas(sym) { return listsWith(sym).length > 0; }
function addToList(list, item) {
  if (list.items.some(i => i.symbol === item.symbol)) return false;
  list.items.unshift({ ...item, addedTs: Date.now() });
  return true;
}
function removeFromList(list, sym) { list.items = list.items.filter(i => i.symbol !== sym); tomb(`${list.id}|${sym}`); }
function createList(name) {
  const n = (name || "").trim() || `Watchlist ${WL.lists.length + 1}`;
  const l = { id: newId(), name: n, items: [] };
  WL.lists.push(l);
  return l;
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2000);
}

function daysBetween(a, b) {
  return Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 864e5);
}
function fmtD(s) {
  if (!s) return "";
  const [y, m, d] = s.split("-");
  return `${+d} ${MON[+m - 1]} ${y}`;
}

/* ── Position management, modelled on Manas Arora's follow-up posts ──
 *  • Stop hit: low went below the stop (LOD / 2% from entry).
 *  • Out at cost: it ran 5%+ but came back to the entry ("Touched 684, stopped out at cost").
 *  • Sell some: 10%+ up or a new 52-week high ("Sold some #INOXINDIA at 2251.90, holding the rest").
 *  • Stop to cost: 5%+ up, so the stop moves to the entry price.
 *  • Add on strength: closing at a new high since entry, 3%+ up ("2nd entry … Added more").
 *  These are guides from his public posts, not his exact private rules. */
function manageInfo(w) {
  if (mgmtStyle() === "vcps") return manageVcps(w);
  const c = priceHist[w.symbol];
  const entry = w.entry || w.price;
  if (!c || !c.length || !entry) return null;
  const stop = w.sl && w.sl < entry ? w.sl : entry * 0.98;
  const risk = entry - stop;                                  // 1R
  const from = w.priceDate || w.addedOn;
  const since = c.filter(x => ymd(x.date) > from);
  if (!since.length) return { code: "new", label: "New position", cls: "mnew", entry, stop, r: 0, rMax: 0 };
  const last = since[since.length - 1];
  const r = (last.close - entry) / risk;
  const rMax = (Math.max(...since.map(x => x.high)) - entry) / risk;
  let hi52 = -Infinity; for (const x of c.slice(-252)) hi52 = Math.max(hi52, x.high);
  const newHigh = last.high >= hi52 * 0.999;
  const atHighSince = last.close >= Math.max(...since.map(x => x.close)) - 1e-9;
  const base = { entry, stop, r, rMax };
  // Modelled on AEQUS: "Closed some at 202 (~3R), now holding the rest with breakeven stop",
  // "Sold some" at a new high, then "holding approx. 50% size … 20R".
  const hitStopIdx = since.findIndex(x => x.low <= stop);
  const firstIdx = since.findIndex(x => (x.high - entry) / risk >= 3);        // first partial + stop to cost
  const ranIdx = since.findIndex(x => (x.high - entry) / risk >= 2);
  if (hitStopIdx >= 0 && (ranIdx < 0 || hitStopIdx <= ranIdx)) return { ...base, code: "stop", label: "Stop hit \u00B7 \u22121R", cls: "mstop" };
  if (firstIdx >= 0 && since.slice(firstIdx + 1).some(x => x.low <= entry)) return { ...base, code: "cost", label: "Partial booked \u00B7 rest out at cost", cls: "mtrail" };
  if (ranIdx >= 0 && firstIdx < 0 && since.slice(ranIdx + 1).some(x => x.low <= entry)) return { ...base, code: "cost", label: "Out at cost", cls: "mstop" };
  if (rMax >= 8 || (firstIdx >= 0 && newHigh && r >= 5)) return { ...base, code: "partial", label: `${r.toFixed(1)}R \u00B7 sell more, hold ~50% runner`, cls: "mpart" };
  if (rMax >= 3) return { ...base, code: "trail", label: `${r.toFixed(1)}R \u00B7 sell some, stop to cost`, cls: "mpart" };
  if (atHighSince && r >= 1) return { ...base, code: "add", label: `${r.toFixed(1)}R \u00B7 add on strength`, cls: "madd" };
  return { ...base, code: "hold", label: `${r >= 0 ? "+" : ""}${r.toFixed(1)}R \u00B7 holding`, cls: "mhold" };
}

// once a trade is risk-free the working stop is the entry price
function effStop(mi) { return mi.code === "trail" || mi.code === "partial" ? Math.max(mi.stop, mi.entry) : mi.stop; }
function mgmtStyle() { try { return localStorage.getItem("gc:mgmt") || "manas"; } catch { return "manas"; } }

/* VCPSwing playbook: breakeven at ~3R, sell 1/3 at 5R, trail the 20 MA, switch to the 10 MA
 * when it goes vertical, exit on a decisive close below the MA, two upper circuits = exhaustion. */
function manageVcps(w) {
  // From his trades: risk-free fast ("Risk-free within minutes", AEQUS next day +8% → "Trailed SL to cost"),
  // trim 1/3 around +10% / 5R (BLEL "Trimmed 1/3rd @ ~10% gains"), trail the rest with the
  // Day Low while it runs hard, otherwise the 20 EMA (10 EMA when vertical).
  const c = priceHist[w.symbol];
  const entry = w.entry || w.price;
  if (!c || !c.length || !entry) return null;
  const stop = w.sl && w.sl < entry ? w.sl : entry * 0.975;
  const risk = entry - stop;
  const from = w.priceDate || w.addedOn;
  const startIdx = c.findIndex(x => ymd(x.date) > from);
  if (startIdx < 0) return { code: "new", label: "New position", cls: "mnew", entry, stop, r: 0, rMax: 0 };
  const since = c.slice(startIdx), k = c.length - 1, last = c[k];
  const C = c.map(x => x.close);
  const e10 = emaSeries(C, 10), e20 = emaSeries(C, 20);
  const r = (last.close - entry) / risk;
  const maxH = Math.max(...since.map(x => x.high));
  const rMax = (maxH - entry) / risk, gMax = (maxH / entry - 1) * 100;
  const base = { entry, stop, r, rMax };
  const hitStopIdx = since.findIndex(x => x.low <= stop);
  const beIdx = since.findIndex(x => (x.high - entry) / risk >= 3 || x.high >= entry * 1.08);
  if (hitStopIdx >= 0 && (beIdx < 0 || hitStopIdx <= beIdx)) return { ...base, code: "stop", label: "Stop hit \u00B7 \u22121R", cls: "mstop" };
  const trimmed = rMax >= 5 || gMax >= 10;
  if (beIdx >= 0 && since.slice(beIdx + 1).some(x => x.low <= entry)) return { ...base, code: "cost", label: trimmed ? "1/3 booked \u00B7 rest out at cost" : "Out at cost (risk-free)", cls: "mtrail" };
  const uc = j => j > 0 && c[j].close >= c[j - 1].close * 1.095 && c[j].close >= c[j].high * 0.998;
  if (uc(k) && uc(k - 1) && r > 0) return { ...base, code: "partial", label: `${r.toFixed(1)}R \u00B7 2 upper circuits: exit (exhaustion)`, cls: "mpart" };
  if (trimmed) {
    const vertical = last.close > e10[k] * 1.06 || (C[k] > C[k - 1] && C[k - 1] > C[k - 2] && C[k - 2] > C[k - 3]);
    // trailing stop: yesterday's low while it runs, else the 20 EMA (10 EMA once it has gone far)
    const tsl = vertical ? c[k - 1].low : (rMax >= 10 ? e10[k] : e20[k]);
    const tName = vertical ? "day low" : (rMax >= 10 ? "10 EMA" : "20 EMA");
    if (vertical ? last.low < tsl : last.close < tsl * 0.995) return { ...base, code: "cost", label: `${r.toFixed(1)}R \u00B7 T-SL (${tName}) hit: exit rest`, cls: "mstop" };
    return { ...base, code: "partial", label: `${r.toFixed(1)}R \u00B7 1/3 trimmed, T-SL ${tName} \u20B9${tsl.toFixed(2)}`, cls: "mpart" };
  }
  if (beIdx >= 0) return { ...base, code: "trail", label: `${r.toFixed(1)}R \u00B7 risk-free: stop to cost`, cls: "mtrail" };
  return { ...base, code: "hold", label: `${r >= 0 ? "+" : ""}${r.toFixed(1)}R \u00B7 holding`, cls: "mhold" };
}

/* ── List picker sheet: used by ☆ in the PDF viewer and by Move / Copy ── */
let pickCfg = null;
function openPicker(cfg) {
  pickCfg = cfg;
  $("pickTitle").textContent = cfg.title;
  $("pickNew").value = "";
  renderPicker();
  $("pick").hidden = false;
}
function closePicker() { $("pick").hidden = true; pickCfg = null; updateStar(); updateCwStar(); renderWatch(); }
function renderPicker() {
  const box = $("pickList");
  box.innerHTML = "";
  const lists = pickCfg.mode === "target" ? WL.lists.filter(l => l.id !== pickCfg.exclude) : WL.lists;
  if (!lists.length) {
    const p = document.createElement("p"); p.className = "small"; p.textContent = "No other lists yet. Create one below.";
    box.appendChild(p);
  }
  for (const l of lists) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "pickrow";
    const on = pickCfg.mode === "toggle" && l.items.some(i => i.symbol === pickCfg.item.symbol);
    b.setAttribute("aria-pressed", String(on));
    b.innerHTML = `<span class="tick"></span><span class="pname"></span><span class="pcount"></span>`;
    b.querySelector(".tick").textContent = pickCfg.mode === "toggle" ? (on ? "\u2605" : "\u2606") : "\u2192";
    b.querySelector(".pname").textContent = l.name;
    b.querySelector(".pcount").textContent = l.items.length;
    b.onclick = () => pickChoose(l);
    box.appendChild(b);
  }
}
function pickChoose(l) {
  if (pickCfg.mode === "toggle") {
    const sym = pickCfg.item.symbol;
    if (l.items.some(i => i.symbol === sym)) { removeFromList(l, sym); toast(`Removed ${sym} from ${l.name}`); }
    else { addToList(l, pickCfg.item); toast(`\u2605 ${sym} added to ${l.name}`); refreshPrices([sym]); }
    wlSave(); renderPicker(); updateStar();
  } else {
    pickCfg.onTarget(l);
    closePicker();
  }
}
$("pickCreate").onclick = () => {
  const l = createList($("pickNew").value);
  $("pickNew").value = "";
  wlSave();
  pickChoose(l);
  if (pickCfg) renderPicker();
};
$("pickNew").onkeydown = e => { if (e.key === "Enter") $("pickCreate").click(); };
$("pickDone").onclick = closePicker;
$("pick").onclick = e => { if (e.target === $("pick")) closePicker(); };

/* ── Watchlist card ── */
let watchOrder = [];
const selected = new Set();
let selectMode = false;

function renderTabs() {
  const box = $("wTabs");
  box.innerHTML = "";
  for (const l of WL.lists) {
    const b = document.createElement("button");
    b.type = "button"; b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(l.id === WL.active));
    b.innerHTML = `<span></span><small></small>`;
    b.querySelector("span").textContent = l.name;
    b.querySelector("small").textContent = l.items.length;
    b.onclick = () => { WL.active = l.id; selected.clear(); wlSave(); };
    box.appendChild(b);
  }
  const add = document.createElement("button");
  add.type = "button"; add.className = "addlist"; add.textContent = "+ New list";
  add.onclick = () => {
    const name = prompt("Name for the new watchlist", `Watchlist ${WL.lists.length + 1}`);
    if (name === null) return;
    const l = createList(name); WL.active = l.id; wlSave();
  };
  box.appendChild(add);
}

function renderWatch() {
  const total = WL.lists.reduce((n, l) => n + l.items.length, 0);
  $("watchCard").hidden = false;
  renderTabs();
  const L = activeList();
  for (const s of [...selected]) if (!L.items.some(i => i.symbol === s)) selected.delete(s);
  $("wSelect").textContent = selectMode ? "Done" : "Select";
  $("wSelect").hidden = !L.items.length;
  $("wSelBar").hidden = !selectMode;
  $("wSelCount").textContent = `${selected.size} selected`;
  ["wMove", "wCopy", "wDelSel"].forEach(id => ($(id).disabled = !selected.size));
  $("wEmpty").hidden = L.items.length > 0;

  const sort = $("wSort").value;
  const chg = w => (w.price && livePrice[w.symbol] ? (livePrice[w.symbol].close - w.price) / w.price * 100 : null);
  const list = [...L.items];
  if (sort === "best") list.sort((a, b) => (chg(b) ?? -1e9) - (chg(a) ?? -1e9));
  else if (sort === "worst") list.sort((a, b) => (chg(a) ?? 1e9) - (chg(b) ?? 1e9));
  else if (sort === "az") list.sort((a, b) => a.symbol.localeCompare(b.symbol));
  watchOrder = list.map(w => w.symbol);
  const box = $("watchList");
  box.innerHTML = "";
  for (const w of list) {
    const lp = livePrice[w.symbol], c = chg(w);
    const row = document.createElement("div");
    row.className = "wrow" + (selectMode ? " selecting" : "") + (selected.has(w.symbol) ? " picked" : "");
    row.innerHTML = `
      <span class="wchk" aria-hidden="true"></span>
      <div class="wsym"><b></b><span class="wnote"></span></div>
      <div class="wcol"><small>Added</small><span class="wadd"></span></div>
      <div class="wcol"><small>Now</small><span class="wnow"></span></div>
      <div class="wchg"></div>
      <div class="wact"><button type="button" class="wbtn note" aria-label="Note">Note</button><button type="button" class="wbtn del" aria-label="Remove">\u2715</button></div>`;
    row.querySelector("b").textContent = w.symbol;
    row.querySelector(".wnote").textContent = w.note || "";
    row.querySelector(".wadd").textContent = `${fmtD(w.priceDate || w.addedOn)}${w.price ? ` \u00B7 \u20B9${w.price.toFixed(2)}` : ""}`;
    row.querySelector(".wnow").textContent = lp ? `\u20B9${lp.close.toFixed(2)}` : "\u2026";
    const mi = manageInfo(w);
    if (mi) {
      const bd = document.createElement("span");
      bd.className = `mbadge ${mi.cls}`; bd.textContent = mi.label;
      row.querySelector(".wsym").appendChild(bd);
    }
    if (w.scan && w.scan.mode) {                                   // saved from a scanner: same details as the scan
      try {
        const sr = scanRowEl({ ...w.scan, symbol: w.symbol });
        const blk = document.createElement("div"); blk.className = "wscan";
        const tg = sr.querySelector(".itags"), lv = sr.querySelector(".ilev");
        if (tg) blk.appendChild(tg); else { const d = document.createElement("div"); d.className = "itags"; d.textContent = [...sr.querySelectorAll("span")].map(x => x.textContent).filter(Boolean).join(" \u00B7 "); blk.appendChild(d); }
        if (lv) blk.appendChild(lv);
        const when = document.createElement("small"); when.className = "wscanat";
        when.textContent = `Scanned ${new Date(w.scanAt || Date.now()).toLocaleString("en-GB", { day: "2-digit", month: "short" })}${w.scan.close ? ` at \u20B9${(+w.scan.close).toFixed(2)}` : ""}`;
        blk.appendChild(when);
        row.insertBefore(blk, row.querySelector(".wact"));
        row.classList.add("hasscan");
      } catch {}
    }
    const ce = row.querySelector(".wchg");
    if (c !== null) {
      ce.textContent = `${c >= 0 ? "+" : ""}${c.toFixed(2)}%`;
      ce.className = "wchg " + (c >= 0 ? "up" : "down");
      const days = daysBetween(w.priceDate || w.addedOn, lp.date);
      const sub = document.createElement("small");
      sub.textContent = `${days}d`;
      ce.appendChild(sub);
    }
    row.querySelector(".note").onclick = e => {
      e.stopPropagation();
      const v = prompt(`Note for ${w.symbol}`, w.note || "");
      if (v === null) return;
      w.note = v.trim(); w.editedTs = Date.now(); wlSave();
    };
    row.querySelector(".del").onclick = e => {
      e.stopPropagation();
      if (!confirm(`Remove ${w.symbol} from ${L.name}?`)) return;
      removeFromList(L, w.symbol); wlSave();
    };
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", selectMode ? `Select ${w.symbol}` : `Open ${w.symbol} chart`);
    if (selectMode) row.setAttribute("aria-pressed", String(selected.has(w.symbol)));
    const act = () => {
      if (selectMode) { selected.has(w.symbol) ? selected.delete(w.symbol) : selected.add(w.symbol); renderWatch(); }
      else if (w.scan && w.scan.mode) openChartWin(w.symbol, scanListSource(L));
      else openChartWin(w.symbol);
    };
    row.onclick = act;
    row.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } };
    box.appendChild(row);
  }
}

$("wSelect").onclick = () => { selectMode = !selectMode; selected.clear(); renderWatch(); };
// chart window for a scanner watchlist: the scan's own details, entry / stop lines and markers
function scanListSource(L) {
  const items = L.items.filter(i => i.scan && i.scan.mode);
  const order = watchOrder.filter(sym => items.some(i => i.symbol === sym));
  return { kind: "vcp", name: L.name, symbols: order.length ? order : items.map(i => i.symbol),
    item: sym => { const it = L.items.find(i => i.symbol === sym); return it && it.scan ? { ...it.scan, symbol: sym } : { symbol: sym }; } };
}

/* ── PDF of watchlists: tick one or more lists -> one PDF per list, or one combined PDF ── */
const wlPdfPick = new Set();
function renderWlPdf() {
  const box = $("wpList");
  box.innerHTML = "";
  for (const l of WL.lists) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "pickrow";
    const on = wlPdfPick.has(l.id);
    b.setAttribute("aria-pressed", String(on));
    b.innerHTML = `<span class="tick"></span><span class="pname"></span><span class="pcount"></span>`;
    b.querySelector(".tick").textContent = on ? "\u2611" : "\u2610";
    b.querySelector(".pname").textContent = l.name;
    b.querySelector(".pcount").textContent = `${l.items.length} stock${l.items.length === 1 ? "" : "s"}`;
    b.disabled = !l.items.length;
    b.onclick = () => { on ? wlPdfPick.delete(l.id) : wlPdfPick.add(l.id); renderWlPdf(); };
    box.appendChild(b);
  }
  const chosen = WL.lists.filter(l => wlPdfPick.has(l.id));
  const uniq = new Set(chosen.flatMap(l => l.items.map(i => i.symbol)));
  const per = $("wpPer").checked;
  $("wpGo").disabled = !chosen.length || state.busy;
  $("wpGo").textContent = !chosen.length ? "Tick lists above" : per
    ? `Make ${chosen.length} PDF${chosen.length > 1 ? "s" : ""} (${chosen.reduce((a, l) => a + l.items.length, 0)} stocks)`
    : `Make 1 PDF (${uniq.size} stocks)`;
}
$("wPdf").onclick = () => {
  if (selectMode && selected.size) {                     // stocks picked with Select -> PDF of just those
    const L = activeList();
    makeWlPdf([{ name: `${L.name} (selected)`, symbols: L.items.map(i => i.symbol).filter(x => selected.has(x)) }]);
    return;
  }
  wlPdfPick.clear(); wlPdfPick.add(activeList().id);
  renderWlPdf(); $("wpSheet").hidden = false;
};
$("wpPer").onchange = $("wpOne").onchange = renderWlPdf;
$("wpClose").onclick = () => { $("wpSheet").hidden = true; };
$("wpSheet").onclick = e => { if (e.target === $("wpSheet")) $("wpSheet").hidden = true; };
$("wpGo").onclick = () => {
  const chosen = WL.lists.filter(l => wlPdfPick.has(l.id) && l.items.length);
  if (!chosen.length) return;
  const order = l => l.items.map(i => i.symbol);
  let groups;
  if ($("wpPer").checked) groups = chosen.map(l => ({ name: l.name, symbols: order(l) }));
  else {
    const seen = new Set(), syms = [];
    for (const l of chosen) for (const x of order(l)) if (!seen.has(x)) { seen.add(x); syms.push(x); }
    groups = [{ name: chosen.length === 1 ? chosen[0].name : chosen.map(l => l.name).join(" + "), symbols: syms }];
  }
  $("wpSheet").hidden = true;
  makeWlPdf(groups);
};
function makeWlPdf(groups) {
  if (state.busy) { toast("A PDF is already being made"); return; }
  $("step3").hidden = false;
  $("step3").scrollIntoView({ behavior: "smooth", block: "start" });
  generate(null, { groups });
}
$("wSelAll").onclick = () => {
  const L = activeList();
  if (selected.size === L.items.length) selected.clear(); else L.items.forEach(i => selected.add(i.symbol));
  renderWatch();
};
function moveOrCopy(move) {
  const src = activeList();
  const syms = [...selected];
  openPicker({
    title: `${move ? "Move" : "Copy"} ${syms.length} stock${syms.length > 1 ? "s" : ""} to\u2026`,
    mode: "target", exclude: src.id,
    onTarget: dest => {
      let n = 0;
      for (const sym of syms) {
        const item = src.items.find(i => i.symbol === sym);
        if (item && addToList(dest, item)) n++;
        if (move) removeFromList(src, sym);
      }
      selected.clear(); selectMode = false;
      wlSave();
      const skipped = syms.length - n;
      toast(`${move ? "Moved" : "Copied"} ${n} to ${dest.name}${skipped ? ` (${skipped} already there)` : ""}`);
    },
  });
}
$("wMove").onclick = () => moveOrCopy(true);
$("wCopy").onclick = () => moveOrCopy(false);
$("wDelSel").onclick = () => {
  const L = activeList();
  if (!confirm(`Remove ${selected.size} stock${selected.size > 1 ? "s" : ""} from ${L.name}?`)) return;
  selected.forEach(sym => removeFromList(L, sym));
  selected.clear(); selectMode = false; wlSave();
};
$("wRename").onclick = () => {
  const L = activeList();
  const v = prompt("Rename watchlist", L.name);
  if (v === null || !v.trim()) return;
  L.name = v.trim(); L.renamedTs = Date.now(); wlSave();
};
$("wDelList").onclick = () => {
  const L = activeList();
  if (!confirm(`Delete "${L.name}" and its ${L.items.length} stock${L.items.length === 1 ? "" : "s"}?`)) return;
  WL.lists = WL.lists.filter(l => l.id !== L.id);
  tomb(`${L.id}|*`);
  if (!WL.lists.length) WL.lists.push({ id: newId(), name: "Watchlist 1", items: [] });
  WL.active = WL.lists[0].id;
  selectMode = false; selected.clear(); wlSave();
};

/* ── Sync between devices: export / import a backup file ── */
$("wExport").onclick = async () => {
  const data = { app: "ganesh-charts", type: "watchlists", version: 1, exportedAt: new Date().toISOString(), lists: WL.lists };
  const name = `GaneshCharts_watchlists_${ymd(new Date())}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Ganesh Charts watchlists" }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
$("wImportBtn").onclick = () => $("wImport").click();
$("wImport").onchange = async () => {
  const f = $("wImport").files[0];
  $("wImport").value = "";
  if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); } catch { alert("That file isn't a Ganesh Charts backup."); return; }
  if (!data || data.app !== "ganesh-charts" || !Array.isArray(data.lists)) { alert("That file isn't a Ganesh Charts watchlist backup."); return; }
  const incoming = data.lists.filter(l => l && l.name && Array.isArray(l.items));
  const nStocks = incoming.reduce((n, l) => n + l.items.length, 0);
  const replace = confirm(
    `Backup from ${data.exportedAt ? new Date(data.exportedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "another device"}: ` +
    `${incoming.length} list${incoming.length === 1 ? "" : "s"}, ${nStocks} stocks.\n\n` +
    `OK = Replace this device's watchlists with the backup\nCancel = Merge (keep both, add what's missing)`);
  if (replace) {
    WL.lists = incoming.map(l => ({ id: newId(), name: String(l.name), items: l.items.filter(i => i && i.symbol) }));
    if (!WL.lists.length) WL.lists = [{ id: newId(), name: "Watchlist 1", items: [] }];
    WL.active = WL.lists[0].id;
    toast(`Replaced with ${incoming.length} lists from backup`);
  } else {
    let added = 0, newLists = 0;
    for (const l of incoming) {
      let mine = WL.lists.find(x => x.name.trim().toLowerCase() === String(l.name).trim().toLowerCase());
      if (!mine) { mine = { id: newId(), name: String(l.name), items: [] }; WL.lists.push(mine); newLists++; }
      for (const it of l.items) {
        if (!it || !it.symbol) continue;
        const have = mine.items.find(i => i.symbol === it.symbol);
        if (!have) { mine.items.push({ ...it }); added++; }
        else if (!have.note && it.note) have.note = it.note;   // fill in missing notes
      }
    }
    toast(`Merged: ${added} stocks added${newLists ? `, ${newLists} new list${newLists === 1 ? "" : "s"}` : ""}`);
  }
  selected.clear(); selectMode = false;
  wlSave();
  refreshPrices();
};

async function refreshPrices(symbols) {
  const list = symbols || allSymbols();
  if (!list.length) return;
  $("wRefresh").disabled = true;
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => {
    while (i < list.length) {
      const sym = list[i++];
      const c = await fetchOHLC(sym, "1y", "1d", 2);
      const last = c[c.length - 1];
      if (last) livePrice[sym] = { close: last.close, date: ymd(last.date) };
      if (c.length) priceHist[sym] = c;
    }
  }));
  $("wRefresh").disabled = false;
  $("wUpdated").textContent = `Prices as of ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  renderWatch();
}
$("wSort").onchange = renderWatch;
$("wMgmt").value = mgmtStyle();
$("wMgmt").onchange = () => { try { localStorage.setItem("gc:mgmt", $("wMgmt").value); } catch {} renderWatch(); };
$("wRefresh").onclick = () => { for (const k in chartCache) delete chartCache[k]; refreshPrices(); };

/* ───────── Saved PDFs (IndexedDB — survive reloads / back button) ───────── */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("ganesh-charts", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("pdfs", { keyPath: "name" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction("pdfs", mode), st = t.objectStore("pdfs");
      const out = fn(st);
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    put: rec => tx("readwrite", st => st.put(rec)),
    all: () => tx("readonly", st => st.getAll()),
    clear: () => tx("readwrite", st => st.clear()),
  };
})();

async function renderSaved() {
  let recs = [];
  try { recs = await DB.all(); } catch {}
  recs = recs.concat((state.memOnly || []).map((m, i) => ({ ...m, order: 1000 + i, label: "Not stored, keep this page open" })));
  recs.sort((a, b) => a.order - b.order);
  state.urls.forEach(u => URL.revokeObjectURL(u)); state.urls = [];
  const box = $("downloads");
  box.innerHTML = "";
  $("saved").hidden = !recs.length;
  for (const r of recs) {
    const url = URL.createObjectURL(r.blob);
    state.urls.push(url);
    const row = document.createElement("div");
    row.className = "pdfrow";
    row.innerHTML = `<div class="meta"><b></b><span></span></div>
      <button type="button" class="view">View</button><button type="button" class="dl">Save</button>`;
    row.querySelector("b").textContent = r.name;
    row.querySelector("span").textContent = `${r.label} \u00B7 ${(r.blob.size / 1048576).toFixed(1)} MB`;
    // View opens the built-in viewer on top of this page, so nothing is lost
    row.querySelector(".view").onclick = () => openViewer(r, url);
    // Save uses the iPad share sheet (Save to Files) when available
    row.querySelector(".dl").onclick = () => sharePdf(r, url);
    box.appendChild(row);
  }
}
async function sharePdf(r, url) {
  const file = new File([r.blob], r.name, { type: "application/pdf" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = url; a.download = r.name; document.body.appendChild(a); a.click(); a.remove();
}

/* ───────── Built-in PDF viewer (pdf.js), like the Swift PDFViewer ─────────
 * Pages render only when near the screen and are released after, so long PDFs stay light.
 */
let viewerDoc = null, viewerObs = null, viewerRec = null, viewerPageN = 1;

function setViewerPage(n, total) {
  viewerPageN = n;
  const sym = viewerRec && viewerRec.stocks ? viewerRec.stocks[n - 1] : null;
  $("vTitle").textContent = sym || (viewerRec ? viewerRec.name : "");
  $("vPage").textContent = `${n} / ${total}`;
  updateStar();
}
function updateStar() {
  const sym = viewerRec && viewerRec.stocks ? viewerRec.stocks[viewerPageN - 1] : null;
  const n = sym ? listsWith(sym).length : 0;
  $("vStar").textContent = n ? `\u2605 In ${n === 1 ? listsWith(sym)[0].name : n + " lists"}` : "\u2606 Add";
  $("vStar").setAttribute("aria-pressed", String(n > 0));
  $("vStar").disabled = !sym;
}
$("vStar").onclick = () => {
  const n = viewerPageN;
  const sym = viewerRec && viewerRec.stocks ? viewerRec.stocks[n - 1] : null;
  if (!sym) return;
  const c = viewerRec.closes && viewerRec.closes[n - 1];
  openPicker({
    title: `Add ${sym}${c ? ` (\u20B9${c.close.toFixed(2)})` : ""} to\u2026`,
    mode: "toggle",
    item: { symbol: sym, addedOn: ymd(new Date()), price: c ? c.close : null, priceDate: c ? c.date : null, note: "", source: viewerRec.name },
  });
};
async function openViewer(r, url) {
  if (!window.pdfjsLib) { sharePdf(r, url); return; }
  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  viewerRec = r;
  $("vTitle").textContent = r.name;
  $("vStar").hidden = !r.stocks;
  $("vPage").textContent = "Loading\u2026";
  $("vSave").onclick = () => sharePdf(r, url);
  const pages = $("pages");
  pages.innerHTML = ""; pages.scrollTop = 0;
  $("viewer").hidden = false;
  document.body.style.overflow = "hidden";
  history.pushState({ viewer: true }, "");
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await r.blob.arrayBuffer()) }).promise;
  viewerDoc = doc;
  const total = doc.numPages;
  $("vPage").textContent = `${total} pages`;
  setViewerPage(1, total);
  const rendering = new Map();
  const render = async el => {
    const n = +el.dataset.n;
    if (el.querySelector("canvas") || rendering.has(n)) return;
    rendering.set(n, true);
    try {
      const page = await doc.getPage(n);
      if (viewerDoc !== doc) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (el.clientWidth * dpr) / page.getViewport({ scale: 1 }).width });
      const c = document.createElement("canvas");
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      if (el.isConnected && !el.querySelector("canvas")) el.appendChild(c);
    } finally { rendering.delete(n); }
  };
  viewerObs = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) render(e.target);
      else { const c = e.target.querySelector("canvas"); if (c) { c.width = 0; c.height = 0; c.remove(); } }
    }
  }, { root: pages, rootMargin: "1500px 0px" });
  const pageObs = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) setViewerPage(+e.target.dataset.n, total);
  }, { root: pages, threshold: 0.5 });
  const frag = document.createDocumentFragment();
  for (let n = 1; n <= total; n++) {
    const d = document.createElement("div");
    d.className = "pg"; d.dataset.n = n;
    frag.appendChild(d);
  }
  pages.appendChild(frag);
  pages.querySelectorAll(".pg").forEach(d => { viewerObs.observe(d); pageObs.observe(d); });
  viewerObs.pageObs = pageObs;
}
function closeViewer() {
  if ($("viewer").hidden) return;
  if (viewerObs) { viewerObs.disconnect(); viewerObs.pageObs.disconnect(); viewerObs = null; }
  if (viewerDoc) { viewerDoc.destroy(); viewerDoc = null; }
  $("pages").innerHTML = "";
  $("viewer").hidden = true;
  document.body.style.overflow = "";
}
$("vClose").onclick = () => { if (history.state && history.state.viewer) history.back(); else closeViewer(); };
// The iPad back gesture / back button closes the viewer instead of leaving the app
window.addEventListener("popstate", () => { closeViewer(); closeChartWin(); });

/* ───────── Watchlist chart window: tap a stock, Prev / Next through the list ───────── */
const chartCache = {};          // symbol -> { d, w, bars: "dN|wN" }
let cwIndex = 0, cwToken = 0;

const CHART_MAX_AGE = 5 * 60 * 1000;   // reuse a fetched chart for 5 minutes, then refetch
async function getCharts(sym, force) {
  const key = `${dailyBars()}|${weeklyBars()}`;
  const hit = chartCache[sym];
  if (!force && hit && hit.key === key && Date.now() - hit.at < CHART_MAX_AGE) return hit;
  const [d, w] = await Promise.all([fetchCandles(sym, "D"), fetchCandles(sym, "W")]);
  const last = d.length ? d[d.length - 1] : null;
  if (last) livePrice[sym] = { close: last.close, date: ymd(last.date) };
  const out = { d, w, key, at: Date.now() };
  if (d.length || w.length) chartCache[sym] = out;     // never keep an empty result
  else delete chartCache[sym];
  return out;
}
function noDataMsg(sym) {
  const e = lastFetchError[sym] || "";
  if (/not found|no data|404/i.test(e)) return `Yahoo has no data for ${sym}. The symbol may have changed or the stock may be suspended.`;
  return `Couldn't load ${sym} (${e || "no response"}). Yahoo limits requests for a few minutes after a big scan. Wait a minute, then tap \u21BB Refresh.`;
}
const hhmm = t => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/* The window can browse any list: the active watchlist (default) or VCP scan results */
let cwSrc = null;
const watchSource = () => ({ kind: "watch", name: activeList().name, symbols: watchOrder, item: sym => activeList().items.find(x => x.symbol === sym) || { symbol: sym } });

function openChartWin(sym, source) {
  if (chartStyle() === "ms" && !FUND) loadFundamentals().then(() => { if (!$("chartWin").hidden) showChartAt(cwIndex); });
  cwSrc = source || watchSource();
  if (!cwSrc.symbols.length) return;
  cwIndex = Math.max(0, cwSrc.symbols.indexOf(sym));
  $("chartWin").hidden = false;
  document.body.style.overflow = "hidden";
  if (!(history.state && history.state.chartWin)) history.pushState({ chartWin: true }, "");
  showChartAt(cwIndex);
}
function closeChartWin() {
  if ($("chartWin").hidden) return;
  $("chartWin").hidden = true;
  $("chartWin").classList.remove("rot");
  if (document.fullscreenElement) { try { screen.orientation.unlock(); } catch {} document.exitFullscreen().catch(() => {}); }
  document.body.style.overflow = "";
  renderWatch();
  if (typeof renderVcp === "function") renderVcp();
}

async function showChartAt(i, force) {
  const order = cwSrc ? cwSrc.symbols : watchOrder;
  const n = order.length;
  if (!n) { closeChartWin(); return; }
  cwIndex = (i + n) % n;
  const sym = order[cwIndex];
  if (cwSrc && cwSrc.kind === "vcp") return showVcpAt(sym, n, force);
  const w = cwSrc ? cwSrc.item(sym) : (activeList().items.find(x => x.symbol === sym) || { symbol: sym });
  const lp0 = livePrice[sym];
  cwItem = w.price ? { ...w } : { symbol: sym, addedOn: ymd(new Date()), price: lp0 ? lp0.close : null, priceDate: lp0 ? lp0.date : ymd(new Date()), note: "" };
  updateCwStar();
  const token = ++cwToken;
  $("cwTitle").textContent = sym;
  $("cwList").textContent = cwSrc ? cwSrc.name : activeList().name;
  $("cwPos").textContent = `${cwIndex + 1} / ${n}`;
  $("cwPrev").disabled = $("cwNext").disabled = n < 2;
  const lp = livePrice[sym];
  const chg = w.price && lp ? (lp.close - w.price) / w.price * 100 : null;
  $("cwInfo").innerHTML = "";
  const add = (label, val, cls) => {
    const d = document.createElement("div");
    d.innerHTML = "<small></small><b></b>";
    d.querySelector("small").textContent = label;
    d.querySelector("b").textContent = val;
    if (cls) d.querySelector("b").className = cls;
    $("cwInfo").appendChild(d);
  };
  add("Added", `${fmtD(w.priceDate || w.addedOn)}${w.price ? ` \u00B7 \u20B9${w.price.toFixed(2)}` : ""}`);
  add("Now", lp ? `\u20B9${lp.close.toFixed(2)}` : "\u2026");
  const miw = manageInfo(w);
  if (miw) add("Manage", `${miw.label} \u00B7 stop \u20B9${effStop(miw).toFixed(2)}`, miw.code === "stop" || miw.code === "cost" ? "down" : miw.code === "hold" || miw.code === "new" ? "" : "up");
  if (chg !== null) add("Change", `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}% \u00B7 ${daysBetween(w.priceDate || w.addedOn, lp.date)}d`, chg >= 0 ? "up" : "down");
  $("cwNote").textContent = w.note ? `Note: ${w.note}` : "";
  $("cwStatus").textContent = "Loading chart\u2026";
  $("cwStatus").hidden = false;

  $("cwFresh").textContent = "Fetching latest data\u2026";
  const data = await getCharts(sym, force);
  if (token !== cwToken) return;                 // user already moved on
  const lastD = data.d.length ? data.d[data.d.length - 1] : null;
  $("cwFresh").textContent = `Data as of ${hhmm(data.at)}${lastD ? ` \u00B7 last candle ${fmtD(ymd(lastD.date))}` : ""}`;
  // keep the info panel in step with the freshly fetched price
  const lp2 = livePrice[sym];
  if (lp2 && w.price) {
    const c2 = (lp2.close - w.price) / w.price * 100;
    const cell = label => [...$("cwInfo").children].find(d => d.querySelector("small") && d.querySelector("small").textContent === label);
    const nowC = cell("Now"); if (nowC) nowC.querySelector("b").textContent = `\u20B9${lp2.close.toFixed(2)}`;
    const chTxt = `${c2 >= 0 ? "+" : ""}${c2.toFixed(2)}% \u00B7 ${daysBetween(w.priceDate || w.addedOn, lp2.date)}d`;
    const chC = cell("Change");
    if (chC) { const b = chC.querySelector("b"); b.textContent = chTxt; b.className = c2 >= 0 ? "up" : "down"; }
    else add("Change", chTxt, c2 >= 0 ? "up" : "down");
    const mi2 = manageInfo(w), mC = cell("Manage");
    if (mi2 && mC) mC.querySelector("b").textContent = `${mi2.label} \u00B7 stop \u20B9${effStop(mi2).toFixed(2)}`;
  }
  const mark = { price: w.price, date: w.priceDate || w.addedOn };
  drawCw(sym, data, mark);
  $("cwStatus").hidden = !(data.d.length === 0 && data.w.length === 0);
  $("cwStatus").textContent = noDataMsg(sym);
  // warm up the neighbours so Next / Prev feel instant
  [1, -1].forEach(k => { const s2 = order[(cwIndex + k + n) % n]; if (s2 && s2 !== sym) getCharts(s2).catch(() => {}); });
}

/* "☆ Lists" in the chart window: add / remove the stock on any watchlist */
let cwItem = null;
function updateCwStar() {
  const b = $("cwStar");
  if (!b || !cwItem) return;
  const ls = listsWith(cwItem.symbol);
  b.innerHTML = "";
  b.append(ls.length ? `\u2605 ${ls.length}` : "\u2606");
  const wide = document.createElement("span"); wide.className = "wide";
  wide.textContent = ls.length ? (ls.length === 1 ? ` ${ls[0].name}` : " lists") : " Add";
  b.appendChild(wide);
  b.title = ls.length ? `In: ${ls.map(l => l.name).join(", ")}` : "Add to a watchlist";
  b.setAttribute("aria-label", ls.length ? `In ${ls.length} watchlist${ls.length > 1 ? "s" : ""}: ${ls.map(l => l.name).join(", ")}. Change` : "Add to a watchlist");
  b.setAttribute("aria-pressed", String(ls.length > 0));
}
$("cwStar").onclick = () => {
  if (!cwItem) return;
  const { addedTs, editedTs, ...base } = cwItem;
  openPicker({ title: `Add ${cwItem.symbol} to\u2026`, mode: "toggle", item: base });
};

/* VCP result in the chart window: pivot line + contraction details */
async function showVcpAt(sym, n, force) {
  const r = cwSrc.item(sym);
  cwItem = scanItem({ ...r, symbol: sym });
  updateCwStar();
  const token = ++cwToken;
  $("cwTitle").textContent = sym;
  $("cwList").textContent = cwSrc.name;
  $("cwPos").textContent = `${cwIndex + 1} / ${n}`;
  $("cwPrev").disabled = $("cwNext").disabled = n < 2;
  const box = $("cwInfo");
  box.innerHTML = "";
  const add = (label, val, cls) => {
    const d = document.createElement("div");
    d.innerHTML = "<small></small><b></b>";
    d.querySelector("small").textContent = label;
    d.querySelector("b").textContent = val;
    if (cls) d.querySelector("b").className = cls;
    box.appendChild(d);
  };
  let mark;
  if (r.mode === "ep") {
    add("Setup", `${r.type || "Episodic pivot"} \u2014 Pradeep Bonde / Stockbee`, "up");
    if (r.depBase) add("Delayed EP", `rested ${r.depBase.days} days, ${r.depBase.depth}% deep, above the EP-day low \u00B7 ${r.status === "dep" ? "broke out today" : "pressed under the high \u20B9" + r.depBase.hi.toFixed(2)}`, "up");
    if (r.monster || r.sugar) add("Type", [r.monster ? "Monster volume (Bonde\u2019s 9-million-volume EP)" : "", r.sugar ? "Sugar baby: low-priced, these can run 100\u2013300%" : ""].filter(Boolean).join(" \u00B7 "), "up");
    add("Match", `${r.score}%${r.near ? ` \u00B7 weak: ${r.near}` : " \u00B7 all his rules met"}`, r.score >= 85 ? "up" : r.score < 70 ? "down" : "");
    add("EP day", `${fmtD(r.epDate)} \u00B7 +${r.gain}% ${r.gap >= 0.5 ? `(gap +${r.gap}%)` : "(no gap)"} \u00B7 closed in the top ${100 - r.pos}% of the day`, "up");
    add("Volume", `${r.vr}\u00D7 the 50-day average${r.biggest ? " \u00B7 biggest in 6 months" : ""}`, r.vr >= 3 ? "up" : "");
    add("Before the EP", `${r.before >= 0 ? "+" : ""}${r.before}% in 3 months, ${r.before6 >= 0 ? "+" : ""}${r.before6}% in 6 months${r.before <= 20 ? " \u2014 neglected (good)" : ""}`);
    if (r.pat != null || r.sales != null) add("Catalyst (latest quarter)", `${r.qd ? fmtD(r.qd) + " \u00B7 " : ""}profit ${r.pat != null ? (r.pat >= 0 ? "+" : "") + Math.round(r.pat) + "%" : "\u2013"} \u00B7 sales ${r.sales != null ? (r.sales >= 0 ? "+" : "") + Math.round(r.sales) + "%" : "\u2013"} YoY`, (r.pat >= 25 || r.sales >= 20) ? "up" : "");
    add("Buy above", `\u20B9${r.trigger.toFixed(2)} (${r.age === 0 ? "tomorrow, above the EP-day high" : "the high since the EP"})`, "up");
    add("Stop", `\u20B9${r.sl.toFixed(2)} \u00B7 EP-day low`);
    add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 12 ? "down" : "");
    add("Plan", "Most of an EP move comes in the first 14\u201315 days: hold while it stays above the EP-day low, take part profits into 20\u201350% spikes, and trail the rest with the 10 / 20-day. Wide stop \u2192 smaller position.");
    $("cwNote").textContent = "Pradeep Bonde\u2019s episodic pivot: a big surprise (results, orders, news) makes a neglected stock jump 8%+ on the biggest volume in months. The market re-rates it, and the move often lasts weeks. Check the news behind the gap \u2014 the catalyst matters most.";
    mark = { triDates: [r.epDate], triMain: r.epDate, lines: [{ price: r.trigger, label: r.status === "dep" ? "Entry (DEP)" : "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: r.depBase ? "Stop" : "Stop (EP low)", color: "rgb(217,26,26)" }],
      ...(r.depBase ? { zones: [{ from: r.depBase.from, lo: r.depBase.lo, hi: r.depBase.hi, color: "rgba(109,40,217,0.12)", text: "rgb(91,33,182)", label: "DEP BASE" }] } : {}) };
  } else if (r.mode === "bottom") {
    const cl = r.setup === "climax";
    add("Setup", cl ? "Selling climax (the sharpest fall)" : `The ${r.baseNo}${r.baseNo === 2 ? "nd" : r.baseNo === 3 ? "rd" : "th"} base of the fall`, "up");
    add("Stage", { ready: "Ready \u00B7 pressed at the base high (before the break)", forming: "Base still forming \u2014 watch", breakout: "Broke out of the base today", weakbo: "Broke out today, light volume", climax: "Climax \u2014 wait for a close above the previous day\u2019s high", climaxrev: "Reversal today: closed above the previous day\u2019s high", climaxheld: "Climax low is holding" }[r.status], r.status === "climax" || r.status === "forming" ? "" : "up");
    add(r.status === "breakout" || r.status === "weakbo" || r.status === "climaxrev" ? "Entry" : "Buy above", `\u20B9${r.trigger.toFixed(2)}${cl ? "" : " (break of the base high)"}`, "up");
    add("Stop", `\u20B9${r.sl.toFixed(2)} \u00B7 below the lowest point`);
    add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 10 ? "down" : "");
    add("The fall", `${r.drop}% from the 52-week high \u20B9${r.hi52.toFixed(2)} to the low \u20B9${r.lo52.toFixed(2)}`);
    if (cl) {
      add("Climax", `${r.runLen} red days in a row (${fmtD(r.climaxStart)} \u2192 ${fmtD(r.climaxEnd)}), \u2212${r.runDrop}%${r.topVol ? " on the highest volume in 3 months" : ""}`, "up");
    } else {
      add("Bases in the fall", `${r.bases} broke down before this one \u2014 this is base ${r.baseNo}`, r.baseNo >= 4 ? "up" : "");
      add("This base", `${r.days} days, ${r.width}% wide \u00B7 \u20B9${r.baseLow.toFixed(2)} \u2013 \u20B9${r.baseHi.toFixed(2)}`);
    }
    add("20-day average", `\u20B9${r.e20.toFixed(2)} \u00B7 price ${r.close >= r.e20 ? "above" : "below"} it`, r.close >= r.e20 ? "up" : "");
    $("cwNote").textContent = cl
      ? "Bottom finder \u2014 selling climax: the sharpest fall, red candles in a row into a 52-week low on the highest volume, usually marks capitulation. Buy only when price closes above the previous day\u2019s high; stop under the climax low."
      : "Bottom finder \u2014 a falling stock moves in steps: new low, sideways base, new low. Each base that breaks down is one more step. By the 4th base sellers are usually exhausted: buy the break above the base high, stop at the lowest point. Not every 4th base holds \u2014 keep the stop.";
    mark = cl
      ? { triDates: [r.lowDate], triMain: r.lowDate, lines: [{ price: r.trigger, label: "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }] }
      : { zones: [{ from: r.baseStart, lo: r.baseLow, hi: r.baseHi, color: "rgba(109,40,217,0.12)", text: "rgb(91,33,182)", label: `BASE ${r.baseNo}` }, ...(r.baseLog || []).map((b, i, arr) => ({ from: b.from, lo: b.lo, hi: b.hi, color: "rgba(107,114,128,0.10)", text: "rgb(107,114,128)", label: `BASE ${r.baseNo - arr.length + i}` }))],
          lines: [{ price: r.trigger, label: r.status === "breakout" ? "Entry" : "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "kell") {
    add("Stage", { ready: "Ready \u00B7 tight and pressed at the pivot (before the break)", forming: "Base still forming \u2014 watch", breakout: "Broke out of the base today on volume", weakbo: "Broke out today, light volume" }[r.status], r.status === "ready" || r.status === "breakout" ? "up" : "");
    add("Match", `${r.score}%${r.near ? ` \u00B7 weak: ${r.near}` : " \u00B7 every rule met"}`, r.score >= 90 ? "up" : r.score < 80 ? "down" : "");
    add("Base", `${r.baseNo === 1 ? "1st" : r.baseNo === 2 ? "2nd" : r.baseNo + "th"} base since the low \u00B7 ${r.days} days, ${r.depth}% deep`, r.baseNo === 1 ? "up" : "");
    add(r.status === "breakout" || r.status === "weakbo" ? "Entry" : "Buy above", `\u20B9${r.trigger.toFixed(2)} (break of the base high)`, "up");
    add("Stop", `\u20B9${r.sl.toFixed(2)} \u00B7 under the ${r.sl > r.bLow * 0.996 ? "21 EMA" : "base low"}`);
    add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 8 ? "down" : "");
    add("Reversal extension", `fell ${r.drop}% into the low of ${fmtD(r.lowDate)} (\u20B9${r.lowPx.toFixed(2)}), now +${r.run}% off it`);
    add("The turn", `${r.recAgo != null ? `reclaimed the 50 EMA ${r.recAgo}d ago` : "around the 50 EMA"}${r.crossAgo != null ? ` \u00B7 21 crossed the 50 ${r.crossAgo}d ago` : " \u00B7 21 curling up to the 50"}${r.gapUp ? " \u00B7 breakaway gap" : ""}`, "up");
    if (r.rs20 != null) add("Strength vs Nifty", `${r.rs20 >= 0 ? "+" : ""}${r.rs20}% in 20 days \u00B7 ${r.rsLow >= 0 ? "+" : ""}${r.rsLow}% since the low`, r.rs20 > 0 ? "up" : "down");
    add("9 / 21 / 50 EMA", `\u20B9${r.e9.toFixed(1)} / \u20B9${r.e21.toFixed(1)} / \u20B9${r.e50.toFixed(1)}`);
    add("Tightness", `last 5 candles ${Math.round(r.contr * 100)}% of before \u00B7 ${r.below21 ? r.below21 + " close(s) under the 21" : "held the 21"}`);
    add("Volume", r.status === "breakout" || r.status === "weakbo" ? `${r.volToday}\u00D7 avg today` : `${Math.round(r.dry * 100)}% of avg in the last 5 days${r.dry < 0.9 ? " (drying up \u2014 good)" : ""}`);
    add("Plan", "Buy the break of the base high on 1.5\u00D7+ volume. Add on pullbacks to the 9 / 21 EMA, trail with the 9 EMA, hold the core until an exhaustion extension.");
    $("cwNote").textContent = "Oliver Kell\u2019s cycle: reversal extension \u2192 wedge pop \u2192 EMA crossback \u2192 base-n-break. This is the first base of a new trend: after the turn, price moves sideways above the 9 / 21 EMA with tight candles and dry volume. The break of that base on expanding volume is the first green light.";
    mark = { triDates: [r.lowDate], triMain: r.lowDate,
      zones: [{ from: r.baseStart, lo: r.bLow, hi: r.line, color: "rgba(109,40,217,0.12)", text: "rgb(91,33,182)", label: "BASE" }],
      lines: [{ price: r.trigger, label: r.status === "breakout" || r.status === "weakbo" ? "Entry" : "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }, { price: r.e21, label: "21 EMA", color: "rgb(37,99,235)" }, { price: r.e50, label: "50 EMA", color: "rgb(147,51,234)" }] };
  } else if (r.mode === "qulla") {
    const ep = r.setup === "ep";
    add("Setup", ep ? "Episodic pivot (EP)" : "Breakout", "up");
    add("Match", `${r.score}%${r.near ? ` \u00B7 weak: ${r.near}` : " \u00B7 all his rules met"}`, r.score >= 90 ? "up" : r.score < 80 ? "down" : "");
    add("Stage", { ready: "Ready \u00B7 pressed under the high (before the break)", breakout: "Broke out today on volume", weakbo: "Broke out today, light volume", ep: "Gapped up today (EP day 1)", ephold: `EP ${r.epDays} day${r.epDays > 1 ? "s" : ""} ago, holding the gap` }[r.status], r.status === "ready" || r.status === "ep" || r.status === "breakout" ? "up" : "");
    add(r.status === "breakout" || r.status === "weakbo" ? "Entry" : "Buy above", `\u20B9${r.trigger.toFixed(2)}${ep ? " (above the EP high, opening-range break)" : " (break of the base high)"}`, "up");
    add("Stop", `\u20B9${r.sl.toFixed(2)} \u00B7 ${ep ? "low of the gap day" : "low of the entry day, max 1 ADR"}`);
    add("Risk", `${r.risk.toFixed(1)}% \u00B7 ADR ${r.adr}%`, r.risk > r.adr * 1.3 ? "down" : "");
    if (ep) {
      add("Gap", `+${r.gap}% open, +${r.dayChg}% day on ${fmtD(r.epDate)}`, "up");
      add("Volume", `${r.epVol}\u00D7 the 50-day average`, r.epVol >= 3 ? "up" : "");
      add("Before the gap", `${r.before}% in 3 months${r.before <= 30 ? " (neglected \u2014 good)" : ""}`);
    } else {
      add("Big move before", `+${r.move}% in the 3 months into the base`, "up");
      add("Base", `${r.days} days since the high, ${r.depth}% deep \u00B7 high \u20B9${r.line.toFixed(2)}`);
      add("Tightening", `last 5 candles ${Math.round(r.contr * 100)}% of the base\u2019s \u00B7 ${r.higherLows ? "higher lows" : "no higher lows"}`);
      add("Volume", r.status === "ready" ? `${r.volRatio}\u00D7 avg in the last 5 days` : `${r.volToday}\u00D7 avg today`);
    }
    add("10 / 20-day avg", `\u20B9${r.s10.toFixed(2)} / \u20B9${r.s20.toFixed(2)}`);
    add("Exit plan", "Sell \u2153\u2013\u00BD after 3\u20135 days, stop to break-even, trail the rest: exit on the first close below the 10-day (fast) or 20-day");
    $("cwNote").textContent = ep
      ? "Qullamaggie EP: a big surprise (results / news) gaps a neglected stock up 10%+ on huge volume. He buys the opening-range high with the stop at the low of the day. Next days: buy above the EP high while it holds the gap-day low."
      : "Qullamaggie breakout: the strongest stocks (30\u2013100%+ move) rest in an orderly, tightening base while surfing the rising 10 / 20-day. Buy the break of the base high (opening-range high), stop = low of the day, no wider than 1 ADR. Volume should expand on the break.";
    mark = ep
      ? { triDates: [r.epDate], triMain: r.epDate, lines: [{ price: r.trigger, label: "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop (EP low)", color: "rgb(217,26,26)" }] }
      : { lines: [{ price: r.line, label: "Base high", color: "rgb(26,77,179)" }, { price: r.trigger, label: r.status === "ready" ? "Buy above" : "Entry", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "smc") {
    add("Stage", { waiting: "CHoCH done \u00B7 waiting for the pullback into the gap", inzone: "In the buy zone today", intrade: `Bought in the zone \u00B7 now ${r.r >= 0 ? "+" : ""}${r.r}R` }[r.status], r.status === "inzone" ? "up" : "");
    add(`Buy zone (${r.zType})`, `\u20B9${r.zoneLo.toFixed(2)} \u2013 \u20B9${r.zoneHi.toFixed(2)}`, "up");
    add("Stop", `\u20B9${r.sl.toFixed(2)} (under the higher low)`);
    add("Target", `\u20B9${r.target.toFixed(2)} (${r.rr} \u00D7 risk)`);
    add("Risk", `${r.risk}% from the top of the zone`, r.risk > 8 ? "down" : "");
    add("Change of Character", `${fmtD(r.chochDate)} \u00B7 closed above the lower high \u20B9${r.chochLevel.toFixed(2)}`);
    add("Higher low", `\u20B9${r.hl.toFixed(2)} on ${fmtD(r.hlDate)}`);
    if (r.ob && r.zType !== "Order block") add("Order block", `\u20B9${r.ob.lo.toFixed(2)} \u2013 \u20B9${r.ob.hi.toFixed(2)}`);
    add("Close", `\u20B9${r.close.toFixed(2)}${r.status === "waiting" ? ` (${r.dist}% above the zone)` : ""}`);
    $("cwNote").textContent = r.status === "waiting"
      ? "Trend changed (CHoCH). Don\u2019t buy the break: wait for price to come back into the shaded gap. Stop under the higher low, target 2.5R."
      : r.status === "inzone" ? "Price is back in the gap: this is the buy zone. Best on a green candle holding the zone; stop under the higher low."
      : "Already bought in the zone. Hold for the 2.5R target; exit if it closes under the higher low.";
    mark = { lines: [{ price: r.entry, label: "Buy zone top", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }, { price: r.target, label: `Target ${r.rr}R`, color: "rgb(37,99,235)" }, { price: r.chochLevel, label: "CHoCH level", color: "rgb(109,40,217)" }],
      zones: [...(r.gap ? [{ from: r.gap.date, lo: r.gap.lo, hi: r.gap.hi, color: "rgba(239,68,68,0.16)", text: "rgb(185,28,28)", label: "GAP" }] : []), ...(r.ob ? [{ from: r.ob.date, lo: r.ob.lo, hi: r.ob.hi, color: "rgba(59,130,246,0.16)", text: "rgb(29,78,216)", label: "ORDER BLOCK" }] : [])],
      labels: r.labels };
  } else if (r.mode === "draw") {
    add("Match", `${r.score}%`, r.score >= 90 ? "up" : "");
    add("Compared", `last ${r.win} trading days`);
    add("Move over the period", `${r.chg >= 0 ? "+" : ""}${r.chg}%`, r.chg >= 0 ? "up" : "down");
    add("Range in the period", `\u20B9${r.lo.toFixed(2)} \u2013 \u20B9${r.hi.toFixed(2)}`);
    add("Close", `\u20B9${r.close.toFixed(2)}`);
    add("Turnover 20d", `\u20B9${r.turn} Cr`);
    $("cwNote").textContent = `The last ${r.win} daily closes, scaled to the same box as your drawing, follow its shape with a ${r.score}% match. Set the daily chart to about ${r.win} days or more (Step 3) to see the same stretch.`;
    mark = {};
  } else if (r.mode === "tight") {
    add("Match", `${r.score}%${r.near ? ` \u00B7 weak: ${r.near}` : " \u00B7 all rules met"}`, r.score >= 90 ? "up" : r.score < 75 ? "down" : "");
    add("Stage", r.status === "breakout" ? "4 \u00B7 Volume breakout today" : "3 \u00B7 Tight under the line (anticipation)", "up");
    add(r.status === "ready" ? "Buy above" : "Entry", `\u20B9${r.trigger.toFixed(2)}`, "up");
    add("Stop", `\u20B9${r.sl.toFixed(2)} (under the tight area)`);
    add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 6 ? "down" : "");
    add("Breakout line", `\u20B9${r.line.toFixed(2)}`);
    add("Tight area", `\u20B9${r.tLo.toFixed(2)} \u2013 \u20B9${r.tHi.toFixed(2)} (${r.tightPct}%)`);
    add("Volume", `${r.volRatio}\u00D7 avg in the tight days${r.status === "breakout" ? ` \u00B7 today ${r.volToday}\u00D7` : ""}`, r.status === "breakout" ? "up" : "");
    add("Base", `${r.weeks} weeks, ${r.depth}% deep`);
    add("Big move before", `+${r.runUp}%`);
    add("21 EMA / 50-day", `\u20B9${r.e21.toFixed(2)} / \u20B9${r.s50.toFixed(2)}`);
    $("cwNote").textContent = r.status === "ready"
      ? "Strength first, tightness next: tiny candles pressed under the breakout line on drying volume. Anticipation entry above the tight-area high, stop under its low. Volume should expand when it goes."
      : "Volume confirms: closed above the breakout line on heavy volume today. Avoid chasing more than ~5% above the line; stop under the tight area.";
    mark = { lines: [{ price: r.line, label: "Breakout line", color: "rgb(26,77,179)" }, { price: r.trigger, label: "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "undercut") {
    add("Status", r.label, r.status === "reclaim" || r.status === "breakout" ? "up" : "");
    if (r.entry) {
      add(r.status === "watch" ? "Buy above" : r.status === "inrange" ? "Next entry above" : "Entry", `\u20B9${r.entry.toFixed(2)}`, "up");
      add("Stop", `\u20B9${r.sl.toFixed(2)} (under the undercut low)`);
      add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 8 ? "down" : "");
    } else add("Plan", "No trade yet: wait for a flush under the range low and a close back above it (watch \u20B9" + r.sup.toFixed(2) + ")");
    add("Range", `\u20B9${r.sup.toFixed(2)} \u2013 \u20B9${r.top.toFixed(2)} \u00B7 ${r.weeks} weeks, ${r.depth}% deep`);
    if (r.ucDate) add("Undercut", `${fmtD(r.ucDate)} \u00B7 low \u20B9${r.ucLow.toFixed(2)} (${r.ucPct}% under)`);
    if (r.reclaimDate) add("Reclaimed", `${fmtD(r.reclaimDate)}${r.rVol !== null ? ` \u00B7 volume ${r.rVol}\u00D7` : ""}`, r.rVol >= 1.3 ? "up" : "");
    add("Tests of the low", String(r.tests));
    add("Run-up before", `${r.runUp}%`);
    add("Turnover 20d", `\u20B9${r.turn} Cr`);
    $("cwNote").textContent = r.status === "base"
      ? "A flat base at the top of an advance, price in its lower half. Not an entry yet: wait for a quick dip under the range low that closes back above it (then it moves to Watch / Reclaim)."
      : r.status === "watch"
      ? "It has dipped under the range low (stops run). Entry 1 comes only if it closes back above the range low; if it keeps falling or the undercut low breaks, skip."
      : r.status === "breakout"
      ? "Entry 2: through the range top. Best on a hold or small pullback to the top line; the structural stop is under the undercut low. Skip if extended."
      : "Entry 1: the shakeout failed and price is back in the range. Stop under the undercut low; add above the range top (entry 2).";
    mark = { triDates: r.reclaimDate ? [r.reclaimDate] : [], triMain: r.reclaimDate, lines: [
      { price: r.top, label: "Range top", color: "rgb(234,88,12)" }, { price: r.sup, label: "Range low", color: "rgb(120,123,134)" },
      ...(r.sl ? [{ price: r.sl, label: "Stop", color: "rgb(217,26,26)" }] : [])] };
  } else if (r.mode === "start") {
    if (r.ready) {
      add("Watch score", `${r.score} / 100`, r.score >= 60 ? "up" : "");
      add("1. Open between", `\u20B9${r.openLo.toFixed(2)} \u2013 \u20B9${r.openHi.toFixed(2)}`);
      add("2. Holds the open", "falls no more than ~2% below it");
      add("3. Buy above", `\u20B9${r.trigger.toFixed(2)} (today\u2019s high)`, "up");
      add("Stop", `Tomorrow\u2019s low (~\u20B9${r.sl.toFixed(2)}, risk ~${r.risk.toFixed(1)}%)`);
      add("3-day range", `${r.tight3}%`);
      add("Volume today", `${r.volDry}\u00D7 20-day avg`, r.volDry <= 0.7 ? "up" : "");
    } else {
      add("Entry day", `${fmtD(r.entryDate)}${r.days ? ` (${r.days}d ago)` : " (today)"}`, "up");
      add("Entry (close)", `\u20B9${r.trigger.toFixed(2)} \u00B7 +${r.chg}%`);
      add("Stop (LOD)", `\u20B9${r.sl.toFixed(2)}`);
      add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 6 ? "down" : "");
      add("Open \u2192 low", `${r.ol}%${r.openLow ? " (open = low)" : ""}`, r.openLow ? "up" : "");
      add("Volume", `${r.volX}\u00D7 20-day avg`, r.volX >= 1.5 ? "up" : "");
      if (r.days) add("Since entry", `${r.ext >= 0 ? "+" : ""}${r.ext}%`, r.ext >= 0 ? "up" : "down");
    }
    add("Pause before", `${r.pauseDays} days, ${r.pbDepth}% deep`);
    add("Off 3-month high", `${r.off}%`);
    add("3-month range", `${r.mom}%`);
    add("Turnover 20d", `\u20B9${r.turn} Cr`);
    $("cwNote").textContent = r.ready
      ? `Quiet day in a ${r.pauseDays}-day pause near the high${r.atE21 ? ", sitting on the 21 EMA" : ""}. This is the kind of day before his \u25B2 entries. Tomorrow it is an entry only if all 3 steps happen; if it gaps above \u20B9${r.openHi.toFixed(2)} or breaks the open, skip. Run \u201CLive: forming now\u201D at 9:30\u201310:30 IST to see which ones are triggering.`
      : `Strong start out of a ${r.pauseDays}-day pause: opened ${r.gap >= 0 ? "+" : ""}${r.gap}% vs the prior close, barely went below the open, ${r.brk ? "broke the prior day\u2019s high" : "moved up"} and closed strong.${r.add ? " Add-on: the day before was also an entry day." : ""}${r.atE21 ? " Bounced off the 21 EMA." : ""} Purple \u25B2 = entry days (bigger = this one).`;
    mark = { triDates: r.history, triMain: r.entryDate, lines: r.ready
      ? [{ price: r.trigger, label: "Buy above", color: "rgb(147,51,234)" }, { price: r.openHi, label: "Max open", color: "rgb(234,88,12)" }, { price: r.openLo, label: "Min open", color: "rgb(120,123,134)" }]
      : [{ price: r.trigger, label: r.live ? "Now" : "Entry", color: "rgb(147,51,234)" }, { price: r.sl, label: "Stop LOD", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "canslim") {
    add("Status", r.status, r.status === "Breakout on volume" || r.status === "In buy zone" ? "up" : r.status === "Extended" ? "down" : "");
    add("Pivot", `\u20B9${r.pivot.toFixed(2)}${r.base ? ` (${r.base})` : " (52-week high)"}`);
    add("Buy zone", `\u20B9${r.pivot.toFixed(2)} \u2013 \u20B9${r.zoneTop.toFixed(2)}`);
    add("Stop", `\u20B9${r.stop.toFixed(2)} (${r.stopPct}%)`);
    add("N", r.base ? `${r.base}, ${r.baseWeeks} weeks` : r.newHighDaysAgo === 0 ? "New 52-week high today" : `New 52-week high ${r.newHighDaysAgo} days ago`, "up");
    add("S", `A/D ${r.ad} (up/down volume ${r.adRatio}) \u00B7 today ${r.volX}\u00D7 avg`, r.ad === "A" || r.ad === "B" ? "up" : "");
    if (r.rsRank !== null) add("L", `RS Rating ${r.rsRank}${r.rsLineHigh ? " \u00B7 RS line at high" : ""}`, r.rsRank >= 80 ? "up" : "");
    else if (r.rsNifty !== null) add("L", `vs Nifty 6M ${r.rsNifty >= 0 ? "+" : ""}${r.rsNifty}${r.rsLineHigh ? " \u00B7 RS line at high" : ""}`, r.rsNifty >= 0 ? "up" : "down");
    if (r.fund) {
      add(`C${r.fund.src.C ? ` (${r.fund.src.C === "NSE" ? "NSE official" : "Yahoo"})` : ""}`, `Quarterly EPS ${r.fund.q !== null ? (r.fund.q >= 0 ? "+" : "") + r.fund.q + "%" : "n/a"}${r.fund.qPrev !== null ? ` (prev ${r.fund.qPrev >= 0 ? "+" : ""}${r.fund.qPrev}%${r.accel ? ", accelerating" : ""})` : ""} \u00B7 sales ${r.fund.rev !== null ? (r.fund.rev >= 0 ? "+" : "") + r.fund.rev + "%" : "n/a"}`, "up");
      add(`A${r.fund.src.A ? ` (${r.fund.src.A})` : ""}`, `Annual EPS ${r.fund.a !== null ? r.fund.a + "%/yr" : "n/a"}${r.fund.aYears ? ` \u00B7 up ${r.fund.aUp} of ${r.fund.aYears} years` : ""}${r.fund.roe !== null ? ` \u00B7 ROE ${r.fund.roe}%` : ""}`, "up");
      add(`I${r.fund.src.I ? ` (${r.fund.src.I})` : ""}`, r.fund.inst !== null ? `${r.fund.inst}% held by institutions` : "n/a");
    }
    else add("I (proxy)", r.iProxy ? `Accumulating \u00B7 50/200-day volume ${r.volTrend}\u00D7` : `Not clear \u00B7 50/200-day volume ${r.volTrend}\u00D7`, r.iProxy ? "up" : "");
    $("cwNote").textContent = `${r.fund ? `Earnings data as of ${r.fund.asOf}: quarterly results from ${r.fund.src.C === "NSE" ? "NSE filings (official)" : "Yahoo Finance"}${r.fund.src.A ? `, annual EPS / ROE / institutions from ${r.fund.src.A}` : ""}. Updated automatically every weekday evening.` : "No earnings data for this stock in the weekly file \u2014 check C & A on Screener.in."} M: ${$("vMarket").hidden ? "see the market line in the scanner" : $("vMarket").textContent}.`;
    mark = { lines: [{ price: r.pivot, label: "Pivot", color: "rgb(18,140,51)" }, { price: r.zoneTop, label: "+5%", color: "rgb(234,88,12)" }, { price: r.stop, label: "Stop", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "base") {
    add("Base", `${r.type} \u00B7 ${r.weeks} weeks \u00B7 ${r.depth}% deep`, "up");
    add("Status", r.status, r.status === "Breakout on volume" || r.status === "In buy zone" ? "up" : r.status === "Extended" ? "down" : "");
    add("Pivot", `\u20B9${r.pivot.toFixed(2)}`);
    add("Buy zone", `\u20B9${r.pivot.toFixed(2)} \u2013 \u20B9${r.zoneTop.toFixed(2)}`);
    add("Stop", `\u20B9${r.stop.toFixed(2)} (${r.stopPct}%)`);
    add("Close", `\u20B9${r.close.toFixed(2)} (${r.dist >= 0 ? "+" : ""}${r.dist}% vs pivot)`);
    if (r.rsRank !== null) add("RS Rating", String(r.rsRank), r.rsRank >= 80 ? "up" : "");
    else if (r.rsNifty !== null) add("vs Nifty 6M", `${r.rsNifty >= 0 ? "+" : ""}${r.rsNifty}`, r.rsNifty >= 0 ? "up" : "down");
    add("A/D", `${r.ad} (up/down volume ${r.adRatio})`, r.ad === "A" || r.ad === "B" ? "up" : r.ad === "E" || r.ad === "D" ? "down" : "");
    add("Volume today", `${r.volX}\u00D7 50-day avg`, r.volX >= 1.4 ? "up" : "");
    $("cwNote").textContent = `${r.prior}% run-up before the base${r.handleDepth ? ` \u00B7 handle ${r.handleDepth}% deep, ${r.handleWeeks} week${r.handleWeeks > 1 ? "s" : ""}` : ""} \u00B7 ${r.off52}% below the 52-week high${r.others.length ? ` \u00B7 also: ${r.others.join(", ")}` : ""}. Buy only in the buy zone on strong volume; check earnings growth separately.`;
    mark = { lines: [{ price: r.pivot, label: "Pivot", color: "rgb(18,140,51)" }, { price: r.zoneTop, label: "+5%", color: "rgb(234,88,12)" }, { price: r.stop, label: "Stop", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "flag") {
    if (r.near) add("Near miss", r.near, "down");
    add("Setup", r.day1 ? "Day-1 expansion out of the flag" : r.ib ? "Flag \u00B7 inside day" : "Flag \u00B7 tight", "up");
    add(r.day1 ? "Close" : "Buy above", `\u20B9${r.trigger.toFixed(2)}`);
    add(`Stop (${r.stopType})`, `\u20B9${r.sl.toFixed(2)}`);
    add("Risk", `${r.risk.toFixed(1)}%`);
    add("Pole", `+${r.pole}% in ${r.poleDays || 5} days`);
    add("Flag", `${r.flagDays} days, ${r.depth}% deep`);
    add("ATR (14)", `${r.atr}%`);
    add("1-month", `+${r.m1}%`);
    add("Flag volume", `${r.volRatio.toFixed(2)}\u00D7 the pole`);
    $("cwNote").textContent = `Holding the 10/20 EMA (10 EMA \u20B9${r.e10.toFixed(2)}, 20 EMA \u20B9${r.e20.toFixed(2)}). Plan per the playbook: breakeven at 3R, sell 1/3 at 5R, trail the 20 EMA (switch to 10 EMA if it goes vertical).`;
    mark = { lines: [{ price: r.trigger, label: r.day1 ? "Close" : "Pivot", color: "rgb(18,140,51)" }, { price: r.sl, label: "Stop", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "manas") {
    add("Setup", r.setup === "A" ? "A \u00B7 Base breakout" : r.setup === "B" ? "B \u00B7 21 EMA pullback" : "C \u00B7 Reversal confirmation", "up");
    add("Buy above", `\u20B9${r.trigger.toFixed(2)}`);
    add(`Stop (${r.stopType})`, `\u20B9${r.sl.toFixed(2)}`);
    add("Risk", `${r.risk.toFixed(1)}%`, r.risk > 3 ? "down" : "");
    add("Close", `\u20B9${r.close.toFixed(2)}`);
    add("3-month run-up", `${r.mom}%`);
    add("Off high", `${r.off}%`);
    if (r.rs !== null) add("RS vs Nifty 3M", `${r.rs >= 0 ? "+" : ""}${r.rs.toFixed(1)}`, r.rs >= 0 ? "up" : "down");
    add("ADR", `${r.adr}%`);
    add("Turnover 20d", `\u20B9${r.turn} Cr`);
    $("cwNote").textContent = r.setup === "C"
      ? "Sharp fall, then a big up day on heavy volume (the \u201Cfalling knife\u201D he bought on confirmation). Riskier: smaller size, and only above the trigger."
      : r.setup === "A"
      ? `Tight ${r.base}% 10-day base near the high, volume ${r.volDry.toFixed(2)}\u00D7 average. Plan: buy only if it trades above the trigger; skip if it opens far above.`
      : `Pulled back into a rising 21 EMA (\u20B9${r.ema21.toFixed(2)}) on lighter volume. Plan: buy only if it turns up through the trigger.`;
    mark = { lines: [{ price: r.trigger, label: "Buy above", color: "rgb(18,140,51)" }, { price: r.sl, label: `Stop ${r.stopType}`, color: "rgb(217,26,26)" }] };
  } else if (r.mode === "learned") {
    add("Similarity", `${r.sim}% of learned rules`, r.sim >= 95 ? "up" : "");
    if (r.like) add("Looks most like", r.like);
    add("Trigger", `\u20B9${r.trigger.toFixed(2)}`);
    add("Stop 2%", `\u20B9${r.sl.toFixed(2)}`);
    add("Or stop LOD", `\u20B9${r.todayLow.toFixed(2)} (today's low)`);
    add("Close", `\u20B9${r.close.toFixed(2)}`);
    add("Run-up 3M", `${r.f.mom.toFixed(0)}%`);
    if (r.f.rs !== null) add("RS vs Nifty", `${r.f.rs >= 0 ? "+" : ""}${r.f.rs.toFixed(1)}`, r.f.rs >= 0 ? "up" : "down");
    add("5-day range", `${r.f.tight5.toFixed(1)}%`);
    add("Volume (today)", `${r.f.volDay.toFixed(2)}\u00D7 avg`);
    $("cwNote").textContent = r.misses.length ? `Outside the learned range: ${r.misses.join(", ")}` : "Inside the learned range on every rule.";
    mark = { lines: [{ price: r.trigger, label: "Trigger", color: "rgb(18,140,51)" }, { price: r.sl, label: "SL 2%", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "vcp2") {
    add("Grade", r.near ? `Near miss (${r.near})` : `${r.grade} \u00B7 ${r.score}/100`, r.grade === "A" ? "up" : "");
    add("Status", r.status, r.breakout ? "up" : "");
    add("Pivot", `\u20B9${r.pivot.toFixed(2)}`);
    add("Stop-loss", `\u20B9${r.sl.toFixed(2)}`);
    add("Risk from pivot", `${r.risk.toFixed(1)}%`);
    add("Close", `\u20B9${r.close.toFixed(2)} (${r.dist <= 0 ? Math.abs(r.dist).toFixed(1) + "% above" : r.dist.toFixed(1) + "% below"})`);
    add("Contractions", r.depths.map(d => d.toFixed(0) + "%").join(" \u2192 "));
    if (r.rsRank !== null) add("RS rank", String(r.rsRank), r.rsRank >= 80 ? "up" : "");
    else if (r.rsNifty !== null) add("vs Nifty 6M", `${r.rsNifty >= 0 ? "+" : ""}${r.rsNifty.toFixed(1)}`, r.rsNifty >= 0 ? "up" : "down");
    add("Volume 10d/50d", `${r.volRatio.toFixed(2)}\u00D7`);
    $("cwNote").textContent = `${r.baseWeeks}-week base after a ${r.priorUp}% run-up \u00B7 last 5 days ${r.tight5}% range \u00B7 final contraction volume ${r.contrVol.toFixed(2)}\u00D7 base average \u00B7 ${r.off52}% off 52-week high${r.tt ? " \u00B7 Trend Template \u2713" : ""}`;
    mark = { lines: [{ price: r.pivot, label: "Pivot", color: "rgb(124,58,237)" }, { price: r.sl, label: "SL", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "tbase") {
    add("In", r.lane === "TRIGGERED" ? "Triggered today \u2014 already moved, grading only" : "Pool (pre-breakout)", r.lane === "POOL" ? "up" : "");
    add("VCP points / template", `${r.vcpPoints}/5 \u00B7 ${r.score}/6`, r.vcpPoints === 5 ? "up" : "");
    add("Pivot20 (trigger)", `\u20B9${r.pivot20.toFixed(2)} \u00B7 ${r.distPivot}%`);
    add("Below 52-week high", `${r.pct52wh}%`);
    add("Range 10 / 20 / 40", `${r.range10}% / ${r.range20}% / ${r.range40}% (contr ${r.contr10_20}, ${r.contr20_40})`);
    add("ATR 5/20 \u00B7 Vol 5/50", `${r.atrRatio} \u00B7 ${r.volRatio}`);
    add("Ret 20 / 60 / 126", `${r.ret20}% / ${r.ret60}% / ${r.ret126}%`);
    add("15-session low", `\u20B9${r.low15.toFixed(2)}`);
    add("Turnover (median 50d)", `\u20B9${r.turnoverCr} Cr${r.lowFloat ? " \u00B7 low-float style" : ""}`);
    $("cwNote").textContent = "Educational watchlist, not a signal to buy: most such stocks will not break out soon, or at all. Breakouts can fail; low-liquidity stocks can gap through stop levels.";
    mark = { lines: [{ price: r.pivot20, label: "Pivot", color: "rgb(124,58,237)" }, { price: r.low15, label: "15d low", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "rvol") {
    add("Breakout day", `${fmtD(r.bDate)}${r.days ? ` (${r.days}d ago)` : " (today)"}`);
    add("Day move", `+${r.move.toFixed(1)}%`, "up");
    add("Rel. volume", `${r.rvol.toFixed(1)}\u00D7 50-day avg`);
    add("Breakout level", `\u20B9${r.level.toFixed(2)}`);
    add("Stop-loss", `\u20B9${r.sl.toFixed(2)} (day low)`);
    add("Risk", `${r.risk.toFixed(1)}%`);
    add("Close", `\u20B9${r.close.toFixed(2)}`, r.held ? "up" : "down");
    add("Turnover 20d", `\u20B9${r.turn.toFixed(1)} Cr`);
    $("cwNote").textContent = `Base: ${r.depth.toFixed(0)}% deep before the breakout \u00B7 closed in the top ${100 - r.pos}% of the day's range${r.held ? "" : " \u00B7 now back inside the base"}`;
    mark = { dotDate: r.bDate, lines: [{ price: r.level, label: "Breakout", color: "rgb(147,51,234)" }, { price: r.sl, label: "SL", color: "rgb(217,26,26)" }] };
  } else if (r.mode === "india") {
    add("Entry", `\u20B9${r.entry.toFixed(2)}`);
    add("Stop-loss", `\u20B9${r.sl.toFixed(2)}`);
    add("Risk", `${r.risk.toFixed(1)}%`);
    add("Close", `\u20B9${r.close.toFixed(2)}`, r.dist <= 0 ? "up" : "");
    add("Momentum 3M", `${r.mom}%`);
    if (r.rs !== null) add("RS vs Nifty 3M", `${r.rs >= 0 ? "+" : ""}${r.rs.toFixed(1)}`, r.rs >= 0 ? "up" : "down");
    add("ADR", `${r.adr.toFixed(1)}%`);
    add("Turnover 20d", `\u20B9${r.turn.toFixed(1)} Cr`);
    $("cwNote").textContent = `${r.tags.join(" \u00B7 ")} \u00B7 ${r.off52.toFixed(1)}% off 52-week high`;
    mark = { lines: [{ price: r.entry, label: "Entry", color: "rgb(18,140,51)" }, { price: r.sl, label: "SL", color: "rgb(217,26,26)" }] };
  } else {
    add("Pivot", `\u20B9${r.pivot.toFixed(2)}`);
    add("Close", `\u20B9${r.close.toFixed(2)}`);
    add("From pivot", r.dist <= 0 ? `${Math.abs(r.dist).toFixed(1)}% above` : `${r.dist.toFixed(1)}% below`, r.dist <= 0 ? "up" : "");
    add("Contractions", r.depths.map(d => d.toFixed(0) + "%").join(" \u2192 "));
    add("Volume 10d/50d", `${r.volRatio.toFixed(2)}\u00D7`);
    $("cwNote").textContent = r.trend ? "Stage 2 trend template: passed" : "Trend template: not checked";
    mark = { price: r.pivot, label: "Pivot" };
  }
  $("cwStatus").textContent = "Loading chart\u2026"; $("cwStatus").hidden = false;
  $("cwFresh").textContent = "Fetching latest data\u2026";
  const data = await getCharts(sym, force);
  if (token !== cwToken) return;
  const lastD = data.d.length ? data.d[data.d.length - 1] : null;
  $("cwFresh").textContent = `Data as of ${hhmm(data.at)}${lastD ? ` \u00B7 last candle ${fmtD(ymd(lastD.date))}` : ""}`;
  drawCw(sym, data, mark);
  $("cwStatus").hidden = !(data.d.length === 0 && data.w.length === 0);
  $("cwStatus").textContent = noDataMsg(sym);
  [1, -1].forEach(k => { const s2 = cwSrc.symbols[(cwIndex + k + n) % n]; if (s2 && s2 !== sym) getCharts(s2).catch(() => {}); });
}

/* ───────── Chart window: Daily / Weekly / Both, and landscape ─────────
 * View choice is remembered. In landscape (the phone turned, or the ⟳ Landscape button, which
 * rotates the window for phones with rotation lock) each chart is drawn at the screen's shape
 * and fills the height, so the candles are wider. */
let cwLast = null;
const cwView = () => { try { return localStorage.getItem("gc:cwView") || "both"; } catch { return "both"; } };
function cwLand() {
  const rot = $("chartWin").classList.contains("rot") && innerHeight > innerWidth;
  return { rot, land: rot || innerWidth > innerHeight, w: rot ? innerHeight : innerWidth, h: rot ? innerWidth : innerHeight };
}
function applyCwView() {
  const v = cwView(), L = cwLand();
  $("chartWin").classList.toggle("land", L.land);
  document.querySelectorAll("#cwView button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === v)));
  ["D", "W"].forEach(k => { const on = v === "both" || v === k.toLowerCase(); $("cwLab" + k).hidden = $(k === "D" ? "cwDaily" : "cwWeekly").hidden = !on; });
  $("cwRot").setAttribute("aria-pressed", String($("chartWin").classList.contains("rot")));
}
function drawCw(sym, data, mark) {
  cwLast = { sym, data, mark };
  applyCwView();
  const L = cwLand(), v = cwView();
  // landscape: match the screen's shape (height left after the top bar), 800 to 1500 wide
  const bar = ($("chartWin").querySelector(".cwbar").offsetHeight || 44) + ($("chartWin").querySelector(".cwfresh").offsetHeight || 32);
  const w = L.land ? Math.max(800, Math.min(1500, Math.round(CH * (L.w - 16) / Math.max(200, L.h - bar - 22)))) : 800;
  const keep = CW; CW = w;
  try {
    for (const [id, iv, c, bars] of [["cwDaily", "D", data.d, dailyBars()], ["cwWeekly", "W", data.w, weeklyBars()]]) {
      if (v !== "both" && v !== iv.toLowerCase()) continue;
      const cv = $(id);
      cv.width = CW * SCALE; cv.height = CH * SCALE;
      drawAnyChart(cv, sym, iv, c, bars, mark);
    }
  } finally { CW = keep; }
}
function redrawCw() { if (cwLast && !$("chartWin").hidden) drawCw(cwLast.sym, cwLast.data, cwLast.mark); }
document.querySelectorAll("#cwView button").forEach(b => (b.onclick = () => {
  try { localStorage.setItem("gc:cwView", b.dataset.v); } catch {}
  redrawCw(); $("cwBody").scrollTop = 0;
}));
$("cwRot").onclick = async () => {
  const win = $("chartWin");
  if (win.classList.contains("rot") || document.fullscreenElement) {
    win.classList.remove("rot");
    if (document.fullscreenElement) { try { screen.orientation.unlock(); } catch {} document.exitFullscreen().catch(() => {}); }
  } else if (innerHeight > innerWidth) {
    // Android / Chrome: real landscape in full screen; iPhone / iPad: rotate the window itself
    let locked = false;
    try { if (win.requestFullscreen && screen.orientation && screen.orientation.lock) { await win.requestFullscreen(); await screen.orientation.lock("landscape"); locked = true; } }
    catch { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
    if (!locked) win.classList.add("rot");
  }
  setTimeout(redrawCw, 250);
};
{ let t = null; const re = () => { clearTimeout(t); t = setTimeout(redrawCw, 200); };
  addEventListener("resize", re); addEventListener("orientationchange", re); }

$("cwPrev").onclick = () => showChartAt(cwIndex - 1);
$("cwRefresh").onclick = () => showChartAt(cwIndex, true);
$("cwNext").onclick = () => showChartAt(cwIndex + 1);
$("cwClose").onclick = () => { if (history.state && history.state.chartWin) history.back(); else closeChartWin(); };
document.addEventListener("keydown", e => {
  if ($("chartWin").hidden) return;
  if (e.key === "ArrowRight") showChartAt(cwIndex + 1);
  else if (e.key === "ArrowLeft") showChartAt(cwIndex - 1);
  else if (e.key === "Escape") $("cwClose").click();
});
// Swipe left / right on the charts
(() => {
  let x0 = null, y0 = null;
  const body = $("cwBody");
  body.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  body.addEventListener("touchend", e => {
    if (x0 === null) return;
    let dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (cwLand().rot) [dx, dy] = [dy, -dx];
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) showChartAt(cwIndex + (dx < 0 ? 1 : -1));
    x0 = null;
  }, { passive: true });
})();

$("clearSaved").onclick = async () => {
  if (!confirm("Delete all saved PDFs from this browser?")) return;
  await DB.clear(); renderSaved();
};

/* ───────── Generate (port of startGeneration) ─────────
 * Works part by part: fetch → draw → build that PDF → save it → free memory → next part.
 */
$("go").onclick = () => generate();
async function generate(override, opts = {}) {
  if (chartStyle() === "ms") await loadFundamentals();
  const groups = opts.groups && opts.groups.length ? opts.groups : null;     // [{ name, symbols }] -> one PDF each
  const stocks = groups ? groups.flatMap(g => g.symbols) : (override || filteredStocks());
  if (!stocks.length || state.busy) return;
  state.busy = true; refresh();
  $("errors").hidden = true;
  $("progress").hidden = false;
  let wakeLock = null;
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
  try { await DB.clear(); } catch {}
  state.memOnly = [];
  await renderSaved();

  const dBarsN = dailyBars(), wBarsN = weeklyBars();
  $("dBars").value = dBarsN; $("wBars").value = wBarsN;
  const splitOn = document.querySelector('input[name="split"]:checked').value === "split";
  const PART_SIZE = splitOn ? Math.max(1, parseInt($("splitN").value, 10) || 150) : stocks.length;
  const parts = groups ? groups.length : Math.ceil(stocks.length / PART_SIZE);
  const fileSafe = t => String(t).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_").slice(0, 40) || "Watchlist";
  const canvas = document.createElement("canvas");
  canvas.width = CW * SCALE; canvas.height = CH * SCALE;
  const noData = [];
  let done = 0;
  const setP = t => { $("bar").style.width = `${(done / stocks.length) * 100}%`; $("ptext").textContent = t; };
  setP("Fetching data...");

  for (let p = 0; p < parts; p++) {
    const chunk = groups ? groups[p].symbols : stocks.slice(p * PART_SIZE, (p + 1) * PART_SIZE);
    const doc = new jspdf.jsPDF({ unit: "pt", format: [PW, PH], orientation: "portrait", compress: true });
    let first = true;
    const pageStocks = [], pageCloses = [];
    for (let b = 0; b < chunk.length; b += BATCH_SIZE) {
      const batch = chunk.slice(b, b + BATCH_SIZE);
      const data = await Promise.all(batch.map(async s => [s, await fetchCandles(s, "D"), await fetchCandles(s, "W")]));
      for (const [s, d, w] of data) {
        const lastD = d.length ? d[d.length - 1] : null;
        pageStocks.push(s);
        pageCloses.push(lastD ? { close: lastD.close, date: ymd(lastD.date) } : null);
        const okD = drawAnyChart(canvas, s, "D", d, dBarsN);
        const di = canvas.toDataURL("image/jpeg", 0.85);
        const okW = drawAnyChart(canvas, s, "W", w, wBarsN);
        const wi = canvas.toDataURL("image/jpeg", 0.85);
        if (!okD && !okW) noData.push(s);
        if (!first) doc.addPage([PW, PH], "portrait");
        first = false;
        pdfPage(doc, s, di, wi, dBarsN, wBarsN, opts.notes && opts.notes[s]);   // page goes straight into the PDF; images aren't kept
      }
      done += batch.length;
      setP(`Processed ${done}/${stocks.length} stocks${parts > 1 ? ` (PDF ${p + 1} of ${parts})` : ""}...`);
    }
    setP(`Saving PDF${parts > 1 ? ` ${p + 1} of ${parts}` : ""}...`);
    await new Promise(r => setTimeout(r, 30));
    const name = groups ? `${fileSafe(groups[p].name)}_${ymd(new Date())}.pdf` : parts > 1 ? `GaneshCharts_part${p + 1}_of_${parts}.pdf` : "GaneshCharts.pdf";
    const from = p * PART_SIZE + 1, to = p * PART_SIZE + chunk.length;
    const blob = doc.output("blob");
    try {
      await DB.put({ name, order: p, stocks: pageStocks, closes: pageCloses, label: groups ? `${groups[p].name} \u00B7 ${chunk.length} stocks` : parts > 1 ? (from === to ? `Stock ${from}` : `Stocks ${from}\u2013${to}`) : `${chunk.length} stocks`, blob });
    } catch {
      // Storage full/blocked: keep it in this page only
      state.memOnly = (state.memOnly || []).concat({ name, blob });
    }
    await renderSaved();
  }

  setP(`Done. ${stocks.length} stocks in ${parts} PDF${parts > 1 ? "s" : ""}. Tap View or Save below.`);
  if (noData.length) { $("errors").hidden = false; $("errors").textContent = `No data for: ${noData.join(", ")}`; }
  try { wakeLock?.release(); } catch {}
  state.busy = false; refresh();
}

/* ───────── VCP scanner (Minervini volatility contraction pattern) ─────────
 * Rules (adjustable in the card):
 *  1. Trend template: close > SMA50 > SMA150 > SMA200, SMA200 rising over 1 month,
 *     close within 25% of the 52-week high and 30%+ above the 52-week low.
 *  2. Base: from the highest swing high in the lookback, 2+ pullbacks, each shallower than the last.
 *  3. Final contraction tight; volume dry-up (10-day avg vs 50-day avg).
 *  4. Close near the pivot (top of the last contraction).
 */
const VCP_KEY = "gc:vcp";
let vcp = { results: [], scanned: 0, universe: "", at: null };
try { vcp = JSON.parse(localStorage.getItem(VCP_KEY) || "null") || vcp; } catch {}
let vcpStop = false, vcpBusy = false;

function smaAt(arr, end, w) {
  if (end - w + 1 < 0) return NaN;
  let s = 0;
  for (let k = end - w + 1; k <= end; k++) s += arr[k];
  return s / w;
}

// Swing points: a new swing needs a reversal of at least `pct` from the running extreme
function zigzag(H, L, start, end, pct) {
  // A bar that makes a new extreme can't also be the reversal bar (wide bars would fake swings)
  const piv = [];
  let dir = 0, hi = start, lo = start;
  for (let i = start + 1; i <= end; i++) {
    if (dir === 0) {
      if (H[i] > H[hi]) hi = i;
      if (L[i] < L[lo]) lo = i;
      if (hi > lo && i > lo && H[hi] >= L[lo] * (1 + pct)) { piv.push({ t: "L", i: lo }); dir = 1; }
      else if (lo > hi && i > hi && L[lo] <= H[hi] * (1 - pct)) { piv.push({ t: "H", i: hi }); dir = -1; }
    } else if (dir === 1) {
      if (H[i] > H[hi]) { hi = i; continue; }
      if (L[i] <= H[hi] * (1 - pct)) {
        piv.push({ t: "H", i: hi }); dir = -1;
        lo = hi + 1; for (let k = hi + 1; k <= i; k++) if (L[k] < L[lo]) lo = k;
      }
    } else {
      if (L[i] < L[lo]) { lo = i; continue; }
      if (H[i] >= L[lo] * (1 + pct)) {
        piv.push({ t: "L", i: lo }); dir = 1;
        hi = lo + 1; for (let k = lo + 1; k <= i; k++) if (H[k] > H[hi]) hi = k;
      }
    }
  }
  if (dir === 1) piv.push({ t: "H", i: hi, tent: true });
  else if (dir === -1) piv.push({ t: "L", i: lo, tent: true });
  return piv;
}

/* ── Solid VCP (Minervini volatility contraction pattern) ──
 * 1. Trend Template (all 8 points) + RS rank vs the scanned universe (IBD-style weighted 12-month).
 * 2. Prior uptrend of 30%+ into the base high.
 * 3. Base 3+ weeks; 2–6 contractions, each shallower than the last, with higher lows;
 *    swing size adapts to each stock's volatility (ADR).
 * 4. Final contraction tight (≤10%), tight last 5 days, volume drying up.
 * 5. Close near the pivot (top of the final contraction), or just broken out on volume.
 * Every match gets a 0–100 quality score and an A / B / C grade. */
function vcpSettings() {
  return {
    trend: $("vTrend").checked,
    priorUp: clampInt($("vPrior").value, 0, 300, 30),
    rsOn: $("vRsOn").checked,
    rsMin: clampInt($("vRs").value, 1, 99, 70),
    lookback: +$("vLook").value,
    minC: clampInt($("vMinC").value, 2, 6, 2),
    maxFirst: clampInt($("vMaxFirst").value, 5, 60, 35),
    maxLast: clampInt($("vMaxLast").value, 2, 30, 10),
    higherLows: $("vHL").checked,
    tight5: clampInt($("vTight5").value, 2, 30, 8),
    maxDist: clampInt($("vDist").value, 1, 25, 8),
    volOn: $("vVol").checked,
    volMax: Math.max(0.2, Math.min(1.5, parseFloat($("vVolMax").value) || 0.8)),
    minTurnover: Math.max(0, parseFloat($("vTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("vMinPrice").value) || 0),
    nearMiss: $("vNear").checked,
  };
}

// IBD-style relative strength score: weighted 3/6/9/12-month performance
function rsScoreOf(C) {
  const n = C.length, last = n - 1;
  if (n < 253) return null;
  const r = k => C[last] / C[last - k] - 1;
  return 0.4 * r(63) + 0.2 * r(126) + 0.2 * r(189) + 0.2 * r(252);
}

/* Every rule is checked and failures are collected (instead of stopping at the first one),
 * so the scan can report why stocks were filtered out and optionally show near misses.
 * The base is read at three swing sizes (fine → coarse) and the cleanest reading is used,
 * so small wiggles inside a pullback don't break an otherwise good VCP. */
const VCP_RULES = {
  liq: "Price / turnover too low", data: "Not enough history", trend: "Trend Template",
  base: "No clear base (needs 2+ pullbacks)", prior: "Prior run-up too small", shrink: "Pullbacks not getting smaller",
  first: "First pullback too deep", last: "Final pullback too deep", lows: "Lows not rising",
  tight: "Last 5 days not tight", far: "Too far below pivot", ext: "Extended above pivot",
  vol: "Volume not drying up", rs: "RS too weak",
};

function readBase(H, L, start, last, pct) {
  const piv = zigzag(H, L, start, last, pct);
  let baseK = -1;
  piv.forEach((p, k) => { if (p.t === "H" && !p.tent && (baseK < 0 || H[p.i] > H[piv[baseK].i])) baseK = k; });
  if (baseK < 0) return null;
  const depths = [], troughs = [];
  let pivot = null, pivotIdx = -1;
  for (let k = baseK; k < piv.length - 1; k++) {
    if (piv[k].t !== "H" || piv[k + 1].t !== "L") continue;
    const ph = H[piv[k].i], tl = L[piv[k + 1].i];
    depths.push((ph - tl) / ph * 100);
    troughs.push(tl);
    pivot = ph; pivotIdx = piv[k].i;
  }
  if (depths.length < 2) return null;
  return { baseIdx: piv[baseK].i, depths, troughs, pivot, pivotIdx, pct };
}

function analyseVcp(c, cfg, niftyMap) {
  const n = c.length;
  if (n < 260) return { fails: ["data"] };
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low), V = c.map(x => x.volume);
  const last = n - 1, close = C[last];
  let turn = 0;
  for (let k = n - 20; k < n; k++) turn += C[k] * V[k];
  turn = turn / 20 / 1e7;
  if (close < cfg.minPrice || turn < cfg.minTurnover) return { fails: ["liq"] };

  const fails = [];
  // Trend Template
  const s50 = smaAt(C, last, 50), s150 = smaAt(C, last, 150), s200 = smaAt(C, last, 200), s200b = smaAt(C, last - 22, 200);
  let hi52 = -Infinity, lo52 = Infinity;
  for (let k = n - 252; k < n; k++) { hi52 = Math.max(hi52, H[k]); lo52 = Math.min(lo52, L[k]); }
  const tt = close > s150 && close > s200 && s150 > s200 && s200 > s200b && s50 > s150 && s50 > s200 && close > s50 && close >= lo52 * 1.3 && close >= hi52 * 0.75;
  if (cfg.trend && !tt) fails.push("trend");

  let adr = 0;
  for (let k = n - 20; k < n; k++) adr += (H[k] / L[k] - 1) * 100;
  adr /= 20;
  const basePct = Math.min(0.08, Math.max(0.03, adr * 1.2 / 100));
  const start = Math.max(1, n - cfg.lookback);

  // Read the base at three swing sizes; keep the reading with the fewest structural failures
  const structFails = b => {
    const f = [];
    if (last - b.baseIdx < 15) f.push("base");
    for (let k = 1; k < b.depths.length; k++) if (b.depths[k] >= b.depths[k - 1]) { f.push("shrink"); break; }
    if (b.depths[0] > cfg.maxFirst) f.push("first");
    if (b.depths[b.depths.length - 1] > cfg.maxLast) f.push("last");
    if (cfg.higherLows) for (let k = 1; k < b.troughs.length; k++) if (b.troughs[k] < b.troughs[k - 1] * 0.99) { f.push("lows"); break; }
    if (b.depths.length > 6) f.push("base");
    return f;
  };
  let best = null, bestF = null;
  for (const p of [...new Set([basePct, Math.max(basePct, 0.05), 0.08].map(x => Math.round(x * 1000) / 1000))]) {
    const b = readBase(H, L, start, last, p);
    if (!b || b.depths.length < cfg.minC) continue;
    const f = structFails(b);
    if (!best || f.length < bestF.length) { best = b; bestF = f; }
    if (!f.length) break;
  }
  if (!best) return { fails: [...fails, "base"], tt };
  fails.push(...bestF);

  const { baseIdx, depths, pivot, pivotIdx } = best;
  let preLow = Infinity;
  for (let k = Math.max(0, baseIdx - 126); k <= baseIdx; k++) preLow = Math.min(preLow, L[k]);
  const priorUp = (H[baseIdx] / preLow - 1) * 100;
  if (priorUp < cfg.priorUp) fails.push("prior");

  let h5 = -Infinity, l5 = Infinity;
  for (let k = n - 5; k < n; k++) { h5 = Math.max(h5, H[k]); l5 = Math.min(l5, L[k]); }
  const tight5 = (h5 - l5) / close * 100;
  const v10 = smaAt(V, last, 10), v50 = smaAt(V, last, 50);
  const volRatio = v50 > 0 ? v10 / v50 : 1;
  let baseVol = 0, lastVol = 0;
  for (let k = baseIdx; k <= last; k++) baseVol += V[k];
  baseVol /= (last - baseIdx + 1);
  for (let k = pivotIdx; k <= last; k++) lastVol += V[k];
  lastVol /= (last - pivotIdx + 1);
  const contrVol = baseVol > 0 ? lastVol / baseVol : 1;

  const dist = (pivot - close) / pivot * 100;
  const breakout = close > pivot;
  const volBreak = breakout && V[last] >= 1.4 * v50;
  if (dist > cfg.maxDist) fails.push("far");
  if (dist < -5) fails.push("ext");
  if (!breakout && tight5 > cfg.tight5) fails.push("tight");
  // dry-up: either recent volume or the final contraction's volume is light
  if (cfg.volOn && !volBreak && volRatio > cfg.volMax && contrVol > cfg.volMax) fails.push("vol");

  let sl = Infinity;
  for (let k = pivotIdx; k <= last; k++) sl = Math.min(sl, L[k]);
  const risk = (pivot - sl) / pivot * 100;
  let rsNifty = null;
  if (niftyMap && niftyMap.size) {
    const k0 = n - 127;
    const n0 = niftyMap.get(ymd(c[k0].date)), n1 = niftyMap.get(ymd(c[last].date));
    if (n0 && n1) rsNifty = ((C[last] / C[k0]) - (n1 / n0)) * 100;
  }
  return {
    fails, mode: "vcp2", close, date: ymd(c[last].date),
    depths: depths.map(d => Math.round(d * 10) / 10), pivot, sl, risk: Math.round(risk * 10) / 10,
    dist: Math.round(dist * 10) / 10, breakout, volBreak, tight5: Math.round(tight5 * 10) / 10,
    volRatio: Math.round(volRatio * 100) / 100, contrVol: Math.round(contrVol * 100) / 100,
    baseWeeks: Math.round((last - baseIdx) / 5), priorUp: Math.round(priorUp), tt, adr: Math.round(adr * 10) / 10,
    off52: Math.round((1 - close / hi52) * 1000) / 10, turn: Math.round(turn * 10) / 10,
    rsScore: rsScoreOf(C), rsNifty: rsNifty === null ? null : Math.round(rsNifty * 10) / 10,
    lastVolX: v50 > 0 ? Math.round(V[last] / v50 * 10) / 10 : 1, swing: Math.round(best.pct * 100),
  };
}

// RS rank (1–99) from the scanned universe, then the quality score and grade
function finalizeVcp(found, allRs, cfg) {
  const sorted = allRs.filter(x => x !== null).sort((a, b) => a - b);
  const useRank = sorted.length >= 60;
  const out = [];
  for (const r0 of found) {
    if (r0.mode !== "vcp2") { out.push(r0); continue; }
    const r = { ...r0, fails: [...(r0.fails || [])] };
    let rsRank = null;
    if (useRank && r.rsScore !== null) {
      let lo = 0, hi = sorted.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= r.rsScore) lo = m + 1; else hi = m; }
      rsRank = Math.max(1, Math.min(99, Math.round(lo / sorted.length * 99)));
    }
    if (cfg.rsOn) {
      if ((rsRank !== null && rsRank < cfg.rsMin) || (rsRank === null && r.rsNifty !== null && r.rsNifty < 0)) r.fails.push("rs");
    }
    if (r.fails.length > (cfg.nearMiss ? 1 : 0)) continue;
    const nC = r.depths.length, ld = r.depths[nC - 1];
    let score = Math.min(3, nC - 1) * 8;
    score += ld <= 3 ? 20 : ld <= 6 ? 15 : ld <= 10 ? 8 : 3;
    score += r.volRatio <= 0.5 ? 15 : r.volRatio <= 0.7 ? 10 : r.volRatio <= 0.85 ? 5 : 0;
    score += r.contrVol <= 0.7 ? 5 : 0;
    score += rsRank !== null ? Math.max(0, Math.min(20, (rsRank - 50) / 50 * 20)) : (r.rsNifty !== null && r.rsNifty > 0 ? 10 : 0);
    score += r.volBreak ? 12 : r.dist <= 2 && r.dist >= 0 ? 10 : r.dist <= 5 ? 6 : 2;
    score += r.off52 <= 10 ? 6 : 0;
    let regular = true;
    for (let k = 1; k < nC; k++) if (r.depths[k] > r.depths[k - 1] * 0.75) regular = false;
    if (regular) score += 5;
    score = Math.round(Math.min(100, score));
    const grade = score >= 70 ? "A" : score >= 50 ? "B" : "C";
    const status = r.volBreak ? "Breakout on volume" : r.breakout ? "Above pivot, light volume" : "Setting up";
    const near = r.fails.length ? VCP_RULES[r.fails[0]] : null;
    out.push({ ...r, rsRank, score: near ? Math.min(score, 49) : score, grade: near ? "\u2248" : grade, status, near });
  }
  return out;
}

/* India momentum + tightness scan, in the spirit of Manas Arora (momentum burst after
 * contraction, RS vs Nifty, volume dry-up, around the 21 EMA) and Ankur Patel
 * (2-day inside bar). These are public descriptions of their styles, not their exact rules. */
function emaSeries(arr, p) {
  const k = 2 / (p + 1), out = new Array(arr.length);
  let e = arr[0];
  for (let i = 0; i < arr.length; i++) { e = i ? arr[i] * k + e * (1 - k) : arr[0]; out[i] = e; }
  return out;
}

function indiaSettings() {
  return {
    minTurnover: Math.max(0, parseFloat($("iTurn").value) || 0),     // ₹ crore, 20-day average
    minPrice: Math.max(0, parseFloat($("iMinPrice").value) || 0),
    mom: clampInt($("iMom").value, 0, 300, 30),                       // % run-up in last 3 months
    rsOn: $("iRsOn").checked,
    rsMin: parseFloat($("iRs").value) || 0,                           // % points vs Nifty, 3 months
    near52: clampInt($("iNear52").value, 1, 60, 20),
    trendOn: $("iTrend").checked,
    maxAbove: clampInt($("iAbove").value, 1, 40, 8),                  // % above 21 EMA
    tight: clampInt($("iTight").value, 2, 30, 8),                     // 5-day range %
    adrMin: Math.max(0, parseFloat($("iAdr").value) || 0),
    volOn: $("iVol").checked,
    ib: $("iIb").value,                                               // any | 1 | 2
  };
}

function analyseIndia(c, niftyMap, cfg) {
  const n = c.length;
  if (n < 80) return null;
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low), V = c.map(x => x.volume);
  const last = n - 1, close = C[last];
  if (close < cfg.minPrice) return null;

  // Liquidity: 20-day average turnover in ₹ crore
  let turn = 0;
  for (let k = n - 20; k < n; k++) turn += C[k] * V[k];
  turn = turn / 20 / 1e7;
  if (turn < cfg.minTurnover) return null;

  // ADR% (20) and 5-day tightness
  let adr = 0;
  for (let k = n - 20; k < n; k++) adr += (H[k] / L[k] - 1) * 100;
  adr /= 20;
  if (adr < cfg.adrMin) return null;
  let h5 = -Infinity, l5 = Infinity;
  for (let k = n - 5; k < n; k++) { h5 = Math.max(h5, H[k]); l5 = Math.min(l5, L[k]); }
  const tight = (h5 - l5) / close * 100;
  if (tight > cfg.tight) return null;

  // Momentum: best run-up inside the last ~3 months (low → later high)
  let mom = 0, minL = Infinity;
  for (let k = Math.max(0, n - 63); k < n; k++) { minL = Math.min(minL, L[k]); mom = Math.max(mom, (H[k] / minL - 1) * 100); }
  if (mom < cfg.mom) return null;

  // Near the 52-week high
  let hi52 = -Infinity;
  for (let k = Math.max(0, n - 252); k < n; k++) hi52 = Math.max(hi52, H[k]);
  const off52 = (1 - close / hi52) * 100;
  if (off52 > cfg.near52) return null;

  // Trend: close > 21 EMA > 50 EMA, 21 EMA rising, not extended
  const e21 = emaSeries(C, 21), e50 = emaSeries(C, 50);
  const above = (close / e21[last] - 1) * 100;
  if (cfg.trendOn && !(close > e21[last] && e21[last] > e50[last] && e21[last] > e21[last - 5])) return null;
  if (above > cfg.maxAbove) return null;

  // Relative strength vs Nifty over 3 months (percentage points)
  let rs = null;
  if (niftyMap && niftyMap.size) {
    const k0 = n - 64;
    const n0 = niftyMap.get(ymd(c[k0].date)), n1 = niftyMap.get(ymd(c[last].date));
    if (n0 && n1) rs = ((C[last] / C[k0]) - (n1 / n0)) * 100;
  }
  if (cfg.rsOn && rs !== null && rs < cfg.rsMin) return null;

  // Volume dry-up: today's volume below its 10-day average
  const v10 = smaAt(V, last, 10), v50 = smaAt(V, last, 50);
  const volDry = V[last] < v10;
  if (cfg.volOn && !volDry) return null;

  // Inside bars (Ankur Patel's 2-day pattern = two consecutive inside bars)
  const inside = k => H[k] < H[k - 1] && L[k] > L[k - 1];
  const ib = inside(last) && inside(last - 1) ? 2 : inside(last) ? 1 : 0;
  if (cfg.ib === "1" && ib < 1) return null;
  if (cfg.ib === "2" && ib < 2) return null;

  // Trigger levels: inside bar → prior bar's high / low; otherwise the 5-day range
  const entry = ib ? H[last - 1] : h5;
  const sl = ib ? L[last - 1] : l5;
  const risk = (entry - sl) / entry * 100;
  const tags = [];
  if (ib === 2) tags.push("IB2"); else if (ib === 1) tags.push("IB");
  tags.push(`Tight ${tight.toFixed(1)}%`);
  if (rs !== null) tags.push(`RS ${rs >= 0 ? "+" : ""}${rs.toFixed(0)}`);
  tags.push(`Mom ${mom.toFixed(0)}%`);
  if (volDry) tags.push("Vol dry");
  return {
    mode: "india", close, date: ymd(c[last].date), entry, sl, risk: Math.round(risk * 10) / 10,
    dist: Math.round((entry - close) / entry * 1000) / 10, mom: Math.round(mom), rs: rs === null ? null : Math.round(rs * 10) / 10,
    adr: Math.round(adr * 10) / 10, tight: Math.round(tight * 10) / 10, turn: Math.round(turn * 10) / 10,
    off52: Math.round(off52 * 10) / 10, ib, volRatio: v50 > 0 ? Math.round(V[last] / v50 * 100) / 100 : 1, tags,
  };
}

/* Relative-volume breakout ("purple dot" style): a strong up day on unusually high volume
 * that closes above a recent base. Community versions of the purple dot flag bullish bars
 * with a big % move on heavy volume; here we add relative volume and a base breakout. */
function rvolSettings() {
  return {
    within: clampInt($("rWithin").value, 1, 10, 1),       // breakout day within the last N sessions
    move: Math.max(0, parseFloat($("rMove").value) || 0),  // % up on the day
    rvol: Math.max(1, parseFloat($("rRvol").value) || 2),  // volume ÷ 50-day average
    minVol: Math.max(0, parseFloat($("rMinVol").value) || 0) * 1e5,   // lakh shares
    base: clampInt($("rBase").value, 5, 120, 20),          // base length (sessions)
    baseMax: clampInt($("rBaseMax").value, 3, 60, 25),     // base depth %
    closePos: clampInt($("rClose").value, 0, 100, 50),     // close in top X% of the day's range
    trendOn: $("rTrend").checked,
    minTurnover: Math.max(0, parseFloat($("rTurn").value) || 0),
    minPrice: Math.max(0, parseFloat($("rMinPrice").value) || 0),
  };
}

function analyseRvol(c, cfg) {
  const n = c.length;
  if (n < 80) return null;
  const C = c.map(x => x.close), H = c.map(x => x.high), L = c.map(x => x.low), V = c.map(x => x.volume);
  const last = n - 1, close = C[last];
  if (close < cfg.minPrice) return null;
  let turn = 0;
  for (let k = n - 20; k < n; k++) turn += C[k] * V[k];
  turn = turn / 20 / 1e7;
  if (turn < cfg.minTurnover) return null;
  const e21 = emaSeries(C, 21), e50 = emaSeries(C, 50);

  // newest qualifying breakout day within the window
  for (let b = last; b > last - cfg.within && b > cfg.base + 50; b--) {
    const move = (C[b] / C[b - 1] - 1) * 100;
    if (move < cfg.move || C[b] <= (c[b].open || C[b - 1])) continue;           // bullish, big move
    const avg50 = smaAt(V, b - 1, 50);
    const rvol = avg50 > 0 ? V[b] / avg50 : 0;
    if (rvol < cfg.rvol || V[b] < cfg.minVol) continue;                          // heavy volume
    const rng = H[b] - L[b];
    const pos = rng > 0 ? (C[b] - L[b]) / rng * 100 : 100;
    if (pos < 100 - cfg.closePos) continue;                                      // strong close
    let bh = -Infinity, bl = Infinity;
    for (let k = b - cfg.base; k < b; k++) { bh = Math.max(bh, H[k]); bl = Math.min(bl, L[k]); }
    const depth = (bh - bl) / bh * 100;
    if (depth > cfg.baseMax) continue;                                           // it was a base
    if (C[b] <= bh) continue;                                                    // closed above it
    if (cfg.trendOn && !(C[b] > e21[b] && e21[b] > e50[b])) continue;
    const held = close > bh;                                                     // still above breakout level?
    const sl = L[b];
    const risk = (close - sl) / close * 100;
    const days = last - b;
    const tags = ["Purple dot", `RVOL ${rvol.toFixed(1)}\u00D7`, `+${move.toFixed(1)}%`, `Base ${cfg.base}d ${depth.toFixed(0)}%`];
    if (days) tags.push(held ? `${days}d ago, holding` : `${days}d ago, back in base`);
    return {
      mode: "rvol", close, date: ymd(c[last].date), bDate: ymd(c[b].date), days, move: Math.round(move * 10) / 10,
      rvol: Math.round(rvol * 10) / 10, vol: V[b], level: bh, sl, risk: Math.round(risk * 10) / 10,
      depth: Math.round(depth * 10) / 10, pos: Math.round(pos), held, turn: Math.round(turn * 10) / 10,
      ext: Math.round((close / bh - 1) * 1000) / 10, tags,
    };
  }
  return null;
}

async function fetchNiftyMap() {
  for (const sym of ["^NSEI", "NIFTYBEES"]) {
    const c = await fetchDaily2y(sym);
    if (c.length > 100) return new Map(c.map(x => [ymd(x.date), x.close]));
  }
  return null;
}

async function fetchDaily2y(sym) { return fetchOHLC(sym, "2y", "1d"); }

function vcpUniverse() {
  const v = $("vUniverse").value;
  if (v === "watch") return { name: `Watchlist: ${activeList().name}`, symbols: activeList().items.map(i => i.symbol) };
  if (v === "all") return { name: "All NSE stocks", symbols: NSE_SYMBOLS.map(([s]) => s) };
  return { name: state.mode === "letters" ? "Letters selection" : "Screener CSV", symbols: filteredStocks() };
}
function vcpUniverseLabels() {
  const sel = $("vUniverse"), cur = sel.value;
  const step1 = filteredStocks().length;
  sel.options[0].textContent = `Step 1 selection (${step1})`;
  sel.options[1].textContent = `Current watchlist: ${activeList().name} (${activeList().items.length})`;
  sel.options[2].textContent = `All NSE stocks (${NSE_SYMBOLS.length}, slow)`;
  sel.value = cur;
  if (!vcpBusy) {
    const n = vcpUniverse().symbols.length;
    $("vScan").textContent = n ? `Scan ${n.toLocaleString("en-IN")} stocks` : "Choose stocks to scan first";
    $("vScan").disabled = !n;
    $("vScan").title = n ? "" : "Pick stocks in Charts (step 1), use a watchlist, or choose All NSE stocks above";
  }
}

/* Scans survive the app being minimised: phones pause web pages in the background, so the scan
 * waits while hidden, re-tries stocks whose download failed meanwhile, and saves its progress so
 * it can be resumed even if the phone closed the app. */
const SCAN_CKPT = "gc:scanCkpt";
const waitVisible = () => document.hidden ? new Promise(res => {
  const f = () => { if (!document.hidden) { document.removeEventListener("visibilitychange", f); res(); } };
  document.addEventListener("visibilitychange", f);
}) : null;
function readCkpt() { try { const c = JSON.parse(localStorage.getItem(SCAN_CKPT) || "null"); return c && Array.isArray(c.symbols) ? c : null; } catch { return null; } }
function showResume() {
  const c = readCkpt(), b = $("vResume");
  if (!b) return;
  $("vResumeRow").hidden = !c || vcpBusy;
  if (c) b.textContent = `Resume last scan (${c.doneSyms.length} / ${c.symbols.length}, ${c.label || c.mode})`;
}
async function runVcp(resume) {
  if (vcpBusy) { vcpStop = true; return; }
  resume = resume && Array.isArray(resume.symbols) ? resume : null;
  const u = resume ? { name: resume.universe, symbols: resume.symbols } : vcpUniverse();
  if (!u.symbols.length) { toast("Choose stocks in Step 1 first"); return; }
  if (!resume && u.symbols.length > 600 && !confirm(`Scanning ${u.symbols.length} stocks downloads 2 years of data for each and may take a long time. If you leave the app, the scan pauses and continues when you come back. Continue?`)) return;
  if (resume && $("vMode").value !== resume.mode) { $("vMode").value = resume.mode; vcpModeUI(); }
  const mode = resume ? resume.mode : $("vMode").value;
  if (mode === "learned" && !learned) { toast("Tap \u201CLearn from these trades\u201D first"); return; }
  if (mode === "draw" && DRAW.length < 3) { toast("Draw a pattern (or pick a preset) first"); return; }
  const cfg = resume ? resume.cfg : mode === "ep" ? epSettings() : mode === "bottom" ? bottomSettings() : mode === "kell" ? kellSettings() : mode === "qulla" ? qullaSettings() : mode === "smc" ? smcSettings() : mode === "draw" ? drawSettings() : mode === "tight" ? tightSettings() : mode === "undercut" ? ucSettings() : mode === "start" ? startSettings() : mode === "canslim" ? canslimSettings() : mode === "base" ? baseSettings() : mode === "flag" ? flagSettings() : mode === "manas" ? manasSettings() : mode === "india" ? indiaSettings() : mode === "rvol" ? rvolSettings() : mode === "tbase" ? tbaseSettings() : mode === "learned"
    ? { minSim: clampInt($("lSim").value, 50, 100, 85), widen: clampInt($("lWiden").value, 0, 100, 0), minPrice: 20 }
    : vcpSettings();
  vcpBusy = true; vcpStop = false;
  if ($("vResumeRow")) $("vResumeRow").hidden = true;
  $("vScan").textContent = "Stop scan";
  $("vProg").hidden = false;
  const found = resume ? resume.found : [];
  const doneSet = new Set(resume ? resume.doneSyms : []);
  const queue = u.symbols.filter(x => !doneSet.has(x)), retry = [];
  let done = doneSet.size, i = 0, noData = resume ? resume.noData || 0 : 0;
  const t0 = Date.now();
  let wakeLock = null;
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
  const onVis = async () => {
    if (document.hidden) { saveCk(); return; }
    try { if (!wakeLock || wakeLock.released) wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
  };
  document.addEventListener("visibilitychange", onVis);
  const upd = () => {
    $("vBar").style.width = `${(done / u.symbols.length) * 100}%`;
    const rate = done ? (Date.now() - t0) / done : 0;
    const left = rate ? Math.round((u.symbols.length - done) * rate / 60000) : null;
    $("vProgText").textContent = `${done} / ${u.symbols.length} scanned \u00B7 ${found.length} found${left !== null && left > 0 ? ` \u00B7 ~${left} min left` : ""}`;
  };
  upd();
  let nifty = null;
  if (mode === "india" || mode === "vcp" || mode === "learned" || mode === "manas" || mode === "base" || mode === "canslim" || mode === "kell") { $("vProgText").textContent = "Loading Nifty for relative strength\u2026"; nifty = await fetchNiftyMap(); upd(); }
  const allRs = resume ? resume.allRs || [] : [], tally = resume ? resume.tally || {} : {};
  const label = $("vMode").selectedOptions[0] ? $("vMode").selectedOptions[0].textContent.split(" (")[0].split(" \u2014")[0] : mode;
  const saveCk = () => { try { localStorage.setItem(SCAN_CKPT, JSON.stringify({ mode, label, cfg, universe: u.name, symbols: u.symbols, doneSyms: [...doneSet], found, tally, allRs, noData, at: Date.now() })); } catch {} };
  let mkt = null;
  if (mode === "ep") await loadFundamentals(true);      // earnings jump = the catalyst
  if (mode === "canslim") {
    await loadFundamentals(true);                    // updated daily by the GitHub Action
    if (!FUND && cfg.needFund) {
      vcpBusy = false;
      $("vProgText").textContent = "Earnings data isn\u2019t available yet \u2014 it arrives with the next evening update. Untick \u201COnly stocks with earnings data\u201D to scan without it.";
      vcpUniverseLabels(); return;
    }
    mkt = marketDirection(nifty);
    $("vMarket").hidden = !mkt;
    if (mkt) { $("vMarket").className = `mkt ${mkt.cls}`; $("vMarket").textContent = `M \u00B7 ${mkt.state}: Nifty ${mkt.close.toFixed(0)} vs 50-day ${mkt.s50.toFixed(0)} / 200-day ${mkt.s200.toFixed(0)}${FUND ? ` \u00B7 earnings data ${FUND.updated.slice(0, 10)}` : ""}`; }
    if (cfg.mOnly && mkt && mkt.cls !== "up") {
      vcpBusy = false; $("vProgText").textContent = "Market is not in a confirmed uptrend \u2014 CAN SLIM says wait (switch off \u201COnly in a confirmed uptrend\u201D to scan anyway).";
      vcpUniverseLabels(); return;
    }
  } else $("vMarket").hidden = true;
  const runQueue = (list, final) => Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => {
    while (i < list.length && !vcpStop) {
      const w = waitVisible();
      if (w) { $("vProgText").textContent = `Paused while the app is in the background \u00B7 ${done} / ${u.symbols.length} done \u2014 it continues when you come back.`; await w; upd(); }
      const sym = list[i++];
      const wasHidden = document.hidden;
      const c = await fetchDaily2y(sym);
      if (!c.length && !final && (wasHidden || document.hidden || /network|timeout/.test(lastFetchError[sym] || ""))) { retry.push(sym); continue; }
      if (!c.length) noData++;
      if ((mode === "vcp" || mode === "base" || mode === "canslim") && c.length) allRs.push(rsScoreOf(c.map(x => x.close)));
      if (mode === "canslim") cfg._sym = sym;
      let r = c.length ? (mode === "ep" ? (cfg._sym = sym, cfg._fund = FUND && FUND.data ? FUND.data[sym] : null, analyseEp(c, cfg)) : mode === "bottom" ? (cfg._sym = sym, analyseBottom(c, cfg)) : mode === "kell" ? (cfg._sym = sym, analyseKell(c, cfg, nifty)) : mode === "qulla" ? analyseQulla(c, cfg) : mode === "smc" ? analyseSmc(c, cfg) : mode === "draw" ? analyseDraw(c, cfg) : mode === "tight" ? analyseTight(c, cfg) : mode === "undercut" ? analyseUndercut(c, cfg) : mode === "start" ? analyseStart(c, cfg) : mode === "canslim" ? analyseCanslim(c, cfg, nifty) : mode === "base" ? analyseBase(c, cfg, nifty) : mode === "flag" ? analyseFlag(c, cfg) : mode === "manas" ? analyseManas(c, nifty, cfg) : mode === "india" ? analyseIndia(c, nifty, cfg) : mode === "rvol" ? analyseRvol(c, cfg) : mode === "tbase" ? (() => { const r = analyseTbase(c, cfg); const rs = tbaseRsOf(sym); return r && r.lane === "POOL" && rs != null && rs < TBASE_CFG.POOL.rs ? null : r; })() : mode === "learned" ? analyseLearned(c, nifty, cfg) : analyseVcp(c, cfg, nifty)) : null;
      if ((mode === "vcp" || mode === "flag" || mode === "undercut" || mode === "tight" || mode === "smc" || mode === "qulla" || mode === "kell" || mode === "bottom" || mode === "ep") && r) {
        (r.fails.length ? r.fails : ["ok"]).forEach(f => (tally[f] = (tally[f] || 0) + 1));
        if (!r.mode || r.fails.length > (cfg.nearMiss ? 1 : 0)) r = null;   // keep matches (+ near misses)
      }
      if (r) { found.push({ symbol: sym, ...r }); if (c.length) livePrice[sym] = { close: r.close, date: r.date }; }
      doneSet.add(sym); done++; upd();
      if (done % 10 === 0) saveCk();
      if (found.length && done % 10 === 0) { vcp = { results: sortVcp(mode === "vcp" ? finalizeVcp(found, allRs, cfg) : mode === "base" ? finalizeBase(found, allRs, cfg) : mode === "canslim" ? finalizeBase(found, allRs, { rsOn: true, rsMin: cfg.rsMin }) : found), scanned: done, universe: u.name, at: Date.now(), mode }; renderVcp(); }
    }
  }));
  await runQueue(queue, false);
  if (retry.length && !vcpStop) { i = 0; $("vProgText").textContent = `Re-trying ${retry.length} stocks that didn\u2019t download while the app was in the background\u2026`; await runQueue(retry.splice(0), true); }
  document.removeEventListener("visibilitychange", onVis);
  try { localStorage.removeItem(SCAN_CKPT); } catch {}
  const finalList = mode === "vcp" ? finalizeVcp(found, allRs, cfg) : mode === "base" ? finalizeBase(found, allRs, cfg) : mode === "canslim" ? finalizeBase(found, allRs, { rsOn: true, rsMin: cfg.rsMin }) : found;
  vcp = { results: sortVcp(finalList), scanned: done, universe: u.name, at: Date.now(), stopped: vcpStop, noData, mode, niftyOk: mode !== "india" || !!nifty, rsRanked: allRs.filter(x => x !== null).length >= 60 };
  try { localStorage.setItem(VCP_KEY, JSON.stringify(vcp)); } catch {}
  try { wakeLock?.release(); } catch {}
  vcpBusy = false;
  $("vProgText").textContent = `${vcpStop ? "Stopped" : "Done"}: ${done} scanned, ${finalList.length} found${noData ? ` (${noData} without data)` : ""}${(mode === "india" || mode === "vcp") && !nifty ? ". Nifty data unavailable" : ""}${(mode === "vcp" || mode === "base" || mode === "canslim") && allRs.filter(x => x !== null).length < 60 ? ". Fewer than 60 stocks, so RS is measured against Nifty instead of an RS rank" : ""}.`;
  if (mode === "vcp" || mode === "flag" || mode === "undercut" || mode === "tight" || mode === "smc" || mode === "qulla" || mode === "kell" || mode === "bottom" || mode === "ep") {
    const RULES = mode === "ep" ? EP_RULES : mode === "bottom" ? BOTTOM_RULES : mode === "kell" ? KELL_RULES : mode === "qulla" ? QULLA_RULES : mode === "flag" ? FLAG_RULES : mode === "undercut" ? UC_RULES : mode === "tight" ? TIGHT_RULES : mode === "smc" ? SMC_RULES : VCP_RULES;
    const items = Object.entries(tally).filter(([k]) => k !== "ok").sort((a, b) => b[1] - a[1]);
    $("vWhy").hidden = !items.length;
    $("vWhyList").innerHTML = "";
    for (const [k, v] of items) {
      const li = document.createElement("li");
      li.innerHTML = "<span></span><b></b>";
      li.querySelector("span").textContent = RULES[k] || k;
      li.querySelector("b").textContent = v;
      $("vWhyList").appendChild(li);
    }
  } else $("vWhy").hidden = true;
  vcpUniverseLabels();
  renderVcp();
}
// Classic: closest to pivot first. India: inside bars first, then the tightest risk
const UC_ORDER = { reclaim: 0, watch: 1, inrange: 2, breakout: 3, base: 4 };
const SMC_ORDER = { inzone: 0, waiting: 1, intrade: 2 };
const QULLA_ORDER = { ep: 0, breakout: 1, ready: 2, ephold: 3, weakbo: 4 };
const KELL_ORDER = { ready: 0, breakout: 1, forming: 2, weakbo: 3 };
const EP_ORDER = { ep: 0, dep: 1, holdhigh: 2, depready: 3, hold: 4 };
const BOTTOM_ORDER = { breakout: 0, climaxrev: 1, ready: 2, climaxheld: 3, climax: 4, weakbo: 5, forming: 6 };
const sortVcp = arr => [...arr].sort((a, b) => a.mode === "ep"
  ? (EP_ORDER[a.status] - EP_ORDER[b.status]) || (b.score - a.score)
  : a.mode === "bottom"
  ? (BOTTOM_ORDER[a.status] - BOTTOM_ORDER[b.status]) || (a.risk - b.risk)
  : a.mode === "kell"
  ? (KELL_ORDER[a.status] - KELL_ORDER[b.status]) || (b.score - a.score) || (a.baseNo - b.baseNo)
  : a.mode === "qulla"
  ? (b.score - a.score) || (QULLA_ORDER[a.status] - QULLA_ORDER[b.status]) || (a.risk - b.risk)
  : a.mode === "smc"
  ? (SMC_ORDER[a.status] - SMC_ORDER[b.status]) || (a.status === "waiting" ? a.dist - b.dist : a.risk - b.risk)
  : a.mode === "draw"
  ? (b.score - a.score)
  : a.mode === "tight"
  ? (b.score - a.score) || ((a.status === "breakout" ? 0 : 1) - (b.status === "breakout" ? 0 : 1)) || (a.tightPct - b.tightPct)
  : a.mode === "undercut"
  ? (UC_ORDER[a.status] - UC_ORDER[b.status]) || ((a.ext > 6) - (b.ext > 6)) || (a.risk - b.risk)
  : a.mode === "start"
  ? ((b.score || 0) - (a.score || 0)) || ((a.days ?? 0) - (b.days ?? 0)) || ((b.openLow ? 1 : 0) - (a.openLow ? 1 : 0)) || (a.risk - b.risk)
  : a.mode === "india"
  ? (b.ib - a.ib) || (a.risk - b.risk)
  : a.mode === "tbase" ? tbaseSort(a, b)
  : a.mode === "rvol" ? (a.days - b.days) || (b.rvol - a.rvol)
  : a.mode === "canslim" ? ((b.rsRank || 0) - (a.rsRank || 0)) || (Math.abs(a.dist) - Math.abs(b.dist))
  : a.mode === "base" ? (({ "Breakout on volume": 0, "In buy zone": 1, "Forming": 2, "Extended": 3 })[a.status] - ({ "Breakout on volume": 0, "In buy zone": 1, "Forming": 2, "Extended": 3 })[b.status]) || ((b.rsRank || 0) - (a.rsRank || 0)) || (Math.abs(a.dist) - Math.abs(b.dist))
  : a.mode === "flag" ? ((a.near ? 1 : 0) - (b.near ? 1 : 0)) || ((b.day1 ? 1 : 0) - (a.day1 ? 1 : 0)) || ((b.miniCoil ? 1 : 0) - (a.miniCoil ? 1 : 0)) || ((b.ib ? 1 : 0) - (a.ib ? 1 : 0)) || (a.risk - b.risk)
  : a.mode === "manas" ? ((a.risk > 3) - (b.risk > 3)) || ((b.rsLineHigh ? 1 : 0) - (a.rsLineHigh ? 1 : 0)) || (b.mom - a.mom)
  : a.mode === "learned" ? (b.sim - a.sim) || (b.ib - a.ib) || (a.dist - b.dist)
  : a.mode === "vcp2" ? (!!a.near - !!b.near) || (b.score - a.score) || (a.dist - b.dist)
  : Math.abs(a.dist) - Math.abs(b.dist));

function vcpSource() {
  const order = vcp.results.map(r => r.symbol);
  return { kind: "vcp", name: vcp.mode === "ep" ? "Episodic pivots" : vcp.mode === "bottom" ? "Bottom finder" : vcp.mode === "kell" ? "First base after the turn" : vcp.mode === "qulla" ? "Qullamaggie setups" : vcp.mode === "smc" ? "Smart Money buys" : vcp.mode === "draw" ? "Drawn pattern" : vcp.mode === "tight" ? "Tight near highs" : vcp.mode === "undercut" ? "Undercut & rally" : vcp.mode === "start" ? "Manas entries" : vcp.mode === "canslim" ? "CAN SLIM" : vcp.mode === "base" ? "Base patterns" : vcp.mode === "flag" ? "Daily flags" : vcp.mode === "manas" ? "Manas setups" : vcp.mode === "learned" ? "Learned scan" : vcp.mode === "india" ? "Momentum scan" : vcp.mode === "rvol" ? "RVOL breakouts" : vcp.mode === "tbase" ? "Pre-breakout VCP bases" : "VCP scan", symbols: order, item: sym => vcp.results.find(r => r.symbol === sym) };
}

/* ───────── Pre-breakout VCP screen (lower-level bases) — same rules as .github/workflows/tightbase.py, v4 ───────── */
const TBASE_CFG = { MIN_BARS: 260, LOOKBACK: 252, HI_FRAC: 0.75, MA_FAST: 10, MA_SLOW: 30, SLOPE_LAG: 21, LOW_MULT: 1.5, EXT_MAX: 1.12, PIVOT_N: 20,
  VOL_FAST: 5, VOL_SLOW: 50, TURN_N: 50, ATR_FAST: 5, ATR_SLOW: 20, HL_N: 10, LOWFLOAT_CR: 10, TRIGGER_BUFFER: 0.001, TRIGGERED_MAX: 5,
  VCP: { contr10_20: 0.85, contr20_40: 0.90, atr_ratio: 1.05, range15: 18 },
  POOL: { score: 4, pct52wh_lo: -25, pct52wh_hi: -5, pivot_lo: -12, pivot_hi: 0, ret20: 15, ret60: 18, ma10: 5, vol: 1.1, turnover: 5, ret126: 0, rs: 70, range15: 25, vcp: 4 } };
function tbaseSettings() { return JSON.parse(JSON.stringify(TBASE_CFG)); }
function tbaseFeatures(c, i, k) {
  if (i + 1 < k.MIN_BARS) return null;
  const close = c[i].close; if (!(close > 0)) return null;
  const sma = (n, end) => { if (end - n + 1 < 0) return null; let s = 0; for (let j = end - n + 1; j <= end; j++) s += c[j].close; return s / n; };
  const hiOf = (a, b) => { let m = -Infinity; for (let j = a; j <= b; j++) if (c[j].high > m) m = c[j].high; return m; };
  const loOf = (a, b) => { let m = Infinity; for (let j = a; j <= b; j++) if (c[j].low < m) m = c[j].low; return m; };
  const hi52 = hiOf(i - k.LOOKBACK + 1, i), lo52 = loOf(i - k.LOOKBACK + 1, i);
  const ma10 = sma(k.MA_FAST, i), ma30 = sma(k.MA_SLOW, i), ma30t = sma(k.MA_SLOW, i - k.SLOPE_LAG);
  const pts = [close >= k.HI_FRAC * hi52, close > ma30, ma30t !== null && ma30 > ma30t, ma10 > ma30, close >= k.LOW_MULT * lo52, close <= k.EXT_MAX * ma10];
  const pivot = hiOf(i - k.PIVOT_N, i - 1);
  const rng = n => (hiOf(i - n + 1, i) - loOf(i - n + 1, i)) / close * 100;
  const r10 = rng(10), r15 = rng(15), r20 = rng(20), r40 = rng(40);
  const tr = j => Math.max(c[j].high - c[j].low, Math.abs(c[j].high - c[j - 1].close), Math.abs(c[j].low - c[j - 1].close));
  let a5 = 0, a20 = 0; for (let j = i - k.ATR_FAST + 1; j <= i; j++) a5 += tr(j); for (let j = i - k.ATR_SLOW + 1; j <= i; j++) a20 += tr(j); a5 /= k.ATR_FAST; a20 /= k.ATR_SLOW;
  const higherLow = loOf(i - k.HL_N + 1, i) > loOf(i - 2 * k.HL_N + 1, i - k.HL_N);
  const tv = []; for (let j = i - k.TURN_N + 1; j <= i; j++) tv.push(c[j].close * (c[j].volume || 0)); tv.sort((a, b) => a - b);
  const m = tv.length, med = m % 2 ? tv[(m - 1) / 2] : (tv[m / 2 - 1] + tv[m / 2]) / 2;
  let vs = 0, vf = 0; for (let j = i - k.VOL_SLOW + 1; j <= i; j++) vs += c[j].volume || 0; for (let j = i - k.VOL_FAST + 1; j <= i; j++) vf += c[j].volume || 0;
  vs /= k.VOL_SLOW; vf /= k.VOL_FAST;
  const f = { close, score: pts.filter(Boolean).length, points: pts, pivot20: pivot, distPivot: (close / pivot - 1) * 100, pct52wh: (close / hi52 - 1) * 100,
    range10: r10, range15: r15, range20: r20, range40: r40, contr10_20: r20 > 0 ? r10 / r20 : null, contr20_40: r40 > 0 ? r20 / r40 : null, atrRatio: a20 > 0 ? a5 / a20 : null,
    higherLow, volRatio: vs > 0 ? vf / vs : null, ret20: (close / c[i - 20].close - 1) * 100, ret60: (close / c[i - 60].close - 1) * 100, ret126: (close / c[i - 126].close - 1) * 100,
    toMa10: (close / ma10 - 1) * 100, turnoverCr: med / 1e7, low15: loOf(i - 14, i) };
  const V = k.VCP, vp = [f.contr10_20 !== null && f.contr10_20 <= V.contr10_20, f.contr20_40 !== null && f.contr20_40 <= V.contr20_40, f.atrRatio !== null && f.atrRatio <= V.atr_ratio, r15 <= V.range15, higherLow];
  f.vcpPoints = vp.filter(Boolean).length; f.vcpFlags = vp;
  return f;
}
function tbaseGates(f, k, rs) {
  const P = k.POOL, bad = [];
  if (!f) return ["no data"];
  if (f.score < P.score) bad.push("1 score");
  if (!(f.pct52wh >= P.pct52wh_lo && f.pct52wh <= P.pct52wh_hi)) bad.push("2 52w-high band");
  if (!(f.distPivot >= P.pivot_lo && f.distPivot <= P.pivot_hi)) bad.push("3 pivot band");
  if (f.ret20 > P.ret20 || f.ret60 > P.ret60) bad.push("4 run caps");
  if (f.toMa10 > P.ma10 || f.volRatio === null || f.volRatio > P.vol) bad.push("5 10-day / volume");
  if (f.turnoverCr < P.turnover || f.ret126 < P.ret126 || (rs != null && rs < P.rs)) bad.push("6 liquidity / trend / RS");
  if (f.range15 > P.range15) bad.push("7 range15");
  if (f.vcpPoints < P.vcp) bad.push("8 VCP points");
  return bad;
}
function tbaseComposite(f) {
  return f.vcpPoints * 10 + f.score * 3 + (0.85 - f.contr10_20) * 20 + (0.90 - f.contr20_40) * 15 + (1.05 - f.atrRatio) * 10 + (1.1 - f.volRatio) * 8
    - Math.abs(f.pct52wh + 13) * 0.5 - Math.abs(f.distPivot + 6) * 0.8 + Math.min(Math.max(f.ret126, 0), 60) * 0.15 - Math.max(f.ret60, 0) * 0.2;
}
function tbaseRow(x, date) {
  const k = TBASE_CFG, trigger = Math.round(x.pivot20 * (1 + k.TRIGGER_BUFFER) * 100) / 100;
  return { mode: "tbase", date, ...x, trigger, sl: x.low15, risk: trigger > x.low15 ? Math.round((trigger - x.low15) / trigger * 1000) / 10 : null,
    tags: [x.lane === "TRIGGERED" ? "Triggered today" : `VCP ${x.vcpPoints}/5`, `${x.score}/6`, `${x.pct52wh}% from 52w high`,
      x.lane === "TRIGGERED" ? `+${x.overPivotY}% vs yesterday's pivot` : `${x.distPivot}% to pivot`, `Ret60 ${x.ret60}%`, x.lowFloat ? "low-float style" : null].filter(Boolean) };
}
function analyseTbase(c, cfg, sym) {
  const k = { ...TBASE_CFG, ...(cfg || {}) }, i = c.length - 1;
  const t = tbaseFeatures(c, i, k); if (!t) return null;
  const y = tbaseFeatures(c, i - 1, k);
  let lane = null;
  if (y && !tbaseGates(y, k).length && t.close > y.pivot20) lane = "TRIGGERED";
  else if (!tbaseGates(t, k).length) lane = "POOL";
  if (!lane) return null;
  const r1 = v => v == null ? null : Math.round(v * 10) / 10, r2 = v => v == null ? null : Math.round(v * 100) / 100;
  const x = { lane, close: r2(t.close), score: t.score, points: t.points, vcpPoints: t.vcpPoints, vcpFlags: t.vcpFlags, pivot20: r2(t.pivot20), distPivot: r1(t.distPivot),
    pct52wh: r1(t.pct52wh), range10: r1(t.range10), range15: r1(t.range15), range20: r1(t.range20), range40: r1(t.range40), contr10_20: r2(t.contr10_20), contr20_40: r2(t.contr20_40),
    atrRatio: r2(t.atrRatio), higherLow: t.higherLow, volRatio: r2(t.volRatio), ret20: r1(t.ret20), ret60: r1(t.ret60), ret126: r1(t.ret126), toMa10: r1(t.toMa10),
    turnoverCr: r1(t.turnoverCr), low15: r2(t.low15), lowFloat: t.turnoverCr < k.LOWFLOAT_CR };
  if (lane === "POOL") x.composite = Math.round(tbaseComposite(t) * 100) / 100; else { x.pivotY = r2(y.pivot20); x.overPivotY = r1((t.close / y.pivot20 - 1) * 100); }
  return tbaseRow(x, ymd(c[i].date));
}
function tbaseRsOf(s) { return typeof STOCKS !== "undefined" && STOCKS && STOCKS.s && STOCKS.s[s] ? STOCKS.s[s].rs : null; }
function tbaseSort(a, b) {
  return ((a.lane === "TRIGGERED") - (b.lane === "TRIGGERED")) || (b.vcpPoints - a.vcpPoints) || ((b.composite || 0) - (a.composite || 0)) || (b.score - a.score);
}
// tonight's results come from the website's nightly file (data/tightbase.json): the pool (RS >= 70 where rated) and up to 5 triggered
async function loadTbaseEvening() {
  try {
    const r = await fetch("data/tightbase.json", { cache: "no-cache" }); if (!r.ok) return null;
    const T = await r.json(); if (T.version !== 4) return null;
    let res = Object.entries(T.rows || {}).map(([symbol, x]) => ({ symbol, ...tbaseRow(x, T.date) }))
      .filter(x => x.lane !== "POOL" || tbaseRsOf(x.symbol) == null || tbaseRsOf(x.symbol) >= TBASE_CFG.POOL.rs);
    res.sort(tbaseSort);
    const trig = res.filter(x => x.lane === "TRIGGERED").slice(0, TBASE_CFG.TRIGGERED_MAX);
    res = res.filter(x => x.lane === "POOL").concat(trig);
    return { results: res, tally: null, date: T.date };
  } catch { return null; }
}

function renderVcp() {
  const box = $("vResults");
  box.innerHTML = "";
  const res = vcp.results || [];
  $("vActions").hidden = !res.length;
  $("vSummary").textContent = vcp.at
    ? `${res.length} found in ${vcp.universe} (${vcp.scanned} scanned, ${new Date(vcp.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })})`
    : "";
  for (const r of res) {
    const row = scanRowEl(r);
    row.onclick = () => openChartWin(r.symbol, vcpSource());
    row.onkeydown = e => { if (e.key === "Enter") openChartWin(r.symbol, vcpSource()); };
    box.appendChild(row);
  }
}
/* one scanner result -> its row (tags, entry / stop levels, distance); used by the scanner and by
 * scanner watchlists, so both look the same */
function scanRowEl(r) {
  const row = document.createElement("div");
  row.className = "vrow"; row.tabIndex = 0; row.setAttribute("role", "button");
  row.setAttribute("aria-label", `Open ${r.symbol} chart`);
  if (r.mode === "canslim") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    const tl = [
      r.status,
      `N: ${r.base ? r.base.toLowerCase() : r.newHighDaysAgo === 0 ? "new high today" : `new high ${r.newHighDaysAgo}d ago`}`,
      `S: A/D ${r.ad}`,
      r.rsRank !== null ? `L: RS ${r.rsRank}` : (r.rsNifty !== null ? `L: vs Nifty ${r.rsNifty >= 0 ? "+" : ""}${r.rsNifty.toFixed(0)}` : null),
      r.fund && r.fund.q !== null ? `C: EPS ${r.fund.q >= 0 ? "+" : ""}${r.fund.q}%${r.accel ? " \u2191" : ""}${r.fund.src.C === "NSE" ? " \u2713NSE" : ""}` : null,
      r.fund && r.fund.a !== null ? `A: ${r.fund.a}%/yr` : null,
      r.fund && r.fund.inst !== null ? `I: ${r.fund.inst}% inst.` : (r.iProxy ? "I: accumulating*" : null),
    ].filter(Boolean);
    tl.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.status === "Breakout on volume" ? " ib" : r.status === "Extended" ? " miss" : " pd") : ""); sp.textContent = t; tg.appendChild(sp); });
    const lnk = document.createElement("a");
    lnk.href = `https://www.screener.in/company/${encodeURIComponent(r.symbol)}/consolidated/`;
    lnk.target = "_blank"; lnk.rel = "noopener"; lnk.className = "tag clink"; lnk.textContent = r.fund ? "Financials \u2197" : "C & A: no data, check \u2197";
    lnk.onclick = e => e.stopPropagation();
    tg.appendChild(lnk);
    row.querySelector(".ilev").textContent = `Pivot \u20B9${r.pivot.toFixed(2)} \u00B7 buy zone to \u20B9${r.zoneTop.toFixed(2)} \u00B7 stop \u20B9${r.stop.toFixed(2)} (${r.stopPct}%)`;
    const de = row.querySelector(".vdist");
    de.textContent = r.dist >= 0 ? `${r.dist.toFixed(1)}% above pivot` : `${Math.abs(r.dist).toFixed(1)}% below pivot`;
    if (r.dist >= 0 && r.dist <= 5) de.classList.add("up");
    return row;
  }
  if (r.mode === "base") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    [r.type, r.status, r.rsRank !== null ? `RS ${r.rsRank}` : (r.rsNifty !== null ? `vs Nifty ${r.rsNifty >= 0 ? "+" : ""}${r.rsNifty.toFixed(0)}` : null), `A/D ${r.ad}`, `${r.weeks}w, ${r.depth}% deep`, ...(r.status === "Breakout on volume" ? [`Vol ${r.volX}\u00D7`] : [])]
      .filter(Boolean).forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? " pd" : i === 1 ? (r.status === "Breakout on volume" ? " ib" : r.status === "Extended" ? " miss" : "") : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Pivot \u20B9${r.pivot.toFixed(2)} \u00B7 buy zone to \u20B9${r.zoneTop.toFixed(2)} \u00B7 stop \u20B9${r.stop.toFixed(2)} (${r.stopPct}%)`;
    const de = row.querySelector(".vdist");
    de.textContent = r.dist >= 0 ? `${r.dist.toFixed(1)}% above pivot` : `${Math.abs(r.dist).toFixed(1)}% below pivot`;
    if (r.dist >= 0 && r.dist <= 5) de.classList.add("up");
    return row;
  }
  if (r.mode === "flag") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.near ? " miss" : r.day1 ? " pd" : " ib") : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `${r.day1 ? "Expanding now" : `Buy above \u20B9${r.trigger.toFixed(2)}`} \u00B7 stop ${r.stopType} \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    row.querySelector(".vdist").textContent = r.day1 ? "Day 1" : `${r.dist.toFixed(1)}% to pivot`;
    if (r.day1) row.querySelector(".vdist").classList.add("up");
    return row;
  }
  if (r.mode === "ep") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.score >= 85 ? " ib" : r.score >= 70 ? " pd" : "") : i === 1 ? " ib" : i === 2 && (r.status === "ep" || r.status === "dep") ? " ib" : t.startsWith("Weak") ? " miss" : /^Profit \+|^Sales \+|biggest|Neglected/.test(t) ? " pd" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Buy above \u20B9${r.trigger.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} (EP-day low) \u00B7 risk ${r.risk.toFixed(1)}%`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "ep" ? "Today" : r.status === "dep" ? "DEP today" : r.status === "depready" ? `${Math.abs(r.dist).toFixed(1)}% to trigger` : `Day ${r.age + 1}`;
    if (r.status === "ep" || r.status === "dep") dd.classList.add("up");
    return row;
  }
  if (r.mode === "bottom") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    const good = r.status === "breakout" || r.status === "ready" || r.status === "climaxrev";
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 && good ? " ib" : i === 1 && r.setup === "base" && r.baseNo >= 4 ? " pd" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `${r.status === "breakout" || r.status === "weakbo" || r.status === "climaxrev" ? "Bought at" : "Buy above"} \u20B9${r.trigger.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "breakout" || r.status === "climaxrev" || r.status === "weakbo" ? "Today" : `${Math.abs(r.dist).toFixed(1)}% to trigger`;
    if (good) dd.classList.add("up");
    return row;
  }
  if (r.mode === "kell") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.score >= 90 ? " ib" : r.score >= 80 ? " pd" : "") : t.startsWith("Weak") ? " miss" : i === 1 && (r.status === "ready" || r.status === "breakout") ? " ib" : i === 2 && r.baseNo === 1 ? " ib" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `${r.status === "breakout" || r.status === "weakbo" ? "Broke out at" : "Buy above"} \u20B9${r.trigger.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}% \u00B7 21 EMA \u20B9${r.e21.toFixed(1)}`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "breakout" || r.status === "weakbo" ? "Today" : `${Math.abs(r.dist).toFixed(1)}% to pivot`;
    if (r.status === "breakout" || r.status === "ready") dd.classList.add("up");
    return row;
  }
  if (r.mode === "qulla") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    const st0 = document.createElement("span"); st0.className = "tag ib"; st0.textContent = r.setup === "ep" ? "Episodic pivot" : "Breakout"; tg.appendChild(st0);
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.score >= 90 ? " ib" : r.score >= 80 ? " pd" : "") : t.startsWith("Weak") ? " miss" : i === 1 && (r.status === "breakout" || r.status === "ep") ? " ib" : ""); sp.textContent = t; tg.appendChild(sp); });
    const pre = r.status === "breakout" || r.status === "weakbo" ? "Bought today" : "Buy above";
    row.querySelector(".ilev").textContent = `${pre} \u20B9${r.trigger.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}% \u00B7 trail 10-day \u20B9${(r.s10 || 0).toFixed(1)}`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "breakout" || r.status === "ep" ? "Today" : r.status === "ephold" ? `EP ${r.epDays}d ago` : `${Math.abs(r.dist).toFixed(1)}% to trigger`;
    if (r.status === "breakout" || r.status === "ep") dd.classList.add("up");
    return row;
  }
  if (r.mode === "smc") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.status === "inzone" ? " ib" : r.status === "waiting" ? " pd" : "") : t.startsWith("Below") ? " miss" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Buy \u20B9${r.zoneLo.toFixed(2)}\u2013${r.zoneHi.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} \u00B7 target \u20B9${r.target.toFixed(2)} (${r.rr}R)`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "waiting" ? `${r.dist.toFixed(1)}% above` : r.status === "inzone" ? "In zone" : `${r.r >= 0 ? "+" : ""}${r.r}R`;
    if (r.status !== "waiting") dd.classList.add(r.r >= 0 || r.status === "inzone" ? "up" : "down");
    return row;
  }
  if (r.mode === "draw") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    [`Match ${r.score}%`, `Last ${r.win} days`, `${r.chg >= 0 ? "+" : ""}${r.chg}% over the period`].forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.score >= 90 ? " ib" : " pd") : ""); sp.textContent = t; tg.appendChild(sp); });
    const lev = row.querySelector(".ilev");
    if (r.series && r.shape) { const mc = document.createElement("canvas"); mc.setAttribute("aria-label", "Stock line over your drawing"); lev.appendChild(mc); miniOverlay(mc, r.series, r.shape); }
    const dd = row.querySelector(".vdist");
    dd.textContent = `\u20B9${r.close.toFixed(2)}`;
    return row;
  }
  if (r.mode === "tight") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.score >= 90 ? " ib" : r.score >= 80 ? " pd" : "") : t.startsWith("Weak") ? " miss" : i === 1 && r.status === "breakout" ? " ib" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `${r.status === "ready" ? "Buy above" : "Entry"} \u20B9${r.trigger.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}% \u00B7 line \u20B9${r.line.toFixed(2)}`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "breakout" ? "Today" : `${Math.abs(r.dist).toFixed(1)}% to trigger`;
    if (r.status === "breakout") dd.classList.add("up");
    return row;
  }
  if (r.mode === "undercut") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? (r.status === "reclaim" ? " ib" : r.status === "watch" ? " pd" : r.ext > 6 ? " miss" : "") : t.startsWith("Below") ? " miss" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `${r.status === "base" ? `Watch the low \u20B9${r.sup.toFixed(2)} \u00B7 no trade yet` : `${r.status === "watch" ? "Buy above" : r.status === "inrange" ? "Next: above" : "Entry"} \u20B9${r.entry.toFixed(2)} \u00B7 stop \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`} \u00B7 range \u20B9${r.sup.toFixed(1)}\u2013${r.top.toFixed(1)}`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.status === "breakout" ? `${r.ext >= 0 ? "+" : ""}${r.ext.toFixed(1)}% over top` : r.status === "reclaim" ? "Today" : r.dist == null ? "Wait" : `${Math.abs(r.dist).toFixed(1)}% to entry`;
    if (r.status === "reclaim" || r.status === "breakout") dd.classList.add("up");
    return row;
  }
  if (r.mode === "start") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? " pd" : t === "Open = Low" || t === "Inside day" ? " ib" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = r.ready
      ? `Tomorrow: opens \u20B9${r.openLo.toFixed(1)}\u2013${r.openHi.toFixed(1)}, holds the open, buy above \u20B9${r.trigger.toFixed(2)} \u00B7 stop = day\u2019s low`
      : `\u25B2 Entry \u20B9${r.trigger.toFixed(2)} \u00B7 stop LOD \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.ready ? `${r.dist.toFixed(1)}% to trigger` : r.days === 0 ? "Today" : `${r.ext >= 0 ? "+" : ""}${r.ext.toFixed(1)}% since`;
    if (!r.ready) dd.classList.add(r.ext >= 0 ? "up" : "down");
    return row;
  }
  if (r.mode === "manas") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, i) => { const sp = document.createElement("span"); sp.className = "tag" + (i === 0 ? " pd" : t === "IB" ? " ib" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Buy above \u20B9${r.trigger.toFixed(2)} \u00B7 stop ${r.stopType} \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    row.querySelector(".vdist").textContent = `${r.dist.toFixed(1)}% to trigger`;
    return row;
  }
  if (r.mode === "learned") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    const bEl = row.querySelector("b");
    const gr = document.createElement("span"); gr.className = `grade ${r.sim >= 95 ? "gA" : r.sim >= 85 ? "gB" : "gC"}`; gr.textContent = `${r.sim}%`;
    bEl.textContent = r.symbol + " "; bEl.appendChild(gr);
    const tg = row.querySelector(".itags");
    [r.like ? `Like ${r.like}` : null, r.ib ? "IB" : null, `Tight ${r.f.tight5.toFixed(1)}%`, r.f.rs !== null ? `RS ${r.f.rs >= 0 ? "+" : ""}${r.f.rs.toFixed(0)}` : null, `Mom ${r.f.mom.toFixed(0)}%`, ...r.misses.map(m => `\u2717 ${m}`)]
      .filter(Boolean).forEach(t => { const sp = document.createElement("span"); sp.className = "tag" + (t === "IB" ? " ib" : t.startsWith("Like") ? " pd" : t.startsWith("\u2717") ? " miss" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Trigger \u20B9${r.trigger.toFixed(2)} \u00B7 SL \u20B9${r.sl.toFixed(2)} (2%) or today's low \u20B9${r.todayLow.toFixed(2)}`;
    const dd = row.querySelector(".vdist");
    dd.textContent = `${r.dist.toFixed(1)}% to trigger`;
    return row;
  }
  if (r.mode === "vcp2") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    const bEl = row.querySelector("b");
    const gr = document.createElement("span"); gr.className = `grade g${r.grade}`; gr.textContent = `${r.grade} ${r.score}`;
    bEl.textContent = r.symbol + " "; bEl.appendChild(gr);
    const tg = row.querySelector(".itags");
    const tagList = [r.near ? `Near miss: ${r.near}` : r.status, r.depths.map(d => d.toFixed(0) + "%").join("\u2192"), r.rsRank !== null ? `RS ${r.rsRank}` : (r.rsNifty !== null ? `vs Nifty ${r.rsNifty >= 0 ? "+" : ""}${r.rsNifty.toFixed(0)}` : null), `Vol ${r.volRatio.toFixed(2)}\u00D7`, `${r.baseWeeks}w base`].filter(Boolean);
    tagList.forEach((t, k) => { const sp = document.createElement("span"); sp.className = "tag" + (k === 0 ? (r.volBreak ? " pd" : r.breakout ? " ib" : "") : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Pivot \u20B9${r.pivot.toFixed(2)} \u00B7 SL \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    const dd = row.querySelector(".vdist");
    dd.textContent = r.dist <= 0 ? `${Math.abs(r.dist).toFixed(1)}% above` : `${r.dist.toFixed(1)}% below`;
    if (r.dist <= 0) dd.classList.add("up");
    return row;
  }
  if (r.mode === "tbase") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach((t, k) => { const sp = document.createElement("span"); sp.className = "tag" + (k === 0 ? (r.lane === "TRIGGERED" ? " pd" : " ib") : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Pivot \u20B9${r.pivot20.toFixed(2)} \u00B7 15d low \u20B9${r.low15.toFixed(2)} \u00B7 Range15 ${r.range15}% \u00B7 contr ${r.contr10_20} \u00B7 vol ${r.volRatio} \u00B7 \u20B9${r.turnoverCr} Cr/day`;
    const dt = row.querySelector(".vdist");
    dt.textContent = r.lane === "TRIGGERED" ? "Triggered today \u2014 already moved, grading only" : `${Math.abs(r.distPivot).toFixed(1)}% below pivot \u00B7 ${Math.abs(r.pct52wh).toFixed(1)}% below 52w high`;
    if (r.lane === "TRIGGERED") dt.classList.add("up");
    return row;
  }
  if (r.mode === "rvol") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach(t => { const sp = document.createElement("span"); sp.className = "tag" + (t === "Purple dot" ? " pd" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Breakout \u20B9${r.level.toFixed(2)} \u00B7 SL \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    const de3 = row.querySelector(".vdist");
    de3.textContent = r.ext >= 0 ? `${r.ext.toFixed(1)}% above` : `${Math.abs(r.ext).toFixed(1)}% below`;
    de3.classList.add(r.ext >= 0 ? "up" : "down");
    return row;
  }
  if (r.mode === "india") {
    row.classList.add("irow");
    row.innerHTML = `<b></b><span class="itags"></span><span class="ilev"></span><span class="vdist"></span>`;
    row.querySelector("b").textContent = r.symbol;
    const tg = row.querySelector(".itags");
    r.tags.forEach(t => { const sp = document.createElement("span"); sp.className = "tag" + (t.startsWith("IB") ? " ib" : ""); sp.textContent = t; tg.appendChild(sp); });
    row.querySelector(".ilev").textContent = `Entry \u20B9${r.entry.toFixed(2)} \u00B7 SL \u20B9${r.sl.toFixed(2)} \u00B7 risk ${r.risk.toFixed(1)}%`;
    const de2 = row.querySelector(".vdist");
    de2.textContent = r.dist <= 0 ? "Triggered" : `${r.dist.toFixed(1)}% to entry`;
    if (r.dist <= 0) de2.classList.add("up");
    return row;
  }
  row.innerHTML = `<b></b><span class="vdep"></span><span class="vpiv"></span><span class="vdist"></span><span class="vvol"></span>`;
  row.querySelector("b").textContent = r.symbol;
  row.querySelector(".vdep").textContent = r.depths.map(d => d.toFixed(0) + "%").join(" \u2192 ");
  row.querySelector(".vpiv").textContent = `Pivot \u20B9${r.pivot.toFixed(2)}`;
  const de = row.querySelector(".vdist");
  de.textContent = r.dist <= 0 ? `${Math.abs(r.dist).toFixed(1)}% above` : `${r.dist.toFixed(1)}% below`;
  if (r.dist <= 0) de.classList.add("up");
  row.querySelector(".vvol").textContent = `Vol ${r.volRatio.toFixed(2)}\u00D7`;
  return row;
}

$("vScan").onclick = () => runVcp();
if ($("vResume")) {
  $("vResume").onclick = () => { const c = readCkpt(); if (c) runVcp(c); };
  $("vResumeX").onclick = () => { try { localStorage.removeItem(SCAN_CKPT); } catch {} showResume(); toast("Unfinished scan discarded"); };
  showResume();
}
function vcpModeUI() {
  const m = $("vMode").value, india = m === "india";
  $("setIndia").hidden = m !== "india"; $("setVcp").hidden = m !== "vcp"; $("setRvol").hidden = m !== "rvol";
  $("learnBox").hidden = m !== "learned"; $("setLearned").hidden = m !== "learned"; $("setManas").hidden = m !== "manas"; $("setFlag").hidden = m !== "flag"; $("setBase").hidden = m !== "base"; $("setCanslim").hidden = m !== "canslim"; $("setStart").hidden = m !== "start"; $("setUc").hidden = m !== "undercut"; $("setTight").hidden = m !== "tight"; $("drawBox").hidden = m !== "draw"; $("setSmc").hidden = m !== "smc"; $("setQulla").hidden = m !== "qulla"; $("setKell").hidden = m !== "kell"; $("setBottom").hidden = m !== "bottom"; $("setEp").hidden = m !== "ep";
  if (m === "ep") {
    $("vDesc").textContent = "Episodic pivot (Pradeep Bonde / Stockbee) \u2014 types: CLASSICAL EP (earnings / sales jump), 9M-VOLUME EP (monster volume, biggest in a year), STORY EP (news / theme), DELAYED EP (rests for weeks above the EP-day low, then breaks out), SUGAR BABY (low-priced, can run 100\u2013300%). A big surprise \u2014 results, an order, news \u2014 makes a NEGLECTED stock (flat or down for months) jump 8%+ in a day, usually on a gap, on the biggest volume in months, closing near the high. Buy the next day above the EP-day high, or on days 2\u20135 while it holds the EP-day low; stop = EP-day low. Strongest with a big earnings jump (shown from the quarterly results). Run after 3:30 pm.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    if (typeof eveUI === "function") eveUI();
    return;
  }
  if (m === "bottom") {
    $("vDesc").textContent = "Bottom finder (price-action rule from Groww\u2019s video). 1) THE 4TH BASE: a falling stock moves in steps \u2014 new low, sideways base, new low. Counting the bases that broke down, the 4th base is where sellers are usually exhausted: buy the break above that base\u2019s high, stop at the lowest point. 2) SELLING CLIMAX: the sharpest fall \u2014 5+ red candles in a row into a 52-week low on the highest volume \u2014 is capitulation: buy when price closes above the previous day\u2019s high, stop under the climax low. Works the same on commodities.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    if (typeof eveUI === "function") eveUI();
    return;
  }
  if (m === "kell") {
    $("vDesc").textContent = "First base after the turn (Oliver Kell\u2019s Cycle of Price Action, 9 / 21 / 50 EMA). Finds stocks that fell 25%+ into a low (reversal extension), have turned up \u2014 back above the 50 EMA, 9 over 21, 21 curling up to the 50 \u2014 and are now building their FIRST (or 2nd) base: 5\u201325 days sideways, no deeper than 15%, tight candles holding the 9 / 21, volume drying up. \u201CReady\u201D = pressed within 5% of the base high: buy the break on 1.5\u00D7 volume, stop under the base low or the 21 EMA. Run after 3:30 pm for tomorrow\u2019s list.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    if (typeof eveUI === "function") eveUI();
    return;
  }
  if (m === "qulla") {
    $("vDesc").textContent = "Qullamaggie (Kristjan Kullam\u00E4gi) \u2014 his two long setups, found before the entry. BREAKOUT: a 30\u2013100%+ move in 1\u20133 months, then an orderly 2\u20138 week base with higher lows and shrinking candles, surfing a rising 10 / 20-day average, volume drying up, price pressed under the base high; ADR 4%+. Buy the break of the high, stop = low of the day (max 1 ADR). EPISODIC PIVOT: a 10%+ gap on 3\u00D7+ volume in a stock that hadn\u2019t run up \u2014 buy above the gap-day high, stop = gap-day low. Exit: sell \u2153\u2013\u00BD after 3\u20135 days, trail the rest with the 10 / 20-day. Ranked by match % with his rules. Tip: run after 3:30 pm for tomorrow\u2019s list.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    if (typeof eveUI === "function") eveUI();
    return;
  }
  if (m === "smc") {
    $("vDesc").textContent = "Smart Money Concepts, buy side: after a downtrend (lower highs) the stock makes a higher low, then closes above the last lower high \u2014 a bullish Change of Character (CHoCH). Don\u2019t buy the break: buy when price comes back into the gap (fair value gap) or order block the move left behind. Stop under the higher low, target 2.5R. The chart shades the gap and order block and labels HH / HL / LH / LL.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    if (typeof eveUI === "function") eveUI();
    return;
  }
  if (m === "draw") {
    $("vDesc").textContent = "Draw a price shape (or pick a preset). Every stock\u2019s last N days of closes are scaled to the same box and compared with your drawing; results are ranked by match %. Like Chartink\u2019s pattern search.";
    drawPad();
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "tight") {
    $("vDesc").textContent = "Strength first, tightness next, volume confirms: a big move (50%+), a shallow base at the 52-week high above a rising 21 EMA / 50-day, then the last few candles tiny and pressed under the breakout line on drying volume (Ready \u2014 anticipation entry), or today closing above the line on heavy volume (Breakout).";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "undercut") {
    $("vDesc").textContent = "Range undercut & rally (TraderLion): a stock in an uptrend (rising 50-day above the 200-day) builds a flat base AT THE TOP (range high = 52-week high, right after the advance), then dips under the range low for 1\u20133 days (a shakeout that runs the stops) and snaps back. Falling stocks making new lows are excluded. Entry 1: close back above the range low, stop under the undercut low. Entry 2: above the range top, stop just under it. \u201CWatch\u201D = undercut now, not yet reclaimed.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "start") {
    $("vDesc").textContent = "Manas Arora\u2019s entry day, as marked on his charts: after a short quiet pause near the high in an uptrend (often at the 21 EMA), the stock opens near the prior close, barely dips below the open, then climbs and closes near the day\u2019s high, usually through the prior day\u2019s high. Repeated on the next day = add-on. Stop = that day\u2019s low. \u201CTomorrow\u2019s watchlist\u201D finds the quiet day BEFORE the \u25B2 (run after 3:30 pm IST); \u201CLive: forming now\u201D catches it during the session (run 9:30\u201310:30 am IST).";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "canslim") {
    $("vDesc").textContent = "Full CAN SLIM: C (quarterly EPS +25%, sales +20%), A (annual EPS growth 25%+/yr, rising each year, ROE 17%+), N (new high or base near pivot), S (accumulation A/B), L (RS Rating 80+), I (institutional holding 5%+) and M (Nifty trend on top). Earnings data updates itself every weekday evening (official NSE results first, Yahoo as backup).";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "base") {
    $("vDesc").textContent = "O\u2019Neil / CAN SLIM-style bases with a pivot: Flat base, Cup with handle, Double bottom \u2014 after a 30%+ run-up, above a rising 200-day, near the high. Shows the pivot, the 5% buy zone, a 7\u20138% stop, RS Rating (1\u201399) and A/D grade (A\u2013E). Price & volume only: check earnings separately.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "flag") {
    $("vDesc").textContent = "VCPSwing\u2019s Trading Flags 101: a strong 20%+ push in a few days, then a short, shallow, tight pause surfing the 10/20 EMA on drying volume. Entry above the 2\u20133 day high (or the parent bar after an inside day), stop at the day low or 2.5%. Day-1 expansions are shown first; extended moves are skipped.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "manas") {
    $("vDesc").textContent = "Two setups seen in Manas Arora\u2019s posted entries: A) a tight 2-week base right under the high after a 30%+ run-up, B) a pullback into a rising 21 EMA. Liquid, volatile leaders incl. new listings. Each result gives a buy-above trigger and a low-of-day or 2% stop, like his #NewPosition posts.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "learned") {
    $("vDesc").textContent = "Learns from real trades: measures each example on the day before its entry, turns the middle 80% of those measurements into rules, then finds stocks that look the same today. Shows a trigger (like his entries, just above the day\u2019s high), a 2% / LOD stop, and which trade each match looks most like.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  if (m === "tbase") {
    $("vDesc").textContent = "Pre-breakout VCP screen (lower-level bases) \u2014 uptrends still in a contracting base, 5\u201325% below their highs, before any breakout; inspired by public swing-trading methods. Pool gates: template score 4+; 5\u201325% below the 52-week high; 0\u201312% below the prior 20-session high; up no more than 15% in 20 sessions and 18% in 60; no more than 5% above the 10-day; 5/50-day volume 1.1 or less; \u20B95 Cr+ median turnover; up over 126 sessions; RS 70+ where rated; 15-session range 25% or less; 4+ of 5 VCP points (narrowing ranges, falling ATR, tight range, higher low). Triggered (in the pool yesterday, closed above that pivot) are listed last, at most 5. Most such stocks will not break out soon, or at all; an educational watchlist, not a signal to buy, and not affiliated with or endorsed by any individual trader.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    if (typeof eveUI === "function") eveUI();
    return;
  }
  if (m === "rvol") {
    $("vDesc").textContent = "Purple-dot style breakouts: a strong up day (5%+) on 2\u00D7+ normal volume, closing near the day\u2019s high and above a recent base. Shows the breakout level, stop-loss (breakout-day low) and whether it\u2019s still holding.";
    try { localStorage.setItem("gc:vcpmode", m); } catch {}
    return;
  }
  $("vDesc").textContent = india
    ? "Momentum stocks resting quietly: big 3-month run-up, beating Nifty, liquid, tight 5-day range just above a rising 21 EMA, volume drying up. Inside bars (incl. Ankur Patel\u2019s 2-day pattern) are tagged and listed first, with entry and stop-loss."
    : "Minervini VCP: full Trend Template, RS rank 70+, a 30%+ run-up, then 2\u20136 pullbacks each shallower with higher lows, a tight final contraction on drying volume, price at the pivot. Each match is graded A / B / C.";
  try { localStorage.setItem("gc:vcpmode", $("vMode").value); } catch {}
}
$("vMode").onchange = () => { vcpModeUI(); eveUI(); };

/* ───────── Tonight's results: scans run on GitHub every weekday evening (data/scans.json) ───────── */
let EVE = null;
async function loadEvening(force) {
  try {
    const res = await fetch(`data/scans.json${force ? `?t=${Date.now()}` : ""}`, { cache: "no-cache" });
    EVE = res.ok ? await res.json() : null;
  } catch { EVE = null; }
  if (EVE && EVE.modes) { const tb = await loadTbaseEvening(); if (tb && tb.date === EVE.dataDate) EVE.modes.tbase = tb; }
  eveUI();
  autoSaveEvening(false);                 // only if the member switched auto-save on (default off); silent on load
}
/* Auto-save: each new evening scan replaces the "Scan · …" watchlists (once per scan, on any device) */
const EVE_AUTO = "gc:eveAuto", EVE_SAVED = "gc:eveSaved";
function eveAutoOn() { try { return localStorage.getItem(EVE_AUTO) === "1"; } catch { return false; } }   // default OFF
const appLocked = () => document.documentElement.classList.contains("locked");
function autoSaveEvening(announce) {
  if (!EVE || !EVE.modes || !eveAutoOn() || appLocked()) return;
  let last = ""; try { last = localStorage.getItem(EVE_SAVED) || ""; } catch {}
  if (last === EVE.updated) return;
  const at = new Date(EVE.updated).getTime();
  // skip if a synced device already saved this scan (lists carry the scan time)
  const already = WL.lists.some(l => l.scanMode && l.items.some(i => i.scanAt === at));
  let n = 0, total = 0; const uniq = new Set();
  if (!already) {
    for (const [key, e] of Object.entries(EVE.modes)) {
      if (!e || !Array.isArray(e.results)) continue;
      if (!e.results.length && !scanListFor(key, false)) continue;   // don't create empty lists
      saveScanResults(key, e.results, at, true);
      n++; total += e.results.length; e.results.forEach(r => uniq.add(r.symbol));
    }
    if (n) wlSave();
  }
  try { localStorage.setItem(EVE_SAVED, EVE.updated); } catch {}
  if (n && announce) toast(`Saved to ${n} scanner watchlist${n > 1 ? "s" : ""}: ${total} scanner rows, ${uniq.size} unique stocks (raw scanner results, before the website's tradability gate)`);
}
function eveKey() {
  const m = $("vMode").value;
  if (m === "start") return $("sWhen").value === "ready" ? "start" : "startlive";
  return m;
}
function eveUI() {
  const box = $("eveBox"); if (!box) return;
  const k = eveKey(), e = EVE && EVE.modes && EVE.modes[k];
  if (!e) {
    box.hidden = false;
    $("eveText").textContent = EVE ? "This scanner isn\u2019t part of the evening scan (it needs your own drawing / examples) \u2014 use Scan below." : "Tonight\u2019s scan runs after the NSE close (about 5:40 pm IST, Monday to Friday). Results appear here then \u2014 or scan your own list below.";
    $("eveShow").hidden = true;
    return;
  }
  box.hidden = false;
  const upd = new Date(EVE.updated);
  $("eveText").textContent = `Evening scan: ${(EVE.scanned - (EVE.noData || 0)).toLocaleString("en-IN")} NSE stocks with data \u00B7 prices of ${fmtD(EVE.dataDate)} \u00B7 ${upd.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  $("eveShow").hidden = false;
  $("eveShow").textContent = `Show tonight\u2019s results \u2014 ${e.results.length} found`;
}
function showEvening() {
  const k = eveKey(), e = EVE && EVE.modes && EVE.modes[k];
  if (!e) return;
  const mode = $("vMode").value;
  vcp = { results: e.results, scanned: EVE.scanned, universe: `All NSE stocks (evening scan, ${fmtD(EVE.dataDate)})`, at: new Date(EVE.updated).getTime(), noData: EVE.noData, mode, evening: true, eveKey: k };
  for (const r of vcp.results) livePrice[r.symbol] = livePrice[r.symbol] || { close: r.close, date: r.date };
  try { localStorage.setItem(VCP_KEY, JSON.stringify(vcp)); } catch {}
  $("vProg").hidden = false;
  $("vBar").style.width = "100%";
  $("vProgText").textContent = `Tonight\u2019s results: ${(EVE.scanned - (EVE.noData || 0)).toLocaleString("en-IN")} scanned after the close, ${e.results.length} found (default settings).`;
  const RULES = { ep: typeof EP_RULES !== "undefined" ? EP_RULES : {}, bottom: typeof BOTTOM_RULES !== "undefined" ? BOTTOM_RULES : {}, kell: typeof KELL_RULES !== "undefined" ? KELL_RULES : {}, qulla: typeof QULLA_RULES !== "undefined" ? QULLA_RULES : {}, smc: typeof SMC_RULES !== "undefined" ? SMC_RULES : {}, flag: typeof FLAG_RULES !== "undefined" ? FLAG_RULES : {}, undercut: typeof UC_RULES !== "undefined" ? UC_RULES : {}, tight: typeof TIGHT_RULES !== "undefined" ? TIGHT_RULES : {}, vcp: typeof VCP_RULES !== "undefined" ? VCP_RULES : {} }[mode];
  const items = e.tally ? Object.entries(e.tally).filter(([x]) => x !== "ok").sort((a, b) => b[1] - a[1]) : [];
  $("vWhy").hidden = !items.length;
  $("vWhyList").innerHTML = "";
  for (const [x, v] of items) {
    const li = document.createElement("li");
    li.innerHTML = "<span></span><b></b>";
    li.querySelector("span").textContent = (RULES && RULES[x]) || x;
    li.querySelector("b").textContent = v;
    $("vWhyList").appendChild(li);
  }
  renderVcp();
  $("vResults").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("eveShow").onclick = showEvening;
if ($("eveAuto")) {
  $("eveAuto").checked = eveAutoOn();
  $("eveAuto").onchange = () => { try { localStorage.setItem(EVE_AUTO, $("eveAuto").checked ? "1" : "0"); } catch {} if ($("eveAuto").checked) { try { localStorage.removeItem(EVE_SAVED); } catch {} autoSaveEvening(true); } };
}
$("eveRefresh").onclick = () => loadEvening(true);
if ($("sWhen")) $("sWhen").addEventListener("change", eveUI);
loadEvening();
try { $("lExamples").value = localStorage.getItem("gc:learnText") || MANAS_EXAMPLES; } catch { $("lExamples").value = MANAS_EXAMPLES; }
$("lLearn").onclick = learnFromExamples;
$("lVcps").onclick = () => { $("lExamples").value = VCPS_EXAMPLES; };
$("lReset").onclick = () => { $("lExamples").value = MANAS_EXAMPLES; try { localStorage.removeItem("gc:learnText"); } catch {} };
renderLearned();
try { const m = localStorage.getItem("gc:vcpmode"); if (m && [...$("vMode").options].some(o => o.value === m)) $("vMode").value = m; } catch {}
vcpModeUI();
$("vUniverse").onchange = vcpUniverseLabels;
$("vPdf").onclick = () => {
  const syms = vcp.results.map(r => r.symbol);
  if (!syms.length || state.busy) return;
  $("step3").hidden = false;
  $("step3").scrollIntoView({ behavior: "smooth", block: "start" });
  const notes = {};
  for (const r of vcp.results) { try { notes[r.symbol] = scanItem(r).note; } catch {} }
  generate(syms, { notes });
};
function scanItem(r) {
        const note = r.mode === "ep"
          ? `Episodic pivot ${fmtD(r.epDate)} (+${r.gain}%, vol ${r.vr}\u00D7) \u00B7 match ${r.score}%: buy above \u20B9${r.trigger.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)} (${r.risk}%)`
          : r.mode === "bottom"
          ? `Bottom finder \u00B7 ${r.setup === "climax" ? `selling climax (${r.runLen} red days, \u2212${r.runDrop}%)` : `base ${r.baseNo} of the fall`}: buy above \u20B9${r.trigger.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)} (${r.risk}%)`
          : r.mode === "kell"
          ? `First base after the turn (${r.baseNo === 1 ? "1st" : "2nd"} base, ${r.days}d, ${r.depth}% deep) \u00B7 match ${r.score}%: buy above \u20B9${r.trigger.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)} (${r.risk}%)`
          : r.mode === "qulla"
          ? `Qullamaggie ${r.setup === "ep" ? `EP (gap +${r.gap}% on ${fmtD(r.epDate)})` : `breakout (move +${r.move}%, ${r.days}d base)`} \u00B7 match ${r.score}%: buy above \u20B9${r.trigger.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)} (${r.risk}%), trail 10/20-day`
          : r.mode === "smc"
          ? `Smart Money (${r.status}): buy \u20B9${r.zoneLo.toFixed(2)}-${r.zoneHi.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)}, target \u20B9${r.target.toFixed(2)}`
          : r.mode === "draw"
          ? `Drawn pattern: match ${r.score}% over the last ${r.win} days`
          : r.mode === "tight"
          ? `Match ${r.score}% \u00B7 ${r.status === "breakout" ? "Volume breakout" : "Tight near highs"}: ${r.status === "ready" ? "buy above" : "entry"} \u20B9${r.trigger.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)}, line \u20B9${r.line.toFixed(2)}, ${r.days || ""}tight ${r.tightPct}%`
          : r.mode === "undercut"
          ? `${({ base: "Base at top (no undercut yet)", watch: "Undercut, turning up", reclaim: "Reclaim today", inrange: "Reclaimed", breakout: "Breakout" })[r.status]}: ${r.status === "base" ? `watch low \u20B9${r.sup.toFixed(2)}, no trade yet` : `entry \u20B9${r.entry.toFixed(2)}, stop \u20B9${r.sl.toFixed(2)}`}, range \u20B9${r.sup.toFixed(1)}-${r.top.toFixed(1)}${r.ucPct ? `, undercut ${r.ucPct}%` : ""}`
          : r.mode === "start"
          ? (r.ready ? `Manas watch ${r.score}: tomorrow open \u20B9${r.openLo.toFixed(1)}-${r.openHi.toFixed(1)}, buy above \u20B9${r.trigger.toFixed(2)}, stop day's low` : `Manas entry ${fmtD(r.entryDate)}: \u20B9${r.trigger.toFixed(2)}, stop LOD \u20B9${r.sl.toFixed(2)} (${r.risk}%)`)
          : r.mode === "canslim"
          ? `CAN SLIM: pivot \u20B9${r.pivot.toFixed(2)}, stop \u20B9${r.stop.toFixed(2)}${r.rsRank !== null ? `, RS ${r.rsRank}` : ""}, A/D ${r.ad}${r.fund && r.fund.q !== null ? `, EPS +${r.fund.q}%` : ""}`
          : r.mode === "base"
          ? `${r.type}: pivot \u20B9${r.pivot.toFixed(2)}, buy zone to \u20B9${r.zoneTop.toFixed(2)}, stop \u20B9${r.stop.toFixed(2)}${r.rsRank !== null ? `, RS ${r.rsRank}` : ""}, A/D ${r.ad}`
          : r.mode === "flag"
          ? `Flag (pole +${r.pole}%, ${r.flagDays}d): buy above \u20B9${r.trigger.toFixed(2)}, stop ${r.stopType} \u20B9${r.sl.toFixed(2)}`
          : r.mode === "manas"
          ? `Setup ${r.setup}: buy above \u20B9${r.trigger.toFixed(2)}, stop ${r.stopType} \u20B9${r.sl.toFixed(2)} (${r.risk}%)`
          : r.mode === "learned"
          ? `Learned ${r.sim}%${r.like ? `, like ${r.like}` : ""}: trigger \u20B9${r.trigger.toFixed(2)} SL \u20B9${r.sl.toFixed(2)}`
          : r.mode === "vcp2"
          ? `VCP ${r.grade}${r.score}: pivot \u20B9${r.pivot.toFixed(2)} SL \u20B9${r.sl.toFixed(2)} (${r.depths.map(d => d.toFixed(0)).join("\u2192")}%${r.rsRank !== null ? `, RS ${r.rsRank}` : ""})`
          : r.mode === "tbase"
          ? `Pre-breakout VCP ${r.vcpPoints}/5${r.lane === "TRIGGERED" ? " (triggered)" : ""}: pivot \u20B9${r.pivot20.toFixed(2)} (${r.distPivot}%), ${r.pct52wh}% from 52w high, 15d low \u20B9${r.low15.toFixed(2)}`
          : r.mode === "rvol"
          ? `RVOL breakout ${fmtD(r.bDate)}: level \u20B9${r.level.toFixed(2)} SL \u20B9${r.sl.toFixed(2)} (RVOL ${r.rvol}\u00D7, +${r.move}%)`
          : r.mode === "india"
          ? `Entry \u20B9${r.entry.toFixed(2)} SL \u20B9${r.sl.toFixed(2)} (${r.tags.join(", ")})`
          : `VCP pivot \u20B9${r.pivot.toFixed(2)} (${r.depths.map(d => d.toFixed(0)).join("\u2192")}%)`;
        const plan = r.mode === "ep" ? { entry: r.trigger, sl: r.sl } : r.mode === "bottom" ? { entry: r.trigger, sl: r.sl } : r.mode === "kell" ? { entry: r.trigger, sl: r.sl } : r.mode === "qulla" ? { entry: r.trigger, sl: r.sl } : r.mode === "smc" ? { entry: r.entry, sl: r.sl } : r.mode === "tight" ? { entry: r.trigger, sl: r.sl } : r.mode === "undercut" ? { entry: r.entry, sl: r.sl } : r.mode === "start" ? { entry: r.trigger, sl: r.sl } : r.mode === "canslim" ? { entry: Math.max(r.pivot, r.close > r.pivot ? r.close : r.pivot), sl: r.stop } : r.mode === "base" ? { entry: Math.max(r.pivot, r.close > r.pivot ? r.close : r.pivot), sl: r.stop } : r.mode === "manas" || r.mode === "learned" || r.mode === "flag" ? { entry: r.trigger, sl: r.sl } : r.mode === "india" ? { entry: r.entry, sl: r.sl } : r.mode === "vcp2" ? { entry: r.pivot, sl: r.sl } : r.mode === "rvol" ? { entry: r.close, sl: r.sl } : r.mode === "tbase" ? { entry: r.trigger, sl: r.sl } : {};
        return { symbol: r.symbol, addedOn: ymd(new Date()), price: r.close, priceDate: r.date, note, source: "Scanner", ...plan };
}
$("vWatch").onclick = () => {
  const res = vcp.results;
  openPicker({
    title: `Add ${res.length} VCP stock${res.length > 1 ? "s" : ""} to\u2026`, mode: "target", exclude: null,
    onTarget: dest => {
      let n = 0;
      for (const r of res) {
        if (addToList(dest, scanItem(r))) n++;
      }
      wlSave(); refreshPrices(res.map(r => r.symbol));
      toast(`Added ${n} to ${dest.name}${res.length - n ? ` (${res.length - n} already there)` : ""}`);
    },
  });
};
/* ── Scanner watchlists: one list per scanner style, items keep the full scan result ── */
const SCAN_LIST_LABELS = { ep: "Episodic pivots", bottom: "Bottom finder", kell: "First base after the turn", qulla: "Qullamaggie setups", start: "Manas \u00B7 tomorrow\u2019s watchlist", startlive: "Manas \u00B7 entries (3 days)", tight: "Tight near highs", undercut: "Undercut & rally",
  smc: "Smart Money (CHoCH + gap)", flag: "Daily flag", manas: "Manas setups", india: "India momentum", rvol: "RVOL breakout", tbase: "Pre-breakout VCP bases", vcp: "VCP", base: "Base patterns", canslim: "CAN SLIM", draw: "Draw a pattern", learned: "Learned" };
function scanLabel(mode) {
  if (SCAN_LIST_LABELS[mode]) return SCAN_LIST_LABELS[mode];
  const o = [...$("vMode").options].find(x => x.value === mode);
  return o ? o.textContent.split(" (")[0].split(" \u2014")[0].split(" with ")[0].trim() : mode;
}
function compactScan(r) {
  const o = JSON.parse(JSON.stringify(r));
  delete o.fails;
  return o;
}
// key of the scanner list: Manas entry has two lists (tomorrow's watchlist / recent entries)
function scanListKey(mode) { return mode === "start" && $("sWhen") && $("sWhen").value !== "ready" ? "startlive" : mode; }
function scanListFor(key, create) {
  let L = WL.lists.find(l => l.scanMode === key);
  if (!L && create) { L = createList(`Scan \u00B7 ${scanLabel(key)}`); L.scanMode = key; L.renamedTs = Date.now(); }
  return L;
}
// put results into a scanner list; replace = the list becomes exactly these results (notes kept)
function saveScanResults(key, res, at, replace) {
  const L = scanListFor(key, true);
  const keep = new Set(res.map(r => r.symbol));
  if (replace) for (const it of [...L.items]) if (!keep.has(it.symbol)) removeFromList(L, it.symbol);
  let added = 0, updated = 0;
  for (const r of [...res].reverse()) {
    const have = L.items.find(i => i.symbol === r.symbol);
    const item = { ...scanItem(r), note: have ? have.note || "" : "", scan: compactScan(r), scanAt: at, scanMode: key };
    if (have) { Object.assign(have, item, { editedTs: Date.now() }); updated++; }
    else { L.items.unshift({ ...item, addedTs: Date.now() }); added++; }
  }
  return { L, added, updated };
}
$("vSaveScan").onclick = () => {
  const res = vcp.results || [];
  if (!res.length) return;
  const key = vcp.evening && vcp.eveKey ? vcp.eveKey : scanListKey(vcp.mode || $("vMode").value);
  const L0 = scanListFor(key, false);
  let replace = false;
  if (L0 && L0.items.length) {
    replace = confirm(`\u201C${L0.name}\u201D already has ${L0.items.length} stocks.\n\nOK = replace them with these ${res.length} results\nCancel = keep them and add / update these ${res.length}`);
  }
  const { L, added, updated } = saveScanResults(key, res, vcp.at || Date.now(), replace);
  WL.active = L.id;
  wlSave(); refreshPrices(res.map(r => r.symbol));
  toast(`${L.name}: ${added} added${updated ? `, ${updated} updated` : ""}`);
  if (typeof showTab === "function") showTab("watch");
};
$("vClear").onclick = () => { vcp = { results: [], scanned: 0, universe: "", at: null }; try { localStorage.removeItem(VCP_KEY); } catch {} renderVcp(); $("vProg").hidden = true; };
// keep the scan button's count current when Step 1 / watchlists change
const _refresh = refresh;
refresh = function () { _refresh(); vcpUniverseLabels(); };
const _renderWatch = renderWatch;
renderWatch = function () { _renderWatch(); vcpUniverseLabels(); };


/* ───────── Automatic sync between devices (private GitHub Gist) ─────────
 * Each device keeps its own copy; with a GitHub token (gist permission only) the app keeps one
 * private gist up to date. On open / when the app comes back to the front / every 2 minutes it
 * pulls; after any change it pushes. Both sides are merged: lists by id, stocks by symbol,
 * deletions remembered (tombstones) so a removed stock doesn't come back. */
const SYNC_KEY = "gc:sync";
const GIST_DESC = "Ganesh Charts sync (watchlists)";
const GIST_FILE = "ganesh-charts-watchlists.json";
let syncCfg = {};
try { syncCfg = JSON.parse(localStorage.getItem(SYNC_KEY) || "{}"); } catch { syncCfg = {}; }
let syncTimer = null, syncBusy = false;

function syncSaveCfg() { try { localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg)); } catch {} renderSyncStatus(); }
function syncOn() { return !!(syncCfg.token); }

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: { "Accept": "application/vnd.github+json", "Authorization": `Bearer ${syncCfg.token}`, ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
  });
  if (res.status === 401) throw new Error("token rejected (check it has the gist permission)");
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

function mergeWL(a, b) {
  // a = local, b = remote; returns merged copy
  const tombs = new Map();
  for (const t of [...(a.tomb || []), ...(b.tomb || [])]) tombs.set(t.key, Math.max(tombs.get(t.key) || 0, t.at));
  const byId = new Map();
  for (const src of [b, a]) {                                 // local processed last (wins ties)
    for (const l of src.lists || []) {
      const del = tombs.get(`${l.id}|*`) || 0;
      const cur = byId.get(l.id);
      if (!cur) {
        byId.set(l.id, { ...l, items: l.items.map(i => ({ ...i })) });
        continue;
      }
      if ((l.renamedTs || 0) >= (cur.renamedTs || 0)) { cur.name = l.name; cur.renamedTs = l.renamedTs; }
      for (const it of l.items) {
        const have = cur.items.find(x => x.symbol === it.symbol);
        if (!have) cur.items.push({ ...it });
        else if ((it.editedTs || it.addedTs || 0) >= (have.editedTs || have.addedTs || 0)) Object.assign(have, it);
      }
      cur._del = del;
    }
  }
  const lists = [];
  for (const l of byId.values()) {
    const del = tombs.get(`${l.id}|*`) || 0;
    const newest = Math.max(l.renamedTs || 0, ...l.items.map(i => i.addedTs || 0));
    if (del && newest <= del) continue;                      // list deleted (and nothing newer)
    l.items = l.items.filter(i => (i.addedTs || 0) > (tombs.get(`${l.id}|${i.symbol}`) || 0) || !tombs.has(`${l.id}|${i.symbol}`));
    delete l._del;
    lists.push(l);
  }
  // keep the local order of lists where possible
  const order = (a.lists || []).map(l => l.id);
  lists.sort((x, y) => (order.indexOf(x.id) + 1 || 1e9) - (order.indexOf(y.id) + 1 || 1e9));
  if (!lists.length) lists.push({ id: newId(), name: "Watchlist 1", items: [] });
  return {
    lists, active: lists.some(l => l.id === a.active) ? a.active : lists[0].id,
    tomb: [...tombs.entries()].map(([key, at]) => ({ key, at })).slice(-500),
    updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0),
  };
}

async function syncFindGist() {
  if (syncCfg.gistId) return syncCfg.gistId;
  for (let page = 1; page <= 3; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    const g = list.find(x => x.description === GIST_DESC || (x.files && x.files[GIST_FILE]));
    if (g) { syncCfg.gistId = g.id; syncSaveCfg(); return g.id; }
    if (list.length < 100) break;
  }
  return null;
}

function syncPayload() {
  return JSON.stringify({ app: "ganesh-charts", type: "watchlists-sync", version: 1, lists: WL.lists, tomb: WL.tomb || [], updatedAt: WL.updatedAt || Date.now() });
}

async function syncNow(reason) {
  if (!syncOn() || syncBusy) return;
  syncBusy = true;
  syncCfg.status = "Syncing\u2026"; renderSyncStatus();
  try {
    const id = await syncFindGist();
    if (!id) {
      const g = await gh("/gists", { method: "POST", body: JSON.stringify({ description: GIST_DESC, public: false, files: { [GIST_FILE]: { content: syncPayload() } } }) });
      syncCfg.gistId = g.id;
    } else {
      const g = await gh(`/gists/${id}`);
      const f = g.files && g.files[GIST_FILE];
      let remote = null;
      if (f) {
        let txt = f.content;
        if (f.truncated && f.raw_url) txt = await (await fetch(f.raw_url, { cache: "no-store" })).text();
        try { remote = JSON.parse(txt); } catch {}
      }
      const merged = remote && Array.isArray(remote.lists) ? mergeWL(WL, remote) : WL;
      const changedLocal = JSON.stringify(merged.lists) !== JSON.stringify(WL.lists);
      if (changedLocal) { WL = merged; wlSave(true); refreshPrices(); }
      else { WL.tomb = merged.tomb; }
      if (!remote || JSON.stringify(remote.lists) !== JSON.stringify(WL.lists)) {
        await gh(`/gists/${id}`, { method: "PATCH", body: JSON.stringify({ files: { [GIST_FILE]: { content: syncPayload() } } }) });
      }
    }
    syncCfg.lastSync = Date.now(); syncCfg.status = ""; syncCfg.error = "";
  } catch (e) {
    syncCfg.error = e.message || "sync failed";
  }
  syncBusy = false;
  syncSaveCfg();
}
function syncSchedulePush() {
  if (!syncOn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow("change"), 2500);
}
function renderSyncStatus() {
  const el = $("syncStatus");
  if (!el) return;
  if (!syncOn()) { el.textContent = "Auto-sync off"; $("syncBtn").textContent = "Set up auto-sync"; return; }
  $("syncBtn").textContent = "Sync settings";
  el.textContent = syncCfg.error ? `Auto-sync error: ${syncCfg.error}` : syncCfg.status ? syncCfg.status
    : syncCfg.lastSync ? `Auto-sync on \u00B7 synced ${new Date(syncCfg.lastSync).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "Auto-sync on";
  el.className = "small" + (syncCfg.error ? " err" : "");
}
$("syncBtn").onclick = () => {
  renderPersist();
  $("syncToken").value = syncCfg.token || "";
  $("syncOff").hidden = !syncOn();
  $("syncSheet").hidden = false;
};
$("syncClose").onclick = () => { $("syncSheet").hidden = true; };
$("syncSheet").onclick = e => { if (e.target === $("syncSheet")) $("syncSheet").hidden = true; };
$("syncSave").onclick = async () => {
  const t = $("syncToken").value.trim();
  if (!/^(ghp_|github_pat_|gho_)[A-Za-z0-9_]{20,}$/.test(t)) { alert("That doesn't look like a GitHub token (it starts with ghp_ or github_pat_)."); return; }
  syncCfg = { token: t };
  syncSaveCfg();
  askPersist().then(renderPersist);
  $("syncSheet").hidden = true;
  await syncNow("setup");
  toast(syncCfg.error ? `Sync problem: ${syncCfg.error}` : "Auto-sync is on");
};
$("syncOff").onclick = () => {
  if (!confirm("Turn off auto-sync on this device? Your lists stay here; the token is removed.")) return;
  syncCfg = {}; syncSaveCfg(); $("syncSheet").hidden = true;
};
// Ask the browser to keep this app's data (watchlists, sync token) even when the phone is low on
// space. Without this, Android can silently clear a web app's storage.
async function askPersist() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}
async function renderPersist() {
  const el = $("persistNote");
  if (!el) return;
  let ok = null;
  try { ok = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch {}
  el.textContent = ok === true ? "Storage: protected (the phone won\u2019t clear it on its own)."
    : ok === false ? "Storage: not protected \u2014 the phone may clear it when space is low. Auto-sync keeps a copy on GitHub, so you can restore with the same token."
    : "";
  el.className = "small" + (ok === false ? " err" : "");
}
askPersist().then(renderPersist);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncNow("focus"); });
setInterval(() => { if (document.visibilityState === "visible") syncNow("timer"); }, 120000);
renderSyncStatus();

restore();
$("pdOpts").hidden = !$("pdOn").checked;
refresh();
renderSaved();
renderVcp();
syncNow("open");
renderWatch();
refreshPrices();

/* ───────── Market breadth (data/breadth.json, written every weekday evening by GitHub Actions) ─────────
 * Like Manas Arora's breadth table: how many NSE stocks moved 4.5%+ today, 20%+ in 5 days, and how
 * many close above / below their 20, 50 and 200-day averages. A jump in "above 20-day" is the market
 * itself breaking out. */
let BREADTH = null, brShown = 15, brSel = null;
async function loadBreadth(force) {
  $("brNote").textContent = "Loading breadth data…";
  try {
    const res = await fetch(`data/breadth.json${force ? `?t=${Date.now()}` : ""}`, { cache: "no-cache" });
    BREADTH = res.ok ? await res.json() : null;
  } catch { BREADTH = null; }
  renderBreadth();
  if (typeof renderLedger === "function" && $("hlCard")) renderLedger();
}
const brPct = (a, b) => (a + b) ? Math.round(a / (a + b) * 100) : 0;
function renderBreadth() {
  const R = BREADTH && Array.isArray(BREADTH.rows) ? BREADTH.rows : [];
  if (!R.length) {
    $("brNote").textContent = "No breadth data yet — it arrives with the evening update after the NSE close (about 4:45 pm IST on weekdays).";
    $("brTiles").innerHTML = ""; $("brTable").innerHTML = ""; $("brMore").hidden = true; $("brChartCap").textContent = "";
    return;
  }
  const t = R[0], y = R[1] || null;
  const upd = new Date(BREADTH.updated);
  $("brNote").textContent = `Latest: ${fmtD(t.d)} · ${t.n.toLocaleString("en-IN")} NSE stocks traded · updated ${upd.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  // headline tiles
  const tiles = $("brTiles"); tiles.innerHTML = "";
  const tile = (label, val, sub, cls) => {
    const d = document.createElement("div"); d.className = "brtile";
    d.innerHTML = "<small></small><b></b><span></span>";
    d.querySelector("small").textContent = label; d.querySelector("b").textContent = val;
    const s = d.querySelector("span"); s.textContent = sub || ""; if (cls) s.className = cls;
    tiles.appendChild(d);
  };
  const jump = y && y.a20 ? Math.round((t.a20 / y.a20 - 1) * 100) : null;
  tile("Above 20-day avg", t.a20.toLocaleString("en-IN"), jump === null ? `${brPct(t.a20, t.b20)}%` : `${jump >= 0 ? "▲ +" : "▼ "}${jump}% vs yesterday`, jump === null ? "" : jump >= 0 ? "up" : "down");
  tile("Up 4.5%+ / Down 4.5%+", `${t.up45} / ${t.dn45}`, t.up45 >= t.dn45 ? "more up" : "more down", t.up45 >= t.dn45 ? "up" : "down");
  tile("Above 50-day avg", `${brPct(t.a50, t.b50)}%`, `${t.a50.toLocaleString("en-IN")} stocks`);
  tile("52-week highs / lows", `${t.hi52} / ${t.lo52}`, t.hi52 >= t.lo52 ? "more highs" : "more lows", t.hi52 >= t.lo52 ? "up" : "down");
  drawBreadthChart();
  // table
  const tb = $("brTable"); tb.innerHTML = "";
  const head = tb.insertRow();
  for (const h of ["Date", "Up 4.5%+", "Down 4.5%+", "Up 20% in 5d", "Down 20% in 5d", "Above 20d", "Below 20d", "Above 50d", "Above 200d", "52w highs", "52w lows"]) {
    const th = document.createElement("th"); th.textContent = h; head.appendChild(th);
  }
  const L = BREADTH.lists || {};
  R.slice(0, brShown).forEach((r, i) => {
    const p = R[i + 1];
    const tr = tb.insertRow();
    const cell = (txt, cls, list, title) => {
      const td = tr.insertCell();
      if (list && list.length) {
        const b = document.createElement("button"); b.type = "button"; b.textContent = txt;
        b.onclick = () => showBreadthList(title, list, r.d);
        td.appendChild(b);
      } else td.textContent = txt;
      if (cls) td.className = cls;
      return td;
    };
    const l = L[r.d] || {};
    cell(fmtD(r.d));
    cell(r.up45, r.up45 > r.dn45 ? "up" : "", l.up45, `Up 4.5%+ on ${fmtD(r.d)}`);
    cell(r.dn45, r.dn45 > r.up45 ? "down" : "", l.dn45, `Down 4.5%+ on ${fmtD(r.d)}`);
    cell(r.up20, r.up20 > r.dn20 ? "up" : "", l.up20, `Up 20%+ in 5 days to ${fmtD(r.d)}`);
    cell(r.dn20, r.dn20 > r.up20 ? "down" : "", l.dn20, `Down 20%+ in 5 days to ${fmtD(r.d)}`);
    const k = cell(r.a20, "key");
    if (p && p.a20) { const ch = Math.round((r.a20 / p.a20 - 1) * 100); const s = document.createElement("small"); s.textContent = `${ch >= 0 ? "+" : ""}${ch}%`; s.className = ch >= 0 ? "up" : "down"; k.appendChild(s); }
    { const td = cell(r.b20); const sm = document.createElement("small"); sm.textContent = `${brPct(r.b20, r.a20)}%`; sm.className = "pct"; td.appendChild(sm); }
    for (const [a, b] of [[r.a50, r.b50], [r.a200, r.b200]]) {      // number of stocks + share of all stocks
      const td = cell(a.toLocaleString("en-IN"));
      const sm = document.createElement("small"); sm.textContent = `${brPct(a, b)}%`; sm.className = "pct"; td.appendChild(sm);
    }
    cell(r.hi52, r.hi52 > r.lo52 ? "up" : "", l.hi52, `52-week highs on ${fmtD(r.d)}`);
    cell(r.lo52, r.lo52 > r.hi52 ? "down" : "");
  });
  $("brMore").hidden = brShown >= R.length;
}

function drawBreadthChart() {
  const cv = $("brChart"), R = (BREADTH.rows || []).slice(0, 60).reverse();
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 150;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const L = 30, Rr = W - 8, T = 8, B = H - 18;
  const X = i => L + (R.length > 1 ? i / (R.length - 1) : 0.5) * (Rr - L), Y = v => B - v / 100 * (B - T);
  ctx.font = "10px -apple-system, Helvetica, Arial, sans-serif"; ctx.fillStyle = cssVar("--sec", "#6B7280"); ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (const v of [0, 25, 50, 75, 100]) {
    ctx.strokeStyle = v === 50 ? cssVar("--sec", "#C9CED8") : cssVar("--line", "#EEF0F4"); ctx.lineWidth = 1; ctx.setLineDash(v === 50 ? [4, 3] : []);
    ctx.beginPath(); ctx.moveTo(L, Y(v)); ctx.lineTo(Rr, Y(v)); ctx.stroke(); ctx.fillText(`${v}%`, L - 4, Y(v));
  }
  ctx.setLineDash([]);
  if (R.length) {
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(fmtD(R[0].d), L, B + 4); ctx.textAlign = "right"; ctx.fillText(fmtD(R[R.length - 1].d), Rr, B + 4);
    ctx.strokeStyle = cssVar("--blue", "#6D28D9"); ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.beginPath();
    R.forEach((r, i) => { const v = brPct(r.a20, r.b20); i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)); });
    ctx.stroke();
    const last = R[R.length - 1]; ctx.fillStyle = cssVar("--blue", "#6D28D9"); ctx.beginPath(); ctx.arc(X(R.length - 1), Y(brPct(last.a20, last.b20)), 4, 0, Math.PI * 2); ctx.fill();
  }
  $("brChartCap").textContent = "% of stocks above their 20-day average (last 60 days). Above 50% = most stocks rising; a sharp jump from a low = breadth breaking out. Tap the chart for a day’s value.";
  cv.onpointerdown = cv.onpointermove = e => {
    if (e.type === "pointermove" && e.pointerType !== "mouse") return;
    const rect = cv.getBoundingClientRect(), x = e.clientX - rect.left;
    const i = Math.max(0, Math.min(R.length - 1, Math.round((x - L) / ((Rr - L) / Math.max(1, R.length - 1)))));
    const r = R[i]; if (!r) return;
    drawBreadthChartBase(ctx, R, X, Y, L, Rr, T, B, W, H, i);
    $("brChartCap").textContent = `${fmtD(r.d)}: ${brPct(r.a20, r.b20)}% above 20-day (${r.a20} stocks) · up 4.5%+ ${r.up45}, down 4.5%+ ${r.dn45}`;
  };
}
function drawBreadthChartBase(ctx, R, X, Y, L, Rr, T, B, W, H, i) {
  const cv = $("brChart");
  cv.onpointerdown = cv.onpointermove = null;
  drawBreadthChart();                                    // redraw clean, then the crosshair
  ctx.strokeStyle = "#9CA3AF"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(i), T); ctx.lineTo(X(i), B); ctx.stroke();
  ctx.fillStyle = cssVar("--card", "#fff"); ctx.strokeStyle = cssVar("--blue", "#6D28D9"); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(X(i), Y(brPct(R[i].a20, R[i].b20)), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}
function showBreadthList(title, list, day) {
  brSel = { title, syms: list.map(x => x[0]), list, day };
  $("brListTitle").textContent = `${title} · ${list.length} stock${list.length === 1 ? "" : "s"}`;
  const box = $("brSyms"); box.innerHTML = "";
  for (const [s, v] of list) {
    const b = document.createElement("button"); b.type = "button";
    b.textContent = `${s} ${v >= 0 ? "+" : ""}${v}%`;
    b.onclick = () => openChartWin(s, breadthSource());
    box.appendChild(b);
  }
  $("brList").hidden = false;
  $("brList").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function breadthSource() {
  const m = new Map(brSel.list);
  return { kind: "list", name: brSel.title, symbols: brSel.syms,
    item: sym => ({ symbol: sym, addedOn: brSel.day, note: `${brSel.title}: ${m.get(sym) >= 0 ? "+" : ""}${m.get(sym)}%` }) };
}
$("brOpen").onclick = () => { if (brSel && brSel.syms.length) openChartWin(brSel.syms[0], breadthSource()); };
$("brPdf").onclick = () => { if (brSel && brSel.syms.length) makeWlPdf([{ name: brSel.title, symbols: brSel.syms }]); };
$("brListClose").onclick = () => { $("brList").hidden = true; };
$("brMore").onclick = () => { brShown += 30; renderBreadth(); };
$("brRefresh").onclick = () => { loadBreadth(true); if (typeof loadStocks === "function") loadStocks(true); };
window.addEventListener("resize", () => { if (BREADTH && BREADTH.rows && BREADTH.rows.length) drawBreadthChart(); });
loadBreadth();

/* ───────── Breadth ledger (like Manas Arora's): fresh highs vs lows, 60-session heatmap, monthly thrust,
 * industries where highs cluster, broad momentum, RS rating 1–99. Data: data/breadth.json + data/stocks.json,
 * both written every weekday evening by the "Update market breadth" GitHub action. ───────── */
let STOCKS = null, hlWin = "1m", hlRange = 63, indShown = 15, rsShown = 60;
async function loadStocks(force) {
  try {
    const res = await fetch(`data/stocks.json${force ? `?t=${Date.now()}` : ""}`, { cache: "no-cache" });
    STOCKS = res.ok ? await res.json() : null;
  } catch { STOCKS = null; }
  renderLedger();
}
const LEDGER_WIN = { "1m": ["h1m", "l1m", "1-month"], "6m": ["h6m", "l6m", "6-month"], "52": ["h52", "l52", "52-week"] };
const BITS = { "1m": 1, "3m": 2, "6m": 4, "52": 8 };
function stockList(title, arr, fmt, day) {
  // arr: [[symbol, value]] → a chart-window source
  const syms = arr.map(x => x[0]), m = new Map(arr);
  return { kind: "list", name: title, symbols: syms, item: sym => ({ symbol: sym, addedOn: day || (STOCKS && STOCKS.d), note: `${title}: ${fmt(m.get(sym))}` }) };
}
function fillChips(box, title, arr, fmt, limit) {
  box.innerHTML = "";
  const src = stockList(title, arr, fmt);
  arr.slice(0, limit || arr.length).forEach(([s, v]) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = `${s} ${fmt(v)}`;
    b.onclick = () => openChartWin(s, src); box.appendChild(b);
  });
  return src;
}
function ledgerStocks(pred) {
  if (!STOCKS || !STOCKS.s) return [];
  return Object.entries(STOCKS.s).filter(([s, e]) => pred(e, s));
}
function renderLedger() {
  const R = BREADTH && Array.isArray(BREADTH.rows) ? BREADTH.rows.filter(r => r.h1m != null) : [];
  const has = R.length > 0;
  for (const id of ["hlCard", "indCard", "rsCard"]) $(id).classList.toggle("ledgerEmpty", !has && id === "hlCard");
  if (!has) {
    $("hlNote").textContent = "Highs / lows data arrives with the next evening update (weekdays after the close).";
    $("hlBars").innerHTML = ""; $("heat").innerHTML = ""; $("thrTiles").innerHTML = "";
  } else {
    renderHlBars(R); drawHlChart(R); renderHeat(R); if (!$("hlTabWrap").hidden) renderHlTable(R);
  }
  renderIndustries(); renderTurns(); renderRsUp(); renderMomentum(); renderRs();
}
function renderHlBars(R) {
  const t = R[0];
  $("hlNote").textContent = `${fmtD(t.d)} · stocks trading past their 1-month, 6-month and 52-week high (right, teal) or low (left, clay), on the intraday high / low. Tap a number to list the stocks, then \u201CView charts\u201D to flip through them.`;
  const box = $("hlBars"); box.innerHTML = "";
  const mx = Math.max(1, ...["1m", "6m", "52"].flatMap(w => [t[LEDGER_WIN[w][0]], t[LEDGER_WIN[w][1]]]));
  for (const w of ["1m", "6m", "52"]) {
    const [hk, lk, name] = LEDGER_WIN[w], h = t[hk], l = t[lk];
    const row = document.createElement("div"); row.className = "hlrow";
    row.innerHTML = `<button type="button" class="hlnum lo"></button><div class="hlbar lo"><i></i></div><span class="hllab"></span><div class="hlbar hi"><i></i></div><button type="button" class="hlnum hi"></button>`;
    row.querySelector(".hllab").textContent = name;
    row.querySelector(".hlbar.lo i").style.width = `${l / mx * 100}%`;
    row.querySelector(".hlbar.hi i").style.width = `${h / mx * 100}%`;
    const bl = row.querySelector(".hlnum.lo"), bh = row.querySelector(".hlnum.hi");
    bl.textContent = `${l} \u203A`; bh.textContent = `${h} \u203A`;
    bl.setAttribute("aria-label", `${l} stocks at ${name} lows`); bh.setAttribute("aria-label", `${h} stocks at ${name} highs`);
    const open = (bitKey, isHigh) => {
      const arr = ledgerStocks(e => ((isHigh ? e.hb : e.lb) || 0) & BITS[bitKey]).map(([s, e]) => [s, e.r1]).sort((a, b) => isHigh ? b[1] - a[1] : a[1] - b[1]);
      showLedgerList(`${name} ${isHigh ? "highs" : "lows"} (${fmtD(STOCKS ? STOCKS.d : t.d)})`, arr, v => `${v >= 0 ? "+" : ""}${v}%`);
    };
    bh.onclick = () => open(w, true); bl.onclick = () => open(w, false);
    box.appendChild(row);
  }
}
let hlSrc = null, indSrc = null;
function showLedgerList(title, arr, fmt) {
  $("hlListTitle").textContent = `${title} · ${arr.length} stock${arr.length === 1 ? "" : "s"}`;
  hlSrc = fillChips($("hlSyms"), title, arr, fmt);
  $("hlCharts").hidden = !arr.length;
  $("hlList").hidden = false;
  if (!STOCKS) $("hlListTitle").textContent += " — stock list arrives with the next breadth run";
  $("hlList").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function drawHlChart(R) {
  const cv = $("hlChart"), D = R.slice(0, hlRange).reverse(), [hk, lk, name] = LEDGER_WIN[hlWin];
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 170;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const L = 34, Rr = W - 8, T = 8, B = H - 18;
  const mx = Math.max(5, ...D.map(r => Math.max(r[hk], r[lk])));
  const X = i => L + (D.length > 1 ? i / (D.length - 1) : 0.5) * (Rr - L), Y = v => B - v / mx * (B - T);
  ctx.font = "10px -apple-system, Helvetica, Arial, sans-serif"; ctx.fillStyle = cssVar("--sec", "#6B7280"); ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (let g = 0; g <= 4; g++) { const v = Math.round(mx * g / 4); ctx.strokeStyle = cssVar("--line", "#EEF0F4"); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L, Y(v)); ctx.lineTo(Rr, Y(v)); ctx.stroke(); ctx.fillText(v, L - 4, Y(v)); }
  if (D.length) { ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillText(fmtD(D[0].d), L, B + 4); ctx.textAlign = "right"; ctx.fillText(fmtD(D[D.length - 1].d), Rr, B + 4); }
  const line = (key, col) => { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.beginPath(); D.forEach((r, i) => i ? ctx.lineTo(X(i), Y(r[key])) : ctx.moveTo(X(i), Y(r[key]))); ctx.stroke(); };
  line(lk, cssVar("--clay", "#B4532A")); line(hk, cssVar("--teal", "#0F766E"));
  const cap = i => { const r = D[i]; $("hlCap").textContent = `${fmtD(r.d)}: ${r[hk]} ${name} highs · ${r[lk]} ${name} lows${r[hk] > r[lk] ? " — highs lead" : r[lk] > r[hk] ? " — lows lead" : ""}`; };
  $("hlCap").textContent = `${name} highs (teal) vs lows (clay), last ${D.length} sessions. Highs leading lows and rising = broad strength. Tap for a day.`;
  cv.onpointerdown = e => {
    const rect = cv.getBoundingClientRect(), i = Math.max(0, Math.min(D.length - 1, Math.round((e.clientX - rect.left - L) / ((Rr - L) / Math.max(1, D.length - 1)))));
    drawHlChart(R); ctx.strokeStyle = "#9CA3AF"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(i), T); ctx.lineTo(X(i), B); ctx.stroke(); cap(i);
  };
}
function renderHlTable(R) {
  const tb = $("hlTable"); tb.innerHTML = "";
  const head = tb.insertRow();
  for (const h of ["Date", "1M highs", "1M lows", "6M highs", "6M lows", "52W highs", "52W lows", "Thrust"]) { const th = document.createElement("th"); th.textContent = h; head.appendChild(th); }
  R.slice(0, hlRange).forEach(r => {
    const tr = tb.insertRow();
    const c = (v, cls) => { const td = tr.insertCell(); td.textContent = v; if (cls) td.className = cls; };
    c(fmtD(r.d));
    for (const [h, l] of [[r.h1m, r.l1m], [r.h6m, r.l6m], [r.h52, r.l52]]) { c(h, h > l ? "up" : ""); c(l, l > h ? "down" : ""); }
    const th = r.thU - r.thD; c(`${th > 0 ? "+" : ""}${th}`, th > 0 ? "up" : th < 0 ? "down" : "");
  });
}
function renderHeat(R) {
  const D = R.slice(0, 60).reverse(), box = $("heat"); box.innerHTML = "";
  const tealRgb = cssVar("--tealRgb", "15,118,110"), clayRgb = cssVar("--clayRgb", "180,83,42");
  D.forEach(r => {
    const net = (r.h1m - r.l1m) / Math.max(1, r.n) * 100;           // net 1-month highs, % of stocks
    const a = Math.min(1, Math.abs(net) / 8) * 0.85 + 0.12;
    const b = document.createElement("button"); b.type = "button"; b.className = "hcell";
    b.style.background = Math.abs(net) < 0.3 ? "var(--line)" : `rgba(${net > 0 ? tealRgb : clayRgb},${a.toFixed(2)})`;
    b.title = fmtD(r.d);
    b.onclick = () => { box.querySelectorAll(".hcell.sel").forEach(x => x.classList.remove("sel")); b.classList.add("sel");
      const th = r.thU - r.thD;
      $("heatCap").textContent = `${fmtD(r.d)}: ${r.h1m} one-month highs vs ${r.l1m} lows (net ${net >= 0 ? "+" : ""}${net.toFixed(1)}% of ${r.n}) · 52-week ${r.h52} / ${r.l52} · thrust ${th >= 0 ? "+" : ""}${th}`; };
    box.appendChild(b);
  });
  $("heatCap").textContent = `Oldest → newest, ${D.length} sessions. Teal = more stocks at fresh 1-month highs than lows (broad strength); clay = more lows (broad weakness); darker = stronger. Tap a day.`;
  const t = R[0], th = t.thU - t.thD, tiles = $("thrTiles"); tiles.innerHTML = "";
  const tile = (label, val, sub, cls) => { const d = document.createElement("div"); d.className = "brtile"; d.innerHTML = "<small></small><b></b><span></span>"; d.querySelector("small").textContent = label; d.querySelector("b").textContent = val; const s = d.querySelector("span"); s.textContent = sub; if (cls) s.className = cls; tiles.appendChild(d); };
  const avg = R.slice(0, 20).reduce((a, r) => a + r.thU - r.thD, 0) / Math.min(20, R.length);
  tile("Monthly thrust", `${th > 0 ? "+" : ""}${th}`, `20-day avg ${avg >= 0 ? "+" : ""}${avg.toFixed(0)}`, th > 0 ? "up" : th < 0 ? "down" : "");
  tile("Up 25%+ in 20 days", t.thU, "stocks", "up");
  tile("Down 25%+ in 20 days", t.thD, "stocks", "down");
}
function industryStats() {
  const by = new Map();
  for (const [s, e] of ledgerStocks(e => e.i)) {
    if (!by.has(e.i)) by.set(e.i, []);
    by.get(e.i).push([s, e]);
  }
  return [...by.entries()].filter(([, a]) => a.length >= 3);
}
function fillIndSelects() {
  const names = industryStats().map(([i]) => i).sort();
  for (const id of ["momInd", "rsInd"]) {
    const sel = $(id), cur = sel.value; sel.innerHTML = "";
    const o = document.createElement("option"); o.value = ""; o.textContent = "All industries"; sel.appendChild(o);
    for (const n of names) { const op = document.createElement("option"); op.value = n; op.textContent = n; sel.appendChild(op); }
    if (names.includes(cur)) sel.value = cur;
  }
}
function barRow(box, label, sub, a, b, onclick) {
  const row = document.createElement("button"); row.type = "button"; row.className = "indrow";
  row.innerHTML = `<span class="indname"><b></b><small></small></span><span class="indbars"><i class="d"></i><i class="p"></i></span><span class="indpct"></span>`;
  row.querySelector("b").textContent = label; row.querySelector("small").textContent = sub;
  row.querySelector("i.d").style.width = `${a}%`; row.querySelector("i.p").style.width = `${Math.max(0, b - a)}%`;
  row.querySelector(".indpct").textContent = Math.round(a) === Math.round(b) ? `${Math.round(a)}%` : `${Math.round(a)}% · ${Math.round(b)}%`;
  row.onclick = onclick; box.appendChild(row);
}
function renderIndustries() {
  const box = $("indList"); box.innerHTML = "";
  if (!STOCKS) { $("indNote").textContent = "Industry data arrives with the next evening update."; $("indMore").hidden = true; return; }
  fillIndSelects(); fillIndPick();
  const st = industryStats().map(([i, a]) => {
    const h3 = a.filter(([, e]) => (e.hb || 0) & (BITS["3m"] | BITS["6m"] | BITS["52"])).length;     // a 6M / 52W high is also a 3M high
    const h1 = a.filter(([, e]) => e.hb).length;
    return { i, n: a.length, p3: h3 / a.length * 100, p1: h1 / a.length * 100, a };
  }).filter(x => x.p1 > 0).sort((x, y) => y.p3 - x.p3 || y.p1 - x.p1);
  $("indNote").textContent = `${fmtD(STOCKS.d)} · industries with 3+ stocks, ranked by the share at a 3-month high (dark) and a 1-month high (pale). Tap an industry to see all its stocks (\u2605 = at a fresh high) and their charts.`;
  st.slice(0, indShown).forEach(x => barRow(box, x.i, `${x.n} stocks \u00B7 tap for all`, x.p3, x.p1, () => openIndustry(x.i)));
  if (!st.length) box.textContent = "No industry has stocks at fresh highs today.";
  $("indMore").hidden = st.length <= indShown;
}
function openIndustry(name) {
  const all = ledgerStocks(e => e.i === name);
  // stocks at fresh highs first (★), then by RS rating, then by today's change
  const arr = all.map(([s, e]) => [s, e]).sort((a, b) => (!!b[1].hb - !!a[1].hb) || ((b[1].rs || 0) - (a[1].rs || 0)) || ((b[1].r1 || 0) - (a[1].r1 || 0)));
  const nh = all.filter(([, e]) => e.hb).length, nl = all.filter(([, e]) => e.lb).length;
  $("indSelTitle").textContent = `${name} \u00B7 ${all.length} stocks \u00B7 ${nh} at fresh highs (\u2605)${nl ? ` \u00B7 ${nl} at fresh lows` : ""}`;
  const fmt = e => `${e.hb ? "\u2605 " : ""}${e.rs ? `RS ${e.rs} ` : ""}${e.r1 >= 0 ? "+" : ""}${e.r1}%`;
  indSrc = fillChips($("indSyms"), name, arr, fmt);
  $("indSel").hidden = false; $("indCharts").hidden = !arr.length;
  $("indSel").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function fillIndPick() {
  const sel = $("indPick"); if (!sel) return;
  const names = industryStats().map(([i, a]) => [i, a.length]).sort((a, b) => a[0].localeCompare(b[0]));
  sel.innerHTML = "";
  const o = document.createElement("option"); o.value = ""; o.textContent = `Pick any industry (${names.length})`; sel.appendChild(o);
  for (const [n, k] of names) { const op = document.createElement("option"); op.value = n; op.textContent = `${n} (${k})`; sel.appendChild(op); }
}
function renderTurns() {
  const box = $("turnList"); if (!box) return; box.innerHTML = "";
  const I = STOCKS && STOCKS.ind;
  if (!I || !I._market) { $("turnNote").textContent = "Arrives with the next evening update."; return; }
  const m = I._market, minGain = parseInt($("turnGain").value) || 15;
  const st = Object.entries(I).filter(([k]) => k !== "_market").map(([i, x]) => ({ i, ...x, gain: x.a50 - x.a50p, rel: x.r20 - m.r20 }))
    // weak for months (lagging the market over 6 months, or mostly below the 50-day 20 sessions ago) …
    .filter(x => x.r126p < m.r126 || x.a50p <= 40)
    // … and now turning: many more stocks back above the 50-day, and beating the market over 20 days
    .filter(x => x.gain >= minGain && x.rel > 0)
    .map(x => ({ ...x, score: x.gain + 2 * x.rel, stage: x.a50 >= 60 && x.a200 > x.a200p ? "Turn confirmed" : "Early turn" }))
    .sort((a, b) => b.score - a.score);
  $("turnNote").textContent = `${fmtD(STOCKS.d)} \u00B7 ${st.length} industr${st.length === 1 ? "y" : "ies"} that were weak (lagging the market over 6 months, or mostly below the 50-day) and are now turning up: share above the 50-day up ${minGain}+ points in 20 sessions and beating the market (median +${m.r20}% in 20 days). Grey = 20 sessions ago, teal = the gain. Tap for its stocks.`;
  st.slice(0, 20).forEach(x => {
    const row = document.createElement("button"); row.type = "button"; row.className = "indrow";
    row.innerHTML = `<span class="indname"><b></b><small></small></span><span class="indbars"><i class="was"></i><i class="d"></i></span><span class="indpct"></span>`;
    row.querySelector("b").textContent = x.i;
    row.querySelector("small").textContent = `${x.stage} \u00B7 20d ${x.r20 >= 0 ? "+" : ""}${x.r20}% \u00B7 6M ${x.r126 >= 0 ? "+" : ""}${x.r126}% \u00B7 ${x.n} stocks`;
    row.querySelector("i.was").style.width = `${x.a50p}%`; row.querySelector("i.d").style.width = `${x.gain}%`;
    row.querySelector(".indpct").textContent = `${x.a50p}% \u2192 ${x.a50}%`;
    if (x.stage === "Turn confirmed") row.querySelector("small").classList.add("up");
    row.onclick = () => openIndustry(x.i);
    box.appendChild(row);
  });
  if (!st.length) box.textContent = "No turnaround industries right now \u2014 try a smaller gain.";
}
/* RS improving this week: relative strength vs the Nifty 500 better this week than last week, and the RS rating up */
function rsImproving(minUp, minRs) {
  // RS improving: 10-session relative line vs the 10 before, RS rating up vs 10 sessions ago (falls back to the old weekly fields)
  return ledgerStocks(e => e.x10 != null && e.rs10 != null ? e.x10 > 0 && e.x10 > e.x10p && e.rs - e.rs10 >= minUp && e.rs >= minRs && e.t >= 1
    : e.x5 != null && e.rsw != null && e.x5 > 0 && e.x5 > e.x5p && e.rs - e.rsw >= minUp && e.rs >= minRs && e.t >= 1);
}
function renderRsUp() {
  const box = $("rsuList"); if (!box) return; box.innerHTML = "";
  if (!STOCKS || !Object.values(STOCKS.s || {}).some(e => e.x5 != null)) { $("rsuNote").textContent = "Arrives with the next evening update."; return; }
  const up = parseInt($("rsuUp").value) || 0, min = parseInt($("rsuMin").value) || 1;
  const arr = rsImproving(up, min), by = new Map();
  for (const [s, e] of arr) { const k = e.i || "Other"; if (!by.has(k)) by.set(k, []); by.get(k).push([s, e]); }
  const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  $("rsuNote").textContent = `${fmtD(STOCKS.d)} \u00B7 ${arr.length} stocks in ${groups.length} industries: beat the Nifty 500 this week, by more than last week, and RS rating up ${up}+ points (now ${min}+). Grouped by industry, most names first. Tap a stock for its chart.`;
  const fmt = e => { const w = e.rs10 ?? e.rsw, x = e.x10 ?? e.x5; return `RS ${e.rs} (+${e.rs - w}) \u00B7 ${x >= 0 ? "+" : ""}${x}% vs N500`; };
  groups.forEach(([name, list]) => {
    list.sort((a, b) => (b[1].rs - (b[1].rs10 ?? b[1].rsw)) - (a[1].rs - (a[1].rs10 ?? a[1].rsw)));
    const h = document.createElement("div"); h.className = "rsuHead";
    const b = document.createElement("b"); b.textContent = name; const sm = document.createElement("small"); sm.textContent = ` ${list.length} stock${list.length > 1 ? "s" : ""}`;
    h.append(b, sm); box.appendChild(h);
    const c = document.createElement("div"); c.className = "bsyms"; box.appendChild(c);
    fillChips(c, `RS improving \u00B7 ${name}`, list, fmt);
  });
  if (!arr.length) box.textContent = "No stocks pass \u2014 try a smaller rise or a lower minimum RS.";
  rsuSrc = { arr, fmt };
}
let rsuSrc = null;
function renderMomentum() {
  if (!STOCKS) { $("momNote").textContent = ""; $("momSyms").innerHTML = ""; $("momIndList").innerHTML = ""; return; }
  const gain = parseFloat($("momGain").value) || 0, days = $("momDays").value, key = "r" + days, ind = $("momInd").value;
  const pass = e => e[key] != null && e[key] >= gain && e.t >= 1;
  const arr = ledgerStocks((e) => pass(e) && (!ind || e.i === ind)).map(([s, e]) => [s, e[key]]).sort((a, b) => b[1] - a[1]);
  $("momNote").textContent = `${arr.length} stock${arr.length === 1 ? "" : "s"} up ${gain}%+ in ${days} trading days${ind ? ` in ${ind}` : ""} (turnover ₹1 Cr+/day). Tap to open charts.`;
  fillChips($("momSyms"), `Up ${gain}%+ in ${days}d`, arr, v => `+${v}%`, 150);
  const box = $("momIndList"); box.innerHTML = "";
  const st = industryStats().map(([i, a]) => ({ i, n: a.length, k: a.filter(([, e]) => pass(e)).length })).filter(x => x.k).map(x => ({ ...x, p: x.k / x.n * 100 })).sort((x, y) => y.p - x.p).slice(0, 12);
  st.forEach(x => barRow(box, x.i, `${x.k} of ${x.n}`, x.p, x.p, () => { $("momInd").value = x.i; renderMomentum(); $("momSyms").scrollIntoView({ behavior: "smooth", block: "nearest" }); }));
}
function renderRs() {
  if (!STOCKS) { $("rsNote").textContent = "RS ratings arrive with the next “Update market breadth” run on GitHub."; $("rsSyms").innerHTML = ""; $("rsMore").hidden = true; return; }
  const min = parseInt($("rsMin").value) || 1, ind = $("rsInd").value;
  const arr = ledgerStocks(e => e.rs >= min && (!ind || e.i === ind)).map(([s, e]) => [s, e.rs]).sort((a, b) => b[1] - a[1]);
  $("rsNote").textContent = `${fmtD(STOCKS.d)} · ${arr.length} stock${arr.length === 1 ? "" : "s"} rated ${min}+${ind ? ` in ${ind}` : ""}, of ${STOCKS.rsUniverse} rated (liquid stocks with a year of history). 99 = beat 99% of them over 12 months, the latest 3 months counting double. My own rebuild from NSE prices — close to MarketSmith’s idea, not identical.`;
  fillChips($("rsSyms"), `RS ${min}+${ind ? " · " + ind : ""}`, arr, v => `RS ${v}`, rsShown);
  $("rsMore").hidden = arr.length <= rsShown;
}
$("hlWin").onclick = e => { const b = e.target.closest("button[data-w]"); if (!b) return; hlWin = b.dataset.w; $("hlWin").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); renderLedger(); };
$("hlRange").onclick = e => { const b = e.target.closest("button[data-r]"); if (!b) return; hlRange = +b.dataset.r; $("hlRange").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); renderLedger(); };
$("hlDays").onclick = () => { const w = $("hlTabWrap"); w.hidden = !w.hidden; $("hlDays").textContent = w.hidden ? "Show day by day" : "Hide day by day"; renderLedger(); };
$("hlListClose").onclick = () => { $("hlList").hidden = true; };
$("indMore").onclick = () => { indShown += 20; renderIndustries(); };
$("indSelClose").onclick = () => { $("indSel").hidden = true; };
$("turnGain").onchange = renderTurns;
for (const id of ["rsuUp", "rsuMin"]) $(id).onchange = renderRsUp;
$("rsuCharts").onclick = () => { if (rsuSrc && rsuSrc.arr.length) { const src = stockList("RS improving this week", rsuSrc.arr, rsuSrc.fmt); openChartWin(src.symbols[0], src); } };
$("indPick").onchange = () => { if ($("indPick").value) openIndustry($("indPick").value); };
$("hlCharts").onclick = () => { if (hlSrc && hlSrc.symbols.length) openChartWin(hlSrc.symbols[0], hlSrc); };
$("indCharts").onclick = () => { if (indSrc && indSrc.symbols.length) openChartWin(indSrc.symbols[0], indSrc); };
for (const id of ["momGain", "momDays", "momInd"]) $(id).onchange = renderMomentum;
$("momGain").oninput = renderMomentum;
for (const id of ["rsMin", "rsInd"]) $(id).onchange = () => { rsShown = 60; renderRs(); };
$("rsMore").onclick = () => { rsShown += 100; renderRs(); };
window.addEventListener("resize", () => { if (BREADTH) renderLedger(); });
// show each stock's RS rating in every scanner's results
{
  const base = scanRowEl;
  scanRowEl = function (r) {
    const row = base(r);
    const e = STOCKS && STOCKS.s && STOCKS.s[r.symbol];
    if (e && e.rs && row) {
      const tg = row.querySelector(".itags, .vtags") || row;
      const sp = document.createElement("span"); sp.className = "tag" + (e.rs >= 80 ? " ib" : ""); sp.textContent = `RS ${e.rs}`;
      tg.appendChild(sp);
    }
    return row;
  };
}
loadStocks();
// opened from the website with #chart=SYMBOL&list=A,B,C → show that chart, ‹ › through the list
function openFromHash() {
  const m = /[#&]chart=([^&]+)/.exec(location.hash || ""); if (!m) return;
  const sym = decodeURIComponent(m[1]).toUpperCase();
  const lm = /[&#]list=([^&]*)/.exec(location.hash || "");
  const list = (lm ? decodeURIComponent(lm[1]).split(",") : [sym]).map(x => x.trim().toUpperCase()).filter(Boolean);
  if (!list.includes(sym)) list.unshift(sym);
  history.replaceState(null, "", location.pathname + location.search);
  openChartWin(sym, { kind: "list", name: "From the website", symbols: list, item: s => ({ symbol: s }) });
}
window.addEventListener("hashchange", openFromHash);
setTimeout(openFromHash, 300);


/* ───────── Layout: bottom tab bar (Market · Scanner · Watchlists · Charts PDF) + light / dark mode ───────── */
const TAB_KEY = "gc:tab", THEME_KEY = "gc:theme";
const TAB_TITLES = { market: "Market breadth", scan: "Scanner", watch: "Watchlists", charts: "Charts PDF" };
function showTab(tab, noScroll) {
  if (!TAB_TITLES[tab]) tab = "scan";
  document.body.dataset.tab = tab;
  document.querySelectorAll("main > section[data-tab]").forEach(sec => sec.classList.toggle("tab-on", sec.dataset.tab === tab));
  document.querySelectorAll(".tabbar .tb").forEach(b => b.setAttribute("aria-selected", String(b.dataset.go === tab)));
  $("tabTitle").textContent = TAB_TITLES[tab];
  if (tab === "watch") $("watchCard").hidden = false;
  try { localStorage.setItem(TAB_KEY, tab); } catch {}
  if (!noScroll) window.scrollTo({ top: 0 });
  // canvases drawn while their tab was hidden need a redraw at the real width
  requestAnimationFrame(() => {
    if (tab === "market" && typeof drawBreadthChart === "function" && BREADTH && BREADTH.rows && BREADTH.rows.length) drawBreadthChart();
    if (tab === "scan" && typeof drawPad === "function") drawPad();
  });
}
document.querySelectorAll(".tabbar .tb").forEach(b => { b.onclick = () => showTab(b.dataset.go); });
// jumping to the PDF steps from a scanner / watchlist switches to the Charts PDF tab first
for (const id of ["step3", "vResults", "brList"]) {
  const el = $(id); if (!el) continue;
  const orig = el.scrollIntoView.bind(el);
  el.scrollIntoView = opts => { const tab = el.closest("section[data-tab]")?.dataset.tab; if (tab && document.body.dataset.tab !== tab) showTab(tab, true); orig(opts); };
}
function applyTheme(th) {
  if (th === "light" || th === "dark") document.documentElement.dataset.theme = th; else delete document.documentElement.dataset.theme;
}
$("themeBtn").onclick = () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const next = dark ? "light" : "dark";
  applyTheme(next); try { localStorage.setItem(THEME_KEY, next); } catch {}
  showTab(document.body.dataset.tab, true);
};
try { applyTheme(localStorage.getItem(THEME_KEY)); } catch {}
{ let t0 = "scan"; try { t0 = localStorage.getItem(TAB_KEY) || "scan"; } catch {} showTab(t0, true); }
try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => showTab(document.body.dataset.tab, true)); } catch {}

/* Welcome card for visitors without an access key; the key link only for members */
(() => {
  const has = !!getApiKey();
  const w = document.getElementById("welcome"), f = document.getElementById("keyFoot");
  if (f) f.hidden = !has;
  const msg = document.getElementById("welcomeMsg");
  const lock = (on, why) => { document.documentElement.classList.toggle("locked", on); if (w) w.hidden = !on; if (f) f.hidden = on; if (msg) { msg.hidden = !why; msg.textContent = why || ""; } };
  // a stored key is checked once with the price server; a refused key locks the app again
  const verify = async () => {
    const k = getApiKey(); if (!k) return lock(true);
    try {
      const r = await fetch(`${OHLC_API_BASE}?symbol=RELIANCE&range=5d&interval=1d&key=${encodeURIComponent(k)}`, { cache: "no-store" });
      if (r.status === 401) { try { localStorage.removeItem(KEY_STORE); } catch {} return lock(true, "That access key was not accepted."); }
    } catch { /* offline: keep the member's key, the app shows its own fetch errors */ }
    lock(false);
  };
  lock(!has);
  if (has) verify();
  if (w) { const b = document.getElementById("welcomeKey"); if (b) b.onclick = () => { changeApiKey(); setTimeout(() => { if (getApiKey()) { lock(false); verify(); location.reload(); } }, 300); }; }
})();
