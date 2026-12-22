import { msg, type MessageKey } from '../../i18n';
/** What can be inserted between blocks. */
export type InsertKind =
  | 'paragraph' | 'section' | 'subsection' | 'itemize' | 'enumerate' | 'equation' | 'table' | 'figure' | 'code' | 'quote';

export const INSERTABLE: { id: InsertKind; label: MessageKey; source?: string; builder?: 'equation' | 'table' | 'figure' }[] = [
  { id: 'paragraph', label: msg('Paragraph') },
  { id: 'section', label: msg('Heading'), source: '\\section{Heading}' },
  { id: 'subsection', label: msg('Subheading'), source: '\\subsection{Heading}' },
  { id: 'itemize', label: msg('Bulleted list'), source: '\\begin{itemize}\n  \\item \n\\end{itemize}' },
  { id: 'enumerate', label: msg('Numbered list'), source: '\\begin{enumerate}\n  \\item \n\\end{enumerate}' },
  { id: 'equation', label: msg('Equation'), builder: 'equation' },
  { id: 'table', label: msg('Table'), builder: 'table' },
  { id: 'figure', label: msg('Figure'), builder: 'figure' },
  { id: 'code', label: msg('Code'), source: '\\begin{verbatim}\ncode\n\\end{verbatim}' },
  { id: 'quote', label: msg('Quote'), source: '\\begin{quote}\n  Quoted text.\n\\end{quote}' },
];
