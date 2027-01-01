// Relays tablet button presses from the native helper to the active tab. The
// helper hears the keys whatever app is in front, so only with a browser window
// in front: a key pressed for a drawing app mustn't press Check.
const HOST = "org.khanstylus.tablet_buttons";

async function onPress({ press }) {
  if (!press) return;
  const win = await chrome.windows.getLastFocused().catch(() => null);
  if (!win?.focused || win.state === "minimized") return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  if (tab) chrome.tabs.sendMessage(tab.id, { tabletButton: press }).catch(() => {});
}

function connect() {
  const port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(onPress);
  port.onDisconnect.addListener(() => {
    console.warn("tablet helper disconnected:", chrome.runtime.lastError?.message);
    setTimeout(connect, 5000);
  });
}

connect();

// Question history: sessions (one practice run of an exercise) and the
// problems in them, recorded by recorder.js, shown by viewer.html.
importScripts("history-db.js", "takes-db.js", "sheet.js", "pomodoro-core.js", "sync.js");

const openViewer = (query = "") => chrome.tabs.create({ url: chrome.runtime.getURL(`viewer.html${query}`) });

chrome.action.onClicked.addListener(() => openViewer());

// The exercise's last session, with its problems and drawings, for a page
// reloaded mid-practice to carry on: from the last hour, or after a longer
// break if it was really begun (recorder.js checks that the page is as far).
async function latestSession(slug) {
  const recent = (await HistoryDB.sessions()).filter((s) => s.slug === slug && Date.now() - s.updatedAt < 12 * 3600e3);
  const session = recent.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!session) return null;
  const problems = await HistoryDB.problems(session.id);
  if (Date.now() - session.updatedAt > 3600e3 && !problems.some((p) => p.attempts.length)) return null;
  return { session, problems, drawings: await HistoryDB.drawings(session.id) };
}

// Each exercise's last recorded practice of the past month, with its first
// tries, for the problem feed to know what's done and what isn't.
async function latestResults() {
  const bySlug = new Map(); // slug -> its sessions, latest first
  for (const s of (await HistoryDB.sessions()).sort((a, b) => b.startedAt - a.startedAt)) {
    if (/\/(quiz|test)\//.test(s.path)) continue; // several skills at once
    if (Date.now() - s.startedAt < 30 * 864e5) bySlug.set(s.slug, [...(bySlug.get(s.slug) ?? []), s]);
  }
  const results = [];
  for (const sessions of bySlug.values()) {
    let bonus = null; // a practice of one question, maybe the bonus after the one before it
    for (const session of sessions) {
      const result = await firstTries(session);
      if (!result.answered) continue; // only opened
      if (bonus) {
        // Khan Academy offers it after a set with a single miss. Right, it
        // counts with the set; missed, it doesn't make the set worse.
        const follows = result.answered > 1 && result.answered - result.right === 1 && bonus.startedAt - result.updatedAt < 60e3;
        results.push(!follows ? bonus : { ...result, right: result.right + bonus.right, answered: result.answered + bonus.right });
        bonus = null;
        break;
      }
      if (result.answered > 1) { results.push(result); break; }
      bonus = result;
    }
    if (bonus) results.push(bonus);
  }
  return results;
}

async function firstTries({ id, slug, path, title, startedAt, updatedAt }) {
  const first = new Map(); // question index -> first try
  for (const p of (await HistoryDB.problems(id)).sort((a, b) => a.startedAt - b.startedAt)) {
    if (p.attempts.length && !first.has(p.index)) first.set(p.index, p.attempts[0].status);
  }
  return { slug, path, title, startedAt, updatedAt, answered: first.size, right: [...first.values()].filter((s) => s === "correct").length };
}

async function deleteSession(id) {
  const problems = await HistoryDB.problems(id);
  await HistoryDB.deleteSession(id);
  await KaSync.deleted(`s/${id}`, ...problems.map((p) => `p/${p.id}`));
}
async function clearTakes() {
  const ids = await TakesDB.ids();
  await TakesDB.clear();
  await KaSync.deleted(...ids.map((id) => `t/${id}`));
}

// The daily targets from the learner's Google Sheet (sheet.js), read with the
// Google sign-in of this browser. A failed read keeps the last plan.
const FRESH_MS = 60e3;
let reading; // Promise, while one is under way
const readSheet = (force) => reading ??= fetchSheet(force).finally(() => { reading = null; });
async function fetchSheet(force) {
  const { sheetUrl = "", plan } = await chrome.storage.local.get(["sheetUrl", "plan"]);
  const known = plan?.url === sheetUrl ? plan : null;
  if (!sheetUrl) return chrome.storage.local.remove("plan");
  if (!force && known && !known.error && Date.now() - known.at < FRESH_MS) return;
  let read;
  try {
    const url = KaSheet.csvUrl(sheetUrl);
    if (!url) throw new Error("That isn't the link of a Google Sheet.");
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    if (!res.ok || !/text\/csv/.test(res.headers.get("content-type"))) throw new Error("Google didn't let this browser read the sheet. Sign in to the account that has it.");
    const courses = KaSheet.parse(await res.text());
    if (!Object.keys(courses).length) throw new Error("The sheet has no pair of columns like “Calculus” and “Calculus Target”.");
    read = { courses, at: Date.now(), error: null };
  } catch (e) { read = { error: e.message }; }
  await chrome.storage.local.set({ plan: { courses: {}, at: 0, ...known, ...read, url: sheetUrl } });
}

// One cell, only ever after the learner confirmed it: { course, day, was, value }.
async function writeSheet(cell) {
  const { sheetUrl = "", scriptUrl = "" } = await chrome.storage.local.get(["sheetUrl", "scriptUrl"]);
  if (!KaSheet.isScriptUrl(scriptUrl)) throw new Error("Writing to the sheet isn't set up.");
  const res = await fetch(scriptUrl, { method: "POST", credentials: "include", body: JSON.stringify({ gid: KaSheet.gidOf(sheetUrl), ...cell }) });
  const said = await res.json().catch(() => ({ error: "Google didn't let this browser write to the sheet." }));
  if (!said.ok) throw new Error(said.error);
  await reading;
  await readSheet(true);
  return { ok: true };
}

// The other tabs with Khan Academy, last used first, for tabs.js.
async function otherTabs({ id, incognito }) {
  const tabs = await chrome.tabs.query({ url: "*://*.khanacademy.org/*" });
  return { id, others: tabs.filter((t) => t.id !== id && t.incognito === incognito).sort((a, b) => b.lastAccessed - a.lastAccessed).map((t) => t.id) };
}
async function goToTab(id) {
  const { windowId } = await chrome.tabs.update(id, { active: true });
  await chrome.windows.update(windowId, { focused: true });
}

// The pomodoro timer (pomodoro.js) rings when a block runs out. The alarm is
// here because the browser slows down the timers of tabs in the background,
// where Khan Academy is during a break.
const POMODORO = "pomodoro";
async function setPomodoroAlarm() {
  const { pomodoro: timer = null } = await chrome.storage.local.get("pomodoro");
  if (KaPomodoro.view(timer, Date.now()).status === "running") await chrome.alarms.create(POMODORO, { when: timer.endsAt });
  else await chrome.alarms.clear(POMODORO);
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.pomodoro) setPomodoroAlarm(); });
// One tab rings: the last used that may make a sound.
async function ringPomodoro() {
  const { pomodoro: timer } = await chrome.storage.local.get("pomodoro");
  if (!timer) return;
  const tabs = await chrome.tabs.query({ url: "*://*.khanacademy.org/*" });
  for (const { id } of tabs.sort((a, b) => b.lastAccessed - a.lastAccessed)) {
    if (await chrome.tabs.sendMessage(id, { type: "pomodoro:ring", kind: timer.kind }, { frameId: 0 }).catch(() => false)) return;
  }
}
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === POMODORO) ringPomodoro(); });
setPomodoroAlarm(); // alarms can be lost when the browser or the extension restarts

