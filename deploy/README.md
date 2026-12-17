# Running Leafdeck as a macOS service

For a first setup read the Setup section of the main README. This file covers keeping Leafdeck running with launchd, the optional backup job, and a few settings.

## Install the launchd agents

The `.plist.template` files hold placeholders. Fill them in and load the result (adjust the node path inside if yours is not `/opt/homebrew/bin/node`):

```sh
sed -e "s|__REPO__|$PWD|g" -e "s|__HOME__|$HOME|g" -e "s|__VAULT__|/path/to/your/vault|g" \
  deploy/leafdeck.plist.template > ~/Library/LaunchAgents/dev.leafdeck.server.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.leafdeck.server.plist
```

Set the vault in the plist with `LEAFDECK_VAULT` (the full path of your Obsidian vault). `LEAFDECK_TREES_FOLDER` names the subfolder for the trees (default `Leafdeck`). `LEAFDECK_TREES` is a full path that overrides both. A plist does not expand `~`, so write full paths.

A changed plist needs `launchctl bootout` and then `bootstrap`; `kickstart` does not re-read it.

The service template binds `127.0.0.1`. Set `LEAFDECK_HOST` to `0.0.0.0` only when a tunnel or proxy on another machine must reach it, and only behind a login layer: the app has no login of its own.

## launchd and an iCloud folder

If the vault lives in iCloud Drive, a launchd-spawned `node` can hang on that folder until you answer the macOS prompt "node would like to access data from other apps". Symptom: static files answer at once, but `/api/trees` never returns. The same code run from a shell works, so the code is not at fault. Fix: click Allow once. Full Disk Access is broader and not needed. The grant may reset when Homebrew replaces the node binary on an upgrade.

## Hourly backup (optional)

`dev.leafdeck.snapshot` runs `src/snapshot-main.ts` every hour (and once at load). It makes a consistent copy of the review log with `VACUUM INTO` and uploads it with rsync to a folder on another machine over ssh. The machine must accept your ssh login without a password. The job checks a SHA-256 on the far side, then renames the file into place. A bad checksum deletes the partial file and fails the run.

The job has no default target. Set both variables in the plist, or do not install the agent:

- `LEAFDECK_SNAPSHOT_HOST`: an ssh host name or alias.
- `LEAFDECK_SNAPSHOT_DIR`: a full path of a folder on that host.
- `LEAFDECK_DB` (optional): the review log, as for the app.

Install it like the service, with `leafdeck-snapshot.plist.template` and the extra placeholders `__BACKUP_HOST__` and `__BACKUP_DIR__`.

- Names: `review-log-YYYYMMDDTHHMMSSZ.db`.
- Retention: every snapshot of the last 48 hours, then the newest of each day for 30 days. Files with other names are never deleted.
- Logs: `~/Library/Logs/leafdeck-snapshot.log` and `.err.log` (as set in the template). A failed run exits 1 and writes the error to the err log. Nothing alerts except the stale-backup row below.
- Run once by hand: `LEAFDECK_SNAPSHOT_HOST=... LEAFDECK_SNAPSHOT_DIR=... npm run snapshot`.

### Restore

