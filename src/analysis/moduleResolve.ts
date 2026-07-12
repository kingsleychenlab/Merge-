import { dirname, join, normalize } from 'node:path/posix';
import type { Language } from '../types.js';
import { toPosix } from '../util/paths.js';

/**
 * Best-effort resolution of an import specifier to a normalized, extension-less
 * module key relative to the repository root. Returns null for external packages
 * (node_modules, the Python standard library, etc.), which Merge does not track.
 *
 * Resolution is deliberately conservative and file-system independent: it never
 * touches disk, so it works against arbitrary revisions read from Git. It produces
 * a canonical key that can be compared to another file's key (also normalized).
 */
export function resolveModule(
  fromFile: string,
  specifier: string,
  language: Language,
): string | null {
  const from = toPosix(fromFile);
  if (language === 'python') {
    return resolvePython(from, specifier);
  }
  return resolveEcmascript(from, specifier);
}

/** Normalize a file path to a comparable module key (strip known extensions & index). */
export function moduleKey(path: string): string {
  let p = toPosix(path);
  p = p.replace(/\.(d\.ts|ts|tsx|js|jsx|mjs|cjs|py|pyi)$/i, '');
  p = p.replace(/\/index$/i, '');
  p = p.replace(/\/__init__$/i, '');
  return p.replace(/^\.\//, '');
}

function resolveEcmascript(fromFile: string, specifier: string): string | null {
  // Only relative specifiers can point at repository-local modules.
  if (!specifier.startsWith('.')) return null;
  const baseDir = dirname(fromFile);
  const joined = normalize(join(baseDir, specifier));
  return moduleKey(joined);
}

function resolvePython(fromFile: string, specifier: string): string | null {
  // Relative import: leading dots indicate how many package levels to ascend.
  const relMatch = specifier.match(/^(\.+)(.*)$/);
  if (relMatch) {
    const dots = relMatch[1]!.length;
    const rest = relMatch[2] ?? '';
    // fromFile is `pkg/sub/mod.py`; its package dir is `pkg/sub`.
    let dir = dirname(fromFile);
    // The first dot refers to the current package; each extra dot ascends one level.
    for (let i = 1; i < dots; i += 1) {
      dir = dirname(dir);
    }
    const sub = rest.replace(/\./g, '/');
    const joined = sub ? normalize(join(dir, sub)) : dir;
    return moduleKey(joined);
  }
  // Absolute import like `pkg.sub.mod` -> `pkg/sub/mod`. Treat as repo-root relative;
  // callers compare against known module keys, so unrelated stdlib names simply miss.
  return moduleKey(specifier.replace(/\./g, '/'));
}
