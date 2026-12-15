import type { Stage } from "../core/review-queue.ts";

/** Reveal: think, press, see the model answer. Choice: pick one of 2 to 4 options. */
export type Shape = "reveal" | "choice";

/** A question type the user defined in the types note. */
export interface CustomType {
  /** The tag name: lowercase, spaces become dashes. "Patient case" is "patient-case". */
  name: string;
  shape: Shape;
  stage: Stage;
  /** On: the type is in every tree's default list. Off: a /q_ tag turns it on. */
  isDefault: boolean;
  /** What the AI is asked to write, in the user's words. */
  instruction: string;
}

/** Gives the current custom types. Never rejects: a failed read gives the last good list. */
export interface QuestionTypeSource {
  load(): Promise<readonly CustomType[]>;
}
