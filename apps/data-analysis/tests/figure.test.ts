import { afterEach, describe, expect, it } from 'vitest';
import { useSettings } from '../../../src/state/settings';
import { droppedBy, fromConfig, newFigure, newSeries, toConfig, withLayout } from '../src/lib/figure';
import { say } from '../src/lib/messages';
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
    useSettings.setState({ language: 'en' });
    expect(say('plot.no_data', 'There is nothing to count.')).toBe('There is nothing to count.');
  });
});
