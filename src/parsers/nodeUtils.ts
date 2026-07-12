import type { Node } from 'web-tree-sitter';

/** Text of a node, or empty string when the node is null. */
export function text(node: Node | null | undefined): string {
  return node ? node.text : '';
}

/** 1-based start line of a node. */
export function startLine(node: Node): number {
  return node.startPosition.row + 1;
}

/** 1-based end line of a node. */
export function endLine(node: Node): number {
  return node.endPosition.row + 1;
}

/** Named child by field name, or null. */
export function field(node: Node, name: string): Node | null {
  return node.childForFieldName(name);
}

/** Non-null named children (tree-sitter can return nulls in the array). */
export function namedChildren(node: Node): Node[] {
  return node.namedChildren.filter((c): c is Node => c !== null);
}

/** Direct children (named or not), excluding nulls. */
export function children(node: Node): Node[] {
  return node.children.filter((c): c is Node => c !== null);
}

/** True when any direct child has the given type (used for `async`, modifiers). */
export function hasChildOfType(node: Node, type: string): boolean {
  return children(node).some((c) => c.type === type);
}

/** First direct child whose type is in `types`, or null. */
export function firstChildOfType(node: Node, types: string[]): Node | null {
  for (const c of children(node)) {
    if (types.includes(c.type)) return c;
  }
  return null;
}

/**
 * Walk the tree in pre-order (root first), invoking `visit` for every node.
 * Returning `false` from `visit` prevents descent into that node's children.
 */
export function walk(root: Node, visit: (node: Node) => boolean | void): void {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (visit(node) === false) continue;
    const cs = children(node);
    // Push in reverse so children are visited left-to-right.
    for (let i = cs.length - 1; i >= 0; i -= 1) {
      stack.push(cs[i]!);
    }
  }
}

/** Collect all descendant nodes (including root) whose type is in `types`. */
export function collectByType(root: Node, types: string[]): Node[] {
  const set = new Set(types);
  const out: Node[] = [];
  walk(root, (node) => {
    if (set.has(node.type)) out.push(node);
  });
  return out;
}
