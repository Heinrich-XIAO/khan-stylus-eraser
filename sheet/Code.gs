// Lets the extension fill in one mastery cell of this spreadsheet, after you
// confirm it there. README.md says how to set it up.
/** @OnlyCurrentDoc */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// The same ways to write a day and a percentage as the extension reads (sheet.js).
function isDay(label, month, date) {
  const m = label.match(/^([a-z]{3})[a-z]*\.? (\d{1,2})$/i);
  return !!m && MONTHS.indexOf(m[1].toLowerCase()) === month - 1 && Number(m[2]) === date;
}
function percent(text) {
  const m = text.match(/^(\d+(?:\.\d+)?)\s*%$/);
  return m ? Number(m[1]) : null;
}

// { gid, course: "Calculus", day: "12-26", was: 75 | null, value: 79 }
function doPost(e) {
  const answer = (result) => ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  const { gid, course, day, was, value } = JSON.parse(e.postData.contents);
  if (!Number.isInteger(value) || value < 0 || value > 100) return answer({ error: "Not a percentage." });
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets().find((s) => s.getSheetId() === gid);
    if (!sheet) return answer({ error: "That tab isn't in the spreadsheet." });
    const cells = sheet.getDataRange().getDisplayValues().map((r) => r.map((c) => c.trim()));
    const [month, date] = day.split("-").map(Number);
    const col = cells[0].includes(`${course} Target`) ? cells[0].indexOf(course) : -1;
    const row = cells.findIndex((r) => isDay(r[0], month, date));
    if (col < 1 || row < 1) return answer({ error: "No cell for that course and day." });
    if (was === null ? cells[row][col] !== "" : percent(cells[row][col]) !== was) return answer({ error: "The cell changed since you confirmed." });
    sheet.getRange(row + 1, col + 1).setValue(`${value}%`);
    SpreadsheetApp.flush();
    return answer({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
