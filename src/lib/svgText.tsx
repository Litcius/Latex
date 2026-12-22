/** Approximate rendering of LaTeX labels as SVG text, for previews. */
const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', times: '×', cdot: '·', pm: '±', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠',
  approx: '≈', infty: '∞', to: '→', rightarrow: '→', leftarrow: '←', degree: '°', circ: '°', partial: '∂',
  nabla: '∇', sum: '∑', int: '∫', sqrt: '√', ldots: '…',
};

interface Run { text: string; shift: 'sub' | 'super' | null; italic: boolean }

export function texRuns(source: string): Run[] {
  const runs: Run[] = [];
  let math = false;
  const push = (text: string, shift: Run['shift'] = null) => {
    const italic = math && /^[a-zA-Z]+$/.test(text);
    const last = runs[runs.length - 1];
    if (last && last.shift === shift && last.italic === italic) last.text += text;
    else runs.push({ text, shift, italic });
  };
  const token = /\\([a-zA-Z]+)\s?|\\(.)|([_^])(?:\{([^{}]*)\}|(\\[a-zA-Z]+|.))|(\$)|([{}])|(~)|([\s\S])/g;
  for (const [, command, escaped, script, group, single, dollar, , tilde, char] of source.matchAll(token)) {
    if (command) push(SYMBOLS[command] ?? '');
    else if (escaped) push(escaped === '\\' ? ' ' : escaped);
    else if (script) push((group ?? single!).replace(/\\([a-zA-Z]+)/g, (_, n: string) => SYMBOLS[n] ?? n), script === '_' ? 'sub' : 'super');
    else if (dollar) math = !math;
    else if (tilde) push(' ');
    else if (char) push(char);
  }
  return runs;
}

export function TexText({ value, ...props }: { value: string } & React.SVGProps<SVGTextElement>) {
  return (
    <text {...props}>
      {texRuns(value).map((run, i) => (
        <tspan
          key={i} fontStyle={run.italic ? 'italic' : undefined}
          baselineShift={run.shift ?? undefined} fontSize={run.shift ? '75%' : undefined}
        >
          {run.text}
        </tspan>
      ))}
    </text>
  );
}
