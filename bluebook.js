// In an AP course, the calculator of its exam in place of Khan Academy's: the
// Desmos one in College Board's Bluebook app, in a window like Bluebook's.
// Khan Academy's button still opens and closes it, so a question that comes
// without a calculator stays without. Runs in the page's own world, where Khan
// Academy has loaded Desmos.
(() => {
  if (window !== window.top) return;
  const RELOADED = "ka-stylus-eraser:reloaded", FLUSH = "ka-stylus-eraser:calculator-flush";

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
    .ka-bluebook { position: fixed; z-index: 1070; display: flex; flex-direction: column; box-sizing: border-box; background: #fff; border: 1px solid #c4c4c4; box-shadow: 0 4px 8px rgba(33, 36, 44, .16); font-family: Lato, sans-serif; }
    .ka-bluebook[hidden], .ka-bluebook [hidden] { display: none; }
    .ka-bluebook-bar { position: relative; flex: none; display: flex; align-items: center; height: ${BAR_PX}px; margin: -1px -1px 0; padding: 0 12px; background: #1e1e1e; color: #fff; cursor: grab; touch-action: none; user-select: none; }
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
    .ka-bluebook-grip { position: absolute; left: 50%; transform: translateX(-50%); }
    .ka-bluebook-bar .ka-bluebook-close { justify-content: center; width: 32px; height: 32px; margin: 0 2px 0 auto; }
    .ka-bluebook-desmos { flex: 1 1 auto; min-height: 0; }
    .ka-bluebook-resize { position: absolute; right: -12px; bottom: -12px; display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 24px; height: 24px; background: #fff; border: 1px solid #8c8c8c; border-radius: 50%; color: #1e1e1e; cursor: nwse-resize; touch-action: none; }
    .ka-bluebook-resize svg { display: block; fill: currentColor; }
    @media (max-width: ${PHONE_PX - 1}px) {
      .ka-bluebook { z-index: 1080 !important; border: 0; }
      .ka-bluebook-bar { margin: 0; cursor: default; }
      .ka-bluebook :is(.ka-bluebook-grip, .ka-bluebook-resize) { display: none; }
    }`;
  document.head.append(style);

  // From Phosphor (MIT), as Khan Academy's, but for Graphing's curve.
  const icon = (size, path) => `<svg width="${size}" height="${size}" viewBox="0 0 256 256" aria-hidden="true"><path d="${path}"/></svg>`;
  const ICONS = {
    graphing: `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M5 1V17M1 9H17M1 13C4 13 4 4 7.5 4S11 13 13.5 13S16 9 17 6" style="fill:none;stroke:currentColor;stroke-width:1.3"/></svg>`,
    scientific: icon(18, "M80 120h96a8 8 0 0 0 8-8V64a8 8 0 0 0-8-8H80a8 8 0 0 0-8 8v48a8 8 0 0 0 8 8Zm8-48h80v32H88Zm112-48H56a16 16 0 0 0-16 16v176a16 16 0 0 0 16 16h144a16 16 0 0 0 16-16V40a16 16 0 0 0-16-16Zm0 192H56V40h144ZM100 148a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm-80 40a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Z"),
    grip: `<svg class="ka-bluebook-grip" width="22" height="16" viewBox="0 0 22 16" aria-hidden="true">${[3, 11, 19].map((x) => [4, 12].map((y) => `<circle cx="${x}" cy="${y}" r="1.7"/>`).join("")).join("")}</svg>`,
    close: icon(20, "M205.66 194.34a8 8 0 0 1-11.32 11.32L128 139.31l-66.34 66.35a8 8 0 0 1-11.32-11.32L116.69 128 50.34 61.66a8 8 0 0 1 11.32-11.32L128 116.69l66.34-66.35a8 8 0 0 1 11.32 11.32L139.31 128Z"),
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

  // The window for an exam's kinds of calculator. Each keeps what's in it while
  // the other shows, and while the window is closed.
  function calculatorWindow(kinds, close) {
    const el = document.createElement("div"), several = kinds.length > 1;
    for (const [k, v] of Object.entries({ class: "ka-bluebook", "data-ka-calculator": "", role: "dialog", "aria-label": "Calculator" })) el.setAttribute(k, v);
    el.hidden = true;
    el.innerHTML = `<div class="ka-bluebook-bar">${several
      ? `<div class="ka-bluebook-kinds" role="group" aria-label="Calculator">${kinds.map((kind) => `<button type="button" data-kind="${kind}">${ICONS[kind]}${KINDS[kind].label}</button>`).join("")}</div>`
      : `<span class="ka-bluebook-name">Calculator</span>`}${ICONS.grip}<button type="button" class="ka-bluebook-close" aria-label="Close calculator">${ICONS.close}</button></div>
      ${kinds.map((kind) => `<div class="ka-bluebook-desmos" data-ka-desmos="${kind}" hidden></div>`).join("")}
      <div class="ka-bluebook-resize">${ICONS.resize}</div>`;
    const panes = [...el.querySelectorAll("[data-ka-desmos]")], shown = () => panes.find((p) => !p.hidden);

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

    // Desmos needs its place on the screen to start in, so a kind is made when it
    // first shows. On a slow connection the window is there before Desmos is.
    function show(kind) {
      if (shown() && shown().dataset.kaDesmos !== kind) document.dispatchEvent(new CustomEvent(FLUSH)); // desmos.js: what was just typed is the other's
      for (const pane of panes) pane.hidden = pane.dataset.kaDesmos !== kind;
      for (const b of el.querySelectorAll("[data-kind]")) b.setAttribute("aria-pressed", b.dataset.kind === kind);
      const pane = shown(), { make, options } = KINDS[kind];
      if (!window.Desmos) return;
      pane.kaCalculator ??= Desmos[make](pane, { ...options, accentColor: ACCENT }); // desmos.js reads it there
      // Not when Desmos comes late, and an answer is being typed by then.
      if (!document.activeElement?.matches("input, textarea") || el.contains(document.activeElement)) pane.kaCalculator.focusFirstExpression?.();
    }
    el.addEventListener("click", (e) => {
      const kind = e.target.closest("[data-kind]")?.dataset.kind;
      if (kind) show(kind);
      else if (e.target.closest(".ka-bluebook-close")) close();
    });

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
      remove() {
        removeEventListener("resize", refit);
        removeEventListener("pointerdown", pressed, true);
        for (const pane of panes) pane.kaCalculator?.destroy();
        el.remove();
      },
    };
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
  const seen = new MutationObserver(() => { if (findKhans() !== khans || (ours && ours.kinds !== examKinds()) || (window.Desmos && ours?.lacksDesmos())) sync(); });
  seen.observe(document.body, { subtree: true, childList: true });
  sync();

  // A hot reload starts a new copy (content.js).
  document.addEventListener(RELOADED, () => {
    seen.disconnect();
    replace(null);
    ours?.remove();
    style.remove();
  }, { once: true });
})();
