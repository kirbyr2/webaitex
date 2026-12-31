#!/usr/bin/env node
// The README's demo animations (docs/demo/*.gif), recorded automatically.
//
//   npm run build && node scripts/demo-gifs.mjs [clip …]
//
// Starts a temporary WebAiTeX in local mode the way the e2e tests do (a
// temporary config, repository and demo paper; Claude Code and Codex replaced
// by test/fixtures/fake-claude.mjs and fake-codex.mjs, whose replies and edit
// come from a fixed script, and a long conversation written as a fixed
// transcript, so every run gives the same result), opens it in the headless
// Chrome of test/fixtures/browser.mjs at 1280×800 in the light theme, and
// plays each clip with a drawn pointer (a ring on each click). Frames are
// screenshots; they are assembled into a looping GIF with gifenc (one
// palette for the clip, unchanged pixels left transparent so the files stay
// small). The devices clip records a computer page and a phone page at once
// and joins each pair of frames side by side. Needs latexmk, Chrome or
// Chromium (CHROME=…) and the dev dependencies gifenc and pngjs.
// Clips: note, review, navigation, diagram, devices, drafts (all by default, in
// this order: review continues note's conversation, whose last message it waits
// for; diagram and drafts are independent of the others).
// DEMO_FRAMES=dir also saves six frames of each clip there as PNG (DEMO_FRAMES_N: how many);
// DEMO_DEBUG=dir prints the time of each step and saves a few extra screenshots there.
import '../test/fixtures/pageaddress.mjs';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import gifenc from 'gifenc';
import { findChrome, launchBrowser } from '../test/fixtures/browser.mjs';
import { writeAddress } from '../shared/links.js';

const { GIFEncoder, quantize, applyPalette } = gifenc;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.DEMO_OUT || path.join(ROOT, 'docs', 'demo'); // DEMO_OUT: elsewhere (the test)
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.mjs');
const FAKE_CODEX = path.join(ROOT, 'test', 'fixtures', 'fake-codex.mjs');
const W = 1280;
const H = 800;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isMac = process.platform === 'darwin';

