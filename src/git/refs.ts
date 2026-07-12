import type { GitClient } from './gitClient.js';
import { AnalysisError } from '../errors.js';
import type { Diagnostic, ResolvedRefs } from '../types.js';

export interface ResolveRefsResult {
  refs: ResolvedRefs;
  diagnostics: Diagnostic[];
}

/**
 * Resolve the base and head revisions to concrete commits and compute their merge
 * base. Emits diagnostics (not thrown errors) for shallow clones and unrelated
 * histories so analysis can still proceed with reduced fidelity.
 */
export async function resolveRefs(
  git: GitClient,
  baseRef: string,
  headRef: string,
): Promise<ResolveRefsResult> {
  const diagnostics: Diagnostic[] = [];

  const baseSha = await git.resolveSha(baseRef);
  const headSha = await git.resolveSha(headRef);

  if (baseSha === headSha) {
    throw new AnalysisError(
      `Base and head resolve to the same commit (${git_short(baseSha)}).`,
      'There is nothing to merge. Pass a different --base or --head.',
    );
  }

  const shallow = await git.isShallow();
  const mergeBaseSha = await git.mergeBase(baseSha, headSha);

  if (mergeBaseSha === null) {
    if (shallow) {
      diagnostics.push({
        level: 'warning',
        message:
          'No common ancestor found and the repository is a shallow clone. ' +
          'Merge-base analysis is unavailable. Fetch full history (e.g. actions/checkout with fetch-depth: 0) for accurate results.',
      });
    } else {
      diagnostics.push({
        level: 'warning',
        message:
          'Base and head have no common ancestor (unrelated histories). ' +
          'All changes are treated as additions and three-way conflict detection is limited.',
      });
    }
  } else if (shallow) {
    diagnostics.push({
      level: 'info',
      message:
        'Repository is a shallow clone. A merge base was found, but history depth may still be truncated. ' +
        'If results look incomplete, fetch full history (fetch-depth: 0).',
    });
  }

  return {
    refs: {
      base: { ref: baseRef, sha: baseSha },
      head: { ref: headRef, sha: headSha },
      mergeBase: mergeBaseSha ? { ref: 'merge-base', sha: mergeBaseSha } : null,
    },
    diagnostics,
  };
}

function git_short(sha: string): string {
  return sha.slice(0, 7);
}
