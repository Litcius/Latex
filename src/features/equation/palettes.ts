/** `#0` takes the selection, `#?` is an empty slot. `show` is what the button renders. */
export interface Item { name: string; insert: string; show?: string }
export interface Group { name: string; items: Item[] }

const symbols = (list: string): Item[] => list.split(' ').map((s) => ({ name: s.slice(1), insert: s }));
const item = (name: string, insert: string, show?: string): Item => ({ name, insert, show });
const matrix = (env: string) => item(env, `\\begin{${env}} #0 & #? \\\\ #? & #? \\end{${env}}`, `\\begin{${env}} a & b \\\\ c & d \\end{${env}}`);

export const GROUPS: Group[] = [
  {
    name: 'Structures',
    items: [
      item('fraction', '\\frac{#0}{#?}', '\\frac{a}{b}'), item('square root', '\\sqrt{#0}', '\\sqrt{x}'),
      item('root', '\\sqrt[#?]{#0}', '\\sqrt[n]{x}'), item('superscript', '#0^{#?}', 'x^{n}'), item('subscript', '#0_{#?}', 'x_{i}'),
      item('sub and superscript', '#0_{#?}^{#?}', 'x_i^n'), item('parentheses', '\\left( #0 \\right)', '\\left(x\\right)'),
      item('brackets', '\\left[ #0 \\right]', '\\left[x\\right]'), item('braces', '\\left\\{ #0 \\right\\}', '\\{x\\}'),
      item('absolute value', '\\left| #0 \\right|', '|x|'), item('binomial', '\\binom{#0}{#?}', '\\binom{n}{k}'),
      item('text', '\\text{#0}', '\\text{ab}'),
    ],
  },
  {
    name: 'Calculus',
    items: [
      item('integral', '\\int_{#?}^{#?} #0 \\, dx', '\\int_a^b'), item('indefinite integral', '\\int #0 \\, dx', '\\int'),
      item('double integral', '\\iint_{#?} #0', '\\iint'), item('contour integral', '\\oint_{#?} #0', '\\oint'),
      item('sum', '\\sum_{#?}^{#?} #0', '\\sum_{i}^{n}'), item('product', '\\prod_{#?}^{#?} #0', '\\prod'),
      item('limit', '\\lim_{#? \\to #?} #0', '\\lim_{x\\to0}'), item('derivative', '\\frac{d #0}{d #?}', '\\frac{df}{dx}'),
      item('partial derivative', '\\frac{\\partial #0}{\\partial #?}', '\\frac{\\partial f}{\\partial x}'), ...symbols('\\partial \\nabla \\infty'),
    ],
  },
  {
    name: 'Greek',
    items: symbols('\\alpha \\beta \\gamma \\delta \\epsilon \\varepsilon \\zeta \\eta \\theta \\vartheta \\iota \\kappa \\lambda \\mu \\nu \\xi \\pi \\rho \\sigma \\tau \\upsilon \\phi \\varphi \\chi \\psi \\omega \\Gamma \\Delta \\Theta \\Lambda \\Xi \\Pi \\Sigma \\Phi \\Psi \\Omega'),
  },
  {
    name: 'Operators',
    items: symbols('\\pm \\mp \\times \\cdot \\div \\ast \\circ \\oplus \\otimes \\cup \\cap \\setminus \\wedge \\vee \\neg \\forall \\exists \\in \\notin \\subset \\subseteq \\emptyset \\leq \\geq \\neq \\approx \\equiv \\sim \\propto \\to \\leftarrow \\Rightarrow \\Leftrightarrow \\mapsto \\ldots \\cdots'),
  },
  {
    name: 'Accents',
    items: ['hat', 'widehat', 'bar', 'overline', 'tilde', 'vec', 'dot', 'ddot', 'mathbf', 'mathrm', 'mathcal', 'mathbb']
      .map((c) => item(c, `\\${c}{#0}`, `\\${c}{${c === 'mathbb' ? 'R' : 'x'}}`)),
  },
  {
    name: 'Matrices',
    items: [
      matrix('pmatrix'), matrix('bmatrix'), matrix('vmatrix'), matrix('Bmatrix'), matrix('matrix'),
      item('cases', '\\begin{cases} #0 & #? \\\\ #? & #? \\end{cases}', '\\begin{cases} a \\\\ b \\end{cases}'),
    ],
  },
  {
    name: 'Templates',
    items: [
      item('Quadratic formula', 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}'),
      item('Sum of a series', '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}'),
      item('Gaussian integral', '\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}'),
      item('Definition by cases', 'f(x) = \\begin{cases} #? & x \\geq 0 \\\\ #? & x < 0 \\end{cases}'),
      item('Derivative', "f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}"),
      item('Bayes rule', 'P(A \\mid B) = \\frac{P(B \\mid A) \\, P(A)}{P(B)}'),
    ],
  },
];