// Dictation (dictate.js): MathTex's server makes LaTeX of a take. It answers in
// lines of JSON, the last of which has the result.
const MATHTEX = "https://mathtex.vercel.app/api";
async function mathtex(path, { audio, ...meta }) {
  const form = new FormData();
  if (audio) form.append("audio", new Blob([Uint8Array.fromBase64(audio)], { type: "audio/wav" }), "take.wav");
  form.append("meta", JSON.stringify(meta));
  const res = await fetch(`${MATHTEX}/${path}`, { method: "POST", body: form, signal: AbortSignal.timeout(25e3) });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
  return res.text();
}
// The words so far, while the key is still held: { text, heard, sttMs }, or null.
const transcribe = async (audio) => JSON.parse(await mathtex("transcribe", { audio }));
// take: { id, into, audio, early, lines, target, context }, early being what transcribe() gave, and target the number of the line it's about, or 0. Each is kept for benchmarks.
async function dictate({ type, ...take }, path) {
  const { audio, early, lines, target, context } = take, began = Date.now();
  const keep = (rest) => TakesDB.put({ ...take, audio: new Blob([Uint8Array.fromBase64(audio)], { type: "audio/wav" }), at: began, path, totalMs: Date.now() - began, ...rest })
    .then(() => KaSync.kept(take.id))
    .catch((e) => console.warn("a take wasn't kept:", e));
  try {
    const res = await mathtex("dictate", { audio: early ? undefined : audio, transcript: early?.text ?? "", lines, target, context });
    const last = JSON.parse(res.trim().split("\n").at(-1));
    if (last.t !== "done") throw new Error(last.error ?? "The answer was cut off");
    const { transcript, ops, model, modelMs, heard, sttMs } = last.result;
    keep({ transcript, ops, model, modelMs, heard: early?.heard ?? heard, sttMs: early?.sttMs ?? sttMs });
    return { transcript, ops };
  } catch (e) {
    await keep({ error: e.message });
    throw e;
  }
}
// MathJax is 2 MB, so a tab only gets it once it's used for dictation.
async function loadTypesetter(tabId) {
  const target = { tabId };
  const [{ result: has }] = await chrome.scripting.executeScript({ target, func: () => {
    if (globalThis.MathJax) return true;
    globalThis.MathJax = { startup: { typeset: false }, options: { enableMenu: false }, svg: { fontCache: "none" },
      tex: { packages: { "[-]": ["autoload", "require"] } } }; // they'd load more from the network
  } });
  if (!has) await chrome.scripting.executeScript({ target, files: ["mathjax/tex-svg.js"] });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const handlers = {
    "history:save": () => HistoryDB.save(msg.session, msg.problem).then(() => KaSync.saved(msg.session, msg.problem)),
    "history:drawing": () => HistoryDB.saveDrawing(msg.drawing).then(() => KaSync.working(msg.drawing.problemId)),
    "history:events": () => HistoryDB.appendEvents(msg.batch).then(() => KaSync.working(msg.batch.problemId)),
    "history:delete": () => deleteSession(msg.id),
    "takes:clear": () => clearTakes(),
    "history:sessions": () => HistoryDB.sessions(),
    "history:latest": () => latestSession(msg.slug),
    "history:results": () => latestResults(),
    "history:open": () => openViewer(`?ids=${encodeURIComponent(msg.ids.join(","))}`),
    "tabs:others": () => otherTabs(sender.tab),
    "tabs:go": () => goToTab(msg.id),
    "dictate": () => dictate(msg, new URL(sender.tab.url).pathname),
    "dictate:transcribe": () => transcribe(msg.audio),
    "dictate:typesetter": () => loadTypesetter(sender.tab.id),
    "sync:run": () => KaSync.run({ all: msg.all }).then(() => ({ ok: true })),
    "sync:status": () => KaSync.status(),
    "sync:code": () => KaSync.code(),
    "sync:join": () => KaSync.join(msg.code),
    "sync:stop": () => KaSync.stop(),
    "sheet:read": () => readSheet(msg.force),
    "sheet:write": () => writeSheet(msg.cell),
  };
  const run = handlers[msg?.type];
  if (!run) return;
  Promise.resolve(run()).then(reply, (e) => reply({ error: e?.message ?? String(e) }));
  return true;
});

