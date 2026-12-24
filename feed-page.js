// The problem feed's page: start it, choose its courses and length, and see
// whether it's working. feed.js runs the feed on Khan Academy's pages.
const main = document.getElementById("main");
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const KHAN = "https://www.khanacademy.org";

const share = ({ n, of }) => (of ? `${Math.round((100 * n) / of)}%` : "–");
const row = (name, about, value) => el("div", { className: "row" },
  el("div", { className: "grow" }, el("strong", { textContent: name }), el("div", { className: "meta", textContent: about })), value);

function coursesBox(courses, skills) {
  const box = el("div", { className: "box" });
  for (const c of Object.values(courses)) {
    const done = c.skills.filter((s) => KaFeedCore.isDone(s, skills)).length;
    const on = el("input", { type: "checkbox", checked: c.on, id: c.id });
    on.addEventListener("change", async () => {
      const { courses } = await chrome.storage.local.get("courses");
      courses[c.id].on = on.checked;
      chrome.storage.local.set({ courses });
    });
    box.append(el("label", { className: "row", htmlFor: c.id }, on,
      el("span", { className: "grow", textContent: c.title }), el("span", { className: "meta", textContent: `${done} of ${c.skills.length} skills done` })));
  }
  if (!box.children.length) box.append(el("div", { className: "row meta", textContent: "None yet. Open a course's page on Khan Academy and press Start the problem feed." }));
  return box;
}

function statsBox(log) {
  const s = KaFeedCore.stats(log);
  const line = (name, x, unit) => row(name, `${x.n} of ${x.of} ${unit}`, el("div", { className: "num", textContent: share(x) }));
  return el("div", { className: "box" },
    line("Stopped right after a bad set", s.stopAfterBad, "sets under 70%"),
    line("Stopped right after a good set", s.stopAfterGood, "sets at 70% or more"),
    line("Bad sets put right later", s.recovered, "sets under 70%"),
    line("Remembered a week later", s.recall, "review questions right first time"));
}

function sessionsBox(log) {
  const box = el("div", { className: "box" });
  for (const s of log.slice(-20).reverse()) {
    const marks = el("span", { className: "marks" }, ...s.cards.map((c) =>
      el("span", { className: `mark${KaFeedCore.isBad(c) ? " bad" : ""}`, title: `${c.title}: ${c.right} of ${c.total}` })));
    if (s.left) marks.append(el("span", { className: "mark part", title: `${s.left.title}: stopped after ${s.left.answered} of ${s.left.total}` }));
    box.append(el("div", { className: "row" },
      el("span", { className: "grow", textContent: new Date(s.startedAt).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) }),
      marks, el("span", { className: "meta", textContent: `${Math.max(1, Math.round(s.activeMs / 60e3))} min` })));
  }
  return box;
}

async function show() {
  const { courses = {}, skills = {}, log = [], minutes = 10, session } = await chrome.storage.local.get(["courses", "skills", "log", "minutes", "session"]);
  const length = el("input", { type: "number", min: 3, max: 60, value: minutes, id: "minutes" });
  length.addEventListener("change", () => {
    const value = Math.min(60, Math.max(3, Math.round(+length.value) || 10));
    length.value = value;
    chrome.storage.local.set({ minutes: value });
  });
  // The hash tells feed.js to start; any course page will do, it goes on from there.
  const first = session?.current?.course ?? Object.values(courses).find((c) => c.on)?.path;
  main.replaceChildren(
    ...(first ? [el("a", { className: "start", href: `${KHAN}${first}#ka-feed`, textContent: session ? "Continue the feed" : "Start the problem feed" })] : []),
    el("h2", { textContent: "Courses" }), coursesBox(courses, skills),
    el("h2", { textContent: "Length" }),
    el("div", { className: "box" }, el("label", { className: "row", htmlFor: "minutes" }, el("span", { className: "grow", textContent: "Minutes before it stops" }), length)),
    el("h2", { textContent: "Is it working?" }), statsBox(log),
    ...(log.length ? [el("h2", { textContent: "Last sessions" }), sessionsBox(log)] : []));
}

show();
document.addEventListener("visibilitychange", () => { if (!document.hidden) show(); });
