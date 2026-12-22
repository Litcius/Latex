import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['tests/frontend/**/*.test.{ts,tsx}', 'packages/*/{src,test,tests}/**/*.test.ts'],
    setupFiles: ['tests/frontend/setup.ts'],
  },
});
