// The question history, the feed's settings and syncing, on the app's own screens. This page has their data, and says what
// each screen shows; Screen.java draws that. Only a question's picture is this page's own, and Java puts it in its screen.
// A screen: { title, other: the button in the bar, items or question }. A function in it is called when its row is pressed.
const does = new Map(); // id, which Java gives back -> function
let lastDo = 0;
const screenJson = (screen) => JSON.stringify(screen, (_, v) => (typeof v === "function" ? (does.set(++lastDo, v), lastDo) : v));
window.kaDo = (id, value) => does.get(id)?.(value);
const OWN = "/ka-stylus/";

const clockTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s([AP])M\b/, (_, half) => ` ${half.toLowerCase()}.m.`);
const dateTime = (t) => `${new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} at ${clockTime(t)}`;

if (location.pathname.endsWith("/screens.html")) {
  const { runtime, storage: { local, onChanged } } = pageChrome;
  const ask = async (type, rest) => {
    const said = await runtime.sendMessage({ type, ...rest });
    if (said?.error && type !== "sync:status") throw new Error(said.error);
    return said;
  };
  const plural = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

  // ---- Which screen ----

  // Each is [name, ...its arguments]; the address has them all, for when Android has ended the app meanwhile.
  const stack = new URLSearchParams(location.search).getAll("at").map((at) => at.split(":").map(decodeURIComponent));
  if (!stack.length) stack.push(["history"]);
  const WAIT_MS = 300;
  let turn = 0, leave = () => {}, shown = ""; // ends what the screen before was doing; what's on the screen now
  async function show() {
    const [name, ...args] = stack.at(-1), mine = ++turn, key = stack.at(-1).join(":");
    history.replaceState(null, "", `?${stack.map((at) => `at=${at.map(encodeURIComponent).join(":")}`).join("&")}`);
    leave();
    leave = () => {};
    const waiting = setTimeout(() => KaNative.wait(KA_TOKEN), WAIT_MS);
    const on = () => mine === turn;
    const put = (screen) => {
      clearTimeout(waiting);
      if (!on()) return;
      const text = key + JSON.stringify(screen, (_, v) => (typeof v === "function" ? 0 : v));
      if (text === shown) return; // nothing new, and a new screen would take a finger's or a reader's place away
      shown = text;
      does.clear();
      KaNative.screen(KA_TOKEN, screenJson({ key, ...screen }));
    };
    try { await SCREENS[name](put, on, ...args); } catch (e) {
      console.warn(name, e);
      put({ title: "Something went wrong", items: [{ text: "We couldn’t show this. Try again." }, { buttons: [{ text: "Try again", primary: true, do: show }] }] });
    }
  }
  const go = (...at) => { stack.push(at); return show(); };
  const back = () => { stack.pop(); return show(); };
  const swap = (...at) => { stack[stack.length - 1] = at; return show(); };
  window.kaBack = () => { if (stack.length < 2) return false; back(); return true; };
  const toFeed = { text: "Problem feed", do: () => swap("feed") }, toHistory = { text: "History", do: () => swap("history") };

  // ---- The question history ----

  const BATCH = 30;
  const byStart = (a, b) => a.startedAt - b.startedAt;
  const badges = (p) => (p.attempts.length ? p.attempts : [{ status: "unanswered" }]).map(({ status }) => ({ text: LABELS[status] ?? status, status }));
  const scores = new Map(); // a session and when it changed -> its score. A question has its whole page with it, so reading them takes a while.
  async function score({ id, updatedAt }) {
    const key = `${id} ${updatedAt}`;
    if (!scores.has(key)) {
      const problems = await HistoryDB.problems(id);
      scores.set(key, problems.length ? `${problems.filter((p) => p.attempts[0]?.status === "correct").length}/${problems.length}` : "–");
    }
    return scores.get(key);
  }
  const courseOf = (path, courses) => courses[path?.match(/^\/[^/]+\/[^/]+/)?.[0]]?.title;

  async function syncRow() {
    const { me, others, at, error } = await ask("sync:status"), [first] = others;
    const today = new Date(at).toDateString() === new Date().toDateString();
    return { title: others.length > 1 ? `Synced with ${others.length} devices` : first ? `Synced with your ${first.name === "Computer" ? "computer" : first.name}` : `Sync with your ${me.kind === "phone" ? "computer" : "phone"}`,
      about: !others.length ? "Have the same questions and problem feed on both." : error ?? (at ? `Last synced ${today ? `at ${clockTime(at)}` : dateTime(at)}` : "Syncing…"), do: () => go("sync") };
  }

  const sounds = (takes) => `${plural(takes.length, "recording")} · ${duration(1000 * takes.reduce((sum, { audio }) => sum + (audio.size - 44) / 32000, 0))}`;
  let listed = BATCH; // how many sessions the list has
  const SCREENS = {
    async history(put, on) {
      const draw = async () => {
        const [sync, takes, all, { courses = {} }] = await Promise.all([syncRow(), TakesDB.all(), HistoryDB.sessions(), local.get("courses")]);
        const sessions = all.sort((a, b) => b.startedAt - a.startedAt), rows = [];
        for (const s of sessions.slice(0, listed)) {
          rows.push({ title: s.title, about: [courseOf(s.path, courses), dateTime(s.startedAt)].filter(Boolean).join(" · "), value: await score(s), do: () => go("session", s.id) });
        }
        put({ title: "Question history", other: toFeed, items: [
          sync,
          ...(takes.length ? [{ title: "Dictation recordings", about: sounds(takes), do: () => go("takes") }] : []),
          { heading: "Activities" },
          ...(rows.length ? rows : [{ text: "Nothing recorded yet. Answer a question and it shows up here." }]),
        ], ...(sessions.length > listed && { more: () => { listed += BATCH; draw(); } }) });
      };
      // What came in from another device.
      const news = (changes, area) => { if (area === "local" && changes.sync && on()) draw(); };
      onChanged.addListener(news);
      leave = () => onChanged.removeListener(news);
      await draw();
    },

    // One, or several with a comma between them: what was done on a day of the progress page.
    async session(put, on, ids) {
      const all = [];
      const { courses = {} } = await local.get("courses");
      for (const id of ids.split(",")) {
        const [s, problems] = await Promise.all([HistoryDB.session(id), HistoryDB.problems(id)]);
        if (s) all.push({ s, problems: problems.sort(byStart) });
      }
      const drop = async (s) => {
        if (!confirm(`Delete “${s.title}” from ${dateTime(s.startedAt)}?`)) return;
        await ask("history:delete", { id: s.id });
        if (all.length > 1) swap("session", ids.split(",").filter((id) => id !== s.id).join(",")); else if (!kaBack()) swap("history");
      };
      put({ title: all.length === 1 ? all[0].s.title : "Question history", items: all.length ? all.flatMap(({ s, problems }) => [
        ...(all.length > 1 ? [{ heading: s.title }] : []),
        { note: [courseOf(s.path, courses), dateTime(s.startedAt)].filter(Boolean).join(" · ") },
        { buttons: [{ text: "Go to exercise", do: () => KaNative.exercise(KA_TOKEN, s.path) }, { text: "Delete", plain: true, do: () => drop(s) }] },
        ...(all.length > 1 ? [] : [{ heading: "Questions" }]),
        ...problems.map((p, n) => ({ title: `Question ${p.index + 1}`, about: clockTime(p.startedAt), badges: badges(p), do: () => go("question", s.id, `${n}`) })),
      ]) : [{ text: "These questions aren’t here anymore." }] });
    },

    async question(put, on, id, n) {
      const [s, styles, problems, drawings, timelines] = await Promise.all([HistoryDB.session(id), HistoryDB.styles(id), HistoryDB.problems(id), HistoryDB.drawings(id), HistoryDB.timelines(id)]);
      const p = problems.sort(byStart)[+n];
      if (!on()) return;
      if (!s || !p) return put({ title: "Question history", items: [{ text: "This question isn’t here anymore." }] });
      const view = questionView(p, styles, drawings.find((d) => d.problemId === p.id), timelines.find((t) => t.problemId === p.id)?.events), { a } = view;
      const main = document.getElementById("main");
      main.replaceChildren(view.wrap, ...view.calculators, ...view.last);
      scrollTo(0, 0);
      view.seek(null);
      window.kaSeek = view.seek;
      leave = () => { window.kaSeek = () => {}; main.replaceChildren(); };
      const m = a && marks(a), events = a?.ev.filter((e) => ![...QUIET, "shape", "scroll"].includes(e.type)) ?? [];
      put({ title: `Question ${p.index + 1}`, other: a && { text: "Details", do: () => go("details", id, n) }, question: {
        badges: badges(p),
        before: +n > 0 ? () => swap("question", id, `${+n - 1}`) : null, after: +n < problems.length - 1 ? () => swap("question", id, `${+n + 1}`) : null,
        time: a && a.end > a.start ? { start: a.start, end: a.end, parts: m.parts.map(({ key, from, to }) => [key, from, to]), dots: m.dots.map(({ key, at }) => [key, at]), events: events.map((e) => [e.t, eventLabel(e)]) } : null,
      } });
    },

    async details(put, on, id, n) {
      const [problems, drawings, timelines] = await Promise.all([HistoryDB.problems(id), HistoryDB.drawings(id), HistoryDB.timelines(id)]);
      const p = problems.sort(byStart)[+n], a = analyze(timelines.find((t) => t.problemId === p.id).events, drawings.find((d) => d.problemId === p.id));
      put({ title: "Details", items: [
        { heading: "Time" },
        ...a.tries.map((tr, i) => ({ title: `Try ${i + 1}`, about: tryText(tr).replace(/^l/, "L"), badges: tr.status ? [{ text: LABELS[tr.status] ?? tr.status, status: tr.status }] : [] })),
        { title: "Time on this question", value: duration(a.worked) },
        ...(a.strokes.length ? [{ title: "Scratchpad", value: `${plural(a.strokes.length, "stroke")}${a.erases ? `, ${a.erases} erasing` : ""}` }] : []),
        { title: "Started", value: dateTime(p.startedAt) },
        { heading: "On the timeline" }, { legend: marks(a).keys },
      ] });
    },

    // What was dictated (dictate.js).
    async takes(put) {
      const takes = await TakesDB.all();
      put({ title: "Dictation recordings", items: [{ text: sounds(takes) }, { buttons: [
        { text: "Download", primary: true, do: async () => {
          const href = URL.createObjectURL(await TakesDB.archive());
          Object.assign(document.createElement("a"), { href, download: `dictation-takes-${new Date().toISOString().slice(0, 10)}.tar` }).click();
          setTimeout(() => URL.revokeObjectURL(href), 60e3);
        } },
        { text: "Delete", plain: true, do: async () => { if (confirm("Delete all dictation recordings?")) { await ask("takes:clear"); if (!kaBack()) swap("history"); } } },
      ] }] });
    },

    // ---- The feed's settings ----

    async feed(put, on) {
      const draw = async () => {
        const { courses = {}, skills = {}, log = [], session, plan, sheetUrl = "", scriptUrl = "" } = await local.get(["courses", "skills", "log", "session", "plan", "sheetUrl", "scriptUrl"]);
        const mine = Object.values(courses), habits = habitRows(log);
        put({ title: "Problem feed", other: toHistory, items: [
          ...(mine.some((c) => c.on) || session ? [{ buttons: [{ text: session ? "Continue the feed" : "Start the problem feed", primary: true, do: () => { KaNative.wait(KA_TOKEN); location.href = `${OWN}courses.html?open`; } }] }] : []),
          { heading: "Courses" },
          ...mine.map((c) => ({ title: c.title, about: `${c.skills.filter((s) => KaFeedCore.isDone(s, skills)).length} of ${c.skills.length} skills done`, check: c.on, do: async (on) => {
            const { courses } = await local.get("courses");
            courses[c.id].on = on;
            await local.set({ courses });
          } })),
          { title: mine.length ? "Add a course" : "Choose a course", link: true, do: () => { KaNative.wait(KA_TOKEN); location.href = `${OWN}courses.html?add`; } },
          { heading: "Daily targets" },
          ...targetRows(courses, plan, scriptUrl, draw),
          ...(sheetUrl ? [] : [{ note: "Set a target for each day in a Google Sheet, and the feed stops when you reach it." }]),
          { fold: sheetUrl ? "Google Sheet settings" : "Connect a Google Sheet", open: !!plan?.error, items: [
            { title: "Google Sheet", about: plan?.error ?? (plan?.at ? `Read ${clockTime(plan.at)}` : "Paste the link of the sheet with your daily targets."), do: () => link("sheetUrl", "Link of the sheet with your daily targets", sheetUrl, KaSheet.csvUrl) },
            ...(sheetUrl ? [{ title: "Save your progress to the sheet (optional)", about: "Paste the link you got when you set up saving. We’ll ask before each change.", do: () => link("scriptUrl", "Link you got when you set up saving", scriptUrl, KaSheet.isScriptUrl) }] : []),
          ] },
          ...(log.length ? [{ heading: "Your progress" }, ...log.slice(-20).reverse().map(sessionRow)] : []),
          ...(habits.length ? [{ fold: "Practice habits", items: habits }] : []),
        ] });
      };
      const read = async () => { await ask("sheet:read", { force: true }).catch(() => {}); if (on()) await draw(); };
      const link = async (key, name, was, ok) => {
        let value = was;
        do {
          value = prompt(name, value)?.trim();
          if (value === undefined) return;
        } while (value && !ok(value) && (alert("That isn’t the right kind of link."), true));
        await local.set({ [key]: value });
        await read();
      };
      const timer = setInterval(() => { if (!document.hidden) read(); }, 60e3);
      leave = () => clearInterval(timer);
      await draw();
      read();
    },

    // ---- Syncing (sync.js) ----

    async sync(put, on) {
      const status = await ask("sync:status");
      if (status.others.length || status.on) return devices(put, on, status);
      const about = { text: "Your question history, problem feed and dictation recordings will be the same on your phone and your computer." };
      const steps = { steps: ["On your computer, click the extension’s button in the browser’s toolbar.", "Press Connect to get a code.", "Point your phone at it."] };
      const fail = (error) => { stop(); put({ title: "Sync", items: [about, { error }, { buttons: [{ text: "Try again", primary: true, do: show }] }] }); };
      const stop = () => { window.kaFrame = window.kaNoCamera = () => {}; };
      leave = stop;
      window.kaNoCamera = (off) => fail(off ? "The camera is off for this app. Allow it in your phone’s settings, then try again." : "The camera isn’t working. Close other apps that use it, then try again.");
      // The camera's picture: size times size bytes of gray.
      window.kaFrame = (gray, size) => {
        const bytes = Uint8Array.fromBase64(gray), rgba = new Uint8ClampedArray(size * size * 4).fill(255);
        for (let i = 0; i < bytes.length; i++) rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = bytes[i];
        const code = jsQR(rgba, size, size, { inversionAttempts: "dontInvert" })?.data;
        if (!code) return;
        stop();
        KaNative.wait(KA_TOKEN);
        ask("sync:join", { code }).then(() => on() && show(), (e) => on() && fail(e.message));
      };
      put({ title: "Sync", items: [about, steps, { camera: true }] });
    },

    // For another device to scan.
    async code(put, on) {
      const { others: known } = await ask("sync:status"), qr = qrcode(0, "M");
      const say = (code, error) => put({ title: "Add another device", items: [
        { steps: ["Open the Khan Academy app on the other phone.", "On the home page, press History, then Sync with your computer.", "Point the other phone at this code."] },
        ...(code ? [{ code }] : []), ...(error ? [{ error }] : []),
        { note: "Don’t share the code: anyone who scans it can see your history." }] });
      let code = null;
      while (on()) {
        try {
          if (!code) {
            qr.addData((await ask("sync:code")).code);
            qr.make();
            code = Array.from({ length: qr.getModuleCount() }, (_, y) => Array.from({ length: qr.getModuleCount() }, (_, x) => +qr.isDark(y, x)).join(""));
          }
          say(code);
          await ask("sync:run");
          if (on() && (await ask("sync:status")).others.length > known.length) return back();
        } catch (e) { say(code, e.message); }
        await new Promise((r) => setTimeout(r, 2000));
      }
    },
  };

  async function devices(put, on, status) {
    const draw = ({ others, at, error, left }) => put({ title: "Sync", items: [
      { heading: "Your devices" },
      ...others.map((d) => ({ title: d.name, about: `Connected ${dateTime(d.at)}` })),
      { note: error ?? (left > 1 ? `Sending ${left} questions and recordings…` : at ? `Last synced ${new Date(at).toDateString() === new Date().toDateString() ? `at ${clockTime(at)}` : dateTime(at)}` : "Syncing…") },
      { buttons: [{ text: "Add another device", do: () => go("code") }, { text: "Stop syncing", plain: true, do: async () => {
        if (!confirm("Stop syncing on all your devices? What’s on each of them now stays there.")) return;
        try { await ask("sync:stop"); show(); } catch (e) { alert(e.message); }
      } }] },
    ] });
    draw(status);
    const timer = setInterval(async () => {
      const now = await ask("sync:status").catch(() => null);
      if (!now || !on()) return;
      if (now.on) draw(now); else show();
    }, 2000);
    leave = () => clearInterval(timer);
  }

  const habitRows = (log) => {
    const s = KaFeedCore.stats(log), not = ({ n, of }) => ({ n: of - n, of });
    return [
      ["Kept going after a low score", "When you got under 70%", not(s.stopAfterBad)],
      ["Kept going after a good score", "When you got 70% or more", not(s.stopAfterGood)],
      ["Improved a low score", "When you reached 70% in the same skill later", s.recovered],
      ["Remembered after a week", "Review questions right on the first try", s.recall],
    ].filter(([, , { of }]) => of).map(([title, about, { n, of }]) => ({ title, about, value: `${n} of ${of}` }));
  };

  function sessionRow(s) {
    const good = s.cards.filter((c) => !KaFeedCore.isBad(c)).length, sum = (key) => s.cards.reduce((n, c) => n + c[key], 0);
    return { title: [...new Set([...s.cards, ...(s.left ? [s.left] : [])].map((c) => c.title))].join(", "),
      about: [dateTime(s.startedAt), `${Math.max(1, Math.round(s.activeMs / 60e3))} min`, ...(s.cards.length ? [`${good} of ${plural(s.cards.length, "set")} at 70% or more`] : [])].join(" · "),
      value: s.cards.length ? `${sum("right")}/${sum("total")}` : "–" };
  }

  // Each course against today's target, and its cell to fill in. Only a mastery read off the course's page
  // today goes in the sheet, not the feed's estimate.
  function targetRows(courses, plan, scriptUrl, draw) {
    const now = Date.now(), day = KaSheet.dayOf(now);
    return Object.values(courses).filter((c) => c.on && c.skills.length).flatMap((c) => {
      const cell = KaSheet.today(plan, c.title, now) ?? KaSheet.today(plan, c.id, now), value = KaFeedCore.mastery(c, {});
      if (!cell) return [];
      const seen = KaSheet.dayOf(c.seenAt) === day && now - c.seenAt < 864e5, was = cell.now === null ? "empty" : `${cell.now}%`;
      const write = async () => {
        if (!confirm(`Write ${cell.name} ${value}% to today’s cell? It ${cell.now === null ? "is empty" : `says ${was}`} now.`)) return;
        const said = await runtime.sendMessage({ type: "sheet:write", cell: { course: cell.name, day, was: cell.now, value } }).catch((e) => ({ error: e.message }));
        if (!said?.ok) alert(`Not written. ${said?.error ?? "No answer."}`);
        draw();
      };
      return [{ title: cell.name, about: `Course mastery: ${value}%. Target today: ${cell.target}%. In the sheet: ${was}.`, ...(scriptUrl && seen && cell.now !== value ? { button: `Write ${value}%`, do: write } : { value: `${value}%` }) }];
    });
  }

  document.addEventListener("DOMContentLoaded", show);
}
