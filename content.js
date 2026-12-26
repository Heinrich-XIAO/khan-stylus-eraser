// Hot reload (background.js) injects these scripts again into the open tab.
// The copies from before keep running, cut off from the extension: each new
// copy tells them to stop. Every script passes kaLifetime as the signal of its
// listeners and stops its observers and timers when it aborts.
const kaLifetime = (() => {
  const RELOADED = "ka-stylus-eraser:reloaded";
  document.dispatchEvent(new Event(RELOADED));
  const life = new AbortController();
  document.addEventListener(RELOADED, () => life.abort(), { once: true });
  return life.signal;
})();

// Watch the whole document for changes while this copy of the scripts runs.
// Changes to the scratchpad's strokes, many per frame while drawing, are left
// out.
function kaObserve(callback, options = { childList: true, subtree: true }) {
  const observer = new MutationObserver((records) => {
    const el = (node) => (node instanceof Element ? node : node.parentElement);
    if (records.some((r) => !el(r.target)?.closest("#drawing-area-shapes-group"))) callback(records);
  });
  observer.observe(document, options);
  kaLifetime.addEventListener("abort", () => observer.disconnect());
}

// When the page is busy the browser merges the pen's samples into one
// pointermove per frame, and the scratchpad, which draws a point per event,
// skips the rest. Dispatch the merged samples first, in order, as their own
// pointermove + mousemove pairs. The other handlers take these as real input.
const kaSamples = new WeakMap(); // event -> when the pen was there: a dispatched event gets the time of dispatch
(() => {
  function clone(sample, Type, type) {
    const init = {};
    for (const k in sample) if (typeof sample[k] !== "function") init[k] = sample[k];
    const c = new Type(type, { ...init, bubbles: true, cancelable: true, composed: true });
    kaSamples.set(c, sample.timeStamp);
    return c;
  }

  window.addEventListener("pointermove", (e) => {
    if (!e.isTrusted || e.pointerType === "mouse" || !e.buttons || !e.getCoalescedEvents) return;
    const samples = e.getCoalescedEvents();
    for (const s of samples.slice(0, -1)) {
      e.target.dispatchEvent(clone(s, PointerEvent, "pointermove"));
      e.target.dispatchEvent(clone(s, MouseEvent, "mousemove"));
    }
  }, { capture: true, signal: kaLifetime });
})();

