/** Which value of a set to insert. */
import { t } from '../../i18n';
import { useResearch } from '../../state/research';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import './research.css';

export function ValueChooser() {
  const chooser = useResearch((s) => s.chooser);
  if (!chooser) return null;
  return (
    <Dialog name="choose-value" title={t('Choose a value')} size="small" onClose={() => chooser.resolve(null)} footer={<Button id="dialog-choose-value-cancel" onClick={() => chooser.resolve(null)}>{t('Cancel')}</Button>}>
      <ul className="value-list">
        {chooser.values.map((v) => (
          <li key={v.name}>
            <button type="button" className="list-row" onClick={() => chooser.resolve(v.name)}>
              <code>\{v.name}</code>
              <span>{[v.value, v.unit].filter(Boolean).join(' ')}</span>
              {v.description && <span className="hint">{v.description}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
