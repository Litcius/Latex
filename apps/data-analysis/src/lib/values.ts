/** Mirrors the artifact rules of crates/workspace, to say what is wrong before the backend does. */
const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const validId = (id: string) => ID.test(id) && !id.endsWith('.');

/** A valid artifact id close to a file name. */
export function idFrom(name: string): string {
  const id = name.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[._-]+|[._-]+$/g, '');
  return id.slice(0, 100) || 'dataset';
}

export type MacroProblem = 'letters' | 'end' | 'duplicate';
/** Reserved TeX commands are left to the backend, which has the list. */
export function macroProblem(name: string, others: string[]): MacroProblem | null {
  if (!/^[A-Za-z]{1,64}$/.test(name)) return 'letters';
  if (name.startsWith('end')) return 'end';
  return others.filter((o) => o === name).length > 1 ? 'duplicate' : null;
}

/** A macro name proposed for a quantity: letters only, so digits are dropped. */
export function proposeMacro(key: string, stem: string): string {
  const words = `${stem} ${key.replace(/^coefficient:/, '')}`.split(/[^A-Za-z]+/).filter(Boolean);
  return words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w[0]!.toLowerCase() + w.slice(1))).join('').replace(/^end/, 'the') || 'value';
}

/** Numbers for reading; the full value is kept in the title of the cell. */
export function show(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (typeof value !== 'number') return String((value as { $float?: string }).$float ?? value);
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)));
}
