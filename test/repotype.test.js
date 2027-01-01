// The type of a repository (update44 §6, update46): what New Git Repository
// fills in for each; fixed when it is created, worked out once for one that has
// none, and changed only under Settings → This Project. Fake CLIs only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import './fixtures/pageaddress.mjs';
import { startWorkbench, skip } from './fixtures/workbench.mjs';
import { newRepoFiles } from '../shared/repotypes.js';
import { GITIGNORE_TEMPLATE, LATEXMKRC_TEMPLATE } from '../server/config.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (page, name) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}.png`), await page.screenshot()); };
const PAPER = '\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n';
let wb;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' }, config: (tmp) => ({ fileBrowserRoot: tmp }) }); });
after(async () => { if (wb) await wb.close(); });

const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };
/** A repository; with a type: created with it in New Git Repository. */
async function repo(name, { type = null, files = {} } = {}) {
  const dir = path.join(wb.tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  if (type) await wb.post('/api/fs/git-init', { path: dir, type, gitignore: newRepoFiles(type, { gitignore: GITIGNORE_TEMPLATE }).gitignore });
  else execFileSync('git', ['init', '-q', dir]);
  put(dir, files);
  return dir;
}
const saved = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.webaitex-local', 'type.json'), 'utf8')); } catch { return null; } };
/** A new conversation, by its first message (a goal: no draft is needed); what is saved for the repository then. */
async function converse(dir, agent = 'claude') {
  const r = await wb.post('/api/agents/goal', { agent, repo: dir, action: 'set', objective: 'Say hello', settings: {} });
  assert.ok(r.sessionId || r.tempKey, JSON.stringify(r));
  return saved(dir);
}
/** Its type as Settings shows it. */
const typeNow = async (dir) => (await wb.get('/api/repo/project', { repo: dir })).type;
const ignored = (dir, f) => { try { execFileSync('git', ['check-ignore', '-q', f], { cwd: dir }); return true; } catch { return false; } };

test('what each type starts with; only papers follow the templates in Settings', () => {
  const t = { gitignore: 'mine\n' };
  assert.deepEqual(newRepoFiles('paper', t), { gitignore: 'mine\n', latexmkrc: true });
  assert.deepEqual(newRepoFiles('notes', t), { gitignore: '.DS_Store\n.webaitex-local/\n', latexmkrc: false });
  assert.deepEqual(newRepoFiles('code', t), { gitignore: '.DS_Store\n.webaitex-local/\nnode_modules/\n__pycache__/\n.env\n', latexmkrc: false });
});

test('the type a repository is created with stays: through files of another type, new conversations and a restart', { skip, timeout: 120000 }, async () => {
  const dirs = {};
  for (const type of ['paper', 'notes', 'code']) {
    dirs[type] = await repo(`new-${type}`, { type });
    assert.deepEqual(saved(dirs[type]), { chosen: type });
    assert.deepEqual(await converse(dirs[type], type === 'code' ? 'codex' : 'claude'), { chosen: type }, `${type}: nothing in it yet`);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: dirs[type], encoding: 'utf8' }), '?? .gitignore\n', 'the type is not in Git');
    put(dirs[type], { 'figure.pdf': '%PDF-1.5' });
    assert.equal(ignored(dirs[type], 'figure.pdf'), type === 'paper', `${type}: a PDF`);
    fs.rmSync(path.join(dirs[type], 'figure.pdf'));
  }
  // Files of another type, a new conversation, opening it again, a restart.
  put(dirs.notes, { 'one.md': '# One\n', 'paper/main.tex': PAPER });
  put(dirs.paper, { 'a.js': '1', 'b.js': '2' });
  put(dirs.code, { 'a.md': '#', 'b.md': '#', 'main.tex': PAPER });
  for (const again of [false, true]) {
    if (again) await wb.restart();
    for (const type of ['paper', 'notes', 'code']) {
      await wb.post('/api/repo/open', { repo: dirs[type] });
      assert.deepEqual(await converse(dirs[type], 'codex'), { chosen: type });
      assert.equal(await typeNow(dirs[type]), type);
    }
  }
});

