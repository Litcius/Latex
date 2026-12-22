import { memo, type ReactNode } from 'react';
import { mathMarkup } from '../../lib/mathMarkup';

const PART = /(\$\$?(?:\\.|[^$\\])+\$\$?|\\\((?:\\.|[^\\])*?\\\)|\\(?:textbf|textit|emph)\{(?:[^{}]|\{[^{}]*\})*\}|\\\\(?:\[[^\]]*\])?)/;
const plain = (s: string) => s
  .replace(/\\([%&_#${}])/g, '$1')
  .replace(/(^|[^\\])~/g, '$1\u00a0')
  .replace(/---/g, '\u2014')
  .replace(/--/g, '\u2013');

function render(source: string, key = ''): ReactNode[] {
  return source.split(PART).map((part, i) => {
    const id = `${key}${i}`;
    if (i % 2 === 0) return plain(part);
    if (part.startsWith('\\\\')) return <br key={id} />;
    const styled = /^\\(textbf|textit|emph)\{([\s\S]*)\}$/.exec(part);
    if (styled) {
      const Tag = styled[1] === 'textbf' ? 'b' : 'i';
      return <Tag key={id}>{render(styled[2]!, id)}</Tag>;
    }
    const math = part.startsWith('$') ? part.replace(/^\$\$?|\$\$?$/g, '') : part.slice(2, -2);
    const markup = mathMarkup(math);
    return markup === null ? <code key={id}>{part}</code> : <span key={id} dangerouslySetInnerHTML={{ __html: markup }} />;
  });
}

/** A readable rendering of cell source: math typeset, simple formatting applied. */
export const CellPreview = memo(function CellPreview({ source }: { source: string }) {
  return <>{render(source)}</>;
});
