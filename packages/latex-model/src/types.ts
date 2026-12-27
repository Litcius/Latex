/** All offsets are UTF-16 code unit offsets into the source string. */
export interface TextEdit { from: number; to: number; insert: string }
export interface Range { from: number; to: number }

/* ---------- syntax tree ---------- */
export type NodeType =
  | 'root' | 'text' | 'whitespace' | 'parbreak' | 'comment' | 'command' | 'group'
  | 'optional' | 'environment' | 'math' | 'verbatim' | 'raw' | 'error';

export interface SyntaxNode {
  type: NodeType;
  from: number;
  to: number;
  /** command name without backslash, environment name */
  name?: string;
  star?: boolean;
  /** argument nodes (also present in children) */
  args?: SyntaxNode[];
  children?: SyntaxNode[];
  /** inner range of groups, optional args, environments and math */
  contentFrom?: number;
  contentTo?: number;
  /** false for unterminated environments and math */
  closed?: boolean;
  /** math delimiter: '$' | '$$' | '\\(' | '\\[' */
  delim?: string;
}
export interface SyntaxTree { source: string; root: SyntaxNode }

/* ---------- outline / index ---------- */
export type SectionKind =
  | 'part' | 'chapter' | 'section' | 'subsection' | 'subsubsection' | 'paragraph' | 'subparagraph' | 'appendix';
export interface OutlineItem {
  kind: SectionKind; title: string; level: number; from: number; to: number; starred: boolean; label: string | null;
}
export type LabelKind = 'section' | 'equation' | 'figure' | 'table' | 'other';
export interface LabelInfo extends Range { name: string; kind: LabelKind }
export interface RefInfo extends Range { name: string; command: string }
export interface CitationInfo extends Range { key: string; command: string }
export interface IncludeInfo extends Range { path: string; command: 'input' | 'include' | 'subfile' }
export interface GraphicInfo extends Range { path: string }
export interface BibliographyInfo extends Range { path: string; command: string }
export interface PackageInfo extends Range { name: string; options: string | null }
export interface DefinitionInfo extends Range { name: string; args: number }
export interface EnvironmentInfo extends Range { name: string; closed: boolean }
export interface FileIndex {
  path: string;
  labels: LabelInfo[];
  refs: RefInfo[];
  citations: CitationInfo[];
  includes: IncludeInfo[];
  graphics: GraphicInfo[];
  bibliographies: BibliographyInfo[];
  packages: PackageInfo[];
  newcommands: DefinitionInfo[];
  newenvironments: DefinitionInfo[];
  environments: EnvironmentInfo[];
}

/* ---------- blocks ---------- */
export type BlockKind =
  | 'preamble' | 'section' | 'paragraph' | 'list' | 'equation' | 'table' | 'figure' | 'code' | 'comment'
  | 'environment' | 'raw';
export interface BlockMeta {
  env?: string; level?: number; title?: string; starred?: boolean; label?: string | null;
  /** a paragraph that is only this command, which no text is to be joined to */
  command?: string;
}
export interface Block {
  id: string;
  kind: BlockKind;
  /** blocks cover the source exactly: blocks[i].to === blocks[i+1].from */
  from: number;
  to: number;
  /** the construct itself, without leading comment lines and trailing blank space */
  contentFrom: number;
  contentTo: number;
  meta: BlockMeta;
  editable: boolean;
  reason?: string;
}

/* ---------- tables ---------- */
export type TableEnv = 'tabular' | 'tabular*' | 'tabularx' | 'longtable';
export type ColumnType = 'l' | 'c' | 'r' | 'p' | 'm' | 'b' | 'X' | 'S';
export type Align = 'l' | 'c' | 'r';
export interface ColumnSpec {
  type: ColumnType;
  /** width of p/m/b columns */
  width?: string;
  /** options of an S column, without brackets */
  options?: string;
  /** verbatim >{..}, @{..} and !{..} preceding the column letter */
  before: string;
  /** verbatim <{..} (and, for the last column, trailing @{..}) */
  after: string;
}
export type RuleKind =
  | 'hline' | 'toprule' | 'midrule' | 'bottomrule' | 'cline' | 'cmidrule' | 'addlinespace'
  | 'endhead' | 'endfirsthead' | 'endfoot' | 'endlastfoot';
