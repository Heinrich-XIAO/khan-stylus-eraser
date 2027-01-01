// Chrome's extension API, as far as the extension uses it, inside the Khan Academy
// app. There the background script and the page's scripts run in one page, each with
// its own `chrome`: a message goes from one to the other. KaNative is KaPatch.java,
// and KA_TOKEN shows it that a call comes from here and not from a frame in the page.
const waiting = new Map(); // id -> [resolve, reject]
let lastId = Math.floor(Math.random() * 2 ** 30); // an answer can come after the page has changed
const native = (call) => new Promise((resolve, reject) => {
  const id = ++lastId;
  waiting.set(id, [resolve, reject]);
  call(id);
});
window.kaNativeReply = (id, error, text) => {
  const [resolve, reject] = waiting.get(id) ?? [];
  waiting.delete(id);
  if (error) reject?.(new Error(error)); else resolve?.(text);
};
// Android's web view may be older than these.
Uint8Array.prototype.toBase64 ??= function () {
  let s = "";
  for (let i = 0; i < this.length; i += 0x8000) s += String.fromCharCode(...this.subarray(i, i + 0x8000));
  return btoa(s);
};
Uint8Array.fromBase64 ??= (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const EXTENSION = "https://www.khanacademy.org/ka-stylus/"; // SiteActivity.java answers these addresses

const event = () => {
  const heard = [];
  return { heard, addListener: (f) => heard.push(f), removeListener: (f) => heard.splice(heard.indexOf(f) >>> 0, 1) };
};
const messages = { background: event(), page: event() };
// As Chrome does: a copy of the message, and the first answer.
const send = (to, msg) => new Promise((resolve, reject) => {
  const sender = { tab: { id: 1, url: location.href, incognito: false } };
  const copy = JSON.parse(JSON.stringify(msg));
  const later = messages[to].heard.map((f) => f(copy, sender, (said) => resolve(said === undefined ? undefined : JSON.parse(JSON.stringify(said)))));
  if (!later.includes(true)) reject(new Error("Could not establish connection. Receiving end does not exist."));
});

// chrome.storage.local, in the page's own storage: each value is JSON under
// PREFIX. All of the app's Khan Academy pages share it.
const storage = (() => {
  const PREFIX = "ka-stylus-eraser:", onChanged = event();
  const parse = (text) => (text === null ? undefined : JSON.parse(text));
  const read = (k) => parse(localStorage.getItem(PREFIX + k));
  const all = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
  const changed = (changes) => { if (Object.keys(changes).length) setTimeout(() => { for (const f of onChanged.heard) f(changes, "local"); }); };
  function write(items) {
    const changes = {};
    for (const [k, text] of items) {
      const was = localStorage.getItem(PREFIX + k);
      if (text === was) continue;
      if (text === null) localStorage.removeItem(PREFIX + k); else localStorage.setItem(PREFIX + k, text);
      changes[k] = { ...(was !== null && { oldValue: parse(was) }), ...(text !== null && { newValue: parse(text) }) };
    }
    changed(changes);
  }
  addEventListener("storage", (e) => { // from another page of the app
    if (e.storageArea === localStorage && e.key?.startsWith(PREFIX)) changed({ [e.key.slice(PREFIX.length)]: { oldValue: parse(e.oldValue), newValue: parse(e.newValue) } });
  });
  const local = {
    async get(keys) {
      const defaults = keys && typeof keys === "object" && !Array.isArray(keys) ? keys : {};
      const names = keys == null ? all() : typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      return Object.fromEntries(names.map((k) => [k, read(k) ?? (localStorage.getItem(PREFIX + k) === null ? defaults[k] : null)]).filter(([, v]) => v !== undefined));
    },
    async set(items) { write(Object.entries(items).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)])); },
    async remove(keys) { write([keys].flat().map((k) => [k, null])); },
  };
  return { local, onChanged };
})();

// The background script's requests: Java sends them, as a page may not.
async function backgroundFetch(url, { method = "GET", body } = {}) {
  const sent = body === undefined ? null : new Response(body);
  const type = sent?.headers.get("content-type") ?? "", bytes = sent ? new Uint8Array(await sent.arrayBuffer()).toBase64() : "";
  const got = JSON.parse(await native((id) => KaNative.http(KA_TOKEN, id, method, String(url), type, bytes)));
  const google = /^https:\/\/(docs|script)\.google\.com\//.exec(url);
  // Google signs nobody in inside an app, so only what's open to the link's holder can be reached.
  if (google && (got.status !== 200 || /text\/html/.test(got.type))) {
    throw new Error(google[1] === "docs" ? "The app can’t open this sheet. In Google Sheets, share it so that anyone with the link can view it."
      : "The app can’t write to the sheet. Set up saving again, with access for anyone.");
  }
  return new Response(got.text, { status: got.status, headers: { "content-type": got.type } });
}

// Whether a computer is connected (sync.js): if not, the app asks for one on its home page.
const tellApp = async () => KaNative.synced(KA_TOKEN, (await storage.local.get("sync")).sync?.others > 0);
storage.onChanged.addListener((changes) => { if (changes.sync) tellApp(); });
tellApp();

const KaVault = { get: async () => KaNative.secret(KA_TOKEN), set: async (secret) => KaNative.keepSecret(KA_TOKEN, secret) };

const inert = new Proxy(function () {}, { get: (_, key) => (key === "then" ? undefined : inert), apply: () => inert });
const both = (own, other) => ({
  storage,
  runtime: {
    onMessage: messages[own], sendMessage: (msg) => send(other, msg), getURL: (path) => new URL(path, EXTENSION).href,
    onStartup: inert, onInstalled: inert, getManifest: inert,
    connectNative: inert, // a tablet's keys
  },
});
const pageChrome = both("page", "background");
const backgroundChrome = {
  ...both("background", "page"),
  action: inert, windows: inert,
  management: { getSelf: async () => ({ installType: "normal" }) }, // no hot reload
  alarms: { create: async () => {}, clear: async () => {}, onAlarm: event() },
  tabs: {
    query: async () => [{ id: 1, url: location.href, incognito: false, active: true, lastAccessed: Date.now() }],
    sendMessage: (_, msg) => send("page", msg),
    // Only the question history is ever opened: viewer.html?ids=one,another.
    create: async ({ url }) => {
      const ids = new URL(url).searchParams.get("ids");
      KaNative.open(KA_TOKEN, `${EXTENSION}screens.html?at=${ids ? `session:${encodeURIComponent(ids)}` : "history"}`);
    },
  },
  scripting: {
    async executeScript({ func, files }) {
      if (func && !globalThis.MathJax?.tex2svg) globalThis.MathJax = undefined; // Khan Academy's own is another
      for (const file of files ?? []) await native((id) => KaNative.script(KA_TOKEN, id, file));
      return [{ result: func?.() }];
    },
  },
};
