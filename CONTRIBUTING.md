# Contributing

Thanks for looking. Leafdeck is a small project; issues and pull requests are welcome.

## Run it

Follow the Setup section of the [README](README.md). `npm test` runs the tests, `npm run check` type-checks.

## How the code is built

- **Test first.** Write one failing test, make it pass, repeat. A test goes at a public seam (a port, a service or an HTTP path), never against a private detail.
- **Ports and adapters.** Core code depends on interfaces in `src/ports/`, never on a concrete adapter. Only `src/main.ts` and `src/snapshot-main.ts` read the environment and wire adapters together.
- **Never change an existing API response.** An old copy of the page can stay cached on a phone. Add a new path instead.
- **No personal data in the repo.** Test leaves are made-up facts about software (JavaScript, Python). Paths and hosts come from settings.
- **Comments** are short, active and about one thing. Write what the code does or why, in plain English.

## Pull requests

Keep one change per pull request. Say what changed and how you checked it. CI must pass: `npm run check` and `npm test`.
