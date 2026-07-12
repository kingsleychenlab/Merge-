import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { Language, Severity } from './types.js';

/** Default globs for files that should never be parsed or reported on. */
export const DEFAULT_IGNORE = [
  '**/node_modules/**',
  'dist/**',
  'build/**',
  'out/**',
  'coverage/**',
  'vendor/**',
  'generated/**',
  '**/*.min.js',
  '**/*.d.ts',
];

/** Default globs identifying test files. */
export const DEFAULT_TEST_PATTERNS = [
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.test.js',
  '**/*.test.jsx',
  '**/*.spec.ts',
  '**/*.spec.tsx',
  '**/*.spec.js',
  '**/*.spec.jsx',
  '**/test_*.py',
  '**/*_test.py',
  'tests/**/*.py',
  'test/**/*.py',
  '**/__tests__/**/*.{ts,tsx,js,jsx}',
];

export const ALL_LANGUAGES: Language[] = ['typescript', 'javascript', 'python'];

const languageSchema = z.enum(['typescript', 'javascript', 'python']);
const severitySchema = z.enum(['low', 'medium', 'high', 'critical']);

/**
 * Schema for `.merge.yml`. Uses kebab-case keys as written in the file and rejects
 * unknown keys so typos surface as errors rather than being silently ignored.
 */
export const configFileSchema = z
  .object({
    base: z.string().min(1).optional(),
    head: z.string().min(1).optional(),
    'fail-on': severitySchema.optional(),
    languages: z.array(languageSchema).nonempty().optional(),
    ignore: z.array(z.string()).optional(),
    'test-patterns': z.array(z.string()).nonempty().optional(),
    'max-dependency-depth': z.number().int().min(0).max(20).optional(),
  })
  .strict();

export type ConfigFile = z.infer<typeof configFileSchema>;

/** Fully-resolved, normalized configuration used throughout analysis. */
export interface ResolvedConfig {
  base: string;
  head: string;
  failOn: Severity;
  languages: Language[];
  ignore: string[];
  testPatterns: string[];
  maxDependencyDepth: number;
}

export const DEFAULT_CONFIG: ResolvedConfig = {
  base: 'main',
  head: 'HEAD',
  failOn: 'high',
  languages: ALL_LANGUAGES,
  ignore: DEFAULT_IGNORE,
  testPatterns: DEFAULT_TEST_PATTERNS,
  maxDependencyDepth: 4,
};

/** Raised when a config file exists but fails to parse or validate. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const CONFIG_FILENAMES = ['.merge.yml', '.merge.yaml'];

/** Find the config file path in `cwd`, or null if none exists. */
export function findConfigFile(cwd: string): string | null {
  for (const name of CONFIG_FILENAMES) {
    const p = resolve(cwd, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Parse and validate a `.merge.yml` file. Throws {@link ConfigError} on failure. */
export function loadConfigFile(path: string): ConfigFile {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    throw new ConfigError(`Could not read config file ${path}: ${(err as Error).message}`);
  }
  let data: unknown;
  try {
    data = parseYaml(raw);
  } catch (err) {
    throw new ConfigError(`Invalid YAML in ${path}: ${(err as Error).message}`);
  }
  if (data === null || data === undefined) {
    return {};
  }
  const result = configFileSchema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new ConfigError(`Invalid configuration in ${path}:\n${issues}`);
  }
  return result.data;
}

/** CLI-provided overrides. Undefined values fall through to file/defaults. */
export interface ConfigOverrides {
  base?: string;
  head?: string;
  failOn?: Severity;
  languages?: Language[];
  maxDependencyDepth?: number;
}

function normalizeFileConfig(file: ConfigFile): Partial<ResolvedConfig> {
  const out: Partial<ResolvedConfig> = {};
  if (file.base !== undefined) out.base = file.base;
  if (file.head !== undefined) out.head = file.head;
  if (file['fail-on'] !== undefined) out.failOn = file['fail-on'];
  if (file.languages !== undefined) out.languages = [...file.languages];
  if (file.ignore !== undefined) out.ignore = [...DEFAULT_IGNORE, ...file.ignore];
  if (file['test-patterns'] !== undefined) out.testPatterns = [...file['test-patterns']];
  if (file['max-dependency-depth'] !== undefined) {
    out.maxDependencyDepth = file['max-dependency-depth'];
  }
  return out;
}

/**
 * Resolve the effective configuration by layering, in increasing precedence:
 * built-in defaults, the `.merge.yml` file (if present), then CLI overrides.
 */
export function resolveConfig(cwd: string, overrides: ConfigOverrides = {}): ResolvedConfig {
  const configPath = findConfigFile(cwd);
  const fileConfig = configPath ? normalizeFileConfig(loadConfigFile(configPath)) : {};

  const cliOverrides: Partial<ResolvedConfig> = {};
  if (overrides.base !== undefined) cliOverrides.base = overrides.base;
  if (overrides.head !== undefined) cliOverrides.head = overrides.head;
  if (overrides.failOn !== undefined) cliOverrides.failOn = overrides.failOn;
  if (overrides.languages !== undefined) cliOverrides.languages = overrides.languages;
  if (overrides.maxDependencyDepth !== undefined) {
    cliOverrides.maxDependencyDepth = overrides.maxDependencyDepth;
  }

  return {
    ...DEFAULT_CONFIG,
    ...fileConfig,
    ...cliOverrides,
  };
}
