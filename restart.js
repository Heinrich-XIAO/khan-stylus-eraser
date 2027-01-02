// "Start over" in Khan Academy's "Don't give up yet!", which its Start over
// button opens while the set can still reach Proficient, and which has only
// "Keep going". Its dialog for a set that can't has both, and this is the
// button from there (measured). Khan Academy itself starts the set over, as
// that button would (pad.js). When it can't, there's no button.
(() => {
  if (window !== window.top) return;
  const KEEP_GOING = '[data-testid="block-restart-modal"] button:not([aria-label])'; // the one with a label is the ×
  const OPENER = '[data-testid="start-over-button"]', RESTART = "ka-stylus-eraser:restart";

  const host = document.createElement("div");
  host.setAttribute("data-ka-restart", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${KaUI.css}
    :host { flex: none; margin-right: 16px; }
    button.tertiary { padding: 0; }
    button.tertiary:focus-visible { outline-offset: 2px; }
    button.tertiary:active { text-decoration-thickness: 1px; }
  </style><button type="button" class="tertiary"></button>`;
  const button = root.querySelector("button");

  // "can": whether Khan Academy's restart is there. "go": restart.
  const restart = (what) => !document.dispatchEvent(new CustomEvent(RESTART, { cancelable: true, detail: what }));
  button.addEventListener("click", () => { button.disabled = restart("go"); });

  let dialog = null; // its Keep going button, seen before
  function place() {
    const keepGoing = document.querySelector(KEEP_GOING);
    if (keepGoing === dialog) return;
    dialog = keepGoing;
    if (!keepGoing || !restart("can")) return host.remove();
    button.disabled = false;
    button.textContent = document.querySelector(OPENER)?.getAttribute("aria-label") || "Start over"; // in the site's language
    keepGoing.before(host);
  }
  kaObserve(place, { childList: true, subtree: true });
  place();
  kaLifetime.addEventListener("abort", () => host.remove());
})();
