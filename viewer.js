// Lists recorded practice sessions, or shows the questions of the sessions in
// ?ids=a,b: each as the page looked, with the scratchpad drawing on top, and
// its timeline: how long working it out and entering the answer took, and a
// replay of the drawing.
const main = document.getElementById("main");
const ids = new URLSearchParams(location.search).get("ids")?.split(",").filter(Boolean);

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null));
  return e;
}

const day = (t) => new Date(t).toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const lastStatus = (p) => p.attempts.at(-1)?.status ?? "unanswered";
const byStart = (a, b) => a.startedAt - b.startedAt;

async function list() {
  const sessions = (await HistoryDB.sessions()).sort((a, b) => b.startedAt - a.startedAt);
  if (!sessions.length) {
    main.append(el("p", { className: "empty", textContent: "Nothing recorded yet. Answer a question on a Khan Academy exercise and it shows up here." }));
    return;
  }
  let heading = "";
  for (const s of sessions) {
    if (day(s.startedAt) !== heading) main.append(el("h2", { textContent: heading = day(s.startedAt) }));
    const problems = (await HistoryDB.problems(s.id)).sort(byStart);
    const marks = el("span", { className: "marks" }, ...problems.map((p) => el("span", { className: `mark ${lastStatus(p)}`, title: lastStatus(p) })));
    main.append(el("a", { className: "row", href: `?ids=${encodeURIComponent(s.id)}` },
      el("span", { className: "title", textContent: s.title }),
      marks,
      el("span", { className: "meta", textContent: `${problems.length} question${problems.length === 1 ? "" : "s"} · ${time(s.startedAt)}` })));
  }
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

function frame(problem, styles, drawing, onLoad, replayable) {
  const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const sheets = (styles?.loads?.[problem.load] ?? styles?.sheets ?? []).map((s) => {
    const media = s.media ? ` media="${attr(s.media)}"` : "";
    return s.href ? `<link rel="stylesheet" href="${attr(s.href)}"${media}>` : `<style${media}>${s.css.replace(/<\/style/gi, "<\\/style")}</style>`;
  }).join("");
  const iframe = el("iframe", { title: `Question ${problem.index + 1}` });
  // No scripts run in the snapshot; same origin only so its height can be read.
  iframe.setAttribute("sandbox", "allow-same-origin");
  // Lay it out at the window width it was recorded at, so the page's media
  // queries pick the same layout, then show only the exercise's width.
  const width = problem.width || 900;
  iframe.style.width = `${Math.max(width, problem.viewportWidth || width)}px`;
  iframe.style.height = "400px";
  const attrs = (o = {}) => Object.entries(o).map(([k, v]) => ` ${k.replace(/[^\w:-]/g, "")}="${attr(v)}"`).join("");
  iframe.srcdoc = `<!DOCTYPE html><html${attrs(problem.htmlAttrs)}><head><meta charset="utf-8"><base href="https://www.khanacademy.org/">${sheets}` +
    // Focus mode's room above the question (content.js), which snapshots from before the panel's id was kept miss.
    `<style>html,body{margin:0;background:#fff;overflow:hidden}html.ka-stylus-focus .exercise-chrome-content-for-mobile-zoom{padding-top:62px!important}</style></head><body${attrs(problem.bodyAttrs)}>${withDrawing(problem.html, drawing, replayable)}</body></html>`;
  const crop = el("div", { className: "frame-crop" }, iframe);
  crop.style.width = `${width}px`;
  const wrap = el("div", { className: "frame-wrap" }, crop);
  // Height to the content; scale down to the card if the exercise is wider.
  const fit = () => {
    const doc = iframe.contentDocument;
    if (!doc?.body) return;
    makeRoom(doc);
    const height = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
    const scale = Math.min(1, wrap.clientWidth / width);
    iframe.style.height = `${height}px`;
    crop.style.transform = `scale(${scale})`;
    wrap.style.height = `${height * scale}px`;
  };
  iframe.addEventListener("load", () => { fit(); setTimeout(fit, 500); setTimeout(fit, 2000); onLoad?.(iframe.contentDocument); });
  addEventListener("resize", fit);
  return { wrap, fit };
}

const LABELS = { correct: "Correct", incorrect: "Incorrect", unanswered: "Not checked", skipped: "Skipped" };

// What a question's timeline says: each try split into working it out (from
// when the question showed, or the last try's result, to the last answer
// input) and entering the answer (from there to Check), as time really worked
// (work.js); and how the scratchpad was used.
function analyze(events) {
  const ev = [...events].sort((a, b) => a.t - b.t);
  const hidden = [];
  for (const [i, e] of ev.entries()) {
    if (e.type === "hidden") hidden.push([e.t, Infinity]);
    // Back on a question left for another page: away since the last thing done on it.
    else if (e.type === "reload" && i && hidden.at(-1)?.[1] !== Infinity) hidden.push([ev[i - 1].t, e.t]);
    // A reload records "hidden" as the page unloads, and no "visible": anything
    // the user does shows the tab is back.
    else if (!["shape", "result"].includes(e.type) && hidden.at(-1)?.[1] === Infinity) hidden.at(-1)[1] = e.t;
  }
  // When the user did something: not what the page does by itself, nor scrolling.
  const did = ev.filter((e) => !["shape", "page", "scroll", "hidden", "visible"].includes(e.type))
    .flatMap((e) => e.type === "stroke" ? [e.t, ...(e.points ?? []).map(([, , dt]) => e.t + dt), e.end ?? e.t] : [e.t])
    .sort((a, b) => a - b);
  const worked = (a, b) => workedMs([a, ...did.filter((t) => t > a && t < b), b], hidden);
  const start = ev.find((e) => e.type === "shown")?.t ?? ev[0]?.t;
  const tries = [];
  let from = start, lastAnswer = null;
  for (const e of ev) {
    if (e.type === "answer" && e.t >= from) lastAnswer = e.t;
    else if (e.type === "check") {
      const split = lastAnswer ?? e.t;
      tries.push({ from, split, check: e.t, working: worked(from, split), entering: worked(split, e.t) });
      from = e.t; lastAnswer = null;
    } else if (e.type === "result" && tries.length) {
      tries.at(-1).status = e.status;
      from = e.t;
    }
  }
  const strokes = ev.filter((e) => e.type === "stroke");
  const erasing = (s) => /eras/i.test(s.tool || "");
  return {
    ev, hidden, tries, start, end: ev.at(-1)?.t ?? start, worked: worked(start, ev.at(-1)?.t ?? start),
    strokes, drawingMs: strokes.reduce((ms, s) => ms + s.end - s.t, 0),
    erases: strokes.filter(erasing).length,
    shapes: ev.filter((e) => e.type === "shape" || e.type === "reload"),
    calculator: ev.filter((e) => e.type === "calculator"),
  };
}

const duration = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// The drawing as it was at time t: the shape events up to t, replayed. After a
// reload, what is still on the page is added anew; what it lost is before.
function shapesAt(shapes, t) {
  const now = new Map();
  let before = "";
  for (const e of shapes) {
    if (e.t > t) break;
    if (e.type === "reload") { now.clear(); before = e.shapes ?? ""; }
    else if (e.op === "remove") now.delete(e.id); else now.set(e.id, e.html);
  }
  return { before, shapes: [...now.values()].join("") };
}

// The replayed drawing at its place: Khan Academy moves a drawing sideways with
// the question (see recorder.js), and the timeline has the shapes without that.
function replayed({ before, shapes }, drawing) {
  const all = drawing?.shapes ?? "", at = all.lastIndexOf('<g class="ka-moved"');
  const move = at >= 0 && all.endsWith("</g>") ? all.slice(at).match(/^<g [^>]*>/)[0] : "";
  return before + (move ? `${move}${shapes}</g>` : shapes);
}

// Desmos' LaTeX as a line of text: "\\frac{x^{2}}{3}" is "(x^2)/(3)".
function plainMath(latex) {
  let s = latex.replace(/\\left|\\right|\\operatorname|\\[ ,;!]/g, "").replace(/\\cdot|\\times/g, "·").replace(/\\le(?![a-z])/g, "≤").replace(/\\ge(?![a-z])/g, "≥")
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
  const line = latex ? plainMath(latex) : text, shown = value === undefined ? "" : `${+value.toPrecision(8)}`;
  return shown && !line.endsWith(`=${shown}`) ? `${line} = ${shown}` : line;
};

function tableView(columns) {
  const row = (tag, cells) => el("tr", {}, ...cells.map((c) => el(tag, { textContent: plainMath(c ?? "") })));
  const rows = Math.max(0, ...columns.map((c) => c.values.length));
  return el("table", {}, row("th", columns.map((c) => c.latex)), ...Array.from({ length: rows }, (_, i) => row("td", columns.map((c) => c.values[i]))));
}

// What the calculator showed: its graph and formulas at time t, or, at the end
// (null), the last there was in it.
function calculatorView(states) {
  if (!states.some((e) => e.open)) return null;
  const image = el("img", { alt: "The calculator's graph" }), list = el("ul");
  const box = el("div", { className: "calc" }, image, el("div", {}, el("strong", { textContent: "Calculator" }), list));
  let shown = null;
  const show = (t) => {
    const now = t === null ? states.findLast((e) => e.formulas?.length) ?? states.findLast((e) => e.open) : states.findLast((e) => e.t <= t);
    box.hidden = !now?.open;
    if (box.hidden || now === shown) return;
    shown = now;
    // An event has the graph only when it looked different from the one before.
    image.src = states.slice(0, states.indexOf(now) + 1).findLast((e) => e.image)?.image ?? "";
    list.replaceChildren(...now.formulas.map((f) => {
      const line = el("li", { className: f.hidden ? "off" : "", textContent: f.table ? "" : formulaText(f) });
      if (f.table) line.append(tableView(f.table));
      line.style.setProperty("--color", f.color);
      return line;
    }));
  };
  return { box, show };
}

const EVENT_LABELS = {
  shown: "Question shown", reload: "Question reopened", hidden: "Tab hidden", visible: "Tab shown",
  check: "Check", hint: "Hint", skip: "Skip", next: "Next question", "start-over": "Start over",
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

// Summary, a bar of the question's time with its tries, strokes and answer
// inputs, and a slider that shows the drawing as it was at that moment.
function timelineView(a, setDrawing) {
  const span = Math.max(1, a.end - a.start);
  const x = (t) => `${((t - a.start) / span) * 100}%`;
  const box = (cls, from, to, title) => {
    const b = el("span", { className: cls, title });
    b.style.left = x(from);
    b.style.width = `${Math.max(0.3, ((to - from) / span) * 100)}%`;
    return b;
  };
  const bar = el("div", { className: "tl-bar" });
  for (const [h, v] of a.hidden) bar.append(box("tl-hidden", h, Math.min(v, a.end), "Tab hidden"));
  for (const tr of a.tries) {
    bar.append(box("tl-working", tr.from, tr.split, `Working it out: ${duration(tr.working)}`));
    bar.append(box("tl-entering", tr.split, tr.check, `Entering the answer: ${duration(tr.entering)}`));
  }
  for (const s of a.strokes) bar.append(box(`tl-stroke${/eras/i.test(s.tool || "") ? " erase" : ""}`, s.t, s.end, eventLabel(s)));
  for (const e of a.ev) {
    if (!["answer", "calculator", "check", "result", "hint", "skip", "reload"].includes(e.type)) continue;
    const m = el("span", { className: `tl-mark ${e.type} ${e.status || ""}`, title: `${duration(e.t - a.start)} · ${eventLabel(e)}` });
    m.style.left = x(e.t);
    bar.append(m);
  }
  const cursor = el("span", { className: "tl-cursor" });
  bar.append(cursor);

  const lines = a.tries.map((tr, i) => el("div", { className: "tl-try" },
    el("span", { className: `badge ${tr.status || ""}`, textContent: a.tries.length > 1 ? `Try ${i + 1}` : "Try" }),
    el("span", { className: "tl-key working" }), `Working it out ${duration(tr.working)}`,
    el("span", { className: "tl-key entering" }), `Entering the answer ${duration(tr.entering)}`));
  const draw = a.strokes.length
    ? `${a.strokes.length} stroke${a.strokes.length === 1 ? "" : "s"} (${a.erases} erasing), ${duration(a.drawingMs)} with the pen down`
    : "No scratchpad strokes";
  const summary = el("div", { className: "tl-summary" }, ...lines,
    el("div", { className: "meta", textContent: `${draw} · ${duration(a.worked)} of work on the question` }));

  const slider = el("input", { type: "range", min: a.start, max: a.end, value: a.end, step: "any", className: "tl-slider" });
  const at = el("span", { className: "meta tl-at" });
  const calculator = calculatorView(a.calculator);
  const show = () => {
    const t = +slider.value;
    cursor.style.left = x(t);
    calculator?.show(t >= a.end ? null : t);
    const last = a.ev.filter((e) => e.t <= t).at(-1);
    at.textContent = `${duration(t - a.start)}${last ? ` · ${eventLabel(last)}` : ""}`;
    setDrawing(t >= a.end ? null : shapesAt(a.shapes, t));
  };
  slider.addEventListener("input", show);
  bar.addEventListener("click", (e) => {
    const r = bar.getBoundingClientRect();
    slider.value = a.start + ((e.clientX - r.left) / r.width) * span;
    show();
  });
  let playing = 0;
  const play = el("button", { textContent: "Replay (4×)", className: "tl-play", onclick: () => {
    if (playing) { clearInterval(playing); playing = 0; play.textContent = "Replay (4×)"; return; }
    if (+slider.value >= a.end) slider.value = a.start;
    play.textContent = "Pause";
    playing = setInterval(() => {
      slider.value = +slider.value + 200;
      show();
      if (+slider.value >= a.end) play.click();
    }, 50);
  } });
  show();
  return el("div", { className: "timeline" }, summary, bar, el("div", { className: "tl-controls" }, play, slider, at), calculator?.box);
}

async function show(id) {
  const [s, styles, problems, drawings, timelines] = await Promise.all([HistoryDB.session(id), HistoryDB.styles(id),
    HistoryDB.problems(id), HistoryDB.drawings(id), HistoryDB.timelines(id)]);
  const drawingOf = new Map(drawings.map((d) => [d.problemId, d]));
  const timelineOf = new Map(timelines.map((t) => [t.problemId, t]));
  if (!s) return;
  const del = el("button", { textContent: "Delete", onclick: async () => {
    if (!confirm(`Delete "${s.title}" from ${day(s.startedAt)}?`)) return;
    await HistoryDB.deleteSession(id);
    section.remove();
  } });
  const section = el("section", { className: "session" },
    el("div", { className: "session-head" },
      el("h2", {}, el("a", { href: `https://www.khanacademy.org${s.path}`, target: "_blank", textContent: s.title })),
      el("span", { className: "meta", textContent: `${day(s.startedAt)} · ${time(s.startedAt)}` }),
      del));
  for (const p of problems.sort(byStart)) {
    const drawing = drawingOf.get(p.id);
    const tries = p.attempts.map((a) => el("span", { className: `badge ${a.status}`, textContent: LABELS[a.status] || a.status }));
    if (!tries.length) tries.push(el("span", { className: "badge", textContent: LABELS.unanswered }));
    // The replay swaps the shapes in the snapshot's drawing area; null puts
    // back the drawing as it was stored last.
    let doc = null, pending, page = null;
    const setDrawing = (shapes) => {
      pending = shapes;
      const g = doc?.querySelector('[data-testid="drawing-area"] svg > g');
      if (g) g.innerHTML = shapes ? replayed(shapes, drawing) : drawing?.shapes ?? "";
      page?.fit(); // what was erased later can be lower down
    };
    const events = timelineOf.get(p.id)?.events;
    page = frame(p, styles, drawing, (d) => { doc = d; if (pending !== undefined) setDrawing(pending); }, !!events?.length);
    section.append(el("div", { className: "problem" },
      el("div", { className: "problem-head" },
        el("strong", { textContent: `Question ${p.index + 1}` }), ...tries,
        el("span", { className: "meta", textContent: (drawing?.shapes || p.drawn ? "With scratchpad · " : "") + time(p.startedAt) })),
      events?.length ? timelineView(analyze(events), setDrawing) : null,
      page.wrap));
  }
  main.append(section);
}

(async () => {
  if (!ids) return list();
  main.append(el("p", {}, el("a", { href: "viewer.html", textContent: "← All sessions" })));
  for (const id of ids) await show(id);
})();
