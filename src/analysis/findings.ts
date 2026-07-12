import type { Evidence, Finding, RuleId } from '../types.js';
import { RULES } from './rules.js';
import { shortHash } from '../util/hash.js';

export interface FindingInput {
  /** One-line human summary of this specific finding. */
  summary: string;
  file?: string;
  line?: number;
  endLine?: number;
  evidence: Evidence[];
  /**
   * Stable identity parts. Combined into the finding id so the same finding gets
   * the same id across runs on the same input (used by `merge explain`).
   */
  keyParts: string[];
}

/** Build a {@link Finding} from a rule id and instance-specific data. */
export function createFinding(rule: RuleId, input: FindingInput): Finding {
  const def = RULES[rule];
  const id = `${rule}-${shortHash(input.keyParts.join('')).slice(0, 8)}`;
  return {
    id,
    rule,
    severity: def.severity,
    weight: def.weight,
    title: def.name,
    summary: input.summary,
    file: input.file,
    line: input.line,
    endLine: input.endLine,
    evidence: input.evidence,
  };
}
