// node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../feed-core.js");

const DAY = 864e5, NOW = 1.8e12;
const skill = (slug, unit, level = 0) => ({ slug, unit, level, title: slug, path: `/math/c/${unit}/l/e/${slug}` });
const course = (id, skills, extra = {}) => ({ id, title: id, path: id, on: true, seenAt: NOW - 30 * DAY, skills, ...extra });
const session = (extra = {}) => ({ ...F.newSession(NOW), ...extra });
const done = (at, right = 4, total = 4) => ({ sets: [{ at, right, total }] });
const setup = () => ({ courses: { m: course("m", [skill("a", "u1"), skill("b", "u1"), skill("c", "u1"), skill("d", "u2"), skill("e", "u3")]) }, skills: {}, session: session() });
const NEVER = () => 0.99, REVIEW = () => 0.05, WILD = () => 0.2;

test("skill paths", () => {
  assert.deepEqual(F.parseSkillPath("/math/ap-statistics/x:unit/x:lesson/e/p-values?x=1"), { course: "/math/ap-statistics", unit: "x:unit", slug: "p-values" });
  assert.equal(F.parseSkillPath("/math/algebra"), null);
});

test("a new learner starts at the first skill, then moves along the course", () => {
  const s = setup();
  assert.deepEqual([F.pickNext({ ...s, random: NEVER }).slug, F.pickNext({ ...s, random: NEVER }).reason], ["a", "new"]);
  F.finishSet(s, F.pickNext({ ...s, random: NEVER }), { right: 4, total: 4, at: NOW });
  assert.equal(F.pickNext({ ...s, random: NEVER }).slug, "b");
});

test("a session opens on the skill left unfinished last", () => {
  const s = setup();
  s.skills = { a: done(NOW - 3 * DAY, 1), c: done(NOW - DAY, 2), b: done(NOW - DAY / 2) };
  const card = F.pickNext({ ...s, random: NEVER });
  assert.deepEqual([card.slug, card.reason], ["c", "unfinished"]);
});

test("a bad set brings an easier skill, then the missed one again", () => {
  const s = setup();
  s.skills = { a: done(NOW - DAY) };
  const c = { ...s.courses.m.skills[2], course: "m", reason: "new" };
  assert.equal(F.finishSet(s, c, { right: 1, total: 4, at: NOW }), "bad");
  assert.deepEqual(s.session.queue.map((x) => [x.slug, x.reason]), [["a", "easier"], ["c", "return"]]);
  F.finishSet(s, F.pickNext(s), { right: 4, total: 4, at: NOW + 1 });
  assert.equal(F.pickNext(s).slug, "c");
  // Missed again: no third go today, but it opens the next session.
  F.finishSet(s, F.pickNext(s), { right: 2, total: 4, at: NOW + 2 });
  assert.deepEqual(s.session.queue.map((x) => x.reason), ["easier"]);
  assert.equal(F.pickNext({ ...s, session: session() }).slug, "c");
});

test("missing the easier one too leaves the hard one for next time", () => {
  const s = setup();
  F.finishSet(s, { ...s.courses.m.skills[1], course: "m", reason: "new" }, { right: 0, total: 4, at: NOW });
  F.finishSet(s, F.pickNext(s), { right: 1, total: 4, at: NOW + 1 });
  assert.deepEqual(s.session.queue, []);
});

test("3 of 4 goes on without a step back but stays unfinished", () => {
  const s = setup();
  assert.equal(F.finishSet(s, { ...s.courses.m.skills[0], course: "m", reason: "new" }, { right: 3, total: 4, at: NOW }), "good");
  assert.deepEqual(F.unfinished(s.courses, s.skills).map((c) => c.slug), ["a"]);
});

test("first skill of a unit has no step back: straight to another go", () => {
  const s = setup();
  F.finishSet(s, { ...s.courses.m.skills[3], course: "m", reason: "new" }, { right: 0, total: 4, at: NOW });
  assert.deepEqual(s.session.queue.map((x) => x.reason), ["return"]);
});

test("reviews wait a week; wildcards come from a later unit", () => {
  const s = setup();
  s.skills = { a: done(NOW - 8 * DAY), b: done(NOW - 2 * DAY) };
  s.session.cards = [{ slug: "z", course: "m" }];
  assert.deepEqual([F.pickNext({ ...s, now: NOW, random: REVIEW }).slug, F.pickNext({ ...s, now: NOW, random: REVIEW }).reason], ["a", "review"]);
  const wild = F.pickNext({ ...s, now: NOW, random: WILD });
  assert.equal(wild.reason, "wildcard");
  assert.ok(["d", "e"].includes(wild.slug));
});

