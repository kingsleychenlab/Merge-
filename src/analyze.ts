import { basename } from 'node:path/posix';
import type { ResolvedConfig } from './config.js';
import type { GitClient } from './git/gitClient.js';
import { resolveRefs } from './git/refs.js';
import { diffFiles } from './git/diff.js';
import { detectTextualConflicts } from './git/mergeTree.js';
import { analyzeAt, type FileEntry } from './analysis/collect.js';
import { detectSemanticConflicts, importedPackages } from './analysis/conflicts.js';
import { analyzeDependencies } from './analysis/dependencies.js';
import { detectBehavioralOverlap } from './analysis/behavioral.js';
import { analyzeTestImpact } from './analysis/tests.js';
import { overallRisk, severityCounts, sortFindings, totalScore } from './analysis/scoring.js';
import { SCHEMA_VERSION, TOOL_NAME, toolVersion } from './meta.js';
import type { AnalysisReport, ChangedFile, Diagnostic, FileAnalysis, Finding } from './types.js';

/**
 * Run the full merge-risk analysis and produce a serializable report. This is the
 * single entry point used by both the CLI and the GitHub Action. It never mutates
 * the repository.
 */
export async function analyze(git: GitClient, config: ResolvedConfig): Promise<AnalysisReport> {
  await git.assertRepo();

  const diagnostics: Diagnostic[] = [];
  const { refs, diagnostics: refDiags } = await resolveRefs(git, config.base, config.head);
  diagnostics.push(...refDiags);

  const ancestorSha = refs.mergeBase?.sha ?? null;
  const diffOptions = { ignore: config.ignore, testPatterns: config.testPatterns };

  // The head diff is the pull request's own changes; the base diff is what the base
  // branch changed since the branches diverged. With no common ancestor we fall back
  // to a two-way base..head diff and skip three-way semantic rules.
  const headDiff = ancestorSha
    ? await diffFiles(git, ancestorSha, refs.head.sha, diffOptions)
    : await diffFiles(git, refs.base.sha, refs.head.sha, diffOptions);
  const baseDiff = ancestorSha ? await diffFiles(git, ancestorSha, refs.base.sha, diffOptions) : [];

  const headByPath = new Map(headDiff.map((f) => [f.path, f]));
  const baseByPath = new Map(baseDiff.map((f) => [f.path, f]));

  // Build the set of source files to analyze at each revision.
  const sourceEntries = buildSourceEntries(headDiff, baseDiff, headByPath, baseByPath);

  const ancestorRes = ancestorSha
    ? await analyzeAt(
        git,
        ancestorSha,
        sourceEntries.map((e) => ({ ...e, readPath: e.ancestorPath })),
      )
    : { byPath: new Map<string, FileAnalysis>(), diagnostics: [] };
  const baseRes = ancestorSha
    ? await analyzeAt(
        git,
        refs.base.sha,
        sourceEntries.map((e) => ({ ...e, readPath: e.basePath })),
      )
    : { byPath: new Map<string, FileAnalysis>(), diagnostics: [] };
  const headRes = await analyzeAt(
    git,
    refs.head.sha,
    sourceEntries.map((e) => ({ ...e, readPath: e.headPath })),
  );
  diagnostics.push(...ancestorRes.diagnostics, ...baseRes.diagnostics, ...headRes.diagnostics);

  const baseChangedPaths = new Set(
    sourceEntries.filter((e) => baseByPath.has(e.keyPath)).map((e) => e.keyPath),
  );
  const headChangedPaths = new Set(
    sourceEntries.filter((e) => headByPath.has(e.keyPath)).map((e) => e.keyPath),
  );

  // Textual conflicts (files changed on both branches are the candidate set).
  const bothChangedAll = headDiff
    .filter((f) => !f.isBinary && !f.ignored && baseByPath.has(f.path))
    .map((f) => f.path);
  const textual = await detectTextualConflicts(git, refs, bothChangedAll);
  diagnostics.push(...textual.diagnostics);

  const findings: Finding[] = [];

  // Semantic (symbol-level) rules.
  findings.push(
    ...detectSemanticConflicts({
      refs,
      baseChangedPaths,
      headChangedPaths,
      ancestor: ancestorRes.byPath,
      base: baseRes.byPath,
      head: headRes.byPath,
      textualConflicts: textual.conflictedFiles,
    }),
  );

  // Dependency and configuration rules.
  const headConfig = headDiff.filter((f) => isConfigLike(f) && !f.ignored);
  const baseConfig = baseDiff.filter((f) => isConfigLike(f) && !f.ignored);
  const headPackages = importedPackages(headRes.byPath.values());
  const depResult = await analyzeDependencies(git, refs, headConfig, baseConfig, headPackages);
  findings.push(...depResult.findings);
  diagnostics.push(...depResult.diagnostics);

  // Behavioral overlap (needs both branches).
  if (ancestorSha) {
    const behavioral = await detectBehavioralOverlap(
      git,
      refs,
      baseDiff.filter((f) => f.language && !f.ignored),
      headDiff.filter((f) => f.language && !f.ignored),
    );
    findings.push(...behavioral);
  }

  // Test impact.
  const testResult = await analyzeTestImpact(git, refs.head.sha, headDiff, {
    ignore: config.ignore,
    testPatterns: config.testPatterns,
    maxDepth: config.maxDependencyDepth,
  });
  findings.push(...testResult.findings);
  diagnostics.push(...testResult.diagnostics);

  const deduped = dedupeById(findings);
  const sorted = sortFindings(deduped);
  const score = totalScore(sorted);
  const risk = overallRisk(sorted);

  return {
    schemaVersion: SCHEMA_VERSION,
    tool: { name: TOOL_NAME, version: toolVersion() },
    generatedAt: new Date().toISOString(),
    refs: {
      base: refs.base,
      head: refs.head,
      mergeBase: refs.mergeBase,
    },
    risk,
    score,
    findings: sorted,
    changedFiles: headDiff,
    tests: testResult.impact,
    diagnostics,
    summary: {
      findings: sorted.length,
      bySeverity: severityCounts(sorted),
      filesChanged: headDiff.length,
    },
  };
}

