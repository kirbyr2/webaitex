// update37: formulas and references of a Note are looked up in the paper its
// own first line names, with the macros in effect at its lines; the server's
// TeX index behind it (batches while idle, versions, limits, restarts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TexIndex } from '../server/texindex.js';
import { displayTable, noteTables } from '../server/texdisplay.js';
import { scanTex } from '../shared/texdisplay.js';
import { noteSource } from '../shared/message.js';

const { renderMarkdown } = await import('../web/markdown.js');
const { setTexTables } = await import('../web/texdisplay.js');

const plain = (html) => html.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/g, '').replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 5000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return; await sleep(10); } assert.fail(`not in ${ms} ms: ${f}`); };

const CH1 = String.raw`\section{One}
before
\newcommand{\late}{\mathrm{LATE}}
after $\late$
\begingroup
\newcommand{\inner}{\mathrm{IN}}
inside $\inner$
\endgroup
outside
By \eqref{eq:key} and $\v$.
`;
const FILES = {
  'a/main.tex': String.raw`\documentclass{book}
\usepackage{../common/mac}
\newcommand{\v}{\mathrm{AAA}}
\begin{document}
\include{chapter1}
\include{chapter4}
\end{document}`,
  'a/chapter1.tex': CH1,
  'a/chapter4.tex': String.raw`\newcommand{\four}{\mathrm{FOUR}}
\input{nested/deep}`,
  'a/nested/deep.tex': '\\begin{equation} E \\label{eq:key} \\end{equation}\n',
  'a/main.aux': '\\newlabel{eq:key}{{4.7}{9}{}{equation.4.7}{}}\n\\bibcite{knuth}{3}\n',
  'b/main.tex': String.raw`\documentclass{book}
\newcommand{\v}{\mathrm{BBB}}
\newcommand{\onlyb}{\mathrm{ONLYB}}
\begin{document}
\input{ch}
\input{../shared/s}
\end{document}`,
  'b/ch.tex': '\\begin{equation} F \\label{eq:key} \\end{equation}\nx $\\v$\n',
  'b/main.aux': '\\newlabel{eq:key}{{1.1}{2}{}{equation.1.1}{}}\n\\newlabel{eq:b}{{1.9}{3}{}{equation.1.9}{}}\n',
  'c/main.tex': '\\documentclass{article}\n\\newcommand{\\v}{\\mathrm{CCC}}\n\\begin{document}\\input{../shared/s}\\end{document}\n',
  'c/main.aux': '\\newlabel{eq:key}{{77}{1}{}{equation.77}{}}\n',
  'shared/s.tex': 'shared $\\v$\n',
  'shared/magic.tex': '% !TeX root = ../c/main.tex\nx\n',
  'common/mac.sty': '\\newcommand{\\sty}{\\mathrm{STY}}\n',
};
function make(files = FILES) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-texindex-'));
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); }
  fs.mkdirSync(path.join(repo, '.webaitex-local'));
  return repo;
}
const paper = (repo, root, version = '1') => ({ root, auxDir: path.join(repo, path.dirname(root)), jobname: path.basename(root, '.tex'), pdfVersion: () => version });
const open = (repo, o = {}) => new TexIndex(repo, { registry: path.join(repo, 'registry.json'), ...o });
const clean = (...repos) => repos.forEach((r) => fs.rmSync(r, { recursive: true, force: true }));

/** Render a message with papers in this reading order, as the browser does. */
async function chat(ix, order) {
  const table = (r) => displayTable(ix, paper(ix.repo, r));
  const cache = new Map();
  return async (text) => {
    for (const sec of text.split('\n\n---\n\n')) {
      const n = noteSource(sec.split('\n')[0]);
      if (n) cache.set(JSON.stringify(n), (await noteTables(ix, [n], { deps: () => [], paperOfPdf: async (p) => p.replace(/\.pdf$/, '.tex') }))[0]);
    }
    setTexTables(order.map(table), (n) => {
      const e = cache.get(JSON.stringify(n));
      const own = [...e.roots].sort((a, b) => (e.exact ? 0 : order.indexOf(a.root) - order.indexOf(b.root)));
      return own.map((x) => ({ ...table(x.root), defs: x.defs, packages: x.packages }));
    });
    try { return renderMarkdown(text, { notes: true }); } finally { setTexTables(null); }
  };
}

