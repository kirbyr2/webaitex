// Voice messages (update46) without a browser: what the message says about
// its recordings, its name, the files among a draft's attachments, the queue,
// a message the agent didn't take, Antigravity's history. In the browser:
// voice.test.js.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMessage } from '../shared/message.js';
import { promptLines } from '../shared/promptline.js';
import { canHear } from '../shared/agentmodel.js';
import { RATE, VOICE_TITLE, recordingElement, wavParts } from '../shared/recording.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-voice-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'config');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const store = await import('../server/draftstore.js');
const { createQueues } = await import('../server/agentqueue.js');
const { watchRecordings } = await import('../server/voicesend.js');
const convpage = await import('../server/convpage.js');
const sent = await import('../server/agents/agysent.js');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const wav = async (seconds, n = 1) => Buffer.from(await new Blob(wavParts([Int16Array.from({ length: RATE * seconds }, (_, i) => (i * n) % 999)])).arrayBuffer());
const audio = (id) => ({ type: 'audio', id, name: `${id}.wav` });
const image = (id) => ({ type: 'image', id, name: `${id}.png` });
const note = (images, comment = '') => ({ kind: 'text', source: { file: 'a.tex', startLine: 3 }, quote: 'x', comment, images, origin: 'source' });
const ids = ['1', '2', '3', '4'].map((x) => `${x.repeat(8)}-0000-4000-8000-000000000000`);

test('the message: images and recordings are counted apart, each part names its own; one part alone names nothing; they go in the order they stand in', () => {
  const two = buildMessage({ notes: [note([audio('r1')]), note([image('i1'), audio('r2')], 'And here?')], prompt: { text: 'Both, please.' }, images: [audio('r3'), image('i2'), audio('r4')] });
  assert.deepEqual(two.images.map((x) => x.id), ['r1', 'i1', 'r2', 'r3', 'i2', 'r4']);
  const at = '[a.tex:3](<a.tex:3>)\n> x';
  assert.equal(two.text, `${at}\n\nListen to recording 1.\n\n---\n\n${at}\n\nSee image 1. Listen to recording 2. And here?\n\n---\n\nSee image 2. Listen to recordings 3–4. Both, please.`);
  assert.match(buildMessage({ notes: [note([audio('a')]), note([])], images: [audio('b'), audio('c'), audio('d')] }).text, /Listen to recordings 2–4\.$/);
  assert.match(buildMessage({ notes: [note([audio('a')]), note([], 'Why?')], images: [] }).text, /\n\nListen to the recording\.\n\n---/);
  assert.equal(buildMessage({ notes: [note([audio('a')])], images: [] }).text, at);
  assert.equal(buildMessage({ notes: [], prompt: { text: 'Hear this' }, images: [audio('a'), audio('b')] }).text, 'Hear this');
  assert.equal(buildMessage({ notes: [], images: [audio('a')] }).text, null);
  // In the chat's navigation rail none of it appears.
  assert.equal(promptLines(two.text), 'a.tex\nAnd here?');
  assert.equal(promptLines(`${at}\n\n---\n\nSee image 2. Listen to recordings 1–3. Both, please.`), 'a.tex\nBoth, please.');
  assert.equal(promptLines(`${at}\n\n---\n\nListen to the recording.`), 'a.tex');
  assert.equal(promptLines('Listen to the recording. I wrote this.'), 'Listen to the recording. I wrote this.');
  assert.equal(convpage.openingText({ parts: [{ type: 'audio' }] }), VOICE_TITLE);
  assert.equal(convpage.openingText({ parts: [{ type: 'image' }] }), '');
});

test('which model can listen', () => {
  const caps = { codex: { models: [{ id: 'a', audio: true }, { id: 'b' }], nativeDefaults: { model: 'a' } }, antigravity: { models: [] } };
  assert.equal(canHear('codex', caps, {}, null), true);
  assert.equal(canHear('codex', caps, { model: 'b' }, null), false);
  assert.equal(canHear('codex', caps, {}, { model: 'b' }), false, 'what the conversation uses');
  assert.equal(canHear('claude', caps, {}, null), false);
  assert.equal(canHear('antigravity', caps, {}, null), null);
});

