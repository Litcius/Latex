import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// PDF.js needs a real browser; the components under test never render it here.
vi.mock('../../src/features/pdf', () => ({ exportPdf: vi.fn(), PdfView: () => null }));

import { FileTree } from '../../src/features/explorer';
import { CommandPalette, QuickOpen } from '../../src/features/palette';
import type { MemoryBackend } from '../../src/platform/memory';
import { findDoc } from '../../src/state/documents';
import { useProject } from '../../src/state/project';
import { useUi } from '../../src/state/ui';
import { QuestionHost } from '../../src/ui/Overlays';
import { setupProject } from './helpers';

let backend: MemoryBackend;
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

beforeEach(async () => {
  backend = await setupProject({ 'main.tex': 'x', 'chapters/intro.tex': 'y' });
});

describe('FileTree', () => {
  it('expands and opens with the keyboard', async () => {
    render(<FileTree />);
    const folder = screen.getByRole('treeitem', { name: /chapters/ });
    act(() => folder.focus());
    fireEvent.keyDown(folder, { key: 'ArrowRight' });
    expect(folder.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(folder, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await settle();
    expect(findDoc('chapters/intro.tex')).toBeDefined();
  });

  it('creates a file through the name prompt and rejects traversal', async () => {
    const user = userEvent.setup();
    render(<><FileTree /><QuestionHost /></>);
    await user.click(screen.getByRole('button', { name: 'New file' }));
    await user.type(screen.getByLabelText('Name'), '../evil');
    expect((screen.getByRole('button', { name: 'OK' }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'notes.tex{Enter}');
    await settle();
    expect(backend.files.get('notes.tex')).toBe('');
  });

  it('asks before deleting', async () => {
    const user = userEvent.setup();
    render(<><FileTree /><QuestionHost /></>);
    const row = screen.getByRole('treeitem', { name: /main.tex/ });
    act(() => row.focus());
    await user.keyboard('{Delete}');
    expect(backend.files.has('main.tex')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await settle();
    expect(backend.files.has('main.tex')).toBe(false);
  });
});

describe('palette', () => {
  it('filters commands and runs the selection', async () => {
    const user = userEvent.setup();
    useProject.setState({});
    useUi.setState({ dialog: 'palette', sidebar: false });
    render(<CommandPalette />);
    await user.type(screen.getByRole('combobox'), 'toggle side{Enter}');
    await settle();
    expect(useUi.getState()).toMatchObject({ sidebar: true, dialog: null });
  });

  it('opens a file by fuzzy name', async () => {
    const user = userEvent.setup();
    render(<QuickOpen />);
    await user.type(screen.getByRole('combobox'), 'intro{Enter}');
    await settle();
    expect(findDoc('chapters/intro.tex')).toBeDefined();
  });
});
