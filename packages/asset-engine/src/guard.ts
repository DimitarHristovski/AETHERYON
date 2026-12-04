import { BANNED_TERMS } from "./presets";

const pattern = new RegExp(`\\b(${BANNED_TERMS.map((t) => t.replace(/[-]/g, "\\-")).join("|")})\\b`, "gi");

/** Returns banned technology terms found in a positive prompt or authored description. */
export function findBannedTerms(text: string): string[] {
  return [...new Set([...text.matchAll(pattern)].map((m) => m[1]!.toLowerCase()))];
}
