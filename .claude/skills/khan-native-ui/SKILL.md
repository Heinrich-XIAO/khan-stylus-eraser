---
name: khan-native-ui
description: Make any UI this extension adds look as if Khan Academy built it, and prove it with reviewers. Use whenever you add, move, restyle or reword something the user sees in this repo - a button, bar, popover, notice, tooltip, icon, link, an extension page (feed.html, viewer.html), or its wording - even if the request doesn't mention looks.
---

# Khan Academy's look

Everything the extension shows must be indistinguishable from Khan Academy's own UI. Existing surfaces passed that review in December 2026; new ones have to as well.

## 1. Reuse before you style

- On Khan Academy's pages: `ui.js` (`KaUI.css`, `KaUI.icon(name)`, `KaUI.footerSlot()`), inside a shadow root. It has `.primary`, `.secondary`, `.tertiary`, each with `.small`, and `.icon-button`, `.banner`, `.popover`, `.tip` and the range slider.
- On the extension's own pages: the styles in `feed.html` and `viewer.html`, with the bundled Lato.
- A new control goes in `ui.js` only once two places need it. A new icon comes from [Phosphor](https://phosphoricons.com) (MIT), which Khan Academy uses. No emoji.
- If Khan Academy has the element, measure it (step 3) instead of guessing. If it doesn't, build it from the nearest thing it has.

## 2. Rules

**Place**
- Put it where Khan Academy would, in its layout: the exercise's footer beside Skip and Check, the end of the streak strip, beside a course's title, on an activity's subtitle line. Nothing floats over the page if it has a slot. Notices and popovers are the exception.
- One filled blue button per view. Where Khan Academy already has one (Check, Let's go, the streak strip's), yours is secondary.
- Don't move, cover or resize Khan Academy's own elements. React may remove yours: put it back.
- Wait until the page has loaded, so that nothing shows over a spinner. z-index 1070: over its popovers (1060), under its dialogs (1080).

**Style** (`ui.js` is the source; these are for judging)
- Lato. Ink `#21242c`, muted `#5f6167`, blue `#1865f2`, pressed `#1b50b3`, tint `#edf3fe`, hairline `#dbdcdd`, button border `#909296`. Progress is purple, `#9059ff`.
- Radius 4px, never pills. Buttons are 40px high, or 32px in strips. Only popovers have a shadow. Banners are flat, with a 6px stripe at the left.
- A strip is a row of the page's own column, in the streak strip's place (`stripSlot` in `feed.js`), never `position: fixed` over it: the page then makes room by itself. Strips are 57px high, and their content is at most 1200px wide. The footer is 66px.
- Lists are its activity table: a pale header in small capitals, 71px rows, hairlines, numbers at the right.
- Something that folds has a chevron that flips.
- One track per slider or progress bar, with every mark on it. Blue is for the knob only.

**Words**
- Sentence case, short, for a student. Use its terms: "Course mastery: 12%", "Correct/total problems", "You got 2 of 4 correct".
- Times are "1:33 p.m." and dates "Dec 28, 2026 at 1:33 p.m.".
- No developer terms, internal metrics or event-log wording. Say it encouragingly: "Kept going after a low score", not "Stopped after". Setup that few people need folds away.

**Never** put Khan Academy's logo, or its search or account menu, on the extension's own pages: they aren't Khan Academy's. Tell reviewers it's on purpose.

**Traps**
- Khan Academy's reset beats `:host` rules: font and margin there need `!important`.
- A control that moves or is renamed breaks other lists: `INTERACTIVE` in `content.js` (what a pen tap may press), `FILES` in `test/browser/harness.js`, `manifest.json`.
- Don't give a table's header the class of its rows (`.row`).
- A label that changes usually has a test and a line in `README.md`.

## 3. See it on the real site

The test fixture doesn't look like Khan Academy. `khan.js`, beside this file, opens the real site with the repo's test account (see `AGENTS.md`):

```sh
K=.claude/skills/khan-native-ui/khan.js
node $K login                                      # once; the profile is kept in $KA_UI_DIR
node $K measure <url> '<selector>' ...             # Khan Academy's own element: size, styles, and what hover changes
node $K pair <url> <name> [--click '<selector>']...  # <name>-plain.png and <name>-ours.png, taken together
```

For states that take more steps, `require` it and use `open`, `clear` and `shots`. Capture every state you changed: rest, hover, open, loading, empty, error, a long title, a narrow window.

- Compare `plain` and `ours` from the same machine only. Text sits a pixel differently on a Mac and on Linux.
- Work on a copy of the repo until it's done. The user's browser reloads the extension whenever a file changes.
- The user asked for browsers and tests to run on fedora-desktop, not on the Mac: rsync the copy there with `.khan-test-account.json`, `chmod 700` the folder, and delete all of it at the end.
- Answering questions changes the test account's progress. Say so in your report.

## 4. Review until they agree

Look at the screenshots yourself first and fix what you see. Then start a reviewer with the Agent tool: `model: opus`, `effort: medium`, `run_in_background: false`. The user asked for these reviewers, so no need to ask again. Use two when you changed both Khan Academy's pages and the extension's own.

Give it the folders with the native and our screenshots, what each one shows, and this:

> You are a strict visual design reviewer. A browser extension adds UI to Khan Academy. The goal is that it is indistinguishable from something Khan Academy designed and built. Say NOT YET if one of its designers would spot it as foreign; don't approve out of politeness, and don't invent nitpicks. Only read images. View every one at full size. For each surface give PASS or FAIL; for a FAIL, the exact mismatch against a named native screenshot and a concrete fix. Separate blocking from optional taste. End with one line: VERDICT: INDISTINGUISHABLE or VERDICT: NOT YET.

- State known facts neutrally (the missing logo, what is Khan Academy's own, test data). Don't tell it what to conclude.
- Fix what blocks and take cheap optional points. If a finding is about Khan Academy's own UI, show it with a `pair`.
- Next round: a fresh reviewer, with the earlier findings to check. If only a screenshot was wrong, send the new one to the same reviewer.
- Done means INDISTINGUISHABLE for every surface you changed. Report anything they didn't see, such as hover or narrow windows.

## 5. Finish

Run the whole test suite. A failure in a timing test under load counts as load only if it passes alone, several times. Update `README.md`, and `ui.js` and this file if Khan Academy's design has changed.
