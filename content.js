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
const kaUnseen = new WeakSet(); // events the user had no part in: recorder.js leaves them out
function kaSample(sample, Type, type, changes) {
  const init = {};
  for (const k in sample) if (typeof sample[k] !== "function") init[k] = sample[k];
  const c = new Type(type, { ...init, bubbles: true, cancelable: true, composed: true, ...changes });
  kaSamples.set(c, kaSamples.get(sample) ?? sample.timeStamp);
  return c;
}
(() => {
  window.addEventListener("pointermove", (e) => {
    if (!e.isTrusted || e.pointerType === "mouse" || !e.buttons || !e.getCoalescedEvents) return;
    const samples = e.getCoalescedEvents();
    for (const s of samples.slice(0, -1)) {
      e.target.dispatchEvent(kaSample(s, PointerEvent, "pointermove"));
      e.target.dispatchEvent(kaSample(s, MouseEvent, "mousemove"));
    }
  }, { capture: true, signal: kaLifetime });
})();

// Two fingers on the open scratchpad: a tap is Undo, and a drag scrolls a
// question taller than the screen, and past its end makes the scratchpad longer.
// The first finger has begun a stroke by the time the second lands: it's ended
// and taken back.
const kaSpace = { add: null }; // space.js: add(scroller) makes the open scratchpad longer
(() => {
  const TOGETHER_MS = 150, MOVE_PX = 10, TAP_MS = 400;
  const PULL_PX = 32; // this far past the end, or scrolling down to it would add room too
  const PAD = '[data-testid="drawing-area"]';
  const OWN = 'button, [role="button"], [role="radio"], input, foreignObject, [data-ka-lasso]';
  let first = null; // { down, marks } the finger drawing, until it has drawn a line
  let pair = null;  // { down, ids, y, moved, past, scroller } two fingers, until both are up
  const onPad = (e) => e.target instanceof Element && !!e.target.closest(PAD) && !e.target.closest(OWN);
  const marks = () => [...(document.querySelector("#drawing-area-shapes-group")?.children ?? [])];
  const far = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) > MOVE_PX;

  function scrollerOf(el) {
    const all = [];
    for (; el; el = el.parentElement) if (/auto|scroll/.test(getComputedStyle(el).overflowY)) all.push(el);
    return all.find((el) => el.scrollHeight > el.clientHeight + 1) ?? all[0];
  }

  function drag({ scroller }, by) {
    const past = scroller.scrollTop + by - (scroller.scrollHeight - scroller.clientHeight);
    pair.past = by > 0 && past > 0 ? pair.past + Math.min(by, past) : 0;
    if (pair.past > PULL_PX) { kaSpace.add?.(scroller); pair.past = 0; }
    scroller.scrollTop += by;
  }

  function takeBack({ down, marks: before }) {
    // The first for our own handlers, which drop what they hold; Khan Academy ends the stroke at the second.
    down.target.dispatchEvent(kaSample(down, PointerEvent, "pointercancel"));
    const up = new PointerEvent("pointerup", { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: down.pointerId, pointerType: "touch", clientX: down.clientX, clientY: down.clientY });
    document.querySelector("#drawing-area-shapes-group")?.ownerSVGElement.dispatchEvent(up);
    const now = marks();
    if ((now.length !== before.length || now.some((el, i) => el !== before[i])) && kaPad.canUndo()) kaPad.undo();
  }

  function onPointer(e) {
    if (e.pointerType !== "touch" || !(e.isTrusted || kaSamples.has(e))) return;
    if (pair) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === "pointerdown") pair.ids.add(e.pointerId);
      else if (e.type === "pointermove") {
        if (e.pointerId !== pair.down.pointerId) return;
        if (far(e, pair.down)) pair.moved = true;
        if (pair.moved && pair.scroller) drag(pair, pair.y - e.clientY);
        pair.y = e.clientY;
      } else {
        pair.ids.delete(e.pointerId);
        if (pair.ids.size) return;
        const { moved, down } = pair;
        pair = null;
        if (e.type === "pointerup" && !moved && e.timeStamp - down.timeStamp < TAP_MS && kaPad.canUndo()) kaPad.undo();
      }
      return;
    }
    if (e.type === "pointerdown" && e.isPrimary) first = onPad(e) ? { down: e, marks: marks() } : null;
    else if (!first) return;
    else if (e.type === "pointerdown") {
      if (e.timeStamp - first.down.timeStamp > TOGETHER_MS || !onPad(e)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const { down } = first;
      takeBack(first);
      first = null;
      pair = { down: e, ids: new Set([down.pointerId, e.pointerId]), y: e.clientY, moved: false, past: 0, scroller: scrollerOf(document.querySelector(PAD)) };
    } else if (e.pointerId === first.down.pointerId && (e.type !== "pointermove" || far(e, first.down))) first = null;
  }
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, { capture: true, passive: false, signal: kaLifetime });
})();

