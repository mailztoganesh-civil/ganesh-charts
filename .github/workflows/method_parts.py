"""HTML parts of the methodology page that are generated from the data and the live settings (used by build_site.py)."""
import html
import json
import os

E = html.escape


def _load(root, p, d=None):
    try:
        return json.load(open(os.path.join(root, "data", p), encoding="utf-8"))
    except Exception:
        return d


def scanner_defs(SC):
    s = {m: (v.get("settings") or {}) for m, v in (SC or {}).get("modes", {}).items()}
    g = lambda m, k, d="?": s.get(m, {}).get(k, d)
    D = [
        ("ep", "Episodic pivot (Pradeep Bonde / Stockbee)",
         f"An EP day within the last {g('ep','days')} sessions (or up to {g('ep','dep')} back for a delayed EP): close up {g('ep','gain')}%+ on the day, volume at least {g('ep','vol')}× the 50-day average (0.7× of that still scores, with a penalty), ideally the biggest volume in 120 sessions. <b>Neglected</b> = the 63 sessions before the EP rose no more than {g('ep','neglect')}% (more than {2.5*float(g('ep','neglect',20)):g}% = rejected). Price must hold above the EP-day low on every close since. Score 0–100 from gain (20), volume (25), neglect (20), close position in the day's range (15), gap (10) and the latest quarter's profit / sales growth (10); minimum {g('ep','minScore')}. Type: <i>classical</i> if the latest quarter's profit or sales jumped, <i>9M-volume</i> if volume was 9×+ and the year's biggest, else <i>news / story</i>. <b>Delayed EP</b>: after 5+ sessions resting no deeper than 30% below the post-EP high, it closes above that high on 1.3× volume (DEP today) or sits within 5% under it (DEP ready). Trigger = high since the EP + 0.1%; stop = EP-day low (or the DEP rest low, whichever is higher). Price ₹{g('ep','minPrice')}+, turnover ₹{g('ep','turn')} Cr+."),
        ("bottom", "Bottom finder (house rules)",
         f"A fall of {g('bottom','drop')}%+ from the 52-week high, then counting bases on the way down: a base is a pause of {g('bottom','minBase')}+ sessions no wider than {g('bottom','range')}% and no longer than 45 sessions; it counts when price later breaks 3%+ below it. Shows stocks in their {g('bottom','bases')}rd+ base (within {g('bottom','nearLow')}% of the low). <b>Selling climax</b>: a run of {g('bottom','run')}+ red sessions in the last {g('bottom','climaxDays')}, falling at least 2× the usual daily move and 8%+ in all, to a new 52-week low on the highest volume of 60 sessions, followed by a close above the prior day's high. Trigger = base high + 0.1% (or the reversal high); stop = 1% under the base / climax low."),
        ("kell", "First base after the turn (Oliver Kell cycle)",
         f"Decline: {g('kell','drop')}%+ from the prior high to a low {g('kell','lowMin')}–{g('kell','lowMax')} sessions ago, with no lower low since. Turn: close within 2% of the 50-day EMA or above, 9-day EMA ≥ 21-day EMA, a reclaim of the 50 EMA after the low. Base: {g('kell','minB')}–{g('kell','maxB')} sessions, no deeper than {g('kell','depth')}% (1.5× tolerated with a penalty), closes mostly above the 21 EMA, and at most the {g('kell','maxBase')}nd base since the low. Ready = within {g('kell','near')}% of the base high with contracting range and drying volume; score ≥ {g('kell','minScore')}. Trigger = base high + 0.1%; stop = the higher of the base low and the 21 EMA, less 0.5%."),
        ("qulla", "Qullamaggie-style base",
         f"A prior move of {g('qulla','mom')}%+ (75% of that tolerated), ADR {g('qulla','adr')}%+ (75% tolerated), price above the 50-day with a rising 20-day, then a base of {g('qulla','minR')}–{g('qulla','maxR')} sessions no deeper than {g('qulla','depth')}% with higher lows and contracting range, within {g('qulla','near')}% of its high. Also catches EP gaps of {g('qulla','gap')}%+ on {g('qulla','epVol')}× volume. Score ≥ {g('qulla','minScore')}. Trigger = base high + 0.1%; stop = the entry-day low (before the break: the 2-day low) — no ADR cap; the Step 4 risk ÷ ADR cap decides."),
        ("tight", "Tight near highs (house rules)",
         f"A {g('tight','mom')}%+ run-up, then a base of {g('tight','minR')}–{g('tight','maxR')} sessions no deeper than {g('tight','depth')}%, whose last {g('tight','days')} sessions trade in a range of {g('tight','tight')}% or less, within {g('tight','near')}% of the base high, on volume ≤ {g('tight','volDry')}× the 50-day. Breakout = close above the line on {g('tight','boVol')}× volume, not more than 5% above it. Score ≥ {g('tight','minScore')}. Trigger = tight-area / line high + 0.1%; stop = tight-area low − 0.5%."),
        ("vcp", "VCP (Minervini trend template)",
         f"Trend template{' (on)' if g('vcp','trend') else ' (off)'}: close above the 150- and 200-day, 150 > 200, 200-day rising over 22 sessions, 50-day above both, close above the 50-day, at least 30% above the 52-week low and within 25% of the 52-week high; RS ≥ {g('vcp','rsMin')}. Base over the last {g('vcp','lookback')} sessions with at least {g('vcp','minC')} contractions, each shallower than the one before, the first ≤ {g('vcp','maxFirst')}% and the last ≤ {g('vcp','maxLast')}%, higher lows, a prior advance of {g('vcp','priorUp')}%+, last 5 sessions within {g('vcp','tight5')}%, volume drying (≤ {g('vcp','volMax')}× the 50-day), within {g('vcp','maxDist')}% under the pivot. Trigger = pivot + 0.1%; stop = the low of the last contraction."),
        ("manas", "Manas-style momentum (house rules)",
         f"Turnover ₹{g('manas','minTurnover')} Cr+, price ₹{g('manas','minPrice')}+, ADR {g('manas','adrMin')}%+, up {g('manas','mom')}%+ and within {g('manas','near')}% of the high. A = breakout from a base no deeper than {g('manas','baseMax')}%; B = pullback to the 10 / 21-day EMA; C = a 20%+ fall then an 8%+ day on 2× volume closing in the top 40% of its range. Trigger = today's high + 0.1%; stop = today's low if within {g('manas','maxRisk')}%, else the 3-day low − 0.5%."),
        ("start", "Strong-start watch (house rules, from 33 marked Manas Arora entries)",
         "A paused leader (pause 1–25% deep, near the high, up 25%+ over 3 months) with a quiet last few days. Watch score 0–100: 3-day range vs ADR (25), volume dry-up (15), distance to the 21 EMA (15), inside / small candle (10), distance from the high (15), past strong starts (up to 20). Trigger = today's high + 0.1%; stop = today's low − 0.5%."),
        ("startlive", "Strong-start entries, last 3 sessions (house rules)",
         f"A strong-start candle in the last {g('startlive','when')} sessions: up {g('startlive','minChg')}%+, opening within {g('startlive','olMax')}% of the low, after a pause; still above the entry-day low. Entry = that day's close; stop = its low. Valid for 3 sessions."),
        ("flag", "Flag (house rules)",
         f"A pole of {g('flag','pole')}%+ in up to {g('flag','poleDays')} sessions, 1-month gain {g('flag','m1')}%+, ATR {g('flag','atr')}%+, 10 > 20 > 50-day EMA, 50%+ above the 52-week low; a flag up to {g('flag','maxLen')} sessions, no deeper than {g('flag','depth')}% and half the pole, last 3 sessions within {g('flag','tight')}%, volume in the flag ≤ 0.85× the pole's. Turnover ₹{g('flag','turn')} Cr+. Trigger = flag high (or yesterday's high after an inside day) + 0.1%; stop = today's low if within 3%, else the flag low − 0.5%."),
        ("base", "Cup / flat / double-bottom base (O'Neil-style)",
         f"A prior advance of {g('base','prior')}%+, then a flat base, cup (with or without handle) or double bottom; within {g('base','near')}% above / {g('base','maxBelow')}% below the pivot; RS ≥ {g('base','rsMin')}. Breakout on volume = close above the pivot on 1.4× the 50-day volume. Trigger = pivot + 0.1%; stop = the base (or handle) low − 0.5% — no fixed 8%."),
        ("canslim", "CAN SLIM-style (no M check; I = proxy)",
         f"C: latest-quarter EPS growth {g('canslim','cMin')}%+, sales {g('canslim','salesMin')}%+; A: annual EPS growth {g('canslim','aMin')}%+ with every year up; ROE {g('canslim','roeMin')}%+; I: institutional-holding proxy {g('canslim','iMin')}%+; RS ≥ {g('canslim','rsMin')}; within {g('canslim','near')}% of the pivot; accumulation / distribution checked. The market (M) is not part of the scan — Step 1 and the Step 4 regime gate play that role. Trigger = pivot + 0.1%; stop = the base low (or the 10-session low) − 0.5%."),
        ("india", "India momentum (house rules)",
         f"Turnover ₹{g('india','minTurnover')} Cr+, price ₹{g('india','minPrice')}+, ADR {g('india','adrMin')}%+, up {g('india','mom')}%+ over the period, within {g('india','near52')}% of the 52-week high, close > 21 EMA > 50 EMA with a rising 21 EMA, no more than {g('india','maxAbove')}% above the 21 EMA, the last sessions within {g('india','tight')}%, drying volume. Trigger = the inside bar's mother-bar high (or the 5-day high) + 0.1%; stop = its low (or the 5-day low)."),
        ("undercut", "Undercut & rally (house rules)",
         f"A flat base at the top of a {g('undercut','mom')}%+ advance: {g('undercut','minR')}–{g('undercut','maxR')} sessions, no deeper than {g('undercut','depth')}%, within {g('undercut','nearHi')}% of the high. Undercut = a sudden flush from the upper half of the range to {g('undercut','ucMin')}–{g('undercut','uc')}% under the range low, then a close back above it within 3 sessions. Base-only rows (no undercut yet) have no trigger. Trigger = range low + 0.2% (watch), the reclaim close, or the range top + 0.2%; stop = the undercut low."),
        ("smc", "CHoCH + gap (house rules)",
         f"Change of character within the last {g('smc','look')} sessions: after a down-swing, a close above the last lower high. The impulse leaves a fair-value gap (a 3-bar gap between bar 1's high and bar 3's low) or, if none, an order block (the last down candle before the impulse). Entry = the top of that zone on a pullback; stop = 0.5% under the higher low that preceded the break{' (a higher low is required)' if g('smc','needHL') else ''}; target = {g('smc','rr')} R; risk up to {g('smc','maxRisk')}% here (the Step 4 caps then apply)."),
        ("rvol", "Purple dot (relative-volume breakout)",
         f"Within the last {g('rvol','within')} sessions: a green candle up {g('rvol','move')}%+ on volume ≥ {g('rvol','rvol')}× the 50-day average (and {int(g('rvol','minVol',500000)):,}+ shares), closing in the top {g('rvol','closePos')}% of its range and above the high of the previous {g('rvol','base')} sessions (a base no deeper than {g('rvol','baseMax')}%), with close > 21 EMA > 50 EMA. Trigger = that base high + 0.1%; stop = the purple-dot day's low. (Purple dots drawn on member-app charts mark any big up day on heavy volume; the scanner adds the base and trend conditions.)"),
    ]
    return "\n".join(f'<h3 id="scan-{m}">{E(t)}</h3><p>{x}</p>' for m, t, x in D)


