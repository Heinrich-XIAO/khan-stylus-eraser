// "Show Z-table" under the question, beside "Show Calculator", in AP Statistics:
// Table A of the AP exam's formula sheet, in a window that can be dragged, like
// the calculator's.
(() => {
  const COURSE = /^\/math\/ap-statistics\//;
  const CONTENT = ".exercise-chrome-content-for-mobile-zoom > *"; // of an exercise, a quiz or a test: the question, its tools, related content
  const WIDTH_PX = 632, HEIGHT_PX = 490, EDGE_PX = 16;
  const GONE_MS = 2000; // the next question takes less to show

  // The proportion of a normal distribution below z (Marsaglia's series).
  function below(z) {
    let sum = z, term = z;
    for (let n = 3; Math.abs(term) > 1e-17; n += 2) sum += term *= (z * z) / n;
    return 0.5 + (sum * Math.exp((-z * z) / 2)) / Math.sqrt(2 * Math.PI);
  }
  const HUNDREDTHS = Array.from({ length: 10 }, (_, i) => i);
  const TENTHS = Array.from({ length: 35 }, (_, i) => i);
  const row = (sign, tenths) => `<tr><th scope="row">${sign < 0 ? "\u2212" : ""}${(tenths / 10).toFixed(1)}</th>` +
    `${HUNDREDTHS.map((h) => `<td>${below(sign * (tenths / 10 + h / 100)).toFixed(4).slice(1)}</td>`).join("")}</tr>`; // .0668, as the exam prints it

  // The sheet's picture: the normal curve in a frame, gray below z.
  function curve({ mean, z, label, arrow }) {
    const SD = 57.5, BASE = 219, x = (at) => mean + SD * at, y = (at) => BASE - 206 * (Math.exp((-at * at) / 2) - Math.exp(-4.5)); // down to the frame at both ends
    const line = (to) => Array.from({ length: 61 }, (_, i) => -3 + ((to + 3) * i) / 60).map((at) => `${x(at).toFixed(1)} ${y(at).toFixed(1)}`).join("L");
    const [x1, y1, x2, y2] = arrow, turn = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    return `<svg viewBox="0 0 426 246" aria-hidden="true"><path d="M${x(-3)} ${BASE}L${line(z)}V${BASE}Z" fill="#ccc"/>
      <g fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="1" width="424" height="${BASE - 1}"/><path d="M${line(3)}M${x(z)} ${y(z)}V${BASE + 6}M${x1} ${y1}L${x2} ${y2}"/></g>
      <path d="M0 0L-11 -4V4Z" transform="translate(${x2} ${y2}) rotate(${turn})"/><text x="${label[0]}" y="${label[1]}">Probability</text><text class="z" x="${x(z)}" y="241" text-anchor="middle">z</text></svg>`;
  }
  // Its two pages: -3.4 to -0.0, and 0.0 to 3.4.
  const PAGES = [
    { title: "Table A<span>Standard normal probabilities</span>", rows: TENTHS.map((i) => row(-1, 34 - i)), picture: { mean: 214, z: -1, label: [16, 100], arrow: [68, 108, 131, 178] } },
    { title: "Table A<span>(<i>Continued</i>)</span>", rows: TENTHS.map((i) => row(1, i)), picture: { mean: 214, z: 1, label: [12, 66], arrow: [128, 66, 199, 108] } },
  ];
  const page = ({ title, rows, picture }) => `<section><div class="picture"><p>Table entry for <i>z</i> is the probability lying below <i>z</i>.</p>${curve(picture)}</div><h3>${title}</h3>
    <table><thead><tr><th scope="col">z</th>${HUNDREDTHS.map((h) => `<th scope="col">.0${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></section>`;

  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${KaUI.css} :host { display: block; flex: none; width: max-content; margin: 8px !important; } @media (max-width: 599px) { :host { margin: 8px 0 !important; } }</style><button class="secondary" type="button"></button>`;
  const button = root.querySelector("button");

  const panel = document.createElement("div");
  for (const [k, v] of Object.entries({ "data-ka-ztable-window": "", role: "dialog", "aria-label": "Z-table" })) panel.setAttribute(k, v);
  const panelRoot = panel.attachShadow({ mode: "open" });
  // The window is measured from the calculator's, the colors of a marked row and
  // column from the tables in Khan Academy's own solutions. What's in it is the
  // exam's sheet: its typeface, its rules, and five white rows, then five gray.
  panelRoot.innerHTML = `<style>${KaUI.css}
    :host { position: fixed !important; z-index: 1070; display: flex !important; flex-direction: column; width: min(${WIDTH_PX}px, calc(100vw - ${2 * EDGE_PX}px)); height: min(${HEIGHT_PX}px, calc(100vh - ${2 * EDGE_PX}px));
      box-sizing: border-box !important; background: #fff !important; border: 1px solid #dbdcdd !important; border-radius: 12px !important; box-shadow: 0 4px 8px rgba(33, 36, 44, .16) !important; }
    header { flex: none; display: flex; align-items: flex-start; justify-content: space-between; height: 58px; padding: 16px; cursor: grab; touch-action: none; user-select: none; }
    header:active { cursor: grabbing; }
    h2 { margin: 0; font-size: 16px; line-height: 20px; font-weight: 700; }
    header button { width: 24px; height: 24px; padding: 0; color: #717378; }
    header button:focus-visible { outline: 2px solid #1865f2; }
    .scroll { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; border-radius: 0 0 11px 11px; font-family: "Times New Roman", Times, "Liberation Serif", serif; color: #000; }
    .scroll:focus-visible { outline: 2px solid #1865f2; outline-offset: -2px; }
    section { min-width: 512px; padding: 24px; }
    section + section { padding-top: 16px; }
    .picture { position: sticky; left: 24px; max-width: calc(100vw - ${2 * EDGE_PX + 50}px); display: flex; align-items: flex-end; justify-content: center; gap: 24px; }
    .picture p { flex: 0 1 156px; margin: 0 0 20px; font-size: 15px; line-height: 18px; }
    svg:not(.icon) { flex: 0 1 290px; min-width: 0; }
    text { font-size: 24px; }
    @media (max-width: 560px) { .picture { flex-direction: column; align-items: flex-start; gap: 0; } .picture p { flex: none; margin-bottom: 12px; } svg:not(.icon) { flex: none; } }
    .z, thead th:first-child { font-style: italic; }
    h3 { margin: 16px 0 6px; font-size: 16px; line-height: 20px; }
    h3 span { margin-left: 16px; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; border-bottom: 1px solid #000; font-size: 15px; line-height: 20px; font-variant-numeric: lining-nums tabular-nums; }
    th, td { height: 22px; padding: 0 4px; text-align: center; font-weight: 400; background: #fff; }
    thead th { position: sticky; top: 0; z-index: 1; height: 32px; border-top: 2px solid #000; border-bottom: 1px solid #000; }
    tbody tr:first-child > * { height: 30px; padding-top: 8px; }
    tbody tr:last-child > * { height: 27px; padding-bottom: 5px; }
    tr > :first-child { position: sticky; left: 0; border-right: 1px solid #000; }
    thead th:first-child { z-index: 2; width: 46px; }
    tbody tr:nth-child(10n + 6) > *, tbody tr:nth-child(10n + 7) > *, tbody tr:nth-child(10n + 8) > *, tbody tr:nth-child(10n + 9) > *, tbody tr:nth-child(10n + 10) > * { background: #e4e4e4; }
    table tr > .on.on { background: #aae0d3; }
    table tr > .at.at { background: #80d0bd; }
  </style><header>${KaUI.icon("grip")}<h2>Z-table</h2><button type="button" aria-label="Hide Z-table">${KaUI.icon("x")}</button></header>
    <div class="scroll" tabindex="0" role="group" aria-label="Table">${PAGES.map(page).join("")}</div>`;
  const $ = (sel) => panelRoot.querySelector(sel);

  let at = null; // where the window was put: { left, top }
  function move(left, top) {
    const { offsetWidth: w, offsetHeight: h } = panel;
    at = { left: Math.max(EDGE_PX, Math.min(left, innerWidth - w - EDGE_PX)), top: Math.max(EDGE_PX, Math.min(top, innerHeight - h - EDGE_PX)) };
    panel.style.left = `${at.left}px`;
    panel.style.top = `${at.top}px`;
  }

  function label() {
    const text = `${panel.isConnected ? "Hide" : "Show"} Z-table`;
    button.textContent = text;
    host.setAttribute("data-ka-ztable", text); // content.js: a tap on it goes through the scratchpad
  }
  let scrolled = 0;
  const tell = (open) => panel.dispatchEvent(new CustomEvent("ka-stylus-eraser:window", { bubbles: true, detail: { which: "z-table", name: "Z-table", open } })); // for recorder.js
  function show() {
    document.body.append(panel);
    move(at?.left ?? innerWidth, at?.top ?? (innerHeight - panel.offsetHeight) / 2);
    $(".scroll").scrollTop = scrolled;
    label();
    tell(true);
    if (button.matches(":focus-visible")) $(".scroll").focus({ preventScroll: true });
  }
  function hide() {
    if (!panel.isConnected) return;
    const inside = !!panelRoot.activeElement;
    scrolled = $(".scroll").scrollTop;
    tell(false);
    panel.remove();
    label();
    if (inside) button.focus({ preventScroll: true, focusVisible: false });
  }
  label();
  host.addEventListener("click", () => (panel.isConnected ? hide() : show()));
  $("header button").addEventListener("click", hide);

  let grabbed = null; // { id, x, y } from the window's corner to the pointer
  const header = $("header");
  header.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    grabbed = { id: e.pointerId, x: e.clientX - at.left, y: e.clientY - at.top };
    header.setPointerCapture(e.pointerId);
  });
  header.addEventListener("pointermove", (e) => { if (e.pointerId === grabbed?.id) move(e.clientX - grabbed.x, e.clientY - grabbed.y); });
  for (const t of ["pointerup", "pointercancel"]) header.addEventListener(t, () => { grabbed = null; });
  addEventListener("resize", () => { if (panel.isConnected) move(at.left, at.top); }, { signal: kaLifetime });

  // The row and column of the number last pointed at, which stay on while the answer is typed.
  function mark(e) {
    const cell = e.target.closest("td");
    if (!cell || cell.classList.contains("at")) return;
    for (const old of panelRoot.querySelectorAll(".on, .at")) old.classList.remove("on", "at");
    for (const c of cell.parentElement.cells) c.classList.add("on");
    for (const r of cell.closest("table").rows) r.cells[cell.cellIndex].classList.add("on");
    cell.classList.add("at");
  }
  for (const t of ["pointerover", "pointerdown"]) $(".scroll").addEventListener(t, mark);

  // Its keys scroll the table: they aren't the page's shortcuts.
  panel.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") hide();
  });

  // In the row of the exercise's own tools, or in a place like it under the question.
  function slot() {
    if (!COURSE.test(location.pathname) || !KaUI.footerSlot()) return null;
    const content = document.querySelector(CONTENT), question = [...content?.children ?? []].find((el) => el.querySelector(".perseus-renderer") || el.matches(".perseus-renderer"));
    const tool = question && [...content.querySelectorAll("button")].find((b) => /^\s*(show|hide)\s.*calculator/i.test(b.textContent) && !question.contains(b) && content.contains(b.parentElement?.parentElement));
    return question && { question, row: tool?.parentElement.parentElement };
  }
  let gone = 0;
  function place() {
    const to = slot();
    if (!to) {
      host.remove();
      gone ||= setTimeout(hide, GONE_MS);
      return;
    }
    clearTimeout(gone);
    gone = 0;
    if (to.row && to.row !== to.question.parentElement) { if (host.parentElement !== to.row) to.row.append(host); }
    else if (host.previousElementSibling !== to.question) to.question.after(host);
  }
  let queued = false;
  kaObserve(() => { if (!queued) { queued = true; setTimeout(() => { queued = false; if (!kaLifetime.aborted) place(); }, 100); } });
  place();
  kaLifetime.addEventListener("abort", () => { clearTimeout(gone); host.remove(); panel.remove(); });
})();