// The open scratchpad lies over the exercise's "Show Calculator", "Hide
// Calculator", "Show table" and the like, and over what unfolds in the question,
// such as "AP Chemistry equations and constants", and "Get another hint": a tap
// on one goes through to it, and a line across it is still a line. The
// scratchpad's grid leaves them out, so that it shows.
// Holding still on an answer choice picks it, with the scratchpad open or
// closed. A tap on that choice then presses Check, and the next one, if it was
// right, Next question.
// A finger holding still on a dictated line is for dictate.js, which sets these.
const kaLines = { at: null, hold: null, release: null }; // at(event): the line there, or undefined
(() => {
  const TAP_PX = 8, HOLD_MS = 500, THROUGH = "ka-stylus-through";
  const PAD = '[data-testid="drawing-area"]';
  const OWN = 'button, [role="button"], [role="radio"], input, textarea, foreignObject'; // the scratchpad's own controls and notes
  const html = document.documentElement;
  const style = document.createElement("style");
  style.textContent = `html.${THROUGH} ${PAD}, html.${THROUGH} ${PAD} * { cursor: pointer !important; }`;

  const passed = new WeakSet();
  // From pointerdown to pointerup, on a button or a choice. onPad: the page gets
  // nothing of it until it's a line; else it gets all of it until it's a hold.
  let press = null;   // { button, choice, line, onPad, events, drawing, held, timer }
  let picked = null;  // { choice, checked } the choice last held; checked: what Check said when it was pressed
  let tappedAt = -Infinity; // by the events' own times: a busy page hears of the click long after the tap
  const when = (e) => kaSamples.get(e) ?? e.timeStamp;

  const BUTTON = 'button, [role="button"], [data-ka-ztable], [data-ka-space]'; // ztable.js's, which has its label there, and space.js's
  const FOLD = ".perseus-renderer button[aria-expanded][aria-controls]:not([aria-haspopup])"; // Perseus's explanation widget: its label can be anything
  const NEXT_HINT = ".perseus-hint-renderer ~ button"; // "Get another hint (1/5)", under the hints
  const isTool = (button) => (button.matches(`${FOLD}, ${NEXT_HINT}, [data-ka-space]`) || /^\s*(show|hide)\s/i.test(button.getAttribute("data-ka-ztable") ?? button.textContent)) && !button.disabled && button.getAttribute("aria-disabled") !== "true";
  function toolButton(e) {
    const pad = e.target instanceof Element && !e.target.closest(OWN) && e.target.closest(PAD);
    if (!pad) return null;
    const under = document.elementsFromPoint(e.clientX, e.clientY).find((el) => !pad.contains(el));
    const button = under?.closest(BUTTON);
    // A phone's answer field: a tap on it opens Khan Academy's keypad.
    return button && isTool(button) ? button : under?.closest(".keypad-input") ?? null;
  }

  const byId = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)].find((el) => el.getClientRects().length);
  const checkButton = () => byId("exercise-check-answer"), nextButton = () => byId("exercise-next-question");
  const enabled = (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const choiceButton = (choice) => choice.querySelector("button[aria-pressed]");
  const isPicked = (choice) => choiceButton(choice)?.getAttribute("aria-pressed") === "true";

  function choiceAt(e) {
    if (!(e.target instanceof Element) || e.ctrlKey) return null; // Ctrl and a click is a right click on a Mac
    const pad = e.target.closest(PAD);
    if (pad && e.target.closest(`${OWN}, [data-ka-lasso]`)) return null;
    const under = pad ? document.elementsFromPoint(e.clientX, e.clientY).find((el) => !pad.contains(el)) : e.target;
    const choice = under?.closest('[data-widget="radio"] li');
    if (!choice || !choiceButton(choice)) return null;
    // Neither button is there while the answer is being checked.
    return isHeldChoice(choice) || (enabled(choiceButton(choice)) && (checkButton() || nextButton())) ? choice : null;
  }

  // Not once another one is picked, a new question shows, or it was wrong:
  // Check then says "Try again".
  function isHeldChoice(choice) {
    if (picked?.choice !== choice || !isPicked(choice)) return false;
    const check = checkButton();
    return picked.checked === null || !check || check.textContent === picked.checked;
  }

  function hold() {
    const { choice, line, events } = press;
    if (line) {
      const now = kaLines.at(events[0]); // a take that was still being written may have changed it
      press.held = !!now && kaLines.hold(now);
      return;
    }
    press.held = true;
    if (!choice.isConnected || !enabled(choiceButton(choice))) return;
    if (!isPicked(choice)) choiceButton(choice).click(); // a second click would take it back
    picked = { choice, checked: null };
  }

  function tapHeldChoice() {
    const next = nextButton(), check = checkButton();
    if (next && enabled(next)) { picked = null; next.click(); }
    else if (picked.checked === null && check && enabled(check)) { picked.checked = check.textContent; check.click(); }
  }

  // Cancelling the pointerdown cancels its mouse events: send those too.
  function pass(e) {
    const mouse = { pointerdown: "mousedown", pointermove: "mousemove", pointerup: "mouseup" }[e.type];
    for (const [Type, type] of [[PointerEvent, e.type], ...(mouse ? [[MouseEvent, mouse]] : [])]) {
      const c = kaSample(e, Type, type);
      passed.add(c);
      e.target.dispatchEvent(c);
    }
  }

  const real = (e) => (e.isTrusted || kaSamples.has(e)) && !passed.has(e);
  function swallow(e) { e.preventDefault(); e.stopImmediatePropagation(); }

  function hover(e) {
    const on = !e.buttons && !!toolButton(e);
    if (on && !style.isConnected) (document.head || html).append(style);
    if (html.classList.contains(THROUGH) !== on) html.classList.toggle(THROUGH, on);
  }

  function onPointer(e) {
    if (!real(e)) return;
    if (!press) {
      if (e.type === "pointermove") hover(e);
      if (e.type !== "pointerdown" || e.button !== 0 || !e.isPrimary) return;
      const button = toolButton(e), choice = button ? null : choiceAt(e);
      const line = !button && !choice && e.pointerType === "touch" && !!kaLines.at?.(e);
      if (!button && !choice && !line) return;
      press = { button, choice, line, onPad: !!e.target.closest(PAD), events: [e], drawing: false, held: false, timer: (choice || line) && setTimeout(hold, HOLD_MS) };
      if (press.onPad) swallow(e);
      return;
    }
    const first = press.events[0], over = e.type === "pointerup" || e.type === "pointercancel";
    if (e.pointerId !== first.pointerId) return;
    if (press.onPad || (press.held && !over)) swallow(e);
    if (press.drawing) pass(e);
    else if (!press.held) {
      press.events.push(e);
      if (Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > TAP_PX) {
        clearTimeout(press.timer);
        if (!press.onPad) { press = null; return; }
        press.drawing = true;
        html.classList.remove(THROUGH);
        press.events.forEach(pass);
      }
    }
    if (!over) return;
    const { button, choice, line, onPad, events, drawing, held, timer } = press;
    clearTimeout(timer);
    press = null;
    if (held) { tappedAt = when(e); if (line) kaLines.release(); return; }
    if (drawing || e.type === "pointercancel") return;
    if (line || (choice && !isHeldChoice(choice))) { if (onPad) events.forEach(pass); return; }
    html.classList.remove(THROUGH);
    tappedAt = when(e);
    if (button) button.click(); else tapHeldChoice();
  }

  function onMouse(e) {
    if (!real(e)) return;
    const tapped = when(e) - tappedAt < 300;
    if (e.type === "contextmenu") { if (press?.choice || press?.line || tapped) swallow(e); } // a finger's or a pen's, for holding
    else if (press) { if (press.onPad || press.held) swallow(e); }
    else if (e.type === "click" && tapped) { tappedAt = -Infinity; swallow(e); }
  }

  // ---- The holes in the grid ----

  const ROOM_PX = 12;
  const meet = (a, b) => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
  // Holes that overlap, as rectangles that don't: where two overlapped, the grid would be back.
  function apart(holes) {
    const out = [], edges = [...new Set(holes.flatMap((h) => [h.top, h.bottom]))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < edges.length; i++) {
      const [top, bottom] = [edges[i], edges[i + 1]], row = [];
      for (const { left, right } of holes.filter((h) => h.top <= top && h.bottom >= bottom).sort((a, b) => a.left - b.left)) {
        const last = row.at(-1);
        if (last && left <= last.right) last.right = Math.max(last.right, right);
        else row.push({ left, top, right, bottom });
      }
      out.push(...row);
    }
    return out;
  }
  const hole = ({ left, top, right, bottom }) => `M${left} ${top}H${right}V${bottom}H${left}z`;
  let grid = null, clip = "", queued = false;
  const watched = new Set(), resizes = new ResizeObserver(cutLater);
  function cutHoles() {
    queued = false;
    const pad = document.querySelector(PAD), area = pad?.getBoundingClientRect();
    const tools = area?.width ? [...document.querySelectorAll(BUTTON)].filter((b) => isTool(b) && !pad.contains(b) && !b.closest('[role="dialog"]')) : [];
    // Whatever moves a tool also changes the size of something around it.
    const around = new Set(pad ? [pad] : []);
    for (const tool of tools) for (let el = tool; el && !el.contains(pad); el = el.parentElement) around.add(el);
    for (const el of watched) if (!around.has(el)) { resizes.unobserve(el); watched.delete(el); }
    for (const el of around) if (!watched.has(el)) { resizes.observe(el); watched.add(el); }
    const holes = apart(tools.map((b) => b.getBoundingClientRect()).filter((b) => b.width && meet(b, area))
      .map((b) => ({ left: Math.round(b.left - area.left) - ROOM_PX, top: Math.round(b.top - area.top) - ROOM_PX, right: Math.round(b.right - area.left) + ROOM_PX, bottom: Math.round(b.bottom - area.top) + ROOM_PX })));
    const now = pad?.querySelector(":scope > svg > svg > rect"), path = holes.length ? `path(evenodd, "M0 0H${area.width}V${area.height}H0z${holes.map(hole).join("")}")` : "";
    if (now === grid && path === clip) return;
    if (grid) grid.style.clipPath = "";
    if (now) now.style.clipPath = path;
    [grid, clip] = [now, path];
  }
  function cutLater() { if (!queued && !kaLifetime.aborted) { queued = true; requestAnimationFrame(cutHoles); } }
  kaObserve(cutLater);
  window.addEventListener("scroll", cutLater, { capture: true, passive: true, signal: kaLifetime });
  cutLater();

  const opts = { capture: true, passive: false, signal: kaLifetime };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
  for (const t of ["mousedown", "mousemove", "mouseup", "click", "contextmenu"]) window.addEventListener(t, onMouse, opts);
  // Khan Academy closes a phone's keypad at a touch outside the answer field,
  // which one that goes through the scratchpad to the field would be.
  window.addEventListener("touchstart", (e) => {
    const { clientX, clientY } = e.touches[0], pad = e.target instanceof Element && e.target.closest(PAD);
    if (pad && !e.target.closest(OWN) && document.elementsFromPoint(clientX, clientY).find((el) => !pad.contains(el))?.closest(".keypad-input")) e.stopImmediatePropagation();
  }, opts);
  kaLifetime.addEventListener("abort", () => { clearTimeout(press?.timer); resizes.disconnect(); if (grid) grid.style.clipPath = ""; html.classList.remove(THROUGH); style.remove(); });
})();

// Khan Academy copies the drawing for Undo at each press of its pen tool: press
// it, and take the dot away again.
function kaPressPen(group) {
  const last = group.lastElementChild, { left: clientX, top: clientY } = group.ownerSVGElement.getBoundingClientRect();
  for (const type of ["pointerdown", "pointerup"]) {
    const e = new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 1, pointerType: "pen", button: 0, buttons: type === "pointerdown" ? 1 : 0, clientX, clientY });
    kaUnseen.add(e);
    group.ownerSVGElement.dispatchEvent(e);
  }
  if (group.lastElementChild !== last) group.lastElementChild.remove();
}

