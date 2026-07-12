import { createHash } from 'node:crypto';

/** Short, stable content hash (first 16 hex chars of SHA-256). */
export function shortHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

/**
 * Normalize source text so that formatting-only differences (whitespace, blank
 * lines) do not register as semantic changes. Collapses all whitespace runs to a
 * single space and trims. Intentionally conservative: it keeps comments and tokens,
 * so a real edit still changes the hash.
 */
export function normalizeCode(code: string): string {
  return code.replace(/\s+/g, ' ').trim();
}

export function hashCode(code: string): string {
  return shortHash(normalizeCode(code));
}
