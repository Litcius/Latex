/** Decides what kind of completion fits the text left of the cursor. Pure. */
export type CompletionContext =
  | { kind: 'command'; prefix: string }
  | { kind: 'environment'; prefix: string; closing: boolean }
  | { kind: 'label'; prefix: string }
  | { kind: 'citation'; prefix: string }
  | { kind: 'file'; prefix: string; files: 'tex' | 'graphics' | 'bib' }
  | { kind: 'package'; prefix: string }
  | null;

const REF = /\\(?:ref|eqref|pageref|autoref|cref|Cref|nameref|vref|hyperref)\*?(?:\[([^\]{}]*))?\{?([^{}\]]*)$/;
const ARGUMENT = /\\([a-zA-Z]+)\*?(?:\s*\[[^\]]*\]){0,2}\{([^{}]*)$/;

/** True when an unescaped % starts a comment before the cursor. */
export function inComment(prefix: string): boolean {
  return /(^|[^\\])(\\\\)*%/.test(prefix);
}

export function completionContext(linePrefix: string): CompletionContext {
  if (inComment(linePrefix)) return null;
  const argument = ARGUMENT.exec(linePrefix);
  if (argument) {
    const name = argument[1]!;
    const list = argument[2]!;
    const last = list.slice(list.lastIndexOf(',') + 1).trimStart();
    if (/^(begin|end)$/.test(name)) return { kind: 'environment', prefix: list, closing: name === 'end' };
    if (REF.test(linePrefix) && /ref$/i.test(name)) return { kind: 'label', prefix: last };
    if (/cite[a-zA-Z]*$/i.test(name)) return { kind: 'citation', prefix: last };
    if (/^(input|include|subfile)$/.test(name)) return { kind: 'file', prefix: list, files: 'tex' };
    if (name === 'includegraphics') return { kind: 'file', prefix: list, files: 'graphics' };
    if (/^(bibliography|addbibresource)$/.test(name)) return { kind: 'file', prefix: last, files: 'bib' };
    if (/^(usepackage|RequirePackage)$/.test(name)) return { kind: 'package', prefix: last };
  }
  const command = /\\([a-zA-Z]*)$/.exec(linePrefix);
  if (command) {
    // `\\` is a line break, not the start of a command.
    const slashes = /\\*$/.exec(linePrefix.slice(0, command.index + 1))![0].length;
    if (slashes % 2 === 1) return { kind: 'command', prefix: command[1]! };
  }
  return null;
}

/** The command and argument containing `column` (0-based) on a line, for hover and navigation. */
export function targetAt(line: string, column: number): { command: string; value: string; from: number; to: number } | null {
  const pattern = /\\([a-zA-Z]+)\*?(?:\s*\[[^\]]*\]){0,2}(?:\{([^{}]*)\})?/g;
  for (let m = pattern.exec(line); m; m = pattern.exec(line)) {
    const end = m.index + m[0].length;
    if (column < m.index || column > end) continue;
    const command = m[1]!;
    const argument = m[2];
    const argStart = argument === undefined ? -1 : end - argument.length - 1;
    if (argument === undefined || column < argStart) {
      // On the command itself, a reference command stands for its first key.
      const value = argument !== undefined && /ref$|cite|^label$|^(input|include|subfile|includegraphics)$/i.test(command)
        ? argument.split(',')[0]!.trim() : '';
      return { command, value, from: m.index, to: m.index + command.length + 1 };
    }
    let offset = argStart;
    for (const part of argument.split(',')) {
      if (column <= offset + part.length) {
        return { command, value: part.trim(), from: offset, to: offset + part.length };
      }
      offset += part.length + 1;
    }
  }
  return null;
}
