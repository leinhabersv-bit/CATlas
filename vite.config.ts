import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';

const commit = process.env.VERCEL_GIT_COMMIT_SHA;
const release = process.env.VERCEL_DEPLOYMENT_ID?.replace(/^dpl_/,'') || commit || randomUUID();

export default defineConfig({
  define: {'import.meta.env.VITE_CATLAS_RELEASE': JSON.stringify(release)},
  publicDir: 'pwa',
  test: {setupFiles: ['./tests/setup.ts']},
  plugins: [
    tailwindcss(),
    react(),
    {
      name: 'catalyst-offline-shell',
      apply: 'build',
      enforce: 'post',
      transformIndexHtml() {
        return [{tag:'meta',attrs:{name:'catlas-release',content:release},injectTo:'head'}];
      },
      generateBundle(_options, bundle) {
        const files = ['/index.html', '/manifest.webmanifest',
          '/icons/catlas.svg', '/icons/catlas-atlas.svg', '/catlas-intro.html', '/intro-clip.gif',
          ...[32,180,192,512].flatMap(size => [`/icons/catlas-${size}.png`, `/icons/catalystcc-${size}.png`, `/icons/catlas-atlas-${size}.png`]),
          ...Object.keys(bundle).filter(file => /\.(js|css|jpg|webp)$/.test(file)).sort().map(file => '/' + file)];
        const worker = readFileSync(path.join(__dirname, 'scripts', 'offline-worker.js'), 'utf8');
        const hash=createHash('sha256').update(worker+JSON.stringify(files));
        for(const file of files){
          if(file==='/index.html') hash.update(readFileSync(path.join(__dirname,'index.html')));
          else if(!bundle[file.slice(1)]) hash.update(readFileSync(path.join(__dirname,'pwa',file.slice(1))));
        }
        const version=hash.update(release).digest('hex').slice(0,16);
        this.emitFile({type:'asset',fileName:'catlas-version.json',source:JSON.stringify({release,commit})});
        this.emitFile({type: 'asset', fileName: 'sw.js', source: worker
          .replace('__CATALYST_RELEASE__', JSON.stringify(release))
          .replace('__CATALYST_BUILD__', JSON.stringify(version))
          .replace('__CATALYST_FILES__', JSON.stringify(files))});
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'public/dist',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },
});
