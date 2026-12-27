import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/app/ErrorBoundary';
import { getBuffer, openDocument } from '../../src/state/documents';
import { useProject } from '../../src/state/project';
import { setupProject } from './helpers';

afterEach(cleanup);

it('saves unsaved text and offers the start screen after a render error', async () => {
  const backend = await setupProject({ 'main.tex': 'old' });
  const doc = await openDocument('main.tex');
  getBuffer(doc!.id)!.replaceAll('new');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let broken = true;
  const View = () => {
    if (broken) throw new Error('boom');
    return <p>fine</p>;
  };
  render(<ErrorBoundary><View /></ErrorBoundary>);
  await screen.findByText('No text is waiting to be saved.');
  expect(backend.files.get('main.tex')).toBe('new');
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toContain('boom');
  broken = false;
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Return to the start screen' })));
  await screen.findByText('fine');
  expect(useProject.getState().info).toBeNull();
});