// The open scratchpad's tool, color and Undo, from pad.js, which needs no
// buttons. If it can't tell, state() is null and the buttons do the work: they
// are on the page while the "Drawing controls" menu is open.
// unseen: not something the user did, so recorder.js leaves it out.
const kaPad = (() => {
  const ASK = "ka-stylus-eraser:pad", ANSWER = "ka-stylus-eraser:pad-answer", PICKED = "ka-stylus-eraser:picked";
  function ask(what) { // pad.js answers before dispatchEvent returns
    let answer = null;
    const hear = (e) => { answer = JSON.parse(e.detail); };
    document.addEventListener(ANSWER, hear);
    document.dispatchEvent(new CustomEvent(ASK, { detail: JSON.stringify(what) }));
    document.removeEventListener(ANSWER, hear);
    return answer;
  }
  const picked = (name) => document.dispatchEvent(new CustomEvent(PICKED, { detail: name }));
  const undoButton = () => document.querySelector('[aria-keyshortcuts$="+Z"]');
  return {
    PICKED,
    NAMES: { pen: "Pen Tool", text: "Text Tool", eraser: "Eraser Tool" },
    state: () => ask({}),
    setTool(tool, { unseen = false } = {}) {
      if (ask({ tool }) && !unseen) picked(this.NAMES[tool]);
    },
    canUndo: () => !!(ask({}) || undoButton()),
    undo({ unseen = false } = {}) {
      if (ask({ undo: true })) { if (!unseen) picked("Undo"); return; }
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      if (unseen) kaUnseen.add(click);
      undoButton()?.dispatchEvent(click);
    },
  };
})();

// Khan Academy opens the "Drawing controls" menu with the scratchpad, over the
// drawing. Close it, once each time: the arrow beside the pen opens it. Not if
// pad.js can't do without its buttons.
(() => {
  const closed = new WeakSet();
  function closeMenu() {
    const toggle = document.querySelector('[data-testid="toggle-drawing-area"]');
    const arrow = toggle?.parentElement.parentElement?.querySelector('[aria-haspopup="dialog"][aria-expanded="true"]');
    if (!arrow || closed.has(arrow)) return;
    const menu = document.getElementById(arrow.getAttribute("aria-controls"));
    if (!menu?.querySelector('[role="radio"]') || !kaPad.state()) return;
    closed.add(arrow);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    kaUnseen.add(click);
    arrow.dispatchEvent(click);
    // The closed menu hands the focus to the arrow, where Space would open it.
    const blur = () => { if (document.activeElement === arrow) arrow.blur(); };
    requestAnimationFrame(() => { blur(); requestAnimationFrame(blur); });
  }
  kaObserve(closeMenu);
})();

