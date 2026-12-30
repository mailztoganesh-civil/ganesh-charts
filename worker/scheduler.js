// Ganesh Charts — on-time starter for the nightly GitHub jobs (Cloudflare Worker with Cron Triggers, deployed from GitHub).
// GitHub's own scheduler has been starting these jobs 6-10 hours late; this Worker starts them on time.
// It does no data work itself: it only asks GitHub to start the workflows.
//
// Setup (once): Settings -> Variables and Secrets -> add secret GH_TOKEN (a fine-grained GitHub token for
// mailztoganesh-civil/ganesh-charts with "Actions: Read and write"). Triggers -> Cron Triggers -> add the two below.
//   45 13 * * 1-5   = 7:15 pm IST / 5:45 pm Dubai : start breadth + scans
//   15 15 * * 1-5   = 8:45 pm IST / 7:15 pm Dubai : backup — start again only if tonight's data is still missing
// Plain string joins on purpose (no backtick strings), so copy-paste into the Cloudflare editor cannot break it.

var REPO = "mailztoganesh-civil/ganesh-charts";
var JOBS = ["breadth.yml", "scans.yml"];

function istToday() {
  var d = new Date(Date.now() + 5.5 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

async function dispatch(env, file) {
  var r = await fetch("https://api.github.com/repos/" + REPO + "/actions/workflows/" + file + "/dispatches", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + env.GH_TOKEN,
      "Accept": "application/vnd.github+json",
      "User-Agent": "ganesh-charts-scheduler",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ref: "main" })
  });
  return file + ": " + r.status;
}

async function latestDates() {
  var base = "https://raw.githubusercontent.com/" + REPO + "/main/data/";
  var out = { breadth: null, scans: null };
  try {
    var b = await (await fetch(base + "breadth.json", { cf: { cacheTtl: 0 } })).json();
    out.breadth = b.rows && b.rows[0] ? b.rows[0].d : null;
  } catch (e) {}
  try {
    var s = await (await fetch(base + "scans.json", { cf: { cacheTtl: 0 } })).json();
    out.scans = s.dataDate || null;
  } catch (e) {}
  return out;
}

async function run(env, backup) {
  var log = [];
  if (!env.GH_TOKEN) return ["GH_TOKEN secret is missing"];
  if (!backup) {
    for (var i = 0; i < JOBS.length; i++) log.push(await dispatch(env, JOBS[i]));
    return log;
  }
  var today = istToday(), d = await latestDates();
  log.push("today " + today + " · breadth " + d.breadth + " · scans " + d.scans);
  if (d.breadth !== today) log.push(await dispatch(env, "breadth.yml"));
  if (d.scans !== today) log.push(await dispatch(env, "scans.yml"));
  return log;
}

export default {
  async scheduled(event, env, ctx) {
    var backup = event.cron === "15 15 * * 1-5";
    ctx.waitUntil(run(env, backup).then(function (l) { console.log(l.join(" | ")); }));
  },
  // Visiting the Worker's URL shows its status (no secrets, no actions).
  async fetch(request, env) {
    var d = await latestDates();
    return new Response(JSON.stringify({ ok: true, token: !!env.GH_TOKEN, istToday: istToday(), latest: d,
      crons: ["45 13 * * 1-5 start", "15 15 * * 1-5 backup if missing"] }, null, 2), { headers: { "content-type": "application/json" } });
  }
};
