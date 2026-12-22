import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BackendError, isTrustRefusal } from '../../src/platform/backend';
import { offerTrust } from '../../src/state/trust';
import { QuestionHost } from '../../src/ui/Overlays';

afterEach(cleanup);

describe('trust refusal', () => {
  it('is any notTrusted with a reason, known or not', () => {
    for (const reason of ['miktex', 'unconfined', 'somethingNew']) {
      expect(isTrustRefusal(new BackendError('notTrusted', 'no', { reason }))).toBe(true);
    }
    expect(isTrustRefusal(new BackendError('notTrusted', 'LuaLaTeX requires trust'))).toBe(false);
    expect(isTrustRefusal(new BackendError('io', 'no', { reason: 'miktex' }))).toBe(false);
  });

  it('states the risk and focuses Cancel, not trusting', async () => {
    render(<QuestionHost />);
    let answer: Promise<boolean> | undefined;
    act(() => {
      answer = offerTrust();
    });
    expect(screen.getByRole('dialog').textContent).toContain('can read other files on this computer');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    act(() => cancel.click());
    expect(await answer).toBe(false);
  });
});
