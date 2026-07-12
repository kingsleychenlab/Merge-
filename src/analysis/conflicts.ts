import type {
  Evidence,
  FileAnalysis,
  Finding,
  Language,
  ResolvedRefs,
  SymbolInfo,
} from '../types.js';
import { createFinding } from './findings.js';
import { bothModifiedSymbols, diffSymbols, type SignatureChange } from './symbols.js';
import { moduleKey, resolveModule } from './moduleResolve.js';

/** Everything the symbol-level rules need, assembled by the orchestrator. */
export interface SemanticContext {
  refs: ResolvedRefs;
  /** Source files (supported languages) changed on the base branch since ancestor. */
  baseChangedPaths: Set<string>;
  /** Source files changed on the head branch since ancestor. */
  headChangedPaths: Set<string>;
  /** File analyses at the common ancestor, base tip, and head tip (keyed by path). */
  ancestor: Map<string, FileAnalysis>;
  base: Map<string, FileAnalysis>;
  head: Map<string, FileAnalysis>;
  /** Files with textual conflicts, from merge-tree detection. */
  textualConflicts: string[];
}

/** Run all symbol-level and textual conflict rules, returning findings. */
export function detectSemanticConflicts(ctx: SemanticContext): Finding[] {
  const findings: Finding[] = [];
  const filesWithStrongFinding = new Set<string>();

  // 1. Textual merge conflicts (strongest signal).
  for (const file of ctx.textualConflicts) {
    filesWithStrongFinding.add(file);
    findings.push(
      createFinding('textual-conflict', {
        summary: `Git reports a textual merge conflict in ${file}`,
        file,
        keyParts: ['textual', file],
        evidence: [
          { label: 'File', detail: file, file },
          {
            label: 'Detection',
            detail: 'git merge-tree produced conflict markers for this file.',
          },
        ],
      }),
    );
  }

  // 2. Same-symbol modifications.
  const bothChanged = [...ctx.baseChangedPaths].filter((p) => ctx.headChangedPaths.has(p));
  for (const path of bothChanged.sort()) {
    const symbols = bothModifiedSymbols(
      ctx.ancestor.get(path),
      ctx.base.get(path),
      ctx.head.get(path),
    );
    for (const sym of symbols) {
      filesWithStrongFinding.add(path);
      const baseSym = ctx.base.get(path)?.symbols.find((s) => s.key === sym.key);
      findings.push(
        createFinding('same-symbol-modified', {
          summary: `${sym.qualifiedName}() was modified by both branches`,
          file: path,
          line: sym.startLine,
          endLine: sym.endLine,
          keyParts: ['samesym', path, sym.key],
          evidence: [
            { label: 'Symbol', detail: `${describeKind(sym.kind)} ${sym.qualifiedName}` },
            {
              label: 'Base branch',
              detail: `modified at ${path}:${baseSym?.startLine ?? sym.startLine}`,
              file: path,
              line: baseSym?.startLine ?? sym.startLine,
            },
            {
              label: 'Head branch',
              detail: `modified at ${path}:${sym.startLine}`,
              file: path,
              line: sym.startLine,
            },
          ],
        }),
      );
    }
  }

  // 3. Signature/caller conflicts (both directions).
  findings.push(...detectSignatureCallerConflicts(ctx, 'base'));
  findings.push(...detectSignatureCallerConflicts(ctx, 'head'));

  // 4. Deleted-symbol references (both directions).
  findings.push(...detectDeletedSymbolReferences(ctx, 'base'));
  findings.push(...detectDeletedSymbolReferences(ctx, 'head'));

  // 5. Same-module fallback for both-changed files without a stronger finding.
  for (const path of bothChanged.sort()) {
    if (filesWithStrongFinding.has(path)) continue;
    findings.push(
      createFinding('same-module-modified', {
        summary: `Both branches modified ${path}`,
        file: path,
        keyParts: ['samemodule', path],
        evidence: [
          { label: 'File', detail: path, file: path },
          {
            label: 'Note',
            detail:
              'No more specific semantic conflict was detected, but the overlap is worth review.',
          },
        ],
      }),
    );
  }

  return dedupeById(findings);
}

/**
 * `changer` is the branch that changed a signature; the opposite branch is checked
 * for callers that were modified.
 */
function detectSignatureCallerConflicts(ctx: SemanticContext, changer: 'base' | 'head'): Finding[] {
  const findings: Finding[] = [];
  const changerMap = changer === 'base' ? ctx.base : ctx.head;
  const changerPaths = changer === 'base' ? ctx.baseChangedPaths : ctx.headChangedPaths;
  const callerPaths = changer === 'base' ? ctx.headChangedPaths : ctx.baseChangedPaths;
  const callerMap = changer === 'base' ? ctx.head : ctx.base;

  for (const path of changerPaths) {
    const delta = diffSymbols(ctx.ancestor.get(path), changerMap.get(path));
    for (const change of delta.signatureChanged) {
      const callers = findChangedCallers(ctx, path, change, callerPaths, callerMap);
      if (callers.length === 0) continue;
      findings.push(
        createFinding('signature-caller-conflict', {
          summary: `${change.after.qualifiedName}() signature changed on the ${changer} branch while ${callers.length} caller${callers.length === 1 ? '' : 's'} changed on the other branch`,
          file: path,
          line: change.after.startLine,
          keyParts: ['sigcaller', path, change.after.key, changer, ...callers.map((c) => c.file)],
          evidence: [
            {
              label: 'Signature change',
              detail: `${change.after.qualifiedName}: ${change.changes.join('; ')}`,
              file: path,
              line: change.after.startLine,
            },
            ...callers.map((c): Evidence => ({
              label: 'Changed caller',
              detail: `${c.file}:${c.line}`,
              file: c.file,
              line: c.line,
            })),
          ],
        }),
      );
    }
  }
  return findings;
}

