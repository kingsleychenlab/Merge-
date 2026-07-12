import { GitClient } from '../git/gitClient.js';
import { findConfigFile, loadConfigFile } from '../config.js';
import { initTreeSitter, loadLanguage } from '../parsers/wasm.js';
import { toolVersion } from '../meta.js';

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DoctorResult {
  checks: DoctorCheck[];
  ok: boolean;
}

/**
 * Run environment and repository diagnostics. Never throws — every probe is
 * captured as a pass/fail check so `merge doctor` can report the full picture.
 */
export async function runDoctor(cwd: string): Promise<DoctorResult> {
  const checks: DoctorCheck[] = [];

  // Node version.
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({
    name: 'Node.js >= 20',
    ok: nodeMajor >= 20,
    detail: `found ${process.versions.node}`,
  });

  checks.push({ name: 'Merge version', ok: true, detail: `v${toolVersion()}` });

  const git = new GitClient(cwd);

  // Git repository.
  let isRepo = false;
  try {
    await git.assertRepo();
    isRepo = true;
    checks.push({ name: 'Git repository', ok: true, detail: cwd });
  } catch (err) {
    checks.push({ name: 'Git repository', ok: false, detail: (err as Error).message });
  }

  // Git version and merge-tree support.
  const [maj, min, patch] = await git.version();
  const gitVersion = `${maj}.${min}.${patch}`;
  checks.push({
    name: 'Git available',
    ok: maj > 0,
    detail: maj > 0 ? `v${gitVersion}` : 'git not found on PATH',
  });
  const modernMergeTree = await git.versionAtLeast(2, 38);
  checks.push({
    name: 'merge-tree conflict detection',
    ok: true,
    detail: modernMergeTree
      ? `native (git ${gitVersion} supports --write-tree)`
      : `fallback (git ${gitVersion} < 2.38 uses git merge-file)`,
  });

  // Shallow clone.
  if (isRepo) {
    const shallow = await git.isShallow();
    checks.push({
      name: 'Full history',
      ok: !shallow,
      detail: shallow
        ? 'shallow clone detected; fetch full history (fetch-depth: 0) for accurate results'
        : 'complete history available',
    });
  }

  // Tree-sitter grammars. Load sequentially: concurrent WASM instantiation can
  // race under load, and this path is not performance-sensitive.
  try {
    await initTreeSitter();
    for (const grammar of ['typescript', 'tsx', 'javascript', 'python'] as const) {
      await loadLanguage(grammar);
    }
    checks.push({
      name: 'Tree-sitter grammars',
      ok: true,
      detail: 'typescript, tsx, javascript, python loaded',
    });
  } catch (err) {
    checks.push({
      name: 'Tree-sitter grammars',
      ok: false,
      detail: `failed to load: ${(err as Error).message}`,
    });
  }

  // Config file.
  const configPath = findConfigFile(cwd);
  if (configPath) {
    try {
      loadConfigFile(configPath);
      checks.push({ name: 'Configuration', ok: true, detail: `${configPath} is valid` });
    } catch (err) {
      checks.push({ name: 'Configuration', ok: false, detail: (err as Error).message });
    }
  } else {
    checks.push({
      name: 'Configuration',
      ok: true,
      detail: 'no .merge.yml (using defaults)',
    });
  }

  return { checks, ok: checks.every((c) => c.ok) };
}
