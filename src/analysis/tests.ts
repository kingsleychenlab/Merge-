import { basename, dirname, join } from 'node:path/posix';
import type { GitClient } from '../git/gitClient.js';
import { parseFile } from '../parsers/index.js';
import type {
  AffectedTest,
  ChangedFile,
  Diagnostic,
  Finding,
  Language,
  TestImpact,
} from '../types.js';
import { languageForPath } from '../util/paths.js';
import { compileMatchers, matchesAnyCompiled } from '../util/glob.js';
import { moduleKey, resolveModule } from './moduleResolve.js';
import { createFinding } from './findings.js';

/** Caps that keep whole-repo test analysis bounded on large repositories. */
const MAX_GRAPH_FILES = 2500;
const MAX_TEST_FILES = 4000;

export interface TestImpactResult {
  impact: TestImpact;
  findings: Finding[];
  diagnostics: Diagnostic[];
}

interface RepoFile {
  path: string;
  language: Language;
  isTest: boolean;
}

/**
 * Determine which tests are likely affected by the changed source files, using
 * import edges, filename conventions, and bounded transitive dependency traversal.
 * Also flags changed source files with no detected test coverage.
 */
export async function analyzeTestImpact(
  git: GitClient,
  headSha: string,
  changedFiles: ChangedFile[],
  options: { ignore: string[]; testPatterns: string[]; maxDepth: number },
): Promise<TestImpactResult> {
  const diagnostics: Diagnostic[] = [];
  const ignoreMatchers = compileMatchers(options.ignore);
  const testMatchers = compileMatchers(options.testPatterns);

  const repoFiles = classifyRepoFiles(await git.listFiles(headSha), ignoreMatchers, testMatchers);
  const testFiles = repoFiles.filter((f) => f.isTest).slice(0, MAX_TEST_FILES);
  const sourceFiles = repoFiles.filter((f) => !f.isTest);

  const changedSource = changedFiles.filter(
    (f) => f.language && !f.isTest && !f.ignored && !f.isBinary && f.status !== 'deleted',
  );
  const changedKeys = new Map<string, string>(); // moduleKey -> changed file path
  for (const f of changedSource) changedKeys.set(moduleKey(f.path), f.path);

  // Parse imports for test files always; for source files only if within budget.
  const buildGraph = sourceFiles.length + testFiles.length <= MAX_GRAPH_FILES;
  if (!buildGraph) {
    diagnostics.push({
      level: 'info',
      message: `Repository has ${sourceFiles.length + testFiles.length} analyzable files; transitive test impact was skipped for performance. Direct and filename-based test impact is still reported.`,
    });
  }

  const importEdges = new Map<string, Set<string>>(); // moduleKey -> imported moduleKeys
  const filesToParse = buildGraph ? [...sourceFiles, ...testFiles] : testFiles;
  for (const file of filesToParse) {
    const content = await git.showFile(headSha, file.path);
    if (content === null) continue;
    let analysis;
    try {
      analysis = await parseFile(file.path, content, file.language);
    } catch {
      continue;
    }
    if (!analysis) continue;
    const targets = new Set<string>();
    for (const imp of analysis.imports) {
      const resolved = resolveModule(file.path, imp.source, file.language);
      if (resolved !== null) targets.add(resolved);
    }
    importEdges.set(moduleKey(file.path), targets);
  }

  // Reverse BFS from changed modules to their importers, tracking origin changed files.
  const reachedDepth = new Map<string, number>();
  const reachedOrigins = new Map<string, Set<string>>();
  const reverse = buildReverseGraph(importEdges);
  const queue: string[] = [];
  for (const key of changedKeys.keys()) {
    reachedDepth.set(key, 0);
    reachedOrigins.set(key, new Set([key]));
    queue.push(key);
  }
  while (queue.length > 0) {
    const key = queue.shift()!;
    const depth = reachedDepth.get(key)!;
    if (depth >= options.maxDepth) continue;
    for (const importer of reverse.get(key) ?? []) {
      const nextDepth = depth + 1;
      const origins = reachedOrigins.get(key)!;
      const existing = reachedDepth.get(importer);
      if (existing === undefined || existing > nextDepth) {
        reachedDepth.set(importer, nextDepth);
        reachedOrigins.set(importer, new Set(origins));
        queue.push(importer);
      } else {
        const set = reachedOrigins.get(importer)!;
        for (const o of origins) set.add(o);
      }
    }
  }

  const affected: AffectedTest[] = [];
  const coveredChangedKeys = new Set<string>();

  for (const test of testFiles) {
    const key = moduleKey(test.path);
    const depth = reachedDepth.get(key);
    const convOrigins = filenameConventionTargets(test, changedKeys);
    let reason: 'direct' | 'transitive' | null = null;
    let effectiveDepth = 0;
    const origins = new Set<string>(convOrigins);

    if (depth !== undefined && depth > 0) {
      reason = depth === 1 ? 'direct' : 'transitive';
      effectiveDepth = depth;
      for (const o of reachedOrigins.get(key) ?? []) origins.add(o);
    }
    if (convOrigins.length > 0) {
      reason = 'direct';
      effectiveDepth = Math.min(effectiveDepth || 0, 0);
    }
    // A changed test file is itself directly affected.
    if (changedFiles.some((f) => f.path === test.path && f.status !== 'deleted')) {
      reason = 'direct';
      effectiveDepth = 0;
    }
    if (!reason) continue;

    for (const o of origins) coveredChangedKeys.add(o);
    // Even with no traced origin, a changed test covers itself.
    affected.push({
      path: test.path,
      reason,
      depth: effectiveDepth,
      via: [...origins].map((k) => changedKeys.get(k) ?? k).sort(),
    });
  }

  // Mark direct-import coverage for uncovered computation even when the test wasn't
  // added above due to depth limits handled already; origins captured above.
  affected.sort((a, b) => a.path.localeCompare(b.path));

  const uncovered: string[] = [];
  const findings: Finding[] = [];
  for (const f of changedSource) {
    const key = moduleKey(f.path);
    if (coveredChangedKeys.has(key)) continue;
    if (f.isTest) continue;
    uncovered.push(f.path);
    findings.push(
      createFinding('no-test-coverage', {
        summary: `No test detected for changed file ${f.path}`,
        file: f.path,
        keyParts: ['notest', f.path],
        evidence: [
          { label: 'File', detail: f.path, file: f.path },
          {
            label: 'Detection',
            detail: buildGraph
              ? 'No test imports, references, or transitively depends on this file.'
              : 'No test imports or is named after this file (transitive analysis was skipped).',
          },
        ],
      }),
    );
  }
  uncovered.sort();

  return { impact: { affected, uncovered }, findings, diagnostics };
}

