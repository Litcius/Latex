/** The sections a Supporting Information can have, and which artifacts each takes (crates/si). */
import { msg, type MessageKey } from '../../i18n';
import type { ResearchArtifactSummary, SiKind, SiReport } from '../../platform/types';

export const KINDS: Record<SiKind, MessageKey> = {
  experiment: msg('Experimental configuration'),
  datasets: msg('Dataset description'),
  processing: msg('Data processing methods'),
  analysis: msg('Statistical analysis'),
  figures: msg('Additional figures'),
  tables: msg('Additional tables'),
  uncertainty: msg('Uncertainty analysis'),
  reproducibility: msg('Reproducibility information'),
  references: msg('References'),
};

const dataset = (a: ResearchArtifactSummary) => a.type === 'rawDataset' || a.type === 'processedDataset';
const values = (a: ResearchArtifactSummary) => a.path.endsWith('.values.json');

const FITS: Record<SiKind, ((a: ResearchArtifactSummary) => boolean) | null> = {
  experiment: (a) => a.type === 'rawDataset',
  datasets: dataset,
  processing: (a) => a.type === 'analysisConfiguration' && a.path.endsWith('.json'),
  analysis: (a) => values(a) || a.type === 'statisticalModel',
  figures: (a) => a.type === 'figure',
  tables: (a) => a.type === 'table' && a.path.endsWith('.tex'),
  uncertainty: values,
  // every produced artifact; the list cannot tell which were, so all are offered
  reproducibility: () => true,
  references: null,
};

const OWN = new Set(['supporting-information', 'supporting-information-refs']);

export const fitting = (kind: SiKind, artifacts: ResearchArtifactSummary[]): ResearchArtifactSummary[] =>
  artifacts.filter((a) => !OWN.has(a.artifactId) && FITS[kind]?.(a));

export const STATES: Record<SiReport['sections'][number]['state'], MessageKey> = {
  new: msg('New'),
  current: msg('Up to date'),
  outdated: msg('Will be updated'),
  edited: msg('Edited by you, kept'),
  orphaned: msg('No longer chosen, kept because of your text'),
};
