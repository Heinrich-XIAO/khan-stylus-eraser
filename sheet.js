// The learner's own Google Sheet of daily mastery targets. The header row has
// a column per course ("Calculus") and one for its target ("Calculus Target");
// column A has the day ("Dec 26"). background.js fetches it; feed.js and
// feed-page.js read the plan it stores:
//   plan  { url, at, error, courses: { Calculus: { "12-26": { from: 75 | null, now: 76 | null, target: 79 } } } }
// from is where the day starts: the last mastery filled in before it.
const KaSheet = (() => {
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

  function csvUrl(url) {
    const m = String(url).match(/^https:\/\/docs\.google\.com\/spreadsheets\/((?:u\/\d+\/)?d\/[\w-]+)/);
    return m && `https://docs.google.com/spreadsheets/${m[1]}/export?format=csv&gid=${gidOf(url)}`;
  }
  const gidOf = (url) => +(String(url).match(/[#&?]gid=(\d+)/)?.[1] ?? 0);
  const isScriptUrl = (url) => /^https:\/\/script\.google\.com\/macros\/(?:u\/\d+\/)?s\/[\w-]+\/exec$/.test(url);

  function cells(csv) {
    const rows = [[]];
    for (const [, quoted, plain, end] of csv.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
      rows.at(-1).push((quoted?.replaceAll('""', '"') ?? plain).trim());
      if (end === "") break;
      if (end !== ",") rows.push([]);
    }
    return rows;
  }

  const dayOf = (now) => { const d = new Date(now); return `${d.getMonth() + 1}-${d.getDate()}`; };
  function dayIn(label) {
    const m = label.match(/^([a-z]{3})[a-z]*\.? (\d{1,2})$/i), month = MONTHS.indexOf(m?.[1].toLowerCase());
    return month < 0 ? null : `${month + 1}-${+m[2]}`;
  }
  const percent = (text = "") => { const m = text.match(/^(\d+(?:\.\d+)?)\s*%$/); return m ? +m[1] : null; };

  function parse(csv) {
    const [head, ...rows] = cells(csv);
    const courses = {};
    head.forEach((name, at) => {
      const targetAt = name && head.indexOf(`${name} Target`);
      if (!name || targetAt < 0) return;
      // Once a course has got to its last target, the days after it are blank.
      let target = null, from = null;
      courses[name] = {};
      for (const row of rows) {
        const day = dayIn(row[0]);
        target = percent(row[targetAt]) ?? target;
        const now = percent(row[at]);
        if (day) courses[name][day] = { from, now, target };
        from = now ?? from;
      }
    });
    return courses;
  }

  // Today's cells for a course, found by its title: "AP Calculus AB" is Calculus.
  function today(plan, title, now) {
    const name = Object.keys(plan?.courses ?? {}).filter((n) => title.toLowerCase().includes(n.toLowerCase())).sort((a, b) => b.length - a.length)[0];
    const cell = name && plan.courses[name][dayOf(now)];
    return cell && cell.target !== null ? { name, ...cell } : null;
  }

  return { csvUrl, gidOf, isScriptUrl, parse, today, dayOf };
})();

if (typeof module !== "undefined") module.exports = KaSheet;
