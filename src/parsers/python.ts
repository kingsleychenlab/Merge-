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
import type { ExtractResult } from './ecmascript.js';

/** Extract structural information from a parsed Python tree. */
export function extractPython(root: Node): ExtractResult {
  const symbols: SymbolInfo[] = [];
  const exportsSet = new Set<string>();
  const imports: ImportInfo[] = [];

  for (const stmt of namedChildren(root)) {
    handleTopLevel(stmt, symbols, exportsSet, imports);
  }

  const calls = extractCalls(root);
  return { symbols, imports, exports: [...exportsSet].sort(), calls };
}

function handleTopLevel(
  stmt: Node,
  symbols: SymbolInfo[],
  exportsSet: Set<string>,
  imports: ImportInfo[],
): void {
  // Unwrap decorators.
  let node = stmt;
  if (node.type === 'decorated_definition') {
    const def = field(node, 'definition');
    if (!def) return;
    node = def;
  }

  switch (node.type) {
    case 'function_definition': {
      const name = text(field(node, 'name'));
      if (!name) return;
      symbols.push(makeFunctionSymbol(name, node, 'function', undefined));
      exportsSet.add(name);
      return;
    }
    case 'class_definition': {
      const name = text(field(node, 'name'));
      if (!name) return;
      symbols.push(makeClassSymbol(name, node));
      for (const method of extractMethods(node, name)) symbols.push(method);
      exportsSet.add(name);
      return;
    }
    case 'import_statement':
      imports.push(...parseImport(node));
      return;
    case 'import_from_statement':
      imports.push(...parseImportFrom(node));
      return;
    case 'expression_statement':
      handleAssignment(node, symbols, exportsSet);
      return;
    default:
      return;
  }
}

function extractMethods(classNode: Node, className: string): SymbolInfo[] {
  const body = field(classNode, 'body');
  if (!body) return [];
  const out: SymbolInfo[] = [];
  for (const member of namedChildren(body)) {
    let def = member;
    if (def.type === 'decorated_definition') {
      const inner = field(def, 'definition');
      if (!inner) continue;
      def = inner;
    }
    if (def.type !== 'function_definition') continue;
    const name = text(field(def, 'name'));
    if (!name) continue;
    out.push(makeFunctionSymbol(name, def, 'method', className));
  }
  return out;
}

function makeFunctionSymbol(
  name: string,
  node: Node,
  kind: SymbolKind,
  container: string | undefined,
): SymbolInfo {
  const params = parseParams(field(node, 'parameters'));
  const isAsync = hasChildOfType(node, 'async');
  const returnTypeNode = field(node, 'return_type');
  const returnType = returnTypeNode ? returnTypeNode.text.replace(/\s+/g, ' ').trim() : undefined;
  const qualifiedName = container ? `${container}.${name}` : name;
  const signature = signatureString(name, params, isAsync, returnType);
  return {
    key: `${kind}:${qualifiedName}`,
    name,
    qualifiedName,
    kind,
    container,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    isExported: !name.startsWith('_') || container === undefined,
    isAsync,
    params,
    returnType,
    bodyHash: hashCode(node.text),
    signatureHash: shortHash(signature),
  };
}

function makeClassSymbol(name: string, node: Node): SymbolInfo {
  const supers: string[] = [];
  const supersNode = field(node, 'superclasses');
  if (supersNode) {
    for (const arg of namedChildren(supersNode)) {
      if (arg.type === 'identifier' || arg.type === 'attribute') supers.push(arg.text);
    }
  }
  return {
    key: `class:${name}`,
    name,
    qualifiedName: name,
    kind: 'class',
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    isExported: true,
    isAsync: false,
    extends: supers.length > 0 ? supers : undefined,
    bodyHash: hashCode(node.text),
    signatureHash: shortHash(`class ${name}(${supers.join(',')})`),
  };
}

function parseParams(paramsNode: Node | null): ParamInfo[] {
  if (!paramsNode) return [];
  const out: ParamInfo[] = [];
  for (const child of namedChildren(paramsNode)) {
    const p = parseParam(child);
    if (p) out.push(p);
  }
  return out;
}

