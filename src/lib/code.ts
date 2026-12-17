/** Room codes (spec §6): 6 characters, no look-alikes (O/0, I/1, S/5, B/8). */
export const CODE_ALPHABET = 'ACDEFGHJKMNPQRTWXY3479';

export function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(6));
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** Uppercase, drop spaces and dashes. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

export function isValidCode(code: string): boolean {
  return code.length === 6 && [...code].every((c) => CODE_ALPHABET.includes(c));
}

/** "KQ74HM" → "KQ7 4HM" for display. */
export function formatCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** "KQ74HM" → "K Q 7 4 H M" for screen readers. */
export function spokenCode(code: string): string {
  return code.split('').join(' ');
}
