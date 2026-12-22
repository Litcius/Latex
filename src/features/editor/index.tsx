import { useDocuments } from '../../state/documents';
import { AssetViewer } from './AssetViewer';
import { EditorTabs } from './EditorTabs';
import { MonacoHost } from './MonacoHost';

export { RecoveryDialogs } from './RecoveryDialogs';

export function EditorArea() {
  const doc = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const hasText = useDocuments((s) => s.docs.some((d) => d.kind === 'text'));
  return (
    <section className="editor-area" aria-label="Editor">
      <EditorTabs />
      {doc?.error && <p className="banner banner-error" role="alert">{doc.error} Your changes are kept in the editor.</p>}
      {doc?.deleted && (
        <p className="banner">This file was deleted outside the editor. Save it to create it again.</p>
      )}
      <div className="editor-content">
        {hasText && (
          <div className="editor-layer" hidden={doc?.kind !== 'text'}><MonacoHost /></div>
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
