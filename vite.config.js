import { defineConfig } from 'vite';

export default defineConfig({
  // どのURL（GitHub Pages のサブフォルダなど）に置いても動くように相対パスにする
  base: './',
  build: { chunkSizeWarningLimit: 2500 },
});
