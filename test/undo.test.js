// Undo and redo kept by the server (update38, server/undo.js, undostore.js):
// the steps, who made them, restarts, limits and conflicts, without a browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-undo-')));
process.env.WEBAITEX_CONFIG_DIR = path.join(TMP, 'config');
const { UndoHistory, textHash } = await import('../server/undo.js');
const { limits, serverUsage, storeOf } = await import('../server/undostore.js');
const { encodeText } = await import('../server/encoding.js');
const { callWrites } = await import('../server/agents/antigravity.js');
const { toolWrites } = await import('../server/agents/claude.js');
const { itemWrites } = await import('../server/agents/codex.js');
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let count = 0;
/** A repository with its history, and a stand-in for the watcher and the agents' tools. */
async function setup(files) {
  const repo = path.join(TMP, `r${count += 1}`);
  const w = {
    repo, lost: [], reads: (rel) => fs.readFileSync(path.join(repo, rel), 'utf8'),
    put(rel, text) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); },
    async open() { w.undo = new UndoHistory(repo); w.undo.on('lost', (e) => w.lost.push(e)); await w.undo.scan(); },
    /** The server goes down (its memory is gone, the disk stays) and comes back. */
    async restart() {
      await storeOf(repo).turn;
      const { undo } = w;
      undo.files.clear();
      const store = undo.store;
      store.close();
      Object.assign(store, { files: new Map(), blobs: new Map(), ready: null });
      store.ready = store.load(); store.turn = store.ready;
      Object.assign(undo, { complete: false, claims: [] });
      await store.ready;
      await undo.scan();
    },
    /** A program outside WebAiTeX writes. */
    async outside(rel, text) { w.put(rel, text); await w.seen(rel); },
    async seen(rel) { w.undo.touched(rel); await sleep(60); await w.undo.lock(rel, () => {}); },
    /** An agent's own editing tool, as its call and result arrive. */
    async agent(task, rel, text, { shell = false } = {}) {
      const t = { id: task, agent: 'claude', session: 's', title: task };
      const id = crypto.randomUUID();
      w.undo.claim({ task: t, id, files: shell ? null : [path.join(repo, rel)], running: true });
      if (text == null) fs.rmSync(path.join(repo, rel)); else w.put(rel, text);
      w.undo.touched(rel);
      w.undo.claim({ task: t, id, running: false });
      await sleep(text == null ? 520 : 60);
      await w.undo.lock(rel, () => {});
      await sleep(5);
    },
    /** A page's save: the steps from the version it has. */
    async user(rel, ...texts) {
      const base = w.reads(rel);
      const steps = [];
      let cur = base;
      for (const x of texts) { steps.push({ c: [[0, cur.length, x]] }); cur = x; }
      return w.undo.save(path.join(repo, rel), cur, { rev: textHash(base), steps, client: 'me' });
    },
    go: async (rel, dir) => { const r = await w.undo.step(rel, dir); return [w.reads(rel), r.who]; },
    list: (rel) => (w.undo.store.files.get(rel)?.done || []).map((s) => s.who),
  };
  for (const [rel, text] of Object.entries(files)) w.put(rel, text);
  await w.open();
  return w;
}

test('the example: a sentence, ten writes of one turn, a typo fixed in between, five more writes; undone and redone in order', async () => {
  const w = await setup({ 'main.tex': 'Start.\n' });
  const states = ['Start.\n'];
  await w.user('main.tex', 'Start. A sentnce.\n'); states.push(w.reads('main.tex'));
  for (let i = 0; i < 10; i += 1) await w.agent('t1', 'main.tex', `${w.reads('main.tex')}agent ${i}\n`);
  states.push(w.reads('main.tex'));
  await w.user('main.tex', w.reads('main.tex').replace('sentnce', 'sentence')); states.push(w.reads('main.tex'));
  for (let i = 10; i < 15; i += 1) await w.agent('t1', 'main.tex', `${w.reads('main.tex')}agent ${i}\n`);
  states.push(w.reads('main.tex'));
  assert.deepEqual(w.list('main.tex'), ['user', 'agent', 'user', 'agent']);
  const back = [];
  for (let i = 0; i < 4; i += 1) back.push(await w.go('main.tex', 'undo'));
  assert.deepEqual(back, [[states[3], 'agent'], [states[2], 'user'], [states[1], 'agent'], [states[0], 'user']]);
  await assert.rejects(w.undo.step('main.tex', 'undo'), /Nothing to undo/);
  const forth = [];
  for (let i = 0; i < 4; i += 1) forth.push(await w.go('main.tex', 'redo'));
  assert.deepEqual(forth, [[states[1], 'user'], [states[2], 'agent'], [states[3], 'user'], [states[4], 'agent']]);
});

