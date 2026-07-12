import { parse as parseYaml } from 'yaml';

/**
 * Strip `//` and block comments and trailing commas from a JSONC/JSON5-ish string
 * so tsconfig.json and similar files parse with JSON.parse. Conservative: it does
 * not touch content inside string literals.
 */
export function stripJsonComments(input: string): string {
  let out = '';
  let inString = false;
  let quote = '';
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i]!;
    const next = input[i + 1];
    if (inLineComment) {
      if (c === '\n') {
        inLineComment = false;
        out += c;
      }
      continue;
    }
    if (inBlockComment) {
      if (c === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += c;
      if (c === '\\') {
        out += next ?? '';
        i += 1;
      } else if (c === quote) {
        inString = false;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      inString = true;
      quote = c;
      out += c;
      continue;
    }
    if (c === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    out += c;
  }
  // Remove trailing commas before } or ].
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** Parse JSON, tolerating comments and trailing commas. Returns null on failure. */
export function parseJsonc(input: string): unknown {
  try {
    return JSON.parse(stripJsonComments(input));
  } catch {
    return null;
  }
}

/** Parse YAML into a plain object. Returns null on failure. */
export function parseYamlSafe(input: string): unknown {
  try {
    return parseYaml(input);
  } catch {
    return null;
  }
}

/**
 * Flatten a nested object/array into a map of dotted key path -> primitive value
 * rendered as a stable string. Arrays use bracket indices. Used to diff structured
 * config files key by key.
 */
export function flatten(value: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (val: unknown, path: string): void => {
    if (val === null || typeof val !== 'object') {
      out.set(path, stringifyPrimitive(val));
      return;
    }
    if (Array.isArray(val)) {
      // Represent whole array as a value too, so reorderings register as a change.
      out.set(path, JSON.stringify(val));
      val.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) {
      out.set(path, '{}');
      return;
    }
    for (const [k, v] of entries) {
      walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(value, prefix);
  return out;
}

function stringifyPrimitive(val: unknown): string {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
    return String(val);
  }
  return JSON.stringify(val) ?? '';
}
