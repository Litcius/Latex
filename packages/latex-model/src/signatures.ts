/**
 * Argument shapes. o: optional [..] (blanks allowed before it); q: optional [..] only when adjacent;
 * m: braced argument; c: braced argument or a single control sequence; a: any adjacent [..]/{..}, repeated.
 * Commands and environments not listed use 'a'.
 */
const table = (entries: [string, string][]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const [shape, names] of entries) for (const n of names.split(' ')) map.set(n, shape);
  return map;
};

export const COMMAND_SIGNATURES = table([
  ['', 'item_ par indent noindent newline newpage clearpage cleardoublepage maketitle tableofcontents appendix '
    + 'centering raggedright raggedleft bfseries itshape ttfamily rmfamily sffamily scshape slshape upshape mdseries '
    + 'normalfont tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge hfill vfill quad qquad '
    + 'left right middle big Big bigg Bigg alpha beta gamma delta epsilon varepsilon zeta eta theta iota kappa lambda '
    + 'mu nu xi pi rho sigma tau phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega cdot times '
    + 'ldots dots cdots infty partial nabla sum prod int to in leq geq neq approx equiv pm mp mathsection today LaTeX TeX '
    + 'else fi relax protect nonumber notag makeatletter makeatother hline tabularnewline endhead endfirsthead endfoot '
    + 'endlastfoot'],
  ['o', 'item linebreak pagebreak toprule midrule bottomrule addlinespace smallskip medskip bigskip'],
  ['om', 'part chapter section subsection subsubsection paragraph subparagraph caption includegraphics footnote sqrt '
    + 'bibitem documentclass_ bibliographystyle_'],
  ['oom', 'cite citep citet citeauthor citeyear parencite textcite autocite footcite supercite smartcite nocite Cite '
    + 'Parencite Textcite Autocite citealp citealt citeyearpar fullcite'],
  ['m', 'label ref eqref pageref nameref autoref cref Cref input include includeonly bibliography textbf textit emph '
    + 'texttt textrm textsf textsc underline mathbf mathrm mathit mathcal mathbb mathsf mathtt text title date vspace '
    + 'hspace hat bar vec tilde dot overline shortstack_ url path nolinkurl bibliographystyle'],
  ['omo', 'usepackage RequirePackage documentclass'],
  ['om', 'addbibresource author makecell shortstack'],
  ['mm', 'frac dfrac tfrac href subfile_ setlength addtolength setcounter addtocounter'],
  ['m', 'subfile'],
  ['coom', 'newcommand renewcommand providecommand DeclareRobustCommand'],
  ['moomm', 'newenvironment renewenvironment'],
  ['mmm', 'multicolumn definecolor'],
  ['omm', 'textcolor'],
  ['mm', 'numberwithin counterwithin counterwithout colorlet'],
  ['m', 'tag intertext shortintertext'],
  ['omomom', 'multirow'],
  ['cm', 'DeclareMathOperator'],
  ['om', 'subfloat_ cellcolor rowcolor'],
  ['', 'def edef gdef xdef let cmidrule cline'],
]);
// \subfloat[short][caption]{body}
COMMAND_SIGNATURES.set('subfloat', 'oom');

export const ENVIRONMENT_SIGNATURES = table([
  ['', 'document equation equation* align align* gather gather* multline multline* eqnarray eqnarray* flalign flalign* '
    + 'displaymath math center flushleft flushright abstract quote quotation verse split aligned gathered cases matrix '
    + 'pmatrix bmatrix Bmatrix vmatrix Vmatrix'],
  ['o', 'itemize enumerate description figure figure* table table*'],
  ['om', 'tabular longtable array subfigure subtable'],
  ['mom', 'tabular* tabularx'],
  ['oqqm', 'minipage'],
  ['m', 'alignat alignat* thebibliography multicols'],
]);
