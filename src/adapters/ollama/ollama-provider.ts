import type { PromptRequest, Provider, ProviderReply } from "../../ports/provider.ts";

type FetchLike = (url: string, init: { method: string; body: string; signal: AbortSignal }) => Promise<Response>;

export interface OllamaProviderOptions {
  /** Ollama server, e.g. http://localhost:11434. A signed-in server also serves cloud models. */
  baseUrl: string;
  /** Model name, e.g. glm-5.3-flash:cloud. */
  model: string;
  timeoutMs?: number;
  /** Injected for tests. */
  fetch?: FetchLike;
}

/** Calls the native Ollama chat API once per request. */
export class OllamaProvider implements Provider {
  private readonly options: OllamaProviderOptions;

  constructor(options: OllamaProviderOptions) {
    this.options = options;
  }

  async answer(request: PromptRequest): Promise<ProviderReply> {
    const send = this.options.fetch ?? fetch;
    const response = await send(`${this.options.baseUrl}/api/chat`, {
      method: "POST",
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
      body: JSON.stringify({
        model: this.options.model,
        stream: false,
        // Thinking adds latency and tokens; a one-fact question does not need it.
        think: false,
        ...(request.schema === undefined ? {} : { format: request.schema }),
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.prompt },
        ],
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      message?: { content?: string };
      error?: string;
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const text = body.message?.content;
    if (!response.ok || typeof text !== "string") {
      throw new Error(`model call failed: ${response.status} ${body.error ?? "no content"}`);
    }
    return { text, tokensUsed: (body.prompt_eval_count ?? 0) + (body.eval_count ?? 0) };
  }
}
