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

  const findEraser = () => toolEls().find((el) => /eras/i.test(label(el)) && !/clear|all/i.test(label(el)));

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

  const opts = { capture: true, passive: false };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
  for (const t of ["mousedown", "mousemove", "mouseup"]) window.addEventListener(t, onMouse, opts);
  for (const t of ["contextmenu", "auxclick"]) window.addEventListener(t, onMenu, opts);
})();

// Starting a pen stroke on the exercise while the scratchpad is closed opens
// it, then replays the stroke onto the scratchpad so the first line isn't lost.
(() => {
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-stylus-eraser]", ...a);
  const INTERACTIVE = 'a, button, input, textarea, select, label, [contenteditable=""], [contenteditable="true"], ' +
    '[role="button"], [role="radio"], [role="checkbox"], [role="textbox"], [role="link"], [role="menuitem"], ' +
    '[role="option"], [role="slider"], [role="tab"], .mq-editable-field';

  const synthetic = new WeakSet();
  let stroke = null; // { pointerId, target, ready, queue }

  const label = (el) =>
    [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid"), el.textContent].join(" ");
  const buttons = () =>
    [...document.querySelectorAll('button, [role="button"], [role="radio"], [role="tab"]')].filter((el) => el.getClientRects().length > 0);
  const scratchpadOpen = () => buttons().some((el) => /eras/i.test(label(el)) && !/clear|all/i.test(label(el)));
  const findOpenScratchpad = () => {
    const toggles = buttons().filter((el) => /scratch ?pad/i.test(label(el)) && !/\b(clear|close|hide)\b/i.test(label(el)));
    return toggles.find((el) => /\b(show|open)\b/i.test(label(el))) || toggles[0];
  };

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

  function onPointer(e) {
    if (synthetic.has(e) || e.pointerType !== "pen") return;
    if (e.type === "pointerdown") {
      if (stroke || e.button !== 0 || !(e.target instanceof Element) || e.target.closest(INTERACTIVE)) return;
      if (scratchpadOpen()) return;
      const toggle = findOpenScratchpad();
      if (!toggle) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const s = stroke = { pointerId: e.pointerId, target: null, ready: false, queue: [e], ended: false };
      log("opening scratchpad", toggle);
      toggle.click();
      waitForScratchpad().then(() => {
        s.ready = true;
        s.queue.splice(0).forEach(replay);
        if (s.ended && stroke === s) stroke = null;
      });
      return;
    }
    if (!stroke || e.pointerId !== stroke.pointerId) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (stroke.ready) replay(e); else stroke.queue.push(e);
    if (e.type === "pointerup" || e.type === "pointercancel") {
      stroke.ended = true;
      if (stroke.ready) stroke = null;
    }
  }

  const opts = { capture: true, passive: false };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
})();

// Tablet express keys (relayed by background.js): the bottom one presses the
// exercise's confirm button (Check, Next question, Try again, ...), the top one
// closes the scratchpad.
(() => {
  if (!chrome.runtime?.onMessage) return;
  const TEST_IDS = /check-answer|next-question|try-again|show-summary|submit/i;
  const LABELS = /^(check|check answer|next question|next|try again|show summary|submit|continue|let['’]s go|start|done|confirm|got it)$/i;

  const usable = (el) => el.getClientRects().length > 0 && !el.disabled && el.getAttribute("aria-disabled") !== "true";

  function findConfirm() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(usable);
    return buttons.findLast((el) => TEST_IDS.test(el.getAttribute("data-testid") || el.getAttribute("data-test-id") || "")) ||
      buttons.findLast((el) => LABELS.test(el.textContent.trim()));
  }

  const label = (el) =>
    [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid"), el.textContent].join(" ");

  // Prefer an explicit close/hide control; otherwise the scratchpad toggle.
  function findCloseScratchpad() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(usable)
      .filter((el) => /scratch ?pad/i.test(label(el)) && !/\bclear\b/i.test(label(el)));
    return buttons.find((el) => /\b(close|hide)\b/i.test(label(el))) || buttons[0];
  }

  const actions = { bottom: findConfirm, top: findCloseScratchpad };

  chrome.runtime.onMessage.addListener((msg) => {
    const find = actions[msg.tabletButton];
    if (!find) return;
    const button = find();
    if (localStorage.getItem("kaStylusEraserDebug") === "1") console.log("[ka-stylus-eraser]", msg.tabletButton, button);
    button?.click();
  });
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

  new MutationObserver(() => {
    if (!queued) { queued = true; requestAnimationFrame(hideBanner); }
  }).observe(document, { childList: true, subtree: true });
})();
