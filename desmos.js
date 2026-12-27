// Tells recorder.js what the Desmos calculator beside a question shows. Runs
// in the page's own world: Khan Academy keeps the calculator's object to
// itself, in the React state behind its element.
(() => {
  if (window !== window.top) return;
  const CALCULATOR = '[data-testid="desmos-calculator"]', RELOADED = "ka-stylus-eraser:reloaded";
  const FLUSH = "ka-stylus-eraser:calculator-flush";
  const TICK_MS = 500, FRAME_MS = 150, IMAGE_MS = 500, SETTLE_MS = 400, WIDTH = 480, HEIGHT = 360;

  const isCalculator = (v) => typeof v?.getState === "function" && typeof v.observeEvent === "function" && typeof v.screenshot === "function";
  function findCalculator(el) {
    let fiber = el[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))];
    for (let up = 0; fiber && up < 15; up++, fiber = fiber.return) {
      for (let hook = fiber.memoizedState, n = 0; hook && n < 40; hook = hook.next, n++) {
        const found = [hook.memoizedState, hook.memoizedState?.current].find(isCalculator);
        if (found) return found;
      }
    }
    return null;
  }

  let el = null, calculator = null;
  let shown = false, sent = "", image = "", imageAt = 0; // what recorder.js was told last
  let changedAt = 0, frame = 0, settling = 0;
  const isOpen = () => !!el?.isConnected && el.getClientRects().length > 0;

  // The lines in order, each with what Desmos works out for it: a value, or
  // the parameters of a regression.
  function formulas(list) {
    const fitted = new Map(list.filter((x) => Object.values(x.regressionParameters ?? {}).some(Number.isFinite))
      .map((x) => [x.id, Object.fromEntries(Object.entries(x.regressionParameters).filter(([, v]) => Number.isFinite(v)))]));
    return calculator.getExpressions().filter((x) => x.latex || x.text || x.columns).map(({ id, latex, text, columns, color, hidden }) => {
      if (columns) return { table: columns.map((c) => ({ latex: c.latex ?? "", values: c.values ?? [] })), color: columns.at(-1)?.color };
      const value = calculator.expressionAnalysis?.[id]?.evaluation?.value, params = fitted.get(id);
      return { ...(latex ? { latex } : { text }), color, ...(hidden && { hidden }), ...(Number.isFinite(value) && { value }), ...(params && { params }) };
    });
  }

  const tell = (detail) => document.dispatchEvent(new CustomEvent("ka-stylus-eraser:calculator", { detail: JSON.stringify(detail) }));

  // While it changes, a picture only now and then. Desmos draws and calculates
  // after telling of a change, so the last one is taken once it has settled.
  function record(settled) {
    const open = isOpen(), t = changedAt || Date.now(), closing = shown && !open;
    if (calculator && (open || (closing && changedAt))) {
      const state = calculator.getState();
      if (!settled && state.expressions.list.some((x) => x.slider?.isPlaying)) return;
      const lines = formulas(state.expressions.list), now = JSON.stringify([state.graph, state.expressions, lines]);
      let picture = "";
      if (open && (settled || Date.now() - imageAt >= IMAGE_MS)) {
        picture = calculator.screenshot({ width: WIDTH, height: HEIGHT, targetPixelRatio: 1 });
        imageAt = Date.now();
      }
      const redrawn = picture && picture !== image;
      if (now !== sent || redrawn || !shown) tell({ t, open: true, formulas: lines, state, ...(redrawn && { image: picture }) });
      shown = true;
      sent = now;
      if (redrawn) image = picture;
    }
    if (closing) {
      shown = false;
      sent = image = "";
      tell({ t: Date.now(), open: false });
    }
  }
  function settle() {
    clearTimeout(frame);
    clearTimeout(settling);
    frame = settling = 0;
    record(true);
    changedAt = 0;
  }
  function changed() {
    changedAt = Date.now();
    frame ||= setTimeout(() => { frame = 0; record(false); }, FRAME_MS);
    clearTimeout(settling);
    settling = setTimeout(settle, SETTLE_MS);
  }
  // recorder.js is about to leave the question: what's still waiting is this one's.
  const flush = () => { if (settling || shown !== isOpen()) settle(); };
  document.addEventListener(FLUSH, flush);

  // Khan Academy loads the calculator late, and can make a new one.
  const tick = setInterval(() => {
    const now = document.querySelector(CALCULATOR);
    if (now !== el || (el && !calculator)) {
      forget();
      el = now;
      calculator = el && findCalculator(el);
      calculator?.observeEvent("change.kaStylusEraser", changed);
      calculator?.observe?.("graphpaperBounds.kaStylusEraser", changed);
    }
    if ((calculator || shown) && isOpen() !== shown) settle();
  }, TICK_MS);
  function forget() {
    calculator?.unobserveEvent("change.kaStylusEraser");
    calculator?.unobserve?.("graphpaperBounds.kaStylusEraser");
    calculator = null;
  }
  // A hot reload starts a new copy (content.js).
  document.addEventListener(RELOADED, () => { clearInterval(tick); clearTimeout(frame); clearTimeout(settling); document.removeEventListener(FLUSH, flush); forget(); }, { once: true });
})();
