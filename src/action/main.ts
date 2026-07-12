import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as core from '@actions/core';
import * as github from '@actions/github';
import { analyze } from '../analyze.js';
import { resolveConfig, type ConfigOverrides } from '../config.js';
import { GitClient } from '../git/gitClient.js';
import { renderMarkdown, renderJson, renderSarif } from '../reports/index.js';
import { shouldFail } from '../analysis/scoring.js';
import { AnalysisError } from '../errors.js';
import type { AnalysisReport, Finding, Language, Severity } from '../types.js';

const LANG_ALIASES: Record<string, Language> = {
  ts: 'typescript',
  typescript: 'typescript',
  js: 'javascript',
  javascript: 'javascript',
  py: 'python',
  python: 'python',
};

function parseLanguages(input: string): Language[] | undefined {
  const langs: Language[] = [];
  for (const raw of input.split(/[\s,]+/)) {
    const key = raw.trim().toLowerCase();
    if (!key) continue;
    const lang = LANG_ALIASES[key];
    if (lang && !langs.includes(lang)) langs.push(lang);
  }
  return langs.length > 0 ? langs : undefined;
}

/** Determine base and head revisions from inputs and the workflow event context. */
function resolveRevisions(baseInput: string, headInput: string): { base: string; head: string } {
  const pr = github.context.payload.pull_request as
    { base?: { sha?: string; ref?: string }; head?: { sha?: string; ref?: string } } | undefined;

  let base = baseInput;
  let head = headInput;

  if (!base) {
    if (pr?.base?.sha) base = pr.base.sha;
    else if (github.context.payload.before) base = String(github.context.payload.before);
    else base = 'HEAD~1';
  }
  if (!head) {
    if (pr?.head?.sha) head = pr.head.sha;
    else head = github.context.sha || 'HEAD';
  }
  return { base, head };
}

/** Best-effort: make sure base and head commits exist locally for merge-base. */
function ensureHistory(cwd: string, base: string, head: string): void {
  const git = (args: string[]): number => {
    const res = spawnSync('git', args, { cwd, stdio: 'ignore' });
    return res.status ?? 1;
  };
  const has = (rev: string): boolean =>
    spawnSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], { cwd, stdio: 'ignore' })
      .status === 0;

  if (!has(base) || !has(head)) {
    // Deepen history so merge-base can be computed.
    git(['fetch', '--no-tags', '--prune', '--unshallow']);
  }
  for (const ref of [base, head]) {
    if (!has(ref) && !/^[0-9a-f]{7,40}$/i.test(ref)) {
      git(['fetch', '--no-tags', 'origin', `${ref}:${ref}`]);
    }
  }
}

function annotationForFinding(finding: Finding): void {
  const props: core.AnnotationProperties = {
    title: `Merge: ${finding.title}`,
    file: finding.file,
    startLine: finding.line,
    endLine: finding.endLine ?? finding.line,
  };
  const message = `${finding.summary}\n${finding.evidence
    .map((e) => `- ${e.label}: ${e.detail}${e.file && e.line ? ` (${e.file}:${e.line})` : ''}`)
    .join('\n')}`;
  const level = annotationLevel(finding.severity);
  if (level === 'error') core.error(message, props);
  else if (level === 'warning') core.warning(message, props);
  else core.notice(message, props);
}

function annotationLevel(severity: Severity): 'error' | 'warning' | 'notice' {
  if (severity === 'critical' || severity === 'high') return 'error';
  if (severity === 'medium') return 'warning';
  return 'notice';
}

async function maybeComment(report: AnalysisReport, token: string, body: string): Promise<void> {
  const pr = github.context.payload.pull_request as { number?: number } | undefined;
  if (!pr?.number) {
    core.info('Comment requested but this is not a pull request event; skipping.');
    return;
  }
  const octokit = github.getOctokit(token);
  const { owner, repo } = github.context.repo;
  const marker = '<!-- merge-risk-report -->';
  const fullBody = `${marker}\n${body}`;
  const existing = await octokit.rest.issues.listComments({
    owner,
    repo,
    issue_number: pr.number,
    per_page: 100,
  });
  const mine = existing.data.find((c) => c.body?.includes(marker));
  if (mine) {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: mine.id, body: fullBody });
  } else {
    await octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: pr.number,
      body: fullBody,
    });
  }
}

export async function run(): Promise<void> {
  try {
    const workingDirectory = core.getInput('working-directory') || '.';
    const cwd = resolve(process.cwd(), workingDirectory);
    const baseInput = core.getInput('base');
    const headInput = core.getInput('head');
    const failOn = (core.getInput('fail-on') || 'high') as Severity;
    const languagesInput = core.getInput('languages');
    const maxDepthInput = core.getInput('max-depth');
    // Parse defensively: getBooleanInput throws when the input is unset/empty.
    const comment = (core.getInput('comment') || 'false').trim().toLowerCase() === 'true';
    const token = core.getInput('github-token');

    const { base, head } = resolveRevisions(baseInput, headInput);
    ensureHistory(cwd, base, head);

    const overrides: ConfigOverrides = { base, head, failOn };
    const langs = parseLanguages(languagesInput);
    if (langs) overrides.languages = langs;
    if (maxDepthInput) {
      const n = Number(maxDepthInput);
      if (Number.isInteger(n) && n >= 0) overrides.maxDependencyDepth = n;
    }

    const config = resolveConfig(cwd, overrides);
    core.info(`Analyzing merge risk: base=${config.base} head=${config.head}`);

    const git = new GitClient(cwd);
    const report = await analyze(git, config);

    // Annotations.
    for (const finding of report.findings) {
      if (finding.file) annotationForFinding(finding);
    }

    // Job summary.
    const markdown = renderMarkdown(report);
    await core.summary.addRaw(markdown).write();

    // Write JSON and SARIF reports to the workspace and expose their paths.
    const jsonPath = resolve(cwd, 'merge-report.json');
    const sarifPath = resolve(cwd, 'merge-results.sarif');
    writeFileSync(jsonPath, renderJson(report));
    writeFileSync(sarifPath, renderSarif(report));

    core.setOutput('risk', report.risk);
    core.setOutput('score', String(report.score));
    core.setOutput('findings-count', String(report.summary.findings));
    core.setOutput('report-json', jsonPath);
    core.setOutput('sarif', sarifPath);

    for (const d of report.diagnostics) {
      if (d.level === 'warning') core.warning(d.message);
    }

    if (comment && token) {
      try {
        await maybeComment(report, token, markdown);
      } catch (err) {
        core.warning(`Failed to post PR comment: ${(err as Error).message}`);
      }
    }

    const summaryLine = `Merge risk: ${report.risk.toUpperCase()} (score ${report.score}, ${report.summary.findings} findings)`;
    if (shouldFail(report.findings, failOn)) {
      core.setFailed(`${summaryLine} — threshold "${failOn}" reached.`);
    } else {
      core.info(`${summaryLine} — below threshold "${failOn}".`);
    }
  } catch (err) {
    if (err instanceof AnalysisError) {
      core.setFailed(err.hint ? `${err.message} ${err.hint}` : err.message);
    } else {
      core.setFailed((err as Error).message);
    }
  }
}

void run();
