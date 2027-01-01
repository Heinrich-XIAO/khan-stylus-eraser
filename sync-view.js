// Connects the learner's devices (sync.js): shows a code to scan, or on a phone
// scans it; then says what's connected.
const main = document.getElementById("main");
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null));
  return e;
}
const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s([AP])M\b/, (_, half) => ` ${half.toLowerCase()}.m.`);
const date = (t) => `${new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} at ${time(t)}`;
const lastSynced = (t) => `Last synced ${new Date(t).toDateString() === new Date().toDateString() ? `at ${time(t)}` : date(t)}`;
async function ask(type, rest) {
  const said = await chrome.runtime.sendMessage({ type, ...rest });
  if (said?.error && type !== "sync:status") throw new Error(said.error);
  return said;
}
const head = (title) => el("div", { className: "head" }, el("h1", { textContent: title }));
// Khan Academy's banner for errors, with Phosphor's warning-circle (MIT).
const banner = () => {
  const text = el("span"), box = el("div", { className: "problem", hidden: true, role: "alert", innerHTML: '<svg viewBox="0 0 256 256" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M128,20A108,108,0,1,0,236,128,108.12,108.12,0,0,0,128,20Zm0,192a84,84,0,1,1,84-84A84.09,84.09,0,0,1,128,212Zm-12-80V80a12,12,0,0,1,24,0v52a12,12,0,0,1-24,0Zm28,40a16,16,0,1,1-16-16A16,16,0,0,1,144,172Z"/></svg>' });
  box.append(text);
  return Object.assign(box, { say(message) { text.textContent = message ?? ""; box.hidden = !message; } });
};
const steps = (...list) => el("ol", {}, ...list.map((parts) => el("li", {}, ...parts)));
const bold = (textContent) => el("strong", { textContent });

let leave = () => {}; // ends what the view before was doing
function show(...parts) {
  leave();
  leave = () => {};
  main.replaceChildren(...parts);
}

// Until another device has scanned it.
async function showCode({ others: known }) {
  const more = known.length > 0, phone = more ? "the other phone" : "your phone";
  const box = el("div", { className: "code meta", textContent: "Loading…" }), problem = banner();
  show(head(more ? "Add another device" : "Sync with your phone"), el("div", { className: "connect" },
    el("div", {}, el("p", { textContent: `Your question history, problem feed and dictation recordings will be the same on ${more ? "all your devices" : "both"}.` }),
      steps([`Open the Khan Academy app on ${phone}.`], ["On the home page, press ", bold("History"), ", then ", bold("Sync with your computer"), "."], [`Point ${phone} at this code.`]),
      el("p", { className: "meta", textContent: "Don’t share the code: anyone who scans it can see your history." }), problem), box));
  let on = true;
  leave = () => { on = false; };
  while (on) {
    try {
      if (!box.firstElementChild) {
        const qr = qrcode(0, "M");
        qr.addData((await ask("sync:code")).code);
        qr.make();
        box.innerHTML = qr.createSvgTag({ scalable: true, margin: 4, alt: "Code to scan with your phone" });
      }
      problem.say();
      await ask("sync:run");
      const status = await ask("sync:status");
      if (on && status.others.length > known.length) return showDevices(status);
    } catch (e) {
      problem.say(e.message);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function scan() {
  const video = el("video", { className: "camera", muted: true, playsInline: true }), problem = banner();
  const again = el("button", { className: "primary", textContent: "Try again", hidden: true, onclick: scan });
  show(head("Sync with your computer"), el("p", { textContent: "Your question history, problem feed and dictation recordings will be the same on both." }),
    steps(["On your computer, click the extension’s button in the browser’s toolbar."], ["Press ", bold("Connect"), " to get a code."], ["Point your phone at it."]), video, problem, el("div", { className: "actions" }, again));
  let on = true, stream;
  const end = () => { on = false; stream?.getTracks().forEach((t) => t.stop()); };
  leave = end;
  const fail = (message) => { end(); video.hidden = true; problem.say(message); again.hidden = false; };
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } } }); }
  catch (e) { return fail(e.name === "NotAllowedError" ? "The camera is off for this app. Allow it in your phone’s settings, then try again." : "The camera isn’t working. Close other apps that use it, then try again."); }
  if (!on) return stream.getTracks().forEach((t) => t.stop());
  video.srcObject = stream;
  await video.play().catch(() => {});
  const canvas = el("canvas"), draw = canvas.getContext("2d", { willReadFrequently: true });
  while (on) {
    // The square in the middle, as it's shown.
    const side = Math.min(video.videoWidth, video.videoHeight), size = Math.min(side, 640);
    if (side) {
      canvas.width = canvas.height = size;
      draw.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, size, size);
      const found = jsQR(draw.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: "dontInvert" });
      if (found?.data) {
        video.pause();
        try { await ask("sync:join", { code: found.data }); } catch (e) { return fail(e.message); }
        return showDevices(await ask("sync:status"));
      }
    }
    await new Promise((r) => setTimeout(r, 120));
  }
}

function showDevices(status) {
  const list = el("div", { className: "box" }), said = el("p", { className: "meta", role: "status" });
  const fill = ({ others, at, error, left }) => {
    list.replaceChildren(...others.map((d) => el("div", { className: "row" }, el("div", { className: "grow" }, d.name, el("div", { className: "meta", textContent: `Connected ${date(d.at)}` })))));
    said.textContent = error ?? (left > 1 ? `Sending ${left} questions and recordings…` : at ? lastSynced(at) : "Syncing…");
  };
  const stop = el("button", { textContent: "Stop syncing", onclick: async () => {
    if (!confirm("Stop syncing on all your devices? What’s on each of them now stays there.")) return;
    stop.disabled = true;
    try { await ask("sync:stop"); start(); } catch (e) { alert(e.message); stop.disabled = false; }
  } });
  show(head("Sync"), list, said, el("div", { className: "actions" }, el("button", { textContent: "Add another device", onclick: async () => showCode(await ask("sync:status")) }), stop));
  said.style.marginTop = "12px";
  fill(status);
  const timer = setInterval(async () => {
    const now = await ask("sync:status").catch(() => null);
    if (now && !now.on) start(); else if (now) fill(now);
  }, 2000);
  leave = () => clearInterval(timer);
}

async function start() {
  const status = await ask("sync:status");
  if (status.others.length || (status.on && status.me.kind === "phone")) showDevices(status);
  else if (status.me.kind === "phone") scan();
  else showCode(status);
}
start();
