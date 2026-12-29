// The scratchpad's tool, color and Undo for the other scripts (kaPad in
// content.js), without its "Drawing controls" menu: Khan Academy takes the
// menu's buttons off the page when it's closed. Runs in the page's own world.
// They come from the React context around the scratchpad.
(() => {
  if (window !== window.top) return;
  const ASK = "ka-stylus-eraser:pad", ANSWER = "ka-stylus-eraser:pad-answer", RELOADED = "ka-stylus-eraser:reloaded";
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
  document.addEventListener(ASK, onAsk);
  document.addEventListener(RELOADED, () => document.removeEventListener(ASK, onAsk), { once: true });
})();
