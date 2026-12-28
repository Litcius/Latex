import { useState } from 'react';
import { applyBuild } from '../../lib/builderApply';
import { cursorTarget } from '../../lib/insertAtCursor';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { NUMBER, PREFIXES, quantity, unitCommands, type UnitPart, UNITS } from './units';
import { t } from '../../i18n';

export async function insertLatex(insert: string, packages: string[]): Promise<boolean> {
  const target = cursorTarget();
  if (!target) return false;
  const result = await applyBuild(
    { kind: 'equation', nonce: 0, object: null, ...target },
    { insert, block: false, packages },
  );
  if (!result.ok) useUi.getState().notify(result.reason, 'error');
  return result.ok;
}

/** Builds \qty{…}{…} or \unit{…} without having to remember the command names. */
export function QuantityDialog({ onClose }: { onClose: () => void }) {
  const [value, setValue] = useState('');
  const [parts, setParts] = useState<UnitPart[]>([{ prefix: '', unit: 'metre', power: 1 }]);
  const change = (i: number, patch: Partial<UnitPart>) => setParts((all) => all.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const number = value.trim();
  const valid = number === '' || NUMBER.test(number);
  const latex = quantity(number, unitCommands(parts));

  return (
    <Dialog name="quantity"
      title={t('Insert quantity or unit')} onClose={onClose}
      footer={(
        <>
          <Button id="dialog-quantity-cancel" onClick={onClose}>{t('Cancel')}</Button>
          <Button id="dialog-quantity-ok"
            tone="primary" disabled={!valid || !parts.length}
            onClick={() => void insertLatex(latex, ['siunitx']).then((ok) => ok && onClose())}
          >
            {t('Insert')}
          </Button>
        </>
      )}
    >
      <label className="field">
        <span>{t('Value (leave empty to insert only the unit)')}</span>
        <input data-autofocus value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      {!valid && <p className="field-error" role="alert">{t('Enter a number such as 9.81 or 1.5e-3.')}</p>}
      {parts.map((p, i) => (
        <div key={i} className="field-row">
          <label className="field">
            <span>{t('Prefix')}</span>
            <select value={p.prefix} onChange={(e) => change(i, { prefix: e.target.value })}>
              {PREFIXES.map((x) => <option key={x} value={x}>{x || 'none'}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('Unit')}</span>
            <select value={p.unit} onChange={(e) => change(i, { unit: e.target.value })}>
              {UNITS.map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('Power')}</span>
            <select value={p.power} onChange={(e) => change(i, { power: Number(e.target.value) })}>
              {[1, 2, 3, -1, -2, -3].map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
          <Button disabled={parts.length === 1} onClick={() => setParts((all) => all.filter((_, j) => j !== i))}>{t('Remove')}</Button>
        </div>
      ))}
      <div><Button onClick={() => setParts((all) => [...all, { prefix: '', unit: 'second', power: -1 }])}>{t('Add unit')}</Button></div>
      <p className="mono" data-testid="quantity-preview">{latex}</p>
    </Dialog>
  );
}
