#!/usr/bin/env node
// The README's demo animations (docs/demo/*.gif), recorded automatically.
//
//   npm run build && node scripts/demo-gifs.mjs [clip …]
//
// Starts a temporary WebAiTeX in local mode the way the e2e tests do (a
// temporary config, repository and demo paper; Claude Code replaced by
// test/fixtures/fake-claude.mjs, whose replies and edit come from a fixed
// script, so every run gives the same result), opens it in the headless
// Chrome of test/fixtures/browser.mjs at 1280×800 in the light theme, and
// plays each clip with a drawn pointer (a ring on each click). Frames are
// screenshots; they are assembled into a looping GIF with gifenc (one
// palette for the clip, unchanged pixels left transparent so the files stay
// small). Needs latexmk, Chrome or Chromium (CHROME=…) and the dev
// dependencies gifenc and pngjs. Clips: note, review, sync, trim (all by default).
// DEMO_FRAMES=dir also saves six frames of each clip there as PNG.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import gifenc from 'gifenc';
import { findChrome, launchBrowser } from '../test/fixtures/browser.mjs';

const { GIFEncoder, quantize, applyPalette } = gifenc;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.DEMO_OUT || path.join(ROOT, 'docs', 'demo'); // DEMO_OUT: elsewhere (the test)
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.mjs');
const W = 1280;
const H = 800;
const MOD = process.platform === 'darwin' ? 4 : 2; // CDP modifiers: Meta on macOS, Ctrl elsewhere
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAPER = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,amssymb,amsthm}
\newtheorem{theorem}{Theorem}
\title{Harmonic Measure on Slit Domains}
\author{A. Author \and B. Author}
\date{}
\begin{document}
\maketitle
\begin{abstract}
We study the harmonic measure of slit domains and give a short proof of a
sharp estimate for its density near the tip of a slit.
\end{abstract}

\section{Introduction}
Let $\Omega \subset \mathbb{C}$ be a domain and let $\omega(z, E, \Omega)$
denote the harmonic measure of a boundary set $E$ seen from $z \in \Omega$.
Estimates of $\omega$ near the boundary go back to Carleson~\cite{carleson}
and were refined by Jones and Wolff~\cite{jones}.

\begin{theorem}\label{thm:main}
Let $\Omega = \mathbb{C} \setminus [0, 1]$. For every $z \in \Omega$ with
$|z| < 1/2$,
\begin{equation}\label{eq:main}
  \omega(z, [0, \varepsilon], \Omega) \le C \sqrt{\varepsilon / |z|}.
\end{equation}
\end{theorem}

\begin{proof}
Map $\Omega$ conformally onto the exterior of the unit disc and compare the
images of $[0, \varepsilon]$ and of the circle $|z| = r$.
\end{proof}

\begin{figure}[h]
\centering
\setlength{\unitlength}{1cm}
\begin{picture}(6,2.2)
\put(0,1){\line(1,0){6}}
\put(2,1){\circle*{0.12}}
\put(4,1){\circle*{0.12}}
\put(2.1,1.25){$0$}
\put(4.1,1.25){$1$}
\thicklines
\put(2,1){\line(1,0){2}}
\end{picture}
\caption{The slit $[0, 1]$ in the plane.}
\end{figure}

\section{Consequences}
Theorem~\ref{thm:main} gives the exponent $1/2$ in \eqref{eq:main}, which is
sharp. The same argument works for finitely many slits.

