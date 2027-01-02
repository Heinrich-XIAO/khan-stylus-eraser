// In an AP course, the calculator of its exam in place of Khan Academy's: the
// Desmos one in College Board's Bluebook app, in a window like Bluebook's.
// Khan Academy's button still opens and closes it, so a question that comes
// without a calculator stays without. In the Android app (khan-app/), where Khan
// Academy has none, it's a page to the right of the question: a swipe along the
// bottom goes there and back. Runs in the page's own world, as Desmos does.
(() => {
  if (window !== window.top) return;
  const RELOADED = "ka-stylus-eraser:reloaded", FLUSH = "ka-stylus-eraser:calculator-flush";
  const QUESTION = "ka-stylus-eraser:question", SLIDE = "ka-stylus-eraser:slide"; // from and to recorder.js
  const app = typeof kaApp === "undefined" ? null : kaApp; // in the Android app (khan-app/bundle.py)

  // The settings of desmos.com/testing/collegeboard (looked up 2027-01-01).
  const KINDS = {
    graphing: { label: "Graphing", make: "GraphingCalculator", options: { images: false, folders: false, notes: false, links: false, defaultLogModeRegressions: true, keypadActivated: true } },
    scientific: { label: "Scientific", make: "ScientificCalculator", options: { links: false, brailleExpressionDownload: false } },
    fourFunction: { label: "Four-function", make: "FourFunctionCalculator", options: { links: false, brailleExpressionDownload: false } },
  };
  // What each exam has in 2027: apstudents.collegeboard.org/exam-policies-guidelines/calculator-policies.
  // By the course's address, such as /math/ap-calculus-ab, /science/ap-college-physics-1
  // or /science/ap-chemistry-beta. Not /math/get-ready-for-ap-calc, which has no exam.
  const EXAMS = [
    [/^(statistics|calculus|precalculus)\b/, ["graphing"]],
    [/^(chemistry|physics)\b/, ["graphing", "scientific"]],
    [/^(biology|environmental-science)\b/, ["scientific"]],
    [/^(macroeconomics|microeconomics|business)\b/, ["fourFunction"]],
  ];
  function examKinds() {
    const exam = location.pathname.match(/^\/[^/]+\/ap-(?:college-)?([^/]+)/)?.[1];
    return (exam && EXAMS.find(([course]) => course.test(exam))?.[1]) || null;
  }

  // Measured from Bluebook.
  const WIDTH_PX = 391, HEIGHT_PX = 644, BAR_PX = 42, ACCENT = "#384cc0";
  const MIN_WIDTH_PX = 320, MIN_HEIGHT_PX = 420, EDGE_PX = 16, FOOTER_PX = 66;
  const PHONE_PX = 600; // narrower, it fills the screen, as Khan Academy's does

  // In the page itself, not in a shadow root: Desmos' styles are the page's, and
  // recorder.js copies the window with them.
  const style = document.createElement("style");
  style.textContent = `
    [data-ka-replaced] { opacity: 0 !important; pointer-events: none !important; }
    .ka-bluebook { position: fixed; z-index: 1070; display: flex; flex-direction: column; box-sizing: border-box; background: #fff; box-shadow: 0 4px 8px rgba(33, 36, 44, .16); font-family: Lato, sans-serif; }
    .ka-bluebook[hidden], .ka-bluebook [hidden] { display: none; }
    .ka-bluebook-bar { position: relative; flex: none; display: flex; align-items: center; height: ${BAR_PX}px; padding: 0 12px; background: #1e1e1e; color: #fff; cursor: grab; touch-action: none; user-select: none; }
    .ka-bluebook-bar:active { cursor: grabbing; }
    .ka-bluebook-bar svg { display: block; flex: none; fill: currentColor; }
    .ka-bluebook-bar button { display: flex; align-items: center; margin: 0; padding: 0; border: 0; background: none; color: inherit; font: 700 12px/20px Lato, sans-serif; cursor: pointer; }
    .ka-bluebook-bar button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    .ka-bluebook-name { font-size: 16px; line-height: 20px; font-weight: 700; }
    .ka-bluebook-kinds { display: flex; border: 1px solid #8c8c8c; border-radius: 8px; }
    .ka-bluebook-bar .ka-bluebook-kinds button { gap: 3px; height: 29px; padding: 0 4px; }
    .ka-bluebook-kinds button:first-child { border-radius: 7px 0 0 7px; }
    .ka-bluebook-kinds button:last-child { border-radius: 0 7px 7px 0; }
    .ka-bluebook-bar .ka-bluebook-kinds button[aria-pressed="true"] { background: #fff; color: #1e1e1e; text-decoration: underline; }
    .ka-bluebook-grip { position: absolute; left: 50%; transform: translateX(calc(-50% + 4px)); }
    .ka-bluebook-bar .ka-bluebook-close { justify-content: center; width: 32px; height: 32px; margin: 0 2px 0 auto; }
    .ka-bluebook-desmos { flex: 1 1 auto; min-height: 0; }
    .ka-bluebook-resize { position: absolute; right: -12px; bottom: -12px; display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 24px; height: 24px; background: #fff; border: 1px solid #b0b0b0; border-radius: 50%; color: #000; cursor: nwse-resize; touch-action: none; }
    .ka-bluebook-resize svg { display: block; fill: currentColor; }
    @media (max-width: ${PHONE_PX - 1}px) {
      .ka-bluebook { z-index: 1080 !important; }
      .ka-bluebook-bar { cursor: default; }
      .ka-bluebook :is(.ka-bluebook-grip, .ka-bluebook-resize) { display: none; }
    }
    .ka-bluebook-slide { position: fixed; z-index: 1071; left: 0; top: 0; will-change: translate; }
    .ka-bluebook.ka-bluebook-page { position: relative; box-shadow: none; }
    .ka-bluebook-page[data-away] { visibility: hidden; }
    /* Light, as the app's dark mode turns the page's colors around. */
    .ka-bluebook-page .ka-bluebook-bar { height: 48px; padding: 0 16px; background: #fff; color: #21242c; }
    .ka-bluebook-page .ka-bluebook-bar .ka-bluebook-kinds button { padding: 0 8px; }
    .ka-bluebook-page .ka-bluebook-bar .ka-bluebook-kinds button[aria-pressed="true"] { background: #21242c; color: #fff; }
    [data-ka-swipe] { touch-action: none; }
    .ka-bluebook-dots { position: fixed; z-index: 1071; left: 50%; bottom: 3px; display: flex; gap: 6px; transform: translateX(-50%); pointer-events: none; }
    .ka-bluebook-dots button { box-sizing: border-box; width: 6px; height: 6px; margin: 0; padding: 0; border: 0; border-radius: 50%; background: #b8b9bb; }
    .ka-bluebook-dots button[aria-selected="true"] { background: #21242c; }`;
  document.head.append(style);

  // Drawn after Bluebook's. The cross is from Phosphor (MIT).
  const ICONS = {
    graphing: `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3.5 1V17M.5 13C4 13 4 6 7.5 6S10.5 12.5 13.5 12.5 16.5 9 17.5 5.5" style="fill:none;stroke:currentColor;stroke-width:1.1"/></svg>`,
    scientific: `<svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true"><path d="M.6 1.6H13.4V16.4H.6ZM3 4H11V7H3Z" style="fill:none;stroke:currentColor;stroke-width:1.2"/>${[3.2, 5.7, 8.2, 10.7].map((x) => [9.5, 11.8, 14.1].map((y) => `<circle cx="${x}" cy="${y}" r=".8"/>`).join("")).join("")}</svg>`,
    grip: `<svg class="ka-bluebook-grip" width="22" height="16" viewBox="0 0 22 16" aria-hidden="true">${[3, 11, 19].map((x) => [3.2, 12.8].map((y) => `<circle cx="${x}" cy="${y}" r="1.7"/>`).join("")).join("")}</svg>`,
    close: `<svg width="21" height="21" viewBox="0 0 256 256" aria-hidden="true"><path d="M205.66 194.34a8 8 0 0 1-11.32 11.32L128 139.31l-66.34 66.35a8 8 0 0 1-11.32-11.32L116.69 128 50.34 61.66a8 8 0 0 1 11.32-11.32L128 116.69l66.34-66.35a8 8 0 0 1 11.32 11.32L139.31 128Z"/></svg>`,
    resize: `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1H6L4.4 2.6 11.4 9.6 13 8V13H8L9.6 11.4 2.6 4.4 1 6Z"/></svg>`,
  };

  const clamp = (n, low, high) => Math.max(low, Math.min(n, high));

  // Follows a pointer from `handle` until it lifts: start(event) gives what each move does.
  function drag(handle, start) {
    handle.addEventListener("pointerdown", (down) => {
      if (down.button !== 0 || down.target.closest("button")) return;
      down.preventDefault(); // no text gets selected
      const move = start(), over = new AbortController(), only = (f) => (e) => { if (e.pointerId === down.pointerId) f(e); };
      handle.setPointerCapture(down.pointerId);
      handle.addEventListener("pointermove", only((e) => move(e.clientX - down.clientX, e.clientY - down.clientY)), { signal: over.signal });
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(type, only(() => over.abort()), { signal: over.signal });
    });
  }

  // An exam's kinds of calculator, in an element with a switch if there are two.
  // Each keeps what's in it while the other shows, and while the element is hidden.
  const kindSwitch = (kinds) => `<div class="ka-bluebook-kinds" role="group" aria-label="Calculator">${kinds.map((kind) => `<button type="button" data-kind="${kind}">${ICONS[kind]}${KINDS[kind].label}</button>`).join("")}</div>`;
  const placesFor = (kinds) => kinds.map((kind) => `<div class="ka-bluebook-desmos" data-ka-desmos="${kind}" hidden></div>`).join("");
  function calculators(kinds, html) {
    const el = document.createElement("div");
    for (const [k, v] of Object.entries({ class: "ka-bluebook", "data-ka-calculator": "", role: "dialog", "aria-label": "Calculator" })) el.setAttribute(k, v);
    el.innerHTML = html;
    const panes = [...el.querySelectorAll("[data-ka-desmos]")], shown = () => panes.find((p) => !p.hidden);

    // Desmos needs its place on the screen to start in, so a kind is made when it
    // first shows. On a slow connection the window is there before Desmos is.
    function show(kind, focus = true) {
      const switched = !!shown() && shown().dataset.kaDesmos !== kind, tell = () => { if (switched) document.dispatchEvent(new CustomEvent(FLUSH)); };
      tell(); // desmos.js: what was just typed is the other's
      for (const pane of panes) pane.hidden = pane.dataset.kaDesmos !== kind;
      for (const b of el.querySelectorAll("[data-kind]")) b.setAttribute("aria-pressed", b.dataset.kind === kind);
      const pane = shown(), { make, options } = KINDS[kind];
      if (!window.Desmos) return;
      pane.kaCalculator ??= Desmos[make](pane, { ...options, accentColor: ACCENT }); // desmos.js reads it there
      tell();
      // Not when Desmos comes late, and an answer is being typed by then.
      if (focus && (!document.activeElement?.matches("input, textarea") || el.contains(document.activeElement))) pane.kaCalculator.focusFirstExpression?.();
    }
    el.addEventListener("click", (e) => { const kind = e.target.closest("[data-kind]")?.dataset.kind; if (kind) show(kind); });
    // As new, for the next question. ready: the one that shows can be made right away.
    function reset(ready) {
      if (!panes.some((p) => p.kaCalculator)) return;
      for (const pane of panes) {
        pane.kaCalculator?.destroy();
        delete pane.kaCalculator;
        pane.replaceChildren();
      }
      if (ready) show(shown().dataset.kaDesmos, false);
      document.dispatchEvent(new CustomEvent(FLUSH)); // desmos.js: there's another to follow
    }
    return { el, kinds, shown, show, reset, destroy() { for (const pane of panes) pane.kaCalculator?.destroy(); el.remove(); } };
  }

  // Bluebook's window for them.
  function calculatorWindow(kinds, close) {
    const { el, shown, show, reset, destroy } = calculators(kinds, `<div class="ka-bluebook-bar">${kinds.length > 1 ? kindSwitch(kinds) : `<span class="ka-bluebook-name">Calculator</span>`}${ICONS.grip}<button type="button" class="ka-bluebook-close" aria-label="Close calculator">${ICONS.close}</button></div>
      ${placesFor(kinds)}
      <div class="ka-bluebook-resize">${ICONS.resize}</div>`);
    el.hidden = true;

    let box = null; // where it is, but on a phone: { x, y, width, height }
    function place(next) {
      const fit = (px, least, room) => clamp(px, Math.min(least, room), room);
      const width = fit(next.width, MIN_WIDTH_PX, innerWidth), height = fit(next.height, MIN_HEIGHT_PX, innerHeight);
      // It can go past the bottom, as far as its bar stays in reach.
      box = { x: clamp(next.x, 0, innerWidth - width), y: clamp(next.y, 0, innerHeight - BAR_PX), width, height };
      draw();
    }
    // On the element itself, not in the stylesheet: recorder.js's copy of it has a size of its own.
    function draw() {
      const at = innerWidth < PHONE_PX ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : box;
      Object.assign(el.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px`, height: `${at.height}px` });
    }
    // Above the exercise's footer, on the side with more room beside the question.
    function first() {
      const question = document.querySelector(".framework-perseus")?.getBoundingClientRect(), left = question && question.left > innerWidth - question.right + EDGE_PX;
      const bottom = innerHeight - FOOTER_PX - EDGE_PX, height = Math.min(HEIGHT_PX, bottom - EDGE_PX);
      return { x: left ? EDGE_PX : innerWidth - EDGE_PX - WIDTH_PX, y: bottom - height, width: WIDTH_PX, height };
    }
    const refit = () => { if (innerWidth < PHONE_PX) draw(); else place(box ?? first()); };
    addEventListener("resize", refit);
    // Over the Z-table (ztable.js) once it's used, and under it after any other press.
    const raise = (on) => { el.style.zIndex = on ? 1071 : ""; }, pressed = (e) => raise(el.contains(e.target));
    addEventListener("pointerdown", pressed, true);
    drag(el.querySelector(".ka-bluebook-bar"), () => { const from = box; return (dx, dy) => place({ ...from, x: from.x + dx, y: from.y + dy }); });
    drag(el.querySelector(".ka-bluebook-resize"), () => { const from = box; return (dx, dy) => place({ ...from, width: from.width + dx, height: from.height + dy }); });

    el.querySelector(".ka-bluebook-close").addEventListener("click", close);

    document.body.append(el);
    return {
      kinds,
      lacksDesmos: () => !el.hidden && !shown().kaCalculator,
      open() {
        if (!el.hidden && !(window.Desmos && this.lacksDesmos())) return;
        el.hidden = false;
        refit();
        raise(true);
        show(shown()?.dataset.kaDesmos ?? kinds[0]);
      },
      hide() { el.hidden = true; },
      reset() { reset(!el.hidden); },
      remove() {
        removeEventListener("resize", refit);
        removeEventListener("pointerdown", pressed, true);
        destroy();
      },
    };
  }

  // In the app: the calculator as a page to the right of the question, above
  // the exercise's footer. A finger along the footer moves both.
  const SLOP_PX = 10, SLIDE_MS = 300, FLICK = .3, RECENT_MS = 100; // FLICK: px/ms
  const LINE_PX = 2; // along the top of the footer, outside it
  const footer = () => document.getElementById("content-library-content-footer-portal");
  function calculatorPage(kinds) {
    const { el, shown, show, reset, destroy } = calculators(kinds, `${kinds.length > 1 ? `<div class="ka-bluebook-bar">${kindSwitch(kinds)}</div>` : ""}${placesFor(kinds)}`);
    el.classList.add("ka-bluebook-page");
    // What moves is around it, or recorder.js would take each step for a change of the calculator's look.
    const slide = document.createElement("div");
    slide.className = "ka-bluebook-slide";
    slide.append(el);
    const dots = document.createElement("div"); // which of the two is there, and for a screen reader the way to the other
    dots.className = "ka-bluebook-dots";
    dots.setAttribute("role", "tablist");
    dots.innerHTML = ["Question", "Calculator"].map((name) => `<button type="button" role="tab" aria-label="${name}"></button>`).join("");

    let bar = null; // the footer that's offered on, or null
    let at = 0;      // 0: the question, 1: the calculator, and between them on the way
    let moved = [];  // what moves with the question
    let slides = []; // the animations to where it comes to rest
    let finger = null, slidAt = -Infinity;
    const around = () => { // everything but the footer
      const found = [];
      for (let on = footer(); on && on !== document.body; on = on.parentElement) for (const other of on.parentElement.children) {
        const { width, height } = other.getBoundingClientRect();
        if (other !== on && other !== slide && other !== dots && width && height) found.push(other);
      }
      return found;
    };
    let told = 0;
    const tell = (to) => { if (to !== told) document.dispatchEvent(new CustomEvent(SLIDE, { detail: told = to })); };
    const now = () => 1 - (parseFloat(getComputedStyle(slide).translate) || 0) / innerWidth; // on its way
    const places = (to) => [[slide, (1 - to) * innerWidth], ...moved.map((m) => [m, -to * innerWidth])];
    function draw(to) {
      at = to;
      for (const [what, x] of places(to)) what.style.translate = `${x}px`;
    }
    function begin() {
      if (slides.length) { // caught on its way
        at = now();
        for (const a of slides.splice(0)) a.cancel();
      } else if (!moved.length) moved = around();
      el.removeAttribute("data-away");
      draw(at);
    }
    // At rest nothing is moved: what's fixed to the screen would be fixed to a moved part instead.
    function rest(to) {
      for (const a of slides.splice(0)) a.cancel();
      draw(to);
      for (const m of moved.splice(0)) m.style.translate = "";
      tell(to);
      el.toggleAttribute("data-away", !to);
      el.toggleAttribute("data-here", !!to); // recorder.js: it has come to its place
      [...dots.children].forEach((dot, i) => dot.setAttribute("aria-selected", i === to));
      if (!to && el.contains(document.activeElement)) document.activeElement.blur();
    }
    function slideTo(to) {
      begin();
      const from = places(at), ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : SLIDE_MS;
      draw(to);
      slides = from.map(([what, x]) => what.animate([{ translate: `${x}px` }, { translate: what.style.translate }], { duration: ms, easing: "cubic-bezier(.2, .8, .2, 1)" }));
      slides[0].onfinish = () => rest(to);
      const first = slides[0], step = () => { if (slides[0] === first) { tell(now()); requestAnimationFrame(step); } };
      requestAnimationFrame(step);
    }

    const over = new AbortController(), opts = { capture: true, signal: over.signal };
    // The keypad and the scratchpad's tools are in the footer's element too, above it.
    const onBar = (e) => !!bar?.contains(e.target) && e.clientY >= bar.getBoundingClientRect().top;
    addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || e.button !== 0 || !onBar(e)) return;
      finger = { id: e.pointerId, x: e.clientX, y: e.clientY, sliding: false, path: [{ t: e.timeStamp, x: e.clientX }] };
    }, opts);
    addEventListener("pointermove", (e) => {
      if (e.pointerId !== finger?.id) return;
      const dx = e.clientX - finger.x;
      if (!finger.sliding) {
        if (Math.hypot(dx, e.clientY - finger.y) < SLOP_PX) return;
        if (Math.abs(dx) < Math.abs(e.clientY - finger.y)) { finger = null; return; }
        begin();
        Object.assign(finger, { sliding: true, x: finger.x + Math.sign(dx) * SLOP_PX, from: at });
        bar.setPointerCapture(e.pointerId);
      }
      // The last stretch, for its speed; a phone that's busy tells of few places.
      finger.path = [...finger.path.filter((p, i, all) => i === all.length - 1 || e.timeStamp - p.t < RECENT_MS), { t: e.timeStamp, x: e.clientX }];
      draw(clamp(finger.from - (e.clientX - finger.x) / innerWidth, 0, 1));
      tell(at);
    }, opts);
    for (const type of ["pointerup", "pointercancel"]) addEventListener(type, (e) => {
      if (e.pointerId !== finger?.id) return;
      const { sliding, path } = finger, [first, last] = [path[0], path.at(-1)];
      finger = null;
      if (!sliding) return;
      slidAt = e.timeStamp;
      const speed = e.timeStamp - last.t < RECENT_MS && last.t > first.t ? (first.x - last.x) / (last.t - first.t) : 0;
      slideTo(Math.abs(speed) > FLICK ? +(speed > 0) : Math.round(at));
    }, opts);
    // A swipe that starts on Check doesn't press it. A press is about the question, so that comes back.
    addEventListener("click", (e) => {
      if (!bar?.contains(e.target)) return;
      if (e.isTrusted && e.timeStamp - slidAt < RECENT_MS) { e.preventDefault(); e.stopImmediatePropagation(); }
      else if (at) slideTo(0);
    }, opts);
    [...dots.children].forEach((dot, i) => dot.addEventListener("click", () => slideTo(i)));

    // Its size is on the element itself: recorder.js's copy of it has one of its own.
    function refit() {
      if (!bar?.isConnected) return;
      Object.assign(el.style, { width: `${innerWidth}px`, height: `${bar.getBoundingClientRect().top - LINE_PX}px` });
      app.keepEdges(bar.offsetHeight);
      if (!finger && !slides.length) rest(at);
    }
    const resized = new ResizeObserver(refit);
    addEventListener("resize", refit, { signal: over.signal });

    document.body.append(slide, dots);
    rest(0);
    return {
      kinds,
      // Whether the question is one for a calculator.
      offer(on) {
        const now = on ? footer() : null;
        if (now === bar) return;
        bar?.removeAttribute("data-ka-swipe");
        resized.disconnect();
        bar = now;
        dots.style.display = bar ? "" : "none";
        if (!bar) {
          finger = null;
          rest(0);
          return app.keepEdges(0);
        }
        bar.setAttribute("data-ka-swipe", "");
        resized.observe(bar);
        refit();
        if (!shown()) show(kinds[0], false); // once it has its size
      },
      reset() { reset(!!shown()); },
      remove() { this.offer(false); over.abort(); destroy(); slide.remove(); dots.remove(); },
    };
  }

  // Khan Academy's copy of Desmos, which its pages don't load on a phone (looked up 2027-01-01).
  const DESMOS = "https://cdn.kastatic.org/khanacademy/js/2e211b36b4c28da8-desmos-calculator.js";
  // "You might need: Calculator", above the question. The words are in the student's language.
  const NEEDED = 'img[src*="/exercise-solution-tools/calculator-icon"]';
  let page = null, needed = false; // calculatorPage(), and whether the question is one for a calculator
  function syncPage() {
    const kinds = examKinds(), before = needed;
    needed = !!(kinds && footer() && document.querySelector(NEEDED));
    if (page && page.kinds !== kinds) { page.remove(); page = null; }
    if (needed && window.Desmos) page ??= calculatorPage(kinds);
    else if (needed && !before) { // without it, such as offline, nothing is offered; the next question tries again
      const script = document.createElement("script");
      script.src = DESMOS;
      script.onload = syncPage;
      document.head.append(script);
    }
    page?.offer(needed);
  }

  let ours = null; // calculatorWindow(), once a course's first calculator was opened
  let khans = null; // Khan Academy's window: it stays on the page, hidden while it's closed

  // Ours takes its place: unseen and out of reach, it still tells whether it's open.
  function replace(dialog) {
    khans?.removeAttribute("data-ka-replaced");
    khans?.removeAttribute("inert");
    khans = dialog;
    changes.disconnect();
    if (!khans) return;
    khans.setAttribute("data-ka-replaced", "");
    khans.setAttribute("inert", "");
    // What hides it is a class of its own on a phone, and of the element around it on a larger screen.
    for (const el of [khans, khans.parentElement]) changes.observe(el, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
  }
  const findKhans = () => (examKinds() && document.querySelector('[data-testid="desmos-calculator"]')?.closest('[role="dialog"]')) || null;
  function sync() {
    const kinds = examKinds(), dialog = findKhans();
    if (dialog !== khans) replace(dialog);
    if (ours && ours.kinds !== kinds) { ours.remove(); ours = null; }
    if (!khans?.checkVisibility({ visibilityProperty: true })) return ours?.hide();
    ours ??= calculatorWindow(kinds, () => khans.querySelector("button").click()); // its first button closes it
    ours.open();
  }
  // Before the page is drawn again, so that Khan Academy's is never seen. Much
  // on the page changes, such as the scratchpad's strokes: only what matters here is looked into.
  const changes = new MutationObserver(sync);
  const seen = new MutationObserver(() => { if (app) syncPage(); if (findKhans() !== khans || (ours && ours.kinds !== examKinds()) || (window.Desmos && ours?.lacksDesmos())) sync(); });
  seen.observe(document.body, { subtree: true, childList: true });
  if (app) syncPage();
  sync();

  // What was worked out for one question isn't there for the next.
  const reset = () => { ours?.reset(); page?.reset(); };
  document.addEventListener(QUESTION, reset);

  // A hot reload starts a new copy (content.js).
  document.addEventListener(RELOADED, () => {
    document.removeEventListener(QUESTION, reset);
    seen.disconnect();
    replace(null);
    ours?.remove();
    page?.remove();
    style.remove();
  }, { once: true });
})();
