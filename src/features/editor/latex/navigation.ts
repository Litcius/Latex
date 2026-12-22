import { type FileIndex, formatLatex } from '@litcius/latex-model';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import { dirname, joinPath } from '../../../lib/paths';
import { openDocument } from '../../../state/documents';
import { revealSource } from '../../../state/editor';
import { useProject } from '../../../state/project';
import { showResults } from '../../../state/results';
import { filePaths, type ProjectIndex, projectIndex, sourceTexts } from '../../../state/sources';
import { useUi } from '../../../state/ui';
import { targetAt } from './context';
import { commands } from './data';
import { LATEX } from '../../../monaco/language';
import { foldingRanges, matchingEnvironment } from './structure';

export function lineColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1]!.length + 1 };
}

const REF = /ref$/i;
const CITE = /cite/i;

function resolveFile(value: string, extensions: string[]): string | undefined {
  const paths = new Set(filePaths(useProject.getState().tree));
  const root = dirname(useProject.getState().info?.config.rootDocument ?? '');
  return [value, ...extensions.map((e) => `${value}.${e}`)]
    .flatMap((v) => [v, joinPath(root, v)])
    .find((v) => paths.has(v));
}

interface Location { path: string; offset: number }

function labelLocation(index: ProjectIndex, name: string): Location | null {
  for (const f of index.files) {
    const label = f.labels.find((l) => l.name === name);
    if (label) return { path: f.path, offset: label.from };
  }
  return null;
}

async function locate(command: string, value: string): Promise<Location | null> {
  if (/^(input|include|subfile)$/.test(command)) {
    const path = resolveFile(value, ['tex']);
    return path ? { path, offset: 0 } : null;
  }
  if (command === 'includegraphics') {
    const path = resolveFile(value, ['png', 'jpg', 'jpeg', 'pdf']);
    return path ? { path, offset: 0 } : null;
  }
  const index = await projectIndex();
  if (REF.test(command) || command === 'label') return labelLocation(index, value);
  if (CITE.test(command)) {
    for (const { path, bib } of index.bibliography) {
      const entry = bib.entries.find((e) => e.key === value);
      if (entry) return { path, offset: entry.from };
    }
    return null;
  }
  for (const f of index.files) {
    const d = [...f.newcommands].find((n) => n.name.replace(/^\\/, '') === command);
    if (d) return { path: f.path, offset: d.from };
  }
  return null;
}

function target(model: monaco.editor.ITextModel, position: monaco.IPosition) {
  return targetAt(model.getLineContent(position.lineNumber), position.column - 1);
}

export async function goToDefinition(model: monaco.editor.ITextModel, position: monaco.IPosition): Promise<void> {
  const t = target(model, position);
  if (!t) return;
  const found = await locate(t.command, t.value);
  if (!found) {
    useUi.getState().notify(`No definition found for ${t.value || `\\${t.command}`}.`);
    return;
  }
  const texts = await sourceTexts(['tex', 'sty', 'cls', 'bib']);
  const text = texts.get(found.path);
  if (text === undefined) {
    await openDocument(found.path);
    return;
  }
  const { line, column } = lineColumn(text, found.offset);
  await revealSource(found.path, line, column);
}

function usages(file: FileIndex, command: string, value: string): { from: number; to: number }[] {
  if (REF.test(command) || command === 'label') {
    return [...file.labels, ...file.refs].filter((x) => x.name === value);
  }
  if (CITE.test(command)) return file.citations.filter((x) => x.key === value);
  if (/^(input|include|subfile)$/.test(command)) return file.includes.filter((x) => x.path === value);
  return [];
}

