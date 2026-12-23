// Send to Claude / Send to Codex from the file tree: the link format, where
// the links are inserted, and that the links in a sent message open files.
// Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const { agentLink, agentLinks, insertAt, appendText, insertionTarget } = await import('../web/agentlinks.js');
const { renderMarkdown } = await import('../web/markdown.js');
const { parseFileRef, repoRelative } = await import('../web/filerefs.js');

const ctx = { repo: '/home/u/paper', cwd: '/home/u/paper' };

test('links: files, folders, several items, spaces and parentheses, outside the working directory', () => {
  assert.equal(agentLink({ path: 'main.tex' }, ctx), '[main.tex](main.tex)');
  assert.equal(agentLink({ path: 'sections/intro.tex' }, ctx), '[intro.tex](sections/intro.tex)');
  assert.equal(agentLink({ path: 'figures', isDir: true }, ctx), '[figures/](figures/)');
  assert.equal(agentLink({ path: 'papers/my file.tex' }, ctx), '[my file.tex](<papers/my file.tex>)');
  assert.equal(agentLink({ path: 'data/run (2).csv' }, ctx), '[run (2).csv](<data/run (2).csv>)');
  assert.equal(agentLink({ path: 'old notes', isDir: true }, ctx), '[old notes/](<old notes/>)');
  // A conversation working in a subfolder: relative there, absolute outside it.
  const sub = { repo: '/home/u/paper', cwd: '/home/u/paper/sections' };
  assert.equal(agentLink({ path: 'sections/intro.tex' }, sub), '[intro.tex](intro.tex)');
  assert.equal(agentLink({ path: 'main.tex' }, sub), '[main.tex](/home/u/paper/main.tex)');
  assert.equal(agentLinks([{ path: 'a.tex' }, { path: 'figs', isDir: true }, { path: 'b c.md' }], ctx), '[a.tex](a.tex) [figs/](figs/) [b c.md](<b c.md>)');
});

test('insertion: at the cursor (replacing a selection), else appended after a space', () => {
  assert.deepEqual(insertAt('Compare  please', 8, 8, '[a](a)'), { value: 'Compare [a](a) please', caret: 14 });
  assert.deepEqual(insertAt('Compare X please', 8, 9, '[a](a)'), { value: 'Compare [a](a) please', caret: 14 });
  assert.deepEqual(insertAt('Look at', 7, 7, '[a](a)'), { value: 'Look at [a](a)', caret: 14 });
  assert.deepEqual(insertAt('', 0, 0, '[a](a)'), { value: '[a](a)', caret: 6 });
  assert.deepEqual(appendText('Check this  ', '[a](a)'), { value: 'Check this [a](a)', caret: 17 });
  assert.deepEqual(appendText('', '[a](a)'), { value: '[a](a)', caret: 6 });
});

test('the remembered field: Prompt or a Note card of this agent and draft; the other agent’s is ignored', () => {
  const r = { agent: 'claude', draftId: 'd1', kind: 'prompt', start: 3, end: 5 };
  assert.deepEqual(insertionTarget(r, { agent: 'claude', draftId: 'd1' }), { kind: 'prompt', start: 3, end: 5 });
  assert.deepEqual(insertionTarget(r, { agent: 'codex', draftId: 'd1' }), { kind: 'append' });
  assert.deepEqual(insertionTarget(r, { agent: 'claude', draftId: 'd2' }), { kind: 'append' });
  assert.deepEqual(insertionTarget(null, { agent: 'claude', draftId: 'd1' }), { kind: 'append' });
  const n = { agent: 'codex', draftId: 'd1', kind: 'note', noteId: 'n1', start: 0, end: 0 };
  assert.deepEqual(insertionTarget(n, { agent: 'codex', draftId: 'd1' }), { kind: 'note', noteId: 'n1', start: 0, end: 0 });
  assert.deepEqual(insertionTarget(n, { agent: 'codex', draftId: 'd1', noteExists: () => false }), { kind: 'append' });
});

test('the menu, the panel switch and the focus; nothing is sent', () => {
  const files = read('web/components/FilesPanel.jsx');
  // The sidebar's order and logos, without a hidden agent (the page itself: test/e2e.test.js).
  assert.match(files, /return visibleAgents\(activityLayout\(getState\(\)\)\)/, 'only visible agents, in the current repository’s sidebar order');
  assert.match(files, /icon: icon\[a\]/, 'each with its logo');
  assert.match(files, /picked\.length > 1 && picked\.some/, 'several picked items together');
  const send = read('web/sendtoagent.js');
  assert.match(send, /setState\(\{ activity: agent, lastAgent: agent \}\)/);
  assert.match(send, /el\.focus\(\);\s*try \{ el\.setSelectionRange\(caret, caret\)/);
  assert.doesNotMatch(send, /sendDraft|sendMessage|api\.post/);
  assert.match(read('web/components/AgentPanel.jsx'), /class=\{`agent-panel[^>]*data-agent=\{agent\}/);
});

test('links in a sent message open files and folders, also in the angle-bracket form', () => {
  const html = renderMarkdown('See [main.tex](main.tex), [figures/](figures/) and [my file.tex](<papers/my file.tex>) or [run (2).csv](<data/run (2).csv>).', { roots: ['/home/u/paper'] });
  const refs = [...html.matchAll(/data-file-ref="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(refs, [['main.tex', 'main.tex'], ['figures/', 'figures/'], ['papers/my file.tex', 'my file.tex'], ['data/run (2).csv', 'run (2).csv']]);
  assert.equal(parseFileRef('papers/my file.tex').path, 'papers/my file.tex');
  assert.equal(repoRelative(parseFileRef('figures/').path, '/home/u/paper'), 'figures');
  assert.equal(repoRelative('/home/u/paper/main.tex', '/home/u/paper', '/home/u/paper/sections'), 'main.tex');
  assert.match(read('web/filerefs.js'), /A folder \(\[figures\/\]\(figures\/\)\): shown in the Files tree/);
});
