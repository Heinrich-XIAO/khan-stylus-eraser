# Agent notes

## Testing on Khan Academy with a logged-in account

Some screens only appear when logged in (for example the "Let's go" start screen on practice pages). To test those, log in with the test account in `.khan-test-account.json` at the repo root. It is gitignored: never commit it, and never print the password in output, commits or PRs.

- Read `email` and `password` from the file; log in at https://www.khanacademy.org/login (the username field takes the email).
- The address is on the reserved `example.com` domain, so password reset is impossible: don't change the password.
- Overlays swallow clicks. Dismiss the cookie dialog ("Strictly Necessary Only") on accounts.khanacademy.org before logging in, and again on www.khanacademy.org. Close the new-account "Reach new Levels!" tour modal, and the donation banner (gofundme iframe), before clicking page buttons. Check with `document.elementFromPoint` that the click will reach the button.

## Anything the user sees

It has to look as if Khan Academy built it. Before you add, move, restyle or reword UI, read `.claude/skills/khan-native-ui/SKILL.md` and follow it, the review included.