const PAPER = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,amssymb,amsthm}
\usepackage[colorlinks,linkcolor=blue,citecolor=blue]{hyperref}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}{Lemma}
\newcommand{\abs}[1]{\left|#1\right|}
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
images of $[0, \varepsilon]$ and of the circle $|z| = r$. The map keeps
angles: with $\theta = \arg \varphi'(z)$,
\begin{equation}\label{eq:jacobian}
  \begin{aligned}
    D\varphi(z) &= \begin{pmatrix} u_x & u_y \\ v_x & v_y \end{pmatrix} \\
      &= \abs{\varphi'(z)} \begin{pmatrix} \cos\theta & -\sin\theta \\ \sin\theta & \cos\theta \end{pmatrix}.
  \end{aligned}
\end{equation}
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

\section{The conformal map}
The map
\begin{equation}\label{eq:map}
  \varphi(z) = 2z - 1 + 2\sqrt{z(z - 1)}
\end{equation}
takes $\Omega$ onto $\{|w| > 1\}$ with $\varphi(\infty) = \infty$, the branch
of the root behaving like $z - 1/2$ at infinity. It sends the tip $0$ of the
slit to $-1$ and opens it like a square root.

\begin{lemma}\label{lem:tip}
For $|z| < 1/2$ we have
$\tfrac{1}{2}\sqrt{|z|} \le |\varphi(z) + 1| \le 3\sqrt{|z|}$.
\end{lemma}

The harmonic measure of an arc $I$ of the unit circle seen from $w$ is the
Poisson integral
\begin{equation}\label{eq:poisson}
  \omega(w, I, \{|w| > 1\}) = \frac{1}{2\pi} \int_I \frac{|w|^2 - 1}{|w - \zeta|^2} \, |d\zeta|.
\end{equation}
The image of $[0, \varepsilon]$ is an arc of length at most $4\sqrt{\varepsilon}$
around $-1$, and Lemma~\ref{lem:tip} bounds $|w - \zeta|$ from below on it.
Inserting both into \eqref{eq:poisson} gives \eqref{eq:main}.

\section{Several slits}
The argument is local: only the slit whose tip is near $z$ matters, up to a
constant. Let $\Omega_n = \mathbb{C} \setminus \bigcup_{k=1}^{n} [a_k, b_k]$
with disjoint slits on the real line, and let $\delta$ be the smallest
distance between two of them.

\begin{theorem}\label{thm:several}
For every $z \in \Omega_n$ with $|z - a_k| < \delta / 2$,
\begin{equation}\label{eq:several}
  \omega(z, [a_k, a_k + \varepsilon], \Omega_n) \le C_n \sqrt{\varepsilon / |z - a_k|},
\end{equation}
where $C_n$ depends only on $n$ and on $\delta / \max_k |b_k - a_k|$.
\end{theorem}

\begin{proof}
On the circle $|z - a_k| = \delta / 2$ the harmonic measure of
$[a_k, a_k + \varepsilon]$ in $\Omega_n$ is at most its harmonic measure in
$\mathbb{C} \setminus [a_k, b_k]$, by the maximum principle. The estimate \eqref{eq:main}
of Theorem~\ref{thm:main}, rescaled, bounds the latter.
\end{proof}

\section{Remarks}
The exponent $1/2$ in \eqref{eq:main} and \eqref{eq:several} is sharp: the
lower bound follows from the same Poisson integral, since the image arc of
$[0, \varepsilon]$ has length at least $\sqrt{\varepsilon}$. For slits in general
position the same proof works with $\delta$ the smallest distance between
two slits; only the rescaling in the last step changes.

\begin{thebibliography}{9}
\bibitem{carleson} L. Carleson, \emph{On the support of harmonic measure for sets of Cantor type}, 1985.
\bibitem{jones} P. Jones and T. Wolff, \emph{Hausdorff dimension of harmonic measures in the plane}, 1988.
\end{thebibliography}
\end{document}
`;
/** The agent's edit in the review clip: the constant of (1) made explicit. */
const EDITED = PAPER.replace('\\le C \\sqrt{\\varepsilon / |z|}', '\\le \\tfrac{4}{\\pi} \\sqrt{\\varepsilon / |z|}');
if (EDITED === PAPER) throw new Error('the review edit does not apply');
/** The line of the several-slit estimate (5), cited by the long conversation's reply. */
const SEVERAL_LINE = PAPER.split('\n').findIndex((l) => l.includes('C_n \\sqrt')) + 1;

const NOTE_REPLY = 'Because φ is conformal: the Cauchy–Riemann equations u_x = v_y, u_y = −v_x make Dφ a multiple of a rotation, so the map keeps angles. That is also why C depends only on the slit: the bound comes from comparing the conformal images of [0, ε] and of the circle |z| = r, so it does not depend on z or ε.';

// ---------------------------------------------------------------------------
// The long conversation of the navigation clip: a fixed transcript of 40 turns
// about the demo paper. TARGET is the turn the clip jumps to; its reply cites
// the several-slit estimate.

const TARGET = 26;
const LONG_TURNS = [
  ['Read paper/paper.tex and summarise the main result in two sentences.', 'Theorem 1 bounds the harmonic measure of the first ε of the slit [0, 1], seen from a point z near the tip, by C √(ε/|z|). The exponent 1/2 comes from the square-root behaviour of the conformal map at the tip and is sharp.'],
  ['Does the abstract promise more than we prove?', 'No. It promises one sharp estimate near the tip and a short proof, and that is what Sections 1 and 2 give.'],
  ['Why do we restrict Theorem 1 to |z| < 1/2?', 'Two reasons.\n\nFirst, Lemma 1 needs it: the square-root behaviour of φ near 0 holds with the stated constants only while z stays away from the other tip at 1.\n\nSecond, far from the tip the estimate is not interesting: for |z| ≥ 1/2 the harmonic measure of [0, ε] is already of order √ε, and the factor 1/√|z| is bounded.\n\nAny radius below 1 would do with worse constants; 1/2 keeps Lemma 1 clean.'],
  ['Should Ω be called a slit domain or a slit plane?', '"Slit plane" is more precise for ℂ ∖ [0, 1]. Keep "slit domains" in the title, since Section 3 treats several slits.'],
  ['Check the formula for φ in (3). Is the branch of the square root clear?', 'It is now. The sentence after (3) fixes the branch that behaves like z − 1/2 at infinity, so φ(z) ≈ 4z there and |φ| > 1 on all of Ω. Without it, the other branch would map Ω into the disc.'],
  ['Is the constant 1/2 in Lemma 1 right?', 'It is safe but not tight. Near 0, φ(z) + 1 = 2√(−z) + O(|z|), so both constants tend to 2 as z → 0. For |z| < 1/2 the error term can be as large as the main term, and 1/2 and 3 cover that.'],
  ['Would sharper constants in Lemma 1 change anything?', 'Only the value of C. The exponent comes from the square root alone.'],
  ['Does the Carleson citation fit here?', 'It fits as background for estimates of harmonic measure near the boundary, but the 1985 paper is about Cantor-type sets. If you want a citation for the slit case itself, a textbook such as Garnett and Marshall is closer.'],
  ['What year is the Jones and Wolff paper?', '1988, Acta Mathematica 161. The bibliography already says 1988.'],
  ['Is the figure needed?', 'It helps a reader who skims: it shows that the tip at 0 is where everything happens. It is small, so I would keep it.'],
  ['Make the caption say where the tip is.', 'Suggested caption: "The slit [0, 1] in the plane; the estimate concerns points near its tip at 0." It is longer, so it is up to you; I have not changed the file.'],
  ['Explain the Poisson integral step in (4) in plain words.', 'After the map, the slit becomes the unit circle and the first ε of the slit becomes a short arc around −1.\n\nThe harmonic measure of an arc, seen from w outside the disc, is the Poisson integral (4): roughly the arc length times (|w|² − 1) / |w − ζ|².\n\nThe arc has length about 4√ε. The point w = φ(z) is at distance about 2√|z| from −1 by Lemma 1, and |w|² − 1 is of the same order. Putting these together leaves √ε / √|z| times a constant, which is (1).'],
  ['Is the arc length bound 4√ε correct?', 'Yes. Each side of [0, ε] maps to an arc of length about 2√ε, and the two sides together give at most 4√ε for ε < 1/4.'],
  ['Where do both sides of the slit enter?', 'Only in the arc length: [0, ε] has two sides as a boundary set, and both map to the circle, one on each side of −1.'],
  ['Could Theorem 1 hold for every z, not just near the tip?', 'With 1/√|z| replaced by 1/√dist(z, tip) it holds everywhere with a larger constant, but the statement gets heavier for little gain. I would leave it.'],
  ['What happens at the other tip, z = 1?', 'The same by symmetry: z ↦ 1 − z swaps the tips.'],
  ['Give me a one-line intuition for the exponent 1/2.', 'The conformal map opens the tip by a square root, so distances near the tip are square-rooted.'],
  ['Is the estimate sharp? Show the lower bound.', 'Yes. The image arc of [0, ε] has length at least √ε, and on it |w − ζ| is at most a constant times √|z|. The Poisson integral is then at least a constant times √ε / √|z|, so no smaller exponent works.'],
  ['Should the lower bound be a proposition?', 'A remark is enough: it is two lines and uses nothing new. Section 4 now says it.'],
  ['Check that ω(z, E, Ω) is used consistently.', 'Yes. Sections 1 and 2 use ω(z, E, Ω), (4) uses ω(w, I, {|w| > 1}), and Theorem 2 uses Ω_n.'],
  ['Do the equation references point to the right numbers?', 'Yes: (1) is the main estimate, (2) the Jacobian of the map, (3) the map, (4) the Poisson integral and (5) the several-slit estimate, and every \\eqref uses a label.'],
  ['Are there warnings in the last build?', 'None about references or citations. One overfull box comes from the Poisson integral at 11pt, about 2 pt, which is not visible in the PDF.'],
  ['How long is the paper now?', 'Three short pages: Theorem 1 and its proof on the first, then the conformal map, Theorem 2 and the remarks.'],
  ['Should the Remarks come before Several slits?', 'No. The sharpness remark covers (5) too, so it reads better after Theorem 2.'],
  ['Is "The conformal map" a good name for Section 2?', 'It says what the section does. "Proof of Theorem 1" would also work, since the section finishes that proof; either is fine.'],
  ['Summarise what changed in Section 3 today.', 'Theorem 2 now states the dependence of C_n explicitly (on n and on δ / max |b_k − a_k|), and its proof is two sentences: compare with a single slit by the maximum principle, then rescale Theorem 1.'],
  ['Where is the several-slit estimate stated?', `In Theorem 2, at \`paper/paper.tex:${SEVERAL_LINE}\`: estimate (5) holds near each tip a_k, with a constant C_n that depends only on n and on δ / max |b_k − a_k|.`],
  ['Does C_n really depend on n?', 'Not with this proof: the comparison with a single slit gives a constant that depends only on the ratio. I would drop n from the subscript, or say "C_n may depend on n" if you plan a sharper version.'],
  ['What if two slits are very close?', 'Then δ is small and the circle |z − a_k| = δ/2 is small, so the theorem covers only points very near the tip. That is the honest statement: two nearby slits interact, and the single-slit bound fails between them.'],
  ['Is the proof of Theorem 2 complete?', 'Almost. The maximum principle step compares two harmonic functions on the disc |z − a_k| < δ/2 minus the slit, and needs the boundary values to compare on the circle and on the slit.\n\nOn the slit both are 1 on [a_k, a_k + ε] and 0 elsewhere. On the circle the inequality holds because Ω_n ⊂ ℂ ∖ [a_k, b_k].\n\nThat second point deserves half a sentence; the rest is fine.'],
  ['Write that half sentence.', 'After "by the maximum principle": ", since Ω_n is contained in ℂ ∖ [a_k, b_k]".'],
  ['Should the maximum principle be cited?', 'No, it is standard. A citation would look odd in a two-page note.'],
  ['Does it work for slits anywhere, not only on the real line?', 'Yes, for disjoint segments in general position: only δ and the lengths enter. Section 4 says so.'],
  ['Proofread the Remarks.', 'It reads well. One small point: "only the rescaling in the last step changes" could say "only the rescaling in the proof of Theorem 2 changes", to point to the right step.'],
  ['Is the title still right with Theorem 2?', 'Yes, "Slit Domains" covers both theorems.'],
  ['Draft two sentences for the cover letter.', 'We give a short proof of a sharp estimate for the harmonic measure of a slit near its tip, with exponent 1/2. The argument extends to finitely many slits with an explicit dependence of the constant on their separation.'],
  ['Which kind of journal suits a short note like this?', 'A journal that publishes short notes in complex analysis or potential theory, with a page limit of about ten pages.'],
  ['Check the bibliography against a plain style.', 'Both entries give authors, title and year. A plain style also wants the journal, volume and pages; I can add them if you want.'],
  ['Add them.', 'Added: Carleson, Ann. Acad. Sci. Fenn. 10 (1985), 113–123; Jones and Wolff, Acta Math. 161 (1988), 131–144. Please check the page numbers against your copies.'],
  ['Any last issues before I send it to my coauthor?', 'Two small ones: make the constant C in (1) explicit if you know it, and decide whether C_n keeps its subscript. Otherwise it is ready.'],
];
if (LONG_TURNS.length !== 40) throw new Error(`the long conversation has ${LONG_TURNS.length} turns`);