function classifyRepoFiles(
  paths: string[],
  ignoreMatchers: RegExp[],
  testMatchers: RegExp[],
): RepoFile[] {
  const out: RepoFile[] = [];
  for (const path of paths) {
    const language = languageForPath(path);
    if (!language) continue;
    if (matchesAnyCompiled(path, ignoreMatchers)) continue;
    out.push({ path, language, isTest: matchesAnyCompiled(path, testMatchers) });
  }
  return out;
}

function buildReverseGraph(edges: Map<string, Set<string>>): Map<string, string[]> {
  const reverse = new Map<string, string[]>();
  for (const [from, targets] of edges) {
    for (const to of targets) {
      const list = reverse.get(to);
      if (list) list.push(from);
      else reverse.set(to, [from]);
    }
  }
  return reverse;
}

/** Match a test to changed sources by filename convention (foo.test.ts <-> foo.ts). */
function filenameConventionTargets(test: RepoFile, changedKeys: Map<string, string>): string[] {
  const out: string[] = [];
  const dir = dirname(test.path);
  const base = basename(test.path);
  const candidates = new Set<string>();

  // strip .test/.spec segments and extensions
  const stem = base.replace(/\.(test|spec)\.[jt]sx?$/, '').replace(/\.[jt]sx?$/, '');
  // Python: test_foo.py <-> foo.py, foo_test.py <-> foo.py
  const pyStem = base
    .replace(/^test_/, '')
    .replace(/_test\.py$/, '.py')
    .replace(/\.py$/, '');

  for (const candidateStem of [stem, pyStem]) {
    // same directory as the test
    candidates.add(moduleKey(join(dir, candidateStem)));
    // `__tests__/foo.test.ts` -> `foo` in the parent directory
    candidates.add(moduleKey(join(dir.replace(/(^|\/)__tests__$/, ''), candidateStem)));
    // `tests/` or `test/` mirrored alongside `src/`
    candidates.add(moduleKey(join(dir.replace(/(^|\/)tests?(\/|$)/, '$1'), candidateStem)));
    candidates.add(moduleKey(join(dir.replace(/(^|\/)tests?(\/|$)/, '$1src$2'), candidateStem)));
  }

  for (const key of changedKeys.keys()) {
    if (candidates.has(key)) out.push(key);
  }
  return [...new Set(out)];
}
