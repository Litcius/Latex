/** How an atomic piece of inline source is shown. */
const ACCENTLESS = /^\\(LaTeX|TeX|LaTeXe)\b/;

export function chipFor(src: string): { kind: string; label: string } {
  const text = src.trim();
  if (text.startsWith('$') || text.startsWith('\\(')) return { kind: 'math', label: text };
  let m: RegExpExecArray | null;
  if ((m = /^\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}$/.exec(text))) return { kind: 'cite', label: `[${m[1]}]` };
  if ((m = /^\\eqref\{([^}]*)\}$/.exec(text))) return { kind: 'ref', label: `(${m[1]})` };
  if ((m = /^\\(?:page|auto|name|c|C|v)?ref\*?\{([^}]*)\}$/.exec(text))) return { kind: 'ref', label: `\u2192 ${m[1]}` };
  if ((m = /^\\label\{([^}]*)\}$/.exec(text))) return { kind: 'label', label: `# ${m[1]}` };
  if ((m = /^\\footnote\{([\s\S]*)\}$/.exec(text))) return { kind: 'footnote', label: `note: ${m[1]!.slice(0, 12)}` };
  if ((m = /^\\(?:url|href)\{([^}]*)\}(?:\{([\s\S]*)\})?$/.exec(text))) return { kind: 'link', label: m[2] || m[1]! };
  const word = ACCENTLESS.exec(text);
  if (word) return { kind: 'word', label: word[1]! };
  if (text === '\\\\') return { kind: 'break', label: '\u21b5' };
  return { kind: 'raw', label: text.length > 40 ? `${text.slice(0, 39)}\u2026` : text };
}
