// Bundle the GitHub Action into a single self-contained CommonJS file.
//
// We use esbuild (not ncc) and target CommonJS deliberately: the project is an ESM
// package, and an ESM bundle breaks web-tree-sitter's internal `createRequire` and
// the node builtins shim. A CJS bundle keeps native `require`/`createRequire`
// working, and esbuild rewrites `import.meta.url` to a __filename-based value.
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'action-dist');
const outFile = join(outDir, 'index.js');
const version = require(join(root, 'package.json')).version;

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// Resolve NodeNext-style `.js` specifiers back to their `.ts` sources.
const resolveTsPlugin = {
  name: 'resolve-ts-extensions',
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /\.js$/ }, (args) => {
      if (!args.path.startsWith('.')) return undefined;
      const tsPath = resolve(args.resolveDir, args.path.replace(/\.js$/, '.ts'));
      if (existsSync(tsPath)) return { path: tsPath };
      return undefined;
    });
  },
};

await build({
  entryPoints: [join(root, 'src', 'action', 'main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: outFile,
  legalComments: 'none',
  logLevel: 'info',
  plugins: [resolveTsPlugin],
  // esbuild stubs `import.meta` as `{}` in CJS output, leaving `import.meta.url`
  // undefined. Redirect it to a real file URL computed from __filename so the
  // wasm loader and web-tree-sitter can locate assets relative to the bundle.
  define: { 'import.meta.url': 'IMPORT_META_URL' },
  banner: {
    js: "const IMPORT_META_URL = require('url').pathToFileURL(__filename).href;",
  },
});

// CommonJS marker so Node treats index.js as CJS despite the ESM project root.
writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`);

// Inject the real version (package.json is not resolvable inside the bundle).
const bundle = readFileSync(outFile, 'utf8');
writeFileSync(outFile, bundle.split('__MERGE_VERSION__').join(version));

// Vendor the tree-sitter runtime + grammar wasm files next to the bundle so the
// loader finds them without node_modules at Action runtime. Sourced directly from
// the installed packages — no separate top-level wasm/ directory to maintain.
const wasmOut = join(outDir, 'wasm');
mkdirSync(wasmOut, { recursive: true });

const wasmSources = [
  require.resolve('web-tree-sitter/tree-sitter.wasm'),
  ...['typescript', 'tsx', 'javascript', 'python'].map((name) =>
    require.resolve(`tree-sitter-wasms/out/tree-sitter-${name}.wasm`),
  ),
];
for (const src of wasmSources) {
  copyFileSync(src, join(wasmOut, src.slice(src.lastIndexOf('/') + 1)));
}

console.log(`Bundled action -> ${outFile}`);
console.log(`Injected version ${version}; copied ${wasmSources.length} wasm files.`);
