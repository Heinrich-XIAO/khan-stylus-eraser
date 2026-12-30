// "Show Z-table" under the question, beside "Show Calculator", in AP Statistics:
// the standard normal table in a window that can be dragged, like the calculator's.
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
  const ROWS = [-1, 1].flatMap((sign) => Array.from({ length: 35 }, (_, i) => [sign, sign < 0 ? 34 - i : i])); // -3.4 to -0.0, 0.0 to 3.4
  const row = ([sign, tenths]) => `<tr><th scope="row">${sign < 0 ? "\u2212" : ""}${(tenths / 10).toFixed(1)}</th>` +
    `${HUNDREDTHS.map((h) => `<td>${below(sign * (tenths / 10 + h / 100)).toFixed(4)}</td>`).join("")}</tr>`;

  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${KaUI.css} :host { display: block; flex: none; width: max-content; margin: 8px !important; }</style><button class="secondary" type="button"></button>`;
  const button = root.querySelector("button");

  const panel = document.createElement("div");
  for (const [k, v] of Object.entries({ "data-ka-ztable-window": "", role: "dialog", "aria-label": "Z-table" })) panel.setAttribute(k, v);
  const panelRoot = panel.attachShadow({ mode: "open" });
  // The window is measured from the calculator's, the colors of a row and a
  // column from the tables in Khan Academy's own solutions.
  panelRoot.innerHTML = `<style>${KaUI.css}
    :host { position: fixed !important; z-index: 1070; display: flex !important; flex-direction: column; width: min(${WIDTH_PX}px, calc(100vw - ${2 * EDGE_PX}px)); height: min(${HEIGHT_PX}px, calc(100vh - ${2 * EDGE_PX}px));
      box-sizing: border-box !important; background: #fff !important; border: 1px solid #dbdcdd !important; border-radius: 12px !important; box-shadow: 0 4px 8px rgba(33, 36, 44, .16) !important; }
    header { flex: none; display: flex; align-items: flex-start; justify-content: space-between; height: 58px; padding: 16px; cursor: grab; touch-action: none; user-select: none; }
    header:active { cursor: grabbing; }
    h2 { margin: 0; font-size: 16px; line-height: 20px; font-weight: 700; }
    header button { width: 24px; height: 24px; padding: 0; color: #717378; }
    header button:focus-visible { outline: 2px solid #1865f2; }
    p { flex: none; margin: 0; padding: 0 24px 16px; font-size: 16px; line-height: 20px; }
    .scroll { flex: 1 1 auto; min-height: 0; margin: 0 24px 24px; overflow: auto; overscroll-behavior: contain; border: 1px solid #dbdcdd; }
    .scroll:focus-visible { outline: 2px solid #1865f2; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 14px; line-height: 20px; font-variant-numeric: tabular-nums; }
    th, td { height: 32px; padding: 0 5px; text-align: center; background: #fff; border-bottom: 1px solid #dbdcdd; }
    tbody tr:last-child > * { border-bottom: 0; }
    th { font-weight: 700; }
    thead th { position: sticky; top: 0; z-index: 1; background: #f7f8fa; }
    tr > :first-child { position: sticky; left: 0; border-right: 1px solid #dbdcdd; background: #f7f8fa; }
    thead th:first-child { z-index: 2; font-style: italic; }
    tr > .on { background: #aae0d3; }
    tr > .at { background: #80d0bd; }
  </style><header>${KaUI.icon("grip")}<h2>Z-table</h2><button type="button" aria-label="Hide Z-table">${KaUI.icon("x")}</button></header>
    <p>Proportion below each z-score</p>
    <div class="scroll" tabindex="0" role="group" aria-label="Table"><table><thead><tr><th scope="col">z</th>${HUNDREDTHS.map((h) => `<th scope="col">.0${h}</th>`).join("")}</tr></thead><tbody>${ROWS.map(row).join("")}</tbody></table></div>`;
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
  let scrolled = null;
  function show() {
    document.body.append(panel);
    move(at?.left ?? innerWidth, at?.top ?? (innerHeight - panel.offsetHeight) / 2);
    // First at 0.0, with a few of the negative ones above it.
    $(".scroll").scrollTop = scrolled ?? $("tbody").rows[31].offsetTop - $("thead").offsetHeight;
    label();
    if (button.matches(":focus-visible")) $(".scroll").focus({ preventScroll: true });
  }
  function hide() {
    if (!panel.isConnected) return;
    const inside = !!panelRoot.activeElement;
    scrolled = $(".scroll").scrollTop;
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
    for (const old of $("table").querySelectorAll(".on, .at")) old.classList.remove("on", "at");
    for (const c of cell.parentElement.cells) c.classList.add("on");
    for (const r of $("table").rows) r.cells[cell.cellIndex].classList.add("on");
    cell.classList.add("at");
  }
  for (const t of ["pointerover", "pointerdown"]) $("table").addEventListener(t, mark);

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
