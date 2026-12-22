import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ko } from '../src/ko';
import { OPERATIONS } from '../src/lib/steps';
import { idFrom, macroProblem, proposeMacro, show, validId } from '../src/lib/values';
import { ticks } from '../src/views/ResidualPlot';

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)]));

describe('names', () => {
  it('makes a valid identifier from any file name', () => {
    for (const name of ['Lift Data (v2).CSV', '측정.csv', '___.txt', 'a.b.xlsx']) expect(validId(idFrom(name))).toBe(true);
    expect(validId('Upper')).toBe(false);
    expect(validId('.hidden')).toBe(false);
  });
  it('says what is wrong with a macro name', () => {
    expect(macroProblem('slope2', ['slope2'])).toBe('letters');
    expect(macroProblem('endValue', ['endValue'])).toBe('end');
    expect(macroProblem('a', ['a', 'a'])).toBe('duplicate');
    expect(macroProblem('liftSlope', ['liftSlope'])).toBeNull();
    expect(proposeMacro('coefficient:alpha_2', '')).toBe('alpha');
  });
});

describe('display', () => {
  it('shortens numbers without inventing digits', () => {
    expect(show(0.106428571428)).toBe('0.106429');
    expect(show(4)).toBe('4');
    expect(show(undefined)).toBe('—');
    expect(show({ $float: 'Infinity' } as unknown as number)).toBe('Infinity');
  });
  it('chooses round ticks inside the range', () => {
    expect(ticks(-0.03, 0.03)).toEqual([-0.02, 0, 0.02]);
    expect(ticks(5, 5).length).toBeLessThan(10);
  });
});

describe('steps', () => {
  it('covers every operation of the worker schema', () => {
    const schema = JSON.parse(readFileSync(join(import.meta.dirname, '../../../worker/litcius_worker/pipeline.schema.json'), 'utf8')) as {
      properties: { steps: { items: { oneOf: { properties: Record<string, { const?: string }> }[] } } };
    };
    const variants = schema.properties.steps.items.oneOf;
    expect(Object.keys(OPERATIONS).sort()).toEqual(variants.map((v) => v.properties.op!.const!).sort());
    for (const variant of variants) {
      const operation = OPERATIONS[variant.properties.op!.const!]!;
      const known = Object.keys(variant.properties).filter((k) => !['op', 'id', 'enabled'].includes(k)).sort();
      expect(operation.fields.map((f) => f.key).sort(), variant.properties.op!.const).toEqual(known);
    }
  });
});

describe('translation', () => {
  it('keeps the same parameters in Korean and has no unused entries', () => {
    const code = sources(join(import.meta.dirname, '../src')).filter((f) => !f.endsWith('ko.ts')).map((f) => readFileSync(f, 'utf8')).join('\n');
    const parameters = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    for (const [key, value] of Object.entries(ko)) {
      expect(parameters(value), key).toEqual(parameters(key));
      expect(value.trim(), key).not.toBe('');
      expect(code.includes(key.replace(/\|type$/, '')), `unused: ${key}`).toBe(true);
    }
  });
});
