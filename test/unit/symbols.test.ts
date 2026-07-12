import { describe, it, expect } from 'vitest';
import { parseFile } from '../../src/parsers/index.js';
import {
  diffSymbols,
  describeSignatureChange,
  bothModifiedSymbols,
} from '../../src/analysis/symbols.js';
import type { FileAnalysis } from '../../src/types.js';

async function ts(src: string): Promise<FileAnalysis> {
  return (await parseFile('m.ts', src, 'typescript'))!;
}

describe('diffSymbols', () => {
  it('detects a modified body', async () => {
    const a = await ts('export function f(x){ return x; }');
    const b = await ts('export function f(x){ return x + 1; }');
    const delta = diffSymbols(a, b);
    expect(delta.modified.map((s) => s.name)).toContain('f');
    expect(delta.signatureChanged).toHaveLength(0);
  });

  it('detects an added required parameter', async () => {
    const a = await ts('export function f(x){ return x; }');
    const b = await ts('export function f(x, tier){ return x; }');
    const delta = diffSymbols(a, b);
    expect(delta.signatureChanged).toHaveLength(1);
    expect(delta.signatureChanged[0]!.changes.join(' ')).toContain(
      'added required parameter: tier',
    );
  });

  it('detects removed and added symbols', async () => {
    const a = await ts('export function gone(){}\nexport function stay(){}');
    const b = await ts('export function stay(){}\nexport function fresh(){}');
    const delta = diffSymbols(a, b);
    expect(delta.removed.map((s) => s.name)).toContain('gone');
    expect(delta.added.map((s) => s.name)).toContain('fresh');
  });

  it('detects async/sync change', async () => {
    const a = await ts('export function f(){}');
    const b = await ts('export async function f(){}');
    const delta = diffSymbols(a, b);
    expect(delta.signatureChanged[0]?.changes.join(' ')).toContain('became async');
  });
});

describe('describeSignatureChange', () => {
  it('reports a parameter rename at the same position', async () => {
    const a = await ts('export function f(oldName){}');
    const b = await ts('export function f(newName){}');
    const before = a.symbols[0]!;
    const after = b.symbols[0]!;
    const changes = describeSignatureChange(before, after);
    expect(changes.join(' ')).toContain('renamed parameter oldName -> newName');
  });
});

describe('bothModifiedSymbols', () => {
  it('flags a symbol whose body changed on both branches', async () => {
    const ancestor = await ts('export function f(){ return 1; }');
    const base = await ts('export function f(){ return 2; }');
    const head = await ts('export function f(){ return 3; }');
    expect(bothModifiedSymbols(ancestor, base, head).map((s) => s.name)).toEqual(['f']);
  });

  it('does not flag when only one branch changed the symbol', async () => {
    const ancestor = await ts('export function f(){ return 1; }');
    const base = await ts('export function f(){ return 1; }'); // unchanged
    const head = await ts('export function f(){ return 3; }');
    expect(bothModifiedSymbols(ancestor, base, head)).toHaveLength(0);
  });
});
