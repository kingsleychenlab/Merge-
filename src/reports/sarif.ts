import type { AnalysisReport, Finding, Severity } from '../types.js';
import { RULES } from '../analysis/rules.js';
import type { RuleId } from '../types.js';

/** SARIF level for a severity. */
function sarifLevel(severity: Severity): 'error' | 'warning' | 'note' {
  switch (severity) {
    case 'critical':
    case 'high':
      return 'error';
    case 'medium':
      return 'warning';
    case 'low':
      return 'note';
  }
}

/** GitHub code scanning `security-severity` (0-10) for a severity. */
function securitySeverity(severity: Severity): string {
  switch (severity) {
    case 'critical':
      return '9.5';
    case 'high':
      return '8.0';
    case 'medium':
      return '5.0';
    case 'low':
      return '2.0';
  }
}

const RULE_IDS = Object.keys(RULES) as RuleId[];
const RULE_INDEX = new Map<RuleId, number>(RULE_IDS.map((id, i) => [id, i]));

/** Build the full evidence-annotated message for a finding. */
function findingMessage(finding: Finding): string {
  const lines = [finding.summary];
  for (const ev of finding.evidence) {
    const loc = ev.file && ev.line ? ` (${ev.file}:${ev.line})` : ev.file ? ` (${ev.file})` : '';
    lines.push(`- ${ev.label}: ${ev.detail}${loc}`);
  }
  return lines.join('\n');
}

/**
 * Render the report as SARIF 2.1.0 so findings surface in GitHub code scanning.
 * Every rule from the registry is declared; each result references its rule by
 * index and carries a stable partial fingerprint for cross-run result tracking.
 */
export function renderSarif(report: AnalysisReport): string {
  const rules = RULE_IDS.map((id) => {
    const def = RULES[id];
    return {
      id: def.id,
      name: toPascalCase(def.id),
      shortDescription: { text: def.shortDescription },
      fullDescription: { text: def.help },
      helpUri: `https://github.com/kingsleychenlab/merge/blob/main/docs/RULES.md#${def.id}`,
      help: { text: def.help },
      defaultConfiguration: { level: sarifLevel(def.severity) },
      properties: {
        tags: ['merge-risk'],
        'security-severity': securitySeverity(def.severity),
      },
    };
  });

  const results = report.findings.map((finding) => {
    const ruleIndex = RULE_INDEX.get(finding.rule) ?? 0;
    const result: Record<string, unknown> = {
      ruleId: finding.rule,
      ruleIndex,
      level: sarifLevel(finding.severity),
      message: { text: findingMessage(finding) },
      partialFingerprints: { mergeFindingId: finding.id },
      properties: {
        severity: finding.severity,
        weight: finding.weight,
      },
    };
    if (finding.file) {
      const region: Record<string, number> = {};
      if (finding.line !== undefined) {
        region.startLine = finding.line;
        region.endLine = finding.endLine ?? finding.line;
      }
      result.locations = [
        {
          physicalLocation: {
            artifactLocation: { uri: finding.file },
            ...(Object.keys(region).length > 0 ? { region } : {}),
          },
        },
      ];
    }
    return result;
  });

  const sarif = {
    $schema:
      'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: report.tool.name,
            version: report.tool.version,
            informationUri: 'https://github.com/kingsleychenlab/merge',
            rules,
          },
        },
        columnKind: 'utf16CodeUnits',
        results,
      },
    ],
  };

  return `${JSON.stringify(sarif, null, 2)}\n`;
}

function toPascalCase(id: string): string {
  return id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}
