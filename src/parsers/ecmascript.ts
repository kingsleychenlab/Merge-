import type { Node } from 'web-tree-sitter';
import type { CallInfo, ImportInfo, ParamInfo, SymbolInfo, SymbolKind } from '../types.js';
import { hashCode, shortHash } from '../util/hash.js';
import {
  children,
  collectByType,
  field,
  namedChildren,
  hasChildOfType,
  text,
} from './nodeUtils.js';

export interface ExtractResult {
  symbols: SymbolInfo[];
  imports: ImportInfo[];
  exports: string[];
  calls: CallInfo[];
}

const FUNCTION_VALUE_TYPES = new Set([
  'arrow_function',
  'function',
  'function_expression',
  'generator_function',
  'generator_function_expression',
]);

const CLASS_TYPES = new Set(['class_declaration', 'abstract_class_declaration']);

/** Extract structural information from a parsed TypeScript or JavaScript tree. */
export function extractEcmascript(root: Node): ExtractResult {
  const symbols: SymbolInfo[] = [];
  const exportsSet = new Set<string>();
  const imports: ImportInfo[] = [];

  for (const stmt of namedChildren(root)) {
    handleTopLevel(stmt, symbols, exportsSet, imports);
  }

  const calls = extractCalls(root);
  extractRequireImports(root, imports);

  return {
    symbols,
    imports,
    exports: [...exportsSet].sort(),
    calls,
  };
}

function handleTopLevel(
  stmt: Node,
  symbols: SymbolInfo[],
  exportsSet: Set<string>,
  imports: ImportInfo[],
): void {
  if (stmt.type === 'import_statement') {
    const imp = parseImportStatement(stmt);
    if (imp) imports.push(imp);
    return;
  }
  if (stmt.type === 'export_statement') {
    handleExport(stmt, symbols, exportsSet);
    return;
  }
  if (stmt.type === 'expression_statement') {
    handleCommonJsExport(stmt, exportsSet);
    return;
  }
  handleDeclaration(stmt, false, symbols, exportsSet);
}

/** The declaration types that can appear directly under `export`. */
const DECLARATION_TYPES = new Set([
  'function_declaration',
  'generator_function_declaration',
  'class_declaration',
  'abstract_class_declaration',
  'interface_declaration',
  'type_alias_declaration',
  'enum_declaration',
  'lexical_declaration',
  'variable_declaration',
]);

function handleExport(stmt: Node, symbols: SymbolInfo[], exportsSet: Set<string>): void {
  const decl =
    field(stmt, 'declaration') ?? children(stmt).find((c) => DECLARATION_TYPES.has(c.type)) ?? null;

  if (decl) {
    handleDeclaration(decl, true, symbols, exportsSet);
    return;
  }

  // `export { a, b as c }` / `export { x } from './m'`
  const clause = children(stmt).find((c) => c.type === 'export_clause');
  if (clause) {
    for (const spec of namedChildren(clause)) {
      if (spec.type !== 'export_specifier') continue;
      const alias = field(spec, 'alias');
      const name = field(spec, 'name');
      exportsSet.add(text(alias) || text(name));
    }
    return;
  }

  // `export default <expr>` (anonymous function/class or identifier)
  if (hasChildOfType(stmt, 'default')) {
    exportsSet.add('default');
  }
}

function handleDeclaration(
  node: Node,
  exported: boolean,
  symbols: SymbolInfo[],
  exportsSet: Set<string>,
): void {
  if (node.type === 'function_declaration' || node.type === 'generator_function_declaration') {
    const name = text(field(node, 'name'));
    if (!name) return;
    symbols.push(makeFunctionSymbol(name, node, node, 'function', undefined, exported));
    if (exported) exportsSet.add(name);
    return;
  }

  if (CLASS_TYPES.has(node.type)) {
    const name = text(field(node, 'name'));
    if (!name) return;
    symbols.push(makeClassSymbol(name, node, exported));
    for (const method of extractMethods(node, name)) symbols.push(method);
    if (exported) exportsSet.add(name);
    return;
  }

  if (node.type === 'interface_declaration') {
    const name = text(field(node, 'name'));
    if (name) {
      symbols.push(makeSimpleSymbol(name, node, 'interface', exported));
      if (exported) exportsSet.add(name);
    }
    return;
  }

  if (node.type === 'type_alias_declaration' || node.type === 'enum_declaration') {
    const name = text(field(node, 'name'));
    if (name) {
      symbols.push(makeSimpleSymbol(name, node, 'type', exported));
      if (exported) exportsSet.add(name);
    }
    return;
  }

  if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
    for (const declarator of namedChildren(node)) {
      if (declarator.type !== 'variable_declarator') continue;
      const nameNode = field(declarator, 'name');
      const name = text(nameNode);
      if (!name || nameNode?.type !== 'identifier') continue;
      const value = field(declarator, 'value');
      if (value && FUNCTION_VALUE_TYPES.has(value.type)) {
        symbols.push(makeFunctionSymbol(name, value, declarator, 'function', undefined, exported));
      } else {
        symbols.push(makeSimpleSymbol(name, declarator, 'variable', exported));
      }
      if (exported) exportsSet.add(name);
    }
  }
}

