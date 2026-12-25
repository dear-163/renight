import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

function pwaPrecachePlugin(): Plugin {
  return {
    name: 'renight-pwa-precache',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(distDir) || !fs.existsSync(swPath)) return;

      const assets: string[] = ['./'];
      const walk = (dir: string, relBase = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(path.join(dir, entry.name), relPath);
          } else if (entry.name !== 'sw.js' && !entry.name.startsWith('.')) {
            assets.push(`./${relPath}`);
          }
        }
      };
      walk(distDir);

      const cacheVersion = `renight-${Date.now()}`;
      let swContent = fs.readFileSync(swPath, 'utf-8');
      swContent = swContent
        .replace('__RENIGHT_CACHE_NAME__', cacheVersion)
        .replace('__RENIGHT_PRECACHE_ASSETS__', JSON.stringify(assets, null, 2));
      fs.writeFileSync(swPath, swContent, 'utf-8');
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), pwaPrecachePlugin()],
  base: './',
  server: {
    port: 5173,
    host: '0.0.0.0',
    allowedHosts: true
  },
  preview: {
    port: 5173,
    host: '0.0.0.0',
    allowedHosts: true
  }
});
