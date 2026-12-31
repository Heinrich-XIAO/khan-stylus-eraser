// Starts a round of syncing (sync.js) while the page is looked at, and one with
// the question being worked on when it's left. On Khan Academy's pages and the
// extension's own.
(() => {
  if (window !== window.top) return;
  const signal = typeof kaLifetime === "undefined" ? undefined : kaLifetime;
  const run = (all) => { try { chrome.runtime.sendMessage({ type: "sync:run", all }).catch(() => {}); } catch { /* the extension was reloaded */ } };
  document.addEventListener("visibilitychange", () => run(document.hidden), { signal });
  const timer = setInterval(() => { if (!document.hidden) run(false); }, 30e3);
  signal?.addEventListener("abort", () => clearInterval(timer));
  setTimeout(run, 1000, false);
})();
