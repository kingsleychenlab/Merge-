import { extname } from 'node:path';
import type { FileAnalysis, Language } from '../types.js';
import { getParser, type GrammarName } from './wasm.js';
import { extractEcmascript } from './ecmascript.js';
import { extractPython } from './python.js';

/** Maximum source size (bytes) Merge will parse. Larger files are skipped. */
export const MAX_PARSE_BYTES = 2 * 1024 * 1024;

export class ParseError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
    this.name = 'ParseError';
  }
}

function grammarFor(path: string, language: Language): GrammarName {
  const ext = extname(path).toLowerCase();
  if (language === 'python') return 'python';
  if (language === 'javascript') return 'javascript';
  // TypeScript: .tsx needs the tsx grammar; everything else uses typescript.
  if (ext === '.tsx') return 'tsx';
  return 'typescript';
}

/**
 * Parse a single source file and extract its structural analysis. Returns null
 * when the file is too large to parse. The `hasParseErrors` flag is set when the
 * tree contains error nodes; extraction still proceeds on a best-effort basis.
 */
export async function parseFile(
  path: string,
  content: string,
  language: Language,
): Promise<FileAnalysis | null> {
  if (Buffer.byteLength(content, 'utf8') > MAX_PARSE_BYTES) {
    return null;
  }
  const grammar = grammarFor(path, language);
  const parser = await getParser(grammar);
  const tree = parser.parse(content);
  if (!tree) {
    throw new ParseError(`Tree-sitter failed to parse ${path}`, path);
  }
  const root = tree.rootNode;
  const hasParseErrors = root.hasError;

  const extracted = language === 'python' ? extractPython(root) : extractEcmascript(root);

  const analysis: FileAnalysis = {
    path,
    language,
    symbols: extracted.symbols,
    imports: extracted.imports,
    exports: extracted.exports,
    calls: extracted.calls,
    hasParseErrors,
  };
  tree.delete();
  return analysis;
}
