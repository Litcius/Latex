/** What generating would do, what the workspace does not record, and what does not fit together. */
import { t, tMessage } from '../../i18n';
import type { SiReport } from '../../platform/types';
import { KINDS, STATES } from './kinds';

export function ReportView({ report, overwrite, onOverwrite }: {
  report: SiReport; overwrite: string[]; onOverwrite: (ids: string[]) => void;
}) {
  const { sections, gaps, references, outdatedSources } = report;
  const nameOf = (id: string) => {
    const section = report.plan.sections.find((s) => s.id === id);
    return section ? section.title ?? t(KINDS[section.kind]) : id;
  };
  return (
    <>
      <section aria-labelledby="si-state">
        <h3 id="si-state">{report.exists ? t('Sections of the document') : t('Not generated yet')}</h3>
        <ul className="si-notes">
          {sections.map((s) => (
            <li key={s.id}>
              <strong>{nameOf(s.id)}</strong>: {t(STATES[s.state])}
              {s.state === 'edited' && (
                <label className="check">
                  <input
                    type="checkbox" checked={overwrite.includes(s.id)}
                    onChange={(e) => onOverwrite(e.target.checked ? [...overwrite, s.id] : overwrite.filter((id) => id !== s.id))}
                  />
                  {t('Replace my edits in {name}', { name: nameOf(s.id) })}
                </label>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="si-gaps">
        <h3 id="si-gaps">{t('To be completed by you: {count}', { count: gaps.length })}</h3>
        {gaps.length === 0 ? <p className="hint">{t('Nothing is known to be missing.')}</p> : (
          <>
            <p className="hint">{t('Nothing here is filled in for you. Write it after the section in the document, or record it in the workspace and generate again.')}</p>
            <ul className="si-notes">
              {gaps.map((g, i) => (
                <li key={i}>
                  {nameOf(g.section)}: {tMessage(g.message)}
                  {g.userText && <span className="hint"> {t('You wrote text after this section; check whether it covers this.')}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {(references.undefined.length > 0 || references.unreferenced.length > 0) && (
        <section aria-labelledby="si-refs">
          <h3 id="si-refs">{t('References')}</h3>
          <ul className="si-notes">
            {references.undefined.map((u) => (
              <li key={u.label}>{t('{label} is used in {file} but the document has no such label.', { label: u.label, file: u.file })}</li>
            ))}
            {references.unreferenced.map((label) => <li key={label}>{t('{label} is never referred to in the manuscript.', { label })}</li>)}
          </ul>
        </section>
      )}
      {outdatedSources.length > 0 && (
        <section aria-labelledby="si-outdated">
          <h3 id="si-outdated">{t('Sources that are not current')}</h3>
          <ul className="si-notes">
            {outdatedSources.map((s) => <li key={s.artifactId}><code>{s.artifactId}</code>: {s.reasons.map((r) => tMessage(r)).join('; ') || s.state}</li>)}
          </ul>
        </section>
      )}
    </>
  );
}
