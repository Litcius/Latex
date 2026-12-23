/**
 * Messages of the worker in Korean, chosen by their stable code (worker-protocol.md, section 12).
 * Values come from the details that travel with the message or, where the worker only writes them
 * into the text, from that text. An unknown code, another wording of a code or a missing value
 * gives the original English.
 */
import { language, tMessage } from '../../../../src/i18n';
import { t } from '../i18n';
import { toBackendError } from '../platform/backend';
import type { TableLimitDetail } from '../platform/types';
import { TEXT_KO } from './texts.ko';

type Entry = [RegExp | null, string];
const one = (ko: string): Entry[] => [[null, ko]];
const from = (pattern: RegExp, ko: string): Entry[] => [[pattern, ko]];

export const KO: Record<string, Entry[]> = {
  'analysis.invalid_weights': one('가중치와 표준편차 값은 양수여야 합니다.'),
  'analysis.missing_values': from(/set missing to 'exclude'/, "값이 없거나 유한하지 않은 행이 있습니다. 결측값 처리를 '제외'로 설정하세요."),
  'analysis.no_data': one('요약할 숫자 열이 없습니다.'),
  'analysis.rank_deficient': from(/^'(?<term>[^']*)' is constant/, "'{term}' 항은 상수이거나 앞의 항들의 조합입니다."),
  'analysis.too_few_points': [
    [/parameters need more than \d+ rows/, '매개변수가 {parameters}개이면 행이 그보다 많아야 합니다. 현재 {n}행입니다.'],
    [/^At least (?<minimum>\w+) values/, '값이 최소 {minimum}개 필요합니다.'],
  ],
  'analysis.zero_variance': from(/no spread/, '데이터(또는 집단 안)에 산포가 없어 통계량이 정의되지 않습니다.'),
  'data.not_numeric': one("'{column}' 열은 {type} 형식이며 숫자가 아닙니다."),
  'data.unknown_column': one("'{column}'이라는 열이 없습니다."),
  'file.changed': one('파일 내용이 예상과 다릅니다. 그 사이에 바뀌었습니다.'),
  'file.exists': one('출력 파일이 이미 있습니다. 덮어쓰지 않습니다.'),
  'file.read': from(/cannot be read: (?<reason>.*)\.$/, '파일을 읽을 수 없습니다: {reason}'),
  'file.write': from(/cannot be written: (?<reason>.*)\.$/, '파일을 쓸 수 없습니다: {reason}'),
  'fit.domain': one('이 모형은 설명 변수가 양수여야 합니다.'),
  'fit.failed': one('이 시작값에서는 계산을 진행할 수 없습니다.'),
  'fit.invalid_start': one('시작값에서 모형이 모든 행에 대해 유한하지 않습니다.'),
  'fit.no_start': one("이 데이터로는 시작값을 정할 수 없습니다. 시작값을 직접 입력하세요."),
  'fit.not_converged': from(/did not converge: (?<reason>.*)\. No result/, '적합이 수렴하지 않아 결과가 없습니다({reason}).'),
  'fit.unidentifiable': [
    [/parameter '(?<name>[^']*)'/, "데이터로는 매개변수 '{name}'을(를) 정할 수 없습니다."],
    [/all parameters separately/, '데이터로는 모든 매개변수를 따로 정할 수 없습니다.'],
  ],
  'import.ambiguous': one('파일을 여러 방식으로 읽을 수 있습니다. 읽는 방법을 지정하세요.'),
  'import.bad_rows': [
    [/^(?<count>\d+) rows do not have (?<width>\d+) fields/, '{count}개 행의 필드 수가 {width}개가 아닙니다.'],
    [/units row/, '단위 행의 필드 수가 맞지 않습니다.'],
  ],
  'import.bad_values': from(/has (?<count>\d+) values that are not (?<kind>\w+)/, "'{column}' 열에 {kind} 형식이 아닌 값이 {count}개 있습니다."),
  'import.binary': one('NUL 문자가 있는 파일입니다. 텍스트 표가 아닙니다.'),
  'import.empty': one('데이터가 없습니다.'),
  'import.encoding': one('인코딩을 확인할 수 없거나 파일이 맞지 않습니다. 직접 선택하세요.'),
  'import.encoding_guess': [
    [/CP949/, 'UTF-8이 아닙니다. CP949로 읽을 수 있습니다.'],
    [/; (?<name>\S+) is a guess/, '바이트 순서 표시가 없어 {name}(으)로 추정했습니다.'],
  ],
  'import.unknown_sheet': from(/no sheet '(?<sheet>.*)'\.$/, "'{sheet}' 시트가 없습니다."),
  'plot.density_log_axis': one('점 밀도는 선형 축에서만 그릴 수 있습니다.'),
  'plot.density_conflict': one('한 패널에는 열지도, 등고선, 점 밀도 중 하나만 그릴 수 있습니다.'),
  'plot.density_pgfplots': one('점 밀도 그림은 pgfplots로 저장할 수 없습니다.'),
  'limit.plot': [
    [/too many points/, '그림의 점이 너무 많습니다(최대 {maxPoints}개). 파이프라인에서 집계하거나 다시 표본화하거나 히스토그램을 사용하세요.'],
    [/raster/, '래스터 이미지가 너무 큽니다. DPI나 크기를 줄이세요.'],
  ],
  'limit.file_size': one('파일이 너무 큽니다.'),
  'limit.memory': one('이 작업을 하기에 메모리가 부족합니다.'),
  'limit.table': from(/too large|Too many/, '표가 처리할 수 있는 크기를 넘습니다.'),
  'pipeline.column_exists': from(/named '(?<column>[^']*)' already exists/, "'{column}' 열이 이미 있습니다."),
  'pipeline.duplicate_x': from(/^'(?<column>[^']*)'/, "'{column}'에 중복 값이 있습니다. 먼저 집계하세요."),
  'pipeline.missing_predicate': one('일부 행에서 조건을 정할 수 없습니다. 남길지 제거할지 지정하세요.'),
  'pipeline.no_values': from(/^'(?<column>[^']*)' has no values/, "'{column}'에 값이 없습니다."),
  'pipeline.rows_renumbered': [
    [/groups/, '행이 처음 나타난 순서의 그룹으로 바뀌었습니다.'],
    [/resampling/, '행이 다시 표본화한 점으로 바뀌었습니다(선형 보간).'],
  ],
  'pipeline.unknown_input': from(/named '(?<name>[^']*)'/, "'{name}' 입력이 지정되지 않았습니다."),
  'pipeline.zero_variance': one('산포가 0이라 처리할 수 없습니다.'),
  'plot.font': [
    [/not installed/, '지정한 글꼴이 설치되어 있지 않습니다.'],
    [/cannot be read/, '글꼴 파일을 읽을 수 없습니다.'],
  ],
  'plot.math': one('라벨에 지원하지 않는 수식이 있습니다.'),
  'plot.missing_glyphs': one('일부 문자를 그릴 수 있는 글꼴이 없습니다: {characters}'),
  'plot.no_data': one('그릴 데이터가 없습니다.'),
  'plot.non_positive_on_log': from(/^(?<count>\d+) points/, "로그 축에 0 이하인 점이 {count}개 있습니다. '제외'를 선택하거나 선형 축을 사용하세요."),
  'plot.unit_mismatch': one('한 축에 서로 다른 단위가 섞여 있습니다.'),
  'runtime.missing_dependency': from(/loaded: (?<name>.*)\.$/, '필요한 패키지를 불러올 수 없습니다: {name}'),
  'unit.incompatible': from(/^'(?<source>[^']*)'.*to '(?<target>[^']*)'/, "'{source}'은(는) '{target}'(으)로 변환할 수 없습니다."),
  'unit.missing': from(/^'(?<column>[^']*)' has no unit/, "'{column}'에 단위가 없습니다. 원래 단위를 입력하세요."),
  'unit.unknown': one("알 수 없는 단위 '{unit}'입니다."),
  'values.duplicate_macro': one('두 값이 같은 매크로를 정의합니다.'),
  'values.name': one("매크로 이름은 영문자 1~64자이며 'end'로 시작할 수 없습니다."),
  'values.non_finite': one('유한하지 않은 수는 값으로 쓸 수 없습니다.'),
};

