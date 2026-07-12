# Contributing to Merge

Thanks for your interest in improving Merge! This guide covers the development setup
and the conventions the project follows.

## Prerequisites

- Node.js 20+
- Git 2.38+ recommended (2.20+ works via the `merge-file` fallback)

## Setup

```bash
git clone https://github.com/kingsleychenlab/merge
cd merge
npm install
```

## Common tasks

```bash
npm run dev -- analyze --base main   # run the CLI from source (tsx)
npm run build                        # compile the CLI to dist/
npm run build:action                 # bundle the GitHub Action to action-dist/
npm test                             # run the full vitest suite
npm run test:watch                   # watch mode
npm run test:coverage                # coverage report
npm run typecheck                    # tsc --noEmit
npm run lint                         # eslint (zero warnings allowed)
npm run format                       # prettier --write
```

Before opening a pull request, make sure the full gate passes:

```bash
npm run format:check && npm run lint && npm run typecheck && npm test
```

## Project layout

See [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) for the module map. The layers are
independent — keep parsing, analysis, scoring, and reporting decoupled.

## Adding a rule

1. Add the rule id to `RuleId` in `src/types.ts`.
2. Register its weight, severity, and help text in `src/analysis/rules.ts`.
3. Emit findings for it from the appropriate analysis module using
   `createFinding(...)` with a deterministic `keyParts` array.
4. Document it in [docs/RULES.md](../docs/RULES.md) (the heading must equal the rule id
   so the SARIF `helpUri` anchor resolves).
5. Add unit and/or integration tests.

## Testing conventions

- Unit tests live in `test/unit`, integration tests in `test/integration`, and the
  end-to-end scenario in `test/e2e`.
- Integration tests build **real temporary Git repositories** with the `TempRepo`
  helper (`test/helpers/tempRepo.ts`) and clean them up afterward.
- New behavior needs a test. New rules need at least one integration test that proves
  the rule fires on a real repo and does not fire on a clean one.
- Analysis must be **deterministic** — no rule may depend on wall-clock time,
  environment, or iteration order.

## Safety rules (non-negotiable)

Merge must never modify the user's repository. Do not add code that checks out,
resets, writes refs, stages files, installs dependencies, or executes project code or
tests. Git access goes through `GitClient`, which is read-only by construction.

## Commit and PR guidelines

- Keep changes focused; describe the risk/behavior you are changing.
- Update `CHANGELOG.md` under an "Unreleased" heading.
- If you change the JSON report shape, bump `SCHEMA_VERSION` in `src/meta.ts` and note
  it in the changelog.

## Code style

TypeScript is strict. Prefer small, pure functions and explicit types on module
boundaries. Prettier and ESLint are the source of truth for formatting and lint.

By contributing you agree that your contributions are licensed under the project's
[MIT license](../LICENSE).
