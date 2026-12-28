// The pomodoro timer in the bottom left corner. Every tab shows the same one,
// kept in chrome.storage. When a block runs out, background.js has one tab ring.
// The problem feed (feed.js) offers the break between two sets.
const kaPomodoroPage = (() => {
  if (window !== window.top || !chrome.storage?.local) return null;
  const Core = KaPomodoro;
  let timer = null, open = false; // open: its buttons show

  const host = document.createElement("div");
  host.setAttribute("data-ka-pomodoro", "");
  const root = host.attachShadow({ mode: "open" });
  // Above the scratchpad's tools, which reach up to 150 px, and above the feed's
  // sheet while that's up (feed.js sets its height).
  root.innerHTML = `<style>
    :host { all: initial; position: fixed; left: 16px; bottom: max(160px, calc(var(--ka-feed-sheet, 0px) + 16px)); z-index: 2147483646; user-select: none; }
    div { display: flex; align-items: center; padding: 3px; border-radius: 20px; background: #21242c; color: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, .22); }
    div.break { background: #1f7a3d; }
    div.over { background: #8a5200; }
    button { font: 600 14px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; padding: 9px 12px; border: 0; border-radius: 17px; background: none; color: inherit; cursor: pointer; white-space: nowrap; }
    button:hover { background: rgba(255, 255, 255, .16); }
    button:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
  </style><div role="group" aria-label="Pomodoro timer"></div>`;
  const pill = root.querySelector("div");
  pill.addEventListener("mousedown", (e) => e.preventDefault()); // the answer field keeps the focus

  function act(step) {
    timer = step(timer, Date.now());
    open = false;
    chrome.storage.local.set({ pomodoro: timer });
    render();
  }

  // The pill's buttons, as [label, run]. The first one also tells the time.
  function buttons({ status, left }) {
    if (status === "off") return [["Pomodoro", () => act(Core.start)]];
    const stop = ["Stop", () => act(Core.stop)], isWork = timer.kind === "work";
    if (status === "over") return [isWork ? [`Take a ${Core.breakMs(timer) / 60e3} min break`, () => act(Core.next)] : ["Break's over: back to work", () => act(Core.next)], stop];
    if (status === "paused") return [[`Resume ${Core.clock(left)}`, () => act(Core.resume)], stop];
    const time = [`${isWork ? "Work" : "Break"} ${Core.clock(left)}`, () => { open = !open; render(); }];
    if (!open) return [time];
    return [time, isWork ? ["Pause", () => act(Core.pause)] : ["Skip", () => act(Core.next)], stop];
  }

  let shown = [];
  function render() {
    if (kaLifetime.aborted) return;
    const view = Core.view(timer, Date.now());
    // Off, it's only offered where there's something to work on.
    if (view.status === "off" && ![...document.querySelectorAll(".perseus-renderer")].some((el) => el.getClientRects().length)) return host.remove();
    shown = buttons(view);
    pill.className = view.status === "off" ? "" : `${timer.kind} ${view.status}`;
    // The same elements each second, or a press across a tick would be lost.
    while (pill.children.length > shown.length) pill.lastChild.remove();
    shown.forEach(([label], i) => {
      const button = pill.children[i] ?? pill.appendChild(Object.assign(document.createElement("button"), { type: "button" }));
      if (button.textContent !== label) button.textContent = label;
    });
    if (!host.isConnected) document.documentElement.append(host);
  }
  pill.addEventListener("click", (e) => shown[[...pill.children].indexOf(e.target)]?.[1]());

  // Two notes, up to work and down to a break. false if the browser doesn't let
  // this tab make a sound, as before the first press on its page.
  async function ring(kind) {
    const ctx = new AudioContext();
    await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
    if (ctx.state !== "running") { ctx.close(); return false; }
    const notes = kind === "work" ? [784, 523] : [523, 784];
    notes.forEach((hz, i) => {
      const at = ctx.currentTime + i * 0.35, tone = ctx.createOscillator(), volume = ctx.createGain();
      tone.frequency.value = hz;
      volume.gain.setValueAtTime(0.25, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 1);
      tone.connect(volume).connect(ctx.destination);
      tone.start(at);
      tone.stop(at + 1);
    });
    setTimeout(() => ctx.close(), 2000);
    return true;
  }
  chrome.runtime.onMessage.addListener((msg, _, reply) => {
    if (msg?.type !== "pomodoro:ring" || kaLifetime.aborted) return;
    render();
    ring(msg.kind).then(reply, () => reply(false));
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.pomodoro) return;
    timer = changes.pomodoro.newValue ?? null;
    render();
  });
  const ticking = setInterval(render, 1000);
  kaLifetime.addEventListener("abort", () => { clearInterval(ticking); host.remove(); });
  chrome.storage.local.get("pomodoro").then(({ pomodoro = null }) => { timer = pomodoro; render(); });

  return {
    // How many minutes of break are due, or 0.
    breakDue: () => timer?.kind === "work" && Core.view(timer, Date.now()).status === "over" ? Core.breakMs(timer) / 60e3 : 0,
    takeBreak: () => act(Core.next),
  };
})();
