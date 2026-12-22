/// <reference types="node" />
/** The `trim` the figure designer writes, checked against what pdfLaTeX actually cuts. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bpSize, readPng, trimFromCrop } from '../../src/features/figure/image';

const available = spawnSync('pdflatex', ['--version']).status === 0 && spawnSync('pdftoppm', ['-v']).status === 0;

/** 80 x 60 px at 144 dpi (40 x 30 bp): red except a blue bottom-right quarter. */
function quadrants(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let c = ~0;
    for (const byte of body) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(~c >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(80, 0);
  head.writeUInt32BE(60, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(5669, 0);
  phys.writeUInt32BE(5669, 4);
  phys[8] = 1;
  const lines = Array.from({ length: 60 }, (_, y) => Buffer.from([0, ...Array.from({ length: 80 }, (_, x) => (x >= 40 && y >= 30 ? [0, 0, 255] : [255, 0, 0])).flat()]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('pHYs', phys), chunk('IDAT', deflateSync(Buffer.concat(lines))), chunk('IEND', Buffer.alloc(0))]);
}

describe.skipIf(!available)('trim against pdfLaTeX', () => {
  it.each(['png', 'pdf'])('cuts the left and top halves of a %s, leaving the bottom-right quarter', (kind) => {
    const dir = mkdtempSync(join(tmpdir(), 'litcius-trim-'));
    const run = (name: string, source: string, engine = 'pdflatex') => {
      writeFileSync(join(dir, name), source);
      const result = spawnSync(engine, ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', name], { cwd: dir, encoding: 'utf8' });
      expect(result.status, result.stdout).toBe(0);
      return result.stdout;
    };
    try {
      const image = quadrants();
      writeFileSync(join(dir, 'q.png'), image);
      const size = bpSize(readPng(image)!);
      expect(size.width).toBeCloseTo(40, 0);
      // a PDF of the same picture, whose page is its size in bp
      if (kind === 'pdf') {
        run('q.tex', '\\pdfoutput=1\\pdfpagewidth=40bp\\pdfpageheight=30bp\\pdfhorigin=0bp\\pdfvorigin=0bp\\pdfximage width 40bp height 30bp{q.png}\\shipout\\hbox{\\pdfrefximage\\pdflastximage}\\bye', 'pdftex');
      }
      const trim = trimFromCrop({ left: 0.5, top: 0.5, right: 0, bottom: 0 }, size)!;
      const log = run('t.tex', `\\documentclass{article}\\usepackage{graphicx}\\pagestyle{empty}\\begin{document}\\setbox0=\\hbox{\\includegraphics[trim=${trim},clip]{q.${kind}}}\\typeout{SIZE=\\the\\wd0,\\the\\ht0}\\noindent\\usebox0\\end{document}`);
      const [, width, height] = /SIZE=([\d.]+)pt,([\d.]+)pt/.exec(log)!;
      expect(Number(width)).toBeCloseTo(20 * 72.27 / 72, 0);
      expect(Number(height)).toBeCloseTo(15 * 72.27 / 72, 0);
      expect(spawnSync('pdftoppm', ['-r', '72', '-singlefile', 't.pdf', 'page'], { cwd: dir }).status).toBe(0);
      const ppm = readFileSync(join(dir, 'page.ppm'));
      const start = ppm.indexOf('255\n') + 4;
      let red = 0;
      let blue = 0;
      for (let i = start; i + 2 < ppm.length; i += 3) {
        if (ppm[i]! > 200 && ppm[i + 1]! < 60 && ppm[i + 2]! < 60) red++;
        if (ppm[i]! < 60 && ppm[i + 1]! < 60 && ppm[i + 2]! > 200) blue++;
      }
      expect(blue).toBeGreaterThan(200);
      expect(red).toBeLessThan(blue / 10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
