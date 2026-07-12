import type { AnalysisReport } from '../types.js';
import { renderText } from './text.js';
import { renderJson } from './json.js';
import { renderMarkdown } from './markdown.js';
import { renderSarif } from './sarif.js';

export type ReportFormat = 'text' | 'json' | 'markdown' | 'sarif';

export const REPORT_FORMATS: ReportFormat[] = ['text', 'json', 'markdown', 'sarif'];

export interface RenderOptions {
  color?: boolean;
}

/** Render an analysis report in the requested format. */
export function renderReport(
  report: AnalysisReport,
  format: ReportFormat,
  options: RenderOptions = {},
): string {
  switch (format) {
    case 'json':
      return renderJson(report);
    case 'markdown':
      return renderMarkdown(report);
    case 'sarif':
      return renderSarif(report);
    case 'text':
    default:
      return renderText(report, { color: options.color });
  }
}

export { renderText, renderJson, renderMarkdown, renderSarif };
export { renderSummaryLine } from './text.js';
