import { mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";

import { FileNoteSource } from "./adapters/files/file-note-source.ts";
import { FilePictureCache } from "./adapters/files/file-picture-cache.ts";
import { FilePictureSource } from "./adapters/files/file-picture-source.ts";
import { SipsImageResizer } from "./adapters/sips/sips-image-resizer.ts";
import { FileVaultStore } from "./adapters/files/file-vault-store.ts";
import { FileBackupStatus } from "./adapters/files/file-backup-status.ts";
import { FileQuestionTypeSource } from "./adapters/files/file-question-type-source.ts";
import { ClaudeProvider } from "./adapters/claude/claude-provider.ts";
import { OllamaProvider } from "./adapters/ollama/ollama-provider.ts";
import { SqlitePrimingStore } from "./adapters/sqlite/sqlite-priming-store.ts";
import { SqliteSettingsStore } from "./adapters/sqlite/sqlite-settings-store.ts";
import { SqliteSettledStore } from "./adapters/sqlite/sqlite-settled-store.ts";
import { SqliteQuestionStore } from "./adapters/sqlite/sqlite-question-store.ts";
import { AiPrimingWriter } from "./core/priming-writer.ts";
import { QuestionTypesService } from "./core/question-types-service.ts";
import { RetentionPreviewService } from "./core/retention-preview-service.ts";
import { SettingsService } from "./core/settings-service.ts";
import { StoredSettingsSource } from "./core/settings-source.ts";
import { envOverrides } from "./core/study-settings.ts";
import { PrimingService } from "./core/priming-service.ts";
import { ApplyService } from "./core/apply-service.ts";
import { ExtractionService } from "./core/extraction-service.ts";
import { PictureCatalog } from "./core/picture-catalog.ts";
import { PictureService } from "./core/picture-service.ts";
import { QuestionService } from "./core/question-service.ts";
import { SqliteReviewLog } from "./adapters/sqlite/sqlite-review-log.ts";
import { FsrsScheduler } from "./adapters/fsrs/fsrs-scheduler.ts";
import { ReviewQueue } from "./core/review-queue.ts";
import { startAppServer } from "./core/app-server.ts";
import { BatchService } from "./core/batch-service.ts";
import { readProviderConfig, type ProviderConfig } from "./core/provider-config.ts";
import type { Provider } from "./ports/provider.ts";
import { readNotesRoot, readVaultConfig } from "./core/vault-config.ts";
import { stopOnConfigError } from "./stop-on-config-error.ts";

/**
 * Composition root: the one place that reads the environment and wires
 * concrete adapters to the ports (coding guidelines, rule 4).
 */

const defaultDbPath = join(homedir(), ".local", "share", "leafdeck", "review-log.db");

const publicDir = new URL("../public/", import.meta.url).pathname;
const port = Number(process.env["PORT"] ?? 8787);
// Tunnels arrive from the LAN; set LEAFDECK_HOST to accept them.
const host = process.env["LEAFDECK_HOST"] ?? "127.0.0.1";
const treesDir = findTreesDir();
const dbPath = process.env["LEAFDECK_DB"] ?? defaultDbPath;

mkdirSync(dirname(dbPath), { recursive: true });

const store = new FileVaultStore({ root: treesDir });
const log = new SqliteReviewLog({ path: dbPath });
// Study settings: what the user saved in the app, else the environment, else the default. Services read them on every call.
const settingsStore = new SqliteSettingsStore({ path: dbPath });
const settings = new StoredSettingsSource(settingsStore, stopOnConfigError(() => envOverrides(process.env)));
const queue = new ReviewQueue(store, log, new FsrsScheduler(), settings);
const backup = new FileBackupStatus({ path: process.env["LEAFDECK_BACKUP_STATUS"] ?? join(dirname(dbPath), "last-snapshot") });
// LEAFDECK_PROVIDER picks the AI backend. A signed-in local Ollama serves cloud models without a key here.
const providerConfig = stopOnConfigError(() => readProviderConfig(process.env));
const provider = buildProvider(providerConfig);
// The custom question types live in a note in the vault, in a subfolder the tree list ignores.
const types = new FileQuestionTypeSource({ path: process.env["LEAFDECK_TYPES_FILE"] ?? join(treesDir, "_config", "question-types.md") });
const questions = new QuestionService({ vault: store, store: new SqliteQuestionStore({ path: dbPath }), provider, types });
// Priming: the kill switch and the gap between showings are study settings.
const priming = new PrimingService({
  vault: store,
  editor: store,
  store: new SqlitePrimingStore({ path: dbPath }),
  log,
  writer: new AiPrimingWriter(provider),
  settings,
});
const catalog = new PictureCatalog({ store });
const batch = new BatchService({ store, queue, editor: store, questions, priming, catalog });
// Notes for extraction come from the vault folder. Without LEAFDECK_VAULT the notes paths stay off.
const notesRoot = stopOnConfigError(() => readNotesRoot(process.env, { isDirectory, home: homedir() }));
const notes = notesRoot === null ? undefined : new FileNoteSource({ root: notesRoot, skipFolders: [treesDir] });
// Pictures come from the same vault folder. Shrunk copies live next to the database.
const pictures =
  notesRoot === null
    ? undefined
    : new PictureService({ source: new FilePictureSource({ root: notesRoot }), resizer: new SipsImageResizer(), cache: new FilePictureCache({ dir: join(dirname(dbPath), "picture-cache") }) });
const settled = new SqliteSettledStore({ path: dbPath });
const extraction = notes === undefined ? undefined : new ExtractionService({ notes, vault: store, provider, settled });
const apply = notes === undefined ? undefined : new ApplyService({ notes, editor: store, explanations: store, settled });
const server = startAppServer({
  root: publicDir,
  port,
  host,
  store,
  queue,
  log,
  backup,
  editor: store,
  questions,
  priming,
  batch,
  ai: { provider: providerConfig.kind, model: providerConfig.model },
  catalog,
  settings: new SettingsService({ store: settingsStore, source: settings }),
  settingsPreview: new RetentionPreviewService({ store: settingsStore, source: settings, queue, now: () => new Date().toISOString() }),
  questionTypes: new QuestionTypesService({ reader: types }),
  ...(pictures === undefined ? {} : { pictures }),
  ...(notes === undefined || extraction === undefined || apply === undefined ? {} : { notes, extraction, apply }),
});

server.ready.then(() => {
  console.log(`leafdeck on ${server.url} (trees: ${treesDir}, db: ${dbPath}, ai: ${providerConfig.kind} ${providerConfig.model})`);
});

/** The adapter for the chosen provider. */
function buildProvider(config: ProviderConfig): Provider {
  return config.kind === "claude"
    ? new ClaudeProvider({ apiKey: config.apiKey, model: config.model })
    : new OllamaProvider({ baseUrl: config.baseUrl, model: config.model });
}

/** The folder with the tree files. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function findTreesDir(): string {
  return stopOnConfigError(() => readVaultConfig(process.env, { isDirectory, home: homedir() }));
}
