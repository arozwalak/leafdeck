import { ConfigError, readSetting } from "./config-error.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** Which AI backend answers, and how to reach it. */
export type ProviderConfig =
  | { kind: "ollama"; baseUrl: string; model: string }
  | { kind: "claude"; apiKey: string; model: string };

/** The name of a provider. */
export type ProviderKind = ProviderConfig["kind"];

const OLLAMA_URL = "http://localhost:11434";
const OLLAMA_MODEL = "glm-5.3-flash:cloud";
const CLAUDE_MODEL = "claude-haiku-5-5";

const WHY = "The app asks an AI model to write quiz questions and priming text.";

/**
 * Reads the provider settings from the environment. Throws ConfigError for an unknown provider
 * or for Claude without a key, so a wrong setting stops the start and never falls back silently.
 */
export function readProviderConfig(env: Env): ProviderConfig {
  const model = readSetting(env, "LEAFDECK_MODEL");
  const provider = (readSetting(env, "LEAFDECK_PROVIDER") ?? "ollama").toLowerCase();
  if (provider === "ollama") {
    return { kind: "ollama", baseUrl: readSetting(env, "LEAFDECK_OLLAMA_URL") ?? OLLAMA_URL, model: model ?? OLLAMA_MODEL };
  }
  if (provider === "claude") {
    const apiKey = readSetting(env, "ANTHROPIC_API_KEY");
    if (apiKey === undefined) {
      throw new ConfigError("LEAFDECK_PROVIDER is claude, but ANTHROPIC_API_KEY is not set.", WHY, "Set ANTHROPIC_API_KEY to your Anthropic API key, or set LEAFDECK_PROVIDER=ollama.");
    }
    return { kind: "claude", apiKey, model: model ?? CLAUDE_MODEL };
  }
  throw new ConfigError(`LEAFDECK_PROVIDER is "${provider}", which is not a known provider.`, WHY, "Set LEAFDECK_PROVIDER to ollama or claude.");
}
