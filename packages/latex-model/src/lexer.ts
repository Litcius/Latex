/** Flat tokenizer. Tokens are contiguous and cover the source exactly. */
export type TokenKind =
  | 'text' | 'ws' | 'par' | 'comment' | 'cs' | 'lbrace' | 'rbrace' | 'lbrack' | 'rbrack'
  | 'dollar' | 'begin' | 'end' | 'verbatim' | 'trailing';

export interface Token {
  kind: TokenKind;
  from: number;
  to: number;
  /** command or environment name */
  name: string;
  star?: boolean;
}

export const VERBATIM_ENVS = new Set([
  'verbatim', 'verbatim*', 'Verbatim', 'Verbatim*', 'BVerbatim', 'LVerbatim', 'lstlisting', 'minted', 'comment',
  'filecontents', 'filecontents*', 'alltt*',
]);

const SPECIAL = /[\\%{}[\]$& \t\r\n]/g;
const WS = /[ \t\r\n]+/y;
const LETTERS = /[a-zA-Z]+/y;
const AT_LETTERS = /[a-zA-Z@]+/y;
const ENV_NAME = /[ \t]*\{([^{}\\%\r\n$&#]*)\}/y;

function sticky(re: RegExp, s: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(s);
}

/** End of a balanced {..} or [..] starting at `at`, on the same paragraph; -1 if none. */
function skipBalanced(s: string, at: number, open: string, close: string): number {
  let depth = 0;
  let braces = 0;
  const limit = Math.min(s.length, at + 2000);
  for (let i = at; i < limit; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (open === '[') {
      if (c === '{') braces++;
      else if (c === '}') braces--;
      if (braces > 0) continue;
    }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i + 1;
  }
  return -1;
}

export function tokenize(s: string): Token[] {
  const out: Token[] = [];
  const n = s.length;
  let i = 0;
  let atLetter = false;
  let depth = 0;
  const push = (kind: TokenKind, to: number, name = '') => {
    out.push({ kind, from: i, to, name });
    i = to;
  };
  /** `\url{..}`-like argument read verbatim: braces or a delimiter character. */
  const verbatimArg = (allowDelimiter: boolean) => {
    let j = i;
    while (s[j] === ' ' || s[j] === '\t') j++;
    const c = s[j];
    if (c === undefined || c === '\r' || c === '\n') return;
    if (c === '{') {
      let d = 0;
      // bounded so that pathological input cannot make this quadratic
      for (let k = j; k < Math.min(n, j + 2000); k++) {
        const x = s[k];
        if (x === '\n') return;
        if (x === '\\') { k++; continue; }
        if (x === '{') d++;
        else if (x === '}' && --d === 0) {
          if (j > i) push('ws', j);
          push('lbrace', j + 1);
          if (k > i) push('verbatim', k);
          push('rbrace', k + 1);
          return;
        }
      }
    } else if (allowDelimiter && !/[a-zA-Z*[\\%]/.test(c)) {
      let k = j + 1;
      while (k < n && k < j + 2000 && s[k] !== c && s[k] !== '\n') k++;
      if (s[k] !== c) return;
      if (j > i) push('ws', j);
      push('verbatim', k + 1);
    }
  };

  while (i < n) {
    const c = s[i]!;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      const m = sticky(WS, s, i)![0];
      let lines = 0;
      for (let k = 0; k < m.length; k++) {
        if (m[k] === '\n' || (m[k] === '\r' && m[k + 1] !== '\n')) lines++;
      }
      push(lines >= 2 ? 'par' : 'ws', i + m.length);
    } else if (c === '%') {
      let j = i + 1;
      while (j < n && s[j] !== '\n' && s[j] !== '\r') j++;
      push('comment', j);
    } else if (c === '{') { depth++; push('lbrace', i + 1); }
    else if (c === '}') { depth--; push('rbrace', i + 1); }
    else if (c === '[') push('lbrack', i + 1);
    else if (c === ']') push('rbrack', i + 1);
    else if (c === '&') push('text', i + 1, '&');
    else if (c === '$') push('dollar', i + (s[i + 1] === '$' ? 2 : 1));
    else if (c === '\\') {
      const letters = sticky(atLetter ? AT_LETTERS : LETTERS, s, i + 1);
      if (!letters) {
        const cp = s.codePointAt(i + 1);
        // A backslash before a line break leaves the break to the whitespace token.
        if (cp === undefined || cp === 10 || cp === 13) push('cs', i + 1, '');
        else {
          const ch = String.fromCodePoint(cp);
          const starred = ch === '\\' && s[i + 2] === '*';
          push('cs', i + 1 + ch.length + (starred ? 1 : 0), ch);
          if (starred) out[out.length - 1]!.star = true;
        }
        continue;
      }
      const name = letters[0];
      const after = i + 1 + name.length;
      if (name === 'begin' || name === 'end') {
        const env = sticky(ENV_NAME, s, after);
        if (!env) { push('cs', after, name); continue; }
        const envName = env[1]!;
        const to = after + env[0].length;
        if (name === 'begin' && VERBATIM_ENVS.has(envName)) {
          const closer = `\\end{${envName}}`;
          const close = s.indexOf(closer, to);
          push('verbatim', close < 0 ? n : close + closer.length, envName);
          continue;
        }
        push(name, to, envName);
        if (name === 'end' && envName === 'document' && depth <= 0 && i < n) push('trailing', n);
        continue;
      }
      if (name === 'verb' || name === 'Verb') {
        let j = after;
        if (s[j] === '*') j++;
        const d = s[j];
        if (d !== undefined && d !== '\r' && d !== '\n' && !/[a-zA-Z ]/.test(d)) {
          let k = j + 1;
          while (k < n && s[k] !== d && s[k] !== '\n' && s[k] !== '\r') k++;
          push('verbatim', s[k] === d ? k + 1 : k, name);
          continue;
        }
      }
      const starred = s[after] === '*';
      push('cs', starred ? after + 1 : after, name);
      if (starred) out[out.length - 1]!.star = true;
      if (name === 'makeatletter') atLetter = true;
      else if (name === 'makeatother') atLetter = false;
      else if (name === 'url' || name === 'path' || name === 'nolinkurl' || name === 'lstinline') {
        if (name === 'lstinline' && s[i] === '[') {
          const e = skipBalanced(s, i, '[', ']');
          if (e > 0) { push('lbrack', i + 1); if (e - 1 > i) push('verbatim', e - 1); push('rbrack', e); }
        }
        verbatimArg(true);
      } else if (name === 'href') verbatimArg(false);
      else if (name === 'mintinline') {
        const e = s[i] === '{' ? skipBalanced(s, i, '{', '}') : -1;
        if (e > 0) {
          push('lbrace', i + 1);
          if (e - 1 > i) push('text', e - 1);
          push('rbrace', e);
          verbatimArg(true);
        }
      }
    } else {
      SPECIAL.lastIndex = i + 1;
      const m = SPECIAL.exec(s);
      push('text', m ? m.index : n);
    }
  }
  return out;
}
