/** Axis ranges and ticks, following what PGFPlots does by default. */
export interface Scale {
  min: number;
  max: number;
  ticks: number[];
  /** position in 0..1 */
  at(value: number): number;
}

const nice = (step: number) => {
  const pow = 10 ** Math.floor(Math.log10(step));
  const m = step / pow;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * pow;
};

export function scale(values: number[], options: { log: boolean; enlarge: number; min?: number }): Scale {
  const usable = values.filter((v) => Number.isFinite(v) && (!options.log || v > 0));
  const map = options.log ? Math.log10 : (v: number) => v;
  const back = options.log ? (v: number) => 10 ** v : (v: number) => v;
  let low = usable.length ? usable.reduce((a, b) => Math.min(a, map(b)), Infinity) : 0;
  let high = usable.length ? usable.reduce((a, b) => Math.max(a, map(b)), -Infinity) : 1;
  if (high === low) { high += 1; low -= 1; }
  const pad = (high - low) * options.enlarge;
  const fixedMin = options.min !== undefined && !options.log;
  const min = fixedMin ? Math.min(options.min!, low) : low - pad;
  const max = high + pad;
  const step = options.log ? Math.max(1, Math.ceil((max - min) / 6)) : nice((max - min) / 5);
  const ticks: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-6; t += step) ticks.push(back(Number(t.toPrecision(12))));
  return { min: back(min), max: back(max), ticks, at: (v) => (map(v) - min) / (max - min) };
}

export const tickLabel = (v: number): string => {
  const a = Math.abs(v);
  if (a && (a >= 1e5 || a < 1e-3)) return v.toExponential(0).replace('e+', 'e');
  return String(Number(v.toPrecision(6)));
};
