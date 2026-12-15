import type { PrimingWriter } from "../ports/priming-writer.ts";
import type { Provider } from "../ports/provider.ts";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["language", "text"],
  // `language` comes first: a model that names the language of the fact stays in it.
  properties: { language: { type: "string" }, text: { type: "string" } },
};

const SYSTEM = `You write short background text that a learner reads just before a quiz question on one fact. Reply with one JSON object only, no markdown. Schema: ${JSON.stringify(SCHEMA)}`;

const TASK =
  "First write the language of the fact in `language`. Then write 2 to 3 sentences in that language that give context or the cause behind the fact, so that the fact makes sense. Do not repeat the fact. Do not give a quiz question. Write plain sentences: no list, no heading, no markdown.";

/** Reads one reply. Throws with the reason when the reply cannot be priming text. */
const MAX_LENGTH = 1000;

function parse(replyText: string, body: string): string {
  const bare = replyText.trim().replace(/^```[a-z]*\s*|\s*```$/g, "");
  // This model sometimes ends a good reply with a stray `,"}` after the text; cut it off.
  const data = JSON.parse(bare.replace(/,\s*"\s*}\s*$/, "}")) as Record<string, unknown>;
  const { language, text } = data;
  if (typeof language !== "string" || language.trim() === "") throw new Error("language is missing");
  if (typeof text !== "string" || text.trim() === "") throw new Error("text is empty");
  if (text.length > MAX_LENGTH) throw new Error(`text is too long: at most ${MAX_LENGTH} characters`);
  if (text.toLowerCase().includes(body.trim().toLowerCase())) throw new Error("text repeats the fact; give context instead");
  return text.trim();
}

/** Writes priming text with a model. One retry names the fault. */
export class AiPrimingWriter implements PrimingWriter {
  private readonly provider: Provider;

  constructor(provider: Provider) {
    this.provider = provider;
  }

  async write(input: Parameters<PrimingWriter["write"]>[0]): Promise<string> {
    const flagged =
      input.avoid.length === 0
        ? ""
        : `\nA reader flagged these earlier texts as bad. Do not repeat or reword them:\n${input.avoid.map((f) => `- "${f.text}"${f.reason === "" ? "" : ` (reason: ${f.reason})`}`).join("\n")}`;
    const prompt = `${TASK}${flagged}\nTopic path: ${input.trail.join(" > ")}\nFact: ${input.body}`;
    let fault = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await this.provider.answer({
        system: SYSTEM,
        prompt: fault === "" ? prompt : `${prompt}\nYour last reply was rejected: ${fault}`,
        schema: SCHEMA,
      });
      try {
        return parse(reply.text, input.body);
      } catch (error) {
        fault = error instanceof Error ? error.message : String(error);
      }
    }
    throw new Error(`no usable priming text: ${fault}`);
  }
}
