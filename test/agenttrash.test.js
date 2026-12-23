// Files an agent deleted go to the trash, from the snapshots WebAiTeX already
// takes (server/mdrounds.js for Markdown on every task, server/review.js for
// text files on paper turns); nothing more is read. Run with `npm test`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { startMarkdownRound, endMarkdownRound } from '../server/mdrounds.js';
import { UndoHistory } from '../server/undo.js';
import { ReviewManager } from '../server/review.js';
import * as trash from '../server/trash.js';

const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function repoDir(files) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-agenttrash-')));
  temps.push(d);
  fs.mkdirSync(path.join(d, '.git'));
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); }
  return d;
}
/** Count file reads during fn (the snapshots read through fs/promises). */
async function countReads(fn) {
  const orig = fsp.readFile;
  let n = 0;
  fsp.readFile = (...a) => { n += 1; return orig(...a); };
  try { await fn(); } finally { fsp.readFile = orig; }
  return n;
}
/** A paper context for the review (no builds). */
function paperCtx(repo) {
  const paper = Object.assign(new EventEmitter(), { outputDirs: () => [], pending: false, synctexFile: () => null, pdfPath: path.join(repo, 'none.pdf'), pdfVersion: () => 0, state: 'idle', lastResult: null, sourceChanged() {}, mainAbs: path.join(repo, 'main.tex'), settings: { reviewMode: 'direct', autoBuild: false }, deps: new Set() });
  return { repo, settings: paper.settings, getPaper: async () => paper, undo: new UndoHistory(repo) };
}
/** What the server does with the deletions of one task (server.js trashAgentDeletions). */
async function toTrash(repo, deleted, by = 'claude', title = 'Tidy the notes') {
  for (const [rel, text] of deleted) {
    const w = trash.trashFor(path.join(repo, rel), path.join(repo, 'server-trash'));
    await trash.addDeletedText(w.dir, w.base, path.join(repo, rel), text, { by, title });
  }
  return trash.listTrash(trash.repoTrash(repo));
}

test('any task: a deleted Markdown file becomes one trash item with by and the title; one created and deleted in the task gives none', async () => {
  const repo = repoDir({ 'notes/a.md': '# A\n\nalpha\n', 'b.md': '# B\n' });
  const task = { id: 'task-md', startedAt: Date.now() };
  await startMarkdownRound(repo, task, 'claude');
  fs.rmSync(path.join(repo, 'notes', 'a.md'));
  fs.writeFileSync(path.join(repo, 'tmp.md'), 'temporary');
  fs.rmSync(path.join(repo, 'tmp.md'));
  const deleted = new Map();
  const reads = await countReads(() => endMarkdownRound(repo, task, { onDeleted: (rel, text) => deleted.set(rel, text) }));
  assert.deepEqual([...deleted.keys()], ['notes/a.md']);
  assert.equal(reads, 1, 'only the end snapshot (b.md): no extra read for the deletion');
  const items = await toTrash(repo, deleted);
  assert.deepEqual(items.map((i) => [i.path, i.by, i.title]), [['notes/a.md', 'claude', 'Tidy the notes']]);
  const meta = JSON.parse(fs.readFileSync(path.join(trash.repoTrash(repo), items[0].id, 'meta.json'), 'utf8'));
  assert.equal(meta.by, 'claude');
  await trash.restoreItems(trash.repoTrash(repo), repo, [items[0].id]);
  assert.equal(fs.readFileSync(path.join(repo, 'notes', 'a.md'), 'utf8'), '# A\n\nalpha\n');
});

test('a paper turn: a deleted .tex becomes a trash item (one, also when the Markdown snapshot saw the same file); a non-paper turn gives none for .tex', async () => {
  const repo = repoDir({ 'main.tex': '\\documentclass{article}\n', 'sec/intro.tex': 'Intro text\n', 'readme.md': '# R\n' });
  // A non-paper turn: only Markdown is captured, so a deleted .tex gives nothing.
  const t0 = { id: 'task-plain', startedAt: Date.now() };
  await startMarkdownRound(repo, t0, 'codex');
  fs.rmSync(path.join(repo, 'sec', 'intro.tex'));
  const none = new Map();
  await endMarkdownRound(repo, t0, { onDeleted: (rel, text) => none.set(rel, text) });
  assert.equal(none.size, 0);
  fs.mkdirSync(path.join(repo, 'sec'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'sec', 'intro.tex'), 'Intro text\n');
  // A paper turn: the review's snapshot holds every text file.
  const review = new ReviewManager(paperCtx(repo));
  const t1 = { id: 'task-paper', startedAt: Date.now() };
  await startMarkdownRound(repo, t1, 'codex');
  const roundId = await review.startRound({ paper: 'main.tex', agent: 'codex', sessionId: 's' });
  fs.rmSync(path.join(repo, 'sec', 'intro.tex'));
  fs.rmSync(path.join(repo, 'readme.md'));
  const deleted = new Map();
  const onDeleted = (rel, text) => { if (!deleted.has(rel)) deleted.set(rel, text); };
  await endMarkdownRound(repo, t1, { onDeleted });
  await review.endRound(roundId, { onDeleted });
  assert.deepEqual([...deleted.keys()].sort(), ['readme.md', 'sec/intro.tex'], 'readme.md once, from either snapshot');
  const items = await toTrash(repo, deleted, 'codex');
  assert.deepEqual(items.map((i) => [i.path, i.by]).sort(), [['readme.md', 'codex'], ['sec/intro.tex', 'codex']]);
  // Restoring the .tex from the trash rejects its deletion in the review.
  const tex = items.find((i) => i.path === 'sec/intro.tex');
  await trash.restoreItems(trash.repoTrash(repo), repo, [tex.id]);
  review.markRestored('sec/intro.tex');
  assert.ok(review.get('main.tex').items.filter((i) => i.file === 'sec/intro.tex').every((i) => i.status === 'rejected'));
});

test('rejecting a deletion in the review writes the file back and asks for its trash item to go', async () => {
  const repo = repoDir({ 'main.tex': 'main\n', 'gone.tex': 'one\ntwo\n' });
  const review = new ReviewManager(paperCtx(repo));
  const id = await review.startRound({ paper: 'main.tex', agent: 'claude', sessionId: 's' });
  const started = Date.now() - 1;
  fs.rmSync(path.join(repo, 'gone.tex'));
  const deleted = new Map();
  await review.endRound(id, { onDeleted: (rel, text) => deleted.set(rel, text) });
  await toTrash(repo, deleted);
  const events = [];
  review.on('deletionRejected', (ev) => events.push(ev));
  const item = review.get('main.tex').items.find((i) => i.file === 'gone.tex');
  await review.decide('main.tex', [item.id], 'reject');
  assert.equal(fs.readFileSync(path.join(repo, 'gone.tex'), 'utf8'), 'one\ntwo\n');
  assert.deepEqual(events.map((e) => e.file), ['gone.tex']);
  assert.ok(events[0].since >= started - 1000);
  // What the server then does (server.js wireContext): the agent's item goes.
  assert.equal((await trash.purgeAgentItems(trash.repoTrash(repo), 'gone.tex', { since: events[0].since })).length, 1);
  assert.deepEqual(await trash.listTrash(trash.repoTrash(repo)), []);
});