// Lasso: a loop drawn around part of the drawing, with the pen then held still,
// selects every stroke and note it touches, to drag, resize or duplicate. A tap
// outside ends it. The scratchpad keeps its drawing in the page itself (an SVG
// path per stroke), so changing the paths is all a move takes. Undo is a copy
// of the drawing that Khan Academy takes at each press of its pen tool.
(() => {
  const HOLD_MS = 500, STILL_PX = 6; // the pen rests this long, moving no further than this
  const MIN_LOOP_PX = 24;            // smaller, or flatter, is no loop
  const DRAG_PX = 4;                 // a press that moves less is a tap
  const PAD = 12, GRIP = 10, GRIP_HIT = 22, MIN_SCALE = 0.2, MIN_NOTE_PX = 48;
  const COPY_PX = 20;                // a duplicate lands this far down and right
  const BLUE = "#1865f2";
  const CORNERS = [[0, 0, "nwse"], [1, 0, "nesw"], [0, 1, "nesw"], [1, 1, "nwse"]]; // x, y, cursor

  // selection: { items: [{ el, halo }], loop, ui, observer }. loop is the lasso
  // as it was drawn, until the selection is first changed.
  let selection = null;
  // press: { kind, id, type, ... } the press under way.
  //   loop    a pen stroke that may become a lasso { points, still, timer, before }
  //   spent   the rest of a stroke that did, or of a press on a button
  //   tap     outside the selection, not moved yet { events }
  //   drag    on the selection { from, change, started, frame }
  let press = null;

  const shapes = () => document.querySelector("#drawing-area-shapes-group");
  const make = (tag, attrs, parent) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    parent?.append(el);
    return el;
  };
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const toLocal = (e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(shapes().getScreenCTM().inverse());

  // ---- shapes: a stroke's path is all "x y" pairs (M, Q and L) ----
  const isNote = (el) => el.localName === "foreignObject";
  const PLACE = ["x", "y", "width", "height"];
  const placeOf = (el) => isNote(el) ? PLACE.map((k) => +el.getAttribute(k)) : el.getAttribute("d");
  function put(el, place, { scale, dx, dy }) {
    const round = (n) => Math.round(n * 100) / 100;
    if (isNote(el)) {
      const [x, y, w, h] = place;
      const now = [x * scale + dx, y * scale + dy, ...(scale === 1 ? [w, h] : [w, h].map((n) => Math.max(MIN_NOTE_PX, n * scale)))];
      PLACE.forEach((k, i) => el.setAttribute(k, round(now[i])));
    } else {
      let i = 0;
      el.setAttribute("d", place.replace(/-?(\d+\.?\d*|\.\d+)(e-?\d+)?/gi, (n) => ` ${round(n * scale + (i++ % 2 ? dy : dx))}`));
    }
  }
  function boxOf(els) {
    const boxes = els.map((el) => el.getBBox());
    const x = Math.min(...boxes.map((b) => b.x)) - PAD, y = Math.min(...boxes.map((b) => b.y)) - PAD;
    return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) + PAD - x, height: Math.max(...boxes.map((b) => b.y + b.height)) + PAD - y };
  }

  function touchedBy(loop, el) {
    const point = loop.ownerSVGElement.createSVGPoint(); // Android's older web views take no plain { x, y }
    const inside = (x, y) => loop.isPointInFill(Object.assign(point, { x, y }));
    const a = loop.getBBox(), b = el.getBBox();
    if (a.x > b.x + b.width || b.x > a.x + a.width || a.y > b.y + b.height || b.y > a.y + a.height) return false;
    if (isNote(el)) {
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) if (inside(b.x + b.width * i / 8, b.y + b.height * j / 8)) return true;
      return false;
    }
    if (el.localName !== "path") return false;
    const length = el.getTotalLength();
    for (let at = 0; ; at += 4) {
      const { x, y } = el.getPointAtLength(Math.min(at, length));
      if (inside(x, y)) return true;
      if (at >= length) return false;
    }
  }

  // ---- the loop ----
  // Its end is back near where it began. The pen may have gone on past that.
  function isLoop(points) {
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y), end = points.at(-1);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    if (Math.min(w, h) < MIN_LOOP_PX) return false;
    const near = Math.max(20, 0.25 * Math.hypot(w, h));
    return points.slice(0, Math.ceil(points.length / 4)).some((p) => Math.hypot(p.x - end.x, p.y - end.y) <= near);
  }

  function rest(e) {
    press.still = e;
    clearTimeout(press.timer);
    press.timer = setTimeout(held, HOLD_MS);
  }

  function held() {
    const { points, before, last } = press, group = shapes(), loop = group?.lastElementChild;
    if (loop?.localName !== "path" || before.has(loop) || !isLoop(points)) return;
    const touched = [...before].filter((el) => el.isConnected && touchedBy(loop, el));
    if (!touched.length) return; // a zero, or a box around nothing: ink
    press = { kind: "spent", id: press.id, type: press.type };
    last.target.dispatchEvent(kaSample(last, PointerEvent, "pointerup", { button: 0, buttons: 0, pressure: 0 }));
    loop.remove();
    select(touched, loop);
  }

  // ---- the selection ----
  function select(els, loop = null) {
    const group = shapes(), ui = make("g", { "data-ka-lasso": "" });
    const items = els.map((el) => {
      const halo = isNote(el) ? null : make("path", { fill: "none", stroke: BLUE, "stroke-opacity": 0.25, "stroke-width": 10, "stroke-linecap": "round", "stroke-linejoin": "round" }, ui);
      return { el, halo };
    });
    make("rect", { class: "box", rx: 4, fill: BLUE, "fill-opacity": 0.05, stroke: BLUE, "stroke-width": 1.5, "stroke-dasharray": "6 4", style: "cursor:move" }, ui);
    CORNERS.forEach(([, , cursor], i) => {
      const grip = make("g", { "data-corner": i, style: `cursor:${cursor}-resize` }, ui);
      make("rect", { width: GRIP_HIT, height: GRIP_HIT, fill: "transparent" }, grip);
      make("rect", { width: GRIP, height: GRIP, rx: 2, fill: "#fff", stroke: BLUE, "stroke-width": 1.5 }, grip);
    });
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.textContent = "Duplicate";
    button.style.cssText = `box-sizing:border-box;width:100%;height:100%;margin:0;padding:0;border:1px solid #909296;border-radius:4px;background:#fff;color:${BLUE};font:700 14px/20px ${KaUI.FONT};cursor:pointer`;
    make("foreignObject", { width: 96, height: 32 }, ui).append(button);
    // Khan Academy empties the drawing for the next question and rebuilds it on
    // Undo, and moves it along when the exercise's box changes size.
    const observer = new MutationObserver(() => { if (items.every(({ el }) => el.isConnected)) layout(); else drop(); });
    observer.observe(group, { childList: true, attributes: true, attributeFilter: ["transform"] });
    selection = { items, loop, ui, observer };
    layout();
    group.after(ui);
  }

  function layout() {
    const { items, ui } = selection, box = boxOf(items.map(({ el }) => el));
    const transform = shapes().getAttribute("transform");
    if (transform) ui.setAttribute("transform", transform);
    for (const { el, halo } of items) halo?.setAttribute("d", el.getAttribute("d"));
    for (const k in box) ui.querySelector(".box").setAttribute(k, box[k]);
    ui.querySelectorAll("[data-corner]").forEach((grip, i) => {
      const [right, down] = CORNERS[i], x = box.x + right * box.width, y = box.y + down * box.height;
      // The part that takes the press lies mostly outside, to leave a small box room to be dragged.
      [[GRIP_HIT, 5], [GRIP, 0]].forEach(([size, out], j) => {
        grip.children[j].setAttribute("x", x - size / 2 + (right ? out : -out));
        grip.children[j].setAttribute("y", y - size / 2 + (down ? out : -out));
      });
    });
    const button = ui.querySelector("foreignObject"), middle = box.x + box.width / 2 - 48;
    button.setAttribute("x", Math.max(4, middle));
    button.setAttribute("y", box.y >= 44 ? box.y - 40 : box.y + box.height + 10);
  }

  function drop() {
    if (press?.kind === "drag") { cancelAnimationFrame(press.frame); press = { kind: "spent", id: press.id, type: press.type }; }
    selection.observer.disconnect();
    selection.ui.remove();
    selection = null;
  }

  // Not used: it was a circle around an answer, so the loop is ink again.
  function deselect() {
    if (!selection) return;
    const { loop, items } = selection;
    drop();
    if (loop && items.every(({ el }) => el.isConnected)) shapes().append(loop);
  }

  // Before a change: Khan Academy has kept the drawing for Undo when the lasso
  // was begun. After that it takes another press of the pen, whose dot goes.
  function keepForUndo() {
    if (selection.loop) selection.loop = null; else kaPressPen(shapes());
  }

  function duplicate() {
    keepForUndo();
    let copies = selection.items.map(({ el }) => {
      const copy = el.cloneNode(true);
      copy.removeAttribute("id");
      copy.removeAttribute("data-ka-down"); // recorder.js: where this one was drawn
      put(copy, placeOf(el), { scale: 1, dx: COPY_PX, dy: COPY_PX });
      return copy;
    });
    drop();
    shapes().append(...copies);
    // A note takes typing and dragging through handlers that Undo sets on the
    // notes it puts back: have it put back the drawing as it is now.
    if (copies.some(isNote) && kaPad.canUndo()) {
      kaPressPen(shapes());
      kaPad.undo({ unseen: true });
      copies = [...shapes().children].slice(-copies.length);
    }
    select(copies);
  }

  // ---- presses ----
  function startDrag(e) {
    const corner = CORNERS[e.target.closest("[data-corner]")?.dataset.corner];
    const from = toLocal(e), places = selection.items.map(({ el }) => placeOf(el));
    const box = boxOf(selection.items.map(({ el }) => el));
    let change = (dx, dy) => ({ scale: 1, dx, dy });
    if (corner) {
      const [right, down] = corner, w = right ? box.width : -box.width, h = down ? box.height : -box.height;
      const x = box.x + (right ? 0 : box.width), y = box.y + (down ? 0 : box.height); // the corner that stays
      change = (dx, dy) => {
        const scale = Math.max(MIN_SCALE, ((w + dx) * w + (h + dy) * h) / (w * w + h * h));
        return { scale, dx: x - x * scale, dy: y - y * scale };
      };
    }
    press = { kind: "drag", id: e.pointerId, type: e.pointerType, down: e, last: e, from, places, change, started: false, frame: 0 };
  }

  function drag() {
    press.frame = 0;
    const to = toLocal(press.last), by = press.change(to.x - press.from.x, to.y - press.from.y);
    selection.items.forEach(({ el }, i) => put(el, press.places[i], by));
    layout();
  }

  const far = (a, b, px) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) > px;

  function onDown(e) {
    if (press && e.pointerType !== "pen" && (!e.isPrimary || e.pointerType !== press.type)) { // a second finger, or the palm
      if (selection) swallow(e);
      return;
    }
    if (press) { clearTimeout(press.timer); cancelAnimationFrame(press.frame); }
    press = null;
    const onPad = e.target instanceof Element && !!shapes()?.ownerSVGElement.contains(e.target);
    if (selection) {
      if (e.button === 0 && selection.ui.contains(e.target)) {
        swallow(e);
        if (!e.target.closest("button")) return startDrag(e);
        press = { kind: "spent", id: e.pointerId, type: e.pointerType };
        return duplicate();
      }
      const onUi = selection.ui.contains(e.target);
      deselect();
      // Another button, such as the eraser's: the press is for the drawing
      // under the selection, whose own elements have just left the page.
      if (onUi) {
        swallow(e);
        (document.elementFromPoint(e.clientX, e.clientY) ?? shapes().ownerSVGElement).dispatchEvent(kaSample(e, PointerEvent, e.type));
        return;
      }
      if (e.button === 0 && onPad && !e.target.closest("foreignObject")) {
        swallow(e);
        press = { kind: "tap", id: e.pointerId, type: e.pointerType, events: [e] };
        return;
      }
    }
    if (e.button !== 0 || !e.isPrimary || !onPad || e.target.closest("foreignObject")) return;
    press = { kind: "loop", id: e.pointerId, type: e.pointerType, points: [], before: new Set(shapes().children), last: e, timer: 0 };
    press.points.push({ x: e.clientX, y: e.clientY });
    rest(e);
  }

  function onMove(e) {
    if (press.kind === "loop") {
      press.last = e;
      press.points.push({ x: e.clientX, y: e.clientY });
      if (far(e, press.still, STILL_PX)) rest(e);
      return;
    }
    swallow(e);
    if (press.kind === "tap") {
      press.events.push(e);
      if (!far(e, press.events[0], DRAG_PX)) return;
      const { events } = press, { target } = events[0];
      press = null; // a new stroke after all: it comes in again from its start
      for (const old of events) target.dispatchEvent(kaSample(old, PointerEvent, old.type));
    } else if (press.kind === "drag") {
      if (!press.started && !far(e, press.down, DRAG_PX)) return;
      if (!press.started) { press.started = true; keepForUndo(); }
      press.last = e;
      press.frame ||= requestAnimationFrame(drag);
    }
  }

  function onUp(e) {
    const { kind, started } = press;
    if (kind === "loop") clearTimeout(press.timer);
    else swallow(e);
    if (kind === "drag" && started) { cancelAnimationFrame(press.frame); drag(); }
    press = null;
  }

  function onPointer(e) {
    if (!(e.isTrusted || kaSamples.has(e))) return;
    if (e.type === "pointerdown") return onDown(e);
    if (!press || e.pointerId !== press.id) return;
    if (e.type !== "pointermove") return onUp(e);
    if (e.buttons) onMove(e);
  }

  const opts = { capture: true, passive: false, signal: kaLifetime };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
  // Undo, Check and the rest see the drawing as it stands.
  window.addEventListener("keydown", (e) => { if (e.isTrusted) deselect(); }, opts);
  chrome.runtime?.onMessage.addListener((msg) => { if (msg?.tabletButton) deselect(); });
  kaLifetime.addEventListener("abort", () => { clearTimeout(press?.timer); deselect(); });
})();