function extractMethods(classNode: Node, className: string): SymbolInfo[] {
  const body = field(classNode, 'body');
  if (!body) return [];
  const out: SymbolInfo[] = [];
  for (const member of namedChildren(body)) {
    if (member.type !== 'method_definition') continue;
    const name = text(field(member, 'name'));
    if (!name) continue;
    out.push(makeFunctionSymbol(name, member, member, 'method', className, false));
  }
  return out;
}

function makeFunctionSymbol(
  name: string,
  fnNode: Node,
  locNode: Node,
  kind: SymbolKind,
  container: string | undefined,
  exported: boolean,
): SymbolInfo {
  const params = parseParams(field(fnNode, 'parameters'));
  const isAsync = hasChildOfType(fnNode, 'async');
  const returnTypeNode = field(fnNode, 'return_type');
  const returnType = returnTypeNode ? cleanType(returnTypeNode) : undefined;
  const qualifiedName = container ? `${container}.${name}` : name;
  const signature = signatureString(name, params, isAsync, returnType);
  return {
    key: `${kind}:${qualifiedName}`,
    name,
    qualifiedName,
    kind,
    container,
    startLine: locNode.startPosition.row + 1,
    endLine: locNode.endPosition.row + 1,
    isExported: exported,
    isAsync,
    params,
    returnType,
    bodyHash: hashCode(locNode.text),
    signatureHash: shortHash(signature),
  };
}

function makeClassSymbol(name: string, node: Node, exported: boolean): SymbolInfo {
  const heritage = children(node).find((c) => c.type === 'class_heritage');
  const supers: string[] = [];
  if (heritage) {
    for (const clause of children(heritage)) {
      if (clause.type === 'extends_clause') {
        const val = field(clause, 'value');
        if (val) supers.push(val.text);
        for (const t of namedChildren(clause)) if (t !== val) supers.push(t.text);
      } else if (clause.type === 'implements_clause') {
        for (const t of namedChildren(clause)) supers.push(t.text);
      }
    }
  }
  return {
    key: `class:${name}`,
    name,
    qualifiedName: name,
    kind: 'class',
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    isExported: exported,
    isAsync: false,
    extends: supers.length > 0 ? dedupe(supers) : undefined,
    bodyHash: hashCode(node.text),
    signatureHash: shortHash(`class ${name}(${dedupe(supers).join(',')})`),
  };
}

function makeSimpleSymbol(
  name: string,
  node: Node,
  kind: SymbolKind,
  exported: boolean,
): SymbolInfo {
  const qualifiedName = name;
  return {
    key: `${kind}:${qualifiedName}`,
    name,
    qualifiedName,
    kind,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    isExported: exported,
    isAsync: false,
    bodyHash: hashCode(node.text),
    signatureHash: shortHash(`${kind} ${name}`),
  };
}

function parseParams(fp: Node | null): ParamInfo[] {
  if (!fp) return [];
  const out: ParamInfo[] = [];
  for (const child of namedChildren(fp)) {
    const p = parseParam(child);
    if (p) out.push(p);
  }
  return out;
}

function parseParam(node: Node): ParamInfo | null {
  switch (node.type) {
    case 'required_parameter':
    case 'optional_parameter': {
      const pattern = field(node, 'pattern');
      const typeNode = field(node, 'type');
      const hasDefault = field(node, 'value') !== null;
      const optional = node.type === 'optional_parameter' || hasDefault;
      const rest = pattern?.type === 'rest_pattern';
      return {
        name: patternName(pattern),
        optional,
        rest,
        type: typeNode ? cleanType(typeNode) : undefined,
      };
    }
    case 'identifier':
      return { name: node.text, optional: false, rest: false };
    case 'assignment_pattern': {
      const left = field(node, 'left') ?? namedChildren(node)[0] ?? null;
      return { name: patternName(left), optional: true, rest: false };
    }
    case 'rest_pattern':
      return { name: patternName(node), optional: false, rest: true };
    case 'object_pattern':
    case 'array_pattern':
      return { name: node.text.replace(/\s+/g, ''), optional: false, rest: false };
    default:
      return null;
  }
}

