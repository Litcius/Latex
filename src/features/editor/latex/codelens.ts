/** "Edit visually" above the tables, figures and display formulas the builders support. */
import { visualObjects } from '@litcius/latex-model';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import { LATEX } from '../../../monaco/language';
import { openVisualEditor } from '../../../state/builder';
import { t, tMessage } from '../../../i18n';

const COMMAND = 'litcius.editVisually';

export function registerCodeLens(): void {
  monaco.editor.registerCommand(COMMAND, (_accessor, offset: number) => openVisualEditor(offset));
  monaco.languages.registerCodeLensProvider(LATEX, {
    provideCodeLenses(model) {
      // a very large file is not reparsed just to place lenses
      if (model.getValueLength() > 500_000) return { lenses: [], dispose: () => undefined };
      const lenses = visualObjects(model.getValue())
        .filter((o) => o.supported && o.display)
        .map((o) => {
          const { lineNumber } = model.getPositionAt(o.from);
          return {
            range: new monaco.Range(lineNumber, 1, lineNumber, 1),
            command: { id: COMMAND, title: t('Edit {kind} visually', { kind: tMessage(o.kind) }), arguments: [o.from] },
          };
        });
      return { lenses, dispose: () => undefined };
    },
  });
}
