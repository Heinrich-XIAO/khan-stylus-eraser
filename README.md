<p align="center"><img src="icons/logo.svg" width="128" alt="logo"></p>

# Khan Academy Stylus Eraser

Chromium extension: hold the stylus side button (right click), or use the pen's eraser end, to erase on the Khan Academy scratchpad. The previous tool comes back when the pen lifts.

## Install

1. Open `chrome://extensions` (or `helium://extensions`) and turn on Developer mode.
2. Click **Load unpacked** and pick this folder.

## Debug

If it doesn't trigger, run `localStorage.kaStylusEraserDebug = "1"` in the page console and check the `[ka-stylus-eraser]` logs.