// Right click / barrel button / eraser end of a stylus on the Khan Academy
// scratchpad: switch to the eraser tool, replay the stroke as a normal left
// button stroke, then switch back to the previous tool when the pen lifts.
// Two quick taps are Undo; holding the second press opens the scratchpad
// history menu.
(() => {
  const RIGHT = 2, ERASER_END = 5;
  const BUTTONS_RIGHT = 2, BUTTONS_ERASER_END = 32;
  const TAP_MS = 300, TAP_PX = 8;          // a tap is shorter than this, and moves less
  const DOUBLE_MS = 400, DOUBLE_PX = 24;   // the second one follows this soon, this close
  const SCRUB_START_PX = 12;               // drag this far while holding to scrub and commit on release
  const MAX_HISTORY = 100;
  const debug = () => localStorage.getItem("kaStylusEraserDebug") === "1";
  const log = (...a) => debug() && console.log("[ka-stylus-eraser]", ...a);

  const synthetic = new WeakSet();
  // held: a second press, which is Undo if it stays a tap, erases if it moves,
  // and opens the history menu if held still for TAP_MS.
  // menu: the history menu is open while this press is still held.
  let session = null; // { pointerId, restore, ready, queue, ended, held, menu, timer }
  let down = null;    // the press under way, { x, y, at, moved, count }: how many shapes there were before it
  let tap = null;     // the last press, if it was a tap: down, with its end as at
  let lastEnd = 0;
  let lastWasErase = false;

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

  const isPenActive = () => {
    const pad = kaPad.state();
    if (pad) return pad.tool === "pen";
    const eraser = findEraser();
    if (!eraser || isActive(eraser)) return false;
    const tool = currentTool(eraser);
    return !!tool && (/\b(pen|pencil|draw|marker)\b/i.test(label(tool)) ||
      tool === toolbarOf(eraser).querySelector('[role="radio"]'));
  };

  const isEraseDown = (e) =>
    e.button === RIGHT || e.button === ERASER_END ||
    (e.buttons & (BUTTONS_RIGHT | BUTTONS_ERASER_END)) !== 0;

  const onDrawingSurface = (el) => el instanceof Element && !!el.closest("canvas, svg");

  // ---- scratchpad history tracker & floating menu ----
  const shapesGroup = () => document.querySelector("#drawing-area-shapes-group");
  const shapeEls = (group) => [...(group?.children ?? [])].filter((el) => el.localName !== "rect");
  // By number: an eraser that hits nothing still puts copies in the strokes' place. Its own box is a rect.
  const shapeCount = () => document.querySelectorAll("#drawing-area-shapes-group > :not(rect)").length;

  const history = (() => {
    let entries = [];       // [{ key, nodes: [{ node, values }], count }]
    let index = 0;
    let currentQKey = "";
    let currentRenderer = null;
    let observedGroup = null;
    let settleTimer = 0;
    let suppressing = false;
    let activePointers = new Set();

    // Open menu state
    let menu = null; // { startIndex, previewIndex, holding, anchorX, scrubbed, swallowUpId }

    function snapshot(group) {
      const els = shapeEls(group);
      const nodes = els.map((el) => {
        const copy = el.cloneNode(true);
        const values = [...el.querySelectorAll("textarea")].map((t) => t.value);
        copy.querySelectorAll("textarea").forEach((t, i) => { t.textContent = values[i]; });
        return { node: copy, values };
      });
      const key = nodes.map(({ node, values }) =>
        node.outerHTML + (values.length ? "\0" + values.join("\0") : "")
      ).join("\n");
      return { key, nodes, count: els.length };
    }

    function applySnapshot(group, snap) {
      const copies = snap.nodes.map(({ node, values }) => {
        const copy = node.cloneNode(true);
        copy.querySelectorAll("textarea").forEach((t, i) => { t.value = values[i]; });
        return copy;
      });
      group.replaceChildren(...copies);
    }

    function questionKey() {
      const progress = document.querySelector('[data-testid^="exercise-progress-"][data-testid$="-current"]');
      const idx = progress?.dataset.testid.match(/^exercise-progress-(\d+)-/)?.[1] ?? "";
      return `${location.pathname}#${idx}`;
    }

    function checkQuestion() {
      const group = shapesGroup();
      if (!group) return false;
      const qKey = questionKey();
      const renderer = document.querySelector(".perseus-renderer");
      if (qKey !== currentQKey || (renderer && currentRenderer && renderer !== currentRenderer)) {
        currentQKey = qKey;
        currentRenderer = renderer;
        entries = [snapshot(group)];
        index = 0;
        if (menu) closeMenu(false);
        return true;
      }
      if (renderer) currentRenderer = renderer;
      return false;
    }

    function record() {
      clearTimeout(settleTimer);
      settleTimer = 0;
      if (suppressing || menu) return;
      const group = shapesGroup();
      if (!group) return;
      if (checkQuestion()) return;
      if (!entries.length) { entries = [snapshot(group)]; index = 0; return; }
      const snap = snapshot(group);
      if (snap.key === entries[index].key) return;
      // Stepping back or forward (e.g. Khan Academy's Undo) keeps the rest of the history.
      if (index > 0 && snap.key === entries[index - 1].key) { index--; return; }
      if (index + 1 < entries.length && snap.key === entries[index + 1].key) { index++; return; }
      entries = entries.slice(0, index + 1);
      entries.push(snap);
      if (entries.length > MAX_HISTORY) entries.shift();
      index = entries.length - 1;
    }

    function scheduleRecord(ms = 80) {
      if (suppressing || menu) return;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (!activePointers.size) record();
      }, ms);
    }

    const groupObserver = new MutationObserver(() => scheduleRecord(80));

    function attach() {
      const group = shapesGroup();
      if (group !== observedGroup) {
        groupObserver.disconnect();
        observedGroup = group;
        if (group) {
          groupObserver.observe(group, {
            childList: true, subtree: true, characterData: true,
            attributes: true, attributeFilter: ["d", "x", "y", "width", "height", "transform"],
          });
          if (!checkQuestion() && !entries.length) {
            entries = [snapshot(group)];
            index = 0;
          }
        }
      } else if (group) {
        checkQuestion();
      }
      if (menu && (!group || !group.closest('[data-testid="drawing-area"]')?.getClientRects().length)) {
        closeMenu(true);
      }
    }

    kaObserve(attach);
    attach();

    window.addEventListener("input", (e) => {
      if (e.target instanceof Element && e.target.closest("#drawing-area-shapes-group")) scheduleRecord(150);
    }, { capture: true, signal: kaLifetime });

    window.addEventListener("pointerdown", (e) => {
      if (synthetic.has(e) || kaUnseen.has(e)) return;
      if (onDrawingSurface(e.target)) activePointers.add(e.pointerId);
    }, { capture: true, signal: kaLifetime });
    const releasePointer = (e) => {
      if (!activePointers.delete(e.pointerId)) return;
      if (!activePointers.size && !suppressing && !menu) scheduleRecord(60);
    };
    window.addEventListener("pointerup", releasePointer, { capture: true, signal: kaLifetime });
    window.addEventListener("pointercancel", releasePointer, { capture: true, signal: kaLifetime });

    const domKey = () => {
      const group = shapesGroup();
      return group ? snapshot(group).key : "";
    };
    const currentKey = () => entries[index]?.key ?? "";

    // Undo an accidental erase from the first tap of a double right click
    // without leaving that intermediate erase in our history.
    function undoAccidentalErase(t) {
      const group = shapesGroup();
      if (!group || !t) return false;
      const preKey = snapshot(group).key;
      const erased = shapeCount() < t.count || (t.beforeKey !== undefined && preKey !== t.beforeKey);
      if (!erased) return false;
      clearTimeout(settleTimer);
      settleTimer = 0;
      suppressing = true;
      if (entries.length > 1 && entries[index]?.key === preKey && entries[index - 1]?.key === t.beforeKey) {
        entries.pop();
        index--;
      }
      if (kaPad.canUndo()) kaPad.undo();
      else if (entries[index]?.key === t.beforeKey) applySnapshot(group, entries[index]);
      groupObserver.takeRecords();
      if (snapshot(group).key === t.beforeKey) {
        suppressing = false;
      } else {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          groupObserver.takeRecords();
          suppressing = false;
        }));
      }
      return true;
    }

    // ---- menu UI (shadow DOM) ----
    const host = document.createElement("div");
    host.setAttribute("data-ka-history", "");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${KaUI.css}
      :host { position: fixed; left: 0; top: 0; z-index: 2147483647; user-select: none; touch-action: none; }
      .panel { width: 320px; padding: 16px; }
      .head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
      .title { font-weight: 700; font-size: 16px; line-height: 20px; }
      .meta { color: #5f6167; font-variant-numeric: tabular-nums; font-size: 12px; line-height: 16px; }
      .controls { display: flex; align-items: center; gap: 8px; }
      input[type="range"] { flex: 1; min-width: 0; }
      .foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; min-height: 32px; }
      .hint { color: #5f6167; font-size: 12px; line-height: 16px; }
      .actions { display: flex; gap: 16px; margin-left: auto; }
    </style>
    <div class="panel popover" role="dialog" aria-label="Scratchpad history">
      <div class="head"><span class="title">History</span><span class="meta"></span></div>
      <div class="controls">
        <button type="button" class="step icon-button small" data-dir="-1" aria-label="Previous state">${KaUI.icon("left")}</button>
        <input type="range" min="0" max="0" value="0" aria-label="Scratchpad history">
        <button type="button" class="step icon-button small" data-dir="1" aria-label="Next state">${KaUI.icon("right")}</button>
      </div>
      <div class="foot">
        <span class="hint"></span>
        <div class="actions">
          <button type="button" class="cancel small tertiary">Cancel</button>
          <button type="button" class="done small primary">Done</button>
        </div>
      </div>
    </div>`;

    const panel = root.querySelector(".panel");
    const metaEl = root.querySelector(".meta");
    const slider = root.querySelector('input[type="range"]');
    const prevBtn = root.querySelector('[data-dir="-1"]');
    const nextBtn = root.querySelector('[data-dir="1"]');
    const hintEl = root.querySelector(".hint");
    const actionsEl = root.querySelector(".actions");
    const cancelBtn = root.querySelector(".cancel");
    const doneBtn = root.querySelector(".done");

    function renderMenu() {
      if (!menu) return;
      const max = Math.max(0, entries.length - 1);
      const cur = menu.previewIndex;
      const count = entries[cur]?.count ?? 0;
      const shapeText = count === 0 ? "Empty" : count === 1 ? "1 shape" : `${count} shapes`;
      metaEl.textContent = `${cur} of ${max}`;
      slider.setAttribute("aria-valuetext", shapeText);
      slider.style.setProperty("--fill", `${max ? 100 * cur / max : 0}%`);
      slider.max = String(max);
      slider.value = String(cur);
      slider.disabled = max === 0;
      prevBtn.disabled = cur <= 0;
      nextBtn.disabled = cur >= max;
      if (menu.holding) {
        hintEl.hidden = false;
        hintEl.textContent = max === 0 ? "No history yet" : "Drag left or right to scrub";
        actionsEl.hidden = true;
      } else {
        hintEl.hidden = max > 0;
        hintEl.textContent = "No history yet";
        actionsEl.hidden = false;
      }
    }

    function preview(targetIndex) {
      if (!menu) return;
      const max = Math.max(0, entries.length - 1);
      const next = Math.max(0, Math.min(max, targetIndex));
      if (next === menu.previewIndex) return;
      menu.previewIndex = next;
      const group = shapesGroup();
      if (group && entries[next]) {
        suppressing = true;
        applySnapshot(group, entries[next]);
        groupObserver.takeRecords();
        suppressing = false;
      }
      renderMenu();
    }

    function commit(targetIndex) {
      const group = shapesGroup();
      const startIndex = menu.startIndex;
      if (!group || !entries[targetIndex]) { index = targetIndex; return; }
      suppressing = true;
      if (targetIndex !== startIndex) {
        // Let Khan Academy snapshot the pre-jump state for its own Undo button.
        if (entries[startIndex] && isPenActive()) {
          applySnapshot(group, entries[startIndex]);
          kaPressPen(group);
        }
        applySnapshot(group, entries[targetIndex]);
        // Re-attach Khan Academy's handlers on restored text notes.
        const hasNotes = [...group.children].some((el) => el.localName === "foreignObject");
        if (hasNotes && isPenActive() && kaPad.canUndo()) {
          kaPressPen(group);
          kaPad.undo({ unseen: true });
        }
      } else if (domKey() !== entries[startIndex].key) {
        applySnapshot(group, entries[startIndex]);
      }
      groupObserver.takeRecords();
      index = targetIndex;
      suppressing = false;
    }

    function closeMenu(apply) {
      if (!menu) return;
      const target = apply ? menu.previewIndex : menu.startIndex;
      commit(target);
      menu = null;
      host.remove();
    }

    prevBtn.addEventListener("click", () => preview(menu.previewIndex - 1));
    nextBtn.addEventListener("click", () => preview(menu.previewIndex + 1));
    slider.addEventListener("input", () => preview(+slider.value));
    cancelBtn.addEventListener("click", () => closeMenu(false));
    doneBtn.addEventListener("click", () => closeMenu(true));
    panel.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); });

    // Outside click/tap commits and closes; on the drawing surface it is swallowed
    // so dismissing doesn't leave a stray dot.
    function onOutsidePointer(e) {
      if (!menu || menu.holding) return;
      if (e.type === "pointerdown") {
        if (e.composedPath().includes(host)) return;
        const onPad = onDrawingSurface(e.target);
        closeMenu(true);
        if (onPad) {
          e.preventDefault();
          e.stopImmediatePropagation();
          swallowUpId = e.pointerId;
        }
      } else if (swallowUpId !== null && e.pointerId === swallowUpId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type === "pointerup" || e.type === "pointercancel") swallowUpId = null;
      }
    }
    let swallowUpId = null;

    function onKey(e) {
      if (!menu) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(false); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(true); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopImmediatePropagation(); preview(menu.previewIndex - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); e.stopImmediatePropagation(); preview(menu.previewIndex + 1); }
      else if (e.key === "Home") { e.preventDefault(); e.stopImmediatePropagation(); preview(0); }
      else if (e.key === "End") { e.preventDefault(); e.stopImmediatePropagation(); preview(entries.length - 1); }
    }

    const cap = { capture: true, passive: false, signal: kaLifetime };
    for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onOutsidePointer, cap);
    window.addEventListener("keydown", onKey, cap);

    function open(x, y, { holding = true, skipRecord = false } = {}) {
      attach();
      if (!skipRecord) record();
      if (!entries.length) {
        const group = shapesGroup();
        if (group) { entries = [snapshot(group)]; index = 0; }
      }
      menu = { startIndex: index, previewIndex: index, holding, anchorX: x, scrubbed: false };
      renderMenu();
      if (!host.isConnected) document.documentElement.append(host);
      const { width, height } = panel.getBoundingClientRect();
      const pad = 12;
      const left = Math.max(pad, Math.min(innerWidth - width - pad, Math.round(x - width / 2)));
      const above = y - height - 18;
      const top = above >= pad ? Math.round(above) : Math.min(innerHeight - height - pad, Math.round(y + 18));
      host.style.left = `${left}px`;
      host.style.top = `${Math.max(pad, top)}px`;
    }

    function scrubMove(x) {
      if (!menu || !menu.holding || entries.length <= 1) return;
      const dx = x - menu.anchorX;
      if (!menu.scrubbed && Math.abs(dx) < SCRUB_START_PX) return;
      menu.scrubbed = true;
      const stepPx = Math.max(12, Math.min(32, 240 / (entries.length - 1)));
      preview(menu.startIndex + Math.round(dx / stepPx));
    }

    function scrubEnd(cancelled) {
      if (!menu) return;
      if (cancelled) return closeMenu(false);
      if (menu.scrubbed) return closeMenu(true);
      menu.holding = false;
      renderMenu();
    }

    function destroy() {
      clearTimeout(settleTimer);
      groupObserver.disconnect();
      if (menu) closeMenu(false);
      host.remove();
    }

    return {
      open, scrubMove, scrubEnd, undoAccidentalErase, record, domKey, currentKey,
      isOpen: () => !!menu,
      destroy,
    };
  })();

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

  // Pick the eraser. Returns what picks the tool from before again, null if it
  // was the eraser, or undefined if there is no eraser to be found.
  function pickEraser() {
    const pad = kaPad.state();
    if (pad) {
      if (pad.tool === "eraser") return null;
      kaPad.setTool("eraser");
      return () => kaPad.setTool(pad.tool);
    }
    const eraser = findEraser();
    if (!eraser) return undefined;
    if (isActive(eraser)) return null;
    const before = currentTool(eraser);
    eraser.click();
    return () => before?.click();
  }

  function start(events) {
    const restore = pickEraser();
    if (restore === undefined) { session = null; return log("no eraser found"); }
    swallow(events.at(-1));
    const alreadyErasing = !restore;
    session = { pointerId: events[0].pointerId, restore, ready: false, queue: events, ended: false };
    log("start", { alreadyErasing });
    const s = session;
    // Let the app re-render with the eraser selected before replaying the stroke.
    (alreadyErasing ? Promise.resolve() : nextFrame()).then(() => {
      s.ready = true;
      s.queue.splice(0).forEach(replay);
      if (s.ended) finish(s);
    });
  }

  function finish(s) {
    lastEnd = performance.now();
    lastWasErase = true;
    if (session === s) session = null;
    if (s.restore) setTimeout(s.restore, 0);
    log("end");
  }

  // If the first tap hit something, that was a step of its own: take it back too.
  function undo() {
    const t = tap;
    const erased = history.undoAccidentalErase(t);
    log("undo", { erased });
    kaPad.undo();
    tap = null;
    session = null;
    lastEnd = performance.now();
    lastWasErase = false;
    requestAnimationFrame(() => requestAnimationFrame(() => history.record()));
  }

  function openHistory() {
    if (!session?.held) return;
    const t = tap;
    const erased = history.undoAccidentalErase(t);
    log("history", { erased });
    tap = null;
    session.held = false;
    session.menu = true;
    session.queue.length = 0;
    const x = down.x, y = down.y;
    const show = () => {
      if (kaLifetime.aborted) return;
      history.open(x, y, { holding: !!session?.menu, skipRecord: erased });
    };
    if (!erased || history.domKey() === t.beforeKey) show();
    else requestAnimationFrame(() => requestAnimationFrame(show));
  }

  function onPointer(e) {
    if (synthetic.has(e)) return;
    if (history.isOpen() && !session?.menu) return;
    const now = performance.now();
    if (e.type === "pointerdown") {
      if (session) return;
      if (!isEraseDown(e) || !onDrawingSurface(e.target)) { tap = null; return; }
      const second = tap && now - tap.at < DOUBLE_MS && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < DOUBLE_PX && (kaPad.canUndo() || shapesGroup());
      if (!second) history.record();
      down = { x: e.clientX, y: e.clientY, at: now, moved: false, count: shapeCount(), beforeKey: history.currentKey() };
      if (!second) { tap = null; return start([e]); }
      swallow(e);
      session = { pointerId: e.pointerId, ready: false, queue: [e], ended: false, held: true, timer: 0 };
      session.timer = setTimeout(openHistory, TAP_MS);
      return;
    }
    if (!session || e.pointerId !== session.pointerId) return;
    if (session.menu) {
      swallow(e);
      if (e.type === "pointermove") history.scrubMove(e.clientX);
      else if (e.type === "pointerup" || e.type === "pointercancel") {
        session = null;
        lastEnd = now;
        lastWasErase = false;
        history.scrubEnd(e.type === "pointercancel");
      }
      return;
    }
    down.moved ||= Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_PX;
    const isTap = e.type === "pointerup" && !down.moved && now - down.at < TAP_MS;
    if (session.held) {
      if (isTap) { clearTimeout(session.timer); swallow(e); return undo(); }
      if (e.type === "pointercancel") { clearTimeout(session.timer); tap = null; session = null; return; }
      if (e.type === "pointermove" && !down.moved) return forward(e);
      clearTimeout(session.timer);
      tap = null;
      start([...session.queue, e]);
    } else forward(e);
    if (e.type === "pointerup" || e.type === "pointercancel") {
      if (isTap) tap = { ...down, at: now };
      if (!session) return;
      session.ended = true;
      if (session.ready) finish(session);
    }
  }

  // Compatibility mouse events that follow the pointer events.
  function onMouse(e) {
    if (synthetic.has(e)) return;
    if (session?.menu) return swallow(e);
    const recent = performance.now() - lastEnd < 400;
    if (session) forward(e);
    else if (recent && e.type === "mouseup") { swallow(e); if (lastWasErase) replay(e); }
  }

  function onMenu(e) {
    if (session || performance.now() - lastEnd < 400 ||
        (e.type === "contextmenu" && onDrawingSurface(e.target) && (kaPad.state() || findEraser()))) swallow(e);
  }

  const opts = { capture: true, passive: false, signal: kaLifetime };
  for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(t, onPointer, opts);
  for (const t of ["mousedown", "mousemove", "mouseup"]) window.addEventListener(t, onMouse, opts);
  for (const t of ["contextmenu", "auxclick"]) window.addEventListener(t, onMenu, opts);
  kaLifetime.addEventListener("abort", () => { clearTimeout(session?.timer); history.destroy(); });
})();

// Starting a pen stroke on the exercise while the scratchpad is closed opens
// it, then replays the stroke onto the scratchpad so the first line isn't lost.
// In focus mode a mouse or touch press on the exercise, outside an input or
// button, does the same; but a finger on a question taller than the screen
// scrolls it. A press near an answer field, or heading for one, opens nothing.
(() => {
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-stylus-eraser]", ...a);
  const INTERACTIVE = 'a, button, input, textarea, select, label, [contenteditable=""], [contenteditable="true"], ' +
    '[role="button"], [role="radio"], [role="checkbox"], [role="textbox"], [role="link"], [role="menuitem"], ' +
    '[role="option"], [role="slider"], [role="tab"], .mq-editable-field, ' +
    // A multiple-choice option selects on a click anywhere in its row, text included.
    '[data-widget="radio"] li, ' +
    // A number line puts its dot wherever it is pressed.
    '.perseus-widget-interactive-number-line .graphie, ' +
    // The problem feed's bar and buttons (feed.js), the notice of tabs.js, and dictate.js's Retry.
    '[data-ka-feed], [data-ka-strip], [data-ka-feed-launch], [data-ka-tabs], [data-ka-dictate], [data-ka-history], [data-ka-prev], [data-ka-prev-modal], [data-ka-ztable], [data-ka-ztable-window], [data-ka-calculator], [data-ka-space], [data-ka-restart]';

  // Graph points, number lines, bars and sorting cards are bare elements with
  // no role: their cursor tells that they can be dragged or clicked, or that a
  // press adds a point (crosshair).
  const draggable = (el) => /grab|move|pointer|resize|crosshair/.test(getComputedStyle(el).cursor);

  // A press that just misses an answer field, or that comes while the pointer
  // is on its way to one, was meant for the field.
  const FIELDS = 'input:not([type="hidden"], [type="radio"], [type="checkbox"]), textarea, select, ' +
    '[contenteditable=""], [contenteditable="true"], [role="textbox"], .mq-editable-field';
  const NEAR_PX = 24;     // this close to a field counts as on it
  const TRAIL_MS = 100;   // the speed is measured over this long before the press
  const PREDICT_MS = 150; // and carried on for this long after it
  let trail = [];         // the pointer's latest positions, { id, x, y, t }
  function track(e) {
    const t = kaSamples.get(e) ?? e.timeStamp;
    trail = trail.filter((p) => p.id === e.pointerId && t - p.t <= TRAIL_MS);
    trail.push({ id: e.pointerId, x: e.clientX, y: e.clientY, t });
  }
  // Does the line from (x, y) to (x + dx, y + dy) touch the box grown by pad?
  function touches(box, pad, x, y, dx = 0, dy = 0) {
    let from = 0, to = 1;
    for (const [at, d, lo, hi] of [[x, dx, box.left - pad, box.right + pad], [y, dy, box.top - pad, box.bottom + pad]]) {
      if (!d) { if (at < lo || at > hi) return false; continue; }
      const a = (lo - at) / d, b = (hi - at) / d;
      from = Math.max(from, Math.min(a, b)); to = Math.min(to, Math.max(a, b));
    }
    return from <= to;
  }
  function aimedAtField(e) {
    const x = e.clientX, y = e.clientY;
    const start = trail.find((p) => p.id === e.pointerId && e.timeStamp - p.t <= TRAIL_MS);
    const ms = start ? e.timeStamp - start.t : 0;
    // Too short a time gives no usable speed.
    const ahead = ms >= 8 ? PREDICT_MS / ms : 0;
    const dx = ahead && (x - start.x) * ahead, dy = ahead && (y - start.y) * ahead;
    return [...(exerciseEl() ?? document).querySelectorAll(FIELDS)].some((el) =>
      [...el.getClientRects()].some((box) => touches(box, NEAR_PX, x, y) || touches(box, 0, x, y, dx, dy)));
  }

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
    // A cancelled one has no position: the stroke ends where it got to.
    if (e.type === "pointercancel") e = clone(stroke.last, PointerEvent, "pointerup");
    stroke.last = e;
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

  // Or the browser takes the finger for scrolling and cancels the stroke. On
  // the element itself: it may leave the page as the scratchpad opens, and the
  // finger's events still go to it.
  function keepTouch(el) {
    const keep = (e) => { if (e.cancelable) e.preventDefault(); };
    for (const t of ["touchstart", "touchmove"]) el.addEventListener(t, keep, { passive: false });
    for (const t of ["touchend", "touchcancel"]) el.addEventListener(t, () => { for (const t of ["touchstart", "touchmove"]) el.removeEventListener(t, keep); }, { once: true });
  }

  // Android settles whether a touch can be kept from scrolling as it lands, by
  // whether anything listens: keepTouch's own listeners come too late for that.
  window.addEventListener("touchstart", () => {}, { capture: true, passive: false, signal: kaLifetime });

  // Open the scratchpad and replay onto it the stroke these events began.
  function openWith(toggle, events) {
    const s = stroke = { pointerId: events[0].pointerId, target: null, ready: false, queue: events, ended: false };
    log("opening scratchpad", toggle);
    if (events[0].pointerType === "touch") keepTouch(events[0].target);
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
    if (e.type === "pointermove") track(e);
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
      if (scratchpadOpen() || aimedAtField(e)) return;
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

// Focus mode while answering practice questions: the left content list closes
// and the top bars hide. It starts once a question shows (or on "Let's go") and
// ends on the summary page (or anywhere without a question). The tablet's
// second express key toggles it; turned off, a "Focus" button turns it back on.
// It never makes the page or the window fullscreen: that's up to the user.
(() => {
  if (window !== window.top) return;
  const FOCUS = "ka-stylus-focus";
  // When the user puts the window in fullscreen, macOS slides its menu bar and
  // the window's title bar over the page while the pointer is at the top edge.
  // The question has that much room above it, which scrolls away with it (less
  // under one of feed.js's strips, which is part of that room), and
  // the whole page moves down while the bars are there (see watchBars).
  const MAC_BARS_PX = 62, BARS = "ka-stylus-mac-bars";
  const html = document.documentElement;
  const style = document.createElement("style");
  style.textContent = `html.${FOCUS} #top-header-container,
html.${FOCUS} div:has(> [role="status"][aria-label="Notification Banner"]),
html.${FOCUS} section.stp-animated-banner,
html.${FOCUS} #content-library-content-panel header:has([data-testid="content-library-content-title"]) { display: none !important; }
html.${FOCUS} #content-library-content-panel .exercise-chrome-content-for-mobile-zoom { padding-top: ${MAC_BARS_PX}px !important; }
html.${FOCUS}.${KaUI.STRIP} #content-library-content-panel .exercise-chrome-content-for-mobile-zoom { padding-top: ${MAC_BARS_PX - KaUI.STRIP_PX}px !important; }
html.${FOCUS} #content-library-content-panel .exercise-chrome-content-for-mobile-zoom > div { border-top-color: transparent !important; }
html.${FOCUS}.${BARS} { overflow: hidden !important; }
html.${FOCUS}.${BARS} body { min-height: 100vh; transform: translateY(var(--${BARS})); }
#ka-stylus-focus-button { all: unset; box-sizing: border-box; position: relative; flex: none; display: inline-grid; place-items: center; width: 40px; height: 40px;
  border-radius: 4px; color: #1865f2; cursor: pointer; }
#ka-stylus-focus-button svg { width: 24px; height: 24px; }
#ka-stylus-focus-button:hover, #ka-stylus-focus-button:focus-visible { box-shadow: inset 0 0 0 2px #1865f2; }
#ka-stylus-focus-button:active { background: #edf3fe; color: #1b50b3; }
#ka-stylus-focus-button::before { content: attr(aria-label); position: absolute; left: 50%; bottom: 60px; padding: 10px 16px; background: #fff; border: 1px solid #dbdcdd; border-radius: 4px;
  box-shadow: 0 4px 8px rgba(33, 36, 44, .16); font: 16px/20px ${KaUI.FONT}; color: #21242c; white-space: nowrap; transform: translateX(-50%); visibility: hidden; }
#ka-stylus-focus-button::after { content: ""; position: absolute; left: 50%; bottom: 52px; width: 17px; height: 17px; margin-left: -8.5px; box-sizing: border-box; background: #fff; border: solid #dbdcdd; border-width: 0 1px 1px 0;
  transform: rotate(45deg); clip-path: polygon(100% 0, 100% 100%, 0 100%); visibility: hidden; }
