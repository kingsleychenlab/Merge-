import { describe, it, expect, afterEach, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TempRepo } from '../helpers/tempRepo.js';
import { run } from '../../src/cli.js';

let repo: TempRepo | undefined;
afterEach(() => {
  repo?.cleanup();
  repo = undefined;
  process.exitCode = 0;
  vi.restoreAllMocks();
});

interface Captured {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(args: string[]): Promise<Captured> {
  let stdout = '';
  let stderr = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stdout += chunk.toString();
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stderr += chunk.toString();
    return true;
  });
  const code = await run(['node', 'merge', ...args]);
  return { code, stdout, stderr };
}

/**
 * A repo with a same-symbol conflict (HIGH) but no textual conflict: the two
 * branches edit lines that are separated by stable context, so git merges cleanly.
 */
function conflictRepo(): TempRepo {
  const body = (a: number, b: number): string =>
    `export function f(x: number){\n  const a = ${a};\n  const m1 = 1;\n  const m2 = 2;\n  const m3 = 3;\n  const b = ${b};\n  return x + a + b + m1 + m2 + m3;\n}\n`;
  const r = new TempRepo();
  r.write('src/a.ts', body(1, 2));
  r.commit('O');
  r.branch('feature');
  r.write('src/a.ts', body(9, 2)); // base edits line 2
  r.commit('base');
  r.checkout('feature');
  r.write('src/a.ts', body(1, 8)); // head edits line 6
  r.commit('head');
  r.checkout('main');
  return r;
}

describe('cli analyze', () => {
  it('prints a JSON report and exits 1 when the threshold is reached', async () => {
    repo = conflictRepo();
    const { code, stdout } = await runCli([
      'analyze',
      '--cwd',
      repo.dir,
      '--base',
      'main',
      '--head',
      'feature',
      '--format',
      'json',
      '--fail-on',
      'high',
    ]);
    const report = JSON.parse(stdout) as { findings: { rule: string }[] };
    expect(report.findings.some((f) => f.rule === 'same-symbol-modified')).toBe(true);
    expect(code).toBe(1);
  });

  it('exits 0 when findings are below the threshold', async () => {
    repo = conflictRepo();
    const { code } = await runCli([
      'analyze',
      '--cwd',
      repo.dir,
      '--base',
      'main',
      '--head',
      'feature',
      '--fail-on',
      'critical',
      '--no-color',
    ]);
    expect(code).toBe(0);
  });

  it('writes the report to --output', async () => {
    repo = conflictRepo();
    const out = join(repo.dir, 'report.sarif');
    await runCli([
      'analyze',
      '--cwd',
      repo.dir,
      '--base',
      'main',
      '--head',
      'feature',
      '--format',
      'sarif',
      '--output',
      out,
    ]);
    expect(existsSync(out)).toBe(true);
    const sarif = JSON.parse(readFileSync(out, 'utf8')) as { version: string };
    expect(sarif.version).toBe('2.1.0');
  });

  it('exits 2 on invalid usage', async () => {
    const { code } = await runCli(['analyze', '--format', 'bogus']);
    expect(code).toBe(2);
  });

  it('exits 2 on analysis failure (unknown ref)', async () => {
    repo = conflictRepo();
    const { code, stderr } = await runCli([
      'analyze',
      '--cwd',
      repo.dir,
      '--base',
      'main',
      '--head',
      'does-not-exist',
    ]);
    expect(code).toBe(2);
    expect(stderr).toMatch(/resolve/i);
  });
});

describe('cli doctor', () => {
  it('reports environment checks and exits 0 in a healthy repo', async () => {
    repo = conflictRepo();
    const { code, stdout } = await runCli(['doctor', '--cwd', repo.dir, '--no-color']);
    expect(stdout).toContain('Tree-sitter grammars');
    expect(code).toBe(0);
  });
});

describe('cli init', () => {
  it('creates a .merge.yml', async () => {
    repo = new TempRepo();
    const { stdout } = await runCli(['init', '--cwd', repo.dir, '--no-color']);
    expect(stdout).toContain('.merge.yml');
    expect(existsSync(join(repo.dir, '.merge.yml'))).toBe(true);
  });
});

describe('cli explain', () => {
  it('explains a rule by id', async () => {
    const { code, stdout } = await runCli(['explain', 'same-symbol-modified', '--no-color']);
    expect(code).toBe(0);
    expect(stdout).toContain('Same symbol modified by both branches');
  });
});

describe('cli changed-symbols', () => {
  it('lists changed symbols as json', async () => {
    repo = conflictRepo();
    const { stdout } = await runCli([
      'changed-symbols',
      '--cwd',
      repo.dir,
      '--base',
      'main',
      '--head',
      'feature',
      '--format',
      'json',
    ]);
    const result = JSON.parse(stdout) as { symbols: { name: string }[] };
    expect(result.symbols.some((s) => s.name === 'f')).toBe(true);
  });
});
