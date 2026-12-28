/** The content of one block, by kind. */
import { isMarkerOnly } from '../../lib/claimMarkers';
import {
  addItem, bibliographyView, type Block, childBlocks, displayEquation, type DisplayEquation, environmentView, headingView, indentItem,
  joinParagraphs, type ListView, listView, outdentItem, parseEquation, parseFigure, parseInline, parseTable, removeItem, splitParagraph,
  splitLongtable,
} from '@litcius/latex-model';
import { convertLatexToAsciiMath } from 'mathlive';
import { type ReactNode, useContext, useEffect, useState } from 'react';
import { mathMarkup } from '../../lib/mathMarkup';
import { projectId, useProject } from '../../state/project';
import { Button } from '../../ui/controls';
import { documentGraphicsPaths, imagePaths, resolveImage, rootDir, useImage } from '../figure/public';
import { CellPreview } from '../table/public';
import { useApi } from './api';
import { InlineEditor, type InlineHandlers } from './InlineEditor';
import { RefContext } from './refs';
import { useRenderReport } from './renderReport';
import { BlockPreview, PICTURE, snippetOf, TexPreview } from './TexPreview';
import { t, msg, type MessageKey, tMessage } from '../../i18n';

export interface BlockProps {
  block: Block;
  blocks?: Block[];
  index?: number;
  source: string;
  /** unique and stable while the block is */
  keyPath: string;
  number?: string;
  /** the nesting level of lists and environments */
  depth: number;
}

const COMMANDS = /^(?:\s|(?<!\\)%[^\n]*\n?|\\(?:maketitle|tableofcontents|listoffigures|listoftables|newpage|clearpage|cleardoublepage|appendix|bigskip|medskip|smallskip|noindent|centering|printbibliography(?:\[[^\]]*\])?|(?:bibliographystyle|bibliography|input|include|label|vspace\*?|setcounter\{[^{}]*\}|pagestyle|thispagestyle)\{[^{}]*\}))+$/;

const known = new Map<string, boolean>();
/** Whether a stretch can be edited inline; asked on every render, so remembered by its text. */
function editable(source: string, from: number, to: number): boolean {
  const text = source.slice(from, to);
  let answer = known.get(text);
  if (answer === undefined) {
    if (known.size > 2000) known.clear();
    known.set(text, (answer = !!parseInline(text, 0, text.length)));
  }
  return answer;
}

const textOf = (source: string, b: { contentFrom: number; contentTo: number }) => source.slice(b.contentFrom, b.contentTo);

function CommandCard({ source, block }: BlockProps) {
  const api = useApi();
  const files = useProject((s) => s.tree);
  const found = [...textOf(source, block).matchAll(/\\([a-zA-Z]+)\*?(?:\[[^\]]*\])?(?:\{([^{}]*)\})?/g)];
  const dir = rootDir(useProject.getState().info?.config.rootDocument ?? null);
  const names: Record<string, string> = {
    maketitle: t('Title block'), tableofcontents: t('Table of contents'), listoffigures: t('List of figures'), listoftables: t('List of tables'),
    newpage: t('New page'), clearpage: t('New page'), bibliography: t('Bibliography'), printbibliography: t('Bibliography'), appendix: t('Appendix begins'),
  };
  return (
    <div className="command-card">
      {found.map(([raw, name, argument], i) => {
        if (name === 'input' || name === 'include') {
          const path = `${dir ? `${dir}/` : ''}${argument}${argument!.endsWith('.tex') ? '' : '.tex'}`;
          return (
            <div key={i} className="include-card">
              <span>{t('Included file')}{' '}<code>{argument}</code></span>
              <Button disabled={!files} onClick={() => api.openFile(path)}>{t('Open')}</Button>
            </div>
          );
        }
        return <span key={i} className="command-name" title={raw}>{names[name!] ?? raw}</span>;
      })}
    </div>
  );
}

