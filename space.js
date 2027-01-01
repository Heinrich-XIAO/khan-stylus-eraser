// "Add space" at the end of the open scratchpad: each press makes it half a
// screen longer and scrolls there, for work that needs more room than the
// question leaves. The scratchpad is as high as the question's box, so that's
// what grows; content.js keeps the drawing in its place. The next question
// starts without it, and while the scratchpad is closed the box is as it was.
(() => {
  if (window !== window.top) return;
  const BOX = ".exercise-chrome-content-for-mobile-zoom", PAD = '[data-testid="drawing-area"]';
  const HEIGHT = "--ka-stylus-space", FOOT = "--ka-stylus-space-foot", MARGIN_PX = 16, BUTTON_PX = 40;
  const html = document.documentElement;

  // On <html>, whose style recorder.js leaves out: the question history gets no empty room.
  const style = document.createElement("style");
  style.textContent = `html[style*="${FOOT}"] ${BOX} { box-sizing: border-box; position: relative; min-height: var(${HEIGHT}, 0px); padding-bottom: var(${FOOT}, 0px) !important; }
@media (max-width: 599px) { html:has([role="toolbar"] [role="radio"], [data-testid="popover-close-btn"]) [data-ka-space] { display: none !important; } }`; // Khan Academy's drawing controls and its word on the answer open there

  const host = document.createElement("div");
  host.setAttribute("data-ka-space", ""); // content.js: a tap on it goes through the scratchpad
  host.style.cssText = `position:absolute;left:50%;bottom:${MARGIN_PX}px;transform:translateX(-50%)`;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${KaUI.css}</style><button type="button" class="secondary">Add space</button>`;

  let height = parseFloat(html.style.getPropertyValue(HEIGHT)) || 0; // a copy from before a hot reload may have added some
  let question = document.querySelector(`${BOX} .perseus-renderer`);

  function scrollerOf(el) {
    while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    return el ?? document.scrollingElement;
  }

  host.addEventListener("click", () => {
    const box = host.parentElement, scroller = scrollerOf(box.parentElement), // the box has overflow: auto too
      step = Math.round(scroller.clientHeight / 2);
    height = Math.round(box.getBoundingClientRect().height) + step;
    html.style.setProperty(HEIGHT, `${height}px`);
    scroller.scrollBy({ top: step, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  });

  function place() {
    const box = document.querySelector(BOX), now = box?.querySelector(".perseus-renderer");
    if (now && now !== question) { question = now; height = 0; }
    if (!now || !document.querySelector(PAD)?.getClientRects().length) {
      host.remove();
      for (const name of [HEIGHT, FOOT]) html.style.removeProperty(name);
      return;
    }
    if (!style.isConnected) document.head.append(style);
    if (host.parentElement !== box) box.append(host);
    html.style.setProperty(FOOT, `${BUTTON_PX + 2 * MARGIN_PX}px`);
    if (height) html.style.setProperty(HEIGHT, `${height}px`); else html.style.removeProperty(HEIGHT);
  }

  let queued = false;
  const placeLater = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (!kaLifetime.aborted) place(); }); } };
  kaObserve(placeLater, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  placeLater();
  kaLifetime.addEventListener("abort", () => { host.remove(); style.remove(); });
})();