// Right click / barrel button / eraser end of a stylus on the Khan Academy
// scratchpad: switch to the eraser tool, replay the stroke as a normal left
// button stroke, then switch back to the previous tool when the pen lifts.
(() => {
  const RIGHT = 2, ERASER_END = 5;
  const BUTTONS_RIGHT = 2, BUTTONS_ERASER_END = 32;
  const debug = () => localStorage.getItem("kaStylusEraserDebug") === "1";
  const log = (...a) => debug() && console.log("[ka-stylus-eraser]", ...a);

  const synthetic = new WeakSet();
  let session = null; // { pointerId, prevTool, ready, queue }
  let lastEnd = 0;

  const label = (el) =>
    [el.getAttribute("aria-label"), el.getAttribute("title"),
     el.getAttribute("data-testid"), el.textContent].join(" ");
  const visible = (el) => el.getClientRects().length > 0;
  const toolEls = () =>
    [...document.querySelectorAll('button, [role="button"], [role="radio"], [role="tab"]')].filter(visible);

  // By its name, or on the site in another language by its place: the last of
  // the scratchpad's tools (pen, text, eraser).
  const TOOLS = '[role="toolbar"] [role="radio"], [data-testid="drawing-area"] [role="radio"]';
  const findEraser = () => toolEls().find((el) => /eras/i.test(label(el)) && !/clear|all/i.test(label(el))) ??
    toolEls().filter((el) => el.matches(TOOLS) && !el.closest(".perseus-renderer")).at(-1);

  const isActive = (el) =>
    ["aria-pressed", "aria-checked", "aria-selected"].some((a) => el.getAttribute(a) === "true") ||
    /\b(active|selected|isSelected|pressed)\b/i.test(el.className?.baseVal ?? el.className ?? "");

  const toolbarOf = (eraser) =>
    eraser.closest('[role="toolbar"], [role="radiogroup"], [role="tablist"]') ||
    eraser.parentElement?.parentElement?.parentElement || document;

  function currentTool(eraser) {
    const tools = [...toolbarOf(eraser).querySelectorAll('button, [role="button"], [role="radio"], [role="tab"]')];
    return tools.find((el) => el !== eraser && isActive(el)) ||
      tools.find((el) => /\b(pen|pencil|draw|marker)\b/i.test(label(el)));
  }

  const isEraseDown = (e) =>
    e.button === RIGHT || e.button === ERASER_END ||
    (e.buttons & (BUTTONS_RIGHT | BUTTONS_ERASER_END)) !== 0;

  const onDrawingSurface = (el) => el instanceof Element && !!el.closest("canvas, svg");

  // Clone an event as a plain left-button event.
  function asLeftButton(e) {
    const down = e.type.endsWith("down"), up = e.type.endsWith("up") || e.type.endsWith("cancel");
    const init = {
      bubbles: e.bubbles, cancelable: e.cancelable, composed: e.composed, view: e.view,
      screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY,
      movementX: e.movementX, movementY: e.movementY, relatedTarget: e.relatedTarget,
      ctrlKey: false, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
      button: down || up ? 0 : -1, buttons: up ? 0 : 1, detail: e.detail,
    };
    if (e instanceof PointerEvent) {
      Object.assign(init, {
        pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
        width: e.width, height: e.height, tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist,
        tangentialPressure: e.tangentialPressure,
        pressure: up ? 0 : e.pressure > 0 ? e.pressure : 0.5,
      });
    } else if (init.button === -1) {
      init.button = 0;
    }
    const clone = new (e instanceof PointerEvent ? PointerEvent : MouseEvent)(e.type, init);
    synthetic.add(clone);
    return clone;
  }

  const replay = (e) => e.target.dispatchEvent(asLeftButton(e));
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  function forward(e) {
    swallow(e);
    if (session.ready) replay(e); else session.queue.push(e);
  }

  function start(e) {
    const eraser = findEraser();
    if (!eraser) return log("no eraser button found");
    swallow(e);
    const alreadyErasing = isActive(eraser);
    session = { pointerId: e.pointerId, prevTool: alreadyErasing ? null : currentTool(eraser), ready: false, queue: [e], ended: false };
    log("start", { alreadyErasing, prevTool: session.prevTool });
    const s = session;
    if (!alreadyErasing) eraser.click();
    // Let the app re-render with the eraser selected before replaying the stroke.
    (alreadyErasing ? Promise.resolve() : nextFrame()).then(() => {
      s.ready = true;
      s.queue.splice(0).forEach(replay);
      if (s.ended) finish(s);
    });
  }

  function finish(s) {
    lastEnd = performance.now();
    if (session === s) session = null;
    if (s.prevTool) setTimeout(() => s.prevTool.click(), 0);
    log("end, restored", s.prevTool);
  }

  function onPointer(e) {
    if (synthetic.has(e)) return;
    if (e.type === "pointerdown") {
      if (!session && isEraseDown(e) && onDrawingSurface(e.target)) start(e);
      return;
    }
    if (!session || e.pointerId !== session.pointerId) return;
    forward(e);
    if (e.type === "pointerup" || e.type === "pointercancel") {
      session.ended = true;
      if (session.ready) finish(session);
    }
  }

  // Compatibility mouse events that follow the pointer events.
  function onMouse(e) {
    if (synthetic.has(e)) return;
    const recent = performance.now() - lastEnd < 400;
    if (session) forward(e);
    else if (recent && e.type === "mouseup") { swallow(e); replay(e); }
  }

  function onMenu(e) {
    if (session || performance.now() - lastEnd < 400 ||
        (e.type === "contextmenu" && onDrawingSurface(e.target) && findEraser())) swallow(e);
  }

  const opts = { capture: true, passive: false, signal: kaLifetime };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
  for (const t of ["mousedown", "mousemove", "mouseup"]) window.addEventListener(t, onMouse, opts);
  for (const t of ["contextmenu", "auxclick"]) window.addEventListener(t, onMenu, opts);
})();

