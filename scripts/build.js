// Bundle the browser client into dist/.
import { build } from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const assets = path.join(dist, 'assets');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(assets, { recursive: true });

const watch = process.argv.includes('--dev');

// Mermaid (MIT) with its formulas is loaded on demand when a diagram is shown (web/diagrams.js),
// each diagram type by itself. Its address changes with its content: assets are kept by the browser.
const mermaidOut = path.join(assets, 'mermaid');
await build({
  stdin: { contents: "export { createMermaid } from 'mermaid'; export { math } from '@mermaid-js/plugin-math';", resolveDir: root },
  bundle: true, format: 'esm', splitting: true, target: ['es2022'], outdir: mermaidOut, entryNames: 'mermaid', chunkNames: '[name]-[hash]', minify: true, logLevel: 'warning',
});
for (const [name, dir] of [['mermaid', 'mermaid'], ['plugin-math', '@mermaid-js/plugin-math']]) {
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES']) fs.copyFileSync(path.join(root, 'node_modules', dir, f), path.join(mermaidOut, `${f}.${name}`));
}
const mermaidBuild = crypto.createHash('sha256').update(fs.readFileSync(path.join(mermaidOut, 'mermaid.js'))).digest('hex').slice(0, 12);

await build({
  entryPoints: { app: path.join(root, 'web/main.jsx') },
  bundle: true,
  format: 'esm',
  splitting: false,
  target: ['es2022'],
  outdir: assets,
  minify: !watch,
  sourcemap: true,
  jsx: 'automatic',
  jsxImportSource: 'preact',
  loader: { '.css': 'css', '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  assetNames: 'fonts/[name]-[hash]',
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"', MERMAID_BUILD: JSON.stringify(mermaidBuild) },
  logLevel: 'info',
});

const pdfjs = path.join(root, 'node_modules/pdfjs-dist');
fs.copyFileSync(path.join(pdfjs, 'build/pdf.worker.min.mjs'), path.join(assets, 'pdf.worker.min.mjs'));
fs.cpSync(path.join(pdfjs, 'cmaps'), path.join(assets, 'pdfjs/cmaps'), { recursive: true });
fs.cpSync(path.join(pdfjs, 'standard_fonts'), path.join(assets, 'pdfjs/standard_fonts'), { recursive: true });
fs.cpSync(path.join(pdfjs, 'wasm'), path.join(assets, 'pdfjs/wasm'), { recursive: true });
// The DjVu decoder (djvu-rs, MIT) is loaded on demand when a DjVu file opens.
const djvu = path.join(root, 'node_modules/djvu-rs');
const djvuOut = path.join(assets, 'djvu');
fs.rmSync(djvuOut, { recursive: true, force: true });
for (const f of ['djvu_rs.js', 'LICENSE', 'THIRD_PARTY_NOTICES', 'scalar/djvu_rs.js', 'scalar/djvu_rs_bg.wasm', 'simd128/djvu_rs.js', 'simd128/djvu_rs_bg.wasm']) {
  fs.mkdirSync(path.dirname(path.join(djvuOut, f)), { recursive: true });
  fs.copyFileSync(path.join(djvu, f), path.join(djvuOut, f));
}

// KaTeX for the interactive pages (server/pages.js): its script, and its styles with the fonts in them, since a page's
// sandbox loads none by address. Their names change with their content; page.json says what they are.
const katexDist = path.join(root, 'node_modules/katex/dist');
const katexCss = fs.readFileSync(path.join(katexDist, 'katex.min.css'), 'utf8').replace(/src:url\(fonts\/([\w-]+\.woff2)\) format\("woff2"\)(?:,url\([^)]*\) format\("[^"]*"\))*/g,
  (_m, f) => `src:url(data:font/woff2;base64,${fs.readFileSync(path.join(katexDist, 'fonts', f)).toString('base64')}) format("woff2")`);
if (/url\((?!data:)/.test(katexCss)) throw new Error('KaTeX has a font this build does not put into its styles');
const pageOut = path.join(assets, 'page');
fs.mkdirSync(pageOut);
const pageFiles = {};
for (const [kind, text] of [['js', fs.readFileSync(path.join(katexDist, 'katex.min.js'), 'utf8')], ['css', katexCss]]) {
  const name = `katex-${crypto.createHash('sha256').update(text).digest('hex').slice(0, 12)}.${kind}`;
  fs.writeFileSync(path.join(pageOut, name), text);
  pageFiles[kind] = `/assets/page/${name}`;
}
fs.copyFileSync(path.join(root, 'node_modules/katex/LICENSE'), path.join(pageOut, 'LICENSE'));
fs.writeFileSync(path.join(dist, 'page.json'), JSON.stringify(pageFiles));

// What records a voice message, in the browser's audio thread (web/microphone.js).
fs.copyFileSync(path.join(root, 'web/recorder-worklet.js'), path.join(assets, 'recorder-worklet.js'));

const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8').replaceAll('%BUILD%', String(Date.now()));
fs.writeFileSync(path.join(dist, 'index.html'), html);
// The logo (branding/): the small mark is the favicon, the medium one the sign-in page logo.
fs.copyFileSync(path.join(root, 'branding/webaitex-logo-small.svg'), path.join(dist, 'favicon.svg'));
fs.copyFileSync(path.join(root, 'branding/webaitex-logo-small-64.png'), path.join(dist, 'favicon-64.png'));
// The web app a phone's browser can add to the Home Screen (web/homescreen.js links the manifest).
fs.mkdirSync(path.join(dist, 'app-icons'), { recursive: true });
for (const [from, to] of [['webaitex-logo-small-192.png', 'icon-192.png'], ['webaitex-logo-small-512.png', 'icon-512.png'], ['webaitex-app-icon-512.png', 'maskable-512.png'], ['webaitex-app-icon-180.png', 'apple-touch-180.png']]) fs.copyFileSync(path.join(root, 'branding', from), path.join(dist, 'app-icons', to));
fs.copyFileSync(path.join(root, 'web/app.webmanifest'), path.join(dist, 'app.webmanifest'));
fs.copyFileSync(path.join(root, 'branding/webaitex-logo-medium.svg'), path.join(dist, 'logo.svg'));
// The model marks on agent replies (branding/build-model-icons.cjs).
fs.cpSync(path.join(root, 'branding/model-icons'), path.join(dist, 'model-icons'), { recursive: true });
// The default user avatar on the user's chat messages (shown with <img>: its clipPath id stays its own).
fs.copyFileSync(path.join(root, 'branding/user-avatar.svg'), path.join(dist, 'user-avatar.svg'));
// Precompressed copies of the compressible files (served by Accept-Encoding).
if (!watch) {
  const zlib = await import('node:zlib');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(dist)) {
    if (!/\.(js|mjs|css|html|svg|json|wasm|ttf|pfb)$/i.test(f)) continue;
    const buf = fs.readFileSync(f);
    if (buf.length < 1024) continue;
    const br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
    if (br.length < buf.length * 0.9) fs.writeFileSync(`${f}.br`, br);
    const gz = zlib.gzipSync(buf, { level: 9 });
    if (gz.length < buf.length * 0.9) fs.writeFileSync(`${f}.gz`, gz);
  }
}
console.log('Built dist/');
