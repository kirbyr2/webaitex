// For the tests of the places a reply marks in the documents (update46, item
// 7): replies with links that quote words, and what the page shows of them.
import fs from 'node:fs';
import { q } from './workbench.mjs';

/** A link of a reply: [label](<file:line> "words"). */
export const link = (label, file, line, words) => `[${label}](<${file}${line ? `:${line}` : ''}> "${words}")`;
/** The line (from 1) on which a text stands in a list of lines. */
export const lineOf = (lines, text) => lines.findIndex((x) => x.includes(text)) + 1;
export const fill = (name, n) => Array.from({ length: n }, (_, i) => `${name} filler sentence number ${i + 1} stands on a line of its own here.\\par`);
export const reply = (text, more = {}) => ({ blocks: [{ type: 'text', text }], ...more });

export const P = '.agent-panel[data-agent=claude]';
export const B = (k) => `[data-mark-bubble="${k}"]`;
export const MARK = '[data-action=mark-in-document]';
export const HIDE = '[data-action=hide-marks]';
export const POPUP = '.mark-popup';
export const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

/** The marks in the document shown: { the link's number: how many lines are underlined }. */
export const marked = (page) => page.eval(`(() => { const n = {}; for (const e of document.querySelectorAll('.doc-mark')) n[e.dataset.docMark] = (n[e.dataset.docMark] || 0) + 1; return n; })()`);
/** The links that have a bubble, sorted. */
export const bubbles = (page) => page.eval(`[...document.querySelectorAll('[data-mark-bubble]')].map((e) => Number(e.dataset.markBubble)).sort((a, b) => a - b)`);
/** The text above each underline of a link, roughly (a PDF's text layer places the letters within a word by guess), as far as it is on the screen. */
export const above = (page, k) => page.eval(`[...document.querySelectorAll('.doc-mark[data-doc-mark="${k}"]')].map((e) => {
  const r = e.getBoundingClientRect(); const y = r.top + r.height * 0.6; const area = document.querySelector('.pdf-scroll').getBoundingClientRect();
  const a = document.caretRangeFromPoint(Math.max(area.left + 2, r.left + 1), y), b = document.caretRangeFromPoint(Math.min(area.right - 24, r.right - 1), y);
  if (!a || !b) return null;
  const x = document.createRange(); x.setStart(a.startContainer, a.startOffset); x.setEnd(b.startContainer, b.startOffset); return x.toString();
})`);
/** Until the links with these numbers, and no others, have a bubble. */
export const until = (page, list, ms = 20000) => page.waitFor(`JSON.stringify([...new Set([...document.querySelectorAll('[data-mark-bubble]')].map((e) => Number(e.dataset.markBubble)))].sort((a, b) => a - b)) === ${q(JSON.stringify(list))}`, ms);
/** How many were left out, as the number beside the button of the last reply says; 0 without one. */
export const left = (page) => page.eval(`Number([...document.querySelectorAll('${P} .msg.assistant')].at(-1)?.querySelector('.marks-left')?.textContent || 0)`);
/** The last reply's button: 'mark', 'hide' or null. */
export const button = (page) => page.eval(`(() => { const m = [...document.querySelectorAll('${P} .msg.assistant')].at(-1); return m?.querySelector('${MARK}') ? 'mark' : m?.querySelector('${HIDE}') ? 'hide' : null; })()`);
/** Click a button of the n-th reply (from the end) where it stands: the chat isn't scrolled for it. */
export async function press(page, sel, n = 1) {
  const at = () => page.eval(`(() => { const e = [...document.querySelectorAll('${P} .msg.assistant')].at(-${n})?.querySelector(${q(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  let was = null;
  for (let i = 0; i < 100; i += 1) {
    const now = await at();
    if (now && was && now[1] === was[1]) { await page.clickAt(now[0], now[1]); return; }
    was = now;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`no ${sel}`);
}
export const box = (page, sel) => page.eval(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; })()`);