// Starting a pen stroke on the exercise while the scratchpad is closed opens
// it, then replays the stroke onto the scratchpad so the first line isn't lost.
// In focus mode a mouse or touch press on the exercise, outside an input or
// button, does the same; but a finger on a question taller than the screen
// scrolls it.
(() => {
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-stylus-eraser]", ...a);
  const INTERACTIVE = 'a, button, input, textarea, select, label, [contenteditable=""], [contenteditable="true"], ' +
    '[role="button"], [role="radio"], [role="checkbox"], [role="textbox"], [role="link"], [role="menuitem"], ' +
    '[role="option"], [role="slider"], [role="tab"], .mq-editable-field, ' +
    // A multiple-choice option selects on a click anywhere in its row, text included.
    '[data-widget="radio"] li, ' +
    // A number line puts its dot wherever it is pressed.
    '.perseus-widget-interactive-number-line .graphie, ' +
    // The problem feed's bar and buttons (feed.js).
    '[data-ka-feed]';

  // Graph points, number lines, bars and sorting cards are bare elements with
  // no role: their cursor tells that they can be dragged or clicked, or that a
  // press adds a point (crosshair).
  const draggable = (el) => /grab|move|pointer|resize|crosshair/.test(getComputedStyle(el).cursor);

  const synthetic = new WeakSet();
  let stroke = null; // { pointerId, target, ready, queue }

  const label = (el) =>
    [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid"), el.textContent].join(" ");
  const buttons = () =>
    [...document.querySelectorAll('button, [role="button"], [role="radio"], [role="tab"]')].filter((el) => el.getClientRects().length > 0);
  const pad = () => document.querySelector('[data-testid="drawing-area"]');
  const scratchpadOpen = () => !!pad()?.getClientRects().length;
  const exerciseEl = () => pad()?.closest(".bibliotron-exercise") ?? pad()?.parentElement;
  // Khan Academy's toggle is the "Draw on exercise" button.
  const findOpenScratchpad = () =>
    buttons().find((el) => el.matches('[data-testid="toggle-drawing-area"]') || /draw on exercise|scratch ?pad/i.test(label(el)));

  function clone(e, Type, type) {
    const init = {};
    for (const k in e) if (typeof e[k] !== "function") init[k] = e[k];
    const c = new Type(type, { ...init, bubbles: true, cancelable: true, composed: true });
    synthetic.add(c);
    return c;
  }

  // Cancelling the real pointerdown also cancels the compatibility mouse
  // events, so send those too for listeners that only handle mouse input.
  function replay(e) {
    if (e.type === "pointerdown") stroke.target = document.elementFromPoint(e.clientX, e.clientY) || document.body;
    stroke.target.dispatchEvent(clone(e, PointerEvent, e.type));
    const mouse = { pointerdown: "mousedown", pointermove: "mousemove", pointerup: "mouseup" }[e.type];
    if (mouse) stroke.target.dispatchEvent(clone(e, MouseEvent, mouse));
  }

  async function waitForScratchpad() {
    for (let i = 0; i < 60 && !scratchpadOpen(); i++) await new Promise(requestAnimationFrame);
    // One more pair of frames so the drawing surface has its final layout.
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  }

  // Open the scratchpad and replay onto it the stroke these events began.
  function openWith(toggle, events) {
    const s = stroke = { pointerId: events[0].pointerId, target: null, ready: false, queue: events, ended: false };
    log("opening scratchpad", toggle);
    toggle.click();
    waitForScratchpad().then(() => {
      s.ready = true;
      s.queue.splice(0).forEach(replay);
      if (s.ended && stroke === s) stroke = null;
    });
  }

  // A picture (under a button that zooms it) and an answer choice take a tap;
  // a line drawn across them with the pen is a line. Which one it is shows
  // once the pen has moved, so the page has had the press by then: what
  // follows of it, the click above all, is kept from the page.
  const LINE_PX = 8;
  const tappable = (el) => {
    const button = el.closest(".perseus-renderer button");
    return !!el.closest('[data-widget="radio"] li') || (!!button && getComputedStyle(button).cursor === "zoom-in");
  };
  let press = null;   // the events of a press on one of them, so far
  let crossed = null; // { endedAt } the stroke it turned out to be
  function onPress(e) {
    if (e.type === "pointerdown") {
      crossed = null;
      press = e.pointerType === "pen" && e.button === 0 && !stroke && e.target instanceof Element &&
        exerciseEl()?.contains(e.target) && !scratchpadOpen() && tappable(e.target) ? [e] : null;
    } else if (press && e.pointerId === press[0].pointerId) {
      if (e.type !== "pointermove") { press = null; return; }
      press.push(e);
      if (Math.hypot(e.clientX - press[0].clientX, e.clientY - press[0].clientY) <= LINE_PX) return;
      const events = press, toggle = findOpenScratchpad();
      press = null;
      if (!toggle) return;
      e.preventDefault(); e.stopImmediatePropagation();
      crossed = { endedAt: Infinity };
      getSelection()?.removeAllRanges();
      openWith(toggle, events);
    }
  }
  function onPressMouse(e) {
    if (!(e.isTrusted || kaSamples.has(e))) return; // the pen's own only, not our click on the toggle
    const selecting = e.type === "selectstart" || e.type === "dragstart";
    if (selecting ? !press && !crossed : !crossed) return;
    if (crossed && performance.now() - crossed.endedAt > 300) { crossed = null; return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.type === "click") crossed = null;
  }

  function onPointer(e) {
    if (synthetic.has(e)) return;
    const had = stroke;
    onPress(e);
    if (stroke !== had) return;
    if (e.type === "pointerdown") {
      if (e.pointerType !== "pen" && !(e.isTrusted && document.documentElement.classList.contains("ka-stylus-focus"))) return;
      if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest(INTERACTIVE)) return;
      // Not its scrollbar, nor the space around a dialog over it.
      const exercise = exerciseEl(), scroller = exercise?.parentElement;
      if (exercise && !exercise.contains(e.target)) return;
      if (e.pointerType === "touch" && scroller && scroller.scrollHeight > scroller.clientHeight + 1) return;
      const onPad = !!e.target.closest('[data-testid="drawing-area"]');
      if (!onPad && draggable(e.target)) return;
      if (stroke) {
        // The next stroke, with the scratchpad still opening: it follows the first.
        if (!stroke.ended) return;
        e.preventDefault(); e.stopImmediatePropagation();
        stroke.pointerId = e.pointerId;
        stroke.ended = false;
        stroke.queue.push(e);
        return;
      }
      if (scratchpadOpen()) return;
      const toggle = findOpenScratchpad();
      if (!toggle) return;
      e.preventDefault(); e.stopImmediatePropagation();
      openWith(toggle, [e]);
      return;
    }
    if (!stroke || stroke.ended || e.pointerId !== stroke.pointerId) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (stroke.ready) replay(e); else stroke.queue.push(e);
    if (e.type === "pointerup" || e.type === "pointercancel") {
      if (crossed) crossed.endedAt = performance.now();
      stroke.ended = true;
      if (stroke.ready) stroke = null;
    }
  }

  const opts = { capture: true, passive: false, signal: kaLifetime };
  for (const t of ["mousemove", "mouseup", "click", "selectstart", "dragstart"]) window.addEventListener(t, onPressMouse, opts);
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
})();

