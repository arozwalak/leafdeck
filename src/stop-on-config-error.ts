import process from "node:process";

import { ConfigError, formatConfigError } from "./core/config-error.ts";

/** What the helper needs from the process. Injected, so a test can see the output and the exit. */
export interface Console {
  print(text: string): void;
  exit(code: number): never;
}

const realProcess: Console = { print: (text) => console.error(text), exit: (code) => process.exit(code) };

/**
 * Runs a settings reader for a composition root. A wrong setting prints the What/Why/Fix text
 * and exits with code 1. Any other error is a bug and goes up unchanged.
 */
export function stopOnConfigError<T>(read: () => T, io: Console = realProcess): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.print(formatConfigError(error));
    return io.exit(1);
  }
}
