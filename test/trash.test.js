// The trash (server/trash.js) and saving a deleted file (server/files.js
// writeText): run with `npm test`. Temporary folders stand in for
// repositories (a .git folder) and the server's trash.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as trash from '../server/trash.js';
import { writeText } from '../server/files.js';

const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function repoDir() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-trash-')));
  temps.push(d);
  fs.mkdirSync(path.join(d, '.git'));
  return d;
}
const write = (f, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
/** Delete as the server does: to the trash trashFor picks. */
async function del(abs, serverTrash) {
  const w = trash.trashFor(abs, serverTrash);
  return { ...(await trash.moveToTrash(w.dir, w.base, abs)), where: w };
}

test('a deleted file goes to its repository\'s trash and comes back; a folder too, with what is in it', async () => {
  const repo = repoDir();
  const server = path.join(repoDir(), 'server-trash');
  write(path.join(repo, 'chapters', 'intro.tex'), 'Intro');
  write(path.join(repo, 'figs', 'a.svg'), '<svg/>');
  write(path.join(repo, 'figs', 'sub', 'b.svg'), '<svg/>');
  const f = await del(path.join(repo, 'chapters', 'intro.tex'), server);
  assert.equal(f.where.dir, trash.repoTrash(repo));
  assert.match(f.id, /^\d{8}T\d{6}-[a-z0-9]{4}$/);
  assert.ok(!fs.existsSync(path.join(repo, 'chapters', 'intro.tex')));
  const item = path.join(repo, '.webaitex-local', 'trash', f.id);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(item, 'meta.json'), 'utf8')), { path: 'chapters/intro.tex', type: 'file', deletedAt: f.deletedAt, size: 5 });
  assert.equal(fs.readFileSync(path.join(item, 'content', 'intro.tex'), 'utf8'), 'Intro');
  const d = await del(path.join(repo, 'figs'), server);
  const list = await trash.listTrash(trash.repoTrash(repo));
  assert.deepEqual(list.map((x) => [x.path, x.type, x.name]).sort(), [['chapters/intro.tex', 'file', 'intro.tex'], ['figs', 'dir', 'figs']]);
  assert.equal(list.find((x) => x.type === 'dir').size, 12);
  const r = await trash.restoreItems(trash.repoTrash(repo), repo, [f.id, d.id]);
  assert.deepEqual(r.restored.map((x) => x.path), ['chapters/intro.tex', 'figs']);
  assert.equal(fs.readFileSync(path.join(repo, 'chapters', 'intro.tex'), 'utf8'), 'Intro');
  assert.ok(fs.existsSync(path.join(repo, 'figs', 'sub', 'b.svg')));
  assert.deepEqual(await trash.listTrash(trash.repoTrash(repo)), []);
});

test('restoring over an existing name asks; Replace (the existing one goes to the trash) or Keep Both', async () => {
  const repo = repoDir();
  const server = path.join(repoDir(), 'server-trash');
  const file = path.join(repo, 'notes', 'a.md');
  write(file, 'old');
  const a = await del(file, server);
  write(file, 'new');
  const dir = trash.repoTrash(repo);
  await assert.rejects(trash.restoreItems(dir, repo, [a.id]), (e) => e.status === 409 && e.extra.conflict === 'notes/a.md' && e.extra.id === a.id);
  // Keep Both: " (restored)" before the extension.
  const kept = await trash.restoreItems(dir, repo, [a.id], { resolution: 'keep' });
  assert.deepEqual(kept.restored.map((x) => x.path), ['notes/a (restored).md']);
  assert.equal(fs.readFileSync(path.join(repo, 'notes', 'a (restored).md'), 'utf8'), 'old');
  assert.equal(fs.readFileSync(file, 'utf8'), 'new');
  // Replace: the one there goes to the trash first.
  const b = await del(path.join(repo, 'notes', 'a (restored).md'), server);
  fs.renameSync(path.join(dir, b.id, 'content', 'a (restored).md'), path.join(dir, b.id, 'content', 'a.md'));
  fs.writeFileSync(path.join(dir, b.id, 'meta.json'), JSON.stringify({ path: 'notes/a.md', type: 'file', deletedAt: Date.now(), size: 3 }));
  const replaced = [];
  await trash.restoreItems(dir, repo, [b.id], { resolution: 'replace', trashExisting: async (abs) => { replaced.push(abs); await del(abs, server); } });
  assert.deepEqual(replaced, [file]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'old');
  assert.deepEqual((await trash.listTrash(dir)).map((x) => x.path), ['notes/a.md'], 'the replaced one is in the trash');
});

test('restoring makes missing parent folders', async () => {
  const repo = repoDir();
  const f = path.join(repo, 'a', 'b', 'c.txt');
  write(f, 'c');
  const it = await del(f, path.join(repo, 'x'));
  fs.rmSync(path.join(repo, 'a'), { recursive: true });
  await trash.restoreItems(trash.repoTrash(repo), repo, [it.id]);
  assert.equal(fs.readFileSync(f, 'utf8'), 'c');
});

test('an item interrupted after meta.json is cleaned up; an unreadable one is set aside, never trusted', async () => {
  const repo = repoDir();
  const dir = trash.repoTrash(repo);
  const now = Date.now();
  // Interrupted: meta.json written, the entry never moved.
  fs.mkdirSync(path.join(dir, '20261201T100000-aaaa', 'content'), { recursive: true });
  fs.writeFileSync(path.join(dir, '20261201T100000-aaaa', 'meta.json'), JSON.stringify({ path: 'x.tex', type: 'file', deletedAt: now - 5 * 60 * 1000, size: 1 }));
  // Unreadable meta.json beside content.
  write(path.join(dir, '20261201T100001-bbbb', 'content', 'y.tex'), 'y');
  fs.writeFileSync(path.join(dir, '20261201T100001-bbbb', 'meta.json'), '{ not json');
  assert.deepEqual(await trash.listTrash(dir), []);
  assert.ok(fs.existsSync(path.join(dir, 'discarded', '20261201T100001-bbbb', 'content', 'y.tex')), 'set aside');
  const removed = await trash.cleanTrash(dir, { now });
  assert.deepEqual(removed, ['20261201T100000-aaaa']);
  assert.ok(fs.existsSync(path.join(dir, 'discarded', '20261201T100001-bbbb')), 'a set-aside item stays');
});

