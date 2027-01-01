// Dictation, from MathTex (github.com/Heinrich-XIAO/mathtex): turn the
// microphone on with the button at the bottom of the question or the tablet's
// third express key, and say math. Each pause ends a take and begins the next, until
// it's turned off. Or hold Space for one take. It lands in the answer field if
// you were in it, or else as a typeset line on the scratchpad. MathTex's server
// turns the sound into LaTeX (background.js).
//
// A line on the scratchpad is one path, like a stroke, with its LaTeX in
// data-ka-latex: Undo, the eraser, the lasso and the history treat it as a
// stroke, and the lines there now are what "scratch that" and "make it cubed" edit.
// A finger held on a line talks about that one only.
(() => {
  if (window !== window.top || !chrome.runtime?.sendMessage) return;
  const HOLD_MS = 200;           // shorter is a tap: an ordinary space
  const MAX_TAKE_MS = 120e3;     // what the server takes in one request
  const KEEP_WARM_MS = 20e3;     // the microphone stays open this long for the next take
  // When the speaker pauses, what was said so far is transcribed already.
  const PAUSE_MS = 300, QUIET_RMS = 0.005, VOICE_RMS = 0.01, MAX_EARLY_MS = 30e3;
  // While the microphone stays on: the pause that ends a take, the sound kept
  // from before its first word, how often a silent recording begins anew, and
  // how long it stays on with no question showing, as between two exercises.
  const END_MS = 1200, LEAD_MS = 700, SILENT_MS = 20e3, AWAY_MS = 30e3;
  const EM_PX = 24, MIN_FIT = 0.5;
  const LATEX = "data-ka-latex";
  const MODAL = '[aria-modal="true"]:not(.ta-display-hide)'; // the cookie banner stays in the page, hidden, once it's answered

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const visible = (el) => !!el?.getClientRects().length;
  const q = (sel) => document.querySelector(sel);
  const pad = () => q('[data-testid="drawing-area"]');
  const shapes = () => pad()?.querySelector("#drawing-area-shapes-group");
  const question = () => [...document.querySelectorAll(".perseus-renderer")].find(visible);
  // Which question this is: a take that ends on another one isn't written there.
  const questionId = () => `${location.pathname} ${q('[data-testid^="exercise-progress-"][data-testid$="-current"]')?.dataset.testid.match(/\d+/)}`;

  // ---- the button in the footer, which also tells what's going on ----
  const host = document.createElement("div");
  host.setAttribute("data-ka-dictate", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${KaUI.css}
    :host { display: inline-block; position: relative; z-index: 1070; flex: none; width: 40px; height: 40px; user-select: none; }
    :host([floating]) { position: fixed; right: 16px; bottom: 82px; }
    :host([phone]) { width: 50px; height: 50px; bottom: calc(90px + var(--keypad, 0px)); }
    :host([phone]) .icon-button { width: 50px; height: 50px; border: 1px solid #dbdcdd; box-shadow: 0 4px 8px rgba(33, 36, 44, .16); }
    :host([phone]) .icon-button:not(:active, .on) { background: #fff; }
    :host([phone]) .icon-button:is(:active, .on) { border-color: #1865f2; box-shadow: inset 0 0 0 1px #1865f2, 0 4px 8px rgba(33, 36, 44, .16); }
    [part] { touch-action: none; }
    .tip { display: flex; align-items: center; gap: 8px; max-width: min(480px, calc(100vw - 32px)); transform: translateX(calc(-50% + var(--shift, 0px))); cursor: default; }
    .tip::after { left: calc(50% - var(--shift, 0px)); }
    .idle .tip { opacity: 0; pointer-events: none; }
    .idle:hover .tip, .idle:focus-visible .tip { opacity: 1; transition: opacity 0s .1s; }
    i { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #909296; }
    .idle i, .note:not(.on) i { display: none; }
    :is(.recording, .note) i { background: #d92916; animation: beat 1s infinite alternate; }
    .working i { background: #1865f2; animation: beat .5s infinite alternate; }
    .unsure i { background: #ffb100; }
    @keyframes beat { to { opacity: .3; } }
    @media (prefers-reduced-motion: reduce) { i { animation: none !important; } }
    .tip button { height: 20px; margin-left: 8px; padding: 0; }
  </style><div part="talk" class="icon-button" role="button" aria-label="Talk" aria-pressed="false">${KaUI.icon("mic")}<div class="tip popover"><i></i><span role="status"></span><button class="small tertiary" type="button">Retry</button></div></div>`;
  const talk = root.querySelector("div");
  const retryButton = root.querySelector("button");
  let hideTimer = 0, retry = null, mode = "idle";
  // The take under way: { id, ended, into, line, asked, live, sound }. line: the
  // one it's about, if one was held. live: a pause ends it. sound: what record()
  // returned, once the microphone is open.
  let take = null;
  let live = null; // { watch }, a timer, while the microphone stays on
  // A phone's footer has no room for it: there it's above, in the thumb's reach.
  const phone = matchMedia("(max-width: 599px)");
  phone.addEventListener("change", () => look(), { signal: kaLifetime });
  // There it would cover the buttons of the popover for a wrong answer, a dialog's, or the Z-table.
  const pageStyle = document.createElement("style");
  pageStyle.textContent = `@media (max-width: 599px) { html:has([data-testid="popover-close-btn"], ${MODAL}, [data-ka-ztable-window]) [data-ka-dictate] { display: none !important; } }`;
  (document.head || document.documentElement).append(pageStyle);
  function keypadHeight() {
    let el = [...document.querySelectorAll('[data-testid="NUM_0"]')].find(visible);
    while (el && getComputedStyle(el).position !== "absolute") el = el.parentElement;
    return el?.offsetHeight ?? 0;
  }
  // In the footer beside Skip and Check; over the page while it has no such row.
  function place() {
    host.toggleAttribute("phone", phone.matches);
    if (phone.matches) host.style.setProperty("--keypad", `${keypadHeight()}px`);
    const slot = phone.matches ? null : KaUI.footerSlot();
    if (host.isConnected && (slot ? slot.parentElement === host.parentElement : !phone.matches && !host.hasAttribute("floating") && host.getClientRects().length)) return;
    host.toggleAttribute("floating", !slot);
    if (slot) slot.before(host); else if (host.parentElement !== document.documentElement) document.documentElement.append(host);
  }
  function show(kind, text, again = null) {
    clearTimeout(hideTimer);
    talk.className = `icon-button ${kind}${kind === "recording" || live ? " on" : ""}`;
    talk.setAttribute("aria-pressed", !!live);
    mode = kind;
    if (!take?.line && kind !== "recording" && kind !== "working") mark(null);
    root.querySelector("span").textContent = text;
    retry = again;
    retryButton.hidden = !again;
    place();
    // Centered on the button, as far as the page's edges allow.
    const tip = root.querySelector(".tip");
    tip.style.removeProperty("--shift");
    const { left, right } = tip.getBoundingClientRect();
    tip.style.setProperty("--shift", `${left < 16 ? 16 - left : Math.min(0, innerWidth - 16 - right)}px`);
    if (kind === "note" || kind === "unsure") hideTimer = setTimeout(rest, again ? 10e3 : 5e3);
  }
  // Nothing under way: the button, while a question shows.
  function idle() {
    show("idle", "Talk");
    if (!question()) host.remove();
  }
  const rest = () => (take?.sound ? show("recording", "Listening…") : idle());
  let queued = false;
  function look() {
    queued = false;
    if (kaLifetime.aborted) return;
    if (!host.isConnected || mode === "idle") rest(); else place();
  }
  // The line that a take is about, from the hold until it's written.
  let marked = null; // { ui, observer }
  function mark(line) {
    marked?.observer.disconnect();
    marked?.ui.remove();
    marked = null;
    if (!line) return;
    const PAD = 8, group = shapes(), ui = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    const set = (attrs) => { for (const k in attrs) ui.setAttribute(k, attrs[k]); };
    set({ "data-ka-held": "", rx: 4, fill: "#1865f2", "fill-opacity": 0.08, stroke: "#1865f2", "stroke-width": 2, "pointer-events": "none" });
    const layout = () => {
      if (!line.isConnected) return mark(null);
      const { x, y, width, height } = line.getBBox();
      set({ x: x - PAD, y: y - PAD, width: width + 2 * PAD, height: height + 2 * PAD, transform: group.getAttribute("transform") ?? "" });
    };
    // Khan Academy empties the drawing for the next question, and moves it when the exercise's box changes size.
    const observer = new MutationObserver(layout);
    observer.observe(group, { childList: true, attributes: true, attributeFilter: ["transform"] });
    marked = { ui, observer };
    layout();
    group.after(ui);
  }

  kaObserve(() => { if (!queued) { queued = true; setTimeout(look, 100); } });
  look();
  retryButton.addEventListener("click", () => retry?.());

  // ---- the microphone ----
  let stream = null, coolTimer = 0;
  const micOpen = () => !!stream?.getAudioTracks().some((t) => t.readyState === "live");
  function closeMic() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  async function openMic() {
    clearTimeout(coolTimer);
    if (!micOpen()) stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    return stream;
  }
  const coolMic = () => { clearTimeout(coolTimer); coolTimer = setTimeout(closeMic, KEEP_WARM_MS); };

  // Records from an open microphone until stop(). early: { text }, the transcript
  // begun at the last pause (a Promise), if nothing was said since. With live,
  // { begun, ended } are called at the first word and at the pause after the last.
  function record(from, live = null) {
    const ctx = new AudioContext(), ear = ctx.createAnalyser(), heard = new Float32Array(ear.fftSize);
    let recorder, chunks, began, voicedAt = 0, unsent = false, loudAt = 0, early = null, floor = Infinity;
    ctx.createMediaStreamSource(from).connect(ear);
    function begin() {
      const mine = chunks = [];
      recorder = new MediaRecorder(from);
      recorder.ondataavailable = (e) => mine.push(e.data);
      recorder.start();
      began = Date.now();
    }
    begin();
    const next = (type, act) => new Promise((r) => { recorder.addEventListener(type, r, { once: true }); act(); });
    const samples = async () => {
      const sound = await ctx.decodeAudioData(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
      const silence = live && voicedAt ? Math.max(0, voicedAt - began - LEAD_MS) / 1000 : 0;
      return { data: sound.getChannelData(0).subarray(Math.floor(silence * sound.sampleRate)), rate: sound.sampleRate };
    };
    const wav = ({ data, rate }) => KaDictate.encodeWav(data, rate).toBase64();
    async function transcribe() {
      await next("dataavailable", () => recorder.requestData());
      const all = await samples();
      return KaDictate.hasVoice(all.data) ? chrome.runtime.sendMessage({ type: "dictate:transcribe", audio: wav(all) }) : null;
    }
    const listener = setInterval(() => {
      ear.getFloatTimeDomainData(heard);
      const rms = Math.sqrt(heard.reduce((sum, x) => sum + x * x, 0) / heard.length), now = Date.now();
      // Nobody lets go of a key to end a live take, so a room's hum mustn't pass for talking.
      if (live) floor = Math.min(rms, Math.max(floor === Infinity ? rms : floor, 1e-4) * 1.01);
      const over = (least, times, most) => rms > (live ? Math.min(most, Math.max(least, times * floor)) : least);
      if (!voicedAt && over(VOICE_RMS, 3, 0.03)) { voicedAt = now; live?.begun(); }
      if (over(QUIET_RMS, 2, 0.02)) { loudAt = now; unsent = true; }
      if (!voicedAt) {
        if (live && now - began > SILENT_MS) { recorder.stop(); begin(); }
        return;
      }
      if (live && (now - loudAt >= END_MS || now - voicedAt > MAX_TAKE_MS - LEAD_MS)) { clearInterval(listener); return live.ended(); }
      if (!unsent || now - loudAt < PAUSE_MS || now - (live ? voicedAt : began) > MAX_EARLY_MS) return;
      unsent = false;
      early = transcribe().catch(() => null);
    }, 40);
    return {
      // { audio, early }, or null for a take without a voice in it.
      async stop() {
        clearInterval(listener);
        await next("stop", () => recorder.stop());
        try {
          const all = await samples();
          return KaDictate.hasVoice(all.data) ? { audio: wav(all), early: unsent ? null : early } : null;
        } finally { ctx.close(); }
      },
      drop() { clearInterval(listener); recorder.stop(); ctx.close(); },
    };
  }

  async function start(line = null) {
    const where = () => ({ into: line ? null : destination(), asked: questionId() });
    const mine = take = { id: `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}-${crypto.randomUUID().slice(0, 4)}`, ended: false, line, live: !!live && !line, sound: null, timer: 0, ...where() };
    chrome.runtime.sendMessage({ type: "dictate:typesetter" }).catch(() => {}); // ready by the time it's needed
    try {
      const from = await openMic();
      if (mine.ended) return coolMic();
      if (mine.live) mine.sound = record(from, { begun: () => Object.assign(mine, where()), ended: () => goOn(mine) });
      else {
        mine.sound = record(from);
        mine.timer = setTimeout(stop, MAX_TAKE_MS);
      }
      // What was heard last stays up until its time is over.
      if (!mine.live || mode === "idle") show("recording", "Listening…");
    } catch (e) {
      if (take !== mine) return;
      take = null;
      stayOn(false);
      show("note", e.name === "NotAllowedError" ? "The microphone is blocked for Khan Academy. Allow it in the browser’s site settings." : "Couldn’t open the microphone.");
    }
  }

  function end() {
    const mine = take;
    take = null;
    if (!mine) return null;
    mine.ended = true;
    clearTimeout(mine.timer);
    if (mine.sound) coolMic();
    return mine;
  }
  function cancel() {
    const mine = end(), was = live;
    stayOn(false);
    if (!mine) return;
    mine.sound?.drop();
    if (was) { closeMic(); idle(); } else show("note", "Cancelled. Nothing changed.");
  }
  const stop = () => finish(end());
  async function finish(mine) {
    if (!mine) return;
    if (!mine.sound) return mine.live ? rest() : show("note", "The microphone had only just opened. Say it again.");
    if (mine.live && !question()) { mine.sound.drop(); return rest(); }
    if (!mine.live) show("working", "Writing…");
    try {
      const said = await mine.sound.stop();
      if (!said) { if (!mine.live) show("note", "Didn’t hear anything. Nothing changed."); else if (!live) rest(); return; }
      if (mine.live) show("working", "Writing…");
      send(mine, said);
    } catch (e) {
      console.warn("[ka-dictate]", e);
      show("note", "Couldn’t read the recording. Nothing changed.");
    }
  }

  // ---- the microphone stays on ----
  function stayOn(on) {
    clearInterval(live?.watch);
    let seen = Date.now();
    live = on ? { watch: setInterval(() => { if (question()) seen = Date.now(); else if (Date.now() - seen > AWAY_MS) turnOff(); }, 1000) } : null;
  }
  function turnOff() {
    stayOn(false);
    stop();
    closeMic();
  }
  // The pause after a take: the next one listens before this one is written.
  async function goOn(mine) {
    if (take !== mine) return;
    end();
    await start();
    finish(mine);
  }
  function toggle() {
    if (live) turnOff();
    else if (take) stop();
    else if (question()) { stayOn(true); start(); }
  }
  // Not while the page is out of sight.
  document.addEventListener("visibilitychange", () => { if (document.hidden && live) turnOff(); }, { signal: kaLifetime });

  // ---- from sound to page ----
  // One at a time: a take's line numbers are of the page after the one before it.
  let queue = Promise.resolve();
  const send = (mine, sound) => { queue = queue.then(() => write(mine, sound)); };

  const nothing = (text) => Object.assign(new Error(text), { said: true });
  async function write(mine, { audio, early }) {
    const { into, line, asked } = mine;
    const still = () => { if (kaLifetime.aborted || questionId() !== asked) throw nothing("The question changed, so nothing was written."); };
    try {
      const before = await early;
      still();
      const lines = into ? [] : linesNow();
      const target = line ? lines.findIndex((l) => l.el === line) + 1 : 0;
      if (line && !target) throw nothing("That line changed while you were talking, so nothing was written.");
      const said = await chrome.runtime.sendMessage({ type: "dictate", id: mine.id, into: into ? "field" : "scratchpad", audio, early: before?.text ? before : null, lines: lines.map((l) => l.latex), target, context: question()?.innerText.slice(0, 4000) ?? "" });
      if (said.error === "no words" && mine.live) return rest(); // a cough
      if (said.error) throw said.error === "no words" ? nothing("Didn’t catch any words. Nothing changed.") : new Error(said.error);
      still();
      const plan = KaDictate.plan(said.ops, lines, (l) => l.el.isConnected);
      const changes = plan.remove.length + plan.replace.size + plan.add.length;
      if (!changes) throw nothing(`Heard “${said.transcript}”. Nothing to change.`);
      if (into) fill(into, plan.add);
      else await draw(plan, still);
      const unsure = said.ops.find((o) => o.uncertain);
      show(unsure ? "unsure" : "note", `Heard “${said.transcript}”${unsure ? `. Not sure${unsure.note ? `: ${unsure.note}` : ""}` : ""}`);
    } catch (e) {
      if (kaLifetime.aborted) return;
      if (e.said) return show("note", e.message);
      console.warn("[ka-dictate]", e);
      show("note", "Couldn’t write that. Nothing changed.", () => { show("working", "Writing…"); send(mine, { audio }); });
    }
    if (take?.sound && !live) rest();
  }

  // ---- the answer field ----
  const PHONE_FIELD = ".keypad-input"; // with Khan Academy's own keypad; the focus is on it, not inside
  const FIELD = `${PHONE_FIELD}, .mq-editable-field, input:not([type="radio"], [type="checkbox"])`;
  const fieldOf = (el) => (el?.closest?.(".perseus-renderer") ? el.closest(FIELD) : null);
  // The pen draws without taking the focus from the field: the last press counts too.
  let pressedPad = false;
  window.addEventListener("pointerdown", (e) => { if (e.isTrusted && !e.composedPath().includes(host)) pressedPad = !!pad()?.contains(e.target); }, { capture: true, signal: kaLifetime });
  window.addEventListener("focusin", (e) => { if (e.target.matches?.(PHONE_FIELD)) pressedPad = false; }, { capture: true, signal: kaLifetime }); // tapped through the scratchpad (content.js)
  const destination = () => (pressedPad && visible(pad()) ? null : fieldOf(document.activeElement));

  function fill(field, add) {
    if (!field.isConnected) throw nothing("The answer field is gone, so nothing was written.");
    if (add.length > 1) throw nothing("That’s several lines, and an answer field takes one. Nothing changed.");
    if (field.matches("input")) {
      const text = KaDictate.toPlain(add[0]);
      if (text === null) throw nothing("This answer box can’t hold that. Nothing changed.");
      field.focus();
      document.execCommand("insertText", false, text);
      return;
    }
    const latex = add[0].replace(/\\[,;:!]/g, " ");
    if (field.matches(PHONE_FIELD)) {
      if (field.dispatchEvent(new CustomEvent("ka-stylus-eraser:write", { bubbles: true, cancelable: true, detail: latex }))) throw nothing("This answer box can’t hold that. Nothing changed.");
      return;
    }
    // A math field reads pasted LaTeX, a moment after the paste event.
    const textarea = field.querySelector("textarea");
    textarea.focus();
    textarea.value = latex;
    textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
  }

  // ---- the scratchpad ----
  const linesNow = () => (visible(pad()) ? [...shapes().querySelectorAll(`[${LATEX}]`)].map((el) => ({ el, latex: el.getAttribute(LATEX) })) : []);

  // The math as one path, and the box of its ink.
  function typeset(latex, room) {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:0;top:0;visibility:hidden";
    const svg = MathJax.tex2svg(latex, { display: true }).querySelector("svg");
    if (svg.querySelector("text, [data-mjx-error], [data-mml-node='merror']")) throw nothing(`Can’t typeset ${latex}`);
    const { width: w, height: h } = svg.viewBox.baseVal, scale = (EM_PX / 1000) * Math.max(MIN_FIT, Math.min(1, room / (w * EM_PX / 1000)));
    svg.style.cssText = "";
    svg.setAttribute("width", w * scale);
    svg.setAttribute("height", h * scale);
    box.append(svg);
    document.documentElement.append(box);
    try {
      const d = [...svg.querySelectorAll("path, rect")].map((el) => {
        const [x, y, width, height] = ["x", "y", "width", "height"].map((k) => +el.getAttribute(k));
        const shape = el.localName === "path" ? el.getAttribute("d") : `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
        return shape && KaDictate.outline(shape, el.getCTM());
      }).filter(Boolean).join(" ");
      const all = document.createElementNS("http://www.w3.org/2000/svg", "path");
      all.setAttribute("d", d);
      svg.replaceChildren(all);
      return { d, ink: all.getBBox() };
    } finally { box.remove(); }
  }

  async function openPad() {
    if (visible(pad())) return;
    q('[data-testid="toggle-drawing-area"]')?.click();
    for (let i = 0; i < 60 && !visible(pad()); i++) await frames();
    if (!visible(pad())) throw nothing("The scratchpad didn’t open, so nothing was written.");
    await frames();
  }

  // Khan Academy keeps the drawing for Undo at a press of the pen, so its pen
  // has to be the tool for a moment.
  async function keepForUndo() {
    const tool = kaPad.state()?.tool;
    if (tool) {
      const pick = (tool) => { kaPad.setTool(tool, { unseen: true }); return frames(); };
      if (tool !== "pen") await pick("pen");
      kaPressPen(shapes());
      if (tool !== "pen") await pick(tool);
      return;
    }
    const tools = [...pad().querySelectorAll('[role="radio"]')];
    if (!tools.length) tools.push(...document.querySelectorAll('[role="toolbar"] [role="radio"]'));
    const now = tools.find((t) => t.getAttribute("aria-checked") === "true"), other = now && now !== tools[0] ? now : null;
    const pick = (tool) => { const click = new MouseEvent("click", { bubbles: true, cancelable: true }); kaUnseen.add(click); tool.dispatchEvent(click); return frames(); };
    if (other) await pick(tools[0]);
    kaPressPen(shapes());
    if (other) await pick(other);
  }

  let penDown = false;
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) window.addEventListener(t, (e) => { if (e.isTrusted) penDown = t === "pointerdown"; }, { capture: true, signal: kaLifetime });

  // Free room for a line, in the drawing's own coordinates.
  function roomNow(except) {
    const group = shapes(), toLocal = group.getScreenCTM().inverse();
    const local = ({ left, top, right, bottom }) => {
      const a = new DOMPoint(left, top).matrixTransform(toLocal), b = new DOMPoint(right, bottom).matrixTransform(toLocal);
      return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
    };
    const svg = group.ownerSVGElement.getBoundingClientRect(), text = question().getBoundingClientRect();
    const parts = [...question().querySelectorAll("p, li, table, img, svg, input, .mq-editable-field, .perseus-widget-container")];
    const taken = [...(parts.length ? parts : [question()]), ...document.querySelectorAll('[role="toolbar"], [role="radiogroup"], [data-ka-dictate]')].filter(visible).map((el) => local(el.getBoundingClientRect()));
    const drawn = [...group.children].filter((el) => !except.includes(el)).map((el) => el.getBBox());
    return {
      below: { x: local(text).x, y: local(text).y + local(text).height + 14 },
      area: local({ left: Math.max(svg.left, 0) + 8, top: Math.max(svg.top, 0) + 8, right: Math.min(svg.right, innerWidth) - 8, bottom: Math.min(svg.bottom, innerHeight) - 8 }),
      taken: [...taken, ...drawn],
    };
  }

  async function draw({ remove, replace, add }, still) {
    const typesetter = await chrome.runtime.sendMessage({ type: "dictate:typesetter" });
    if (typesetter?.error || !globalThis.MathJax) throw new Error(typesetter?.error ?? "MathJax didn't load");
    await MathJax.startup.promise;
    await openPad();
    while (penDown) await wait(50); // not into the middle of a stroke
    still();
    // All of it is typeset before anything changes, so a line that can't be leaves the rest alone.
    const width = roomNow([]).area.width;
    const news = [...replace].map(([line, latex]) => ({ line, latex, ...typeset(latex, width) })).concat(add.map((latex) => ({ latex, ...typeset(latex, width) })));
    await keepForUndo();
    still();
    const color = kaPad.state()?.color || [...document.querySelectorAll('input[type="color"]')].find((el) => el.closest('[role="toolbar"]') || pad().contains(el))?.value || "#21242c";
    remove.forEach((l) => l.el.remove());
    for (const { line, latex, d, ink } of news) {
      const above = line?.el.getBBox() ?? linesNow().at(-1)?.el.getBBox();
      const { area, taken, below } = roomNow(line ? [line.el] : []);
      const at = KaDictate.freeSpot(ink, area, taken, above ? { x: above.x, y: line ? above.y : above.y + above.height + 14 } : below);
      const el = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const set = { d: KaDictate.outline(d, { a: 1, b: 0, c: 0, d: 1, e: at.x - ink.x, f: at.y - ink.y }), fill: color, stroke: "none", [LATEX]: latex };
      for (const k in set) el.setAttribute(k, set[k]);
      if (line) line.el.replaceWith(el); else shapes().append(el);
    }
  }

  // ---- the button: it turns the microphone on and off ----
  talk.addEventListener("mousedown", (e) => e.preventDefault()); // the answer field keeps the focus
  // And its keypad stays: Khan Academy closes it at a touch outside, and
  // Android takes the focus away at a long one.
  window.addEventListener("touchstart", (e) => {
    const path = e.composedPath();
    if (!path.includes(talk)) return;
    e.stopImmediatePropagation();
    if (!path.includes(retryButton)) e.preventDefault();
  }, { capture: true, passive: false, signal: kaLifetime });
  talk.addEventListener("contextmenu", (e) => e.preventDefault()); // a phone's, for holding
  talk.addEventListener("pointerdown", (e) => {
    if (e.button === 0 && e.target !== retryButton && !space) toggle();
  });

  // ---- a line on the scratchpad: hold it with a finger ----
  // content.js tells a hold from a tap and from the start of a stroke.
  const NEAR_PX = 10;
  kaLines.at = ({ target, clientX: x, clientY: y }) => {
    if ((take && !live) || space || !(target instanceof Element) || !shapes()?.ownerSVGElement.contains(target) || target.closest("foreignObject, [data-ka-lasso]")) return;
    if ((kaPad.state()?.tool ?? "pen") !== "pen") return;
    const away = ({ el }) => { const b = el.getBoundingClientRect(); return Math.max(b.left - x, x - b.right, b.top - y, y - b.bottom); };
    return linesNow().map((l) => ({ el: l.el, px: away(l) })).filter((l) => l.px <= NEAR_PX).sort((a, b) => a.px - b.px)[0]?.el;
  };
  kaLines.hold = (line) => {
    if (take && !live) return false;
    stop(); // what was being said while the microphone stays on
    pressedPad = true;
    start(line);
    mark(line);
    return true;
  };
  kaLines.release = () => { stop(); if (live) start(); };

  // ---- Space and the express key ----
  // Space keeps its own job in notes and other text, on a button reached with
  // the keyboard, in menus and dialogs, and outside the exercise.
  const OWN_SPACE = 'textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="dialog"], [data-testid="desmos-calculator"]';
  function takesSpace(el) {
    if (!question() || q(MODAL)) return false;
    if (!el || el === document.body || el === document.documentElement || fieldOf(el)) return true;
    // Opening the scratchpad puts the focus on its pen.
    if (el.closest('[role="toolbar"]')?.querySelector('[role="radio"]')) return true;
    return !!el.closest("#content-library-content-panel") && !el.closest(OWN_SPACE) && !(el.matches(":focus-visible") && !pad()?.contains(el)) && !el.matches("input");
  }
  let space = null; // { timer, field } while Space is down
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  function onDown(e) {
    if (!e.isTrusted) return;
    if (e.key === "Escape" && take) { swallow(e); return cancel(); }
    if (e.code !== "Space") return;
    if (space) return swallow(e);
    if (e.repeat || take || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !takesSpace(document.activeElement)) return;
    swallow(e);
    space = { at: e.timeStamp, field: fieldOf(document.activeElement), timer: 0 };
    // With the microphone still open, record from the press: the first word comes early.
    if (micOpen()) start(); else space.timer = setTimeout(start, HOLD_MS);
  }
  function onUp(e) {
    if (!e.isTrusted || e.code !== "Space" || !space) return;
    swallow(e);
    const { at, field, timer } = space;
    space = null;
    clearTimeout(timer);
    if (e.timeStamp - at >= HOLD_MS) return void stop();
    if (take) { end().sound?.drop(); idle(); }
    if (field?.matches("input")) document.execCommand("insertText", false, " ");
  }
  window.addEventListener("keydown", onDown, { capture: true, signal: kaLifetime });
  window.addEventListener("keyup", onUp, { capture: true, signal: kaLifetime });
  // The key's release goes to another window.
  window.addEventListener("blur", () => { if (space) { clearTimeout(space.timer); space = null; stop(); } }, { signal: kaLifetime });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.tabletButton !== "third" || kaLifetime.aborted || space) return;
    toggle();
  });
  kaLifetime.addEventListener("abort", () => { stayOn(false); end()?.sound?.drop(); clearTimeout(coolTimer); closeMic(); mark(null); host.remove(); pageStyle.remove(); });
})();
