/** Same scheme as Litcius TeX (src/i18n): the English text is the key, Korean must have every key. */
import { language } from '../../../src/i18n';
import { ko } from './ko';

export type MessageKey = keyof typeof ko;
type Params = Record<string, string | number>;

export function t(key: MessageKey, params?: Params): string {
  const text = language() === 'ko' ? ko[key] : key.replace(/\|[a-z]+$/, '');
  return params ? text.replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole)) : text;
}

export const msg = <K extends MessageKey>(key: K): K => key;
