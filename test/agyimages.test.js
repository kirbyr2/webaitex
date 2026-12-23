// Images sent to Antigravity stay in its history (update37), against the fake
// CLI: histories that keep a prompt's images, leave them out, or only name a
// file of the CLI's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-agyimg-'));
const cfg = path.join(tmp, 'config');
const repo = path.join(tmp, 'repo');
fs.mkdirSync(cfg, { recursive: true });
fs.mkdirSync(repo);
fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ antigravityPath: new URL('./fixtures/fake-agy.mjs', import.meta.url).pathname }));
process.env.WEBAITEX_CONFIG_DIR = cfg;
process.env.FAKE_AGY_DIR = path.join(tmp, 'agy');
const agy = await import('../server/agents/antigravity.js');
const sent = await import('../server/agents/agysent.js');

/** A small PNG of one colour: { type, mime, data }. */
const image = (r, g, b) => { const p = new PNG({ width: 4, height: 3 }); for (let i = 0; i < p.data.length; i += 4) p.data.set([r, g, b, 255], i); return { type: 'image', mime: 'image/png', data: PNG.sync.write(p).toString('base64') }; };
const [red, green, blue, grey] = [image(255, 0, 0), image(0, 255, 0), image(0, 0, 255), image(9, 9, 9)];
const text = (t) => ({ type: 'text', text: t });
const names = new Map([[red.data, 'red'], [green.data, 'green'], [blue.data, 'blue'], [grey.data, 'grey']]);
const show = (p) => { if (p.type === 'text') return p.text; if (p.unavailable) return 'unavailable'; const c = p.url && sent.copyFile(new URL(p.url, 'http://x').searchParams.get('copy')); return names.get(p.data || (c && fs.readFileSync(c.file).toString('base64'))) || 'broken'; };
const users = (h) => h.messages.filter((m) => m.role === 'user').map((m) => m.parts.map(show).join(' + '));
const order = (h) => h.messages.map((m) => (m.role === 'user' ? `> ${m.parts.map(show).join(' + ')}` : m.items.filter((i) => i.kind === 'assistant').map((i) => i.text).join(' | ')));

const sessions = [];
test.after(async () => { for (const s of sessions) s.close(); await agy.shared.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
async function talk(mode, prompts) {
  process.env.FAKE_AGY_IMAGES = mode;
  const s = new agy.AntigravitySession({ repo, settings: {} });
  sessions.push(s);
  for (const parts of prompts) {
    const done = new Promise((r) => { const on = (ev) => { if (ev.type === 'turn_completed') { s.off('event', on); r(); } }; s.on('event', on); });
    await s.send(parts);
    await done;
  }
  return s;
}
const PROMPTS = [[text('look'), red], [green], [text('several'), red, blue, green], [text('look'), blue], [text('look')], [grey, red]];
const WANT = ['look + red', 'green', 'several + red + blue + green', 'look + blue', 'look', 'grey + red'];

for (const mode of ['', 'drop', 'uri']) {
  test(`every image once, in order, on its own message, read again and again (history ${mode || 'keeps images'})`, async () => {
    const s = await talk(mode, PROMPTS);
    const h = await agy.readSession(s.sessionId, repo);
    assert.deepEqual(users(h), WANT);
    assert.deepEqual(order(h).map((x) => x.startsWith('> ')), PROMPTS.flatMap(() => [true, false]), 'each reply after its own message');
    assert.ok(h.messages.filter((m) => m.role === 'assistant').every((m) => m.items.map((i) => i.kind).join() === 'reasoning,assistant'), 'each reply with its own thinking');
    assert.deepEqual(users(await agy.readSession(s.sessionId, repo)), WANT);
    // After a restart: another process reads the same.
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const a = await import(${JSON.stringify(new URL('../server/agents/antigravity.js', import.meta.url).href)}); const h = await a.readSession(${JSON.stringify(s.sessionId)}, ${JSON.stringify(repo)}); process.stdout.write(JSON.stringify(h)); process.exit(0);`], { env: process.env, maxBuffer: 1e8 });
    assert.deepEqual(users(JSON.parse(out)), WANT);
  });
}

test('a history without records: images named by a file that is gone show as unavailable in place; the text stays', async () => {
  const s = await talk('uri', [[text('old one'), red, blue], [text('next')]]);
  fs.rmSync(path.join(cfg, 'antigravity', 'sent', `${s.sessionId}.json`));
  assert.deepEqual(users(await agy.readSession(s.sessionId, repo)), ['old one + unavailable + unavailable', 'next']);
});

test('the same words sent in a terminal too: the image stays with the message its reply follows', () => {
  const rec = { id: 'r1', text: null, images: [], reply: { text: 'first reply' } };
  const id = 'terminal-case';
  sent.recordSent(id, [text('continue'), red]);
  sent.noteSent(id, sent.readSent(id)[0].id, { reply: rec.reply });
  const u = () => ({ role: 'user', text: 'continue', parts: [text('continue')] });
  const a = (t) => ({ role: 'assistant', items: [{ kind: 'assistant', text: t }] });
  assert.deepEqual(users({ messages: sent.mergeSent(id, [u(), a('first  reply'), u(), a('another')]) }), ['continue + red', 'continue']);
});

test('a refused message leaves nothing behind; copies are bounded, and only their own names are served', async () => {
  const id = 'refused-case';
  const r = sent.recordSent(id, [green]);
  sent.noteSent(id, r, { dropped: true });
  assert.deepEqual(sent.mergeSent(id, []), []);
  sent.recordSent(id, [blue]);
  sent.recordSent(id, [image(1, 2, 3)], { maxBytes: 1 });
  assert.equal(fs.readdirSync(path.join(cfg, 'antigravity', 'images')).length, 1);
  assert.deepEqual(users({ messages: sent.mergeSent(id, []) })[0], 'unavailable');
  for (const bad of ['../../config.json', 'x.png', '', null]) assert.equal(sent.copyFile(bad), null);
});
