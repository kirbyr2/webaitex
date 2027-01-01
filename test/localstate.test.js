// Per-repository state (.webaitex-local/): never migrated; an unreadable file
// is moved to discarded/ and starts fresh on its own; unknown fields are
// dropped; and Reset WebAiTeX state empties the whole directory. Run with
// `npm test`. Everything lives in temporary directories.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-state-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'config');
fs.mkdirSync(process.env.WEBAITEX_CONFIG_DIR);
const children = [];
after(() => {
  for (const c of children) c.kill('SIGTERM');
  fs.rmSync(tmp, { recursive: true, force: true });
});

const { readStateFile } = await import('../server/localstate.js');
const { readWorkspace, writeWorkspace, openWorkspace, WORKSPACE_KEYS } = await import('../server/draftstore.js');
const { RepoContext } = await import('../server/repos.js');
const { resetStateText } = await import('../web/repostate.js');

function newRepo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', dir]);
  return dir;
}
const local = (repo) => path.join(repo, '.webaitex-local');
const discarded = (repo) => { try { return fs.readdirSync(path.join(local(repo), 'discarded')); } catch { return []; } };

test('an unreadable workspace.json moves to discarded/ and starts fresh; settings.json is untouched', () => {
  const repo = newRepo('broken-ws');
  fs.mkdirSync(local(repo));
  fs.writeFileSync(path.join(local(repo), 'workspace.json'), '{"tabs": [');
  const settings = JSON.stringify({ autoBuild: false, reviewMode: 'direct' });
  fs.writeFileSync(path.join(local(repo), 'settings.json'), settings);
  fs.writeFileSync(path.join(local(repo), 'encodings.json'), JSON.stringify({ 'a.tex': 'ISO-8859-1' }));
  const { workspace } = openWorkspace(local(repo));
  assert.deepEqual(Object.keys(workspace), ['draftStore']);
  const moved = discarded(repo);
  assert.equal(moved.length, 1);
  assert.match(moved[0], /^workspace\.json-\d{4}-/);
  assert.equal(fs.readFileSync(path.join(local(repo), 'discarded', moved[0]), 'utf8'), '{"tabs": [', 'kept for recovery by hand');
  assert.equal(fs.readFileSync(path.join(local(repo), 'settings.json'), 'utf8'), settings);
  assert.ok(fs.existsSync(path.join(local(repo), 'encodings.json')));
  const ctx = new RepoContext(repo);
  assert.equal(ctx.settings.autoBuild, false);
  assert.equal(ctx.settings.reviewMode, 'direct');
  ctx.dispose();
});

test('settings.json (update24): an invalid value is dropped on its own; a file that is not a JSON object is discarded and the repository follows global', () => {
  const repo = newRepo('bad-settings');
  fs.mkdirSync(local(repo));
  fs.writeFileSync(path.join(local(repo), 'settings.json'), JSON.stringify({ autoBuild: 'yes', reviewMode: 'review' }));
  writeWorkspace(local(repo), { activity: 'files' });
  let ctx = new RepoContext(repo);
  assert.deepEqual(ctx.own, { reviewMode: 'review' });
  assert.equal(typeof ctx.settings.autoBuild, 'boolean', 'autoBuild follows global');
  ctx.dispose();
  assert.deepEqual(discarded(repo), []);
  fs.writeFileSync(path.join(local(repo), 'settings.json'), '[1, 2]');
  ctx = new RepoContext(repo);
  assert.deepEqual(ctx.own, {});
  ctx.dispose();
  assert.equal(discarded(repo).filter((f) => f.startsWith('settings.json-')).length, 1);
  assert.deepEqual(readWorkspace(local(repo)), { activity: 'files' }, 'the workspace is untouched');
});

test('unknown fields are ignored and dropped on the next save; missing fields take their defaults', () => {
  const repo = newRepo('unknown-fields');
  fs.mkdirSync(local(repo));
  fs.writeFileSync(path.join(local(repo), 'workspace.json'), JSON.stringify({ activity: 'git', promptDrafts: ['old'], someFutureKey: 1 }));
  fs.writeFileSync(path.join(local(repo), 'settings.json'), JSON.stringify({ reviewMode: 'direct', oldFlag: true }));
  const ws = readWorkspace(local(repo));
  assert.deepEqual(ws, { activity: 'git' });
  writeWorkspace(local(repo), { ...ws, tabs: [] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(local(repo), 'workspace.json'), 'utf8')), { tabs: [], activity: 'git' });
  const ctx = new RepoContext(repo);
  assert.deepEqual(ctx.own, { reviewMode: 'direct' });
  assert.equal(fs.readFileSync(path.join(local(repo), 'settings.json'), 'utf8'), JSON.stringify({ reviewMode: 'direct', oldFlag: true }), 'opening writes nothing');
  ctx.updateSettings({ set: { autoBuild: false } });
  ctx.dispose();
  const saved = JSON.parse(fs.readFileSync(path.join(local(repo), 'settings.json'), 'utf8'));
  assert.deepEqual(saved, { reviewMode: 'direct', autoBuild: false }, 'the unknown key goes on the next save');
  assert.deepEqual(discarded(repo), []);
  assert.equal(readStateFile(path.join(local(repo), 'missing.json')), null);
});

