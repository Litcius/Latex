import { lazy, Suspense } from 'react';
import { useDocuments } from '../../state/documents';
import { isZip, unpackZip } from '../explorer/actions';
import { useUi } from '../../state/ui';
import { IconButton } from '../../ui/controls';
import { AssetViewer } from './AssetViewer';
import { EditorTabs } from './EditorTabs';
import { MonacoHost } from './MonacoHost';
import { t } from '../../i18n';

export { RecoveryDialogs } from './RecoveryDialogs';

const VisualEditor = lazy(() => import('../visual'));

export function EditorArea() {
  const doc = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const hasText = useDocuments((s) => s.docs.some((d) => d.kind === 'text'));
  const { mode, editor, setLayout } = useUi();
  const visual = mode !== 'source' && editor === 'visual' && doc?.kind === 'text';
  return (
    <section className="editor-area" aria-label={t('Editor')}>
      <EditorTabs end={mode === 'split' && doc?.kind === 'text' && (
        <IconButton
          icon={visual ? 'source' : 'outline'} label={visual ? t('Edit the source beside the PDF') : t('Edit visually beside the PDF')}
          onClick={() => setLayout({ editor: visual ? 'source' : 'visual' })}
        />
      )} />
      {doc?.error && <p className="banner banner-error" role="alert">{doc.error} {t('Your changes are kept in the editor.')}</p>}
      {doc?.deleted && (
        <p className="banner">{t('This file was deleted outside the editor. Save it to create it again.')}</p>
      )}
      <div className="editor-content">
        {hasText && (
          <div className="editor-layer" hidden={doc?.kind !== 'text' || visual}><MonacoHost /></div>
        )}
        {visual && doc && (
          <Suspense fallback={<p className="empty" role="status">{t('Loading the visual editor…')}</p>}>
            <VisualEditor key={doc.id} doc={doc} />
          </Suspense>
        )}
        {doc && (doc.kind === 'image' || doc.kind === 'pdf') && <AssetViewer key={doc.id} doc={doc} />}
        {doc?.kind === 'binary' && isZip(doc.path) && (
          <div className="empty">
            <p>{t('{path} is a ZIP archive. Unpack it to use its files; the ZIP stays.', { path: doc.path })}</p>
            <button type="button" className="btn btn-primary" onClick={() => void unpackZip(doc.path)}>{t('Unpack here')}</button>
          </div>
        )}
        {doc?.kind === 'binary' && !isZip(doc.path) && (
          <p className="empty">{t('{path} is a binary file. It is kept in the project but cannot be displayed.', { path: doc.path })}</p>
        )}
        {!doc && <p className="empty">{t('Select a file in the sidebar, or press Ctrl+P to open one by name.')}</p>}
      </div>
    </section>
  );
}