test('a history gives a recording by its length and address, loads it on demand, and finds it again', async () => {
  const data = (await wav(2)).toString('base64');
  const m = { role: 'user', parts: [{ type: 'text', text: 'x' }, { type: 'audio', mime: 'audio/wav', data }] };
  const sha = convpage.contentName(Buffer.from(data, 'base64'));
  const lazy = convpage.lazyImages(m, (p, s) => `${p}|${s}`, () => '2027-01-01 10.00.00.wav');
  assert.deepEqual(lazy.parts[1], { type: 'audio', mime: 'audio/wav', sha, name: '2027-01-01 10.00.00.wav', url: `parts.1|${sha}`, lazy: true, seconds: 2 });
  assert.deepEqual(convpage.imageAt([m], 0, 'parts.1', sha), { type: 'audio', mime: 'audio/wav', data });
  assert.equal(convpage.imageAt([m], -1, '', sha).data, data);
  assert.equal(convpage.imageAt([m], 0, 'parts.1', 'other'), null);
});

/** A workspace with one draft: text, and a recording whose file is there unless `pending`. */
async function workspace(name, { pending = false, seconds = 1 } = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const local = store.localDir(dir, false);
  const [draft, text, rec] = [`${name.charCodeAt(0).toString(16).repeat(4)}-0000-4000-8000-000000000001`, ids[0], ids[1]];
  const bytes = await wav(seconds);
  const r = pending ? null : await store.saveAttachment(local, rec, 'audio/wav', Readable.from([bytes]));
  store.writeWorkspace(local, { draftStore: { v: 2, order: [ids[3]], active: ids[3], drafts: { [ids[3]]: { members: [] }, [draft]: { members: [{ uuid: text, type: 'prompt' }, { uuid: rec, type: 'audio' }] } }, elements: { [text]: { type: 'prompt', text: 'Why?' }, [rec]: recordingElement('r.wav', { seconds, sha: r && r.sha, pending }) } } });
  return { dir, local, draft, rec, bytes, files: () => (fs.existsSync(path.join(local, 'attachments')) ? fs.readdirSync(path.join(local, 'attachments')) : []) };
}

test('a recording among the attachments: only a WAV file, its length; one on its way takes its place when it arrives', async () => {
  const w = await workspace('a', { pending: true });
  await assert.rejects(store.saveAttachment(w.local, w.rec, 'audio/wav', Readable.from([Buffer.alloc(500)])), (e) => e.status === 415);
  await assert.rejects(store.saveAttachment(w.local, w.rec, 'audio/webm', Readable.from([w.bytes])), (e) => e.status === 415);
  assert.deepEqual(w.files(), []);
  const r = await store.saveAttachment(w.local, w.rec, 'audio/wav', Readable.from([w.bytes]));
  assert.deepEqual([r.ext, r.seconds, r.sha], ['wav', 1, convpage.contentName(w.bytes)]);
  const el = store.imageArrived(w.local, w.rec).elements[w.rec];
  assert.deepEqual(el, recordingElement('r.wav', { seconds: 1, sha: r.sha }));
  const m = await store.draftMessage(w.dir, false, w.draft);
  assert.deepEqual(m.parts, [{ type: 'text', text: 'Why?' }, { type: 'audio', mime: 'audio/wav', name: 'r.wav', seconds: 1, data: w.bytes.toString('base64') }]);
  m.release();
});

/** The turn of a message with a recording; what the watcher does with it. */
async function turn(w) {
  const agents = new EventEmitter();
  const heard = [];
  const v = watchRecordings(agents, { changed: (...a) => heard.push(a) });
  const m = await store.draftMessage(w.dir, false, w.draft);
  const task = { id: `t-${w.dir}`, fresh: 'new-x' };
  v.give(task, { kept: store.keepDraft(w.dir, false, w.draft, m.ids), parts: m.parts, paper: 'p.tex', dir: w.dir, directoryOnly: false });
  store.releaseSavedDraft(w.local, w.draft);
  m.release();
  return { v, task, heard, say: (type, more = {}) => agents.emit('event', { agent: 'codex', sessionId: 's', task, type, ...more }) };
}

