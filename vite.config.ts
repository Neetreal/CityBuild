import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Сборок две. Обычная работает со своим сервером, а «web» — это сайт без сервера для GitHub Pages:
// он лежит в папке /CityBuild/, поэтому все пути в нём относительные.
export default defineConfig(({ mode }) => {
  const web = mode === 'web';
  return {
    base: web ? './' : '/',
    resolve: { alias: { '#way': file(web ? './src/web/way.ts' : './src/client/serverWay.ts') } },
    build: { target: 'es2022', chunkSizeWarningLimit: 1200, outDir: web ? 'dist-web' : 'dist' },
    server: { allowedHosts: true },
    preview: { allowedHosts: true },
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    test: { testTimeout: 60_000 },
  } as ReturnType<Extract<Parameters<typeof defineConfig>[0], (...a: never[]) => unknown>>;
});
