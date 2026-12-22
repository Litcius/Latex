/** What can be inserted between blocks. */
export type InsertKind =
  | 'paragraph' | 'section' | 'subsection' | 'itemize' | 'enumerate' | 'equation' | 'table' | 'figure' | 'code' | 'quote';

export const INSERTABLE: { id: InsertKind; label: string; source?: string; builder?: 'equation' | 'table' | 'figure' }[] = [
  { id: 'paragraph', label: 'Paragraph' },
  { id: 'section', label: 'Heading', source: '\\section{Heading}' },
  { id: 'subsection', label: 'Subheading', source: '\\subsection{Heading}' },
  { id: 'itemize', label: 'Bulleted list', source: '\\begin{itemize}\n  \\item \n\\end{itemize}' },
  { id: 'enumerate', label: 'Numbered list', source: '\\begin{enumerate}\n  \\item \n\\end{enumerate}' },
  { id: 'equation', label: 'Equation', builder: 'equation' },
  { id: 'table', label: 'Table', builder: 'table' },
  { id: 'figure', label: 'Figure', builder: 'figure' },
  { id: 'code', label: 'Code', source: '\\begin{verbatim}\ncode\n\\end{verbatim}' },
  { id: 'quote', label: 'Quote', source: '\\begin{quote}\n  Quoted text.\n\\end{quote}' },
];
