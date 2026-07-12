import { extname } from 'node:path';
import type { FileCategory, Language } from '../types.js';

/** Normalize any path to POSIX separators for consistent matching and display. */
export function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

const LANG_BY_EXT: Record<string, Language> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.pyi': 'python',
};

/** Filenames that are dependency lockfiles. */
const LOCKFILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'npm-shrinkwrap.json',
  'poetry.lock',
  'Pipfile.lock',
]);

/** Return the analysis language for a path, or undefined if unsupported. */
export function languageForPath(path: string): Language | undefined {
  return LANG_BY_EXT[extname(path).toLowerCase()];
}

/** Classify a path into a coarse file category used for config/dependency rules. */
export function categoryForPath(path: string): FileCategory {
  const posix = toPosix(path);
  const base = posix.slice(posix.lastIndexOf('/') + 1);
  if (LOCKFILES.has(base)) return 'lockfile';
  const lang = languageForPath(path);
  if (lang) return lang;
  const ext = extname(path).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.toml') return 'toml';
  if (ext === '.yml' || ext === '.yaml') return 'yaml';
  return 'other';
}

/** Extensions Merge treats as binary and never parses. */
const BINARY_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.wasm',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp4',
  '.mp3',
  '.mov',
  '.jar',
  '.class',
  '.so',
  '.dll',
  '.dylib',
  '.node',
  '.bin',
  '.exe',
]);

export function looksBinary(path: string): boolean {
  return BINARY_EXTS.has(extname(path).toLowerCase());
}

// A NUL byte, matched via escape so no literal control character lives in source.
// eslint-disable-next-line no-control-regex
const NUL_BYTE = /\x00/;

/** Heuristic: does decoded content look like binary (contains a NUL byte)? */
export function contentLooksBinary(content: string): boolean {
  // Tree-sitter and our diff layer work on decoded strings; a NUL byte is a strong
  // binary signal that survives utf-8 decoding of most real binaries.
  return NUL_BYTE.test(content);
}
