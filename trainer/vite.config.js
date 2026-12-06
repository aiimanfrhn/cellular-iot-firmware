import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ----------------------------------------------------------------------------
 * Offline support: writes dist/sw.js, a service worker that keeps the app and
 * the ~28 MB clang runtime in the browser's cache, so practice works without a
 * connection after the first visit. The file lists come from this build, so
 * the cache always matches what was deployed. Only `pnpm build` uses it; the
 * one-file build (build-single.mjs) has its own config and no service worker.
 * ------------------------------------------------------------------------- */
const clangVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).dependencies['@live-codes/clang-wasm'];
const SW_TEMPLATE = readFileSync(new URL('./sw-template.js', import.meta.url), 'utf8');

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function offlineServiceWorker() {
  return {
    name: 'offline-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const publicDir = fileURLToPath(new URL('./public', import.meta.url));
      const publicFiles = walk(publicDir).map((f) => '/' + relative(publicDir, f).split(sep).join('/'));
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html').map((f) => '/' + f);
      const clang = publicFiles.filter((f) => f.startsWith('/clang/'));
      const shell = ['/', ...built, ...publicFiles.filter((f) => !f.startsWith('/clang/'))];
      if (!clang.length) this.warn('public/clang is empty: the service worker will not cache the compiler');
      const contents = Object.values(bundle).map((c) => c.code ?? (typeof c.source === 'string' ? c.source : c.source?.length));
      const version = createHash('sha256').update(JSON.stringify([SW_TEMPLATE, shell, contents])).digest('hex').slice(0, 12);
      const source = SW_TEMPLATE
        .replace('__VERSION__', JSON.stringify(version))
        .replace('__CLANG_VERSION__', JSON.stringify(clangVersion))
        .replace('__SHELL__', JSON.stringify(shell))
        .replace('__CLANG__', JSON.stringify(clang));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/* Split the editor library and the course content out of the app code, so
   an app change does not make returning visitors download them again. */
const CONTENT = ['problems', 'hints', 'quiz', 'guide', 'plan', 'plan-guide', 'notes', 'interview', 'behavioural'];
function manualChunks(id) {
  const file = id.split(/[\\/]/).pop().replace(/\.js$/, '');
  if (/[\\/]node_modules[\\/](@codemirror|@lezer|style-mod|w3c-keyname|crelt)[\\/]/.test(id)) return 'editor';
  if (!id.includes('node_modules') && CONTENT.includes(file)) return 'content';
  return undefined;
}

export default defineConfig({
  worker: { format: 'es' },
  build: { rollupOptions: { output: { manualChunks } } },
  plugins: [offlineServiceWorker()],
});
