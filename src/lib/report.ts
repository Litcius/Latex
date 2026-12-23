/**
 * The text of a problem report. It must not carry document text, user names or secrets: log lines
 * are kept only if they are known to be TeX's own messages, and what is left is redacted.
 */
import type { BuildResult, Toolchain } from '../platform/types';

const HOME = /(?:\\\\\?\\|\/\/\?\/)?(?:[A-Za-z]:)?[\\/]+(?:Users|home|Documents and Settings)[\\/]+([^\\/\r\n"'<>|:*?]+)/gi;
const SECRETS: [RegExp, string][] = [
  [/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})/g, '<token>'],
  [/\b(Bearer|token|password|secret|api[_-]?key)(\s*[=:]\s*|\s+)[A-Za-z0-9._~+/-]{12,}/gi, '$1$2<token>'],
  [/\/\/[^\s/@]+@/g, '//<user>@'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>'],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function redact(text: string, root: string | null): string {
  // tokens and addresses first: replacing names inside them would hide them from their patterns
  let out = SECRETS.reduce((t, [pattern, by]) => t.replace(pattern, by), text);
  const names = new Set<string>();
  for (const source of [root ?? '', text]) {
    for (const match of source.matchAll(HOME)) {
      const name = match[1]!.trim();
      if (name.length >= 3 && !/^(public|default|shared)$/i.test(name)) names.add(name);
    }
  }
  if (root) {
    const either = root.split(/[\\/]/).map(escape).join('[\\\\/]+');
    out = out.replace(new RegExp(either, 'gi'), '<project>');
  }
  out = out.replace(HOME, '<home>');
  for (const name of names) out = out.replace(new RegExp(escape(name), 'gi'), '<user>');
  return out;
}

/** Keys of labels and citations are the author's own words. */
const unnamed = (line: string) => line.replace(/\b(reference|citation|label)( [`'])[^']*'/gi, '$1$2…\'');

const KEPT = /^(This is |!|LaTeX (Font )?(Warning|Error):|(Package|Class) \S+ (Error|Warning):|pdfTeX (warning|error)|Latexmk:|latexmk:|Run number \d|Output written on|Transcript written|Emergency stop|No pages of output)|(miktex|major issue|security risk)/i;

/** Only TeX's own messages; a line number stays, the source text after it does not. */
export function filterLog(log: string, limit = 120): string {
  const kept = log.split(/\r?\n/).flatMap((line) => {
    const at = /^l\.\d+/.exec(line);
    if (at) return [`${at[0]} [text left out]`];
    return KEPT.test(line) ? [unnamed(line)] : [];
  });
  return kept.slice(-limit).join('\n');
}

export interface ReportInput {
  version: string;
  userAgent: string;
  toolchain: Toolchain | null;
  lastError: string | null;
  buildProblem: string | null;
  build: BuildResult | null;
  log: string;
  root: string | null;
}

function system(userAgent: string): string {
  const os = /Windows NT [\d.]+|Mac OS X [\d_.]+|Linux[^;)]*/.exec(userAgent)?.[0] ?? 'unknown';
  const engine = /(Edg|Chrome|Version|Firefox)\/[\d.]+/.exec(userAgent)?.[0];
  return engine ? `${os}, ${engine}` : os;
}

export function buildReport(i: ReportInput): string {
  const tools = i.toolchain?.tools.map((tool) => `  ${tool.name}: ${tool.path ? tool.version ?? 'found' : 'missing'}`) ?? ['  not checked'];
  const problems = i.build?.diagnostics.filter((d) => d.severity === 'error').slice(0, 20).map((d) => `  ${unnamed(d.message)}`) ?? [];
  const lines = [
    'Litcius TeX problem report', '',
    'What I did:', '', 'What I expected:', '', 'What happened:', '',
    `Version: ${i.version}`, `System: ${system(i.userAgent)}`,
    `TeX distribution: ${i.toolchain?.distribution ?? 'not detected'}`, ...tools, '',
    `Last error shown: ${i.lastError ?? 'none'}`,
    ...(i.buildProblem ? [`Build problem: ${i.buildProblem}`] : []),
    `Last build: ${i.build?.status ?? 'none'}`, ...problems, '',
    'Build log (TeX messages only, other lines left out):', filterLog(i.log) || '  none',
  ];
  return redact(lines.join('\n'), i.root);
}