\begin{thebibliography}{9}
\bibitem{carleson} L. Carleson, \emph{On the support of harmonic measure for sets of Cantor type}, 1985.
\bibitem{jones} P. Jones and T. Wolff, \emph{Hausdorff dimension of harmonic measures in the plane}, 1988.
\end{thebibliography}
\end{document}
`;
const EDITED = PAPER.replace('We study the harmonic measure of slit domains and give a short proof of a\nsharp estimate', 'We study the harmonic measure of slit domains and prove a\nsharp estimate');

// ---------------------------------------------------------------------------
// The temporary server.

async function startServer(tmp) {
  const repo = path.join(tmp, 'demo');
  const cfg = path.join(tmp, 'config');
  const scripts = path.join(tmp, 'scripts.json');
  fs.mkdirSync(path.join(repo, 'paper'), { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'paper', 'paper.tex'), PAPER);
  fs.mkdirSync(cfg);
  fs.writeFileSync(scripts, '[]');
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ claudePath: FAKE, sandbox: 'off', predictNext: { claude: false, codex: false }, fileBrowserRoot: tmp, uiAppearance: 'light', uiLanguage: 'en' }));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', '0'], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), WEBAITEX_MODE: '', WEBAITEX_LATEST_URL: 'http://127.0.0.1:9/' /* no GitHub check */, FAKE_CLAUDE_LIMITS: scripts, FAKE_CLAUDE_SESSION: 'unique' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`the server did not start:\n${out}`)), 15000);
    const onData = (d) => { out += d; const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  const api = async (method, p, body) => {
    const r = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  return { child, base, repo, scripts, api };
}

async function buildPaper(srv) {
  await srv.api('POST', '/api/paper/open', { repo: srv.repo, file: 'paper/paper.tex' });
  await srv.api('POST', '/api/paper/build', { repo: srv.repo, root: 'paper/paper.tex' });
  const deadline = Date.now() + 90000;
  for (;;) {
    const st = (await (await fetch(`${srv.base}/api/paper/status?repo=${encodeURIComponent(srv.repo)}&root=paper%2Fpaper.tex`)).json()).status;
    if (st.pdf && st.state !== 'building') return;
    if (Date.now() > deadline) throw new Error(`no PDF: ${JSON.stringify(st)}`);
    await sleep(300);
  }
}

// ---------------------------------------------------------------------------
// The drawn pointer and the actions that move it.

const POINTER = `(() => {
  if (window.__demo) return;
  const p = document.createElement('div');
  p.id = 'demo-pointer';
  p.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25 L14.5 23.5 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(p.style, { position: 'fixed', left: '0px', top: '0px', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(-2px, -2px)' });
  const style = document.createElement('style');
  style.textContent = '.demo-ring { position: fixed; width: 34px; height: 34px; margin: -17px 0 0 -17px; border: 3px solid #1a5ff0; border-radius: 50%; pointer-events: none; z-index: 2147483646; animation: demo-ring .5s ease-out forwards; } @keyframes demo-ring { from { transform: scale(.3); opacity: 1; } to { transform: scale(1); opacity: 0; } }';
  document.documentElement.append(style, p);
  window.__demo = {
    move(x, y) { p.style.left = x + 'px'; p.style.top = y + 'px'; },
    ring(x, y) { const r = document.createElement('div'); r.className = 'demo-ring'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.documentElement.append(r); setTimeout(() => r.remove(), 600); },
  };
})()`;

function actor(page) {
  let at = { x: W / 2, y: H / 2 };
  const show = () => page.eval(`${POINTER}; window.__demo.move(${at.x}, ${at.y})`);
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const a = {
    async to(x, y, ms = 500, buttons = 0) {
      const from = at;
      const steps = Math.max(4, Math.round(ms / 40));
      for (let i = 1; i <= steps; i++) {
        const k = ease(i / steps);
        at = { x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k };
        await show();
        await page.mouseMove(at.x, at.y, { buttons });
        await sleep(ms / steps);
      }
    },
    async click(x, y, { modifiers = 0, ms = 500 } = {}) {
      await a.to(x, y, ms);
      await sleep(120);
      await page.eval(`window.__demo.ring(${x}, ${y})`);
      await page.clickAt(x, y, { modifiers });
      await sleep(250);
    },
    async clickOn(sel, opts) { const c = await center(page, sel); await a.click(c.x, c.y, opts); },
    async drag(x0, y0, x1, y1, ms = 900) {
      await a.to(x0, y0, 400);
      await page.eval(`window.__demo.ring(${x0}, ${y0})`);
      await page.mouseDown(x0, y0);
      await a.to(x1, y1, ms, 1);
      await page.mouseUp(x1, y1);
      await sleep(250);
    },
    async type(text, per = 30) { for (const ch of text) { await page.type(ch); await sleep(per); } },
    show,
  };
  return a;
}
/** The centre of an element where it is (no scrolling). */
const center = (page, sel) => page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`, 20000);
/** The client rectangle of the first text-layer span (page 1) matching `re`. */
const spanRect = (page, re) => page.waitFor(`(() => { const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].find((x) => ${re}.test(x.textContent)); if (!s) return null; const r = s.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`, 20000);

// ---------------------------------------------------------------------------
// Recording and assembling.

function recorder(page) {
  const frames = [];
  let on = false;
  let loop = null;
  return {
    start() {
      on = true;
      loop = (async () => { while (on) { const t = Date.now(); frames.push({ t, png: await page.screenshot() }); const d = 90 - (Date.now() - t); if (d > 0) await sleep(d); } })();
    },
    async stop() { on = false; await loop; return frames; },
  };
}

/** Frames ({ t, png }) to a looping GIF; the last frame held `hold` ms. */
function assemble(frames, file, hold = 1200) {
  const decoded = frames.map((f) => PNG.sync.read(f.png));
  const { width, height } = decoded[0];
  // One palette for the clip, from a sample of its frames (255 colours; index 255 is "unchanged").
  const pick = decoded.filter((_, i) => i % Math.max(1, Math.floor(decoded.length / 8)) === 0);
  const sample = new Uint8Array(pick.length * width * height * 4 / 4);
  let o = 0;
  for (const d of pick) for (let i = 0; i < d.data.length; i += 16) { sample.set(d.data.subarray(i, i + 4), o); o += 4; }
  const palette = quantize(sample.subarray(0, o), 255);
  while (palette.length < 255) palette.push([0, 0, 0]);
  const full = [...palette, [255, 0, 255]];
  const gif = GIFEncoder();
  let prev = null;
  for (let i = 0; i < decoded.length; i++) {
    const index = applyPalette(decoded[i].data, palette);
    const delay = i + 1 < decoded.length ? Math.max(40, frames[i + 1].t - frames[i].t) : hold;
    if (prev) {
      const out = new Uint8Array(index.length);
      for (let k = 0; k < index.length; k++) out[k] = index[k] === prev[k] ? 255 : index[k];
      gif.writeFrame(out, width, height, { transparent: true, transparentIndex: 255, delay, dispose: 1 });
    } else gif.writeFrame(index, width, height, { palette: full, delay, repeat: 0, dispose: 1 });
    prev = index;
  }
  gif.finish();
  fs.writeFileSync(file, gif.bytes());
  return { frames: decoded.length, seconds: (frames.at(-1).t - frames[0].t + hold) / 1000, bytes: fs.statSync(file).size };
}

// ---------------------------------------------------------------------------
// The clips. Each starts on a fresh page and records from its first frame.

let lastPage = null;
async function openPaper(browser, srv, view = 'pdf') {
  const page = lastPage = await browser.newPage(`${srv.base}/?repo=${encodeURIComponent(srv.repo)}&file=${encodeURIComponent('paper/paper.tex')}`, { width: W, height: H });
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => /Harmonic/.test(s.textContent))`, 30000);
  // The tab keeps the view an earlier clip left it in.
  if (await page.eval(`!document.querySelector('[data-view=${view}].active, [data-view=${view}][aria-pressed=true], [data-view=${view}][aria-selected=true]')`)) { await page.eval(`document.querySelector('[data-view=${view}]').click()`); await sleep(1200); }
  // The PDF's own toolbar (the one whose pane holds .pdf-scroll), marked for the selectors below.
  await page.waitFor(`(() => {
    const t = [...document.querySelectorAll('.toolbar')].find((tb) => { let p = tb.parentElement; while (p && !p.querySelector('.pdf-scroll')) p = p.parentElement; return p && p.querySelectorAll('.toolbar').length === 1; });
    if (t) t.setAttribute('data-pdf-toolbar', ''); return !!t; })()`);
  await sleep(800);
  return page;
}
const openClaude = async (page) => {
  if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.eval(`document.querySelector('[data-activity=claude]').click()`);
  await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] textarea.general-input")');
  // Each clip starts with an empty conversation.
  await page.eval(`document.querySelector('.agent-panel[data-agent=claude] [aria-label="Start a new conversation"]')?.click()`);
  await sleep(600);
};

const CLIPS = {
  /** Select an area of the PDF, make a Note, ask, send it from the prompt box, and see the reply. */
  async note(browser, srv) {
    fs.writeFileSync(srv.scripts, JSON.stringify([{ pause: 300, blocks: [{ type: 'text', text: 'The constant C depends only on the slit: the bound comes from comparing the conformal images of [0, ε] and of the circle |z| = r, so the exponent 1/2 is sharp.' }] }]));
    const page = await openPaper(browser, srv);
    await openClaude(page);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(500);
    await a.clickOn('[data-pdf-toolbar] [data-tool=rect]');
    const top = await spanRect(page, '/^Theorem 1/');
    const bottom = await spanRect(page, '/\\(1\\)/');
    await a.drag(top.left - 8, top.top - 6, bottom.right + 6, bottom.bottom + 6);
    await page.waitFor(`!!document.querySelector('.note-popup .note-input')`, 20000);
    await sleep(300);
    await a.clickOn('.note-popup .note-input');
    await a.type('Where does C come from?');
    await sleep(200);
    await a.clickOn('.agent-panel[data-agent=claude] [data-action=send]');
    await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg')].some((m) => /exponent 1\\/2 is sharp/.test(m.textContent))`, 30000);
    await sleep(600);
    const frames = await rec.stop();
    await page.close();
    return frames;
  },

  /** The agent changes one place; accept it in the review. */
  async review(browser, srv) {
    await srv.api('PUT', '/api/repo/settings', { repo: srv.repo, set: { reviewMode: 'review', autoBuild: true } });
    fs.writeFileSync(srv.scripts, JSON.stringify([{ write: { 'paper/paper.tex': EDITED }, pause: 400, blocks: [{ type: 'text', text: 'I shortened the first sentence of the abstract.' }] }]));
    const page = await openPaper(browser, srv);
    await openClaude(page);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(400);
    await a.clickOn('.agent-panel[data-agent=claude] textarea.general-input');
    await a.type('Shorten the abstract.');
    await a.clickOn('.agent-panel[data-agent=claude] [data-action=send]');
    await page.waitFor(`!!document.querySelector('.btn.icon.accept')`, 90000);
    await sleep(1000);
    await a.clickOn('.btn.icon.accept');
    await sleep(1400);
    const frames = await rec.stop();
    await page.close();
    fs.writeFileSync(path.join(srv.repo, 'paper', 'paper.tex'), PAPER);
    await srv.api('PUT', '/api/repo/settings', { repo: srv.repo, unset: ['reviewMode', 'autoBuild'] });
    await buildPaper(srv);
    return frames;
  },

  /** Cmd/Ctrl+click: from the PDF to the matching TeX line, and back (the sync shortcut). */
  async sync(browser, srv) {
    const page = await openPaper(browser, srv);
    // Room for the PDF: the sidebar hidden (it comes back at the end of the clip).
    await page.eval(`document.querySelector('[data-action=sidebar-pin]').click()`);
    await sleep(1200);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(500);
    // PDF → TeX: Cmd/Ctrl+click on a word; the source opens beside the PDF at that line.
    const w = await spanRect(page, '/denote the harmonic/');
    await a.click(w.left + 120, (w.top + w.bottom) / 2, { modifiers: MOD });
    await page.waitFor(`[...document.querySelectorAll('.cm-line')].some((l) => l.textContent.includes('setminus [0, 1]'))`, 10000);
    await sleep(1800);
    // TeX → PDF: a line of the source (the theorem), then the sync shortcut (⌘⌃J / Ctrl+Alt+J).
    const line = await page.waitFor(`(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('setminus [0, 1]')); if (!l) return null; const r = l.getBoundingClientRect(); return r.top > 100 && r.bottom < ${H - 40} ? { x: r.left + 90, y: r.top + r.height / 2 } : null; })()`, 10000);
    await a.click(line.x, line.y);
    await sleep(500);
    await page.key('j', 'KeyJ', 74, process.platform === 'darwin' ? 6 : 3);
    await sleep(2200);
    const frames = await rec.stop();
    await page.eval(`document.querySelector('[data-action=sidebar-pin]').click()`);
    await sleep(300);
    await page.close();
    return frames;
  },

  /** The Trim buttons: Trim all sides, No trim, and back to Trim top and bottom (the default). */
  async trim(browser, srv) {
    const page = await openPaper(browser, srv);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(500);
    // The menu stays open while trimming, so the page changes under it at each click.
    await a.clickOn('[data-pdf-toolbar] .menu-toggle');
    await page.waitFor(`!!document.querySelector('.trim-row')`);
    await sleep(400);
    for (const which of ['all-sides', 'none', 'top-bottom']) {
      await a.clickOn(`.trim-row [data-action=trim-${which}]`);
      await sleep(900);
    }
    await page.key('Escape', 'Escape', 27);
    await sleep(500);
    const frames = await rec.stop();
    await page.close();
    return frames;
  },
};

