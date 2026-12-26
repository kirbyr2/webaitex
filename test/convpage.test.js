// Long conversations in batches (update28): slices with positions, a window
// around a message, server-side search, and images served on demand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slice, search, lazyImages, imageAt, imageSize, contentName, fullHistory, invalidate } from '../server/convpage.js';

const msgs = Array.from({ length: 100 }, (_, i) => ({ id: `m${i}`, seq: i, role: i % 2 ? 'assistant' : 'user', text: i % 2 ? undefined : `question ${i}`, items: i % 2 ? [{ id: `it${i}`, kind: 'assistant', text: i === 33 ? 'needle here and Needle there' : `answer ${i}` }] : undefined }));

test('the latest batch, the batch before and after a position, and a window around a message', () => {
  assert.deepEqual((({ start, end, total }) => [start, end, total])(slice(msgs, { limit: 40 })), [60, 100, 100]);
  const before = slice(msgs, { before: 60, limit: 40 });
  assert.deepEqual([before.start, before.end, before.messages[0].id], [20, 60, 'm20']);
  assert.deepEqual([slice(msgs, { before: 10, limit: 40 }).start, slice(msgs, { after: 90, limit: 40 }).end], [0, 100]);
  const around = slice(msgs, { around: 'it33' });
  assert.ok(around.start <= 33 && around.end > 33 && around.end < 100);
  assert.equal(slice(msgs, { aroundSeq: 5 }).start, 0);
});

test('search covers every message, with each match\'s position', () => {
  const r = search(msgs, 'NEEDLE');
  assert.equal(r.total, 2);
  assert.deepEqual(r.matches.map((m) => [m.seq, m.index]), [[33, 0], [33, 1]]);
  assert.equal(search(msgs, '').total, 0);
});

test('large inline images become an address with their size; the data is found again by its path', () => {
  // A 3×2 PNG header, padded to count as large.
  const png = Buffer.alloc(3000);
  png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(3, 16); png.writeUInt32BE(2, 20);
  const data = png.toString('base64');
  assert.deepEqual(imageSize(data), { w: 3, h: 2 });
  const m = { id: 'u', role: 'user', parts: [{ type: 'text', text: 'see' }, { type: 'image', mime: 'image/png', data }] };
  const lazy = lazyImages(m, (p, sha) => `/img?path=${p}&sha=${sha.slice(0, 8)}`);
  const { sha } = lazy.parts[1];
  assert.equal(sha, contentName(png));
  assert.equal(lazy.parts[1].data, undefined);
  assert.deepEqual([lazy.parts[1].url, lazy.parts[1].w, lazy.parts[1].h, lazy.parts[1].lazy], [`/img?path=parts.1&sha=${sha.slice(0, 8)}`, 3, 2, true]);
  assert.equal(imageAt([m], 0, 'parts.1', sha).data, data);
  // The messages before it changed: found where it is now; another picture at its place is not it (update39).
  const other = { ...m, parts: [{ type: 'image', mime: 'image/png', data: Buffer.alloc(3000, 7).toString('base64') }] };
  assert.equal(imageAt([other, other, m], 0, 'parts.1', sha).data, data);
  assert.equal(imageAt([other], 0, 'parts.0', sha), null);
  assert.equal(imageAt([m], 0, 'parts.1', undefined), null);
  // Small images stay inline.
  assert.deepEqual(lazyImages({ parts: [{ type: 'image', data: 'abcd' }] }, () => 'x').parts[0], { type: 'image', data: 'abcd', sha: contentName(Buffer.from('abcd', 'base64')) });
});

test('a parsed history is kept until the conversation changes', async () => {
  let reads = 0;
  const read = async () => { reads += 1; return { messages: [{ id: 'a' }, { id: 'b' }] }; };
  let stamp = 's1';
  const opts = { read, stamp: async () => stamp };
  const h = await fullHistory('claude', 'x', opts);
  assert.deepEqual(h.messages.map((m) => m.seq), [0, 1]);
  await fullHistory('claude', 'x', opts);
  assert.equal(reads, 1);
  stamp = 's2';
  await fullHistory('claude', 'x', opts);
  assert.equal(reads, 2);
  invalidate('claude', 'x');
  await fullHistory('claude', 'x', opts);
  assert.equal(reads, 3);
});

test('the rail index: each prompt with its turn\'s message weights; messages before the first prompt belong to no turn; kept until the history grows (update31)', async () => {
  const { userIndex } = await import('../server/convpage.js');
  const data = { messages: [
    { role: 'assistant', items: [{ kind: 'tool' }] },
    { role: 'user', text: 'First\nsecond\nthird line' },
    { role: 'assistant', items: [{ kind: 'assistant', text: 'x'.repeat(700) }, { kind: 'tool' }] },
    { role: 'user', text: 'Again' },
  ] };
  data.messages.forEach((m, i) => { m.seq = i; });
  const ix = userIndex(data);
  assert.deepEqual(ix.map((e) => [e.seq, e.text, e.ws]), [[1, 'First\nsecond', [3, 11]], [3, 'Again', [1]]]);
  assert.equal(userIndex(data), ix, 'kept');
  data.messages.push({ role: 'assistant', seq: 4, items: [{ kind: 'tool' }] });
  assert.deepEqual(userIndex(data)[1].ws, [1, 1], 'recomputed once the history grows');
});
