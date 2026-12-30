// Tells recorder.js what the calculators beside a question show: Desmos'
// (graphing, scientific or four-function, whichever the question comes with)
// and Khan Academy's own for loans. Runs in the page's own world: Khan Academy
// keeps the Desmos object to itself, in the React state behind its element.
(() => {
  if (window !== window.top) return;
  const RELOADED = "ka-stylus-eraser:reloaded", FLUSH = "ka-stylus-eraser:calculator-flush";
  const TICK_MS = 500, FRAME_MS = 150, IMAGE_MS = 500, SETTLE_MS = 400, WIDTH = 480, HEIGHT = 360;

  // On a small screen, and in a folded section, what's hidden still has its place.
  const isShown = (el) => el.checkVisibility({ visibilityProperty: true });

  // A calculator is read through:
  //   isOpen()       it's on the screen
  //   isMoving()     something in it is playing, so what it shows is on its way
  //   read()         { formulas, state }, as in recorder.js's calculator event
  //   picture()      its graph, or "" without one
  //   stop()         don't tell of changes any more

  const isCalculator = (v) => typeof v?.getState === "function" && typeof v.observeEvent === "function";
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

  function desmos(el, changed) {
    const calculator = findCalculator(el);
    if (!calculator) return null;
    // Only the graphing calculator has getExpressions, expressionAnalysis,
    // screenshot and observe. The others keep their results in their model.
    const valueOf = (id) => calculator.expressionAnalysis?.[id]?.evaluation?.value ?? calculator.controller?.model?._evaluations?.[id]?.typedConstantValue?.value;
    // The lines in order, each with what Desmos works out for it: a value, or
    // the parameters of a regression.
    function formulas(list) {
      const fitted = new Map(list.filter((x) => Object.values(x.regressionParameters ?? {}).some(Number.isFinite))
        .map((x) => [x.id, Object.fromEntries(Object.entries(x.regressionParameters).filter(([, v]) => Number.isFinite(v)))]));
      return (calculator.getExpressions?.() ?? list).filter((x) => x.latex || x.text || x.columns).map(({ id, latex, text, columns, color, hidden }) => {
        if (columns) return { table: columns.map((c) => ({ latex: c.latex ?? "", values: c.values ?? [] })), color: columns.at(-1)?.color };
        const value = valueOf(id), params = fitted.get(id);
        return { ...(latex ? { latex } : { text }), color, ...(hidden && { hidden }), ...(Number.isFinite(value) && { value }), ...(params && { params }) };
      });
    }
    calculator.observeEvent("change.kaStylusEraser", changed);
    calculator.observe?.("graphpaperBounds.kaStylusEraser", changed);
    return {
      isOpen: () => el.isConnected && isShown(el),
      isMoving: () => calculator.getState().expressions.list.some((x) => x.slider?.isPlaying),
      read() { const state = calculator.getState(); return { formulas: formulas(state.expressions.list), state }; },
      picture: () => calculator.screenshot?.({ width: WIDTH, height: HEIGHT, targetPixelRatio: 1 }) ?? "",
      stop() { calculator.unobserveEvent("change.kaStylusEraser"); calculator.unobserve?.("graphpaperBounds.kaStylusEraser"); },
    };
  }

  // Monthly payment, loan amount and time to pay off: a form each, in one
  // window. Those not in use are folded, with their numbers kept.
  const FORMS = "form#monthlyPayment, form#loanAmount, form#timeToPayOff";
  function financial(first, changed) {
    const forms = () => [...document.querySelectorAll(FORMS)];
    // "Loan Term: 4 Years", a line for each field, then the result's.
    function lines(form) {
      const fields = [...form.querySelectorAll("input")].filter((input) => input.value);
      if (!fields.length) return [];
      const unit = form.querySelector('[role="combobox"], select');
      const unitOf = (input) => unit && input.id.includes("loanTerm") ? ` ${(unit.selectedOptions?.[0] ?? unit).textContent.trim()}` : "";
      const [name, result] = [...(form.querySelector("output")?.children ?? [])].map((x) => x.textContent.replace(/\u200b/g, "").trim());
      return [...fields.map((input) => `${input.labels?.[0]?.textContent.trim()}: ${input.value}${unitOf(input)}`),
        ...(result && result !== "$" ? [`${name}: ${result}`] : [])].map((text) => ({ text }));
    }
    const seen = new MutationObserver(changed);
    for (const form of forms()) {
      form.addEventListener("input", changed);
      seen.observe(form, { subtree: true, childList: true, characterData: true });
    }
    return {
      isOpen: () => first.isConnected && forms().some(isShown),
      isMoving: () => false,
      read: () => ({ formulas: forms().flatMap(lines) }),
      picture: () => "",
      stop() { seen.disconnect(); for (const form of forms()) form.removeEventListener("input", changed); },
    };
  }

  // Follows the calculator that `selector` finds. `which` goes with each of its
  // events: a question can have Desmos and the financial ones open at once.
  function follow(selector, connect, which) {
    let el = null, calculator = null;
    let shown = false, sent = "", image = "", imageAt = 0; // what recorder.js was told last
    let changedAt = 0, frame = 0, settling = 0;
    const isOpen = () => !!calculator?.isOpen();
    const tell = (detail) => document.dispatchEvent(new CustomEvent("ka-stylus-eraser:calculator", { detail: JSON.stringify({ ...detail, ...(which && { which }) }) }));

    // While it changes, a picture only now and then. Desmos draws and calculates
    // after telling of a change, so the last one is taken once it has settled.
    function record(settled) {
      const open = isOpen(), t = changedAt || Date.now(), closing = shown && !open;
      if (calculator && (open || (closing && changedAt))) {
        if (!settled && calculator.isMoving()) return;
        const { formulas, state } = calculator.read(), now = JSON.stringify([state?.graph, state?.expressions, formulas]);
        let picture = "";
        if (open && (settled || Date.now() - imageAt >= IMAGE_MS)) {
          picture = calculator.picture();
          imageAt = Date.now();
        }
        const redrawn = picture && picture !== image;
        if (now !== sent || redrawn || !shown) tell({ t, open: true, formulas, state, ...(redrawn && { image: picture }) });
        shown = true;
        sent = now;
        if (redrawn) image = picture;
      }
      if (closing) closed();
    }
    function closed() {
      shown = false;
      sent = image = "";
      tell({ t: Date.now(), open: false });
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
    return {
      flush() { if (settling || shown !== isOpen()) settle(); },
      // Khan Academy loads the calculator late, and can make a new one: the
      // next question's may be of another kind.
      tick() {
        const now = document.querySelector(selector);
        if (now !== el || (el && !calculator)) {
          calculator?.stop();
          if (shown) closed();
          el = now;
          calculator = el && connect(el, changed);
        }
        if ((calculator || shown) && isOpen() !== shown) settle();
      },
      stop() { clearTimeout(frame); clearTimeout(settling); calculator?.stop(); },
    };
  }

  const all = [follow('[data-testid="desmos-calculator"]', desmos), follow(FORMS, financial, "financial")];
  // recorder.js is about to leave the question: what's still waiting is this one's.
  const flush = () => all.forEach((c) => c.flush());
  document.addEventListener(FLUSH, flush);
  const tick = setInterval(() => all.forEach((c) => c.tick()), TICK_MS);
  // A hot reload starts a new copy (content.js).
  document.addEventListener(RELOADED, () => { clearInterval(tick); document.removeEventListener(FLUSH, flush); all.forEach((c) => c.stop()); }, { once: true });
})();
