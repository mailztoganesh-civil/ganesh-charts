"""Ganesh Charts daily video: NSE market breadth and sentiment, in the dark/gold website format.

Reads data/breadth.json (written by the "Update market breadth" workflow) and renders
  out/ganesh-charts-daily-YYYY-MM-DD.mp4   1920x1080, 30 fps, voice-over + background music
  out/script-YYYY-MM-DD.txt                the narration, for checking
Voice: Microsoft Edge neural voice en-IN-PrabhatNeural (edge-tts). Use --no-voice to render with music only
(timings are then estimated from the script).

    python video/make_daily.py [--out out] [--no-voice] [--only 03,04]
"""
import argparse, asyncio, json, math, os, shutil, subprocess, sys, wave, datetime as dt
import numpy as np, cv2, cairocffi as cairo

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
W, H, FPS = 1920, 1080, 30
VOICE, RATE = "en-IN-PrabhatNeural", "-6%"
AP = argparse.ArgumentParser()
AP.add_argument("--out", default=os.path.join(ROOT, "out"))
AP.add_argument("--no-voice", action="store_true")
AP.add_argument("--only", default="")
ARGS = AP.parse_args()
OUT = ARGS.out; PARTS = os.path.join(OUT, "parts"); os.makedirs(PARTS, exist_ok=True)

# ── data ─────────────────────────────────────────────────────────────
B = json.load(open(os.path.join(ROOT, "data", "breadth.json")))
ROWS = B["rows"]                       # newest first
T, Y = ROWS[0], ROWS[1]
DAY = T["d"]; DATE = dt.date.fromisoformat(DAY)
LISTS = B.get("lists", {}).get(DAY, {})
HIST = list(reversed(ROWS[:60]))       # oldest -> newest

def word_for(score): return "Strong" if score >= 60 else "Weak" if score <= 40 else "Mixed"
def share(a, b): return 50.0 if a + b == 0 else 100.0 * a / (a + b)
def ago(n): return ROWS[min(n, len(ROWS) - 1)]

# Sentiment index (0-100): plain average of four breadth readings, all from breadth.json.
SENT_PARTS = [("Breadth score", T["score"]),
              ("Above 20-day", T["p20"]),
              ("52-week highs share", round(share(T["h52"], T["l52"]))),
              ("Up vs down 4.5% days", round(share(T["up45"], T["dn45"])))]
SENT = round(sum(v for _, v in SENT_PARTS) / len(SENT_PARTS))
BANDS = [(20, "Extreme fear"), (40, "Fear"), (60, "Neutral"), (80, "Greed"), (101, "Extreme greed")]
SENT_WORD = next(w for lim, w in BANDS if SENT < lim)
def sent_of(r):
    return round((r["score"] + r["p20"] + share(r["h52"], r["l52"]) + share(r["up45"], r["dn45"])) / 4)

ix_chg = (T["ix"] / Y["ix"] - 1) * 100 if T.get("ix") and Y.get("ix") else None

def lowest_run(key, val):
    """How many sessions back to find a value at or below val (None if never in the kept history)."""
    for k, r in enumerate(ROWS[1:], 1):
        if r.get(key) is not None and r[key] <= val: return k
    return None
def highest_run(key, val):
    for k, r in enumerate(ROWS[1:], 1):
        if r.get(key) is not None and r[key] >= val: return k
    return None
def weak_streak():
    n = 0
    for r in ROWS:
        if r["word"] != T["word"]: break
        n += 1
    return n

# ── style (same as the website video) ───────────────────────────────
GOLD1, GOLD2, GOLD3 = (0.95, 0.86, 0.58), (0.86, 0.71, 0.40), (0.66, 0.48, 0.21)
TXT, SUB, DIM = (0.91, 0.89, 0.83), (0.74, 0.71, 0.65), (0.45, 0.43, 0.39)
BLUE, RED, GREEN, CORAL = (0.36, 0.55, 0.98), (0.90, 0.33, 0.33), (0.33, 0.80, 0.55), (0.96, 0.52, 0.40)
KICK = (0.66, 0.60, 0.47)
SANS, SERIF, MONO = "DM Sans", "Lora", "DejaVu Sans Mono"
WCOL = GREEN if T["score"] >= 60 else CORAL if T["score"] <= 40 else GOLD1

def _logo_png():
    p = os.path.join(OUT, "logo-1024.png")
    if not os.path.exists(p):
        import cairosvg
        cairosvg.svg2png(url=os.path.join(ROOT, "logo-mark.svg"), write_to=p, output_width=1024, output_height=1024)
    return p
LOGO = cairo.ImageSurface.create_from_png(_logo_png())

def ease(x): x = max(0., min(1., x)); return x * x * (3 - 2 * x)
def surf(): s = cairo.ImageSurface(cairo.FORMAT_RGB24, W, H); return s, cairo.Context(s)
def arr(s):
    s.flush(); a = np.ndarray((H, W, 4), np.uint8, buffer=s.get_data()); return a[:, :, :3].copy()
def gold(c, y0, y1):
    g = cairo.LinearGradient(0, y0, 0, y1); g.add_color_stop_rgb(0, *GOLD1); g.add_color_stop_rgb(.55, *GOLD2); g.add_color_stop_rgb(1, *GOLD3); return g
def font(c, fam=SANS, size=28, bold=False):
    c.select_font_face(fam, cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD if bold else cairo.FONT_WEIGHT_NORMAL); c.set_font_size(size)
def text(c, x, y, s, fam=SANS, size=28, col=TXT, bold=False, align="l", alpha=1.):
    font(c, fam, size, bold); w = c.text_extents(s)[4]
    if align == "c": x -= w / 2
    elif align == "r": x -= w
    if isinstance(col, cairo.Gradient): c.set_source(col)
    else: c.set_source_rgba(*col, alpha)
    c.move_to(x, y); c.show_text(s); return w
