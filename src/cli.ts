#!/usr/bin/env node
import { realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError, Option } from 'commander';
import pc from 'picocolors';
import { analyze } from './analyze.js';
import { computeChangedSymbols } from './commands/changedSymbols.js';
import { runDoctor } from './commands/doctor.js';
import { resolveConfig, ConfigError, type ConfigOverrides, type ResolvedConfig } from './config.js';
import { GitClient } from './git/gitClient.js';
import { AnalysisError } from './errors.js';
import { RULES } from './analysis/rules.js';
import { shouldFail } from './analysis/scoring.js';
import { renderReport, renderSummaryLine, type ReportFormat } from './reports/index.js';
import { writeMergeConfigTemplate } from './commands/templates.js';
import { toolVersion } from './meta.js';
import type { AnalysisReport, Language, RuleId, Severity } from './types.js';

const FORMATS: ReportFormat[] = ['text', 'json', 'markdown', 'sarif'];
const SEVERITIES: Severity[] = ['low', 'medium', 'high', 'critical'];

const LANG_ALIASES: Record<string, Language> = {
  ts: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  javascript: 'javascript',
  py: 'python',
  python: 'python',
};

interface CommonOpts {
  base?: string;
  head?: string;
  format?: ReportFormat;
  output?: string;
  failOn?: Severity;
  maxDepth?: string;
  color?: boolean;
  cwd?: string;
  languages?: string;
}

function addCommonOptions(cmd: Command): Command {
  return cmd
    .option('--base <ref>', 'base revision to merge into')
    .option('--head <ref>', 'head revision being merged')
    .addOption(new Option('--format <format>', 'output format').choices(FORMATS))
    .option('--output <path>', 'write the report to a file instead of stdout')
    .addOption(
      new Option(
        '--fail-on <severity>',
        'exit 1 when a finding at or above this severity exists',
      ).choices(SEVERITIES),
    )
    .option('--max-depth <number>', 'maximum dependency traversal depth')
    .option('--languages <list>', 'comma-separated languages (ts,js,py)')
    .option('--cwd <path>', 'repository directory', process.cwd())
    .option('--no-color', 'disable colored output');
}

function parseLanguages(list: string | undefined): Language[] | undefined {
  if (!list) return undefined;
  const langs: Language[] = [];
  for (const raw of list.split(',')) {
    const key = raw.trim().toLowerCase();
    if (!key) continue;
    const lang = LANG_ALIASES[key];
    if (!lang) {
      throw new AnalysisError(
        `Unknown language "${raw}". Supported: typescript, javascript, python (ts, js, py).`,
      );
    }
    if (!langs.includes(lang)) langs.push(lang);
  }
  return langs.length > 0 ? langs : undefined;
}

function overridesFromOpts(opts: CommonOpts): ConfigOverrides {
  const overrides: ConfigOverrides = {};
  if (opts.base) overrides.base = opts.base;
  if (opts.head) overrides.head = opts.head;
  if (opts.failOn) overrides.failOn = opts.failOn;
  const langs = parseLanguages(opts.languages);
  if (langs) overrides.languages = langs;
  if (opts.maxDepth !== undefined) {
    const n = Number(opts.maxDepth);
    if (!Number.isInteger(n) || n < 0) {
      throw new AnalysisError(
        `--max-depth must be a non-negative integer, got "${opts.maxDepth}".`,
      );
    }
    overrides.maxDependencyDepth = n;
  }
  return overrides;
}

function resolveCwd(opts: CommonOpts): string {
  return resolve(opts.cwd ?? process.cwd());
}

function buildConfig(opts: CommonOpts): { cwd: string; config: ResolvedConfig } {
  const cwd = resolveCwd(opts);
  const config = resolveConfig(cwd, overridesFromOpts(opts));
  return { cwd, config };
}

/** True when colored output is appropriate for this invocation. */
function useColor(opts: CommonOpts, toFile: boolean): boolean {
  if (opts.color === false) return false;
  if (toFile) return false;
  if (process.env.NO_COLOR) return false;
  return Boolean(process.stdout.isTTY);
}

function emit(content: string, output: string | undefined, cwd: string): void {
  if (output) {
    const target = resolve(cwd, output);
    writeFileSync(target, content.endsWith('\n') ? content : `${content}\n`);
    process.stderr.write(`Report written to ${target}\n`);
  } else {
    process.stdout.write(content.endsWith('\n') ? content : `${content}\n`);
  }
}

