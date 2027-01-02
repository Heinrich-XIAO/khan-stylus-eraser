// The problem feed: one set of problems after another on Khan Academy's own
// exercise pages, so mastery, the scratchpad, focus mode and the question
// history all work as usual. feed-core.js decides what comes next; this drives
// the page and shows the strip on top and the sheet between sets. feed.html has
// the settings and results.
(() => {
  if (window !== window.top || location.hostname !== "www.khanacademy.org" || !chrome.storage?.local) return;
  const Core = KaFeedCore;
  const app = typeof kaApp === "undefined" ? null : kaApp; // in the Android app (khan-app/), where each page is a screen of its own
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-feed]", ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => el.getClientRects().length > 0;
  const find = (sel, test = () => true) => [...document.querySelectorAll(sel)].find((el) => visible(el) && test(el));
  const slugHere = () => location.pathname.match(/\/(?:e|quiz)\/([^/?#]+)/)?.[1];

  // ---- State, shared with feed.html through chrome.storage ----

  const state = { courses: {}, skills: {}, session: null, log: [], plan: null };
  const KEYS = Object.keys(state);
  const ME = crypto.randomUUID(); // this tab, in the session it saves
  function save(...keys) {
    if (state.session) state.session.by = ME;
    return chrome.storage.local.set(Object.fromEntries(keys.map((k) => [k, state[k]])));
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (kaLifetime.aborted || area !== "local") return;
    for (const k of KEYS) {
      // What this tab saved comes back as a copy, maybe an older one by then.
      if (!changes[k] || (k === "session" && changes[k].newValue?.by === ME)) continue;
      state[k] = changes[k].newValue ?? (k === "session" ? null : state[k]);
    }
    // Ended in another tab: the sheet's buttons have nothing to go on with.
    if (sheet && !["empty", "write"].includes(sheet) && !state.session) closeSheet();
    if (changes.session || changes.plan) render();
  });

  // ---- Going to another page without a reload ----

  // Khan Academy's router takes a popstate for a link followed. It keeps the
  // page, and takes well under a second against several
  // for a load. recorder.js hears about it through the events, and focus mode
  // stays on when another question is coming.
  const leaving = (coming) => document.dispatchEvent(new CustomEvent("ka-stylus-eraser:leave", { detail: { coming } }));
  async function route(path, { coming = false, arrived, given = () => false, ms = 15000 }) {
    const old = question() || document.querySelector('[data-testid="m8z-skill-item"]');
    leaving(coming);
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state: null }));
    // Khan Academy shows the old question a little longer.
    const found = await until(() => given() || (!old?.isConnected && arrived()), ms);
    document.dispatchEvent(new Event("ka-stylus-eraser:arrived"));
    return found;
  }

  async function until(test, ms) {
    for (const end = Date.now() + ms; Date.now() < end && !kaLifetime.aborted; await sleep(60)) {
      const found = test();
      if (found) return found;
    }
    return null;
  }

  const question = () => find(".perseus-renderer");
  const checkButton = () => find('[data-testid="exercise-check-answer"]');
  const letsGoButton = () => find("button, a", (el) => /^let['’]s go!?$/i.test(label(el)));

  const label = (el) => el?.textContent.trim() ?? "";
  // Exercises this page has shown. Khan Academy keeps their old set in memory
  // and rejects answers to it, so going back to one takes a page load, as its
  // own Try again does. Kept on the page, for the copy a hot reload starts.
  const html = document.documentElement;
  const opened = new Set(JSON.parse(html.dataset.kaFeedOpened ?? "[]"));
  function sawExercise() {
    const slug = slugHere();
    if (!slug || opened.has(slug)) return;
    opened.add(slug);
    html.dataset.kaFeedOpened = JSON.stringify([...opened]);
  }

  const APP_MS = 8000;
  let moving = false; // between two exercises: the page still shows the old one
  async function open(card) {
    moving = true;
    render();
    if (app) {
      if (slugHere() === card.slug) location.reload(); else app.open(card.path);
      return setTimeout(() => { moving = false; render(); }, APP_MS); // still here: the app couldn't
    }
    // Stopped, gone on in another tab, or left by a link, while this one was
    // still loading.
    let routed = false;
    const dropped = () => state.session?.current?.slug !== card.slug || (routed && slugHere() !== card.slug);
    const ready = () => {
      if (slugHere() !== card.slug) return false;
      letsGoButton()?.click();
      const set = question() && checkButton() && readSet();
      return !!set; // all answered, too: the last one missed and not yet corrected
    };
    // End the set the way Khan Academy does, on its summary.
    const summary = nextButton();
    if (/summary/i.test(label(summary))) {
      leaving(true); // or focus mode takes the summary for the end
      summary.click();
      await sleep(150);
    }
    const there = !dropped() && !opened.has(card.slug) && await route(card.path, { coming: true, arrived: ready, given: () => { routed = true; return dropped(); } });
    if (kaLifetime.aborted) return;
    if (dropped()) { moving = false; render(); return; }
    if (!there) { leaving(true); location.assign(card.path); return; }
    moving = false;
    document.querySelector(".bibliotron-exercise")?.parentElement.scrollTo(0, 0);
    watchSet();
    render();
  }

  // ---- The set on the page ----

  // The row of dots: a question's first try decides its dot.
  function readSet() {
    const dots = new Map();
    for (const el of document.querySelectorAll('[data-testid^="exercise-progress-"]')) {
      const m = el.getAttribute("data-testid").match(/^exercise-progress-(\d+)-([a-z]+)/);
      if (m) dots.set(m[1], m[2]);
    }
    if (!dots.size) return null;
    const all = [...dots.values()];
    return { right: all.filter((s) => s === "correct").length, answered: all.filter((s) => s !== "incomplete").length, total: all.length };
  }

  const onCard = () => !moving && state.session?.current && state.session.current.slug === slugHere();
  const onMedia = () => !moving && !!state.session?.current && /\/[va]\//.test(location.pathname);
  const nextButton = () => find('[data-testid*="next-question"], [data-testid*="show-summary"]');
  const YT_ORIGIN = /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com$/;
  let ytPlaying = false, ytPath = location.pathname;
  addEventListener("message", (e) => {
    if (typeof e.data !== "string" || !YT_ORIGIN.test(e.origin)) return;
    try {
      const state = JSON.parse(e.data)?.info?.playerState;
      if (typeof state === "number") { ytPlaying = state === 1; ytPath = location.pathname; }
    } catch {}
  }, { signal: kaLifetime });
  const videoPlaying = () => (ytPlaying && ytPath === location.pathname) || [...document.querySelectorAll("video")].some((v) => !v.paused && !v.ended);

  function lessonMedia(cardPath = state.session?.current?.path) {
    if (!cardPath) return [];
    const seen = new Set(), items = [];
    const add = (a) => {
      let p;
      try { p = new URL(a.href, location.origin).pathname; } catch { return; }
      const m = p.match(/\/([va])\//);
      if (!m || seen.has(p)) return;
      seen.add(p);
      const title = label(a).replace(/^(?:Video|Article)\b[\s\S]*?\d+:\d+\s*/i, "").replace(/\s*\d+:\d+\s*$/, "").trim() || p.split("/").pop();
      items.push({ kind: m[1] === "v" ? "video" : "article", path: p, title });
    };
    for (const a of document.querySelectorAll('#content-library-content-panel a[href*="/v/"], #content-library-content-panel a[href*="/a/"]')) add(a);
    const lesson = cardPath.replace(/\/e\/[^/?#]+$/, "/");
    const links = [...document.querySelectorAll("a[href]")].filter((a) => {
      try { return new URL(a.href, location.origin).pathname.startsWith(lesson); } catch { return false; }
    });
    const at = links.findIndex((a) => {
      if (a.getAttribute("aria-current") === "page") return true;
      try { return new URL(a.href, location.origin).pathname === cardPath; } catch { return false; }
    });
    for (const a of at > 0 ? links.slice(0, at).reverse() : links) add(a);
    for (const a of links) add(a);
    return items;
  }

  async function openMedia(item) {
    closeSheet();
    if (app) {
      // The app opens its own links over the exercise, so that Back returns to it: then with a new set, if this one is over.
      const link = [...document.querySelectorAll("a[href]")].find((a) => new URL(a.href, location.origin).pathname === item.path);
      if (link) link.click(); else app.open(item.path);
      if (!question()) location.reload();
      return;
    }
    moving = true;
    render();
    const there = await route(item.path, { coming: false, arrived: () => location.pathname === item.path && !!find("h1, [data-testid='content-library-content-title']") });
    if (kaLifetime.aborted) return;
    if (!there) { leaving(false); location.assign(item.path); return; }
    moving = false;
    render();
  }

  // Clicking a Related content video/article stays in the same tab as part of the feed.
  addEventListener("click", (e) => {
    if (app || !onCard() || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element && e.target.closest('#content-library-content-panel a[href*="/v/"], #content-library-content-panel a[href*="/a/"]');
    if (!a) return;
    let path;
    try { const u = new URL(a.href, location.origin); if (u.origin !== location.origin) return; path = u.pathname; } catch { return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (state.session?.current) { state.session.current.watched = true; save("session"); }
    openMedia({ path });
  }, { capture: true, signal: kaLifetime });

  const SUMMARY_MS = 700;
  let onLast = false; // the set's last question is, or was just, on the page
  let restarting = null; // Start over was "pressed", then the questions "gone" until the new set's first
  let goneAt = 0;     // since when no question shows
  function healSlugTitle() {
    if (!onCard() || !question()) return;
    const cur = state.session.current;
    let changedSession = false, changedCourses = false;
    if (!Core.isQuiz(cur) && cur.title === cur.slug) {
      const heading = label(document.querySelector('[data-testid="content-library-content-title"]'))
        || document.title.split("|")[0].replace(/\s*\(practice\)\s*$/i, "").trim();
      if (heading && heading !== cur.slug && !/^khan academy$/i.test(heading)) {
        cur.title = heading;
        changedSession = true;
        const skill = state.courses[cur.course]?.skills.find((s) => s.slug === cur.slug);
        if (skill && skill.title === cur.slug) { skill.title = heading; changedCourses = true; }
      }
    }
    const course = state.courses[cur.course];
    if (course && (course.title === course.id || /\(practice\)\s*$/i.test(course.title))) {
      const linkTitle = [...document.querySelectorAll(`a[href="${cur.course}"]`)].map(label).find((t) => t && !/^course:/i.test(t));
      if (linkTitle && linkTitle !== course.title) { course.title = linkTitle; changedCourses = true; }
    }
    if (changedSession || changedCourses) save(...(changedSession ? ["session"] : []), ...(changedCourses ? ["courses"] : []));
  }

  function watchSet() {
    if (kaLifetime.aborted || !onCard() || sheet) { goneAt = 0; return; }
    healSlugTitle();
    const cur = state.session.current, shown = readSet();
    // Over, and off its last question: on the summary, or reloaded into a new set.
    if (cur.over && (shown ? shown.answered < shown.total : !question())) return finish(cur, Core.kept(cur));
    if (!shown) {
      // From the last question to the summary without its button, as by Skip:
      // the set is over. Between two questions the dots go only for a moment.
      // Not the set's end, and the new one is the feed's too: it starts by itself.
      if (restarting) { restarting = "gone"; letsGoButton()?.click(); return; }
      if (!onLast || !cur.set || question()) return;
      goneAt ||= Date.now();
      if (Date.now() - goneAt < SUMMARY_MS) { setTimeout(watchSet, SUMMARY_MS); return; }
      onLast = false;
      const set = Core.kept(cur); // a skipped bonus question is left out
      finish(cur, { ...set, answered: set.total });
      return;
    }
    goneAt = 0;
    onLast = !!document.querySelector(`[data-testid^="exercise-progress-${shown.total - 1}-"][data-testid$="-current"]`);
    if (restarting === "gone") restarting = null;
    // After a set with one miss comes a bonus question, a set of its own on the
    // page. Right, it still makes the skill proficient.
    if (shown.total === 1 && cur.set?.total > 1 && !cur.main) cur.main = cur.set;
    const set = cur.main ? Core.withBonus(cur.main, shown) : shown;
    if (!cur.set) cur.before = set.answered;
    if (JSON.stringify(set) !== JSON.stringify(cur.set)) { cur.set = set; save("session"); render(); }
    // Over once the last question is right too, not at its first miss. The
    // sheet waits for the summary, or it would be a second bar of buttons over
    // Show summary.
    const next = nextButton();
    if (!cur.over && set.answered === set.total && next && !/bonus|next question/i.test(label(next))) { cur.over = true; save("session"); }
  }

  // Next, Show summary or Skip, pressed before the feed has seen the question it leaves.
  const LEAVES = '[data-testid*="next-question"], [data-testid*="show-summary"], [data-testid="exercise-skip-button"]';
  const RESTARTS = '[data-testid="modal-start-over-button"], [data-ka-restart]'; // Khan Academy's, and restart.js's
  addEventListener("click", (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(RESTARTS)) restarting = "pressed";
    const leaves = e.target.closest(LEAVES);
    if (!leaves) return;
    restarting = null;
    watchSet();
    // The bonus question is still to come, however long it loads.
    if (/bonus/i.test(label(leaves))) onLast = false;
  }, { capture: true, signal: kaLifetime });

  const UNSEEN_MS = 500;
  let finishedAt = 0; // when a set's end last brought up the sheet by itself
  let perfect = false; // the sheet is about a set without a miss
  function finish(card, set) {
    finishedAt = Date.now();
    const result = record(card, set);
    perfect = set.right === set.total;
    showSheet(result === "bad" ? "bad" : Core.doneToday(state) ? "end" : "good", card, set);
  }
  function record(card, set) {
    onLast = false;
    const result = Core.finishSet(state, card, { ...set, ms: Core.cardMs(state.session) });
    state.session.lastAt = Date.now();
    save("session", "skills");
    log("finished", card.slug, set, result);
    return result;
  }

  // ---- Naming mistakes ----

  // Compare each wrong answer with the right one that follows it on the same question.
  let entered = "", wrong = "", asked = "", mistakes = [];
  // A math field shows a fraction as two boxes: write it with its bar. Other
  // two-dimensional math (powers, roots) isn't a number to compare.
  function mathText(field) {
    const copy = field.cloneNode(true);
    if (copy.querySelector(".mq-non-leaf:not(.mq-fraction), .mq-fraction .mq-fraction")) return "";
    for (const f of copy.querySelectorAll(".mq-fraction")) {
      const whole = /\d\s*$/.test(f.previousSibling?.textContent ?? "") ? " " : ""; // 1 1/2
      f.replaceWith(`${whole}${label(f.querySelector(".mq-numerator"))}/${label(f.querySelector(".mq-denominator"))}`);
    }
    return copy.textContent;
  }
  const answerNow = () => {
    const fields = [...document.querySelectorAll('.perseus-renderer input:not([type="radio"], [type="checkbox"]), .perseus-renderer .mq-editable-field .mq-root-block')].filter(visible);
    return fields.length === 1 ? fields[0].value ?? mathText(fields[0]) : "";
  };
  addEventListener("click", (e) => {
    if (!onCard() || !(e.target instanceof Element) || !e.target.closest('[data-testid="exercise-check-answer"]')) return;
    const at = document.querySelector('[data-testid^="exercise-progress-"][data-testid$="-current"]')?.getAttribute("data-testid").match(/\d+/)[0];
    const now = `${slugHere()} ${readSet()?.total} ${at}`;
    if (now !== asked) { asked = now; wrong = ""; }
    entered = answerNow();
  }, { capture: true, signal: kaLifetime });
  document.addEventListener("ka-stylus-eraser:graded", ({ detail }) => {
    if (!onCard()) return;
    if (detail === "incorrect") { wrong ||= entered; return; }
    const name = wrong && Core.diagnose(wrong, entered);
    wrong = "";
    if (!name) return;
    mistakes.push(name);
    note(name);
    render();
  }, { signal: kaLifetime });

  // ---- Time ----

  // Each thing done adds the time since the one before it, if that was work
  // (work.js). away: the spans since then not spent on a set.
  const TICK_MS = 1000, SAVE_MS = 15e3;
  const working = () => (onCard() || onMedia()) && !sheet && !document.hidden && document.hasFocus();
  let lastDid = Date.now(), lastOn = null, awayFrom = working() ? null : lastDid, savedAt = lastDid, away = [], unsaved = false;
  function syncAway(now = Date.now()) {
    if (!working()) awayFrom ??= now;
    else if (awayFrom !== null) { away.push([awayFrom, now]); awayFrom = null; }
  }
  function flushWork(now = Date.now()) {
    if (!unsaved || !state.session) return;
    savedAt = now;
    unsaved = false;
    save("session");
  }
  function recordWork(now = Date.now()) {
    syncAway(now);
    // The first thing done on a question comes after reading it.
    const dot = document.querySelector('[data-testid^="exercise-progress-"][data-testid$="-current"]')?.getAttribute("data-testid").match(/\d+/)[0];
    const on = `${location.pathname} ${dot}`;
    const ms = workedMs([lastDid, now], away, onMedia() ? THINK_MS : on === lastOn ? QUESTION_MS : READ_MS);
    lastDid = now;
    lastOn = on;
    away = [];
    state.session.activeMs += ms;
    if (onMedia() && state.session.current) state.session.current.fromMs += ms;
    state.session.lastAt = now;
    unsaved = true;
  }
  function did(e) {
    // Hovering isn't work: only moves with the pen or button down. Scrolling counts on articles/videos.
    if ((e.type === "pointermove" && !e.buttons) || (e.type === "scroll" && !onMedia()) || !working()) return;
    recordWork(Date.now());
  }
  for (const t of ["pointerdown", "pointermove", "pointerup", "keydown", "input", "click", "scroll"]) addEventListener(t, did, { capture: true, passive: true, signal: kaLifetime });
  const onLeaveOrFocus = () => { const now = Date.now(); syncAway(now); if (!working()) flushWork(now); };
  document.addEventListener("visibilitychange", onLeaveOrFocus, { signal: kaLifetime });
  addEventListener("blur", onLeaveOrFocus, { signal: kaLifetime });
  addEventListener("focus", onLeaveOrFocus, { signal: kaLifetime });
  addEventListener("pagehide", () => flushWork(), { signal: kaLifetime });
  const timer = setInterval(() => {
    const now = Date.now();
    syncAway(now);
    if (onMedia() && working() && videoPlaying()) recordWork(now);
    if (!unsaved || !state.session) return;
    render();
    if (now - savedAt < SAVE_MS) return;
    flushWork(now);
  }, TICK_MS);

  // ---- Courses ----

  // The skills of the course on this page, in order, with the levels shown for
  // them. A level is told by the word after the skill's name ("...: familiar"),
  // there once anything is practised, or by the legend's icon with the same look.
  function readCourse() {
    const items = [...document.querySelectorAll('[data-testid="m8z-skill-item"]')];
    const id = location.pathname.match(/^\/[^/]+\/[^/]+/)?.[0];
    if (!items.length || !id) return null;
    const icon = (el) => el?.getAttribute("class")?.split(" ")[0];
    const legend = new Map([...document.querySelectorAll('main div[role="img"][aria-labelledby]')].map((el) =>
      [icon(el), Core.LEVELS.indexOf(document.getElementById(el.getAttribute("aria-labelledby"))?.textContent.trim().toLowerCase())]).filter(([, l]) => l >= 0));
    const skills = new Map();
    for (const item of items) {
      const a = item.querySelector('a[href*="/e/"]');
      const path = a && new URL(a.href).pathname, at = path && Core.parseSkillPath(path);
      if (!at || at.course !== id || skills.has(at.slug)) continue;
      const raw = label(a.querySelector(":scope > span")) || [...a.querySelectorAll("span")].map(label).filter(Boolean).at(-1) || label(a) || at.slug;
      const [, parsed, word] = raw.match(/^(.*?)(?::\s*(mastered|proficient|familiar|unfamiliar|attempted|not started).*)?$/is);
      const title = parsed.trim() || at.slug;
      const said = Core.LEVELS.indexOf(word?.toLowerCase());
      const level = said >= 0 ? said : [...item.querySelectorAll("div")].map((el) => legend.get(icon(el))).find((l) => l !== undefined) ?? 0;
      skills.set(at.slug, { slug: at.slug, path, title, unit: at.unit, level });
    }
    if (!skills.size) return null;
    const title = label(document.querySelector("main h1, h1")) || document.title.split("|")[0].trim() || id;
    return { id, path: id, title, skills: [...skills.values()] };
  }

  // Keep a feed course's skills and levels up to date whenever its page shows.
  // What was read is kept on the page: to the copy a hot reload starts, an old
  // tab's levels are no news.
  let readFrom = html.dataset.kaFeedCourse ?? "";
  async function refreshCourse() {
    const id = location.pathname;
    if (!state.courses[id]) return;
    const seen = readCourse(), key = JSON.stringify(seen);
    if (!seen || key === readFrom) return;
    readFrom = html.dataset.kaFeedCourse = key;
    // Practice outside the feed tells whether what's new is from today. On the first look all is new.
    if (state.courses[id].seenAt) await importPractice();
    if (kaLifetime.aborted || key !== readFrom) return;
    state.courses[id] = Core.mergeCourse(state.courses[id], seen, Date.now(), state);
    save("courses", "skills");
  }

  async function addCourse(id) {
    const seen = location.pathname === id ? readCourse() : await route(id, { arrived: readCourse, ms: 12000 });
    if (seen) state.courses[id] = Core.mergeCourse(state.courses[id], seen, Date.now(), state);
    return seen;
  }

  // ---- The daily targets, from the learner's Google Sheet ----

  const syncSheet = () => chrome.runtime.sendMessage({ type: "sheet:read" }).catch(() => {});

  // The course's mastery, just read off its page, into today's cell: only if
  // the learner says so.
  async function offerWrite(id) {
    const { scriptUrl } = await chrome.storage.local.get("scriptUrl");
    await syncSheet();
    const { plan = null } = await chrome.storage.local.get("plan");
    const course = state.courses[id], cell = KaSheet.today(plan, course.title, Date.now()) ?? KaSheet.today(plan, course.id, Date.now()), value = Core.mastery(course, {});
    if (!scriptUrl || !cell || cell.now === value || state.session || sheet || kaLifetime.aborted || location.pathname !== id) return;
    showSheet("write", { name: cell.name, day: KaSheet.dayOf(Date.now()), was: cell.now, value });
  }
  async function write({ name, day, was, value }) {
    closeSheet();
    const said = await chrome.runtime.sendMessage({ type: "sheet:write", cell: { course: name, day, was, value } }).catch((e) => ({ error: e.message }));
    note(said?.ok ? `${name} ${value}% is in your sheet.` : `Not written. ${said?.error ?? "No answer."}`);
  }

  // ---- The session ----

  const STALE_MS = 30 * 60e3; // left alone this long, a session is over
  const closeStale = () => {
    if (state.session && Date.now() - state.session.lastAt > STALE_MS) { Core.endSession(state, state.session.lastAt); save("session", "skills", "log"); }
  };

  // A quiz starts the feed by itself, at that quiz, once its first question
  // shows. Once per visit: not again if the feed is stopped on it.
  let quizAt = "", lastPath = location.pathname, lastShown = null, lastText = "", staleQuiz = null;
  function watchQuiz() {
    if (app) return; // a quiz opened from a lesson isn't the feed's there
    const path = location.pathname, shown = question(), text = shown?.textContent ?? "";
    if (path !== lastPath) {
      // Just after a link is followed, the page may still show the previous
      // page's question briefly, or React may reuse the same .perseus-renderer
      // element in place for the new quiz's question.
      staleQuiz = /\/quiz\//.test(path) && lastShown && shown === lastShown && text === lastText
        ? { el: lastShown, text: lastText }
        : null;
      lastPath = path;
    }
    lastShown = shown;
    lastText = text;
    if (!/\/quiz\//.test(path)) { quizAt = ""; staleQuiz = null; return; }
    if (staleQuiz) {
      if (shown && shown === staleQuiz.el && text === staleQuiz.text) return;
      staleQuiz = null;
    }
    if (moving || busy || quizAt === path || !shown) return;
    const set = readSet();
    if (!set || set.answered === set.total) return;
    closeStale();
    quizAt = path;
    if (!onCard()) startQuiz(path);
  }
  function startQuiz(path) {
    closeStale();
    const fresh = !state.session;
    state.session ??= Core.newSession(Date.now());
    mistakes = []; wrong = "";
    const name = label(document.querySelector('[data-testid="content-library-content-title"]')), full = document.title.split("|")[0].trim();
    // "Algebra foundations: Quiz 1", where the page's own title is only "Quiz 1".
    Core.startQuiz(state, { path, title: full.endsWith(name) && full || name || "Quiz" }, Date.now());
    save("session", "skills");
    log("quiz", state.session.current);
    if (fresh) { syncSheet(); importPractice().then(() => save("skills")); }
  }

  async function importPractice() {
    const results = await chrome.runtime.sendMessage({ type: "history:results" }).catch(() => null);
    // Not the set that's over and yet to be taken in: it would count twice.
    const cur = state.session?.current;
    if (Array.isArray(results)) Core.importHistory(state.skills, results.filter((r) => !(cur?.over && r.slug === cur.slug)));
  }

  // On from a quiz or exercise of a course the feed doesn't know yet: get its skills first.
  async function nextAfterUnknown(id) {
    closeSheet();
    busy = true; render();
    const summary = nextButton();
    if (/summary/i.test(label(summary))) { leaving(true); summary.click(); await sleep(150); }
    await addCourse(id);
    busy = false;
    save("courses");
    if (state.session) next(); else render();
  }

  function exerciseTitle(at) {
    return state.courses[at.course]?.skills.find((s) => s.slug === at.slug)?.title
      || label(document.querySelector('[data-testid="content-library-content-title"], main h1, h1'))
      || document.title.split("|")[0].replace(/\s*\(practice\)\s*$/i, "").trim()
      || at.slug;
  }

  function startExercise(at) {
    if (state.session) Core.endSession(state, Date.now());
    const go = letsGoButton();
    const title = exerciseTitle(at);
    const prev = state.skills[at.slug];
    const reason = prev?.sets.length && !Core.isDone({ slug: at.slug, level: 0 }, state.skills) ? "unfinished" : "new";
    state.session = Core.newSession(Date.now());
    state.session.current = { slug: at.slug, path: location.pathname, title, course: at.course, reason, set: null, fromMs: 0 };
    if (state.courses[at.course] && !state.courses[at.course].on) state.courses[at.course].on = true;
    mistakes = []; wrong = "";
    save("courses", "skills", "session", "log");
    log("exercise", state.session.current);
    syncSheet();
    importPractice().then(() => save("skills"));
    if (go) {
      go.click();
      until(() => {
        const heading = label(document.querySelector('[data-testid="content-library-content-title"]'));
        if (heading && state.session?.current?.slug === at.slug && state.session.current.title !== heading) {
          state.session.current.title = heading;
          save("session");
          render();
        }
        return checkButton();
      }, 15000);
    }
    watchSet();
    render();
  }

  async function start() {
    closeStale();
    // On a course page, that course; else the one practised last.
    const here = readCourse()?.id;
    if (state.session) {
      // Continued on the page of a course the feed doesn't take from yet: it
      // takes from it too, from now on.
      if (here && !state.courses[here]?.on) {
        busy = true; render();
        await addCourse(here);
        busy = false;
        if (state.courses[here]) { state.courses[here].on = true; save("courses"); }
      }
      const cur = state.session.current;
      if (cur?.over) record(cur, Core.kept(cur));
      return state.session.current ? open(state.session.current) : next();
    }
    const at = Core.parseSkillPath(location.pathname);
    if (at && (question() || letsGoButton())) return startExercise(at);
    busy = true; render();
    await importPractice();
    const known = Object.values(state.courses).some((c) => c.on);
    const last = Object.values(state.skills).sort((a, b) => b.sets.at(-1).at - a.sets.at(-1).at)[0]?.course;
    if (here) { await addCourse(here); state.courses[here].on = true; }
    else if (!known && last) await addCourse(last);
    await Promise.race([syncSheet(), sleep(3000)]);
    state.plan = (await chrome.storage.local.get("plan")).plan ?? null;
    busy = false;
    if (!Object.values(state.courses).some((c) => c.on)) return showSheet("empty");
    state.session = Core.newSession(Date.now());
    save("courses", "skills", "session");
    next();
  }

  function next(card = Core.pickToday(state)) {
    closeSheet();
    syncSheet();
    mistakes = []; wrong = "";
    if (!card) return showSheet("end");
    state.session.current = { ...card, set: null, fromMs: state.session.activeMs };
    state.session.lastAt = Date.now();
    save("session");
    log("next", card);
    return open(state.session.current);
  }

  async function end() {
    const course = state.session.current?.course ?? state.session.cards.at(-1)?.course;
    Core.endSession(state, Date.now());
    save("session", "skills", "log");
    closeSheet();
    // The course page: a clear stop, and it brings the new levels.
    render();
    if (app) return app.open("");
    if (!course) return;
    if (location.pathname !== course) await route(course, { arrived: readCourse });
    const levels = () => { const seen = readCourse(); return seen?.id === course && seen.skills.some((s) => s.level) && seen; };
    const seen = await until(() => state.session || location.pathname !== course || levels(), 8000);
    if (!seen?.skills || state.session) return;
    state.courses[course] = Core.mergeCourse(state.courses[course], seen, Date.now(), state);
    save("courses");
    offerWrite(course);
  }

  // ---- What shows on the page ----

  const host = document.createElement("div");
  host.setAttribute("data-ka-feed", "");
  const root = host.attachShadow({ mode: "open" });
  const TAG = ".tag { flex: none; padding: 2px 8px; border-radius: 4px; background: #edf3fe; color: #1b50b3; font-size: 12px; line-height: 16px; font-weight: 700; white-space: nowrap; }";
  root.innerHTML = `<style>${KaUI.css}
    :host { position: fixed; inset: 0; z-index: 1070; pointer-events: none; }
    ${TAG}
    .banner { position: absolute; right: 16px; width: max-content; max-width: min(640px, calc(100vw - 32px)); }
    .sheet { pointer-events: auto; position: absolute; left: 0; right: 0; bottom: 0; background: #fff; border-top: 1px solid #dbdcdd; animation: up .18s ease-out; }
    .sheet .in { display: flex; flex-wrap: wrap; align-items: center; gap: 16px 24px; min-height: 65px; padding: 8px 16px; }
    .sheet .say { flex: 1 1 380px; }
    .sheet .say:has(p + p) { padding: 8px 0; }
    .sheet h2 { margin: 0; font-size: 20px; line-height: 24px; font-weight: 700; }
    .sheet p { display: flex; align-items: center; gap: 8px; margin: 4px 0 0; font-size: 16px; line-height: 20px; }
    .sheet .do { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 16px; margin-left: auto; }
    .sheet .do [data-primary] { min-width: 130px; }
    /* At the narrow width the footer below changes too: the buttons stay in line with its own. */
    @media (max-width: 767px) { .sheet .in { gap: 12px 24px; padding: 12px 8px 12px 16px; } .sheet .say:has(p + p) { padding: 0; } .sheet .do { gap: 12px; } }
    @keyframes up { from { transform: translateY(100%); clip-path: inset(0 0 100%); } } /* from behind the footer, not over it */
    @media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
  </style>
  <div class="note banner" role="status" hidden>${KaUI.icon("info")}<span></span></div>
  <section class="sheet" aria-label="Problem feed" hidden><div class="in"><div class="say"></div><div class="do"></div></div></section>`;

  // A strip is a row of the page, in the place of Khan Academy's streak strip,
  // so the page makes room for it and it can't cover anything. Both strips, the
  // feed's bar and the launch buttons', are marked data-ka-strip, and <html> has
  // the class while one is there: focus mode's room above the question depends
  // on it (content.js), also in the history's copies of the page. The streak
  // strip keeps its width while it's away: streakEnd measures it.
  const STRIP = `flex: none; height: ${KaUI.STRIP_PX}px; background: #fff; border-bottom: 1px solid #dbdcdd;`;
  const STRIP_ROW = "display: flex; align-items: center; gap: 16px; max-width: 1200px; height: 100%; margin: 0 auto; padding: 0 20px;";
  const pageStyle = document.createElement("style");
  pageStyle.textContent = `html.${KaUI.STRIP} section.stp-animated-banner { height: 0 !important; min-height: 0 !important; border: 0 !important; overflow: hidden !important; visibility: hidden !important; }
    html.ka-feed-instead [data-testid="content-library-footer"] { visibility: hidden !important; }
    html.ka-feed-sheet [role="tooltip"] { visibility: hidden !important; }
    @media (max-width: 599px) {
      html.ka-feed-sheet [data-ka-dictate] { display: none !important; }
      :has(> [data-ka-feed-launch][place="course"]) { flex-wrap: wrap !important; }
      [data-ka-feed-launch][place="course"] { flex: 0 0 100% !important; margin: 16px 0 12px !important; }
    }`; // a tooltip of the footer's would show its tip only, below the sheet; a phone's microphone would cover the sheet's buttons, and the course's title leaves no room beside it
  const markStrip = () => html.classList.toggle(KaUI.STRIP, !!document.querySelector("[data-ka-strip]"));

  const barHost = document.createElement("div");
  barHost.setAttribute("data-ka-strip", "");
  const barRoot = barHost.attachShadow({ mode: "open" });
  barRoot.innerHTML = `<style>${KaUI.css}
    :host { display: block; flex: none; }
    .bar { ${STRIP} }
    .in { ${STRIP_ROW} }
    .title { flex: 0 1 auto; min-width: 0; margin: 0; font-size: 20px; line-height: 24px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .goal { flex: none; margin-left: auto; min-width: 224px; }
    .goal:has(.left:empty) { min-width: 0; } /* nothing to show: the title gets the room */
    .goal .left { display: block; font-size: 13px; font-weight: 400; line-height: 16px; color: #21242c; font-variant-numeric: tabular-nums; }
    .goal .left b { font-weight: 700; }
    .track { position: relative; height: 6px; margin-top: 4px; border-radius: 10px; background: rgba(33, 36, 44, .08); }
    .time { display: block; position: relative; height: 6px; border-radius: 10px; background: #9059ff; transition: width .4s; }
    .time::after { content: ""; position: absolute; right: -5px; top: -4px; width: 10px; height: 10px; border: 2px solid #fff; border-radius: 50%; background: #9059ff; box-sizing: content-box; }
    .track.split { display: flex; gap: 3px; margin-top: 4px; background: none; }
    .part { flex: 1 1 0; min-width: 8px; border-radius: 1px; overflow: hidden; background: rgba(33, 36, 44, .10); }
    .part:first-child { border-radius: 10px 1px 1px 10px; }
    .part:last-child { border-radius: 1px 10px 10px 1px; }
    .part:only-child { border-radius: 10px; }
    .part span { display: block; height: 100%; background: var(--hue); transition: width .4s; }
    .key { display: flex; gap: 12px; margin-top: 4px; font-size: 12px; line-height: 14px; color: #5f6167; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .key span::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 4px; border-radius: 50%; background: var(--hue); }
    .key .now { color: #21242c; font-weight: 700; }
    .lesson { background: linear-gradient(#1865f2, #1865f2) 0 / 6px 100% no-repeat #edf3fe; border-bottom: 1px solid #dbdcdd; }
    .lesson .row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; max-width: 1200px; margin: 0 auto; padding: 16px 20px; }
    .lesson .ask { flex: 1 1 320px; min-width: 0; }
    .lesson h2 { margin: 0; font-size: 20px; line-height: 24px; font-weight: 700; }
    .lesson p { margin: 4px 0 0; font-size: 16px; line-height: 20px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .lesson .do { display: flex; align-items: center; gap: 16px; }
    ${TAG}
    @media (prefers-reduced-motion: reduce) { .time, .part span { transition: none; } }
    @media (max-width: 900px) { .goal .track, .goal .key { display: none; } }
    /* A phone: the skill's name over the numbers, and the buttons beside them. */
    @media (max-width: 599px) {
      .in { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0 8px; align-content: center; align-items: center; padding: 0 16px; }
      .tag { display: none; }
      .title { grid-area: 1 / 1; font-size: 16px; line-height: 20px; }
      .title:has(+ .goal .left:empty) { grid-row: 1 / 3; }
      .goal { grid-area: 2 / 1; min-width: 0; margin: 0; }
      .title[hidden] + .goal { grid-row: 1 / 3; }
      .goal .left { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      button { grid-row: 1 / 3; }
      .lesson .row { padding: 16px; }
      .lesson p { white-space: normal; }
      .lesson .do { margin-left: -7px; } /* the words of its first button line up with those above */
    }
  </style><div class="bar"><div class="in"><span class="tag"></span><h2 class="title"></h2><div class="goal"><span class="left"></span><div class="track"><span class="time"></span></div><div class="track split" aria-hidden="true"></div><div class="key"></div></div><button class="swap small tertiary" type="button">Swap</button><button class="back small secondary" type="button" hidden>Back to problem</button><button class="stop small secondary" type="button">Stop</button></div></div>
  <section class="lesson" aria-label="Lesson" hidden><div class="row"><div class="ask"><h2>Do you know how to solve this?</h2><p></p></div><div class="do"><button class="know tertiary" type="button">I know this</button><button class="learn secondary" type="button"></button></div></div></section>`;
  const $bar = (sel) => barRoot.querySelector(sel);
  // A part of the bar for each course with skills to do today, as wide as its
  // share of them, filled as far as they're done over the gray track. Avoids
  // Khan Academy's mastery purple and Familiar/Attempted orange.
  const HUES = ["#1865f2", "#14bf96", "#c8376b", "#0b2149", "#007c91"];
  function showParts(parts, now) {
    const shown = parts.map((p, i) => ({ ...p, hue: HUES[i % HUES.length] })).filter((p) => p.need);
    const track = $bar(".split"), key = $bar(".key"), ids = shown.map((p) => p.id).join();
    if (track.dataset.ids !== ids) { // kept otherwise, for the fill to grow
      track.dataset.ids = ids;
      track.replaceChildren(...shown.map(() => el("span", { className: "part" }, el("span"))));
      key.replaceChildren(...shown.map(() => el("span")));
    }
    shown.forEach((p, i) => {
      const part = track.children[i], name = key.children[i];
      for (const e of [part, name]) e.style.setProperty("--hue", p.hue);
      part.style.flexGrow = p.need;
      part.firstChild.style.width = `${(100 * p.done) / p.need}%`;
      name.textContent = `${p.name} ${Math.floor(p.done)}/${p.need}`;
      name.className = p.id === now ? "now" : "";
    });
    track.hidden = key.hidden = !shown.length;
  }

  // The launch buttons have a host of their own, which goes where the page has
  // room for a button: see placeLaunch.
  const launchHost = document.createElement("div");
  launchHost.setAttribute("data-ka-feed-launch", "");
  const launchRoot = launchHost.attachShadow({ mode: "open" });
  launchRoot.innerHTML = `<style>${KaUI.css}
    :host { display: block; }
    :host([place="footer"]) { margin-right: 16px !important; } /* over the page's reset */
    :host([place="course"]) { margin-left: auto !important; }
    :host([place="strip"]) { flex: none; }
    :host([place="streak"]) { margin-left: 16px !important; }
    .launch { display: flex; align-items: center; gap: 8px; }
    .launch .icon { width: 16px; height: 16px; }
    @media (max-width: 599px) { :host([place="strip"]) .back .launches { padding: 0 16px; } }
    :host([place="corner"]) { position: fixed; right: 16px; bottom: 24px; z-index: 1070; }
    .launches { display: flex; align-items: center; gap: 16px; }
    h2 { display: none; margin: 0 auto 0 0; font-size: 20px; line-height: 24px; font-weight: 700; white-space: nowrap; }
    :host([place="strip"]) .back { ${STRIP} }
    :host([place="strip"]) .launches { ${STRIP_ROW} }
    :host([place="strip"]) h2 { display: block; }
  </style><div class="back"><div class="launches"><h2>Problem feed</h2><button class="launch-here secondary" type="button" hidden>Start new feed on this exercise</button><button class="launch" type="button"></button></div></div>`;
  const $launch = (sel) => launchRoot.querySelector(sel);
  const $ = (sel) => root.querySelector(sel);
  const TAGS = { unfinished: "Unfinished", return: "Back to this", new: "New", review: "Review", wildcard: "Something different", easier: "Easier first", quiz: "Quiz" };
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const tagged = (card) => el("p", {}, el("span", { className: "tag", textContent: TAGS[card.reason] }), card.title);

  let busy = false, sheet = null, noteTimer = 0;
  let sheetAt = ""; // the page the sheet came up on

  function note(text) {
    $(".note span").textContent = text;
    $(".note").hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { $(".note").hidden = true; }, 4000);
  }

  // Where the launch button goes: beside Let's go in the footer of an
  // exercise's start screen, beside a course's title, else at the end of the
  // streak strip, or in a strip on top of an exercise in focus mode. Videos and articles only have it to go on with an open
  // session. Never in a quiz, which starts the feed by itself, in a test, or on
  // an account form.
  function launchPlace() {
    if (app) return null; // it starts from the home page
    const path = location.pathname;
    if (/^\/(login|signup|settings|donate)\b|\/(quiz|test)\//.test(path)) return null;
    if (/\/e\//.test(path)) {
      // Not before the exercise is there: a page still loading has no place for it.
      if (letsGoButton() || question()) exerciseAt = path;
      return letsGoButton() ? "footer" : exerciseAt === path ? (state.session ? "strip" : streakEnd() ? "streak" : "strip") : null;
    }
    if (/\/[va]\//.test(path)) return state.session && find("h1, h2") ? "strip" : null;
    if (question()) return null;
    return courseTitle() ? "course" : streakEnd() ? "streak" : find("h1, h2") ? "corner" : null;
  }
  // The right end of the streak strip, where Khan Academy has a button of its
  // own on some pages: null if it's taken or there's no such strip.
  function streakEnd() {
    const row = find("section.stp-animated-banner > div");
    if (!row || row.children.length < 2 || row.clientWidth < 900 || row.querySelector('[data-testid="stp-cta-button"]')) return null;
    return row.lastElementChild;
  }
  let exerciseAt = ""; // the exercise page that has loaded
  const courseTitle = () => find('[data-testid="course-unit-title"]');

  // The parent the launch buttons go in, and the element they go before (null: at the end).
  function launchSlot(place) {
    if (place === "course") return [courseTitle().parentElement.parentElement, null];
    if (place === "streak") return [streakEnd(), null];
    if (place === "strip") return stripSlot();
    if (place !== "footer") return [document.body, null];
    // Up to the row that spans the footer, to stand left of Let's go.
    const footer = letsGoButton().closest('[data-testid="content-library-footer"]');
    let next = letsGoButton();
    while (footer?.contains(next.parentElement.parentElement) && next.parentElement.offsetWidth < footer.offsetWidth * 0.8) next = next.parentElement;
    return [next.parentElement, next];
  }
  function placeLaunch(place) {
    const [parent, next] = launchSlot(place);
    if (launchHost.parentElement !== parent || launchHost.getAttribute("place") !== place) {
      launchHost.setAttribute("place", place);
      launchHost.toggleAttribute("data-ka-strip", place === "strip");
      parent.insertBefore(launchHost, next);
      // A long greeting gives way to the button instead of pushing it out.
      if (place === "streak") Object.assign(parent.previousElementSibling.style, { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
    }
  }

  // The column under Khan Academy's header: the streak strip, if the account
  // has one, then all the rest of the page. A strip goes at its top.
  function stripSlot() {
    const column = document.querySelector("section.stp-animated-banner")?.parentElement ?? document.querySelector("#main-content > div")
      ?? document.querySelector("#content-library-content-panel")?.parentElement ?? document.body;
    return [column, column.firstChild];
  }
  function placeBar(show) {
    if (!show) return barHost.remove();
    const [column, first] = stripSlot();
    if (barHost.parentElement !== column) column.insertBefore(barHost, first);
  }

  function render() {
    if (kaLifetime.aborted) return;
    if (!host.isConnected) document.body.append(host);
    if (!pageStyle.isConnected) (document.head || html).append(pageStyle);
    host.toggleAttribute("data-moving", moving); // for content.js
    const { session } = state;
    const cur = session?.current;
    const media = onMedia();
    const bar = onCard() || media || (moving && cur);
    placeBar(bar);
    const top = stripSlot()[0].getBoundingClientRect().top - host.getBoundingClientRect().top;
    $(".note").style.top = `${Math.max(0, Math.round(top)) + KaUI.STRIP_PX + 16}px`;
    if (sheet) placeSheet();
    if (bar) {
      const day = Core.day(state), at = day ? null : Core.progress(state, cur.course);
      // The open scratchpad takes the lesson's links off the page. If the offer went
      // with them, the page would jump up under the pen, in the middle of its first line.
      const item = !media && !moving ? lessonMedia(cur.path)[0] ?? cur.media : null;
      if (item) cur.media = item;
      // A new skill's lesson is offered right above its first question, which
      // stays in sight and can be answered: that turns the offer down too.
      const offer = !sheet && item && cur.reason === "new" && !cur.watched && !Core.started(cur) && readSet() ? item : null;
      $bar(".lesson").hidden = !offer;
      if (offer) {
        $bar(".lesson p").textContent = `If not, start with the ${offer.kind}: ${offer.title}`;
        $bar(".learn").textContent = offer.kind === "article" ? "Read article" : "Watch video";
      }
      $bar(".tag").textContent = media ? (location.pathname.includes("/a/") ? "Article" : "Video") : TAGS[cur.reason];
      $bar(".title").textContent = media
        ? (label(document.querySelector('[data-testid="content-library-content-title"]')) || label(document.querySelector("h1")) || cur.title)
        : cur.title;
      $bar(".title").hidden = !!app; // the app has it in its own bar
      const left = $bar(".left");
      if (moving) left.textContent = "Loading…";
      else if (at) left.replaceChildren("Course mastery: ", el("b", { textContent: `${at.pct}%` }));
      else if (!day) left.textContent = "";
      else if (day.today === 100) left.replaceChildren(el("b", { textContent: "100%" }), " of today done");
      else left.replaceChildren(el("b", { textContent: `${day.today}%` }), " of today done, about ", el("b", { textContent: `${Math.max(1, Math.ceil(day.leftMs / 60e3))} min` }), " of work left");
      $bar(".track").hidden = moving || !at;
      $bar(".time").style.width = `${at?.pct ?? 0}%`;
      showParts(moving || !day ? [] : day.parts, cur.course);
      // The sheet has buttons of its own. The bar stays, so the page doesn't jump.
      $bar(".swap").hidden = !!sheet || moving || media || !Core.canSwap(session);
      $bar(".back").hidden = !!sheet || moving || !media;
      $bar(".stop").hidden = !!sheet;
      $bar(".stop").className = `stop small ${media ? "tertiary" : "secondary"}`;
    }
    const place = launchPlace();
    const showLaunch = !sheet && !moving && !bar && !!place;
    const both = showLaunch && !!session && !!Core.parseSkillPath(location.pathname) && !!(question() || letsGoButton());
    if (!showLaunch) { launchHost.remove(); return markStrip(); }
    $launch(".launch-here").hidden = !both;
    for (const b of launchRoot.querySelectorAll("button")) {
      b.disabled = busy;
      b.classList.toggle("small", place === "strip" || place === "streak");
    }
    // Let's go, and Check, stay the page's one filled button.
    $launch(".launch").className = `launch ${place === "strip" || place === "streak" ? "small " : ""}${place === "streak" || place === "corner" ? "primary" : "secondary"}`;
    const words = busy ? "Finding your next problem…" : both ? "Continue previous feed" : session ? "Continue the feed" : "Start the problem feed";
    // The arrow is on Khan Academy's own button in the streak strip.
    if ($launch(".launch").dataset.shows !== `${place} ${words}`) {
      $launch(".launch").textContent = words;
      if (place === "streak" && !busy) $launch(".launch").insertAdjacentHTML("beforeend", KaUI.icon("arrow"));
      $launch(".launch").dataset.shows = `${place} ${words}`;
    }
    placeLaunch(place);
    markStrip();
  }

  const list = (titles) => titles.length < 2 ? titles.join("") : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;

  // kind: "good" or "bad" after a set, "end" at the end or on Stop, "empty"
  // with no course to take problems from, "write" to confirm a cell of the sheet.
  function showSheet(kind, card, set) {
    sheet = kind;
    sheetAt = location.pathname;
    $(".note").hidden = true;
    const { session } = state;
    const say = [], actions = []; // actions: [label, run], the first one primary
    const stop = ["Stop here", () => showSheet("end")];
    if (kind === "good") {
      const upNext = Core.pickToday(state), quiz = Core.isQuiz(card);
      const unknown = !state.courses[card.course];
      say.push(el("h2", { textContent: quiz ? `${set.right} of ${set.total} on the quiz.` : `${set.right} of ${set.total}. ${Core.accuracy(set) >= Core.GOOD ? "You can do this one." : "Close: it comes back next time."}` }));
      if (upNext && !unknown) say.push(tagged(upNext));
      if (unknown) actions.push(["Next", () => nextAfterUnknown(card.course)]);
      else actions.push(upNext ? ["Next", () => next(upNext)] : ["Finish", () => showSheet("end")]);
      if (unknown || upNext) actions.push(stop);
    } else if (kind === "bad") {
      const unknown = !state.courses[card.course];
      const over = !unknown && Core.doneToday(state);
      const [first] = session.queue, easier = first?.reason === "easier" ? first : null;
      const again = session.queue.find((c) => c.reason === "return");
      const slips = mistakes.length * 2 >= set.total - set.right && mistakes.length > 0;
      say.push(el("h2", { textContent: `You got ${set.right} of ${set.total} correct` }));
      if (mistakes.length) say.push(el("p", { textContent: `Watch out for: ${list([...new Set(mistakes)].map((m) => m[0].toLowerCase() + m.slice(1)))}.` }));
      say.push(el("p", { textContent: again && !over ? (easier ? "Try an easier skill first, then come back to this one." : "Give it one more go.")
        : `${over ? "Today's target is reached." : "That's enough of it for today."} It's saved as your first problem next time.` }));
      const media = lessonMedia(card.path)[0] ?? card.media;
      if (easier) actions.push([over ? "Finish on an easier skill" : "Try an easier skill", () => next()]);
      if (again && !over) actions[slips ? "unshift" : "push"]([easier ? "Just slips: try again" : "Try again", () => { Core.retryNow(session); next(); }]);
      if (!actions.length && !over) actions.push(["Next", () => unknown ? nextAfterUnknown(card.course) : next()]);
      if (media) actions.push([media.kind === "article" ? "Read article" : "Watch video", () => {
        session.queue = session.queue.filter((c) => c.slug !== card.slug);
        session.current = { ...card, reason: "return", set: null, over: false, watched: true, fromMs: session.activeMs };
        save("session");
        openMedia(media);
      }]);
      actions.push(stop);
    } else if (kind === "end") {
      const over = Core.doneToday(state);
      const last = new Map(session.cards.filter((c) => !Core.isQuiz(c)).map((c) => [c.title, c]));
      const good = [...last.values()].filter((c) => Core.accuracy(c) >= Core.GOOD).map((c) => c.title);
      const open = [...last.values()].filter((c) => Core.accuracy(c) < Core.GOOD).map((c) => c.title);
      const cur = session.current;
      if (Core.started(cur) && !Core.isQuiz(cur)) open.push(cur.title);
      const mins = Math.round(session.activeMs / 60e3);
      const upNext = !session.current && (over ? Core.pickNext(state) : Core.pickToday(state));
      say.push(el("h2", { textContent: over ? `Today's target is reached${mins ? ` after ${mins} minute${mins === 1 ? "" : "s"} of work` : ""}.` : !session.current && !upNext ? "That's every problem for now." : mins ? `Stop after ${mins} minute${mins === 1 ? "" : "s"}?` : "Stop here?" }));
      if (good.length) say.push(el("p", { textContent: `You can now do ${list(good)}.` }));
      if (open.length) say.push(el("p", { textContent: `Still open: ${list(open)}. ${open.length === 1 ? "It comes" : "They come"} first next time.` }));
      actions.push(["Done", end]);
      if (session.current) actions.push(["Keep going", closeSheet]);
      else if (upNext) actions.push(over ? ["Keep going", () => { session.past = true; next(); }] : ["Keep going", () => next()]);
    } else if (kind === "write") {
      const { name, was, value } = card;
      say.push(el("h2", { textContent: `Write ${name} ${value}% to your sheet?` }),
        el("p", { textContent: `Today's cell ${was === null ? "is empty" : `says ${was}%`}.` }));
      actions.push([`Write ${value}%`, () => write(card)], ["Not now", closeSheet]);
    } else {
      say.push(el("h2", { textContent: "Pick a course first" }),
        el("p", { textContent: "Open the page of a course you're studying, then start the feed there." }));
      actions.push(["OK", closeSheet]);
    }
    $(".say").replaceChildren(...say);
    // The primary button sits at the right end, where Khan Academy's own is.
    const buttons = actions.map(([label, run], i) => {
      const b = el("button", { type: "button", textContent: label, className: "tertiary" });
      if (!i) b.setAttribute("data-primary", "");
      else if (i === 1 && label !== stop[0]) b.setAttribute("data-second", "");
      // A second quick press of the tablet button or Enter was meant for the page.
      b.addEventListener("click", (e) => { if (e.detail || Date.now() - finishedAt > UNSEEN_MS) run(); });
      return b;
    });
    $(".do").replaceChildren(...buttons.reverse());
    $(".sheet").hidden = false;
    html.classList.add("ka-feed-sheet");
    placeSheet();
    render();
    liftPopover();
    $("[data-primary]").focus({ preventScroll: true });
  }

  // On top of Khan Academy's footer, whose buttons stay in reach, and not over
  // the list of lessons beside it. After a perfect set there's nothing to try
  // again: the summary's footer gives its place to the sheet. At the bottom of
  // a page without a footer.
  const pageFooter = () => find('[data-testid="content-library-footer"]');
  function placeSheet() {
    const footer = pageFooter()?.getBoundingClientRect(), instead = !!footer && perfect && !question();
    html.classList.toggle("ka-feed-instead", instead);
    // The footer, where it stays, has the view's one filled button.
    const [first, second] = footer && !instead ? ["secondary", "tertiary"] : ["primary", "secondary"];
    $("[data-primary]").className = first;
    if ($("[data-second]")) $("[data-second]").className = second;
    $(".sheet").style.right = `${instead ? Math.max(0, innerWidth - footer.right) : 0}px`;
    $(".sheet").style.left = `${footer?.left ?? 0}px`;
    $(".sheet").style.borderLeft = footer ? "1px solid #dbdcdd" : ""; // the page's own line, which runs on beside the footer
    $(".sheet").style.bottom = `${footer ? Math.max(0, innerHeight - (instead ? footer.bottom : footer.top)) : 0}px`;
  }
  // Its place once it has slid in.
  const sheetTop = () => innerHeight - parseFloat($(".sheet").style.bottom) - $(".sheet").offsetHeight;

  // Khan Academy's popover on the last answer, with its step-by-step solution,
  // sits right above the footer: keep it clear of the sheet.
  // It moves into place some time after it is added, and when the page scrolls.
  const popoverMoves = new MutationObserver(liftPopover);
  function liftPopover() {
    popoverMoves.disconnect();
    const box = find('[data-testid="popover-close-btn"]')?.closest('[style*="transform"], [style*="top:"]');
    if (!box) return;
    box.style.translate = "";
    if (!sheet) return;
    const over = box.getBoundingClientRect().bottom + 8 - sheetTop();
    if (over > 0) box.style.translate = `0 ${-over}px`;
    popoverMoves.observe(box, { attributes: true, attributeFilter: ["style"] });
  }

  function closeSheet() {
    sheet = null;
    perfect = false;
    html.classList.remove("ka-feed-sheet", "ka-feed-instead");
    $(".sheet").hidden = true;
    // Or Enter would press the feed's last button again instead of Check.
    root.activeElement?.blur();
    render();
  }

  $launch(".launch").addEventListener("click", start);
  $launch(".launch-here").addEventListener("click", () => {
    closeStale();
    const at = Core.parseSkillPath(location.pathname);
    if (at && (question() || letsGoButton())) startExercise(at);
  });
  $bar(".back").addEventListener("click", () => { if (state.session?.current) open(state.session.current); });
  const answerOffer = () => { state.session.current.watched = true; save("session"); };
  $bar(".know").addEventListener("click", () => { answerOffer(); render(); });
  $bar(".learn").addEventListener("click", () => { answerOffer(); openMedia(state.session.current.media); });
  $bar(".stop").addEventListener("click", () => {
    const cur = state.session.current;
    if (cur?.over) record(cur, Core.kept(cur));
    showSheet("end");
  });
  $bar(".swap").addEventListener("click", () => { Core.swap(state.session); next(); });
  // The summary gives its own button the focus as it loads: Enter is for the sheet's.
  const SETTLE_MS = 1500;
  document.addEventListener("focusin", (e) => {
    if (sheet && Date.now() - finishedAt < SETTLE_MS && pageFooter()?.contains(e.target)) $("[data-primary]").focus({ preventScroll: true });
  }, { signal: kaLifetime });
  // Holding Enter on the last Check must not run on through the sheet.
  host.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); });
  // Typing in the feed isn't an answer, nor a page shortcut.
  for (const t of ["keydown", "keyup", "keypress"]) for (const h of [host, launchHost]) h.addEventListener(t, (e) => e.stopPropagation());
  // The strips follow the page's layout.
  addEventListener("resize", () => { if (host.isConnected) render(); }, { signal: kaLifetime });

  // ---- Start up ----

  chrome.storage.local.get(KEYS).then(async (stored) => {
    if (kaLifetime.aborted) return;
    Object.assign(state, stored);
    closeStale();
    let queued = false;
    const watch = () => {
      queued = false;
      if (kaLifetime.aborted) return;
      // Left by a link: on another exercise it would cover, and take, its Check.
      if (sheet && !moving && location.pathname !== sheetAt) closeSheet();
      if (!moving && question()) sawExercise();
      watchQuiz();
      watchSet();
      refreshCourse();
      render();
      liftPopover();
    };
    // Loaded on the card (from feed.html, or a reload partway): start it.
    if (onCard()) until(() => { letsGoButton()?.click(); return checkButton(); }, 15000);
    watch();
    kaObserve(() => { if (!queued) { queued = true; setTimeout(watch, 150); } });
    if (location.hash === "#ka-feed") { history.replaceState(history.state, "", location.pathname + location.search); start(); }
  });

  kaLifetime.addEventListener("abort", () => { popoverMoves.disconnect(); clearInterval(timer); clearTimeout(noteTimer); host.remove(); barHost.remove(); launchHost.remove(); pageStyle.remove(); html.classList.remove(KaUI.STRIP, "ka-feed-sheet", "ka-feed-instead"); });
})();
