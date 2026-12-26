import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { dirname, joinPath } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import type { FileNode } from '../../platform/types';
import { openDocument, useDocuments } from '../../state/documents';
import { setConfig, useProject } from '../../state/project';
import { useUi } from '../../state/ui';
import { IconButton } from '../../ui/controls';
import { Icon } from '../../ui/icons';
import { Menu, type MenuItem } from '../../ui/Menu';
import { duplicate, importFiles, isZip, move, newFile, newFolder, remove, rename, unpackZip } from './actions';
import { treeKey, visibleRows } from './treeModel';
import { t } from '../../i18n';

const DRAG_TYPE = 'application/x-litcius-path';

export function FileTree() {
  const tree = useProject((s) => s.tree);
  const root = useProject((s) => s.info?.config.rootDocument ?? s.info?.rootCandidates[0]);
  const activePath = useDocuments((s) => s.docs.find((d) => d.id === s.activeId)?.path ?? null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [focused, setFocused] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: FileNode | null } | null>(null);
  const [dropDir, setDropDir] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const rows = visibleRows(tree, expanded);
  const tabStop = rows.some((r) => r.node.path === focused) ? focused : rows[0]?.node.path;
  const focusedNode = rows.find((r) => r.node.path === focused)?.node;
  const targetDir = !focusedNode ? '' : focusedNode.kind === 'dir' ? focusedNode.path : dirname(focusedNode.path);

  // Show the active file, including those opened from elsewhere.
  useEffect(() => {
    if (!activePath) return;
    setExpanded((current) => {
      const next = new Set(current);
      for (let d = dirname(activePath); d; d = dirname(d)) next.add(d);
      return next.size === current.size ? current : next;
    });
  }, [activePath]);

  const toggle = (path: string) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(path)) next.add(path);
    return next;
  });
  const open = (path: string) => void openDocument(path).catch((e: unknown) =>
    useUi.getState().notify(t('Cannot open {path}: {error}', { path, error: errorMessage(e) }), 'error'));
  const focusRow = (path: string) => {
    setFocused(path);
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const box = (e.target as HTMLElement).getBoundingClientRect();
      setMenu({ x: box.left + 24, y: box.bottom, node: focusedNode ?? null });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const result = treeKey(rows, focused, e.key);
    if (!result) return;
    e.preventDefault();
    if (result.type === 'focus') focusRow(result.path);
    else if (result.type === 'toggle') toggle(result.path);
    else if (result.type === 'open') open(result.path);
    else if (result.type === 'rename') void rename(result.path);
    else void remove(result.path);
  };

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE) || e.dataTransfer.types.includes('Files');
  const over = (dir: string) => (e: DragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropDir(dir);
  };
  const drop = (dir: string) => (e: DragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropDir(null);
    const from = e.dataTransfer.getData(DRAG_TYPE);
    if (from) void move(from, joinPath(dir, from.slice(from.lastIndexOf('/') + 1)));
    else void importFiles(dir, [...e.dataTransfer.files]);
  };

  const menuItems = (node: FileNode | null): MenuItem[] => {
    const dir = !node ? '' : node.kind === 'dir' ? node.path : dirname(node.path);
    const items: MenuItem[] = [
      { label: t('New file'), run: () => void newFile(dir) },
      { label: t('New folder'), run: () => void newFolder(dir) },
      { label: t('Import files…'), run: () => picker.current?.click() },
    ];
    if (!node) return items;
    return [
      ...items,
      ...(node.path.endsWith('.tex') ? [{ label: t('Set as root document'), run: () => void setConfig({ rootDocument: node.path }) }] : []),
      ...(node.kind !== 'dir' && isZip(node.path) ? [{ label: t('Unpack here'), run: () => void unpackZip(node.path) }] : []),
      { label: t('Rename'), hint: 'F2', run: () => void rename(node.path) },
      { label: t('Duplicate'), run: () => void duplicate(node.path) },
      { label: t('Delete'), hint: 'Del', danger: true, run: () => void remove(node.path) },
    ];
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('Files')}</h2>
        <IconButton icon="filePlus" label={t('New file')} onClick={() => void newFile(targetDir)} />
        <IconButton icon="folderPlus" label={t('New folder')} onClick={() => void newFolder(targetDir)} />
        <IconButton icon="upload" label={t('Import files')} onClick={() => picker.current?.click()} />
        <input
          ref={picker} type="file" multiple hidden data-testid="import-input"
          onChange={(e) => {
            void importFiles(targetDir, [...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </div>
      <div
        ref={list} className={`tree ${dropDir === '' ? 'is-drop' : ''}`} role="tree" aria-label={t('Project files')}
        onKeyDown={onKeyDown} onDragOver={over('')} onDrop={drop('')} onDragLeave={() => setDropDir(null)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, node: null });
        }}
      >
        {rows.map(({ node, level, expanded: isOpen }) => {
          const dir = node.kind === 'dir' ? node.path : dirname(node.path);
          return (
            <div
              key={node.path} data-path={node.path} role="treeitem" aria-level={level}
              aria-expanded={node.kind === 'dir' ? isOpen : undefined}
              aria-selected={node.path === activePath} tabIndex={node.path === tabStop ? 0 : -1}
              className={`tree-row ${dropDir === node.path ? 'is-drop' : ''}`}
              style={{ paddingLeft: level * 12 - 6 }}
              draggable
              onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, node.path)}
              onDragOver={over(dir)} onDrop={drop(dir)}
              onFocus={() => setFocused(node.path)}
              onClick={() => (node.kind === 'dir' ? toggle(node.path) : open(node.path))}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setFocused(node.path);
                setMenu({ x: e.clientX, y: e.clientY, node });
              }}
            >
              <span className="tree-chevron">
                {node.kind === 'dir' && <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />}
              </span>
              <Icon name={node.kind === 'dir' ? 'files' : 'file'} size={14} />
              <span className="tree-name">{node.name}</span>
              {node.path === root && <span className="tree-badge" title={t('Root document')}>{t('root')}</span>}
            </div>
          );
        })}
        {tree && rows.length === 0 && <p className="empty">{t('This project is empty. Create or drop a file here.')}</p>}
      </div>
      {menu && <Menu x={menu.x} y={menu.y} label={t('File actions')} items={menuItems(menu.node)} onClose={() => setMenu(null)} />}
    </div>
  );
}
