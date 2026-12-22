import { t } from '../../i18n';
export function RepositoryFields({ name, onName, isPrivate, onPrivate }: {
  name: string; onName: (v: string) => void; isPrivate: boolean; onPrivate: (v: boolean) => void;
}) {
  return (
    <>
      <label className="field">
        <span>{t('Repository name')}</span>
        <input value={name} onChange={(e) => onName(e.target.value)} spellCheck={false} />
      </label>
      <label className="check">
        <input type="checkbox" checked={isPrivate} onChange={(e) => onPrivate(e.target.checked)} />
        {t('Private repository')}
      </label>
    </>
  );
}
