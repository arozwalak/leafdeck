import type { QuestionTypeReader } from "../ports/question-types.ts";
import { BUILT_IN_TAG_NAMES } from "./question-tags.ts";

/** One custom type as the screen shows it. */
export interface TypeCard {
  name: string;
  shape: "reveal" | "choice";
  stage: "new" | "learning" | "solid";
  default: boolean;
  instruction: string;
}

/** What the question types screen needs. */
export interface TypesScreen {
  /** The names a /q_ tag accepts for the built-in types. */
  builtIn: string[];
  types: TypeCard[];
  /** One line for each skipped section, and one when the note cannot be read. */
  problems: string[];
  noteFound: boolean;
}

/** Shapes what the app understood from the types note for the question types screen. */
export class QuestionTypesService {
  private readonly reader: QuestionTypeReader;

  constructor(options: { reader: QuestionTypeReader }) {
    this.reader = options.reader;
  }

  async read(): Promise<TypesScreen> {
    const report = await this.reader.report();
    return {
      builtIn: [...BUILT_IN_TAG_NAMES],
      types: report.types.map((type) => ({ name: type.name, shape: type.shape, stage: type.stage, default: type.isDefault, instruction: type.instruction })),
      problems: [...report.problems],
      noteFound: report.noteFound,
    };
  }
}
