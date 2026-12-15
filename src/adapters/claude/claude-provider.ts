import type { PromptRequest, Provider, ProviderReply } from "../../ports/provider.ts";

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;

export interface ClaudeProviderOptions {
  /** Anthropic API key. It goes in the x-api-key header only. */
  apiKey: string;
  /** Model id, e.g. claude-haiku-5-5. */
  model: string;
  /** API address. Default https://api.anthropic.com. */
  baseUrl?: string;
  timeoutMs?: number;
  /** Injected for tests. */
  fetch?: FetchLike;
}

const API_VERSION = "2026-10-21";
const MAX_TOKENS = 1024;

interface MessagesBody {
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
}

/**
 * The system text, plus the wanted reply shape as an instruction. The Messages API has its own
 * structured-output setting, but a plain instruction works on every model; the caller validates the reply.
 */
function withSchema(request: PromptRequest): string {
  if (request.schema === undefined) return request.system;
  const rule = `Reply with only JSON that matches this JSON schema, and no other text: ${JSON.stringify(request.schema)}`;
  return request.system === "" ? rule : `${request.system}\n\n${rule}`;
}

/** Calls the Anthropic Messages API once per request. */
export class ClaudeProvider implements Provider {
  private readonly options: ClaudeProviderOptions;

  constructor(options: ClaudeProviderOptions) {
    this.options = options;
  }

  async answer(request: PromptRequest): Promise<ProviderReply> {
    const send = this.options.fetch ?? fetch;
    const system = withSchema(request);
    const response = await send(`${this.options.baseUrl ?? "https://api.anthropic.com"}/v1/messages`, {
      method: "POST",
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
      headers: { "x-api-key": this.options.apiKey, "anthropic-version": API_VERSION, "content-type": "application/json" },
      body: JSON.stringify({
        model: this.options.model,
        max_tokens: MAX_TOKENS,
        ...(system === "" ? {} : { system }),
        messages: [{ role: "user", content: request.prompt }],
      }),
    });
    const body = (await response.json().catch(() => ({}))) as MessagesBody;
    const text = (body.content ?? []).filter((block) => block.type === "text").map((block) => block.text ?? "").join("");
    if (!response.ok || text === "") {
      throw new Error(`model call failed: ${response.status} ${body.error?.message ?? "no content"}`);
    }
    return { text, tokensUsed: (body.usage?.input_tokens ?? 0) + (body.usage?.output_tokens ?? 0) };
  }
}
