import type { AnalysisReport } from '../types.js';

/**
 * Render the analysis report as stable, pretty-printed JSON. The output is a direct
 * serialization of {@link AnalysisReport}; its shape is versioned via
 * `report.schemaVersion`.
 */
export function renderJson(report: AnalysisReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