export function say(code: string | undefined, message: string, details: object = {}): string {
  if (language() !== 'ko' || !code || !Object.hasOwn(KO, code)) return message;
  for (const [pattern, text] of KO[code]!) {
    const found = pattern ? pattern.exec(message) : null;
    if (pattern && !found) continue;
    const values = { ...details, ...found?.groups } as Record<string, unknown>;
    let missing = false;
    const filled = text.replace(/\{(\w+)\}/g, (_, name: string) => {
      const v = values[name];
      if (typeof v !== 'string' && typeof v !== 'number') missing = true;
      return String(v);
    });
    if (!missing) return filled;
  }
  return message;
}

export const listed = (lines: number[]) => t('Lines: {lines}', { lines: lines.slice(0, 20).join(', ') + (lines.length > 20 ? ', …' : '') });

/** The sentence of a text code in the chosen language; the English given if the code or a value is missing. */
export function coded(code: unknown, english: string, fields: object = {}): string {
  if (language() !== 'ko' || typeof code !== 'string' || !Object.hasOwn(TEXT_KO, code)) return english;
  let missing = false;
  const values = fields as Record<string, unknown>;
  const filled = TEXT_KO[code]!.replace(/\{(\w+)\}/g, (_, name: string) => {
    let v = values[name];
    // the failure inside an expression has a code of its own
    if (name === 'error' && typeof v === 'string') v = coded(values.errorCode, v, values);
    if (Array.isArray(v)) v = v.join(', ');
    if (typeof v !== 'string' && typeof v !== 'number') missing = true;
    return String(v);
  });
  return missing ? english : filled;
}

