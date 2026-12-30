// How long someone really worked, for every place that shows or uses it: the
// question history (viewer.js) and the problem feed (feed.js).

// After a longer pause than this nobody was working, and the start of it wasn't
// thinking either: none of it counts. On an article or a video it's THINK_MS;
// on a question QUESTION_MS, or READ_MS before the first thing done, as the
// question has to be read.
const THINK_MS = 30e3, QUESTION_MS = 10e3, READ_MS = 20e3;

// times: when they did something (a pen move, a key, a click), in order, in ms.
// away: [from, to] spans that never count, such as a hidden tab.
const workedMs = (times, away = [], limit = THINK_MS) => pauses(times, away, () => limit).reduce((ms, p) => ms + (p.idle ? 0 : p.ms), 0);

// The pauses on one question, from when it showed. What the page itself does
// then, such as showing an open calculator, comes just after the start.
const questionPauses = (times, away = []) => pauses(times, away, (from) => from - times[0] < 500 ? READ_MS : QUESTION_MS);

// Each pause between two times: { from, to, ms: without the time away, idle }.
function pauses(times, away, limit) {
  return times.slice(1).map((to, i) => {
    const from = times[i];
    const ms = away.reduce((ms, [a, b]) => ms - Math.max(0, Math.min(to, b) - Math.max(from, a)), to - from);
    return { from, to, ms, idle: ms > limit(from) };
  });
}

if (typeof module !== "undefined") module.exports = { workedMs, questionPauses };
