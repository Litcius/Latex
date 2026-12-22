/** How artifact types and states are named and marked: always words and a shape, not colour alone. */
import { msg, t, type MessageKey } from '../../i18n';
import type { ArtifactState, ResearchLink } from '../../platform/types';
import { Icon, type IconName } from '../../ui/icons';

const TYPES: Record<string, MessageKey> = {
  figure: msg('Figures'), table: msg('Tables'), numericalResult: msg('Numerical results'), equation: msg('Equations'),
  spectrum: msg('Spectra'), rawDataset: msg('Raw datasets'), processedDataset: msg('Processed datasets'),
  analysisConfiguration: msg('Analysis configurations'), statisticalModel: msg('Statistical models'),
  manuscript: msg('Manuscripts'),
};
const ORDER = Object.keys(TYPES);

export const typeLabel = (type: string): string => (TYPES[type] ? t(TYPES[type]) : type);
export const byType = (a: string, b: string): number => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b);

const STATES: Record<ArtifactState, { label: MessageKey; icon: IconName }> = {
  current: { label: msg('Current'), icon: 'check' },
  stale: { label: msg('Stale'), icon: 'clock' },
  processing: { label: msg('Processing'), icon: 'history' },
  failed: { label: msg('Failed'), icon: 'error' },
  missing: { label: msg('Missing'), icon: 'question' },
  conflict: { label: msg('Conflicting'), icon: 'warning' },
  frozen: { label: msg('Frozen'), icon: 'lock' },
  unknown: { label: msg('Unverified'), icon: 'info' },
};

export function StateBadge({ state }: { state: ArtifactState }) {
  const known = STATES[state] ?? STATES.unknown;
  return <span className={`state state-${state}`}><Icon name={known.icon} size={12} /> {t(known.label)}</span>;
}

export const COPY_STATES: Record<ResearchLink['state'], MessageKey> = {
  current: msg('copy is up to date'), outdated: msg('copy is out of date; the next build updates it'),
  edited: msg('copy was edited here; it is not overwritten'), missing: msg('copy is missing; the next build restores it'),
  orphaned: msg('its artifact is gone'),
};

export const shortHash = (hash: string): string => hash.replace(/^sha256:/, '').slice(0, 12);
