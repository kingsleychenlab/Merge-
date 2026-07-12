import { createRequire } from 'node:module';

/** Public name of the tool, used in reports and SARIF. */
export const TOOL_NAME = 'merge';

/** JSON report schema version. Bump on breaking changes to the report shape. */
export const SCHEMA_VERSION = '1.0.0';

/**
 * Version injected at bundle time for the GitHub Action (where package.json is not
 * resolvable). Replaced by the build; falls back to package.json resolution.
 */
const BUNDLED_VERSION = '__MERGE_VERSION__';

/** Resolve the installed tool version from package.json (or the bundled constant). */
export function toolVersion(): string {
  if (!BUNDLED_VERSION.startsWith('__MERGE')) {
    return BUNDLED_VERSION;
  }
  try {
    const require = createRequire(import.meta.url);
    const pkg = require('../package.json') as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
