/** xcolor expressions Visual mode can show: named colours, `\definecolor` and `name!percent!name` mixes. */
export type Rgb = [number, number, number];
export type Colors = ReadonlyMap<string, Rgb>;

const gray = (v: number): Rgb => [v, v, v];

/** The colours xcolor always knows. */
export const BASE_COLORS: Colors = new Map<string, Rgb>([
  ['black', gray(0)], ['white', gray(1)], ['gray', gray(0.5)], ['darkgray', gray(0.25)], ['lightgray', gray(0.75)],
  ['red', [1, 0, 0]], ['green', [0, 1, 0]], ['blue', [0, 0, 1]], ['cyan', [0, 1, 1]], ['magenta', [1, 0, 1]], ['yellow', [1, 1, 0]],
  ['brown', [0.75, 0.5, 0.25]], ['lime', [0.75, 1, 0]], ['olive', [0.5, 0.5, 0]], ['orange', [1, 0.5, 0]], ['pink', [1, 0.75, 0.75]],
  ['purple', [0.75, 0, 0.25]], ['teal', [0, 0.5, 0.5]], ['violet', [0.5, 0, 0.5]],
]);

/** Null for anything not understood, which then stays visible as source. */
export function resolveColor(spec: string, colors: Colors = BASE_COLORS): Rgb | null {
  const [first, ...rest] = spec.trim().split('!');
  let out = colors.get(first!.trim());
  if (!out) return null;
  for (let i = 0; i < rest.length; i += 2) {
    const part = rest[i]!.trim();
    const share = Number(part) / 100;
    const other = colors.get((rest[i + 1] ?? 'white').trim());
    if (!part || !(share >= 0 && share <= 1) || !other) return null;
    out = out.map((v, k) => v * share + other[k]! * (1 - share)) as Rgb;
  }
  return out;
}

/** The colour of a `\definecolor{name}{model}{values}`; null for models not listed here. */
export function definedColor(model: string, values: string): Rgb | null {
  if (model === 'HTML') {
    const hex = /^[0-9a-fA-F]{6}$/.exec(values.trim())?.[0];
    return hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb : null;
  }
  const parts = values.split(',').map((v) => (v.trim() ? Number(v) : NaN));
  const max = model === 'RGB' ? 255 : 1;
  if (parts.some((v) => !(v >= 0 && v <= max))) return null;
  if (model === 'gray') return parts.length === 1 ? gray(parts[0]!) : null;
  return (model === 'rgb' || model === 'RGB') && parts.length === 3 ? parts.map((v) => v / max) as Rgb : null;
}
