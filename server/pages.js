// Interactive pages (update46): an HTML file that runs its scripts, shut in.
//
//   /x/<token>/frame      the document around the page (page/around.js)
//   /x/<token>/p/<path>   the page itself, and for a file of the repository the
//                         scripts, styles, images and fonts it refers to
//   /x/<token>/go?to=…    a link of the page, from a browser tab of its own:
//                         WebAiTeX at that place
//
// The page gets three walls. Its sandbox gives it an origin of its own, without
// the workbench, its cookies and its storage, and without pop-ups. Its content
// security policy lets it load nothing but what this module serves for it, and
// lets it connect to nothing. The document around it has the rule that a page
// can't have for itself: that it doesn't leave for another address. Nothing of
// this may ever be solved by giving the page WebAiTeX's own origin.
//
// A token is for one file, one session and some hours (server.js signs it);
// it opens nothing under /r/, and those tokens nothing here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, LOCAL_DIR } from './basics.js';
import { readText, relPath, repoPath } from './files.js';
import { isExplainPage, titleOf } from '../shared/explain.js';
import { parseFileRef, repoRelative } from '../shared/fileref.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = (name) => fs.readFileSync(path.join(here, 'page', name), 'utf8').trimEnd();
const INSIDE = source('inside.js');
const AROUND = source('around.js');
const LOADED = /\.(m?js|css|png|jpe?g|gif|svg|webp|avif|bmp|ico|woff2?|ttf|otf)$/i; // what a page may refer to
const CORS = /\.(m?js|woff2?|ttf|otf)$/i; // modules and fonts load only with it; a picture's pixels and a style's text stay unreadable without
const FRAME_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';
const PAGE_SANDBOX = 'allow-scripts allow-forms';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const encPath = (p) => p.split('/').map((s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');

/**
 * The file a page's token is made for: its path in `dir`, or an error. In a
 * folder without Git (`folder`) only the pages in explain/.
 */
export async function pageFile(dir, rel, { folder = false } = {}) {
  const abs = repoPath(dir, rel);
  const own = relPath(dir, abs);
  const explain = isExplainPage(own);
  if (!/\.html?$/i.test(own) || (folder && !explain)) throw new HttpError(400, 'Not a page that can run');
  const real = await fsp.realpath(abs).catch(() => null);
  if (!real) throw new HttpError(404, 'File not found');
  if (!await allowed(dir, real, explain)) throw new HttpError(404, 'File not found');
  return { rel: own, explain };
}

/** Whether a file, by its real place, may be shown: a page of explain/ lies there, no other leads into WebAiTeX's state or Git's. */
async function allowed(dir, real, explain) {
  const root = await fsp.realpath(dir).catch(() => dir);
  if (explain) return real.startsWith(path.join(root, LOCAL_DIR, 'explain') + path.sep);
  return !real.split(path.sep).some((s) => s === '.git' || s === LOCAL_DIR);
}

/** KaTeX for the pages (scripts/build.js): { js, css }, addresses kept by the browser. */
function katexFiles(dist) {
  try { return JSON.parse(fs.readFileSync(path.join(dist, 'page.json'), 'utf8')); } catch { return null; }
}

/** The page: the file with the first script and KaTeX before everything else in it (after its doctype). */
export function runnable(html, { key, katex }) {
  const head = `<script>${INSIDE.replace("'KEY'", JSON.stringify(key))}</script>${katex ? `<link rel="stylesheet" href="${esc(katex.css)}"><script src="${esc(katex.js)}"></script>` : ''}`;
  const m = /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(html);
  const at = m ? m[0].length : 0;
  return html.slice(0, at) + head + html.slice(at);
}

function frameDocument({ key, src, go, title, nonce }) {
  const conf = JSON.stringify({ key, src, go }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style nonce="${nonce}">
html, body { margin: 0; height: 100%; overflow: hidden; background: #fff; }
iframe { display: block; width: 100%; height: 100%; border: 0; }
#bars { position: fixed; left: 0; right: 0; bottom: 0; }
.bar { display: flex; align-items: center; gap: 8px; padding: 6px 12px; font: 13px/1.4 system-ui, sans-serif; background: #f4f6fa; color: #1d2433; border-top: 1px solid #d5dae3; }
.bar span { flex: 1; min-width: 0; overflow-wrap: anywhere; max-height: 30vh; overflow-y: auto; }
.bar button { font: inherit; padding: 3px 10px; border: 1px solid #c3cad6; border-radius: 6px; background: #fff; color: inherit; cursor: pointer; }
.dark .bar { background: #232833; color: #e4e7ee; border-top-color: #3a4252; }
.dark .bar button { background: #2d3442; border-color: #4a5468; }
</style></head><body><iframe sandbox="${PAGE_SANDBOX}" referrerpolicy="no-referrer" title="${esc(title)}"></iframe><div id="bars"></div>
<script nonce="${nonce}">${AROUND.replace(/\(PAGE\)\);$/, () => `(${conf}));`)}</script></body></html>`;
}

/**
 * Serve /x/<token>/…. of(token): the token's { repo, rel, folder } or null;
 * streamFile: server.js's; address({ repo, file, place }): the address of a
 * place in WebAiTeX (a path with its fragment).
 */
export async function servePage(req, res, url, { of, streamFile, dist, address }) {
  const plain = (status, text) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' }); res.end(text); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'Method not allowed');
  const m = /^\/x\/([^/]+)\/(frame$|go$|p\/)(.*)$/.exec(url.pathname);
  const v = m && of(m[1]);
  if (!v) return plain(401, 'This link expired or its session ended. Open the page again from WebAiTeX.');
  const base = `/x/${m[1]}/`;
  const key = crypto.createHash('sha256').update(`page ${m[1]}`).digest('base64url');
  // 'self' is the address the document came from, also for an origin of its own; the host by name says the same once more.
  const host = /^[\w.-]+(:\d+)?$/.test(req.headers.host || '') ? req.headers.host : null;
  const from = (p) => (host ? `http://${host}${p} https://${host}${p}` : "'self'");
  // (A process of its own for each page, where the browser can: the pages would otherwise share one, and an endless loop in one would hold up all of them.)
  const html = (csp, text) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': csp.join('; '), 'Document-Isolation-Policy': 'isolate-and-credentialless', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-DNS-Prefetch-Control': 'off' });
    res.end(req.method === 'HEAD' ? undefined : text);
  };
  try {
    if (m[2] === 'go') {
      const to = v.folder ? null : await placeOf(v, url.searchParams.get('to')); // (a folder without Git has no files open in WebAiTeX)
      if (!to) return plain(404, 'This file is not in the project.');
      res.writeHead(302, { Location: address(to), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end();
      return undefined;
    }
    const { explain } = await pageFile(v.repo, v.rel, { folder: v.folder });
    const page = `${base}p/${encPath(v.rel)}`;
    if (m[2] === 'frame') {
      const { text } = await readText(repoPath(v.repo, v.rel), { repo: v.repo });
      const nonce = crypto.randomBytes(16).toString('base64url');
      html(["default-src 'none'", `script-src 'nonce-${nonce}'`, `style-src 'nonce-${nonce}'`, `frame-src ${from(page)}`, "base-uri 'none'", "form-action 'none'", `sandbox ${FRAME_SANDBOX}`],
        frameDocument({ key, src: page, go: `${base}go`, title: titleOf(text) || v.rel.split('/').pop(), nonce }));
      return undefined;
    }
    const rel = relPath(v.repo, repoPath(v.repo, decodeURIComponent(m[3])));
    if (rel === v.rel) {
      // By itself, without the document around it, the page could leave: that one is shown.
      if (req.headers['sec-fetch-dest'] === 'document') { res.writeHead(302, { Location: `${base}frame`, 'Cache-Control': 'no-store' }); res.end(); return undefined; }
      const { text } = await readText(repoPath(v.repo, v.rel), { repo: v.repo });
      const files = explain ? '' : ` ${from(`${base}p/`)}`;
      const katex = from('/assets/page/');
      html(["default-src 'none'", `script-src 'unsafe-inline' 'unsafe-eval' data: blob: ${katex}${files}`, `style-src 'unsafe-inline' data: blob: ${katex}${files}`, `img-src data: blob:${files}`, `font-src data: blob:${files}`,
        'media-src data: blob:', "connect-src 'none'", "frame-src 'none'", "object-src 'none'", "form-action 'none'", `base-uri ${explain ? "'none'" : from(`${base}p/`)}`, "webrtc 'block'", `sandbox ${PAGE_SANDBOX}`],
      runnable(text, { key, katex: katexFiles(dist) }));
      return undefined;
    }
    if (explain || !LOADED.test(rel)) return plain(404, 'Not found');
    const abs = repoPath(v.repo, rel);
    const real = await fsp.realpath(abs).catch(() => null);
    if (!real || !LOADED.test(real) || !await allowed(v.repo, abs, false) || !await allowed(v.repo, real, false)) return plain(404, 'Not found');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (CORS.test(rel)) res.setHeader('Access-Control-Allow-Origin', '*');
    await streamFile(req, res, abs);
  } catch (e) {
    if (!res.headersSent) plain(e.status || 404, e.status ? e.message : 'Not found');
  }
  return undefined;
}

/**
 * Where a link of a page leads: { repo, file, place }, or null. As in a reply,
 * the path starts at the project's root; one that isn't there, beside the page.
 */
export async function placeOf({ repo, rel }, href) {
  const ref = parseFileRef(href);
  if (!ref) return null;
  for (const cwd of [repo, path.posix.dirname(path.posix.join(repo, rel))]) {
    const file = repoRelative(ref.path, repo, cwd);
    if (file && file !== '.' && fs.existsSync(path.join(repo, file))) return { repo, file, place: ref.line ? { line: ref.line, endLine: ref.endLine } : ref.page ? { page: ref.page } : null };
  }
  return null;
}