def setups_html(root):
    SU = _load(root, "setups.json")
    if not SU:
        return "<p>The Step 4 engine has not run yet.</p>"
    c, cfg, R, T = SU["counts"], SU["config"], SU["regime"], SU.get("text") or {}
    ed = lambda v: v.get("earnings_days", cfg.get("EARNINGS_GATE_DAYS"))
    rg = "".join(f"<tr><td>{k}</td><td>{v['rs']}+</td><td>{v['risk']:g}% or less</td><td>₹{v['turnover']:g} Cr+</td><td>none within {ed(v)} days</td><td>{v['max']}</td><td>{'shown apart' if v['countertrend']=='separate' else 'labelled'}</td></tr>" for k, v in cfg["REGIME"].items())
    ST = ("watching", "triggered", "fellBack", "extended", "study", "stale", "noTrigger")
    per = "".join(f"<tr><td>{E(SU['names'].get(m, m))}</td><td class='n'>{p['rows']}</td><td class='n'>{p['afterGate']}</td>" + "".join(f"<td class='n'>{p.get(k, 0)}</td>" for k in ST)
                  + f"<td>{E(', '.join(f'{k} {v}' for k, v in p['removed'].items()))}</td></tr>" for m, p in SU["perScanner"].items())
    states = "".join(f"<li>{E(T['states'][k])}</li>" for k in ST if T.get("states", {}).get(k))
    vrows = "".join(f"<tr><td>{E(SU['names'].get(m, m))}</td><td class='n'>{cfg['VALID_SESSIONS_BY_SCANNER'].get(m, cfg['VALID_SESSIONS'])}</td></tr>" for m in SU["perScanner"])
    g = c.get("groups") or {}
    gl = " · ".join(f"{lab} {g[k]['rows']} rows / {g[k]['stocks']} stocks" for k, lab in (("triggered", "triggered"), ("fellBack", "fell back"), ("extended", "extended"), ("study", "study only"), ("stale", "expired"), ("noTrigger", "no trigger yet")) if k in g)
    return f"""<h3>1. Tradability gate (every scanner)</h3>
<p>Companies only (no ETFs, index funds, REITs / InvITs); 20-day average turnover ₹{cfg['MIN_TURNOVER_CR']:g} Cr+; close ₹{cfg['MIN_PRICE']:g}+; not under NSE ASM / GSM surveillance, not in the trade-to-trade (BE / BZ) series, and not apparently locked at a circuit (high = low on a 4.9%+ move — a heuristic, flagged as such); and enough history for the scanner's own lookbacks (60–252 sessions, per scanner). Surveillance and series come from NSE's lists: {E(json.dumps(SU.get('universeSources')))}.</p>
<h3>2. Honest plan and states</h3>
<p>Trigger = the scanner's pivot + {cfg['TRIGGER_BUFFER']*100:g}% buffer. <b>Confirmation rule (everywhere): a session must close at or above the trigger</b> — not just trade through it. Strong-start entries count as triggered on their entry day (the scanner's own rule). Stop = the scanner's <b>structural</b> stop (flag low, base low, EP-day low, undercut low, contraction low, entry-day low …), never a fixed percentage. Risk = (trigger − stop) ÷ trigger. Same-day episodic pivots usually land in study only; the tradeable EP is the delayed one. One set of states, used by the shortlist, the scanner groups, the nightly archive and the grading:</p>
<ul>{states}</ul>
<p><b>Validity.</b> {E(T.get('validity', ''))}</p>
<table><thead><tr><th>Scanner</th><th>Valid for (sessions)</th></tr></thead><tbody>{vrows}</tbody></table>
<p><b>Earnings and events.</b> {E(T.get('earnings', ''))} Tonight: {E(SU.get('events', ''))}.</p>
<h3>3. Regime gate and the shortlist</h3>
<table><thead><tr><th>Step 1 regime</th><th>RS</th><th>Risk</th><th>Turnover</th><th>Results</th><th>Max stocks</th><th>Countertrend</th></tr></thead><tbody>{rg}</tbody></table>
<p class="note">{E(T.get('regimeNote', ''))}</p>
<p>Countertrend scanners: bottom finder, first base after the turn, CHoCH + gap, undercut & rally. One row per stock: of all its live (watching / triggered, in-cap, not expired) setups, the one with the <b>tightest structural stop</b> gives the trigger and stop, and its scanner is named; badges list every scanner that found the stock (they are not independent confirmations — most share the same price data). {E(T.get('rank', ''))}</p>
<p>Tonight ({SU['date']}, {R['word']} {R['score']}/100): <b>{c['rows']:,}</b> scanner rows ({c['unique']:,} unique stocks) → <b>{c['gatedRows']:,}</b> rows ({c['gatedUnique']:,} unique stocks) after the tradability gate → <b>{c['actionableUnique']}</b> unique stocks with a live, in-cap setup → <b>{c.get('qualified', c['shortlist'])}</b> stocks pass the {R['word'].lower()}-market gate; the top <b>{c['shortlist']}</b> by rank are shown (+{c['countertrend']} countertrend apart). Groups (all scanners, before the regime gate): {gl}.</p>
<table><thead><tr><th>Scanner</th><th>Rows found</th><th>After gate</th><th>Watching</th><th>Triggered</th><th>Fell back</th><th>Extended</th><th>Study</th><th>Expired</th><th>No trigger yet</th><th>Removed by the gate</th></tr></thead><tbody>{per}</tbody></table>
<p class="note">Every column counts scanner rows; the status columns add up to “after gate” for every scanner (checked when the file is built).</p>""" + tightbase_html(SU)


