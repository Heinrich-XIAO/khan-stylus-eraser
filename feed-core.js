// The problem feed's decisions: which skill comes next, what a finished set
// changes, what a wrong answer looks like, and whether the feed is working.
// Nothing here touches the page or storage, so it runs in tests as is
// (test/feed-core.test.js). feed.js drives the page; feed-page.js shows stats.
//
//   courses  { id: { id, title, path, on, seenAt, day: { at, from }, skills: [{ slug, path, title, unit, level, levelAt }] } }
//            in course order; levelAt is when the course page first showed this level;
//            from is how many skills were proficient when the day that began at `at` started
//   skills   { slug: { path, title, course, sets: [{ at, right, total, aside, partial }] } }   latest set last;
//            aside: a surprise or a review, away from where the learner is in the course;
//            partial: how many were answered, if the feed was stopped on it
//   session  { id, startedAt, lastAt, activeMs, past, current: card | null, queue: [card],
//              cards: [{ slug, title, course, reason, at, ms, gain, right, total }], fails: { slug: n }, skipped: [slug] }
//   card     { slug, path, title, course, reason, aside, set: { right, answered, total }, before, fromMs }
//            reason "quiz": a quiz the learner started; it covers several skills, so it isn't kept in skills
//            before is how much of the set was answered already when it was dealt
//            activeMs is time really worked (work.js); fromMs is what it was when the card was dealt;
//            gain is how many skills a set made proficient (0 or 1); past: going on after today's targets
//   plan     the daily targets from the learner's Google Sheet (sheet.js)
//   log      [{ startedAt, endedAt, activeMs, cards, left }]   finished sessions; left is the set stopped partway
const KaFeedCore = (() => {
  const Sheet = typeof module !== "undefined" ? require("./sheet.js") : KaSheet;
  const BAD = 0.7;    // under this, the set went badly: step back before trying again
  const GOOD = 0.8;   // from here, the skill counts as done; below, it's unfinished
  const REVIEW_AFTER_MS = 7 * 864e5;
  const REVIEW_SHARE = 0.15, WILDCARD_SHARE = 0.15;
  const KEEP_SETS = 10, KEEP_LOG = 500, MAX_SKIPS = 3;
  const SET_SIZE = 4; // the usual number of questions in a set
  const LEVELS = ["not started", "attempted", "familiar", "proficient", "mastered"];
  const PROFICIENT = 3;

  // /math/ap-statistics/unit/lesson/e/slug
  function parseSkillPath(path) {
    const m = path.match(/^\/([^/]+)\/([^/]+)\/(?:([^/]+)\/)?(?:.*\/)?e\/([^/?#]+)/);
    return m && { course: `/${m[1]}/${m[2]}`, unit: m[3] ?? "", slug: m[4] };
  }

  const accuracy = (set) => (set?.total ? set.right / set.total : 0);
  const lastSet = (skills, slug) => skills[slug]?.sets.at(-1);

  // The last set decides, unless the course page has shown a new level since
  // (a quiz, or practice on another device).
  function isDone(skill, skills) {
    const set = lastSet(skills, skill.slug);
    return set && set.at > (skill.levelAt ?? 0) ? accuracy(set) >= GOOD : skill.level >= PROFICIENT;
  }

  // The course as its page shows it now, over what was known of it. A level
  // that went up, but not to proficient, is what a set just earned: only a
  // drop, or getting to proficient, says more than the learner's own sets.
  // Signed out, or before they load, it shows no levels at all, which says nothing.
  // state: the sets done, which tell what of the news is today's.
  function mergeCourse(old, seen, now, state = {}) {
    const before = new Map(old?.skills.map((s) => [s.slug, s]));
    const blank = seen.skills.every((s) => !s.level);
    if (blank) seen = { ...seen, skills: seen.skills.map((s) => ({ ...s, level: before.get(s.slug)?.level ?? 0 })) };
    const course = { on: true, ...old, ...seen, seenAt: blank ? old?.seenAt ?? 0 : now, skills: seen.skills.map((s) => {
      const was = before.get(s.slug);
      const old = was?.level ?? 0, news = s.level < old || (s.level > old && s.level >= PROFICIENT);
      return { ...s, levelAt: news ? now : was?.levelAt ?? 0 };
    }) };
    if (blank) return course;
    // The first look of the day, with nothing done yet: what's new is from before today.
    const at = midnight(now), first = !old?.seenAt || (old.seenAt < at && !worked(course.id, state, at));
    return { ...course, day: { at, from: first ? proficient(course, {}) : dayStart(old, state.skills ?? {}, now) } };
  }

  const midnight = (now) => new Date(now).setHours(0, 0, 0, 0);

  // Did the learner finish a set or a quiz of the course since then?
  const worked = (id, { skills = {}, session, log = [] }, since) =>
    Object.values(skills).some((r) => r.course === id && r.sets.some((s) => s.at >= since))
    || [...log.flatMap((s) => s.cards), ...(session?.cards ?? [])].some((c) => c.course === id && c.at >= since);

  // How many skills were proficient when today started.
  const dayStart = (course, skills, now) => course.day?.at === midnight(now) ? course.day.from : proficient(course, skills, midnight(now));

  const enabled = (courses) => Object.values(courses).filter((c) => c.on && c.skills.length);
  const asCard = (skill, course, reason) => ({ slug: skill.slug, path: skill.path, title: skill.title, course: course.id, reason });

  function findSkill(courses, slug, courseId) {
    const all = [courses[courseId], ...enabled(courses)].filter(Boolean);
    for (const course of all) {
      const index = course.skills.findIndex((s) => s.slug === slug);
      if (index >= 0) return { course, index, skill: course.skills[index] };
    }
    return null;
  }

  // Skills whose last set fell short, latest first.
  function unfinished(courses, skills) {
    return enabled(courses).flatMap((course) => course.skills
      .filter((s) => lastSet(skills, s.slug) && !isDone(s, skills))
      .map((s) => ({ card: asCard(s, course, "unfinished"), at: lastSet(skills, s.slug).at })))
      .sort((a, b) => b.at - a.at).map((x) => x.card);
  }

  // Where the learner is in a course: the first undone skill after the one
  // practised last, or from the start. Surprises and reviews don't move it.
  function frontier(course, skills, skip) {
    let from = -1, at = 0;
    course.skills.forEach((s, i) => { const set = lastSet(skills, s.slug), t = set?.aside ? 0 : set?.at ?? 0; if (t > at) { at = t; from = i; } });
    const order = [...course.skills.slice(from + 1), ...course.skills.slice(0, from + 1)];
    return order.find((s) => !skip.has(s.slug) && !isDone(s, skills));
  }

  // Done skills not touched for a week, longest ago first.
  function due(courses, skills, now, skip) {
    return enabled(courses).flatMap((course) => course.skills
      .map((s) => ({ s, card: asCard(s, course, "review"), at: Math.max(lastSet(skills, s.slug)?.at ?? 0, s.levelAt ?? 0) }))
      .filter(({ s, at }) => !skip.has(s.slug) && isDone(s, skills) && now - at >= REVIEW_AFTER_MS))
      .sort((a, b) => a.at - b.at).map((x) => x.card);
  }

  // Something the learner wouldn't get next: the first unstarted skill of one
  // of the next three units.
  function wildcards(courses, skills, skip) {
    return enabled(courses).flatMap((course) => {
      const now = frontier(course, skills, skip);
      if (!now) return [];
      const units = [...new Set(course.skills.map((s) => s.unit))];
      const at = units.indexOf(now.unit);
      return units.slice(at + 1, at + 4)
        .map((u) => course.skills.find((s) => s.unit === u && !skip.has(s.slug) && !isDone(s, skills)))
        .filter(Boolean).map((s) => asCard(s, course, "wildcard"));
    });
  }

  // Courses take turns: the one longest without a card in this session first,
  // then the one practised last.
  function courseOrder(courses, skills, session) {
    const turn = (c) => session.cards.findLastIndex((k) => k.course === c.id);
    const recent = (c) => Math.max(0, ...c.skills.map((s) => lastSet(skills, s.slug)?.at ?? 0));
    return enabled(courses).sort((a, b) => turn(a) - turn(b) || recent(b) - recent(a) || b.seenAt - a.seenAt);
  }

  function pickNext({ courses, skills, session, now = Date.now(), random = Math.random }) {
    if (session.queue.length) return session.queue[0];
    const seen = new Set([...session.cards.map((c) => c.slug), ...session.skipped]);
    const open = unfinished(courses, skills).filter((c) => !seen.has(c.slug));

    const fresh = () => {
      for (const course of courseOrder(courses, skills, session)) {
        const skill = frontier(course, skills, seen);
        if (skill) return asCard(skill, course, lastSet(skills, skill.slug) || skill.level > 0 ? "unfinished" : "new");
      }
    };
    const reviews = due(courses, skills, now, seen);
    // Open on what was left unfinished last time, or on the next skill: no surprises first.
    if (session.cards.every(isQuiz)) return open[0] ?? fresh() ?? reviews[0] ?? null;
    const roll = random();
    if (roll < REVIEW_SHARE && reviews.length) return reviews[0];
    if (roll >= REVIEW_SHARE && roll < REVIEW_SHARE + WILDCARD_SHARE) {
      const wild = wildcards(courses, skills, seen);
      if (wild.length) return wild[Math.floor(random() * wild.length)];
    }
    return fresh() ?? open[0] ?? reviews[0] ?? null;
  }

  // A step back from a skill: the nearest one before it in the unit that went
  // well before, or else the one right before it. Not one of this session's.
  function easierThan(slug, courseId, courses, skills, seen) {
    const found = findSkill(courses, slug, courseId);
    if (!found) return null;
    const { course, index, skill } = found;
    const before = course.skills.slice(0, index).filter((s) => s.unit === skill.unit && !seen.has(s.slug)).reverse();
    const pick = before.find((s) => isDone(s, skills)) ?? before[0];
    return pick ? asCard(pick, course, "easier") : null;
  }

  const isQuiz = (card) => card?.reason === "quiz";
  const isAside = (card) => !!card.aside || card.reason === "wildcard" || card.reason === "review";
  function addSet(skills, card, set) {
    const rec = skills[card.slug] ??= { path: card.path, title: card.title, course: card.course, sets: [] };
    rec.sets = [...rec.sets, isAside(card) ? { ...set, aside: true } : set].slice(-KEEP_SETS);
  }

  const newSession = (now) => ({ id: now, startedAt: now, lastAt: now, activeMs: 0, past: false, current: null, cards: [], queue: [], fails: {}, skipped: [] });

  // A quiz the learner started goes on the session as its current card. The one
  // it takes the place of comes after it.
  function startQuiz(state, { path, title }, now) {
    settle(state, now);
    const { skills, session } = state;
    const [, course, slug] = path.match(/^(\/[^/]+\/[^/]+)\/(?:.*\/)?quiz\/([^/]+)/);
    const cur = session.current;
    if (cur && !isQuiz(cur)) {
      keepPartial(skills, cur, now);
      const { set, main, before, fromMs, ...again } = cur;
      if (session.queue[0]?.slug !== cur.slug) session.queue.unshift(again);
    }
    session.current = { slug, path, title, course, reason: "quiz", set: null, fromMs: session.activeMs };
    session.lastAt = now;
  }

  // Take in a finished set. Changes skills and session; returns "bad" (offer
  // the step back now in the queue) or "good" (go straight on).
  function finishSet({ courses, skills, session }, card, { right, total, at = Date.now(), ms = 0 }) {
    if (isQuiz(card)) {
      // No gain: its time says nothing about the pace. No step back either.
      session.cards.push({ slug: card.slug, title: card.title, course: card.course, reason: card.reason, at, ms, right, total });
      session.current = null;
      return "good";
    }
    const course = courses[card.course], had = course ? proficient(course, skills) : 0;
    addSet(skills, card, { at, right, total });
    const gain = course ? proficient(course, skills) - had : 0;
    session.cards.push({ slug: card.slug, title: card.title, course: card.course, reason: card.reason, at, ms, gain, right, total });
    session.current = null;
    if (session.queue[0]?.slug === card.slug) session.queue.shift();
    if (!isBad({ right, total })) return "good";

    const fails = session.fails[card.slug] = (session.fails[card.slug] ?? 0) + 1;
    if (card.reason === "easier") {
      // The step back was too hard as well: leave the skill it led up to for next time.
      session.queue = [];
    } else {
      const seen = new Set([...session.cards.map((c) => c.slug), ...session.skipped]);
      const easier = easierThan(card.slug, card.course, courses, skills, seen);
      const { set, main, before, fromMs, over, ...again } = { ...card, reason: "return" };
      if (isAside(card)) for (const c of [easier, again]) if (c) c.aside = true;
      // Missed twice in one sitting: a third go rarely helps, so it waits.
      session.queue = [...(easier ? [easier] : []), ...(fails < 2 ? [again] : [])];
    }
    return "bad";
  }

  // It was slips, not the skill: straight back to it, without the step back.
  function retryNow(session) {
    session.queue = session.queue.filter((c) => c.reason === "return");
  }

  // A set with the bonus question Khan Academy offers after a single miss.
  // Right, it counts with the set; missed, it doesn't make the set worse.
  const withBonus = (main, bonus) => bonus.answered && !bonus.right ? main
    : { right: main.right + bonus.right, answered: main.answered + bonus.answered, total: main.total + 1 };

  // The set as it's kept: without a bonus question that wasn't answered.
  const kept = (card) => card.main && card.set.answered < card.set.total ? card.main : card.set;

  // Answered something on this card? A set can come half done from earlier.
  const started = (card) => (card?.set?.answered ?? 0) > (card?.before ?? 0);

  // Swap a card before starting it. Only a few: skipping freely makes people more bored, not less.
  const canSwap = (session) => !isQuiz(session.current) && session.skipped.length < MAX_SKIPS && !started(session.current);
  function swap(session) {
    const { slug } = session.current;
    session.skipped.push(slug);
    session.queue = session.queue.filter((c) => c.slug !== slug);
    session.current = null;
  }

  // A set stopped partway counts as unfinished (its unanswered questions as not
  // right), so the next session opens on it.
  function keepPartial(skills, cur, at) {
    if (!started(cur) || isQuiz(cur)) return;
    const set = kept(cur);
    addSet(skills, cur, { at, right: set.right, total: set.total, ...(set.answered < set.total && { partial: set.answered }) });
  }

  // Take in a set that's over but was left before its summary.
  function settle(state, at) {
    const { session } = state, cur = session.current;
    if (cur?.over) finishSet(state, cur, { ...kept(cur), at, ms: cardMs(session) });
  }

  // Close the session into the log.
  function endSession(state, now) {
    settle(state, now);
    const { session, skills, log } = state;
    const cur = session.current, set = cur?.set && kept(cur);
    const left = started(cur) ? { slug: cur.slug, title: cur.title, ...set } : null;
    keepPartial(skills, cur, now);
    if (session.cards.length || left) {
      const { startedAt, activeMs, cards } = session;
      state.log = [...log, { startedAt, endedAt: now, activeMs, cards, left }].slice(-KEEP_LOG);
    }
    state.session = null;
  }

  // Practice done outside the feed, from the question history:
  // [{ slug, path, title, startedAt, updatedAt, right, answered }].
  function importHistory(skills, results) {
    for (const r of [...results].sort((a, b) => a.startedAt - b.startedAt)) {
      const at = parseSkillPath(r.path);
      const last = lastSet(skills, r.slug);
      // The set the feed was stopped on, taken further since.
      const further = last?.partial && r.updatedAt > last.at && r.answered > last.partial;
      if (!at || !r.answered || (r.startedAt <= (last?.at ?? 0) && !further)) continue;
      if (further) skills[r.slug].sets.pop();
      addSet(skills, { slug: r.slug, path: r.path, title: r.title, course: at.course, aside: further && last.aside }, { at: r.updatedAt, right: r.right, total: Math.max(r.answered, SET_SIZE) });
    }
  }

  const isBad = (set) => accuracy(set) < BAD;

  // A course's mastery is its share of skills at proficient or mastered (Khan
  // Academy's rule since 2026; familiar adds nothing): as its page showed them
  // last, with the sets done since. The page has the final say when it shows.
  const isProficient = (s, course, skills, until = Infinity) => s.level >= PROFICIENT
    || !!skills[s.slug]?.sets.some((set) => set.at > course.seenAt && set.at < until && !set.partial && accuracy(set) >= GOOD);
  const proficient = (course, skills, until) => course.skills.filter((s) => isProficient(s, course, skills, until)).length;
  const mastery = (course, skills) => Math.round((100 * proficient(course, skills)) / course.skills.length);

  // Work time per skill made proficient, from the latest sets. The first few
  // lean on a guess: 5 minutes a set, and two sets of three make it.
  const PACE_SETS = 30, GUESS = { ms: 15 * 60e3, gain: 2 };
  function pace(log, session) {
    const sets = [...log.flatMap((s) => s.cards), ...session.cards].filter((c) => c.ms > 0 && c.gain !== undefined).slice(-PACE_SETS);
    const sum = sets.reduce((a, c) => ({ ms: a.ms + c.ms, gain: a.gain + c.gain }), GUESS);
    return sum.ms / sum.gain;
  }

  const cardMs = (session) => session.activeMs - (session.current?.fromMs ?? session.activeMs);

  // Can this card make a skill of the course proficient? Not a quiz, nor a review of one that is.
  function canGain(course, skills, card) {
    const skill = card?.course === course.id && course.skills.find((s) => s.slug === card.slug);
    return !!skill && !isProficient(skill, course, skills);
  }

  // The part of a skill earned today in the set underway, a right answer at a
  // time, while the set can still make it proficient: after one miss the bonus
  // question can, after two nothing does. The end settles it.
  function underway(course, skills, card, now) {
    if (!canGain(course, skills, card) || !card.set || card.set.answered - card.set.right >= 2) return 0;
    const last = lastSet(skills, card.slug), earlier = last?.partial && last.at < midnight(now) ? accuracy(last) : 0;
    return Math.max(0, accuracy(card.set) - earlier);
  }

  // How far a course is today: { pct, target, met, name, need, done, leftMs }, or
  // only its pct on a day without a target. need is how many skills today asks
  // for, from where the day started to the target, and done how many of them
  // there are, the set underway included. leftMs is the work still to do, an estimate.
  function progress({ courses, skills, session, log, plan }, id, now = Date.now()) {
    const course = courses[id];
    if (!course?.skills.length) return null;
    const pct = mastery(course, skills), { target = null, name } = Sheet.today(plan, course.title, now) ?? Sheet.today(plan, course.id, now) ?? {};
    if (target === null) return { pct, target };
    const met = pct >= target;
    // The fewest skills that show as the target, rounded as pct is.
    const goal = Math.ceil(((Math.ceil(target) - 0.5) / 100) * course.skills.length - 1e-9);
    const from = dayStart(course, skills, now), have = proficient(course, skills), cur = session.current;
    const need = Math.max(0, goal - Math.min(from, have));
    const done = met ? need : Math.min(need, Math.max(0, have + underway(course, skills, cur, now) - from));
    const spent = canGain(course, skills, cur) ? cardMs(session) : 0;
    return { pct, target, met, name, need, done, leftMs: met ? 0 : Math.max(0, (goal - have) * pace(log, session) - spent) };
  }

  // All of today: { today, leftMs, parts }, the parts being the progress of each
  // course with a target, or null without any. today is the percentage done of
  // the skills they need together.
  function day(state, now = Date.now()) {
    const parts = enabled(state.courses).map((c) => ({ id: c.id, ...progress(state, c.id, now) })).filter((p) => p.target !== null);
    if (!parts.length) return null;
    const sum = (key) => parts.reduce((n, p) => n + p[key], 0);
    return { today: parts.every((p) => p.met) ? 100 : Math.min(99, Math.round((100 * sum("done")) / sum("need"))), leftMs: sum("leftMs"), parts };
  }

  // Every course with a target today has reached it, and the learner hasn't
  // chosen to go on.
  const reached = (state, id, now) => !!progress(state, id, now)?.met;
  const doneToday = (state, now) => !state.session.past && day(state, now)?.today === 100;
  // The next card, from the courses still short of today's target.
  function pickToday(state) {
    if (state.session.past) return pickNext(state);
    const courses = Object.fromEntries(Object.entries(state.courses).filter(([id]) => !reached(state, id)));
    return pickNext({ ...state, courses });
  }

  // "3/4", "-0.5", "1 1/2", "12%", "1,200" as a number, or null.
  function toNumber(text) {
    const t = String(text).replace(/[\u2212\u2013]/g, "-").replace(/[\s\u200b]+/g, " ").replace(/,(?=\d{3}\b)/g, "").trim();
    let m;
    if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return +t;
    if ((m = t.match(/^([-+]?[\d.]+) ?%$/))) return +m[1] / 100;
    if ((m = t.match(/^([-+]?\d+) ?\/ ?(-?\d+)$/)) && +m[2]) return +m[1] / +m[2];
    if ((m = t.match(/^(-?)(\d+) (\d+)\/(\d+)$/)) && +m[4]) return (m[1] ? -1 : 1) * (+m[2] + +m[3] / +m[4]);
    return null;
  }

  // Name the mistake by comparing the wrong answer with the learner's own
  // later right one. Null when the numbers don't say anything clear.
  function diagnose(wrongText, rightText) {
    const w = toNumber(wrongText), r = toNumber(rightText);
    if (w === null || r === null || w === r) return null;
    const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    if (same(w, -r)) return "Right number, wrong sign";
    if (r === 0 || w === 0) return null;
    if (same(w * r, 1)) return "Upside down: you had the reciprocal";
    const ten = Math.log10(Math.abs(w / r));
    if (w / r > 0 && Math.abs(ten - Math.round(ten)) < 1e-9)
      return `Decimal point is ${Math.abs(Math.round(ten))} place${Math.abs(Math.round(ten)) === 1 ? "" : "s"} off`;
    if (Number.isInteger(w) && Number.isInteger(r)) {
      const digits = (n) => [...String(Math.abs(n))].sort().join("");
      if (Math.abs(w) > 9 && digits(w) === digits(r)) return "Digits swapped";
      if (Math.abs(w - r) === 1) return "Off by one";
    }
    if (same(w, 2 * r) || same(2 * w, r)) return "Off by a factor of 2";
    if (!(Number.isInteger(w) && Number.isInteger(r)) && Math.abs(w - r) / Math.abs(r) < 0.02) return "Very close: check the rounding";
    return null;
  }

  // Is it working? From the finished sessions: how often a session ended right
  // after a bad set against a good one, how often a badly missed skill was
  // finished later, and first-try accuracy on skills last seen a week or more ago.
  function stats(log) {
    const count = (list, test) => ({ n: list.filter(test).length, of: list.length });
    const cards = log.flatMap((s) => s.cards.map((c, i) => ({ ...c, last: i === s.cards.length - 1 && !s.left })));
    const bad = cards.filter(isBad), good = cards.filter((c) => !isBad(c));
    const review = cards.filter((c) => c.reason === "review");
    return {
      stopAfterBad: count(bad, (c) => c.last),
      stopAfterGood: count(good, (c) => c.last),
      recovered: count(bad.filter((c) => !isQuiz(c)), (c) => cards.some((d) => d.slug === c.slug && d.at > c.at && accuracy(d) >= GOOD)),
      recall: { n: review.reduce((a, c) => a + c.right, 0), of: review.reduce((a, c) => a + c.total, 0) },
    };
  }

  return { GOOD, LEVELS, parseSkillPath, accuracy, isBad, isDone, isQuiz, startQuiz, mergeCourse, unfinished, pickNext, newSession, finishSet, retryNow,
    withBonus, kept, started, canSwap, swap, endSession, importHistory, mastery, cardMs, progress, day, doneToday, pickToday, toNumber, diagnose, stats };
})();

if (typeof module !== "undefined") module.exports = KaFeedCore;
