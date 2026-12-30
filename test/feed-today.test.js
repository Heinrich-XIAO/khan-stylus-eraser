// "N% of today done": only what was done today moves it.
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../feed-core.js"), S = require("../sheet.js");

const at = (day, hour) => new Date(2026, 11, day, hour).getTime();
const NOW = at(30, 10), ID = "/math/c";
const levels = (n, of = 130) => Array.from({ length: of }, (_, i) => ({ slug: `s${i}`, path: `${ID}/u/l/e/s${i}`, title: `s${i}`, unit: "u", level: i < n ? 3 : 0 }));
const page = (n, of) => ({ id: ID, path: ID, title: "Statistics", skills: levels(n, of) });
const known = (n, seenAt, of) => ({ ...page(n, of), on: true, seenAt });
const set = (when, right = 4) => ({ course: ID, sets: [{ at: when, right, total: 4 }] });
const PLAN = { courses: S.parse(",Statistics,Statistics Target\nDec 28,63%,71%\nDec 29,,73%\nDec 30,,75%\nDec 31,,77%") };
const setup = (course, skills = {}) => ({ courses: { [ID]: course }, skills, session: F.newSession(NOW), log: [], plan: PLAN });
const read = (s, n, now) => { s.courses[ID] = F.mergeCourse(s.courses[ID], page(n), now, s); };
const today = (s, now = NOW) => F.day(s, now).today;

test("nothing done today is 0%, though yesterday isn't in the sheet", () => {
  assert.equal(today(setup(known(86, at(29, 20)))), 0);
  assert.equal(today(setup(known(85, at(29, 15)), { s100: set(at(29, 20)) })), 0, "a set after the page was last read");
});

test("nor does the sheet's rounding count as work", () => {
  const s = setup(known(53, at(29, 20), 66)); // 80.3%, 80% in the sheet
  s.plan = { courses: S.parse(",Statistics,Statistics Target\nDec 29,80%,80%\nDec 30,,82%") };
  assert.equal(today(s), 0);
});

test("the first look at the course's page today is where the day starts, if nothing was done yet", () => {
  const s = setup(known(80, at(29, 15)));
  read(s, 86, at(30, 9)); // practised on a phone last night
  assert.equal(today(s), 0);
  read(s, 88, at(30, 11)); // up since: that was today
  assert.equal(today(s, at(30, 11)), 18);
});

test("today's sets count, before and after the page shows them, and not tomorrow", () => {
  const s = setup(known(86, at(29, 20)), { s100: set(at(30, 9)) });
  assert.equal(today(s), 9); // 1 of the 11 skills to 97, which is 75%
  read(s, 87, NOW);
  assert.equal(today(s), 9);
  assert.equal(today(s, at(31, 10)), 0);
});

test("a quiz done today counts once the page shows what it earned", () => {
  const s = setup(known(86, at(29, 20)));
  s.session.cards.push({ slug: "q", course: ID, reason: "quiz", at: at(30, 9), ms: 1, right: 5, total: 5 });
  read(s, 89, NOW);
  assert.equal(today(s), 27);
});

test("a page whose levels haven't loaded says nothing", () => {
  const s = setup(known(85, at(29, 15)), { s100: set(at(29, 20)) });
  read(s, 0, NOW - 1000);
  assert.equal(F.mastery(s.courses[ID], s.skills), 66, "last night's set still counts");
  read(s, 86, NOW);
  assert.equal(today(s), 0);
  const fresh = setup(undefined, { s100: set(at(30, 9)) }); // a course first met by an exercise in it
  read(fresh, 0, NOW - 1000);
  read(fresh, 86, NOW);
  assert.equal(today(fresh), 0);
});

test("right answers from yesterday in a set gone on with aren't today's", () => {
  const s = setup(known(86, at(29, 20)), { s100: { course: ID, sets: [{ at: at(29, 21), right: 2, total: 4, partial: 2 }] } });
  s.session.current = { slug: "s100", course: ID, reason: "unfinished", fromMs: 0, before: 2, set: { right: 2, answered: 2, total: 4 } };
  assert.equal(today(s), 0);
  s.session.current.set = { right: 3, answered: 3, total: 4 };
  assert.equal(today(s), 2);
});

test("the work left ends where the target counts as reached", () => {
  const s = setup(known(96, at(29, 20))); // 73.8%; one more is 74.6%, shown as 75%
  const one = F.progress(s, ID, NOW).leftMs;
  s.courses[ID] = known(95, at(29, 20));
  assert.equal(F.progress(s, ID, NOW).leftMs, 2 * one);
  s.courses[ID] = known(97, at(29, 20));
  assert.deepEqual([F.progress(s, ID, NOW).met, F.progress(s, ID, NOW).leftMs], [true, 0]);
});

test("time on a quiz isn't taken off the work left", () => {
  const s = setup(known(86, at(29, 20)));
  const left = () => F.progress(s, ID, NOW).leftMs, before = left();
  F.startQuiz(s, { path: `${ID}/u/quiz/q`, title: "Quiz 1" }, NOW);
  s.session.activeMs += 10 * 60e3;
  assert.equal(left(), before);
});

test("the day is every course's skills together, each a part as big as what it needs", () => {
  const names = ["Calculus", "Chemistry", "Statistics"], need = [1, 5, 3];
  const s = setup();
  s.courses = Object.fromEntries(names.map((title, i) => [title, { id: title, title, on: true, seenAt: at(29, 20), skills: levels(50 - need[i], 100).map((k) => ({ ...k, slug: title + k.slug })) }]));
  s.courses.other = { id: "other", title: "Biology", on: true, seenAt: 1, skills: levels(1, 9) }; // no target
  s.plan = { courses: S.parse(`,${names.flatMap((n) => [n, `${n} Target`])}\nDec 30,,50%,,50%,,50%`) };
  const parts = () => F.day(s, NOW).parts.map((p) => [p.name, p.done, p.need]);
  assert.deepEqual([F.day(s, NOW).today, parts()], [0, [["Calculus", 0, 1], ["Chemistry", 0, 5], ["Statistics", 0, 3]]]);
  s.skills = Object.fromEntries(["Calculuss60", "Chemistrys60", "Chemistrys61"].map((k) => [k, set(at(30, 9))]));
  assert.deepEqual([F.day(s, NOW).today, parts()], [33, [["Calculus", 1, 1], ["Chemistry", 2, 5], ["Statistics", 0, 3]]]);
  assert.equal(F.doneToday(s, NOW), false);
  s.plan = null;
  assert.equal(F.day(s, NOW), null);
});