def tightbase_html(SU):
    T = SU.get("tightbase")
    if not T or not T.get("counts") or T["counts"].get("poolTotal") is None:
        return ""
    k, c, P, V = T["config"], T["counts"], T["config"]["POOL"], T["config"]["VCP"]
    return f"""<h3 id="scan-tbase">{E(T['name'])}</h3>
<p>{E(T['subtitle'])} Companies with {k['MIN_BARS']}+ sessions, bars up to the latest close only. <b>Template score (0–6)</b>, one point each: close ≥ {k['HI_FRAC']:g} × 52-week high; close above the {k['MA_SLOW']}-day; the {k['MA_SLOW']}-day above its value {k['SLOPE_LAG']} sessions ago; {k['MA_FAST']}-day above {k['MA_SLOW']}-day; close ≥ {k['LOW_MULT']:g} × 52-week low; close ≤ {k['EXT_MAX']:g} × {k['MA_FAST']}-day. Pivot20 = highest high of the prior {k['PIVOT_N']} sessions (today excluded). RangeN = (N-session high − low) ÷ close for N = 10, 15, 20, 40. <b>VCP points (0–5)</b>, one each: Range10 ÷ Range20 ≤ {V['contr10_20']:g}; Range20 ÷ Range40 ≤ {V['contr20_40']:g}; ATR5 ÷ ATR20 (true range) ≤ {V['atr_ratio']:g}; Range15 ≤ {V['range15']:g}%; a higher low (lowest low of the last {k['HL_N']} sessions above that of the {k['HL_N']} before).</p>
<p><b>The pool — all 8 gates, in or out:</b></p>
<ol><li>template score ≥ {P['score']};</li>
<li>close {abs(P['pct52wh_hi']):g}–{abs(P['pct52wh_lo']):g}% below the 52-week high (within {abs(P['pct52wh_hi']):g}% of the high is excluded);</li>
<li>close between {P['pivot_lo']:g}% and {P['pivot_hi']:g}% of Pivot20 (above the pivot = already moved, excluded);</li>
<li>20-session return ≤ {P['ret20']:g}% and 60-session return ≤ {P['ret60']:g}%;</li>
<li>no more than {P['ma10']:g}% above the {k['MA_FAST']}-day, and 5/50-session volume ≤ {P['vol']:g};</li>
<li>median 50-session turnover ≥ ₹{P['turnover']:g} Cr, 126-session return ≥ {P['ret126']:g}%, and site RS ≥ {P['rs']} where the stock has an RS rating;</li>
<li>Range15 ≤ {P['range15']:g}%;</li>
<li>VCP points ≥ {P['vcp']}.</li></ol>
<p><b>Shown:</b> ranked by VCP points, then a quality composite (contractions, ATR, volume, closeness to −13% from the high and −6% from the pivot, 126-session trend, minus any 60-session run — {E(T['rankNote'])}). Breadth ≥ 40: top {k['CAPS'][0][1]}; below 40: top {k['CAPS'][1][1]}; never more than {k['HARD_MAX']}. The rest of the pool is a count only. <b>Triggered</b> (in the pool yesterday, closed above yesterday's Pivot20 today): at most {k['TRIGGERED_MAX']} rows, never in the pool count — {E(T['triggeredLabel'])}. The whole card never shows more than {k['CARD_MAX']} rows ({k['CARD_MAX_WEAK']} below breadth 40). <b>Shortlist</b>: headline rows only, breadth ≥ {k['PROMOTE_MIN_BREADTH']} only, and RS {k['PROMOTE']['rs']}+, risk ≤ {k['PROMOTE']['risk']:g}% (trigger = Pivot20 + {k['TRIGGER_BUFFER'] * 100:g}%, stop = 15-session low), turnover ₹{k['PROMOTE']['turnover']:g} Cr+, no results within {k['PROMOTE']['earnings_days']} days.</p>
<p>Tonight ({T['date']}): {E(T['header'])}; {c['triggeredTotal']} triggered ({c['triggeredShown']} shown); {c['promoted']} promoted. The RS ≥ {P['rs']} part of gate 6 changed the pool from {c['poolBeforeRs']} to {c['poolTotal']} ({c['rsShiftPct']}%).</p>
<p class="note">{E(T['disclaimer'])}</p>"""


