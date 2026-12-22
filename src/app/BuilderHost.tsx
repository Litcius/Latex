import { lazy, Suspense } from 'react';
import { useBuilder } from '../state/builder';
import { t } from '../i18n';

const TableBuilder = lazy(() => import('../features/table'));
const EquationBuilder = lazy(() => import('../features/equation'));
const FigureBuilder = lazy(() => import('../features/figure'));
const PlotBuilder = lazy(() => import('../features/plot'));
const DiagramBuilder = lazy(() => import('../features/diagram'));
const builders = { table: TableBuilder, equation: EquationBuilder, figure: FigureBuilder, plot: PlotBuilder, diagram: DiagramBuilder };

export function BuilderHost() {
  const request = useBuilder((s) => s.request);
  if (!request) return null;
  const Builder = builders[request.kind];
  return (
    <Suspense fallback={<div className="backdrop" role="status"><p className="empty">{t('Loading builder…')}</p></div>}>
      <Builder key={request.nonce} request={request} />
    </Suspense>
  );
}