export async function findReferences(model: monaco.editor.ITextModel, position: monaco.IPosition): Promise<void> {
  const t = target(model, position);
  if (!t) return;
  const name = t.value || `\\${t.command}`;
  const index = await projectIndex();
  const texts = await sourceTexts(['tex', 'sty', 'cls']);
  const custom = index.files.some((f) => f.newcommands.some((n) => n.name.replace(/^\\/, '') === t.command));
  const hits = index.files.flatMap((file) => {
    const text = texts.get(file.path) ?? '';
    const ranges = custom && !t.value
      ? [...text.matchAll(new RegExp(`\\\\${t.command}(?![a-zA-Z])`, 'g'))]
        .map((m) => ({ from: m.index, to: m.index + m[0].length }))
      : usages(file, t.command, t.value);
    const lines = text.split('\n');
    return ranges.map((r) => {
      const { line, column } = lineColumn(text, r.from);
      return { path: file.path, line, column, length: r.to - r.from, preview: lines[line - 1]!.trim() };
    });
  });
  showResults(`References to ${name}`, hits);
}

export async function hoverText(line: string, column: number): Promise<{ text: string; from: number; to: number } | null> {
  const t = targetAt(line, column);
  if (!t) return null;
  if (!t.value) {
    const info = commands.find((c) => c.name === t.command);
    return info ? { ...t, text: `\`\\${info.name}\` — ${info.doc}` } : null;
  }
  const index = await projectIndex();
  if (REF.test(t.command)) {
    const found = labelLocation(index, t.value);
    if (!found) return { ...t, text: `Label \`${t.value}\` is not defined in this project.` };
    const text = (await sourceTexts(['tex', 'sty', 'cls'])).get(found.path) ?? '';
    const at = lineColumn(text, found.offset).line;
    const excerpt = text.split('\n').slice(Math.max(0, at - 4), at + 1).join('\n');
    return { ...t, text: `**${found.path}**, line ${at}\n\n\`\`\`latex\n${excerpt}\n\`\`\`` };
  }
  if (CITE.test(t.command)) {
    const entry = index.bibliography.flatMap((b) => b.bib.entries).find((e) => e.key === t.value);
    if (!entry) return { ...t, text: `Citation key \`${t.value}\` is not in the bibliography.` };
    const { title, author, year, journal, booktitle } = entry.fields;
    const plain = [title, author, [journal ?? booktitle, year].filter(Boolean).join(', ')]
      .filter(Boolean).map((v) => v!.replace(/[{}]/g, '').replace(/[*_`[\]<>]/g, '\\$&'));
    return { ...t, text: plain.join('\n\n') || t.value };
  }
  return null;
}

export function registerNavigation(): void {
  monaco.languages.registerHoverProvider(LATEX, {
    async provideHover(model, position) {
      const hover = await hoverText(model.getLineContent(position.lineNumber), position.column - 1);
      if (!hover) return null;
      return {
        range: new monaco.Range(position.lineNumber, hover.from + 1, position.lineNumber, hover.to + 1),
        contents: [{ value: hover.text }],
      };
    },
  });
  monaco.languages.registerFoldingRangeProvider(LATEX, {
    provideFoldingRanges: (model) => foldingRanges(model.getLinesContent()),
  });
  monaco.languages.registerLinkedEditingRangeProvider(LATEX, {
    provideLinkedEditingRanges(model, position) {
      const pair = matchingEnvironment(model.getValue(), model.getOffsetAt(position));
      if (!pair) return null;
      const range = (s: { from: number; to: number }) =>
        monaco.Range.fromPositions(model.getPositionAt(s.from), model.getPositionAt(s.to));
      const ranges = [range(pair.own), range(pair.other)];
      if (model.getValueInRange(ranges[0]!) !== model.getValueInRange(ranges[1]!)) return null;
      return { ranges, wordPattern: /[a-zA-Z*]*/ };
    },
  });
  monaco.languages.registerDocumentFormattingEditProvider(LATEX, {
    provideDocumentFormattingEdits(model) {
      return formatLatex(model.getValue()).map((edit) => ({
        range: monaco.Range.fromPositions(model.getPositionAt(edit.from), model.getPositionAt(edit.to)),
        text: edit.insert,
      }));
    },
  });
}

