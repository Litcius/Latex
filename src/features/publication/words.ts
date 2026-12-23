/** The backend's terms in plain words. */
import { msg, type MessageKey } from '../../i18n';
import type { DiffCause, DiffChange, SnapshotCheck } from '../../platform/types';

export const CAUSES: Record<DiffCause, MessageKey> = {
  data: msg('A source data file changed.'),
  method: msg('The way it was computed changed (a pipeline or a recorded parameter).'),
  dataAndMethod: msg('Both the data and the way it was computed changed.'),
  environment: msg('Data and method are as before; the recorded software differs.'),
  unexplained: msg('Nothing recorded explains it: data, method and software are as before.'),
};
export const CHANGES: Record<DiffChange | 'evidenceChanged', MessageKey> = {
  added: msg('added'),
  removed: msg('removed'),
  changed: msg('changed'),
  evidenceChanged: msg('evidence changed'),
};
export const PROBLEMS: Record<SnapshotCheck['problems'][number]['problem'], MessageKey> = {
  missing: msg('is missing'),
  changed: msg('was changed'),
  added: msg('was added later'),
  notListed: msg('is not in the checksum list'),
};
export const LOG: Record<SnapshotCheck['activityLog'], MessageKey> = {
  matches: msg('The checksum list matches the entry in the activity log.'),
  differs: msg('The checksum list differs from the entry in the activity log.'),
  notRecorded: msg('The activity log has no entry for this snapshot.'),
};
