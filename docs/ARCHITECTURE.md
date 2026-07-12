# Architecture

Merge is organized into independent layers: **git → parsing → analysis → scoring →
reporting**, with a thin CLI and GitHub Action on top. Each layer depends only on the
ones below it, and every layer is pure and testable in isolation.

```
src/
  cli.ts            # commander CLI: analyze, report, doctor, init, explain,
                    #   changed-symbols, affected-tests
  index.ts          # public library API
  analyze.ts        # orchestrator: wires git + parsing + rules into a report
  config.ts         # .merge.yml schema (zod) + resolution
  meta.ts           # tool name, schema version, tool version
  errors.ts         # AnalysisError (mapped to exit code 2)
  types.ts          # shared data types == the JSON report schema

  commands/         # CLI subcommand implementations used by cli.ts
    doctor.ts       # `merge doctor` environment/repository diagnostics
    changedSymbols.ts # `merge changed-symbols` implementation
    templates.ts    # `merge init` config template

  git/
    gitClient.ts    # read-only simple-git wrapper + captured spawns
    refs.ts         # resolve base/head/merge-base, shallow/unrelated diagnostics
    diff.ts         # name-status diff with rename detection (NUL-delimited)
    mergeTree.ts    # textual conflict detection (merge-tree / merge-file)

  parsers/
    wasm.ts         # tree-sitter runtime + grammar loading (vendored or node_modules)
    nodeUtils.ts    # tree traversal helpers
    ecmascript.ts   # TypeScript/JavaScript symbol/import/call extraction
    python.ts       # Python extraction
    index.ts        # parseFile(): grammar dispatch + FileAnalysis

  analysis/
    rules.ts        # rule registry (weights, severities, help text)
    findings.ts     # deterministic finding construction + stable ids
    symbols.ts      # symbol diffing (modified/added/removed/signature changed)
    moduleResolve.ts# import specifier -> normalized module key
    conflicts.ts    # semantic rules: same-symbol, signature/caller, deleted-symbol,
                    #   textual, same-module
    dependencies.ts # manifest/config/lockfile rules
    behavioral.ts   # env-var / route overlap
    tests.ts        # affected-test discovery + no-test-coverage
    scoring.ts      # score, risk level, fail decision, ordering

  reports/
    text.ts markdown.ts json.ts sarif.ts index.ts

  action/
    main.ts         # GitHub Action entry (bundled to action-dist/index.js via esbuild)
```

## The three-way model

A pull request proposes merging **head** into **base**. To reason about conflicts,
Merge needs the point where they diverged — the **merge base** `O`:

- `O → head` is the pull request's own diff.
- `O → base` is what the base branch changed since the branch was cut.

A change is a _semantic conflict candidate_ when both diffs touch the same thing.
Merge parses each relevant file at all three revisions (`O`, base tip, head tip) and
compares symbol bodies and signatures:

- **same-symbol-modified** — a symbol's body differs from `O` on _both_ sides.
- **signature-caller-conflict** — a signature differs from `O` on one side while a
  caller changed on the other.
- **deleted-symbol-referenced** — a symbol present in `O` is gone on one side and
  referenced on the other.

Textual conflicts are computed separately with `git merge-tree`, which performs the
full three-way merge in memory without writing anything.

## Symbol identity and hashing

Each extracted symbol has a stable `key` (`kind:qualifiedName`), a `bodyHash`
(normalized full text — formatting-only changes do not register), and a
`signatureHash` (name + ordered params + async + return type). Comparing hashes
across revisions yields precise "changed / signature-changed / added / removed" sets
without heuristics.

## Determinism

- Findings are sorted (severity, then weight, then id) and de-duplicated by id.
- Finding ids are `‹rule›-‹8-hex of a canonical key›`, so the same input always
  yields the same ids — this is what `merge explain <id>` relies on, and it is
  asserted by the e2e test.
- No wall-clock or environment input affects findings (only `generatedAt`).

## Tree-sitter loading

`parsers/wasm.ts` resolves the runtime and grammar `.wasm` files from a **vendored**
`wasm/` directory next to the module when present (the bundled Action ships
`action-dist/wasm/`), otherwise from `node_modules` via `createRequire` (normal
npm/npx usage, where `tree-sitter-wasms` and `web-tree-sitter` are dependencies).
`createRequire` is only touched on the node_modules path, which keeps the CommonJS
Action bundle working.

## The GitHub Action bundle

The Action is bundled with **esbuild to CommonJS** (`scripts/build-action.mjs`).
CommonJS is deliberate: an ESM bundle breaks web-tree-sitter's internal
`createRequire`. esbuild rewrites `import.meta.url` to a `__filename`-based URL via a
banner, and the required `.wasm` files are copied from `node_modules` into
`action-dist/wasm/` so grammars load without `node_modules` at Action runtime. This
`action-dist/` bundle is committed to the repository (GitHub runs the committed
code); everything else builds on demand.

## Safety guarantees

Every git operation is read-only. Merge never checks out, resets, writes refs, stages
files, installs dependencies, or executes project code or tests. Textual conflict
detection uses `git merge-tree`/`git merge-file` against blobs read from the object
database into a temporary directory, which is removed afterward. The safety test
asserts the working tree, index, and branch list are byte-for-byte unchanged after an
analysis.
