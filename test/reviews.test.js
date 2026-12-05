// The count of changes to review on the changes button (TeX and Markdown tabs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pendingCount, latestRound } from '../web/reviews.js';

const round = (status, items, finishedAt = 1) => ({ status, finishedAt, items: items.map((s, i) => ({ id: `i${i}`, status: s })) });

test('a ready round counts its pending items; nothing without pending changes', () => {
  assert.equal(pendingCount(round('ready', ['pending', 'accepted', 'pending'])), 2);
  assert.equal(pendingCount(round('ready', ['accepted', 'rejected'])), 0);
  assert.equal(pendingCount(round('awaiting-build', ['pending'])), 0);
  assert.equal(pendingCount(null), 0);
});

test('a Markdown tab uses the repository round that finished last', () => {
  const a = round('ready', ['pending'], 10);
  const b = round('ready', ['pending', 'pending', 'pending'], 20);
  assert.equal(latestRound({ 'a.tex': a, 'b.tex': b }), b);
  assert.equal(pendingCount(latestRound({ 'a.tex': a, 'b.tex': b })), 3);
  assert.equal(latestRound({}), null);
  assert.equal(latestRound(undefined), null);
});

test('the TeX and the Markdown toolbar both receive the round', () => {
  const md = fs.readFileSync(new URL('../web/components/MarkdownTab.jsx', import.meta.url), 'utf8');
  assert.match(md, /<Toolbar tab=\{tab\} kind="markdown"[^>]*round=\{round\}/);
  const doc = fs.readFileSync(new URL('../web/components/DocumentArea.jsx', import.meta.url), 'utf8');
  assert.match(doc, /<Toolbar tab=\{tab\} kind="paper"[^>]*round=\{round\}/);
  const bar = fs.readFileSync(new URL('../web/components/DocToolbar.jsx', import.meta.url), 'utf8');
  assert.match(bar, /const pending = pendingCount\(round\)/);
});