function patternName(node: Node | null): string {
  if (!node) return '';
  if (node.type === 'identifier') return node.text;
  if (node.type === 'rest_pattern') {
    const inner = namedChildren(node)[0];
    return inner ? patternName(inner) : node.text;
  }
  return node.text.replace(/\s+/g, '');
}

function cleanType(typeNode: Node): string {
  // `type_annotation` text includes a leading `:`; strip it and collapse whitespace.
  return typeNode.text
    .replace(/^\s*:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function signatureString(
  name: string,
  params: ParamInfo[],
  isAsync: boolean,
  returnType: string | undefined,
): string {
  const p = params
    .map((pp) => `${pp.rest ? '...' : ''}${pp.name}${pp.optional ? '?' : ''}:${pp.type ?? ''}`)
    .join(',');
  return `${isAsync ? 'async ' : ''}${name}(${p}):${returnType ?? ''}`;
}

function parseImportStatement(node: Node): ImportInfo | null {
  const source = importSource(node);
  if (source === null) return null;
  const info: ImportInfo = {
    source,
    names: [],
    imported: [],
    namespace: false,
    default: false,
    line: node.startPosition.row + 1,
  };
  const clause = children(node).find((c) => c.type === 'import_clause');
  if (!clause) return info; // side-effect import
  for (const part of children(clause)) {
    if (part.type === 'identifier') {
      info.default = true;
      info.names.push(part.text);
      info.imported.push('default');
    } else if (part.type === 'namespace_import') {
      info.namespace = true;
      const id = namedChildren(part)[0];
      if (id) info.names.push(id.text);
    } else if (part.type === 'named_imports') {
      for (const spec of namedChildren(part)) {
        if (spec.type !== 'import_specifier') continue;
        const name = field(spec, 'name');
        const alias = field(spec, 'alias');
        info.imported.push(text(name));
        info.names.push(text(alias) || text(name));
      }
    }
  }
  return info;
}

function importSource(node: Node): string | null {
  const src = field(node, 'source');
  if (!src) return null;
  return stripQuotes(src.text);
}

function extractRequireImports(root: Node, imports: ImportInfo[]): void {
  for (const call of collectByType(root, ['call_expression'])) {
    const fn = field(call, 'function');
    if (!fn) continue;
    const isRequire = fn.type === 'identifier' && fn.text === 'require';
    const isDynamicImport = fn.type === 'import';
    if (!isRequire && !isDynamicImport) continue;
    const args = field(call, 'arguments');
    const firstArg = args ? namedChildren(args)[0] : undefined;
    if (!firstArg || firstArg.type !== 'string') continue;
    imports.push({
      source: stripQuotes(firstArg.text),
      names: [],
      imported: [],
      namespace: false,
      default: false,
      line: call.startPosition.row + 1,
    });
  }
}

function handleCommonJsExport(stmt: Node, exportsSet: Set<string>): void {
  const expr = namedChildren(stmt)[0];
  if (!expr || expr.type !== 'assignment_expression') return;
  const left = field(expr, 'left');
  if (!left || left.type !== 'member_expression') return;
  const leftText = left.text;
  const property = text(field(left, 'property'));
  // exports.foo = ... / module.exports.foo = ...
  if (/^(module\.exports|exports)\.[A-Za-z_$][\w$]*$/.test(leftText)) {
    if (property) exportsSet.add(property);
    return;
  }
  // module.exports = { a, b }
  if (leftText === 'module.exports') {
    const right = field(expr, 'right');
    if (right && right.type === 'object') {
      for (const prop of namedChildren(right)) {
        const key =
          field(prop, 'key') ?? (prop.type === 'shorthand_property_identifier' ? prop : null);
        if (key) exportsSet.add(key.text);
      }
    }
  }
}

function extractCalls(root: Node): CallInfo[] {
  const calls: CallInfo[] = [];
  for (const node of collectByType(root, ['call_expression', 'new_expression'])) {
    const fn =
      node.type === 'new_expression' ? field(node, 'constructor') : field(node, 'function');
    if (!fn) continue;
    const args = field(node, 'arguments');
    const argCount = args ? namedChildren(args).length : 0;
    const line = node.startPosition.row + 1;
    if (fn.type === 'identifier' || fn.type === 'type_identifier') {
      calls.push({ callee: fn.text, argCount, line });
    } else if (fn.type === 'member_expression') {
      const property = text(field(fn, 'property'));
      const receiver = text(field(fn, 'object'));
      if (property) calls.push({ callee: property, receiver, argCount, line });
    }
  }
  return calls;
}

function stripQuotes(s: string): string {
  return s.replace(/^['"`]/, '').replace(/['"`]$/, '');
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}
