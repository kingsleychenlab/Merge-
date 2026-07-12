import { describe, it, expect } from 'vitest';
import { globToRegExp, matchesAny } from '../../src/util/glob.js';

describe('globToRegExp', () => {
  it('matches * within a single segment only', () => {
    expect(globToRegExp('*.ts').test('foo.ts')).toBe(true);
    expect(globToRegExp('*.ts').test('a/foo.ts')).toBe(false);
  });

  it('matches ** across path segments', () => {
    expect(globToRegExp('**/*.test.ts').test('a/b/c.test.ts')).toBe(true);
    expect(globToRegExp('**/*.test.ts').test('c.test.ts')).toBe(true);
    expect(globToRegExp('dist/**').test('dist/a/b.js')).toBe(true);
    expect(globToRegExp('dist/**').test('dist')).toBe(false);
  });

  it('supports ? for a single non-slash char', () => {
    expect(globToRegExp('a?c').test('abc')).toBe(true);
    expect(globToRegExp('a?c').test('a/c')).toBe(false);
  });

  it('supports brace alternation', () => {
    const re = globToRegExp('**/*.{test,spec}.ts');
    expect(re.test('x/y.test.ts')).toBe(true);
    expect(re.test('x/y.spec.ts')).toBe(true);
    expect(re.test('x/y.unit.ts')).toBe(false);
  });

  it('escapes regex metacharacters in literals', () => {
    expect(globToRegExp('a.b+c').test('a.b+c')).toBe(true);
    expect(globToRegExp('a.b+c').test('aXbXc')).toBe(false);
  });
});

describe('matchesAny', () => {
  it('normalizes backslashes to forward slashes', () => {
    expect(matchesAny('src\\a\\b.ts', ['src/**'])).toBe(true);
  });

  it('returns false when no pattern matches', () => {
    expect(matchesAny('src/a.ts', ['dist/**', '**/*.py'])).toBe(false);
  });
});
