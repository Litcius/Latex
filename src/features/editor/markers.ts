import * as monaco from 'monaco-editor/editor/editor.api.js';
import { modelOf } from '../../monaco/setup';
import type { Diagnostic } from '../../platform/types';
import { getBuffer, useDocuments } from '../../state/documents';

const severity = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  info: monaco.MarkerSeverity.Info,
};

export function applyMarkers(diagnostics: Diagnostic[]): void {
  for (const doc of useDocuments.getState().docs) {
    const buffer = getBuffer(doc.id);
    const model = buffer && modelOf(buffer);
    if (!model) continue;
    monaco.editor.setModelMarkers(model, 'build', diagnostics
      .filter((d) => d.file === doc.path && d.line !== null)
      .map((d) => {
        const line = Math.min(Math.max(1, d.line!), model.getLineCount());
        return {
          severity: severity[d.severity],
          message: d.hint ? `${d.message}\n${d.hint}` : d.message,
          source: d.source,
          startLineNumber: line,
          endLineNumber: line,
          startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1,
          endColumn: model.getLineMaxColumn(line),
        };
      }));
  }
}
