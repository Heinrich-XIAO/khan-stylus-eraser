// Holding on an answer choice picks it; the next taps on it press Check and Next question (content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: EX, ...opts }); try { await fn(h); } finally { await h.close(); } });

// As on the real page: a click anywhere in the row picks, and a second one takes it back.
const PICK = `const b=this.querySelector('button'),on=b.getAttribute('aria-pressed')!=='true';this.parentElement.querySelectorAll('button').forEach((o)=>o.setAttribute('aria-pressed','false'));b.setAttribute('aria-pressed',on);document.querySelector('#answer').value=on?this.dataset.value:''`;
const QUESTION = `<input id="answer" hidden><ul data-widget="radio" style="list-style:none;margin:0;padding:0;width:500px">${[["7", "A"], ["8", "B"]].map(([value, name]) =>
  `<li id="${name}" data-value="${value}" style="height:60px" onclick="${PICK}"><button type="button" aria-pressed="false" aria-disabled="false">${name}</button> ${value} apples</li>`).join("")}</ul>`;
const cfg = { question: QUESTION };

async function press(h, id, ms, { by = 0, ...opts } = {}) {
  const b = await h.page.locator(`#${id}`).boundingBox(), x = b.x + 200, y = b.y + 30;
  await h.pen("mousePressed", x, y, opts);
  await sleep(ms / 2);
  await h.pen("mouseMoved", x + (by || 2), y, opts);
  await sleep(ms / 2);
  await h.pen("mouseReleased", x + (by || 2), y, { force: 0, ...opts });
  await sleep(150);
}
const pressed = (h) => h.page.evaluate(() => [...document.querySelectorAll("li button[aria-pressed=true]")].map((b) => b.textContent).join(""));
const did = async (h) => (await h.log()).filter((l) => /^(check|next)/.test(l));
const onQuestion = (h, n) => until(() => h.page.evaluate((n) => document.querySelector("#text").textContent.startsWith(`Question ${n} `), n), 3000, `question ${n}`);
const openPad = async (h) => { await h.page.click('[data-testid="toggle-drawing-area"]'); await sleep(200); };

for (const pad of ["open", "closed"]) for (const pointerType of ["pen", "mouse"]) run(`${pointerType}, scratchpad ${pad}: hold picks, a tap checks, another goes on`, { cfg }, async (h) => {
  if (pad === "open") await openPad(h);
  await press(h, "A", 700, { pointerType });
  assert.deepEqual([await pressed(h), await did(h)], ["A", []]);
  await press(h, "A", 40, { pointerType });
  assert.deepEqual([await pressed(h), await did(h)], ["A", ["check 7"]]);
  await press(h, "A", 40, { pointerType });
  await onQuestion(h, 2);
  assert.deepEqual(await did(h), ["check 7", "next"]);
  assert.equal(await pressed(h), "");
  assert.deepEqual(await h.strokes(), []);
});

run("after a wrong one a tap presses nothing, and holding another one goes on from there", { cfg }, async (h) => {
  await openPad(h);
  await press(h, "B", 700); await press(h, "B", 40); await press(h, "B", 40);
  assert.deepEqual([await pressed(h), await did(h), (await h.strokes()).length], ["B", ["check 8"], 1]);
  await press(h, "A", 700);
  assert.equal(await pressed(h), "A");
});

run("a tap while the answer is being checked doesn't take the choice back or check twice", { cfg: { ...cfg, postMs: 900 } }, async (h) => {
  await press(h, "A", 700); await press(h, "A", 40); await press(h, "A", 40);
  assert.deepEqual([await pressed(h), await did(h)], ["A", ["check 7"]]);
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await press(h, "A", 40);
  await onQuestion(h, 2);
});

run("on the open scratchpad a tap, a line, and a tap on another choice are still ink", { cfg }, async (h) => {
  await openPad(h);
  await press(h, "A", 40);
  await press(h, "A", 100, { by: 60 });
  await press(h, "A", 700);
  await press(h, "B", 40);
  assert.deepEqual([await pressed(h), await did(h), (await h.strokes()).length], ["A", [], 3]);
  const line = (await h.strokes())[1];
  assert.equal(line.at(-1)[0] - line[0][0], 60, "the whole line");
});

run("with the scratchpad closed a tap picks and takes back as before, and a line opens the scratchpad", { cfg }, async (h) => {
  await press(h, "A", 40); assert.equal(await pressed(h), "A");
  await press(h, "A", 40); assert.deepEqual([await pressed(h), await did(h)], ["", []]);
  await press(h, "A", 100, { by: 60 });
  await until(async () => (await h.strokes()).length === 1, 3000, "the line");
  assert.equal(await pressed(h), "");
});