def validation_html(root):
    V = _load(root, "validation.json")
    if not V or not V.get("bands"):
        return "<p>Arrives with the next breadth update.</p>"
    def cell(o, k):
        x = o.get(k)
        return f"{x['mean']:+.2f}% <small>(med {x['median']:+.2f}, up {x['up']:.0f}%, n {x['n']})</small>" if x else "—"
    rows = "".join(f"<tr><td>{E(b)}</td><td class='n'>{o['days']}</td>" + "".join(f"<td>{cell(o, f'ix{h}')}</td>" for h in (5, 10, 20)) + "".join(f"<td>{cell(o, f'ew{h}')}</td>" for h in (5, 20)) + "</tr>" for b, o in V["bands"].items())
    dec = "".join(f"<tr><td>{d['from']}–{d['to']}</td><td class='n'>{d['days']}</td><td>{cell(d, 'ix20')}</td><td>{cell(d, 'ew20')}</td></tr>" for d in V.get("deciles", []))
    return f"""<p>Forward returns after each session's read, {V.get('from')} to {V.get('to')} ({V.get('sessions')} sessions), on the companies-only breadth: the Nifty 500 (ix) and an equal-weight basket of all companies (ew). {E(V.get('note', ''))} <b>The 40 / 60 bands stay labelled "not validated" until this has more history.</b> In this sample index forward returns have been mean-reverting (weak readings were followed by the best index returns), so this table is not evidence for the cut-offs; the Step 4 regime gate is about setup quality and failure rate, and is tested by the forward grading of setups by regime below, not by this table.</p>
<table><thead><tr><th>Band</th><th>Sessions</th><th>Nifty 500 +5</th><th>+10</th><th>+20</th><th>Equal-wt +5</th><th>+20</th></tr></thead><tbody>{rows}</tbody></table>
{('<table><thead><tr><th>Breadth decile</th><th>Sessions</th><th>Nifty 500 +20</th><th>Equal-wt +20</th></tr></thead><tbody>' + dec + '</tbody></table>') if dec else ''}"""


