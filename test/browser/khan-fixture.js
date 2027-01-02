// A small stand-in for Khan Academy's site, run in the page by harness.js. It
// has only what the extension reads: test ids, dots, buttons, the scratchpad
// and the popstate router. window.CFG (set by the test) changes its behavior.
if (typeof window !== "undefined") (() => {
  const CFG = Object.assign({ skills: ["a", "b", "c", "d"], units: {}, total: 4, answer: "7", gradeMs: 30, routeMs: 80, openMs: 30,
    bonus: false, letsGo: false, question: "", iframe: "",
    // Labels in another language; the real page's layout (a scrolling panel with a 600 px column in the middle, the
    // buttons below it); the Text tool; Try again on the summary loading the page; how long an emptied scratchpad shows before the next question.
    names: {}, panel: 0, tall: 0, text: false, againLoads: false, skipGapMs: 0,
    // The elements as nested on the real page: title, then the padded box and the scratchpad side by side in one positioned element. Khan
    // Academy scrolls past the title when the exercise opens, and moves the drawing along when the question moves sideways.
    real: 0, startOver: false, startOverMs: 300,
    // The course page shows its skills this long before their levels; the bonus question takes this long to load.
    levelsMs: 0, bonusMs: 0,
    // As in Khan Academy's code (read 2026-12-24). loadDots: a missed question that comes back after a load is shown
    // with the next question's dot as the current one; on the last one the row moves up by one, its last dot empty.
    // hints: the height the solution adds under the question; the scratchpad then moves the drawing by half of what
    // its box grew. postMs: how long Check is a spinner, without its test id, while the answer is sent.
    // nextGapMs: how long the next question takes to load after Next has emptied the scratchpad.
    // undo: the Undo button; the drawing is copied at each press of the pen and each erasing that hits something, and Undo puts the last copy back. An erasing that hits nothing puts its own copy back.
    // wording: the same words for every question, and Next comes with the solution.
    // menu: as on the real page, the tools and Undo are in a "Drawing controls" menu outside the scratchpad, on the page only
    // while it's open. It opens with the scratchpad. The tool is React's: "react", or "changed" for a site without the names pad.js knows.
    menu: "", undo: false, loadDots: false, wording: "", hints: 0, postMs: 0, nextGapMs: 0 }, window.CFG);
  const F = window.__fixture = { log: [], strokes: [], loadedAt: Date.now() };
  const app = document.getElementById("app");
  const $ = (s) => document.querySelector(s);
  const slugOf = (p) => p.match(/\/(?:e|quiz|test)\/([^/?#]+)/)?.[1];
  const T = Object.assign({ pen: "Pen Tool", text: "Text Tool", eraser: "Eraser Tool", draw: "Draw on exercise", check: "Check", again: "Try again", next: "Next question", summary: "Show summary", skip: "Skip" }, CFG.names);
  const inMemory = {};

  // ---- scratchpad: draws a path per press, a point per move ----
  const area = document.createElement("div");
  area.dataset.testid = "drawing-area";
  area.style.cssText = "position:absolute;inset:0;display:none;z-index:5;touch-action:none";
  area.innerHTML = `<div role="radiogroup" style="position:absolute;right:0;top:0;z-index:2">
      <button role="radio" aria-label="${T.pen}" aria-checked="true">P</button>${CFG.text ? `<button role="radio" aria-label="${T.text}" aria-checked="false">T</button>` : ""}<button role="radio" aria-label="${T.eraser}" aria-checked="false">E</button></div>
    <svg width="100%" height="100%" style="display:block"><svg opacity=".1"><rect width="100%" height="100%" fill="none"></rect></svg><g id="drawing-area-shapes-group"></g></svg>`;
  const svg = area.querySelector("svg"), group = area.querySelector("#drawing-area-shapes-group");
  let live = null, erasing = false, uncut = null;
  const states = [];
  if (CFG.undo) {
    area.querySelector("[role=radiogroup]").insertAdjacentHTML("afterend", `<button aria-label="Undo" aria-keyshortcuts="Meta+Z" style="position:absolute;right:0;top:40px;z-index:2">U</button>`);
    area.querySelector("[aria-label=Undo]").onclick = () => { if (states.length) group.replaceChildren(...states.pop().children); };
  }
  const tool = { now: "pen" }; // with CFG.menu
  const isErasing = () => CFG.menu ? tool.now === "eraser" : area.querySelector(`[aria-label="${T.eraser}"]`)?.getAttribute("aria-checked") === "true";
  function eraseAt(e) {
    const [x, y] = at(e);
    const hit = ([ax, ay], [bx, by]) => {
      const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy;
      const t = d2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / d2)) : 0;
      return Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= 20;
    };
    for (const p of [...group.querySelectorAll("path")]) {
      const pts = (p.getAttribute("d") || "").slice(1).split("L").map((s) => s.trim().split(/\s+/).map(Number));
      if (pts.some((pt, i) => hit(pt, pts[i + 1] ?? pt))) p.remove();
    }
  }
  area.querySelectorAll("[role=radio]").forEach((b) => b.addEventListener("click", () =>
    area.querySelectorAll("[role=radio]").forEach((o) => o.setAttribute("aria-checked", String(o === b)))));
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return F.log.push("rawdown" + e.button);
    if (e.target.closest("foreignObject")) return;
    if (area.querySelector(`[aria-label="${T.text}"]`)?.getAttribute("aria-checked") === "true") {
      // As on the real scratchpad: the note's text is the textarea's value, not markup.
      const r = svg.getBoundingClientRect();
      group.insertAdjacentHTML("beforeend", `<foreignObject width="200" height="100" x="${e.clientX - r.left}" y="${e.clientY - r.top}"><div><textarea placeholder="Add text here"></textarea></div></foreignObject>`);
      return;
    }
    if (isErasing()) { erasing = true; uncut = group.cloneNode(true); eraseAt(e); return; }
    states.push(group.cloneNode(true));
    live = { points: [at(e)], el: document.createElementNS("http://www.w3.org/2000/svg", "path") };
    F.strokes.push(live.points);
    group.append(live.el);
    draw();
  });
  const draw = () => live.el.setAttribute("d", "M" + live.points.map((p) => p.join(" ")).join("L"));
  addEventListener("pointermove", (e) => { if (erasing) eraseAt(e); else if (live) { live.points.push(at(e)); draw(); } });
  addEventListener("pointerup", (e) => { if (erasing) { eraseAt(e); erasing = false; if (group.children.length < uncut.children.length) states.push(uncut); else if (CFG.undo) group.replaceChildren(...uncut.children); } else if (live) { live.points.push(at(e)); draw(); live = null; } });
  let homeLeft = null;
  const shift = () => (CFG.real && homeLeft !== null && $(".perseus-renderer") ? $(".perseus-renderer").getBoundingClientRect().left - homeLeft : 0);
  const moved = [0, 0];
  if (CFG.hints) {
    let was = null;
    const watcher = new ResizeObserver(() => {
      const { width, height } = area.parentElement.getBoundingClientRect(), before = was;
      was = { width, height };
      if (!before || !group.children.length || (before.width === width && before.height === height)) return;
      moved[0] += (width - before.width) / 2; moved[1] += (height - before.height) / 2;
      group.setAttribute("transform", `matrix(1,0,0,1,${moved})`);
    });
    addEventListener("fixture:question", () => { was = null; watcher.disconnect(); watcher.observe(area.parentElement); });
  }
  const at = (e) => { if (CFG.hints) { const r = svg.getBoundingClientRect(); return [e.clientX - r.left - moved[0], e.clientY - r.top - moved[1]]; } if (!CFG.real) return [e.clientX, e.clientY]; homeLeft ??= $(".perseus-renderer").getBoundingClientRect().left; const r = svg.getBoundingClientRect(); return [e.clientX - r.left - shift(), e.clientY - r.top]; };
  addEventListener("resize", () => { if (CFG.real) group.setAttribute("transform", `matrix(1,0,0,1,${shift()},0)`); });
  // Khan Academy takes "Related content" off the page while the scratchpad is open.
  const related = () => CFG.lessonVideo && $("#related")?.replaceChildren(...(area.style.display === "none" ? [Object.assign(document.createElement("a"), { target: "_blank", href: `/math/c/${unitOf(set.slug)}/l/v/${CFG.lessonVideo}`, textContent: "Lesson video" })] : []));
  const openPad = (on) => { area.style.display = on ? "block" : "none"; related(); if (CFG.menu) drawArrow(on); };
  // The menu, and React's two copies of the fibers above the scratchpad: the element keeps pointing to the first ones.
  const bar = area.querySelector("[role=radiogroup]"), undoButton = area.querySelector("[aria-label=Undo]");
  const menuEl = document.createElement("div");
  if (CFG.menu) {
    menuEl.id = "tools"; menuEl.setAttribute("role", "dialog"); menuEl.style.cssText = "position:fixed;left:0;bottom:0;z-index:9";
    menuEl.innerHTML = `<div role="toolbar"></div>`;
    bar.style.position = "static"; menuEl.firstChild.append(bar); if (undoButton) menuEl.firstChild.append(undoButton);
    const undo = () => { if (states.length) group.replaceChildren(...states.pop().children); };
    const [now, set] = CFG.menu === "changed" ? ["t", "s"] : ["activeTool", "setTool"];
    const value = () => ({ [now]: tool.now, [set]: pick, undo, color: "#0c7f99" });
    const rootNode = {}, make = () => { const root = { stateNode: rootNode, memoizedProps: null, return: null }, provider = { memoizedProps: { value: value() }, return: root }; root.child = provider; provider.child = { memoizedProps: {}, return: provider }; return root; };
    const first = make(); rootNode.current = first;
    area.__reactFiber$fixture = first.child.child;
    function pick(t) {
      tool.now = t;
      bar.querySelectorAll("[role=radio]").forEach((b) => b.setAttribute("aria-checked", String(b.getAttribute("aria-label") === T[t])));
      const next = make();
      for (let a = first, b = next; a; a = a.child, b = b.child) { a.alternate = b; b.alternate = a; }
      rootNode.current = next;
    }
    bar.querySelectorAll("[role=radio]").forEach((b) => b.addEventListener("click", () => pick(["pen", "text", "eraser"].find((t) => T[t] === b.getAttribute("aria-label")))));
  }
  function drawArrow(on) {
    $("#arrow")?.remove(); menuEl.remove();
    if (!on) return;
    $("[data-testid=toggle-drawing-area]").insertAdjacentHTML("afterend", `<button id="arrow" aria-label="Drawing controls" aria-haspopup="dialog" aria-controls="tools">v</button>`);
    const show = (open) => { $("#arrow").setAttribute("aria-expanded", String(open)); if (open) { document.body.append(menuEl); bar.querySelector("button").focus(); } else { menuEl.remove(); $("#arrow").focus(); } };
    $("#arrow").onclick = () => show(!menuEl.isConnected);
    show(true);
  }

  // ---- exercise ----
  let set = null, cameBack = false;
  const current = () => Math.min(set.index + (cameBack ? 1 : 0), set.dots.length - 1); // the dot shown as the current one
  const shownDots = () => cameBack && set.index === set.dots.length - 1 ? [...set.dots.slice(1), "incomplete"] : set.dots;
  const key = (slug) => "set:" + slug;
  const keep = () => sessionStorage.setItem(key(set.slug), JSON.stringify(set));
  function exercise(slug) {
    const old = sessionStorage.getItem(key(slug));
    cameBack = CFG.loadDots && !!old && JSON.parse(old).dots[JSON.parse(old).index] === "incorrect";
    set = old ? JSON.parse(old) : { slug, index: 0, dots: Array(CFG.total).fill("incomplete"), bonus: false };
    if (CFG.letsGo && !old) {
      app.innerHTML = `<button id="go">Let's go</button>`;
      $("#go").onclick = question;
    } else question();
  }
  // As on the real page, Check stays where it is when the next question shows: the extension's strip is outside what's
  // drawn again (#main-content in harness.js), and its buttons come in at the left of a row that ends at the right.
  function question() {
    const { index, dots } = set;
    group.replaceChildren();
    openPad(false);
    app.innerHTML = `<div id="content-library-content-panel"><header><h1 data-testid="content-library-content-title">Skill ${set.slug}</h1></header>
      <div class="exercise-chrome-content-for-mobile-zoom"><div>
      <div class="bibliotron-exercise" style="position:relative;height:420px" id="ex">
        <div class="perseus-renderer"><div class="deprecated-perseus-container" id="text">${CFG.wording || `Question ${index + 1} of ${set.slug}. Work it out.`}</div>${CFG.question || `<input type="text" id="answer">`}</div></div>
      <div>${shownDots().map((s, i) => `<span data-testid="exercise-progress-${i}-${s}${i === current() ? "-current" : ""}">o</span>`).join("")}</div>
      <div style="display:flex;justify-content:flex-end;align-items:center;height:66px"><button data-testid="toggle-drawing-area" aria-pressed="false">${T.draw}</button>
      <button id="hint">Get a hint</button><button data-testid="exercise-skip-button">${T.skip}</button>
      <span id="main"></span></div><span id="related"></span></div></div></div>${CFG.iframe}`;
    related();
    // As in Khan Academy: empty steps until the answer is checked.
    if (CFG.solution) $(".perseus-renderer").__reactFiber$fixture = { return: null, get memoizedProps() {
      const known = set.dots[index] !== "incomplete";
      return { item: { hints: CFG.solution.map((content) => (known ? { content: content.replace("#", index + 1), images: {}, widgets: {} } : { placeholder: true, content: "", images: {}, widgets: {} })) } };
    } };
    $("#ex").append(area);
    if (CFG.real) {
      const content = $("#content-library-content-panel"), renderer = $(".perseus-renderer"), foot = [...$("#ex").parentElement.children].filter((c) => c.id !== "ex"), title = content.querySelector("header");
      content.innerHTML = `<div id="panel" style="height:${CFG.real}px;overflow-y:auto"><div class="bibliotron-exercise" style="position:relative"><div id="ex" style="position:relative">
        <div class="exercise-chrome-content-for-mobile-zoom" style="overflow:auto"><div id="box" style="min-height:${CFG.tall || CFG.real}px"></div></div></div></div></div>`;
      title.style.cssText = "display:block;height:160px"; $("#ex").before(title);
      renderer.style.cssText = "max-width:600px;margin:0 auto"; $("#box").append(renderer); $("#ex").append(area); content.append(...foot);
      if (!F.opened) { F.opened = true; $("#panel").scrollTop = 160; }
    }
    if (CFG.startOver) {
      $("#main").insertAdjacentHTML("beforebegin", `<button data-testid="start-over-button" aria-label="Start over">o</button>`);
      $("[data-testid=start-over-button]").onclick = () => {
        document.body.insertAdjacentHTML("beforeend", `<div id="modal" data-testid="block-restart-modal" style="position:fixed;inset:0;background:rgba(33,36,44,.5);z-index:99"><div role="dialog" style="position:absolute;inset:200px 300px;background:#fff"><button id="x" aria-label="Close modal">x</button><h2>Don't give up yet!</h2><p>You can still reach “Proficient” by completing this exercise.</p><div style="display:flex;justify-content:flex-end"><button id="keep">Keep going</button></div></div></div>`);
        // startOver: "changed" is a Khan Academy whose dialog isn't given this any more.
        const dialog = { memoizedProps: CFG.startOver === "changed" ? {} : { onStartOver: () => {
          F.log.push("start over"); $("#modal").remove(); sessionStorage.removeItem(key(set.slug));
          app.innerHTML = "<p>Loading</p>"; group.replaceChildren(); setTimeout(() => exercise(set.slug), CFG.startOverMs);
        } }, return: { stateNode: {}, return: null } };
        dialog.return.child = dialog; dialog.return.stateNode.current = dialog.return;
        $("#modal").__reactFiber$fixture = dialog;
        $("#keep").onclick = () => $("#modal").remove();
      };
    }
    if (CFG.panel) {
      $("#ex").parentElement.id = "panel";
      $("#panel").style.cssText = `height:${CFG.panel}px;overflow-y:auto`;
      $("#ex").style.height = `${CFG.tall || CFG.panel}px`;
      $(".perseus-renderer").style.cssText = "max-width:600px;margin:0 auto";
      $("#panel").after(...[...$("#panel").children].filter((c) => c.id !== "ex"));
    }
    $("#hint").onclick = () => F.log.push("hint");
    $("[data-testid=exercise-skip-button]").onclick = F.skip = () => { F.log.push("skip"); mark("skipped"); const go = () => { after(); next(); }; if (!CFG.skipGapMs) return go(); group.replaceChildren(); setTimeout(go, CFG.skipGapMs); };
    $("[data-testid=toggle-drawing-area]").onclick = () => setTimeout(() => openPad(area.style.display === "none"), CFG.openMs);
    check();
    dispatchEvent(new Event("fixture:question"));
  }
  const main = (id, label, run) => { $("#main").innerHTML = `<button data-testid="${id}">${label}</button>`; $("#main button").onclick = run; };
  const value = () => CFG.read ? CFG.read() : $("#answer").value;
  const mark = (s) => { if (set.dots[set.index] === "incomplete") set.dots[set.index] = s; dots(); keep(); };
  const dots = () => document.querySelectorAll("[data-testid^=exercise-progress-]").forEach((el, i) =>
    el.setAttribute("data-testid", `exercise-progress-${i}-${shownDots()[i]}${i === current() ? "-current" : ""}`));
  function check() {
    main("exercise-check-answer", T.check, () => {
      F.log.push("check " + value());
      if (CFG.incomplete && !value()) return;
      if (CFG.postMs) $("#main").innerHTML = `<button disabled>Loading</button>`;
      setTimeout(() => {
        const right = value() === CFG.answer;
        mark(right ? "correct" : "incorrect");
        if (right) after(); else {
          main("exercise-check-answer", T.again, check);
          const hints = $("[data-testid=exercise-skip-button]"); // Skip turns into this
          hints.textContent = "Hints";
          hints.onclick = () => { F.log.push("hints"); if (CFG.wording) after(); if (CFG.hints) $(".perseus-renderer").insertAdjacentHTML("beforeend", `<div class="perseus-hint-renderer last-hint" style="height:${CFG.hints}px">The solution</div>`); };
        }
      }, CFG.postMs || CFG.gradeMs);
    });
  }
  function after() {
    const last = set.index === set.dots.length - 1;
    const bonus = last && CFG.bonus && !set.bonus && set.dots.filter((d) => d !== "correct").length === 1;
    main("exercise-next-question", !last ? T.next : bonus ? "Bonus question" : T.summary, bonus ? () => {
      set = { slug: set.slug, index: 0, dots: ["incomplete"], bonus: true }; keep();
      if (!CFG.bonusMs) return question();
      app.innerHTML = "<p>Loading</p>"; setTimeout(question, CFG.bonusMs);
    } : next);
  }
  function next() {
    F.log.push("next");
    if (set.index < set.dots.length - 1) { set.index++; cameBack = false; keep(); if (!CFG.nextGapMs) return question(); group.replaceChildren(); return void setTimeout(question, CFG.nextGapMs); }
    sessionStorage.removeItem(key(set.slug));
    F.log.push("summary");
    app.innerHTML = `<h1>Summary</h1><button id="again">Try again</button>`;
    $("#again").onclick = () => { F.log.push("again"); if (CFG.againLoads) location.assign(`/math/c/${unitOf(set.slug)}/l/e/${set.slug}`); else exercise(set.slug); };
  }

  // ---- course and unit pages ----
  const unitOf = (s) => CFG.units[s] || "u1";
  function list(unit, levels = !CFG.levelsMs) {
    if (!levels) setTimeout(() => { if ($("[data-testid=m8z-skill-item]")) list(unit, true); }, CFG.levelsMs);
    const items = CFG.skills.filter((s) => !unit || unitOf(s) === unit)
      .map((s) => `<div data-testid="m8z-skill-item"><a href="/math/c/${unitOf(s)}/l/e/${s}"><span>Skill ${s}${CFG.signedOut || !levels ? "" : `: ${CFG.levels?.[s] || "not started"}`}</span></a></div>`);
    app.innerHTML = `<main><h1>${unit ? "Unit " + unit : "Course"}</h1>${items.join("")}</main>`;
  }
  function show() {
    const path = location.pathname, slug = slugOf(path);
    F.log.push("page " + path);
    if (slug) { if (inMemory[slug]) F.log.push("stale-set " + slug); inMemory[slug] = true; return exercise(slug); }
    F.opened = false;
    const m = path.match(/^\/math\/c(?:\/([^/]+))?$/);
    if (m) return list(m[1]);
    if (/\/[va]\//.test(path)) {
      app.innerHTML = `<main><h1 data-testid="content-library-content-title">Lesson video</h1></main>`;
      return;
    }
    if (path.startsWith("/profile/")) {
      app.innerHTML = `<table><tr><td><a href="/math/c/u1/l/e/a">Skill a</a></td><td>today</td></tr></table>`;
    } else app.innerHTML = "<h1>Home</h1>";
  }
  addEventListener("popstate", () => {
    setTimeout(show, CFG.routeMs);
  });
  // A link followed inside the app.
  F.go = (path) => { history.pushState(null, "", path); setTimeout(show, CFG.routeMs); };
  show();
})();
