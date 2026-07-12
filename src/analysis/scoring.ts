import type { Finding, RiskLevel, Severity } from '../types.js';
import { severityRank } from './rules.js';

/** Score thresholds mapping an aggregate weight to a risk level. */
const RISK_THRESHOLDS: { min: number; level: Severity }[] = [
  { min: 20, level: 'critical' },
  { min: 10, level: 'high' },
  { min: 5, level: 'medium' },
  { min: 1, level: 'low' },
];

/** Sum of all finding weights. */
export function totalScore(findings: Finding[]): number {
  return findings.reduce((sum, f) => sum + f.weight, 0);
}

/** Map an aggregate score to a risk level (ignores individual severities). */
export function riskFromScore(score: number): RiskLevel {
  for (const t of RISK_THRESHOLDS) {
    if (score >= t.min) return t.level;
  }
  return 'none';
}

/** Highest individual finding severity, or `none`. */
export function maxSeverity(findings: Finding[]): RiskLevel {
  let rank = 0;
  let level: RiskLevel = 'none';
  for (const f of findings) {
    const r = severityRank(f.severity);
    if (r > rank) {
      rank = r;
      level = f.severity;
    }
  }
  return level;
}

/**
 * Overall risk is the more severe of the score-derived level and the single most
 * severe finding, so one critical finding always surfaces as critical overall.
 */
export function overallRisk(findings: Finding[]): RiskLevel {
  if (findings.length === 0) return 'none';
  const scoreLevel = riskFromScore(totalScore(findings));
  const sevLevel = maxSeverity(findings);
  return severityRank(scoreLevel) >= severityRank(sevLevel) ? scoreLevel : sevLevel;
}

/** Count findings by severity. */
export function severityCounts(findings: Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const f of findings) counts[f.severity] += 1;
  return counts;
}

/**
 * Whether the run should fail given a threshold: true when any finding has a
 * severity at or above `failOn`. With no findings the run always passes.
 */
export function shouldFail(findings: Finding[], failOn: Severity): boolean {
  const threshold = severityRank(failOn);
  return findings.some((f) => severityRank(f.severity) >= threshold);
}

/** Stable ordering: most severe first, then higher weight, then id. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const bySeverity = severityRank(b.severity) - severityRank(a.severity);
    if (bySeverity !== 0) return bySeverity;
    if (b.weight !== a.weight) return b.weight - a.weight;
    return a.id.localeCompare(b.id);
  });
}