interface SourceEntry extends FileEntry {
  keyPath: string;
  ancestorPath: string;
  basePath: string;
  headPath: string;
}

function buildSourceEntries(
  headDiff: ChangedFile[],
  baseDiff: ChangedFile[],
  headByPath: Map<string, ChangedFile>,
  baseByPath: Map<string, ChangedFile>,
): SourceEntry[] {
  const entries = new Map<string, SourceEntry>();
  for (const file of [...headDiff, ...baseDiff]) {
    if (!file.language || file.ignored || file.isBinary) continue;
    if (entries.has(file.path)) continue;
    const head = headByPath.get(file.path);
    const base = baseByPath.get(file.path);
    const ancestorPath = head?.oldPath ?? base?.oldPath ?? file.path;
    // At the base tip: if the base branch touched this path, use it; if only the head
    // branch renamed it, the base tip still has the old name.
    const basePath = base ? file.path : head?.status === 'renamed' ? head.oldPath! : file.path;
    // At the head tip: symmetric.
    const headPath = head ? file.path : base?.status === 'renamed' ? base.oldPath! : file.path;
    entries.set(file.path, {
      keyPath: file.path,
      language: file.language,
      readPath: file.path,
      ancestorPath,
      basePath,
      headPath,
    });
  }
  return [...entries.values()];
}

const ENV_TEMPLATE = /(^|\/)\.env(\.[\w-]+)?(\.(example|sample|template|local))?$/;

function isConfigLike(file: ChangedFile): boolean {
  if (file.category === 'json' || file.category === 'toml' || file.category === 'yaml') {
    return true;
  }
  if (file.category === 'lockfile') return true;
  const base = basename(file.path);
  if (ENV_TEMPLATE.test(file.path) || base.startsWith('.env')) return true;
  return false;
}

function dedupeById(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const f of findings) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    out.push(f);
  }
  return out;
}
