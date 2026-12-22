import { useEffect, useState } from 'react';
import { cancelSignIn, signOut, startSignIn, useGithub, signInWithToken as submitToken } from '../../state/github';
import { Button } from '../../ui/controls';
import { CopyButton, GithubLink } from './Link';
import { t } from '../../i18n';

function useRemaining(deadline: number): string {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((deadline - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function DeviceCodeStep() {
  const signIn = useGithub((s) => s.signIn);
  const remaining = useRemaining(signIn.step === 'code' ? signIn.deadline : 0);
  if (signIn.step !== 'code') return null;
  const { code, problem } = signIn;
  return (
    <div className="stack device-code">
      <p>{t('Open the page below in your browser and enter this code.')}</p>
      <div className="device-row">
        <output className="user-code" aria-label={t('Sign-in code')}>{code.userCode}</output>
        <CopyButton text={code.userCode} label={t('Copy code')} what={t('Code')} />
      </div>
      <GithubLink url={code.verificationUri} label={t('Open GitHub')} />
      <p className="hint">{t('Waiting for you to approve. The code expires in')}{' '}<span data-testid="countdown">{remaining}</span>.</p>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <div><Button onClick={cancelSignIn}>{t('Cancel sign-in')}</Button></div>
    </div>
  );
}

function TokenForm() {
  const [token, setToken] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!token.trim() || busy) return;
    setBusy(true);
    const error = await submitToken(token.trim());
    setProblem(error ?? '');
    setBusy(false);
    if (!error) setToken('');
  };
  return (
    <details className="token-form">
      <summary>{t('Use a personal access token instead')}</summary>
      <div className="stack">
        <p className="hint">{t('Create a token with the “repo” scope on GitHub. It is kept in your system’s credential store, never in a file.')}</p>
        <div className="field-row">
          <label className="field">
            <span>{t('Personal access token')}</span>
            <input
              type="password" autoComplete="off" spellCheck={false} value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                void submit();
              }}
            />
          </label>
          <Button disabled={!token.trim() || busy} onClick={() => void submit()}>{t('Sign in with token')}</Button>
        </div>
        {problem && <p className="field-error" role="alert">{problem}</p>}
      </div>
    </details>
  );
}

/** Everything about the GitHub account: sign-in, or who is signed in. */
export function Account() {
  const auth = useGithub((s) => s.auth);
  const signIn = useGithub((s) => s.signIn);
  if (!auth) return <p className="hint">{t('Checking GitHub sign-in…')}</p>;

  if (auth.account) {
    return (
      <div className="stack">
        <div className="device-row">
          <span>{t('Signed in to GitHub as')}{' '}<strong>{auth.account.login}</strong></span>
          <Button onClick={() => void signOut()}>{t('Sign out')}</Button>
        </div>
        {!auth.account.persistent && (
          <p className="hint" role="note">{t('No credential store is available, so you will need to sign in again after restarting.')}</p>
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      {signIn.step === 'code' ? <DeviceCodeStep /> : (
        <>
          {signIn.step === 'expired' && <p className="field-error" role="alert">{t('The code expired before it was approved.')}</p>}
          {signIn.step === 'denied' && <p className="field-error" role="alert">{t('Sign-in was denied on GitHub.')}</p>}
          {signIn.step === 'failed' && <p className="field-error" role="alert">{t('Sign-in could not start: {error}', { error: signIn.message })}</p>}
          {auth.deviceFlowAvailable && (
            <div>
              <Button disabled={signIn.step === 'starting'} onClick={() => void startSignIn()}>
                {signIn.step === 'idle' || signIn.step === 'starting' ? t('Sign in with GitHub') : t('Try again')}
              </Button>
            </div>
          )}
        </>
      )}
      <TokenForm />
    </div>
  );
}
