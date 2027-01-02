// The scratchpad's tool, color and Undo for the other scripts (kaPad in
// content.js), without its "Drawing controls" menu: Khan Academy takes the
// menu's buttons off the page when it's closed. Runs in the page's own world.
// They come from the React context around the scratchpad. And the question's
// step-by-step solution for recorder.js, from its component. And lines that
// keep their shape when the page moves under the pen.
(() => {
  if (window !== window.top) return;
  const ASK = "ka-stylus-eraser:pad", ANSWER = "ka-stylus-eraser:pad-answer", RELOADED = "ka-stylus-eraser:reloaded";
  const SOLUTION = "ka-stylus-eraser:solution", SOLUTION_ANSWER = "ka-stylus-eraser:solution-answer", MAX_UP_SOLUTION = 35;
  const WRITE = "ka-stylus-eraser:write", RESTART = "ka-stylus-eraser:restart", MAX_UP_RESTART = 60;
  const TOOLS = ["pen", "text", "eraser"], MAX_UP = 15;

  const isControls = (v) => TOOLS.includes(v?.activeTool) && typeof v.setTool === "function" && typeof v.undo === "function";

  // React keeps two copies of each fiber, and an element may point to the one
  // from before the last change: go down again from the root, which knows.
  function current(fiber) {
    const path = [];
    for (let f = fiber; f; f = f.return) path.unshift(f);
    let at = path[0].stateNode?.current;
    for (const step of path.slice(1)) {
      at = at?.child;
      while (at && at !== step && at.alternate !== step) at = at.sibling;
    }
    return at;
  }

  function controls() {
    const el = document.querySelector('[data-testid="drawing-area"]');
    if (!el?.getClientRects().length) return null;
    let fiber = el[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))];
    for (let up = 0; fiber && up < MAX_UP; up++, fiber = fiber.return) {
      if (!isControls(fiber.memoizedProps?.value)) continue;
      const { value } = current(fiber)?.memoizedProps ?? {};
      return isControls(value) ? value : null;
    }
    return null;
  }

  // In a click React shows the change at once; outside one it may take longer
  // than the pen, whose stroke would still be the old tool's.
  function inClick(run) {
    const button = document.createElement("button");
    button.onclick = run;
    button.click();
  }

  function onAsk(e) {
    const { tool, undo } = JSON.parse(e.detail);
    let answer = null;
    try {
      const pad = controls();
      if (pad) {
        if (tool) inClick(() => pad.setTool(tool));
        if (undo) inClick(() => pad.undo());
        answer = { tool: pad.activeTool, color: pad.color };
      }
    } catch { /* Khan Academy has changed: the buttons are used instead */ }
    document.dispatchEvent(new CustomEvent(ANSWER, { detail: JSON.stringify(answer) }));
  }

  // Each step as { content, images }: Markdown, and the sizes of its pictures by
  // address. Until the answer is checked they're empty placeholders.
  function solution() {
    const el = document.querySelector(".perseus-renderer");
    let fiber = el?.[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))];
    for (let up = 0; fiber && up < MAX_UP_SOLUTION; up++, fiber = fiber.return) {
      if (!Array.isArray(fiber.memoizedProps?.item?.hints)) continue;
      const { hints } = (current(fiber) ?? fiber).memoizedProps.item;
      if (hints.some((h) => h.placeholder || typeof h.content !== "string")) return [];
      return hints.map((h) => {
        const images = { ...h.images };
        const content = h.content.replace(/\[\[☃ (image \d+)\]\]/g, (_, name) => {
          const { backgroundImage: { url, width, height } = {}, alt = "" } = h.widgets?.[name]?.options ?? {};
          if (!url) return "";
          images[url] = { width, height };
          return `![${alt.replace(/[[\]]/g, "")}](${url})`;
        });
        return { content, images };
      }).filter((h) => h.content.trim());
    }
    return [];
  }
  function onSolution() {
    let steps = [];
    try { steps = solution(); } catch { /* Khan Academy has changed: no solution */ }
    document.dispatchEvent(new CustomEvent(SOLUTION_ANSWER, { detail: JSON.stringify(steps) }));
  }

  // LaTeX at the cursor of a phone's answer field, which has no text box to
  // paste into. Taken (preventDefault) once it's in Khan Academy's state too.
  function onWrite(e) {
    try {
      let fiber = e.target[Object.keys(e.target).find((k) => k.startsWith("__reactFiber$"))];
      for (let up = 0; fiber && up < MAX_UP; up++, fiber = fiber.return) {
        const { mathField, props } = fiber.stateNode ?? {};
        if (typeof mathField?.getContent !== "function" || typeof props?.onChange !== "function") continue;
        mathField.mathField.write(e.detail);
        props.onChange(mathField.getContent(), () => {});
        return e.preventDefault();
      }
    } catch { /* Khan Academy has changed: dictate.js says it wasn't written */ }
  }

  // restart.js's button in "Don't give up yet!": the dialog is given what
  // starts the set over, and doesn't use it. preventDefault says it's there,
  // and with "go", that it's done.
  function onRestart(e) {
    try {
      const el = document.querySelector('[data-testid="block-restart-modal"]');
      let fiber = current(el[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))]);
      for (let up = 0; fiber && up < MAX_UP_RESTART; up++, fiber = fiber.return) {
        const { onStartOver } = fiber.memoizedProps ?? {};
        if (typeof onStartOver !== "function") continue;
        if (e.detail === "go") onStartOver();
        return e.preventDefault();
      }
    } catch { /* Khan Academy has changed: no button */ }
  }

  // Khan Academy keeps a line's points by their place on the scratchpad. When
  // the page moves in the middle of one, because something above the exercise
  // comes or goes, the next point would be that far off, and a long stroke
  // would join the two. Tell Khan Academy where the pen would be if it had moved
  // along: the line goes on from where it is now. Only this world sees that.
  const LINE = ["pointerdown", "pointermove", "pointerup", "pointercancel"];
  let line = null; // { id, x, y } the pen's line under way, and where the drawing was when it began
  const place = () => document.querySelector("#drawing-area-shapes-group")?.getScreenCTM();
  function onLine(e) {
    if (e.type === "pointerdown") {
      const at = e.button === 0 && e.target instanceof Element && e.target.closest('[data-testid="drawing-area"] svg') && place();
      let tool;
      try { tool = at && controls()?.activeTool; } catch { /* Khan Academy has changed: take it for the pen */ }
      line = at && tool !== "eraser" ? { id: e.pointerId, x: at.e, y: at.f } : null;
      return;
    }
    if (!line || e.pointerId !== line.id) return;
    const at = place(), { x, y } = line;
    if (e.type !== "pointermove") line = null;
    if (!at || (at.e === x && at.f === y)) return;
    for (const [keys, by] of [[["clientX", "pageX", "offsetX", "x"], at.e - x], [["clientY", "pageY", "offsetY", "y"], at.f - y]])
      for (const [key, value] of keys.map((key) => [key, e[key] + by])) Object.defineProperty(e, key, { value, configurable: true });
  }

  for (const type of LINE) window.addEventListener(type, onLine, true);
  document.addEventListener(WRITE, onWrite);
  document.addEventListener(RESTART, onRestart);
  document.addEventListener(ASK, onAsk);
  document.addEventListener(SOLUTION, onSolution);
  document.addEventListener(RELOADED, () => { document.removeEventListener(WRITE, onWrite); document.removeEventListener(RESTART, onRestart); document.removeEventListener(ASK, onAsk); document.removeEventListener(SOLUTION, onSolution); for (const type of LINE) window.removeEventListener(type, onLine, true); }, { once: true });
})();
