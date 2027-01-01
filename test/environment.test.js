// The environment instructions (update44 §7, update46): each type of repository gets its
// own text, a folder without Git the one for code or other; one copy, through
// each CLI's own way, never in titles or messages. And the places a reply names
// lead there: \eqref to the equation, also after the paper was renumbered.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './fixtures/pageaddress.mjs';
import { startWorkbench, skip, paperSkip } from './fixtures/workbench.mjs';
import { ENVIRONMENT } from '../shared/environment.js';
import { EXPLAIN_DIR } from '../shared/explain.js';
import { withoutEnvironment, markedEnvironment } from '../server/agents/instructions.js';
import { Transcript } from '../server/agents/antigravity.js';

const SHOTS = process.env.SHOTS || '';
const shot = async (page, name) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}.png`), await page.screenshot()); };
const OLD = 'WebAiTeX compiles the paper by itself after your changes; to check that it compiles, run latexmk with -outdir in your temporary directory ($TMPDIR), never in the paper\'s output directory.';
const PAPER = '\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n';
const LOGS = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-environment-'));
let wb;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' }, env: { FAKE_AGY_LOG: path.join(LOGS, 'agy.log') }, config: (tmp) => ({ fileBrowserRoot: tmp }) }); });
after(async () => { if (wb) await wb.close(); fs.rmSync(LOGS, { recursive: true, force: true }); });

test('the three texts; the rest of the instructions of old is gone', () => {
  const file = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const [type, text] of Object.entries(ENVIRONMENT)) {
    const [first, ...points] = text.split('\n');
    assert.match(first, /^The user reads this project in WebAiTeX, next to your replies\. Replies /);
    assert.ok(points.every((l) => l.startsWith('- ')));
    assert.match(points[0], /^- Give places in files as links with the path from the project root, not as bare line numbers: \[.+\]\(<.+:\d+-\d+>\)/);
    // A page of its own where that explains better (the same place as shared/explain.js runs pages from).
    assert.ok(points.some((l) => l.includes(`write a self-contained page to ${EXPLAIN_DIR}/<name>.html and link it. Its scripts run without network, and KaTeX is already loaded as \`katex\`.`)));
    assert.equal(points.some((l) => l.startsWith('- To mark words in ')), type !== 'code');
    assert.ok(points.includes('- When editing, don\'t reflow text you don\'t change.'));
    assert.equal(/latexmk/.test(text), type === 'paper');
    assert.ok(file.includes(text), `the README has the text for ${type}`);
  }
});