function Raw({ source, block, reason }: BlockProps & { reason: string }) {
  return (
    <div className="raw-block">
      <p className="raw-reason">{t('Shown as source: {reason}.', { reason: tMessage(reason) })}</p>
      <pre>{textOf(source, block)}</pre>
    </div>
  );
}

/** An argument of a command in the preamble, as far as it is written on one line. */
const preambleArgument = (preamble: string, name: string) => new RegExp(`^[^%\\n]*\\\\${name}\\{([^{}]*)\\}`, 'm').exec(preamble)?.[1];

/** Whether the card at the top of the document already shows what `\maketitle` would print. */
function shownByCard(source: string, block: Block, list: Block[] | undefined): boolean {
  const first = list?.[0];
  return block.meta.command === 'maketitle' && first?.id === 'preamble'
    && preambleArgument(source.slice(0, first.contentTo), 'title') !== undefined;
}

function Paragraph(props: BlockProps) {
  const { block, source, keyPath, blocks: list, index } = props;
  const api = useApi();
  const draft = block.id === 'draft';
  if (!draft && COMMANDS.test(textOf(source, block))) {
    // still there to be selected and seen then, so that it is never removed unawares
    return shownByCard(source, block, list)
      ? <div className="command-covered"><CommandCard {...props} /></div>
      : <CommandCard {...props} />;
  }
  if (!draft && (block.reason || !editable(source, block.contentFrom, block.contentTo))) {
    return <Raw {...props} reason={block.reason ?? t('it mixes text with constructs that cannot be edited inline')} />;
  }
  const handlers: InlineHandlers = {
    create: draft ? api.createDraft : undefined,
    enter(offset, atStart, atEnd) {
      if (draft) return;
      // the start of a new, still empty paragraph lives only on screen
      if (atEnd) return api.draft();
      if (atStart) return;
      const edit = splitParagraph(api.source(), offset);
      api.apply([edit], { focus: { at: edit.from + edit.insert.length } });
    },
    backspaceAtStart() {
      const previous = list && index !== undefined ? list[index - 1] : undefined;
      if (!previous) return;
      const edits = joinParagraphs(api.source(), previous, block);
      if (edits.length) api.apply(edits, { focus: { at: previous.contentTo + edits[0]!.insert.length } });
      else api.moveSelection(-1);
    },
  };
  return (
    <InlineEditor
      from={block.contentFrom} to={block.contentTo} label={t('Paragraph')} groupKey={keyPath}
      placeholder={t('Write something, or type / to insert')} handlers={handlers}
    />
  );
}

