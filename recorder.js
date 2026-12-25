// Records every exercise question as the page showed it (question, chosen
// answer), the scratchpad drawing laid over it, whether each try was right,
// and a timeline of everything done on it (see track()).
// background.js stores it; viewer.html shows it; progress.js links it from the
// progress page.
(() => {
  if (window !== window.top || !chrome.runtime?.sendMessage) return;
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-history]", ...a);

  const q = (sel, root = document) => root.querySelector(sel);
  const exerciseSlug = () => location.pathname.match(/\/e\/([^/?#]+)/)?.[1];

  let session = null; // { id, slug, path, title, startedAt, updatedAt }
  let problem = null; // { id, sessionId, index, startedAt, updatedAt, attempts, html, width, left }
  let lastIndex = -1;

  // "exercise-progress-2-incorrect-current" -> { index: 2, status: "incorrect" }
  function currentProgress() {
    const el = q('[data-testid^="exercise-progress-"][data-testid$="-current"]');
    const m = el?.getAttribute("data-testid").match(/^exercise-progress-(\d+)-([a-z-]+?)-current$/);
    return m ? { index: +m[1], status: m[2] } : null;
  }

  const pageTitle = () => q('[data-testid="content-library-content-title"]')?.textContent.trim();
  // The element the scratchpad is positioned against: the exercise plus the
  // drawing on top of it.
  function captureRoot() {
    const area = q('[data-testid="drawing-area"]');
    if (!area) return null;
    let el = area.parentElement;
    while (el && el !== document.body && getComputedStyle(el).position === "static") el = el.parentElement;
    return el && el !== document.body ? { root: el, area } : { root: area.parentElement, area };
  }

  // The page's styles in cascade order: CSS text where readable, else the
  // stylesheet's URL (cross-origin CDN files).
  function pageStyles() {
    return [...document.styleSheets].map((sheet) => {
      try { return { css: [...sheet.cssRules].map((r) => r.cssText).join("\n"), media: sheet.media.mediaText }; }
      catch { return sheet.href ? { href: sheet.href, media: sheet.media.mediaText } : null; }
    }).filter(Boolean);
  }

  // Copy the live DOM with what the user typed/picked and what canvases show.
  function snapshot() {
    const found = captureRoot();
    if (!found) return null;
    const { root } = found;
    const clone = root.cloneNode(true);
    const pairs = (sel) => [root.querySelectorAll(sel), clone.querySelectorAll(sel)];

    const [liveInputs, cloneInputs] = pairs("input, textarea, select");
    liveInputs.forEach((el, i) => {
      const c = cloneInputs[i];
      if (el.type === "checkbox" || el.type === "radio") c.toggleAttribute("checked", el.checked);
      else if (el.tagName === "TEXTAREA") c.textContent = el.value;
      else if (el.tagName === "SELECT") [...c.options].forEach((o, j) => o.toggleAttribute("selected", el.options[j]?.selected));
      else c.setAttribute("value", el.value);
    });

    const [liveCanvases, cloneCanvases] = pairs("canvas");
    liveCanvases.forEach((el, i) => {
      const img = document.createElement("img");
      try { img.src = el.toDataURL(); } catch { return; }
      img.style.cssText = el.style.cssText;
      img.width = el.clientWidth; img.height = el.clientHeight;
      img.className = el.className;
      cloneCanvases[i].replaceWith(img);
    });

    clone.querySelectorAll("script, noscript").forEach((el) => el.remove());
    // The drawing is stored on its own (onDrawingChange); the viewer draws it
    // into this empty drawing area.
    const cloneArea = clone.querySelector('[data-testid="drawing-area"]');
    if (cloneArea) {
      cloneArea.replaceChildren();
      cloneArea.style.display = "none";
      cloneArea.style.pointerEvents = "none";
    }
    clone.style.position = "relative";
    clone.style.width = `${root.getBoundingClientRect().width}px`;
    // Wrap it in bare copies of its ancestors so CSS rules that depend on
    // them (".framework-perseus ...") still match, without their layout.
    let html = clone;
    for (let a = root.parentElement; a && a !== document.body; a = a.parentElement) {
      const wrap = a.cloneNode(false);
      wrap.removeAttribute("id");
      const vars = [...a.style].filter((k) => k.startsWith("--")).map((k) => `${k}:${a.style.getPropertyValue(k)};`).join("");
      wrap.style.cssText = vars + "display:block;position:static;margin:0;padding:0;border:0;width:auto;height:auto;max-width:none;overflow:visible;transform:none";
      wrap.append(html);
      html = wrap;
    }
    const attrs = (el) => Object.fromEntries([...el.attributes].filter((a) => a.name !== "style").map((a) => [a.name, a.value]));
    return { load: loadId, html: html.outerHTML, htmlAttrs: attrs(document.documentElement), bodyAttrs: attrs(document.body),
      width: Math.round(root.getBoundingClientRect().width), viewportWidth: innerWidth };
  }

  // Khan Academy keeps a half-done set over a reload, or when its exercise is
  // opened again: carry on the session recorded before, and the question with
  // its tries, instead of starting over with a copy of the question and no
  // tries. So every exercise that opens first asks for its last session.
  let stored = null; // { session, problems } of this exercise's last session
  let asked = "", recalled = ""; // the exercise asked for, and answered
  async function recall(slug) {
    asked = slug;
    const last = await chrome.runtime.sendMessage({ type: "history:latest", slug }).catch((e) => log("latest failed", e));
    if (kaLifetime.aborted || asked !== slug) return;
    stored = last;
    recalled = slug;
    ensureProblem();
    // What was drawn before this copy started, or while the extension reloaded.
    drawTimer ||= setTimeout(flushDrawingChange, 0);
  }

  function resume(slug, progress) {
    const prev = stored;
    stored = null;
    if (session?.slug === slug || !prev?.session || !progress) return false;
    if (progress.index < Math.max(...prev.problems.map((p) => p.index))) return false;
    const last = prev.problems.filter((p) => p.index === progress.index).sort((a, b) => a.startedAt - b.startedAt).at(-1) ?? null;
    // Tried before, but untried on the page: this is a new set.
    if (last?.attempts.length && progress.status === "incomplete") return false;
    if (problem) { settleShapes(); forgetShapes(); } // another exercise's
    session = prev.session;
    lastIndex = progress.index;
    problem = last && { ...last, left: false };
    log("resumed", session.id, problem?.id);
    if (problem) track("reload");
    return true;
  }

  function ensureSession(progress) {
    const slug = exerciseSlug();
    if (resume(slug, progress)) return session;
    const restart = progress && progress.index < lastIndex;
    if (!session || session.slug !== slug || restart) {
      const now = Date.now();
      session = {
        id: `${slug}-${now}`, slug, path: location.pathname, title: pageTitle() || slug,
        startedAt: now, updatedAt: now,
      };
      problem = null;
      log("new session", session.id);
    }
    if (progress) lastIndex = progress.index;
    return session;
  }

  let moving = false; // the problem feed is switching exercises: the page still shows the old one

  function ensureProblem() {
    const progress = currentProgress(), slug = exerciseSlug();
    if (moving || !slug || !progress) return null;
    if (recalled !== slug) { if (asked !== slug) recall(slug); return null; }
    ensureSession(progress);
    if (!problem || problem.index !== progress.index || problem.left) {
      // Shapes still showing belong to the question before.
      if (problem) settleShapes();
      forgetShapes();
      const now = Date.now();
      problem = { id: `${session.id}:${progress.index}:${now}`, sessionId: session.id, index: progress.index,
        startedAt: now, updatedAt: now, attempts: [], html: "", width: 0 };
      log("new problem", problem.id);
      track("shown");
    }
    return { progress };
  }

  function save(reason) {
    const found = ensureProblem();
    if (!found) return;
    const shot = snapshot();
    if (!shot) return;
    Object.assign(problem, shot);
    problem.updatedAt = session.updatedAt = Date.now();
    session.title = pageTitle() || session.title;
    log("save", reason, problem.id, problem.attempts);
    send(problem);
  }

  const send = (p) => chrome.runtime.sendMessage({ type: "history:save", session: { ...session, styles: { load: loadId, sheets: pageStyles() } }, problem: p })
    .catch((e) => log("save failed", e));

  // One message of a kind in flight per question; what comes meanwhile goes in
  // the next one, so a stroke's many updates don't queue up, and the last
  // state always lands.
  function sender(type, merge) {
    const unsent = new Map(); // problemId -> message fields
    let sending = false;
    const flush = () => {
      if (sending || !unsent.size) return;
      const [[id, fields]] = unsent;
      unsent.delete(id);
      sending = true;
      chrome.runtime.sendMessage({ type, ...fields })
        .catch((e) => log(type, "failed", e))
        .finally(() => { sending = false; flush(); });
    };
    return (id, value) => { unsent.set(id, merge(unsent.get(id), value)); flush(); };
  }
  const storeDrawing = sender("history:drawing", (_, drawing) => ({ drawing }));
  const storeEvent = sender("history:events", (prev, { problemId, sessionId, event }) =>
    ({ batch: { problemId, sessionId, events: [...(prev?.batch.events ?? []), event] } }));

  // The question's timeline, every event with its time (ms):
  //   shown                 the question appeared; reload: it came back, after a reload or later on
  //   hidden, visible       the tab was hidden, then shown again
  //   scratchpad {open}     the scratchpad was opened or closed
  //   tool {name, value}    a scratchpad tool, Undo, or a color ("Color", value) was picked
  //   stroke {end, tool, pointerType, button}   a press on the scratchpad, from t to end
  //   shape {op, id, html}  a drawn shape was added, changed (its state once the pen
  //                         lifted) or removed; t is when the change began
  //   answer {how, target, value}   the answer was clicked, typed ("input") or dragged ("press")
  //   check, result {status}, hint, skip, next, start-over, click {target}
  function track(type, data = {}, p = problem) {
    if (!p) return;
    const event = { t: Date.now(), type, ...data };
    log("event", type, data);
    storeEvent(p.id, { problemId: p.id, sessionId: p.sessionId, event });
  }

  // Check: the buttons tell the result. "Try again" means wrong, "Next
  // question" (or another label replacing "Check") means right.
  const visibleButton = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)].find((el) => el.getClientRects().length);

  function gradedStatus() {
    if (visibleButton("exercise-next-question")) return "correct";
    const label = visibleButton("exercise-check-answer")?.textContent.trim();
    if (!label || /^check/i.test(label)) return null;
    return /try again/i.test(label) ? "incorrect" : "correct";
  }

  let grading = null; // { look, stop } while waiting for a Check's result
  kaLifetime.addEventListener("abort", () => grading?.stop());
  function onCheck() {
    grading?.stop(); // pressed again before there was one: still one try
    // Checked before background.js answered with the last session: record the
    // try in a new one, rather than not at all.
    if (!moving && exerciseSlug()) recalled = asked = exerciseSlug();
    save("check");
    track("check");
    const p = problem;
    let tries = 0;
    const stop = () => { clearInterval(poll); grading = null; };
    const look = () => {
      const status = gradedStatus();
      if (!status && ++tries < 40) return;
      stop();
      if (!p || !status) return;
      p.attempts.push({ at: Date.now(), status });
      document.dispatchEvent(new CustomEvent("ka-stylus-eraser:graded", { detail: status })); // for feed.js
      track("result", { status }, p);
      if (p === problem) save("result"); else send(p);
    };
    const poll = setInterval(look, 150);
    grading = { look, stop };
  }

  // The result has to be read before a click takes it off the page. With none
  // by then, a later one is another try's.
  function settleGrading() {
    grading?.look();
    grading?.stop();
  }

  // Before moving on, save the question as it is and start a new one next time.
  function leave() {
    settleGrading();
    flushDrawingChange();
    settleShapes();
    save("leave");
    if (problem) problem.left = true;
    forgetShapes();
  }

  // The problem feed (feed.js) goes from one exercise to the next without a reload.
  document.addEventListener("ka-stylus-eraser:leave", () => { if (!moving && problem && !problem.left) leave(); moving = true; }, { signal: kaLifetime });
  document.addEventListener("ka-stylus-eraser:arrived", () => { moving = false; if (exerciseSlug()) ensureProblem(); }, { signal: kaLifetime });

  const describe = (el) =>
    el.getAttribute("data-testid") || el.getAttribute("aria-label") || el.textContent.trim().replace(/\s+/g, " ").slice(0, 80) || el.tagName.toLowerCase();
  const inDrawing = (el) => !!el.closest('[data-testid="drawing-area"]');
  // The question and its answer fields, without the scratchpad.
  const inQuestion = (el) => !inDrawing(el) && !!captureRoot()?.root.contains(el);
  const isTool = (el) => /\bTool$|^Undo$|^Drawing controls$/.test(el.getAttribute("aria-label") || "") || el.matches('input[type="color"]');
  const activeTool = () => [...document.querySelectorAll('[role="radio"][aria-checked="true"]')]
    .map((el) => el.getAttribute("aria-label")).find((l) => /\bTool$/.test(l || ""));

  window.addEventListener("click", (e) => {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest('button, a, [role="button"], [role="radio"], [role="checkbox"]');
    const id = btn?.getAttribute("data-testid");
    if (id === "exercise-check-answer" && /^check/i.test(btn.textContent.trim())) {
      onCheck();
    } else if (id === "exercise-check-answer") {
      settleGrading(); // Try again
    } else if (id === "exercise-next-question" || id === "start-over-button") {
      track(id === "start-over-button" ? "start-over" : "next");
      leave();
      if (id === "start-over-button") lastIndex = Infinity;
    } else if (id === "toggle-drawing-area" || id === "exercise-skip-button") {
      // Skip asks "Are you sure?" first, so it doesn't end the question. After a
      // miss the same button is Hints.
      settleGrading();
      save(id);
      if (id === "exercise-skip-button") track(/hint/i.test(btn.textContent) ? "hint" : "skip", { target: describe(btn) });
      else track("scratchpad", { open: btn.getAttribute("aria-pressed") !== "true" });
    } else if (btn && isTool(btn)) {
      if (!btn.matches('input[type="color"]')) track("tool", { name: btn.getAttribute("aria-label") });
    } else if (inDrawing(e.target)) {
      // A stroke: the pointer handlers record it.
    } else if (btn && /hint|help/i.test(describe(btn))) {
      track("hint", { target: describe(btn) });
    } else if (inQuestion(e.target)) {
      // A pen stroke that opened the scratchpad also clicks the question's text.
      const choice = btn || e.target.closest('label, input, select, [data-widget="radio"] li');
      if (choice && ensureProblem()) track("answer", { how: "click", target: describe(choice) });
    } else if (btn && e.isTrusted && isCurrent()) {
      track("click", { target: describe(btn) });
    }
  }, { capture: true, signal: kaLifetime });

  window.addEventListener("input", (e) => {
    const el = e.target;
    if (!(el instanceof Element) || inDrawing(el)) return;
    const value = el.isContentEditable ? el.textContent : el.value;
    if (el.matches('input[type="color"]')) track("tool", { name: "Color", value });
    else if (inQuestion(el) && ensureProblem()) track("answer", { how: "input", target: describe(el), value });
  }, { capture: true, signal: kaLifetime });

  // Strokes on the scratchpad, and drags on the question's graphs and number
  // lines. The stylus eraser (content.js) replays its stroke after picking
  // the eraser, so the replayed press is the one seen here.
  let stroke = null; // { pointerId, t, tool, pointerType, button }
  window.addEventListener("pointerdown", (e) => {
    if (!(e.target instanceof Element)) return;
    if (inDrawing(e.target)) {
      if (!ensureProblem()) return;
      stroke = { pointerId: e.pointerId, t: Date.now(), tool: activeTool(), pointerType: e.pointerType, button: e.button };
    } else if (e.target.closest("svg, canvas") && !e.target.closest("button, a, label, input") && inQuestion(e.target) && ensureProblem()) {
      track("answer", { how: "press", target: describe(e.target.closest("[data-testid], [aria-label]") || e.target) });
    }
  }, { capture: true, signal: kaLifetime });
  const endStroke = (e) => {
    if (!stroke || e.pointerId !== stroke.pointerId) return;
    const { t, pointerId, ...rest } = stroke;
    stroke = null;
    track("stroke", { ...rest, t, end: Date.now() });
    drawTimer ||= setTimeout(flushDrawingChange, 300);
  };
  window.addEventListener("pointerup", endStroke, { capture: true, signal: kaLifetime });
  window.addEventListener("pointercancel", endStroke, { capture: true, signal: kaLifetime });

  // The scratchpad's shapes, stored every time they change. Khan Academy
  // empties them when Next is clicked, while the old question still shows; the
  // click handler above has marked that question left by then, so the
  // emptying isn't taken for an erase.
  const shapesGroup = () => q('[data-testid="drawing-area"] #drawing-area-shapes-group');
  const drawingShapes = () => shapesGroup()?.innerHTML ?? "";
  let seenShapes = "";

  const isCurrent = () => problem && !problem.left && problem.index === currentProgress()?.index;

  // Each shape element's id and last HTML, for the timeline's shape events.
  // A shape's add or change is held until the pen lifts, so a stroke is one
  // event with its finished path.
  const shapeIds = new WeakMap();
  const forgotten = new WeakSet(); // shapes of a question already left
  const known = new Map(); // element -> html
  const unsettled = new Map(); // element -> { t, op }
  const loadId = Date.now().toString(36);
  let shapeCount = 0;
  const shapeId = (el) => shapeIds.get(el) ?? shapeIds.set(el, `${loadId}.${shapeCount++}`).get(el);

  function diffShapes() {
    const now = Date.now();
    const present = new Set();
    for (const el of shapesGroup()?.children ?? []) {
      if (forgotten.has(el)) continue;
      present.add(el);
      const html = el.outerHTML;
      if (known.get(el) === html) continue;
      if (!unsettled.has(el)) unsettled.set(el, { t: now, op: known.has(el) ? "change" : "add" });
      known.set(el, html);
    }
    for (const el of known.keys()) {
      if (present.has(el)) continue;
      settleShape(el);
      known.delete(el);
      track("shape", { op: "remove", id: shapeId(el) });
    }
  }

  function settleShape(el) {
    const u = unsettled.get(el);
    if (!u) return;
    unsettled.delete(el);
    track("shape", { t: u.t, op: u.op, id: shapeId(el), html: known.get(el) });
  }
  const settleShapes = () => [...unsettled.keys()].forEach(settleShape);

  function forgetShapes() {
    for (const el of shapesGroup()?.children ?? []) forgotten.add(el);
    known.clear();
    unsettled.clear();
  }

  function onDrawingChange() {
    const shapes = drawingShapes();
    if (shapes === seenShapes) return;
    seenShapes = shapes;
    if (!isCurrent() && !shapes) return;
    if (!isCurrent() || !problem.html) save("draw");
    if (!isCurrent()) return;
    storeDrawing(problem.id, { problemId: problem.id, sessionId: problem.sessionId, shapes });
    diffShapes();
  }

  // Reading the shapes costs more the more is drawn, and a stroke changes them
  // every frame: read them at most every 300 ms, and right away before
  // leaving the question.
  let drawTimer = 0;
  function flushDrawingChange() {
    clearTimeout(drawTimer);
    drawTimer = 0;
    onDrawingChange();
    if (!stroke) settleShapes();
  }
  const drawingObserver = new MutationObserver(() => {
    drawTimer ||= setTimeout(flushDrawingChange, 300);
  });
  drawingObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["d"] });
  kaLifetime.addEventListener("abort", () => { drawingObserver.disconnect(); clearTimeout(drawTimer); });

  // A new question starts its timeline when it shows, not at the first thing
  // done on it.
  let queued = false;
  const watch = () => {
    queued = false;
    const progress = currentProgress();
    if (progress && (!problem || problem.index !== progress.index)) ensureProblem();
  };
  watch();
  kaObserve(() => { if (!queued) { queued = true; setTimeout(watch, 200); } });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return track("visible");
    track("hidden");
    flushDrawingChange();
    if (problem) save("hidden");
  }, { signal: kaLifetime });
})();
