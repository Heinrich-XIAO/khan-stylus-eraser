// How long someone really worked, for every place that shows or uses it: the
// question history (viewer.js) and the problem feed (feed.js).
const THINK_MS = 30e3;

// times: when they did something (a pen move, a key, a click), in order, in ms.
// away: [from, to] spans that never count, such as a hidden tab.
// Up to 30 s between two of them is thinking. After longer than that nobody was
// working, and those first 30 s weren't thinking either: none of it counts.
function workedMs(times, away = []) {
  let worked = 0;
  for (let i = 1; i < times.length; i++) {
    const a = times[i - 1], b = times[i];
    const pause = away.reduce((ms, [from, to]) => ms - Math.max(0, Math.min(b, to) - Math.max(a, from)), b - a);
    if (pause <= THINK_MS) worked += pause;
  }
  return worked;
}

if (typeof module !== "undefined") module.exports = { workedMs };
