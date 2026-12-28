// The pomodoro timer's steps, without the page or storage (pomodoro.js has the
// page, background.js the alarm).
//
//   timer  null (off), or { kind: "work" | "break", round, endsAt } while it
//          runs, or { kind, round, left } while it's paused. Times are in ms.
//          round: which work block of the four before a long break.
// A block that has run out waits for the next one to be started: it's over in
// the middle of a question, and a break may take longer.
const KaPomodoro = (() => {
  const MIN = 60e3, WORK_MS = 25 * MIN, BREAK_MS = 5 * MIN, LONG_BREAK_MS = 15 * MIN, ROUNDS = 4;
  const STALE_MS = 30 * MIN; // over for this long, they've left: it's off

  const work = (round, now) => ({ kind: "work", round, endsAt: now + WORK_MS });
  const breakMs = ({ round }) => (round === ROUNDS ? LONG_BREAK_MS : BREAK_MS);

  // { status: "off" | "running" | "paused" | "over", left }
  function view(timer, now) {
    if (!timer) return { status: "off", left: 0 };
    if (timer.endsAt === undefined) return { status: "paused", left: timer.left };
    const left = timer.endsAt - now;
    return left > 0 ? { status: "running", left } : left > -STALE_MS ? { status: "over", left: 0 } : { status: "off", left: 0 };
  }

  const start = (_, now) => work(1, now);
  const stop = () => null;
  const next = (timer, now) => timer.kind === "work" ? { kind: "break", round: timer.round, endsAt: now + breakMs(timer) } : work(timer.round % ROUNDS + 1, now);
  const pause = (timer, now) => ({ kind: timer.kind, round: timer.round, left: view(timer, now).left });
  const resume = ({ kind, round, left }, now) => ({ kind, round, endsAt: now + left });

  // 61 s is 1:01. Rounded up, so that it starts at 25:00 and 0:00 is the end.
  function clock(ms) {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  return { view, start, stop, next, pause, resume, breakMs, clock };
})();
if (typeof module !== "undefined") module.exports = KaPomodoro;