test('a Note from A while B is read: A\'s macro and number, one paper for the number, hover and click; no annotation: B\'s', async () => {
  const repo = make();
  const ix = open(repo);
  try {
    const say = await chat(ix, ['b/main.tex', 'a/main.tex', 'c/main.tex']);
    for (const line of ['[a/chapter1.tex:10](<a/chapter1.tex:10>)', '[chapter1.tex:10](<a/chapter1.tex:10>)', '[chapter1.tex:10](<a/chapter1.tex:10>) · [main.pdf#page=3](<a/main.pdf#page=3>)', '[a/main.pdf#page=3](<a/main.pdf#page=3>)']) {
      const html = await say(`${line}\n> By \\eqref{eq:key} and $\\v$ and \\cite{knuth}`);
      assert.match(plain(html), /By \(4\.7\) and AAA and \[3\]/, line);
      assert.match(html, /data-ref-key="eq:key" data-ref-paper="a\/main\.tex"/);
    }
    const reply = await say('By \\eqref{eq:key} and $\\v$');
    assert.match(plain(reply), /By \(1\.1\) and BBB/);
    // Notes of different papers in one message, each on its own; then the general prompt, the reader's.
    const both = plain(await say('[x](<a/chapter1.tex:10>)\n> $\\v$ \\eqref{eq:key}\n\n---\n\n[x](<b/ch.tex:2>)\n> $\\v$ \\eqref{eq:key}\n\n---\n\n[x](<c/main.tex:3>)\n> $\\v$ \\eqref{eq:key}\n\n---\n\n$\\v$ \\eqref{eq:key}'));
    assert.match(both, /AAA \(4\.7\)[\s\S]*BBB \(1\.1\)[\s\S]*CCC \(77\)[\s\S]*BBB \(1\.1\)/);
    // What A doesn't have: the next papers, first match.
    const fall = await say('[x](<a/chapter1.tex:10>)\n> \\eqref{eq:b} $\\onlyb$ \\eqref{eq:none}');
    assert.match(plain(fall), /\(1\.9\) ONLYB eq:none/);
    assert.match(fall, /data-ref-key="eq:b" data-ref-paper="b\/main\.tex"/);
    assert.match(fall, /tex-ref-unknown">eq:none/);
  } finally { ix.close(); clean(repo); }
});

test('macros at the point of use: the preamble and its .sty; body macros before and after, in and out of a scope; not another chapter\'s', async () => {
  const repo = make();
  const ix = open(repo);
  try {
    const at = (file, start, end = start) => ix.macros('a/main.tex', { file, start, end }).defs.map((d) => d.name).sort().join(' ');
    assert.equal(at('a/chapter1.tex', 2), '\\sty \\v');
    assert.equal(at('a/chapter1.tex', 4), '\\late \\sty \\v');
    assert.equal(at('a/chapter1.tex', 7), '\\inner \\late \\sty \\v');
    assert.equal(at('a/chapter1.tex', 9), '\\late \\sty \\v');
    // \include makes no scope: chapter 1's outermost macro is there in chapter 4.
    assert.equal(at('a/nested/deep.tex', 1), '\\four \\late \\sty \\v');
  } finally { ix.close(); clean(repo); }
  // Redefined, \let, \global, \providecommand, environments, verbatim, comments.
  const s = scanTex('% \\newcommand{\\no}{}\n\\begin{verbatim}\n\\newcommand{\\no}{}\n\\end{verbatim}\n\\begin{proof}\n\\def\\p{P}\n\\end{proof}\n{\\gdef\\g{G}}\n\\label{a}\n\\bibitem[x]{k}\n\\bibliography{r,s}\n');
  assert.deepEqual(s.events.map((e) => [e[0], e[1], e[2] && e[2].name]), [['(', 5, undefined], ['d', 6, '\\p'], [')', 7, undefined], ['(', 8, undefined], ['d', 8, '\\g'], [')', 8, undefined]]);
  assert.deepEqual([s.labels, s.items, s.bibs], [[['a', 9]], [['k', 10]], ['r.bib', 's.bib']]);
});

test('which papers a file belongs to: the magic root alone, nested includes, several for a shared file (the reader\'s order first), what a build read', async () => {
  const repo = make();
  const ix = open(repo);
  try {
    assert.deepEqual(await ix.rootsOf('shared/magic.tex'), { roots: ['c/main.tex'], by: 'magic' });
    assert.deepEqual((await ix.rootsOf('a/nested/deep.tex')).roots, ['a/main.tex']);
    assert.deepEqual((await ix.rootsOf('shared/s.tex')).roots, ['b/main.tex', 'c/main.tex']);
    assert.deepEqual((await ix.rootsOf('shared/s.tex', { deps: () => ['a/main.tex'] })).roots, ['b/main.tex', 'c/main.tex', 'a/main.tex']);
    assert.deepEqual((await ix.rootsOf('nowhere.tex')).roots, []);
    const note = '[x](<shared/s.tex:1>)\n> $\\v$ \\eqref{eq:key}';
    assert.match(plain(await (await chat(ix, ['c/main.tex', 'a/main.tex', 'b/main.tex']))(note)), /CCC \(77\)/);
    assert.match(plain(await (await chat(ix, ['a/main.tex', 'b/main.tex', 'c/main.tex']))(note)), /BBB \(1\.1\)/, 'not A, though it is read');
    // The remaining papers, by name.
    const found = await ix.find({ labels: ['eq:key', 'eq:none'], macros: ['\\onlyb', '\\four'], skip: ['c/main.tex'] });
    assert.deepEqual(found, { labels: { 'eq:key': 'a/main.tex' }, cites: {}, macros: { '\\onlyb': 'b/main.tex', '\\four': 'a/main.tex' } });
  } finally { ix.close(); clean(repo); }
});

test('a label written since the last build stays this paper\'s: its key as the link, not another paper\'s number', async () => {
  const repo = make({ ...FILES, 'a/main.aux': '' });
  const ix = open(repo);
  try {
    const html = await (await chat(ix, ['b/main.tex', 'a/main.tex']))('[x](<a/chapter1.tex:10>)\n> \\eqref{eq:key}');
    assert.match(html, /data-ref-paper="a\/main\.tex">eq:key</);
  } finally { ix.close(); clean(repo); }
});

test('hits don\'t scan; an edit reads that file only; a build renews numbers and places; the cache survives a restart and is checked', async () => {
  const repo = make();
  let ix = open(repo);
  try {
    const p = paper(repo, 'a/main.tex');
    let made = 0;
    const place = (q = p) => ix.place(q, 'ref', 'eq:key', async () => { made += 1; return { found: true, source: { file: 'a/nested/deep.tex', line: 1 }, pdf: { page: 9, x: 1, y: 2, w: 3, h: 4, version: q.pdfVersion() } }; });
    for (let i = 0; i < 20; i += 1) { await ix.rootsOf('a/chapter1.tex'); displayTable(ix, p); displayTable(ix, paper(repo, 'b/main.tex')); await place(); }
    assert.equal(ix.stats.scans, 1);
    assert.equal(made, 1);
    const parses = ix.stats.parses;
    // A shared chapter edited: only it is read again, both papers have it.
    fs.writeFileSync(path.join(repo, 'shared/s.tex'), '\\newcommand{\\fresh}{F}\n\\label{eq:new}\n');
    ix.changed(['shared/s.tex']);
    for (const r of ['b/main.tex', 'c/main.tex']) {
      const t = displayTable(ix, paper(repo, r));
      assert.ok(t.defs.some((d) => d.name === '\\fresh') && t.sourceLabels.includes('eq:new'), r);
    }
    await ix.rootsOf('shared/s.tex');
    assert.deepEqual([ix.stats.parses - parses, ix.stats.scans], [1, 1]);
    // A chapter loaded now that wasn't.
    fs.writeFileSync(path.join(repo, 'a/chapter5.tex'), 'five\n');
    fs.appendFileSync(path.join(repo, 'a/chapter4.tex'), '\n\\input{chapter5}\n');
    ix.changed(['a/chapter5.tex', 'a/chapter4.tex']);
    assert.deepEqual((await ix.rootsOf('a/chapter5.tex')).roots, ['a/main.tex']);
    assert.equal(ix.stats.scans, 1);
    // A build: new numbers, the place asked for again.
    fs.writeFileSync(path.join(repo, 'a/main.aux'), '\\newlabel{eq:key}{{5.1}{10}{}{equation.5.1}{}}\n');
    ix.built('a/main.tex');
    assert.equal(displayTable(ix, p).labels['eq:key'][0], '5.1');
    const rebuilt = paper(repo, 'a/main.tex', '2');
    await place(rebuilt); await place(rebuilt);
    assert.equal(made, 2);
    // Restart: nothing is read again but what changed meanwhile.
    ix.close();
    fs.writeFileSync(path.join(repo, 'b/ch.tex'), 'changed while the server was off\n');
    ix = open(repo);
    await ix.papers();
    await place(rebuilt);
    assert.deepEqual([ix.stats.parses, made], [1, 2]);
    const kept = fs.readFileSync(path.join(repo, '.webaitex-local/tex-index.json'), 'utf8');
    assert.ok(!kept.includes('outside') && !kept.includes('By '), 'no source text');
  } finally { ix.close(); clean(repo); }
});

test('the idle rebuild: in batches, pausing while the user works or a build runs; what changed meanwhile is looked at again', async () => {
  const files = { ...FILES };
  for (let i = 0; i < 120; i += 1) files[`many/f${i}.tex`] = `x ${i}\n`;
  const repo = make(files);
  let idle = false;
  let building = false;
  const ix = open(repo, { idle: () => idle, building: () => building, pollMs: 5 });
  try {
    const done = ix.rebuild();
    await sleep(60);
    assert.equal(ix.stats.parses, 0, 'waits for the user');
    idle = true;
    await until(() => ix.stats.parses > 0);
    building = true;
    await sleep(40);
    const paused = ix.stats.parses;
    await sleep(60);
    assert.equal(ix.stats.parses, paused, 'waits for the build');
    if (paused < 120) assert.equal(ix.stats.rebuilds, 0);
    fs.writeFileSync(path.join(repo, 'b/ch.tex'), '\\label{eq:meanwhile}\n');
    ix.changed(['b/ch.tex']);
    building = false;
    await done;
    assert.equal(ix.stats.rebuilds, 1);
    assert.ok(ix.stats.pauses >= 1);
    assert.ok(displayTable(ix, paper(repo, 'b/main.tex')).sourceLabels.includes('eq:meanwhile'));
    // Again and again: nothing piles up; a deleted file's entry goes.
    const size = () => fs.statSync(ix.file).size;
    await ix.rebuild(); // with the numbers just asked for
    const first = size();
    for (let i = 0; i < 3; i += 1) { fs.writeFileSync(path.join(repo, 'b/ch.tex'), `\\label{eq:meanwhil${i}}\n`); await ix.rebuild(); }
    assert.ok(Math.abs(size() - first) < 20, `${first} → ${size()}`);
    fs.rmSync(path.join(repo, 'many/f0.tex'));
    await ix.rebuild();
    assert.ok(!ix.entries.has('f:many/f0.tex'));
  } finally { ix.close(); clean(repo); }
});

test('limits: least recently used first, in a repository and across the server\'s; deleting the cache is safe', async () => {
  const [one, two] = [make(), make()];
  const registry = path.join(one, 'registry.json');
  const KB = 1024;
  let limits = { repository: 1000 * KB, server: 2000 * KB };
  const o = { registry, limits: () => limits };
  const a = open(one, o);
  const b = open(two, o);
  try {
    await a.papers(); a.save();
    await sleep(5);
    await b.papers(); b.save();
    const size = (ix) => fs.statSync(ix.file).size;
    const [sa, sb] = [size(a), size(b)];
    // The repository's limit.
    await sleep(5);
    a.info('a/chapter1.tex'); // used just now
    limits = { repository: Math.round(sa / 2), server: 2000 * KB };
    a.dirty = true; a.save();
    assert.ok(size(a) <= sa / 2 + 100);
    assert.ok(a.entries.has('f:a/chapter1.tex'), 'the last used stays');
    assert.equal(size(b), sb, 'the other repository is untouched');
    // The server's limit: the oldest of all, here the other repository's first.
    limits = { repository: 1000 * KB, server: Math.round(sb * 0.9) };
    await sleep(5);
    for (const f of a.graph.files.get('a/main.tex')) a.info(f);
    a.dirty = true; a.save();
    assert.ok(size(a) + size(b) <= sb * 0.9 + 300, `${size(a)} + ${size(b)} > ${sb * 0.9}`);
    assert.ok(size(b) < sb);
    // Deleted by hand, while running: everything comes back; the sources are as they were.
    const before = Object.keys(FILES).map((f) => fs.readFileSync(path.join(two, f), 'utf8'));
    fs.rmSync(path.join(two, '.webaitex-local'), { recursive: true });
    b.entries.clear(); b.graph = null;
    assert.deepEqual((await b.rootsOf('a/chapter1.tex')).roots, ['a/main.tex']);
    assert.equal(displayTable(b, paper(two, 'a/main.tex')).labels['eq:key'][0], '4.7');
    assert.deepEqual(Object.keys(FILES).map((f) => fs.readFileSync(path.join(two, f), 'utf8')), before);
    // A broken file is no obstacle.
    fs.writeFileSync(a.file, '{"format":1,"entr');
    const again = open(one, o);
    assert.deepEqual((await again.rootsOf('a/chapter1.tex')).roots, ['a/main.tex']);
    again.close();
  } finally { a.close(); b.close(); clean(one, two); }
});
