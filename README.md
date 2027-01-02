<p align="center"><img src="icons/logo.svg" width="128" alt="logo"></p>

# Khan Academy Stylus Eraser

Chromium extension: hold the stylus side button (right click), or use the pen's eraser end, to erase on the Khan Academy scratchpad. The previous tool comes back when the pen lifts. A double right click (two quick taps with the side button held) is Undo; holding the second press opens a history menu to scrub or step back and forward through your current scratchpad.

Starting to draw on an exercise with the pen opens the scratchpad if it's closed, and the stroke lands on it. In focus mode the mouse and a finger do the same, except that a finger scrolls a question taller than the screen. Taps on buttons, answer choices and input fields still work as usual, and a press just beside an answer field, or while the pointer is moving towards one, doesn't open the scratchpad.

Khan Academy's **Drawing controls** menu (pen, text, eraser, color, Undo) no longer opens by itself with the scratchpad. The arrow beside the pen button opens it. Erasing and Undo with the stylus work with the menu open or closed: `pad.js` reads the tool and calls Undo in the page's React state. If a change to the site breaks that, the menu opens by itself again and the extension presses its buttons.

To move part of your drawing, draw a loop around it and hold the pen still for half a second at the end. Every stroke and note the loop touches is selected. Drag the selection to move it, drag a corner to resize it, or press **Duplicate** for a copy. Each of these is one step for Khan Academy's Undo. A tap outside the selection ends it. A loop with nothing in it stays a drawing, and so does one whose selection you didn't use, such as a circle around an answer. The mouse and a finger can do the same.

While you're answering practice questions, focus mode is on: the left content list closes, and the top bars, streak banner and exercise title hide. It never makes the browser fullscreen; do that yourself if you want it. Each question starts at its top, with room above it for the Mac menu bar and title bar that slide over a fullscreen page. While those bars are there, the whole page moves down by as much as they cover. It ends on the summary page. The tablet's second express key turns it off; a full-screen icon then appears at the bottom, left of Skip and Check, to turn it back on.

While the scratchpad is open, a tap on a button such as **Show Calculator** or **Hide Calculator**, or on something that unfolds in the question, such as **AP Chemistry equations and constants**, or on **Get another hint**, goes through to it. The scratchpad's grid leaves a gap around those buttons, so you can see which ones they are. A line drawn across the button is still a line.

For more room, press **Add space** at the bottom of the open scratchpad. Each press makes it half a screen longer and scrolls there. On a phone, drag up with two fingers past its end instead. Your drawing stays where it is, and the next question starts at the usual size.

If the page moves while you draw, because something above the question comes or goes, the line keeps its shape and its place beside the question.

Khan Academy's **Start over** button (the round arrow) says "Don't give up yet!" while the set can still make you proficient, and only lets you keep going. The extension adds **Start over** there, as in the dialog you get after two mistakes: the set starts again with new questions, and is a new practice in the question history.

Once you move on to the next question in a set, the back arrow in the exercise's footer (**Previous question**) shows the one before it: the question, your answer, your drawing and its step-by-step solution, even if you never opened it. Its arrows go to the earlier ones. **Esc** or **Close** returns to where you were.

In AP courses, **Show Calculator** opens the calculator of that course's exam instead of Khan Academy's: Desmos with College Board's settings, in a window like the one in Bluebook, the exam's app. You can drag it by its bar and resize it by its corner; on a phone it fills the screen. It's empty again for the next question. A question that has no calculator on Khan Academy still has none, as in the exams' parts without one. In the [Android app](khan-app/README.md), you swipe along the bottom of the screen to get to it.

| Course | Calculator, as in the 2027 exam |
| --- | --- |
| Statistics, Calculus AB and BC, Precalculus | Graphing |
| Chemistry, Physics 1, 2 and C | Graphing and scientific, with a switch |
| Biology, Environmental Science | Scientific |
| Macroeconomics, Microeconomics, Business | Four-function |

In AP Statistics, exercises, quizzes and tests have a **Show Z-table** button beside **Show Calculator**. It opens Table A of the AP exam's formula sheet, laid out as it's printed there, in a window you can drag. The row and column of the number you point at are highlighted. The window stays open from one question to the next.

To answer a multiple-choice question without closing the scratchpad, hold the pen still on an option for half a second: that picks it. Tap the same option to press **Check**, and once more for **Next question** if it was right. If it was wrong, hold another one. The mouse, a finger and a closed scratchpad work the same way.

