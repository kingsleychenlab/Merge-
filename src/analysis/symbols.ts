import type { FileAnalysis, SymbolInfo } from '../types.js';

/** The result of comparing the symbols of one file across two revisions. */
export interface SymbolDelta {
  /** Symbols present in both revisions whose body changed (post-change symbol). */
  modified: SymbolInfo[];
  /** Symbols whose signature changed, with before/after for evidence. */
  signatureChanged: SignatureChange[];
  /** Symbols present only in the old revision (removed or renamed away). */
  removed: SymbolInfo[];
  /** Symbols present only in the new revision. */
  added: SymbolInfo[];
}

export interface SignatureChange {
  before: SymbolInfo;
  after: SymbolInfo;
  /** Human-readable descriptions of what changed in the signature. */
  changes: string[];
}

function symbolMap(analysis: FileAnalysis | undefined): Map<string, SymbolInfo> {
  const map = new Map<string, SymbolInfo>();
  if (!analysis) return map;
  for (const sym of analysis.symbols) map.set(sym.key, sym);
  return map;
}

/** Compare a file's symbols between an old and new revision. */
export function diffSymbols(
  oldAnalysis: FileAnalysis | undefined,
  newAnalysis: FileAnalysis | undefined,
): SymbolDelta {
  const oldMap = symbolMap(oldAnalysis);
  const newMap = symbolMap(newAnalysis);
  const modified: SymbolInfo[] = [];
  const signatureChanged: SignatureChange[] = [];
  const removed: SymbolInfo[] = [];
  const added: SymbolInfo[] = [];

  for (const [key, oldSym] of oldMap) {
    const newSym = newMap.get(key);
    if (!newSym) {
      removed.push(oldSym);
      continue;
    }
    if (oldSym.bodyHash !== newSym.bodyHash) {
      modified.push(newSym);
    }
    if (oldSym.signatureHash !== newSym.signatureHash) {
      const changes = describeSignatureChange(oldSym, newSym);
      if (changes.length > 0) {
        signatureChanged.push({ before: oldSym, after: newSym, changes });
      }
    }
  }
  for (const [key, newSym] of newMap) {
    if (!oldMap.has(key)) added.push(newSym);
  }

  return { modified, signatureChanged, removed, added };
}

/** Describe, in human terms, how a symbol's signature changed. */
export function describeSignatureChange(before: SymbolInfo, after: SymbolInfo): string[] {
  const changes: string[] = [];
  if (before.isAsync !== after.isAsync) {
    changes.push(after.isAsync ? 'became async' : 'became synchronous');
  }
  const beforeParams = before.params ?? [];
  const afterParams = after.params ?? [];
  const beforeNames = beforeParams.map((p) => p.name);
  const afterNames = afterParams.map((p) => p.name);

  const removedParams = beforeNames.filter((n) => !afterNames.includes(n));
  const addedParams = afterParams.filter((p) => !beforeNames.includes(p.name));

  for (const p of addedParams) {
    if (!p.optional && !p.rest) {
      changes.push(`added required parameter: ${p.name}`);
    } else {
      changes.push(`added parameter: ${p.name}`);
    }
  }
  for (const name of removedParams) {
    changes.push(`removed parameter: ${name}`);
  }

  // Positional rename: same arity, one name replaced by another at the same index.
  if (
    beforeParams.length === afterParams.length &&
    removedParams.length === 0 &&
    addedParams.length === 0
  ) {
    for (let i = 0; i < beforeParams.length; i += 1) {
      const b = beforeParams[i]!;
      const a = afterParams[i]!;
      if (b.type !== a.type && b.name === a.name) {
        changes.push(`parameter ${a.name} type changed to ${a.type ?? 'unknown'}`);
      }
    }
  } else if (removedParams.length > 0 && addedParams.length > 0) {
    // Same-index name swaps read as renames when arity is unchanged.
    if (beforeParams.length === afterParams.length) {
      for (let i = 0; i < beforeParams.length; i += 1) {
        const b = beforeParams[i]!;
        const a = afterParams[i]!;
        if (b.name !== a.name) {
          changes.push(`renamed parameter ${b.name} -> ${a.name}`);
        }
      }
    }
  }

  if (before.returnType !== after.returnType && (before.returnType ?? after.returnType)) {
    changes.push(`return type changed to ${after.returnType ?? 'unknown'}`);
  }

  return dedupe(changes);
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

/**
 * Symbols that were modified by BOTH branches: present in the ancestor and changed
 * (body differs) on each branch independently. This is the core same-symbol signal.
 */
export function bothModifiedSymbols(
  ancestor: FileAnalysis | undefined,
  base: FileAnalysis | undefined,
  head: FileAnalysis | undefined,
): SymbolInfo[] {
  if (!ancestor) return [];
  const ancestorMap = symbolMap(ancestor);
  const baseMap = symbolMap(base);
  const headMap = symbolMap(head);
  const out: SymbolInfo[] = [];
  for (const [key, anc] of ancestorMap) {
    const b = baseMap.get(key);
    const h = headMap.get(key);
    if (!b || !h) continue; // removed on one side is handled by other rules
    const baseChanged = b.bodyHash !== anc.bodyHash;
    const headChanged = h.bodyHash !== anc.bodyHash;
    if (baseChanged && headChanged) {
      out.push(h);
    }
  }
  return out;
}
