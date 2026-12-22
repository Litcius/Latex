import { describe, expect, it } from 'vitest';
import { bindingFor, chordOf, conflictFor, runChord } from '../../src/commands/keybindings';
import { commandList } from '../../src/commands/registry';
import { treeKey, visibleRows } from '../../src/features/explorer/treeModel';
import { projectOutline } from '../../src/features/outline/projectOutline';
import { findMatches, pageAt, pageTops } from '../../src/features/pdf/layout';
import { fuzzyFilter } from '../../src/lib/fuzzy';
import { fileKind, remapPath } from '../../src/lib/paths';
import { buildPattern, findInText, replaceAll } from '../../src/lib/search';
import type { FileNode } from '../../src/platform/types';

const file = (path: string): FileNode => ({ path, name: path.split('/').pop()!, kind: 'file', size: 0 });
const tree: FileNode = {
  path: '', name: 'p', kind: 'dir', size: 0,
  children: [file('z.tex'), { path: 'd', name: 'd', kind: 'dir', size: 0, children: [file('d/a.tex')] }],
};

describe('file tree', () => {
  it('lists folders first and follows keyboard movement', () => {
    const closed = visibleRows(tree, new Set());
    expect(closed.map((r) => r.node.path)).toEqual(['d', 'z.tex']);
    expect(treeKey(closed, 'd', 'ArrowRight')).toEqual({ type: 'toggle', path: 'd' });
    const open = visibleRows(tree, new Set(['d']));
    expect(treeKey(open, 'd', 'ArrowDown')).toEqual({ type: 'focus', path: 'd/a.tex' });
    expect(treeKey(open, 'd/a.tex', 'ArrowLeft')).toEqual({ type: 'focus', path: 'd' });
    expect(treeKey(open, 'd/a.tex', 'Enter')).toEqual({ type: 'open', path: 'd/a.tex' });
    expect(treeKey(open, 'z.tex', 'F2')).toEqual({ type: 'rename', path: 'z.tex' });
  });
});

describe('search', () => {
  const options = { regex: false, caseSensitive: false, wholeWord: false };
  it('finds literal, whole word and regex matches with positions', () => {
    const text = 'a.b A.B\nxa.b';
    expect(findInText(text, buildPattern('a.b', options), '', false).map((h) => [h.line, h.column]))
      .toEqual([[1, 1], [1, 5], [2, 2]]);
    expect(findInText(text, buildPattern('a.b', { ...options, wholeWord: true }), '', false)).toHaveLength(2);
    const [hit] = findInText('year 2024', buildPattern('(\\d+)', { ...options, regex: true }), '[$1]', true);
    expect(hit).toMatchObject({ after: '[2024]', length: 4 });
  });
  it('treats the replacement literally outside regex mode', () => {
    expect(replaceAll('x', buildPattern('x', options), '$&$1', false)).toBe('$&$1');
  });
});

describe('keybindings', () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
    ({ key: k, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  const byId = (id: string) => commandList.find((c) => c.id === id)!;

  it('normalises chords per platform', () => {
    expect(chordOf(key('p', { ctrlKey: true, shiftKey: true, code: 'KeyP' }), false)).toBe('Mod+Shift+P');
    expect(chordOf(key('s', { metaKey: true }), true)).toBe('Mod+S');
    expect(chordOf(key('Shift'), false)).toBeNull();
  });
  it('detects conflicts, honours overrides and unbinding', () => {
    expect(conflictFor('Mod+S', 'go.palette', {})?.id).toBe('file.save');
    expect(conflictFor('Mod+S', 'go.palette', { 'file.save': '' })).toBeUndefined();
    expect(bindingFor(byId('file.save'), { 'file.save': 'F2' })).toBe('F2');
    expect(runChord('Mod+S', {})).toBe(false); // no open document
  });
  it('has no conflicting defaults', () => {
    const chords = commandList.map((c) => bindingFor(c, {})).filter(Boolean);
    expect(new Set(chords).size).toBe(chords.length);
  });
});

describe('helpers', () => {
  it('ranks fuzzy matches', () => {
    expect(fuzzyFilter(['chapters/intro.tex', 'main.tex', 'img.png'], 'main', (s) => s)[0]).toBe('main.tex');
  });
  it('classifies files and remaps paths', () => {
    expect([fileKind('a.tex'), fileKind('b.PNG'), fileKind('c.pdf'), fileKind('d.zip')]).toEqual(['text', 'image', 'pdf', 'binary']);
    expect(remapPath('a/b/c', 'a/b', 'x')).toBe('x/c');
    expect(remapPath('a/bc', 'a/b', 'x')).toBe('a/bc');
  });
  it('locates PDF pages and matches', () => {
    const { tops } = pageTops([{ width: 10, height: 100 }, { width: 10, height: 100 }], 1);
    expect([pageAt(tops, 0), pageAt(tops, 150)]).toEqual([0, 1]);
    expect(findMatches(['Abc abc', 'x'], 'abc')).toEqual([{ page: 1, index: 0 }, { page: 1, index: 4 }]);
  });
  it('builds an outline across included files', () => {
    const texts = new Map([
      ['main.tex', '\\section{A}\n\\input{ch/b}\n\\section{C}'],
      ['ch/b.tex', '\\section{B}'],
    ]);
    expect(projectOutline(texts, 'main.tex').map((i) => `${i.title}:${i.path}`)).toEqual(['A:main.tex', 'B:ch/b.tex', 'C:main.tex']);
  });
});