The tablet's **bottom express key** presses the exercise's confirm button (Check, Next question, Try again, ...), and so does **Enter** on the keyboard. The **top express key** opens or closes the scratchpad, and the **second express key** turns focus mode on or off. macOS ignores the tablet's four express keys, so a small native helper (`native/tablet_buttons.swift`) reads them over HID and passes each press to the extension through native messaging. The keys do nothing while another app is in front.

## On an Android phone

The extension also runs on a phone, in a browser that takes Chrome extensions, such as [Titanium](https://github.com/jqssun/android-titanium-browser). There you use a finger and your voice instead of the stylus:

- **Draw** on the question with one finger: the scratchpad opens, and the line lands on it.
- **Undo** with a two-finger tap. **Scroll** a long question with two fingers while the scratchpad is open. Keep going past the end for more room to write.
- **Answer** by tapping the answer field, with the scratchpad open or closed, and then using Khan Academy's keypad or your voice.
- **Talk** by turning on the microphone button, which on a phone is above the footer, or above the keypad while that's open. Speech goes into the answer field if you tapped it last, and otherwise on the scratchpad.

To install it, download the repository as a ZIP file, extract it, open `chrome://extensions`, turn on Developer mode, tap **Load unpacked** and pick the folder. The question history, the problem feed's progress and its settings stay in each browser, so the phone has its own. The tablet's express keys need a computer.

To have the same inside Khan Academy's own Android app, see [`khan-app/`](khan-app/README.md).

## Dictation

Press the microphone button at the bottom of an exercise, left of Skip and Check, and say math. Whenever you pause for about a second, what you said is written, and it keeps listening for more, on the next questions too. Press the button again to turn it off. The tablet's **third express key** does the same. If you were in the answer field, it's typed there. Otherwise it's written on the scratchpad as a typeset line, under the last one you dictated or else under the question.

The microphone also turns off when you leave the tab, after half a minute with no question showing, and with Escape, which drops what you were saying. To say one thing only, hold **Space** and let go at the end.

- It writes what you said and never solves or simplifies it. "Next line" starts a new line.
- On the scratchpad you can edit by voice: "scratch that", "make it cubed instead of squared", "delete line 2". In an answer field you can only add.
- To change one line, hold your finger on it. It's highlighted while you talk: "make it cubed" changes that line, and other math replaces it. Let go to end.
- A dictated line behaves like a pen stroke. The eraser, the lasso, Undo (one step per take) and the question history all work on it.
- A note above the button shows what was heard. Its dot is amber when a word could have meant something else.
- A short tap of Space is still a space. Space keeps its usual job in scratchpad notes and on buttons reached with the keyboard.

This is the core of [MathTex](https://github.com/Heinrich-XIAO/mathtex). What you say goes to MathTex's server, which has it transcribed (its README says by whom) and makes the LaTeX. The question's text goes along, only as a hint for the notation. Silence while the microphone is on isn't sent, and nothing is recorded while it's off. Anything else it hears while on is sent, such as someone talking beside you. The browser asks for the microphone the first time, and keeps it open for 20 seconds after Space so that the next one starts at once.

Every take is also kept in the browser, for benchmarks: its sound, what was heard, the lines before it and the edits that came back, or the error. Cancelled takes and silence aren't. The question history page (the toolbar icon) has a **Dictation recordings** row that downloads them all as one `.tar`, with a WAV file for each take and `takes.json`, or deletes them. `takes-db.js` has the format.

`dictate-core.js` holds the parts that don't touch the page. `mathjax/` is MathJax 3.2.2 (`es5/tex-svg.js`, Apache 2.0), loaded into a tab only once you dictate there.

## More than one tab

When you open Khan Academy while another tab already has it, the new tab says so in its bottom left corner. **Go to that tab** switches to the other one (the last used, if there are several) and leaves this one open. The **×** puts the notice away for as long as the tab is open. It also goes when you come back to the tab after closing the others.

## Problem feed

One set of problems after another, picked for you, that stops by itself when you reach today's target. Press **Start the problem feed** on a course's page, on an exercise page to start at that exercise, or anywhere outside videos, articles and tests once it knows your courses. If a feed is already open, an exercise page offers both **Start new feed on this exercise** and **Continue previous feed**. Pressing **Start** or **Continue** on the page of a course the feed doesn't take from yet adds that course. Everything happens on the normal exercise pages, so mastery, the scratchpad, focus mode, the express keys and the question history work as usual. A strip on top, where Khan Academy has its streak, shows what this set is, how much of today's goal is done, and about how much work is left.

- **Starting from a quiz:** when you start a quiz, the feed starts by itself at that quiz, then goes on with your skills. If the feed was on a skill, that one comes back after the quiz. Unit tests and course challenges don't start it.
- **What comes next:** the skill you left unfinished last time, then the next one in your course. After that, some sets are a **review** of a skill you haven't touched for a week, or **something different** from a later unit. **Swap** skips a set you haven't started, up to three times a session.
- **After a set under 70%:** it offers one easier skill from the same unit, then the missed one again. If the misses were slips, go straight back to it instead. Missed twice, it waits and opens the next session.
- **Bonus question:** after a single miss, Khan Academy offers one. Right, it counts with the set; missed, it doesn't make the set worse.
- **Naming mistakes:** when you correct a wrong number, the feed compares the two and says what happened if it's clear: wrong sign, decimal point off, upside down, digits swapped, off by one, a factor of 2, or rounding.
- **At the end:** it lists what you can now do and what's still open.

The feed says how a set went and what's next on Khan Academy's summary, after **Show summary**. After a perfect set, its bar takes the place of the summary's own; after a miss it sits above it, so **Try again** stays in reach.

Between two sets, the bottom express key and Enter press the feed's main button. The next skill opens without a page load; going back to a skill you've already opened loads the page.

The **Problem feed** page (linked from the question history) has the courses, the daily targets, and your last sessions. **Practice habits** there says whether it's working: how often you keep going after a bad set and after a good one, how many bad ones you put right later, and how much you remember a week on. All of it stays in the browser, except the cells you choose to write to your sheet.

`feed-core.js` holds the decisions.

### Daily targets from a Google Sheet

The targets come from your own sheet: days in column A (`Dec 26`), and for each course a column with its mastery and one with its target, such as `Calculus` and `Calculus Target`. A course belongs to the column whose name is in its title. Paste the sheet's link on the **Problem feed** page, under **Connect a Google Sheet**. The browser must be signed in to a Google account that can open it. The feed reads the sheet again before each set, and the **Problem feed** page whenever you open or return to it and every minute while it shows.

- **Mastery** is Khan Academy's: the share of the course's skills at proficient or mastered, by the levels on its page. Sets done since then are added as an estimate until the page shows again.
- **Lessons and videos:** clicking a Related content video or article under a problem opens it in the same tab as part of the feed instead of a new tab; a brand-new skill asks **Do you know how to solve this?** right above its first question, which you can read before you choose **Watch video** (or **Read article**) or **I know this**. Answering the question puts the offer away too. After a low score, the sheet offers the lesson again. On any video or article page, the feed strip stays on top with a **Back to problem** button, active watching counts toward the session's time, and the session won't time out while you watch.
- **Today's bar** has a section for each course, as wide as its share of the skills you need today: with 1 in Calculus, 5 in Chemistry and 3 in Statistics, more than half of it is Chemistry. Each section fills in its own color over the gray track as you do its skills, and under it are the numbers, such as `Chemistry 2/5`, with the course you're on in bold.
- **Today's percentage** is for all of them together. It runs from the mastery each course had when the day started (0%) to today's targets (100%), and only what you do today moves it. The sheet's cells for earlier days don't matter, filled in or not. If you haven't practised yet when you first open the course's page that day, the day starts at what the page shows. It goes up with each question you get right first time. Khan Academy counts whole skills, so a set takes its part back at the second miss, or if it ends without making its skill proficient.
- **Work left** is the skills still missing times your pace, which is the time really worked per skill made proficient over your last 30 sets. It goes down only while you work (see below). The first few sets lean on a guess.
- A course that has reached its target isn't dealt again that day, unless you press **Keep going**. Without a target the feed doesn't stop by itself.

Writing your mastery back into today's cell is optional, and asks you every time:

1. In the sheet, open **Extensions > Apps Script** and replace the code with `sheet/Code.gs`.
2. Press **Deploy > New deployment**, type **Web app**, execute as **Me**, access **Only myself**, and authorize it.
3. Paste the web app link, which ends in `/exec`, on the **Problem feed** page, under **Google Sheet settings**.

After **Done**, the feed then offers to write what the course's page shows. The Problem feed page has a button for each course. If the cell changed since you were asked, nothing is written.

## Time worked

The question history and the feed's clock count work the same way (`work.js`). A short pause between two things you do (writing, typing, clicking) is thinking, and counts. A longer pause is idle, and doesn't count at all, its first seconds included. On a question, over 10 seconds is idle, or over 20 seconds before the first thing you do on it, as you have to read it. On articles and videos, the feed's clock allows 30 seconds. Time with the tab hidden never counts. Neither does scrolling or moving the pointer without pressing.

## Question history

Every question you answer in an exercise, quiz or test is kept, as it looked when you answered it: the question, your answer, whether each try was right or wrong, and your scratchpad drawing on top. On your [progress page](https://www.khanacademy.org/profile/me/progress), activity rows that have recorded questions get a **Questions** link that opens that practice. If you practised the exercise more than once that day, the row gets one link per practice, labelled with its start time. Click the extension's toolbar icon to see every recorded session.

Each question also keeps a timeline of everything done on it, with times: when it showed, what the calculators had in them (the graphing one's graph, formulas and tables, the scientific and four-function ones' lines, the financial ones' fields, and the values they worked out) as you typed and moved them, with their windows, which the history page shows again exactly as they looked and where you dragged them, the Z-table with the numbers you pointed at, the mouse, every scratchpad stroke and the tool it used (pen, eraser, text, undo, color), each shape drawn, moved, changed or erased, each answer click or keystroke, Check and its result, hints, skips, and when the tab was hidden. The history page uses it to split each try into **working it out** (from when the question showed, or the last try's result, to the last answer input before Check) and **entering the answer** (from there to Check), counting only time really worked. A track shows the tries (idle time is left blank), strokes and answer inputs over time. Drag its knob, click the track or press **Replay** (4 times as fast) to see the question as it was at any moment: strokes and erasing as they were drawn, your answer as you entered it, the part of the page on screen, and the calculator.

The history stays in the browser (the extension's IndexedDB) and isn't uploaded, unless you turn on [sync](#sync-with-your-phone). Only questions answered after installing this version are recorded.

## Sync with your phone

The question history, the problem feed and the dictation recordings can be the same in your browser and in the [Android app](khan-app/README.md). You can stop a feed at your desk and carry on with it in bed.

1. On the computer, open the question history (the extension's button in the toolbar) and press **Connect**. It shows a code.
2. On the phone, press **Scan code** when the app asks to add your computer. Later it's under **History**, then **Sync with your computer**.
3. Point the phone at the code.

The devices don't have to be on at the same time. Each sends what's new while a Khan Academy page is open: a checked answer after a few seconds, a question you're still working on once you pause for 20 seconds. Each looks for news every 30 seconds. If you're offline, it goes on later. If you changed the same thing on both, the later change counts. Deleting a practice deletes it everywhere.

To connect one more device, press **Add another device** on the **Sync** page of a connected one. **Stop syncing** there is for all devices: each keeps what it has, and the server's copy is deleted.

What's synced passes through MathTex's server (`/api/sync` there), encrypted. The key is only in the code, so the server can't read anything, but anyone who scans the code can see your history. The server holds up to 200 MB, and a single question or recording over about 3 MB may be sent without its timeline or not at all.

## Install

1. Open `chrome://extensions` (or `helium://extensions`) and turn on Developer mode.
2. Click **Load unpacked** and pick this folder.
3. For the tablet buttons, run `native/install.sh`. It builds the helper and registers it with Chrome and Helium. Then reload the extension.

Loaded unpacked, the extension reloads itself a second or two after its files change (once they stop changing, so a `git pull` is taken in whole), and open Khan Academy tabs get the new code without reloading the page. Question history tabs close on a reload. If a change breaks `background.js` or `manifest.json`, fix it and click reload on the extensions page once.

## Look

What the extension adds to a page is meant to look like Khan Academy's own. `ui.js` has the shared buttons, banner, popover and tooltip, with sizes and colors measured on the site in December 2026. When Khan Academy changes its design, that's the file to update. The icons are [Phosphor](https://phosphoricons.com) (MIT), which Khan Academy uses too, and `fonts/` is Lato (SIL Open Font License), for the extension's own pages.

## Tests

`node --test --test-concurrency=2` runs everything. The tests in `test/browser` run the extension in Chromium against a small imitation of Khan Academy (`khan-fixture.js`), with no network. They need `playwright-core` and a Chromium build, found by themselves or given with `PLAYWRIGHT_CORE` and `CHROME`, and are skipped without them.

## Debug

If it doesn't trigger, run `localStorage.kaStylusEraserDebug = "1"` in the page console and check the `[ka-stylus-eraser]` and `[ka-history]` logs.
