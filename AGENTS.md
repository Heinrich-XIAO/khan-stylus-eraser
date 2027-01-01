# Agent notes

## Testing on Khan Academy with a logged-in account

Some screens only appear when logged in (for example the "Let's go" start screen on practice pages). To test those, log in with the test account in `.khan-test-account.json` at the repo root. It is gitignored: never commit it, and never print the password in output, commits or PRs.

- Read `email` and `password` from the file; log in at https://www.khanacademy.org/login (the username field takes the email).
- The address is on the reserved `example.com` domain, so password reset is impossible: don't change the password.
- Overlays swallow clicks. Dismiss the cookie dialog ("Strictly Necessary Only") on accounts.khanacademy.org before logging in, and again on www.khanacademy.org. Close the new-account "Reach new Levels!" tour modal, and the donation banner (gofundme iframe), before clicking page buttons. Check with `document.elementFromPoint` that the click will reach the button.

## Anything the user sees

It has to look as if Khan Academy built it. Before you add, move, restyle or reword UI, read `.claude/skills/khan-native-ui/SKILL.md` and follow it, the review included.

## Always release the Android app

The user wants every finished change on their phone without asking for it. Once a change that reaches the app is tested, committed and pushed, release it. `khan-app/bundle.py` puts the extension's background and page scripts into the app, so most changes to the extension count too. Changes to only tests, docs or the extension's own pages don't.

    TOOLS=~/.config/khan-app/tools khan-app/release.sh ~/Downloads/khan-academy-8-5-2.xapk notes.md

- It builds the last commit, so commit and push first. Run the whole test suite before: the phone offers the release as an update right away.
- `notes.md` is a scratch file, not committed: what changed, in words for the user.
- Then install it over the previous release in the emulator with **Update**, and check that the app opens and what you changed works. Start it with `LEAN_RAM_MB=1536`: with less, Android kills the app.
- Never publish the built APK, `key.jks` or `update-key`, and keep the `khan-finger-app` repository private. The script does the rest.
- Tell the user the version, such as `8.5.2-c7001a5`, and that **Update** on the app's home page installs it.
