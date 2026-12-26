// Lets the extension fill in one mastery cell of this spreadsheet, after you
// confirm it there. README.md says how to set it up.
/** @OnlyCurrentDoc */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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
    const cells = sheet.getDataRange().getDisplayValues();
    const [month, date] = day.split("-").map(Number);
    const col = cells[0].includes(`${course} Target`) ? cells[0].indexOf(course) : -1;
    const row = cells.findIndex((r) => r[0] === `${MONTHS[month - 1]} ${date}`);
    if (col < 1 || row < 1) return answer({ error: "No cell for that course and day." });
    if (cells[row][col] !== (was === null ? "" : `${was}%`)) return answer({ error: "The cell changed since you confirmed." });
    sheet.getRange(row + 1, col + 1).setValue(`${value}%`);
    SpreadsheetApp.flush();
    return answer({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
