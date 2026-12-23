import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TexNeeded } from '../../src/features/build/TexNeeded';
import { buildReport, redact } from '../../src/lib/report';
import { setPlatform } from '../../src/platform/platform';
import type { Platform } from '../../src/platform/platform';

describe('problem report', () => {
  it('leaves out document text, user names, tokens and addresses', () => {
    const out = buildReport({
      version: '0.1.0', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64) Edg/140.0',
      toolchain: { distribution: 'MiKTeX', tools: [{ name: 'pdflatex', path: 'C:\\Users\\Kim Minsu\\AppData\\pdflatex.exe', version: 'MiKTeX-pdfTeX 4.1' }] },
      lastError: 'Cannot read C:\\Users\\Kim Minsu\\Documents\\paper\\a.tex (kim minsu@example.org, ghp_abcdefghijklmnopqrstuvwxyz012345)',
      buildProblem: null, build: null, root: 'C:\\Users\\Kim Minsu\\Documents\\paper',
      log: [
        'This is pdfTeX (C:/Users/Kim Minsu/Documents/paper/main.tex)',
        '! Undefined control sequence.', 'l.12 our secret result is \\foo',
        'Overfull \\hbox in paragraph at lines 3--4', '[]\\OT1/cmr/m/n/10 the unpublished sentence',
        "LaTeX Warning: Reference `sec:our-finding' on page 1 undefined.",
      ].join('\n'),
    });
    for (const secret of [/minsu/i, /secret result/, /unpublished/, /our-finding/, /ghp_/, /example\.org/]) expect(out).not.toMatch(secret);
    expect(out).toContain('<project>');
    expect(out).toContain('l.12 [text left out]');
    expect(out).toContain('MiKTeX-pdfTeX 4.1');
    expect(redact('/home/jlee/x and /Users/jlee/y, jlee', null)).toBe('<home>/x and <home>/y, <user>');
  });
});

describe('a computer without TeX', () => {
  it('says so with links, and finds TeX installed afterwards without a restart', async () => {
    let installed = false;
    setPlatform({
      backend: { call: async () => ({ distribution: null, tools: [{ name: 'latexmk', path: '/usr/bin/latexmk', version: null }, { name: 'pdflatex', path: installed ? '/x' : null, version: null }] }) },
    } as unknown as Platform);
    render(<TexNeeded />);
    expect(await screen.findByRole('alert')).toSatisfy((e: HTMLElement) => ['TeX is needed', 'tug.org/texlive', 'miktex.org'].every((s) => e.textContent.includes(s)));
    installed = true;
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await expect.poll(() => screen.queryByRole('alert')).toBeNull();
  });
});
