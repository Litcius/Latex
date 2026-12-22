import { useEffect, useState } from 'react';
import type { SearchOptions } from '../../lib/search';
import { errorMessage } from '../../platform/backend';
import { revealSource } from '../../state/editor';
import { showResults, useResults } from '../../state/results';
import { confirmAction, useUi } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { type FileHits, replaceInFiles, searchProject } from './replace';
import { t, msg, type MessageKey, tMessage } from '../../i18n';

const toggles: { key: keyof SearchOptions; label: MessageKey; text: string }[] = [
  { key: 'caseSensitive', label: msg('Match case'), text: 'Aa' },
  { key: 'wholeWord', label: msg('Whole word'), text: 'Word' },
  { key: 'regex', label: msg('Regular expression'), text: '.*' },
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
      t('Replace?'), t('Replace {count} matches in {files} files.', { count, files: paths.length }), t('Replace'),
    );
    if (!ok) return;
    const result = await replaceInFiles(paths, query, options, replacement);
    const { notify } = useUi.getState();
    if (result.failed.length) notify(t('Could not replace in {files}', { files: result.failed.join(', ') }), 'error');
    else notify(t(result.changed === 1 ? 'Replaced in {n} file.' : 'Replaced in {n} files.', { n: result.changed }));
    setVersion((v) => v + 1);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('Search')}</h2>
        <IconButton icon="sliders" label={t('Toggle replace')} pressed={showReplace} onClick={() => setShowReplace((v) => !v)} />
      </div>
      <div className="search-form">
        <input
          type="search" aria-label={t('Search in project')} placeholder={t('Search in project')} value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            showResults('', []);
          }}
        />
        <div className="search-options">
          {toggles.map((o) => (
            <button
              key={o.key} type="button" className="chip" title={t(o.label)} aria-label={t(o.label)}
              aria-pressed={options[o.key]} onClick={() => setOptions((current) => ({ ...current, [o.key]: !current[o.key] }))}
            >
              {tMessage(o.text)}
            </button>
          ))}
        </div>
        {showReplace && (
          <>
            <input aria-label={t('Replace with')} placeholder={t('Replace with')} value={replacement} onChange={(e) => setReplacement(e.target.value)} />
            <Button disabled={total === 0} onClick={() => void replace(found.map((f) => f.path), total)}>{t('Replace all')}</Button>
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
        {query !== '' && !error && <p className="list-title">{t(total === 1 ? '{n} result' : '{n} results', { n: total })}</p>}
        {found.map((file) => (
          <div key={file.path}>
            <div className="list-group">
              <span className="ellipsis">{file.path}</span>
              <span className="list-meta">{file.hits.length}</span>
              {showReplace && <Button tone="quiet" onClick={() => void replace([file.path], file.hits.length)}>{t('Replace')}</Button>}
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
