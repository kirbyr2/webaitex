// Images for tests in the browser: made in the page, pasted or picked, and
// what a draft or a Note shows of them; and what the fake agents received.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { q } from './workbench.mjs';

/** File objects made in the page: [name, kB, colour?] each, PNG noise of about that size (around the colour [r, g, b]); .heic: bytes only a converter reads. */
export const FILES = (list) => `const files = await Promise.all(${JSON.stringify(list)}.map(async ([name, kb, rgb]) => {
  if (/heic$/i.test(name)) return new File([crypto.getRandomValues(new Uint8Array(60000)), new Uint8Array(Math.max(0, kb * 1000 - 60000))], name, { type: 'image/heic' });
  const side = Math.round(Math.sqrt(kb * 1000 / 3)); const c = document.createElement('canvas'); c.width = side; c.height = side; const x = c.getContext('2d'); const d = x.createImageData(side, side);
  for (let i = 0; i < d.data.length; i += 1) d.data[i] = i % 4 === 3 ? 255 : rgb ? rgb[i % 4] + Math.random() * 24 - 12 : Math.random() * 256; x.putImageData(d, 0, 0);
  return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' });
})); const dt = new DataTransfer(); for (const f of files) dt.items.add(f);`;
/** Paste images into a field, as from the clipboard. */
export const paste = (page, field, list) => page.eval(`(async () => { ${FILES(list)} document.querySelector(${q(field)}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); })()`);
/** Images chosen with the image button of a place. */
export const pick = (page, scope, list) => page.eval(`(async () => { ${FILES(list)} const i = document.querySelector(${q(`${scope} [data-image-picker]`)}); i.click = () => {}; document.querySelector(${q(`${scope} [data-action=attach-images]`)}).click(); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); })()`);
/** The images of a place, in order: [name, phase ('done' once in), text]. */
export const chips = (page, scope) => page.eval(`[...document.querySelectorAll(${q(`${scope} .attach-chip`)})].map((c) => [c.querySelector('img')?.alt || c.title, c.dataset.phase || 'done', c.innerText.trim()])`);

/**
 * What a fake agent has received, from its own records: { conversation id:
 * [{ text, images }] }, each image by its colour (IMAGES' names; '?': another).
 * Hidden words WebAiTeX adds to a message are left out of text.
 */
export function received(wb, agent) {
  const dirs = { claude: path.join(wb.tmp, 'claude', 'projects'), codex: path.join(wb.tmp, 'codex'), antigravity: path.join(wb.tmp, 'agy') };
  const files = (d, end) => { try { return fs.readdirSync(d, { recursive: true }).map(String).filter((f) => f.endsWith(end)).map((f) => path.join(d, f)); } catch { return []; } };
  const text = (list) => list.join('\n').trim();
  const message = (texts, images) => ({ text: text(texts), images: images.map(colourOf) });
  const out = {};
  if (agent === 'claude') {
    for (const f of files(dirs.claude, '.jsonl')) {
      const list = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.type === 'user' && [].concat(e.message.content).some((c) => c.type !== 'tool_result'));
      out[path.basename(f, '.jsonl')] = list.map((e) => { const c = [].concat(e.message.content); return message(c.filter((x) => x.type === 'text').map((x) => x.text), c.filter((x) => x.type === 'image').map((x) => x.source.data)); });
    }
  } else {
    for (const f of files(dirs[agent], '.json')) {
      let s; try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; } // (being written)
      if (agent === 'codex' && s.turns) out[s.id] = s.turns.flatMap((t) => t.items.filter((i) => i.type === 'userMessage')).map((i) => message(i.content.filter((x) => x.type === 'text').map((x) => x.text), i.content.filter((x) => x.type === 'image').map((x) => x.url.split(',')[1])));
      if (agent === 'antigravity' && s.updates) {
        const list = []; let open = false; // chunks of one message follow each other
        for (const u of s.updates) {
          if (u.sessionUpdate !== 'user_message_chunk') { open = false; continue; }
          if (!open) { list.push({ texts: [], images: [] }); open = true; }
          if (u.content.type === 'text') list.at(-1).texts.push(u.content.text); else list.at(-1).images.push(u.content.data);
        }
        out[s.id] = list.map((m) => message(m.texts, m.images));
      }
    }
  }
  return out;
}
/** Colours for FILES' images, told apart in what an agent received. */
export const IMAGES = { red: [200, 40, 40], green: [40, 160, 60], blue: [40, 60, 200], grey: [128, 128, 128] };
function colourOf(data) {
  try {
    const p = PNG.sync.read(Buffer.from(data, 'base64')); const i = (Math.floor(p.height / 2) * p.width + Math.floor(p.width / 2)) * 4;
    return Object.keys(IMAGES).find((k) => IMAGES[k].every((v, n) => Math.abs(v - p.data[i + n]) < 26)) || '?';
  } catch { return '?'; }
}
