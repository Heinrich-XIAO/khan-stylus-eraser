// The problem feed's page: start it, choose its courses, connect the sheet of daily targets, and see
// whether it's working. feed.js runs the feed on Khan Academy's pages.
const main = document.getElementById("main");
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const KHAN = "https://www.khanacademy.org";

// "Dec 28, 2026 at 1:33 p.m.", as Khan Academy writes it.
const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s([AP])M\b/, (_, half) => ` ${half.toLowerCase()}.m.`);
const date = (t) => `${new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} at ${time(t)}`;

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

// Null when there's nothing to count yet.
function statsBox(log) {
  const s = KaFeedCore.stats(log), not = ({ n, of }) => ({ n: of - n, of });
  const lines = [
    ["Kept going after a low score", "When you got under 70%", not(s.stopAfterBad)],
    ["Kept going after a good score", "When you got 70% or more", not(s.stopAfterGood)],
    ["Improved a low score", "When you reached 70% in the same skill later", s.recovered],
    ["Remembered after a week", "Review questions right on the first try", s.recall],
  ].filter(([, , { of }]) => of);
  return lines.length ? el("div", { className: "box" }, ...lines.map(([name, about, { n, of }]) => row(name, about, el("div", { textContent: `${n} of ${of}` })))) : null;
}

function sessionsBox(log) {
  const head = el("div", { className: "cols" }, ...["Activity", "Date", "Correct/total problems", "Time (min)"].map((textContent) => el("span", { textContent })));
  return el("div", { className: "table" }, head, ...log.slice(-20).reverse().map((s) => {
    const good = s.cards.filter((c) => !KaFeedCore.isBad(c)).length, sum = (key) => s.cards.reduce((n, c) => n + c[key], 0);
    const names = [...s.cards.map((c) => `${c.title}: ${c.right} of ${c.total}`), ...(s.left ? [`${s.left.title}: stopped after ${s.left.answered} of ${s.left.total}`] : [])];
    return el("div", { className: "row" },
      el("div", { title: names.join("\n") }, el("div", { className: "title", textContent: [...new Set([...s.cards, ...(s.left ? [s.left] : [])].map((c) => c.title))].join(", ") }),
        el("div", { className: "meta", textContent: `${good} of ${s.cards.length} set${s.cards.length === 1 ? "" : "s"} at 70% or more` })),
      el("span", { textContent: date(s.startedAt) }),
      el("span", { textContent: s.cards.length ? `${sum("right")}/${sum("total")}` : "–" }),
      el("span", { textContent: Math.max(1, Math.round(s.activeMs / 60e3)) }));
  }));
}

// Each course against today's target, and its cell to fill in. Only a mastery
// read off the course's page today goes in the sheet, not the feed's estimate.
function targetsBox(courses, plan, scriptUrl) {
  const box = el("div", { className: "box" }), now = Date.now();
  for (const c of Object.values(courses).filter((c) => c.on && c.skills.length)) {
    const cell = KaSheet.today(plan, c.title, now) ?? KaSheet.today(plan, c.id, now), value = KaFeedCore.mastery(c, {}), day = KaSheet.dayOf(now);
    if (!cell) continue;
    const seen = KaSheet.dayOf(c.seenAt) === day && now - c.seenAt < 864e5;
    const button = el("button", { type: "button", textContent: `Write ${value}%`, hidden: !scriptUrl || !seen || cell.now === value });
    button.addEventListener("click", async () => {
      if (!confirm(`Write ${cell.name} ${value}% to today's cell? It ${cell.now === null ? "is empty" : `says ${cell.now}%`} now.`)) return;
      button.disabled = true;
      const said = await chrome.runtime.sendMessage({ type: "sheet:write", cell: { course: cell.name, day, was: cell.now, value } }).catch((e) => ({ error: e.message }));
      if (!said?.ok) alert(`Not written. ${said?.error ?? "No answer."}`);
      show();
    });
    box.append(row(cell.name, `Target today ${cell.target}%. In the sheet: ${cell.now === null ? "empty" : `${cell.now}%`}.${seen ? "" : " Open the course's page to update it."}`, button));
    button.before(el("div", { className: "num", textContent: `${value}%` }));
  }
  return box;
}

