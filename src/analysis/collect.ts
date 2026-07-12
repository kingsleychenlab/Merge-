import type { GitClient } from '../git/gitClient.js';
import { parseFile } from '../parsers/index.js';
import type { Diagnostic, FileAnalysis, Language } from '../types.js';
import { contentLooksBinary } from '../util/paths.js';

/** A file to analyze at a given revision. */
export interface FileEntry {
  /** Path to read from the object database at this revision. */
  readPath: string;
  /** Key to store the resulting analysis under (usually the head-side path). */
  keyPath: string;
  language: Language;
}

export interface CollectResult {
  byPath: Map<string, FileAnalysis>;
  diagnostics: Diagnostic[];
}

/**
 * Read and parse a set of files at a single revision. Missing files (e.g. a file
 * that does not exist at the ancestor) are simply absent from the result. Parse
 * failures and oversized files are recorded as diagnostics but never throw.
 */
export async function analyzeAt(
  git: GitClient,
  rev: string,
  entries: FileEntry[],
): Promise<CollectResult> {
  const byPath = new Map<string, FileAnalysis>();
  const diagnostics: Diagnostic[] = [];

  for (const entry of entries) {
    const content = await git.showFile(rev, entry.readPath);
    if (content === null) continue; // absent at this revision
    if (contentLooksBinary(content)) {
      diagnostics.push({
        level: 'info',
        message: `Skipped binary-looking file at ${rev}`,
        file: entry.keyPath,
      });
      continue;
    }
    try {
      const analysis = await parseFile(entry.keyPath, content, entry.language);
      if (analysis === null) {
        diagnostics.push({
          level: 'warning',
          message: `Skipped ${entry.keyPath}: exceeds the maximum parse size.`,
          file: entry.keyPath,
        });
        continue;
      }
      if (analysis.hasParseErrors) {
        diagnostics.push({
          level: 'info',
          message: `${entry.keyPath} contains syntax the parser could not fully understand; symbol analysis may be incomplete.`,
          file: entry.keyPath,
        });
      }
      byPath.set(entry.keyPath, analysis);
    } catch (err) {
      diagnostics.push({
        level: 'warning',
        message: `Failed to analyze ${entry.keyPath} at ${rev}: ${(err as Error).message}`,
        file: entry.keyPath,
      });
    }
  }

  return { byPath, diagnostics };
}