/** Write the long conversation as a Claude Code transcript of `repo`; its session id. */
function writeLongConversation(tmp, repo) {
  const id = 'demo-long-conversation';
  const dir = path.join(tmp, 'claude', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  let parent = null;
  const t0 = Date.now() - 3 * 3600e3;
  LONG_TURNS.forEach(([q, a], k) => {
    for (const [i, message] of [[0, { role: 'user', content: q }], [1, { id: `msg_demo_${k}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: a }] }]]) {
      const uuid = `${id}-${k}-${i}`;
      lines.push(JSON.stringify({ type: message.role, message, uuid, parentUuid: parent, sessionId: id, cwd: repo, timestamp: new Date(t0 + (2 * k + i) * 60e3).toISOString() }));
      parent = uuid;
    }
  });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  return id;
}

/** A Codex thread with one earlier exchange (fake-codex's storage); its id. */
function writeCodexThread(dir, repo) {
  const id = 'thread-demo-codex';
  const at = Math.floor(Date.now() / 1000) - 600;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
    id, cwd: repo, createdAt: at, updatedAt: at, preview: 'Is Theorem 1 stated for the right domain?',
    turns: [{ id: 'turn-demo-1', startedAt: at, status: 'completed', items: [
      { type: 'userMessage', id: 'u-demo-1', content: [{ type: 'text', text: 'Is Theorem 1 stated for the right domain?' }] },
      { type: 'agentMessage', id: 'a-demo-1', text: 'Yes: Ω is the plane minus the slit [0, 1], and the estimate is for |z| < 1/2, near the tip at 0.' },
    ] }],
  }));
  return id;
}

// ---------------------------------------------------------------------------
// The temporary server.

/** fetch, once more when a kept-alive connection was closed under it. */
async function retryFetch(url, opts) {
  try { return await fetch(url, opts); } catch (e) {
    if (!/fetch failed/.test(e.message)) throw e;
    await sleep(200);
    return fetch(url, opts);
  }
}

async function startServer(tmp) {
  const repo = path.join(tmp, 'demo');
  const cfg = path.join(tmp, 'config');
  const scripts = path.join(tmp, 'scripts.json');
  const codexScript = path.join(tmp, 'codex-script.json');
  const codexDir = path.join(tmp, 'codex');
  fs.mkdirSync(path.join(repo, 'paper'), { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'paper', 'paper.tex'), PAPER);
  fs.mkdirSync(cfg);
  fs.writeFileSync(scripts, '[]');
  fs.writeFileSync(codexScript, '[]');
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ claudePath: FAKE, codexPath: FAKE_CODEX, sandbox: 'off', predictNext: { claude: false, codex: false }, fileBrowserRoot: tmp, uiAppearance: 'light', uiLanguage: 'en' }));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', '0'], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), WEBAITEX_MODE: '', WEBAITEX_LATEST_URL: 'http://127.0.0.1:9/', WEBAITEX_NPM_REGISTRY: 'http://127.0.0.1:9', WEBAITEX_AGY_MANIFESTS: 'http://127.0.0.1:9' /* no update checks */, FAKE_CLAUDE_LIMITS: scripts, FAKE_CLAUDE_SESSION: 'unique', FAKE_CODEX_DIR: codexDir, FAKE_CODEX_SCRIPT: codexScript },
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
    const r = await retryFetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  const workspace = async () => (await api('GET', `/api/repo/workspace?repo=${encodeURIComponent(repo)}`)).workspace || {};
  const patch = (p) => api('POST', '/api/repo/workspace/patch', { repo, patch: p });
  // The review clip starts the agent's edit of the note clip's last message by creating this file.
  const reviewGo = path.join(tmp, 'review-go');
  return { child, base, repo, tmp, scripts, codexScript, codexDir, api, workspace, patch, reviewGo };
}

async function buildPaper(srv) {
  await srv.api('POST', '/api/paper/open', { repo: srv.repo, file: 'paper/paper.tex' });
  await srv.api('POST', '/api/paper/build', { repo: srv.repo, root: 'paper/paper.tex' });
  const deadline = Date.now() + 90000;
  for (;;) {
    const st = (await (await retryFetch(`${srv.base}/api/paper/status?repo=${encodeURIComponent(srv.repo)}&root=paper%2Fpaper.tex`)).json()).status;
    if (st.pdf && st.state !== 'building') return;
    if (Date.now() > deadline) throw new Error(`no PDF: ${JSON.stringify(st)}`);
    await sleep(300);
  }
}

// ---------------------------------------------------------------------------
// The drawn pointer (a finger dot on the phone) and the actions that move it.

const POINTER = (touch) => `(() => {
  if (window.__demo) return;
  const p = document.createElement('div');
  p.id = 'demo-pointer';
  p.innerHTML = ${JSON.stringify(touch
    ? '<div style="width:30px;height:30px;border-radius:50%;background:rgba(40,40,40,.28);border:2px solid rgba(255,255,255,.85);transform:translate(-15px,-15px)"></div>'
    : '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25 L14.5 23.5 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>')};
  Object.assign(p.style, { position: 'fixed', left: '0px', top: '0px', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(-2px, -2px)' });
  const style = document.createElement('style');
  style.textContent = '.demo-ring { position: fixed; width: 34px; height: 34px; margin: -17px 0 0 -17px; border: 3px solid #1a5ff0; border-radius: 50%; pointer-events: none; z-index: 2147483646; animation: demo-ring .5s ease-out forwards; } @keyframes demo-ring { from { transform: scale(.3); opacity: 1; } to { transform: scale(1); opacity: 0; } }'
    + ' .demo-keys { position: fixed; left: 50%; bottom: 64px; transform: translateX(-50%); z-index: 2147483646; pointer-events: none; padding: 10px 18px; border-radius: 10px; background: rgba(20,20,24,.82); color: #fff; font: 600 22px/1.2 -apple-system, "Segoe UI", sans-serif; letter-spacing: .5px; }';
  document.documentElement.append(style, p);
  window.__demo = {
    move(x, y) { p.style.left = x + 'px'; p.style.top = y + 'px'; },
    ring(x, y) { const r = document.createElement('div'); r.className = 'demo-ring'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.documentElement.append(r); setTimeout(() => r.remove(), 600); },
    keys(text, ms) { const k = document.createElement('div'); k.className = 'demo-keys'; k.textContent = text; document.documentElement.append(k); setTimeout(() => k.remove(), ms); },
  };
})()`;

function actor(page, { touch = false, w = W, h = H, rec = null } = {}) {
  const input = (fn) => (rec ? rec.hold(fn) : fn());
  let at = { x: w / 2, y: h / 2 };
  const show = () => page.eval(`${POINTER(touch)}; window.__demo.move(${at.x}, ${at.y})`);
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const a = {
    get at() { return at; },
    async to(x, y, ms = 500, buttons = 0) {
      const from = at;
      // Each step waits for a frame: fewer steps while two pages are recorded.
      const steps = Math.max(3, Math.round(ms / (rec ? 200 : 75)));
      const t0 = Date.now();
      for (let i = 1; i <= steps; i++) {
        const k = ease(i / steps);
        at = { x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k };
        await show();
        if (!touch) await input(() => page.mouseMove(at.x, at.y, { buttons }));
        const d = t0 + (ms * i) / steps - Date.now();
        if (d > 0) await sleep(d);
      }
    },
    async click(x, y, { modifiers = 0, ms = 500, button = 'left' } = {}) {
      await a.to(x, y, ms);
      await sleep(120);
      await page.eval(`window.__demo.ring(${x}, ${y})`);
      await input(() => (touch ? page.tap(x, y) : page.clickAt(x, y, { modifiers, button })));
      await sleep(250);
    },
    async clickOn(sel, opts) { const c = await center(page, sel); await a.click(c.x, c.y, opts); },
    /** Like clickOn, the element clicked from script (where synthesized input does not reach it). */
    async press(sel, ms = 500) {
      const c = await center(page, sel);
      await a.to(c.x, c.y, ms);
      await sleep(120);
      await page.eval(`window.__demo.ring(${c.x}, ${c.y})`);
      await input(() => page.eval(`document.querySelector(${JSON.stringify(sel)}).click()`));
      await sleep(250);
    },
    async drag(x0, y0, x1, y1, ms = 900) {
      await a.to(x0, y0, 400);
      await page.eval(`window.__demo.ring(${x0}, ${y0})`);
      await page.mouseDown(x0, y0);
      await a.to(x1, y1, ms, 1);
      await page.mouseUp(x1, y1);
      await sleep(250);
    },
    /** Typing, a few characters at a time (each call also waits for a screenshot). */
    async type(text, per = 3) { for (let i = 0; i < text.length; i += per) await input(() => page.type(text.slice(i, i + per))); },
    /** A key press, its keys shown on screen. */
    async keys(label, key, code, keyCode, modifiers) {
      await page.eval(`window.__demo.keys(${JSON.stringify(label)}, 1300)`);
      await sleep(250);
      await page.key(key, code, keyCode, modifiers);
    },
    show,
  };
  return a;
}
/** The centre of an element where it is (no scrolling). */
const center = (page, sel) => page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`, 20000);
/** The client rectangle of the first text-layer span (on `pageNo`) matching `re`. */
const spanRect = (page, re, pageNo = 1) => page.waitFor(`(() => { const s = [...document.querySelectorAll('.pdf-page[data-page="${pageNo}"] .textLayer span')].find((x) => ${re}.test(x.textContent)); if (!s) return null; const r = s.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`, 20000);

// ---------------------------------------------------------------------------
// Recording and assembling.

/**
 * Screenshots of the pages, about every 90 ms; each frame { t, png } (one
 * page) or { t, pngs } (several). With several pages each screenshot brings
 * its page to the front, so input goes through hold(): it waits for the frame
 * being taken and no frame starts until the input is done.
 */
function recorder(...pages) {
  // A phone page (2 device pixels per CSS pixel) is taken at half its device size: it is scaled down anyway.
  const shot = (p) => (p.phone ? p.screenshot({ scale: 0.5 }) : p.screenshot());
  const frames = [];
  let on = false;
  let loop = null;
  let gate = null;
  let inFrame = null;
  return {
    t0: 0,
    /** With DEMO_DEBUG: the time since the start, to tune the pauses. */
    mark(label) { if (process.env.DEMO_DEBUG) console.log(`  ${((Date.now() - this.t0) / 1000).toFixed(1)} s ${label}`); },
    async hold(fn) {
      while (gate) await gate;
      let release;
      gate = new Promise((r) => { release = r; });
      try {
        if (inFrame) await inFrame;
        return await fn();
      } finally { gate = null; release(); }
    },
    start() {
      this.t0 = Date.now();
      on = true;
      loop = (async () => {
        while (on) {
          while (gate) await gate;
          let done;
          inFrame = new Promise((r) => { done = r; });
          const t = Date.now();
          const shots = [];
          for (const p of pages) shots.push(await shot(p));
          frames.push(pages.length === 1 ? { t, png: shots[0] } : { t, pngs: shots });
          inFrame = null;
          done();
          const d = 90 - (Date.now() - t);
          if (d > 0) await sleep(d);
        }
      })();
    },
    async stop() { on = false; await loop; return frames; },
  };
}

/** An RGBA image scaled down by area averaging to w × h. */
function scaleDown(src, w, h) {
  const out = new Uint8Array(w * h * 4);
  const sx = src.width / w;
  const sy = src.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0; let g = 0; let b = 0; let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * The split picture of the devices clip: about two thirds on the left the
 * computer window (scaled), on the right the phone, on a light background.
 */
function sideBySide(deskPng, phonePng) {
  const BG = [233, 236, 241];
  const out = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  for (let i = 0; i < W * H; i++) { out.data.set(BG, i * 4); out.data[i * 4 + 3] = 255; }
  const put = (img, left, top) => {
    // A thin frame around it.
    for (let y = top - 1; y <= top + img.height; y++) {
      for (let x = left - 1; x <= left + img.width; x++) {
        if (y >= top && y < top + img.height && x >= left && x < left + img.width) continue;
        out.data.set([170, 176, 186], (y * W + x) * 4);
      }
    }
    for (let y = 0; y < img.height; y++) out.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((top + y) * W + left) * 4);
  };
  const desk = scaleDown(PNG.sync.read(deskPng), 842, 526);
  const phone = PNG.sync.read(phonePng);
  const ph = H - 40;
  const p = scaleDown(phone, Math.round((phone.width * ph) / phone.height), ph);
  const gap = (W - desk.width - p.width) / 3;
  put(desk, Math.round(gap), Math.round((H - desk.height) / 2));
  put(p, Math.round(2 * gap + desk.width), 20);
  return out;
}

/** Frames ({ t, png } or { t, pngs }) to a looping GIF; the last frame held `hold` ms. */
function assemble(frames, file, hold = 1200) {
  const decoded = frames.map((f) => (f.pngs ? sideBySide(...f.pngs) : PNG.sync.read(f.png)));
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
// No "Open with the WebAiTeX app" prompt in the recordings.
const INIT = `try { localStorage.setItem('webaitex-open-in-app', 'never'); } catch {}`;
const paperUrl = (srv) => `${srv.base}/${writeAddress({ repo: srv.repo, file: 'paper/paper.tex' })}`;
async function openPaper(browser, srv, view = 'pdf') {
  const page = lastPage = await browser.newPage(paperUrl(srv), { width: W, height: H, init: INIT });
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => /Harmonic/.test(s.textContent))`, 30000);
  // The tab keeps the view an earlier clip left it in.
  if (await page.eval(`!document.querySelector('[data-view=${view}].active, [data-view=${view}][aria-pressed=true], [data-view=${view}][aria-selected=true]')`)) { await page.eval(`document.querySelector('[data-view=${view}]').click()`); await sleep(1200); }
  // The PDF's own toolbar (the one whose pane holds .pdf-scroll), marked for the selectors below.
  await page.waitFor(`(() => {
    const t = [...document.querySelectorAll('.toolbar')].find((tb) => { let p = tb.parentElement; while (p && !p.querySelector('.pdf-scroll')) p = p.parentElement; return p && p.querySelectorAll('.toolbar').length === 1; });
    if (t) t.setAttribute('data-pdf-toolbar', ''); return !!t; })()`);
  // From the top of the first page.
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`);
  await sleep(800);
  return page;
}
const showAgent = async (page, agent) => {
  if (!(await page.eval(`!!document.querySelector(".agent-panel[data-agent=${agent}]")`))) await page.eval(`document.querySelector('[data-activity=${agent}]').click()`);
  await page.waitFor(`!!document.querySelector(".agent-panel[data-agent=${agent}] textarea.general-input")`);
};
/** The Claude panel with an empty new conversation. */
const openClaude = async (page) => {
  await showAgent(page, 'claude');
  await page.eval(`document.querySelector('.agent-panel[data-agent=claude] [aria-label="Start a new conversation"]')?.click()`);
  await sleep(600);
};
const PANEL = '.agent-panel[data-agent=claude]';
/** The client rectangle of `word` in the PDF text layer of `pageNo` (its first occurrence after `after`, a regex source). */
const wordRect = (page, word, { pageNo = 1, after = null } = {}) => page.waitFor(`(() => {
  const spans = [...document.querySelectorAll('.pdf-page[data-page="${pageNo}"] .textLayer span')];
  let from = 0;
  ${after ? `from = spans.findIndex((x) => ${after}.test(x.textContent)); if (from < 0) return null;` : ''}
  for (const s of spans.slice(from)) {
    const n = [...s.childNodes].find((c) => c.nodeType === 3 && c.data.includes(${JSON.stringify(word)}));
    if (!n) continue;
    const i = n.data.indexOf(${JSON.stringify(word)});
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${JSON.stringify(word.length)});
    const b = r.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
  }
  return null; })()`, 20000);

/** The drafts clip's reply and the next message the agent suggests. */
const DRAFTS_REPLY = 'The conformal map is φ(z) = 2z − 1 + 2√(z(z − 1)) from (3): it takes Ω onto the exterior of the unit disc and opens the tip 0 like a square root. The same comparison works for slits in arbitrary positions.';
const DRAFTS_SUGGESTION = 'Write out the comparison of the two images as a lemma';

/** The diagram clip's reply: how the paper's results depend on each other. */
const DIAGRAM_REPLY = String.raw`Everything rests on the map and the Poisson integral:

`+'```'+String.raw`mermaid
flowchart TD
  map["Map (3): $$\varphi(z) = 2z - 1 + 2\sqrt{z(z-1)}$$"] --> lem["Lemma 1: $$|\varphi(z) + 1| \approx \sqrt{|z|}$$"]
  poi["Poisson integral (4)"] --> one
  lem --> one["Theorem 1: $$\omega \le C\sqrt{\varepsilon/|z|}$$"]
  one --> two["Theorem 2: $$\omega \le C_n\sqrt{\varepsilon/|z-a_k|}$$"]
  max["Maximum principle"] --> two
`+'```'+String.raw`

Only Theorem 2 needs the maximum principle.`;
/** The navigation clip's way along the document's rail (its lines counted from 0), to Theorem 1. */
const DOC_STOPS = [{ line: 2, ms: 500, rest: 600 }, { line: 3, ms: 500, rest: 1000 }, { line: 5, ms: 800, rest: 900 }, { line: 1, ms: 1100, rest: 1300 }];

const CLIPS = {
  /**
   * Ask where you point, in the paper and in the reply: a box around Theorem 1
   * and formula (1) opens a Note with its TeX quotation; pressing the end
   * handle shows the context around it, dragging it down takes in the next
   * line, dragging the start handle inward leaves out the first; the question
   * goes with the Note's send icon and the reply streams in. Then a phrase of
   * the reply, quoted as a Note, asks for the constant and is sent (the review
   * clip goes on from there).
   */
  async note(browser, srv) {
    fs.rmSync(srv.reviewGo, { force: true });
    fs.writeFileSync(srv.scripts, JSON.stringify([
      { pause: 120, blocks: [{ type: 'text', text: NOTE_REPLY }] },
      // The reply Note's turn: its edit waits for the review clip's recording (srv.reviewGo).
      { waitFile: srv.reviewGo, write: { 'paper/paper.tex': EDITED }, pause: 400, blocks: [{ type: 'text', text: 'I made the constant explicit: C = 4/π in (1).' }] },
    ]));
    await srv.patch({ draftStore: null });
    const page = await openPaper(browser, srv);
    await openClaude(page);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(1200);
    rec.mark('box');
    // A box around the matrix formula (2) and the end of the sentence before it:
    // the Note quotes their TeX source.
    await a.clickOn('[data-pdf-toolbar] [data-tool=rect]');
    const num = await spanRect(page, '/^\\(2\\)$/');
    const eq = await page.eval(`(() => {
      const mid = (${num.top} + ${num.bottom}) / 2;
      const rs = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].filter((x) => x.textContent.trim() && !/^\\(2\\)$/.test(x.textContent.trim())).map((x) => x.getBoundingClientRect()).filter((r) => Math.abs((r.top + r.bottom) / 2 - mid) < 45 && r.right < ${num.left} - 10);
      return { left: Math.min(...rs.map((r) => r.left)), right: Math.max(...rs.map((r) => r.right)), top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) }; })()`);
    const before = await wordRect(page, 'angles', { after: '/Proof/' }); // the line before the formula
    await a.drag(Math.min(eq.left, before.left) - 8, before.top - 3, eq.right + 8, eq.bottom + 5);
    await page.waitFor(`!!document.querySelector('.note-popup .source-quote .quote-handle.end')`, 20000);
    await sleep(1100);
    rec.mark('handles');
    // A handle is a zero-width mark in the text (its bar and knob drawn around it).
    const handle = (which) => page.waitFor(`(() => { const h = document.querySelector('.note-popup .quote-handle.${which}'); if (!h) return null; const box = h.closest('.source-quote'); if ('${which}' === 'end' && box) box.scrollTop = box.scrollHeight; else h.scrollIntoView({ block: 'nearest' }); const r = h.getBoundingClientRect(); return r.height ? { x: r.left, y: r.top + r.height / 2 } : null; })()`, 5000);
    /** Where a piece of text of the quotation box is (its end with after). */
    const textAt = (sub, after = false) => page.waitFor(`(() => {
      const box = document.querySelector('.note-popup .source-quote'); if (!box) return null;
      const want = box.textContent.indexOf(${JSON.stringify(sub)}); if (want < 0) return null;
      const at = want + (${after} ? ${JSON.stringify(sub)}.length - 1 : 0);
      const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let total = 0;
      for (let n = w.nextNode(); n; n = w.nextNode()) { const l = n.nodeValue.length; if (at < total + l) { const r = document.createRange(); r.setStart(n, at - total); r.setEnd(n, at - total + 1); const b = r.getBoundingClientRect(); return { x: ${after} ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 }; } total += l; }
      return null; })()`, 5000);
    /** Press a handle (the context shows), then drag it to `to()` (and on to `back()`, if given) and release. */
    const dragHandle = async (which, to, back = null) => {
      const h = await handle(which);
      await a.to(h.x, h.y, 600);
      await page.eval(`window.__demo.ring(${h.x}, ${h.y})`);
      await page.mouseDown(h.x, h.y);
      await a.to(h.x + 2, h.y + 1, 150, 1);
      await page.waitFor(`!!document.querySelector('.note-popup .source-quote.pressed')`, 3000);
      await sleep(900);
      if (process.env.DEMO_DEBUG) { console.log(`  ${which} pressed: ${JSON.stringify(await page.eval(`document.querySelector('.note-popup .source-quote').textContent`))}`); fs.writeFileSync(path.join(process.env.DEMO_DEBUG, `note-${which}.png`), await page.screenshot()); }
      let p = await to();
      await a.to(p.x, p.y, 900, 1);
      await sleep(300);
      if (back) { await sleep(500); p = await back(); await a.to(p.x, p.y, 700, 1); await sleep(300); }
      await page.mouseUp(p.x, p.y);
      await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`, 3000);
      await sleep(900);
    };
    if (process.env.DEMO_DEBUG) console.log(`  boxed: ${JSON.stringify(await page.eval(`document.querySelector('.note-popup .source-quote').textContent`))}`);
    // The start handle in, past the sentence before the formula; the end handle down a line
    // (it takes in \end{proof}) and back: the quotation is the whole formula.
    await dragHandle('start', () => textAt('\\begin{equation}'));
    await dragHandle('end', () => textAt('\\end{proof}', true), () => textAt('\\end{equation}', true));
    if (process.env.DEMO_DEBUG) fs.writeFileSync(path.join(process.env.DEMO_DEBUG, 'note-handles.png'), await page.screenshot());
    rec.mark('ask');
    await a.clickOn('.note-popup .note-input');
    await a.type('Why is this a rotation?');
    await sleep(500);
    await a.clickOn('.note-popup [data-action=note-send]');
    await page.waitFor(`[...document.querySelectorAll('${PANEL} .msg')].some((m) => /does not depend on z or ε/.test(m.textContent))`, 30000);
    await page.waitFor(`!document.querySelector('${PANEL} .running-line')`, 20000);
    // A moment on the chat: the quotation shows typeset, with the paper's own \abs.
    await sleep(2800);
    rec.mark('reply note');
    // The review clip's change is reviewed: set before the message that makes it.
    await srv.api('PUT', '/api/repo/settings', { repo: srv.repo, set: { reviewMode: 'review', autoBuild: true } });
    // Select "C depends only on the slit" in the reply and quote it with a right-click.
    const sel = await page.eval(`(() => {
      const p = [...document.querySelectorAll('${PANEL} .msg [data-reply-ref]')].find((e) => e.textContent.includes('C depends only on the slit'));
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let n; (n = walker.nextNode());) {
        const i = n.data.indexOf('C depends only on the slit');
        if (i < 0) continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 'C depends only on the slit'.length);
        const rs = r.getClientRects(); const f = rs[0]; const l = rs[rs.length - 1];
        return { x0: f.left + 1, y0: f.top + f.height / 2, x1: l.right - 1, y1: l.top + l.height / 2 };
      }
      return null; })()`);
    await a.drag(sel.x0, sel.y0, sel.x1, sel.y1, 800);
    await sleep(300);
    await a.click(sel.x1 - 40, sel.y1, { button: 'right' }); // (on the selected words, which may span two lines)
    // The Note opens in the draft with its question field focused (a Note on a reply has no popup).
    await page.waitFor(`document.activeElement?.matches('${PANEL} .note-card .note-input')`, 10000);
    await sleep(400);
    await a.type('Make the constant in (1) explicit.');
    await sleep(400);
    await a.clickOn(`${PANEL} [data-action=send]`);
    await page.waitFor(`[...document.querySelectorAll('${PANEL} .msg.user')].some((m) => /Make the constant in \\(1\\) explicit/.test(m.textContent))`, 10000);
    await sleep(1500);
    rec.mark('end');
    const frames = await rec.stop();
    await page.close();
    return frames;
  },

  /** The review, going on from the reply Note's question: the edit, the build, before and after; Accept. */
  async review(browser, srv) {
    const page = await openPaper(browser, srv);
    await showAgent(page, 'claude');
    await page.waitFor(`[...document.querySelectorAll('${PANEL} .msg.user')].some((m) => /Make the constant in \\(1\\) explicit/.test(m.textContent))`, 20000);
    await sleep(800);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(1500);
    rec.mark('edit');
    // The agent edits the paper now (its turn was waiting for this).
    fs.writeFileSync(srv.reviewGo, 'go');
    await page.waitFor(`!!document.querySelector('.btn.icon.accept')`, 90000);
    await sleep(800);
    await page.eval(`(() => { const b = document.querySelector('.btn.icon.accept'); b.scrollIntoView({ block: 'nearest' }); })()`);
    await sleep(5200);
    rec.mark('accept');
    if (process.env.DEMO_DEBUG) fs.writeFileSync(path.join(process.env.DEMO_DEBUG, 'review-before-accept.png'), await page.screenshot());
    await a.clickOn('.btn.icon.accept');
    await sleep(2800);
    rec.mark('end');
    const frames = await rec.stop();
    await page.close();
    fs.rmSync(srv.reviewGo, { force: true });
    fs.writeFileSync(path.join(srv.repo, 'paper', 'paper.tex'), PAPER);
    await srv.api('PUT', '/api/repo/settings', { repo: srv.repo, unset: ['reviewMode', 'autoBuild'] });
    await buildPaper(srv);
    return frames;
  },

  /**
   * Both navigation rails, and the way back. One press from the button of the
   * chat's rail onto it, past the prompts of a long conversation to the one
   * about Theorem 2; its reply's link moves the PDF there. The same with the
   * document's rail: along the sections, theorems and formulas, the PDF
   * following, to Theorem 1. The return control leads back to the same line.
   */
  async navigation(browser, srv) {
    const longId = writeLongConversation(srv.tmp, srv.repo);
    // The PDF as wide as its pane, the margins trimmed: easy to read.
    await srv.api('PUT', '/api/settings', { trimDefault: 'auto' });
    await (await openPaper(browser, srv)).close();
    let tabs = [];
    for (let i = 0; i < 40 && !tabs.some((x) => x.type === 'paper'); i++) { await sleep(100); tabs = (await srv.workspace()).tabs || []; }
    await srv.patch({ draftStore: null, tabs: tabs.map((x) => (x.type === 'paper' ? { ...x, view: 'pdf', zoom: 'fit-width' } : x)) });
    const page = await openPaper(browser, srv);
    await openClaude(page);
    const list = `${PANEL} .messages`;
    await page.eval(`document.querySelector('${PANEL} button[aria-label="Start a new conversation"]').click()`);
    await page.waitFor(`!!document.querySelector('${PANEL} .sessions-list [data-session=${JSON.stringify(longId)}]')`, 10000);
    await page.eval(`document.querySelector('${PANEL} .sessions-list [data-session=${JSON.stringify(longId)}]').click()`);
    await page.waitFor(`(() => { const l = document.querySelector('${list}'); return !!l && !!l.querySelector('.msg[data-seq]') && l.scrollHeight - l.scrollTop - l.clientHeight < 40; })()`, 10000);
    await page.waitFor(`document.querySelectorAll('[data-action=chat-rail-toggle], [data-action=doc-rail-toggle]').length === 2`, 20000);
    await sleep(800);
    const a = actor(page);
    const rec = recorder(page);
    /** Press the rail's button, drag onto the rail in the same press and along the lines `stops`, each { line, ms, rest }; release at the last. */
    const alongRail = async (button, rail, stops) => {
      const c = await center(page, button);
      await a.to(c.x, c.y, 600);
      await sleep(250);
      await page.eval(`window.__demo.ring(${c.x}, ${c.y})`);
      await page.mouseDown(c.x, c.y);
      const r = await page.waitFor(`(() => { const e = document.querySelector('${rail}'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top }; })()`, 3000);
      await sleep(350);
      await a.to(r.x, r.top + 6, 250, 1);
      await page.waitFor(`!!document.querySelector('[data-rail-column] [data-rail-line]')`, 3000);
      let y = 0;
      for (const { line, ms, rest = 0 } of stops) {
        y = await page.waitFor(`(() => { const l = document.querySelector('[data-rail-column] [data-rail-line="${line}"]'); if (!l) return null; const b = l.getBoundingClientRect(); return b.top + b.height / 2; })()`, 3000);
        await a.to(r.x, y, ms, 1);
        await page.waitFor(`!!document.querySelector('[data-rail-line="${line}"].on')`, 3000);
        await sleep(rest);
      }
      await page.mouseUp(r.x, y);
      await page.waitFor(`!document.querySelector('[data-rail-column]') && !document.querySelector('${rail}')`, 3000); // (closed again)
    };
    await a.to(700, 420, 10);
    await a.show();
    rec.start();
    await sleep(900);
    rec.mark('chat rail');
    await alongRail('[data-action=chat-rail-toggle]', '.nav-rail', [{ line: 4, ms: 600, rest: 100 }, { line: 15, ms: 1300, rest: 200 }, { line: TARGET, ms: 1200, rest: 800 }]);
    await sleep(900);
    await debugShot(page, 'navigation-chat');
    rec.mark('link');
    // The reply's link into the paper: the PDF moves to Theorem 2.
    const link = await page.waitFor(`(() => { const l = [...document.querySelectorAll('${list} a.file-ref')].find((x) => x.dataset.fileRef === 'paper/paper.tex:${SEVERAL_LINE}'); if (!l) return null; const r = l.getBoundingClientRect(); const lr = document.querySelector('${list}').getBoundingClientRect(); return r.top > lr.top && r.bottom < lr.bottom ? { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 } : null; })()`, 5000);
    await a.click(link.x, link.y, { ms: 600 });
    /** Where the statement of Theorem 2 is on the screen. */
    const AT2 = `(() => {
      const box = document.querySelector('.pdf-scroll').getBoundingClientRect();
      const s = [...document.querySelectorAll('.pdf-page .textLayer span')].filter((x) => /^Theorem 2/.test(x.textContent)).map((x) => x.getBoundingClientRect()).find((r) => r.top > box.top && r.bottom < box.bottom);
      return s ? { x: s.left, y: s.top } : null;
    })()`;
    await page.waitFor(AT2, 8000).catch(async (e) => { await debugShot(page, 'navigation-fail'); throw e; });
    const doc = await page.eval(`(() => { const r = document.querySelector('.pdf-scroll').getBoundingClientRect(); return { x: r.left + r.width * 0.6, y: r.top + r.height * 0.6 }; })()`);
    await a.to(doc.x, doc.y, 700);
    await sleep(1900); // (the place is remembered)
    const was = await page.eval(AT2);
    await debugShot(page, 'navigation-theorem2');
    rec.mark('document rail');
    await alongRail('[data-action=doc-rail-toggle]', '[data-doc-rail] .nav-rail', DOC_STOPS);
    await page.waitFor(`!!document.querySelector('.pdf-return')`, 5000);
    await sleep(700);
    rec.mark('read on');
    await a.to(doc.x, doc.y, 600);
    for (let i = 0; i < 12; i++) { await page.wheel(doc.x, doc.y, 0, 12); await sleep(60); }
    await sleep(1100);
    await debugShot(page, 'navigation-theorem1');
    rec.mark('return');
    await a.clickOn('.pdf-return');
    await page.waitFor(AT2, 5000);
    await sleep(500);
    const end = await page.eval(AT2);
    if (!end || Math.abs(end.y - was.y) > 2 || Math.abs(end.x - was.x) > 2) throw new Error(`the return control came back to another position: ${JSON.stringify({ was, end })}`);
    await sleep(1400);
    rec.mark('end');
    await debugShot(page, 'navigation-end');
    await srv.api('PUT', '/api/settings', { trimDefault: 'whole' });
    const frames = await rec.stop();
    await page.close();
    return frames;
  },

  /**
   * A Mermaid diagram in the chat: how the paper's results depend on each
   * other. Its source while the reply is written, then the drawing with its
   * formulas typeset; the source and back; enlarged until it can be read.
   */
  async diagram(browser, srv) {
    fs.writeFileSync(srv.scripts, JSON.stringify([{ pause: 60, blocks: [{ type: 'text', pieces: DIAGRAM_REPLY.match(/[\s\S]{1,22}/g), every: 90 }] }]));
    await srv.patch({ draftStore: null });
    const page = await openPaper(browser, srv);
    await openClaude(page);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(700);
    rec.mark('ask');
    await a.clickOn(`${PANEL} textarea.general-input`);
    await a.type('Draw how the results of this paper depend on each other.', 5);
    await sleep(300);
    await a.clickOn(`${PANEL} [data-action=send]`);
    const pre = `${PANEL} .msg.assistant pre.diagram`;
    await page.waitFor(`!!document.querySelector('${PANEL} .msg.assistant pre')`, 15000);
    rec.mark('source');
    await page.waitFor(`document.querySelector('${pre}')?.classList.contains('drawn') && !document.querySelector('${PANEL} .running-line')`, 30000);
    rec.mark('drawn');
    await page.eval(`document.querySelector('${pre}').scrollIntoView({ block: 'nearest', behavior: 'smooth' })`);
    await sleep(2300);
    await debugShot(page, 'diagram-drawn');
    // The source and back.
    await a.clickOn(`${pre} [data-diagram-toggle]`, { ms: 700 });
    await sleep(1700);
    await debugShot(page, 'diagram-source');
    await a.clickOn(`${pre} [data-diagram-toggle]`, { ms: 200 });
    await sleep(900);
    rec.mark('enlarge');
    await a.clickOn(`${pre} diagram-view`, { ms: 600 });
    await page.waitFor(`!!document.querySelector('.lightbox .zoom-stage[data-zoom]')`, 5000);
    await sleep(900);
    for (let i = 0; i < 2; i++) await a.clickOn('[data-action=image-zoom-in]', { ms: i ? 80 : 500 });
    await a.to(1200, 640, 500);
    await sleep(3200);
    await debugShot(page, 'diagram-large');
    rec.mark('close');
    await a.clickOn('.lightbox [data-action=close-image], .lightbox [aria-label="Close"]', { ms: 500 });
    await page.waitFor(`!document.querySelector('.lightbox')`, 3000);
    await sleep(900);
    rec.mark('end');
    const frames = await rec.stop();
    await page.close();
    return frames;
  },

  /**
   * One server, two devices: the phone asks Codex and the computer shows the
   * same conversation at once; then the computer's Claude panel, where the
   * draft's Note takes Claude's colour.
   */
  async devices(browser, srv) {
    const thread = writeCodexThread(srv.codexDir, srv.repo);
    const longId = writeLongConversation(srv.tmp, srv.repo); // the Claude panel's own conversation
    fs.writeFileSync(srv.codexScript, JSON.stringify([{ delay: 700, pause: 45, text: 'The proof of Theorem 2 compares with a single slit by the maximum principle, then rescales Theorem 1, so C_n depends only on the ratio δ / max |b_k − a_k|.' }]));
    const ws = await srv.workspace();
    const conv = ws.conversations || {};
    await srv.patch({ draftStore: null, activity: 'codex', lastAgent: 'codex', conversations: { ...conv, repo: { ...(conv.repo || {}), codex: thread, claude: longId }, tabs: { ...(conv.tabs || {}), codex: [thread], claude: [...new Set([...((conv.tabs || {}).claude || []), longId])] } } });
    // The computer: the paper and the Codex panel; a Note waiting in a second draft.
    const desk = await openPaper(browser, srv);
    await showAgent(desk, 'codex');
    const CODEX = '.agent-panel[data-agent=codex]';
    await desk.waitFor(`[...document.querySelectorAll('${CODEX} .msg')].some((m) => /right domain/.test(m.textContent))`, 20000);
    const da = actor(desk);
    await desk.eval(`document.querySelector('[data-pdf-toolbar] [data-tool=rect]').click()`);
    const th = await spanRect(desk, '/^Theorem 1/');
    const eq = await spanRect(desk, '/\\(1\\)/');
    await da.drag(th.left - 8, th.top - 5, eq.right + 6, eq.bottom + 3, 200);
    await desk.waitFor(`!!document.querySelector('.note-popup .note-input')`, 20000);
    await desk.eval(`document.querySelector('.note-popup .note-input').focus()`);
    await desk.type('Is the exponent 1/2 sharp?');
    await sleep(300);
    await desk.key('Escape', 'Escape', 27);
    await sleep(300);
    await desk.eval(`document.querySelector('${CODEX} .draft-plus').click()`);
    await desk.waitFor(`document.querySelectorAll('${CODEX} .draft-tab[data-draft-id]').length === 2`, 5000);
    await sleep(1200); // saved, so the phone gets the same drafts
    await desk.eval(`document.querySelector('${CODEX} .messages').scrollTop = 1e6`);
    // The phone: the same repository, the paper open.
    const phone = lastPage = await browser.newPage(paperUrl(srv), { phone: true, init: INIT });
    phone.phone = true;
    await phone.waitFor(`!!document.querySelector('[data-action=open-agent][data-agent=codex]')`, 30000);
    await sleep(1500);
    const rec = recorder(desk, phone);
    const pa = actor(phone, { touch: true, w: 390, h: 844, rec });
    const da2 = actor(desk, { rec });
    await da2.to(700, 500, 10);
    await da2.show();
    await pa.show();
    rec.start();
    await sleep(900);
    rec.mark('phone');
    // On the phone: the Codex panel, a question, Send.
    await pa.clickOn('[data-action=open-agent][data-agent=codex]');
    const PHONE_CODEX = '.agent-panel[data-agent=codex]';
    await phone.waitFor(`!!document.querySelector('${PHONE_CODEX} textarea.general-input')`, 10000);
    await sleep(600);
    await pa.clickOn(`${PHONE_CODEX} textarea.general-input`);
    await pa.type('Does C_n depend on n?', 4);
    await sleep(300);
    // (A synthesized tap or click does not reach Send in the emulated phone.)
    await pa.press(`${PHONE_CODEX} [data-action=send]`);
    rec.mark('sent');
    // The computer shows the message at once, then the reply arrives on both.
    await desk.waitFor(`[...document.querySelectorAll('${CODEX} .msg')].some((m) => /Does C_n depend on n/.test(m.textContent))`, 10000);
    await desk.waitFor(`[...document.querySelectorAll('${CODEX} .msg')].some((m) => /depends only on the ratio/.test(m.textContent))`, 30000);
    await phone.waitFor(`[...document.querySelectorAll('${PHONE_CODEX} .msg')].some((m) => /depends only on the ratio/.test(m.textContent))`, 10000);
    await sleep(900);
    rec.mark('claude');
    // On the computer: the waiting Note's draft and its popup (its send icon in GPT's colour), then the Claude panel,
    // its own conversation, and the icon takes Claude's colour.
    await da2.clickOn(`${CODEX} .draft-tab[data-draft-id]`);
    await desk.waitFor(`!!document.querySelector('${CODEX} .note-card')`, 5000);
    await sleep(400);
    await da2.clickOn(`${CODEX} .note-card [data-action=locate-note]`);
    await desk.waitFor(`!!document.querySelector('.note-popup [data-action=note-send][data-agent=codex]')`, 10000);
    await sleep(1000);
    await da2.clickOn('[data-activity=claude]');
    if (process.env.DEMO_DEBUG) fs.writeFileSync(path.join(process.env.DEMO_DEBUG, 'devices-claude.png'), await desk.screenshot());
    await desk.waitFor(`!!document.querySelector('.note-popup [data-action=note-send][data-agent=claude]')`, 10000);
    await sleep(500);
    const send = await center(desk, '.note-popup [data-action=note-send]');
    await da2.to(send.x - 40, send.y + 30, 700);
    await sleep(1300);
    rec.mark('end');
    const frames = await rec.stop();
    await phone.close();
    await desk.close();
    return frames;
  },

  /**
   * Several Notes across draft tabs, and the agent's suggestion as a new tab:
   * a draft holds three Notes (made before recording); two, selected
   * together, go onto ＋ as a draft tab of their own; one comes back to the
   * first tab; the second tab is sent and the reply streams in; the agent
   * suggests a next message, and accepting it in the draft that still holds
   * Notes opens it in a new tab, the Notes staying where they are.
   */
  async drafts(browser, srv) {
    fs.writeFileSync(srv.scripts, JSON.stringify([
      { pause: 120, blocks: [{ type: 'text', text: DRAFTS_REPLY }], suggestion: DRAFTS_SUGGESTION },
    ]));
    await srv.api('PUT', '/api/settings', { predictNext: { claude: true } });
    await srv.patch({ draftStore: null });
    const page = await openPaper(browser, srv);
    await openClaude(page);
    // Three Notes on different places, each with a short question.
    const note = async (from, to, question, n) => {
      await page.eval(`(() => { const b = document.querySelector('[data-pdf-toolbar] [data-tool=rect]'); if (b.getAttribute('aria-pressed') !== 'true') b.click(); })()`);
      await sleep(150);
      await page.mouseDown(from.x, from.y);
      for (let i = 1; i <= 6; i++) await page.mouseMove(from.x + ((to.x - from.x) * i) / 6, from.y + ((to.y - from.y) * i) / 6, { buttons: 1 });
      await page.mouseUp(to.x, to.y);
      await page.waitFor(`document.querySelectorAll('${PANEL} .note-card').length === ${n} && !!document.querySelector('.note-popup .note-input')`, 20000);
      await page.eval(`document.querySelector('.note-popup .note-input').focus()`);
      await page.type(question);
      await sleep(200);
      await page.key('Escape', 'Escape', 27);
      await sleep(400);
    };
    const th = await spanRect(page, '/^Theorem 1/');
    const eq = await spanRect(page, '/\\(1\\)/');
    await note({ x: th.left - 8, y: th.top - 5 }, { x: eq.right + 6, y: eq.bottom + 3 }, 'Is C independent of z?', 1);
    const m0 = await wordRect(page, 'Map', { after: '/Proof/' });
    const m1 = await wordRect(page, 'disc', { after: '/Proof/' });
    await note({ x: m0.left - 5, y: m0.top - 2 }, { x: m1.right + 10, y: m1.bottom + 4 }, 'Which conformal map?', 2);
    const c0 = await wordRect(page, 'back', { after: '/Estimates/' });
    const c1 = await wordRect(page, 'Wolff', { after: '/Estimates/' });
    await note({ x: c0.left - 5, y: c0.top - 3 }, { x: c1.right + 22, y: c1.bottom + 3 }, 'Add Garnett and Marshall here?', 3);
    await sleep(600);
    const a = actor(page);
    const rec = recorder(page);
    await a.show();
    rec.start();
    await sleep(1400);
    rec.mark('select');
    /** The head of the k-th Note card in the panel. */
    const cardAt = (k) => page.waitFor(`(() => { const c = document.querySelectorAll('${PANEL} .note-card')[${k}]; if (!c) return null; c.scrollIntoView({ block: 'nearest' }); const h = c.querySelector('.note-head') || c; const r = h.getBoundingClientRect(); return { x: r.left + Math.min(66, r.width / 2), y: r.top + r.height / 2 }; })()`, 5000);
    // Ctrl/Cmd-click selects the second and third Notes together.
    const mod = isMac ? 4 : 2;
    for (const k of [1, 2]) {
      const c = await cardAt(k);
      await page.eval(`window.__demo.keys(${JSON.stringify(isMac ? '⌘ click' : 'Ctrl click')}, 900)`);
      await a.click(c.x, c.y, { modifiers: mod, ms: 450 });
      await sleep(250);
    }
    await page.waitFor(`document.querySelectorAll('${PANEL} .note-card.el-selected').length === 2`, 3000);
    await sleep(600);
    /** Press a card, drag it to `target()` (a point, re-read as the strip moves) and drop where `over` shows. */
    const dragCard = async (k, target, over) => {
      const c = await cardAt(k);
      await a.to(c.x, c.y, 450);
      await page.eval(`window.__demo.ring(${c.x}, ${c.y})`);
      await page.mouseDown(c.x, c.y);
      await a.to(c.x + 4, c.y - 12, 160, 1);
      await page.waitFor(`!!document.querySelector('${PANEL} .draft-strip-wrap.el-drag')`, 3000);
      await sleep(300);
      let p = await target();
      await a.to(p.x, p.y, 800, 1);
      p = await target();
      await a.to(p.x, p.y, 150, 1);
      await page.waitFor(over, 3000);
      await sleep(450);
      await page.mouseUp(p.x, p.y);
      await sleep(300);
    };
    const tabs = `${PANEL} .draft-tab[data-draft-id]:not([data-draft-id=preview])`;
    rec.mark('to plus');
    // The two onto ＋: a new draft tab opens with them.
    const plusAt = () => page.waitFor(`(() => { const z = document.querySelector('${PANEL} .draft-plus'); if (!z) return null; const r = z.getBoundingClientRect(); return r.width && r.height > 10 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`, 5000);
    await dragCard(1, plusAt, `!!document.querySelector('${PANEL} .draft-plus-zone.drop-over')`);
    await page.waitFor(`document.querySelectorAll('${tabs}').length === 2 && document.querySelectorAll('${PANEL} .note-card').length === 2`, 5000);
    await sleep(1300);
    rec.mark('back');
    // One back onto the first tab, which opens with it (two Notes; the new tab keeps one).
    const firstTab = () => page.waitFor(`(() => { const t = document.querySelector('${tabs}'); if (!t) return null; const r = t.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`, 5000);
    await dragCard(1, firstTab, `!!document.querySelector('${tabs}.drop-over, ${PANEL} .draft-tab.drop-over')`);
    await page.waitFor(`document.querySelectorAll('${PANEL} .note-card').length === 2`, 5000);
    await sleep(1300);
    if (process.env.DEMO_DEBUG) fs.writeFileSync(path.join(process.env.DEMO_DEBUG, 'drafts-moved.png'), await page.screenshot());
    rec.mark('send');
    // Send this tab; the reply streams in.
    await a.clickOn(`${PANEL} [data-action=send]`);
    await page.waitFor(`[...document.querySelectorAll('${PANEL} .msg')].some((m) => /arbitrary positions/.test(m.textContent))`, 30000);
    await page.waitFor(`!document.querySelector('${PANEL} .running-line')`, 20000);
    // The draft that still holds Notes, with the suggestion.
    if (!(await page.eval(`document.querySelectorAll('${PANEL} .note-card').length > 0`))) await a.clickOn(tabs);
    await page.waitFor(`!!document.querySelector('${PANEL} .suggestion-key, ${PANEL} [data-suggestion-preview]')`, 15000);
    await sleep(1800);
    rec.mark('accept');
    await a.clickOn(`${PANEL} .suggestion-key, ${PANEL} [data-suggestion-preview] .suggestion-preview-text`);
    await page.waitFor(`[...document.querySelectorAll('${PANEL} textarea.general-input')].some((t) => t.value.includes(${JSON.stringify(DRAFTS_SUGGESTION.slice(0, 20))}))`, 5000);
    await sleep(2600);
    rec.mark('end');
    if (process.env.DEMO_DEBUG) fs.writeFileSync(path.join(process.env.DEMO_DEBUG, 'drafts-end.png'), await page.screenshot());
    const frames = await rec.stop();
    await page.close();
    await srv.api('PUT', '/api/settings', { predictNext: { claude: false } });
    return frames;
  },
};

// ---------------------------------------------------------------------------

/** With DEMO_DEBUG: a screenshot of this moment. */
async function debugShot(page, name) { if (process.env.DEMO_DEBUG) fs.writeFileSync(path.join(process.env.DEMO_DEBUG, `${name}.png`), await page.screenshot()); }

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
        const n = Number(process.env.DEMO_FRAMES_N) || 6;
        for (let i = 0; i < n; i++) {
          const k = Math.min(frames.length - 1, Math.round(i * (frames.length - 1) / (n - 1)));
          const f = frames[k];
          fs.writeFileSync(path.join(process.env.DEMO_FRAMES, `${c}-${i}.png`), f.pngs ? PNG.sync.write(Object.assign(new PNG({ width: W, height: H }), { data: Buffer.from(sideBySide(...f.pngs).data) })) : f.png);
        }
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
