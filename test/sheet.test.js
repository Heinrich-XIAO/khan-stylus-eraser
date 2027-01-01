// The sheet of daily targets: reading it (sheet.js) and the script in it that writes a cell (sheet/Code.gs).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const S = require("../sheet.js");
const CSV = ",Calculus,Statistics,Calculus Target,Statistics Target,,Notes\r\nInitial,58%,46%,58%,46%,,\"a, \"\"b\"\"\r\nc\"\r\nDec 25,75%,63%,99%,65%,,\r\nDec 26,,,100%,67%,,\r\nDec 27,,,,69%,,";
const at = (month, day) => new Date(2026, month - 1, day, 12).getTime();

test("today's cells, by the course's title", () => {
  const plan = { courses: S.parse(CSV) };
  assert.deepEqual(Object.keys(plan.courses), ["Calculus", "Statistics"]);
  assert.deepEqual(S.today(plan, "AP®︎ Calculus AB", at(12, 25)), { name: "Calculus", now: 75, target: 99 });
  assert.deepEqual(S.today(plan, "AP®︎ Statistics", at(12, 26)), { name: "Statistics", now: null, target: 67 });
  assert.equal(S.today(plan, "AP®︎ Calculus AB", at(12, 27)).target, 100, "blank after its last target");
  assert.equal(S.today(plan, "Biology", at(12, 26)), null);
  assert.equal(S.today(plan, "AP®︎ Statistics", at(3, 1)), null);
  assert.equal(S.today(null, "AP®︎ Statistics", at(12, 26)), null);
});

test("course title matching handles trademarks, slashes, abbreviations, and case-insensitive target headers", () => {
  const csv = ",AP Chemistry,AP Calculus BC,AP Chemistry target,AP Calculus BC Target\r\nInitial,40%,50%,40%,50%\r\n\"Dec 28, 2026\",47%,50%,55%,60%";
  const plan = { courses: S.parse(csv) };
  assert.deepEqual(S.today(plan, "AP®︎ Chemistry", at(12, 28)), { name: "AP Chemistry", now: 47, target: 55 });
  assert.deepEqual(S.today(plan, "AP®︎/College Chemistry", at(12, 28)), { name: "AP Chemistry", now: 47, target: 55 });
  assert.equal(S.today(plan, "AP®︎ Biology", at(12, 28)), null);
  assert.equal(S.today(plan, "AP®︎/College Calculus AB", at(12, 28)), null);
});

test("links", () => {
  assert.equal(S.csvUrl("https://docs.google.com/spreadsheets/d/a-b_1/edit?gid=7#gid=7"), "https://docs.google.com/spreadsheets/d/a-b_1/export?format=csv&gid=7");
  assert.equal(S.csvUrl("https://docs.google.com/spreadsheets/u/1/d/x/edit"), "https://docs.google.com/spreadsheets/u/1/d/x/export?format=csv&gid=0");
  assert.equal(S.csvUrl("https://example.com/spreadsheets/d/x"), null);
  assert.equal(S.isScriptUrl("https://script.google.com/macros/s/AK-1_b/exec"), true);
  assert.equal(S.isScriptUrl("https://evil.example/macros/s/x/exec"), false);
});

test("the script writes the one cell confirmed, and nothing if it changed", () => {
  const set = [];
  const cells = [["", "Calculus", "Calculus Target"], ["Dec 25", "75%", "77%"], ["Dec 26", "", "79%"]];
  const sheet = { getSheetId: () => 0, getDataRange: () => ({ getDisplayValues: () => cells }), getRange: (r, c) => ({ setValue: (v) => set.push([r, c, v]) }) };
  const ctx = vm.createContext({ SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [sheet] }), flush() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: {}, createTextOutput: (t) => ({ setMimeType: () => t }) } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../sheet/Code.gs"), "utf8"), ctx);
  const post = (cell) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ gid: 0, course: "Calculus", day: "12-26", was: null, value: 79, ...cell }) } }));
  assert.ok(post({ was: 70 }).error);
  assert.ok(post({ day: "12-25" }).error);
  assert.ok(post({ course: "Calculus Target", was: 79 }).error);
  assert.ok(post({ value: 790 }).error);
  assert.ok(post({ gid: 3 }).error);
  assert.deepEqual(set, []);
  assert.deepEqual([post({}), set], [{ ok: true }, [[3, 2, "79%"]]]);

  // However the sheet shows its days and percentages, if sheet.js can read them.
  for (const [day, shown] of [["December 26", "75.0%"], ["Dec. 26", "75 %"], ["dec 26", "75.00%"]]) {
    cells[2] = [day, shown, "79%"];
    const { now: was } = S.parse(cells.map((r) => r.join(",")).join("\n")).Calculus["12-26"];
    assert.deepEqual([was, post({ was })], [75, { ok: true }], `${day}, ${shown}`);
  }
  cells[2][1] = "sick";
  assert.ok(post({}).error, "text isn't an empty cell");
});
