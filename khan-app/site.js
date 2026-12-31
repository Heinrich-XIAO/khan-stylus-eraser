// The app's own screen for Khan Academy's website (SiteActivity.java).
// Opened from the app's home page: straight on to the next problem, once the
// feed knows a course. Until then the learner picks one here.
(() => {
  let told = false, ready = true; // to be seen: SiteActivity.java covers the page until then
  if (location.hash === "#ka-open") {
    const known = Object.values(JSON.parse(localStorage.getItem("ka-stylus-eraser:courses") ?? "null") ?? {}).some((c) => c.on);
    ready = !known;
    history.replaceState(history.state, "", location.pathname + (known ? "#ka-feed" : ""));
  }
  // The app has a bar of its own, so a problem goes without the website's.
  const look = () => {
    document.documentElement.classList.toggle("ka-app-problem", /\/(e|quiz|test)\//.test(location.pathname));
    const feed = document.querySelector("[data-ka-feed]");
    ready ||= !!feed && !feed.hasAttribute("data-moving") && !!(document.querySelector("html.ka-feed-sheet") || (document.querySelector(".perseus-renderer") && document.querySelector("[data-ka-strip]")));
    if (ready && !told) { told = true; KaNative.ready(KA_TOKEN); }
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
  setTimeout(look);
  // The first page shows Khan Academy's cookie notice, once: the feed's button waits for it.
  document.head.append(Object.assign(document.createElement("style"), { textContent:
    'html.ka-app-problem #top-header-container { display: none !important; }' +
    'body:has(#onetrust-banner-sdk:not([style*="display: none"])) [data-ka-feed-launch][place="corner"] { display: none !important; }' }));
})();
