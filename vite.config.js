import { cpSync, existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { brand } from './client/brand.js';

// Excalidraw fetches its fonts at run time. Serve our own copy, not a CDN's.
const fonts = {
  name: 'excalidraw-fonts',
  transform(code) {
    if (!code.includes('ASSETS_FALLBACK_URL",`https://esm.sh/')) return;
    return { code: code.replace(/("ASSETS_FALLBACK_URL",)`https:\/\/esm\.sh\/.*?\/dist\/prod\/`/, '$1`${location.origin}/`'), map: null };
  },
  closeBundle() { cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', 'dist/fonts', { recursive: true }); if (!existsSync('dist/_headers')) throw new Error('missing _headers'); },
};

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const branding = { name: 'branding', transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/%(name|tagline|panel)%/g, (_, k) => escape(brand[k])) } };

export default defineConfig({
  root: 'client', publicDir: 'public', plugins: [react(), fonts, branding],
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 4000, target: 'es2022' },
});
