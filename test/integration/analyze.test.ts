import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TempRepo } from '../helpers/tempRepo.js';
import { GitClient } from '../../src/git/gitClient.js';
import { analyze } from '../../src/analyze.js';
import { DEFAULT_CONFIG } from '../../src/config.js';
import type { AnalysisReport, RuleId } from '../../src/types.js';

let repo: TempRepo | undefined;
const extraCleanup: string[] = [];

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
  for (const dir of extraCleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function hasRule(report: AnalysisReport, rule: RuleId): boolean {
  return report.findings.some((f) => f.rule === rule);
}

/** Build a standard three-way scenario: commit O, then diverge base and head. */
function diverge(
  onSetup: (r: TempRepo) => void,
  onBase: (r: TempRepo) => void,
  onHead: (r: TempRepo) => void,
): TempRepo {
  const r = new TempRepo();
  onSetup(r);
  r.commit('O');
  r.branch('feature');
  onBase(r);
  r.commit('base changes');
  r.checkout('feature');
  onHead(r);
  r.commit('head changes');
  r.checkout('main');
  return r;
}

describe('same-symbol conflict', () => {
  it('flags a symbol changed by both branches even when git merges cleanly', async () => {
    repo = diverge(
      (r) =>
        r.write(
          'src/pricing.ts',
          `export function calculateTotal(items: number[]): number {
  const tax = 0;
  const midA = 1;
  const midB = 2;
  const midC = 3;
  const midD = 4;
  const shipping = 0;
  return items.length + tax + shipping;
}
`,
        ),
      (r) =>
        r.write(
          'src/pricing.ts',
          `export function calculateTotal(items: number[]): number {
  const tax = 5;
  const midA = 1;
  const midB = 2;
  const midC = 3;
  const midD = 4;
  const shipping = 0;
  return items.length + tax + shipping;
}
`,
        ),
      (r) =>
        r.write(
          'src/pricing.ts',
          `export function calculateTotal(items: number[]): number {
  const tax = 0;
  const midA = 1;
  const midB = 2;
  const midC = 3;
  const midD = 4;
  const shipping = 10;
  return items.length + tax + shipping;
}
`,
        ),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(hasRule(report, 'same-symbol-modified')).toBe(true);
    // Non-overlapping lines => no textual conflict for this file.
    expect(report.findings.filter((f) => f.rule === 'textual-conflict')).toHaveLength(0);
  });
});

describe('signature/caller conflict', () => {
  it('flags a signature change on one branch with a caller change on the other', async () => {
    repo = diverge(
      (r) => {
        r.write(
          'src/pricing.ts',
          `export function applyDiscount(total: number): number { return total * 0.9; }
`,
        );
        r.write(
          'src/checkout.ts',
          `import { applyDiscount } from './pricing';
export function checkout(total: number): number { return applyDiscount(total); }
`,
        );
      },
      (r) =>
        r.write(
          'src/pricing.ts',
          `export function applyDiscount(total: number, tier: string): number { return total * (tier === 'gold' ? 0.8 : 0.9); }
`,
        ),
      (r) =>
        r.write(
          'src/checkout.ts',
          `import { applyDiscount } from './pricing';
export function checkout(total: number): number {
  const discounted = applyDiscount(total);
  return discounted;
}
`,
        ),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    const finding = report.findings.find((f) => f.rule === 'signature-caller-conflict');
    expect(finding).toBeDefined();
    expect(finding!.evidence.some((e) => e.detail.includes('added required parameter'))).toBe(true);
  });
});

describe('deleted-symbol reference', () => {
  it('flags a symbol removed on one branch but still imported on the other', async () => {
    repo = diverge(
      (r) => {
        r.write(
          'src/util.ts',
          `export function helper(x: number): number { return x * 2; }
export function other(): number { return 1; }
`,
        );
        r.write(
          'src/consumer.ts',
          `import { helper } from './util';
export function useHelper(): number { return helper(21); }
`,
        );
      },
      (r) =>
        r.write(
          'src/util.ts',
          `export function other(): number { return 1; }
`,
        ),
      (r) =>
        r.write(
          'src/consumer.ts',
          `import { helper } from './util';
export function useHelper(): number {
  const value = helper(21);
  return value;
}
`,
        ),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(hasRule(report, 'deleted-symbol-referenced')).toBe(true);
  });
});

describe('dependency and lockfile conflicts', () => {
  it('flags conflicting dependency versions', async () => {
    repo = diverge(
      (r) =>
        r.write(
          'package.json',
          `${JSON.stringify({ name: 'x', dependencies: { lodash: '^4.17.20' } }, null, 2)}\n`,
        ),
      (r) =>
        r.write(
          'package.json',
          `${JSON.stringify({ name: 'x', dependencies: { lodash: '^4.17.21' } }, null, 2)}\n`,
        ),
      (r) =>
        r.write(
          'package.json',
          `${JSON.stringify({ name: 'x', dependencies: { lodash: '^4.18.0' } }, null, 2)}\n`,
        ),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(hasRule(report, 'dependency-version-conflict')).toBe(true);
  });

  it('flags simultaneous lockfile edits', async () => {
    repo = diverge(
      (r) =>
        r.write('package-lock.json', `line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\n`),
      (r) =>
        r.write(
          'package-lock.json',
          `line1-base\nline2\nline3\nline4\nline5\nline6\nline7\nline8\n`,
        ),
      (r) =>
        r.write(
          'package-lock.json',
          `line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8-head\n`,
        ),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(hasRule(report, 'lockfile-overlap')).toBe(true);
  });
});

describe('affected tests', () => {
  it('discovers tests importing a changed file and flags uncovered files', async () => {
    repo = new TempRepo();
    repo.write('src/pricing.ts', 'export function calc(x: number){ return x; }\n');
    repo.write('src/tax.ts', 'export function tax(x: number){ return x * 0.1; }\n');
    repo.write(
      'tests/pricing.test.ts',
      "import { calc } from '../src/pricing';\ntest('calc', () => { expect(calc(1)).toBe(1); });\n",
    );
    repo.commit('O');
    repo.branch('feature');
    repo.checkout('feature');
    repo.write('src/pricing.ts', 'export function calc(x: number){ return x + 1; }\n');
    repo.write('src/tax.ts', 'export function tax(x: number){ return x * 0.2; }\n');
    repo.commit('head');
    repo.checkout('main');

    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(report.tests.affected.some((t) => t.path === 'tests/pricing.test.ts')).toBe(true);
    expect(report.tests.uncovered).toContain('src/tax.ts');
  });
});

describe('rename detection', () => {
  it('reports renamed files with their previous path', async () => {
    repo = new TempRepo();
    repo.write(
      'src/old-name.ts',
      'export function stable(){ return 42; }\n// padding line\n// padding line\n',
    );
    repo.commit('O');
    repo.branch('feature');
    repo.checkout('feature');
    repo.git('mv', 'src/old-name.ts', 'src/new-name.ts');
    repo.write(
      'src/new-name.ts',
      'export function stable(){ return 42; }\n// padding line\n// changed\n',
    );
    repo.commit('rename');
    repo.checkout('main');

    const report = await repo.analyze({ base: 'main', head: 'feature' });
    const renamed = report.changedFiles.find((f) => f.status === 'renamed');
    expect(renamed).toBeDefined();
    expect(renamed!.oldPath).toBe('src/old-name.ts');
    expect(renamed!.path).toBe('src/new-name.ts');
  });
});

describe('textual conflict', () => {
  it('flags files that conflict in a three-way merge', async () => {
    repo = diverge(
      (r) => r.write('conf.txt', 'shared line\n'),
      (r) => r.write('conf.txt', 'base line\n'),
      (r) => r.write('conf.txt', 'head line\n'),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(hasRule(report, 'textual-conflict')).toBe(true);
    expect(report.risk).toBe('critical');
  });
});

describe('unrelated histories (no merge base)', () => {
  it('does not crash and emits a warning diagnostic', async () => {
    repo = new TempRepo();
    repo.write('a.ts', 'export const a = 1;\n');
    repo.commit('main root');
    // Orphan branch with an unrelated root commit.
    repo.git('checkout', '-q', '--orphan', 'other');
    repo.git('rm', '-rf', '.');
    repo.write('b.ts', 'export const b = 2;\n');
    repo.commit('other root');
    repo.checkout('main');

    const report = await repo.analyze({ base: 'main', head: 'other' });
    expect(report.refs.mergeBase).toBeNull();
    expect(report.diagnostics.some((d) => d.level === 'warning')).toBe(true);
  });
});

describe('shallow clone', () => {
  it('detects a shallow clone and reports it', async () => {
    const origin = diverge(
      (r) => r.write('a.ts', 'export const a = 1;\n'),
      (r) => r.write('a.ts', 'export const a = 2;\n'),
      (r) => r.write('a.ts', 'export const a = 3;\n'),
    );
    const shallowDir = mkdtempSync(join(tmpdir(), 'merge-shallow-'));
    extraCleanup.push(shallowDir, origin.dir);
    // A `file://` URL is required for --depth to take effect; local-path clones ignore
    // it. pathToFileURL produces a valid URL on every platform (including Windows).
    execFileSync(
      'git',
      ['clone', '--depth=1', '--no-single-branch', pathToFileURL(origin.dir).href, shallowDir],
      { stdio: 'pipe' },
    );
    const git = new GitClient(shallowDir);
    expect(await git.isShallow()).toBe(true);
    const report = await analyze(git, {
      ...DEFAULT_CONFIG,
      base: 'origin/main',
      head: 'origin/feature',
    });
    expect(report.diagnostics.some((d) => /shallow/i.test(d.message))).toBe(true);
  });
});

describe('paths with spaces and unicode', () => {
  it('handles them without crashing', async () => {
    repo = new TempRepo();
    repo.write('src/a b/café.ts', 'export const x = 1;\n');
    repo.commit('O');
    repo.branch('feature');
    repo.checkout('feature');
    repo.write('src/a b/café.ts', 'export const x = 2;\n');
    repo.commit('head');
    repo.checkout('main');
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(report.changedFiles.some((f) => f.path === 'src/a b/café.ts')).toBe(true);
  });
});

describe('safety', () => {
  it('never modifies the working tree, index, or branches', async () => {
    repo = diverge(
      (r) => r.write('src/a.ts', 'export function f(){ return 1; }\n'),
      (r) => r.write('src/a.ts', 'export function f(){ return 2; }\n'),
      (r) => r.write('src/a.ts', 'export function f(){ return 3; }\n'),
    );
    const branchesBefore = repo.git('branch', '--list');
    const headBefore = repo.git('rev-parse', 'HEAD').trim();
    await repo.analyze({ base: 'main', head: 'feature' });
    expect(repo.status()).toBe('');
    expect(repo.git('rev-parse', 'HEAD').trim()).toBe(headBefore);
    expect(repo.git('branch', '--list')).toBe(branchesBefore);
  });
});

describe('python same-symbol', () => {
  it('flags a Python function changed by both branches', async () => {
    repo = diverge(
      (r) =>
        r.write(
          'app.py',
          `def total(items):
    base = sum(items)
    tax = 0
    shipping = 0
    return base + tax + shipping
`,
        ),
      (r) =>
        r.write(
          'app.py',
          `def total(items):
    base = sum(items)
    tax = 5
    shipping = 0
    return base + tax + shipping
`,
        ),
      (r) =>
        r.write(
          'app.py',
          `def total(items):
    base = sum(items)
    tax = 0
    shipping = 9
    return base + tax + shipping
`,
        ),
    );
    const report = await repo.analyze({ base: 'main', head: 'feature' });
    expect(hasRule(report, 'same-symbol-modified')).toBe(true);
  });
});
