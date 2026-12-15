import type { Provider } from "../ports/provider.ts";
import type { FlaggedQuestion, QuestionType } from "../ports/question-store.ts";
import type { CustomType } from "../ports/question-types.ts";

export interface LeafText {
  /** Ancestor bodies, root first. */
  trail: readonly string[];
  /** The fact the leaf states. */
  body: string;
}

export interface Question {
  question: string;
  options: string[];
  /** Index of the correct option. */
  answer: number;
}

const REVEAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["language", "question", "answer"],
  // `language` comes first: a model that names the language of the fact stays in it.
  properties: { language: { type: "string" }, question: { type: "string" }, answer: { type: "string" } },
};

const SPEC: Record<string, { task: string; schema: object }> = {
  "multiple-choice": {
    task: "Write one multiple choice question that tests this fact. Give exactly 4 short options. Exactly one is correct. Each wrong option must be the same kind of thing as the correct one, close enough that a person who half knows the topic could pick it, and still clearly wrong. Never use a silly or unrelated option. Keep all four about the same length. `answer` is the 0-based index of the correct option.",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["question", "options", "answer"],
      properties: { question: { type: "string" }, options: { type: "array", items: { type: "string" } }, answer: { type: "integer" } },
    },
  },
  why: {
    task: "First write the language of the fact in `language`. Then write one open question that asks for the cause or mechanism behind this fact (cause and effect), and a short model answer of one or two sentences, both in that language.",
    schema: REVEAL_SCHEMA,
  },
  case: {
    task: "First write the language of the fact in `language`. Then write one short case that applies this fact and one open question about it, and a short model answer of one or two sentences, all in that language.",
    schema: REVEAL_SCHEMA,
  },
  "true-false": {
    task: "Write one true or false statement that tests this fact. `truth` says whether the statement is true.",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["statement", "truth"],
      properties: { statement: { type: "string" }, truth: { type: "boolean" } },
    },
  },
};

/** The prompt and reply schema for a type the user defined. The instruction is the user's own words. */
function customSpec(custom: CustomType): { task: string; schema: object } {
  const lead = `First write the language of the fact in \`language\`. Then follow this instruction, writing in that language:\n${custom.instruction}\n`;
  if (custom.shape === "reveal") {
    return { task: `${lead}Reply with one question and a short model answer of one or two sentences.`, schema: REVEAL_SCHEMA };
  }
  return {
    task: `${lead}Reply with one question and 2 to 4 short options. Exactly one is correct. \`answer\` is the 0-based index of the correct option.`,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["language", "question", "options", "answer"],
      properties: {
        language: { type: "string" },
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
        answer: { type: "integer" },
      },
    },
  };
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Reads one reply. Throws with the reason when the reply cannot be a question. */
function parse(type: QuestionType, text: string, wantTrue: boolean, custom?: CustomType): Question {
  const bare = text.trim().replace(/^```[a-z]*\s*|\s*```$/g, "");
  const data = JSON.parse(bare) as Record<string, unknown>;
  if (type === "why" || type === "case" || custom?.shape === "reveal") {
    const { question, answer } = data;
    if (!filled(question) || !filled(answer)) throw new Error("need a question and an answer");
    return { question: question.trim(), options: [answer.trim()], answer: 0 };
  }
  if (type === "true-false") {
    const { statement, truth } = data;
    if (!filled(statement) || typeof truth !== "boolean") throw new Error("need a statement and a boolean truth");
    if (truth !== wantTrue) throw new Error(`the statement must be ${wantTrue ? "TRUE" : "FALSE"}`);
    return { question: statement.trim(), options: ["True", "False"], answer: truth ? 0 : 1 };
  }
  const { question, options, answer } = data;
  if (!filled(question)) throw new Error("question is empty");
  const [least, most] = custom === undefined ? [4, 4] : [2, 4];
  const count = least === most ? `${least}` : `${least} to ${most}`;
  if (!Array.isArray(options) || options.length < least || options.length > most || !options.every(filled)) throw new Error(`need ${count} non-empty options`);
  const trimmed = options.map((option) => (option as string).trim());
  if (new Set(trimmed.map((option) => option.toLowerCase())).size !== trimmed.length) throw new Error("options must differ");
  if (typeof answer !== "number" || !Number.isInteger(answer) || answer < 0 || answer >= trimmed.length) throw new Error(`answer must be 0 to ${trimmed.length - 1}`);
  return { question: question.trim(), options: trimmed, answer };
}

/**
 * Asks the model for a question and checks the reply. One retry names the fault.
 * `wantTrue` applies to true or false only: left alone, models write true statements.
 * `avoid` lists questions that a reader flagged; the model must not repeat them.
 */
export async function writeQuestion(
  provider: Provider,
  type: QuestionType,
  leaf: LeafText,
  wantTrue = true,
  avoid: readonly FlaggedQuestion[] = [],
  custom?: CustomType,
): Promise<Question> {
  const spec = custom === undefined ? SPEC[type] : customSpec(custom);
  if (spec === undefined) throw new Error(`unknown question type: ${type}`);
  const { task, schema } = spec;
  const system = `You write quiz questions for spaced repetition. Use the language of the fact. Do not give the answer away in the question. Reply with one JSON object only, no markdown. Schema: ${JSON.stringify(schema)}`;
  const kind =
    type !== "true-false"
      ? ""
      : wantTrue
        ? " The statement must be TRUE."
        : " The statement must be FALSE: change one important detail so that it stays plausible.";
  const flagged =
    avoid.length === 0
      ? ""
      : `\nA reader flagged these earlier questions as bad. Do not repeat or reword them:\n${avoid.map((f) => `- "${f.question}"${f.reason === "" ? "" : ` (reason: ${f.reason})`}`).join("\n")}`;
  const prompt = `${task}${kind}${flagged}\nTopic path: ${leaf.trail.join(" > ")}\nFact: ${leaf.body}`;
  let fault = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await provider.answer({
      system,
      prompt: fault === "" ? prompt : `${prompt}\nYour last reply was rejected: ${fault}`,
      schema,
    });
    try {
      return parse(type, reply.text, wantTrue, custom);
    } catch (error) {
      fault = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`no usable question: ${fault}`);
}
