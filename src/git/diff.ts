import type { GitClient } from './gitClient.js';
import type { ChangedFile, ChangeStatus } from '../types.js';
import { categoryForPath, languageForPath, looksBinary, toPosix } from '../util/paths.js';
import { matchesAnyCompiled, compileMatchers } from '../util/glob.js';

/** The well-known SHA-1 of Git's empty tree, used to diff against "nothing". */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export interface DiffOptions {
  ignore: string[];
  testPatterns: string[];
  /** Rename detection similarity threshold, 1-100. */
  renameThreshold?: number;
}

function classify(
  path: string,
  oldPath: string | undefined,
  status: ChangeStatus,
  similarity: number | undefined,
  ignoreMatchers: RegExp[],
  testMatchers: RegExp[],
): ChangedFile {
  const posix = toPosix(path);
  const category = categoryForPath(posix);
  const language = languageForPath(posix);
  const isBinary = looksBinary(posix);
  const ignored = matchesAnyCompiled(posix, ignoreMatchers);
  const isTest = matchesAnyCompiled(posix, testMatchers);
  return {
    path: posix,
    oldPath: oldPath ? toPosix(oldPath) : undefined,
    status,
    similarity,
    category: isBinary ? 'binary' : category,
    language: isBinary ? undefined : language,
    isBinary,
    isTest,
    ignored,
  };
}

function statusChar(raw: string): { status: ChangeStatus; similarity?: number } | null {
  const c = raw[0];
  switch (c) {
    case 'A':
      return { status: 'added' };
    case 'M':
    case 'T': // type change (e.g. file <-> symlink); treat as modification
      return { status: 'modified' };
    case 'D':
      return { status: 'deleted' };
    case 'R':
    case 'C': {
      const score = Number(raw.slice(1));
      return { status: 'renamed', similarity: Number.isFinite(score) ? score : undefined };
    }
    default:
      return null;
  }
}

/**
 * Compute the set of changed files between two revisions with rename detection.
 * `fromRev` may be null to diff against the empty tree (used when there is no
 * merge base). Uses NUL-delimited output so paths with spaces or Unicode are safe.
 */
export async function diffFiles(
  git: GitClient,
  fromRev: string | null,
  toRev: string,
  options: DiffOptions,
): Promise<ChangedFile[]> {
  const from = fromRev ?? EMPTY_TREE;
  const threshold = options.renameThreshold ?? 50;
  const raw = await git.raw([
    'diff',
    '--name-status',
    `--find-renames=${threshold}%`,
    '-z',
    from,
    toRev,
  ]);

  const ignoreMatchers = compileMatchers(options.ignore);
  const testMatchers = compileMatchers(options.testPatterns);

  const tokens = raw.split('\u0000');
  const files: ChangedFile[] = [];
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === undefined || token === '') {
      i += 1;
      continue;
    }
    const parsed = statusChar(token);
    if (!parsed) {
      i += 1;
      continue;
    }
    if (parsed.status === 'renamed') {
      const oldPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 3;
      if (!oldPath || !newPath) continue;
      files.push(
        classify(newPath, oldPath, 'renamed', parsed.similarity, ignoreMatchers, testMatchers),
      );
    } else {
      const path = tokens[i + 1];
      i += 2;
      if (!path) continue;
      files.push(classify(path, undefined, parsed.status, undefined, ignoreMatchers, testMatchers));
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}
