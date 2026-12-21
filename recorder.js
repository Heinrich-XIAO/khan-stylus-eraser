// Records every exercise question as the page showed it (question, chosen
// answer), the scratchpad drawing laid over it, and whether each try was right.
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
    return { html: html.outerHTML, htmlAttrs: attrs(document.documentElement), bodyAttrs: attrs(document.body),
      width: Math.round(root.getBoundingClientRect().width), viewportWidth: innerWidth };
  }

  // A reload mid-practice keeps Khan Academy's progress but empties this
  // script: carry on the session recorded before it, and the question with its
  // tries, instead of starting over with a copy of the question and no tries.
  let stored = null; // { session, problems } of this exercise's last session
  if (exerciseSlug()) chrome.runtime.sendMessage({ type: "history:latest", slug: exerciseSlug() })
    .then((r) => { stored = r; }).catch((e) => log("latest failed", e));

  function resume(slug, progress) {
    const prev = stored;
    stored = null;
    if (session || !prev || prev.session.slug !== slug || !progress) return false;
    if (progress.index < Math.max(...prev.problems.map((p) => p.index))) return false;
    session = prev.session;
    lastIndex = progress.index;
    problem = prev.problems.filter((p) => p.index === progress.index).sort((a, b) => a.startedAt - b.startedAt).at(-1) ?? null;
    log("resumed", session.id, problem?.id);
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

  function ensureProblem() {
    const progress = currentProgress();
    if (!exerciseSlug() || !progress) return null;
    ensureSession(progress);
    if (!problem || problem.index !== progress.index || problem.left) {
      const now = Date.now();
      problem = { id: `${session.id}:${progress.index}:${now}`, sessionId: session.id, index: progress.index,
        startedAt: now, updatedAt: now, attempts: [], html: "", width: 0 };
      log("new problem", problem.id);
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

  const send = (p) => chrome.runtime.sendMessage({ type: "history:save", session: { ...session, styles: { sheets: pageStyles() } }, problem: p })
    .catch((e) => log("save failed", e));

  // Check: the buttons tell the result. "Try again" means wrong, "Next
  // question" (or another label replacing "Check") means right.
  const visibleButton = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)].find((el) => el.getClientRects().length);

  function gradedStatus() {
    if (visibleButton("exercise-next-question")) return "correct";
    const label = visibleButton("exercise-check-answer")?.textContent.trim();
    if (!label || /^check/i.test(label)) return null;
    return /try again/i.test(label) ? "incorrect" : "correct";
  }

  function onCheck() {
    save("check");
    const p = problem;
    let tries = 0;
    const poll = setInterval(() => {
      const status = gradedStatus();
      if (!status && ++tries < 40) return;
      clearInterval(poll);
      if (!p || !status) return;
      p.attempts.push({ at: Date.now(), status });
      if (p === problem) save("result"); else send(p);
    }, 150);
  }

  // Before moving on, save the question as it is and start a new one next time.
  function leave() {
    flushDrawingChange();
    save("leave");
    if (problem) problem.left = true;
  }

  window.addEventListener("click", (e) => {
    const btn = e.target instanceof Element && e.target.closest("button");
    if (!btn) return;
    const id = btn.getAttribute("data-testid");
    if (id === "exercise-check-answer" && /^check/i.test(btn.textContent.trim())) {
      onCheck();
    } else if (id === "exercise-next-question" || id === "start-over-button") {
      leave();
      if (id === "start-over-button") lastIndex = Infinity;
    } else if (id === "toggle-drawing-area" || id === "exercise-skip-button") {
      // Skip asks "Are you sure?" first, so it doesn't end the question.
      save(id);
    }
  }, { capture: true, signal: kaLifetime });

  // The scratchpad's shapes, stored every time they change. Khan Academy
  // empties them when Next is clicked, while the old question still shows; the
  // click handler above has marked that question left by then, so the
  // emptying isn't taken for an erase.
  const drawingShapes = () => q('[data-testid="drawing-area"] #drawing-area-shapes-group')?.innerHTML ?? "";
  let seenShapes = drawingShapes();

  const isCurrent = () => problem && !problem.left && problem.index === currentProgress()?.index;

  function onDrawingChange() {
    const shapes = drawingShapes();
    if (shapes === seenShapes) return;
    seenShapes = shapes;
    if (!isCurrent() && !shapes) return;
    if (!isCurrent() || !problem.html) save("draw");
    if (isCurrent()) storeDrawing({ problemId: problem.id, sessionId: problem.sessionId, shapes });
  }

  // One message in flight; changes made meanwhile go in the next one, so a
  // stroke's many path updates don't queue up, and the last state always lands.
  const unsent = new Map(); // problemId -> drawing
  let sending = false;
  function storeDrawing(drawing) {
    unsent.set(drawing.problemId, drawing);
    flushDrawings();
  }
  function flushDrawings() {
    if (sending || !unsent.size) return;
    const [[id, drawing]] = unsent;
    unsent.delete(id);
    sending = true;
    chrome.runtime.sendMessage({ type: "history:drawing", drawing })
      .catch((e) => log("drawing save failed", e))
      .finally(() => { sending = false; flushDrawings(); });
  }

  // Reading the shapes costs more the more is drawn, and a stroke changes them
  // every frame: read them at most every 300 ms, and right away before
  // leaving the question.
  let drawTimer = 0;
  function flushDrawingChange() {
    clearTimeout(drawTimer);
    drawTimer = 0;
    onDrawingChange();
  }
  const drawingObserver = new MutationObserver(() => {
    drawTimer ||= setTimeout(flushDrawingChange, 300);
  });
  drawingObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["d"] });
  kaLifetime.addEventListener("abort", () => { drawingObserver.disconnect(); clearTimeout(drawTimer); });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    flushDrawingChange();
    if (problem) save("hidden");
  }, { signal: kaLifetime });
})();
