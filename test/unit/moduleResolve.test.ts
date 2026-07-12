import { describe, it, expect } from 'vitest';
import { resolveModule, moduleKey } from '../../src/analysis/moduleResolve.js';

describe('moduleKey', () => {
  it('strips extensions and index/__init__ suffixes', () => {
    expect(moduleKey('src/a/b.ts')).toBe('src/a/b');
    expect(moduleKey('src/a/index.ts')).toBe('src/a');
    expect(moduleKey('pkg/__init__.py')).toBe('pkg');
    expect(moduleKey('src/a/b.d.ts')).toBe('src/a/b');
  });
});

describe('resolveModule (ecmascript)', () => {
  it('resolves relative specifiers against the importing file', () => {
    expect(resolveModule('src/checkout.ts', './pricing', 'typescript')).toBe('src/pricing');
    expect(resolveModule('src/a/b.ts', '../pricing', 'typescript')).toBe('src/pricing');
  });
  it('returns null for bare package specifiers', () => {
    expect(resolveModule('src/a.ts', 'lodash', 'javascript')).toBeNull();
    expect(resolveModule('src/a.ts', '@scope/pkg', 'typescript')).toBeNull();
  });
});

describe('resolveModule (python)', () => {
  it('resolves single-dot relative imports within the package', () => {
    expect(resolveModule('pkg/mod.py', '.util', 'python')).toBe('pkg/util');
  });
  it('ascends for multi-dot relative imports', () => {
    expect(resolveModule('pkg/sub/mod.py', '..util', 'python')).toBe('pkg/util');
  });
  it('maps dotted absolute imports to paths', () => {
    expect(resolveModule('pkg/mod.py', 'pkg.util', 'python')).toBe('pkg/util');
  });
});