test('typing: the browser\'s steps in one save; a run of typing saved in two parts is one step', async () => {
  const w = await setup({ 'a.md': 'x' });
  await w.user('a.md', 'xa', 'xa\nb', 'xa\nbc');
  assert.equal(w.list('a.md').length, 3);
  const base = w.reads('a.md');
  await w.undo.save(path.join(w.repo, 'a.md'), `${base}d`, { rev: textHash(base), steps: [{ c: [[base.length, 0, 'd']] }], client: 'me', join: true });
  assert.equal(w.list('a.md').length, 3);
  assert.deepEqual(await w.go('a.md', 'undo'), ['xa\nb', 'user']);
});

test('who wrote it: a named tool, a shell command, an outside program, two shell commands at once', async () => {
  const w = await setup({ 'a.tex': '0\n' });
  await w.agent('t1', 'a.tex', '1\n');
  await w.agent('t1', 'a.tex', '2\n', { shell: true });
  await sleep(450);
  await w.outside('a.tex', '3\n');
  await w.outside('a.tex', '4\n');
  assert.deepEqual(w.list('a.tex'), ['agent', 'outside', 'outside']);
  for (const id of ['t2', 't3']) w.undo.claim({ task: { id, agent: 'codex' }, id, files: null, running: true });
  await w.outside('a.tex', '5\n');
  await w.outside('a.tex', '6\n');
  assert.deepEqual(w.list('a.tex').slice(3), ['unclear', 'unclear'], 'a step each');
  // One of them names the file: its step.
  w.undo.claim({ task: { id: 't2', agent: 'codex' }, id: 'n', files: [path.join(w.repo, 'a.tex')], running: true });
  await w.outside('a.tex', '7\n');
  assert.deepEqual(w.undo.store.files.get('a.tex').done.at(-1).task, 't2');
  assert.deepEqual([toolWrites('Edit', { file_path: '/r/a' }), toolWrites('Read', { file_path: '/r/a' }), toolWrites('Bash', { command: 'x' }), toolWrites('Bash', { command: 'x', run_in_background: true })],
    [{ files: ['/r/a'] }, null, { files: null }, { files: null, background: true }]);
  assert.deepEqual([itemWrites({ type: 'fileChange', changes: [{ path: 'a' }] }), itemWrites({ type: 'commandExecution' }), itemWrites({ type: 'webSearch' })], [{ files: ['a'] }, { files: null }, null]);
  assert.deepEqual([callWrites({ kind: 'edit', locations: [{ path: '/r/a' }] }), callWrites({ kind: 'execute' }), callWrites({ kind: 'read', locations: [{ path: '/r/a' }] })], [{ files: ['/r/a'] }, { files: null }, null]);
});

test('undone while the agent still writes: its later writes are a new step, and nothing is redone over them', async () => {
  const w = await setup({ 'a.tex': '0\n' });
  await w.agent('t1', 'a.tex', '1\n');
  assert.deepEqual(await w.go('a.tex', 'undo'), ['0\n', 'agent']);
  await w.agent('t1', 'a.tex', '0\nlater\n');
  assert.equal(w.list('a.tex').length, 1);
  await assert.rejects(w.undo.step('a.tex', 'redo'), /Nothing to redo/);
  // Undone and redone: that step has ended, too.
  await w.go('a.tex', 'undo'); await w.go('a.tex', 'redo');
  await w.agent('t1', 'a.tex', '0\nlater\nlast\n');
  assert.equal(w.list('a.tex').length, 2);
});

test('three turns on a file nobody has open, then a restart (with a change meanwhile): every state comes back both ways', async () => {
  const w = await setup({ 'a.tex': 'A\n', 'b.tex': 'B0\n' });
  for (let i = 1; i <= 3; i += 1) await w.agent(`t${i}`, 'b.tex', `B${i}\n${'long line of text '.repeat(60 * i)}\n`);
  const s = [w.reads('b.tex')];
  await w.restart();
  for (let i = 0; i < 3; i += 1) s.push((await w.go('b.tex', 'undo'))[0]);
  assert.equal(s[3], 'B0\n');
  await w.restart();
  for (let i = 2; i >= 0; i -= 1) assert.equal((await w.go('b.tex', 'redo'))[0], s[i]);
  assert.equal(w.reads('a.tex'), 'A\n');
  // Changed while the server was down: an outside step of its own.
  w.put('b.tex', 'pulled\n');
  await w.restart();
  assert.deepEqual(w.list('b.tex'), ['agent', 'agent', 'agent', 'outside']);
  assert.equal((await w.go('b.tex', 'undo'))[0], s[0]);
});