#ka-stylus-focus-button:is(:hover, :focus-visible)::before, #ka-stylus-focus-button:is(:hover, :focus-visible)::after { visibility: visible; transition: visibility 0s .1s; }`;

  // Shown after the user turns focus mode off during a question.
  const button = document.createElement("button");
  button.id = "ka-stylus-focus-button";
  button.type = "button";
  button.innerHTML = KaUI.icon("focus");
  button.setAttribute("aria-label", "Focus mode");
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    optedOut = false;
    button.remove();
    enter();
  });

  const visible = (el) => el && el.getClientRects().length > 0;
  // The dots, too: while an answer is sent, Check is a spinner without a name.
  const QUESTION_BUTTONS = '[data-testid="exercise-check-answer"], [data-testid="exercise-next-question"], [data-testid^="exercise-progress-"]';
  const inQuestion = () => [...document.querySelectorAll(QUESTION_BUTTONS)].some(visible);
  const isLetsGo = (el) => {
    const button = el instanceof Element && el.closest('button, a, [role="button"]');
    return !!button && /^let['’]s go!?$/i.test(button.textContent.trim());
  };

  let active = false;      // focus mode on
  let optedOut = false;    // the user turned it off during this practice
  let closedSidebar = false;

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
  }

  // Tablet key: turn focus mode off (the Focus button then shows) or on. It's
  // for answering questions: elsewhere the key does nothing.
  function toggle() {
    if (!active && !inQuestion() && Date.now() > lastQuestionAt + GRACE_MS) return;
    if (active) { exit(); optedOut = true; }
    else { optedOut = false; enter(); }
    update();
  }

  chrome.runtime?.onMessage.addListener((msg) => { if (msg?.tabletButton === "second") toggle(); });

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
    if (top && active && matchMedia("(display-mode: fullscreen)").matches) {
      html.style.setProperty(`--${BARS}`, `${coveredPx()}px`);
      html.classList.add(BARS);
    } else if (e.type === "pointermove" && e.clientY > coveredPx()) html.classList.remove(BARS);
  }
  for (const t of ["pointermove", "pointerout"]) window.addEventListener(t, watchBars, { capture: true, passive: true, signal: kaLifetime });

  const capture = { capture: true, signal: kaLifetime };

  // The question buttons vanish briefly between questions, and right after
  // "Let's go" the first question hasn't rendered yet: only end focus mode
  // once no question has shown for a while.
  const GRACE_MS = 2000;
  let lastQuestionAt = 0, queued = false, recheck = 0;
  window.addEventListener("click", (e) => {
    if (!isLetsGo(e.target)) return;
    lastQuestionAt = Date.now() + 3000;
    if (e.isTrusted && !active) { optedOut = false; enter(); }
  }, capture);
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

  // In the footer, left of the microphone, Skip and Check.
  function placeButton() {
    const slot = KaUI.footerSlot();
    if (!slot) { if (!button.isConnected) document.body.append(button); return; }
    if (button.parentElement === slot.parentElement) return;
    const mic = slot.parentElement.querySelector(":scope > [data-ka-dictate]");
    (mic ?? slot).before(button);
  }

  function update() {
    queued = false;
    clearTimeout(recheck);
    const asking = inQuestion();
    if (asking && optedOut) { addStyle(); placeButton(); }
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

// Keep the scratchpad aligned vertically with the question when the exercise
// grows taller (after answering, showing rationales, or opening hints): Khan
// Academy shifts #drawing-area-shapes-group down by half of the height change,
// even though the question stays at the top. Counter-shift every existing shape
// by -dy so old strokes stay where they were drawn and new strokes match them.
// The line being drawn waits until the pen lifts: Khan Academy still adds to it,
// from points it remembers.
(() => {
  const ROUND = (n) => Math.round(n * 100) / 100;
  function groupY(group) {
    const list = group?.transform?.baseVal;
    let y = 0;
    for (let i = 0; i < (list?.numberOfItems ?? 0); i++) y += list.getItem(i).matrix.f;
    return y;
  }
  function shiftY(el, dy) {
    if (el.localName === "rect") return;
    if (el.localName === "foreignObject") {
      const y = parseFloat(el.getAttribute("y"));
      if (Number.isFinite(y)) el.setAttribute("y", ROUND(y + dy));
      return;
    }
    if (el.localName === "path") {
      const d = el.getAttribute("d");
      if (!d) return;
      let i = 0;
      el.setAttribute("d", d.replace(/-?(\d+\.?\d*|\.\d+)(e-?\d+)?/gi, (n) => ` ${ROUND(parseFloat(n) + (i++ % 2 ? dy : 0))}`));
      return;
    }
    for (const c of el.children) shiftY(c, dy);
  }

  let observed = null, lastY = 0;
  let pen = null; // { id, before, erases, line, dy } from pointerdown to pointerup: the last shape before it, its own, and the shift that waits
  const lastShape = () => [...observed?.children ?? []].filter((el) => el.localName !== "rect").at(-1);
  window.addEventListener("pointerdown", (e) => {
    pen = e.button === 0 && e.target instanceof Element && e.target.closest('[data-testid="drawing-area"] svg')
      ? { id: e.pointerId, before: lastShape(), erases: kaPad.state()?.tool === "eraser", line: null, dy: 0 } : null;
  }, { capture: true, signal: kaLifetime });
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, (e) => {
    if (e.pointerId !== pen?.id) return;
    const { line, dy } = pen;
    pen = null;
    if (line) setTimeout(() => shiftY(line, -dy)); // after Khan Academy has ended it
  }, { capture: true, signal: kaLifetime });
  const obs = new MutationObserver(() => {
    if (!observed) return;
    const y = groupY(observed), dy = y - lastY;
    lastY = y;
    if (Math.abs(dy) < 0.01) return;
    const shapes = [...observed.children].filter((el) => el.localName !== "rect");
    if (!shapes.length) return;
    if (pen && !pen.erases && shapes.at(-1) !== pen.before) {
      pen.line = shapes.pop();
      pen.dy += dy;
    }
    for (const el of shapes) shiftY(el, -dy);
  });

  function attach() {
    const g = document.querySelector("#drawing-area-shapes-group");
    if (g === observed) return;
    obs.disconnect();
    observed = g;
    lastY = groupY(g);
    if (g) obs.observe(g, { attributes: true, attributeFilter: ["transform"] });
  }
  kaObserve(attach);
  attach();
  kaLifetime.addEventListener("abort", () => obs.disconnect());
})();
