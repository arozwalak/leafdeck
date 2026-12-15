# Leafdeck

A spaced-repetition review app over Obsidian outline trees. You write facts as nested bullets in your vault. Leafdeck schedules them with FSRS, shows one card at a time, and can write quiz questions and short "before you answer" texts with an AI model.

## Setup

You need Node 26 or newer and an Obsidian vault. Leafdeck keeps your trees as plain markdown files inside the vault, so Obsidian stays the place where you write.

```sh
git clone https://github.com/arozwalak/leafdeck.git && cd leafdeck
npm install
mkdir "/path/to/your/vault/Leafdeck"          # the folder for your trees
LEAFDECK_VAULT="/path/to/your/vault" npm start
```

Open http://127.0.0.1:8787. Each `.md` file in `<vault>/Leafdeck/` is one tree: a `# Title` line, then nested `- bullets`. A bullet with no children is a leaf (one card); a bullet with children is a branch (its text is the question for the leaves below it). The app adds block ids (`^ld-...`) to the bullets on first read.

If a setting is missing or wrong, the app stops with a message that says what to set. It never guesses a folder.

| Variable | Meaning | Default |
| --- | --- | --- |
| `LEAFDECK_VAULT` | Full path of your Obsidian vault (a leading `~` works). | none, required |
| `LEAFDECK_TREES_FOLDER` | Subfolder of the vault that holds the trees. | `Leafdeck` |
| `LEAFDECK_TREES` | Full path of the trees folder. Overrides the two above. | none |
| `PORT` | Port to listen on. | `8787` |
| `LEAFDECK_HOST` | Address to bind. Use `0.0.0.0` only behind a tunnel or proxy that adds login. | `127.0.0.1` |
| `LEAFDECK_DB` | SQLite file with your review history. | `~/.local/share/leafdeck/review-log.db` |
| `LEAFDECK_NEW_PER_DAY` | New leaves that enter the queue each day. | `10` |

AI questions and priming text need an [Ollama](https://ollama.com) server on the same machine, signed in for cloud models (`LEAFDECK_OLLAMA_URL`, `LEAFDECK_MODEL`). Without it, cards show as plain recall cards. **The text of a leaf and its ancestor bullets is sent to that model.**

To keep Leafdeck running on macOS, and for the optional backup job, see [deploy/README.md](deploy/README.md).

## Tags

Put tags at the end of a bullet. A tag on a branch applies to everything below it; the closest tag wins.

| Tag | Meaning |
| --- | --- |
| `/y_low`, `/y_medium`, `/y_high` | Yield: how much the fact matters. Higher yield is asked first and kept at a higher retention. |
| `/d_1` to `/d_5` | Difficulty. |
| `/q_why`, `/q_case`, `/q_recall`, `/q_multiple-choice`, `/q_true-or-false` | Allowed question types. `/q_+name` adds to the allowed list instead of replacing it. Custom types: see deploy/README.md. |
| `/p_off`, `/p_on` | Turn the "before you answer" priming screen off or on. |

Indented plain lines under a bullet are its explanation. Leafdeck shows them after the answer, and on the priming screen.

## Structure

- `src/ports/`: the seams (vault store, review log, scheduler, AI provider, stores).
- `src/adapters/`: concrete implementations behind the ports (files, SQLite, FSRS, Ollama, ssh, memory fakes).
- `src/core/`: framework-free building blocks.
- `src/main.ts`: composition root, the only file that reads the environment for the app. `src/snapshot-main.ts` does the same for the backup job.
- `public/`: the PWA shell (vanilla ES modules, no build step).
- `test/`: `node --test` suites.

## Commands

- `npm test`: run the tests.
- `npm run check`: type-check.
- `npm start`: run the server (`PORT` to change the port).

## Conventions

- Depend on ports, never on concrete adapters, outside the composition root.
- Never change the response shape of an existing API path; add a new path. An old copy of the page can stay cached on a phone.
- Code comments follow ASD-STE100 (Simplified Technical English): short, active, one topic each.

## License

MIT, see [LICENSE](LICENSE).
