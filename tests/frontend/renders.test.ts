import { describe, expect, it, vi } from 'vitest';
import { onRenders, type RenderState, renderStates, reportRender } from '../../src/qa/renders';

const table = (line: number): RenderState => ({ kind: 'table', line, source: 'x'.repeat(200), state: 'rendered', reason: null });

describe('render states', () => {
  it('lists what is reported by line, cut short, and reads the line when asked', () => {
    let line = 9;
    reportRender('b', table(5));
    reportRender('a', { ...table(0), get line() { return line; } });
    expect(renderStates().map((s) => s.line)).toEqual([5, 9]);
    line = 2;
    expect(renderStates().map((s) => s.line)).toEqual([2, 5]);
    expect(renderStates()[0]!.source).toHaveLength(120);
    reportRender('a', null);
    reportRender('b', null);
    expect(renderStates()).toEqual([]);
  });

  it('tells listeners of changes only, and keeps a failing one to itself', () => {
    const heard = vi.fn(() => { throw new Error('listener'); });
    const off = onRenders(heard);
    reportRender('a', table(1));
    reportRender('a', table(1));
    reportRender('a', { ...table(1), state: 'source', reason: 'failed', message: 'why' });
    reportRender('a', null);
    reportRender('a', null);
    expect(heard).toHaveBeenCalledTimes(3);
    off();
    reportRender('a', table(1));
    reportRender('a', null);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