test("the first card is never a review or a surprise", () => {
  const s = setup();
  s.skills = { a: done(NOW - 8 * DAY) };
  for (const random of [REVIEW, WILD, NEVER]) assert.equal(F.pickNext({ ...s, now: NOW, random }).slug, "b");
});

test("a level from the course page counts until a newer set, and a newer level counts over that", () => {
  const s = setup();
  const seen = (level) => ({ id: "m", title: "m", path: "/m", skills: [skill("a", "u1", level), skill("b", "u1")] });
  const next = () => F.pickNext({ ...s, random: NEVER }).slug;
  s.courses.m = F.mergeCourse(undefined, seen(3), NOW);
  assert.equal(next(), "b");
  s.skills = { a: done(NOW + 1, 1) };
  assert.equal(next(), "a");
  s.courses.m = F.mergeCourse(s.courses.m, seen(3), NOW + 2); // same level as before: says nothing new
  assert.equal(next(), "a");
  s.skills = { a: done(NOW + 3, 4) };
  s.courses.m = F.mergeCourse(s.courses.m, seen(2), NOW + 4); // a quiz went badly since
  assert.equal(next(), "a");
  s.courses.m = { ...s.courses.m, on: false };
  assert.equal(F.mergeCourse(s.courses.m, seen(2), NOW + 5).on, false);
});

test("signed out, every level reads as not started: finished sets still count", () => {
  const s = setup();
  s.skills = { a: done(NOW) };
  s.courses.m = F.mergeCourse(s.courses.m, s.courses.m, NOW + 1);
  assert.equal(F.pickNext({ ...s, random: NEVER }).slug, "b");
});

test("stopping partway leaves the skill to open the next session; an untouched card leaves nothing", () => {
  const s = { ...setup(), log: [] };
  const c = { ...s.courses.m.skills[2], course: "m", reason: "new" };
  s.session.current = { ...c, set: { right: 1, answered: 2, total: 4 } };
  F.endSession(s, NOW);
  assert.equal(s.session, null);
  assert.deepEqual([s.log.length, s.log[0].left.slug], [1, "c"]);
  assert.equal(F.pickNext({ ...s, session: session(), random: NEVER }).slug, "c");
  s.session = session({ current: { ...c, set: { right: 0, answered: 0, total: 4 } } });
  F.endSession(s, NOW);
  assert.equal(s.log.length, 1);
});

test("a set that comes half done: only what's answered on the card counts as started", () => {
  const s = { ...setup(), log: [] };
  const c = { ...s.courses.m.skills[2], course: "m", reason: "new", before: 2, set: { right: 1, answered: 2, total: 4 } };
  s.session.current = c;
  assert.ok(F.canSwap(s.session));
  F.endSession(s, NOW);
  assert.deepEqual([s.log.length, s.skills], [0, {}]);
  s.session = session({ current: { ...c, set: { right: 2, answered: 3, total: 4 } } });
  assert.equal(F.canSwap(s.session), false);
  F.endSession(s, NOW);
  assert.equal(s.log[0].left.answered, 3);
});

test("the bonus question can only help", () => {
  const main = { right: 3, answered: 4, total: 4 };
  assert.deepEqual(F.withBonus(main, { right: 0, answered: 0, total: 1 }), { right: 3, answered: 4, total: 5 });
  assert.deepEqual(F.withBonus(main, { right: 1, answered: 1, total: 1 }), { right: 4, answered: 5, total: 5 });
  assert.deepEqual(F.withBonus(main, { right: 0, answered: 1, total: 1 }), main);
});

test("slips go straight back to the skill; swaps run out", () => {
  const s = setup();
  F.finishSet(s, { ...s.courses.m.skills[2], course: "m", reason: "new" }, { right: 1, total: 4, at: NOW });
  F.retryNow(s.session);
  assert.deepEqual(s.session.queue.map((c) => c.slug), ["c"]);
  s.session.queue = [];
  for (const slug of ["d", "e", "a"]) {
    s.session.current = F.pickNext({ ...s, random: NEVER });
    assert.ok(F.canSwap(s.session));
    assert.equal(s.session.current.slug, slug);
    F.swap(s.session);
  }
  s.session.current = F.pickNext({ ...s, random: NEVER });
  assert.equal(F.canSwap(s.session), false);
});

test("practice outside the feed counts, once", () => {
  const s = setup(), path = "/math/c/u1/l/e/b";
  const r = { slug: "b", path, title: "B", startedAt: NOW - 9, updatedAt: NOW - 5, right: 2, answered: 2 };
  F.importHistory(s.skills, [r, { ...r, slug: "short", path: "/e/short" }]);
  F.importHistory(s.skills, [r]);
  assert.deepEqual(s.skills, { b: { path, title: "B", course: "/math/c", sets: [{ at: NOW - 5, right: 2, total: 4 }] } });
  assert.equal(F.pickNext({ ...s, random: NEVER }).slug, "b");
});

