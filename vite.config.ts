import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// GitHub Pages のサブパス公開（/ive-song-linker/）にも対応できるよう相対パスをベースに設定
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
});
