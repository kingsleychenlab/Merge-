import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GitClient } from './gitClient.js';
import type { Diagnostic, ResolvedRefs } from '../types.js';
import { toPosix } from '../util/paths.js';

export interface MergeConflictResult {
  /** Files that produce textual conflict markers in a three-way merge. */
  conflictedFiles: string[];
  method: 'merge-tree' | 'merge-file' | 'unavailable';
  diagnostics: Diagnostic[];
}

const NUL = '\u0000';

/**
 * Detect textual merge conflicts between the base and head revisions without
 * touching the working tree, index, or branches.
 *
 * Prefers `git merge-tree --write-tree` (Git >= 2.38), which performs a full
 * in-memory three-way merge. On older Git, falls back to per-file `git merge-file`
 * using content read from the object database into temporary files.
 */
export async function detectTextualConflicts(
  git: GitClient,
  refs: ResolvedRefs,
  candidateFiles: string[],
): Promise<MergeConflictResult> {
  const diagnostics: Diagnostic[] = [];

  if (refs.mergeBase === null) {
    diagnostics.push({
      level: 'info',
      message: 'Skipping textual conflict detection: no common ancestor between base and head.',
    });
    return { conflictedFiles: [], method: 'unavailable', diagnostics };
  }

  if (await git.versionAtLeast(2, 38)) {
    return detectWithMergeTree(git, refs, diagnostics);
  }
  return detectWithMergeFile(git, refs, candidateFiles, diagnostics);
}

function detectWithMergeTree(
  git: GitClient,
  refs: ResolvedRefs,
  diagnostics: Diagnostic[],
): MergeConflictResult {
  const res = git.runCapture([
    'merge-tree',
    '--write-tree',
    '--name-only',
    '-z',
    refs.base.sha,
    refs.head.sha,
  ]);

  // Exit 0 => clean merge; exit 1 => conflicts; anything else => error.
  if (res.code === 0) {
    return { conflictedFiles: [], method: 'merge-tree', diagnostics };
  }
  if (res.code !== 1) {
    diagnostics.push({
      level: 'warning',
      message: `git merge-tree could not complete (exit ${String(res.code)}): ${res.stderr.trim()}`,
    });
    return { conflictedFiles: [], method: 'unavailable', diagnostics };
  }

  // Format with `-z --name-only`:
  //   <tree-oid> NUL <file> NUL <file> ... NUL (empty) NUL <informational messages>
  // The first empty token separates the conflicted-file section from messages.
  const tokens = res.stdout.split(NUL);
  const conflicted: string[] = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === undefined || t === '') break;
    conflicted.push(toPosix(t));
  }
  return {
    conflictedFiles: dedupeSorted(conflicted),
    method: 'merge-tree',
    diagnostics,
  };
}

function detectWithMergeFile(
  git: GitClient,
  refs: ResolvedRefs,
  candidateFiles: string[],
  diagnostics: Diagnostic[],
): MergeConflictResult {
  const base = refs.mergeBase!;
  const conflicted: string[] = [];
  const tmp = mkdtempSync(join(tmpdir(), 'merge-conflict-'));
  try {
    for (const file of candidateFiles) {
      // Read the three versions from the object DB (never the working tree).
      const oursRes = git.runCapture(['show', `${refs.base.sha}:${file}`]);
      const theirsRes = git.runCapture(['show', `${refs.head.sha}:${file}`]);
      const baseRes = git.runCapture(['show', `${base.sha}:${file}`]);
      // If the file is absent on one side, merge-file cannot apply; skip (add/delete
      // conflicts are surfaced by the semantic rules, not textual detection).
      if (oursRes.code !== 0 || theirsRes.code !== 0 || baseRes.code !== 0) continue;

      const oursPath = join(tmp, 'ours');
      const basePath = join(tmp, 'base');
      const theirsPath = join(tmp, 'theirs');
      writeFileSync(oursPath, oursRes.stdout);
      writeFileSync(basePath, baseRes.stdout);
      writeFileSync(theirsPath, theirsRes.stdout);

      const merge = git.runCapture(['merge-file', '-p', '--quiet', oursPath, basePath, theirsPath]);
      // merge-file exits with the number of conflicts (>0), 0 for clean, <0 on error.
      if (typeof merge.code === 'number' && merge.code > 0) {
        conflicted.push(toPosix(file));
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  diagnostics.push({
    level: 'info',
    message: 'Used git merge-file fallback for textual conflict detection (Git < 2.38).',
  });

  return { conflictedFiles: dedupeSorted(conflicted), method: 'merge-file', diagnostics };
}

function dedupeSorted(items: string[]): string[] {
  return [...new Set(items)].sort((a, b) => a.localeCompare(b));
}
