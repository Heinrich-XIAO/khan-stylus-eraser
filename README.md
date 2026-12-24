<p align="center"><img src="icons/logo.svg" width="128" alt="logo"></p>

# Khan Academy Stylus Eraser

Chromium extension: hold the stylus side button (right click), or use the pen's eraser end, to erase on the Khan Academy scratchpad. The previous tool comes back when the pen lifts.

Starting to draw on an exercise with the pen opens the scratchpad if it's closed, and the stroke lands on it. Taps on buttons, answer choices and input fields still work as usual.

While you're answering practice questions, focus mode is on: the left content list closes, the top bars, streak banner and exercise title hide, and the browser goes fullscreen on your first tap or click (browsers only allow fullscreen after one). Each question starts at its top, with room above it for the Mac menu bar and title bar that slide over a fullscreen page. It ends on the summary page. Pressing Esc to leave fullscreen turns it off; a **Focus** button then appears above the Check button to turn it back on.

The tablet's **bottom express key** presses the exercise's confirm button (Check, Next question, Try again, ...), and so does **Enter** on the keyboard. The **top express key** opens or closes the scratchpad, and the **second express key** turns focus mode on or off (on, it makes the whole window fullscreen, since a key press can't make the page fullscreen). macOS ignores the tablet's four express keys, so a small native helper (`native/tablet_buttons.swift`) reads them over HID and passes each press to the extension through native messaging.

## Question history

Every question you answer is kept, as it looked when you answered it: the question, your answer, whether each try was right or wrong, and your scratchpad drawing on top. On your [progress page](https://www.khanacademy.org/profile/me/progress), activity rows that have recorded questions get a **Questions** button that opens that practice. If you practised the exercise more than once that day, the row gets one button per practice, labelled with its start time. Click the extension's toolbar icon to see every recorded session.

Each question also keeps a timeline of everything done on it, with times: when it showed, every scratchpad stroke and the tool it used (pen, eraser, text, undo, color), each shape drawn, changed or erased, each answer click or keystroke, Check and its result, hints, skips, and when the tab was hidden. The history page uses it to split each try into **working it out** (from when the question showed, or the last try's result, to the last answer input before Check) and **entering the answer** (from there to Check), without the time the tab was hidden. A bar shows the tries, strokes and answer inputs over time. Drag the slider, click the bar or press **Replay** to see the drawing as it was at any moment.

The history stays in the browser (the extension's IndexedDB); nothing is uploaded. Only questions answered after installing this version are recorded.

## Install

1. Open `chrome://extensions` (or `helium://extensions`) and turn on Developer mode.
2. Click **Load unpacked** and pick this folder.
3. For the tablet buttons, run `native/install.sh`. It builds the helper and registers it with Chrome and Helium. Then reload the extension.

Loaded unpacked, the extension reloads itself within a second when one of its files changes, and open Khan Academy tabs get the new code without reloading the page. Question history tabs close on a reload. If a change breaks `background.js` or `manifest.json`, fix it and click reload on the extensions page once.

## Debug

If it doesn't trigger, run `localStorage.kaStylusEraserDebug = "1"` in the page console and check the `[ka-stylus-eraser]` and `[ka-history]` logs.