export interface TableRule {
  kind: RuleKind;
  /** 1-based inclusive column range of cline/cmidrule */
  start?: number;
  end?: number;
  /** cmidrule trim without parentheses, e.g. 'lr' */
  trim?: string;
  /** optional [width] of booktabs rules and addlinespace */
  width?: string;
}
export interface CellColor { color: string; model?: string }
export interface TableCell {
  content: string;
  colspan: number;
  rowspan: number;
  /** true for the placeholder cells below a multirow */
  covered: boolean;
  /** full column spec of \multicolumn, e.g. 'c' or '|c|'; null when not a multicolumn */
  multiSpec: string | null;
  multirowWidth: string;
  multirowPos: string | null;
  background: CellColor | null;
  bold: boolean;
  italic: boolean;
  /** content uses \\ line breaks inside this wrapper */
  multiline: 'makecell' | 'shortstack' | null;
  multilineAlign: string | null;
  /** source range of the trimmed cell, when parsed */
  src?: Range;
  /** cell absent from a short row; not rendered while it stays empty */
  implicit?: boolean;
}
export interface TableRow {
  cells: TableCell[];
  rulesAbove: TableRule[];
  /** comment lines before the row, verbatim without surrounding blank space */
  leading: string;
  /** comment on the same line after the row terminator */
  trailing: string;
  /** value of \\[..] */
  spacing: string | null;
  newline: '\\\\' | '\\\\*' | '\\tabularnewline';
  /** false for a last row without \\ */
  terminated: boolean;
  color: CellColor | null;
}
export interface TableFloat {
  env: 'table' | 'table*';
  placement: string | null;
  centering: boolean;
  caption: string | null;
  shortCaption: string | null;
  label: string | null;
  captionPosition: 'top' | 'bottom';
}
export interface TableModel {
  env: TableEnv;
  /** width argument of tabular* and tabularx */
  width: string | null;
  /** optional [t]/[b] argument */
  position: string | null;
  columns: ColumnSpec[];
  /** number of vertical rules before column i; length columns.length + 1 */
  vlines: number[];
  rows: TableRow[];
  /** rules after the last row */
  bottomRules: TableRule[];
  /** comments after the last row, verbatim */
  bottomText: string;
  float: TableFloat | null;
  /** parse bookkeeping used by replaceTable; never set it by hand */
  source?: TableSource;
}
export interface TableSource {
  env: Range;
  text: string;
  spec: Range;
  specText: string;
  float: (Range & {
    text: string;
    begin: Range;
    end: Range;
    placement: Range | null;
    caption: Range | null;
    label: Range | null;
    centering: Range | null;
  }) | null;
  parsed: string;
}
export type ParseResult<T> = { ok: true; model: T } | { ok: false; reason: string };
export interface RenderOptions { indent?: string; eol?: string }

/* ---------- equations ---------- */
export type EquationEnv =
  | '' | 'equation' | 'align' | 'gather' | 'multline' | 'alignat' | 'eqnarray' | 'flalign' | 'displaymath' | 'math';
export interface EquationRow {
  latex: string;
  label: string | null;
  numbered: boolean;
  /** source range of the row, when parsed */
  src?: Range;
}
export interface EquationModel {
  /** '' for $, $$, \( and \[ */
  env: EquationEnv;
  starred: boolean;
  delimiters: '$' | '$$' | '\\(' | '\\[' | 'env';
  body: string;
  label: string | null;
  /** lines of align/gather/... split at top level \\ */
  rows: EquationRow[];
  /** mandatory argument of alignat */
  extra: string;
  source?: { from: number; to: number; text: string; body: Range; label: Range | null; parsed: string };
}

/* ---------- figures ---------- */
export type WidthUnit = 'textwidth' | 'linewidth' | 'columnwidth';
export interface GraphicsOptions {
  /** width as a factor of a layout length, or any other TeX length */
  width: { factor: number; of: WidthUnit } | { length: string } | null;
  height: string | null;
  scale: string | null;
  angle: string | null;
  /** 'left bottom right top' */
  trim: string | null;
  clip: boolean;
  keepaspectratio: boolean;
  /** unknown options, verbatim */
  other: string[];
}
export interface FigureItem {
  kind: 'image' | 'subfigure' | 'subfloat';
  path: string;
  options: GraphicsOptions;
  /** width of a subfigure environment */
  width: string | null;
  caption: string | null;
  label: string | null;
  /** start a new row after this item */
  breakAfter: boolean;
  src?: Range;
}
export interface FigureModel {
  env: 'figure' | 'figure*';
  placement: string | null;
  centering: boolean;
  items: FigureItem[];
  caption: string | null;
  shortCaption: string | null;
  label: string | null;
  captionPosition: 'top' | 'bottom';
  /** \raggedleft instead of \centering */
  raggedLeft?: boolean;
  /** what separates neighbouring items in a row; `\\hfill` when absent */
  gap?: string;
  /** optional length of the row break between rows of items, as in `\\\\[6pt]` */
  rowGap?: string | null;
  source?: {
    from: number; to: number; text: string; begin: Range; placement: Range | null; end: Range;
    centering: Range | null; caption: Range | null; label: Range | null; parsed: string;
  };
}

/* ---------- checks, bib, stats ---------- */
export type IssueCode =
  | 'duplicate-label' | 'undefined-ref' | 'missing-citation' | 'missing-image' | 'missing-include'
  | 'unused-label' | 'unused-bib-entry' | 'unclosed-environment' | 'mismatched-environment'
  | 'unbalanced-brace' | 'unclosed-math' | 'duplicate-bib-key';
export interface Issue {
  severity: 'error' | 'warning' | 'info'; code: IssueCode; message: string; path: string; from: number; to: number;
}
export interface BibField extends Range { name: string; value: string; raw: string }
export interface BibEntry extends Range { type: string; key: string; fields: Record<string, string>; fieldList: BibField[] }
export interface BibFile {
  entries: BibEntry[];
  strings: Record<string, string>;
  comments: Range[];
  errors: (Range & { message: string })[];
  duplicateKeys: string[];
}
export interface DocumentStats {
  words: number; characters: number; equations: number; figures: number; tables: number; citations: number;
}