// Tablet express keys (relayed by background.js): the bottom one presses the
// exercise's confirm button (Check, Next question, Try again, ...) or, between
// two sets of the problem feed, the feed's; the top one opens or closes the
// scratchpad. Enter does the same as the bottom one. Top frame only: a press
// reaches every frame, and must not press a button in an embedded one as well.
(() => {
  if (window !== window.top || !chrome.runtime?.onMessage) return;
  const TEST_IDS = /check-answer|next-question|try-again|show-summary|submit/i;
  const LABELS = /^(check|check answer|next question|next|try again|show summary|submit|continue|let['’]s go|start|done|confirm|got it)$/i;

  // Khan Academy's dialogs, such as "Don't give up yet!", lie over the exercise
  // with a backdrop: what's behind isn't meant to be pressed.
  const DIALOG = '[role="dialog"], [aria-modal="true"]';
  function behindDialog(el) {
    const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!top || el.contains(top) || top.contains(el)) return false;
    const dialog = top.closest(DIALOG) ?? [...top.querySelectorAll(DIALOG)].find((d) => d.getClientRects().length);
    // The result of a Check is one too, by its own button.
    const own = document.getElementById(el.getAttribute("aria-controls"));
    return !!dialog && !dialog.contains(el) && !own?.contains(dialog);
  }
  const usable = (el) => el.getClientRects().length > 0 && !el.disabled && el.getAttribute("aria-disabled") !== "true" && !behindDialog(el);

  const findFeedConfirm = () => document.querySelector("[data-ka-feed]")?.shadowRoot.querySelector(".sheet:not([hidden]) [data-primary]");
  function findExerciseConfirm() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(usable);
    return buttons.findLast((el) => TEST_IDS.test(el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "")) ||
      buttons.findLast((el) => LABELS.test(el.textContent.trim()));
  }
  // While the feed goes to the next set, the page still shows the old one's buttons.
  const feedMoving = () => !!document.querySelector("[data-ka-feed][data-moving]");
  const findConfirm = () => feedMoving() ? null : findFeedConfirm() ?? findExerciseConfirm();

  const label = (el) =>
    [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid"), el.textContent].join(" ");

  // The "Draw on exercise" toggle.
  const findScratchpadToggle = () =>
    [...document.querySelectorAll('button, [role="button"]')].filter(usable).find((el) =>
      el.matches('[data-testid="toggle-drawing-area"]') || /draw on exercise|scratch ?pad/i.test(label(el)));

  const actions = { bottom: findConfirm, top: findScratchpadToggle };

  chrome.runtime.onMessage.addListener((msg) => {
    const find = actions[msg.tabletButton];
    if (!find) return;
    const button = find();
    if (localStorage.getItem("kaStylusEraserDebug") === "1") console.log("[ka-stylus-eraser]", msg.tabletButton, button);
    button?.click();
  });

  // Enter keeps its own job where it has one: new lines in text boxes (a math
  // field is also a textarea, but has no lines), the scratchpad's text boxes,
  // open menus, dialogs, a button reached with the keyboard (a hint, Skip; one
  // that was clicked keeps the focus too, but isn't what Enter is meant for),
  // and anything focused outside the exercise, such as the search box.
  const OWN_ENTER = 'textarea, [contenteditable]:not([contenteditable="false"]), select, [aria-expanded="true"], [role="listbox"], [role="menu"], [role="dialog"], [class*="drawing-area_textBox"]';
  const BUTTON = 'button, a[href], [role="button"]';
  function enterConfirms(el, button) {
    if (!el || el === document.body || el === document.documentElement || el === button) return true;
    // The result of a Check pops up from the button and takes the focus.
    const popover = document.getElementById(findExerciseConfirm()?.getAttribute("aria-controls"));
    if (popover?.contains(el)) return true;
    if (!el.closest("#content-library-content-panel")) return false;
    if (el.matches(BUTTON) && el.matches(":focus-visible") && !el.closest(".perseus-renderer")) return false;
    return !!el.closest(".mq-editable-field") || !el.closest(OWN_ENTER);
  }

  let typed = 0; // an Enter waiting for the math field's value
  window.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.key !== "Enter" || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    const button = findConfirm();
    if (!button || !enterConfirms(document.activeElement, button)) return;
    // Or Enter would also press the focused answer choice.
    e.preventDefault(); e.stopPropagation();
    // Holding Enter must not run on from Check into Next question.
    if (e.repeat || typed) return;
    if (!document.activeElement?.closest(".mq-editable-field")) return button.click();
    // A math field tells the page its value 100 ms after the last change.
    typed = setTimeout(() => { typed = 0; if (!kaLifetime.aborted) findConfirm()?.click(); }, 150);
  }, { capture: true, signal: kaLifetime });
})();