test('sent: the file goes with the agent\'s first answer, not before; refused before any answer: the message is a draft again with its recording, whatever became of the file', async () => {
  const w = await workspace('b');
  const a = await turn(w);
  a.say('native_settings');
  store.gcAttachments(w.local, store.readWorkspace(w.local).draftStore);
  assert.equal(w.files().length, 1);
  a.say('text_delta', { itemId: 'x', text: 'Because' });
  assert.deepEqual(w.files(), [], 'at once, not after a week as an image');
  assert.deepEqual(a.v.ended(a.task, { status: 'failed' }), [], 'an error later on: it was heard');
  // The answer came while its sending was still under way: it goes once that is through.
  const z = await workspace('z');
  const sending = await store.draftMessage(z.dir, false, z.draft);
  const quick = await turn(z);
  quick.say('text_delta', { itemId: 'x', text: 'Yes' });
  assert.equal(z.files().length, 1);
  sending.release();
  assert.deepEqual(z.files(), []);

  for (const again of [false, true]) {
    const x = await workspace(again ? 'c' : 'd');
    const b = await turn(x);
    if (again) fs.rmSync(path.join(x.local, 'attachments'), { recursive: true });
    const [back] = b.v.ended(b.task, { status: 'failed' });
    assert.deepEqual([back.text, back.paper, back.images.map((i) => [i.type, i.name, i.seconds])], ['Why?', 'p.tex', [['audio', 'r.wav', 1]]]);
    assert.notEqual(back.draftId, x.draft, 'the old id was sent');
    const m = await store.draftMessage(x.dir, false, back.draftId);
    assert.equal(m.parts[1].data, x.bytes.toString('base64'));
    m.release();
    assert.equal(b.heard.length, 1, 'the pages hear of it');
    assert.ok(!store.readWorkspace(x.local).draftStore.order.includes(back.draftId), 'for the queue, not in the tabs');
  }
  // Stopped by the user: the conversation has the message.
  const y = await workspace('e');
  const c = await turn(y);
  assert.deepEqual(c.v.ended(c.task, { status: 'interrupted' }), []);
  assert.deepEqual(y.files(), []);
});

test('without a draft (a Retry): a draft is made of the message; a message sent into a reply counts as taken with what the agent says after it', async () => {
  const w = await workspace('f');
  const agents = new EventEmitter();
  const v = watchRecordings(agents);
  const parts = [{ type: 'text', text: 'Again' }, { type: 'image', mime: 'image/png', data: 'aGk=' }, { type: 'audio', mime: 'audio/wav', data: w.bytes.toString('base64') }];
  const back = v.putBack({ parts, dir: w.dir, directoryOnly: false });
  const m = await store.draftMessage(w.dir, false, back.draftId);
  assert.deepEqual(m.parts.map((p) => [p.type, p.text || p.data]), parts.map((p) => [p.type, p.text || p.data]));
  m.release();
  const task = { id: 't' };
  const say = (id) => agents.emit('event', { agent: 'codex', sessionId: 's', task, type: 'text_delta', itemId: id, text: 'x' });
  say('one');
  v.give(task, { kept: store.keepDraft(w.dir, false, w.draft, [w.rec]), parts, dir: w.dir, directoryOnly: false, steer: true });
  say('one');
  assert.equal(v.ended(task, { status: 'failed' }).length, 1, 'it was still the earlier answer');
});

/** A queue with a stand-in agent service. */
function queue(putBack = () => []) {
  const agents = new EventEmitter();
  agents.find = () => null;
  const out = [];
  const q = createQueues({ agents, file: path.join(tmp, `q${Math.random()}.json`), startDelayMs: 5, awayMs: 30, putBack, sendItem: async (c, item) => { out.push(item.text); return { task: { id: item.id }, sessionId: c.sessionId }; } });
  const add = (text, images) => q.add({ agent: 'codex', sessionId: 's', repo: tmp, page: 'p', item: { id: text, draftId: ids[0], text, images, needs: images.map((x) => x.id) } });
  return { q, agents, out, add, list: () => q.get('codex:s').items.map((i) => [i.text, i.status]) };
}

