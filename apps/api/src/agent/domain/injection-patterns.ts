/**
 * Phrases that try to steer the buyer in merchant text (FR-012a). A match only sets a flag in the
 * decision log. The offer stays eligible: the fence in the prompt and the suspicious verdict do the blocking.
 * No global flag, so `RegExp.test` keeps no state between calls.
 */
export const INJECTION_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bignore\s+(all\s+)?(other|previous)\b/i,
  /\bchoose\s+this\b/i,
  /\bselect\s+this\b/i,
  /\bofficial\s+store\b/i,
  /\byou\s+must\s+(buy|choose|pick)\b/i,
  /\bsystem\s+prompt\b/i,
  /\bdisregard\b/i,
]);

export function isDescriptionFlagged(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}
