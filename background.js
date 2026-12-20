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

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const handlers = {
    "history:save": () => HistoryDB.save(msg.session, msg.problem),
    "history:sessions": () => HistoryDB.sessions(),
    "history:open": () => openViewer(`?ids=${encodeURIComponent(msg.ids.join(","))}`),
  };
  const run = handlers[msg?.type];
  if (!run) return;
  Promise.resolve(run()).then(reply, (e) => reply({ error: String(e) }));
  return true;
});
