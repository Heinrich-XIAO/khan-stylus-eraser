// What feed.js needs besides shim.js, on the app's problem feed screen.
const kaPomodoroPage = null;
// chrome.storage.local, kept with the page. Each value is JSON under PREFIX.
chrome.storage = (() => {
  const PREFIX = "ka-stylus-eraser:";
  const read = (k) => JSON.parse(localStorage.getItem(PREFIX + k) ?? "null") ?? undefined;
  const listeners = [];
  const changed = (changes) => { for (const f of listeners) f(changes, "local"); };
  const local = {
    async get(keys) { return Object.fromEntries([keys].flat().map((k) => [k, read(k)]).filter(([, v]) => v !== undefined)); },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        const oldValue = read(k);
        localStorage.setItem(PREFIX + k, JSON.stringify(v ?? null));
        changes[k] = { oldValue, newValue: read(k) };
      }
      setTimeout(() => changed(changes));
    },
    async remove(keys) { for (const k of [keys].flat()) localStorage.removeItem(PREFIX + k); },
  };
  return { local, onChanged: { addListener: (f) => listeners.push(f) } };
})();
// Opened from the app's home page: straight on to the next problem, once the
// feed knows a course. Until then the learner picks one here.
let ready = true; // to be seen: FeedActivity.java covers the page until then
if (location.hash === "#ka-open") {
  const known = Object.values(JSON.parse(localStorage.getItem("ka-stylus-eraser:courses") ?? "null") ?? {}).some((c) => c.on);
  ready = !known;
  history.replaceState(history.state, "", location.pathname + (known ? "#ka-feed" : ""));
}
// The app has a bar of its own, so a problem goes without the website's.
const look = () => {
  document.documentElement.classList.toggle("ka-app-problem", /\/(e|quiz)\//.test(location.pathname));
  const feed = document.querySelector("[data-ka-feed]");
  ready ||= !!feed && !feed.hasAttribute("data-moving") && !!(document.querySelector("html.ka-feed-sheet") || (document.querySelector(".perseus-renderer") && document.querySelector("[data-ka-strip]")));
  if (ready) KaNative.ready();
};
setTimeout(() => { look(); kaObserve(look); }); // kaObserve is content.js's, further down
// The first page shows Khan Academy's cookie notice, once: the feed's button waits for it.
document.head.append(Object.assign(document.createElement("style"), { textContent:
  'html.ka-app-problem #top-header-container { display: none !important; }' +
  'body:has(#onetrust-banner-sdk:not([style*="display: none"])) [data-ka-feed-launch][place="corner"] { display: none !important; }' }));
