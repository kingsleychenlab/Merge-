import { describe, it, expect } from 'vitest';
import { parseFile } from '../../src/parsers/index.js';

describe('TypeScript extraction', () => {
  it('extracts functions, classes, methods, exports, imports and calls', async () => {
    const src = `import { helper } from './util';
import def, { a as b } from 'pkg';
export async function calc(x: number, y = 1, ...rest: number[]): number {
  return helper(x) + y;
}
export class Cart extends Base implements Named {
  total(items: number[]) { return calc(items.length); }
}
export const fee = (rate: number) => rate * 2;
export { calc as computeTotal };
`;
    const a = (await parseFile('src/cart.ts', src, 'typescript'))!;
    const calc = a.symbols.find((s) => s.name === 'calc' && s.kind === 'function')!;
    expect(calc.isExported).toBe(true);
    expect(calc.isAsync).toBe(true);
    expect(calc.params?.map((p) => p.name)).toEqual(['x', 'y', 'rest']);
    expect(calc.params?.find((p) => p.name === 'y')?.optional).toBe(true);
    expect(calc.params?.find((p) => p.name === 'rest')?.rest).toBe(true);

    const cart = a.symbols.find((s) => s.kind === 'class' && s.name === 'Cart')!;
    expect(cart.extends).toContain('Base');
    expect(cart.extends).toContain('Named');
    expect(a.symbols.some((s) => s.kind === 'method' && s.qualifiedName === 'Cart.total')).toBe(
      true,
    );

    expect(a.exports).toContain('calc');
    expect(a.exports).toContain('computeTotal');
    expect(a.exports).toContain('fee');
    expect(a.imports.find((i) => i.source === './util')?.names).toContain('helper');
    expect(a.calls.some((c) => c.callee === 'helper' && c.argCount === 1)).toBe(true);
  });

  it('flags syntactically broken files but still returns analysis', async () => {
    const a = (await parseFile('bad.ts', 'export function (', 'typescript'))!;
    expect(a.hasParseErrors).toBe(true);
  });
});

describe('JavaScript extraction', () => {
  it('handles require and module.exports', async () => {
    const src = `const path = require('node:path');
function build() { return path.join('a', 'b'); }
module.exports.build = build;
`;
    const a = (await parseFile('lib.js', src, 'javascript'))!;
    expect(a.imports.some((i) => i.source === 'node:path')).toBe(true);
    expect(a.exports).toContain('build');
    expect(a.symbols.some((s) => s.name === 'build')).toBe(true);
  });
});

describe('Python extraction', () => {
  it('extracts defs, classes, async methods, imports and __all__', async () => {
    const src = `import os
from .util import helper, other as o
def calc(a, b=2, *args):
    return helper(a)
class Cart(Base):
    async def total(self, x):
        return calc(x)
RATE = 5
__all__ = ['calc', 'Cart']
`;
    const a = (await parseFile('cart.py', src, 'python'))!;
    expect(a.symbols.find((s) => s.name === 'calc')?.params?.map((p) => p.name)).toEqual([
      'a',
      'b',
      'args',
    ]);
    expect(
      a.symbols.some((s) => s.kind === 'method' && s.qualifiedName === 'Cart.total' && s.isAsync),
    ).toBe(true);
    expect(a.imports.find((i) => i.source === '.util')?.names).toEqual(['helper', 'o']);
    expect(a.exports).toContain('calc');
    expect(a.exports).toContain('Cart');
    expect(a.calls.some((c) => c.callee === 'helper')).toBe(true);
  });
});
