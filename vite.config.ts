import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

/**
 * Copies @mediapipe/tasks-vision WASM assets into dist/wasm on production build
 * and serves them from /wasm in dev so hand tracking works reliably on Vercel
 * without depending solely on third-party CDNs.
 */
function mediaPipeWasmPlugin(): Plugin {
  const wasmSrcDir = path.resolve(__dirname, 'node_modules/@mediapipe/tasks-vision/wasm');

  return {
    name: 'mediapipe-wasm-assets',
    configureServer(server) {
      server.middlewares.use('/wasm', (req, res, next) => {
        const cleanPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
        if (!cleanPath || cleanPath.includes('..')) return next();
        const filePath = path.join(wasmSrcDir, cleanPath);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return next();

        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (filePath.endsWith('.js')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        }
        if (req.method === 'HEAD') {
          res.statusCode = 200;
          res.end();
          return;
        }
        fs.createReadStream(filePath).pipe(res);
      });
    },
    writeBundle(options) {
      if (!fs.existsSync(wasmSrcDir)) return;
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(__dirname, 'dist');
      const wasmOutDir = path.join(outDir, 'wasm');
      fs.mkdirSync(wasmOutDir, {recursive: true});

      for (const file of fs.readdirSync(wasmSrcDir)) {
        const srcFile = path.join(wasmSrcDir, file);
        if (fs.statSync(srcFile).isFile()) {
          fs.copyFileSync(srcFile, path.join(wasmOutDir, file));
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), mediaPipeWasmPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom'],
            mediapipe: ['@mediapipe/tasks-vision'],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
