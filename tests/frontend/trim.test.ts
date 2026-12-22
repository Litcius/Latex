/// <reference types="node" />
/** The `trim` the figure designer writes, checked against what pdfLaTeX actually cuts. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { bpSize, readJpeg, readPng, trimFromCrop } from '../../src/features/figure/image';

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

/** Replaces the JFIF header pdftoppm wrote by the variant under test. */
function jpegVariant(jpeg: Buffer, kind: string): Buffer {
  expect(jpeg.subarray(6, 10).toString()).toBe('JFIF');
  const end = 4 + jpeg.readUInt16BE(4);
  const bare = Buffer.concat([jpeg.subarray(0, 2), jpeg.subarray(end)]);
  const jfif = (unit: number, x: number, y: number) => {
    const head = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, unit, 0, 0, 0, 0, 0, 0]);
    head.writeUInt16BE(x, 12);
    head.writeUInt16BE(y, 14);
    return head;
  };
  const exif = (little: boolean, unit: number, dpi: number) => {
    const tiff = Buffer.alloc(66);
    const u16 = (v: number, at: number) => (little ? tiff.writeUInt16LE(v, at) : tiff.writeUInt16BE(v, at));
    const u32 = (v: number, at: number) => (little ? tiff.writeUInt32LE(v, at) : tiff.writeUInt32BE(v, at));
    tiff.write(little ? 'II' : 'MM', 0);
    u16(42, 2);
    u32(8, 4);
    u16(3, 8);
    [[0x11a, 5, 50], [0x11b, 5, 58], [0x128, 3, unit]].forEach(([tag, type, value], i) => {
      const at = 10 + i * 12;
      u16(tag!, at);
      u16(type!, at + 2);
      u32(1, at + 4);
      if (type === 3) u16(value!, at + 8);
      else u32(value!, at + 8);
    });
    for (const at of [50, 58]) {
      u32(dpi, at);
      u32(1, at + 4);
    }
    const head = Buffer.from([0xff, 0xe1, 0, tiff.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0]);
    return Buffer.concat([head, tiff]);
  };
  const headers: Record<string, Buffer[]> = {
    'JFIF dpi': [jfif(1, 144, 144)],
    'JFIF dpcm': [jfif(2, 57, 57)],
    'JFIF with one density zero': [jfif(1, 144, 0)],
    'JFIF aspect only': [jfif(0, 1, 1)],
    'no resolution': [],
    'Exif (Intel)': [exif(true, 2, 144)],
    'Exif (Motorola, cm)': [exif(false, 3, 57)],
    'JFIF first, then Exif': [jfif(1, 144, 144), exif(false, 2, 288)],
    'Exif first, then JFIF': [exif(false, 2, 288), jfif(1, 144, 144)],
    'aspect-only JFIF, then Exif': [jfif(0, 1, 1), exif(false, 2, 144)],
  };
  return Buffer.concat([bare.subarray(0, 2), ...headers[kind]!, bare.subarray(2)]);
}

const JPEGS = [
  'JFIF dpi', 'JFIF dpcm', 'JFIF with one density zero', 'JFIF aspect only', 'no resolution', 'Exif (Intel)',
  'Exif (Motorola, cm)', 'JFIF first, then Exif', 'Exif first, then JFIF', 'aspect-only JFIF, then Exif',
];

function colours(ppm: Buffer): { red: number; blue: number } {
  let red = 0;
  let blue = 0;
  for (let i = ppm.indexOf('255\n') + 4; i + 2 < ppm.length; i += 3) {
    if (ppm[i]! > 200 && ppm[i + 1]! < 60 && ppm[i + 2]! < 60) red++;
    if (ppm[i]! < 60 && ppm[i + 1]! < 60 && ppm[i + 2]! > 200) blue++;
  }
  return { red, blue };
}

describe.skipIf(!available)('trim against pdfLaTeX', () => {
  it.each(JPEGS)('agrees with pdfLaTeX about the size of a JPEG and cuts it: %s', (kind) => {
    const dir = mkdtempSync(join(tmpdir(), 'litcius-jpeg-'));
    const run = (args: string[], command = 'pdflatex') => {
      const result = spawnSync(command, args, { cwd: dir, encoding: 'utf8' });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      return result.stdout;
    };
    const flags = ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape'];
    try {
      writeFileSync(join(dir, 'q.png'), quadrants());
      writeFileSync(join(dir, 'q.tex'), '\\pdfoutput=1\\pdfpagewidth=40bp\\pdfpageheight=30bp\\pdfhorigin=0bp\\pdfvorigin=0bp\\pdfximage width 40bp height 30bp{q.png}\\shipout\\hbox{\\pdfrefximage\\pdflastximage}\\bye');
      run([...flags, 'q.tex'], 'pdftex');
      run(['-jpeg', '-r', '144', '-singlefile', 'q.pdf', 'base'], 'pdftoppm');
      const image = jpegVariant(readFileSync(join(dir, 'base.jpg')), kind);
      writeFileSync(join(dir, 'q.jpg'), image);
      const info = readJpeg(image)!;
      expect([info.width, info.height]).toEqual([80, 60]);
      const size = bpSize(info);
      const trim = trimFromCrop({ left: 0.5, top: 0.5, right: 0, bottom: 0 }, size)!;
      writeFileSync(join(dir, 't.tex'), `\\documentclass{article}\\usepackage{graphicx}\\pagestyle{empty}\\begin{document}\\setbox0=\\hbox{\\includegraphics{q.jpg}}\\typeout{FULL=\\the\\wd0,\\the\\ht0}\\setbox0=\\hbox{\\includegraphics[trim=${trim},clip]{q.jpg}}\\noindent\\usebox0\\end{document}`);
      const log = run([...flags, 't.tex']);
      const [, width, height] = /FULL=([\d.]+)pt,([\d.]+)pt/.exec(log)!;
      expect(Number(width) * 72 / 72.27).toBeCloseTo(size.width, 1);
      expect(Number(height) * 72 / 72.27).toBeCloseTo(size.height, 1);
      run(['-r', String(Math.round(info.dpiX / 2)), '-singlefile', 't.pdf', 'page'], 'pdftoppm');
      const { red, blue } = colours(readFileSync(join(dir, 'page.ppm')));
      expect(blue).toBeGreaterThan(200);
      expect(red).toBeLessThan(blue / 10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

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
      const { red, blue } = colours(readFileSync(join(dir, 'page.ppm')));
      expect(blue).toBeGreaterThan(200);
      expect(red).toBeLessThan(blue / 10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
