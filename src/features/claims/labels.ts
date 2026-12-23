import { msg, type MessageKey } from '../../i18n';
import type { ClaimInfo, ClaimState, SeenEvidence } from '../../platform/types';
import type { IconName } from '../../ui/icons';

export type Group = 'recovery' | ClaimState;

/** In the order they need attention. */
export const GROUPS: { id: Group; title: MessageKey; icon: IconName }[] = [
  { id: 'recovery', title: msg('Marker needs recovery first'), icon: 'warning' },
  { id: 'evidenceMissing', title: msg('Evidence missing'), icon: 'error' },
  { id: 'evidenceConflict', title: msg('Evidence conflicting'), icon: 'question' },
  { id: 'reviewRequired', title: msg('Review required'), icon: 'clock' },
  { id: 'automaticallyUpdated', title: msg('Updated, same values'), icon: 'history' },
  { id: 'reviewed', title: msg('Reviewed'), icon: 'check' },
  { id: 'unchanged', title: msg('Unchanged'), icon: 'check' },
];

export const groupOf = (claim: ClaimInfo): Group => (claim.anchor.status === 'unresolved' ? 'recovery' : claim.state);

export const UNRESOLVED: Record<'missing' | 'duplicated' | 'incomplete', MessageKey> = {
  missing: msg('The two marker comments are gone.'),
  duplicated: msg('The markers appear more than once, for example after copying the text.'),
  incomplete: msg('One of the two markers is gone.'),
};

export const amount = (value?: string, uncertainty?: string, unit?: string): string =>
  (value ? [value, uncertainty && `\u00b1 ${uncertainty}`, unit].filter(Boolean).join(' ') : '');

export const seenAmount = (seen: SeenEvidence | null): string =>
  seen ? amount(seen.value, seen.uncertainty, seen.unit) || (seen.contentHash?.replace(/^sha256:/, '').slice(0, 12) ?? '') : '';
