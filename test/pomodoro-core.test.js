// node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../pomodoro-core.js");
const MIN = 60e3;

test("work and breaks take turns, with a long break after the fourth block", () => {
  let timer = P.start(null, 0), now = 0;
  const seen = [];
  for (let i = 0; i < 10; i++) {
    const { left } = P.view(timer, now);
    seen.push(`${timer.kind} ${left / MIN}`);
    now += left;
    assert.equal(P.view(timer, now).status, "over");
    timer = P.next(timer, now);
  }
  assert.deepEqual(seen, ["work 25", "break 5", "work 25", "break 5", "work 25", "break 5", "work 25", "break 15", "work 25", "break 5"]);
});
test("a pause of any length keeps the time left", () => {
  const paused = P.pause(P.start(null, 0), 10 * MIN);
  assert.deepEqual(P.view(paused, 900 * MIN), { status: "paused", left: 15 * MIN });
  assert.deepEqual(P.view(P.resume(paused, 900 * MIN), 901 * MIN), { status: "running", left: 14 * MIN });
});
test("a block that ran out waits half an hour, then the timer is off", () => {
  const timer = P.start(null, 0);
  assert.equal(P.view(timer, 54 * MIN).status, "over");
  assert.equal(P.view(timer, 55 * MIN).status, "off");
});
test("the clock starts at 25:00 and shows 0:00 only at the end", () => {
  assert.deepEqual([25 * MIN, 25 * MIN - 1, 61e3, 1, 0].map(P.clock), ["25:00", "25:00", "1:01", "0:01", "0:00"]);
});