test('hidden wherever a message is shown: by the mark, and the sentence of old; in pieces too', () => {
  const marked = markedEnvironment('/nowhere');
  assert.ok(marked.includes(ENVIRONMENT.code));
  assert.equal(withoutEnvironment(`${marked}Hello`), 'Hello');
  assert.equal(withoutEnvironment(`${marked.replace(ENVIRONMENT.code, 'Some other text of a later version')}\n\nHello`), 'Hello');
  assert.equal(withoutEnvironment(`${OLD}\n\nHello`), 'Hello');
  assert.equal(withoutEnvironment(`${marked.slice(0, 60)}…`), '', 'a title cut off inside it');
  assert.equal(withoutEnvironment(`${OLD.slice(0, 60)}…`), '');
  for (const text of ['Hello', '', 'WebAiTeX compiles', 'Why does <webaitex-environment> show?']) assert.equal(withoutEnvironment(text), text);
  const t = new Transcript();
  const sent = `${marked}First question`;
  for (let i = 0; i < sent.length; i += 37) t.add({ sessionUpdate: 'user_message_chunk', messageId: 'm1', content: { type: 'text', text: sent.slice(i, i + 37) } });
  t.add({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Yes' } });
  t.add({ sessionUpdate: 'user_message_chunk', messageId: 'm2', content: { type: 'text', text: `${OLD}\nAn older one` } });
  assert.deepEqual(t.messages.filter((m) => m.role === 'user').map((m) => [m.text, m.parts.length]), [['First question', 1], ['An older one', 1]]);
});

// What reached each fake CLI.
const lines = (f) => { try { return fs.readFileSync(path.join(f === 'agy.log' ? LOGS : wb.tmp, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const told = {
  /** Claude Code: per process, the text appended to its system prompt. */
  claude: () => lines('claude.log').filter((l) => l.argv && l.argv.includes('--append-system-prompt')).map((l) => { assert.equal(l.argv.filter((a) => a === '--append-system-prompt').length, 1); return l.argv[l.argv.indexOf('--append-system-prompt') + 1]; }),
  /** Codex: per turn, the developer instructions its thread was loaded with. */
  codex: () => lines('codex.log').map((l) => l.instructions),
  /** Antigravity: per prompt, the marked block in front, or null. */
  antigravity: () => lines('agy.log').filter((l) => l.in && l.in.includes('"session/prompt"')).map((l) => JSON.parse(l.in).params.prompt).map((p) => { const own = p.filter((b) => /webaitex-environment/.test(b.text || '')); assert.ok(own.length <= 1); if (!own.length) return null; assert.equal(p[0], own[0]); return /^<webaitex-environment>\n([\s\S]*)\n<\/webaitex-environment>$/.exec(own[0].text)[1]; }),
};
const inputs = { codex: () => lines('codex.log').map((l) => l.text) };
const AGENTS = ['claude', 'codex', 'antigravity'];
const uuid = () => crypto.randomUUID();
/** Send a message as a saved draft (no page); a folder: directoryOnly. Waits until the turn has ended. */
async function send(dir, agent, text, { sessionId = null, directoryOnly = false, pendingKey = undefined } = {}) {
  const [d, p] = [uuid(), uuid()];
  await wb.post(directoryOnly ? '/api/fs/agent-workspace' : '/api/repo/open', directoryOnly ? { path: dir } : { repo: dir });
  await wb.put('/api/repo/workspace', { repo: dir, directoryOnly, workspace: { draftStore: { v: 2, order: [d], active: d, drafts: { [d]: { members: [{ uuid: p, type: 'prompt' }] } }, elements: { [p]: { type: 'prompt', text } } } } });
  const r = await wb.post('/api/agents/send', { agent, repo: dir, directoryOnly, draftId: d, sessionId, pendingKey, settings: {}, clientTaskId: uuid() });
  await wb.until(async () => !(await wb.get('/api/agents/running', { repo: dir })).running.length, 15000, `${agent} to finish`);
  return r.sessionId || (await wb.get('/api/agents/sessions', { agent, repo: dir, directoryOnly })).sessions[0].id;
}
const mk = (name, files) => { const dir = path.join(wb.tmp, name); for (const [f, x] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), x); } fs.mkdirSync(dir, { recursive: true }); return dir; };

test('each agent gets the text for the type, once, however many messages; after a resume by the type of then; branches too', { skip, timeout: 150000 }, async () => {
  const repos = { paper: { 'main.tex': PAPER }, notes: { 'a.md': '# A\n' }, code: { 'a.js': '1\n' } };
  for (const [type, files] of Object.entries(repos)) {
    const dir = mk(`env-${type}`, files);
    await wb.post('/api/fs/git-init', { path: dir });
    for (const agent of AGENTS) {
      await send(dir, agent, `Hello from ${type}`);
      assert.equal(told[agent]().at(-1), ENVIRONMENT[type], `${agent}, ${type}`);
    }
  }
  const folder = mk('env-folder', { 'main.tex': PAPER });
  for (const agent of AGENTS) { await send(folder, agent, 'Hello from a folder', { directoryOnly: true }); assert.equal(told[agent]().at(-1), ENVIRONMENT.code, `${agent}, a folder without Git`); }

  // In the same conversation: nothing more is sent; a paper added to the notes changes nothing, another type chosen in Settings only counts for a new one.
  const dir = path.join(wb.tmp, 'env-notes');
  const ids = {};
  for (const agent of AGENTS) {
    const n = told[agent]().length;
    ids[agent] = await send(dir, agent, 'First');
    await send(dir, agent, 'Second', { sessionId: ids[agent] });
    assert.deepEqual(told[agent]().slice(n), { claude: [ENVIRONMENT.notes], codex: [ENVIRONMENT.notes, ENVIRONMENT.notes], antigravity: [ENVIRONMENT.notes, null] }[agent], agent);
  }
  fs.writeFileSync(path.join(dir, 'main.tex'), PAPER);
  await send(dir, 'codex', 'Third', { sessionId: ids.codex });
  assert.equal(told.codex().at(-1), ENVIRONMENT.notes);
  await send(dir, 'claude', 'A new one');
  assert.equal(told.claude().at(-1), ENVIRONMENT.notes, 'the type stays');
  await wb.put('/api/repo/type', { repo: dir, type: 'paper' });
  const n = told.claude().length;
  await send(dir, 'claude', 'Third', { sessionId: ids.claude });
  assert.ok(told.claude().slice(n).every((x) => x === ENVIRONMENT.paper), 'nothing more in a running conversation');
  await send(dir, 'claude', 'Another new one');
  assert.equal(told.claude().at(-1), ENVIRONMENT.paper, 'from the next new conversation on');
  // After a restart, a conversation of before is loaded again: with the text for the type of now (Antigravity: none).
  await wb.restart();
  for (const agent of AGENTS) {
    const n = told[agent]().length;
    await send(dir, agent, 'After a restart', { sessionId: ids[agent] });
    assert.deepEqual(told[agent]().slice(n), [agent === 'antigravity' ? null : ENVIRONMENT.paper], agent);
  }
  // Branches.
  const forked = await wb.post('/api/agents/branch', { agent: 'codex', repo: dir, sessionId: ids.codex, last: true });
  await send(dir, 'codex', 'In the branch', { sessionId: forked.sessionId });
  assert.equal(told.codex().at(-1), ENVIRONMENT.paper);
  const { pendingKey } = await wb.post('/api/agents/branch', { agent: 'claude', repo: dir, sessionId: ids.claude, at: { uuid: uuid() } });
  await send(dir, 'claude', 'In the branch', { pendingKey });
  const branch = lines('claude.log').filter((l) => l.argv).at(-1).argv;
  assert.ok(branch.includes('--fork-session'));
  assert.equal(told.claude().at(-1), ENVIRONMENT.paper);
  assert.equal(inputs.codex().filter((x) => /reads this project in WebAiTeX/.test(x)).length, 0, 'never in the message');
  // Titles and messages are the user's own (Claude Code keeps no system prompt in its history).
  for (const agent of ['codex', 'antigravity']) {
    const { sessions } = await wb.get('/api/agents/sessions', { agent, repo: dir });
    assert.ok(sessions.length && sessions.every((s) => !/webaitex-environment|reads this project/.test(s.title)), JSON.stringify(sessions));
    assert.ok(sessions.some((s) => s.title.startsWith('First')), `${agent}: ${sessions.map((s) => s.title)}`);
    const h = await wb.get('/api/agents/session', { agent, id: ids[agent] });
    assert.deepEqual(h.messages.filter((m) => m.role === 'user').map((m) => m.text).slice(0, 2), ['First', 'Second'], agent);
  }
});

test('the new conversation page shows the text this project gets and its type; a click leads to the setting, and the next message has the new text', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const P = '.agent-panel[data-agent=claude]';
  const text = () => page.eval(`document.querySelector('${P} [data-environment-text]')?.textContent`);
  await wb.claude(page);
  await page.waitFor(`document.querySelector('${P} [data-environment]')?.dataset.environment === 'notes'`);
  assert.equal(await text(), undefined, 'folded at first');
  await page.click(`${P} [data-action=show-environment]`);
  assert.equal(await text(), ENVIRONMENT.notes);
  assert.equal(await page.eval(`document.querySelector('${P} [data-action=open-project-type]').textContent`), 'Project type: Markdown notes');
  await shot(page, 'environment');
  // Another type, chosen on another device: the page follows. A click leads to This Project.
  await wb.put('/api/repo/type', { repo: wb.repo, type: 'paper' });
  await page.waitFor(`document.querySelector('${P} [data-environment]').dataset.environment === 'paper'`, 10000);
  assert.equal(await text(), ENVIRONMENT.paper);
  await page.click(`${P} [data-action=open-project-type]`);
  await page.waitFor(`document.activeElement?.dataset?.setting === 'projectType'`);
  await page.eval(`(() => { const e = document.activeElement; e.value = 'code'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.click('[data-activity=claude]');
  await page.waitFor(`document.querySelector('${P} [data-environment]')?.dataset.environment === 'code'`);
  if (await text() === undefined) await page.click(`${P} [data-action=show-environment]`);
  assert.equal(await text(), ENVIRONMENT.code);
  await wb.ask(page, 'The first message');
  await wb.idle(page);
  assert.equal(told.claude().at(-1), ENVIRONMENT.code);
  await wb.put('/api/repo/type', { repo: wb.repo, type: 'notes' });
  // A folder without Git: the text, and no type to set.
  const other = await wb.browser.newPage(`${wb.base}/`, {});
  wb.pages.push(other);
  const folder = mk('plain', { 'x.md': '# X\n' });
  await other.waitFor(`!!document.querySelector('.home-browser [data-path="${folder}"]')`);
  await other.eval(`document.querySelector('.home-browser [data-path="${folder}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await other.waitFor(`document.querySelector('.home-browser').dataset.browserPath === '${folder}'`);
  await other.click('[data-activity=claude]');
  await other.waitFor(`document.querySelector('${P} [data-environment]')?.dataset.environment === 'code'`);
  assert.equal(await other.eval(`!!document.querySelector('${P} [data-action=open-project-type]')`), false);
  assert.deepEqual([...page.errors, ...other.errors], []);
});

test('the places a reply names: \\eqref goes to the equation, also after the paper was renumbered; links open the lines and the page', { skip: paperSkip, timeout: 150000 }, async () => {
  const doc = (before) => `\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nOpening words.\n${before}\\newpage\nThe Poisson words\n\\begin{equation}\\label{eq:poisson}\n-\\Delta u = f\n\\end{equation}\nhold.\n\\newpage\nClosing words.\n\\end{document}\n`;
  wb.write('p/demo.tex', doc(''));
  await wb.build('p/demo.tex');
  const page = await wb.open('p/demo.tex');
  const inPdf = (words) => `(() => { const s = document.querySelector('.pdf-scroll'); if (!s) return false; const b = s.getBoundingClientRect(); return [...document.querySelectorAll('.pdf-page .textLayer span')].some((x) => { if (!x.textContent.includes('${words}')) return false; const r = x.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }); })()`;
  const away = async () => { await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`); await page.waitFor(inPdf('Opening words'), 20000); };
  await page.waitFor(`document.querySelectorAll('.pdf-page').length === 3`, 20000);
  await away();
  wb.script({ blocks: [{ type: 'text', text: 'By \\eqref{eq:poisson} it holds: [the equation](<p/demo.tex:7-10>), [the last page](<p/demo.pdf#page=3>).' }] });
  await wb.ask(page, 'Where is it?');
  const IN = '.agent-panel[data-agent=claude] .msg.assistant';
  const REF = `${IN} a.tex-ref[data-ref-key="eq:poisson"]`;
  await page.waitFor(`document.querySelector('${REF}')?.textContent === '(1)'`, 15000);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${IN} a.file-ref')].map((a) => a.textContent)`), ['the equation', 'the last page'], 'the short description, not a line number');
  const places = async () => {
    for (const [a, words] of [[REF, 'The Poisson words'], [`${IN} a.file-ref[data-file-ref^="p/demo.tex"]`, 'The Poisson words'], [`${IN} a.file-ref[data-file-ref^="p/demo.pdf"]`, 'Closing words']]) {
      await away();
      await page.click(a);
      await page.waitFor(inPdf(words), 8000);
    }
  };
  await places();
  await shot(page, 'eqref');
  // One more equation in front of it: (2) after the build, and still there.
  wb.write('p/demo.tex', doc('\\begin{equation}a=b\\end{equation} '));
  await wb.build('p/demo.tex');
  await page.waitFor(`document.querySelector('${REF}')?.textContent === '(2)'`, 20000);
  await places();
  await shot(page, 'eqref-renumbered');
  assert.deepEqual(page.errors, []);
});
