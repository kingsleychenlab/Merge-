import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Language, Parser } from 'web-tree-sitter';

/**
 * Lazily create a Node `require`. This is only needed for the node_modules
 * resolution fallback (normal npm/npx usage). In the bundled GitHub Action the
 * vendored wasm directory is always found first, so this is never called — which
 * matters because `createRequire` is not reliably available inside the bundle.
 */
function nodeRequire(): NodeRequire {
  return createRequire(import.meta.url);
}

/** Grammar file base names, keyed by the identifier we use internally. */
export type GrammarName = 'typescript' | 'tsx' | 'javascript' | 'python';

let vendoredDir: string | null | undefined;

/**
 * Locate a directory that vendors all wasm files (grammars + runtime), if present.
 * This is used by the bundled GitHub Action where node_modules is not available.
 * Falls back to package resolution during normal npm/npx usage.
 */
function findVendoredDir(): string | null {
  if (vendoredDir !== undefined) return vendoredDir;
  const candidates: string[] = [];
  const envDir = process.env.MERGE_WASM_DIR;
  if (envDir) candidates.push(envDir);
  const here = dirname(fileURLToPath(import.meta.url));
  candidates.push(join(here, 'wasm'), join(here, '..', 'wasm'), join(here, '..', '..', 'wasm'));
  for (const dir of candidates) {
    if (existsSync(join(dir, 'tree-sitter.wasm'))) {
      vendoredDir = dir;
      return dir;
    }
  }
  vendoredDir = null;
  return null;
}

function runtimeWasmPath(): string {
  const dir = findVendoredDir();
  if (dir) return join(dir, 'tree-sitter.wasm');
  return nodeRequire().resolve('web-tree-sitter/tree-sitter.wasm');
}

function grammarWasmPath(name: GrammarName): string {
  const dir = findVendoredDir();
  if (dir) {
    const p = join(dir, `tree-sitter-${name}.wasm`);
    if (existsSync(p)) return p;
  }
  return nodeRequire().resolve(`tree-sitter-wasms/out/tree-sitter-${name}.wasm`);
}

let initPromise: Promise<void> | null = null;

/** Initialize the tree-sitter runtime exactly once. */
export async function initTreeSitter(): Promise<void> {
  if (!initPromise) {
    const runtime = runtimeWasmPath();
    initPromise = Parser.init({
      locateFile: (path: string) => (path.endsWith('.wasm') ? runtime : path),
    });
  }
  await initPromise;
}

const languageCache = new Map<GrammarName, Language>();

/** Load (and cache) a grammar. Requires {@link initTreeSitter} to have run. */
export async function loadLanguage(name: GrammarName): Promise<Language> {
  const cached = languageCache.get(name);
  if (cached) return cached;
  await initTreeSitter();
  const lang = await Language.load(grammarWasmPath(name));
  languageCache.set(name, lang);
  return lang;
}

const parserCache = new Map<GrammarName, Parser>();

/** Get (and cache) a configured parser for a grammar. */
export async function getParser(name: GrammarName): Promise<Parser> {
  const cached = parserCache.get(name);
  if (cached) return cached;
  const lang = await loadLanguage(name);
  const parser = new Parser();
  parser.setLanguage(lang);
  parserCache.set(name, parser);
  return parser;
}