function sheetSettings(plan, stored) {
  const field = (key, name, about, ok) => {
    const input = el("input", { type: "url", value: stored[key] ?? "", id: key });
    input.addEventListener("change", async () => {
      const value = input.value.trim();
      input.setCustomValidity(!value || ok(value) ? "" : "Not that kind of link.");
      if (!input.reportValidity()) return;
      await chrome.storage.local.set({ [key]: value });
      show();
    });
    return el("label", { className: "row", htmlFor: key }, el("div", { className: "grow" }, el("strong", { textContent: name }), el("div", { className: "meta", textContent: about })), input);
  };
  return el("div", { className: "box" },
    field("sheetUrl", "Google Sheet", plan?.error ?? (plan?.at ? `Read ${time(plan.at)}` : "Paste the link of the sheet with your daily targets."), KaSheet.csvUrl),
    ...(stored.sheetUrl ? [field("scriptUrl", "Save your progress to the sheet (optional)", "Paste the link you got when you set up saving. We'll ask before each change.", KaSheet.isScriptUrl)] : []));
}

// A part of the page behind a button, which stays as it was left when the page is shown again.
const opened = new Set();
function fold(name, open, ...children) {
  const box = el("details", { open: open || opened.has(name) }, el("summary", { textContent: name }), ...children);
  box.addEventListener("toggle", () => opened[box.open ? "add" : "delete"](name));
  return box;
}

async function show() {
  await chrome.runtime.sendMessage({ type: "sheet:read", force: true }).catch(() => {});
  const { courses = {}, skills = {}, log = [], session, plan, ...stored } = await chrome.storage.local.get(["courses", "skills", "log", "session", "plan", "sheetUrl", "scriptUrl"]);
  // The hash tells feed.js to start; any course page will do, it goes on from there.
  const first = session?.current?.course ?? Object.values(courses).find((c) => c.on)?.path;
  const habits = statsBox(log);
  main.replaceChildren(
    el("div", { className: "head" }, el("h1", { textContent: "Problem feed" }), ...(first ? [el("a", { className: "start", href: `${KHAN}${first}#ka-feed`, textContent: session ? "Continue the feed" : "Start the problem feed" })] : [])),
    el("h2", { textContent: "Courses" }), coursesBox(courses, skills), el("p", {}, el("a", { href: `${KHAN}/profile/me/courses`, textContent: "Find a course to add" })),
    el("h2", { textContent: "Daily targets" }), targetsBox(courses, plan, stored.scriptUrl),
    ...(stored.sheetUrl ? [] : [el("p", { className: "meta", textContent: "Set a target for each day in a Google Sheet, and the feed stops when you reach it." })]),
    fold(stored.sheetUrl ? "Google Sheet settings" : "Connect a Google Sheet", !!plan?.error, sheetSettings(plan, stored)),
    ...(log.length ? [el("h2", { textContent: "Your progress" }), sessionsBox(log), ...(habits ? [fold("Practice habits", false, habits)] : [])] : []));
}

// feed.html#sheet=<link>&script=<link> connects them, for a script or a
// bookmark: no website can open this page.
async function connectLinks() {
  const given = new URLSearchParams(location.hash.slice(1)), sheetUrl = given.get("sheet"), scriptUrl = given.get("script");
  if (!sheetUrl && !scriptUrl) return;
  history.replaceState(null, "", location.pathname);
  if (KaSheet.csvUrl(sheetUrl)) await chrome.storage.local.set({ sheetUrl });
  if (KaSheet.isScriptUrl(scriptUrl)) await chrome.storage.local.set({ scriptUrl });
}

connectLinks().then(show);
document.addEventListener("visibilitychange", () => { if (!document.hidden) show(); });
// Showing the page again replaces its elements: not while a link is typed or the keyboard is on a control.
setInterval(() => { if (!document.hidden && !main.querySelector(":focus-visible")) show(); }, 60e3);
