import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setPlatform, type Platform } from '../src/platform/backend';
import { DataGrid } from '../src/views/DataGrid';

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const asked: { offset: number; limit: number }[] = [];
setPlatform({
  kind: 'http',
  backend: {
    onProgress: () => () => undefined,
    call: (async (_name: string, args: { offset: number; limit: number }) => {
      asked.push({ offset: args.offset, limit: args.limit });
      const rows = Array.from({ length: args.limit }, (_, i) => ({ row: args.offset + i + 1, cells: [i === 0 ? null : i === 1 ? '' : '1.500'] }));
      return { offset: args.offset, total: 100_000, columns: ['v'], rows };
    }) as Platform['backend']['call'],
  },
} as unknown as Platform);
afterEach(cleanup);

describe('DataGrid', () => {
  it('asks only for the pages in view and tells missing from empty', async () => {
    render(<DataGrid artifactId="d" columns={[{ name: 'v', type: 'number' }]} total={100_000} revision={0} label="data" />);
    const grid = screen.getByRole('grid', { name: 'data' });
    await waitFor(() => expect(screen.getByText('missing')).toBeDefined());
    expect(screen.getByText('empty text')).toBeDefined();
    expect(screen.getAllByText('1.500').length).toBeGreaterThan(5);
    expect(screen.getAllByRole('row').length).toBeLessThan(40);
    expect(asked).toEqual([{ offset: 0, limit: 200 }]);
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('d-cell-1-0');
    fireEvent.keyDown(grid, { key: 'End', ctrlKey: true });
    expect(grid.getAttribute('aria-activedescendant')).toBe('d-cell-99999-0');
  });
});
