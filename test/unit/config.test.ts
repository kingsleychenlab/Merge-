import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configFileSchema,
  resolveConfig,
  loadConfigFile,
  findConfigFile,
  ConfigError,
  DEFAULT_IGNORE,
} from '../../src/config.js';

describe('configFileSchema', () => {
  it('accepts a full valid config', () => {
    const result = configFileSchema.safeParse({
      base: 'main',
      'fail-on': 'high',
      languages: ['typescript', 'python'],
      ignore: ['dist/**'],
      'test-patterns': ['**/*.test.ts'],
      'max-dependency-depth': 3,
    });
    expect(result.success).toBe(true);
  });

  it('rejects unknown fields', () => {
    const result = configFileSchema.safeParse({ base: 'main', unknownField: true });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid fail-on value', () => {
    const result = configFileSchema.safeParse({ 'fail-on': 'severe' });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid language', () => {
    const result = configFileSchema.safeParse({ languages: ['rust'] });
    expect(result.success).toBe(false);
  });

  it('rejects a negative max-dependency-depth', () => {
    const result = configFileSchema.safeParse({ 'max-dependency-depth': -1 });
    expect(result.success).toBe(false);
  });
});

describe('config file loading', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'merge-config-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('finds and parses .merge.yml', () => {
    writeFileSync(join(dir, '.merge.yml'), 'base: develop\nfail-on: critical\n');
    const path = findConfigFile(dir);
    expect(path).not.toBeNull();
    const parsed = loadConfigFile(path!);
    expect(parsed.base).toBe('develop');
    expect(parsed['fail-on']).toBe('critical');
  });

  it('throws ConfigError on invalid YAML content', () => {
    writeFileSync(join(dir, '.merge.yml'), 'base: [unclosed\n');
    const path = findConfigFile(dir)!;
    expect(() => loadConfigFile(path)).toThrow(ConfigError);
  });

  it('throws ConfigError on unknown fields', () => {
    writeFileSync(join(dir, '.merge.yml'), 'nope: true\n');
    expect(() => loadConfigFile(findConfigFile(dir)!)).toThrow(ConfigError);
  });

  it('layers defaults < file < overrides', () => {
    writeFileSync(join(dir, '.merge.yml'), 'base: develop\nignore:\n  - custom/**\n');
    const config = resolveConfig(dir, { failOn: 'low' });
    expect(config.base).toBe('develop'); // from file
    expect(config.failOn).toBe('low'); // from override
    // file ignore is merged on top of defaults
    expect(config.ignore).toContain('custom/**');
    for (const def of DEFAULT_IGNORE) expect(config.ignore).toContain(def);
  });

  it('uses defaults when no config file exists', () => {
    const config = resolveConfig(dir);
    expect(config.base).toBe('main');
    expect(config.failOn).toBe('high');
    expect(config.languages).toEqual(['typescript', 'javascript', 'python']);
  });
});
