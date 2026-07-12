import { basename } from 'node:path/posix';
import type { GitClient } from '../git/gitClient.js';
import type { ChangedFile, Diagnostic, Finding, ResolvedRefs } from '../types.js';
import { toPosix } from '../util/paths.js';
import { flatten, parseJsonc, parseYamlSafe } from '../util/structured.js';
import { createFinding } from './findings.js';

export interface DependencyAnalysisResult {
  findings: Finding[];
  diagnostics: Diagnostic[];
}

type ManifestKind = 'npm' | 'requirements' | 'pyproject';

/**
 * Detect dependency and configuration merge risks: conflicting version bumps,
 * dependencies removed while still imported, simultaneous lockfile edits, and
 * overlapping structured-config changes.
 */
export async function analyzeDependencies(
  git: GitClient,
  refs: ResolvedRefs,
  headConfig: ChangedFile[],
  baseConfig: ChangedFile[],
  headImportedPackages: Set<string>,
): Promise<DependencyAnalysisResult> {
  const findings: Finding[] = [];
  const diagnostics: Diagnostic[] = [];
  if (refs.mergeBase === null) {
    // Without a common ancestor we cannot reason about three-way config conflicts.
    return { findings, diagnostics };
  }
  const ancestor = refs.mergeBase.sha;

  const headByPath = new Map(headConfig.map((f) => [f.path, f]));
  const baseByPath = new Map(baseConfig.map((f) => [f.path, f]));
  const bothPaths = [...headByPath.keys()].filter((p) => baseByPath.has(p)).sort();

  for (const path of bothPaths) {
    const category = headByPath.get(path)!.category;
    if (category === 'lockfile') {
      findings.push(lockfileOverlapFinding(path));
      continue;
    }

    const contentO = await git.showFile(ancestor, path);
    const contentA = await git.showFile(refs.base.sha, path);
    const contentB = await git.showFile(refs.head.sha, path);
    if (contentA === null || contentB === null) continue;

    let handled = false;
    const manifest = manifestKind(path);
    if (manifest) {
      const versionFindings = detectVersionConflicts(
        path,
        manifest,
        contentO ?? '',
        contentA,
        contentB,
      );
      findings.push(...versionFindings);
      handled ||= versionFindings.length > 0;
    }

    const structuredFindings = detectSharedKeyConflicts(path, contentO ?? '', contentA, contentB);
    findings.push(...structuredFindings);
    handled ||= structuredFindings.length > 0;

    if (!handled) {
      findings.push(configConflictFinding(path));
    }
  }

  // Removed-while-imported can be triggered by a change on a single branch.
  const removedFindings = await detectRemovedDependencies(
    git,
    refs,
    headConfig,
    baseConfig,
    headImportedPackages,
  );
  findings.push(...removedFindings);

  return { findings, diagnostics: dedupeFindingsInPlace(findings, diagnostics) };
}

function manifestKind(path: string): ManifestKind | null {
  const base = basename(toPosix(path));
  if (base === 'package.json') return 'npm';
  if (base === 'requirements.txt' || /^requirements.*\.txt$/.test(base)) return 'requirements';
  if (base === 'pyproject.toml') return 'pyproject';
  return null;
}

/** Extract a name -> version-spec map from a manifest's raw content. */
export function extractDependencies(kind: ManifestKind, content: string): Map<string, string> {
  switch (kind) {
    case 'npm':
      return extractNpmDeps(content);
    case 'requirements':
      return extractRequirements(content);
    case 'pyproject':
      return extractPyproject(content);
  }
}

function extractNpmDeps(content: string): Map<string, string> {
  const out = new Map<string, string>();
  const json = parseJsonc(content);
  if (json === null || typeof json !== 'object') return out;
  const obj = json as Record<string, unknown>;
  for (const section of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const deps = obj[section];
    if (deps && typeof deps === 'object' && !Array.isArray(deps)) {
      for (const [name, version] of Object.entries(deps as Record<string, unknown>)) {
        out.set(name, String(version));
      }
    }
  }
  return out;
}