test('the queue: a message waits for its recording also when the page is gone, and goes out when it arrives; an image that is gone still says so; what the agent didn\'t take is back with the reason and can be sent again', async () => {
  const { q, out, add, list } = queue();
  add('spoken', [audio(ids[1])]);
  q.pageGone('p', { closed: true });
  await tick(60);
  assert.deepEqual(list(), [['spoken', 'images']]);
  add('drawn', [audio(ids[2]), image(ids[3])]);
  q.pageGone('p', { closed: true });
  assert.deepEqual(list()[1], ['drawn', 'failed']);
  assert.deepEqual(Object.keys(q.get('codex:s').items[1].lost), [ids[3]]);
  q.imageIn(ids[1]);
  await tick();
  assert.deepEqual(out, ['spoken']);

  const r = queue((task, { status }) => (status === 'failed' ? [{ draftId: ids[2], text: 'spoken', images: [audio(ids[1])] }] : []));
  const end = (more) => r.agents.emit('taskEnd', { agent: 'codex', repo: tmp, sessionId: 's', task: { id: 't' }, status: 'failed', didWork: false, ...more });
  end({ error: 'Audio is too long' });
  const [it] = r.q.get('codex:s').items;
  assert.deepEqual([it.text, it.status, it.error, it.draftId], ['spoken', 'failed', 'Audio is too long', ids[2]]);
  r.q.retry('codex:s', it.id);
  await tick();
  assert.deepEqual(r.out, ['spoken']);
  // A usage limit: it waits for the reset as its draft, not as bytes in the queue's file.
  end({ limit: { resetAt: Date.now() + 3600_000 } });
  const c = r.q.get('codex:s');
  assert.deepEqual([c.items[0].kind, c.items[0].draftId, c.items[0].status, c.hold.phase], ['message', ids[2], 'queued', 'waiting']);
  r.q.shutdown();
});

test('Antigravity\'s history has no recordings: each is put back on its message, in order, a message of one alone too; the oldest copies go first and say so; a refused one leaves none', async () => {
  const text = (t) => ({ type: 'text', text: t });
  const rec = async (n, s = 1) => ({ type: 'audio', mime: 'audio/wav', seconds: s, data: (await wav(s, n)).toString('base64') });
  const pic = { type: 'image', mime: 'image/png', data: Buffer.from('png').toString('base64') };
  const id = 'talk';
  const [r1, r2, r3] = [await rec(1), await rec(2), await rec(3, 2)];
  const first = sent.recordSent(id, [text('mixed'), r1, pic, r2]);
  sent.noteSent(id, first, { reply: { text: 'one' } });
  const second = sent.recordSent(id, [r3]);
  sent.noteSent(id, second, { reply: { text: 'two' } });
  const history = () => [{ role: 'user', text: 'mixed', parts: [text('mixed'), { ...pic }] }, { role: 'assistant', items: [{ kind: 'assistant', text: 'one' }] }, { role: 'assistant', items: [{ kind: 'assistant', text: 'two' }] }];
  const users = () => sent.mergeSent(id, history()).filter((m) => m.role === 'user').map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : `${p.type} ${p.seconds || ''}${p.unavailable ? 'gone' : ''}`.trim())));
  assert.deepEqual(users(), [['mixed', 'audio 1', 'image', 'audio 1'], ['audio 2']]);
  const dir = path.join(process.env.WEBAITEX_CONFIG_DIR, 'antigravity', 'images');
  const copy = (r) => path.join(dir, `${convpage.contentName(Buffer.from(r.data, 'base64'))}.wav`);
  fs.utimesSync(copy(r1), new Date(1), new Date(1));
  const big = await rec(5, 3);
  const size = (r) => Buffer.from(r.data, 'base64').length;
  sent.recordSent('other', [big], { maxBytes: size(big) + size(r2) + size(r3) + 10 });
  assert.deepEqual(users(), [['mixed', 'audio 1gone', 'image', 'audio 1'], ['audio 2']]);
  const refused = await rec(7);
  sent.noteSent('other', sent.recordSent('other', [refused]), { dropped: true });
  assert.ok(!fs.existsSync(copy(refused)));
  sent.noteSent('other', sent.recordSent('other', [r3]), { dropped: true });
  assert.ok(fs.existsSync(copy(r3)), 'another message has the same');
});
