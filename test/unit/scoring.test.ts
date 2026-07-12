import { describe, it, expect } from 'vitest';
import {
  riskFromScore,
  overallRisk,
  shouldFail,
  totalScore,
  severityCounts,
  sortFindings,
} from '../../src/analysis/scoring.js';
import { severityRank } from '../../src/analysis/rules.js';
import type { Finding, Severity } from '../../src/types.js';

function finding(severity: Severity, weight: number, id = `${severity}-${weight}`): Finding {
  return {
    id,
    rule: 'same-symbol-modified',
    severity,
    weight,
    title: 't',
    summary: 's',
    evidence: [],
  };
}

describe('severityRank', () => {
  it('orders none < low < medium < high < critical', () => {
    expect(severityRank('none')).toBeLessThan(severityRank('low'));
    expect(severityRank('low')).toBeLessThan(severityRank('medium'));
    expect(severityRank('medium')).toBeLessThan(severityRank('high'));
    expect(severityRank('high')).toBeLessThan(severityRank('critical'));
  });
});

describe('riskFromScore', () => {
  it('maps thresholds deterministically', () => {
    expect(riskFromScore(0)).toBe('none');
    expect(riskFromScore(4)).toBe('low');
    expect(riskFromScore(5)).toBe('medium');
    expect(riskFromScore(10)).toBe('high');
    expect(riskFromScore(20)).toBe('critical');
    expect(riskFromScore(100)).toBe('critical');
  });
});

describe('overallRisk', () => {
  it('is none with no findings', () => {
    expect(overallRisk([])).toBe('none');
  });
  it('escalates to the most severe single finding even at a low score', () => {
    // One critical finding weight 10 -> score-based high, but severity critical wins.
    expect(overallRisk([finding('critical', 10)])).toBe('critical');
  });
  it('uses the score when it exceeds the max single severity', () => {
    // Three high findings (weight 8 each = 24) -> critical by score.
    expect(
      overallRisk([finding('high', 8, 'a'), finding('high', 8, 'b'), finding('high', 8, 'c')]),
    ).toBe('critical');
  });
});

describe('shouldFail', () => {
  const findings = [finding('medium', 5), finding('low', 2)];
  it('fails when a finding meets the threshold', () => {
    expect(shouldFail(findings, 'medium')).toBe(true);
    expect(shouldFail(findings, 'low')).toBe(true);
  });
  it('passes when no finding meets the threshold', () => {
    expect(shouldFail(findings, 'high')).toBe(false);
    expect(shouldFail(findings, 'critical')).toBe(false);
  });
  it('always passes with no findings', () => {
    expect(shouldFail([], 'low')).toBe(false);
  });
});

describe('totals and sorting', () => {
  it('sums weights', () => {
    expect(totalScore([finding('high', 8), finding('low', 2)])).toBe(10);
  });
  it('counts by severity', () => {
    const counts = severityCounts([finding('high', 8), finding('high', 7), finding('low', 2)]);
    expect(counts).toEqual({ low: 1, medium: 0, high: 2, critical: 0 });
  });
  it('sorts most severe first, then weight, then id', () => {
    const sorted = sortFindings([
      finding('low', 2, 'z'),
      finding('critical', 10, 'c'),
      finding('high', 7, 'b'),
      finding('high', 8, 'a'),
    ]);
    expect(sorted.map((f) => f.id)).toEqual(['c', 'a', 'b', 'z']);
  });
});
