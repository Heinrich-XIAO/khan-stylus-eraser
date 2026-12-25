// A small stand-in for Khan Academy's site, run in the page by harness.js. It
// has only what the extension reads: test ids, dots, buttons, the scratchpad
// and the popstate router. window.CFG (set by the test) changes its behavior.
if (typeof window !== "undefined") (() => {
  const CFG = Object.assign({ skills: ["a", "b", "c", "d"], units: {}, total: 4, answer: "7", gradeMs: 30, routeMs: 80, openMs: 30,
    bonus: false, letsGo: false, question: "", iframe: "" }, window.CFG);
  const F = window.__fixture = { log: [], strokes: [], loadedAt: Date.now() };
  const app = document.getElementById("app");
  const $ = (s) => document.querySelector(s);
  const slugOf = (p) => p.match(/\/e\/([^/?#]+)/)?.[1];
  const inMemory = {};

  // ---- scratchpad: draws a path per press, a point per move ----
  const area = document.createElement("div");
  area.dataset.testid = "drawing-area";
  area.style.cssText = "position:absolute;inset:0;display:none;z-index:5;touch-action:none";
  area.innerHTML = `<div role="radiogroup" style="position:absolute;right:0;top:0;z-index:2">
      <button role="radio" aria-label="Pen Tool" aria-checked="true">P</button><button role="radio" aria-label="Eraser Tool" aria-checked="false">E</button></div>
    <svg width="100%" height="100%" style="display:block"><g id="drawing-area-shapes-group"></g></svg>`;
  const svg = area.querySelector("svg"), group = area.querySelector("g");
  let live = null;
  area.querySelectorAll("[role=radio]").forEach((b) => b.addEventListener("click", () =>
    area.querySelectorAll("[role=radio]").forEach((o) => o.setAttribute("aria-checked", String(o === b)))));
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return F.log.push("rawdown" + e.button);
    live = { points: [[e.clientX, e.clientY]], el: document.createElementNS("http://www.w3.org/2000/svg", "path") };
    F.strokes.push(live.points);
    group.append(live.el);
    draw();
  });
  const draw = () => live.el.setAttribute("d", "M" + live.points.map((p) => p.join(" ")).join("L"));
  addEventListener("pointermove", (e) => { if (live) { live.points.push([e.clientX, e.clientY]); draw(); } });
  addEventListener("pointerup", (e) => { if (live) { live.points.push([e.clientX, e.clientY]); draw(); live = null; } });
  const openPad = (on) => { area.style.display = on ? "block" : "none"; };

  // ---- exercise ----
  let set = null;
  const key = (slug) => "set:" + slug;
  const keep = () => sessionStorage.setItem(key(set.slug), JSON.stringify(set));
  function exercise(slug) {
    const old = sessionStorage.getItem(key(slug));
    set = old ? JSON.parse(old) : { slug, index: 0, dots: Array(CFG.total).fill("incomplete"), bonus: false };
    if (CFG.letsGo && !old) {
      app.innerHTML = `<button id="go">Let's go</button>`;
      $("#go").onclick = question;
    } else question();
  }
  function question() {
    const { index, dots } = set;
    group.replaceChildren();
    openPad(false);
    app.innerHTML = `<div id="content-library-content-panel"><header><h1 data-testid="content-library-content-title">Skill ${set.slug}</h1></header>
      <div class="exercise-chrome-content-for-mobile-zoom"><div>
      <div class="bibliotron-exercise" style="position:relative;height:420px" id="ex">
        <div class="perseus-renderer"><p id="text">Question ${index + 1} of ${set.slug}. Work it out.</p>${CFG.question || `<input type="text" id="answer">`}</div></div>
      <div>${dots.map((s, i) => `<span data-testid="exercise-progress-${i}-${s}${i === index ? "-current" : ""}">o</span>`).join("")}</div>
      <button data-testid="toggle-drawing-area" aria-pressed="false">Draw on exercise</button>
      <button id="hint">Get a hint</button><button data-testid="exercise-skip-button">Skip</button>
      <span id="main"></span></div></div></div>${CFG.iframe}`;
    $("#ex").append(area);
    $("#hint").onclick = () => F.log.push("hint");
    $("[data-testid=exercise-skip-button]").onclick = F.skip = () => { F.log.push("skip"); mark("skipped"); after(); next(); };
    $("[data-testid=toggle-drawing-area]").onclick = () => setTimeout(() => openPad(area.style.display === "none"), CFG.openMs);
    check();
  }
  const main = (id, label, run) => { $("#main").innerHTML = `<button data-testid="${id}">${label}</button>`; $("#main button").onclick = run; };
  const value = () => CFG.read ? CFG.read() : $("#answer").value;
  const mark = (s) => { if (set.dots[set.index] === "incomplete") set.dots[set.index] = s; dots(); keep(); };
  const dots = () => document.querySelectorAll("[data-testid^=exercise-progress-]").forEach((el, i) =>
    el.setAttribute("data-testid", `exercise-progress-${i}-${set.dots[i]}${i === set.index ? "-current" : ""}`));
  function check() {
    main("exercise-check-answer", "Check", () => {
      F.log.push("check " + value());
      if (CFG.incomplete && !value()) return;
      setTimeout(() => {
        const right = value() === CFG.answer;
        mark(right ? "correct" : "incorrect");
        if (right) after(); else {
          main("exercise-check-answer", "Try again", check);
          const hints = $("[data-testid=exercise-skip-button]"); // Skip turns into this
          hints.textContent = "Hints";
          hints.onclick = () => F.log.push("hints");
        }
      }, CFG.gradeMs);
    });
  }
  function after() {
    const last = set.index === set.dots.length - 1;
    const bonus = last && CFG.bonus && !set.bonus && set.dots.filter((d) => d !== "correct").length === 1;
    main("exercise-next-question", !last ? "Next question" : bonus ? "Bonus question" : "Show summary", bonus ? () => {
      set = { slug: set.slug, index: 0, dots: ["incomplete"], bonus: true }; keep(); question();
    } : next);
  }
  function next() {
    F.log.push("next");
    if (set.index < set.dots.length - 1) { set.index++; keep(); return question(); }
    sessionStorage.removeItem(key(set.slug));
    F.log.push("summary");
    app.innerHTML = `<h1>Summary</h1><button id="again">Try again</button>`;
    $("#again").onclick = () => { F.log.push("again"); exercise(set.slug); };
  }

  // ---- course and unit pages ----
  const unitOf = (s) => CFG.units[s] || "u1";
  function list(unit) {
    const items = CFG.skills.filter((s) => !unit || unitOf(s) === unit)
      .map((s) => `<div data-testid="m8z-skill-item"><a href="/math/c/${unitOf(s)}/l/e/${s}"><span>Skill ${s}: ${CFG.levels?.[s] || "not started"}</span></a></div>`);
    app.innerHTML = `<main><h1>${unit ? "Unit " + unit : "Course"}</h1>${items.join("")}</main>`;
  }
  function show() {
    const path = location.pathname, slug = slugOf(path);
    F.log.push("page " + path);
    if (slug) { if (inMemory[slug]) F.log.push("stale-set " + slug); inMemory[slug] = true; return exercise(slug); }
    const m = path.match(/^\/math\/c(?:\/([^/]+))?$/);
    if (m) return list(m[1]);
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
