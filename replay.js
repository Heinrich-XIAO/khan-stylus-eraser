// A recorded question as it's shown again: the page as it looked with the scratchpad's drawing on top, what its
// timeline says, and what there was at any moment of it. For viewer.js, and the Android app's screens.js.
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null));
  return e;
}

// The page snapshot with the stored drawing laid over its drawing area.
// Questions recorded before drawings were stored apart have it in the page.
// A question with a timeline always gets the drawing's layer, for the replay.
function withDrawing(html, drawing, replayable) {
  if (!drawing?.shapes && !replayable) return html;
  const t = document.createElement("template");
  t.innerHTML = html;
  const area = t.content.querySelector('[data-testid="drawing-area"]');
  if (!area) return html;
  area.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="display:block;overflow:visible"><g>${drawing?.shapes ?? ""}</g></svg>`;
  area.style.display = "block";
  // Over all of the page: the snapshot has things the page hides while the
  // scratchpad is open, such as Related content.
  area.style.zIndex = "1000";
  return t.innerHTML;
}

// The page stretches an exercise to the window, and the scratchpad with it; the
// snapshot is as high as its question. Make room for what was drawn below.
function makeRoom(doc) {
  const area = doc.querySelector('[data-testid="drawing-area"]'), box = area?.parentElement, g = area?.querySelector("svg > g");
  if (!g?.childElementCount) return;
  const missing = g.getBoundingClientRect().bottom + 10 - area.getBoundingClientRect().bottom;
  if (missing > 0) box.style.minHeight = `${box.getBoundingClientRect().height + missing}px`;
}

// A page of Khan Academy's with only `body` on it, and its styles: those of a page load, css after them.
function pageOf({ htmlAttrs, bodyAttrs }, styles, load, css, body) {
  const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const sheets = (styles?.loads?.[load] ?? styles?.sheets ?? []).map((s) => {
    const media = s.media ? ` media="${attr(s.media)}"` : "";
    return s.href ? `<link rel="stylesheet" href="${attr(s.href)}"${media}>` : `<style${media}>${s.css.replace(/<\/style/gi, "<\\/style")}</style>`;
  }).join("");
  const attrs = (o = {}) => Object.entries(o).map(([k, v]) => ` ${k.replace(/[^\w:-]/g, "")}="${attr(v)}"`).join("");
  return `<!DOCTYPE html><html${attrs(htmlAttrs)}><head><meta charset="utf-8"><base href="https://www.khanacademy.org/">` +
    // An extension page's own default font is smaller than a website's.
    `<style>body{font:14px/1.4 Lato,"Noto Sans",Helvetica,Corbel,sans-serif;color:#21242c}</style>${sheets}` +
    // Dark mode is a filter: taken off, it's the page in light.
    `<style>html,body{margin:0;background:#fff;overflow:hidden;filter:none!important}${css}</style></head><body${attrs(bodyAttrs)}>${body}</body></html>`;
}

function frame(problem, styles, drawing, onLoad, replayable) {
  const iframe = el("iframe", { title: `Question ${problem.index + 1}` });
  // No scripts run in the snapshot; same origin only so its height can be read.
  iframe.setAttribute("sandbox", "allow-same-origin");
  // Lay it out at the window width it was recorded at, so the page's media
  // queries pick the same layout, then show only the exercise's width.
  const width = problem.width || 900;
  iframe.style.width = `${Math.max(width, problem.viewportWidth || width)}px`;
  iframe.style.height = "400px";
  // Focus mode's room above the question (content.js), which snapshots from before the panel's id was kept miss.
  iframe.srcdoc = pageOf(problem, styles, problem.load, "html.ka-stylus-focus .exercise-chrome-content-for-mobile-zoom{padding-top:62px!important}", withDrawing(problem.html, drawing, replayable));
  const viewport = el("div", { className: "replay-viewport" });
  const crop = el("div", { className: "frame-crop" }, iframe, viewport);
  crop.style.width = `${width}px`;
  const wrap = el("div", { className: "frame-wrap" }, crop);
  let lastHeight = 400;
  // Height to the content; scale down to the card if the exercise is wider.
  const fit = () => {
    const doc = iframe.contentDocument;
    if (!doc?.body) return;
    makeRoom(doc);
    const height = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
    lastHeight = height;
    const scale = Math.min(1, wrap.clientWidth / width);
    iframe.style.height = `${height}px`;
    crop.style.transform = `scale(${scale})`;
    wrap.style.height = `${height * scale}px`;
  };
  const setViewport = (scroll) => {
    if (!scroll || (scroll.y <= 0 && lastHeight <= scroll.h + 10)) {
      viewport.style.display = "none";
      return;
    }
    viewport.style.display = "block";
    viewport.style.top = `${scroll.y}px`;
    viewport.style.height = `${scroll.h}px`;
  };
  iframe.addEventListener("load", () => { fit(); setTimeout(fit, 500); setTimeout(fit, 2000); onLoad?.(iframe.contentDocument); });
  addEventListener("resize", fit);
  return { wrap, fit, setViewport };
}

const LABELS = { correct: "Correct", incorrect: "Incorrect", unanswered: "Not checked", skipped: "Skipped" };

// What a question's timeline says: each try split into working it out (from
// when the question showed, or the last try's result, to the last answer
// input) and entering the answer (from there to Check), as time really worked
// (work.js), with the idle pauses apart; and how the scratchpad was used.
function analyze(events, drawing) {
  const ev = [...events].sort((a, b) => a.t - b.t);
  const hidden = [];
  for (const [i, e] of ev.entries()) {
    if (e.type === "hidden") { if (hidden.at(-1)?.[1] !== Infinity) hidden.push([e.t, Infinity]); }
    // Back on a question left for another page: away since the last thing done on it.
    else if (e.type === "reload" && i && hidden.at(-1)?.[1] !== Infinity) hidden.push([ev[i - 1].t, e.t]);
    // A reload records "hidden" as the page unloads, and no "visible": anything
    // the user does shows the tab is back.
    else if (!["shape", "result", "page", "window"].includes(e.type) && hidden.at(-1)?.[1] === Infinity) hidden.at(-1)[1] = e.t;
  }
  // When the user did something: not what the page does by itself, nor scrolling.
  const did = ev.filter((e) => !["shape", "page", "window", "scroll", "hidden", "visible"].includes(e.type))
    .flatMap((e) => e.type === "stroke" ? [e.t, ...(e.points ?? []).map(([, , dt]) => e.t + dt), e.end ?? e.t] : [e.t])
    .sort((a, b) => a - b);
  const strokes = ev.filter((e) => e.type === "stroke");
  const start = ev.find((e) => e.type === "shown")?.t ?? ev[0]?.t;
  const end = Math.max(ev.at(-1)?.t ?? start, ...strokes.map((s) => s.end ?? s.t));
  const pauses = questionPauses([start, ...did.filter((t) => t > start && t < end), end], hidden);
  const within = (a, b) => pauses.filter((p) => p.from >= a && p.to <= b);
  const worked = (a, b) => within(a, b).reduce((ms, p) => ms + (p.idle ? 0 : p.ms), 0);
  // The parts of a try's bar: pauses in a row that are all work, or all idle.
  const parts = (a, b) => within(a, b).reduce((all, { from, to, idle }) => {
    if (all.at(-1)?.idle === idle) all.at(-1).to = to; else all.push({ from, to, idle });
    return all;
  }, []);
  const tries = [];
  let from = start, lastAnswer = null;
  for (const e of ev) {
    if (e.type === "answer" && e.t >= from) lastAnswer = e.t;
    else if (e.type === "check") {
      const split = lastAnswer ?? e.t;
      tries.push({ from, split, check: e.t, working: worked(from, split), entering: worked(split, e.t),
        parts: [...parts(from, split).map((p) => ({ ...p, key: "working" })), ...parts(split, e.t).map((p) => ({ ...p, key: "entering" }))] });
      from = e.t; lastAnswer = null;
    } else if (e.type === "result" && tries.length) {
      tries.at(-1).status = e.status;
      from = e.t;
    }
  }
  const erasing = (s) => /eras/i.test(s.tool || "");
  return {
    ev, hidden, tries, start, end, worked: worked(start, end),
    strokes, drawingMs: strokes.reduce((ms, s) => ms + s.end - s.t, 0),
    erases: strokes.filter(erasing).length,
    shapes: keptShapes(ev.filter((e) => e.type === "shape" || e.type === "reload"), strokes, drawing),
    calculator: ev.filter((e) => e.type === "calculator"),
    windows: wholeWindows(ev.filter((e) => e.type === "window")),
    pages: ev.filter((e) => e.type === "page"),
    scrolls: ev.filter((e) => e.type === "scroll"),
  };
}

// Each look of a calculator's window with all of its html and graphs: an event
// has only what changed (recorder.js).
function wholeWindows(events) {
  const whole = new Map(), graphs = new Map();
  return events.flatMap((e) => {
    const key = `${e.which} ${e.load}`;
    if (typeof e.html === "string") whole.set(key, e.html);
    if (!whole.has(key)) return [];
    if (e.graphs) graphs.set(key, e.graphs);
    const base = whole.get(key);
    return [{ ...e, html: typeof e.html === "string" ? e.html : e.html.map((part) => typeof part === "string" ? part : base.slice(...part)).join(""), graphs: graphs.get(key) ?? [] }];
  });
}

// Recordings from before 2026-12-30 have every shape removed by an eraser that
// hit nothing, and added again under another name with the next stroke, or not
// at all: those shapes never left.
function keptShapes(shapes, strokes, drawing) {
  const starts = new Set(strokes.map((s) => s.t)), html = new Map(), names = new Map(), drop = new Set(), kept = [];
  shapes.forEach((e, i) => {
    if (drop.has(e)) return;
    if (e.type === "reload") { kept.push(e); return; }
    const id = names.get(e.id) ?? e.id;
    if (e.op !== "remove") html.set(id, e.html);
    // Not the eraser's own box, a rect.
    else if (html.has(id) && !/^(<g [^>]*>)?<rect/.test(html.get(id))) {
      const was = html.get(id);
      const back = shapes.slice(i + 1).find((x) => x.type === "reload" || (x.op === "add" && x.html === was && !drop.has(x)));
      if (back?.op === "add" && back.t > e.t && starts.has(back.t)) { drop.add(back); names.set(back.id, id); return; }
      if (back?.op !== "add" && (back?.shapes ?? drawing?.shapes ?? "").includes(was)) return;
    }
    kept.push({ ...e, id });
  });
  return kept;
}

const duration = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} sec` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} sec` : ""}`;
};
const clock = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// The drawing as it was at time t: the shape events up to t, replayed. After a
// reload, what is still on the page is added anew; what it lost is before.
function shapesAt(shapes, t) {
  const now = new Map();
  let before = "";
  for (const e of shapes) {
    if (e.t > t) break;
    if (e.type === "reload") { now.clear(); before = e.shapes ?? ""; }
    else if (e.op === "remove") now.delete(e.id);
    else now.set(e.id, { html: e.html, t: e.t, end: e.end });
  }
  return { before, items: [...now.values()] };
}

// Fraction [0, 1] of a stroke's arc length drawn by `elapsed` ms, using its
// recorded [x, y, dt] pointer samples (or linear time if samples are absent).
function strokeProgress(points, elapsed, span) {
  if (elapsed <= 0) return 0;
  if (elapsed >= span) return 1;
  if (!points || points.length < 2) return elapsed / Math.max(1, span);
  let total = 0, sofar = 0;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0, t0] = points[i - 1], [x1, y1, t1] = points[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    total += seg;
    if (elapsed >= t1) sofar += seg;
    else if (elapsed > t0) sofar += seg * ((elapsed - t0) / Math.max(1, t1 - t0));
  }
  return total > 0 ? Math.max(0, Math.min(1, sofar / total)) : elapsed / Math.max(1, span);
}

// Pointer position of an active stroke at time t, in drawing-area coordinates.
function cursorAt(strokes, t) {
  const st = strokes.find((s) => s.t <= t && t <= s.end && s.points?.length);
  if (!st) return null;
  const elapsed = t - st.t, pts = st.points;
  let x = pts[0][0], y = pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0, t0] = pts[i - 1], [x1, y1, t1] = pts[i];
    if (elapsed <= t1) {
      const f = t1 > t0 ? Math.max(0, Math.min(1, (elapsed - t0) / (t1 - t0))) : 1;
      x = x0 + (x1 - x0) * f;
      y = y0 + (y1 - y0) * f;
      break;
    }
    x = x1; y = y1;
  }
  return { x, y, erasing: /eras/i.test(st.tool || "") };
}

function lastAt(list, t) {
  if (!list.length) return null;
  let chosen = list[0];
  for (const e of list) {
    if (e.t > t) break;
    chosen = e;
  }
  return chosen;
}

// The replayed drawing at its place: Khan Academy moves a drawing sideways with
// the question (see recorder.js), and the timeline has the shapes without that.
function replayed({ before, items }, drawing) {
  const all = drawing?.shapes ?? "", at = all.lastIndexOf('<g class="ka-moved"');
  const move = at >= 0 && all.endsWith("</g>") ? all.slice(at).match(/^<g [^>]*>/)[0] : "";
  const shapes = items.map((s) => s.html).join("");
  return before + (move ? `${move.replace('class="ka-moved"', 'class="ka-moved ka-replay-now"')}${shapes}</g>` : `<g class="ka-replay-now">${shapes}</g>`);
}

// Desmos' LaTeX as a line of text: "\\frac{x^{2}}{3}" is "(x^2)/(3)".
function plainMath(latex) {
  let s = latex.replace(/\\left|\\right|\\operatorname|\\[ ,;!]/g, "").replace(/\\cdot(?![a-z])/g, "·").replace(/\\times(?![a-z])/g, "×").replace(/\\div(?![a-z])/g, "÷").replace(/\\%/g, "%").replace(/\\le(?![a-z])/g, "≤").replace(/\\ge(?![a-z])/g, "≥")
    .replace(/\\pi(?![a-z])/g, "π").replace(/\\theta(?![a-z])/g, "θ").replace(/\\int(?![a-z])/g, "∫").replace(/\\sum(?![a-z])/g, "∑");
  for (let was = ""; was !== s;) {
    was = s;
    s = s.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)").replace(/\\sqrt\{([^{}]*)\}/g, "√($1)").replace(/\\sqrt\[([^\]]*)\]\{([^{}]*)\}/g, "root$1($2)")
      .replace(/([\^_])\{([^{}]{0,1})\}/g, "$1$2").replace(/([\^_])\{([^{}]*)\}/g, "$1($2)");
  }
  return s.replace(/\\([a-z]+)/gi, "$1").replace(/[{}]/g, "");
}
const formulaText = ({ latex, text, value, table, params }) => {
  if (table) return `table of ${table.map((c) => plainMath(c.latex)).join(", ")}`;
  if (params) return `${plainMath(latex)} (${Object.entries(params).map(([k, v]) => `${plainMath(k)} = ${+v.toPrecision(5)}`).join(", ")})`;
  const line = latex ? plainMath(latex) : text, shown = value === undefined ? "" : `${+value.toPrecision(10)}`;
  return shown && !line.endsWith(`=${shown}`) ? `${line} = ${shown}` : line;
};

// MathJax is 2 MB, so the page only gets it once there's math to show.
let mathJax = null;
const loadMathJax = () => mathJax ??= new Promise((ready, failed) => {
  window.MathJax = { startup: { typeset: false }, options: { enableMenu: false }, svg: { fontCache: "none" } };
  document.head.append(el("script", { src: "mathjax/tex-svg.js", onload: () => MathJax.startup.promise.then(ready, failed), onerror: failed }));
});
// Math as Khan Academy sets it. What MathJax can't read, such as a line that
// was only half typed, stays as text.
function mathView(latex, text) {
  const view = el("span", { textContent: text });
  const typeset = () => {
    const svg = MathJax.tex2svg(latex).querySelector("svg");
    if (!svg || svg.querySelector('[data-mml-node="merror"]')) return;
    view.setAttribute("role", "img");
    view.ariaLabel = text;
    view.replaceChildren(svg);
  };
  if (!latex) return view;
  if (window.MathJax?.tex2svg) typeset(); else loadMathJax().then(typeset, () => {});
  return view;
}
const numberLatex = (n) => `${+n.toPrecision(10)}`.replace(/e\+?(-?\d+)$/, "\\times10^{$1}");
function formulaLatex({ latex, value, params }) {
  if (params) return `${latex}\\quad ${Object.entries(params).map(([k, v]) => `${k}=${+v.toPrecision(5)}`).join(",\\;")}`;
  return value === undefined || latex.endsWith(`=${+value.toPrecision(10)}`) ? latex : `${latex}=${numberLatex(value)}`;
}

function tableView(columns) {
  const row = (tag, cells) => el("tr", {}, ...cells.map((c) => el(tag, {}, mathView(c ?? "", plainMath(c ?? "")))));
  const rows = Math.max(0, ...columns.map((c) => c.values.length));
  return el("table", {}, row("th", columns.map((c) => c.latex)), ...Array.from({ length: rows }, (_, i) => row("td", columns.map((c) => c.values[i]))));
}

// A calculator's window exactly as it was, in a page of its own with the
// styles it had on Khan Academy's.
function windowView(p, styles, name) {
  const AROUND = 16; // its shadow; the same as in replay.css
  const iframe = el("iframe", { title: name }), crop = el("div", { className: "frame-crop" }, iframe), wrap = el("div", { className: "frame-wrap" }, crop);
  iframe.setAttribute("sandbox", "allow-same-origin");
  let now = null, load, drawn = null;
  const fit = () => {
    if (!now) return;
    const [width, height] = now.size.map((n) => Math.ceil(n) + 2 * AROUND);
    // The window, without its shadow, is as wide as the text above it at most.
    const scale = wrap.clientWidth ? Math.min(1, (wrap.clientWidth - 2 * AROUND) / (width - 2 * AROUND)) : 1;
    Object.assign(iframe.style, { width: `${Math.max(now.view[0], width)}px`, height: `${Math.max(now.view[1], height)}px` });
    Object.assign(crop.style, { width: `${width}px`, height: `${height}px`, transform: scale < 1 ? `translateX(${AROUND * (1 - scale)}px) scale(${scale})` : "" });
    wrap.style.height = `${height * scale}px`;
  };
  const draw = () => {
    fit();
    const body = iframe.contentDocument?.body;
    if (!body || iframe.contentDocument.URL !== "about:srcdoc" || drawn === now) return;
    drawn = now;
    const t = document.createElement("template");
    t.innerHTML = now.html;
    // Without scripts, a page doesn't show canvases.
    t.content.querySelectorAll("canvas").forEach((canvas, i) => {
      if (!now.graphs[i]) return;
      const img = el("img", { src: now.graphs[i], className: canvas.className });
      img.style.cssText = canvas.style.cssText;
      canvas.replaceWith(img);
    });
    body.replaceChildren(t.content);
    for (const x of body.querySelectorAll("[data-ka-scroll]")) [x.scrollLeft, x.scrollTop] = x.dataset.kaScroll.split(" ");
  };
  iframe.addEventListener("load", () => { drawn = null; if (now) draw(); });
  addEventListener("resize", fit);
  const show = (look) => {
    wrap.hidden = !look;
    if (!look || look === now) return;
    now = look;
    if (load === now.load) return draw();
    load = now.load;
    drawn = now; // not on the page of the load before
    fit();
    // Its animations are over, and no one is typing in it.
    iframe.srcdoc = pageOf(p, styles, load, `body{padding:${AROUND}px!important}*,::before,::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}`, "");
  };
  return { wrap, show };
}

// What a calculator showed at time t, or, at the end (null), the last there
// was in it: its window, or in a recording from before those were kept, its
// graph, if it has one, and formulas.
function calculatorView(states, name, windows, p, styles) {
  if (!states.some((e) => e.open)) return null;
  const view = windowView(p, styles, name);
  const image = el("img", { alt: "The calculator's graph" }), list = el("ul");
  const lines = el("div", {}, el("strong", { textContent: name }), list), box = el("div", { className: "calc" }, view.wrap, image, lines);
  let shown = null;
  const show = (t) => {
    const now = t === null ? states.findLast((e) => e.formulas?.length) ?? states.findLast((e) => e.open) : states.findLast((e) => e.t <= t);
    box.hidden = !now?.open;
    if (box.hidden) return;
    // Its looks from when it opened until it closed. The first is a moment after it opened.
    const at = states.indexOf(now), from = states.slice(0, at).findLast((e) => !e.open)?.t ?? -Infinity, to = states.slice(at).find((e) => !e.open)?.t ?? Infinity;
    const looks = windows.filter((w) => w.t >= from && w.t <= to), look = t === null ? looks.at(-1) : looks.findLast((w) => w.t <= t) ?? looks[0];
    view.show(look);
    lines.hidden = !!look;
    if (look) { image.hidden = true; shown = null; return; }
    if (now === shown) return;
    shown = now;
    // An event has the graph only when it looked different from the one before.
    // Once closed, the next one to open can be of another kind.
    const until = states.slice(0, states.indexOf(now) + 1), graph = until.slice(until.findLastIndex((e) => !e.open) + 1).findLast((e) => e.image)?.image;
    image.hidden = !graph;
    if (graph) image.src = graph;
    list.replaceChildren(...now.formulas.map((f) => {
      const line = el("li", { className: [f.hidden && "off", f.text && "text"].filter(Boolean).join(" ") }, f.table ? tableView(f.table) : f.latex ? mathView(formulaLatex(f), formulaText(f)) : formulaText(f));
      // A line that comes to a number draws nothing, so its color is nowhere in the graph.
      if (f.color && f.value === undefined) line.style.setProperty("--color", f.color);
      return line;
    }));
  };
  return { box, show };
}

const EVENT_LABELS = {
  shown: "Question shown", reload: "Question reopened", hidden: "Left the page", visible: "Came back",
  scroll: "Scrolled", check: "Check", hint: "Hint", skip: "Skip", next: "Next question", "start-over": "Start over",
};
function eventLabel(e) {
  if (e.type === "result") return LABELS[e.status] || e.status;
  if (e.type === "scratchpad") return e.open ? "Scratchpad opened" : "Scratchpad closed";
  if (e.type === "calculator") return !e.open ? "Calculator closed" : e.formulas.length ? `Calculator: ${formulaText(e.formulas.at(-1))}` : "Calculator open";
  if (e.type === "tool") return e.value ? `${e.name} ${e.value}` : e.name;
  if (e.type === "stroke") return `${e.tool || "Stroke"} (${duration(e.end - e.t)})`;
  if (e.type === "shape") return `Shape ${e.op === "add" ? "drawn" : e.op === "change" ? "changed" : "removed"}`;
  if (e.type === "answer") return `Answer: ${e.target}${e.value != null ? ` = ${e.value}` : ""}`;
  if (e.type === "click") return `Clicked ${e.target}`;
  return EVENT_LABELS[e.type] || e.type;
}

// The legend's entries, in its order: which marks each stands for.
const KEYS = [["working", "Working it out"], ["entering", "Entering the answer"], ["stroke", "Drawing"], ["erase", "Erasing"],
  ["correct", "Correct"], ["incorrect", "Incorrect"], ["calculator", "Calculator"], ["hint", "Hint"], ["skip", "Skipped"], ["reload", "Reopened"], ["idle", "Idle"], ["hidden", "Away from the page"]];

// What to mark on the question's time: parts of it, and moments.
function marks(a) {
  const parts = [], dots = [];
  for (const tr of a.tries) {
    const titles = { working: `Working it out: ${duration(tr.working)}`, entering: `Entering the answer: ${duration(tr.entering)}` };
    for (const { key, idle, from, to } of tr.parts) parts.push({ key: idle ? "idle" : key, title: idle ? "Idle" : titles[key], from, to });
  }
  for (const [h, v] of a.hidden) if (h < a.end) parts.push({ key: "hidden", title: "Away from the page", from: h, to: Math.min(v, a.end) });
  for (const s of a.strokes) parts.push({ key: /eras/i.test(s.tool || "") ? "erase" : "stroke", title: eventLabel(s), from: s.t, to: s.end });
  for (const e of a.ev) {
    const key = e.type === "result" ? e.status : e.type;
    if (["calculator", "correct", "incorrect", "hint", "skip", "reload"].includes(key)) dots.push({ key, title: `${clock(e.t - a.start)} · ${eventLabel(e)}`, at: e.t });
  }
  const used = new Set([...parts, ...dots].map((m) => m.key));
  return { parts, dots, keys: KEYS.filter(([key]) => used.has(key)) };
}
const tryText = (tr) => [[tr.working, "working it out"], [tr.entering, "entering the answer"]].filter(([ms]) => ms >= 1000).map(([ms, what]) => `${duration(ms)} ${what}`).join(", ") || "less than 1 sec";
const strokesText = (a) => `${a.strokes.length} stroke${a.strokes.length === 1 ? "" : "s"} on the scratchpad${a.erases ? `, ${a.erases} erasing` : ""}`;

// The question p, and how it was at a time: seek(null) is the end.
function questionView(p, styles, drawing, events) {
  const a = events?.length ? analyze(events, drawing) : null;
  const calculators = a ? [[undefined, "Calculator"], ["financial", "Financial Calculators"]].map(([which, name]) => {
    const of = (events) => events.filter((e) => e.which === which);
    return calculatorView(of(a.calculator), name, of(a.windows), p, styles);
  }).filter(Boolean) : [];
  // The replay swaps the page snapshot (when changed), shapes (with smooth
  // mid-stroke progress and live cursor), and scroll viewport; null puts back
  // the final page and drawing as stored last.
  let doc = null, pending, page = null, shownHtml = p.html;
  const setState = (state) => {
    pending = state;
    if (doc?.body) {
      const wantHtml = state?.pageHtml ?? p.html;
      if (wantHtml !== shownHtml) {
        shownHtml = wantHtml;
        doc.body.innerHTML = withDrawing(wantHtml, null, true);
      }
      const svg = doc.querySelector('[data-testid="drawing-area"] svg');
      const g = svg?.querySelector(":scope > g");
      if (g) {
        g.innerHTML = state ? replayed(state.shapes, drawing) : drawing?.shapes ?? "";
        if (state) {
          const nowGroup = g.querySelector(".ka-replay-now");
          if (nowGroup) {
            state.shapes.items.forEach((item, i) => {
              if (!item.end || state.t < item.t || state.t >= item.end) return;
              const node = nowGroup.children[i];
              const path = node?.matches?.("path") ? node : node?.querySelector?.("path");
              if (!path || typeof path.getTotalLength !== "function") return;
              const len = path.getTotalLength();
              if (!len) return;
              const st = state.strokes.find((s) => s.t === item.t) || state.strokes.find((s) => s.t <= item.t && s.end >= item.end);
              const frac = strokeProgress(st?.points, state.t - item.t, item.end - item.t);
              path.style.strokeDasharray = `${len}`;
              path.style.strokeDashoffset = `${len * (1 - frac)}`;
            });
          }
        }
      }
      if (svg) {
        svg.querySelector(".ka-replay-cursor")?.remove();
        if (state?.cursor) {
          const c = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
          c.setAttribute("class", state.cursor.erasing ? "ka-replay-cursor erasing" : "ka-replay-cursor");
          c.setAttribute("cx", state.cursor.x);
          c.setAttribute("cy", state.cursor.y);
          c.setAttribute("r", state.cursor.erasing ? "10" : "4");
          c.setAttribute("fill", state.cursor.erasing ? "rgba(224,123,0,0.22)" : "rgba(24,101,242,0.85)");
          c.setAttribute("stroke", state.cursor.erasing ? "#e07b00" : "#fff");
          c.setAttribute("stroke-width", "1.5");
          svg.append(c);
        }
      }
    }
    page?.fit(); // what was erased later or opened as a hint can change height
    page?.setViewport(state?.scroll ?? null);
  };
  const seek = (t) => {
    for (const c of calculators) c.show(t);
    setState(t === null ? null : {
      t,
      shapes: shapesAt(a.shapes, t),
      pageHtml: lastAt(a.pages, t)?.html ?? null,
      scroll: lastAt(a.scrolls, t),
      cursor: cursorAt(a.strokes, t),
      strokes: a.strokes,
    });
  };
  page = frame(p, styles, drawing, (d) => { doc = d; if (pending !== undefined) setState(pending); }, !!a);
  return { a, wrap: page.wrap, calculators: calculators.map((c) => c.box), seek };
}