test('toolbar icon layout per repository (update24): a repository follows the global layout until it sets its own; Follow global deletes the key', async () => {
  const { saveConfig, loadConfig } = await import('../server/config.js');
  saveConfig({ activityIcons: ['files', 'codex', 'git'] });
  const a = newRepo('layout-a');
  const b = newRepo('layout-b');
  const ca = new RepoContext(a);
  const cb = new RepoContext(b);
  const read = (repo) => { try { return JSON.parse(fs.readFileSync(path.join(local(repo), 'settings.json'), 'utf8')); } catch { return null; } };
  assert.deepEqual(ca.settings.activityIcons, ['files', 'codex', 'git'], 'follows global');
  assert.equal(read(a), null, 'nothing copied into the repository file');
  ca.updateSettings({ set: { activityIcons: ['claude', 'files'] } });
  assert.deepEqual(read(a), { activityIcons: ['claude', 'files'] });
  assert.equal(read(b), null, 'the other repository is unchanged');
  assert.deepEqual(loadConfig().activityIcons, ['files', 'codex', 'git'], 'the global layout is unchanged');
  assert.throws(() => ca.updateSettings({ set: { activityIcons: ['files', 'files'] } }), /Invalid value for activityIcons/);
  // A global change applies at once to repositories that follow it, open ones too.
  saveConfig({ activityIcons: ['search'] });
  assert.deepEqual(cb.settings.activityIcons, ['search']);
  ca.dispose();
  const again = new RepoContext(a);
  assert.deepEqual(again.settings.activityIcons, ['claude', 'files'], 'kept on reopening');
  again.updateSettings({ unset: ['activityIcons'] });
  assert.deepEqual(read(a), {}, 'Follow global');
  assert.deepEqual(again.settings.activityIcons, ['search']);
  again.dispose();
  cb.dispose();
});

test('the default trim for new PDFs (update24): global in Settings → Reader defaults, and a repository may set its own', async () => {
  const { checkSettings } = await import('../server/settings.js');
  const { saveConfig } = await import('../server/config.js');
  saveConfig({ trimDefault: 'whole' });
  const repo = newRepo('trim-default');
  fs.mkdirSync(local(repo));
  fs.writeFileSync(path.join(local(repo), 'settings.json'), JSON.stringify({ trimDefault: 'none' }));
  const ctx = new RepoContext(repo);
  assert.equal(ctx.settings.trimDefault, 'none');
  ctx.updateSettings({ set: { trimDefault: 'auto' } });
  assert.equal(ctx.settings.trimDefault, 'auto');
  assert.throws(() => ctx.updateSettings({ set: { trimDefault: 'align' } }), /Invalid value for trimDefault/);
  ctx.updateSettings({ unset: ['trimDefault'] });
  assert.equal(ctx.settings.trimDefault, 'whole', 'follows global again');
  ctx.dispose();
  for (const v of ['whole', 'auto', 'none']) assert.deepEqual(await checkSettings({ trimDefault: v }, { local: true }), { trimDefault: v });
  for (const bad of ['align', 'x', 1]) await assert.rejects(async () => checkSettings({ trimDefault: bad }, { local: true }), /trimDefault must be one of/);
});

test('the server and the web app save the same workspace keys (the drafts belong to all devices: draftsync.js)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'web', 'actions.js'), 'utf8');
  const m = /const WS_KEYS = (\[[^\]]*\]);/.exec(src);
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), WORKSPACE_KEYS.filter((k) => k !== 'draftStore'));
});

