// Relays tablet button presses from the native helper to the active tab.
const HOST = "org.khanstylus.tablet_buttons";

async function onPress({ press }) {
  if (!press) return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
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
importScripts("history-db.js");

const openViewer = (query = "") => chrome.tabs.create({ url: chrome.runtime.getURL(`viewer.html${query}`) });

chrome.action.onClicked.addListener(() => openViewer());

// The exercise's session recorded in the last hour, with its problems, for a
// page reloaded mid-practice to carry on.
async function latestSession(slug) {
  const recent = (await HistoryDB.sessions()).filter((s) => s.slug === slug && Date.now() - s.updatedAt < 3600e3);
  const session = recent.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return session ? { session, problems: await HistoryDB.problems(session.id) } : null;
}

// Each exercise's last recorded practice of the past month, with its first
// tries, for the problem feed to know what's done and what isn't.
async function latestResults() {
  const latest = new Map();
  for (const s of (await HistoryDB.sessions()).sort((a, b) => a.startedAt - b.startedAt)) {
    if (Date.now() - s.startedAt < 30 * 864e5) latest.set(s.slug, s);
  }
  const results = [];
  for (const { id, slug, path, title, startedAt, updatedAt } of latest.values()) {
    const first = new Map(); // question index -> first try
    for (const p of (await HistoryDB.problems(id)).sort((a, b) => a.startedAt - b.startedAt)) {
      if (p.attempts.length && !first.has(p.index)) first.set(p.index, p.attempts[0].status);
    }
    results.push({ slug, path, title, startedAt, updatedAt, answered: first.size, right: [...first.values()].filter((s) => s === "correct").length });
  }
  return results;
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
    "focus:window-fullscreen": () => sender.tab && setWindowFullscreen(sender.tab.windowId, msg.on),
  };
  const run = handlers[msg?.type];
  if (!run) return;
  Promise.resolve(run()).then(reply, (e) => reply({ error: String(e) }));
  return true;
});

// Focus mode from the tablet key (content.js): a key press is no user gesture,
// so the page can't go fullscreen itself, but the window can. If the user
// leaves that fullscreen, the tabs are told so focus mode turns off.
const fullscreened = new Map(); // windowId -> { prev: state before, at }

async function setWindowFullscreen(windowId, on) {
  const win = await chrome.windows.get(windowId);
  if (on && win.state !== "fullscreen") {
    fullscreened.set(windowId, { prev: win.state, at: Date.now() });
    await chrome.windows.update(windowId, { state: "fullscreen" });
  } else if (!on && fullscreened.has(windowId)) {
    const { prev } = fullscreened.get(windowId);
    fullscreened.delete(windowId);
    if (win.state === "fullscreen") await chrome.windows.update(windowId, { state: prev });
  }
}

chrome.windows.onBoundsChanged.addListener(async ({ id }) => {
  // The window passes through other bounds on its way into fullscreen.
  if (!(Date.now() - fullscreened.get(id)?.at > 1500)) return;
  const win = await chrome.windows.get(id).catch(() => null);
  if (win?.state === "fullscreen") return;
  fullscreened.delete(id);
  for (const tab of await chrome.tabs.query({ windowId: id })) chrome.tabs.sendMessage(tab.id, { type: "focus:left-fullscreen" }).catch(() => {});
});
chrome.windows.onRemoved.addListener((id) => fullscreened.delete(id));

// Hot reload for an unpacked install: when a file of the extension changes on
// disk, reload the extension, then inject the content scripts again into the
// open Khan Academy tabs so they get the new code without a page reload.
// content.js tells the copies from before the reload to stop.
const WATCHED = () => {
  const m = chrome.runtime.getManifest();
  return ["manifest.json", m.background.service_worker, "history-db.js", "viewer.html", "viewer.js", "feed.html", "feed-page.js",
    ...m.content_scripts.flatMap((c) => c.js)];
};

async function watchFiles() {
  const read = () => Promise.all(WATCHED().map((f) =>
    fetch(chrome.runtime.getURL(f), { cache: "no-store" }).then((r) => r.text(), () => "")));
  const before = (await read()).join("\0");
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    // An extension API call also keeps the service worker from going idle.
    await chrome.runtime.getPlatformInfo();
    if ((await read()).join("\0") !== before) return chrome.runtime.reload();
  }
}

chrome.management.getSelf().then((self) => self.installType === "development" && watchFiles());
// Start the service worker with the browser, so the watcher runs.
chrome.runtime.onStartup.addListener(() => {});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install" && reason !== "update") return;
  const groups = chrome.runtime.getManifest().content_scripts;
  for (const tab of await chrome.tabs.query({ url: [...new Set(groups.flatMap((c) => c.matches))] })) {
    // In manifest order: recorder.js and progress.js use what content.js sets up.
    for (const { js, all_frames } of groups) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: !!all_frames }, files: js }).catch(() => {});
    }
  }
});
