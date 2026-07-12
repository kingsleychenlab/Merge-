import { describe, it, expect } from 'vitest';
import { stripJsonComments, parseJsonc, flatten } from '../../src/util/structured.js';

describe('stripJsonComments', () => {
  it('removes line and block comments and trailing commas', () => {
    const input = `{
      // a line comment
      "a": 1, /* inline */
      "b": [1, 2,], // trailing comma in array
    }`;
    const parsed = JSON.parse(stripJsonComments(input)) as Record<string, unknown>;
    expect(parsed).toEqual({ a: 1, b: [1, 2] });
  });

  it('does not strip comment-like content inside strings', () => {
    const input = '{ "url": "http://example.com", "path": "a//b" }';
    const parsed = JSON.parse(stripJsonComments(input)) as Record<string, string>;
    expect(parsed.url).toBe('http://example.com');
    expect(parsed.path).toBe('a//b');
  });
});

describe('parseJsonc', () => {
  it('returns null for invalid input', () => {
    expect(parseJsonc('not json')).toBeNull();
  });
  it('parses tsconfig-like content', () => {
    const val = parseJsonc('{ "compilerOptions": { "strict": true, } }') as {
      compilerOptions: { strict: boolean };
    };
    expect(val.compilerOptions.strict).toBe(true);
  });
});

describe('flatten', () => {
  it('flattens nested objects into dotted keys', () => {
    const flat = flatten({ compilerOptions: { target: 'ES2020', strict: true } });
    expect(flat.get('compilerOptions.target')).toBe('ES2020');
    expect(flat.get('compilerOptions.strict')).toBe('true');
  });

  it('represents arrays both as a whole and by index', () => {
    const flat = flatten({ list: ['a', 'b'] });
    expect(flat.get('list')).toBe('["a","b"]');
    expect(flat.get('list[0]')).toBe('a');
    expect(flat.get('list[1]')).toBe('b');
  });
});