test('no migration code is left for older versions', () => {
  const grep = (re, ...paths) => {
    try { return execFileSync('git', ['grep', '--untracked', '-n', '-E', re, '--', ...paths], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch (e) { if (e.status === 1) return ''; throw e; }
  };
  assert.equal(grep('migratePairings|mappingsMigrated|pairedWith|migrateTitle|migrateDetail|migrateKeep', 'electron/src'), '');
  assert.equal(grep('openMappedLegacy|adoptSystemNotifications|adopt-system-notifications', 'web', 'electron/src'), '');
  assert.equal(grep('migrateConversations|LEGACY_KEYS|RESET_KEYS|legacyPlan|dblClick|configVersion|workspace/reset', 'web', 'server', 'shared'), '');
});

/** A local-mode server on a free port. */
function startServer() {
  const cfg = fs.mkdtempSync(path.join(tmp, 'cfg-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', '0'], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => { out += d; const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve({ base: m[1], cfg }); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}

test('Reset WebAiTeX state empties .webaitex-local/ and keeps files, .webaitex entries and conversations, also when unreadable', async () => {
  const { base, cfg } = await startServer();
  const repo = newRepo('reset-me');
  fs.writeFileSync(path.join(repo, 'paper.tex'), '\\documentclass{article}');
  fs.writeFileSync(path.join(repo, 'paper.webaitex'), '{}');
  fs.mkdirSync(local(repo));
  // A draft with text, a ready round with two pending changes, and unreadable files.
  const id = '11111111-1111-4111-8111-111111111111';
  const el = '22222222-2222-4222-8222-222222222222';
  const store = { v: 2, order: [id], active: id, drafts: { [id]: { members: [{ uuid: el, type: 'prompt' }] } }, elements: { [el]: { text: 'unsent words' } } };
  fs.writeFileSync(path.join(local(repo), 'workspace.json'), JSON.stringify({ draftStore: store }));
  fs.mkdirSync(path.join(local(repo), 'temfile', 'paper.tex'), { recursive: true });
  fs.writeFileSync(path.join(local(repo), 'temfile', 'paper.tex', 'round.json'), JSON.stringify({ paper: 'paper.tex', status: 'ready', items: [{ status: 'pending' }, { status: 'pending' }, { status: 'accepted' }] }));
  fs.writeFileSync(path.join(local(repo), 'settings.json'), 'not json');
  fs.mkdirSync(path.join(local(repo), 'explain', 'deeper'), { recursive: true });
  for (const f of ['a.html', 'deeper/b.htm', 'notes.txt']) fs.writeFileSync(path.join(local(repo), 'explain', f), '<p>x');
  fs.writeFileSync(path.join(cfg, 'conversations.json'), '{"keep": true}');
  const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  fs.writeFileSync(path.join(local(repo), 'type.json'), '{"chosen": "paper"}');
  fs.writeFileSync(path.join(local(repo), 'project.json'), '{"tags": ["analysis", "draft"], "opened": 1}');
  fs.writeFileSync(path.join(repo, 'old.tex'), 'x');
  assert.equal((await post('/api/fs/delete', { paths: [path.join(repo, 'old.tex')] })).status, 200);
  const summary = await (await fetch(`${base}/api/repo/state?repo=${encodeURIComponent(repo)}`)).json();
  assert.deepEqual(summary, { exists: true, drafts: 1, unreviewed: 2, queued: 0, pages: 2, trash: 1, type: 'paper', tags: ['analysis', 'draft'] });
  const text = resetStateText(repo, summary);
  assert.match(text, /^This empties \S+\/\.webaitex-local\/:/);
  assert.match(text, /the files in its trash \(1\)/);
  assert.match(text, /the project type \(LaTeX paper\) and when it was last opened/);
  assert.match(text, /its tags: analysis, draft/);
  assert.match(text, /2 changes from agents have not been reviewed/);
  assert.match(text, /1 unsent drafts will be deleted/);
  assert.match(text, /the interactive pages agents wrote \(2\)/);
  assert.match(text, /Files, \.webaitex entries and conversations are kept\./);
  assert.doesNotMatch(resetStateText(repo, { drafts: 0, unreviewed: 0 }), /not been reviewed|unsent drafts will|interactive pages|its tags/);
  assert.match(resetStateText(repo, { trash: 0, type: null, tags: [] }), /the files in its trash\n• the project type and when it was last opened\n/);
  const r = await post('/api/repo/state/reset', { repo });
  assert.equal(r.status, 200);
  assert.deepEqual(fs.readdirSync(local(repo)), [], 'empty, and still there');
  assert.ok(fs.existsSync(path.join(repo, 'paper.tex')));
  assert.ok(fs.existsSync(path.join(repo, 'paper.webaitex')));
  assert.equal(fs.readFileSync(path.join(cfg, 'conversations.json'), 'utf8'), '{"keep": true}');
  // The old partial reset is gone.
  assert.equal((await post('/api/repo/workspace/reset', { repo })).status, 404);
  // Opening it again starts fresh.
  const open = await (await post('/api/repo/open', { repo })).json();
  assert.deepEqual(open.settings, {}, 'its own settings: none (it follows global)');
  assert.deepEqual(Object.keys(open.workspace), ['draftStore']);
});
