/**
 * Public library API for Merge. Importing this module lets you run the same
 * analysis the CLI and GitHub Action use, and render reports programmatically.
 */
export { analyze } from './analyze.js';
export { GitClient } from './git/gitClient.js';
export {
  resolveConfig,
  loadConfigFile,
  findConfigFile,
  configFileSchema,
  DEFAULT_CONFIG,
  ConfigError,
  type ResolvedConfig,
  type ConfigFile,
} from './config.js';
export {
  renderReport,
  renderText,
  renderJson,
  renderMarkdown,
  renderSarif,
  renderSummaryLine,
  REPORT_FORMATS,
  type ReportFormat,
} from './reports/index.js';
export {
  overallRisk,
  totalScore,
  shouldFail,
  severityCounts,
  sortFindings,
} from './analysis/scoring.js';
export { RULES, severityRank, type RuleDefinition } from './analysis/rules.js';
export { AnalysisError } from './errors.js';
export { SCHEMA_VERSION, TOOL_NAME, toolVersion } from './meta.js';
export type * from './types.js';
