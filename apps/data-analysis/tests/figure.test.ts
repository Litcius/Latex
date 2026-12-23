import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { useSettings } from '../../../src/state/settings';
import { asDensity, droppedBy, fromConfig, newFigure, newSeries, toConfig, withLayout } from '../src/lib/figure';
import { say, warningText } from '../src/lib/messages';
import { TEXT_KO } from '../src/lib/texts.ko';
import { parseParameters, testSpec } from '../src/views/Inference';

const columns = { all: ['t', 'y', 'name'], numeric: ['t', 'y'] };

describe('figure configuration', () => {
  it('places panels, leaves empty ones out and reads back what it wrote', () => {
    expect(toConfig(newFigure())).toBeNull();
    const figure = withLayout(newFigure(), 2, 2);
    figure.panels[3] = { x: { label: '', scale: 'log' }, series: [newSeries('scatter', 'run', columns)] };
    const config = toConfig(figure) as { panels: { row: number; column: number; x: object }[] };
    expect(config.panels).toHaveLength(1);
    expect(config.panels[0]).toMatchObject({ row: 1, column: 1, x: { scale: 'log' } });
    expect(config.panels[0]!.x).not.toHaveProperty('label');
    const again = fromConfig(JSON.stringify(config));
    expect(again.panels[3]!.series).toEqual([{ type: 'scatter', data: 'run', x: 't', y: 'y' }]);
    expect(toConfig(again)).toEqual(config);
  });

  it('adds up what box plots report per column', () => {
    const report = { panel: 1, series: 1, type: 'box', plotted: 4, dropped: { 'a: missing': { count: 2 }, 'b: missing': { count: 1 } } };
    expect(droppedBy(report, 'missing')).toBe(3);
    expect(droppedBy(report, 'nonFinite')).toBe(0);
  });
});

describe('test and fit settings', () => {
  it('reads parameters with starts and bounds', () => {
    expect(parseParameters('a=1, b=0.5[0;2], c')).toEqual([{ name: 'a', start: 1 }, { name: 'b', start: 0.5, min: 0, max: 2 }, { name: 'c' }]);
  });
  it('gives nothing until a test has what it needs', () => {
    const form = { test: 't_paired' as const, column: 'y', columns: ['t'], group: '', layout: 'group' as const, mu: '', alternative: 'two-sided', equalVariances: false, method: 'shapiro' as const, expected: '' };
    expect(testSpec(form, 0.95)).toBeNull();
    expect(testSpec({ ...form, columns: ['t', 'y'] }, 0.95)).toEqual({ test: 't_paired', confidence: 0.95, alternative: 'two-sided', columns: ['t', 'y'] });
  });
});

describe('worker messages', () => {
  const language = useSettings.getState().language;
  afterEach(() => useSettings.setState({ language }));
  it('translates by code and keeps the English of what it does not know', () => {
    useSettings.setState({ language: 'ko' });
    expect(say('data.unknown_column', "There is no column named 'z'.", { column: 'z' })).toBe("'z'이라는 열이 없습니다.");
    expect(say('plot.non_positive_on_log', '3 points are zero or negative on a log axis.')).toContain('3개');
    expect(say('import.encoding_guess', 'No byte order mark; utf-16 is a guess.')).toContain('utf-16');
    expect(say('new.code', 'Something new.')).toBe('Something new.');
    expect(say('data.unknown_column', 'Reworded.')).toBe('Reworded.');
    expect(say('constructor', 'x')).toBe('x');
    expect(warningText({ code: 'analysis.ill_conditioned', messageCode: 'fit.ill_conditioned', message: 'x' })).toContain('매개변수');
    expect(warningText({ code: 'expression.row_error', message: 'x', count: 2, error: 'division by zero', errorCode: 'expression_error.division_by_zero' })).toContain('0으로 나눔');
    expect(warningText({ code: 'analysis.rows_excluded', message: 'No count here.' })).toBe('No count here.');
    expect(warningText('Plain.', 'unknown.code')).toBe('Plain.');
    useSettings.setState({ language: 'en' });
    expect(say('plot.no_data', 'There is nothing to count.')).toBe('There is nothing to count.');
  });
});

describe('worker text codes', () => {
  it('has Korean, with the same placeholders, for every code of the worker', () => {
    const source = readFileSync(join(import.meta.dirname, '../../../worker/litcius_worker/texts.py'), 'utf8');
    const block = source.slice(source.indexOf('TEXTS = {'), source.indexOf('\n}\n'));
    const texts = [...block.matchAll(/^ {4}"([\w.]+)": ((?:\s*"(?:[^"\\]|\\.)*")+)/gm)]
      .map((m) => [m[1]!, [...m[2]!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((p) => p[1]).join('')] as const);
    expect(texts.length).toBeGreaterThan(100);
    const parameters = (s: string) => [...new Set([...s.matchAll(/\{\w+\}/g)].map((m) => m[0]))].sort();
    for (const [code, english] of texts) {
      expect(TEXT_KO[code], code).toBeTruthy();
      expect(parameters(TEXT_KO[code]!), code).toEqual(parameters(english));
    }
  });
});

describe('turning a refused series into a density', () => {
  it('counts panels as they were sent, without the empty ones', () => {
    const figure = withLayout(newFigure(), 1, 2);
    figure.panels[1] = { series: [{ type: 'scatter', data: 'd', x: 'a', y: 'b', style: { marker: 'o' } }] };
    expect(asDensity(figure, 0, 0).panels[1]!.series[0]).toEqual({ type: 'density', data: 'd', x: 'a', y: 'b' });
  });
});
