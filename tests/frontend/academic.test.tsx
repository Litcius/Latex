import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  citationCommand, citeAt, documentRoots, findDuplicates, generateKey, importEntries, parseBib, projectStats, quickFix,
  applyEdits, checkProject, deleteEntry, duplicateEntry, renameKey, setField, setType, validateEntry,
} from '../../packages/latex-model/src';

vi.mock('../../src/ui/DiffView', () => ({ DiffView: () => null }));

import { ReferencesPanel } from '../../src/features/references';
import { findRegion, renderList, type SymbolEntry, updateList } from '../../src/features/symbols/nomenclature';
import { loadSymbols, saveSymbols } from '../../src/features/symbols/store';
import { quantity, unitCommands } from '../../src/features/symbols/units';
import type { MemoryBackend } from '../../src/platform/memory';
import { findDoc, getBuffer } from '../../src/state/documents';
import { loadSync, resolveSyncConflicts, startSyncSession } from '../../src/state/sync';
import { setupProject } from './helpers';

const BIB = `% my library
@string{j = "Journal"}
@comment{keep me}

@Article{knuth84,
  Author  = {Knuth, Donald E.},
  title   = "Literate Programming",
  journal = j,
  year    = 1984,
  custom  = {x {y}}
}

@book{lamport, title={LaTeX}, year={1994}}
`;
const entry = (key: string, source = BIB) => parseBib(source).entries.find((e) => e.key === key)!;

describe('lossless bibliography edits', () => {
  it('rewrites only the bytes of the changed field', () => {
    const e = entry('knuth84');
    expect(applyEdits(BIB, setField(BIB, e, 'title', 'TeX'))).toBe(BIB.replace('"Literate Programming"', '"TeX"'));
    expect(applyEdits(BIB, setField(BIB, e, 'year', '1985'))).toBe(BIB.replace('1984', '1985'));
    expect(setField(BIB, e, 'journal', 'Journal')).toEqual([]);
    expect(applyEdits(BIB, setField(BIB, e, 'doi', '10.1/x'))).toBe(BIB.replace('custom  = {x {y}}', 'custom  = {x {y}},\n  doi = {10.1/x}'));
    expect(applyEdits(BIB, setField(BIB, e, 'journal', ''))).toBe(BIB.replace('  journal = j,\n', ''));
    expect(applyEdits(BIB, setType(BIB, e, 'misc'))).toBe(BIB.replace('@Article', '@misc'));
    expect(() => setField(BIB, e, 'title', 'broken }')).toThrow(/braces/);
  });

  it('adds to one-line entries, deletes and duplicates without touching neighbours', () => {
    expect(applyEdits(BIB, setField(BIB, entry('lamport'), 'publisher', 'AW'))).toContain('year={1994}, publisher = {AW}}');
    expect(applyEdits(BIB, deleteEntry(BIB, entry('knuth84')))).toBe(BIB.slice(0, BIB.indexOf('@Article')) + BIB.slice(BIB.indexOf('@book')));
    const copy = applyEdits(BIB, duplicateEntry(BIB, entry('lamport'), 'lamporta'));
    expect(parseBib(copy).entries.map((x) => x.key)).toEqual(['knuth84', 'lamport', 'lamporta']);
  });

  it('generates free keys, finds duplicates and validates', () => {
    const fields = { author: 'Gödel, Kurt and Other, A.', year: '1931', title: 'On the formally undecidable' };
    expect(generateKey('{author}{year}{title}', fields, [])).toBe('godel1931formally');
    expect(generateKey('{author}:{year}', fields, ['godel:1931', 'Godel:1931a'])).toBe('godel:1931b');
    const two = parseBib('@misc{a, title={The {T}hing}, year={2000}}@misc{b, title={the thing}, date={2000-01}}@misc{c,doi={https://doi.org/10.1000/A}}@misc{d,doi={10.1000/a}}').entries;
    expect(findDuplicates(two)).toEqual([{ reason: 'title', items: [0, 1] }, { reason: 'doi', items: [2, 3] }]);
    expect(validateEntry(entry('lamport'))).toEqual(['Missing author or editor', 'Missing publisher']);
  });

  it('treats imported text as data and flags active commands', () => {
    const read = importEntries('@preamble{"\\input{x}"} @misc{k, title={\\input{/etc/passwd}}}');
    expect(read.entries).toHaveLength(1);
    expect(read.entries[0]!.warnings[0]).toContain('title');
    expect(importEntries('@article{broken, title={never closed')).toMatchObject({ entries: [], errors: [expect.any(String)] });
  });

  it('renames a key in entries, cross references and citations', () => {
    const files = new Map([['a.bib', '@misc{old,}\n@misc{x, crossref={old}}'], ['a.tex', '\\cite{x,old} \\citep{old} % \\cite{old}']]);
    const out = renameKey(files, 'old', 'new');
    expect(applyEdits(files.get('a.tex')!, out.get('a.tex')!)).toBe('\\cite{x,new} \\citep{new} % \\cite{old}');
    expect(applyEdits(files.get('a.bib')!, out.get('a.bib')!)).toBe('@misc{new,}\n@misc{x, crossref={new}}');
    expect(() => renameKey(files, 'old', 'x')).toThrow(/already used/);
  });

  it('follows the citation family of the document', () => {
    expect(citationCommand(['\\usepackage{natbib}'])).toBe('citep');
    expect(citationCommand(['\\usepackage{biblatex}'])).toBe('autocite');
    expect(citationCommand(['\\usepackage{natbib}\\citet{a}\\citet{b}\\citep{c}'])).toBe('citet');
    expect(applyEdits('see \\cite{a}.', citeAt('see \\cite{a}.', 11, 'b', 'cite'))).toBe('see \\cite{a,b}.');
    expect(applyEdits('see .', citeAt('see .', 4, 'b', 'parencite'))).toBe('see \\parencite{b}.');
  });
});

