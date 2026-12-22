import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// UI テスト（React Testing Library）でも共通利用できるよう jsdom 環境を使用
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
