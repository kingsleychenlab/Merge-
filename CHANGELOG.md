# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Made `merge doctor` load tree-sitter grammars sequentially instead of concurrently,
  removing a rare race that could intermittently fail CI on the grammar check.

### Security

- Upgraded `vitest`/`@vitest/coverage-v8` to v4 and pinned `undici` to `^6.27.0` (via
  an override on the `@actions/*` dependency chain), resolving all reported npm audit
  advisories (0 vulnerabilities).

## [0.1.0] - 2026-07-11

Initial release.

### Added

- **CLI** (`merge`) with `analyze`, `report`, `doctor`, `init`, `explain`,
  `changed-symbols`, and `affected-tests` commands.
- Three-way, deterministic merge-risk analysis for **TypeScript, JavaScript, and
  Python** using Tree-sitter.
- Risk rules: textual conflicts (`git merge-tree`), same-symbol modifications,
  signature/caller conflicts, deleted-symbol references, dependency version
  conflicts, dependency-removed-while-imported, lockfile overlap, shared config keys,
  config conflicts, behavioral overlap (env vars / routes), no-test-coverage, and
  same-module modifications.
- Affected-test discovery via imports, filename conventions, and bounded transitive
  dependency traversal.
- Deterministic scoring with explained evidence for every finding.
- Output formats: **text**, **JSON** (stable, versioned schema), **Markdown**, and
  **SARIF 2.1.0** for GitHub code scanning.
- `.merge.yml` configuration validated with Zod (unknown keys rejected).
- **GitHub Action** with file annotations, a Markdown job summary, JSON/SARIF report
  outputs, and opt-in PR comments. Bundled to CommonJS with esbuild.
- Programmatic library API (`analyze`, `renderReport`, `GitClient`, …).
- Handling for shallow clones, unrelated histories, renamed/deleted files, and paths
  with spaces or Unicode.
- Full unit, integration, and end-to-end test suite using real temporary Git
  repositories, plus cross-platform CI.

[Unreleased]: https://github.com/kingsleychenlab/merge/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/kingsleychenlab/merge/releases/tag/v0.1.0