def wrap(c, x, y, s, width, fam=SANS, size=28, col=SUB, lh=1.4, bold=False, alpha=1.):
    font(c, fam, size, bold); line = ""; n = 0
    for w_ in s.split():
        t = (line + " " + w_).strip()
        if c.text_extents(t)[4] > width and line:
            text(c, x, y + n * size * lh, line, fam, size, col, bold, alpha=alpha); n += 1; line = w_
        else: line = t
    if line: text(c, x, y + n * size * lh, line, fam, size, col, bold, alpha=alpha); n += 1
    return n
def rrect(c, x, y, w, h, r):
    c.new_sub_path(); c.arc(x + w - r, y + r, r, -math.pi / 2, 0); c.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    c.arc(x + r, y + h - r, r, math.pi / 2, math.pi); c.arc(x + r, y + r, r, math.pi, 1.5 * math.pi); c.close_path()
def logo(c, x, y, size, alpha=1.):
    c.save(); c.translate(x, y); c.scale(size / 1024, size / 1024); c.set_source_surface(LOGO, 0, 0); c.paint_with_alpha(alpha); c.restore()
def bg(c):
    g = cairo.RadialGradient(W * .3, H * .25, 50, W * .45, H * .5, W * .9)
    g.add_color_stop_rgb(0, .085, .080, .070); g.add_color_stop_rgb(1, .045, .043, .040); c.set_source(g); c.paint()
def chrome(c, kicker, title):
    bg(c)
    text(c, 80, 92, kicker.upper(), MONO, 17, KICK)
    text(c, 80, 162, title, SERIF, 62, gold(c, 110, 170), bold=True)
    text(c, 1840, 162, fdate(DAY).upper(), MONO, 20, KICK, align="r")
    text(c, 80, H - 42, "GANESH CHARTS  ·  MARKET RESEARCH & ANALYTICS  ·  NSE END OF DAY", MONO, 14, DIM)
    logo(c, W - 130, H - 130, 82)
def step(c, x, y, n, s, width=1500, size=30, alpha=1., hl=False):
    if hl:
        rrect(c, x - 22, y - 46, width + 110, 72, 16); c.set_source_rgba(*GOLD3, .18 * alpha); c.fill()
    c.set_source_rgba(*GOLD2, alpha); c.arc(x + 20, y - 10, 20, 0, 2 * math.pi); c.fill()
    text(c, x + 20, y - 1, str(n), SANS, 22, (0.08, 0.07, 0.06), True, "c", alpha)
    return wrap(c, x + 60, y, s, width, SANS, size, TXT if hl or not alpha < 1 else TXT, alpha=alpha)
def fdate(s): return dt.date.fromisoformat(s).strftime("%-d %b %Y")
def nIN(v):
    s = f"{int(round(v))}"; neg = s.startswith("-"); s = s.lstrip("-")
    if len(s) > 3: h, t = s[:-3], s[-3:]; s = ",".join([h[max(0, i - 2):i] for i in range(len(h), 0, -2)][::-1]) + "," + t
    return ("-" if neg else "") + s

# ── narration (one line per scene, written from the data) ───────────
def says(n):  # numbers read naturally
    return f"{n:,}" if isinstance(n, int) else str(n)
wk = ago(5); m3w = ago(15)
lo_k = lowest_run("score", T["score"])
score_hist_note = (f"Today's {T['score']} is the lowest reading in {lo_k} sessions." if lo_k and lo_k > 5 else
                   f"It is the lowest reading in the past {len(ROWS)} sessions." if lo_k is None else
                   f"It was {ROWS[lo_k]['score']} on {dt.date.fromisoformat(ROWS[lo_k]['d']).strftime('%-d %B')}.")
streak = weak_streak()
dirn = lambda a, b: "higher than" if a > b else "lower than" if a < b else "the same as"
ma_dirs = [T[k] - wk[k] for k in ("p20", "p50", "p200")]
ma_note = ("All three are lower than a week ago." if all(d < 0 for d in ma_dirs) else
           "All three are higher than a week ago." if all(d > 0 for d in ma_dirs) else
           f"The 50-day reading is {dirn(T['p50'], wk['p50'])} a week ago.")
l52k = highest_run("l52", T["l52"]); h52k = highest_run("h52", T["h52"])
ratio = (T["l52"] / T["h52"]) if T["h52"] else None
hl_note = (f"New lows outnumber new highs by about {round(ratio)} to one." if ratio and ratio >= 2 else
           f"New highs outnumber new lows by about {round(T['h52'] / max(1, T['l52']))} to one." if T["h52"] >= 2 * max(1, T["l52"]) else
           "Highs and lows are fairly even.")
lows_rank = ("the most in the past year." if l52k is None else f"the most in {l52k} sessions." if l52k > 10 else "")
ixs = []
if T.get("ix"):
    ixs.append(f"The Nifty 500 closed at {nIN(T['ix'])}" + (f", {'up' if ix_chg >= 0 else 'down'} {abs(ix_chg):.1f} percent" if ix_chg is not None else "") + ".")
    if T.get("ix50"):
        rel50 = (T["ix"] / T["ix50"] - 1) * 100
        pos50 = "just under" if -0.3 < rel50 < 0 else "just above" if 0 <= rel50 < 0.3 else "below" if rel50 < 0 else "above"
        pos200 = ("above" if T["ix"] >= T["ix200"] else "below") if T.get("ix200") else None
        ixs.append(f"It is {pos50} its 50-day average" + (f", and {pos200} its 200-day." if pos200 else "."))
