import { useEffect, useState } from 'react';
import { base64ToBytes } from '../../lib/base64';
import { extension } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { Doc } from '../../state/documents';
import { projectId } from '../../state/project';
import { PdfView } from '../pdf';
import { t } from '../../i18n';

type Asset = { url: string } | { pdf: Uint8Array<ArrayBuffer> } | { error: string } | null;

export function AssetViewer({ doc }: { doc: Doc }) {
  const [asset, setAsset] = useState<Asset>(null);

  useEffect(() => {
    let cancelled = false;
    void backend().call('fsReadBinary', { projectId: projectId(), path: doc.path }).then(
      ({ base64 }) => {
        if (cancelled) return;
        const ext = extension(doc.path);
        const type = ext === 'jpg' ? 'jpeg' : ext;
        setAsset(doc.kind === 'pdf' ? { pdf: base64ToBytes(base64) } : { url: `data:image/${type};base64,${base64}` });
      },
      (e: unknown) => !cancelled && setAsset({ error: errorMessage(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [doc.path, doc.kind, doc.tick]);

  if (!asset) return <p className="empty">{t('Loading…')}</p>;
  if ('error' in asset) return <p className="empty" role="alert">{asset.error}</p>;
  if ('pdf' in asset) return <PdfView data={asset.pdf} />;
  return <div className="image-viewer"><img src={asset.url} alt={doc.path} /></div>;
}