def grading_html(root):
    G = _load(root, "grading.json")
    if not G or not G.get("snapshots"):
        return "<p>Grading started with the first recorded night of setups. Results appear once setups are 5 sessions old, and are reported by scanner, by state and by regime — setup outcomes in R, kept separate from the index returns in the band test above. <b>there is not enough history yet to say anything</b> — no performance is claimed.</p>"
    out = [f"<p>{G['snapshots']} nightly snapshots since {G.get('firstSnapshot')}. A setup triggers when a session closes at or above its trigger (entry = that close); the stop is hit when a later low reaches it (exit at the stop, or the open if it gapped below). R = trigger − stop. Untriggered setups count in the trigger rate. The regime rows are setup outcomes, separate from the index returns in the band test above. Historical grading, not a promise.</p>"]
    for h, blk in G["byHorizon"].items():
        a = blk.get("all")
        if not a:
            out.append(f"<h3>Grading horizon: {h} sessions after the night recorded</h3><p>Not enough history yet.</p>"); continue
        def row(name, x):
            return f"<tr><td>{E(name)}</td><td class='n'>{x['setups']}</td><td class='n'>{x['triggerRate']}%</td><td class='n'>{x['hit1R']}%</td><td class='n'>{x['hit2R']}%</td><td class='n'>{x['stopped']}%</td><td class='n'>{x['avgR'] if x['avgR'] is not None else '—'}</td><td class='n'>{x['expectancyPerSetup']}</td></tr>"
        rows = row("All setups", a) + (row("Shortlist", blk["shortlist"]) if blk.get("shortlist") else "")
        rows += "".join(row(f"Regime: {k}", v) for k, v in blk["byRegime"].items() if v)
        rows += "".join(row(f"State that night: {k}", v) for k, v in (blk.get("byState") or {}).items() if v)
        rows += "".join(row(k, v) for k, v in blk["byScanner"].items() if v)
        out.append(f"<h3>Grading horizon: {h} sessions after the night recorded</h3><table><thead><tr><th></th><th>Setups</th><th>Triggered</th><th>+1R hit</th><th>+2R hit</th><th>Stopped</th><th>Avg R (triggered)</th><th>R per setup</th></tr></thead><tbody>{rows}</tbody></table>")
    return "\n".join(out)


