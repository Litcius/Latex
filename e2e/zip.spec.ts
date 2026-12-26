/** A ZIP imported into an open project is unpacked, not just stored. */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { expect, test } from './fixtures';

/** A ZIP with stored entries and UTF-8 names. */
function zip(entries: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const file = Buffer.from(name);
    const data = Buffer.from(text);
    const common = Buffer.alloc(26); // version, flags, method, time, date, crc, sizes, name and extra length
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800, 2);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(file.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), common, file, data]);
    const record = Buffer.alloc(46);
    record.write('PK\x01\x02');
    record.writeUInt16LE(20, 4);
    common.copy(record, 6);
    record.writeUInt32LE(offset, 42);
    parts.push(local);
    directory.push(record, file);
    offset += local.length;
  }
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06');
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

test('unpacks an imported ZIP and opens its main document', async ({ page, app }) => {
  const root = join(app.workspace, 'empty');
  mkdirSync(root);
  await page.getByRole('button', { name: /Open folder/ }).click();
  await page.getByRole('dialog', { name: 'Open a project folder' }).getByRole('textbox').fill(root);
  await page.keyboard.press('Enter');

  const file = {
    name: 'paper.zip', mimeType: 'application/zip',
    buffer: zip({ 'paper/main.tex': '\\documentclass{article}\n\\begin{document}\nUnpacked text\n\\end{document}\n', 'paper/sec/a.tex': 'a\n' }),
  };
  const input = page.getByTestId('import-input');
  const question = page.getByRole('dialog', { name: 'Unpack the ZIP file?' });
  await input.setInputFiles(file);
  await question.getByRole('button', { name: 'Unpack' }).click();

  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('Unpacked text');
  await expect(page.getByRole('treeitem', { name: 'main.tex root' })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'paper.zip' })).toHaveCount(0);
  await expect(page.getByText('Unpacked 2 files.')).toBeVisible();
  expect(existsSync(join(root, 'paper.zip'))).toBe(false);

  // kept as a ZIP, it offers to unpack where opening it showed nothing
  await input.setInputFiles(file);
  await question.getByRole('button', { name: 'Keep as a ZIP' }).click();
  await page.getByRole('treeitem', { name: 'paper.zip' }).click();
  await page.getByRole('button', { name: 'Unpack here' }).click();
  await expect.poll(() => existsSync(join(root, 'paper', 'main.tex'))).toBe(true);
  expect(existsSync(join(root, 'paper.zip'))).toBe(true);
  // the project had a root document already, so it asks before changing it
  await page.getByRole('dialog', { name: 'Compile the unpacked document?' }).getByRole('button', { name: 'Set as root document' }).click();
  await expect(page.getByRole('treeitem', { name: 'main.tex root' })).toHaveAttribute('aria-level', '2');
});
