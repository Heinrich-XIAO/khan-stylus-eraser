// "Previous question" in the exercise's footer: the questions already done in
// this set, each as it was left, with the drawing and the step-by-step
// solution. recorder.js, which follows the questions, hands them over.
const kaPrevious = (() => {
  // The dialog is Khan Academy's own (measured from "Would you like to start
  // over?"), wide enough for a question's 592 px column.
  const DIALOG_PX = 720, PAD_PX = 32;
  let questions = [], shown = -1; // questions: { index, total, shot, styles(), drawing, solution }

  const host = document.createElement("div");
  host.setAttribute("data-ka-prev", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${KaUI.css}
    :host { display: inline-flex; position: relative; flex: none; }
    .tip { visibility: hidden; pointer-events: none; transform: translateX(-50%); }
    button:is(:hover, :focus-visible) + .tip { visibility: visible; transition: visibility 0s .1s; }
  </style><button class="icon-button" type="button" aria-label="Previous question">${KaUI.icon("left")}</button><span class="tip popover">Previous question</span>`;

  // The role is on the host, where content.js looks for dialogs: what's behind isn't pressed.
  const modal = document.createElement("div");
  for (const [k, v] of Object.entries({ "data-ka-prev-modal": "", role: "dialog", "aria-modal": "true" })) modal.setAttribute(k, v);
  const modalRoot = modal.attachShadow({ mode: "open" });
  modalRoot.innerHTML = `<style>${KaUI.css}
    :host { position: fixed !important; inset: 0; z-index: 1080; display: grid !important; place-items: center; background: rgba(33, 36, 44, .5) !important; }
    .panel { position: relative; display: flex; flex-direction: column; width: min(${DIALOG_PX}px, calc(100vw - 32px)); max-height: calc(100vh - 64px); background: #fff; border-radius: 4px; overflow: hidden; }
    header { flex: none; padding: 24px 32px; box-shadow: 0 1px 0 #dbdcdd; z-index: 1; }
    h2 { margin: 0; padding-right: 16px; font-size: 24px; line-height: 28px; font-weight: 700; }
    .close { position: absolute; top: 8px; right: 8px; z-index: 2; color: #5f6167; }
    .body { flex: 1 1 auto; min-height: 0; overflow: hidden auto; padding: ${PAD_PX}px; }
    .view { position: relative; overflow: hidden; }
    iframe { position: absolute; display: block; border: 0; transform-origin: 0 0; }
    footer { flex: none; display: flex; align-items: center; justify-content: flex-end; min-height: 64px; padding: 8px 16px; box-shadow: 0 -1px 0 #dbdcdd; z-index: 1; }
    footer .icon-button { margin-right: 8px; }
    footer .icon-button:disabled { box-shadow: none; }
    footer .done { margin-left: auto; }
    @media (max-width: 599px) { header { padding: 24px 16px; } .body { padding: 16px; } }
  </style><div class="panel"><header><h2></h2></header><button class="close icon-button" type="button" aria-label="Close">${KaUI.icon("close")}</button>
    <div class="body" tabindex="-1"><div class="view"></div></div>
    <footer><button class="earlier icon-button" type="button" aria-label="Earlier question">${KaUI.icon("left")}</button><button class="later icon-button" type="button" aria-label="Later question">${KaUI.icon("right")}</button><button class="done primary" type="button">Close</button></footer></div>`;
  const $ = (sel) => modalRoot.querySelector(sel);

  // ---- The solution, in the markup of Khan Academy's hints: the page's own styles make it look like them ----

  // Its colors for math, by the first part of the macro's name (\blueD).
  const COLORS = { blue: "#3d7586", teal: "#3d7586", gold: "#946700", orange: "#946700", green: "#447a53", mint: "#447a53", red: "#d92916", maroon: "#9e034e", pink: "#c33a87", purple: "#594094", gray: "#5f6167" };
  const colorOf = (name) => `var(--wb-semanticColor-learning-math-foreground-${name}, ${COLORS[name]})`;
  // Math is 1.2 times the text's size there; MathJax gives sizes in ex of its own font.
  const EX_EM = 0.442, MATH_SCALE = 1.2;

  // MathJax as loaded lacks Khan Academy's color macros.
  function addColors() {
    if (addColors.done) return;
    addColors.done = true;
    const { CommandMap } = MathJax._.input.tex.SymbolMap;
    const names = Object.keys(COLORS).flatMap((c) => ["", ..."ABCDEFGHI"].map((shade) => [c + shade, ["Tint", `ka-${c}`]]));
    new CommandMap("ka-colors", Object.fromEntries([...names, ["kaBlue", ["Tint", "ka-blue"]], ["kaGreen", ["Tint", "ka-green"]]]), {
      Tint(parser, name, color) { parser.Push(parser.create("node", "mstyle", [parser.ParseArg(name)], { mathcolor: color })); },
    });
    MathJax.startup.input[0].parseOptions.handlers.add({ macro: ["ka-colors"] }, {}, 1);
  }

  function math(tex, px, display = false) {
    const box = document.createElement("span");
    box.style.cssText = "display:inline-block;white-space:nowrap;margin-top:1.4px";
    if (!display) box.className = "ka-math";
    try {
      addColors();
      const node = MathJax.tex2svg(tex, { display }), svg = node.querySelector("svg");
      const toPx = (ex) => `${parseFloat(ex) * EX_EM * px}px`;
      if (node.querySelector("[data-mml-node=merror]")) throw new Error("not TeX it knows");
      svg.style.cssText = `overflow:visible;box-sizing:content-box;padding:1px 0;vertical-align:calc(${toPx(svg.style.verticalAlign || 0)} - 1px)`;
      for (const side of ["width", "height"]) svg.style[side] = toPx(svg.getAttribute(side));
      for (const paint of ["fill", "stroke"]) for (const el of node.querySelectorAll(`[${paint}^="ka-"]`)) el.style[paint] = colorOf(el.getAttribute(paint).slice(3));
      box.append(svg);
      const said = document.createElement("span");
      said.className = "perseus-sr-only";
      said.textContent = tex;
      box.append(said);
    } catch { box.textContent = tex; }
    return box;
  }

  // Where the math that starts at `at` ends: a $ in braces, as in \text{$5}, doesn't end it.
  function mathEnd(text, at) {
    for (let i = at + 1, depth = 0; i < text.length; i++) {
      if (text[i] === "\\") i++;
      else if (text[i] === "{") depth++;
      else if (text[i] === "}") depth--;
      else if (text[i] === "$" && depth <= 0) return i;
    }
    return -1;
  }

  const make = (tag, className = "", ...children) => { const e = document.createElement(tag); if (className) e.className = className; e.append(...children); return e; };

  // Khan Academy's Markdown inside a paragraph.
  const SPAN = /\\([^\w\s])|(\$)|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[\[☃[^\]]*\]\]|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|(\*\*|__)(?=\S)([\s\S]+?)\7|([*_])(?=\S)([\s\S]+?)\9|`([^`]+)`/g;
  function inline(text, images) {
    const out = [], re = new RegExp(SPAN);
    let from = 0;
    for (let m; (m = re.exec(text)); from = re.lastIndex) {
      if (m[2]) {
        const end = mathEnd(text, m.index);
        if (end < 0) { out.push(text.slice(from, re.lastIndex)); continue; }
        const [after] = text.slice(end + 1).match(/^[.,:;?!)]*/), number = math(text.slice(m.index + 1, end), 16 * MATH_SCALE);
        // What follows a number directly doesn't start the next line.
        out.push(text.slice(from, m.index), after ? Object.assign(make("span", "", number, after), { style: "white-space:nowrap" }) : number);
        re.lastIndex = end + 1 + after.length;
        continue;
      }
      out.push(text.slice(from, m.index));
      if (m[1]) out.push(m[1]);
      else if (m[4]) out.push(picture(m[4], m[3], images[m[4]]));
      else if (m[5]) out.push(...inline(m[5], images)); // the snapshot's links don't work
      else if (m[7]) out.push(make("strong", "", ...inline(m[8], images)));
      else if (m[9]) out.push(make("em", "", ...inline(m[10], images)));
      else if (m[11]) out.push(make("code", "", m[11]));
    }
    return [...out, text.slice(from)].filter((x) => x !== "");
  }

  // A web+graphie picture is an SVG, with its labels in a file beside it.
  function picture(address, alt, size) {
    const graphie = address.startsWith("web+graphie:"), url = address.replace("web+graphie:", "https:");
    const img = make("img");
    Object.assign(img, { src: graphie ? `${url}.svg` : url, alt });
    img.style.cssText = "display:block;max-width:100%";
    const box = make("span", "svg-image", img);
    box.style.cssText = "display:inline-block;position:relative;max-width:100%;vertical-align:top";
    if (size?.width) { box.style.width = `${size.width}px`; img.style.width = "100%"; }
    if (size?.width && size.height) img.style.aspectRatio = `${size.width} / ${size.height}`; // its room, before it has loaded
    if (graphie) fetch(`${url}-data.json`).then((r) => r.text()).then((text) => {
      const { range: [[x0, x1], [y0, y1]], labels } = JSON.parse(text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")));
      for (const { content, coordinates: [x, y], alignment = "center", typesetAsMath } of labels) {
        const label = make("span", "", typesetAsMath ? math(content, 14 * MATH_SCALE) : content);
        const [dx, dy] = [/left/.test(alignment) ? -100 : /right/.test(alignment) ? 0 : -50, /above/.test(alignment) ? -100 : /below/.test(alignment) ? 0 : -50];
        label.style.cssText = `position:absolute;left:${(100 * (x - x0)) / (x1 - x0)}%;top:${(100 * (y1 - y)) / (y1 - y0)}%;transform:translate(${dx}%,${dy}%);${alignment === "center" ? "" : "padding:7px;"}white-space:nowrap;line-height:1;font-size:14px`;
        box.append(label);
      }
    }).catch(() => {}); // the picture without them
    return box;
  }

  const ITEM = /^\s*(?:[-*+]|\d+\.)\s+/;
  function block(text, images) {
    const lines = text.split("\n"), cells = (line) => line.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim());
    if (text[0] === "$" && mathEnd(text, 0) === text.length - 1) {
      const inner = make("div", "perseus-block-math-inner", math(text.slice(1, -1), 16 * MATH_SCALE, true));
      inner.style.cssText = "overflow:auto hidden;padding:10px 0;margin:-10px 0";
      return make("div", "perseus-block-math", inner);
    }
    if (lines[1]?.includes("-") && /^[\s|:-]+$/.test(lines[1]) && lines[0].includes("|")) {
      const row = (tag) => (line) => make("tr", "", ...cells(line).map((c) => make(tag, "", ...inline(c, images))));
      const wide = make("div", "", make("table", "", make("thead", "", row("th")(lines[0])), make("tbody", "", ...lines.slice(2).map(row("td")))));
      wide.style.overflowX = "auto";
      return wide;
    }
    if (ITEM.test(lines[0])) {
      const items = text.split(/\n(?=\s*(?:[-*+]|\d+\.)\s)/);
      return make(/^\s*\d/.test(text) ? "ol" : "ul", "perseus-unordered-list", ...items.map((i) => make("li", "", ...inline(i.replace(ITEM, ""), images))));
    }
    if (lines.every((l) => /^\s*>/.test(l))) return make("blockquote", "", block(lines.map((l) => l.replace(/^\s*>\s?/, "")).join("\n"), images));
    const heading = text.match(/^(#{1,6})\s*(.*)/);
    if (heading) return make(`h${heading[1].length}`, "", ...inline(heading[2], images));
    const paragraph = make("div", "deprecated-perseus-container", ...inline(text, images));
    paragraph.setAttribute("role", "paragraph");
    return paragraph;
  }

  function hint({ content, images = {} }, i, { length }) {
    const label = make("span", "perseus-hint-label", `${i + 1} / ${length}`);
    label.style.color = "#1865f2";
    const blocks = content.trim().split(/\n\s*\n/).map((text) => {
      const inner = block(text.trim(), images);
      const pictured = inner.childNodes.length === 1 && inner.firstChild.matches?.(".svg-image");
      if (pictured) inner.style.margin = "24px 0";
      const alone = pictured || inner.matches(".perseus-block-math");
      return make("div", `deprecated-perseus-container${alone ? " perseus-paragraph-centered" : ""}`, inner);
    });
    return make("div", `hint perseus-hint-renderer${i === length - 1 ? " last-hint" : ""}`, label, make("div", "perseus-renderer perseus-renderer-responsive", ...blocks));
  }

  // ---- The question as it was left ----

  const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const attrs = (o = {}) => Object.entries(o).map(([k, v]) => ` ${k.replace(/[^\w:-]/g, "")}="${attr(v)}"`).join("");
  function page({ shot, styles, drawing }) {
    const sheets = styles().map(({ css, href, media }) => {
      const only = media ? ` media="${attr(media)}"` : "";
      return href ? `<link rel="stylesheet" href="${attr(href)}"${only}>` : `<style${only}>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
    }).join("");
    const t = document.createElement("template");
    t.innerHTML = shot.html;
    const area = t.content.querySelector('[data-testid="drawing-area"]');
    if (area && drawing) {
      area.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="display:block;overflow:visible"><g>${drawing}</g></svg>`;
      area.style.cssText += ";display:block;z-index:1000;background:none";
    } else area?.remove();
    return `<!DOCTYPE html><html${attrs(shot.htmlAttrs)}><head><meta charset="utf-8"><base href="https://www.khanacademy.org/">${sheets}` +
      `<style>html,body{margin:0;background:#fff;overflow:hidden;filter:none!important}</style></head><body${attrs(shot.bodyAttrs)}>${t.innerHTML}</body></html>`;
  }

  // The solution goes under the question, and under what was drawn there.
  function addSolution(doc, solution) {
    const question = doc.querySelector(".perseus-renderer"), part = question?.closest(".framework-perseus") ?? question;
    if (!part) return;
    const there = [...doc.querySelectorAll(".perseus-hint-renderer")];
    let box;
    if (there.length && there.length >= solution.length) box = there[0].closest(".framework-perseus") ?? there[0].parentElement; // opened in full before moving on
    else if (solution.length) {
      there.forEach((h) => h.remove());
      part.after(box = make("div", "framework-perseus", ...solution.map(hint)));
      // Its numbers stand left of it, in room Khan Academy leaves for them.
      // On a phone it has neither.
      if (doc.defaultView.innerWidth < 600) for (const label of box.querySelectorAll(".perseus-hint-label")) label.style.display = "none";
      else if (getComputedStyle(box.querySelector(".perseus-hint-label")).position === "absolute") box.style.marginLeft = "50px";
      // Math wider than the line scrolls, as the page's does between paragraphs.
      for (const m of box.querySelectorAll(".ka-math")) if (m.offsetWidth > m.closest(".perseus-renderer").clientWidth) m.style.cssText += ";max-width:100%;overflow:auto hidden;vertical-align:bottom";
    } else return;
    [...box.querySelectorAll(".perseus-hint-renderer")].at(-1).style.borderLeftColor = "#909296"; // as when it has just been opened
    const ink = doc.querySelector('[data-testid="drawing-area"] svg > g')?.getBoundingClientRect(), top = part.getBoundingClientRect().bottom;
    box.style.marginTop = `${ink?.height && ink.bottom > top ? ink.bottom - top + 24 : 16}px`;
  }

  // Only the question's column of the page, and whatever was drawn beside it.
  function fit(frame, view, width) {
    const doc = frame.contentDocument;
    if (!doc?.body) return;
    const rects = [...doc.querySelectorAll(".perseus-renderer, .perseus-hint-renderer, .perseus-hint-label")].map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rects.length) return;
    const ink = doc.querySelector('[data-testid="drawing-area"] svg > g')?.getBoundingClientRect(), pen = 4; // half a stroke's width isn't in its box
    if (ink?.height || ink?.width) rects.push({ left: ink.left - pen, top: ink.top - pen, right: ink.right + pen, bottom: ink.bottom + pen });
    const left = Math.max(0, Math.min(...rects.map((r) => r.left))), top = Math.max(0, Math.min(...rects.map((r) => r.top)));
    const right = Math.max(...rects.map((r) => r.right)), bottom = Math.max(...rects.map((r) => r.bottom));
    const scale = Math.min(1, view.clientWidth / (right - left));
    frame.style.cssText = `width:${width}px;height:${Math.ceil(bottom)}px;transform:scale(${scale}) translate(${-left}px,${-top}px)`;
    view.style.height = `${Math.ceil((bottom - top) * scale)}px`;
  }

  async function show(at) {
    const question = questions[at];
    if (!question) return;
    shown = at;
    const title = `Question ${question.index + 1} of ${question.total}`;
    $("h2").textContent = title;
    modal.setAttribute("aria-label", title);
    for (const [sel, to] of [[".earlier", at - 1], [".later", at + 1]]) { $(sel).hidden = questions.length < 2; $(sel).disabled = !questions[to]; }
    const view = $(".view"), frame = document.createElement("iframe");
    frame.title = title;
    frame.setAttribute("sandbox", "allow-same-origin"); // no scripts run in it
    // At the window's width then, so that the page's media queries pick the same layout.
    const width = Math.max(question.shot.width, question.shot.viewportWidth || 0);
    frame.style.cssText = `width:${width}px;height:600px;visibility:hidden`;
    if (!modal.isConnected) document.body.append(modal);
    if (!modalRoot.activeElement || modalRoot.activeElement.disabled) $(".done").focus({ preventScroll: true });
    const loaded = new Promise((r) => frame.addEventListener("load", r, { once: true }));
    frame.srcdoc = page(question);
    view.replaceChildren(frame);
    if (question.solution.length && !globalThis.MathJax?.tex2svg) {
      await chrome.runtime.sendMessage({ type: "dictate:typesetter" }).catch(() => {});
      await globalThis.MathJax?.startup?.promise;
    }
    await loaded;
    if (!frame.isConnected) return;
    addSolution(frame.contentDocument, question.solution);
    fit(frame, view, width);
    $(".body").scrollTop = 0;
    // Fonts and pictures of unknown size come later. (A ResizeObserver isn't told about a frame without scripts.)
    for (const ms of [200, 600, 1500, 4000]) setTimeout(() => { if (frame.isConnected) fit(frame, view, width); }, ms);
  }

  function close() {
    if (shown < 0) return;
    shown = -1;
    modal.remove();
    $(".view").replaceChildren();
    root.querySelector("button").focus({ preventScroll: true, focusVisible: false });
  }

  root.querySelector("button").addEventListener("click", () => show(questions.length - 1));
  for (const sel of [".close", ".done"]) $(sel).addEventListener("click", close);
  $(".earlier").addEventListener("click", () => show(shown - 1));
  $(".later").addEventListener("click", () => show(shown + 1));
  modal.addEventListener("click", (e) => { if (e.composedPath()[0] === modal) close(); });
  // Keys are the dialog's own while it's open: not the page's shortcuts.
  modal.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key !== "Tab") return;
    const stops = [...modalRoot.querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden), last = stops.length - 1;
    const at = stops.indexOf(modalRoot.activeElement);
    if (at === (e.shiftKey ? 0 : last) || at < 0) { e.preventDefault(); stops[e.shiftKey ? last : 0].focus(); }
  });
  window.addEventListener("keydown", (e) => {
    if (shown < 0 || e.key !== "Escape") return;
    e.preventDefault(); e.stopImmediatePropagation();
    close();
  }, { capture: true, signal: kaLifetime });

  // On a phone, with the arrow of the open scratchpad, the footer is wider than
  // the page even without this button: its own buttons close up, and the set's
  // progress, one dot wide there, makes room. It keeps its box: focus mode
  // (content.js) knows a question by it while an answer is sent.
  const FOOTER = '[data-testid="content-library-footer"]', CHECK = ':is([data-testid="exercise-check-answer"], [data-testid="exercise-next-question"])';
  const footerStyle = document.createElement("style");
  footerStyle.textContent = `@media (max-width: 599px) {
    ${FOOTER} :has(> ${CHECK}) { gap: 4px !important; }
    ${FOOTER} ${CHECK} { min-width: 0 !important; padding: 0 12px !important; }
    ${FOOTER}:is(:has([data-ka-prev]), :has([aria-label="Drawing controls"])) :is([data-testid="start-over-button"] + div, :has(> * > [data-testid^="exercise-progress-"])) { position: absolute !important; visibility: hidden !important; }
  }`;
  (document.head || document.documentElement).append(footerStyle);

  // At the left end of the footer's buttons.
  function place() {
    const slot = questions.length ? KaUI.footerSlot() : null;
    if (!slot) return host.remove();
    if (host.parentElement !== slot.parentElement) (slot.parentElement.querySelector(":scope > #ka-stylus-focus-button, :scope > [data-ka-dictate]") ?? slot).before(host);
  }
  kaLifetime.addEventListener("abort", () => { host.remove(); modal.remove(); footerStyle.remove(); });

  return {
    place,
    add(question) {
      questions = [...questions.filter((q) => q.index !== question.index), question].sort((a, b) => a.index - b.index);
      place();
    },
    clear() { questions = []; close(); place(); },
  };
})();