test("courses take turns, courses turned off stay out, and no skill repeats", () => {
  const s = setup();
  s.courses.n = course("n", [skill("x", "u1"), skill("y", "u1")]);
  s.courses.off = course("off", [skill("q", "u1")], { on: false });
  const got = [];
  for (let i = 0; i < 7; i++) { const c = F.pickNext({ ...s, random: NEVER }); got.push(c.slug); F.finishSet(s, c, { right: 4, total: 4, at: NOW + i }); }
  assert.equal(new Set(got).size, 7);
  assert.notEqual(got[0] < "f", got[1] < "f");
  assert.ok(!got.includes("q"));
  assert.equal(F.pickNext({ ...s, random: NEVER }), null);
});

test("numbers and mistakes", () => {
  assert.deepEqual(["\u22125", "3/4", "1 1/2", "-1 1/2", "12%", "1,200", ".5", "x+1", ""].map(F.toNumber), [-5, 0.75, 1.5, -1.5, 0.12, 1200, 0.5, null, null]);
  const cases = { "-14|14": /sign/, "4/3|3/4": /reciprocal/, "0.12|12": /2 places/, "1.5|15": /1 place off/, "31|13": /swapped/, "13|14": /one/, "28|14": /factor of 2/, "0.333|0.3333": /rounding/ };
  for (const [k, re] of Object.entries(cases)) assert.match(F.diagnose(...k.split("|")), re, k);
  for (const k of ["22|14", "x|14", "14|14", "0|5"]) assert.equal(F.diagnose(...k.split("|")), null, k);
});

test("stats", () => {
  const c = (slug, right, at, reason = "new") => ({ slug, right, total: 4, at, reason });
  const s = F.stats([{ cards: [c("a", 4, 1), c("b", 1, 2)] }, { cards: [c("b", 4, 3), c("a", 3, 4, "review")] }, { cards: [] }]);
  assert.deepEqual(s, { stopAfterBad: { n: 1, of: 1 }, stopAfterGood: { n: 1, of: 3 }, recovered: { n: 1, of: 1 }, recall: { n: 3, of: 4 } });
});

// Course m has 5 skills, so a proficient one is 20% of it.
const plan = (now, target) => ({ courses: { M: { [require("../sheet.js").dayOf(NOW)]: { now, target } } } });

test("mastery is the page's levels, raised by the sets done since", () => {
  const c = course("m", [skill("a", "u1", 4), skill("b", "u1", 2), skill("c", "u1", 1), skill("d", "u2")]);
  assert.equal(F.mastery(c, {}), 25); // familiar adds nothing
  assert.equal(F.mastery(c, { b: done(NOW), c: done(NOW, 3), d: done(NOW, 1), a: done(NOW, 0) }), 50); // a and b
  assert.equal(F.mastery(c, { b: done(c.seenAt - 1) }), 25, "the page already counted that set");
});

test("the work left goes down with time worked, and learns the pace from the sets done", () => {
  const s = { ...setup(), log: [], plan: plan(null, 40) };
  s.session.current = { slug: "a", title: "a", course: "m", reason: "new", fromMs: 0 };
  const left = () => F.progress(s, "m", NOW).leftMs;
  const before = left();
  s.session.activeMs = 60e3;
  assert.equal(before - left(), 60e3);
  F.finishSet(s, s.session.current, { right: 4, total: 4, at: NOW, ms: 60e3 });
  assert.deepEqual([s.session.cards[0].gain, F.progress(s, "m", NOW).pct], [1, 20]);
  assert.ok(left() < before / 2, "half the skills, by a set faster than the guess");
});

test("the feed is done for today once every course with a target is there, unless told to go on", () => {
  const s = { ...setup(), log: [], plan: plan(null, 20) };
  assert.equal(F.doneToday(s, NOW), false);
  s.skills.a = done(NOW);
  assert.equal(F.doneToday(s, NOW), true);
  s.courses.n = course("n", [skill("x", "u1")]);
  assert.equal(F.doneToday(s, NOW), true, "n has no target");
  s.session.past = true;
  assert.equal(F.doneToday(s, NOW), false);
  assert.equal(F.doneToday({ ...setup(), log: [], plan: null }, NOW), false, "no sheet: it never stops by itself");
});

