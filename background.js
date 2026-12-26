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
importScripts("history-db.js", "sheet.js");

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

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const handlers = {
    "history:save": () => HistoryDB.save(msg.session, msg.problem),
    "history:drawing": () => HistoryDB.saveDrawing(msg.drawing),
    "history:events": () => HistoryDB.appendEvents(msg.batch),
    "history:sessions": () => HistoryDB.sessions(),
    "history:latest": () => latestSession(msg.slug),
    "history:results": () => latestResults(),
    "history:open": () => openViewer(`?ids=${encodeURIComponent(msg.ids.join(","))}`),
    "sheet:read": () => readSheet(msg.force),
    "sheet:write": () => writeSheet(msg.cell),
    "focus:is-window-fullscreen": async () => !!sender.tab && (await madeFullscreen()).has(sender.tab.windowId),
    "focus:window-fullscreen": () => sender.tab && setWindowFullscreen(sender.tab.windowId, msg.on),
  };
  const run = handlers[msg?.type];
  if (!run) return;
  Promise.resolve(run()).then(reply, (e) => reply({ error: e?.message ?? String(e) }));
  return true;
});

// Focus mode from the tablet key (content.js): a key press is no user gesture,
// so the page can't go fullscreen itself, but the window can. If the user
// leaves that fullscreen, the tabs are told so focus mode turns off. Stored, so
// a hot reload doesn't forget it.
let fullscreened; // Promise of Map: windowId -> { prev: state before, at }
const madeFullscreen = () => fullscreened ??= chrome.storage.local.get("fullscreened").then((s) => new Map(s.fullscreened));
const keepFullscreened = (made) => chrome.storage.local.set({ fullscreened: [...made] });

// One at a time: on and off right after each other would both see the window as
// it was before the first, and leave it fullscreen with nothing to take it back.
let fullscreenTurn = Promise.resolve();
const setWindowFullscreen = (windowId, on) =>
  fullscreenTurn = fullscreenTurn.then(() => changeWindowFullscreen(windowId, on)).catch((e) => console.warn("fullscreen:", e));
async function changeWindowFullscreen(windowId, on) {
  const win = await chrome.windows.get(windowId), made = await madeFullscreen();
  if (on && win.state !== "fullscreen") {
    made.set(windowId, { prev: win.state, at: Date.now() });
    keepFullscreened(made);
    await chrome.windows.update(windowId, { state: "fullscreen" });
  } else if (!on && made.has(windowId)) {
    const { prev } = made.get(windowId);
    made.delete(windowId);
    keepFullscreened(made);
    if (win.state === "fullscreen") await chrome.windows.update(windowId, { state: prev });
  }
}

chrome.windows.onBoundsChanged.addListener(async ({ id }) => {
  // The window passes through other bounds on its way into fullscreen.
  const made = await madeFullscreen();
  if (!(Date.now() - made.get(id)?.at > 1500)) return;
  const win = await chrome.windows.get(id).catch(() => null);
  if (win?.state === "fullscreen") return;
  made.delete(id);
  keepFullscreened(made);
  for (const tab of await chrome.tabs.query({ windowId: id })) chrome.tabs.sendMessage(tab.id, { type: "focus:left-fullscreen" }).catch(() => {});
});
chrome.windows.onRemoved.addListener(async (id) => { const made = await madeFullscreen(); if (made.delete(id)) keepFullscreened(made); });

// Hot reload for an unpacked install: when a file of the extension changes on
// disk, reload the extension, then inject the content scripts again into the
// open Khan Academy tabs so they get the new code without a page reload.
// content.js tells the copies from before the reload to stop.
const WATCHED = () => {
  const m = chrome.runtime.getManifest();
  return ["manifest.json", m.background.service_worker, "history-db.js", "sheet.js", "viewer.html", "viewer.js", "feed.html", "feed-page.js",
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
// Start the service worker with the browser, so the watcher runs. The windows
// from before are gone.
chrome.runtime.onStartup.addListener(async () => { (await madeFullscreen()).clear(); chrome.storage.local.remove("fullscreened"); });

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install" && reason !== "update") return;
  const groups = chrome.runtime.getManifest().content_scripts;
  await Promise.all((await chrome.tabs.query({ url: [...new Set(groups.flatMap((c) => c.matches))] })).map(async (tab) => {
    // A page loaded since the reload has the new copy already.
    const [has] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => typeof kaLifetime !== "undefined" }).catch(() => []);
    if (!has || has.result) return;
    // In manifest order: recorder.js and progress.js use what content.js sets up.
    for (const { js, all_frames, world = "ISOLATED" } of groups) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: !!all_frames }, world, files: js }).catch(() => {});
    }
  }));
});
