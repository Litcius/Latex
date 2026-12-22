import type { DocumentStats, SyntaxNode } from './types';
import { parse, walk } from './parser';
import { index, CITE_COMMAND } from './outline';
import { EQUATION_ENVS, DEFINITION_COMMANDS } from './nodes';

/** Commands whose arguments are not prose. */
const SILENT = new Set([
  'label', 'ref', 'eqref', 'cref', 'Cref', 'autoref', 'pageref', 'nameref', 'input', 'include', 'subfile', 'url',
  'includegraphics', 'bibliography', 'bibliographystyle', 'addbibresource', 'usepackage', 'documentclass', 'vspace',
  'hspace', 'setlength', 'setcounter', 'addtolength', 'addtocounter', 'multicolumn', 'multirow', 'cellcolor',
  'rowcolor', 'cline', 'cmidrule', 'color', 'pagestyle', 'thispagestyle', 'graphicspath', 'hypersetup', 'href',
]);

export function documentStats(source: string): DocumentStats {
  const tree = parse(source);
  const document = tree.root.children!.find((n) => n.type === 'environment' && n.name === 'document');
  const text: string[] = [];
  let equations = 0;
  let figures = 0;
  let tables = 0;
  const visit = (node: SyntaxNode, ancestors: readonly SyntaxNode[]): boolean => {
    switch (node.type) {
      case 'text':
        text.push(source.slice(node.from, node.to) === '&' ? ' ' : source.slice(node.from, node.to).replace(/~/g, ' '));
        return false;
      case 'whitespace':
      case 'parbreak':
        text.push(' ');
        return false;
      case 'math':
        if (node.delim === '$$' || node.delim === '\\[') equations++;
        return false;
      case 'environment': {
        const env = node.name!;
        text.push(' ');
        if (EQUATION_ENVS.has(env)) { equations++; return false; }
        if (/^figure\*?$/.test(env)) figures++;
        else if (/^table\*?$/.test(env)) tables++;
        else if (/^(tabular[*x]?|longtable)$/.test(env) && !ancestors.some((a) => /^(table\*?|tabular[*x]?|longtable)$/.test(a.name ?? ''))) tables++;
        for (const child of node.children!) if (!node.args!.includes(child)) walk(child, (n, a) => visit(n, a.length ? a : [...ancestors, node]));
        text.push(' ');
        return false;
      }
      case 'command': {
        const name = node.name!;
        if (SILENT.has(name) || DEFINITION_COMMANDS.has(name) || CITE_COMMAND.test(name)) {
          // the last argument of these carries visible text
          if (name === 'multicolumn' || name === 'multirow' || name === 'href') {
            const last = node.args![node.args!.length - 1];
            if (last) walk(last, visit);
          }
          return false;
        }
        if (name === '\\' || name === 'item' || name === 'par' || name === 'newline' || /^(sub)*section$|^paragraph$|^chapter$/.test(name)) text.push(' ');
        else if (/^[%&#_$]$/.test(name)) text.push(name);
        for (const arg of node.args!) if (arg.type === 'group') walk(arg, visit);
        if (/^(sub)*section$|^paragraph$|^chapter$|^caption$/.test(name)) text.push(' ');
        return false;
      }
      case 'root':
      case 'group':
      case 'optional':
        return true;
      default:
        return false;
    }
  };
  if (document) {
    for (const child of document.children!) if (!document.args!.includes(child)) walk(child, visit);
  } else walk(tree.root, visit);
  const prose = text.join('').replace(/\s+/g, ' ').trim();
  const body = document ? source.slice(document.from, document.to) : source;
  return {
    words: prose.match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length ?? 0,
    characters: [...prose].length,
    equations,
    figures,
    tables,
    citations: index(body, '').citations.length,
  };
}
