import pc from 'picocolors';
import type { AnalysisReport, Finding, RiskLevel, Severity } from '../types.js';
import { GitClient } from '../git/gitClient.js';

export interface TextOptions {
  color?: boolean;
}

type Colors = ReturnType<typeof pc.createColors>;

function severityColor(colors: Colors, level: RiskLevel): (s: string) => string {
  switch (level) {
    case 'critical':
      return (s) => colors.bold(colors.magenta(s));
    case 'high':
      return (s) => colors.bold(colors.red(s));
    case 'medium':
      return (s) => colors.yellow(s);
    case 'low':
      return (s) => colors.cyan(s);
    default:
      return (s) => colors.green(s);
  }
}

/** Render a human-readable terminal report. Honors `color: false` for `--no-color`. */
export function renderText(report: AnalysisReport, options: TextOptions = {}): string {
  const colors = pc.createColors(options.color ?? true);
  const lines: string[] = [];
  const push = (s = ''): void => {
    lines.push(s);
  };

  push(colors.bold('MERGE RISK REPORT'));
  push();
  push(`Base: ${report.refs.base.ref} (${GitClient.short(report.refs.base.sha)})`);
  push(`Head: ${report.refs.head.ref} (${GitClient.short(report.refs.head.sha)})`);
  if (report.refs.mergeBase) {
    push(`Merge base: ${GitClient.short(report.refs.mergeBase.sha)}`);
  } else {
    push(`Merge base: ${colors.yellow('none (unrelated histories)')}`);
  }
  const riskColor = severityColor(colors, report.risk);
  push(`Risk: ${riskColor(report.risk.toUpperCase())}  (score ${report.score})`);
  push();

  if (report.findings.length === 0) {
    push(colors.green('No semantic risks found.'));
  } else {
    const noun = report.findings.length === 1 ? 'risk' : 'risks';
    push(`${report.findings.length} ${noun} found`);
    push();
    report.findings.forEach((finding, i) => {
      renderFinding(finding, i + 1, colors, push);
      push();
    });
  }

  renderTests(report, colors, push);
  renderDiagnostics(report, colors, push);

  return lines.join('\n');
}

function renderFinding(
  finding: Finding,
  index: number,
  colors: Colors,
  push: (s?: string) => void,
): void {
  const sevColor = severityColor(colors, finding.severity);
  push(`${colors.bold(`${index}.`)} ${finding.summary}`);
  push(`   Severity: ${sevColor(finding.severity.toUpperCase())}`);
  push(`   Rule: ${finding.rule}   ID: ${colors.dim(finding.id)}`);
  for (const ev of finding.evidence) {
    const loc = ev.line !== undefined && ev.file ? colors.dim(`  (${ev.file}:${ev.line})`) : '';
    push(`   ${colors.dim('•')} ${ev.label}: ${ev.detail}${loc}`);
  }
}

function renderTests(report: AnalysisReport, colors: Colors, push: (s?: string) => void): void {
  const { affected, uncovered } = report.tests;
  if (affected.length > 0) {
    push(colors.bold('Affected tests:'));
    for (const test of affected) {
      const tag = test.reason === 'direct' ? 'direct' : `transitive, depth ${test.depth}`;
      push(`- ${test.path} ${colors.dim(`(${tag})`)}`);
    }
    push();
  }
  if (uncovered.length > 0) {
    push(colors.bold('Changed files with no detected test:'));
    for (const file of uncovered) {
      push(`- ${file}`);
    }
    push();
  }
}

function renderDiagnostics(
  report: AnalysisReport,
  colors: Colors,
  push: (s?: string) => void,
): void {
  const warnings = report.diagnostics.filter((d) => d.level === 'warning' || d.level === 'error');
  if (warnings.length === 0) return;
  push(colors.bold('Notes:'));
  for (const d of warnings) {
    const marker = d.level === 'error' ? colors.red('error') : colors.yellow('warning');
    push(`- ${marker}: ${d.message}`);
  }
  push();
}

/** One-line summary suitable for a status message. */
export function renderSummaryLine(report: AnalysisReport): string {
  const bySeverity = report.summary.bySeverity;
  const parts: string[] = [];
  const order: Severity[] = ['critical', 'high', 'medium', 'low'];
  for (const sev of order) {
    if (bySeverity[sev] > 0) parts.push(`${bySeverity[sev]} ${sev}`);
  }
  const detail = parts.length > 0 ? ` (${parts.join(', ')})` : '';
  return `Merge risk: ${report.risk.toUpperCase()} — ${report.summary.findings} finding${report.summary.findings === 1 ? '' : 's'}${detail}`;
}
