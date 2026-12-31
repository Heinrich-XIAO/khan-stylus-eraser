// On the progress page, adds a button for each recorded practice session to its
// activity row (matched by exercise link or title, and by the row's date).
// It opens viewer.html with those practice sessions.
(() => {
  if (window !== window.top || !chrome.runtime?.sendMessage) return;
  const log = (...a) => localStorage.getItem("kaStylusEraserDebug") === "1" && console.log("[ka-history]", ...a);
  const MARK = "data-ka-history";
  const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const onProgressPage = () => /^\/profile\/[^/]+\/progress/.test(location.pathname);

  let sessions = null, loading = null;
  const load = () => loading ??= chrome.runtime.sendMessage({ type: "history:sessions" })
    .then((s) => { sessions = Array.isArray(s) ? s : []; loading = null; });

  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

  // The calendar day a row's text names, as "YYYY-M-D", or null.
  function rowDay(text) {
    const t = text.toLowerCase(), now = new Date();
    const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (/\btoday\b|\b\d+\s*(minute|hour|min|hr)s?\s+ago\b|\bjust now\b/.test(t)) return key(now);
    if (/\byesterday\b/.test(t)) return key(new Date(now - 864e5));
    // Whole names only: "Decimals 2" in a title is no day.
    let m = t.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/);
    let d;
    if (m) d = new Date(m[3] ? +m[3] : now.getFullYear(), MONTHS.indexOf(m[1].slice(0, 3)), +m[2]);
    else if ((m = t.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/))) d = new Date(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1] - 1, +m[2]);
    else if ((m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (!d) return null;
    if (!m[3] && d > now) d.setFullYear(d.getFullYear() - 1);
    return key(d);
  }

  // Text with a space between nodes, so table cells don't run together.
  function textOf(el) {
    const parts = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) parts.push(n.data);
    return parts.join(" ");
  }

  const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

  // The row element around a match: a table row, list item, or the first
  // ancestor that also holds other text (date, score...).
  function rowOf(el) {
    const row = el.closest('tr, [role="row"], li');
    if (row) return row;
    const own = norm(el.textContent);
    let r = el;
    while (r.parentElement && r.parentElement !== document.body && norm(r.parentElement.textContent) === own) r = r.parentElement;
    return r.parentElement && r.parentElement !== document.body ? r.parentElement : r;
  }

  // "9:08 a.m.", as in the page's own dates.
  const ampm = (s) => s.replace(/\s([AP])M\b/, (_, half) => ` ${half.toLowerCase()}.m.`);
  const time = (t) => ampm(new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  const dateTime = (t) => ampm(new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));

  function button(session, label, ids = [session.id]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = `See the questions and scratchpads from the practice started ${dateTime(session.startedAt)}`;
    b.style.cssText = `padding:0;border:0;background:none;color:#1865f2;font:400 14px/18px ${KaUI.FONT};cursor:pointer;white-space:nowrap`;
    b.addEventListener("pointerenter", () => { b.style.textDecoration = "underline"; });
    b.addEventListener("pointerleave", () => { b.style.textDecoration = ""; });
    b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      chrome.runtime.sendMessage({ type: "history:open", ids });
    }, true);
    return b;
  }

  // One button per practice session; several on a day are told apart by start time.
  function buttons(matches, sameDay, ids) {
    const box = document.createElement("span");
    box.setAttribute(MARK, "buttons");
    box.style.cssText = "display:inline-flex;flex-wrap:wrap;gap:4px 12px;margin-left:8px;vertical-align:baseline";
    const label = (s) => matches.length === 1 ? "Questions" : sameDay ? time(s.startedAt) : dateTime(s.startedAt);
    box.append(...matches.map((s) => button(s, label(s), ids)));
    return box;
  }

  function scan() {
    if (!onProgressPage() || !sessions?.length) return;
    const bySlug = new Map(), byTitle = new Map();
    for (const s of sessions) {
      (bySlug.get(s.slug) || bySlug.set(s.slug, []).get(s.slug)).push(s);
      (byTitle.get(norm(s.title)) || byTitle.set(norm(s.title), []).get(norm(s.title))).push(s);
    }
    const hits = new Map(); // row -> { anchor element, candidate sessions }
    const consider = (el, candidates) => {
      if (!candidates || el.closest(`[${MARK}]`)) return;
      const row = rowOf(el);
      if (!hits.has(row)) hits.set(row, { el, candidates });
    };
    for (const a of document.querySelectorAll('a[href*="/e/"], a[href*="/quiz/"], a[href*="/test/"]')) consider(a, bySlug.get(a.pathname.match(/\/(?:e|quiz|test)\/([^/?#]+)/)?.[1]));
    const walker = document.createTreeWalker(document.getElementById("app-shell-root") || document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      const t = norm(n.data);
      if (t.length > 2 && byTitle.has(t) && n.parentElement) consider(n.parentElement, byTitle.get(t));
    }
    for (const [row, { el, candidates }] of hits) {
      if (row.querySelector(`[${MARK}="buttons"]`)) continue;
      const d = rowDay(textOf(row));
      const matches = d ? candidates.filter((s) => dayOf(s.startedAt) === d) : candidates;
      if (!matches.length) continue;
      row.setAttribute(MARK, "row");
      // After the course's name, on the line under the activity's title: the
      // cell has no room for another line.
      const under = [...(el.closest("td")?.querySelectorAll("p") ?? [])].find((p) => p !== el && !p.contains(el));
      matches.sort((a, b) => a.startedAt - b.startedAt);
      if (under && matchMedia("(max-width: 599px)").matches) {
        // That line is cut short on a phone: one button, for all of them, which
        // comes first if there's no room after the course's name.
        const box = buttons(matches.slice(0, 1), !!d, matches.map((s) => s.id));
        under.append(box);
        if (under.scrollWidth > under.clientWidth) {
          box.style.margin = "0 8px 0 0";
          under.prepend(box);
        }
      } else {
        const box = buttons(matches, !!d);
        if (under) under.append(box); else el.after(box);
      }
      log("linked", el.textContent.trim(), d, matches.map((s) => s.id));
    }
  }

  let queued = false, here = false;
  kaObserve(() => {
    // Practice done since the page was last open.
    if (onProgressPage() !== here) { here = !here; sessions = null; }
    if (queued || !here) return;
    queued = true;
    setTimeout(async () => { queued = false; if (!sessions) await load(); scan(); }, 300);
  });

  // Fresh data when coming back to the tab after practising.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && onProgressPage()) load().then(scan); }, { signal: kaLifetime });

  // The buttons talk to the extension from before a hot reload: take them
  // away, and the new copy adds its own.
  kaLifetime.addEventListener("abort", () => {
    document.querySelectorAll(`[${MARK}="buttons"]`).forEach((el) => el.remove());
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.removeAttribute(MARK));
  });
})();