describe('project checks and statistics', () => {
  const doc = (body: string) => `\\documentclass{article}\\begin{document}${body}\\end{document}`;
  const files = new Map([
    ['paper.tex', doc('\\label{intro} two words \\input{part}')],
    ['part.tex', 'three more words \\ref{intro} \\ref{Intro}'],
    ['talk.tex', doc('\\label{intro}\\ref{other}')],
    ['other.tex', doc('\\label{other}\\label{other}')],
  ]);

  it('resolves labels per root document', () => {
    expect(documentRoots(files)).toEqual(['paper.tex', 'talk.tex', 'other.tex']);
    const issues = checkProject(files).filter((i) => i.severity === 'error');
    expect(issues.map((i) => `${i.code} ${i.path}`).sort()).toEqual([
      'duplicate-label other.tex', 'undefined-ref part.tex', 'undefined-ref talk.tex',
    ]);
    const fix = quickFix(issues.find((i) => i.path === 'part.tex')!, files)!;
    expect(applyEdits(files.get('part.tex')!, fix.edits)).toBe('three more words \\ref{intro} \\ref{intro}');
    const rename = quickFix(issues.find((i) => i.code === 'duplicate-label')!, files)!;
    expect(applyEdits(files.get('other.tex')!, rename.edits)).toContain('\\label{other-2}');
  });

  it('counts the root and what it includes', () => {
    const stats = projectStats(files, 'paper.tex');
    expect(stats.files.map((f) => f.path)).toEqual(['paper.tex', 'part.tex']);
    expect(stats.total.words).toBe(5);
  });
});

describe('symbols', () => {
  const symbols: SymbolEntry[] = [
    { id: '1', kind: 'symbol', symbol: '\\beta', name: 'slope', meaning: 'per 100%', unit: '\\metre' },
    { id: '2', kind: 'symbol', symbol: '\\alpha', name: 'offset', meaning: '', unit: '' },
  ];

  it('writes a marked region once and then replaces only it', () => {
    const source = '\\begin{document}\nKeep.\n\\end{document}\n';
    const first = applyEdits(source, updateList(source, source.indexOf('Keep.') + 5, symbols, 'symbol') as never);
    expect(first).toContain('% BEGIN litcius:nomenclature');
    expect(first.indexOf('{$\\alpha$}')).toBeLessThan(first.indexOf('{$\\beta$}'));
    expect(first).toContain('per 100\\% (\\unit{\\metre})');
    expect(updateList(first, 0, symbols, 'symbol')).toEqual([]);
    const second = applyEdits(first, updateList(first, 0, symbols.slice(1), 'symbol') as never);
    expect(second.startsWith('\\begin{document}\nKeep.')).toBe(true);
    expect(second).not.toContain('beta');
    expect(findRegion('% BEGIN litcius:nomenclature\n', 'symbol')).toHaveProperty('problem');
    expect(renderList([], 'abbreviation')).toContain('no entries');
  });

  it('builds siunitx commands', () => {
    expect(quantity('9.81', unitCommands([{ prefix: '', unit: 'metre', power: 1 }, { prefix: '', unit: 'second', power: -2 }])))
      .toBe('\\qty{9.81}{\\metre\\per\\second\\squared}');
  });

  it('keeps unknown data and never overwrites a broken file', async () => {
    const backend = await setupProject({ '.litcius/symbols.json': '{"note":1,"symbols":[{"symbol":"x","extra":2}]}' });
    const file = await loadSymbols('mem');
    await saveSymbols('mem', file, file.entries);
    expect(backend.files.get('.litcius/symbols.json')).toContain('"extra": 2');
    expect(backend.files.get('.litcius/symbols.json')).toContain('"note": 1');
    backend.put('.litcius/symbols.json', 'not json');
    const broken = await loadSymbols('mem');
    await expect(saveSymbols('mem', broken, [])).rejects.toThrow(/left untouched/);
  });
});

