import { platform } from '../../platform/platform';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';

async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    useUi.getState().notify(`${what} copied.`);
  } catch {
    useUi.getState().notify(`Cannot copy. ${what}: ${text}`, 'error');
  }
}

export function CopyButton({ text, label, what }: { text: string; label: string; what: string }) {
  return <Button onClick={() => void copy(text, what)}>{label}</Button>;
}

/** A GitHub address: opened in the browser where possible, otherwise shown for copying. */
export function GithubLink({ url, label }: { url: string; label: string }) {
  const open = platform().openExternal;
  return (
    <div className="github-link">
      <span className="mono github-url">{url}</span>
      <span className="row-actions">
        {open && <Button onClick={() => open(url)}>{label}</Button>}
        <CopyButton text={url} label="Copy link" what="Link" />
      </span>
    </div>
  );
}
