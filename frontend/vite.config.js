import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Relative paths let the site work from a subfolder, as on GitHub Pages.
export default defineConfig({ base: './', plugins: [react()], server: { fs: { allow: ['..'] } } });
