import { spawnSync } from 'node:child_process';
import { simpleGit, type SimpleGit } from 'simple-git';
import { AnalysisError } from '../errors.js';

/** Result of a raw git invocation that may exit non-zero without being an error. */
export interface CaptureResult {
  stdout: string;
  stderr: string;
  /** Process exit code, or null if the process was killed by a signal. */
  code: number | null;
}

/**
 * Thin wrapper around simple-git that centralizes the low-level Git operations
 * Merge needs. Every method is read-only with respect to the working tree, index,
 * and branches — Merge never checks out, resets, or writes refs.
 */
export class GitClient {
  private readonly git: SimpleGit;

  constructor(readonly cwd: string) {
    this.git = simpleGit({ baseDir: cwd, maxConcurrentProcesses: 4 });
  }

  /** Verify `cwd` is inside a Git work tree; throw a clear error otherwise. */
  async assertRepo(): Promise<void> {
    try {
      const isRepo = await this.git.checkIsRepo();
      if (!isRepo) {
        throw new AnalysisError(
          `Not a Git repository: ${this.cwd}`,
          'Run Merge from inside a Git repository, or pass a repo path.',
        );
      }
    } catch (err) {
      if (err instanceof AnalysisError) throw err;
      throw new AnalysisError(
        `Failed to inspect Git repository at ${this.cwd}: ${(err as Error).message}`,
      );
    }
  }

  /** Run an arbitrary read-only git command, returning stdout. */
  async raw(args: string[]): Promise<string> {
    return this.git.raw(args);
  }

  /**
   * Run a git command capturing stdout, stderr, and the exit code without throwing
   * on non-zero exit. Needed for commands like `merge-tree` that signal conflicts
   * via a non-zero exit code while still producing meaningful stdout.
   */
  runCapture(args: string[]): CaptureResult {
    const res = spawnSync('git', args, {
      cwd: this.cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (res.error) {
      throw new AnalysisError(`Failed to run git ${args[0] ?? ''}: ${res.error.message}`);
    }
    return { stdout: res.stdout ?? '', stderr: res.stderr ?? '', code: res.status };
  }

  /** Resolve a revision expression to a full commit SHA. Throws if unknown. */
  async resolveSha(rev: string): Promise<string> {
    try {
      const out = await this.git.raw(['rev-parse', '--verify', `${rev}^{commit}`]);
      return out.trim();
    } catch {
      throw new AnalysisError(
        `Could not resolve revision "${rev}".`,
        'Check that the ref exists locally. For CI, fetch enough history (fetch-depth: 0).',
      );
    }
  }

  /** Return the merge base of two revisions, or null when histories are unrelated. */
  async mergeBase(a: string, b: string): Promise<string | null> {
    try {
      const out = await this.git.raw(['merge-base', a, b]);
      const sha = out.trim();
      return sha.length > 0 ? sha : null;
    } catch {
      return null;
    }
  }

  /** Read a file's contents at a given revision, or null if it does not exist there. */
  async showFile(rev: string, path: string): Promise<string | null> {
    try {
      return await this.git.raw(['show', `${rev}:${path}`]);
    } catch {
      return null;
    }
  }

  /** List all tracked file paths at a revision (POSIX paths, sorted by git). */
  async listFiles(rev: string): Promise<string[]> {
    try {
      const out = await this.git.raw(['ls-tree', '-r', '--name-only', '-z', rev]);
      return out.split('\u0000').filter((p) => p.length > 0);
    } catch {
      return [];
    }
  }

  /** Detect a shallow clone, which truncates history and breaks merge-base. */
  async isShallow(): Promise<boolean> {
    try {
      const out = await this.git.raw(['rev-parse', '--is-shallow-repository']);
      return out.trim() === 'true';
    } catch {
      return false;
    }
  }

  /** Parsed Git version as [major, minor, patch]; zeros when unknown. */
  async version(): Promise<[number, number, number]> {
    try {
      const raw = await this.git.raw(['--version']);
      const m = raw.match(/(\d+)\.(\d+)\.(\d+)/);
      if (!m) return [0, 0, 0];
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    } catch {
      return [0, 0, 0];
    }
  }

  /** True when the running Git is at least the given version. */
  async versionAtLeast(major: number, minor: number): Promise<boolean> {
    const [maj, min] = await this.version();
    return maj > major || (maj === major && min >= minor);
  }

  /** Short (7-char) SHA for display. */
  static short(sha: string): string {
    return sha.slice(0, 7);
  }
}
