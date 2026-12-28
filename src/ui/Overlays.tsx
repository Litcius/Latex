import { useState } from 'react';
import { type Question, useUi } from '../state/ui';
import { Button, IconButton } from './controls';
import { Dialog } from './Dialog';
import { t } from '../i18n';

function QuestionDialog({ question }: { question: Question }) {
  const [value, setValue] = useState(question.input?.value ?? '');
  const error = question.input?.validate?.(value) ?? null;
  const primary = question.choices.find((c) => c.tone) ?? question.choices[question.choices.length - 1];
  const answer = (choice: string) => question.resolve({ choice, value });
  return (
    <Dialog name="question"
      title={question.title} size="small" onClose={() => question.resolve(null)}
      footer={question.choices.map((c) => (
        <Button
          key={c.id} id={`question-${c.id}`} tone={c.tone} disabled={c.tone === 'primary' && error !== null}
          onClick={() => answer(c.id)}
        >
          {c.label}
        </Button>
      ))}
    >
      {question.message && <p className="question-message">{question.message}</p>}
      {question.input && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!error && primary) answer(primary.id);
          }}
        >
          <label className="field">
            <span>{question.input.label}</span>
            <input id="question-input" data-autofocus value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} />
          </label>
          {error && value !== '' && <p className="field-error" role="alert">{error}</p>}
        </form>
      )}
    </Dialog>
  );
}

export function QuestionHost() {
  const question = useUi((s) => s.questions[0]);
  return question ? <QuestionDialog key={question.title + question.message} question={question} /> : null;
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismiss);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.tone}`}>
          <span>{toast.text}</span>
          <IconButton icon="close" label={t('Dismiss message')} onClick={() => dismiss(toast.id)} />
        </div>
      ))}
    </div>
  );
}
