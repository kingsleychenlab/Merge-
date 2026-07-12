import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GitClient } from '../../src/index.js';
import { DEFAULT_CONFIG, type ResolvedConfig } from '../../src/config.js';
import { analyze } from '../../src/analyze.js';
import type { AnalysisReport } from '../../src/types.js';

/**
 * A disposable Git repository for integration tests. Every method operates through
 * real `git` commands so tests exercise the same paths production does.
 */
export class TempRepo {
  readonly dir: string;

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'merge-test-'));
    this.git('init', '-q');
    this.git('config', 'user.email', 'test@example.com');
    this.git('config', 'user.name', 'Merge Test');
    this.git('config', 'commit.gpgsign', 'false');
    this.git('checkout', '-q', '-b', 'main');
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.dir, encoding: 'utf8' });
  }

  write(path: string, content: string): void {
    const full = join(this.dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }

  remove(path: string): void {
    unlinkSync(join(this.dir, path));
  }

  add(): void {
    this.git('add', '-A');
  }

  commit(message: string): string {
    this.add();
    this.git('commit', '-q', '-m', message);
    return this.git('rev-parse', 'HEAD').trim();
  }

  branch(name: string): void {
    this.git('branch', name);
  }

  checkout(name: string): void {
    this.git('checkout', '-q', name);
  }

  status(): string {
    return this.git('status', '--porcelain');
  }

  client(): GitClient {
    return new GitClient(this.dir);
  }

  async analyze(overrides: Partial<ResolvedConfig> = {}): Promise<AnalysisReport> {
    const config: ResolvedConfig = { ...DEFAULT_CONFIG, ...overrides };
    return analyze(this.client(), config);
  }

  cleanup(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** Convenience: create a repo and ensure cleanup even if a test throws. */
export function withRepo<T>(fn: (repo: TempRepo) => Promise<T>): Promise<T> {
  const repo = new TempRepo();
  return fn(repo).finally(() => repo.cleanup());
}