// Hide Khan Academy's recurring "In 2027 we're updating our practice
// experience..." announcement banner.
(() => {
  if (window !== window.top) return;
  const XPATH = '//text()[contains(., "updating our practice experience")]';
  let queued = false;

  function hideBanner() {
    queued = false;
    const text = document.evaluate(XPATH, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    // The banner is the smallest ancestor that also holds the dismiss button.
    let el = text?.parentElement;
    while (el && el !== document.body && !el.querySelector("button")) el = el.parentElement;
    // Then its outer boxes (background, accent bar, padding): wrappers with no
    // text of their own.
    const own = el?.textContent.trim();
    while (el?.parentElement && el.parentElement !== document.body && el.parentElement.textContent.trim() === own) el = el.parentElement;
    // Never hide something page-sized if the markup changes.
    if (el && el !== document.body && el.getBoundingClientRect().height < 200) el.style.setProperty("display", "none", "important");
  }

  kaObserve(() => {
    if (!queued) { queued = true; requestAnimationFrame(hideBanner); }
  });
})();

// No "Drawing area" tooltip over the scratchpad: it comes from the SVG's
// <title>, which React puts back on re-render.
(() => {
  if (window !== window.top) return;
  let queued = false;
  const removeTitles = () => {
    queued = false;
    document.querySelectorAll('[data-testid="drawing-area"] svg > title').forEach((el) => el.remove());
  };
  kaObserve(() => {
    if (!queued) { queued = true; requestAnimationFrame(removeTitles); }
  });
})();

// Focus mode while answering practice questions: the browser goes fullscreen,
// the left content list closes and the top bars hide. It ends on the summary
// page (or anywhere without a question). Fullscreen needs a user gesture, so
// it starts on the first tap, click or key press once a question shows (or on
// "Let's go"). Leaving fullscreen with Esc ends focus mode and shows a
// "Focus" button that turns it back on. The tablet's second express key
// toggles focus mode; it makes the window fullscreen (background.js), since a
// key press relayed from the tablet is no user gesture.
(() => {
  if (window !== window.top) return;
  const FOCUS = "ka-stylus-focus";
  // In fullscreen, macOS slides its menu bar and the window's title bar over
  // the page while the pointer is at the top edge. The question has that much
  // room above it, which scrolls away with it, and the whole page moves down
  // while the bars are there (see watchBars).
  const MAC_BARS_PX = 62, BARS = "ka-stylus-mac-bars";
  const html = document.documentElement;
  const style = document.createElement("style");
  style.textContent = `html.${FOCUS} #top-header-container,
html.${FOCUS} div:has(> [role="status"][aria-label="Notification Banner"]),
html.${FOCUS} section.stp-animated-banner,
html.${FOCUS} #content-library-content-panel header:has([data-testid="content-library-content-title"]) { display: none !important; }
html.${FOCUS} #content-library-content-panel .exercise-chrome-content-for-mobile-zoom { padding-top: ${MAC_BARS_PX}px !important; }
html.${FOCUS} #content-library-content-panel .exercise-chrome-content-for-mobile-zoom > div { border-top-color: transparent !important; }
html.${FOCUS}.${BARS} { overflow: hidden !important; }
html.${FOCUS}.${BARS} body { min-height: 100vh; transform: translateY(var(--${BARS})); }
#ka-stylus-focus-button { position: fixed; bottom: 80px; right: 16px; z-index: 2147483647; padding: 6px 12px;
  font: 600 14px/1.2 system-ui, sans-serif; color: #fff; background: #1865f2; border: 0; border-radius: 6px;
  box-shadow: 0 2px 8px rgba(0,0,0,.25); cursor: pointer; }`;

  // Shown after the user leaves fullscreen during a question.
  const button = document.createElement("button");
  button.id = "ka-stylus-focus-button";
  button.type = "button";
  button.textContent = "⤢ Focus";
  button.title = "Back to fullscreen focus mode";
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    optedOut = false;
    button.remove();
    enter();
    goFullscreen();
  });

  const visible = (el) => el && el.getClientRects().length > 0;
  // The dots, too: while an answer is sent, Check is a spinner without a name.
  const QUESTION_BUTTONS = '[data-testid="exercise-check-answer"], [data-testid="exercise-next-question"], [data-testid^="exercise-progress-"]';
  const inQuestion = () => [...document.querySelectorAll(QUESTION_BUTTONS)].some(visible);
  const isLetsGo = (el) => {
    const button = el instanceof Element && el.closest('button, a, [role="button"]');
    return !!button && /^let['’]s go!?$/i.test(button.textContent.trim());
  };

  // Whether focus mode made the page fullscreen. Marked on the page, so a copy
  // started by hot reload takes over the fullscreen of the one before.
  const OURS = "data-ka-fullscreen";
  const setOurs = (on) => { ourFullscreen = on; html.toggleAttribute(OURS, on); };
  let active = false;      // focus mode on
  let optedOut = false;    // the user left fullscreen during this practice
  let closedSidebar = false;
  let ourFullscreen = html.hasAttribute(OURS);
  if (ourFullscreen && !document.fullscreenElement) { setOurs(false); optedOut = true; } // left while the extension reloaded
  // background.js made the window fullscreen, maybe before a hot reload or a page load.
  let windowFullscreen = false;
  chrome.runtime?.sendMessage({ type: "focus:is-window-fullscreen" }).then((on) => { windowFullscreen ||= on === true; }, () => {});
  const setWindowFullscreen = (on) => {
    windowFullscreen = on;
    chrome.runtime?.sendMessage({ type: "focus:window-fullscreen", on }).catch(() => {});
  };

  // The content list can render late, so look for it for a while.
  async function closeSidebar() {
    for (let i = 0; i < 20 && active; i++) {
      const close = document.querySelector('[data-testid="sidebar-close"]');
      if (visible(close)) { close.click(); closedSidebar = true; return; }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const addStyle = () => style.isConnected || (document.head || html).append(style);

  function enter() {
    if (active || optedOut) return;
    active = true;
    addStyle();
    html.classList.add(FOCUS);
    closeSidebar();
  }

  function exit() {
    if (!active) return;
    active = false;
    html.classList.remove(FOCUS, BARS);
    if (closedSidebar) document.querySelector('[data-testid="sidebar-open"]')?.click();
    closedSidebar = false;
    if (ourFullscreen) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setOurs(false);
    }
    if (windowFullscreen) setWindowFullscreen(false);
  }

  // Tablet key: turn focus mode off (the Focus button then shows) or on. It's
  // for answering questions: elsewhere the key only gives the window back.
  function toggle() {
    if (!active && !inQuestion() && Date.now() > lastQuestionAt + GRACE_MS) {
      if (windowFullscreen) setWindowFullscreen(false);
      return;
    }
    if (active) { exit(); optedOut = true; }
    else {
      optedOut = false;
      enter();
      if (!document.fullscreenElement) setWindowFullscreen(true);
    }
    update();
  }

  chrome.runtime?.onMessage.addListener((msg) => {
    if (msg?.tabletButton === "second") toggle();
    // The user left the window fullscreen the tablet key made.
    if (msg?.type === "focus:left-fullscreen" && windowFullscreen) {
      windowFullscreen = false;
      if (active) { exit(); optedOut = true; update(); }
    }
  });

  function goFullscreen() {
    if (!active || document.fullscreenElement || windowFullscreen || navigator.userActivation?.isActive === false) return;
    html.requestFullscreen?.().then(() => { setOurs(true); }, () => {});
  }

  // How much of the page the bars cover. On a Mac with a notch the page starts
  // below the menu bar's strip, so that's only the title bar.
  function coveredPx() {
    const zoom = outerWidth / innerWidth || 1;
    return Math.max(0, Math.round((MAC_BARS_PX - Math.max(0, screen.height - innerHeight * zoom)) / zoom));
  }

  // The page isn't told that the bars are there, but it sees the pointer reach
  // the top edge, which brings them, and come back from under them. Never
  // during a stroke, which would jump.
  function watchBars(e) {
    if (!e.isTrusted || e.pointerType === "touch" || e.buttons) return;
    const top = e.type === "pointerout" ? !e.relatedTarget && e.clientY <= 4 : e.clientY <= 1;
    if (top && active && (document.fullscreenElement || windowFullscreen)) {
      html.style.setProperty(`--${BARS}`, `${coveredPx()}px`);
      html.classList.add(BARS);
    } else if (e.type === "pointermove" && e.clientY > coveredPx()) html.classList.remove(BARS);
  }
  for (const t of ["pointermove", "pointerout"]) window.addEventListener(t, watchBars, { capture: true, passive: true, signal: kaLifetime });

  // Only on click or key press, never pointerdown: going fullscreen resizes
  // the window, and a resize between pointerdown and pointerup moves the
  // button away from the pointer, so the click never happens.
  const onGesture = (e) => {
    // Our own .click() calls (sidebar, tablet keys) carry no user gesture.
    if (!e.isTrusted || (e.type === "keydown" && e.key === "Escape")) return;
    if (!active && isLetsGo(e.target)) { optedOut = false; enter(); }
    goFullscreen();
  };
  const capture = { capture: true, signal: kaLifetime };
  for (const t of ["click", "keydown"]) window.addEventListener(t, onGesture, capture);

  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement || !ourFullscreen) return;
    setOurs(false);
    if (active) { exit(); optedOut = true; }
    update();
  }, { signal: kaLifetime });

  // The question buttons vanish briefly between questions, and right after
  // "Let's go" the first question hasn't rendered yet: only end focus mode
  // once no question has shown for a while.
  const GRACE_MS = 2000;
  let lastQuestionAt = 0, queued = false, recheck = 0;
  window.addEventListener("click", (e) => { if (isLetsGo(e.target)) lastQuestionAt = Date.now() + 3000; }, capture);
  // The problem feed (feed.js) is on its way to another exercise.
  document.addEventListener("ka-stylus-eraser:leave", (e) => { if (e.detail.coming) lastQuestionAt = Date.now() + 15000; }, { signal: kaLifetime });
  document.addEventListener("ka-stylus-eraser:arrived", () => { lastQuestionAt = Math.min(lastQuestionAt, Date.now()); }, { signal: kaLifetime });

  // Khan Academy keeps the scroll position on "Next question", so the new
  // question would open with its top scrolled out of view. An exercise it opens
  // scrolled past the title, which focus mode hides: that hides the first lines.
  let toTop = false;
  const exerciseEl = () => document.querySelector(".bibliotron-exercise");
  // Not for a copy started by hot reload: the learner may have scrolled.
  const reloaded = document.readyState !== "loading";
  let topOf = reloaded ? { el: exerciseEl(), path: location.pathname } : {};
  window.addEventListener("click", (e) => {
    if (active && e.target instanceof Element && e.target.closest('[data-testid="exercise-next-question"]')) toTop = true;
  }, capture);

  function update() {
    queued = false;
    clearTimeout(recheck);
    const asking = inQuestion();
    if (asking && optedOut) { addStyle(); if (!button.isConnected) document.body.append(button); }
    else button.remove();
    if (asking) { 
      lastQuestionAt = Math.max(lastQuestionAt, Date.now());
      enter();
      if (visible(document.querySelector('[data-testid="exercise-check-answer"]'))) {
        const now = { el: exerciseEl(), path: location.pathname };
        if (active && (now.el !== topOf.el || now.path !== topOf.path)) toTop = true;
        topOf = now;
        if (toTop) { toTop = false; now.el?.parentElement.scrollTo(0, 0); }
      }
      return;
    }
    const left = lastQuestionAt + GRACE_MS - Date.now();
    if (left > 0) { recheck = setTimeout(update, left + 50); return; }
    exit();
    optedOut = false;
  }

  kaObserve(() => {
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid", "style", "class", "hidden"] });
  queued = true;
  requestAnimationFrame(update);

  // Leave the page as it was; the new copy puts focus mode back on a frame later.
  kaLifetime.addEventListener("abort", () => {
    clearTimeout(recheck);
    active = false;
    html.classList.remove(FOCUS, BARS);
    style.remove();
    button.remove();
  });
})();

