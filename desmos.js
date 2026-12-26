// Tells recorder.js what the Desmos calculator beside a question shows. Runs
// in the page's own world: Khan Academy keeps the calculator's object to
// itself, in the React state behind its element.
(() => {
  if (window !== window.top) return;
  const CALCULATOR = '[data-testid="desmos-calculator"]', RELOADED = "ka-stylus-eraser:reloaded";
  const TICK_MS = 500, SETTLE_MS = 400, WIDTH = 480, HEIGHT = 360;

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

  let el = null, calculator = null, sent = "", changedAt = 0, timer = 0;
  const isOpen = () => !!el?.isConnected && el.getClientRects().length > 0;

  // The formulas in order, each with the value Desmos works out for it.
  function formulas() {
    return calculator.getExpressions().filter((x) => x.latex || x.text).map(({ id, latex, text, color, hidden }) => {
      const value = calculator.expressionAnalysis?.[id]?.evaluation?.value;
      return { ...(latex ? { latex } : { text }), color, ...(hidden && { hidden }), ...(Number.isFinite(value) && { value }) };
    });
  }

  // Once open, everything it shows; closed, only that.
  function send() {
    clearTimeout(timer);
    timer = 0;
    const open = isOpen(), t = changedAt || Date.now();
    changedAt = 0;
    if (!open && (!sent || sent === "closed")) return;
    const { graph, expressions } = open ? calculator.getState() : {};
    const now = open ? JSON.stringify([graph, expressions]) : "closed";
    if (now === sent) return;
    sent = now;
    const detail = open ? { t, open, formulas: formulas(), image: calculator.screenshot({ width: WIDTH, height: HEIGHT, targetPixelRatio: 1 }) } : { t, open };
    document.dispatchEvent(new CustomEvent("ka-stylus-eraser:calculator", { detail: JSON.stringify(detail) }));
  }
  function changed() {
    changedAt = Date.now();
    clearTimeout(timer);
    timer = setTimeout(send, SETTLE_MS);
  }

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
    // Opened or closed; what changes in it is waited out.
    if ((calculator || sent) && !timer && isOpen() !== (!!sent && sent !== "closed")) send();
  }, TICK_MS);
  function forget() {
    calculator?.unobserveEvent("change.kaStylusEraser");
    calculator?.unobserve?.("graphpaperBounds.kaStylusEraser");
    calculator = null;
  }
  // A hot reload starts a new copy (content.js).
  document.addEventListener(RELOADED, () => { clearInterval(tick); clearTimeout(timer); forget(); }, { once: true });
})();
