/** One priming tag: "/p_off" or "/p_on", closed by a space or the end of the text. */
export const PRIMING_TAG = /\/p_(off|on)(?=\s|$)\s*/;

/** Reads the value of a matched priming tag. */
export function parsePrimingTag(value: string): "off" | "on" {
  return value === "on" ? "on" : "off";
}