async function runAnalysis(
  opts: CommonOpts,
): Promise<{ report: AnalysisReport; config: ResolvedConfig }> {
  const { cwd, config } = buildConfig(opts);
  const git = new GitClient(cwd);
  const report = await analyze(git, config);
  return { report, config };
}

async function handleAnalyze(opts: CommonOpts): Promise<number> {
  const { cwd, config } = buildConfig(opts);
  const git = new GitClient(cwd);
  const report = await analyze(git, config);
  const format = opts.format ?? 'text';
  const color = useColor(opts, Boolean(opts.output));
  emit(renderReport(report, format, { color }), opts.output, cwd);
  if (format === 'text' && !opts.output) {
    process.stderr.write(`\n${renderSummaryLine(report)}\n`);
  }
  return shouldFail(report.findings, config.failOn) ? 1 : 0;
}

async function handleChangedSymbols(opts: CommonOpts): Promise<number> {
  const { cwd, config } = buildConfig(opts);
  const git = new GitClient(cwd);
  const result = await computeChangedSymbols(git, config);
  if (opts.format === 'json') {
    emit(`${JSON.stringify(result, null, 2)}\n`, opts.output, cwd);
    return 0;
  }
  const color = useColor(opts, Boolean(opts.output));
  const colors = pc.createColors(color);
  const lines = [colors.bold(`Changed symbols (${result.base}...${result.head})`), ''];
  if (result.symbols.length === 0) {
    lines.push('No changed symbols detected.');
  } else {
    for (const s of result.symbols) {
      const tag = changeTag(colors, s.change);
      const detail = s.detail ? colors.dim(` — ${s.detail}`) : '';
      lines.push(
        `${tag} ${s.kind} ${s.qualifiedName} ${colors.dim(`(${s.file}:${s.line})`)}${detail}`,
      );
    }
  }
  emit(lines.join('\n'), opts.output, cwd);
  return 0;
}

function changeTag(colors: ReturnType<typeof pc.createColors>, change: string): string {
  switch (change) {
    case 'added':
      return colors.green('+ added   ');
    case 'removed':
      return colors.red('- removed ');
    case 'signature':
      return colors.yellow('~ signature');
    default:
      return colors.cyan('~ modified');
  }
}

async function handleAffectedTests(opts: CommonOpts): Promise<number> {
  const { cwd } = buildConfig(opts);
  const { report } = await runAnalysis(opts);
  if (opts.format === 'json') {
    emit(`${JSON.stringify(report.tests, null, 2)}\n`, opts.output, cwd);
    return 0;
  }
  const color = useColor(opts, Boolean(opts.output));
  const colors = pc.createColors(color);
  const lines: string[] = [colors.bold('Affected tests'), ''];
  if (report.tests.affected.length === 0) {
    lines.push('No affected tests detected.');
  } else {
    for (const t of report.tests.affected) {
      const tag = t.reason === 'direct' ? 'direct' : `transitive, depth ${t.depth}`;
      lines.push(`- ${t.path} ${colors.dim(`(${tag})`)}`);
    }
  }
  if (report.tests.uncovered.length > 0) {
    lines.push('', colors.bold('Changed files with no detected test:'));
    for (const f of report.tests.uncovered) lines.push(`- ${f}`);
  }
  emit(lines.join('\n'), opts.output, cwd);
  return 0;
}

async function handleExplain(id: string, opts: CommonOpts): Promise<number> {
  const colors = pc.createColors(useColor(opts, false));
  // If the argument is a rule id, explain the rule directly (no analysis needed).
  if (id in RULES) {
    const rule = RULES[id as RuleId];
    process.stdout.write(
      `${colors.bold(rule.name)} (${rule.id})\n\nSeverity: ${rule.severity.toUpperCase()} · weight ${rule.weight}\n\n${rule.help}\n`,
    );
    return 0;
  }
  const { report } = await runAnalysis(opts);
  const finding = report.findings.find((f) => f.id === id);
  if (!finding) {
    const ids = report.findings.map((f) => f.id).join(', ') || '(none in current analysis)';
    throw new AnalysisError(`No finding with id "${id}".`, `Available finding ids: ${ids}`);
  }
  const rule = RULES[finding.rule];
  const out = [
    colors.bold(finding.summary),
    '',
    `Severity: ${finding.severity.toUpperCase()} · rule: ${finding.rule} · id: ${finding.id}`,
    '',
    rule.help,
    '',
    colors.bold('Evidence:'),
    ...finding.evidence.map((e) => {
      const loc = e.file && e.line ? ` (${e.file}:${e.line})` : e.file ? ` (${e.file})` : '';
      return `  • ${e.label}: ${e.detail}${loc}`;
    }),
  ];
  process.stdout.write(`${out.join('\n')}\n`);
  return 0;
}

