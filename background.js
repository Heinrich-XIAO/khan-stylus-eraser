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

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const handlers = {
    "history:save": () => HistoryDB.save(msg.session, msg.problem),
    "history:sessions": () => HistoryDB.sessions(),
    "history:latest": () => latestSession(msg.slug),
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
