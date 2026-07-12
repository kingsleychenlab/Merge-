import type { ResolvedConfig } from '../config.js';
import type { GitClient } from '../git/gitClient.js';
import { resolveRefs } from '../git/refs.js';
import { diffFiles } from '../git/diff.js';
import { analyzeAt } from '../analysis/collect.js';
import { diffSymbols } from '../analysis/symbols.js';

export interface ChangedSymbol {
  file: string;
  name: string;
  qualifiedName: string;
  kind: string;
  change: 'added' | 'removed' | 'modified' | 'signature';
  line: number;
  detail?: string;
}

export interface ChangedSymbolsResult {
  base: string;
  head: string;
  symbols: ChangedSymbol[];
}

/**
 * Compute the symbols the head branch changed relative to the merge base (the
 * pull request's own symbol-level changes). Used by `merge changed-symbols`.
 */
export async function computeChangedSymbols(
  git: GitClient,
  config: ResolvedConfig,
): Promise<ChangedSymbolsResult> {
  await git.assertRepo();
  const { refs } = await resolveRefs(git, config.base, config.head);
  const ancestorSha = refs.mergeBase?.sha ?? refs.base.sha;
  const headDiff = await diffFiles(git, ancestorSha, refs.head.sha, {
    ignore: config.ignore,
    testPatterns: config.testPatterns,
  });

  const entries = headDiff
    .filter((f) => f.language && !f.ignored && !f.isBinary)
    .map((f) => ({
      keyPath: f.path,
      language: f.language!,
      readPath: f.oldPath ?? f.path,
    }));

  const ancestor = await analyzeAt(
    git,
    ancestorSha,
    entries.map((e) => ({ ...e, readPath: e.readPath })),
  );
  const head = await analyzeAt(
    git,
    refs.head.sha,
    entries.map((e) => ({ ...e, readPath: e.keyPath })),
  );

  const symbols: ChangedSymbol[] = [];
  for (const entry of entries) {
    const delta = diffSymbols(ancestor.byPath.get(entry.keyPath), head.byPath.get(entry.keyPath));
    for (const s of delta.added) {
      symbols.push(base(entry.keyPath, s, 'added'));
    }
    for (const s of delta.removed) {
      symbols.push(base(entry.keyPath, s, 'removed'));
    }
    for (const s of delta.modified) {
      symbols.push(base(entry.keyPath, s, 'modified'));
    }
    for (const c of delta.signatureChanged) {
      symbols.push({
        file: entry.keyPath,
        name: c.after.name,
        qualifiedName: c.after.qualifiedName,
        kind: c.after.kind,
        change: 'signature',
        line: c.after.startLine,
        detail: c.changes.join('; '),
      });
    }
  }
  symbols.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  return { base: refs.base.ref, head: refs.head.ref, symbols };
}

function base(
  file: string,
  s: { name: string; qualifiedName: string; kind: string; startLine: number },
  change: ChangedSymbol['change'],
): ChangedSymbol {
  return {
    file,
    name: s.name,
    qualifiedName: s.qualifiedName,
    kind: s.kind,
    change,
    line: s.startLine,
  };
}
