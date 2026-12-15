/** A setting that is missing or wrong: what is wrong, why it matters, and what to do. */
export class ConfigError extends Error {
  readonly fact: string;
  readonly reason: string;
  readonly fix: string;

  constructor(fact: string, reason: string, fix: string) {
    super(`${fact} ${reason} ${fix}`);
    this.fact = fact;
    this.reason = reason;
    this.fix = fix;
  }
}

/** The text a composition root prints when a setting stops the start. */
export function formatConfigError(error: ConfigError): string {
  return `leafdeck cannot start.\n  What: ${error.fact}\n  Why:  ${error.reason}\n  Fix:  ${error.fix}`;
}

/** One setting from the environment, trimmed. A missing or empty value is undefined. */
export function readSetting(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}
