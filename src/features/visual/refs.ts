/** What references, citations and colours stand for, so that Visual mode can show what the PDF prints. */
import {
  type AuxData, type Numbering, parseAux, resolveColor, type RefKind,
} from '@litcius/latex-model';
import { createContext, useEffect, useMemo, useState } from 'react';
import { backend } from '../../platform/platform';
import { useBuild } from '../../state/build';
import { useDocuments } from '../../state/documents';
import { projectId, useProject } from '../../state/project';
import { sourceTexts } from '../../state/sources';

export interface Target { number: string | null; page: string | null; kind: RefKind; level?: string }

export interface Refs {
  numbering: Numbering;
  aux: AuxData | null;
  /** null: it exists, or may exist, but its number is not known */
  label: (name: string) => Target | 'missing' | null;
  /** what a numeric citation prints for the key */
  cite: (key: string) => string | 'missing' | null;
  isColor: (expression: string) => boolean;
  /** how `\autoref` and `\cref` name things; null when the document's language or setup is not the default */
  names: { capital: boolean; short: boolean } | null;
}

/** The numbers of the last successful build, when there was one. */
export function useBuildAux(): AuxData | null {
  const built = useBuild((s) => (s.result?.status === 'success' ? s.result : null));
  const [aux, setAux] = useState<AuxData | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.resolve()
      .then(() => backend().call('buildReadAux', { projectId: projectId() }))
      .then(({ text }) => alive && setAux(parseAux(text)), () => undefined);
    return () => { alive = false; };
  }, [built]);
  return aux;
}

/** The project's text files other than the one being edited, as last saved; null until read. */
export function useOtherSources(current: string): ReadonlyMap<string, string> | null {
  const tree = useProject((s) => s.tree);
  const saved = useDocuments((s) => s.docs.map((d) => d.rev ?? '').join());
  const [texts, setTexts] = useState<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    let alive = true;
    void sourceTexts(['tex', 'bib']).then((all) => {
      if (!alive) return;
      all.delete(current);
      setTexts(all);
    }, () => undefined);
    return () => { alive = false; };
  }, [tree, saved, current]);
  return texts;
}

interface Defined { labels: Set<string>; keys: Set<string>; macros: boolean }

function defined(texts: Iterable<string>): Defined {
  const out: Defined = { labels: new Set(), keys: new Set(), macros: false };
  for (const text of texts) {
    for (const m of text.matchAll(/\\label\s*\{([^{}]*)\}|[[,]\s*label\s*=\s*\{?([^,\]{}]+)/g)) {
      const name = (m[1] ?? m[2])!.trim();
      if (name.includes('#') || name.includes('\\')) out.macros = true;
      else out.labels.add(name);
    }
    for (const m of text.matchAll(/\\bibitem\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}|^\s*@\w+\s*\{\s*([^,\s{}]+)\s*,/gm)) out.keys.add((m[1] ?? m[2])!.trim());
  }
  return out;
}

/** True when a package or a redefinition changes the English names references are printed with. */
const renamed = (preamble: string) => /\\usepackage\s*\[[^\]]*\b(?:hangul|korean|french|german|ngerman|spanish|italian)\b[^\]]*\]\s*\{(?:kotex|babel|cleveref)\}|\\(?:[cC]refname|renewcommand\*?\s*\{?\\\w+autorefname)/.test(preamble);

export function useRefs(source: string, numbering: Numbering, others: ReadonlyMap<string, string> | null): Refs {
  const aux = useBuildAux();
  const elsewhere = useMemo(() => (others ? defined(others.values()) : null), [others]);
  const preamble = source.slice(0, Math.max(0, source.indexOf('\\begin{document}')));
  const options = /\\usepackage\s*\[([^\]]*)\]\s*\{cleveref\}/.exec(preamble)?.[1] ?? '';
  const names = useMemo(
    () => (renamed(preamble) ? null : { capital: /\bcapitali[sz]e\b/.test(options), short: !/\bnoabbrev\b/.test(options) }),
    [preamble, options],
  );
  return useMemo(() => {
    let here: Defined | null = null;
    const local = () => (here ??= defined([source]));
    return {
      numbering, aux, names,
      label(name) {
        const own = numbering.labels.get(name);
        const built = aux?.labels.get(name);
        if (own || built) {
          return {
            number: own?.number ?? built?.number ?? null,
            page: built?.page ?? null,
            kind: (own && own.kind !== 'other' ? own.kind : built?.kind) ?? 'other',
            level: own?.level,
          };
        }
        if (!elsewhere || elsewhere.macros || elsewhere.labels.has(name) || local().macros || local().labels.has(name)) return null;
        return 'missing';
      },
      cite(key) {
        if (!numbering.numericCites) return null;
        const number = numbering.bibitems.get(key) ?? aux?.cites.get(key);
        if (number !== undefined) return number;
        return !elsewhere || elsewhere.keys.has(key) || local().keys.has(key) ? null : 'missing';
      },
      isColor: (expression) => resolveColor(expression, numbering.colors) !== null,
    };
  }, [source, numbering, aux, elsewhere, names]);
}

export const RefContext = createContext<Refs | null>(null);
