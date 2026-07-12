/**
 * Minimal, dependency-free glob matching for ignore and test-file patterns.
 *
 * Supports the subset of glob syntax that matters for path matching:
 *   - `**`  matches any number of path segments (including zero)
 *   - `*`   matches any run of characters except `/`
 *   - `?`   matches a single character except `/`
 *   - `{a,b}` alternation
 *
 * Matching is performed against POSIX-style paths (forward slashes). Callers must
 * normalize Windows separators before matching.
 */

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

/** Compile a single glob pattern to a RegExp anchored to the whole string. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  let i = 0;
  const n = glob.length;
  while (i < n) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**` — consume it plus an optional following slash.
        i += 2;
        if (glob[i] === '/') {
          i += 1;
          // `**/` matches zero or more leading segments.
          re += '(?:.*/)?';
        } else {
          re += '.*';
        }
        continue;
      }
      re += '[^/]*';
      i += 1;
      continue;
    }
    if (c === '?') {
      re += '[^/]';
      i += 1;
      continue;
    }
    if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end !== -1) {
        const options = glob.slice(i + 1, end).split(',');
        re += `(?:${options.map((o) => o.split('').map(escapeRegexChar).join('')).join('|')})`;
        i = end + 1;
        continue;
      }
    }
    re += escapeRegexChar(c);
    i += 1;
  }
  return new RegExp(`^${re}$`);
}

/** Returns true when `path` matches any of the provided glob patterns. */
export function matchesAny(path: string, patterns: string[]): boolean {
  const normalized = path.replace(/\\/g, '/');
  for (const pattern of patterns) {
    if (globToRegExp(pattern).test(normalized)) {
      return true;
    }
  }
  return false;
}

/** Precompile patterns into matchers for repeated use. */
export function compileMatchers(patterns: string[]): RegExp[] {
  return patterns.map(globToRegExp);
}

export function matchesAnyCompiled(path: string, matchers: RegExp[]): boolean {
  const normalized = path.replace(/\\/g, '/');
  return matchers.some((m) => m.test(normalized));
}
