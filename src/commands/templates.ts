import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Default `.merge.yml` written by `merge init`. */
export const MERGE_CONFIG_TEMPLATE = `# Merge configuration
# Docs: https://github.com/kingsleychenlab/merge#configuration

# Default base branch to compare against.
base: main

# Fail the CLI/Action when a finding at or above this severity exists.
# One of: low | medium | high | critical
fail-on: high

# Languages to analyze.
languages:
  - typescript
  - javascript
  - python

# Globs to ignore (added to Merge's built-in defaults such as node_modules and dist).
ignore:
  - dist/**
  - build/**
  - generated/**
  - vendor/**

# Globs that identify test files (used for affected-test detection).
test-patterns:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "**/*.spec.ts"
  - "**/*.test.js"
  - "**/*.spec.js"
  - "tests/**/*.py"
  - "**/test_*.py"

# Maximum depth for transitive dependency traversal in test-impact analysis.
max-dependency-depth: 4
`;

export interface WriteTemplateResult {
  path: string;
  created: boolean;
}

/** Write the starter config to `<cwd>/.merge.yml`, unless one already exists. */
export function writeMergeConfigTemplate(cwd: string): WriteTemplateResult {
  const path = resolve(cwd, '.merge.yml');
  if (existsSync(path)) {
    return { path, created: false };
  }
  writeFileSync(path, MERGE_CONFIG_TEMPLATE);
  return { path, created: true };
}