test('a turn over several files: undone there too when asked, all together; a file changed again since is left and named', async () => {
  const w = await setup({ 'a.tex': 'a\n', 'b.tex': 'b\n', 'c.bib': 'c\n', 'd.tex': 'd\n' });
  for (const f of ['b.tex', 'a.tex', 'c.bib', 'd.tex']) await w.agent('t1', f, `${w.reads(f)}agent\n`);
  await w.agent('t1', 'new.tex', 'made by the agent\n');
  await w.user('d.tex', 'd\nagent\nmine\n');
  let r = await w.undo.step('a.tex', 'undo');
  assert.deepEqual([w.reads('a.tex'), w.reads('b.tex'), r.others], ['a\n', 'b\nagent\n', ['b.tex', 'c.bib', 'new.tex']]);
  const t = await w.undo.turn(r.task, 'undo', [...r.others, 'd.tex']);
  assert.deepEqual([w.reads('b.tex'), w.reads('c.bib'), w.reads('d.tex'), fs.existsSync(path.join(w.repo, 'new.tex')), t.skipped], ['b\n', 'c\n', 'd\nagent\nmine\n', false, ['d.tex']]);
  r = await w.undo.step('a.tex', 'redo');
  assert.deepEqual(r.others, ['b.tex', 'c.bib', 'new.tex']);
  await w.undo.turn(r.task, 'redo', r.others);
  assert.deepEqual([w.reads('a.tex'), w.reads('b.tex'), w.reads('c.bib'), w.reads('new.tex')], ['a\nagent\n', 'b\nagent\n', 'c\nagent\n', 'made by the agent\n']);
});

test('an agent\'s deletion is a step; restored from the trash it counts as undone', async () => {
  const w = await setup({ 'a.tex': 'text\n' });
  await w.agent('t1', 'a.tex', null);
  assert.deepEqual(w.list('a.tex'), ['agent']);
  assert.equal((await w.go('a.tex', 'undo'))[0], 'text\n');
  await w.undo.step('a.tex', 'redo');
  assert.ok(!fs.existsSync(path.join(w.repo, 'a.tex')));
  await w.outside('a.tex', 'text\n');
  assert.deepEqual([w.list('a.tex'), w.undo.state('a.tex')], [[], { undo: 0, redo: 1 }]);
});

test('edits from an older version: kept with the agent\'s when they don\'t meet, else a conflict and nothing is written', async () => {
  const w = await setup({ 'a.tex': 'one\ntwo\nthree\n' });
  const old = w.reads('a.tex');
  await w.agent('t1', 'a.tex', 'ONE\ntwo\nthree\n');
  const abs = path.join(w.repo, 'a.tex');
  const r = await w.undo.save(abs, 'one\ntwo\nthree mine\n', { rev: textHash(old), steps: [{ c: [[13, 0, ' mine']] }], client: 'me' });
  assert.deepEqual([r.text, w.reads('a.tex')], ['ONE\ntwo\nthree mine\n', 'ONE\ntwo\nthree mine\n']);
  await assert.rejects(w.undo.save(abs, 'uno\ntwo\nthree\n', { rev: textHash(old), client: 'me' }), (e) => e.status === 409);
  assert.equal(w.reads('a.tex'), 'ONE\ntwo\nthree mine\n');
  assert.equal((await w.go('a.tex', 'undo'))[0], 'ONE\ntwo\nthree\n');
  assert.equal((await w.go('a.tex', 'undo'))[0], old);
});

