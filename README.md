# Merge

**Analyze a branch or pull request for hidden merge risks before you merge.**

Merge is a CLI and GitHub Action that performs a three-way, static analysis of your
base and head revisions and reports **semantic merge risks** that Git itself cannot
see: functions changed by both branches, signatures that no longer match their
callers, symbols deleted on one side but used on the other, conflicting dependency
bumps, overlapping configuration edits, and the tests those changes are likely to
affect.

Merge uses deterministic static analysis with [Tree-sitter](https://tree-sitter.github.io/).
It does not run your code, install dependencies, execute tests, call any AI or cloud
service, or touch your working tree. Every finding is labeled a **risk**, not a
guaranteed bug, and ships with the exact evidence behind it.

- ✅ Works locally with **no** API key, database, Docker, or network access
- ✅ TypeScript, JavaScript, and Python
- ✅ Text, JSON, Markdown, and **SARIF** (GitHub code scanning) output
- ✅ Deterministic, explainable scoring — never an unexplained number
- ✅ Read-only: never modifies your branch, index, or working tree

> Merge is a risk detector, not a proof of correctness. It surfaces things worth a
> human's attention; it does not claim to fully understand your code.

---

## Table of contents

- [Install](#install)
- [Usage](#usage)
- [What Merge detects](#what-merge-detects)
- [Example output](#example-output)
- [Commands](#commands)
- [Options](#options)
- [Exit codes](#exit-codes)
- [Configuration](#configuration)
- [GitHub Action](#github-action)
- [Risk scoring](#risk-scoring)
- [Supported languages and limitations](#supported-languages-and-limitations)
- [Programmatic API](#programmatic-api)
- [How it works](#how-it-works)
- [Contributing](#contributing)
- [License](#license)

---

## Install

**Requirements:** Node.js 20+ and `git` on your `PATH`. Git 2.38+ enables native
`merge-tree` conflict detection; older Git falls back to `git merge-file`. No API
key, account, or network access is required.

Run it once, without installing (recommended for trying it out):

```bash
npx @kingsleychenlab/merge analyze
```

Install it as a project dev dependency (recommended for teams / CI):

```bash
npm install --save-dev @kingsleychenlab/merge
```

Or install it globally so `merge` is on your `PATH` everywhere:

```bash
npm install -g @kingsleychenlab/merge
merge --version
```

The package name is `@kingsleychenlab/merge`; the command it installs is `merge`.

## Usage

Run Merge from inside a Git repository. With no arguments it compares your **current
branch** (`HEAD`) against **`main`** and prints a report:

```bash
merge analyze
```

### Before merging a pull request

Point Merge at the branch you're about to merge into and the branch you're merging.
Typically that's the PR's base and your feature branch:

```bash
# What would merging this feature branch into main risk?
merge analyze --base origin/main --head HEAD
```

Read the report top-to-bottom: findings are ordered most-severe first, each with the
exact files/lines and the evidence behind it (see [Example output](#example-output)).
Merge **exits `1`** when a finding at or above your threshold exists, so you can gate
a merge on it:

```bash
merge analyze --base origin/main --fail-on high && echo "safe to merge"
```

### Everyday commands

```bash
# Check your environment is ready (Node, Git, grammars, shallow clones, config)
merge doctor

# Create a starter .merge.yml in the repo root
merge init

# Machine-readable reports (for CI, dashboards, or code scanning)
merge report --format json     --output merge-report.json
merge report --format markdown --output merge-report.md
merge report --format sarif    --output merge.sarif

# Explore just one dimension
merge changed-symbols          # what symbols this branch adds/removes/re-signs
merge affected-tests           # which tests the changes likely affect
merge explain <finding-id>     # a deep explanation of any finding or rule
```

Every command accepts `--base`, `--head`, `--cwd`, and `--no-color`; see
[Options](#options) for the full list. To use it in CI, jump to the
[GitHub Action](#github-action).

## What Merge detects

| #   | Risk                                                                                                       | Rule id                             |
| --- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | **Textual merge conflicts** via `git merge-tree` (no working-tree changes)                                 | `textual-conflict`                  |
| 2   | **Same symbol modified by both branches**, even when Git auto-merges the lines                             | `same-symbol-modified`              |
| 3   | **Signature changed while callers changed** on the other branch (added/removed/renamed params, async↔sync) | `signature-caller-conflict`         |
| 4   | **Removed or renamed symbol still referenced** by the other branch                                         | `deleted-symbol-referenced`         |
| 5   | **Conflicting dependency versions** in `package.json`, `requirements.txt`, `pyproject.toml`                | `dependency-version-conflict`       |
| 6   | **Dependency removed while still imported** in code                                                        | `dependency-removed-still-imported` |
| 7   | **Simultaneous lockfile edits** (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, …)                    | `lockfile-overlap`                  |
| 8   | **Shared configuration key changed differently** by both branches (`tsconfig.json`, workflows, …)          | `shared-config-key`                 |
| 9   | **Overlapping configuration file changes**                                                                 | `config-conflict`                   |
| 10  | **Behavioral overlap** — both branches touch the same env var or HTTP route                                | `behavioral-overlap`                |
| 11  | **Changed code with no detected test**                                                                     | `no-test-coverage`                  |
| 12  | **Same module modified by both branches** (fallback signal)                                                | `same-module-modified`              |

It also reports **directly and transitively affected tests** and the **changed
symbols** introduced by the head branch.

See [docs/RULES.md](docs/RULES.md) for a full description and the evidence behind
each rule.

## Example output

```text
MERGE RISK REPORT

Base: main (0b3ca97)
Head: feature/checkout (7063cd8)
Merge base: b6885d1
Risk: CRITICAL  (score 44)

6 risks found

1. Git reports a textual merge conflict in src/pricing.ts
   Severity: CRITICAL
   Rule: textual-conflict   ID: textual-conflict-9d9fa04b
   • File: src/pricing.ts
   • Detection: git merge-tree produced conflict markers for this file.

2. calculateTotal() was modified by both branches
   Severity: HIGH
   Rule: same-symbol-modified   ID: same-symbol-modified-b42bdb37
   • Symbol: function calculateTotal
   • Base branch: modified at src/pricing.ts:1
   • Head branch: modified at src/pricing.ts:1

3. applyDiscount() signature changed on the base branch while 1 caller changed on the other branch
   Severity: HIGH
   Rule: signature-caller-conflict   ID: signature-caller-conflict-2a7ba652
   • Signature change: applyDiscount: added required parameter: customerTier
   • Changed caller: src/checkout.ts:2

Affected tests:
- tests/pricing.test.ts (direct)

Changed files with no detected test:
- src/checkout.ts
```

> **Terminal recording / screenshots:** to capture your own, run
> `merge analyze --no-color | tee merge.txt`, or record an asciicast with
> [`asciinema rec`](https://asciinema.org/). Drop the resulting SVG/GIF here.

## Commands

| Command                 | Description                                                                     |
| ----------------------- | ------------------------------------------------------------------------------- |
| `merge analyze`         | Run the full analysis and print a report (default command).                     |
| `merge report`          | Same analysis, convenient for machine formats via `--format`.                   |
| `merge doctor`          | Check Node/Git versions, grammar loading, shallow clones, and config.           |
| `merge init`            | Write a starter `.merge.yml`.                                                   |
| `merge explain <id>`    | Explain a finding id from a report, or a rule id (e.g. `same-symbol-modified`). |
| `merge changed-symbols` | List the symbols the head branch added, removed, modified, or re-signed.        |
| `merge affected-tests`  | List directly/transitively affected tests and uncovered changed files.          |

## Options

| Option               | Description                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `--base <ref>`       | Base revision to merge into (default `main` or `.merge.yml`).                              |
| `--head <ref>`       | Head revision being merged (default `HEAD`).                                               |
| `--format <fmt>`     | `text` (default), `json`, `markdown`, or `sarif`.                                          |
| `--output <path>`    | Write the report to a file instead of stdout.                                              |
| `--fail-on <sev>`    | Exit `1` when a finding at or above `low\|medium\|high\|critical` exists (default `high`). |
| `--max-depth <n>`    | Maximum dependency traversal depth for test impact (default `4`).                          |
| `--languages <list>` | Comma-separated `ts,js,py` (aliases for the full names).                                   |
| `--cwd <path>`       | Repository directory to analyze.                                                           |
| `--no-color`         | Disable ANSI colors.                                                                       |

## Exit codes

| Code | Meaning                                                                                            |
| ---- | -------------------------------------------------------------------------------------------------- |
| `0`  | No finding at or above the configured `--fail-on` threshold.                                       |
| `1`  | A finding at or above the threshold was found.                                                     |
| `2`  | Invalid usage or an analysis failure (e.g. an unknown ref, or a shallow clone with no merge base). |

## Configuration

Create `.merge.yml` in your repository root (`merge init` scaffolds one). Unknown
keys are rejected so typos surface as errors.

```yaml
base: main
fail-on: high

languages:
  - typescript
  - javascript
  - python

ignore:
  - dist/**
  - generated/**
  - vendor/**

test-patterns:
  - '**/*.test.ts'
  - '**/*.spec.ts'
  - 'tests/**/*.py'

max-dependency-depth: 4
```

Precedence is **defaults < `.merge.yml` < CLI flags**. `ignore` patterns are merged
on top of Merge's built-in defaults (which already exclude `node_modules`, `dist`,
`*.d.ts`, and similar).

## GitHub Action

Merge ships as a distributable JavaScript action. It adds inline annotations, writes
a Markdown job summary, and produces JSON and SARIF reports.

```yaml
name: Merge Risk
on:
  pull_request:

permissions:
  contents: read
  security-events: write # required to upload SARIF

jobs:
  merge-risk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # Merge needs history to compute the merge base

      - id: merge
        uses: kingsleychenlab/merge@v1
        with:
          base: ${{ github.event.pull_request.base.ref }}
          fail-on: high

      - name: Upload SARIF to code scanning
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: ${{ steps.merge.outputs.sarif }}

      - name: Upload reports
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: merge-reports
          path: |
            ${{ steps.merge.outputs.report-json }}
            ${{ steps.merge.outputs.sarif }}
```

A ready-to-copy workflow lives in [examples/workflow.yml](examples/workflow.yml).

### Action inputs

| Input               | Default                  | Description                                        |
| ------------------- | ------------------------ | -------------------------------------------------- |
| `base`              | PR base / `HEAD~1`       | Base revision.                                     |
| `head`              | PR head / current commit | Head revision.                                     |
| `fail-on`           | `high`                   | Threshold that fails the job.                      |
| `languages`         | all                      | Comma-separated languages.                         |
| `max-depth`         | `4`                      | Dependency traversal depth.                        |
| `comment`           | `false`                  | Post/update a PR comment with the report (opt-in). |
| `github-token`      | `${{ github.token }}`    | Token used only when `comment: true`.              |
| `working-directory` | `.`                      | Repository directory.                              |

### Action outputs

`risk`, `score`, `findings-count`, `report-json` (path), and `sarif` (path).

The action **does not** post pull-request comments unless you set `comment: true`.

## Risk scoring

Each finding contributes a fixed weight. The total maps to an overall risk level,
and the overall level is never lower than the most severe single finding.

| Finding                                  | Weight | Severity |
| ---------------------------------------- | :----: | -------- |
| Textual merge conflict                   |   10   | critical |
| Same symbol modified by both branches    |   8    | high     |
| Removed symbol still referenced          |   8    | high     |
| Dependency removed while still imported  |   8    | high     |
| Signature changed while a caller changed |   7    | high     |
| Conflicting dependency versions          |   6    | high     |
| Shared configuration key modified        |   5    | medium   |
| Overlapping configuration change         |   5    | medium   |
| Behavioral overlap (shared state)        |   5    | medium   |
| Changed code with no detected test       |   3    | medium   |
| Simultaneous lockfile edits              |   2    | low      |
| Same module modified by both branches    |   2    | low      |

**Score → risk level:** `0` none · `1–4` low · `5–9` medium · `10–19` high · `20+`
critical (raised to at least the highest single finding's severity).

Every result shows its evidence. Merge never prints an unexplained score.

## Supported languages and limitations

Merge analyzes **TypeScript** (`.ts`, `.tsx`, `.mts`, `.cts`), **JavaScript**
(`.js`, `.jsx`, `.mjs`, `.cjs`), and **Python** (`.py`, `.pyi`) at the symbol level.
Other files are still considered for textual conflicts, configuration, and
dependency rules.

Merge is deliberately conservative:

- It resolves **relative** imports; it does not follow into `node_modules` or the
  Python standard library.
- Cross-branch **renames** are handled for the common cases; unusual rename patterns
  may reduce fidelity.
- Test impact is a **heuristic** based on imports, filename conventions, and bounded
  dependency traversal. It is **not** a coverage measurement.
- On **shallow clones** with no merge base, three-way analysis is limited — fetch
  full history (`fetch-depth: 0`). `merge doctor` will tell you.
- Files above a size limit, binary files, and ignored globs are skipped.

## Programmatic API

```ts
import { GitClient, resolveConfig, analyze, renderReport } from '@kingsleychenlab/merge';

const git = new GitClient(process.cwd());
const config = resolveConfig(process.cwd(), { base: 'main', head: 'HEAD' });
const report = await analyze(git, config);

console.log(renderReport(report, 'markdown'));
console.log(report.risk, report.score, report.findings.length);
```

The JSON report shape is stable and versioned via `report.schemaVersion`.

## How it works

1. Resolve `base`, `head`, and their **merge base** (`O`).
2. Diff `O→head` and `O→base` (with rename detection) to learn what each branch
   changed independently.
3. Parse changed files at all three revisions with Tree-sitter and extract symbols,
   signatures, imports, exports, and call sites.
4. Apply deterministic rules (same-symbol, signature/caller, deleted-symbol,
   dependency/config, behavioral, textual via `git merge-tree`).
5. Determine affected tests and uncovered changes.
6. Score, rank, and render.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module map and data flow.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). In short:

```bash
npm install
npm run build        # build the CLI (dist/)
npm test             # run the full suite
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm run build:action # bundle the GitHub Action (action-dist/)
```

## License

[MIT](LICENSE) © kingsleychenlab
