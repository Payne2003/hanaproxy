import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outFile = path.join(rootDir, 'dist', 'worker.mjs');

await build({
  entryPoints: [path.join(rootDir, 'src', 'index.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  conditions: ['workerd', 'worker', 'browser', 'import'],
  minify: true,
  outfile: outFile
});

const raw = fs.readFileSync(outFile);
const gz = zlib.gzipSync(raw);
console.log(
  `[edge-worker] Built ${outFile} (${(raw.length / 1024).toFixed(1)} KB minified, ${(gz.length / 1024).toFixed(1)} KB gzipped — Cloudflare Free limit is 3072 KB)`
);
if (gz.length > 3 * 1024 * 1024) {
  throw new Error('Worker bundle exceeds Cloudflare Free 3MB compressed limit!');
}