test('one without a type gets it when it is opened or a conversation starts in it, once it has content; then it stays; one from the detection of old counts as having none', { skip, timeout: 120000 }, async () => {
  const opened = await repo('from-before', { files: { 'a.md': '#' } });
  put(opened, { '.webaitex-local/type.json': '{"found":"code","chosen":null}' });
  await wb.post('/api/repo/open', { repo: opened });
  assert.equal(await typeNow(opened), 'notes');
  assert.deepEqual(saved(opened), { chosen: 'notes' });
  put(opened, { 'main.tex': PAPER });
  await wb.post('/api/repo/open', { repo: opened });
  assert.deepEqual(await converse(opened), { chosen: 'notes' });
  // An empty one: code or other, and nothing is saved, until there is something in it.
  for (const by of ['opening', 'a conversation']) {
    const empty = await repo(`empty ${by}`);
    await wb.post('/api/repo/open', { repo: empty });
    assert.equal(await typeNow(empty), 'code');
    assert.equal(await converse(empty), null);
    put(empty, { 'main.tex': PAPER });
    if (by === 'opening') { await wb.post('/api/repo/open', { repo: empty }); await wb.until(() => saved(empty), 5000, 'its type'); } else await converse(empty);
    assert.deepEqual(saved(empty), { chosen: 'paper' }, by);
  }
  // One that an agent creates: the type of the form, also with other files in it.
  const dir = path.join(wb.tmp, 'by-agent');
  fs.mkdirSync(dir);
  await wb.post('/api/fs/agent-workspace', { path: dir, newRepo: { name: '', type: 'notes' } });
  execFileSync('git', ['init', '-q', dir]);
  put(dir, { 'main.tex': PAPER });
  await wb.post('/api/repo/open', { repo: dir });
  await wb.until(() => saved(dir), 5000, 'its type');
  assert.deepEqual(saved(dir), { chosen: 'notes' });
  // In the folder itself and in a new one in it.
  await wb.post('/api/fs/agent-workspace', { path: wb.tmp, newRepo: { name: 'by-agent-2', type: 'code' } });
  const inner = await repo('by-agent-2', { files: { 'a.md': '#' } });
  assert.deepEqual(await converse(inner), { chosen: 'code' });
});

test('how it is found: a paper, more than half Markdown of the text files Git sees, or code', { skip, timeout: 120000 }, async () => {
  const cases = {
    'a paper': [{ 'src/x.tex': PAPER, 'a.md': '#', 'b.md': '#' }, 'paper'],
    'only parts of a paper': [{ 'x.tex': '% \\documentclass{article}\nHi', 'a.md': '#' }, 'code'],
    'a .latexmkrc': [{ 'sub/.latexmkrc': '', 'a.md': '#' }, 'paper'],
    'notes with figures': [{ 'a.md': '#', 'b.markdown': '#', 'c.txt': 'x', 'd.png': 'x', 'e.pdf': 'x', 'f.bin': 'a\0b', 'g.dat': '\0' }, 'notes'],
    'just half': [{ 'a.md': '#', 'b.js': '1' }, 'code'],
    'dot files do not count': [{ 'a.md': '#', '.editorconfig': 'x', '.github/x.yml': 'x', '.prettierrc': '{}' }, 'notes'],
    'ignored files do not count': [{ 'a.md': '#', '.gitignore': 'out/\n', 'out/x.js': '1', 'out/y.js': '1', 'out/z.tex': PAPER }, 'notes'],
    'code with a README': [{ 'README.md': '#', 'src/a.js': '1', 'src/b.js': '1' }, 'code'],
    'nothing at all': [{}, 'code'],
    'nothing but a .latexmkrc': [{ '.latexmkrc': '' }, 'paper'],
  };
  for (const [name, [files, type]] of Object.entries(cases)) {
    const dir = await repo(name.replace(/\W+/g, '-'), { files });
    assert.equal(saved(dir), null, 'a repository from before has none');
    assert.equal(await typeNow(dir), type, name);
    assert.equal(saved(dir), null, 'looking saves nothing');
    assert.deepEqual(await converse(dir), name === 'nothing at all' ? null : { chosen: type }, name);
  }
});