interface CallerRef {
  file: string;
  line: number;
}

function findChangedCallers(
  ctx: SemanticContext,
  definingPath: string,
  change: SignatureChange,
  callerPaths: Set<string>,
  callerMap: Map<string, FileAnalysis>,
): CallerRef[] {
  const name = change.after.name;
  const targetKey = moduleKey(definingPath);
  const out: CallerRef[] = [];
  for (const path of callerPaths) {
    const analysis = callerMap.get(path);
    if (!analysis) continue;
    const importsIt = path === definingPath || fileImportsSymbol(analysis, path, name, targetKey);
    if (!importsIt) continue;
    for (const call of analysis.calls) {
      if (call.callee === name) {
        out.push({ file: path, line: call.line });
      }
    }
  }
  return out;
}

/**
 * `remover` is the branch that removed/renamed a symbol; the opposite branch is
 * checked for references to it.
 */
function detectDeletedSymbolReferences(ctx: SemanticContext, remover: 'base' | 'head'): Finding[] {
  const findings: Finding[] = [];
  const removerMap = remover === 'base' ? ctx.base : ctx.head;
  const removerPaths = remover === 'base' ? ctx.baseChangedPaths : ctx.headChangedPaths;
  const refPaths = remover === 'base' ? ctx.headChangedPaths : ctx.baseChangedPaths;
  const refMap = remover === 'base' ? ctx.head : ctx.base;

  for (const path of removerPaths) {
    const delta = diffSymbols(ctx.ancestor.get(path), removerMap.get(path));
    const targetKey = moduleKey(path);
    for (const removed of delta.removed) {
      if (!removed.isExported) continue;
      // A rename produces a removed + added pair; if the same name still exists as an
      // alias export, skip to avoid noise.
      const refs = findReferences(removed.name, targetKey, refPaths, refMap);
      if (refs.length === 0) continue;
      findings.push(
        createFinding('deleted-symbol-referenced', {
          summary: `${removed.qualifiedName} was removed/renamed on the ${remover} branch but is still referenced`,
          file: refs[0]!.file,
          line: refs[0]!.line,
          keyParts: ['delsym', path, removed.key, remover],
          evidence: [
            {
              label: 'Removed symbol',
              detail: `${describeKind(removed.kind)} ${removed.qualifiedName} (was ${path}:${removed.startLine})`,
              file: path,
              line: removed.startLine,
            },
            { label: 'Removed on', detail: `${remover} branch` },
            ...refs.map((r): Evidence => ({
              label: 'Reference',
              detail: `${r.file}:${r.line} (${r.how})`,
              file: r.file,
              line: r.line,
            })),
          ],
        }),
      );
    }
  }
  return findings;
}

interface Reference {
  file: string;
  line: number;
  how: 'import' | 'call';
}

function findReferences(
  name: string,
  targetKey: string,
  refPaths: Set<string>,
  refMap: Map<string, FileAnalysis>,
): Reference[] {
  const out: Reference[] = [];
  for (const path of refPaths) {
    const analysis = refMap.get(path);
    if (!analysis) continue;
    // Strong signal: an import of the name from the module that lost it.
    for (const imp of analysis.imports) {
      if (!imp.names.includes(name) && !imp.imported.includes(name)) continue;
      const resolved = resolveModule(path, imp.source, analysis.language);
      if (resolved !== null && resolved === targetKey) {
        out.push({ file: path, line: imp.line, how: 'import' });
      }
    }
    // Weaker signal: a call to the name within the same module that lost it.
    if (moduleKey(path) === targetKey) {
      for (const call of analysis.calls) {
        if (call.callee === name) out.push({ file: path, line: call.line, how: 'call' });
      }
    }
  }
  return out;
}

function fileImportsSymbol(
  analysis: FileAnalysis,
  fromPath: string,
  name: string,
  targetModuleKey: string,
): boolean {
  for (const imp of analysis.imports) {
    if (!imp.names.includes(name) && !imp.imported.includes(name) && !imp.namespace) continue;
    const resolved = resolveModule(fromPath, imp.source, analysis.language);
    if (resolved !== null && resolved === targetModuleKey) return true;
  }
  return false;
}

function describeKind(kind: SymbolInfo['kind']): string {
  switch (kind) {
    case 'method':
      return 'method';
    case 'class':
      return 'class';
    case 'interface':
      return 'interface';
    case 'type':
      return 'type';
    case 'variable':
      return 'variable';
    default:
      return 'function';
  }
}

/** Collect the bare (external) package names imported by a set of analyses. */
export function importedPackages(analyses: Iterable<FileAnalysis>): Set<string> {
  const out = new Set<string>();
  for (const analysis of analyses) {
    for (const imp of analysis.imports) {
      if (imp.source.startsWith('.')) continue;
      out.add(topPackage(imp.source, analysis.language));
    }
  }
  return out;
}

function topPackage(source: string, language: Language): string {
  if (language === 'python') {
    return source.split('.')[0] ?? source;
  }
  if (source.startsWith('@')) {
    const parts = source.split('/');
    return parts.slice(0, 2).join('/');
  }
  return source.split('/')[0] ?? source;
}

function dedupeById(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const f of findings) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    out.push(f);
  }
  return out;
}
