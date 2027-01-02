// Lists recorded practice sessions, or shows the questions of the sessions in
// ?ids=a,b: each as the page looked, with the scratchpad drawing on top, and
// its timeline: how long working it out and entering the answer took, and a
// replay of the drawing.
const main = document.getElementById("main");
const ids = new URLSearchParams(location.search).get("ids")?.split(",").filter(Boolean);

const day = (t) => new Date(t).toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
// "1:33 p.m.", as Khan Academy writes it.
const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s([AP])M\b/, (_, half) => ` ${half.toLowerCase()}.m.`);
const date = (t) => `${new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} at ${time(t)}`;
const icon = (path) => { const t = document.createElement("template"); t.innerHTML = `<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`; return t.content.firstChild; };
const PENCIL = "M230.14,70.54,185.46,25.85a20,20,0,0,0-28.29,0L33.86,149.17A19.85,19.85,0,0,0,28,163.31V208a20,20,0,0,0,20,20H92.69a19.86,19.86,0,0,0,14.14-5.86L230.14,98.82a20,20,0,0,0,0-28.28ZM91,204H52V165l84-84,39,39ZM192,103,153,64l18.34-18.34,39,39Z"; // Phosphor (MIT)
const BACK = "M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z";
const lastStatus = (p) => p.attempts.at(-1)?.status ?? "unanswered";
const byStart = (a, b) => a.startedAt - b.startedAt;