test('cleanup: 30 days after deletedAt (not the file\'s own time), then the oldest until under 1 GB', async () => {
  const repo = repoDir();
  const dir = trash.repoTrash(repo);
  const day = 24 * 3600 * 1000;
  const now = Date.UTC(2026, 11, 31);
  const item = (id, deletedAt, size) => {
    write(path.join(dir, id, 'content', `${id}.bin`), 'z');
    fs.writeFileSync(path.join(dir, id, 'meta.json'), JSON.stringify({ path: `${id}.bin`, type: 'file', deletedAt, size }));
    // An old file deleted recently: its own time does not count.
    const old = new Date(now - 400 * day);
    fs.utimesSync(path.join(dir, id, 'content', `${id}.bin`), old, old);
  };
  item('20261120T000000-old1', now - 31 * day, 10);
  item('20261205T000000-big1', now - 26 * day, 700 * 1024 ** 2);
  item('20261210T000000-big2', now - 21 * day, 500 * 1024 ** 2);
  item('20261230T000000-new1', now - 1 * day, 10);
  const removed = await trash.cleanTrash(dir, { now });
  assert.deepEqual(removed, ['20261120T000000-old1', '20261205T000000-big1']);
  assert.deepEqual((await trash.listTrash(dir)).map((x) => x.id), ['20261230T000000-new1', '20261210T000000-big2']);
});

test('cleanup visits the server\'s trash and only recent repositories that have a trash folder', async () => {
  const withTrash = repoDir();
  const without = repoDir();
  const server = path.join(repoDir(), 'server-trash');
  fs.mkdirSync(trash.repoTrash(withTrash), { recursive: true });
  assert.deepEqual(trash.trashesToClean(server, [withTrash, without]), [trash.repoTrash(withTrash)]);
  fs.mkdirSync(server, { recursive: true });
  assert.deepEqual(trash.trashesToClean(server, [without, withTrash]), [server, trash.repoTrash(withTrash)]);
});

test('a whole repository, a folder outside repositories, and .webaitex-local go to the server\'s trash (absolute paths); a trash\'s own entries are deleted', async () => {
  const parent = repoDir();
  fs.rmSync(path.join(parent, '.git'), { recursive: true });
  const repo = path.join(parent, 'paper');
  write(path.join(repo, '.git', 'HEAD'), 'ref');
  write(path.join(repo, 'main.tex'), 'm');
  write(path.join(parent, 'loose', 'n.txt'), 'n');
  const server = path.join(parent, 'config', 'trash');
  const r = await del(repo, server);
  assert.equal(r.where.dir, server);
  assert.equal(r.path, repo);
  assert.ok(!fs.existsSync(repo));
  const l = await del(path.join(parent, 'loose'), server);
  assert.equal(l.where.dir, server);
  assert.deepEqual((await trash.listTrash(server)).map((x) => x.path).sort(), [path.join(parent, 'loose'), repo].sort());
  await trash.restoreItems(server, null, [r.id]);
  assert.ok(fs.existsSync(path.join(repo, 'main.tex')));
  // .webaitex-local holds the repository's trash: it goes to the server's.
  write(path.join(repo, '.webaitex-local', 'workspace.json'), '{}');
  assert.equal(trash.trashFor(path.join(repo, '.webaitex-local'), server).dir, server);
  write(path.join(trash.repoTrash(repo), 'stray'), 's');
  assert.deepEqual(trash.trashFor(path.join(trash.repoTrash(repo), 'stray'), server), { permanent: true });
  assert.deepEqual(trash.trashFor(path.join(server, 'x'), server), { permanent: true });
});

test('an entry larger than the trash is refused (the user is asked to delete it permanently)', async () => {
  const repo = repoDir();
  write(path.join(repo, 'big.bin'), 'x'.repeat(2048));
  const w = trash.trashFor(path.join(repo, 'big.bin'), path.join(repo, 'st'));
  await assert.rejects(trash.moveToTrash(w.dir, w.base, path.join(repo, 'big.bin'), { maxBytes: 1024 }), (e) => e.status === 413 && e.extra.tooLarge);
  assert.ok(fs.existsSync(path.join(repo, 'big.bin')));
});

test('PUT /api/repo/file (writeText) refuses a deleted file when expectedMtime is given; Save Again (recreate) writes it', async () => {
  const repo = repoDir();
  const f = path.join(repo, 'chapters', 'a.md');
  write(f, 'one');
  const mtime = fs.statSync(f).mtimeMs;
  fs.rmSync(path.join(repo, 'chapters'), { recursive: true });
  await assert.rejects(writeText(repo, f, 'two', { expectedMtime: mtime }), (e) => e.status === 409 && e.extra.deleted === true);
  assert.ok(!fs.existsSync(f), 'not recreated');
  // A new file (no expectedMtime) is still written as before.
  await writeText(repo, path.join(repo, 'b.md'), 'b');
  assert.equal(fs.readFileSync(path.join(repo, 'b.md'), 'utf8'), 'b');
  await writeText(repo, f, 'two', { expectedMtime: mtime, recreate: true });
  assert.equal(fs.readFileSync(f, 'utf8'), 'two');
});
