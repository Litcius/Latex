import { t } from '../../i18n';
import type { FigureElement } from './model';

export const elementName = (e: FigureElement): string =>
  `${e.env === 'figure*' ? t('Full-width figure') : t('Figure')}${e.label ? ` ${e.label}` : ''}`;

export const isStale = (doc: { path: string; dirty: boolean; rev: string | null }, revs: Record<string, string>): boolean =>
  revs[doc.path] !== undefined && (doc.dirty || doc.rev !== revs[doc.path]);