function Heading(props: BlockProps) {
  const { block, source, keyPath, number } = props;
  const api = useApi();
  const h = headingView(source, block);
  if (!h || !editable(source, h.title.from, h.title.to)) return <Raw {...props} reason="the heading title cannot be edited inline" />;
  const Tag = (['h1', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[h.level]!;
  return (
    <Tag className="heading">
      {number && <span className="heading-number">{number}</span>}
      <InlineEditor
        from={h.title.from} to={h.title.to} label={t('Heading')} groupKey={keyPath} placeholder={t('Heading')}
        handlers={{ enter: () => api.draft() }}
      />
    </Tag>
  );
}

/** One list (or nested list) with editable items. */
function ListBlock({ source, list, outer, keyPath, depth }: { source: string; list: ListView; outer: ListView | null; keyPath: string; depth: number }) {
  const api = useApi();
  const Tag = list.env === 'enumerate' ? 'ol' : 'ul';
  return (
    <Tag className={`list list-${list.env}`}>
      {list.items.map((item, i) => {
        const children = childBlocks(source, item.contentFrom, item.contentTo);
        const first = children[0];
        const inline = !first || (first.kind === 'paragraph' && editable(source, first.contentFrom, first.contentTo));
        const head = inline ? (first ?? null) : null;
        const rest = inline ? children.slice(1) : children;
        const handlers: InlineHandlers = {
          enter(offset, _atStart, atEnd) {
            if (!head && !list.items[i]) return;
            const empty = !head;
            if (empty) {
              // Enter on an empty item leaves the list level
              const edits = outer ? outdentItem(api.source(), outer, list, i) : [];
              if (edits.length) api.apply(edits);
              return;
            }
            const edit = addItem(api.source(), list, i, atEnd ? undefined : offset);
            api.apply([edit], { focus: { at: edit.from + edit.insert.length } });
          },
          backspaceAtStart(empty) {
            if (!empty) return;
            const previous = list.items[i - 1];
            api.apply([removeItem(api.source(), list, i)], previous ? { focus: { at: previous.contentFrom, end: true } } : {});
          },
          tab(back) {
            const edits = back ? (outer ? outdentItem(api.source(), outer, list, i) : []) : indentItem(api.source(), list, i);
            if (!edits.length) return;
            const delta = edits[0]!.insert.indexOf(api.source().slice(item.contentFrom, item.contentTo));
            api.apply(edits, delta >= 0 ? { focus: { at: edits[0]!.from + delta, end: true } } : {});
          },
        };
        const from = head ? head.contentFrom : item.contentFrom;
        const to = head ? head.contentTo : item.contentFrom;
        return (
          <li key={i}>
            {list.env === 'description' && item.label && <strong className="item-label">{source.slice(item.label.from, item.label.to)}</strong>}
            {inline && <InlineEditor from={from} to={to} label={t('List item')} groupKey={`${keyPath}.${i}`} placeholder={t('List item')} handlers={handlers} />}
            {rest.map((child, k) => (
              <div className="nested" key={`${k}-${child.kind}`}>
                {child.kind === 'list' && depth < 6 ? <Nested source={source} block={child} outer={list} keyPath={`${keyPath}.${i}.${k}`} depth={depth + 1} />
                  : <BlockContent block={child} source={source} keyPath={`${keyPath}.${i}.${k}`} depth={depth + 1} />}
              </div>
            ))}
          </li>
        );
      })}
    </Tag>
  );
}

function Nested({ source, block, outer, keyPath, depth }: { source: string; block: Block; outer: ListView | null; keyPath: string; depth: number }) {
  const list = listView(source, block);
  if (!list) return <Raw block={block} source={source} keyPath={keyPath} depth={depth} reason="this list has text before its first item" />;
  return <ListBlock source={source} list={list} outer={outer} keyPath={keyPath} depth={depth} />;
}

/** A `thebibliography` as the numbered list it prints; the keys stay as written. */
function Bibliography(props: BlockProps) {
  const { block, source, keyPath } = props;
  const refs = useContext(RefContext);
  const items = bibliographyView(source, block);
  if (!items) return <Raw {...props} reason={t('the content of {name} is not plain text', { name: 'thebibliography' })} />;
  return (
    <section className="bibliography" aria-label={t('Bibliography')}>
      <header>{t('Bibliography')}</header>
      <ol>
        {items.map((item, i) => (
          <li key={`${i}-${item.key}`}>
            <span className="bib-number" title={t('Key: {key}', { key: item.key })}>[{refs?.numbering.bibitems.get(item.key) ?? item.key}]</span>
            {editable(source, item.contentFrom, item.contentTo)
              ? <InlineEditor from={item.contentFrom} to={item.contentTo} label={t('Bibliography entry')} groupKey={`${keyPath}.bib.${i}`} />
              : <pre>{source.slice(item.contentFrom, item.contentTo)}</pre>}
          </li>
        ))}
      </ol>
    </section>
  );
}

const THEOREMS: Record<string, MessageKey> = {
  theorem: msg('Theorem'), lemma: msg('Lemma'), proposition: msg('Proposition'), corollary: msg('Corollary'), definition: msg('Definition'), remark: msg('Remark'),
  example: msg('Example'), proof: msg('Proof'), abstract: msg('Abstract'), quote: msg('Quote'), quotation: msg('Quotation'), center: msg('Centred'),
};

function Environment(props: BlockProps) {
  const { block, source, keyPath, depth } = props;
  if (block.meta.env === 'thebibliography') return <Bibliography {...props} />;
  const view = block.kind === 'environment' && block.meta.env && !/verbatim|comment|filecontents|tikz|picture|tabbing|algorithm|lstlisting|minted/i.test(block.meta.env)
    ? environmentView(source, block) : null;
  if (!view || depth > 5) return <Raw {...props} reason={t('the {name} environment is edited as source', { name: block.meta.env ?? '?' })} />;
  const children = childBlocks(source, view.contentFrom, view.contentTo);
  // drawing and alignment environments hold code, not prose
  if (children.some((c) => c.kind === 'paragraph' && !editable(source, c.contentFrom, c.contentTo))) {
    return <Raw {...props} reason={t('the content of {name} is not plain text', { name: view.name })} />;
  }
  return (
    <section className={`frame frame-${view.name.replace('*', '')}`} aria-label={t('{name} environment', { name: view.name })}>
      <header>
        <span>{THEOREMS[view.name.replace('*', '')] ? t(THEOREMS[view.name.replace('*', '')]!) : view.name}</span>
        {view.title && <span className="frame-title"><CellPreview source={source.slice(view.title.from, view.title.to)} /></span>}
      </header>
      {children.map((child, i) => (
        <BlockContent key={`${i}-${child.kind}`} block={child} blocks={children} index={i} source={source} keyPath={`${keyPath}.${i}`} depth={depth + 1} />
      ))}
    </section>
  );
}

function EditButton({ label, at }: { label: string; at: number }) {
  const api = useApi();
  return <Button className="block-edit" onClick={() => api.openBuilder(at)}>{label}</Button>;
}

/** Where the columns of each alignment environment push their content. */
function alignment(env: string, column: number, columns: number, row: number, rows: number): 'start' | 'center' | 'end' {
  if (env === 'gather') return 'center';
  if (env === 'multline') return row === 0 ? 'start' : row === rows - 1 ? 'end' : 'center';
  if (env === 'eqnarray' && columns === 3) return (['end', 'center', 'start'] as const)[column]!;
  return column % 2 ? 'start' : 'end';
}

/** A cell that begins with a relation or a binary operator, and the room TeX leaves before it. */
const RELATION = /^\s*(?:[=<>]|\\(?:leq?|geq?|neq?|approx|equiv|simeq|sim|cong|propto|to|rightarrow|Rightarrow|implies|iff|in|subseteq?|supseteq?|ll|gg|mid)(?![a-zA-Z]))/;
const BINARY = /^\s*(?:[+-]|\\(?:pm|mp|cdot|times|div|cup|cap)(?![a-zA-Z]))/;

const plainText = (cell: string): string => {
  try {
    return convertLatexToAsciiMath(cell);
  } catch {
    return cell;
  }
};

/** A row as one line of plain text, for screen readers: `a = b + c (1)`. */
function rowText(cells: string[], paired: boolean, number: string | null | undefined): string {
  const plain = cells.map((cell) => (cell ? plainText(cell) : ''));
  const parts = paired
    ? plain.flatMap((_, k) => (k % 2 ? [] : [plain.slice(k, k + 2).join('')]))
    : [plain.join(' ')];
  const line = parts.filter(Boolean).join(', ')
    .replace(/\s*(<=|>=|!=|~~|->|=>|[=<>≤≥≠≈≡])\s*/g, ' $1 ')
    .replace(/(?<=[\p{L}\p{N})\]}])\s*([+-])\s*(?=[\p{L}\p{N}(])/gu, ' $1 ');
  return [line, number].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Rows that each carry their own number are laid out here, so that the numbers stand beside their
 * rows. A table, so that a row stays one line on screen and one line of text to whatever reads it.
 */
function Rows({ equation, numbers }: { equation: DisplayEquation; numbers: (string | null)[] }) {
  const columns = Math.max(...equation.rows.map((r) => r.cells.length));
  const paired = equation.env !== 'gather' && equation.env !== 'multline' && equation.env !== 'eqnarray';
  return (
    <div className="equation-math equation-scroll">
      <table className="equation-rows" role="presentation">
        <tbody>
          {equation.rows.flatMap((row, i) => [
            ...(row.text !== null ? [
              <tr key={`t${i}`}><td className="equation-text" colSpan={columns + 2}><CellPreview source={row.text} /></td></tr>,
            ] : []),
            <tr key={i} className="equation-row" role="math" aria-label={rowText(row.cells, paired, numbers[i])}>
              <td className="equation-side" aria-hidden="true" />
              {Array.from({ length: columns }, (_, k) => {
                const cell = row.cells[k] ?? '';
                // the middle column of eqnarray has room on both sides
                const space = equation.env === 'eqnarray' && columns === 3 && k === 1 ? ' equation-middle'
                  : paired && k % 2 ? (RELATION.test(cell) ? ' equation-relation' : BINARY.test(cell) ? ' equation-binary' : '') : '';
                return (
                  <td
                    key={k} aria-hidden="true"
                    className={`equation-cell${paired && k && k % 2 === 0 ? ' equation-pair' : ''}${space}`}
                    style={{ textAlign: alignment(equation.env, k, columns, i, equation.rows.length) }}
                    dangerouslySetInnerHTML={{ __html: cell ? mathMarkup(cell, true)! : '' }}
                  />
                );
              })}
              <td className="equation-side equation-number" aria-hidden="true">{numbers[i]}</td>
            </tr>,
          ])}
        </tbody>
      </table>
    </div>
  );
}

function Equation(props: BlockProps) {
  const { block, source, keyPath } = props;
  const api = useApi();
  const refs = useContext(RefContext);
  const text = textOf(source, block);
  const parsed = parseEquation(text);
  const diagram = (fallback: ReactNode) => (
    <TexPreview text={text} from={block.contentFrom} kind="equation" slot={keyPath} what={PICTURE.diagram} source={text} edit={() => api.editSource(block.contentFrom)} fallback={fallback} />
  );
  const equation = displayEquation(text);
  const known = refs?.numbering.equations.get(block.contentFrom);
  const readable = parsed.ok && !!equation;
  const numbers = !readable ? [] : equation.rows.map((row, i) => {
    if (known?.[i] != null) return known[i]!;
    // the source cannot tell: what the last build printed for the row's label
    const built = row.step ? row.label.map((l) => refs?.aux?.labels.get(l)?.number).find((n) => n != null) : undefined;
    return built === undefined ? null : `(${built})`;
  });
  const several = readable && (equation.rows.length > 1 || ['align', 'gather', 'flalign', 'alignat', 'eqnarray'].includes(equation.env));
  const laidOut = several && equation.rows.every((r) => r.cells.every((c) => !c || mathMarkup(c, true) !== null));
  let markup: string | null = null;
  if (readable && !laidOut) {
    const body = parsed.model.body.replace(/\\(?:label\{[^{}]*\}|tag\*?\{[^{}]*\}|nonumber|notag)/g, '');
    markup = mathMarkup(body, true) ?? mathMarkup(body.replace(/\{split\}/g, '{aligned}'), true);
  }
  // what is drawn by TeX instead is reported by its preview
  const set = laidOut || markup !== null;
  useRenderReport(block.contentFrom, () => (set ? { kind: 'equation', source: text, state: 'rendered', reason: null }
    : snippetOf(text) === null ? { kind: 'equation', source: text, state: 'source', reason: 'unsupported' } : null));
  if (!parsed.ok || !equation) return diagram(<Raw {...props} reason={parsed.ok ? 'it cannot be interpreted' : parsed.reason} />);
  const math = laidOut ? <Rows equation={equation} numbers={numbers} />
    : markup === null ? diagram(<pre>{text}</pre>) : <div className="equation-math" dangerouslySetInnerHTML={{ __html: markup }} />;
  const beside = laidOut ? '' : numbers.filter(Boolean).join(' ');
  return (
    <figure className="equation-block">
      {math}
      {beside && <span className="equation-number equation-beside">{beside}</span>}
      <EditButton label={t('Edit equation')} at={block.contentFrom} />
    </figure>
  );
}

function Caption({ source, range, keyPath, what }: { source: string; range: { from: number; to: number }; keyPath: string; what: string }) {
  if (!editable(source, range.from, range.to)) return <pre>{source.slice(range.from, range.to)}</pre>;
  return <InlineEditor from={range.from} to={range.to} label={t('{what} caption', { what: tMessage(what) })} groupKey={`${keyPath}.caption`} placeholder={t('Caption')} />;
}

/** The argument of the first `\caption` in the block. */
function captionRange(source: string, block: Block): { from: number; to: number } | null {
  const text = textOf(source, block);
  const m = /\\caption(?:\[[^\]]*\])?\s*\{/.exec(text);
  if (!m) return null;
  let depth = 1;
  for (let i = m.index + m[0].length; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return { from: block.contentFrom + m.index + m[0].length, to: block.contentFrom + i };
  }
  return null;
}

/** The number the caption gets: counted from the source, or as the last build printed it for the float's label. */
function useCaptionNumber(source: string, block: Block, label: string | null | undefined): string {
  const refs = useContext(RefContext);
  const at = textOf(source, block).search(/\\caption(?![a-zA-Z*])/);
  return refs?.numbering.captions.get(block.contentFrom + at) ?? (label ? refs?.aux?.labels.get(label)?.number : null) ?? '';
}

function Table(props: BlockProps) {
  const { block, source, keyPath } = props;
  const number = useCaptionNumber(source, block, block.meta.label);
  const parsed = parseTable(textOf(source, block));
  const caption = captionRange(source, block);
  const view = parsed.ok ? splitLongtable(parsed.model) : null;
  useRenderReport(block.contentFrom, () => ({
    kind: 'table', source: textOf(source, block), ...(view ? { state: 'rendered', reason: null } : { state: 'source', reason: 'unsupported' }),
  }));
  return (
    <figure className="table-block">
      {caption && <figcaption><span className="float-number">{t('Table {n}', { n: number }).trim()}</span><Caption source={source} range={caption} keyPath={keyPath} what="Table" /></figcaption>}
      {view ? (
        <div className="table-scroll">
          <table>
            <tbody>
              {view.model.rows.slice(0, 40).map((row, r) => (
                <tr key={r}>
                  {row.cells.map((cell, c) => (cell.covered ? null : <td key={c} colSpan={cell.colspan} rowSpan={cell.rowspan}><CellPreview source={cell.content} /></td>))}
                </tr>
              ))}
            </tbody>
          </table>
          {view.model.rows.length > 40 && <p className="hint">{t('{n} more rows', { n: view.model.rows.length - 40 })}</p>}
        </div>
      ) : <Raw {...props} reason={parsed.ok ? '' : parsed.reason} />}
      <EditButton label={t('Edit table')} at={block.contentFrom} />
    </figure>
  );
}

function Picture({ path, source }: { path: string; source: string }) {
  const tree = useProject((s) => s.tree);
  const root = useProject((s) => s.info?.config.rootDocument ?? s.info?.rootCandidates[0] ?? null);
  const dir = rootDir(root);
  const [dirs, setDirs] = useState<string[]>([]);
  const preamble = source.split('\\begin{document}')[0]!;
  useEffect(() => {
    let alive = true;
    void documentGraphicsPaths(root ?? '', preamble, dir, async () => null).then((d) => alive && setDirs(d));
    return () => { alive = false; };
  }, [root, dir, preamble]);
  const resolved = resolveImage(path, dir, imagePaths(tree), dirs);
  const { image, error } = useImage(projectId(), resolved);
  if (!resolved || error) return <p className="hint">{path}: {error ?? t('not found in the project')}</p>;
  return image ? <img src={image.url} alt={path} /> : <p className="hint">{t('Loading {path}', { path })}</p>;
}

function Figure(props: BlockProps) {
  const { block, source, keyPath } = props;
  const number = useCaptionNumber(source, block, block.meta.label);
  const parsed = parseFigure(textOf(source, block));
  const caption = captionRange(source, block);
  const items = parsed.ok ? parsed.model.items : [];
  const api = useApi();
  const text = textOf(source, block);
  const images = (
    <>
      {items.length ? (
        <div className="figure-images">
          {items.map((item, i) => (
            <div key={i} className="figure-image" style={{ width: items.length > 1 ? `${Math.floor(94 / Math.min(3, items.length))}%` : '60%' }}>
              <Picture path={item.path} source={source} />
              {item.caption && <p className="hint">({String.fromCharCode(97 + i)}) <CellPreview source={item.caption} /></p>}
            </div>
          ))}
        </div>
      ) : <pre>{text}</pre>}
      <EditButton label={t('Edit figure')} at={block.contentFrom} />
    </>
  );
  return (
    <figure className="figure-block">
      {/* a figure drawn in LaTeX is shown as TeX draws it */}
      <TexPreview text={text} from={block.contentFrom} slot={keyPath} what={PICTURE.figure} source={text} edit={() => api.editSource(block.contentFrom)} builder={() => api.openBuilder(block.contentFrom)} fallback={images} />
      {caption && <figcaption><span className="float-number">{t('Figure {n}', { n: number }).trim()}</span><Caption source={source} range={caption} keyPath={keyPath} what="Figure" /></figcaption>}
    </figure>
  );
}

const packages = (n: number) => (n === 1 ? t('1 package') : t('{n} packages', { n }));

function Preamble({ source, block }: BlockProps) {
  const preamble = source.slice(0, block.contentTo);
  const argument = (name: string) => preambleArgument(preamble, name);
  return (
    <div className="preamble-card">
      <span className="preamble-title">{argument('title') ? <CellPreview source={argument('title')!} /> : t('Preamble')}</span>
      <span className="hint">
        {[argument('author'), argument('documentclass'), packages(preamble.match(/\\usepackage/g)?.length ?? 0)].filter(Boolean).join(' \u00b7 ')}
      </span>
    </div>
  );
}

/** The kinds of block that may be nothing but a picture written in LaTeX. */
const DRAWABLE = new Set<Block['kind']>(['paragraph', 'environment', 'raw']);

export function BlockContent(props: BlockProps) {
  const { block, source, keyPath } = props;
  const content = <Content {...props} />;
  // the same tree for the new paragraph, or its editor would be remounted as soon as it has text
  if (!DRAWABLE.has(block.kind)) return content;
  const caption = block.kind === 'environment' ? captionRange(source, block) : null;
  return (
    <BlockPreview from={block.contentFrom} to={block.contentTo} slot={keyPath} fallback={content}>
      {caption && <figcaption><Caption source={source} range={caption} keyPath={keyPath} what="Figure" /></figcaption>}
    </BlockPreview>
  );
}

function Content(props: BlockProps) {
  const { block, source, keyPath, depth } = props;
  switch (block.kind) {
    case 'preamble': return <Preamble {...props} />;
    case 'section': return <Heading {...props} />;
    case 'paragraph': return <Paragraph {...props} />;
    case 'list': return <Nested source={source} block={block} outer={null} keyPath={keyPath} depth={depth} />;
    case 'equation': return <Equation {...props} />;
    case 'table': return <Table {...props} />;
    case 'figure': return <Figure {...props} />;
    case 'code': return <pre className="code-block">{textOf(source, block)}</pre>;
    // the markers of linked claims are not text to read here
    case 'comment': return isMarkerOnly(textOf(source, block)) ? null : <pre className="comment-block">{textOf(source, block)}</pre>;
    case 'environment': return <Environment {...props} />;
    case 'raw': return <Raw {...props} reason={block.reason ?? t('it cannot be interpreted')} />;
  }
}
