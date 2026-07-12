import { describe, it, expect } from 'vitest';
import { renderJson, renderMarkdown, renderSarif, renderText } from '../../src/reports/index.js';
import { RULES } from '../../src/analysis/rules.js';
import type { AnalysisReport } from '../../src/types.js';

const report: AnalysisReport = {
  schemaVersion: '1.0.0',
  tool: { name: 'merge', version: '9.9.9' },
  generatedAt: '2026-01-01T00:00:00.000Z',
  refs: {
    base: { ref: 'main', sha: 'a'.repeat(40) },
    head: { ref: 'feature', sha: 'b'.repeat(40) },
    mergeBase: { ref: 'merge-base', sha: 'c'.repeat(40) },
  },
  risk: 'high',
  score: 15,
  findings: [
    {
      id: 'same-symbol-modified-abcd1234',
      rule: 'same-symbol-modified',
      severity: 'high',
      weight: 8,
      title: 'Same symbol modified by both branches',
      summary: 'calc() was modified by both branches',
      file: 'src/pricing.ts',
      line: 42,
      endLine: 47,
      evidence: [{ label: 'Symbol', detail: 'function calc', file: 'src/pricing.ts', line: 42 }],
    },
    {
      id: 'no-test-coverage-11112222',
      rule: 'no-test-coverage',
      severity: 'medium',
      weight: 3,
      title: 'Changed code with no detected test',
      summary: 'No test detected for changed file src/tax.ts',
      file: 'src/tax.ts',
      evidence: [{ label: 'File', detail: 'src/tax.ts', file: 'src/tax.ts' }],
    },
  ],
  changedFiles: [
    {
      path: 'src/pricing.ts',
      status: 'modified',
      category: 'typescript',
      language: 'typescript',
      isBinary: false,
      isTest: false,
      ignored: false,
    },
  ],
  tests: {
    affected: [
      { path: 'tests/pricing.test.ts', reason: 'direct', depth: 1, via: ['src/pricing.ts'] },
    ],
    uncovered: ['src/tax.ts'],
  },
  diagnostics: [{ level: 'warning', message: 'shallow clone detected' }],
  summary: {
    findings: 2,
    bySeverity: { low: 0, medium: 1, high: 1, critical: 0 },
    filesChanged: 1,
  },
};

describe('renderJson', () => {
  it('produces stable, parseable JSON matching the report', () => {
    const parsed = JSON.parse(renderJson(report)) as AnalysisReport;
    expect(parsed.schemaVersion).toBe('1.0.0');
    expect(parsed.risk).toBe('high');
    expect(parsed.findings).toHaveLength(2);
    expect(parsed.findings[0]!.id).toBe('same-symbol-modified-abcd1234');
  });
});

describe('renderText', () => {
  it('includes risk, findings and affected tests without ANSI when color is off', () => {
    const text = renderText(report, { color: false });
    expect(text).toContain('MERGE RISK REPORT');
    expect(text).toContain('Risk: HIGH');
    expect(text).toContain('calc() was modified by both branches');
    expect(text).toContain('tests/pricing.test.ts');
    // no ANSI escape codes
    expect(text.includes(String.fromCharCode(27))).toBe(false);
  });
});

describe('renderMarkdown', () => {
  it('produces a summary table and findings table', () => {
    const md = renderMarkdown(report);
    expect(md).toContain('## Merge Risk Report');
    expect(md).toContain('`same-symbol-modified`');
    expect(md).toContain('Affected tests');
  });
});

describe('renderSarif', () => {
  it('produces valid SARIF 2.1.0 with all rules and located results', () => {
    const sarif = JSON.parse(renderSarif(report)) as {
      version: string;
      runs: {
        tool: { driver: { rules: { id: string }[] } };
        results: {
          ruleId: string;
          level: string;
          locations?: { physicalLocation: { region?: { startLine: number } } }[];
        }[];
      }[];
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]!.tool.driver.rules).toHaveLength(Object.keys(RULES).length);
    expect(sarif.runs[0]!.results).toHaveLength(2);
    const first = sarif.runs[0]!.results[0]!;
    expect(first.ruleId).toBe('same-symbol-modified');
    expect(first.level).toBe('error');
    expect(first.locations?.[0]!.physicalLocation.region?.startLine).toBe(42);
  });
});
