// Records every exercise question as the page showed it (question, chosen
// answer), the scratchpad drawing laid over it, whether each try was right,
// and a timeline of everything done on it (see track()).
// background.js stores it; viewer.html shows it; progress.js links it from the
// progress page.
(() => {
  if (window !== window.top || !chrome.runtime?.sendMessage) return;
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-history]", ...a);

  const q = (sel, root = document) => root.querySelector(sel);
  // An exercise, quiz, unit test or course challenge.
  const exerciseSlug = () => location.pathname.match(/\/(?:e|quiz|test)\/([^/?#]+)/)?.[1];

  let session = null; // { id, slug, path, title, startedAt, updatedAt }
  let problem = null; // { id, sessionId, index, startedAt, updatedAt, attempts, html, width, left }
  let lastIndex = -1;

  // "exercise-progress-2-incorrect-current" -> { index: 2, status: "incorrect" }
  function currentProgress() {
    const el = q('[data-testid^="exercise-progress-"][data-testid$="-current"]');
    const m = el?.getAttribute("data-testid").match(/^exercise-progress-(\d+)-([a-z-]+?)-current$/);
    if (!m) return null;
    // Skipped, so another question shows now, maybe at the same dot.
    if (reopened && emptying?.by === "skip" && emptying.text !== questionText()) reopened = null;
    if (reopened && reopened.slug === exerciseSlug() && reopened.shown === +m[1]) return { index: reopened.index, status: "incorrect" };
    return { index: +m[1], status: m[2] };
  }

  // The question's words, without its answer fields and pictures: those load
  // later and change with the answer.
  function questionText(root = document) {
    const el = root.querySelector(".perseus-renderer")?.cloneNode(true);
    el?.querySelectorAll(".perseus-widget-container, .perseus-hint-renderer").forEach((x) => x.remove());
    return el?.textContent.replace(/\s+/g, " ").trim() ?? "";
  }

  // A question missed before a page load comes back with the next one's dot as
  // the current one, or on the last question with an empty dot of its own.
  let reopened = null; // { slug, shown, index }: the dot it shows, and its real one
  function findReopened(slug, problems, progress) {
    const last = [...problems].sort((a, b) => a.startedAt - b.startedAt).at(-1);
    if (progress.status !== "incomplete" || last?.attempts.at(-1)?.status !== "incorrect" || last.done || ![0, 1].includes(progress.index - last.index)) return null;
    const t = document.createElement("template");
    t.innerHTML = last.html;
    const text = questionText();
    return text && text === questionText(t.content) ? { slug, shown: progress.index, index: last.index } : null;
  }

  // The page in Khan Academy's Android app has it only as "Adding (practice) | Khan Academy".
  const pageTitle = () => q('[data-testid="content-library-content-title"]')?.textContent.trim() || document.title.match(/^(.+?)(?: \([^()]*\))? \| Khan Academy$/)?.[1];
  // The element the scratchpad is positioned against: the exercise plus the
  // drawing on top of it.
  function captureRoot() {
    const area = q('[data-testid="drawing-area"]');
    if (!area) return null;
    let el = area.parentElement;
    while (el && el !== document.body && getComputedStyle(el).position === "static") el = el.parentElement;
    return el && el !== document.body ? { root: el, area } : { root: area.parentElement, area };
  }

  // A <style>'s text, if it has all of the sheet's rules. Put together from the
  // rules, it would lack some borders: Chrome leaves out "border: 1px solid
  // var(--color)" where another border property follows it.
  const styleTexts = new WeakMap(); // <style> -> { text, rules: how many are in it }
  function styleText({ ownerNode, cssRules }) {
    const text = ownerNode?.tagName === "STYLE" ? ownerNode.textContent : "";
    if (!text.trim()) return null;
    if (styleTexts.get(ownerNode)?.text !== text) {
      const alone = new CSSStyleSheet();
      alone.replaceSync(text);
      styleTexts.set(ownerNode, { text, rules: alone.cssRules.length });
    }
    return styleTexts.get(ownerNode).rules === cssRules.length ? text : null;
  }

  // The page's styles in cascade order: CSS text where readable, else the
  // stylesheet's URL (cross-origin CDN files).
  function pageStyles() {
    return [...document.styleSheets].map((sheet) => {
      try { return { css: styleText(sheet) ?? [...sheet.cssRules].map((r) => r.cssText).join("\n"), media: sheet.media.mediaText }; }
      catch { return sheet.href ? { href: sheet.href, media: sheet.media.mediaText } : null; }
    }).filter(Boolean);
  }

  // Copy the live DOM with what the user typed/picked.
  function copyOf(root) {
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

    clone.querySelectorAll("script, noscript, [data-ka-space]").forEach((el) => el.remove());
    clone.querySelectorAll(".mq-blink, .dcg-mq-blink").forEach((caret) => caret.classList.remove("mq-blink", "dcg-mq-blink")); // the caret, always as in its lit moment
    return clone;
  }

  // A copy of an element with a shadow root gets that as a <template>, for replay.js to put back.
  function addShadow(clone, children) {
    const template = clone.appendChild(document.createElement("template"));
    template.setAttribute("shadowrootmode", "open");
    template.content.append(...children);
  }
  const shadowOf = (el) => [...el.shadowRoot.childNodes].map((n) => n.cloneNode(true));

  // Wrap it in bare copies of its ancestors so CSS rules that depend on
  // them (".framework-perseus ...", focus mode's by the panel's id) still
  // match, without their layout.
  function wrapped(clone, root) {
    let html = clone;
    for (let a = root.parentElement; a && a !== document.body; a = a.parentElement) {
      const wrap = a.cloneNode(false);
      const vars = [...a.style].filter((k) => k.startsWith("--")).map((k) => `${k}:${a.style.getPropertyValue(k)};`).join("");
      wrap.style.cssText = vars + "display:block;position:static;margin:0;padding:0;border:0;width:auto;height:auto;max-width:none;overflow:visible;transform:none";
      wrap.append(html);
      html = wrap;
    }
    return html.outerHTML;
  }

  function snapshot() {
    const found = captureRoot();
    if (!found) return null;
    const { root } = found, clone = copyOf(root);
    // What canvases show.
    const cloneCanvases = clone.querySelectorAll("canvas");
    root.querySelectorAll("canvas").forEach((el, i) => {
      const img = document.createElement("img");
      try { img.src = el.toDataURL(); } catch { return; }
      img.style.cssText = el.style.cssText;
      img.width = el.clientWidth; img.height = el.clientHeight;
      img.className = el.className;
      cloneCanvases[i].replaceWith(img);
    });
    // The drawing is stored on its own (onDrawingChange); the viewer draws it
    // into this empty drawing area.
    const cloneArea = clone.querySelector('[data-testid="drawing-area"]');
    if (cloneArea) {
      cloneArea.replaceChildren();
      cloneArea.style.display = "none";
      cloneArea.style.pointerEvents = "none";
    }
    const cloneButtons = clone.querySelectorAll("[data-ka-ztable]"); // ztable.js's
    root.querySelectorAll("[data-ka-ztable]").forEach((el, i) => addShadow(cloneButtons[i], shadowOf(el)));
    clone.style.position = "relative";
    clone.style.width = `${root.getBoundingClientRect().width}px`;
    const attrs = (el) => Object.fromEntries([...el.attributes].filter((a) => a.name !== "style").map((a) => [a.name, a.value]));
    return { load: loadId, html: wrapped(clone, root), htmlAttrs: attrs(document.documentElement), bodyAttrs: attrs(document.body),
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
    watchKeypad();
    // What was drawn before this copy started, or while the extension reloaded.
    drawTimer ||= setTimeout(flushDrawingChange, 0);
  }

  function resume(slug, progress) {
    const prev = stored;
    stored = null;
    if (session?.slug === slug || !prev?.session || !progress) return false;
    reopened = findReopened(slug, prev.problems, progress);
    if (reopened) progress = currentProgress();
    if (progress.index < Math.max(...prev.problems.map((p) => p.index))) return false;
    const last = prev.problems.filter((p) => p.index === progress.index).sort((a, b) => a.startedAt - b.startedAt).at(-1) ?? null;
    // Tried before, but untried on the page: this is a new set.
    if (last?.attempts.length && progress.status === "incomplete") return false;
    if (problem) { settleShapes(); forgetShapes(); } // another exercise's
    session = prev.session;
    lastIndex = progress.index;
    problem = last && { ...last, left: false, by: loadId, seenAt: last.updatedAt };
    log("resumed", session.id, problem?.id);
    // A page load brings the question back with an empty scratchpad, a hot
    // reload with what was drawn since the last one: the rest is kept from before.
    if (problem) {
      lastPageHtml = ""; // the stored one can be older than the last recorded
      schedulePage();
      lastScroll = null;
      broughtBack(prev.drawings?.find((d) => d.problemId === problem.id)?.shapes ?? "");
    }
    return true;
  }

  // The question is back, with had stored of its drawing: what the page no
  // longer has of it is kept from before.
  function broughtBack(had) {
    const now = drawingShapes();
    drawnBefore = had.endsWith(now) ? had.slice(0, had.length - now.length) : emptied ? had : "";
    emptied = null;
    track("reload", drawnBefore ? { shapes: drawnBefore } : {});
    recordScroll();
  }

  function ensureSession(progress) {
    const slug = exerciseSlug();
    if (resume(slug, progress)) return session;
    // Back at an earlier question, or at the first one with its try taken back.
    const restart = progress && (progress.index < lastIndex ||
      (problem?.attempts.length > 0 && emptying?.by === "start-over" && emptying.problem === problem && progress.index === problem.index && progress.status === "incomplete"));
    if (!session || session.slug !== slug || restart) {
      const now = Date.now();
      session = {
        id: `${slug}-${now}`, slug, path: location.pathname, title: pageTitle() || slug,
        startedAt: now, updatedAt: now,
      };
      problem = null;
      kaPrevious.clear();
      log("new session", session.id);
    }
    if (progress) lastIndex = progress.index;
    return session;
  }

  let shownIn = null; // the question's element when it was last recorded on
  let moving = false; // the problem feed is switching exercises: the page still shows the old one

  function ensureProblem() {
    let progress = currentProgress();
    const slug = exerciseSlug();
    if (moving || !slug || !progress) return null;
    if (recalled !== slug) { if (asked !== slug) recall(slug); return null; }
    ensureSession(progress);
    progress = currentProgress(); // the session may show it to be an earlier question, reopened
    shownIn = q(".perseus-renderer");
    if (!problem || problem.index !== progress.index || problem.left) {
      // Shapes still showing belong to the question before.
      if (problem) { settleShapes(); keepPrevious(); }
      forgetShapes();
      solution = [];
      const now = Date.now();
      problem = { id: `${session.id}:${progress.index}:${now}`, sessionId: session.id, index: progress.index,
        startedAt: now, updatedAt: now, attempts: [], html: "", width: 0, by: loadId };
      drawnBefore = "";
      lastPageHtml = "";
      lastScroll = null;
      clearTimeout(pageTimer);
      pageTimer = 0;
      log("new problem", problem.id);
      track("shown");
      if (document.hidden || !document.hasFocus()) track("hidden");
      const open = [...calculators];
      questionChanged();
      for (const [which, calculator] of open) if (calculator.open && calculators.get(which) === calculator) track("calculator", calculator); // a new one has told of itself
      if (slide) slid.add(slide, 0);
      for (const w of windows.values()) w.copy();
      recordPage(snapshot());
      recordScroll();
    }
    questionChanged(); // one from before, gone on with
    return { progress };
  }

  function save(reason) {
    const found = ensureProblem();
    if (!found) return;
    const shot = snapshot();
    if (!shot) return;
    recordPage(shot);
    Object.assign(problem, shot);
    readSolution();
    problem.updatedAt = session.updatedAt = Date.now();
    session.title = pageTitle() || session.title;
    log("save", reason, problem.id, problem.attempts);
    send(problem);
  }

  // The question's step-by-step solution, which Khan Academy sends with the
  // result of a Check, shown or not (pad.js). Before that it's empty, so the
  // next question's never lands here.
  let solution = [];
  function readSolution() {
    if (!isCurrent()) return;
    let found = [];
    const take = (e) => { found = JSON.parse(e.detail); };
    document.addEventListener("ka-stylus-eraser:solution-answer", take);
    document.dispatchEvent(new CustomEvent("ka-stylus-eraser:solution"));
    document.removeEventListener("ka-stylus-eraser:solution-answer", take);
    if (found.length) solution = found;
  }
  function keepPrevious() {
    if (!problem?.html || problem.left) return;
    const { index, html, htmlAttrs, bodyAttrs, width, viewportWidth } = problem;
    kaPrevious.add({ index, total: document.querySelectorAll('[data-testid^="exercise-progress-"]').length, shot: { html, htmlAttrs, bodyAttrs, width, viewportWidth },
      styles: pageStyles, drawing: storedLast?.id === problem.id ? storedLast.shapes : "", solution });
  }

  // Page snapshots over time: stored whenever the question's DOM/answer state
  // changes, deduplicated against the last stored HTML so drawing strokes don't
  // create extra frames.
  let lastPageHtml = "";
  let pageTimer = 0;
  let answered = null; // the id of the question last answered in: it's stored then, as the app's Back leaves no time for it
  function recordPage(shot, p = problem) {
    if (!p || !shot?.html || shot.html === lastPageHtml) return;
    lastPageHtml = shot.html;
    track("page", { html: shot.html, load: shot.load }, p);
  }
  function flushPage() {
    clearTimeout(pageTimer);
    pageTimer = 0;
    if (!isCurrent()) return;
    if (answered === problem.id && !problem.html) save("answer"); else recordPage(snapshot());
  }
  function schedulePage(ms = 120) {
    clearTimeout(pageTimer);
    pageTimer = setTimeout(flushPage, ms);
  }
  kaLifetime.addEventListener("abort", () => clearTimeout(pageTimer));

  // Visible viewport over the exercise root (y px scrolled past root top, h px
  // visible height), so replay can show what was on screen at any moment.
  let lastScroll = null;
  let scrollTimer = 0;
  function scrollContainer() {
    let el = captureRoot()?.root?.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) return el;
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }
  function readScroll() {
    const root = captureRoot()?.root;
    if (!root) return null;
    const r = root.getBoundingClientRect();
    const sc = scrollContainer();
    const isDoc = sc === document.scrollingElement || sc === document.documentElement;
    const viewTop = isDoc ? 0 : sc.getBoundingClientRect().top;
    const viewHeight = isDoc ? innerHeight : sc.getBoundingClientRect().height;
    return { y: Math.round(Math.max(0, viewTop - r.top)), h: Math.round(viewHeight) };
  }
  function recordScroll() {
    if (!isCurrent()) return;
    const s = readScroll();
    if (!s || (lastScroll && Math.abs(s.y - lastScroll.y) < 2 && Math.abs(s.h - lastScroll.h) < 2)) return;
    lastScroll = s;
    track("scroll", s);
  }
  window.addEventListener("scroll", () => {
    if (!isCurrent() || scrollTimer) return;
    scrollTimer = setTimeout(() => { scrollTimer = 0; recordScroll(); }, 100);
  }, { capture: true, passive: true, signal: kaLifetime });
  kaLifetime.addEventListener("abort", () => clearTimeout(scrollTimer));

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
  //   page {html, load}     the question's DOM state when it changed (typed answers, choices, hints, graphs)
  //   scroll {y, h}         visible viewport over the exercise root (offset y, height h)
  //   scratchpad {open}     the scratchpad was opened or closed
  //   tool {name, value}    a scratchpad tool, Undo, or a color ("Color", value) was picked
  //   stroke {end, tool, pointerType, button, points}   a press on the scratchpad, from t to end,
  //                         with [x, y, dt] pointer samples relative to the drawing area;
  //                         after a reload, shapes: the drawing from before it that the page no longer has
  //   shape {op, id, html, end?}  a drawn shape was added, changed (its state once the pen
  //                         lifted) or removed; t is when the stroke/change began, end when it finished
  //   answer {how, target, value}   the answer was clicked, typed ("input") or dragged ("press")
  //   calculator {which, open, formulas, state}   what a calculator has in it (desmos.js), as it
  //                         changes; which: "financial" for the ones for loans, Desmos' without;
  //                         formulas: [{ latex, text or table, color, hidden, value, params }], state: all of
  //                         it, for Desmos' own setState. Before 2027, image: its graph, when that looked different
  //   pointer {points}      where the mouse or the hovering pen went: [x, y, dt, pressed], relative to the
  //                         exercise root, with null for x and y once it left the page. Not while drawing
  //   move {which, points}  the same for a window that was dragged, or that stayed while the page scrolled
  //   slide {points}        in the app, how far the calculator's page had come in beside the question: [0 to 1, 0, dt];
  //                         with which: "keypad", how far a phone's keypad had risen
  //   window {which, load, size, at, view, html, graphs}   how a calculator's window, or the Z-table's
  //                         ("z-table") or a phone's "keypad", looked, when that changed; at: [x, y], as in move;
  //                         its size and the page's, [width, height], and its DOM: all of it, or a list of what's
  //                         new and of the parts, [start, end], that are as in the last whole one of the same
  //                         load; graphs: its canvases' pictures, in order, when they changed.
  //                         open: false, and nothing else, once the Z-table or the keypad is closed
  //   check, result {status}, hint, skip, next, start-over, click {target}
  function track(type, data = {}, p = problem) {
    if (!p) return;
    if (type === "answer") answered = p.id;
    const event = { t: Date.now(), type, ...data };
    log("event", type, data);
    storeEvent(p.id, { problemId: p.id, sessionId: p.sessionId, event });
  }

  // A calculator stays open from one question to the next, and Khan Academy's keeps what's in it.
  const calculators = new Map(); // which -> its last event's fields, with the last image
  document.addEventListener("ka-stylus-eraser:calculator", (e) => {
    const { t, ...shows } = JSON.parse(e.detail), { which } = shows;
    calculators.set(which, shows);
    if (ensureProblem()) {
      if (!problem.html && shows.formulas?.length) save("calculator"); // worked on: the app's Back leaves no time for it
      track("calculator", { t: Math.max(t, problem.startedAt), ...shows });
    }
    if (!shows.open) { windows.get(which)?.stop(); windows.delete(which); return; }
    if (!(e.target instanceof Element)) return;
    follow(which, e.target.closest('[role="dialog"]') ?? e.target);
  }, { signal: kaLifetime });
  // A window of the extension's own (ztable.js).
  document.addEventListener("ka-stylus-eraser:window", (e) => {
    const { which, name, open } = e.detail;
    if (ensureProblem()) track("click", { target: `${open ? "Show" : "Hide"} ${name}` });
    schedulePage(50); // its button in the question says something else now
    if (open) return follow(which, e.target);
    windows.get(which)?.flush();
    windows.get(which)?.stop();
    windows.delete(which);
    if (isCurrent()) track("window", { which, open });
  }, { signal: kaLifetime });
  // In the app, the calculator is a page beside the question (bluebook.js). How far it has come in, from 0 to 1.
  const slid = path("slide", {}, true);
  let slide = 0;
  document.addEventListener("ka-stylus-eraser:slide", (e) => { slide = e.detail; if (isCurrent()) slid.add(slide, 0); }, { signal: kaLifetime });
  kaLifetime.addEventListener("abort", () => slid.stop());
  // A phone's keypad, which rises from behind the footer: its box stays, and what's in it moves.
  const rising = path("slide", { which: "keypad" }, true), RISE_MS = 300;
  let keypad = null, rise = null; // rise.start: it may be about to move
  function watchKeypad() {
    let box = [...document.querySelectorAll('[data-testid="NUM_0"]')].find((el) => el.getClientRects().length) ?? null;
    while (box && getComputedStyle(box).position !== "absolute") box = box.parentElement;
    if (box === keypad || (box && !ensureProblem())) return; // not yet: recall() looks again
    rise?.stop();
    rise = null;
    if (keypad) {
      windows.get("keypad")?.flush();
      windows.get("keypad")?.stop();
      windows.delete("keypad");
      rising.flush();
      if (isCurrent()) track("window", { which: "keypad", open: false });
    }
    keypad = box;
    if (!box?.firstElementChild) return;
    follow("keypad", box);
    windows.get("keypad").copy(); // at once: it's about to rise
    rise = followRise(box, box.firstElementChild);
  }
  function followRise(box, keys) {
    let frame = 0, until = 0;
    const step = () => {
      const down = keys.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop;
      if (isCurrent()) rising.add(Math.max(0, Math.min(1, 1 - down / (keys.offsetHeight || 1))), 0);
      frame = Date.now() < until || keys.getAnimations().length ? requestAnimationFrame(step) : 0;
    };
    const start = () => { until = Date.now() + RISE_MS; frame ||= requestAnimationFrame(step); };
    const seen = new MutationObserver(start);
    seen.observe(keys, { attributes: true });
    step();
    start();
    return { stop() { cancelAnimationFrame(frame); seen.disconnect(); } };
  }
  kaObserve(watchKeypad);
  kaLifetime.addEventListener("abort", () => { rise?.stop(); rising.stop(); });
  // Told of each question but the page's first, bluebook.js starts its calculators anew.
  let calculatorsOf = null; // the question's id
  function questionChanged() {
    if (!problem || calculatorsOf === problem.id) return;
    const first = !calculatorsOf;
    calculatorsOf = problem.id;
    if (!first) document.dispatchEvent(new CustomEvent("ka-stylus-eraser:question"));
  }

  const flushCalculator = () => {
    document.dispatchEvent(new CustomEvent("ka-stylus-eraser:calculator-flush"));
    for (const w of windows.values()) w.flush();
    pointer.flush();
    slid.flush();
    rising.flush();
  };

  // Where something went, relative to the exercise, in events of a few seconds each.
  const PATH_MS = 3000, STEP_MS = 40, FRAME_MS = 16;
  const inRoot = (x, y) => {
    const r = captureRoot()?.root.getBoundingClientRect();
    return r && [Math.round((x - r.left) * 10) / 10, Math.round((y - r.top) * 10) / 10];
  };
  // rests: what it says is each frame's, and all are kept; without news it stood still, if only for a moment.
  function path(type, fields, rests) {
    let of = null, t = 0, points = [], waiting = 0;
    function flush() {
      clearTimeout(waiting);
      waiting = 0;
      if (points.length) track(type, { t, ...fields, points }, of);
      points = [];
    }
    function add(x, y, ...more) {
      if (of !== problem) { flush(); of = problem; }
      const last = points.at(-1), same = last && more.every((v, i) => v === last[3 + i]);
      if (same && last[0] === x && last[1] === y) return;
      if (!last) t = Date.now();
      const dt = Date.now() - t;
      if (rests && last && dt - last[2] > STEP_MS) points.push([last[0], last[1], dt - FRAME_MS, ...more]);
      // Within a step, only where it got to.
      if (!rests && same && x !== null && last[0] !== null && points.length > 1 && dt - last[2] < STEP_MS) { last[0] = x; last[1] = y; } else points.push([x, y, dt, ...more]);
      waiting ||= setTimeout(flush, PATH_MS);
    }
    return { add, flush, stop() { clearTimeout(waiting); } };
  }

  // The mouse, or a pen over the page. Drawing has its own record (stroke).
  const pointer = path("pointer");
  const onPointer = (e) => {
    if (e.pointerType === "touch" || stroke || kaUnseen.has(e) || !isCurrent()) return;
    const at = inRoot(e.clientX, e.clientY);
    if (at) pointer.add(...at, e.buttons ? 1 : 0);
  };
  for (const type of ["pointermove", "pointerdown", "pointerup"]) window.addEventListener(type, onPointer, { capture: true, passive: true, signal: kaLifetime });
  document.documentElement.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" && !stroke && isCurrent()) pointer.add(null, null, 0); }, { signal: kaLifetime });
  kaLifetime.addEventListener("abort", pointer.stop);

  // `to` as a list of its new pieces and of the parts, [start, end], that it has from `from`.
  function changes(from, to) {
    const a = from.split(/(?=<)/), b = to.split(/(?=<)/), starts = [0], parts = [];
    for (const tag of a) starts.push(starts.at(-1) + tag.length);
    const goOn = (i, j) => [0, 1, 2].every((n) => a[i + n] === b[j + n]);
    for (let i = 0, j = 0; j < b.length;) {
      let same = 0;
      while (j + same < b.length && a[i + same] === b[j + same]) same++;
      if (same) parts.push([starts[i], starts[i + same]]);
      i += same;
      j += same;
      if (j >= b.length) break;
      // The nearest place from where both go on alike.
      let skipped = 0, added = 0;
      for (let far = 1; !skipped && !added; far++) {
        if (far > 500) { added = b.length - j; break; }
        for (let k = 0; k <= far; k++) if (goOn(i + k, j + far - k)) { skipped = k; added = far - k; break; }
      }
      if (added) parts.push(b.slice(j, j + added).join(""));
      i += skipped;
      j += added;
    }
    return parts;
  }

  // The open calculators' windows, copied as they look whenever that changes,
  // so that the history can show them exactly as they were.
  const windows = new Map(); // which -> followWindow()
  function follow(which, root) {
    if (windows.get(which)?.root !== root) {
      windows.get(which)?.stop();
      windows.set(which, followWindow(root, which));
    }
    windows.get(which).changed();
  }
  const COPY_MS = 150, GRAPH_MS = 500, SETTLED_MS = 400, USED_MS = 3000;
  function followWindow(root, which) {
    let of = null, whole = "", last = ""; // the question of the last copies, its last whole one, and the last one
    let graphs = [], graphsAt = 0, usedAt = Date.now(), copying = 0, settling = 0, z = 0;
    const shadow = root.shadowRoot, inside = shadow ?? root, went = path("move", { which });
    const place = () => { const { left, top } = root.getBoundingClientRect(); return inRoot(left, top); };
    const level = () => parseInt(getComputedStyle(root).zIndex) || 0; // above which other windows it is
    const isShown = () => root.isConnected && root.checkVisibility({ visibilityProperty: true });
    const placed = () => { if (of === problem && isCurrent() && isShown()) { const at = place(); if (at) went.add(...at); } };

    // settled: what's drawn is too. A graph is copied only now and then while it moves.
    function copy(settled = true) {
      if (!isCurrent() || !isShown()) return;
      const fresh = of !== problem, redraw = fresh || settled || Date.now() - graphsAt >= GRAPH_MS;
      const drawn = redraw ? [...root.querySelectorAll("canvas")].map((canvas) => { try { return canvas.toDataURL(); } catch { return ""; } }) : graphs;
      const clone = shadow ? root.cloneNode(false) : copyOf(root), body = shadow ? document.createElement("div") : clone;
      if (shadow) body.append(...shadowOf(root));
      const live = inside.querySelectorAll("*"), { width, height } = root.getBoundingClientRect();
      // Before anything in the copy is left out: how far its lists are scrolled.
      const copies = root.querySelector("script, noscript, [data-ka-space]") ? [] : body.querySelectorAll("*");
      copies.forEach((c, i) => { if (live[i].scrollTop || live[i].scrollLeft) c.dataset.kaScroll = `${live[i].scrollLeft} ${live[i].scrollTop}`; });
      // A picture takes its place (replay.js), which mustn't get the page's styles for pictures.
      const canvases = clone.querySelectorAll("canvas");
      root.querySelectorAll("canvas").forEach((canvas, i) => {
        const style = getComputedStyle(canvas);
        for (const key of ["display", "position", "inset", "width", "height", "max-width", "max-height", "min-width", "min-height", "margin", "border", "padding", "box-sizing", "vertical-align", "object-fit"]) canvases[i].style.setProperty(key, style.getPropertyValue(key));
      });
      // Where it is goes apart (move). A shadow root keeps its own position: fixed, so it has the room for a shadow
      // that replay.js leaves around the others.
      Object.assign(clone.style, { boxSizing: "border-box", position: "relative", inset: shadow ? "16px auto auto 16px" : "auto", margin: "0", transform: "none", width: `${width}px`, height: `${height}px` });
      if (shadow) addShadow(clone, body.childNodes);
      if (which === "keypad" && clone.firstElementChild) { clone.firstElementChild.style.transform = "none"; clone.firstElementChild.dataset.kaRise = ""; }
      const html = wrapped(clone, root), redrawn = JSON.stringify(drawn) !== JSON.stringify(graphs);
      if (redraw) graphsAt = Date.now();
      const before = z;
      z = level();
      if (!fresh && html === last && !redrawn && z === before) return;
      if (redrawn) graphs = drawn;
      let parts = fresh ? null : changes(whole, html);
      if (!parts || JSON.stringify(parts).length > html.length / 2) { parts = html; whole = html; }
      of = problem;
      last = html;
      track("window", { which, load: loadId, size: [width, height], at: place(), z, view: [innerWidth, innerHeight], html: parts, ...((fresh || redrawn) && graphs.length && { graphs }) });
    }
    function settle() {
      clearTimeout(copying);
      clearTimeout(settling);
      copying = settling = 0;
      copy();
    }
    function changed() {
      copying ||= setTimeout(() => { copying = 0; copy(false); }, COPY_MS);
      clearTimeout(settling);
      settling = setTimeout(settle, SETTLED_MS);
    }
    // What moves by itself, such as a slider that plays, is copied once desmos.js tells it has stopped.
    const moved = () => { placed(); if (Date.now() - usedAt < USED_MS || level() !== z) changed(); };
    const seen = new MutationObserver(moved), over = new AbortController();
    for (const part of new Set([root, inside])) seen.observe(part, { subtree: true, childList: true, characterData: true, attributes: true });
    for (const type of ["scroll", "resize"]) window.addEventListener(type, placed, { capture: true, passive: true, signal: over.signal });
    for (const type of ["pointerdown", "pointermove", "pointerup", "keydown", "input", "wheel", "scroll"]) {
      inside.addEventListener(type, () => { usedAt = Date.now(); if (type === "input" || type === "scroll") changed(); }, { capture: true, passive: true, signal: over.signal });
    }
    const stop = () => { clearTimeout(copying); clearTimeout(settling); seen.disconnect(); over.abort(); went.flush(); };
    kaLifetime.addEventListener("abort", stop, { signal: over.signal });
    return { root, copy, changed, flush: () => { if (settling) settle(); went.flush(); }, stop };
  }

  // Check: the buttons tell the result. The next question's button means right,
  // another label on Check's own ("Try again") wrong. Not by their words: the
  // site comes in many languages.
  const visibleButton = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)].find((el) => el.getClientRects().length);

  const textOf = (el) => el?.textContent.trim() ?? "";
  let checkLabel = "", againLabel = "";

  // "Almost correct, but it needs to be simplified", a missing %: Khan Academy
  // says so and lets you try again without counting it. The question's dot stays
  // empty; after a miss, only the message tells.
  function uncounted(p) {
    if (currentProgress()?.status === "incomplete") return true;
    const said = document.getElementById(visibleButton("exercise-check-answer")?.getAttribute("aria-controls"));
    return p?.attempts.length > 0 && /almost there|please check your answer/i.test(textOf(said));
  }

  function gradedStatus(p) {
    if (visibleButton("exercise-next-question")) return "correct";
    const label = textOf(visibleButton("exercise-check-answer"));
    if (!label || label === checkLabel) return null;
    againLabel = label;
    return uncounted(p) ? null : "incorrect";
  }

  let grading = null; // { look, stop } while waiting for a Check's result
  kaLifetime.addEventListener("abort", () => grading?.stop());
  function onCheck() {
    grading?.stop(); // pressed again before there was one: still one try
    // Checked before background.js answered with the last session: record the
    // try in a new one, rather than not at all.
    if (!moving && exerciseSlug()) recalled = asked = exerciseSlug();
    save("check");
    emptying = null; // still the same question, so it wasn't started over or skipped
    track("check");
    const p = problem;
    let tries = 0;
    const stop = () => { clearInterval(poll); grading = null; };
    const look = () => {
      // Moved on without this script hearing of it: what shows is another question's.
      const elsewhere = p && (session?.slug !== exerciseSlug() || (currentProgress()?.index ?? p.index) !== p.index);
      const status = elsewhere ? null : gradedStatus(p);
      if (!status && !elsewhere && ++tries < 40) return;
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
    flushCalculator();
    flushDrawingChange();
    settleShapes();
    clearTimeout(pageTimer);
    pageTimer = 0;
    clearTimeout(scrollTimer);
    scrollTimer = 0;
    recordScroll();
    save("leave");
    keepPrevious();
    if (problem) problem.left = true;
    emptying = reopened = null;
    forgetShapes();
  }

  // The problem feed (feed.js) goes from one exercise to the next without a reload.
  document.addEventListener("ka-stylus-eraser:leave", () => { if (!moving && problem && !problem.left) leave(); moving = true; }, { signal: kaLifetime });
  document.addEventListener("ka-stylus-eraser:arrived", () => { moving = false; if (exerciseSlug()) ensureProblem(); }, { signal: kaLifetime });

  const describe = (el) =>
    el.getAttribute("data-testid") || el.getAttribute("aria-label") || el.textContent.trim().replace(/\s+/g, " ").slice(0, 80) || el.tagName.toLowerCase();
  const KEYPAD = ':has(> [data-testid="NUM_0"])'; // the keys of a phone's
  // The focus can be elsewhere while it has the caret, as at the first key after a page load.
  const keypadField = () => document.activeElement?.closest(".keypad-input") ?? q(".keypad-input:has(.mq-cursor)") ?? q(".keypad-input:has(.mq-hasCursor)") ?? q(".keypad-input");
  const inDrawing = (el) => !!el.closest('[data-testid="drawing-area"]');
  // The question and its answer fields, without the scratchpad.
  const inQuestion = (el) => !inDrawing(el) && !!captureRoot()?.root.contains(el);
  // The scratchpad's tools: pen, text and eraser, in that order. Recorded by
  // their English names, whatever the site's language.
  const tools = () => [...document.querySelectorAll('[role="toolbar"] [role="radio"], [data-testid="drawing-area"] [role="radio"]')]
    .filter((el) => !el.closest(".perseus-renderer"));
  function toolName(el) {
    const name = el.getAttribute("aria-label") || "", all = tools(), i = all.indexOf(el);
    if (i < 0 || /\bTool$/.test(name)) return name;
    return i === 0 ? "Pen Tool" : i === all.length - 1 ? "Eraser Tool" : "Text Tool";
  }
  const isTool = (el) => tools().includes(el) || /\bTool$|^Undo$|^Drawing controls$/.test(el.getAttribute("aria-label") || "") || el.matches('input[type="color"]');
  const activeTool = () => {
    const pad = kaPad.state();
    if (pad) return kaPad.NAMES[pad.tool];
    const el = tools().find((el) => el.getAttribute("aria-checked") === "true");
    return el && toolName(el);
  };

  // Picked by the stylus, without a click on the tool.
  document.addEventListener(kaPad.PICKED, (e) => { emptying = null; track("tool", { name: e.detail }); }, { signal: kaLifetime });

  window.addEventListener("click", (e) => {
    // Desmos has buttons of its own, such as Help: desmos.js tells what they did.
    if (!(e.target instanceof Element) || kaUnseen.has(e) || e.target.closest('[data-testid="desmos-calculator"], [data-ka-calculator]')) return;
    const btn = e.target.closest('button, a, [role="button"], [role="radio"], [role="checkbox"]');
    const id = btn?.getAttribute("data-testid");
    if (id === "exercise-check-answer") {
      const text = textOf(btn);
      if (/^try again/i.test(text) || text === againLabel || (grading && text !== checkLabel)) return settleGrading();
      checkLabel = text;
      onCheck();
    } else if (id === "exercise-next-question") {
      track("next");
      if (problem) problem.done = true; // stored with it: it won't come back
      leave();
    } else if (id === "start-over-button") {
      // It asks first ("Don't give up yet!"): the page tells whether it did.
      flushDrawingChange();
      save(id);
      track("start-over");
      emptying = { problem, by: "start-over" };
    } else if (id === "toggle-drawing-area" || id === "exercise-skip-button") {
      // Skip asks "Are you sure?" first, so it doesn't end the question. After a
      // miss the same button is Hints.
      if (id === "exercise-skip-button") {
        grading?.look();
        flushDrawingChange();
        emptying = { problem, by: "skip", text: questionText() };
      }
      save(id);
      if (id === "exercise-skip-button") {
        track(/hint/i.test(btn.textContent) ? "hint" : "skip", { target: describe(btn) });
        schedulePage(80);
      } else track("scratchpad", { open: btn.getAttribute("aria-pressed") !== "true" });
    } else if (btn && isTool(btn)) {
      emptying = null;
      if (!btn.matches('input[type="color"]')) track("tool", { name: toolName(btn) });
    } else if (inDrawing(e.target)) {
      // A stroke: the pointer handlers record it.
    } else if (e.target.closest(KEYPAD) && q(".keypad-input") && ensureProblem()) {
      setTimeout(() => { // the key's press shows after the click
        track("answer", { how: "input", target: "answer", value: keypadField().textContent.replace(/[\u200b\s]+/g, "") });
        schedulePage(80);
      });
    } else if (btn && /hint|help/i.test(describe(btn))) {
      track("hint", { target: describe(btn) });
      schedulePage(80);
    } else if (inQuestion(e.target)) {
      // A pen stroke that opened the scratchpad also clicks the question's text.
      const choice = btn || e.target.closest('label, input, select, [data-widget="radio"] li');
      if (choice && ensureProblem()) {
        track("answer", { how: "click", target: describe(choice) });
        schedulePage(80);
      }
    } else if (btn && e.isTrusted && isCurrent()) {
      track("click", { target: describe(btn) });
    }
  }, { capture: true, signal: kaLifetime });

  window.addEventListener("input", (e) => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    // A note's text is no change to the page's elements, so the observer misses it.
    if (inDrawing(el)) { if (el.matches("textarea")) drawTimer ||= setTimeout(flushDrawingChange, 300); return; }
    const value = el.isContentEditable ? el.textContent : el.value;
    if (el.matches('input[type="color"]')) track("tool", { name: "Color", value });
    else if (inQuestion(el) && ensureProblem()) {
      track("answer", { how: "input", target: describe(el), value });
      schedulePage(100);
    }
  }, { capture: true, signal: kaLifetime });

  // Strokes on the scratchpad, and drags on the question's graphs and number
  // lines. The stylus eraser (content.js) replays its stroke after picking
  // the eraser, so the replayed press is the one seen here.
  let stroke = null; // { pointerId, t, tool, pointerType, button, points }
  let lastStroke = null; // { t, end, tool } of the most recently finished stroke
  let questionDrag = null; // { pointerId } while dragging on a graph / number line
  function drawingPoint(e, dt) {
    const r = q('[data-testid="drawing-area"]')?.getBoundingClientRect();
    return r ? [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10, dt] : null;
  }
  window.addEventListener("pointerdown", (e) => {
    if (!(e.target instanceof Element) || kaUnseen.has(e)) return;
    if (inDrawing(e.target)) {
      emptying = null;
      if (!ensureProblem()) return;
      const t = Date.now(), p0 = drawingPoint(e, 0);
      stroke = { pointerId: e.pointerId, t, tool: activeTool(), pointerType: e.pointerType, button: e.button, points: p0 ? [p0] : [] };
    } else if (e.target.closest("svg, canvas") && !e.target.closest("button, a, label, input") && inQuestion(e.target) && ensureProblem()) {
      questionDrag = { pointerId: e.pointerId };
      track("answer", { how: "press", target: describe(e.target.closest("[data-testid], [aria-label]") || e.target) });
    }
  }, { capture: true, signal: kaLifetime });
  window.addEventListener("pointermove", (e) => {
    if (stroke && e.pointerId === stroke.pointerId) {
      const dt = Date.now() - stroke.t, pt = drawingPoint(e, dt), prev = stroke.points.at(-1);
      if (pt && (!prev || dt - prev[2] >= 16 || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 3)) stroke.points.push(pt);
    } else if (questionDrag && e.pointerId === questionDrag.pointerId) {
      if (!pageTimer) pageTimer = setTimeout(flushPage, 150);
    }
  }, { capture: true, signal: kaLifetime });
  const endStroke = (e) => {
    if (questionDrag && e.pointerId === questionDrag.pointerId) {
      questionDrag = null;
      schedulePage(50);
    }
    if (!stroke || e.pointerId !== stroke.pointerId) return;
    const end = Date.now(), pt = drawingPoint(e, end - stroke.t), prev = stroke.points.at(-1);
    if (pt && (!prev || pt[0] !== prev[0] || pt[1] !== prev[1] || pt[2] !== prev[2])) stroke.points.push(pt);
    const { t, pointerId, ...rest } = stroke;
    stroke = null;
    lastStroke = { t, end, tool: rest.tool };
    track("stroke", { ...rest, t, end });
    clearTimeout(drawTimer);
    drawTimer = setTimeout(flushDrawingChange, 0);
  };
  window.addEventListener("pointerup", endStroke, { capture: true, signal: kaLifetime });
  window.addEventListener("pointercancel", endStroke, { capture: true, signal: kaLifetime });

  // The scratchpad's shapes, stored every time they change. Khan Academy
  // empties them when Next is clicked, while the old question still shows; the
  // click handler above has marked that question left by then, so the
  // emptying isn't taken for an erase.
  const shapesGroup = () => q('[data-testid="drawing-area"] #drawing-area-shapes-group');
  // Khan Academy moves the whole drawing by half of what the exercise's box
  // grew. Sideways that keeps it with the question, which is centered: the
  // stored drawing is moved along. Downwards (hints or the solution opened) the
  // question stays at the top: each shape is stored as far down as when it was
  // drawn. That's marked on it, for the copy a hot reload starts.
  function moved(group = shapesGroup()) {
    const list = group?.transform.baseVal, all = [0, 0];
    for (let i = 0; i < (list?.numberOfItems ?? 0); i++) { const { e, f } = list.getItem(i).matrix; all[0] += e; all[1] += f; }
    return { x: all[0], y: all[1] };
  }
  const DOWN = "data-ka-down";
  const places = new WeakMap(); // shape -> its own place and form, as last seen
  function downOf(el) {
    const place = ["d", "x", "y", "width", "height", "transform"].map((a) => el.getAttribute(a)).join("|"), was = places.get(el);
    if (!el.hasAttribute(DOWN) || (was !== undefined && was !== place)) el.setAttribute(DOWN, moved().y);
    places.set(el, place);
    return +el.getAttribute(DOWN);
  }
  // A shape's HTML, with what was typed into a note: that's no part of its HTML.
  function shapeHtml(el) {
    const down = downOf(el), html = bareHtml(el);
    return down ? `<g transform="translate(0 ${down})">${html}</g>` : html;
  }
  function bareHtml(el) {
    const typed = el.querySelectorAll("textarea"), copy = el.cloneNode(true);
    copy.removeAttribute(DOWN);
    copy.querySelectorAll("textarea").forEach((t, i) => { t.textContent = typed[i].value; });
    return copy.outerHTML;
  }
  // replay.js knows the wrapper by its class.
  function drawingShapes() {
    const group = shapesGroup();
    if (!group?.children.length) return "";
    return `<g class="ka-moved" transform="translate(${moved(group).x} 0)">${[...group.children].map(shapeHtml).join("")}</g>`;
  }
  let seenShapes = "";
  let drawnBefore = ""; // this question's drawing from before a page load, no longer on the scratchpad
  let storedLast = null; // { id, shapes }: the question's drawing as stored last
  let emptied = null;    // the same, once the scratchpad emptied because another page showed, such as a video
  // { problem, by } after Skip or Start over: if confirmed, the scratchpad
  // empties with the old question still showing. Drawing on means it wasn't.
  let emptying = null;

  const isCurrent = () => problem && !problem.left && session?.slug === exerciseSlug() && problem.index === currentProgress()?.index;

  // Each shape element's id and last HTML, for the timeline's shape events.
  // A shape's add or change is held until the pen lifts, so a stroke is one
  // event with its finished path.
  const shapeIds = new WeakMap();
  const forgotten = new WeakSet(); // shapes of a question already left
  const known = new Map(); // element -> html
  const unsettled = new Map(); // element -> { t, op }
  const loadId = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  let shapeCount = 0;
  const shapeId = (el) => shapeIds.get(el) ?? shapeIds.set(el, `${loadId}.${shapeCount++}`).get(el);

  // An eraser that hits nothing puts a copy in each shape's place: it's still
  // the same shape.
  function takeOver(removed) {
    const fresh = [...shapesGroup().children].filter((el) => !known.has(el) && !forgotten.has(el)).map((el) => ({ el, html: bareHtml(el) }));
    return removed.filter((was) => {
      const html = fresh.length && bareHtml(was), i = fresh.findIndex((f) => f.html === html);
      if (i < 0) return true;
      const [{ el }] = fresh.splice(i, 1);
      shapeIds.set(el, shapeId(was));
      el.setAttribute(DOWN, was.getAttribute(DOWN));
      known.set(el, known.get(was));
      known.delete(was);
      if (unsettled.has(was)) { unsettled.set(el, unsettled.get(was)); unsettled.delete(was); }
      return false;
    });
  }

  function diffShapes() {
    const now = Date.now();
    const present = new Set();
    for (const el of shapesGroup()?.children ?? []) {
      if (forgotten.has(el)) continue;
      present.add(el);
      const html = shapeHtml(el);
      if (known.get(el) === html) continue;
      if (!unsettled.has(el)) {
        const op = known.has(el) ? "change" : "add";
        if (op === "add" && stroke) unsettled.set(el, { t: stroke.t, op, strokeT: stroke.t });
        else if (op === "add" && lastStroke && now - lastStroke.end < 500) unsettled.set(el, { t: lastStroke.t, end: lastStroke.end, op });
        else unsettled.set(el, { t: now, op });
      }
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
    const end = u.end ?? (u.strokeT && lastStroke?.t === u.strokeT ? lastStroke.end : undefined);
    track("shape", { t: u.t, ...(end ? { end } : {}), op: u.op, id: shapeId(el), html: known.get(el) });
  }
  const settleShapes = () => [...unsettled.keys()].forEach(settleShape);

  function forgetShapes() {
    for (const el of shapesGroup()?.children ?? []) forgotten.add(el);
    known.clear();
    unsettled.clear();
  }

  function onDrawingChange() {
    const shapes = drawingShapes();
    if (shapes === seenShapes) {
      // Erased and put back since: the same drawing, in new elements.
      if (isCurrent()) diffShapes();
      return;
    }
    if (!shapes && emptying && emptying.problem === problem) {
      // Starting over: what comes next, even at the same question, is a new practice.
      if (emptying.by === "start-over" && problem) { problem.left = true; lastIndex = Infinity; forgetShapes(); }
      return;
    }
    seenShapes = shapes;
    if (!isCurrent() && !shapes) {
      if (problem && !problem.left && storedLast?.id === problem.id) { settleShapes(); forgetShapes(); emptied = storedLast; }
      return;
    }
    if (!isCurrent() || !problem.html) save("draw");
    if (!isCurrent()) return;
    if (emptied?.id === problem.id) broughtBack(emptied.shapes);
    storedLast = { id: problem.id, shapes: drawnBefore + shapes };
    storeDrawing(problem.id, { problemId: problem.id, sessionId: problem.sessionId, shapes: storedLast.shapes });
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
  const drawingObserver = new MutationObserver((records) => {
    const group = shapesGroup();
    if (group && isCurrent() && !(group.children.length === 0 && emptying && emptying.problem === problem)) {
      const removed = new Set(records.filter((r) => r.type === "childList" && r.target === group).flatMap((r) => [...r.removedNodes]));
      const gone = [...removed].filter((el) => known.has(el) && el.parentNode !== group);
      for (const el of gone.length ? takeOver(gone) : []) {
        settleShape(el);
        known.delete(el);
        track("shape", { op: "remove", id: shapeId(el) });
      }
    }
    drawTimer ||= setTimeout(flushDrawingChange, 300);
  });
  drawingObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["d", "transform", "x", "y", "width", "height"] });
  kaLifetime.addEventListener("abort", () => { drawingObserver.disconnect(); clearTimeout(drawTimer); });

  // A new question starts its timeline when it shows, not at the first thing
  // done on it.
  let queued = false;
  const watch = () => {
    queued = false;
    const progress = currentProgress();
    // Another exercise by a link, once its own question has come.
    const other = problem && session.slug !== exerciseSlug() && q(".perseus-renderer") !== shownIn;
    if (progress && (!problem || problem.index !== progress.index || other)) ensureProblem();
    readSolution();
    kaPrevious.place();
  };
  watch();
  kaObserve((records) => {
    if (!queued) { queued = true; setTimeout(watch, 200); }
    if (isCurrent()) {
      const root = captureRoot()?.root;
      const inQ = root && records.some((r) => {
        const el = r.target instanceof Element ? r.target : r.target.parentElement;
        return el && root.contains(el) && !inDrawing(el);
      });
      if (inQ) schedulePage(200);
    }
  });

  let isAway = document.hidden || !document.hasFocus();
  function syncVisibility() {
    const nowAway = document.hidden || !document.hasFocus();
    if (nowAway === isAway) return;
    isAway = nowAway;
    if (!isAway) return track("visible");
    flushCalculator();
    track("hidden");
    flushDrawingChange();
    if (problem) save("hidden");
  }
  document.addEventListener("visibilitychange", syncVisibility, { signal: kaLifetime });
  window.addEventListener("blur", syncVisibility, { signal: kaLifetime });
  window.addEventListener("focus", syncVisibility, { signal: kaLifetime });
})();
