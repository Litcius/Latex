import { describe, expect, it } from 'vitest';
import { parseBib, planZoteroAdd, planZoteroRefresh, type ZoteroSource } from '../src';

const item = (over: Partial<ZoteroSource> & { title?: string; extra?: string }): ZoteroSource => ({
  library: 'user', itemKey: 'AAAA1111', format: 'biblatex', citationKey: 'kim2019',
  bibtex: `@article{x,\n title = {${over.title ?? 'Lift'}},\n doi = {10.5555/lift},\n file = {/home/a/b.pdf},${over.extra ?? ''}\n}`,
  ...over,
});

describe('Zotero entries', () => {
  it('are never duplicated, and an edited one is not overwritten', () => {
    const mine = '@book{kim2019, title = {Another work}}\n';
    const first = planZoteroAdd(new Map([['refs.bib', mine]]), 'refs.bib', [item({}), item({})]);
    expect(first.keys).toEqual(['kim2019a', 'kim2019a']);
    const text = mine + first.append;
    expect(parseBib(text).entries).toHaveLength(2);
    expect(text).not.toContain('/home/');
    const files = new Map([['refs.bib', text]]);
    expect(planZoteroAdd(files, 'refs.bib', [item({})]).append).toBe('');

    const changed = item({ title: 'Lift, revised' });
    expect(planZoteroRefresh(files, [changed]).changes[0]!.status).toBe('updated');
    const edited = new Map([['refs.bib', text.replace('{Lift}', '{My own title}')]]);
    expect(planZoteroRefresh(edited, [changed]).changes[0]!.status).toBe('conflict');
    expect(planZoteroRefresh(edited, [item({})]).changes[0]!.status).toBe('current');
  });

  it('refuses what would smuggle in commands', () => {
    for (const bibtex of [
      '@article{a, title={\\input{/etc/passwd}}}',
      '@article{a, title={^^5cinput x}}',
      '@preamble{"\\def\\x{}"} @article{a, title={t}} @article{b, title={u}}',
      '@article{a, title={never closed',
    ]) {
      const plan = planZoteroAdd(new Map(), 'refs.bib', [item({ bibtex })]);
      expect([plan.append, plan.refused.length]).toEqual(['', 1]);
    }
  });
});
