import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BackendError, isTrustRefusal } from '../../src/platform/backend';
import { useResearch } from '../../src/state/research';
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
      answer = offerTrust(new BackendError('notTrusted', 'no', { reason: 'unconfined' }));
    });
    expect(screen.getByRole('dialog').textContent).toContain('can read other files on this computer');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    act(() => cancel.click());
    expect(await answer).toBe(false);
  });

  it('says that biber can run programs, and names the files that came from elsewhere', async () => {
    useResearch.setState({ status: { workspace: null, artifacts: [], publicationPending: false, problems: [], links: [{ path: 'linked/table.tex', artifactId: 't', state: 'current' }] } });
    render(<QuestionHost />);
    let answer: Promise<boolean> | undefined;
    act(() => {
      answer = offerTrust(new BackendError('notTrusted', 'no', { reason: 'biber', changed: ['refs.bib', 'linked/table.tex'] }));
    });
    const text = screen.getByRole('dialog').textContent!;
    expect(text).toContain('can run any program on this computer, not only read files');
    expect(text).toContain('did not come from Litcius TeX');
    expect(text).toContain('refs.bib');
    expect(text).toContain('your own research workspace');
    act(() => screen.getByRole('button', { name: 'Cancel' }).click());
    expect(await answer).toBe(false);
  });
});