// Lift-off hooks: as the pen leaves the tablet, the last few samples drift
// sideways while the pressure falls off, and the scratchpad draws them as a
// small hook at the end of the stroke. Hold back samples whose pressure has
// dropped well below the stroke's peak; if the pen presses again they are
// sent late, and if it lifts they are dropped and the stroke ends where the
// last firm sample was.
(() => {
  const LIFT_RATIO = 0.4;   // a sample below this share of the peak pressure may be lift-off
  const MAX_HOLD_MS = 60;   // lift-off is quick; light pressure held longer is real drawing

  const synthetic = new WeakSet();
  let stroke = null; // { pointerId, peak, last, held: [], swallowMouse }

  function clone(e, Type, type, at = e) {
    const init = {};
    for (const k in e) if (typeof e[k] !== "function") init[k] = e[k];
    for (const k of ["clientX", "clientY", "screenX", "screenY"]) init[k] = at[k];
    const c = new Type(type, { ...init, bubbles: true, cancelable: true, composed: true });
    synthetic.add(c);
    return c;
  }

  const send = (e, at = e) => {
    const mouse = { pointermove: "mousemove", pointerup: "mouseup" }[e.type];
    e.target.dispatchEvent(clone(e, PointerEvent, e.type, at));
    if (mouse) e.target.dispatchEvent(clone(e, MouseEvent, mouse, at));
  };

  const sampledAt = (e) => kaSamples.get(e) ?? e.timeStamp;

  function flush() {
    for (const e of stroke.held.splice(0)) { send(e); stroke.last = e; }
  }

  function hold(e) {
    e.preventDefault(); e.stopImmediatePropagation();
    stroke.swallowMouse = true;
    stroke.held.push(e);
  }

  function onPointer(e) {
    if (!(e.isTrusted || kaSamples.has(e)) || synthetic.has(e) || e.pointerType !== "pen") return;
    if (e.type === "pointerdown") {
      swallowNextMouseUp = false;
      stroke = e.button === 0 ? { pointerId: e.pointerId, peak: e.pressure, last: e, held: [], swallowMouse: false } : null;
      return;
    }
    if (!stroke || e.pointerId !== stroke.pointerId) return;
    // Hovering: the lift itself was kept from here (a press turned into a stroke).
    if (e.type === "pointermove" && !e.buttons) { stroke = null; return; }

    if (e.type === "pointermove") {
      const lifting = e.pressure < stroke.peak * LIFT_RATIO &&
        (!stroke.held.length || sampledAt(e) - sampledAt(stroke.held[0]) < MAX_HOLD_MS);
      if (lifting) return hold(e);
      flush();
      stroke.swallowMouse = false;
      stroke.peak = Math.max(stroke.peak, e.pressure);
      stroke.last = e;
      return;
    }

    // pointerup / pointercancel: drop the held samples and end the stroke at
    // the last one that was drawn.
    const s = stroke;
    stroke = null;
    if (!s.held.length || e.type === "pointercancel") return;
    if (localStorage.getItem("kaStylusEraserDebug") === "1")
      console.log("[ka-stylus-eraser] dropped lift-off samples", s.held.map((h) => [h.clientX, h.clientY, h.pressure]), "peak", s.peak);
    e.preventDefault(); e.stopImmediatePropagation();
    swallowNextMouseUp = true;
    send(e, s.last);
  }

  // The compatibility mouse event that follows a held pointer event carries
  // the drifted position too.
  let swallowNextMouseUp = false;
  function onMouse(e) {
    if (!(e.isTrusted || kaSamples.has(e)) || synthetic.has(e)) return;
    if (e.type === "mousemove" && stroke?.swallowMouse) stroke.swallowMouse = false;
    else if (e.type === "mouseup" && swallowNextMouseUp) swallowNextMouseUp = false;
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }

  const opts = { capture: true, passive: false, signal: kaLifetime };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
  for (const t of ["mousemove", "mouseup"]) window.addEventListener(t, onMouse, opts);
})();
