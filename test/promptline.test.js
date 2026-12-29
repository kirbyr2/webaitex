// What an own message is called in the chat's navigation rail (update41).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptLines, cutLine } from '../shared/promptline.js';

const LINK = '[update39.zh.md:109](<docs/update39.zh.md:109>)';
const REPLY = '[Claude’s reply in “Trim”](<claude/0b3a6a4e-93a5-4c5e-9d3b-0f3b1d9d2a10/msg_1#text=4-20>)';

test('a message that starts with a Note: what was written in it, else the short name of its place', () => {
  assert.equal(promptLines(`${LINK}\n> quoted\n>\n> more\n\nShorten this, please.\n\nAnd check it.`), 'Shorten this, please.\nAnd check it.');
  assert.equal(promptLines(`${LINK}\n> quoted`), 'update39.zh.md');
  assert.equal(promptLines(LINK), 'update39.zh.md');
  assert.equal(promptLines(`${LINK} · [paper.pdf#page=3](<out/paper.pdf#page=3>)\n> x`), 'update39.zh.md');
  assert.equal(promptLines('[a-very-long-file-name-of-a-chapter-about-things.tex:3-9](<a-very-long-file-name-of-a-chapter-about-things.tex:3-9>)\n> x'), 'a-very-long…bout-things.tex');
  assert.match(promptLines(`${REPLY}\n> its words`), /^Claude’s reply in “Trim”$/);
  assert.equal(promptLines(`${REPLY}\n> its words\n\nWhy?`), 'Why?');
  assert.equal(promptLines(`${LINK}\n> q\n\nSee image 1. Look here.`), 'Look here.', 'the reference to its image is not what was written');
  // Several Notes, or one and the general prompt: one line each.
  assert.equal(promptLines(`${LINK}\n> q\n\n---\n\nMake both shorter.`), 'update39.zh.md\nMake both shorter.');
});

test('links show their short names, formulas stay whole, other text as it is', () => {
  assert.equal(promptLines(`Compare ${LINK} with [the intro](main.tex) and https://a.b/c`), 'Compare update39.zh.md with the intro and https://a.b/c');
  assert.equal(promptLines('\n\n  one\n\n two \nthree'), 'one\ntwo');
  assert.equal(promptLines('See $$\n\\int_0^1 f\n$$ now\nand \\[x\\]'), 'See $\\int_0^1 f$ now\nand $x$');
  assert.equal(cutLine(`${'a'.repeat(150)} $x + y + z + w$ end`, 160), `${'a'.repeat(150)}…`);
  assert.equal(cutLine('short $x$', 160), 'short $x$');
  assert.equal(promptLines(''), '');
  assert.equal(promptLines(null), '');
});
