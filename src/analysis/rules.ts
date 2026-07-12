import type { RuleId, Severity } from '../types.js';

/** Static metadata for a risk rule. */
export interface RuleDefinition {
  id: RuleId;
  /** Points contributed to the aggregate score per finding of this rule. */
  weight: number;
  /** Severity label applied to findings of this rule. */
  severity: Severity;
  /** Short human title. */
  name: string;
  /** One-line description used in SARIF `shortDescription` and reports. */
  shortDescription: string;
  /** Detailed explanation shown by `merge explain` and SARIF `fullDescription`. */
  help: string;
}

/**
 * The complete rule registry. Weights match the scoring model documented in the
 * README; severities drive per-finding labels and `--fail-on` gating.
 */
export const RULES: Record<RuleId, RuleDefinition> = {
  'textual-conflict': {
    id: 'textual-conflict',
    weight: 10,
    severity: 'critical',
    name: 'Textual merge conflict',
    shortDescription: 'Git reports a textual conflict when merging the two revisions.',
    help: [
      'A three-way merge of the base and head revisions produces standard Git conflict',
      'markers in this file. The branches must be reconciled by hand before they can',
      'merge cleanly. This is detected with `git merge-tree`, which does not touch your',
      'working tree, index, or branches.',
    ].join(' '),
  },
  'same-symbol-modified': {
    id: 'same-symbol-modified',
    weight: 8,
    severity: 'high',
    name: 'Same symbol modified by both branches',
    shortDescription: 'Both branches changed the body of the same function, method, or class.',
    help: [
      'Both the base and head branches modified the body of the same symbol relative to',
      'their common ancestor. Git may still merge the lines automatically, but the two',
      'sets of changes were written without knowledge of each other and can combine into',
      'incorrect behavior. Review the merged result of this symbol carefully.',
    ].join(' '),
  },
  'signature-caller-conflict': {
    id: 'signature-caller-conflict',
    weight: 7,
    severity: 'high',
    name: 'Signature changed while callers changed separately',
    shortDescription:
      'One branch changed a function signature while the other changed its callers.',
    help: [
      'One branch changed the signature of a symbol (added or removed a required',
      'parameter, renamed a parameter, or changed async/sync) while the other branch',
      'independently modified code that calls it. The merged code may pass arguments that',
      'no longer match the parameter list.',
    ].join(' '),
  },
  'deleted-symbol-referenced': {
    id: 'deleted-symbol-referenced',
    weight: 8,
    severity: 'high',
    name: 'Removed or renamed symbol still referenced',
    shortDescription: 'One branch removed or renamed a symbol the other branch imports or calls.',
    help: [
      'One branch removed or renamed an exported symbol, while the other branch imports or',
      'calls it. After merging, those references will point at a symbol that no longer',
      'exists under that name, breaking the build or throwing at runtime.',
    ].join(' '),
  },
  'config-conflict': {
    id: 'config-conflict',
    weight: 5,
    severity: 'medium',
    name: 'Overlapping configuration change',
    shortDescription: 'Both branches changed the same configuration file.',
    help: [
      'Both branches modified the same configuration file (for example tsconfig.json or a',
      'workflow file). Even when the lines merge cleanly, overlapping configuration edits',
      'frequently produce settings that neither branch intended.',
    ].join(' '),
  },
  'dependency-version-conflict': {
    id: 'dependency-version-conflict',
    weight: 6,
    severity: 'high',
    name: 'Conflicting dependency version change',
    shortDescription: 'Both branches set the same dependency to different versions.',
    help: [
      'Both branches changed the required version of the same dependency to different',
      'values. Whichever version wins the merge, one branch will run against a version it',
      'was not tested with.',
    ].join(' '),
  },
  'dependency-removed-still-imported': {
    id: 'dependency-removed-still-imported',
    weight: 8,
    severity: 'high',
    name: 'Dependency removed while still imported',
    shortDescription: 'A dependency was removed from the manifest but is still imported in code.',
    help: [
      'One branch removed a dependency from the project manifest, while code (on either',
      'branch) still imports it. After merging, the import will fail to resolve.',
    ].join(' '),
  },
  'lockfile-overlap': {
    id: 'lockfile-overlap',
    weight: 2,
    severity: 'low',
    name: 'Simultaneous lockfile edits',
    shortDescription: 'Both branches edited the same dependency lockfile.',
    help: [
      'Both branches modified the same lockfile. Lockfiles rarely merge cleanly by intent',
      'and are best regenerated from the merged manifest rather than merged line by line.',
    ].join(' '),
  },
  'shared-config-key': {
    id: 'shared-config-key',
    weight: 5,
    severity: 'medium',
    name: 'Shared configuration key modified',
    shortDescription: 'Both branches changed the same key in a structured configuration file.',
    help: [
      'Both branches changed the same key inside a structured configuration file. The',
      'merged value will reflect only one branch even though both intended to change it.',
    ].join(' '),
  },
  'no-test-coverage': {
    id: 'no-test-coverage',
    weight: 3,
    severity: 'medium',
    name: 'Changed code with no detected test',
    shortDescription: 'A changed source file has no test that Merge could associate with it.',
    help: [
      'Merge could not find any test that imports, references, or transitively depends on',
      'this changed source file. This is a heuristic and does not measure real coverage,',
      'but it highlights changes that may ship without an automated check.',
    ].join(' '),
  },
  'same-module-modified': {
    id: 'same-module-modified',
    weight: 2,
    severity: 'low',
    name: 'Same module modified by both branches',
    shortDescription: 'Both branches modified the same file without a more specific conflict.',
    help: [
      'Both branches modified the same file relative to their common ancestor, but Merge',
      'did not detect a more specific semantic conflict. The overlap is worth a look.',
    ].join(' '),
  },
  'behavioral-overlap': {
    id: 'behavioral-overlap',
    weight: 5,
    severity: 'medium',
    name: 'Behavioral overlap on shared state',
    shortDescription: 'Both branches write to the same shared state, route, or exported surface.',
    help: [
      'Both branches modified separate functions that touch the same shared surface (for',
      'example the same exported name, HTTP route string, or environment key). The changes',
      'do not conflict textually but may interact at runtime.',
    ].join(' '),
  },
};

/** Ordering for severities, lowest to highest. */
export const SEVERITY_ORDER: Severity[] = ['low', 'medium', 'high', 'critical'];

/** Numeric rank for a severity or risk level; higher is more severe. `none` is 0. */
export function severityRank(level: Severity | 'none'): number {
  switch (level) {
    case 'none':
      return 0;
    case 'low':
      return 1;
    case 'medium':
      return 2;
    case 'high':
      return 3;
    case 'critical':
      return 4;
  }
}

export function ruleFor(id: RuleId): RuleDefinition {
  return RULES[id];
}