// What was dictated (dictate.js), to download or delete.
async function takesRow() {
  const takes = await TakesDB.all();
  if (!takes.length) return;
  const seconds = Math.round(takes.reduce((sum, { audio }) => sum + (audio.size - 44) / 32000, 0));
  const save = el("button", { className: "save", textContent: "Download" }), drop = el("button", { textContent: "Delete" });
  const row = el("div", { className: "row" }, el("span", { className: "title grow", textContent: "Dictation recordings" }),
    el("span", { className: "meta", textContent: `${takes.length} take${takes.length === 1 ? "" : "s"} · ${seconds} sec` }), save, drop);
  save.onclick = async () => {
    const href = URL.createObjectURL(await TakesDB.archive());
    el("a", { href, download: `dictation-takes-${new Date().toISOString().slice(0, 10)}.tar` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60e3);
  };
  drop.onclick = async () => {
    if (!confirm("Delete all dictation recordings?")) return;
    await chrome.runtime.sendMessage({ type: "takes:clear" });
    row.remove();
  };
  main.append(row);
}

// Connecting a phone and a computer (sync.js).
async function syncRow() {
  const { me, others, at, error } = await chrome.runtime.sendMessage({ type: "sync:status" });
  const [first] = others, open = el("button", { textContent: others.length ? "Manage" : "Connect", onclick: () => { location.href = "sync.html"; } });
  main.append(el("div", { className: "row" },
    el("div", { className: "grow" }, el("div", { className: "title", textContent: others.length > 1 ? `Synced with ${others.length} devices` : first ? `Synced with your ${first.name === "Computer" ? "computer" : first.name}` : `Sync with your ${me.kind === "phone" ? "computer" : "phone"}` }),
      el("div", { className: "meta", textContent: !others.length ? "Have the same questions and problem feed on both." : error ?? (at ? `Last synced ${day(at) === day(Date.now()) ? `at ${time(at)}` : date(at)}` : "Syncing…") })), open));
}

async function list() {
  main.append(el("div", { className: "head" }, el("h1", { textContent: "Question history" })));
  await syncRow();
  await takesRow();
  const sessions = (await HistoryDB.sessions()).sort((a, b) => b.startedAt - a.startedAt);
  if (!sessions.length) {
    main.append(el("p", { className: "empty", textContent: "Nothing recorded yet. Answer a question on a Khan Academy exercise and it shows up here." }));
    return;
  }
  const { courses = {} } = await chrome.storage.local.get("courses");
  const table = el("div", { className: "table" }, el("div", { className: "cols" }, el("span", { textContent: "Activity" }), el("span", { textContent: "Date" }), el("span", { textContent: "Correct/total problems" })));
  main.append(table);
  for (const s of sessions) {
    const problems = await HistoryDB.problems(s.id);
    const course = courses[s.path?.match(/^\/[^/]+\/[^/]+/)?.[0]]?.title;
    table.append(el("a", { className: "row", href: `?ids=${encodeURIComponent(s.id)}` },
      el("span", { className: "activity" }, icon(PENCIL), el("span", {}, el("div", { className: "title", textContent: s.title }), course ? el("div", { className: "meta", textContent: course }) : null)),
      el("span", { textContent: date(s.startedAt) }),
      el("span", { textContent: problems.length ? `${problems.filter((p) => p.attempts[0]?.status === "correct").length}/${problems.length}` : "–" })));
  }
}

// Summary, and the question's time as one track to replay it on, with its tries,
// their results and what was drawn.
function timelineView({ a, calculators, seek }) {
  const span = Math.max(1, a.end - a.start);
  const x = (t) => `${((t - a.start) / span) * 100}%`;
  const bar = el("div", { className: "tl-bar" }), track = el("div", { className: "tl-phases" }), { parts, dots, keys } = marks(a);
  bar.append(track);
  const mark = (into, { key, title, from, to }) => {
    const m = el("span", { className: `tl-mark ${key}`, title });
    m.style.left = x(from);
    if (to !== undefined) m.style.width = `${Math.max(0.3, ((to - from) / span) * 100)}%`;
    into.append(m);
  };
  for (const part of parts) mark(track, part);
  for (const { key, title, at } of dots) mark(bar, { key, title, from: at });

  const lines = a.tries.map((tr, i) => el("div", {}, el("strong", { textContent: `Try ${i + 1}` }), ` ${tryText(tr)}`));
  const summary = el("div", { className: "tl-summary" }, ...lines,
    el("div", { className: "meta", textContent: `Time on this question: ${duration(a.worked)}${a.strokes.length ? ` · ${strokesText(a)}` : ""}` }));
  const legend = el("div", { className: "tl-legend" },
    ...keys.map(([key, text]) => el("span", {}, el("span", { className: `tl-key ${key}` }), text)));

  const slider = el("input", { type: "range", min: a.start, max: a.end, value: a.end, step: "any", className: "tl-slider", ariaLabel: "Replay position" });
  const at = el("span", { className: "meta tl-at" });
  const show = () => {
    const t = +slider.value;
    const last = a.ev.filter((e) => e.t <= t && !QUIET.includes(e.type)).at(-1);
    at.textContent = `${clock(t - a.start)} / ${clock(span)}${last && t < a.end ? ` · ${eventLabel(last)}` : ""}`;
    seek(t >= a.end ? null : t);
  };
  slider.addEventListener("input", show);
  let raf = 0, lastFrame = 0;
  const stop = () => { cancelAnimationFrame(raf); raf = 0; play.textContent = "Replay"; };
  const step = (now) => {
    const dt = Math.min(100, now - lastFrame);
    lastFrame = now;
    slider.value = Math.min(a.end, +slider.value + dt * 4);
    show();
    if (+slider.value >= a.end) return stop();
    raf = requestAnimationFrame(step);
  };
  const play = el("button", { textContent: "Replay", title: "At 4 times the speed", className: "tl-play", onclick: () => {
    if (raf) return stop();
    if (+slider.value >= a.end) slider.value = a.start;
    play.textContent = "Pause";
    lastFrame = performance.now();
    raf = requestAnimationFrame(step);
  } });
  show();
  return el("div", { className: "timeline" }, summary, legend, el("div", { className: "tl-track" }, bar, slider), el("div", { className: "tl-controls" }, play, at), ...calculators);
}

async function show(id) {
  const [s, styles, problems, drawings, timelines] = await Promise.all([HistoryDB.session(id), HistoryDB.styles(id),
    HistoryDB.problems(id), HistoryDB.drawings(id), HistoryDB.timelines(id)]);
  const drawingOf = new Map(drawings.map((d) => [d.problemId, d]));
  const timelineOf = new Map(timelines.map((t) => [t.problemId, t]));
  if (!s) return;
  const del = el("button", { textContent: "Delete", onclick: async () => {
    if (!confirm(`Delete "${s.title}" from ${day(s.startedAt)}?`)) return;
    await chrome.runtime.sendMessage({ type: "history:delete", id });
    if (ids.length === 1) location.replace("viewer.html"); else section.remove();
  } });
  const section = el("section", { className: "session" },
    el("div", { className: "head" },
      el("div", {}, el("h1", { textContent: s.title }),
        el("p", { className: "meta" }, `${date(s.startedAt)} · `, el("a", { href: `https://www.khanacademy.org${s.path}`, target: "_blank", textContent: "Go to exercise" }))),
      del));
  for (const p of problems.sort(byStart)) {
    const drawing = drawingOf.get(p.id);
    const tries = p.attempts.map((a) => el("span", { className: `badge ${a.status}`, textContent: LABELS[a.status] || a.status }));
    if (!tries.length) tries.push(el("span", { className: "badge", textContent: LABELS.unanswered }));
    const question = questionView(p, styles, drawing, timelineOf.get(p.id)?.events);
    section.append(el("div", { className: "problem" },
      el("div", { className: "problem-head" },
        el("strong", { textContent: `Question ${p.index + 1}` }), ...tries,
        el("span", { className: "meta", textContent: (drawing?.shapes || p.drawn ? "With scratchpad · " : "") + time(p.startedAt) })),
      question.a ? timelineView(question) : null,
      question.wrap, question.last.length ? el("div", { className: "last" }, ...question.last) : null));
  }
  main.append(section);
}

(async () => {
  if (!ids) {
    // What came in from another device.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.sync) return;
      listed = listed.then(async () => {
        const at = scrollY;
        main.replaceChildren();
        await list();
        scrollTo(0, at);
      });
    });
    let listed = list();
    return;
  }
  main.append(el("a", { className: "back", href: "viewer.html" }, icon(BACK), "Question history"));
  for (const id of ids) await show(id);
})();
