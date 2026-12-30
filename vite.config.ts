import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// The only network destination besides our own origin is api.github.com.
// 'wasm-unsafe-eval' is required by hash-wasm (Argon2id). No inline script, no inline style, no eval.
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self' https://api.github.com",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function buildId(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'dev';
  }
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/** Build-only: injects the CSP meta tag and writes dist/sw.js with a precache list of every emitted file. */
function connectBuild(): Plugin {
  let outDir = 'dist';
  return {
    name: 'connect-build',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
      ],
    },
    closeBundle() {
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update('\0').update(readFileSync(join(outDir, f))).update('\0');
      const version = hash.digest('hex').slice(0, 16);
      const sw = readFileSync('sw.template.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('__ASSETS__', JSON.stringify(files));
      writeFileSync(join(outDir, 'sw.js'), sw);
      console.log(`sw.js: version ${version}, ${files.length} files precached`);
    },
  };
}

export default defineConfig({
  base: './', // works under https://<user>.github.io/connect/ and under a custom domain
  plugins: [connectBuild()],
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, // Preact JSX without a preset plugin
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
    __BUILD_ID__: JSON.stringify(buildId()),
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0, // no data: URLs, so img-src and font-src can stay 'self'
    modulePreload: { polyfill: false }, // the polyfill would need connect-src for same-origin fetches only; not needed
    sourcemap: false,
    cssCodeSplit: false,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
