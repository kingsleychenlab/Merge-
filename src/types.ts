/**
 * Core data types shared across Merge's parsing, analysis, scoring, and reporting layers.
 *
 * These types are the stable contract between modules. The JSON report is a direct
 * serialization of {@link AnalysisReport}, so treat changes here as changes to the
 * public JSON schema.
 */

/** Supported source languages for symbol-level analysis. */
export type Language = 'typescript' | 'javascript' | 'python';

/** Language identifier for a file that Merge does not analyze at the symbol level. */
export type FileCategory =
  Language | 'json' | 'toml' | 'yaml' | 'lockfile' | 'other' | 'binary' | 'unknown';

/** Severity label for an individual finding and for the aggregate risk level. */
export type Severity = 'low' | 'medium' | 'high' | 'critical';

/** Aggregate risk level. `none` means no findings were produced. */
export type RiskLevel = 'none' | Severity;

/** Git change status for a file between two revisions. */
export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed';

/** The three revisions involved in a three-way merge analysis. */
export interface ResolvedRefs {
  /** The revision the head branch will be merged into (e.g. `main`). */
  base: RevisionInfo;
  /** The revision being proposed for merge (e.g. a feature branch). */
  head: RevisionInfo;
  /**
   * The common ancestor of base and head, or `null` when the histories are
   * unrelated (no merge base).
   */
  mergeBase: RevisionInfo | null;
}

export interface RevisionInfo {
  /** The user-provided or resolved ref name (e.g. `origin/main`). */
  ref: string;
  /** The resolved commit SHA. */
  sha: string;
}

/** A single file that changed between two revisions. */
export interface ChangedFile {
  /** Current path (head path for renames; the deleted path for deletions). */
  path: string;
  /** Previous path when {@link status} is `renamed`; otherwise undefined. */
  oldPath?: string;
  status: ChangeStatus;
  /** Rename similarity score (0-100) when known. */
  similarity?: number;
  category: FileCategory;
  language?: Language;
  isBinary: boolean;
  isTest: boolean;
  /** True when the file matched an ignore pattern and was skipped for parsing. */
  ignored: boolean;
}

/** A function/method parameter as recovered from a signature. */
export interface ParamInfo {
  name: string;
  /** True when the parameter has a default value or is marked optional. */
  optional: boolean;
  /** True for rest/variadic parameters (`...args`, `*args`, `**kwargs`). */
  rest: boolean;
  /** Declared type annotation, when present. */
  type?: string;
}

export type SymbolKind =
  'function' | 'method' | 'class' | 'interface' | 'type' | 'variable' | 'export';

/** A named, structural symbol extracted from a source file at one revision. */
export interface SymbolInfo {
  /** Stable within a file: qualified name + kind. */
  key: string;
  name: string;
  /** Dotted qualified name including enclosing class (e.g. `Cart.total`). */
  qualifiedName: string;
  kind: SymbolKind;
  /** Enclosing class or namespace name, if any. */
  container?: string;
  startLine: number;
  endLine: number;
  isExported: boolean;
  isAsync: boolean;
  params?: ParamInfo[];
  returnType?: string;
  /** Names of base classes / interfaces this symbol extends or implements. */
  extends?: string[];
  /**
   * Hash of the normalized symbol body. Two revisions with the same hash have an
   * unchanged body; a differing hash means the body changed.
   */
  bodyHash: string;
  /** Hash of the normalized signature (name + params + async + return type). */
  signatureHash: string;
}

/** An import statement recovered from a source file. */
export interface ImportInfo {
  /** Module specifier as written (e.g. `./pricing`, `react`, `os.path`). */
  source: string;
  /** Imported binding names (locals). Empty for side-effect-only imports. */
  names: string[];
  /** Original exported names when aliased (parallel to {@link names}). */
  imported: string[];
  /** True for `import * as ns` / `from x import *`. */
  namespace: boolean;
  /** True for default imports. */
  default: boolean;
  line: number;
}

/** A function/method call site recovered from a source file. */
export interface CallInfo {
  /** The callee name as written (last segment for member calls). */
  callee: string;
  /** Full receiver expression for member calls (e.g. `this`, `pricing`). */
  receiver?: string;
  /** Number of arguments passed at the call site. */
  argCount: number;
  line: number;
}

/** The complete structural analysis of a single file at a single revision. */
export interface FileAnalysis {
  path: string;
  language: Language;
  symbols: SymbolInfo[];
  imports: ImportInfo[];
  exports: string[];
  calls: CallInfo[];
  /** True when the file could not be fully parsed (contains error nodes). */
  hasParseErrors: boolean;
}

/** A concrete piece of evidence supporting a finding, with an optional location. */
export interface Evidence {
  label: string;
  detail: string;
  file?: string;
  line?: number;
}

/** Rule identifiers, used as SARIF rule IDs and by `merge explain`. */
export type RuleId =
  | 'textual-conflict'
  | 'same-symbol-modified'
  | 'signature-caller-conflict'
  | 'deleted-symbol-referenced'
  | 'config-conflict'
  | 'dependency-version-conflict'
  | 'dependency-removed-still-imported'
  | 'lockfile-overlap'
  | 'shared-config-key'
  | 'no-test-coverage'
  | 'same-module-modified'
  | 'behavioral-overlap';

/** A single detected merge risk. */
export interface Finding {
  /** Stable, deterministic identifier for `merge explain`. */
  id: string;
  rule: RuleId;
  severity: Severity;
  /** Points contributed to the aggregate risk score. */
  weight: number;
  title: string;
  /** One-line human summary. */
  summary: string;
  /** Primary file this finding is anchored to, for annotations/SARIF. */
  file?: string;
  /** Primary line (1-based) this finding is anchored to. */
  line?: number;
  /** Optional line range end for SARIF regions. */
  endLine?: number;
  evidence: Evidence[];
}

/** A test file that may be affected by the changes, with the reason it was flagged. */
export interface AffectedTest {
  path: string;
  /** `direct` = imports/references a changed file; `transitive` = via dependency graph. */
  reason: 'direct' | 'transitive';
  /** Depth in the dependency graph (0 for direct). */
  depth: number;
  /** Changed source files that led to this test being flagged. */
  via: string[];
}

/** Summary of test-impact analysis. */
export interface TestImpact {
  affected: AffectedTest[];
  /** Changed non-test source files for which no covering test was detected. */
  uncovered: string[];
}

/** Warnings that are not findings (e.g. shallow clone, unsupported syntax). */
export interface Diagnostic {
  level: 'info' | 'warning' | 'error';
  message: string;
  file?: string;
}

/** The complete, serializable result of an analysis run. */
export interface AnalysisReport {
  /** Schema version for the JSON output. */
  schemaVersion: string;
  /** Merge tool version that produced the report. */
  tool: { name: string; version: string };
  generatedAt: string;
  refs: {
    base: RevisionInfo;
    head: RevisionInfo;
    mergeBase: RevisionInfo | null;
  };
  risk: RiskLevel;
  score: number;
  findings: Finding[];
  changedFiles: ChangedFile[];
  tests: TestImpact;
  diagnostics: Diagnostic[];
  /** Counts by severity, for quick summaries. */
  summary: {
    findings: number;
    bySeverity: Record<Severity, number>;
    filesChanged: number;
  };
}
