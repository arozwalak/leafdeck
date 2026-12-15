/**
 * Port to an AI model (Claude, Ollama). An adapter returns text.
 * The caller validates it, because not every backend enforces a schema.
 */

/** One prompt for one model call. The caller owns prompt wording. */
export interface PromptRequest {
  /** A system-level instruction, or an empty string when none applies. */
  system: string;
  /** The user-level prompt text. */
  prompt: string;
  /** JSON schema of the wanted reply. An adapter may pass it on; the caller still validates. */
  schema?: object;
}

/** The model reply. */
export interface ProviderReply {
  /** The main reply text. */
  text: string;
  /** Number of tokens the call consumed, when the backend reports it. */
  tokensUsed?: number;
}

/**
 * Port for question generation and note extraction.
 * The domain depends on this interface, not on any SDK.
 */
export interface Provider {
  /** Sends one request and returns the reply. */
  answer(request: PromptRequest): Promise<ProviderReply>;
}