1. Stop the service: `launchctl bootout gui/$(id -u)/dev.leafdeck.server`.
2. Copy the newest good file back: `scp <host>:<dir>/<name> ~/.local/share/leafdeck/review-log.db`.
3. Delete the stale `review-log.db-wal` and `review-log.db-shm` beside it.
4. Start the service: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.leafdeck.server.plist`.

## Backup freshness alert

The snapshot job writes the time of each good run to `~/.local/share/leafdeck/last-snapshot` (env `LEAFDECK_BACKUP_STATUS`). `GET /api/backup` returns `{ok, lastAt, ageHours}`. `ok` is false when the last good snapshot is older than 3 hours or missing. The tree list in the app shows a red "Backup is stale" row when `ok` is false. A job that fails or stops running makes the marker age, so both cases raise the alert. If you run no backup job, the row shows always; that is expected.

## AI provider

`LEAFDECK_PROVIDER` is `ollama` (default) or `claude`. For Claude set `ANTHROPIC_API_KEY`; `LEAFDECK_MODEL` picks the model (default `claude-haiku-5-5`). A missing key or an unknown provider stops the start with a message. The start line in the log ends with `ai: <provider> <model>`. `GET /api/provider` returns `{provider, model}` and never the key. The leaf text and its ancestor bullets go to the chosen provider. For a launchd service, put `ANTHROPIC_API_KEY` in the plist `EnvironmentVariables` of your own copy; the plist file then holds a secret, so keep it out of git and mode 600.

## Quiz questions

The service asks the Ollama server on this machine, which must be running and signed in for cloud models. Env: `LEAFDECK_OLLAMA_URL` (default `http://localhost:11434`), `LEAFDECK_MODEL` (default `glm-5.3-flash:cloud`). The leaf text and its ancestor bullets leave the machine. If the model fails, the app shows the plain card; see `~/Library/Logs/leafdeck.err.log`.

## Priming

A leaf gets a "Before you answer" screen on its first review, and on its first review after an Again, at most once per 7 days. Only leaves are primed, never branches.

- The text is the leaf's own explanation (indented plain lines under the bullet) if it has one. Otherwise the model writes 2 to 3 sentences of context and the app writes them into the note as indented plain lines (never a sub-bullet). The database keeps only a fingerprint of what the app wrote. While the note still matches it, the text counts as the app's: a reword replaces it, and "Flag this text" deletes it and tells the model to avoid it next time. Once you edit the lines, they are yours and the app never touches them again.
- The app does not write into a note that changed in the last 30 seconds; it skips priming and tries again later.
- Switch off per bullet or branch with `/p_off` (and back on with `/p_on`; the closest tag wins). `LEAFDECK_PRIMING=off` turns it off everywhere. `LEAFDECK_PRIMING_DAYS` sets the gap between showings (default 7).
- API: `GET /api/primer?treeId=&leafId=` returns `{priming, explanation}`; `POST /api/primed` records a showing; `POST /api/flag-priming` flags app-written text.

## New leaves per day

`LEAFDECK_NEW_PER_DAY` sets how many new leaves enter the queue each day. The default is 10. To test with more, add `<key>LEAFDECK_NEW_PER_DAY</key><string>100</string>` to the plist `EnvironmentVariables` and reload the agent.

`GET /api/queue/<tree>?extra=N` raises the day's limit by N. The app's "Learn 5 more today" button sets it; the count lives in the browser's localStorage for the current UTC day.

## API compatibility

An old copy of the page can stay on a phone. Never change the response shape of an existing path; add a new path instead. `/api/queue/<tree>` stays a plain list; `/api/plan/<tree>` carries the waiting count.

## Custom question types

Define extra question types in one note in the vault: `Leafdeck/_config/question-types.md` (env `LEAFDECK_TYPES_FILE` overrides the path). The tree list ignores the `_config` subfolder. One `## Name` section per type, a `- shape:` (`reveal` or `choice`), `- stage:` (`new`, `learning`, `solid`) and `- default:` (`on` or `off`) list, then the AI instruction as plain text. A bullet uses a type with `/q_name` (name in lowercase with dashes).

The service re-parses the note when its modified time changes, so an edit applies on the next card. A read that fails or takes over 3 seconds keeps the last good copy; a missing note means built-in types only. A bad section is skipped and logged. Editing a type's instruction replaces its stored questions on next use. `/api/question` serves only choice types (old pages stay safe); `/api/quiz` serves every type, and a card with a `reveal` field is a reveal card.

To see what the app understood, open the gear (settings) and tap **Question types**. The screen lists each custom type with its tag, shape, stage and default, the built-in tag names, and every skipped section with its reason (a typo no longer hides a type without a word). It is read-only: you edit the note in Obsidian, and the screen shows the change the next time you open it. The server answers `GET /api/question-types` for it. With no connection the screen shows the last list that this device saw.