function normalizePyName(name: string): string {
  return name.trim().toLowerCase().replace(/[_.]/g, '-');
}

function extractRequirements(content: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line || line.startsWith('-')) continue;
    const m = line.match(/^([A-Za-z0-9._-]+)\s*(\[[^\]]*\])?\s*(.*)$/);
    if (!m) continue;
    const name = normalizePyName(m[1]!);
    const spec = (m[3] ?? '').trim();
    out.set(name, spec || '*');
  }
  return out;
}

function extractPyproject(content: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = content.split(/\r?\n/);
  let section = '';
  let inPep621Deps = false;
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '');
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]/);
    if (sectionMatch) {
      section = sectionMatch[1]!.trim();
      inPep621Deps = false;
      continue;
    }
    // Poetry-style table: name = "^1.2.3"
    if (
      /^tool\.poetry\.(dependencies|dev-dependencies)$/.test(section) ||
      /^tool\.poetry\.group\..*\.dependencies$/.test(section)
    ) {
      const m = line.match(/^\s*["']?([A-Za-z0-9._-]+)["']?\s*=\s*(.+)$/);
      if (m) {
        const name = normalizePyName(m[1]!);
        if (name !== 'python') out.set(name, m[2]!.trim());
      }
      continue;
    }
    // PEP 621: [project] dependencies = [ "name==1.2", ... ]
    if (section === 'project') {
      if (/^\s*(optional-)?dependencies\s*=\s*\[/.test(line)) inPep621Deps = true;
      if (inPep621Deps) {
        const specs = line.match(/["']([^"']+)["']/g);
        if (specs) {
          for (const s of specs) {
            const spec = s.slice(1, -1);
            const nm = spec.match(/^([A-Za-z0-9._-]+)/);
            if (nm) out.set(normalizePyName(nm[1]!), spec.slice(nm[1]!.length).trim() || '*');
          }
        }
        if (line.includes(']')) inPep621Deps = false;
      }
    }
  }
  return out;
}

function detectVersionConflicts(
  path: string,
  kind: ManifestKind,
  contentO: string,
  contentA: string,
  contentB: string,
): Finding[] {
  const depsO = extractDependencies(kind, contentO);
  const depsA = extractDependencies(kind, contentA);
  const depsB = extractDependencies(kind, contentB);
  const findings: Finding[] = [];
  const names = new Set<string>([...depsA.keys(), ...depsB.keys()]);
  for (const name of [...names].sort()) {
    const vO = depsO.get(name);
    const vA = depsA.get(name);
    const vB = depsB.get(name);
    if (vA === undefined || vB === undefined) continue;
    const baseChanged = vA !== vO;
    const headChanged = vB !== vO;
    if (baseChanged && headChanged && vA !== vB) {
      findings.push(
        createFinding('dependency-version-conflict', {
          summary: `${name} set to different versions by each branch (${vA} vs ${vB})`,
          file: path,
          keyParts: ['depver', path, name, vA, vB],
          evidence: [
            { label: 'Dependency', detail: name },
            { label: 'Common ancestor', detail: vO ?? '(absent)' },
            { label: 'Base branch', detail: vA, file: path },
            { label: 'Head branch', detail: vB, file: path },
          ],
        }),
      );
    }
  }
  return findings;
}

async function detectRemovedDependencies(
  git: GitClient,
  refs: ResolvedRefs,
  headConfig: ChangedFile[],
  baseConfig: ChangedFile[],
  headImportedPackages: Set<string>,
): Promise<Finding[]> {
  const ancestor = refs.mergeBase!.sha;
  const findings: Finding[] = [];

  const scan = async (files: ChangedFile[], tipSha: string, branch: 'base' | 'head') => {
    for (const file of files) {
      const kind = manifestKind(file.path);
      if (!kind) continue;
      const contentO = await git.showFile(ancestor, file.path);
      const contentTip = await git.showFile(tipSha, file.path);
      if (contentO === null || contentTip === null) continue;
      const depsO = extractDependencies(kind, contentO);
      const depsTip = extractDependencies(kind, contentTip);
      for (const name of depsO.keys()) {
        if (depsTip.has(name)) continue;
        if (!headImportedPackages.has(packageRoot(name))) continue;
        findings.push(
          createFinding('dependency-removed-still-imported', {
            summary: `${name} was removed from ${file.path} on the ${branch} branch but is still imported`,
            file: file.path,
            keyParts: ['depremoved', file.path, name, branch],
            evidence: [
              { label: 'Dependency', detail: name },
              { label: 'Removed on', detail: `${branch} branch`, file: file.path },
              { label: 'Still imported', detail: 'a changed source file imports this package' },
            ],
          }),
        );
      }
    }
  };

  await scan(baseConfig, refs.base.sha, 'base');
  await scan(headConfig, refs.head.sha, 'head');
  return findings;
}

function detectSharedKeyConflicts(
  path: string,
  contentO: string,
  contentA: string,
  contentB: string,
): Finding[] {
  const parse = pickStructuredParser(path);
  if (!parse) return [];
  const o = parse(contentO);
  const a = parse(contentA);
  const b = parse(contentB);
  if (a === null || b === null) return [];
  const flatO = flatten(o ?? {});
  const flatA = flatten(a);
  const flatB = flatten(b);

  const isNpm = basename(path) === 'package.json';
  const conflicting: string[] = [];
  const keys = new Set<string>([...flatA.keys(), ...flatB.keys()]);
  for (const key of keys) {
    // Dependency sections are handled by version-conflict detection.
    if (
      isNpm &&
      /^(dependencies|devDependencies|peerDependencies|optionalDependencies)\b/.test(key)
    ) {
      continue;
    }
    const vO = flatO.get(key);
    const vA = flatA.get(key);
    const vB = flatB.get(key);
    if (vA !== vO && vB !== vO && vA !== vB) {
      conflicting.push(key);
    }
  }
  if (conflicting.length === 0) return [];
  conflicting.sort();
  const shown = conflicting.slice(0, 8);
  return [
    createFinding('shared-config-key', {
      summary: `${conflicting.length} configuration key${conflicting.length === 1 ? '' : 's'} changed differently by both branches in ${path}`,
      file: path,
      keyParts: ['sharedkey', path, ...conflicting],
      evidence: [
        { label: 'File', detail: path },
        ...shown.map((k) => ({ label: 'Conflicting key', detail: k, file: path })),
        ...(conflicting.length > shown.length
          ? [{ label: 'And more', detail: `${conflicting.length - shown.length} additional keys` }]
          : []),
      ],
    }),
  ];
}

function pickStructuredParser(path: string): ((s: string) => unknown) | null {
  const base = basename(path).toLowerCase();
  if (base.endsWith('.json')) return parseJsonc;
  if (base.endsWith('.yml') || base.endsWith('.yaml')) return parseYamlSafe;
  return null;
}

function lockfileOverlapFinding(path: string): Finding {
  return createFinding('lockfile-overlap', {
    summary: `Both branches edited the lockfile ${path}`,
    file: path,
    keyParts: ['lockfile', path],
    evidence: [
      { label: 'Lockfile', detail: path, file: path },
      {
        label: 'Recommendation',
        detail: 'Regenerate the lockfile from the merged manifest instead of merging line by line.',
      },
    ],
  });
}

function configConflictFinding(path: string): Finding {
  return createFinding('config-conflict', {
    summary: `Both branches changed the configuration file ${path}`,
    file: path,
    keyParts: ['config', path],
    evidence: [{ label: 'File', detail: path, file: path }],
  });
}

/** First path segment of a package specifier, preserving npm scopes. */
export function packageRoot(specifier: string): string {
  const s = toPosix(specifier);
  if (s.startsWith('@')) {
    const parts = s.split('/');
    return parts.slice(0, 2).join('/');
  }
  return s.split('/')[0] ?? s;
}

function dedupeFindingsInPlace(findings: Finding[], diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  let write = 0;
  for (let read = 0; read < findings.length; read += 1) {
    const f = findings[read]!;
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    findings[write] = f;
    write += 1;
  }
  findings.length = write;
  return diagnostics;
}
