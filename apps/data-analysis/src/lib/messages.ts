/**
 * Messages of the worker in Korean, chosen by their stable code (worker-protocol.md, section 12).
 * Values come from the details that travel with the message or, where the worker only writes them
 * into the text, from that text. An unknown code, another wording of a code or a missing value
 * gives the original English.
 */
import { language } from '../../../../src/i18n';
import { t } from '../i18n';
import { errorMessage, toBackendError } from '../platform/backend';

type Entry = [RegExp | null, string];
const one = (ko: string): Entry[] => [[null, ko]];
const from = (pattern: RegExp, ko: string): Entry[] => [[pattern, ko]];

export const KO: Record<string, Entry[]> = {
  'analysis.exact_fit': one('적합이 정확해 추정 불확도가 0입니다.'),
  'analysis.few_degrees_of_freedom': from(/^Only (?<dof>\d+)/, '잔차 자유도가 {dof}뿐입니다.'),
  'analysis.ill_conditioned': [
    [/strongly correlated/, '매개변수들이 강하게 상관되어 값이 잘 정해지지 않습니다.'],
    [/collinear/, '설명 변수가 거의 일차 종속이라 데이터가 조금만 바뀌어도 계수가 크게 달라질 수 있습니다.'],
  ],
  'analysis.invalid_weights': one('가중치와 표준편차 값은 양수여야 합니다.'),
  'analysis.missing_values': from(/set missing to 'exclude'/, "값이 없거나 유한하지 않은 행이 있습니다. 결측값 처리를 '제외'로 설정하세요."),
  'analysis.no_data': one('요약할 숫자 열이 없습니다.'),
  'analysis.predictor_uncertainty_ignored': one('설명 변수의 불확도는 사용하지 않고 정확한 값으로 다룹니다.'),
  'analysis.rank_deficient': from(/^'(?<term>[^']*)' is constant/, "'{term}' 항은 상수이거나 앞의 항들의 조합입니다."),
  'analysis.response_uncertainty_unused': one('반응 변수에 불확도가 있지만 가중치 없는 적합에서는 사용하지 않습니다.'),
  'analysis.rows_excluded': from(/^(?<count>\d+) rows/, '값이 없거나 유한하지 않은 {count}개 행을 제외했습니다.'),
  'analysis.small_expected_counts': from(/^(?<count>\d+) expected/, '기대 도수가 5 미만인 칸이 {count}개입니다.'),
  'analysis.too_few_points': [
    [/parameters need more than \d+ rows/, '매개변수가 {parameters}개이면 행이 그보다 많아야 합니다. 현재 {n}행입니다.'],
    [/^At least (?<minimum>\w+) values/, '값이 최소 {minimum}개 필요합니다.'],
  ],
  'analysis.zero_variance': from(/no spread/, '데이터(또는 집단 안)에 산포가 없어 통계량이 정의되지 않습니다.'),
  'analysis.zero_variance_response': one('반응 변수가 상수라서 R²가 정의되지 않습니다.'),
  'data.not_numeric': one("'{column}' 열은 {type} 형식이며 숫자가 아닙니다."),
  'data.unknown_column': one("'{column}'이라는 열이 없습니다."),
  'expression.row_error': from(/in (?<count>\d+) rows/, '{count}개 행에서 수식을 계산할 수 없어 결과가 결측입니다.'),
  'file.changed': one('파일 내용이 예상과 다릅니다. 그 사이에 바뀌었습니다.'),
  'file.exists': one('출력 파일이 이미 있습니다. 덮어쓰지 않습니다.'),
  'file.read': from(/cannot be read: (?<reason>.*)\.$/, '파일을 읽을 수 없습니다: {reason}'),
  'file.write': from(/cannot be written: (?<reason>.*)\.$/, '파일을 쓸 수 없습니다: {reason}'),
  'fit.at_bound': from(/^(?<names>.*) ended on a bound/, '{names}이(가) 경계값에서 끝나 공분산과 구간이 유효하지 않습니다.'),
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
  'import.blank_lines': one('내용이 없는 빈 줄이 {count}개 있습니다.'),
  'import.cell_errors': one('일부 셀에 스프레드시트 오류가 있습니다.'),
  'import.column_renamed': from(/^Column (?<index>\d+) is named '(?<name>.*)'\.$/, "{index}번째 열의 이름을 '{name}'(으)로 했습니다."),
  'import.comments': from(/^(?<count>\d+) leading lines start with '(?<prefix>.*)'/, "처음 {count}줄은 '{prefix}'로 시작합니다."),
  'import.decimal_mixed': one('소수점과 소수 쉼표가 섞여 있습니다.'),
  'import.decimal_or_delimiter': one('정수 열 두 개일 수도, 소수 쉼표를 쓴 열 하나일 수도 있습니다.'),
  'import.decimal_or_thousands': one('쉼표가 천 단위 구분 기호일 수 있습니다. 소수 쉼표로 읽었습니다.'),
  'import.delimiter_ambiguous': one('이 파일에 맞는 구분 문자가 여러 개입니다.'),
  'import.delimiter_uncertain': one('어떤 구분 문자로도 행이 일정하게 나뉘지 않습니다.'),
  'import.empty': one('데이터가 없습니다.'),
  'import.empty_rows': one('시트의 빈 행은 가져오지 않았습니다.'),
  'import.encoding': one('인코딩을 확인할 수 없거나 파일이 맞지 않습니다. 직접 선택하세요.'),
  'import.encoding_guess': [
    [/CP949/, 'UTF-8이 아닙니다. CP949로 읽을 수 있습니다.'],
    [/; (?<name>\S+) is a guess/, '바이트 순서 표시가 없어 {name}(으)로 추정했습니다.'],
  ],
  'import.formula_without_value': one('저장된 결과가 없는 수식은 결측으로 읽습니다.'),
  'import.header_uncertain': one('모든 열이 텍스트라 첫 행이 머리글인지 확실하지 않습니다.'),
  'import.possible_missing_token': one("'{column}' 열에 결측을 뜻할 수 있는 값이 있습니다."),
  'import.quoted_comma': one('따옴표 안의 값에 숫자 사이 쉼표가 있습니다.'),
  'import.rows_excluded': from(/^(?<count>\d+) rows/, '필드 수가 맞지 않는 {count}개 행을 제외했습니다.'),
  'import.sheet': one('통합 문서에 시트가 여러 개 있습니다.'),
  'import.units_row': one('둘째 행이 단위 행처럼 보입니다.'),
  'import.unknown_sheet': from(/no sheet '(?<sheet>.*)'\.$/, "'{sheet}' 시트가 없습니다."),
  'import.values_set_missing': from(/: (?<count>\d+) values that are not (?<kind>\w+)/, "'{column}' 열에서 {kind} 형식이 아닌 값 {count}개를 결측으로 읽었습니다."),
  'limit.file_size': one('파일이 너무 큽니다.'),
  'limit.memory': one('이 작업을 하기에 메모리가 부족합니다.'),
  'limit.table': from(/too large|Too many/, '표가 처리할 수 있는 크기를 넘습니다.'),
  'pipeline.column_exists': from(/named '(?<column>[^']*)' already exists/, "'{column}' 열이 이미 있습니다."),
  'pipeline.duplicate_x': from(/^'(?<column>[^']*)'/, "'{column}'에 중복 값이 있습니다. 먼저 집계하세요."),
  'pipeline.kept_undefined': from(/^(?<count>\d+) rows/, '조건을 정할 수 없는 {count}개 행을 남겼습니다.'),
  'pipeline.missing_predicate': one('일부 행에서 조건을 정할 수 없습니다. 남길지 제거할지 지정하세요.'),
  'pipeline.missing_skipped': from(/^'(?<column>[^']*)' ignores (?<count>\d+)/, "'{column}'은(는) 결측이거나 유한하지 않은 값 {count}개를 무시했습니다."),
  'pipeline.multiple_matches': one('여러 행과 일치하는 행이 있어 반복되었습니다.'),
  'pipeline.no_extrapolation': from(/^'(?<column>[^']*)': (?<count>\d+)/, "'{column}': 데이터 범위 밖의 {count}개 점은 결측입니다."),
  'pipeline.no_values': from(/^'(?<column>[^']*)' has no values/, "'{column}'에 값이 없습니다."),
  'pipeline.rows_renumbered': [
    [/groups/, '행이 처음 나타난 순서의 그룹으로 바뀌었습니다.'],
    [/resampling/, '행이 다시 표본화한 점으로 바뀌었습니다(선형 보간).'],
  ],
  'pipeline.still_missing': from(/^'(?<column>[^']*)': (?<count>\d+)/, "'{column}': {count}개 값은 여전히 결측입니다."),
  'pipeline.uncertainty_dropped': from(/^'(?<column>[^']*)' no longer/, "'{column}'의 불확도 열이 더는 없습니다."),
  'pipeline.uncertainty_not_propagated': from(/to '(?<column>[^']*)'/, "'{column}'에는 불확도를 전파하지 않습니다."),
  'pipeline.unknown_input': from(/named '(?<name>[^']*)'/, "'{name}' 입력이 지정되지 않았습니다."),
  'pipeline.unused_right_rows': from(/^(?<count>\d+) rows of '(?<name>[^']*)'/, "'{name}'의 {count}개 행은 사용되지 않았습니다."),
  'pipeline.zero_variance': one('산포가 0이라 처리할 수 없습니다.'),
  'plot.band_cut': one('띠의 일부가 0 이하가 되어 그 부분은 그리지 않았습니다.'),
  'plot.empty_cells': one('값이 없는 격자점 {count}개는 비워 두었습니다.'),
  'plot.error_bar_cut': one('오차 막대 {count}개가 0 이하에 닿아 로그 축에서 잘렸습니다.'),
  'plot.font': [
    [/not installed/, '지정한 글꼴이 설치되어 있지 않습니다.'],
    [/cannot be read/, '글꼴 파일을 읽을 수 없습니다.'],
  ],
  'plot.math': one('라벨에 지원하지 않는 수식이 있습니다.'),
  'plot.missing_glyphs': one('일부 문자를 그릴 수 있는 글꼴이 없습니다: {characters}'),
  'plot.no_contours': one('데이터 범위 안에 등고선 값이 없습니다.'),
  'plot.no_data': one('그릴 데이터가 없습니다.'),
  'plot.non_positive_on_log': from(/^(?<count>\d+) points/, "로그 축에 0 이하인 점이 {count}개 있습니다. '제외'를 선택하거나 선형 축을 사용하세요."),
  'plot.out_of_range': from(/^(?<count>\d+) values of series (?<series>\d+) in panel (?<panel>\d+)/, '{panel}번 패널 {series}번 계열의 값 {count}개가 축 범위 밖이라 보이지 않습니다.'),
  'plot.pgfplots_unicode': one('이 라벨을 조판하려면 XeLaTeX 또는 LuaLaTeX와 알맞은 글꼴이 필요합니다(한글은 kotex).'),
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

/** A warning of a result, which may be a plain sentence. */
export const warningText = (w: unknown): string =>
  (typeof w === 'string' ? w : say((w as { code?: string }).code, (w as { message: string }).message, w as object));

/** A failure for the reader: translated if it is the worker's, with the file lines it names. */
export function explain(e: unknown): string {
  const error = toBackendError(e);
  const d = error.detail as { workerCode?: string; lines?: number[]; issues?: { lines?: number[] }[]; rows?: { line?: number }[] } | undefined;
  const text = d?.workerCode ? say(d.workerCode, error.message, d) : errorMessage(error);
  const lines = d?.lines ?? d?.issues?.flatMap((i) => i.lines ?? []) ?? (Array.isArray(d?.rows) ? d.rows.flatMap((r) => (r.line ? [r.line] : [])) : []);
  return lines.length ? `${text} ${listed(lines)}` : text;
}
