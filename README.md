# Leafdeck

A spaced-repetition review app over Obsidian outline trees. You write facts as nested bullets in your vault. Leafdeck schedules them with FSRS, shows one card at a time, and can write quiz questions and short "before you answer" texts with an AI model.

<p>
  <img src="docs/screenshots/card.png" alt="A card shows the question: the branch text" width="260">
  <img src="docs/screenshots/answer.png" alt="The same card after Show, with the leaf text and four grade buttons" width="260">
</p>

A card shows the branch path as the question. Press Show to see the leaf, then grade it Again, Hard, Good or Easy. (The sample leaves are made-up JavaScript facts.)

## Setup

You need Node 26 or newer and an Obsidian vault. Leafdeck keeps your trees as plain markdown files inside the vault, so Obsidian stays the place where you write.

```sh
git clone https://github.com/arozwalak/leafdeck.git && cd leafdeck
npm install
cp .env.example .env                           # then set LEAFDECK_VAULT in .env
mkdir "/path/to/your/vault/Leafdeck"          # the folder for your trees
npm start
```

Open http://127.0.0.1:8787. Each `.md` file in `<vault>/Leafdeck/` is one tree: a `# Title` line, then nested `- bullets`. A bullet with no children is a leaf (one card); a bullet with children is a branch (its text is the question for the leaves below it). The app adds a block id (`^ld-...`) to each bullet the first time it reads a tree file that has been unchanged for 30 seconds. Until then the bullets are not in the queue, so a brand-new file shows "Nothing due" for half a minute. The id is what keeps a leaf's review history when you move or reword it.

## Settings

Leafdeck has no config file of its own. Server settings are environment variables. Seven of them, the study settings, can also be changed in the app without a restart (see below). Three ways to set the environment variables:

- **`.env` file** in the repo folder (easiest). Copy `.env.example` to `.env` and edit it. `npm start` and `npm run snapshot` read it. `.env` is git-ignored, so your paths stay private.
- **The shell**: `LEAFDECK_VAULT=... npm start`. A variable set in the shell wins over `.env`.
- **A launchd service** (macOS): the `EnvironmentVariables` of the plist. See [deploy/README.md](deploy/README.md). A service started with plain `node src/main.ts` does not read `.env`.

If a setting is missing or wrong, the app stops with a message that says what to set. It never guesses a folder.

### The settings screen

The gear in the header of the tree list opens the settings screen. It has these parts.

