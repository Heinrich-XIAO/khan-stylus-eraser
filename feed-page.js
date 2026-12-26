// The problem feed's page: start it, choose its courses, connect the sheet of daily targets, and see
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

// Each course against today's target, and its cell to fill in. Only a mastery
// read off the course's page today goes in the sheet, not the feed's estimate.
function targetsBox(courses, plan, scriptUrl) {
  const box = el("div", { className: "box" }), now = Date.now();
  for (const c of Object.values(courses).filter((c) => c.on && c.skills.length)) {
    const cell = KaSheet.today(plan, c.title, now), value = KaFeedCore.mastery(c, {}), day = KaSheet.dayOf(now);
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
    field("sheetUrl", "Google Sheet", plan?.error ?? (plan?.at ? `Read ${new Date(plan.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.` : "The sheet's link, for the daily targets."), KaSheet.csvUrl),
    field("scriptUrl", "Script to write to it", "Optional. The web app link of the sheet's Apps Script; the README says how. You confirm every write.", KaSheet.isScriptUrl));
}

async function show() {
  await chrome.runtime.sendMessage({ type: "sheet:read" }).catch(() => {});
  const { courses = {}, skills = {}, log = [], session, plan, ...stored } = await chrome.storage.local.get(["courses", "skills", "log", "session", "plan", "sheetUrl", "scriptUrl"]);
  // The hash tells feed.js to start; any course page will do, it goes on from there.
  const first = session?.current?.course ?? Object.values(courses).find((c) => c.on)?.path;
  main.replaceChildren(
    ...(first ? [el("a", { className: "start", href: `${KHAN}${first}#ka-feed`, textContent: session ? "Continue the feed" : "Start the problem feed" })] : []),
    el("h2", { textContent: "Courses" }), coursesBox(courses, skills),
    el("h2", { textContent: "Daily targets" }), targetsBox(courses, plan, stored.scriptUrl), sheetSettings(plan, stored),
    el("h2", { textContent: "Is it working?" }), statsBox(log),
    ...(log.length ? [el("h2", { textContent: "Last sessions" }), sessionsBox(log)] : []));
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
