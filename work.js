// How long someone really worked, for every place that shows or uses it: the
// question history (viewer.js) and the problem feed (feed.js).
const THINK_MS = 30e3;

// times: when they did something (a pen move, a key, a click), in order, in ms.
// away: [from, to] spans that never count, such as a hidden tab.
// Up to 30 s between two of them is thinking. After longer than that nobody was
// working, and those first 30 s weren't thinking either: none of it counts.
const workedMs = (times, away = []) => pauses(times, away).reduce((ms, p) => ms + (p.idle ? 0 : p.ms), 0);

// The same on one question: a pause of over 10 s is idle, or of over 20 s
// before the first thing done, as the question has to be read.
const QUESTION_MS = 10e3, READ_MS = 20e3;
// What the page itself does as the question shows, such as an open calculator, comes just after the start.
const questionPauses = (times, away) => pauses(times, away, (from) => from - times[0] < 500 ? READ_MS : QUESTION_MS);

// Each pause between two times: { from, to, ms: without the time away, idle }.
function pauses(times, away = [], limit = () => THINK_MS) {
  return times.slice(1).map((to, i) => {
    const from = times[i];
    const ms = away.reduce((ms, [a, b]) => ms - Math.max(0, Math.min(to, b) - Math.max(from, a)), to - from);
    return { from, to, ms, idle: ms > limit(from) };
  });
}

if (typeof module !== "undefined") module.exports = { workedMs, questionPauses };
