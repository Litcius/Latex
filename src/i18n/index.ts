/**
 * The interface languages. A message is named by its English text, so English needs no table
 * and a key missing from the Korean one is a type error. `{name}` marks a parameter.
 */
import { useSettings } from '../state/settings';
import { ko } from './ko';

export type Language = 'en' | 'ko';
export type MessageKey = keyof typeof ko;
type Params = Record<string, string | number>;

export const systemLanguage = (): Language => (navigator.language.toLowerCase().startsWith('ko') ? 'ko' : 'en');

export function language(): Language {
  const chosen = useSettings.getState().language;
  return chosen === 'system' ? systemLanguage() : chosen;
}

const fill = (text: string, params?: Params) =>
  (params ? text.replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole)) : text);

/** A key may end in `|context` to tell apart two meanings of the same English. */
const english = (key: string) => key.replace(/\|[a-z]+$/, '');

export function t(key: MessageKey, params?: Params): string {
  return fill(language() === 'ko' ? ko[key] : english(key), params);
}

let patterns: [RegExp, string[], MessageKey][] | null = null;

/**
 * For messages composed elsewhere (the LaTeX model): finds the key whose pattern produced
 * `message`. Unknown messages are returned as they are.
 */
export function tMessage(message: string): string {
  if (language() !== 'ko') return message;
  if (Object.hasOwn(ko, message)) return ko[message as MessageKey];
  // a key of nothing but placeholders would match any sentence
  patterns ??= (Object.keys(ko) as MessageKey[]).filter((k) => /\{\w+\}/.test(k) && /[A-Za-z]/.test(k.replace(/\{\w+\}/g, ''))).map((key) => {
    const names: string[] = [];
    const source = key.split(/\{(\w+)\}/).map((part, i) => {
      if (i % 2) { names.push(part); return '(.+?)'; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    return [new RegExp(`^${source}$`), names, key];
  });
  for (const [pattern, names, key] of patterns) {
    const found = pattern.exec(message);
    if (found) return fill(ko[key], Object.fromEntries(names.map((n, i) => [n, found[i + 1]!])));
  }
  return message;
}

/** Marks a key kept in a constant, to be passed to `t` where it is shown. */
export const msg = <K extends MessageKey>(key: K): K => key;
