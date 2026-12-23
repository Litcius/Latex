/** The words for what the readiness check found, shared with Litcius Data Analysis. */
import { msg, t, tMessage } from '../../i18n';
import type { ReadinessReport } from '../../platform/types';

type Issue = Pick<ReadinessReport['issues'][number], 'code' | 'message' | 'artifactId' | 'claimId'>;

/** The reasons of an issue about the state of an artifact ("id: reason; reason"); null for any other. */
export function stateReasons({ code, message, artifactId }: Issue): string | null {
  const states = ['missing', 'stale', 'failed', 'processing', 'changedByHand', 'inconsistentGeneration', 'unverified'];
  if (!artifactId || !states.includes(code)) return null;
  return message.slice(artifactId.length + 2).split('; ').filter(Boolean).map((r) => tMessage(r)).join('; ');
}

/** The sentence of any other issue. */
export function issueSentence({ code, message, claimId }: Issue): string {
  if (code === 'claim' && claimId) return t(msg('A linked claim needs a look.'));
  // a record that cannot be read is named before what is wrong with it
  const record = code === 'workspaceRecord' ? /^(.*?): (.*)$/s.exec(message) : null;
  return record ? `${record[1] ? `${record[1]}: ` : ''}${tMessage(record[2]!)}` : tMessage(message);
}
