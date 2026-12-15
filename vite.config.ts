import { defineConfig } from 'vite';

// Relative asset paths so the build works at any URL path
// (e.g. https://<user>.github.io/shotcoach/ on GitHub Pages).
export default defineConfig({
  base: './',
});
