/** Fields by entry type, for BibTeX and BibLaTeX. `a|b` means either name satisfies the requirement. */
export interface BibTypeInfo { required: string[]; optional: string[] }

const YEAR = 'year|date';
const JOURNAL = 'journal|journaltitle';
const type = (required: string[], optional: string): BibTypeInfo => ({ required, optional: optional.split(' ') });

export const BIB_TYPES: Readonly<Record<string, BibTypeInfo>> = {
  article: type(['author', 'title', JOURNAL, YEAR], 'volume number pages month doi url issn eprint abstract keywords note'),
  book: type(['author|editor', 'title', 'publisher', YEAR], 'volume series address edition month isbn doi url note'),
  inbook: type(['author|editor', 'title', 'chapter|pages', 'publisher', YEAR], 'booktitle volume series address edition doi note'),
  incollection: type(['author', 'title', 'booktitle', 'publisher', YEAR], 'editor volume series chapter pages address doi url note'),
  inproceedings: type(['author', 'title', 'booktitle', YEAR], 'editor volume series pages address organization publisher doi url note'),
  proceedings: type(['title', YEAR], 'editor volume series address publisher organization doi url note'),
  phdthesis: type(['author', 'title', 'school|institution', YEAR], 'address month type doi url note'),
  mastersthesis: type(['author', 'title', 'school|institution', YEAR], 'address month type doi url note'),
  thesis: type(['author', 'title', 'type', 'institution|school', YEAR], 'location month doi url note'),
  techreport: type(['author', 'title', 'institution', YEAR], 'type number address month doi url note'),
  report: type(['author', 'title', 'type', 'institution', YEAR], 'number location month doi url note'),
  manual: type(['title'], 'author organization address edition month year url note'),
  online: type(['author|editor', 'title', YEAR, 'url|doi|eprint'], 'urldate organization note'),
  unpublished: type(['author', 'title', 'note'], 'month year date url'),
  misc: type([], 'author title howpublished month year date url doi eprint note'),
  booklet: type(['title'], 'author howpublished address month year note'),
  conference: type(['author', 'title', 'booktitle', YEAR], 'editor pages publisher doi url note'),
  software: type(['author', 'title', YEAR], 'version organization url doi note'),
  dataset: type(['author', 'title', YEAR], 'publisher version url doi note'),
};
