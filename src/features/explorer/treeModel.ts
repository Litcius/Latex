import type { FileNode } from '../../platform/types';

export interface Row { node: FileNode; level: number; expanded: boolean }

/** The rows currently visible, directories first. */
export function visibleRows(root: FileNode | null, expanded: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const walk = (node: FileNode, level: number) => {
    const children = [...(node.children ?? [])].sort(
      (a, b) => Number(a.kind === 'file') - Number(b.kind === 'file') || a.name.localeCompare(b.name),
    );
    for (const child of children) {
      const open = child.kind === 'dir' && expanded.has(child.path);
      rows.push({ node: child, level, expanded: open });
      if (open) walk(child, level + 1);
    }
  };
  if (root) walk(root, 1);
  return rows;
}

export type TreeKeyResult =
  | { type: 'focus'; path: string }
  | { type: 'toggle'; path: string }
  | { type: 'open'; path: string }
  | { type: 'rename'; path: string }
  | { type: 'delete'; path: string }
  | null;

export function treeKey(rows: Row[], focused: string | null, key: string): TreeKeyResult {
  const at = rows.findIndex((r) => r.node.path === focused);
  const row = rows[at];
  const focus = (index: number): TreeKeyResult => {
    const target = rows[Math.max(0, Math.min(rows.length - 1, index))];
    return target ? { type: 'focus', path: target.node.path } : null;
  };
  switch (key) {
    case 'ArrowDown': return focus(at + 1);
    case 'ArrowUp': return focus(at - 1);
    case 'Home': return focus(0);
    case 'End': return focus(rows.length - 1);
  }
  if (!row) return null;
  const path = row.node.path;
  const dir = row.node.kind === 'dir';
  switch (key) {
    case 'ArrowRight': return !dir ? null : row.expanded ? focus(at + 1) : { type: 'toggle', path };
    case 'ArrowLeft': {
      if (dir && row.expanded) return { type: 'toggle', path };
      for (let i = at - 1; i >= 0; i--) if (rows[i]!.level < row.level) return focus(i);
      return null;
    }
    case 'Enter':
    case ' ': return { type: dir ? 'toggle' : 'open', path };
    case 'F2': return { type: 'rename', path };
    case 'Delete': return { type: 'delete', path };
    default: return null;
  }
}
