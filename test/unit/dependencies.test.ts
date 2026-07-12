import { describe, it, expect } from 'vitest';
import { extractDependencies, packageRoot } from '../../src/analysis/dependencies.js';

describe('extractDependencies (npm)', () => {
  it('collects deps across all sections', () => {
    const content = JSON.stringify({
      dependencies: { lodash: '^4.17.21' },
      devDependencies: { vitest: '^2.0.0' },
      peerDependencies: { react: '>=18' },
    });
    const deps = extractDependencies('npm', content);
    expect(deps.get('lodash')).toBe('^4.17.21');
    expect(deps.get('vitest')).toBe('^2.0.0');
    expect(deps.get('react')).toBe('>=18');
  });
});

describe('extractDependencies (requirements)', () => {
  it('parses pinned and ranged requirements, ignoring comments', () => {
    const content = `# comment
Django==4.2.1
requests>=2.28
flask  # inline
-e ./local
`;
    const deps = extractDependencies('requirements', content);
    expect(deps.get('django')).toBe('==4.2.1');
    expect(deps.get('requests')).toBe('>=2.28');
    expect(deps.get('flask')).toBe('*');
    expect(deps.has('-e')).toBe(false);
  });
});

describe('extractDependencies (pyproject)', () => {
  it('parses poetry and PEP 621 dependencies', () => {
    const poetry = `[tool.poetry.dependencies]
python = "^3.11"
requests = "^2.28"
`;
    expect(extractDependencies('pyproject', poetry).get('requests')).toBe('"^2.28"');
    expect(extractDependencies('pyproject', poetry).has('python')).toBe(false);

    const pep621 = `[project]
name = "x"
dependencies = ["flask==2.3.0", "click>=8"]
`;
    const deps = extractDependencies('pyproject', pep621);
    expect(deps.get('flask')).toBe('==2.3.0');
    expect(deps.get('click')).toBe('>=8');
  });
});

describe('packageRoot', () => {
  it('preserves npm scopes', () => {
    expect(packageRoot('@scope/pkg/sub')).toBe('@scope/pkg');
    expect(packageRoot('lodash/fp')).toBe('lodash');
  });
});