// Hot reload for an unpacked install: when a file of the extension changes on
// disk, reload the extension, then inject the content scripts again into the
// open Khan Academy tabs so they get the new code without a page reload.
// content.js tells the copies from before the reload to stop.
const WATCHED = () => {
  const m = chrome.runtime.getManifest();
  return ["manifest.json", m.background.service_worker, "history-db.js", "takes-db.js", "sheet.js", "viewer.html", "viewer.js", "feed.html", "feed-page.js", "sync.js", "sync.html", "sync-view.js",
    ...m.content_scripts.flatMap((c) => c.js)];
};

const readFile = (f) => fetch(chrome.runtime.getURL(f), { cache: "no-store" }).then((r) => r.text(), () => "");
const scriptsOf = (m) => [m.background.service_worker, ...m.content_scripts.flatMap((c) => c.js)];

// The files as they are on disk, or null while the extension couldn't load
// from them: the manifest is half written, or one of its scripts isn't there.
async function readFiles() {
  const files = await Promise.all(WATCHED().map(readFile));
  try {
    const scripts = await Promise.all(scriptsOf(JSON.parse(files[0])).map(readFile));
    return scripts.every(Boolean) ? [...files, ...scripts].join("\0") : null;
  } catch { return null; }
}

// Reload only once the files have stopped changing: a git pull writes them one
// by one, and an extension reloaded on half a manifest stays off.
async function watchFiles() {
  let before = await readFiles(), last = before;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    // An extension API call also keeps the service worker from going idle.
    await chrome.runtime.getPlatformInfo();
    const now = await readFiles();
    before ??= now;
    if (now && now !== before && now === last) return chrome.runtime.reload();
    last = now;
  }
}

chrome.management.getSelf().then((self) => self.installType === "development" && watchFiles());
// Start the service worker with the browser, so the watcher runs.
chrome.runtime.onStartup.addListener(() => {});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install" && reason !== "update") return;
  const groups = chrome.runtime.getManifest().content_scripts;
  await Promise.all((await chrome.tabs.query({ url: [...new Set(groups.flatMap((c) => c.matches))] })).map(async (tab) => {
    // A page loaded since the reload has the new copy already.
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => typeof kaLifetime !== "undefined" }).catch(() => []);
    const top = frames.find((f) => f.frameId === 0);
    if (!top || top.result) return;
    // In manifest order: recorder.js and progress.js use what content.js sets up.
    for (const { js, all_frames, world = "ISOLATED" } of groups) {
      // By document: a page loaded in the meantime has its own copy.
      const documentIds = (all_frames ? frames : [top]).map((f) => f.documentId);
      await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds }, world, files: js }).catch(() => {});
    }
  }));
});