dd_note = f"There {'is' if T['dd'] == 1 else 'are'} {T['dd']} distribution day{'' if T['dd'] == 1 else 's'} in the last 25 sessions." if T.get("dd") is not None else ""
sent_wk = sent_of(wk)
rules = {"Strong": "In a strong market, the rule of thumb on the site is to press quality breakouts.",
         "Mixed": "In a mixed market, the rule of thumb on the site is to be selective, and stay with the leaders only.",
         "Weak": "In a weak market, the rule of thumb on the site is smaller size and fewer trades, until the breadth score climbs back above 40."}

SCRIPT = {
 "01": f"Hello everyone, and welcome to Ganesh Charts. Here is the market breadth and sentiment for {DATE.strftime('%A')}, {DATE.strftime('%-d %B %Y')}.",
 "03": f"The market condition is {T['word']}, with a breadth score of {T['score']} out of 100. "
       f"That is {'down' if T['score'] < Y['score'] else 'up' if T['score'] > Y['score'] else 'unchanged'} from {Y['score']} in the last session, and {wk['score']} a week ago. "
       f"Only {T['p50']} percent of stocks are above their 50-day average." if T["p50"] < 50 else
       f"The market condition is {T['word']}, with a breadth score of {T['score']} out of 100, {'down' if T['score'] < Y['score'] else 'up'} from {Y['score']} in the last session. {T['p50']} percent of stocks are above their 50-day average.",
 "04": f"Here is the score over the last sixty sessions. {score_hist_note} " +
       (f"The market has read {T['word'].lower()} for {streak} sessions in a row." if streak > 2 else ""),
 "05": f"{T['p20']} percent of stocks are above their 20-day average, {T['p50']} percent above the 50-day, and {T['p200']} percent above the 200-day. {ma_note}",
 "06": f"Fresh 52-week highs: {T['h52']}. Fresh 52-week lows: {says(T['l52'])}{', ' + lows_rank if lows_rank and T['l52'] > T['h52'] else '.'} {hl_note}".replace("..", "."),
 "07": f"Today, {says(T['dn45'])} stocks fell four and a half percent or more, against {T['up45']} that rose that much. " + " ".join(ixs) + " " + dd_note,
 "08": f"Putting it together, sentiment reads {SENT_WORD}, at {SENT} out of 100, "
       f"{'down' if SENT < sent_wk else 'up' if SENT > sent_wk else 'unchanged'} from {sent_wk} a week ago. "
       "It blends four breadth readings, shown on the right.",
 "09": f"Where there was strength: {T['up45']} stocks rose four and a half percent or more, and {T['hi52']} closed at a 52-week high. The strongest names are on screen.",
 "10": rules[T["word"]],
 "11": "The full breadth tables, industries and tonight's scans are on our website, Ganesh Charts dot com. For learning only, not buy or sell advice. See you tomorrow evening.",
}

# ── voice ────────────────────────────────────────────────────────────
VDIR = os.path.join(OUT, "voice"); os.makedirs(VDIR, exist_ok=True)
def tts_all():
    import edge_tts
    async def one(k, s):
        mp3 = os.path.join(VDIR, f"{k}.mp3")
        for attempt in range(4):
            try:
                await edge_tts.Communicate(s, VOICE, rate=RATE).save(mp3)
                if os.path.getsize(mp3) > 1000: break
            except Exception as e:
                print("tts retry", k, attempt, e, flush=True); await asyncio.sleep(3 + attempt * 3)
        else: raise RuntimeError(f"voice failed for scene {k}")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", mp3, "-ac", "1", "-ar", "24000", os.path.join(VDIR, f"{k}.wav")], check=True)
    async def run():
        for k, s in SCRIPT.items(): await one(k, s)
    asyncio.run(run())
def vlen(k):
    p = os.path.join(VDIR, f"{k}.wav")
    if os.path.exists(p):
        with wave.open(p) as w: return w.getnframes() / w.getframerate()
    return len(SCRIPT.get(k, "").split()) / 2.5 if k in SCRIPT else 0.0

USE_VOICE = not ARGS.no_voice
if USE_VOICE: tts_all()
LEAD = 0.7  # voice starts this long after its scene begins
def dur(k, minimum, lead=LEAD, tail=0.9): return max(minimum, (lead + vlen(k) + tail) if k in SCRIPT else minimum)

# ── writer ───────────────────────────────────────────────────────────
LAST = {"f": None}; TIMELINE = []
def write(name, frames_fn, n, xfade=12):
    tmp = f"{PARTS}/{name}.tmp.mp4"
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                          "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-r", str(FPS), tmp], stdin=subprocess.PIPE)
    prev = LAST["f"]; last = None
    for i in range(n):
        f = frames_fn(i / FPS, i)
        if prev is not None and i < xfade: f = cv2.addWeighted(prev, 1 - (i + 1) / (xfade + 1), f, (i + 1) / (xfade + 1), 0)
        p.stdin.write(f.tobytes()); last = f
    p.stdin.close(); assert p.wait() == 0; os.replace(tmp, f"{PARTS}/{name}.mp4"); LAST["f"] = last
    print(name, round(n / FPS, 1), "s", flush=True)
def states(name, draw, n_states, times, dur_, fade=10):
    cache = []
    for k in range(n_states):
        s, c = surf(); draw(c, k); cache.append(arr(s))
    def fr(t, i):
        k = max(j for j in range(n_states) if times[j] <= t)
        if k > 0:
            a = (t - times[k]) * FPS / fade
            if a < 1: return cv2.addWeighted(cache[k - 1], 1 - ease(a), cache[k], ease(a), 0)
        return cache[k]
    write(name, fr, int(dur_ * FPS))

# ── 01 intro: gold candles + logo ────────────────────────────────────
rng = np.random.default_rng(7)
NC = 64; xs = np.linspace(-20, W + 20, NC); base = []
for k in range(NC):
    u = k / (NC - 1); base.append(560 + 140 * math.cos(u * math.pi * 1.1) - 260 * u ** 2.2)