test('New Git Repository: the type fills in the two files; an edit and the folder’s own files stay', { skip, timeout: 120000 }, async () => {
  const page = await wb.browser.newPage(`${wb.base}/`, {});
  wb.pages.push(page);
  const state = () => page.eval(`({ gi: document.querySelector('.gitignore-editor').value, rc: document.querySelector('.latexmkrc-editor')?.value ?? null, on: document.querySelector('.repo-types [aria-checked=true]').dataset.repoType })`);
  const choose = async (type) => { await page.click(`.new-repo [data-repo-type=${type}]`); await page.waitFor(`document.querySelector('.repo-types .on').dataset.repoType === '${type}'`); return state(); };
  const edit = (sel, text) => page.eval(`(() => { const e = document.querySelector('${sel}'); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const openForm = async (dir) => {
    fs.mkdirSync(dir, { recursive: true });
    await page.goto(`${wb.base}/`);
    await page.waitFor(`!!document.querySelector('.home-browser [data-path="${dir}"]')`);
    await page.eval(`document.querySelector('.home-browser [data-path="${dir}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await page.waitFor(`document.querySelector('.home-browser').dataset.browserPath === '${dir}'`);
    await page.eval(`[...document.querySelectorAll('.hb-toolbar button')].find((b) => /New Git Repository/.test(b.textContent)).click()`);
    await page.waitFor(`!!document.querySelector('.new-repo .repo-types')`);
  };
  const create = async (dir) => { await page.click('.new-repo > .btn.primary'); await page.waitFor(`!document.querySelector('.new-repo')`); return Object.fromEntries(['.gitignore', '.latexmkrc'].map((f) => [f, fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null])); };

  // Each type, as filled in.
  for (const type of ['paper', 'notes', 'code']) {
    const dir = path.join(wb.tmp, `form-${type}`);
    await openForm(dir);
    assert.deepEqual(await state(), { gi: GITIGNORE_TEMPLATE, rc: LATEXMKRC_TEMPLATE, on: 'paper' }, 'a paper to begin with');
    const gi = type === 'paper' ? GITIGNORE_TEMPLATE : newRepoFiles(type).gitignore;
    assert.deepEqual(await choose(type), { gi, rc: type === 'paper' ? LATEXMKRC_TEMPLATE : null, on: type });
    await shot(page, `new-repo-${type}`);
    assert.deepEqual(await create(dir), { '.gitignore': gi, '.latexmkrc': type === 'paper' ? LATEXMKRC_TEMPLATE : null });
    assert.deepEqual(saved(dir), { chosen: type });
  }
  // What was edited stays when the type changes, and with a name for a new folder; so does the checkbox.
  const dir = path.join(wb.tmp, 'form-edit');
  await openForm(dir);
  await edit('.gitignore-editor', 'my own\n');
  await page.click('.create-latexmkrc');
  assert.deepEqual(await choose('notes'), { gi: 'my own\n', rc: null, on: 'notes' });
  assert.deepEqual(await choose('paper'), { gi: 'my own\n', rc: null, on: 'paper' });
  await page.click('.create-latexmkrc');
  await edit('.latexmkrc-editor', '$pdf_mode = 5;\n');
  await edit('.new-repo input', 'inside');
  assert.deepEqual(await choose('code'), { gi: 'my own\n', rc: '$pdf_mode = 5;\n', on: 'code' });
  assert.deepEqual(await create(path.join(dir, 'inside')), { '.gitignore': 'my own\n', '.latexmkrc': '$pdf_mode = 5;\n' });
  // A folder's own files stay, whatever the type.
  for (const type of ['paper', 'notes']) {
    const has = path.join(wb.tmp, `form-has-${type}`);
    put(has, { '.gitignore': 'theirs\n', '.latexmkrc': '# theirs\n' });
    await openForm(has);
    await page.waitFor(`document.querySelector('.gitignore-editor').value === 'theirs\\n'`);
    assert.deepEqual(await choose(type), { gi: 'theirs\n', rc: type === 'paper' ? '# theirs\n' : null, on: type });
    assert.deepEqual(await create(has), { '.gitignore': 'theirs\n', '.latexmkrc': '# theirs\n' });
  }
  // With an agent: the request has what is filled in, and no .latexmkrc for notes.
  await openForm(path.join(wb.tmp, 'form-agent'));
  await choose('notes');
  await page.click('.new-repo [data-agent=claude]');
  await page.waitFor(`/Initialize a Git repository/.test(document.querySelector('.agent-panel[data-agent=claude] textarea.general-input')?.value)`);
  const asked = await page.eval(`document.querySelector('.agent-panel[data-agent=claude] textarea.general-input').value`);
  assert.ok(asked.includes('.DS_Store\n.webaitex-local/\n```') && !/latexmkrc|\*\.aux/.test(asked), asked);
  assert.deepEqual(page.errors, []);
});

test('Settings → This Project: the three types, no Automatic; the user’s choice stays through a new conversation and a restart', { skip, timeout: 120000 }, async () => {
  put(wb.repo, { 'b.md': '# B\n' });
  const page = await wb.open('a.md');
  const SEL = `document.querySelector('[data-setting=projectType]')`;
  await page.click('.act.settings');
  await page.waitFor(`!!document.querySelector('.settings-cat[data-page=project]')`);
  await page.click('.settings-cat[data-page=project]');
  await page.waitFor(`${SEL}?.value === 'notes'`);
  assert.deepEqual(await page.eval(`[...${SEL}.options].map((o) => o.textContent)`), ['LaTeX paper', 'Markdown notes', 'Code or other']);
  await shot(page, 'this-project');
  await page.eval(`(() => { const e = ${SEL}; e.value = 'code'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await wb.until(() => saved(wb.repo)?.chosen === 'code', 5000, 'the choice to be saved');
  put(wb.repo, { 'main.tex': PAPER });
  assert.deepEqual(await converse(wb.repo), { chosen: 'code' });
  await wb.restart();
  assert.equal(await typeNow(wb.repo), 'code');
  assert.deepEqual(await converse(wb.repo, 'codex'), { chosen: 'code' });
  await page.waitFor(`${SEL}?.value === 'code'`);
  for (const type of ['book', null]) await assert.rejects(wb.put('/api/repo/type', { repo: wb.repo, type }), /400/);
  // No longer under UI → Set for repository.
  await page.click('[data-own-settings] [data-action=set-ui-for-repository]');
  await page.waitFor(`document.querySelector('.settings-panel')?.dataset.page === 'ui'`);
  assert.equal(await page.eval(`!!${SEL}`), false);
  assert.deepEqual(page.errors, []);
});
