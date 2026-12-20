// Lists recorded practice sessions, or shows the questions of the sessions in
// ?ids=a,b: each as the page looked, with the scratchpad drawing on top.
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
function withDrawing(html, drawing) {
  if (!drawing?.shapes) return html;
  const t = document.createElement("template");
  t.innerHTML = html;
  const area = t.content.querySelector('[data-testid="drawing-area"]');
  if (!area) return html;
  area.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="display:block"><g>${drawing.shapes}</g></svg>`;
  area.style.display = "block";
  return t.innerHTML;
}

function frame(problem, styles, drawing) {
  const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const sheets = (styles?.sheets || []).map((s) => {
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
    `<style>html,body{margin:0;background:#fff;overflow:hidden}</style></head><body${attrs(problem.bodyAttrs)}>${withDrawing(problem.html, drawing)}</body></html>`;
  const crop = el("div", { className: "frame-crop" }, iframe);
  crop.style.width = `${width}px`;
  const wrap = el("div", { className: "frame-wrap" }, crop);
  // Height to the content; scale down to the card if the exercise is wider.
  const fit = () => {
    const doc = iframe.contentDocument;
    if (!doc?.body) return;
    const height = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
    const scale = Math.min(1, wrap.clientWidth / width);
    iframe.style.height = `${height}px`;
    crop.style.transform = `scale(${scale})`;
    wrap.style.height = `${height * scale}px`;
  };
  iframe.addEventListener("load", () => { fit(); setTimeout(fit, 500); setTimeout(fit, 2000); });
  addEventListener("resize", fit);
  return wrap;
}

const LABELS = { correct: "Correct", incorrect: "Incorrect", unanswered: "Not checked", skipped: "Skipped" };

async function show(id) {
  const [s, styles, problems, drawings] = await Promise.all([HistoryDB.session(id), HistoryDB.styles(id), HistoryDB.problems(id), HistoryDB.drawings(id)]);
  const drawingOf = new Map(drawings.map((d) => [d.problemId, d]));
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
    section.append(el("div", { className: "problem" },
      el("div", { className: "problem-head" },
        el("strong", { textContent: `Question ${p.index + 1}` }), ...tries,
        el("span", { className: "meta", textContent: (drawing?.shapes || p.drawn ? "With scratchpad · " : "") + time(p.startedAt) })),
      frame(p, styles, drawing)));
  }
  main.append(section);
}

(async () => {
  if (!ids) return list();
  main.append(el("p", {}, el("a", { href: "viewer.html", textContent: "← All sessions" })));
  for (const id of ids) await show(id);
})();
