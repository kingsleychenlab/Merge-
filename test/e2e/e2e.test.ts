import { describe, it, expect, afterEach } from 'vitest';
import { TempRepo } from '../helpers/tempRepo.js';
import { shouldFail } from '../../src/analysis/scoring.js';

let repo: TempRepo | undefined;
afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

/**
 * The end-to-end scenario required by the spec:
 *  - a base branch
 *  - two branches
 *  - the same function changed differently on each
 *  - a function signature changed on one branch, a caller changed on the other
 * then verify findings, the failure decision, and that the working tree is intact.
 */
describe('end-to-end merge analysis', () => {
  it('detects same-symbol and signature/caller conflicts and fails the threshold', async () => {
    repo = new TempRepo();

    // Base branch (ancestor) content.
    repo.write(
      'src/pricing.ts',
      `export function calculateTotal(items: number[]): number {
  const base = items.reduce((a, b) => a + b, 0);
  const tax = 0;
  const shipping = 0;
  return base + tax + shipping;
}

export function applyDiscount(total: number): number {
  return total * 0.9;
}
`,
    );
    repo.write(
      'src/checkout.ts',
      `import { applyDiscount, calculateTotal } from './pricing';

export function checkout(items: number[]): number {
  return applyDiscount(calculateTotal(items));
}
`,
    );
    repo.write(
      'tests/pricing.test.ts',
      `import { calculateTotal } from '../src/pricing';
test('sum', () => { expect(calculateTotal([1, 2])).toBe(3); });
`,
    );
    repo.commit('O');
    repo.branch('feature');

    // main (base): change calculateTotal (tax line) AND applyDiscount signature.
    repo.write(
      'src/pricing.ts',
      `export function calculateTotal(items: number[]): number {
  const base = items.reduce((a, b) => a + b, 0);
  const tax = 5;
  const shipping = 0;
  return base + tax + shipping;
}

export function applyDiscount(total: number, customerTier: string): number {
  return total * (customerTier === 'gold' ? 0.8 : 0.9);
}
`,
    );
    repo.commit('base changes');

    // feature (head): change calculateTotal (shipping line) AND a caller of applyDiscount.
    repo.checkout('feature');
    repo.write(
      'src/pricing.ts',
      `export function calculateTotal(items: number[]): number {
  const base = items.reduce((a, b) => a + b, 0);
  const tax = 0;
  const shipping = 10;
  return base + tax + shipping;
}

export function applyDiscount(total: number): number {
  return total * 0.9;
}
`,
    );
    repo.write(
      'src/checkout.ts',
      `import { applyDiscount, calculateTotal } from './pricing';

export function checkout(items: number[]): number {
  const total = calculateTotal(items);
  return applyDiscount(total);
}
`,
    );
    repo.commit('head changes');
    repo.checkout('main');

    const statusBefore = repo.status();
    const headBefore = repo.git('rev-parse', 'HEAD').trim();

    const report = await repo.analyze({ base: 'main', head: 'feature' });

    const rules = report.findings.map((f) => f.rule);
    // 3. same function changed differently on both branches.
    expect(rules).toContain('same-symbol-modified');
    // 4. signature changed on one branch, caller changed on the other.
    expect(rules).toContain('signature-caller-conflict');

    const sig = report.findings.find((f) => f.rule === 'signature-caller-conflict')!;
    expect(sig.evidence.some((e) => e.detail.includes('customerTier'))).toBe(true);

    // 6. failure decision and exit-code mapping.
    expect(report.risk === 'high' || report.risk === 'critical').toBe(true);
    expect(shouldFail(report.findings, 'high')).toBe(true);
    expect(shouldFail(report.findings, 'critical')).toBe(report.risk === 'critical');

    // Affected test is discovered.
    expect(report.tests.affected.some((t) => t.path === 'tests/pricing.test.ts')).toBe(true);

    // 7. working tree, index and HEAD are unchanged.
    expect(repo.status()).toBe(statusBefore);
    expect(repo.git('rev-parse', 'HEAD').trim()).toBe(headBefore);

    // Deterministic: the same analysis produces identical finding ids.
    const second = await repo.analyze({ base: 'main', head: 'feature' });
    expect(second.findings.map((f) => f.id)).toEqual(report.findings.map((f) => f.id));
  });
});
