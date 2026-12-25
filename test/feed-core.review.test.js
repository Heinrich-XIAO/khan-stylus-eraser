// Bugs found in the review of 2026-12-24.
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../feed-core.js");

const DAY = 864e5, NOW = 1.8e12, NEVER = () => 0.99;
const skill = (slug, unit, level = 0) => ({ slug, unit, level, title: slug, path: `/math/c/${unit}/l/e/${slug}` });
const course = (skills) => ({ m: { id: "m", title: "m", path: "/m", on: true, seenAt: 1, skills } });
const done = (at, right = 4, total = 4) => ({ sets: [{ at, right, total }] });

test("after 'something different' from a later unit, the course goes on where it was", () => {
  const s = { courses: course([skill("a", "u1"), skill("b", "u1"), skill("c", "u1"), skill("d", "u2"), skill("e", "u2")]), skills: { a: done(NOW - 1000) }, session: F.newSession(NOW) };
  s.session.cards.push({ slug: "a", course: "m" });
  assert.equal(F.pickNext({ ...s, now: NOW, random: NEVER }).slug, "b", "before the surprise, b is next");
  const wild = F.pickNext({ ...s, now: NOW, random: () => 0.2 });
  assert.deepEqual([wild.slug, wild.reason], ["d", "wildcard"]);
  F.finishSet(s, wild, { right: 4, total: 4, at: NOW });
  assert.equal(F.pickNext({ ...s, now: NOW, random: NEVER }).slug, "b", "one surprise must not skip the rest of the unit");
});

test("the easier skill is not one already done in this session", () => {
  const s = { courses: course([skill("a", "u1"), skill("b", "u1"), skill("c", "u1")]), skills: { a: done(NOW - DAY), b: done(NOW - DAY) }, session: F.newSession(NOW) };
  F.finishSet(s, { ...s.courses.m.skills[2], course: "m", reason: "new" }, { right: 1, total: 4, at: NOW });
  const easier = F.pickNext(s);
  assert.deepEqual([easier.slug, easier.reason], ["b", "easier"]);
  F.finishSet(s, easier, { right: 4, total: 4, at: NOW + 1 });
  F.finishSet(s, F.pickNext(s), { right: 1, total: 4, at: NOW + 2 }); // c again, missed again
  assert.notEqual(s.session.queue[0]?.slug, "b", "b was answered 4 of 4 a few minutes ago");
});

test("the easier skill is not one the learner swapped away", () => {
  const s = { courses: course([skill("a", "u1"), skill("b", "u1")]), skills: {}, session: F.newSession(NOW) };
  s.session.current = F.pickNext({ ...s, random: NEVER });
  assert.equal(s.session.current.slug, "a");
  F.swap(s.session);
  F.finishSet(s, F.pickNext({ ...s, random: NEVER }), { right: 0, total: 4, at: NOW });
  assert.notEqual(s.session.queue[0]?.slug, "a");
});

test("a skill the feed called done is not dealt again because the course page now says Familiar", () => {
  const seen = (level) => ({ id: "m", title: "m", path: "/m", skills: [skill("a", "u1", level), skill("b", "u1")] });
  const s = { courses: { m: F.mergeCourse(undefined, seen(0), NOW - DAY) }, skills: {}, session: F.newSession(NOW), log: [] };
  F.finishSet(s, F.pickNext({ ...s, random: NEVER }), { right: 6, total: 7, at: NOW }); // "You can do this one."
  assert.ok(F.isDone(s.courses.m.skills[0], s.skills));
  F.endSession(s, NOW);
  // Done opens the course page, which shows what that very set earned.
  s.courses.m = F.mergeCourse(s.courses.m, seen(2), NOW + 2000);
  assert.equal(F.pickNext({ ...s, session: F.newSession(NOW + DAY), random: NEVER }).slug, "b");
});

test("a surprise that went badly comes back without moving the place in the course", () => {
  const s = { courses: course([skill("a", "u1"), skill("b", "u1"), skill("d", "u2"), skill("e", "u2")]), skills: { a: done(NOW - 1000) }, session: F.newSession(NOW) };
  s.session.cards.push({ slug: "a", course: "m" });
  F.finishSet(s, F.pickNext({ ...s, now: NOW, random: () => 0.2 }), { right: 0, total: 4, at: NOW });
  const again = F.pickNext(s);
  assert.deepEqual([again.slug, again.reason], ["d", "return"]);
  F.finishSet(s, again, { right: 4, total: 4, at: NOW + 1 });
  assert.equal(F.pickNext({ ...s, now: NOW, random: NEVER }).slug, "b");
});