test("today's percentage goes from the mastery the day started at to today's target", () => {
  const skills = Array.from({ length: 100 }, (_, i) => skill(`s${i}`, "u1", i < 76 ? 3 : 0));
  const day = (from) => ({ at: new Date(NOW).setHours(0, 0, 0, 0), from });
  const today = (from, target) => F.day({ courses: { m: course("m", skills, { day: day(from) }) }, skills: {}, session: session(), log: [], plan: plan(null, target) }, NOW).today;
  assert.equal(today(75, 79), 25);
  assert.equal(today(76, 79), 0);
  assert.equal(today(77, 79), 0, "lost some since");
  assert.equal(today(75, 76), 100);
  assert.equal(today(80, 76), 100, "already past it yesterday");
  assert.equal(today(82, 80), 0, "past it yesterday, under it now");
  assert.equal(today(80, 80), 0);

  // Stale exercise title cached on the course still matches via course.id
  const stale = { id: "/science/ap-chemistry-beta", path: "/science/ap-chemistry-beta", title: "Calculating equilibrium concentrations (practice)", on: true, seenAt: 1, day: day(70), skills };
  const p = F.day({ courses: { [stale.id]: stale }, skills: {}, session: session(), log: [],
    plan: { courses: { Chemistry: { [require("../sheet.js").dayOf(NOW)]: { now: null, target: 78 } } } } }, NOW);
  assert.equal(p.parts[0].target, 78);
  assert.equal(p.today, 75);
});

test("each right answer moves today's percentage, and the end of the set settles it", () => {
  const skills = Array.from({ length: 100 }, (_, i) => skill(`s${i}`, "u1", i < 75 ? 3 : 0));
  const s = { courses: { m: course("m", skills) }, skills: {}, session: session(), log: [],
    plan: { courses: { M: { [require("../sheet.js").dayOf(NOW)]: { now: null, target: 77 } } } } };
  const today = () => F.day(s, NOW).today;
  const set = (slug, right, answered) => { s.session.current = { slug, title: slug, course: "m", reason: "new", fromMs: 0, set: { right, answered, total: 4 } }; return today(); };
  assert.deepEqual([set("s80", 0, 0), set("s80", 1, 1), set("s80", 1, 2), set("s80", 2, 3), set("s80", 2, 4), set("s80", 3, 4)], [0, 13, 13, 25, 0, 38]);
  F.finishSet(s, s.session.current, { right: 3, total: 4, at: NOW });
  assert.equal(today(), 0, "not proficient");
  set("s81", 4, 4);
  F.finishSet(s, s.session.current, { right: 4, total: 4, at: NOW });
  assert.equal(today(), 50);
  assert.equal(set("s3", 4, 4), 50, "a review of a proficient skill adds nothing");
  set("s82", 4, 4);
  assert.deepEqual([today(), F.progress(s, "m", NOW).met], [99, false], "not done before the set is");
});

const QUIZ = { path: "/math/c/u1/l/quiz/u1-quiz-1", title: "Unit: Quiz 1" };

test("a quiz is the session's first card; the feed then opens as it would have", () => {
  const s = { ...setup(), log: [] };
  s.skills = { c: done(NOW - DAY, 2) };
  F.startQuiz(s, QUIZ, NOW);
  const card = s.session.current;
  assert.deepEqual([card.slug, card.course, card.reason, F.canSwap(s.session)], ["u1-quiz-1", "/math/c", "quiz", false]);
  assert.equal(F.finishSet(s, card, { right: 1, total: 5, at: NOW }), "good", "no step back from a quiz");
  assert.deepEqual(Object.keys(s.skills), ["c"], "a quiz isn't a skill");
  assert.equal(F.pickNext({ ...s, random: WILD }).slug, "c", "what was left unfinished, no surprise");
});

test("a quiz started over a half-done skill: the skill counts as unfinished and comes back after", () => {
  const s = { ...setup(), log: [] };
  s.session.current = { ...F.pickNext({ ...s, random: NEVER }), before: 0, fromMs: 0, set: { right: 1, answered: 2, total: 4 } };
  F.startQuiz(s, QUIZ, NOW);
  assert.equal(s.skills.a.sets[0].partial, 2);
  F.finishSet(s, s.session.current, { right: 5, total: 5, at: NOW + 1 });
  const again = F.pickNext({ ...s, random: NEVER });
  assert.deepEqual([again.slug, again.set], ["a", undefined]);
});

test("stopped in a quiz: logged, but not kept as an unfinished skill", () => {
  const s = { ...setup(), log: [] };
  F.startQuiz(s, QUIZ, NOW);
  Object.assign(s.session.current, { before: 0, set: { right: 1, answered: 2, total: 5 } });
  F.endSession(s, NOW);
  assert.deepEqual([s.log[0].left.slug, s.skills], ["u1-quiz-1", {}]);
});