async function handleDoctor(opts: CommonOpts): Promise<number> {
  const cwd = resolveCwd(opts);
  const colors = pc.createColors(useColor(opts, false));
  const result = await runDoctor(cwd);
  process.stdout.write(`${colors.bold('merge doctor')}\n\n`);
  for (const check of result.checks) {
    const mark = check.ok ? colors.green('✓') : colors.red('✗');
    process.stdout.write(`  ${mark} ${check.name}: ${colors.dim(check.detail)}\n`);
  }
  process.stdout.write(
    `\n${result.ok ? colors.green('All checks passed.') : colors.yellow('Some checks need attention.')}\n`,
  );
  return result.ok ? 0 : 1;
}

function handleInit(opts: CommonOpts): number {
  const cwd = resolveCwd(opts);
  const colors = pc.createColors(useColor(opts, false));
  const { path, created } = writeMergeConfigTemplate(cwd);
  if (created) {
    process.stdout.write(`${colors.green('Created')} ${path}\n`);
  } else {
    process.stdout.write(`${colors.yellow('Skipped')} ${path} (already exists)\n`);
  }
  return 0;
}

function buildProgram(): Command {
  const program = new Command();
  program
    .name('merge')
    .description('Analyze a branch or pull request for hidden merge risks before merging.')
    .version(toolVersion(), '-v, --version');

  addCommonOptions(
    program
      .command('analyze', { isDefault: true })
      .description('Analyze the branch/PR and print a merge-risk report'),
  ).action(async (opts: CommonOpts) => {
    process.exitCode = await handleAnalyze(opts);
  });

  addCommonOptions(
    program.command('report').description('Render the merge-risk report (alias of analyze)'),
  ).action(async (opts: CommonOpts) => {
    process.exitCode = await handleAnalyze(opts);
  });

  addCommonOptions(
    program.command('changed-symbols').description('List symbols changed by the head branch'),
  ).action(async (opts: CommonOpts) => {
    process.exitCode = await handleChangedSymbols(opts);
  });

  addCommonOptions(
    program.command('affected-tests').description('List tests likely affected by the changes'),
  ).action(async (opts: CommonOpts) => {
    process.exitCode = await handleAffectedTests(opts);
  });

  addCommonOptions(
    program
      .command('explain')
      .argument('<finding-id>', 'a finding id from a report, or a rule id')
      .description('Explain a finding or rule in detail'),
  ).action(async (id: string, opts: CommonOpts) => {
    process.exitCode = await handleExplain(id, opts);
  });

  program
    .command('doctor')
    .option('--cwd <path>', 'repository directory', process.cwd())
    .option('--no-color', 'disable colored output')
    .description('Check the environment and repository for analysis readiness')
    .action(async (opts: CommonOpts) => {
      process.exitCode = await handleDoctor(opts);
    });

  program
    .command('init')
    .option('--cwd <path>', 'repository directory', process.cwd())
    .option('--no-color', 'disable colored output')
    .description('Create a starter .merge.yml configuration file')
    .action((opts: CommonOpts) => {
      process.exitCode = handleInit(opts);
    });

  return program;
}

/** Program entry point. Returns the process exit code. */
export async function run(argv: string[]): Promise<number> {
  const program = buildProgram();
  program.exitOverride();
  try {
    await program.parseAsync(argv);
    return process.exitCode ? Number(process.exitCode) : 0;
  } catch (err) {
    if (err instanceof CommanderError) {
      // Help and version requests exit cleanly.
      if (
        err.code === 'commander.helpDisplayed' ||
        err.code === 'commander.version' ||
        err.code === 'commander.help'
      ) {
        return 0;
      }
      process.stderr.write(`${err.message}\n`);
      return 2;
    }
    if (err instanceof AnalysisError || err instanceof ConfigError) {
      process.stderr.write(`${pc.red('error')}: ${err.message}\n`);
      if (err instanceof AnalysisError && err.hint) {
        process.stderr.write(`${pc.dim(err.hint)}\n`);
      }
      return 2;
    }
    process.stderr.write(`${pc.red('error')}: ${(err as Error).message}\n`);
    return 2;
  }
}

// Execute when invoked directly (not when imported).
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isMainModule()) {
  run(process.argv).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`${pc.red('fatal')}: ${(err as Error).message}\n`);
      process.exitCode = 2;
    },
  );
}
