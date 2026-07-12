# Merge rules

Every Merge finding maps to one of the rules below. Each rule has a fixed **weight**
(its contribution to the aggregate score) and a **severity** used for `--fail-on`
gating and for the SARIF `level`. These anchors are the SARIF `helpUri` targets.

| Severity | SARIF level | `security-severity` |
| -------- | ----------- | ------------------- |
| critical | error       | 9.5                 |
| high     | error       | 8.0                 |
| medium   | warning     | 5.0                 |
| low      | note        | 2.0                 |

Merge reports **risks**, not guaranteed bugs. Each finding includes concrete
evidence (files, lines, and the specific change detected).

---

## textual-conflict

**Weight 10 · critical.** A three-way merge of the base and head revisions produces
standard Git conflict markers in this file. The branches must be reconciled by hand
before they can merge cleanly. Detected with `git merge-tree` (Git ≥ 2.38) or a
per-file `git merge-file` fallback — neither touches your working tree, index, or
branches.

## same-symbol-modified

**Weight 8 · high.** Both branches modified the body of the same function, method,
or class relative to their common ancestor. Git may still merge the lines
automatically, but the two edits were written without knowledge of each other and
can combine into incorrect behavior. Review the merged result of the symbol.

## signature-caller-conflict

**Weight 7 · high.** One branch changed a symbol's signature (added or removed a
required parameter, renamed a parameter, or switched async/sync) while the other
branch independently changed code that calls it. The merged code may pass arguments
that no longer match the parameter list. Merge lists the specific signature change
and the changed call sites.

## deleted-symbol-referenced

**Weight 8 · high.** One branch removed or renamed an exported symbol while the other
branch imports or calls it. After merging, those references point at a symbol that no
longer exists under that name. Import references (resolved to the module that lost
the symbol) are the strong signal; same-module calls are also considered.

## dependency-version-conflict

**Weight 6 · high.** Both branches changed the required version of the same dependency
to different values in `package.json`, `requirements.txt`, or `pyproject.toml`.
Whichever version wins the merge, one branch runs against a version it was not tested
with.

## dependency-removed-still-imported

**Weight 8 · high.** A dependency was removed from the manifest on one branch, but a
changed source file still imports that package. After merging, the import fails to
resolve.

## lockfile-overlap

**Weight 2 · low.** Both branches edited the same lockfile (`package-lock.json`,
`pnpm-lock.yaml`, `yarn.lock`, `poetry.lock`, …). Lockfiles rarely merge cleanly by
intent and are best regenerated from the merged manifest.

## shared-config-key

**Weight 5 · medium.** Both branches changed the same key inside a structured config
file (JSON/YAML, e.g. `tsconfig.json` or a workflow) to different values. The merged
value reflects only one branch even though both intended to change it. Dependency
sections of `package.json` are handled by `dependency-version-conflict` instead.

## config-conflict

**Weight 5 · medium.** Both branches changed the same configuration file
(`.env` template, `pyproject.toml`, or another config) without a more specific
finding. Overlapping configuration edits frequently produce settings neither branch
intended.

## behavioral-overlap

**Weight 5 · medium.** Both branches touch the same shared runtime surface — the same
environment variable (`process.env.X`, `os.environ['X']`, …) or the same HTTP route
string (`.get('/path')`, `@app.route('/path')`, …) — in different files. The changes
do not conflict textually but may interact at runtime. This is a conservative,
evidence-first heuristic.

## no-test-coverage

**Weight 3 · medium.** No test imports, references, or transitively depends on a
changed source file. This is a heuristic, not a coverage measurement, but it
highlights changes that may ship without an automated check.

## same-module-modified

**Weight 2 · low.** Both branches modified the same file relative to their common
ancestor, but Merge did not detect a more specific semantic conflict. The overlap is
still worth a look.
