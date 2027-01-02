# The Khan Academy app, with the extension in it

This builds a changed copy of Khan Academy's own Android app, with the [extension](../README.md) in it: draw with a finger, undo with a two-finger tap, talk into the answer field or onto the scratchpad, look back at previous questions, and everything else that works without a computer. The home page has a row at the bottom for the [problem feed](../README.md#problem-feed) and the question history.

It's for your own phone. Don't share the built app: the app is Khan Academy's, and its terms may not allow changing it. The APK and the signing key aren't in this repository.

## Build it

You need the Android SDK (build tools and a platform), JDK 17, and in one folder (`TOOLS`) [apktool](https://github.com/iBotPeaches/Apktool/releases) as `apktool.jar` and [APKEditor](https://github.com/REAndroid/APKEditor/releases) as `apkeditor.jar`. You also need Khan Academy 8.5.2 as an `.xapk` file. The script stops if Khan Academy didn't sign it.

    git archive --prefix=src/ HEAD | tar -x -C /tmp
    TOOLS=~/tools /tmp/src/khan-app/build.sh khan-academy-8-5-2.xapk khan-finger.apk

The first build makes a key in `~/.config/khan-app/key.jks`. Keep it: Android only updates an installed app with one signed by the same key.

## Release it

    TOOLS=~/tools khan-app/release.sh khan-academy-8-5-2.xapk notes.md

This builds the last commit and releases it twice on GitHub:

- As it is, in a private repository (`REPOSITORY`), for the first install on a phone. The script stops if that repository isn't private.
- Encrypted, in a public one (`UPDATES`). The app on your phone offers this one as an update, and needs no account or token to read it.

The first release makes the key for the encrypted ones, in `~/.config/khan-app/update-key`, and every release has it inside. Keep it, and keep it private. Anyone who has it, or one of the built apps, can decrypt them all. If you replace it, install the next release by hand.

## Use it

- It installs beside the official app, as `org.khanacademy.android.finger`. The Play Store doesn't update it.
- **Updates:** when there's a new release, the home page shows **Update available**. Press **Update**. The first time, Android asks you to let the app install apps; go back afterwards, and the update carries on. The app closes when it's done, so open it again. An app built with `build.sh` alone doesn't look for updates.
- **Which version you have:** it's at the end of **Settings** (the gear on the home page), such as "Khan Academy 8.5.2-82f4975 (104969)". The part after the hyphen is the commit it was built from.
- Sign in with **Sign in with another device**: enter the code it shows at khanacademy.org/activate, which can be in the same phone's browser.
- Voice needs MathTex's server to accept the app's origin, `https://khan-app.mathtex.vercel.app` (`lib/guard.server.ts` there).
- **Problem feed:** press **Start** on the home page. The first time, choose a course there; after that, Start goes straight to the next problem.
- **Question history:** press **History** on the home page. It has the questions from the app's exercises and from the feed, and your dictation recordings, which **Download** saves to the phone's Downloads. A question is there once you've typed something, drawn, or used the calculator, also if you go back without checking it. Press an activity, then a question, to see it again: **Replay** or the timeline under it shows how you worked on it, keypad and calculator included, and **Details** how long each try took. **Problem feed** at the top right opens the feed's courses, daily targets and progress.

- **Your computer:** the first time, the app asks to add it. Scan the code that the extension shows, and both have the same history, feed and recordings ([more](../README.md#sync-with-your-phone)). Until then, they stay in the app.

### What's different from the extension

- **Daily targets:** Google doesn't let anyone sign in inside an app, so the app only reads a sheet that anyone with the link can view. To write to it, set up saving with access for **Anyone**, and note that anyone who has that link can then write to the sheet.
- **The problem feed** starts from the home page only. It uses the app's own exercise screen, but doesn't show on exercises you open from a lesson. Those do count in it.
- **Not in the app:** tablet keys, which need the helper on a computer, and the notice about other tabs.
- **The calculator:** Khan Academy leaves it out on phones, so only AP courses have one: [their exam's](../README.md). When a question says "You might need: Calculator", swipe left along the bottom of the screen, where Skip and Check are, to go to it, and right to come back. The two dots show where you are. It starts empty for each question. Other courses have none.

## How it works

Exercises in the app are web pages. `patch.py` makes the app's web view call `KaPatch.java`, which puts the extension's scripts into them and drops the page's `nativeDoodlepad` flag, so that the pencil opens the web scratchpad these scripts work on. `patch.py` counts each change it makes and stops if a new version of the app doesn't match.

`bundle.py` makes those scripts from `manifest.json`: the background script and every page script, each in a scope of its own. A new feature of the extension is in the app after the next build. `shim.js` stands in for Chrome's API, and keeps its storage with the page. What a page can't do, such as calling MathTex's server or Google Sheets, `KaPatch.java` does for it.

The problem feed's exercises are on the app's own screen too: `feed.js` is in them, and asks Java for the next one, which opens by its link. **Start** opens `courses.js`, on a page that's never seen, to find the first one. Without a course, it lists Khan Academy's. A new course's skills are only on its page on the website, which loads unseen for that, with `site.js` added.

Everything you see is the app's own views, not a web page. `SiteActivity.java` has a web view that's never seen, for two pages at `www.khanacademy.org/ka-stylus/`, an address that the app answers itself so that they share the exercises' storage: `courses.html`, and `screens.html` for the question history, the feed's settings and syncing. Their scripts say what to show, as JSON: `screenJson` in `screens.js`. `Screen.java` draws it as rows, in the look of the app's Explore and Settings pages, and calls the page's function for what's pressed. To add a screen, add it to `SCREENS` in `screens.js`. The one thing the page draws itself is the picture of a recorded question, which is a web page, as in the app's exercises. `Question.java` puts that in its screen, with the timeline to replay it on. `Camera.java` is the camera that scans a computer's code.

`FeedRow.java` adds the row to the home page's own view, which it knows by the name Khan Academy gives it. `Updates.java` looks for a new release when the home page opens, and installs it over the app. `Version.java` puts the release into the line with the version in the app's settings. `SyncPrompt.java` asks there, once, to add a computer.

The calculator is Khan Academy's copy of Desmos, which `bluebook.js` loads from its address on Khan Academy's server (`DESMOS`). If that address stops working, the calculator isn't offered: look up the new one on the website, in a question with a calculator. `KaPatch.java` keeps Android's Back gesture off the footer meanwhile.

Khan Academy's dark mode (**Settings**, **Dark mode**) is navy. `Dark.java` makes it near black, and Android's navigation bar with it. `patch.py` sends it every background the app sets. It tells dark mode from light by the colors the app asks for.

For its web pages, such as exercises, Khan Academy has a filter that swaps black and white, which comes once a page has loaded. `Dark.java` uses the same filter on every web page in the app, a recorded question included, but on the web view itself, so that a page is dark from its first moment. Videos, their thumbnails and photos keep their colors. `KaPatch.java` leaves `darkMode=1` out of the address, or both would apply.

`test/browser/app.test.js` runs these bundles in a browser, with a stand-in for the Java part.
