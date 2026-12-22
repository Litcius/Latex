import { useEffect, useState } from 'react';
import type { SearchOptions } from '../../lib/search';
import { errorMessage } from '../../platform/backend';
import { revealSource } from '../../state/editor';
import { showResults, useResults } from '../../state/results';
import { confirmAction, useUi } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { type FileHits, replaceInFiles, searchProject } from './replace';

const toggles: { key: keyof SearchOptions; label: string; text: string }[] = [
  { key: 'caseSensitive', label: 'Match case', text: 'Aa' },
  { key: 'wholeWord', label: 'Whole word', text: 'Word' },
  { key: 'regex', label: 'Regular expression', text: '.*' },
];

export function SearchPanel() {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [options, setOptions] = useState<SearchOptions>({ regex: false, caseSensitive: false, wholeWord: false });
  const [found, setFound] = useState<FileHits[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const references = useResults();

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      searchProject(query, options, replacement).then(
        (result) => {
          if (cancelled) return;
          setFound(result);
          setError(null);
        },
        (e: unknown) => !cancelled && (setFound([]), setError(errorMessage(e))),
      );
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, options, replacement, version]);

  const total = found.reduce((n, f) => n + f.hits.length, 0);

  const replace = async (paths: string[], count: number) => {
    const ok = await confirmAction(
      'Replace?', `Replace ${count} match${count === 1 ? '' : 'es'} in ${paths.length} file${paths.length === 1 ? '' : 's'}.`, 'Replace',
    );
    if (!ok) return;
    const result = await replaceInFiles(paths, query, options, replacement);
    const { notify } = useUi.getState();
    if (result.failed.length) notify(`Could not replace in ${result.failed.join(', ')}`, 'error');
    else notify(`Replaced in ${result.changed} file${result.changed === 1 ? '' : 's'}.`);
    setVersion((v) => v + 1);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <h3>Search</h3>
        <IconButton icon="sliders" label="Toggle replace" pressed={showReplace} onClick={() => setShowReplace((v) => !v)} />
      </div>
      <div className="search-form">
        <input
          type="search" aria-label="Search in project" placeholder="Search in project" value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            showResults('', []);
          }}
        />
        <div className="search-options">
          {toggles.map((t) => (
            <button
              key={t.key} type="button" className="chip" title={t.label} aria-label={t.label}
              aria-pressed={options[t.key]} onClick={() => setOptions((o) => ({ ...o, [t.key]: !o[t.key] }))}
            >
              {t.text}
            </button>
          ))}
        </div>
        {showReplace && (
          <>
            <input aria-label="Replace with" placeholder="Replace with" value={replacement} onChange={(e) => setReplacement(e.target.value)} />
            <Button disabled={total === 0} onClick={() => void replace(found.map((f) => f.path), total)}>Replace all</Button>
          </>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="list" aria-live="polite">
        {query === '' && references.title !== '' && (
          <>
            <p className="list-title">{references.title} ({references.hits.length})</p>
            {references.hits.map((h, i) => (
              <button key={i} type="button" className="list-row" onClick={() => void revealSource(h.path, h.line, h.column)}>
                <span className="list-meta">{h.path}:{h.line}</span>
                <span className="mono ellipsis">{h.preview}</span>
              </button>
            ))}
          </>
        )}
        {query !== '' && !error && <p className="list-title">{total} result{total === 1 ? '' : 's'}</p>}
        {found.map((file) => (
          <div key={file.path}>
            <div className="list-group">
              <span className="ellipsis">{file.path}</span>
              <span className="list-meta">{file.hits.length}</span>
              {showReplace && <Button tone="quiet" onClick={() => void replace([file.path], file.hits.length)}>Replace</Button>}
            </div>
            {file.hits.map((h, i) => (
              <button key={i} type="button" className="list-row" onClick={() => void revealSource(file.path, h.line, h.column)}>
                <span className="list-meta">{h.line}</span>
                <span className="mono ellipsis">
                  {h.preview.slice(Math.max(0, h.column - 30), h.column - 1)}
                  {showReplace ? <><del>{h.preview.substr(h.column - 1, h.length)}</del><ins>{h.after}</ins></>
                    : <mark>{h.preview.substr(h.column - 1, h.length)}</mark>}
                  {h.preview.slice(h.column - 1 + h.length)}
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
