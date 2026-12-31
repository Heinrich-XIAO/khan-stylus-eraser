# The Khan Academy app, with finger and voice input

This builds a changed copy of Khan Academy's own Android app. In exercises, it has what the extension does on a phone: draw with a finger, undo with a two-finger tap, and talk into the answer field or onto the scratchpad. The home page has the [problem feed](../README.md#problem-feed), in a row at the bottom.

It's for your own phone. Don't share the built app: the app is Khan Academy's, and its terms may not allow changing it. The APK and the signing key aren't in this repository.

## Build it

You need the Android SDK (build tools and a platform), JDK 17, and in one folder (`TOOLS`) [apktool](https://github.com/iBotPeaches/Apktool/releases) as `apktool.jar` and [APKEditor](https://github.com/REAndroid/APKEditor/releases) as `apkeditor.jar`. You also need Khan Academy 8.5.2 as an `.xapk` file. The script stops if Khan Academy didn't sign it.

    git archive --prefix=src/ HEAD | tar -x -C /tmp
    TOOLS=~/tools /tmp/src/khan-app/build.sh khan-academy-8-5-2.xapk khan-finger.apk

The first build makes a key in `~/.config/khan-app/key.jks`. Keep it: Android only updates an installed app with one signed by the same key.

## Use it

- It installs beside the official app, as `org.khanacademy.android.finger`. The Play Store doesn't update it.
- Sign in with **Sign in with another device**: enter the code it shows at khanacademy.org/activate, which can be in the same phone's browser.
- Voice needs MathTex's server to accept the app's origin, `https://khan-app.mathtex.vercel.app` (`lib/guard.server.ts` there).

- **Problem feed:** press **Start** on the home page. The first time, open a course there and press **Start the problem feed**; after that, Start goes straight to the next problem. The feed's progress stays in the app, apart from the browser's. It has no daily targets from a Google Sheet, doesn't name mistakes, and keeps no question history.

## How it works

Exercises in the app are web pages. `patch.py` makes the app's web view call `KaPatch.java`, which puts the extension's scripts (`bundle.sh`) into them and drops the page's `nativeDoodlepad` flag, so that the pencil opens the web scratchpad these scripts work on. `shim.js` takes the place of the extension's background page. `patch.py` counts each change it makes and stops if a new version of the app doesn't match.

The app's exercise screen goes to no page but its exercise, so the feed has a screen of its own, `FeedActivity.java`: Khan Academy's website, signed in with the app's cookies. `feed-shim.js` keeps the feed's state in the page's storage. `FeedRow.java` adds the row to the home page's own view, which it knows by the name Khan Academy gives it.
