import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkProject } from '@litcius/latex-model';
import { act, cleanup, render, screen } from '@testing-library/react';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/app/App';
import { commandList } from '../../src/commands/registry';
import { commands } from '../../src/features/editor/latex/data';
import { GROUPS } from '../../src/features/equation/palettes';
import { t, tMessage } from '../../src/i18n';
import { ko } from '../../src/i18n/ko';
import { academic } from '../../src/i18n/ko/academic';
import { app } from '../../src/i18n/ko/app';
import { builders } from '../../src/i18n/ko/builders';
import { commandDocs } from '../../src/i18n/ko/commandDocs';
import { github } from '../../src/i18n/ko/github';
import { model } from '../../src/i18n/ko/model';
import { project, projectBackend } from '../../src/i18n/ko/project';
import { claims, claimsBackend } from '../../src/i18n/ko/claims';
import { research, researchBackend } from '../../src/i18n/ko/research';
import { publication, publicationBackend } from '../../src/i18n/ko/publication';
import { readiness, readinessBackend } from '../../src/i18n/ko/readiness';
import { zotero, zoteroBackend } from '../../src/i18n/ko/zotero';
import { si, siBackend } from '../../src/i18n/ko/si';
import { visual } from '../../src/i18n/ko/visual';
import { useSettings } from '../../src/state/settings';

const table: Record<string, string> = ko;

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return e.name === 'i18n' ? [] : sources(join(dir, e.name));
  return /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [];
});

/** The literal keys given to `t` and `msg`. */
function usedKeys(): string[] {
  const keys: string[] = [];
  const literals = (node: ts.Node): void => {
    if (ts.isStringLiteral(node)) keys.push(node.text);
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(literals);
  };
  for (const file of sources(resolve(import.meta.dirname, '../../src'))) {
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^(t|msg)$/.test(node.expression.text) && node.arguments[0]) {
        literals(node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  }
  return keys;
}

const params = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

afterEach(() => {
  cleanup();
  useSettings.getState().update({ language: 'system' });
});

describe('Korean', () => {
  it('has every key the source uses, with the same parameters', () => {
    const used = usedKeys();
    expect(used.length).toBeGreaterThan(900);
    expect(used.filter((key) => !Object.hasOwn(table, key))).toEqual([]);
    const wrong = Object.entries(table).filter(([key, value]) => !value.trim() && key.trim()).map(([key]) => key);
    expect(wrong).toEqual([]);
    expect(used.filter((key) => !key.includes('{shape}') && String(params(key)) !== String(params(table[key] ?? '')))).toEqual([]);
  });

  it('has no key that nothing uses', () => {
    const used = new Set(usedKeys());
    const interfaceKeys = Object.keys({ ...app, ...project, ...builders, ...academic, ...github, ...visual, ...research, ...claims, ...si, ...publication, ...readiness, ...zotero });
    expect(interfaceKeys.filter((key) => !used.has(key))).toEqual([]);
    const docs = new Set([...commands.map((c) => c.doc), 'Greek letter {g}.']);
    expect(Object.keys(commandDocs).filter((key) => !docs.has(key))).toEqual([]);
    // words and messages matched at run time: their fixed text must still be written somewhere
    const root = resolve(import.meta.dirname, '../..');
    const fixed = (key: string) => key.split(/\{\w+\}/).sort((a, b) => b.length - a.length)[0]!;
    const code = [...sources(join(root, 'src')), ...sources(join(root, 'packages/latex-model/src'))]
      .map((file) => readFileSync(file, 'utf8')).join('\n');
    const rust = ['crates/workspace/src/status.rs', 'crates/workspace/src/publish.rs', 'crates/app/src/research.rs', 'crates/impact/src/claims.rs', 'crates/si/src/facts.rs', 'crates/publish/src/snapshot.rs', 'crates/publish/src/validate.rs', 'crates/core/src/zipio.rs', 'crates/core/src/logparse.rs', 'packages/latex-model/src/zotero.ts'].map((f) => readFileSync(join(root, f), 'utf8')).join('\n').replaceAll('\\\\', '\\');
    expect(Object.keys({ ...researchBackend, ...claimsBackend, ...siBackend, ...publicationBackend, ...readinessBackend, ...zoteroBackend, ...projectBackend }).filter((key) => !rust.includes(fixed(key)))).toEqual([]);
    expect(Object.keys(model).filter((key) => !code.includes(fixed(key)))).toEqual([]);
  });

  it('covers command titles, hover texts and equation palettes', () => {
    const texts = [
      ...commandList.flatMap((c) => [c.title, c.category]),
      ...commands.map((c) => c.doc),
      ...GROUPS.map((g) => g.name),
    ];
    useSettings.getState().update({ language: 'ko' });
    expect(texts.filter((text) => tMessage(text) === text)).toEqual([]);
  });

  it('translates messages composed by the LaTeX model', () => {
    useSettings.getState().update({ language: 'ko' });
    const found = checkProject([{ path: 'main.tex', text: '\\documentclass{article}\\begin{document}\\ref{x} \\cite{y}\\end{document}' }]);
    expect(found.length).toBeGreaterThan(1);
    for (const issue of found) expect(tMessage(issue.message)).toMatch(/[가-힣]/);
  });

  it('switches without a restart, and follows the system by default', () => {
    expect(t('Settings')).toBe('Settings');
    render(<App />);
    expect(screen.getByRole('button', { name: /New project/ })).toBeTruthy();
    act(() => useSettings.getState().update({ language: 'ko' }));
    expect(screen.getByRole('button', { name: /새 프로젝트/ })).toBeTruthy();
    expect(document.documentElement.lang).toBe('ko');
  });
});
