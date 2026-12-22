import * as monaco from 'monaco-editor/editor/editor.api.js';

export const LATEX = 'latex';
export const BIBTEX = 'bibtex';

const tokenizer: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  brackets: [
    { open: '{', close: '}', token: 'delimiter.curly' },
    { open: '[', close: ']', token: 'delimiter.square' },
  ],
  mathEnv: /(?:equation|align|gather|multline|alignat|eqnarray|flalign|displaymath|math)\*?/,
  verbEnv: /(?:verbatim|Verbatim|lstlisting|minted|alltt|comment)\*?/,
  tokenizer: {
    root: [
      [/%.*$/, 'comment'],
      [/(\\begin)(\{)(@verbEnv)(\})/, ['keyword', 'delimiter', 'type', { token: 'delimiter', next: '@verbatim' }]],
      [/(\\begin)(\{)(@mathEnv)(\})/, ['keyword', 'delimiter', 'type', { token: 'delimiter', next: '@mathEnvBody' }]],
      [/(\\(?:begin|end))(\{)([^}]*)(\})/, ['keyword', 'delimiter', 'type', 'delimiter']],
      [/(\\verb\*?)(\|[^|]*\||\+[^+]*\+|![^!]*!)/, ['keyword', 'string']],
      [/(\\(?:part|chapter|section|subsection|subsubsection|paragraph)\*?)(\{)/, ['keyword.section', 'delimiter']],
      [/(\\(?:label|ref|eqref|pageref|autoref|cref|Cref|cite[a-zA-Z]*|input|include)\*?)/, 'keyword.reference'],
      [/\$\$/, { token: 'string.math', next: '@displayMath' }],
      [/\\\[/, { token: 'string.math', next: '@bracketMath' }],
      [/\\\(/, { token: 'string.math', next: '@parenMath' }],
      [/\$/, { token: 'string.math', next: '@inlineMath' }],
      [/\\(?:[a-zA-Z@]+\*?|.)/, 'keyword'],
      [/[{}[\]]/, '@brackets'],
      [/[&~^_#]/, 'operator'],
    ],
    mathBody: [
      [/%.*$/, 'comment'],
      [/\\(?:[a-zA-Z@]+\*?|.)/, 'string.math.command'],
      [/[{}[\]]/, 'delimiter.math'],
      [/[&^_]/, 'operator'],
      [/\d+(\.\d+)?/, 'number'],
      [/[^\\${}[\]%&^_\d]+/, 'string.math'],
    ],
    inlineMath: [[/\$/, { token: 'string.math', next: '@pop' }], { include: '@mathBody' }],
    displayMath: [[/\$\$/, { token: 'string.math', next: '@pop' }], [/\$/, 'string.math'], { include: '@mathBody' }],
    bracketMath: [[/\\\]/, { token: 'string.math', next: '@pop' }], { include: '@mathBody' }],
    parenMath: [[/\\\)/, { token: 'string.math', next: '@pop' }], { include: '@mathBody' }],
    mathEnvBody: [
      [/(\\end)(\{)(@mathEnv)(\})/, ['keyword', 'delimiter', 'type', { token: 'delimiter', next: '@pop' }]],
      { include: '@mathBody' },
    ],
    verbatim: [
      [/(\\end)(\{)(@verbEnv)(\})/, ['keyword', 'delimiter', 'type', { token: 'delimiter', next: '@pop' }]],
      [/[^\\]+/, 'string'],
      [/\\/, 'string'],
    ],
  },
};

const bibTokenizer: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenizer: {
    root: [
      [/%.*$/, 'comment'],
      [/(@[a-zA-Z]+)(\s*[{(])(\s*[^,\s]+)?/, ['keyword', 'delimiter', 'type']],
      [/([a-zA-Z_-]+)(\s*=)/, ['keyword.reference', 'operator']],
      [/"[^"]*"/, 'string'],
      [/\d+/, 'number'],
      [/[{}]/, 'delimiter.curly'],
    ],
  },
};

const configuration: monaco.languages.LanguageConfiguration = {
  comments: { lineComment: '%' },
  brackets: [['{', '}'], ['[', ']'], ['(', ')']],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '$', close: '$', notIn: ['comment'] },
  ],
  surroundingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '$', close: '$' },
    { open: '`', close: "'" },
  ],
  wordPattern: /\\?[a-zA-Z@]+\*?|-?\d*\.?\d+|[^\s\\{}[\]()$&%^_#~,;:'"]+/,
};

export function registerLanguages(): void {
  monaco.languages.register({ id: LATEX, extensions: ['.tex', '.sty', '.cls'], aliases: ['LaTeX'] });
  monaco.languages.setMonarchTokensProvider(LATEX, tokenizer);
  monaco.languages.setLanguageConfiguration(LATEX, configuration);
  monaco.languages.register({ id: BIBTEX, extensions: ['.bib'], aliases: ['BibTeX'] });
  monaco.languages.setMonarchTokensProvider(BIBTEX, bibTokenizer);
  monaco.languages.setLanguageConfiguration(BIBTEX, {
    comments: { lineComment: '%' },
    brackets: [['{', '}']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '"', close: '"' }],
  });
}

export function languageOf(path: string): string {
  if (/\.(tex|sty|cls|tikz|ltx|def|clo|ldf|dtx|ins|aux|toc|bbl)$/i.test(path)) return LATEX;
  if (/\.bib$/i.test(path)) return BIBTEX;
  if (/\.(md)$/i.test(path)) return 'markdown';
  return 'plaintext';
}