// ---------------------------------------------------------------------------

async function main() {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CLIPS);
  for (const c of wanted) if (!CLIPS[c]) throw new Error(`no clip ${c} (${Object.keys(CLIPS).join(', ')})`);
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('build the web app first (npm run build)');
  const chrome = findChrome();
  if (!chrome) throw new Error('no Chrome or Chromium (set CHROME)');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-demo-'));
  const srv = await startServer(tmp);
  const browser = await launchBrowser(chrome);
  try {
    await buildPaper(srv);
    fs.mkdirSync(OUT, { recursive: true });
    for (const c of wanted) {
      const frames = await CLIPS[c](browser, srv).catch(async (e) => {
        if (process.env.DEMO_FRAMES && lastPage) { fs.mkdirSync(process.env.DEMO_FRAMES, { recursive: true }); fs.writeFileSync(path.join(process.env.DEMO_FRAMES, `${c}-fail.png`), await lastPage.screenshot()); }
        throw e;
      });
      if (process.env.DEMO_FRAMES) { // a few frames as PNG, to look at
        fs.mkdirSync(process.env.DEMO_FRAMES, { recursive: true });
        for (let i = 0; i < 6; i++) { const k = Math.min(frames.length - 1, Math.round(i * (frames.length - 1) / 5)); fs.writeFileSync(path.join(process.env.DEMO_FRAMES, `${c}-${i}.png`), frames[k].png); }
      }
      const r = assemble(frames, path.join(OUT, `${c}.gif`));
      console.log(`${c}.gif: ${r.frames} frames, ${r.seconds.toFixed(1)} s, ${(r.bytes / 1e6).toFixed(2)} MB`);
    }
  } finally {
    await browser.close();
    srv.child.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
