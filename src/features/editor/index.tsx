import { lazy, Suspense } from 'react';
import { useDocuments } from '../../state/documents';
import { useUi } from '../../state/ui';
import { IconButton } from '../../ui/controls';
import { AssetViewer } from './AssetViewer';
import { EditorTabs } from './EditorTabs';
import { MonacoHost } from './MonacoHost';

export { RecoveryDialogs } from './RecoveryDialogs';

const VisualEditor = lazy(() => import('../visual'));

export function EditorArea() {
  const doc = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const hasText = useDocuments((s) => s.docs.some((d) => d.kind === 'text'));
  const { mode, editor, setLayout } = useUi();
  const visual = mode !== 'source' && editor === 'visual' && doc?.kind === 'text';
  return (
    <section className="editor-area" aria-label="Editor">
      <EditorTabs />
      {mode === 'split' && doc?.kind === 'text' && (
        <div className="editor-kind">
          <IconButton
            icon={visual ? 'source' : 'outline'} label={visual ? 'Edit the source beside the PDF' : 'Edit visually beside the PDF'}
            onClick={() => setLayout({ editor: visual ? 'source' : 'visual' })}
          />
        </div>
      )}
      {doc?.error && <p className="banner banner-error" role="alert">{doc.error} Your changes are kept in the editor.</p>}
      {doc?.deleted && (
        <p className="banner">This file was deleted outside the editor. Save it to create it again.</p>
      )}
      <div className="editor-content">
        {hasText && (
          <div className="editor-layer" hidden={doc?.kind !== 'text' || visual}><MonacoHost /></div>
        )}
        {visual && doc && (
          <Suspense fallback={<p className="empty" role="status">Loading the visual editor…</p>}>
            <VisualEditor key={doc.id} doc={doc} />
          </Suspense>
        )}
        {doc && (doc.kind === 'image' || doc.kind === 'pdf') && <AssetViewer key={doc.id} doc={doc} />}
        {doc?.kind === 'binary' && (
          <p className="empty">{doc.path} is a binary file. It is kept in the project but cannot be displayed.</p>
        )}
        {!doc && <p className="empty">Select a file in the sidebar, or press Ctrl+P to open one by name.</p>}
      </div>
    </section>
  );
}