def quality_html(root, SC):
    Q = _load(root, "quality.json")
    if not Q:
        return "<p>Arrives with the next breadth update.</p>"
    nd = Q.get("noData") or []
    ex = ", ".join(nd[:30]) + (" …" if len(nd) > 30 else "")
    ca = Q.get("corporateActionBreaks") or {}
    return f"""<ul>
<li><b>Symbols:</b> {Q['symbols']:,} in the NSE list; {Q['withData']:,} returned prices; <b>{len(nd)}</b> returned none ({E(ex) or 'none'}). These are typically suspended, delisted or renamed symbols, very new listings, or symbols Yahoo does not carry. They have no price, so they cannot be in breadth on any day; as they are mostly illiquid or inactive names, leaving them out has little effect on the breadth of traded companies. {len(Q.get('noRecentTrade') or [])} more have not traded in the last 5 sessions.</li>
<li><b>Classification:</b> {E(json.dumps(Q.get('classes')))} · sources {E(json.dumps(Q.get('universeSources')))}.</li>
<li><b>Adjustment:</b> {E(Q.get('adjusted', ''))}. Corporate-action breaks detected tonight: {len(ca)}{(' (' + E(', '.join(f'{k} {v}' for k, v in list(ca.items())[:15])) + ')') if ca else ''}.</li>
<li><b>Last successful runs:</b> breadth {E(Q.get('updated', '?'))}; scans {E((SC or {}).get('generated') or (SC or {}).get('dataDate', '?'))}.</li>
</ul>"""
