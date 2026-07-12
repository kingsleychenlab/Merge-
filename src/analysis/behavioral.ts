import type { GitClient } from '../git/gitClient.js';
import type { ChangedFile, Evidence, Finding, ResolvedRefs } from '../types.js';
import { createFinding } from './findings.js';

interface SurfaceHit {
  key: string;
  file: string;
  line: number;
}

/** Regexes that identify writes/reads of shared runtime surfaces. */
const ENV_PATTERNS: RegExp[] = [
  /process\.env\.([A-Z0-9_]+)/g,
  /process\.env\[\s*['"]([^'"]+)['"]\s*\]/g,
  /os\.environ\[\s*['"]([^'"]+)['"]\s*\]/g,
  /os\.environ\.get\(\s*['"]([^'"]+)['"]/g,
  /os\.getenv\(\s*['"]([^'"]+)['"]/g,
];

const ROUTE_PATTERNS: RegExp[] = [
  /\.(?:get|post|put|delete|patch|options|use|route|all)\(\s*['"`]([/][^'"`]*)['"`]/g,
  /@\w+\.(?:route|get|post|put|delete|patch)\(\s*['"`]([/][^'"`]*)['"`]/g,
];

function collectSurfaces(content: string, file: string): SurfaceHit[] {
  const hits: SurfaceHit[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const re of ENV_PATTERNS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        hits.push({ key: `env:${m[1]}`, file, line: idx + 1 });
      }
    }
    for (const re of ROUTE_PATTERNS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        hits.push({ key: `route:${m[1]}`, file, line: idx + 1 });
      }
    }
  });
  return hits;
}

async function surfacesForFiles(
  git: GitClient,
  rev: string,
  files: ChangedFile[],
): Promise<Map<string, SurfaceHit[]>> {
  const map = new Map<string, SurfaceHit[]>();
  for (const file of files) {
    if (file.status === 'deleted' || file.isBinary || file.ignored || !file.language) continue;
    const content = await git.showFile(rev, file.path);
    if (content === null) continue;
    for (const hit of collectSurfaces(content, file.path)) {
      const existing = map.get(hit.key);
      if (existing) existing.push(hit);
      else map.set(hit.key, [hit]);
    }
  }
  return map;
}

/**
 * Detect behavioral overlap: the same shared surface (environment variable or HTTP
 * route) is touched by changed code on both branches, in different files. This is a
 * conservative, evidence-first heuristic — every finding cites the exact locations.
 */
export async function detectBehavioralOverlap(
  git: GitClient,
  refs: ResolvedRefs,
  baseFiles: ChangedFile[],
  headFiles: ChangedFile[],
): Promise<Finding[]> {
  const baseSurfaces = await surfacesForFiles(git, refs.base.sha, baseFiles);
  const headSurfaces = await surfacesForFiles(git, refs.head.sha, headFiles);

  const findings: Finding[] = [];
  for (const [key, baseHits] of [...baseSurfaces].sort((a, b) => a[0].localeCompare(b[0]))) {
    const headHits = headSurfaces.get(key);
    if (!headHits) continue;
    // Require the touching files to differ, so this is genuinely "separate functions".
    const baseFilesSet = new Set(baseHits.map((h) => h.file));
    const headFilesSet = new Set(headHits.map((h) => h.file));
    const distinct = [...headFilesSet].some((f) => !baseFilesSet.has(f));
    if (!distinct) continue;

    const [kind, name] = key.split(/:(.*)/s);
    const label = kind === 'env' ? 'environment variable' : 'route';
    const baseHit = baseHits[0]!;
    const headHit = headHits[0]!;
    findings.push(
      createFinding('behavioral-overlap', {
        summary: `Both branches touch the ${label} "${name}" in different files`,
        file: headHit.file,
        line: headHit.line,
        keyParts: ['behavioral', key],
        evidence: [
          { label: 'Shared surface', detail: `${label}: ${name ?? key}` },
          ...uniqueEvidence(baseHits, 'Base branch touches'),
          ...uniqueEvidence(headHits, 'Head branch touches'),
        ],
      }),
    );
    void baseHit;
  }
  return findings;
}

function uniqueEvidence(hits: SurfaceHit[], label: string): Evidence[] {
  const seen = new Set<string>();
  const out: Evidence[] = [];
  for (const hit of hits) {
    const k = `${hit.file}:${hit.line}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ label, detail: k, file: hit.file, line: hit.line });
    if (out.length >= 3) break;
  }
  return out;
}
