/** Static math rendering with MathLive; fonts are bundled with the app. */
import { convertLatexToMarkup } from 'mathlive';
import 'mathlive/fonts.css';
import 'mathlive/static.css';

/** Commands that would produce links, external content or arbitrary attributes. */
const UNSAFE = /\\(?:href|url|includegraphics|html[a-zA-Z]*|class|cssId|css|style|data|special|unicode\s*\{\s*<)/;

export const isRenderableMath = (latex: string): boolean => latex.length < 5000 && !UNSAFE.test(latex);

/** Markup for a formula, or null when it should be shown as source. */
export function mathMarkup(latex: string, display = false): string | null {
  if (!isRenderableMath(latex)) return null;
  try {
    return convertLatexToMarkup(latex, { defaultMode: display ? 'math' : 'inline-math' });
  } catch {
    return null;
  }
}
