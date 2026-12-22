/**
 * The visual formula field. MathLive rewrites LaTeX, so it only writes back after the user
 * types in it, and is read only when it cannot hold the formula faithfully.
 */
import { mathEquivalent } from '@litcius/latex-model';
import { MathfieldElement, validateLatex } from 'mathlive';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { isRenderableMath } from '../../lib/mathMarkup';
import { t } from '../../i18n';

// Fonts come from the bundled stylesheet; no sounds, nothing fetched elsewhere.
MathfieldElement.fontsDirectory = null;
MathfieldElement.soundsDirectory = null;

/** Lines with `&` or `\\` need an environment around them inside the field. */
export type Wrap = '' | 'aligned' | 'gathered';

const unwrap = (value: string, wrap: Wrap): string =>
  (wrap ? value.replace(new RegExp(`^\\s*\\\\begin\\{${wrap}\\}([\\s\\S]*)\\\\end\\{${wrap}\\}\\s*$`), '$1') : value).trim();

export interface MathHandle { insert: (latex: string) => boolean }

export function MathInput({ latex, wrap, onChange, onFocus, handle, label }: {
  latex: string;
  wrap: Wrap;
  onChange: (latex: string) => void;
  onFocus: () => void;
  handle: Ref<MathHandle>;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const shown = useRef<string | null>(null);
  const callbacks = useRef({ onChange, onFocus, wrap });
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    callbacks.current = { onChange, onFocus, wrap };
  });

  useEffect(() => {
    const mf = new MathfieldElement();
    mf.mathVirtualKeyboardPolicy = 'manual';
    host.current!.append(mf);
    mf.menuItems = [];
    mf.addEventListener('input', () => {
      if (mf.readOnly) return;
      const next = unwrap(mf.getValue('latex'), callbacks.current.wrap);
      shown.current = `${callbacks.current.wrap}|${next}`;
      callbacks.current.onChange(next);
    });
    mf.addEventListener('focusin', () => callbacks.current.onFocus());
    field.current = mf;
    return () => {
      mf.remove();
      field.current = null;
      shown.current = null;
    };
  }, []);

  useEffect(() => {
    const mf = field.current;
    const key = `${wrap}|${latex}`;
    if (!mf || shown.current === key) return;
    shown.current = key;
    const wrapped = wrap && latex ? `\\begin{${wrap}}${latex}\\end{${wrap}}` : latex;
    const safe = isRenderableMath(wrapped) && !/%/.test(latex.replace(/\\%/g, ''));
    mf.setValue(safe ? wrapped : '', { silenceNotifications: true });
    const faithful = safe && (!wrapped || (validateLatex(wrapped).length === 0
      && mathEquivalent(latex, unwrap(mf.getValue('latex'), wrap))));
    mf.readOnly = !faithful;
    setBlocked(!faithful);
  }, [latex, wrap]);

  useEffect(() => {
    field.current?.setAttribute('aria-label', label);
  }, [label]);

  useImperativeHandle(handle, () => ({
    insert(template) {
      const mf = field.current;
      if (!mf || mf.readOnly) return false;
      mf.focus();
      mf.insert(template, { selectionMode: 'placeholder', format: 'latex' });
      mf.dispatchEvent(new Event('input'));
      return true;
    },
  }), []);

  return (
    <div className="math-input">
      <div ref={host} className={blocked ? 'math-host is-blocked' : 'math-host'} />
      {blocked && (
        <p className="builder-note" role="status">
          {t('The visual field cannot represent this formula without changing it. Edit the LaTeX field; your text is kept as written.')}
        </p>
      )}
    </div>
  );
}
