import { academic } from './ko/academic';
import { analysisBackend } from './ko/analysis';
import { app } from './ko/app';
import { builders } from './ko/builders';
import { claims, claimsBackend } from './ko/claims';
import { commandDocs } from './ko/commandDocs';
import { github } from './ko/github';
import { layout } from './ko/layout';
import { model } from './ko/model';
import { project, projectBackend } from './ko/project';
import { research, researchBackend } from './ko/research';
import { publication, publicationBackend } from './ko/publication';
import { readiness, readinessBackend } from './ko/readiness';
import { zotero, zoteroBackend } from './ko/zotero';
import { si, siBackend } from './ko/si';
import { visual } from './ko/visual';
import { update } from './ko/update';

export const ko = { ...app, ...project, ...projectBackend, ...builders, ...academic, ...github, ...visual, ...research, ...researchBackend, ...claims, ...claimsBackend, ...model, ...commandDocs, ...layout, ...si, ...siBackend, ...publication, ...publicationBackend, ...readiness, ...readinessBackend, ...zotero, ...zoteroBackend, ...analysisBackend, ...update };