cand = []
for k in range(NC):
    o = base[k] + rng.normal(0, 14); cl = base[k] + rng.normal(0, 14) - (6 if k > NC * .5 else -4)
    cand.append((o, cl, min(o, cl) - abs(rng.normal(12, 8)), max(o, cl) + abs(rng.normal(12, 8))))
def intro(t, i):
    s, c = surf(); c.set_source_rgb(.03, .03, .03); c.paint()
    dim = 1 - .75 * ease((t - 2.6) / 1.2); shown = NC * ease(t / 2.8)
    for k in range(NC):
        a = max(0., min(1., shown - k)) * dim
        if a <= 0: continue
        o, cl, lo, hi = cand[k]; x = xs[k]; up = cl < o
        c.set_source_rgba(*(GOLD1 if up else (0.55, 0.44, 0.22)), a); c.set_line_width(2); c.move_to(x, lo); c.line_to(x, hi); c.stroke()
        c.rectangle(x - 7, min(o, cl), 14, max(3, abs(o - cl))); c.fill()
    c.set_source_rgba(*GOLD2, .8 * dim); c.set_line_width(3)
    for k in range(int(shown)): (c.move_to if k == 0 else c.line_to)(xs[k], base[k] - 6)
    c.stroke()
    a = ease((t - 2.8) / 1.0)
    if a > 0:
        g = cairo.RadialGradient(W / 2, 420, 10, W / 2, 420, 420); g.add_color_stop_rgba(0, .85, .68, .3, .16 * a); g.add_color_stop_rgba(1, 0, 0, 0, 0)
        c.set_source(g); c.paint(); logo(c, W / 2 - 150, 230, 300, a)
        text(c, W / 2, 680, "Ganesh Charts", SERIF, 96, gold(c, 600, 690), True, "c", a)
        text(c, W / 2, 750, "M A R K E T   R E S E A R C H   &   A N A L Y T I C S", MONO, 20, (0.78, 0.72, 0.60), align="c", alpha=a)
    return arr(s)

# ── 02 title band ────────────────────────────────────────────────────
def title_band(c, k):
    c.set_source_rgb(0, 0, 0); c.paint()
    g = cairo.LinearGradient(0, 0, W, 0); g.add_color_stop_rgb(0, .17, .12, .05); g.add_color_stop_rgb(.35, .07, .07, .065); g.add_color_stop_rgb(1, .06, .06, .06)
    c.set_source(g); c.rectangle(0, 330, W, 420); c.fill()
    c.set_source_rgba(*GOLD3, .7); c.set_line_width(1.5)
    for y in (400, 680): c.move_to(0, y); c.line_to(W, y); c.stroke()
    text(c, W / 2, 375, f"GANESH CHARTS   /   DAILY MARKET BRIEF", MONO, 22, (.72, .69, .62), align="c")
    c.set_source_rgba(*GOLD3, .8); c.move_to(330, 460); c.line_to(330, 630); c.stroke()
    text(c, 350, 552, "Breadth & sentiment", SERIF, 104, gold(c, 470, 556), True)
    if k: text(c, 352, 630, DATE.strftime("%A, %-d %B %Y"), SERIF, 62, (.66, .64, .60))
    if k > 1: text(c, W / 2, 722, f"NSE   ·   {nIN(T['n'])} COMPANIES   ·   END OF DAY", MONO, 22, (.72, .69, .62), align="c")