test('source files only: TeX, Bib, CSS and GBK text; a PNG, an .aux and a PDF of several hundred MB make no entry and stay as they are', async () => {
  const gbk = (s) => encodeText(s, 'GBK').buffer;
  const w = await setup({ 'a.tex': 'a\n', 'r.bib': 'r\n', 's.css': 's{}\n', 'g.txt': gbk('中文\n'), 'p.png': crypto.randomBytes(300), 'a.aux': '\\relax\n' });
  const task = { id: 't1', agent: 'claude' };
  w.undo.claim({ task, id: 'sh', files: null, running: true });
  for (const [f, text] of [['a.tex', 'a2\n'], ['r.bib', 'r2\n'], ['s.css', 's{color:red}\n'], ['g.txt', gbk('中文二\n')], ['p.png', crypto.randomBytes(400)], ['a.aux', '\\relax 2\n']]) { w.put(f, text); w.undo.touched(f); }
  fs.closeSync(fs.openSync(path.join(w.repo, 'big.pdf'), 'w')); fs.truncateSync(path.join(w.repo, 'big.pdf'), 300e6); w.undo.touched('big.pdf');
  await sleep(150); await w.undo.scan();
  assert.deepEqual([...w.undo.store.files.keys()].sort(), ['a.tex', 'g.txt', 'r.bib', 's.css']);
  const png = fs.readFileSync(path.join(w.repo, 'p.png'));
  await w.undo.step('g.txt', 'undo');
  assert.deepEqual(fs.readFileSync(path.join(w.repo, 'g.txt')), gbk('中文\n'));
  await w.undo.turn('t1', 'undo', ['a.tex', 'r.bib', 's.css', 'p.png', 'a.aux', 'big.pdf']);
  assert.deepEqual([w.reads('a.tex'), w.reads('r.bib'), w.reads('s.css'), w.reads('a.aux')], ['a\n', 'r\n', 's{}\n', '\\relax 2\n']);
  await w.undo.step('g.txt', 'redo');
  assert.deepEqual(fs.readFileSync(path.join(w.repo, 'g.txt')), gbk('中文二\n'));
  assert.ok(fs.readFileSync(path.join(w.repo, 'p.png')).equals(png) && fs.statSync(path.join(w.repo, 'big.pdf')).size === 300e6);
  assert.ok(storeOf(w.repo).bytes < 10e3);
});

test('Windows line ends stay, and the first edit is not a change of the whole file', async () => {
  const w = await setup({ 'a.tex': 'one\r\ntwo\r\nthree\r\n' });
  const old = w.reads('a.tex');
  const r = await w.undo.save(path.join(w.repo, 'a.tex'), 'one\ntwo!\nthree\n', { rev: textHash(old), steps: [{ c: [[7, 0, '!']] }], client: 'me' });
  assert.deepEqual([w.reads('a.tex'), r.text], ['one\r\ntwo!\r\nthree\r\n', undefined]);
  assert.deepEqual(w.undo.store.files.get('a.tex').done[0].d, [[8, '', '!']]);
  assert.equal((await w.go('a.tex', 'undo'))[0], old);
});

/** What a history takes on the disk. */
const onDisk = (repo) => { let n = 0; for (const d of ['files', 'blobs']) { const p = path.join(repo, '.webaitex-local', 'undo', d); if (fs.existsSync(p)) for (const f of fs.readdirSync(p)) n += fs.statSync(path.join(p, f)).size; } return n; };
const noise = (n) => `${crypto.randomBytes(n / 2).toString('hex')}\n`;

test('the limits: over a repository\'s its oldest steps go, over the server\'s the oldest anywhere; files stay, the steps left work both ways; one change too large is saved and Undo stops there', async () => {
  const was = { ...limits };
  try {
    const a = await setup({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
    const before = serverUsage();
    limits.repo = 60_000;
    const texts = [a.reads('a.txt')];
    for (let i = 0; i < 12; i += 1) {
      await a.user('a.txt', noise(8000)); texts.push(a.reads('a.txt'));
      assert.ok(onDisk(a.repo) <= limits.repo, `${onDisk(a.repo)} bytes`);
      assert.equal(onDisk(a.repo), storeOf(a.repo).bytes);
    }
    const kept = a.list('a.txt').length;
    assert.ok(kept >= 3 && kept < 12, `${kept} steps`);
    assert.equal(a.reads('a.txt'), texts.at(-1));
    for (let i = 1; i <= kept; i += 1) assert.equal((await a.go('a.txt', 'undo'))[0], texts.at(-1 - i));
    for (let i = kept - 1; i >= 0; i -= 1) assert.equal((await a.go('a.txt', 'redo'))[0], texts.at(-1 - i));
    // The server's limit: the other repository's oldest go first.
    const b = await setup({ 'x.txt': 'x\n' });
    limits.server = before + onDisk(a.repo) + 20_000;
    for (let i = 0; i < 5; i += 1) { await b.user('x.txt', noise(8000)); assert.ok(serverUsage() <= limits.server); }
    assert.ok(a.list('a.txt').length < kept);
    assert.equal(b.list('x.txt').length, 5);
    assert.equal(a.reads('a.txt'), texts.at(-1));
    // One change larger than the limit.
    limits.repo = 6000;
    const big = noise(30_000);
    await b.user('x.txt', big);
    assert.equal(b.reads('x.txt'), big);
    assert.deepEqual([b.lost.at(-1).path, b.lost.at(-1).reason, b.undo.state('x.txt').undo], ['x.txt', 'room', 0]);
    await b.user('x.txt', `${big}more\n`);
    assert.deepEqual([(await b.go('x.txt', 'undo'))[0], b.undo.state('x.txt').undo], [big, 0]);
  } finally { Object.assign(limits, was); }
});