function parseParam(node: Node): ParamInfo | null {
  switch (node.type) {
    case 'identifier':
      return { name: node.text, optional: false, rest: false };
    case 'typed_parameter': {
      const nameNode = namedChildren(node).find((c) => c.type === 'identifier');
      const typeNode = field(node, 'type');
      return {
        name: text(nameNode),
        optional: false,
        rest: false,
        type: typeNode ? typeNode.text.trim() : undefined,
      };
    }
    case 'default_parameter': {
      const nameNode = field(node, 'name');
      return { name: text(nameNode), optional: true, rest: false };
    }
    case 'typed_default_parameter': {
      const nameNode = field(node, 'name');
      const typeNode = field(node, 'type');
      return {
        name: text(nameNode),
        optional: true,
        rest: false,
        type: typeNode ? typeNode.text.trim() : undefined,
      };
    }
    case 'list_splat_pattern':
    case 'dictionary_splat_pattern': {
      const inner = namedChildren(node)[0];
      return { name: inner ? inner.text : node.text, optional: false, rest: true };
    }
    default:
      return null;
  }
}

function signatureString(
  name: string,
  params: ParamInfo[],
  isAsync: boolean,
  returnType: string | undefined,
): string {
  const p = params
    .map((pp) => `${pp.rest ? '*' : ''}${pp.name}${pp.optional ? '?' : ''}:${pp.type ?? ''}`)
    .join(',');
  return `${isAsync ? 'async ' : ''}${name}(${p})->${returnType ?? ''}`;
}

function parseImport(node: Node): ImportInfo[] {
  const out: ImportInfo[] = [];
  const line = node.startPosition.row + 1;
  for (const child of namedChildren(node)) {
    if (child.type === 'dotted_name') {
      out.push({
        source: child.text,
        names: [child.text.split('.')[0] ?? child.text],
        imported: [child.text],
        namespace: false,
        default: false,
        line,
      });
    } else if (child.type === 'aliased_import') {
      const nameNode = field(child, 'name');
      const alias = field(child, 'alias');
      out.push({
        source: text(nameNode),
        names: [text(alias)],
        imported: [text(nameNode)],
        namespace: false,
        default: false,
        line,
      });
    }
  }
  return out;
}

function parseImportFrom(node: Node): ImportInfo[] {
  const line = node.startPosition.row + 1;
  const moduleNode = field(node, 'module_name');
  const source = moduleNode ? moduleNode.text : '';
  const info: ImportInfo = {
    source,
    names: [],
    imported: [],
    namespace: false,
    default: false,
    line,
  };
  for (const child of children(node)) {
    if (child.type === 'wildcard_import') {
      info.namespace = true;
    } else if (child.type === 'dotted_name' && child !== moduleNode) {
      info.imported.push(child.text);
      info.names.push(child.text);
    } else if (child.type === 'aliased_import') {
      const nameNode = field(child, 'name');
      const alias = field(child, 'alias');
      info.imported.push(text(nameNode));
      info.names.push(text(alias) || text(nameNode));
    }
  }
  return [info];
}

function handleAssignment(stmt: Node, symbols: SymbolInfo[], exportsSet: Set<string>): void {
  const assignment = namedChildren(stmt)[0];
  if (!assignment || assignment.type !== 'assignment') return;
  const left = field(assignment, 'left');
  if (!left || left.type !== 'identifier') return;
  const name = left.text;

  if (name === '__all__') {
    const right = field(assignment, 'right');
    if (right && (right.type === 'list' || right.type === 'tuple')) {
      for (const el of namedChildren(right)) {
        if (el.type === 'string') exportsSet.add(stripPyString(el.text));
      }
    }
    return;
  }

  symbols.push({
    key: `variable:${name}`,
    name,
    qualifiedName: name,
    kind: 'variable',
    startLine: assignment.startPosition.row + 1,
    endLine: assignment.endPosition.row + 1,
    isExported: !name.startsWith('_'),
    isAsync: false,
    bodyHash: hashCode(assignment.text),
    signatureHash: shortHash(`variable ${name}`),
  });
  if (!name.startsWith('_')) exportsSet.add(name);
}

function extractCalls(root: Node): CallInfo[] {
  const calls: CallInfo[] = [];
  for (const node of collectByType(root, ['call'])) {
    const fn = field(node, 'function');
    if (!fn) continue;
    const args = field(node, 'arguments');
    const argCount = args ? namedChildren(args).length : 0;
    const line = node.startPosition.row + 1;
    if (fn.type === 'identifier') {
      calls.push({ callee: fn.text, argCount, line });
    } else if (fn.type === 'attribute') {
      const attr = text(field(fn, 'attribute'));
      const receiver = text(field(fn, 'object'));
      if (attr) calls.push({ callee: attr, receiver, argCount, line });
    }
  }
  return calls;
}

function stripPyString(s: string): string {
  return s.replace(/^[rbfRBF]*['"]+/, '').replace(/['"]+$/, '');
}
