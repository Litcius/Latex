import * as monaco from 'monaco-editor/editor/editor.api.js';
import { extension } from '../../../lib/paths';
import { useProject } from '../../../state/project';
import { filePaths, projectIndex } from '../../../state/sources';
import { completionContext } from './context';
import { commands, environmentBodies, environments, packages } from './data';
import { BIBTEX, LATEX } from '../../../monaco/language';
import { t, tMessage } from '../../../i18n';

const Kind = monaco.languages.CompletionItemKind;
const snippetRule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

interface Entry { label: string; insert?: string; kind: monaco.languages.CompletionItemKind; detail?: string; doc?: string; snippet?: boolean }

async function entries(
  context: NonNullable<ReturnType<typeof completionContext>>, model: monaco.editor.ITextModel, position: monaco.Position,
): Promise<Entry[]> {
  const after = model.getLineContent(position.lineNumber).slice(position.column - 1);
  switch (context.kind) {
    case 'command': {
      const { files } = await projectIndex();
      const known = new Set(commands.map((c) => c.name));
      return [
        ...commands.map((c): Entry => ({
          label: `\\${c.name}`, insert: `\\${c.snippet}`, kind: Kind.Function, doc: c.doc, snippet: true,
        })),
        ...files.flatMap((f) => f.newcommands)
          .filter((d) => !known.has(d.name.replace(/^\\/, '')))
          .map((d): Entry => ({ label: `\\${d.name.replace(/^\\/, '')}`, kind: Kind.Function, detail: t('defined in project') })),
      ];
    }
    case 'environment': {
      const { files } = await projectIndex();
      const names = new Set([...environments, ...files.flatMap((f) => f.newenvironments.map((e) => e.name))]);
      return [...names].map((name): Entry => {
        // Text after the (auto-closed) brace means an existing environment is being renamed.
        if (context.closing || after.replace(/^\}/, '').trim() !== '') return { label: name, kind: Kind.Module };
        const body = environmentBodies[name] ?? '\t$0';
        const head = body.startsWith('{') ? body.slice(0, body.indexOf('\n')) : '';
        const rest = body.slice(head.length).replace(/^\n/, '');
        return { label: name, insert: `${name}}${head}\n${rest}\n\\\\end{${name}}`, kind: Kind.Module, snippet: true };
      });
    }
    case 'label': {
      const { files } = await projectIndex();
      return files.flatMap((f) => f.labels.map((l): Entry => ({
        label: l.name, kind: Kind.Reference, detail: `${l.kind} · ${f.path}`,
      })));
    }
    case 'citation': {
      const { bibliography } = await projectIndex();
      return bibliography.flatMap(({ path, bib }) => bib.entries.map((e): Entry => ({
        label: e.key,
        kind: Kind.Value,
        detail: [e.fields.author, e.fields.year].filter(Boolean).join(', ') || path,
        doc: e.fields.title,
      })));
    }
    case 'file': {
      const wanted = context.files === 'tex' ? ['tex'] : context.files === 'bib' ? ['bib']
        : ['png', 'jpg', 'jpeg', 'pdf', 'eps'];
      return filePaths(useProject.getState().tree)
        .filter((p) => wanted.includes(extension(p)))
        .map((p): Entry => ({
          label: context.files === 'graphics' ? p : p.replace(/\.(tex|bib)$/, ''),
          insert: context.files === 'bib' && model.getLineContent(position.lineNumber).includes('addbibresource')
            ? p : undefined,
          kind: Kind.File,
        }));
    }
    case 'package':
      return packages.map((p): Entry => ({ label: p, kind: Kind.Module }));
  }
}

const provider: monaco.languages.CompletionItemProvider = {
  triggerCharacters: ['\\', '{', ',', '/'],
  async provideCompletionItems(model, position) {
    const before = model.getValueInRange(new monaco.Range(position.lineNumber, 1, position.lineNumber, position.column));
    const context = completionContext(before);
    if (!context) return { suggestions: [] };
    const typed = context.kind === 'command' ? context.prefix.length + 1 : context.prefix.length;
    let endColumn = position.column;
    // An auto-closed brace after an environment name is replaced by the snippet.
    if (context.kind === 'environment' && !context.closing
      && model.getLineContent(position.lineNumber)[position.column - 1] === '}') endColumn++;
    const range = new monaco.Range(position.lineNumber, position.column - typed, position.lineNumber, endColumn);
    const list = await entries(context, model, position);
    return {
      suggestions: list.map((e) => ({
        label: e.label,
        kind: e.kind,
        detail: e.detail,
        documentation: e.doc && tMessage(e.doc),
        insertText: context.kind === 'environment' && !context.closing && endColumn > position.column && !e.snippet
          ? `${e.label}}` : (e.insert ?? e.label),
        insertTextRules: e.snippet ? snippetRule : undefined,
        range,
      })),
    };
  },
};

const snippets: monaco.languages.CompletionItemProvider = {
  provideCompletionItems(model, position) {
    const word = model.getWordUntilPosition(position);
    const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
    if (before.endsWith('\\') || completionContext(before) !== null || word.word.length < 2) return { suggestions: [] };
    const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
    const make = (label: string, insertText: string, detail: string) => ({
      label, insertText, detail, range, kind: Kind.Snippet, insertTextRules: snippetRule,
    });
    return {
      suggestions: [
        make('fig', '\\\\begin{figure}[htbp]\n\t\\\\centering\n\t\\\\includegraphics[width=\\\\linewidth]{$1}\n\t\\\\caption{$2}\n\t\\\\label{fig:$3}\n\\\\end{figure}', t('Figure')),
        make('tab', '\\\\begin{table}[htbp]\n\t\\\\centering\n\t\\\\caption{$1}\n\t\\\\label{tab:$2}\n\t\\\\begin{tabular}{${3:lcr}}\n\t\t\\\\toprule\n\t\t$0\n\t\t\\\\bottomrule\n\t\\\\end{tabular}\n\\\\end{table}', t('Table (booktabs)')),
        make('eq', '\\\\begin{equation}\n\t$1\n\t\\\\label{eq:$2}\n\\\\end{equation}', t('Numbered equation')),
        make('item', '\\\\begin{itemize}\n\t\\\\item $0\n\\\\end{itemize}', t('Bulleted list')),
        make('enum', '\\\\begin{enumerate}\n\t\\\\item $0\n\\\\end{enumerate}', t('Numbered list')),
      ],
    };
  },
};

export function registerCompletion(): void {
  monaco.languages.registerCompletionItemProvider(LATEX, provider);
  monaco.languages.registerCompletionItemProvider(LATEX, snippets);
  monaco.languages.setLanguageConfiguration(BIBTEX, { wordPattern: /[^\s{},=]+/ });
}