/** A warning or issue of a result, which may be a plain sentence (with its code beside it). */
export function warningText(w: unknown, code?: string): string {
  if (typeof w === 'string') return coded(code, w);
  const warning = w as { code?: string; messageCode?: string; message: string };
  return coded(warning.messageCode ?? warning.code, say(warning.code, warning.message, warning), warning);
}

export type LargeTable = TableLimitDetail & { confirmable: boolean; rows: number; columns: number; cells: number; estimatedMemoryBytes: number };

/** The worker's refusal of a table over the usual size; other table limits only show their message. */
export function largeTable(e: unknown): LargeTable | null {
  const d = toBackendError(e).detail as Partial<TableLimitDetail> | undefined;
  return d?.workerCode === 'limit.table' && typeof d.confirmable === 'boolean' ? d as LargeTable : null;
}

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`);

/** What the user is told before a large table is loaded. */
export const largeText = (table: LargeTable): string => [
  t('This is a large table: {cells} cells ({rows} rows × {columns} columns).', { cells: table.cells.toLocaleString(), rows: table.rows.toLocaleString(), columns: table.columns }),
  t('Estimated memory: {size}.', { size: size(table.estimatedMemoryBytes) }),
  table.availableMemoryBytes != null ? t('Available now: {size}.', { size: size(table.availableMemoryBytes) })
    : table.totalMemoryBytes != null ? t('This computer has {size}.', { size: size(table.totalMemoryBytes) }) : '',
  t('Analyses may be slow and can run out of memory. All of the table is read; nothing is left out.'),
].filter(Boolean).join(' ');

/** A failure for the reader: translated if it is the worker's, with the file lines it names. */
export function explain(e: unknown): string {
  const error = toBackendError(e);
  const d = error.detail as { reason?: string; workerCode?: string; reasonCode?: string; lines?: number[]; issues?: { lines?: number[] }[]; rows?: { line?: number }[] } | undefined;
  // the host's own sentences are in Litcius TeX's table
  let text = d?.workerCode ? say(d.workerCode, error.message, d) : tMessage(error.message);
  if (!d?.workerCode && typeof error.detail === 'string' && error.detail) text = `${text} (${error.detail})`;
  if (d?.reason === 'workerCrashed') text = t('The calculation program stopped unexpectedly, possibly because the computer ran out of memory. Nothing was published; it starts again with the next request.');
  // why a fit did not converge has its own code
  if (d?.reasonCode && language() === 'ko') text = t('The fit did not converge, so there is no result: {reason}', { reason: coded(d.reasonCode, error.message) });
  const lines = d?.lines ?? d?.issues?.flatMap((i) => i.lines ?? []) ?? (Array.isArray(d?.rows) ? d.rows.flatMap((r) => (r.line ? [r.line] : [])) : []);
  return lines.length ? `${text} ${listed(lines)}` : text;
}
