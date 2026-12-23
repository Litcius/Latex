/** Shows linked passages in the source editor as a bar beside their lines. */
import * as monaco from 'monaco-editor/editor/editor.api.js';
import { t } from '../../i18n';
import { claimRanges } from '../../lib/claimMarkers';
import './claims.css';

export function attachClaimDecorations(editor: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable {
  const shown = editor.createDecorationsCollection();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const draw = () => {
    const model = editor.getModel();
    if (!model) return shown.clear();
    shown.set(claimRanges(model.getValue()).map((range) => ({
      range: monaco.Range.fromPositions(model.getPositionAt(range.from), model.getPositionAt(range.to)),
      options: { linesDecorationsClassName: 'claim-gutter', linesDecorationsTooltip: t('Linked to evidence') },
    })));
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(draw, 200);
  };
  const offs = [editor.onDidChangeModel(draw), editor.onDidChangeModelContent(later)];
  draw();
  return {
    dispose: () => {
      clearTimeout(timer);
      offs.forEach((o) => o.dispose());
      shown.clear();
    },
  };
}