- **Study** (kept on the server, needs a connection): new leaves a day, the three retention numbers, the longest wait, and the priming switch and its days. A row shows the value, the default, and a Reset link for a value you changed. Save applies the whole section at once, and the next queue call uses it: no restart. Low retention must not be above medium, and medium must not be above high. A saved retention or longest-wait change moves due dates of reviewed leaves at once, because Leafdeck works out every date from your whole grade history.
- A line under the retention note shows, while you type a retention number or the longest wait, how many reviewed leaves would come back sooner or later and how many more or fewer are due now. It saves nothing (`POST /api/settings/preview`).
- **Question types** (a row that opens a read-only screen): the custom types the app understood from your types note, the built-in names, and each skipped section with its reason. See [deploy/README.md](deploy/README.md#custom-question-types).
- **This device** (kept on the phone, works offline): the limit for offline pictures. The tiles or list view of the tree list has its own button in the header.

For each study setting the value comes from three places, in this order: what you saved in the app, then the environment variable (`LEAFDECK_NEW_PER_DAY`, `LEAFDECK_RETENTION_*`, `LEAFDECK_MAX_INTERVAL_DAYS`, `LEAFDECK_PRIMING`, `LEAFDECK_PRIMING_DAYS`), then the built-in default. Reset removes the saved value, so the environment value or the default applies again. Saved values live in the review log database, so the backup covers them. Everything else in the table (paths, port, host, database, AI provider, model, key) stays environment-only, so a wrong value cannot lock you out of the app.

| Variable | Meaning | Default |
| --- | --- | --- |
| `LEAFDECK_VAULT` | Full path of your Obsidian vault (a leading `~` works). | none, required |
| `LEAFDECK_TREES_FOLDER` | Subfolder of the vault that holds the trees. | `Leafdeck` |
| `LEAFDECK_TREES` | Full path of the trees folder. Overrides the two above. | none |
| `PORT` | Port to listen on. | `8787` |
| `LEAFDECK_HOST` | Address to bind. Use `0.0.0.0` only behind a tunnel or proxy that adds login. | `127.0.0.1` |
| `LEAFDECK_DB` | SQLite file with your review history. | `~/.local/share/leafdeck/review-log.db` |
| `LEAFDECK_NEW_PER_DAY` | New leaves that enter the queue each day. Also a study setting in the app. | `10` |
| `LEAFDECK_RETENTION_LOW`, `LEAFDECK_RETENTION_MEDIUM`, `LEAFDECK_RETENTION_HIGH` | How much you want to remember, in percent, for a leaf of difficulty 3 and that yield (see [Tags](#tags)). From 70 to 99. Also study settings in the app. | `85`, `90`, `93` |
| `LEAFDECK_MAX_INTERVAL_DAYS` | The longest wait before a leaf comes back, in days. From 30 to 36500. Also a study setting in the app. | `365` |
| `LEAFDECK_PROVIDER` | AI backend for questions and priming: `ollama` or `claude`. | `ollama` |
| `LEAFDECK_OLLAMA_URL`, `LEAFDECK_MODEL` | Ollama server and model. `LEAFDECK_MODEL` also sets the Claude model. | `http://localhost:11434`, `glm-5.3-flash:cloud` (Claude: `claude-haiku-5-5`) |
| `ANTHROPIC_API_KEY` | API key, needed when `LEAFDECK_PROVIDER=claude`. Keep it in `.env` or the shell, never in the repo. | none |
| `LEAFDECK_PRIMING`, `LEAFDECK_PRIMING_DAYS` | `off` disables priming. Days between showings of one leaf. Also study settings in the app. | on, `7` |
| `LEAFDECK_TYPES_FILE` | Note with custom question types. | `<trees folder>/_config/question-types.md` |
| `LEAFDECK_SNAPSHOT_HOST`, `LEAFDECK_SNAPSHOT_DIR`, `LEAFDECK_BACKUP_STATUS` | Optional backup job (see deploy/README.md). | none |

AI questions and priming text need an [Ollama](https://ollama.com) server on the same machine, signed in for cloud models (`LEAFDECK_OLLAMA_URL`, `LEAFDECK_MODEL`). Without it, cards show as plain recall cards. **The text of a leaf and its ancestor bullets is sent to that model.**

To keep Leafdeck running on macOS, and for the optional backup job, see [deploy/README.md](deploy/README.md).

## Tags

Put tags at the end of a bullet. A tag on a branch applies to everything below it; the closest tag wins.

| Tag | Meaning |
| --- | --- |
| `/y_low`, `/y_medium`, `/y_high` | Yield: how much the fact matters. Higher yield is asked first and kept at a higher retention. |
| `/d_1` to `/d_5` | Difficulty. Each step from 3 adds or removes one point of retention. |
| `/q_why`, `/q_case`, `/q_recall`, `/q_multiple-choice`, `/q_true-or-false` | Allowed question types. `/q_+name` adds to the allowed list instead of replacing it. Custom types: see deploy/README.md. |
| `/p_off`, `/p_on` | Turn the "before you answer" priming screen off or on. |

**How soon a leaf comes back.** The yield sets the target retention (the chance that you still remember it when it comes back): low 85%, medium 90%, high 93%. Difficulty adds one point per step from 3, so `/y_high /d_5` is 95% and `/y_low /d_1` is 83%. The result stays between 83% and 95%. A higher target means shorter waits: after two Good grades in a row, a leaf at 95% comes back after 6 days, at 90% after 14, at 83% after 48. A leaf with no tags is medium and difficulty 3, which is 90%. The numbers are the `LEAFDECK_RETENTION_*` settings. No wait is longer than `LEAFDECK_MAX_INTERVAL_DAYS` (365 days). Leafdeck works out every due date from your whole grade history with the current tags, so a changed tag or setting moves due dates at once, also for leaves you already reviewed.

Indented plain lines under a bullet are its explanation. Leafdeck shows them after the answer, and on the priming screen.

## Offline study

The app keeps a batch on the device: every leaf due in the next 14 days, plus the new leaves of the day, each with its question and priming text. With no connection, or after the login ran out, you study from that batch. Grades wait on the device and go to the server when the app opens, comes back to the front, or the network returns. The tree list shows how many grades wait. The server refuses a grade it already has, so a repeat is safe. Flagging, editing and "Learn 5 more" need the server.

## Pictures

Put a picture under a leaf in Obsidian with a line like `![[closure-scope.png]]` (also `![[name.png|alt text]]`). Leafdeck finds the file by Obsidian's rule: the name can be anywhere in the vault, and a clash goes to the shortest path. It shows the pictures under the explanation after you reveal the answer, and on the "Before you answer" screen. Tap a picture to see it full screen. Needs `LEAFDECK_VAULT`.

The server shrinks each picture to 1200 px on the long side with `sips`, which ships with macOS, and keeps the copy next to the database. Without `sips` (Linux) a picture cannot be shrunk and shows the grey line "cannot be read" until another resizer is plugged into the `ImageResizer` port. SVG and GIF go out as they are. A picture that cannot show gives a grey line on the card with the reason: not found, not downloaded from iCloud yet, too large (over 20 MB), or not saved offline. The study session never stops for it. The app never changes or removes a picture line when it writes an explanation.

For offline study the phone keeps the pictures of the batch, up to a limit that you pick in the settings screen ("Offline pictures", 100 MB by default). Pictures past the limit show the grey line when you are offline.

## Add leaves from a note

With `LEAFDECK_VAULT` set, the tree list has an "Add from a note" button. Pick a markdown note of your vault (the trees folder and dot folders are not offered). The model reads the whole note, so its full text goes to the AI provider you chose, as leaf text does. It proposes leaves for your existing trees, with a parent, new branch names, an explanation, and a flag when a leaf looks like one you already have or contradicts one. The flags are advice: you tick, edit or move each proposal, then press "Add chosen". Nothing is written before that.

A written leaf gets a detail line `From [[note title]]`. Study cards do not show it. A duplicate can replace the leaf you have: that leaf keeps its id and its history. A proposal that you leave unticked stays hidden when you extract the same note again. A proposal is hidden only when the model words it the same way as before. A leaf added under a leaf that has no sub-bullets turns that leaf into a branch, and the screen warns about it.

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
