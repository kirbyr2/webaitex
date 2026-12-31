// The type of a repository (update44 §6): what New Git Repository fills in for
// each, how it is found again with every new conversation, and Settings →
// Project type. Fake CLIs only.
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
const ignored = (dir, f) => { try { execFileSync('git', ['check-ignore', '-q', f], { cwd: dir }); return true; } catch { return false; } };

test('what each type starts with; only papers follow the templates in Settings', () => {
  const t = { gitignore: 'mine\n' };
  assert.deepEqual(newRepoFiles('paper', t), { gitignore: 'mine\n', latexmkrc: true });
  assert.deepEqual(newRepoFiles('notes', t), { gitignore: '.DS_Store\n.webaitex-local/\n', latexmkrc: false });
  assert.deepEqual(newRepoFiles('code', t), { gitignore: '.DS_Store\n.webaitex-local/\nnode_modules/\n__pycache__/\n.env\n', latexmkrc: false });
});

test('the type is kept while the repository is empty, then found again with every new conversation; other repositories are not affected', { skip, timeout: 120000 }, async () => {
  const dirs = {};
  for (const type of ['paper', 'notes', 'code']) {
    dirs[type] = await repo(`new-${type}`, { type });
    assert.deepEqual(saved(dirs[type]), { found: type, chosen: null });
    assert.deepEqual(await converse(dirs[type], type === 'code' ? 'codex' : 'claude'), { found: type, chosen: null }, `${type}: nothing in it yet`);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: dirs[type], encoding: 'utf8' }), '?? .gitignore\n', 'the type is not in Git');
    put(dirs[type], { 'figure.pdf': '%PDF-1.5' });
    assert.equal(ignored(dirs[type], 'figure.pdf'), type === 'paper', `${type}: a PDF`);
    fs.rmSync(path.join(dirs[type], 'figure.pdf'));
  }
  put(dirs.notes, { 'one.md': '# One\n' });
  assert.equal((await converse(dirs.notes)).found, 'notes');
  put(dirs.notes, { 'paper/main.tex': PAPER });
  assert.equal((await converse(dirs.notes, 'codex')).found, 'paper');
  assert.deepEqual([saved(dirs.paper).found, saved(dirs.code).found], ['paper', 'code']);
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
    assert.equal((await wb.get('/api/repo/type', { repo: dir })).found, type, name);
    assert.equal(saved(dir), null, 'looking saves nothing');
    assert.deepEqual(await converse(dir), { found: type, chosen: null }, name);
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
    assert.deepEqual(saved(dir), { found: type, chosen: null });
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

test('Settings → Project type: the user’s choice stays through a new conversation and a restart; Automatic works it out again at once', { skip, timeout: 120000 }, async () => {
  put(wb.repo, { 'main.tex': PAPER });
  const page = await wb.open('a.md');
  const SEL = `document.querySelector('[data-setting=projectType]')`;
  await page.click('.act.settings');
  await page.waitFor(`!!document.querySelector('.settings-cat[data-page=ui]')`);
  await page.click('.settings-cat[data-page=ui]');
  await page.waitFor(`!!document.querySelector('[data-action=set-for-repository]')`);
  assert.equal(await page.eval(`!!${SEL}`), false, 'no global value');
  await page.click('[data-action=set-for-repository]');
  await page.waitFor(`${SEL}?.selectedOptions[0].textContent === 'Automatic (now: LaTeX paper)'`);
  assert.deepEqual(await page.eval(`[...${SEL}.options].map((o) => o.textContent)`), ['Automatic (now: LaTeX paper)', 'LaTeX paper', 'Markdown notes', 'Code or other']);
  await shot(page, 'project-type');
  const pick = (v) => page.eval(`(() => { const e = ${SEL}; e.value = '${v}'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await pick('code');
  await wb.until(() => saved(wb.repo)?.chosen === 'code', 5000, 'the choice to be saved');
  assert.equal((await converse(wb.repo)).chosen, 'code');
  await wb.restart();
  assert.equal((await wb.get('/api/repo/type', { repo: wb.repo })).type, 'code');
  assert.deepEqual(await converse(wb.repo, 'codex'), { found: 'paper', chosen: 'code' });
  fs.rmSync(path.join(wb.repo, 'main.tex'));
  await page.waitFor(`${SEL}?.value === 'code'`);
  await pick('');
  await wb.until(() => { const s = saved(wb.repo); return s.chosen === null && s.found === 'notes'; }, 5000, 'Automatic');
  await page.waitFor(`${SEL}.selectedOptions[0].textContent === 'Automatic (now: Markdown notes)'`);
  await assert.rejects(wb.put('/api/repo/type', { repo: wb.repo, type: 'book' }), /400/);
});