describe('references panel', () => {
  let backend: MemoryBackend;
  const settle = () => act(() => new Promise((r) => setTimeout(r, 10)));
  beforeEach(async () => {
    backend = await setupProject({ 'main.tex': '\\cite{lamport}', 'refs.bib': BIB });
  });

  it('lists, searches and imports a DOI only when asked, with a preview', async () => {
    backend.dois.set('10.1000/x', '@article{Smith_2020, title={New}, author={Smith, A}, year={2020}, journal={J}}');
    render(<ReferencesPanel />);
    await settle();
    expect(screen.getByText('Cited 1×')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Import references' }));
    expect(screen.getByRole('dialog').textContent).toContain('sends this DOI to doi.org');
    await userEvent.type(screen.getByLabelText('DOI'), 'https://doi.org/10.1000/X');
    expect(backend.calls.some((c) => c.name === 'referenceLookupDoi')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Look up DOI' }));
    await settle();
    expect(screen.getByRole('list', { name: 'Preview' }).textContent).toContain('smith2020new');
    await userEvent.click(screen.getByRole('button', { name: 'Add reference' }));
    await settle();
    const text = getBuffer(findDoc('refs.bib')!.id)!.getText();
    expect(text.startsWith(BIB)).toBe(true);
    expect(text).toContain('@article{smith2020new,');
  });

  it('says so when a DOI cannot be found', async () => {
    render(<ReferencesPanel />);
    await userEvent.click(screen.getByRole('button', { name: 'Import references' }));
    await userEvent.type(screen.getByLabelText('DOI'), '10.1000/none{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('paste BibTeX');
  });
});

describe('external changes and sync', () => {
  let stop: () => void = () => {};
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('uploads every change not yet committed, however soon after our own write, and nothing else', async () => {
    const backend = await setupProject({ 'main.tex': 'a' });
    backend.github.status = { ...backend.github.status, state: 'idle' };
    backend.github.commits = [{ id: 'head', shortId: 'head', message: 'm', author: 'a', time: '2026-01-01T00:00:00Z' }];
    backend.github.oldFiles.set('head:main.tex', 'a');
    vi.useFakeTimers();
    stop = startSyncSession();
    await loadSync();
    const count = () => backend.calls.filter((c) => c.name === 'syncNotifySaved').length;
    const change = async (paths = ['main.tex']) => {
      backend.emit('fsChanged', { projectId: 'mem', paths });
      await vi.advanceTimersByTimeAsync(1500);
    };
    await change(['.litcius/build/main.log', '.git/index']);
    await change(); // what a merge or our own uploaded save leaves: equal to the last commit
    expect(count()).toBe(0);

    await backend.call('fsWriteText', { projectId: 'mem', path: 'new.tex', text: 'b', baseRev: null });
    expect(count()).toBe(1);
    backend.put('main.tex', 'changed by another program right after');
    await change();
    expect(count()).toBe(2);

    backend.emit('syncChanged', { ...backend.github.status, state: 'syncing' });
    await change();
    expect(count()).toBe(2);
    backend.github.oldFiles.set('head:main.tex', 'changed by another program right after'); // the sync took it
    backend.emit('syncChanged', { ...backend.github.status, state: 'idle' });
    await vi.advanceTimersByTimeAsync(1500);
    expect(count()).toBe(2);
  });

  it('does not compare files with the last commit while a conflict is being resolved', async () => {
    const backend = await setupProject({ 'main.tex': 'theirs, written by the merge' });
    backend.github.status = { ...backend.github.status, state: 'conflict' };
    backend.github.commits = [{ id: 'head', shortId: 'head', message: 'm', author: 'a', time: '2026-01-01T00:00:00Z' }];
    backend.github.oldFiles.set('head:main.tex', 'mine');
    vi.useFakeTimers();
    stop = startSyncSession();
    await loadSync();
    let finish = () => {};
    const call = backend.call.bind(backend);
    vi.spyOn(backend, 'call').mockImplementation(((name, args) => (name === 'syncConflictResolve'
      ? new Promise((done) => { finish = () => done(backend.github.status as never); })
      : call(name, args))) as typeof backend.call);
    const resolved = resolveSyncConflicts([]);
    await vi.advanceTimersByTimeAsync(0);
    backend.emit('fsChanged', { projectId: 'mem', paths: ['main.tex'] });
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.calls.filter((c) => c.name === 'syncNotifySaved')).toEqual([]);
    backend.github.oldFiles.set('head:main.tex', 'theirs, written by the merge'); // the branch moved
    finish();
    await resolved;
    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.calls.filter((c) => c.name === 'syncNotifySaved')).toEqual([]);
  });
});