# ── 03 market condition ──────────────────────────────────────────────
def cond_frame(t, i):
    s, c = surf(); chrome(c, "Market breadth", "Market condition")
    wrap(c, 80, 240, "One reading for the whole market, every evening: how many stocks are above the 50-day, and whether fresh highs or fresh lows are leading.", 820, size=30)
    rrect(c, 1000, 220, 820, 640, 26); c.set_source_rgb(.10, .095, .088); c.fill_preserve(); c.set_source_rgba(*GOLD3, .45); c.set_line_width(1.5); c.stroke()
    text(c, 1050, 290, "MARKET CONDITION", MONO, 20, SUB); text(c, 1770, 290, fdate(DAY).upper(), MONO, 20, SUB, align="r")
    a = ease((t - .6) / 1.0)
    text(c, 1050, 390, T["word"], SERIF, 86, WCOL, True, alpha=a)
    g = cairo.LinearGradient(1050, 0, 1770, 0)
    for st_, col in ((0, (.86, .30, .30)), (.5, (.92, .72, .25)), (1, (.25, .78, .55))): g.add_color_stop_rgb(st_, *col)
    rrect(c, 1050, 440, 720, 18, 9); c.set_source(g); c.fill()
    v = 50 + (T["score"] - 50) * ease((t - .3) / 1.8); xm = 1050 + 720 * v / 100
    c.set_source_rgb(1, 1, 1); rrect(c, xm - 4, 428, 8, 42, 4); c.fill()
    text(c, 1050, 505, f"Breadth score {round(v)}   ·   last session {Y['score']}", SANS, 24, SUB)
    tiles = [("Above 50-day", f"{T['p50']}%", T["p50"] >= 50), ("52-week highs / lows", f"{T['h52']} / {nIN(T['l52'])}", T["h52"] >= T["l52"]),
             ("Up / down 4.5% today", f"{T['up45']} / {nIN(T['dn45'])}", T["up45"] >= T["dn45"]), ("Distribution days (25)", f"{T['dd']}", T["dd"] <= 3)]
    for j, (lab, val, good) in enumerate(tiles):
        aa = ease((t - 1.6 - j * .45) / .5)
        if aa <= 0: continue
        x = 1050 + (j % 2) * 370; y = 560 + (j // 2) * 140
        rrect(c, x, y, 345, 115, 16); c.set_source_rgba(.14, .13, .12, aa); c.fill()
        text(c, x + 24, y + 42, lab, SANS, 22, SUB, alpha=aa); text(c, x + 24, y + 92, val, SANS, 38, GREEN if good else CORAL, True, alpha=aa)
    for j, (w_, s_) in enumerate([("Strong", "Strong (60+): press quality breakouts."), ("Mixed", "Mixed: be selective, leaders only."), ("Weak", "Weak (40 or less): smaller size, fewer trades.")]):
        aa = ease((t - 3.6 - j * .5) / .5)
        if aa > 0: step(c, 80, 470 + j * 110, j + 1, s_, 780, alpha=aa if w_ == T["word"] else aa * .55, hl=(w_ == T["word"]))
    return arr(s)

# ── 04 score over 60 sessions ────────────────────────────────────────
def trend_frame(t, i):
    s, c = surf(); chrome(c, "Market breadth", "Breadth score, last 60 sessions")
    x0, x1, y0, y1 = 140, 1780, 260, 860
    Yv = lambda v: y1 - (y1 - y0) * v / 100
    c.set_source_rgba(.25, .78, .55, .08); c.rectangle(x0, Yv(100), x1 - x0, Yv(60) - Yv(100)); c.fill()
    c.set_source_rgba(.86, .30, .30, .09); c.rectangle(x0, Yv(40), x1 - x0, Yv(0) - Yv(40)); c.fill()
    for v in (0, 20, 40, 60, 80, 100):
        c.set_source_rgba(*DIM, .35); c.set_line_width(1); c.move_to(x0, Yv(v)); c.line_to(x1, Yv(v)); c.stroke()
        text(c, x0 - 20, Yv(v) + 7, str(v), MONO, 18, DIM, align="r")
    text(c, x1 - 10, Yv(100) + 34, "STRONG 60+", MONO, 18, (.33, .70, .50), align="r")
    text(c, x1 - 10, Yv(0) - 16, "WEAK 40 OR LESS", MONO, 18, (.80, .40, .38), align="r")
    n = len(HIST); X = lambda k: x0 + (x1 - x0) * (k + .5) / n
    shown = n * ease(t / 3.0)
    c.set_source_rgb(*GOLD1); c.set_line_width(4); c.set_line_join(cairo.LINE_JOIN_ROUND)
    for k in range(n):
        if k > shown: break
        (c.move_to if k == 0 else c.line_to)(X(k), Yv(HIST[k]["score"]))
    c.stroke()
    for k in (0, n // 2, n - 1): text(c, X(k), y1 + 44, fdate(HIST[k]["d"]), MONO, 18, DIM, align="c")
    a = ease((t - 3.0) / .6)
    if a > 0:
        x, y = X(n - 1), Yv(T["score"]); pulse = 1 + .25 * math.sin((t - 3) * 5) * a
        c.new_path(); c.set_source_rgba(*WCOL, .25 * a); c.arc(x, y, 26 * pulse, 0, 2 * math.pi); c.fill()
        c.set_source_rgba(*WCOL, a); c.arc(x, y, 10, 0, 2 * math.pi); c.fill()
        ly = y - 90 if T["score"] < 70 else y + 110
        font(c, SANS, 34, True); tw = c.text_extents(f"{T['score']} · {T['word']}")[4]
        rrect(c, x - tw - 40, ly - 42, tw + 30, 56, 12); c.set_source_rgba(.07, .065, .06, .92 * a); c.fill()
        c.set_source_rgba(*WCOL, .7 * a); c.set_line_width(2); c.move_to(x - 10, ly + 14); c.line_to(x, y - 14); c.stroke()
        text(c, x - 25, ly, f"{T['score']} · {T['word']}", SANS, 34, WCOL, True, "r", a)
        hi_ = max(HIST, key=lambda r: r["score"])
        text(c, 1780, 230, f"60-session high {hi_['score']} on {fdate(hi_['d'])}", SANS, 24, SUB, align="r", alpha=a)
    return arr(s)

# ── 05 above the moving averages ─────────────────────────────────────
def ma_frame(t, i):
    s, c = surf(); chrome(c, "Market breadth", "Stocks above their averages")
    wrap(c, 80, 240, "Share of NSE companies closing above their 20, 50 and 200-day moving averages. The faint marker is a week ago.", 1600, size=28)
    for j, (lab, key) in enumerate([("20-day", "p20"), ("50-day", "p50"), ("200-day", "p200")]):
        aa = ease((t - .4 - j * .5) / .8); y = 410 + j * 175
        text(c, 80, y, f"Above the {lab}", SANS, 34, TXT, True)
        rrect(c, 80, y + 30, 1500, 44, 22); c.set_source_rgb(.15, .14, .13); c.fill()
        v = T[key] * aa; col = GREEN if T[key] >= 50 else CORAL
        rrect(c, 80, y + 30, max(44, 1500 * v / 100), 44, 22); c.set_source_rgb(*col); c.fill()
        xw = 80 + 1500 * wk[key] / 100
        c.set_source_rgba(1, 1, 1, .55 * aa); c.rectangle(xw - 2, y + 22, 4, 60); c.fill()
        text(c, 1840, y + 66, f"{round(v)}%", SANS, 48, col, True, "r")
        d = T[key] - wk[key]
        text(c, 80, y + 118, f"a week ago {wk[key]}%   ({'+' if d >= 0 else '−'}{abs(d)})", SANS, 22, DIM, alpha=aa)
        c.set_source_rgba(*DIM, .5); c.set_line_width(1.5); c.set_dash([6, 6]); c.move_to(80 + 750, y + 22); c.line_to(80 + 750, y + 82); c.stroke(); c.set_dash([])
    text(c, 830, 425, "50%", MONO, 18, DIM, align="c")
    return arr(s)

# ── 06 highs vs lows (52-week) ───────────────────────────────────────
def hl_frame(t, i):
    s, c = surf(); chrome(c, "Market breadth", "52-week highs vs lows")
    wrap(c, 80, 240, "Every company at a new 52-week high (blue, up) against every company at a new 52-week low (red, down), the last 60 sessions.", 1300, size=28)
    x0, x1, ymid = 120, 1780, 610
    mx = max(max(r["h52"], r["l52"]) for r in HIST) or 1; sc_ = 270 / mx
    c.set_source_rgba(*DIM, .6); c.set_line_width(1); c.move_to(x0, ymid); c.line_to(x1, ymid); c.stroke()
    bw = (x1 - x0) / len(HIST)
    for k, r in enumerate(HIST):
        a = ease((t * 1.4 - k / len(HIST) * 1.6))
        if a <= 0: continue
        x = x0 + k * bw; last = k == len(HIST) - 1
        c.set_source_rgba(*BLUE, .95); c.rectangle(x + 3, ymid - r["h52"] * sc_ * a, bw - 6, r["h52"] * sc_ * a); c.fill()
        c.set_source_rgba(*RED, 1 if last else .85); c.rectangle(x + 3, ymid + 2, bw - 6, r["l52"] * sc_ * a); c.fill()
    for k in (0, len(HIST) // 2, len(HIST) - 1):
        text(c, x0 + k * bw + bw / 2, 935, fdate(HIST[k]["d"]), MONO, 18, DIM, align="c")
    a = ease((t - 2.6) / .6)
    if a > 0:
        text(c, 1780, 345, f"{fdate(DAY)}:  {T['h52']} highs  ·  {nIN(T['l52'])} lows", SANS, 32, TXT, True, "r", a)
        text(c, 1780, 390, f"1-month: {T['h1m']} highs · {nIN(T['l1m'])} lows", SANS, 24, SUB, align="r", alpha=a)
    return arr(s)

# ── 07 today's session ───────────────────────────────────────────────
def day_frame(t, i):
    s, c = surf(); chrome(c, "Today's session", "Big moves and the index")
    a = ease((t - .3) / .8)
    text(c, 80, 270, "UP 4.5% OR MORE", MONO, 20, KICK); text(c, 560, 270, "DOWN 4.5% OR MORE", MONO, 20, KICK)
    text(c, 80, 380, nIN(T["up45"] * a), SANS, 110, BLUE, True); text(c, 560, 380, nIN(T["dn45"] * a), SANS, 110, RED, True)
    text(c, 80, 425, f"{T['up45p']}% of companies", SANS, 24, SUB); text(c, 560, 425, f"{T['dn45p']}% of companies", SANS, 24, SUB)
    tot = max(1, T["up45"] + T["dn45"]); wb = 860 * ease((t - .8) / .8)
    rrect(c, 80, 470, 860, 26, 13); c.set_source_rgb(.15, .14, .13); c.fill()
    if wb > 0:
        c.set_source_rgb(*BLUE); c.rectangle(80, 470, wb * T["up45"] / tot, 26); c.fill()
        c.set_source_rgb(*RED); c.rectangle(80 + wb * T["up45"] / tot, 470, wb * T["dn45"] / tot, 26); c.fill()
    text(c, 80, 560, "5-DAY: UP / DOWN 20% OR MORE", MONO, 20, KICK)
    text(c, 80, 625, f"{T['up20']}  /  {T['dn20']}", SANS, 46, TXT, True)
    # index card
    b = ease((t - 1.4) / .8)
    rrect(c, 1040, 220, 780, 640, 26); c.set_source_rgba(.10, .095, .088, b); c.fill()
    if b > 0 and T.get("ix"):
        text(c, 1090, 290, "NIFTY 500", MONO, 20, SUB, alpha=b)
        text(c, 1090, 390, nIN(T["ix"]), SERIF, 86, gold(c, 320, 395), True, alpha=b)
        if ix_chg is not None: text(c, 1770, 390, f"{'+' if ix_chg >= 0 else '−'}{abs(ix_chg):.2f}%", SANS, 44, GREEN if ix_chg >= 0 else CORAL, True, "r", b)
        rows_ = [("50-day average", T.get("ix50")), ("200-day average", T.get("ix200"))]
        for j, (lab, v) in enumerate(rows_):
            if v is None: continue
            y = 500 + j * 95; above = T["ix"] >= v
            text(c, 1090, y, lab, SANS, 28, SUB, alpha=b); text(c, 1770, y, f"{nIN(v)}  ·  {'above' if above else 'below'}", SANS, 30, GREEN if above else CORAL, True, "r", b)
        y = 690
        text(c, 1090, y, "Distribution days (last 25)", SANS, 28, SUB, alpha=b)
        for k in range(6):
            c.set_source_rgba(*(CORAL if k < T["dd"] else (.22, .21, .20)), b); rrect(c, 1090 + k * 60, y + 30, 46, 46, 10); c.fill()
        text(c, 1770, y + 66, str(T["dd"]), SANS, 44, CORAL if T["dd"] >= 4 else GOLD1, True, "r", b)
    return arr(s)

# ── 08 sentiment gauge ───────────────────────────────────────────────
SCOL = [(.86, .30, .30), (.95, .55, .35), (.92, .78, .40), (.55, .80, .45), (.25, .78, .55)]
def sent_frame(t, i):
    s, c = surf(); chrome(c, "Sentiment", "Market sentiment")
    cx, cy, R = 560, 700, 360
    for j in range(5):
        c.new_path(); c.set_source_rgb(*SCOL[j]); c.set_line_width(56)
        c.arc(cx, cy, R, math.pi + j * math.pi / 5 + .012, math.pi + (j + 1) * math.pi / 5 - .012); c.stroke()
    for j, (lim, w_) in enumerate(BANDS):
        ang = math.pi + (j + .5) * math.pi / 5; rx, ry = cx + (R + 58) * math.cos(ang), cy + (R + 58) * math.sin(ang)
        al = "r" if j == 0 else "l" if j == 4 else "c"
        text(c, rx + (-6 if j == 0 else 6 if j == 4 else 0), ry + 6, w_.upper(), MONO, 17, SUB, align=al)
    v = SENT * ease((t - .4) / 2.2); ang = math.pi + math.pi * v / 100
    c.new_path(); c.set_source_rgb(.95, .93, .88); c.set_line_width(8); c.set_line_cap(cairo.LINE_CAP_ROUND)
    c.move_to(cx, cy); c.line_to(cx + (R - 60) * math.cos(ang), cy + (R - 60) * math.sin(ang)); c.stroke()
    c.new_path(); c.arc(cx, cy, 22, 0, 2 * math.pi); c.fill()
    col = SCOL[min(4, int(SENT // 20))]
    a = ease((t - 2.4) / .6)
    text(c, cx, cy + 110, SENT_WORD, SERIF, 72, col, True, "c", a)
    text(c, cx, cy + 165, f"{round(v)} out of 100   ·   a week ago {sent_wk}", SANS, 28, SUB, align="c")
    text(c, 1100, 290, "BUILT FROM FOUR BREADTH READINGS", MONO, 20, KICK)
    for j, (lab, val) in enumerate(SENT_PARTS):
        aa = ease((t - 1.0 - j * .45) / .5)
        if aa <= 0: continue
        y = 340 + j * 135
        rrect(c, 1100, y, 720, 110, 16); c.set_source_rgba(.13, .12, .11, aa); c.fill()
        text(c, 1130, y + 46, lab, SANS, 26, SUB, alpha=aa); text(c, 1790, y + 50, str(val), SANS, 44, SCOL[min(4, int(val // 20))], True, "r", aa)
        rrect(c, 1130, y + 70, 560, 12, 6); c.set_source_rgba(.22, .21, .20, aa); c.fill()
        rrect(c, 1130, y + 70, max(12, 5.6 * val), 12, 6); c.set_source_rgba(*SCOL[min(4, int(val // 20))], aa); c.fill()
    b = ease((t - 3.4) / .6)
    if b > 0: wrap(c, 1100, 905, "Plain average of the four, 0 to 100. A reading of breadth, not a forecast.", 720, size=22, col=DIM, alpha=b)
    return arr(s)

# ── 09 where the strength is ─────────────────────────────────────────
def str_draw(c, k):
    chrome(c, "Today's session", "Where the strength is")
    text(c, 80, 250, f"UP 4.5% OR MORE · TOP {min(8, len(LISTS.get('up45', [])))} OF {T['up45']}", MONO, 20, KICK)
    text(c, 1000, 250, f"NEW 52-WEEK HIGHS · {min(8, len(LISTS.get('hi52', [])))} OF {T['hi52']}", MONO, 20, KICK)
    if k >= 1:
        for j, (sym, pct) in enumerate(LISTS.get("up45", [])[:8]):
            y = 330 + j * 72; text(c, 80, y, sym, SANS, 32, TXT, True); text(c, 820, y, f"+{pct:.1f}%", SANS, 32, BLUE, True, "r")
            c.set_source_rgba(*DIM, .25); c.set_line_width(1); c.move_to(80, y + 22); c.line_to(820, y + 22); c.stroke()
    if k >= 2:
        for j, (sym, pct) in enumerate(LISTS.get("hi52", [])[:8]):
            y = 330 + j * 72; text(c, 1000, y, sym, SANS, 32, TXT, True); text(c, 1800, y, f"{'+' if pct >= 0 else '−'}{abs(pct):.1f}%", SANS, 32, GOLD1, True, "r")
            c.set_source_rgba(*DIM, .25); c.set_line_width(1); c.move_to(1000, y + 22); c.line_to(1800, y + 22); c.stroke()
    if k >= 3: wrap(c, 80, 950, "Day's change shown. Learning examples from the breadth data, not buy or sell advice.", 1600, size=22, col=DIM)

# ── 10 what it means ─────────────────────────────────────────────────
def mean_draw(c, k):
    chrome(c, "How to read it", f"Reading a {T['word'].lower()} market")
    S_ = {"Weak": ["Smaller position size and fewer trades.", "Only the cleanest setups, in stocks that already hold up well (high RS).",
                   "Wait for the breadth score to climb back above 40 before pressing."],
          "Mixed": ["Be selective: leaders only.", "Favour stocks with a high RS rating and tight bases.", "Press only when the score moves above 60."],
          "Strong": ["Press quality breakouts.", "Leaders with high RS and volume on the break.", "Watch for distribution days stacking up."]}[T["word"]]
    for j in range(min(k, 3)): step(c, 80, 300 + j * 130, j + 1, S_[j], 1700, 34)
    if k >= 4:
        text(c, 80, 760, "TOMORROW, WATCH", MONO, 20, KICK)
        wrap(c, 80, 810, f"Whether the score holds above {T['score']} and fresh lows shrink from {nIN(T['l52'])}. Full tables on ganeshcharts.com.", 1700, size=30, col=TXT)

# ── 11 outro ─────────────────────────────────────────────────────────
OUTRO_LEN = {"v": 7.0}
def outro(t, i):
    s, c = surf(); c.set_source_rgb(.02, .02, .02); c.paint()
    a = ease(t / 1.0)
    g = cairo.RadialGradient(W / 2, 400, 10, W / 2, 400, 420); g.add_color_stop_rgba(0, .85, .68, .3, .14 * a); g.add_color_stop_rgba(1, 0, 0, 0, 0); c.set_source(g); c.paint()
    logo(c, W / 2 - 140, 220, 280, a)
    text(c, W / 2, 640, "Ganesh Charts", SERIF, 88, gold(c, 570, 650), True, "c", a)
    b = ease((t - .8) / .8)
    text(c, W / 2, 730, "ganeshcharts.com", SANS, 44, TXT, True, "c", b)
    text(c, W / 2, 800, "For learning only — not buy or sell advice.", SANS, 28, SUB, align="c", alpha=b)
    fo = ease((t - (OUTRO_LEN["v"] - .9)) / .8); out = arr(s)
    return (out * (1 - fo)).astype(np.uint8) if fo > 0 else out

# ── build ────────────────────────────────────────────────────────────
def main():
    only = [x for x in ARGS.only.split(",") if x]
    J = lambda n: not only or n in only
    plan = []  # (part name, duration, voice key, voice offset)
    d1 = dur("01", 6.0, lead=2.9); plan.append(("01_intro", d1, "01", 2.9))
    plan.append(("02_title", 4.2, None, 0))
    for key, name, mn in (("03", "03_cond", 9.0), ("04", "04_trend", 8.0), ("05", "05_ma", 7.5), ("06", "06_hl", 8.0),
                          ("07", "07_day", 8.5), ("08", "08_sent", 9.0), ("09", "09_strength", 7.0), ("10", "10_mean", 9.0)):
        plan.append((name, dur(key, mn), key, LEAD))
    OUTRO_LEN["v"] = dur("11", 7.0, lead=1.2, tail=1.6); plan.append(("11_outro", OUTRO_LEN["v"], "11", 1.2))
    D = {n: d for n, d, _, _ in plan}
    if J("01"): write("01_intro", intro, int(D["01_intro"] * FPS))
    if J("02"): states("02_title", title_band, 3, [0, .9, 1.8], D["02_title"], 14)
    if J("03"): write("03_cond", cond_frame, int(D["03_cond"] * FPS))
    if J("04"): write("04_trend", trend_frame, int(D["04_trend"] * FPS))
    if J("05"): write("05_ma", ma_frame, int(D["05_ma"] * FPS))
    if J("06"): write("06_hl", hl_frame, int(D["06_hl"] * FPS))
    if J("07"): write("07_day", day_frame, int(D["07_day"] * FPS))
    if J("08"): write("08_sent", sent_frame, int(D["08_sent"] * FPS))
    if J("09"): states("09_strength", str_draw, 4, [0, .8, 2.4, 4.0], D["09_strength"])
    if J("10"): states("10_mean", mean_draw, 5, [0, .7, 2.4, 4.1, 5.8], D["10_mean"])
    if J("11"): write("11_outro", outro, int(D["11_outro"] * FPS))
    if only: return
    # video: concat parts
    lst = os.path.join(PARTS, "list.txt")
    with open(lst, "w") as f:
        for n, *_ in plan: f.write(f"file '{n}.mp4'\n")
    silent = os.path.join(OUT, "video_silent.mp4")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", silent], check=True)
    total = sum(int(d * FPS) for _, d, _, _ in plan) / FPS
    # voice track: each scene's line placed at its scene start + offset
    SR = 24000; voice = np.zeros(int((total + 1) * SR), np.float32); t0 = 0.0
    for n, d, key, off in plan:
        p = os.path.join(VDIR, f"{key}.wav") if key else None
        if p and os.path.exists(p):
            with wave.open(p) as w: x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
            st = int((t0 + off) * SR); voice[st:st + len(x)] += x[:len(voice) - st]
        t0 += int(d * FPS) / FPS
    vpath = os.path.join(OUT, "voice.wav")
    with wave.open(vpath, "w") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(voice, -1, 1) * 32767).astype(np.int16).tobytes())
    final = os.path.join(OUT, f"Market Breadth - {DATE.day} {DATE:%B %Y}.mp4")
    music = os.path.join(ROOT, "video", "music.m4a")
    if USE_VOICE:
        fc = (f"[1:a]volume=0.32,afade=t=out:st={total - 3:.2f}:d=3[m];[2:a]aresample=44100,pan=stereo|c0=c0|c1=c0,volume=1.6,asplit=2[v1][v2];"
              f"[m][v1]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=600[duck];[duck][v2]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.89:level=false[a]")
        ins = ["-i", silent, "-stream_loop", "-1", "-i", music, "-i", vpath]
    else:
        fc = f"[1:a]volume=0.5,afade=t=out:st={total - 3:.2f}:d=3[a]"; ins = ["-i", silent, "-stream_loop", "-1", "-i", music]
    subprocess.run(["ffmpeg", "-v", "error", "-y", *ins, "-filter_complex", fc, "-map", "0:v", "-map", "[a]", "-t", f"{total:.2f}",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", final], check=True)
    with open(os.path.join(OUT, f"script-{DAY}.txt"), "w") as f:
        f.write(f"Ganesh Charts daily video {DAY}  ({total:.0f} s, voice {'Prabhat' if USE_VOICE else 'none'})\n")
        f.write(f"Sentiment {SENT} {SENT_WORD} = mean of {SENT_PARTS}\n\n")
        for k, s_ in SCRIPT.items(): f.write(f"[{k}] {s_}\n")
    # poster frame for the website
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{D['01_intro'] + D['02_title'] + 6:.1f}", "-i", final, "-frames:v", "1", "-q:v", "3",
                    os.path.join(OUT, f"ganesh-charts-daily-{DAY}.jpg")], check=True)
    print("done", final, round(total, 1), "s", flush=True)

if __name__ == "__main__":
    main()
