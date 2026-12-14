// Image attachments agents can read (update29): PNG, JPEG, GIF and WebP as
// they are; HEIC/HEIF converted to JPEG (heic-convert, loaded only then);
// SVG, BMP, AVIF and the like refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { imageClass, heicToJpeg, converterLoaded, AGENT_IMAGE_EXT } from '../server/heic.js';
import { saveAttachment, copyRepoImage } from '../server/draftstore.js';

const ID = '11111111-2222-4333-8444-555555555555';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const stub = async ({ buffer, format }) => { assert.equal(format, 'JPEG'); assert.ok(buffer.length); return JPEG; };
const body = (buf) => Readable.from([buf]);

test('the formats: agents\' four as they are, HEIC/HEIF converted, the rest refused', () => {
  assert.deepEqual(Object.keys(AGENT_IMAGE_EXT), ['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  for (const m of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) assert.equal(imageClass(m), 'agent', m);
  for (const m of ['image/heic', 'image/heif', 'IMAGE/HEIC']) assert.equal(imageClass(m), 'heic', m);
  for (const m of ['image/svg+xml', 'image/bmp', 'image/avif', 'image/tiff', 'text/plain', '']) assert.equal(imageClass(m), null, m);
});

test('the converter is loaded only for a HEIC/HEIF image; a damaged one says it couldn\'t be converted', async () => {
  assert.equal(converterLoaded(), false, 'not loaded at start');
  // A HEIC header with nothing behind it.
  const damaged = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(64, 7)]);
  await assert.rejects(heicToJpeg(damaged), (e) => e.status === 422 && e.extra.code === 'image-not-converted' && /couldn't be converted/.test(e.message));
  assert.equal(converterLoaded(), true);
  assert.deepEqual(await heicToJpeg(Buffer.from('x'), { convert: stub }), JPEG);
});

test('uploads and copies from the repository: HEIC becomes .jpg, unsupported formats are refused, PNG stays as it is', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-heic-'));
  const local = path.join(repo, '.webaitex-local');
  fs.mkdirSync(local, { recursive: true });
  const saved = await saveAttachment(local, ID, 'image/heic', body(Buffer.from('heic bytes')), { convert: stub });
  assert.deepEqual([saved.ext, saved.mime, saved.size], ['jpg', 'image/jpeg', JPEG.length]);
  const files = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith(ID));
  const dir = path.dirname(fs.readdirSync(local, { recursive: true }).map((n) => path.join(local, n)).find((p) => path.basename(p).startsWith(ID)));
  assert.deepEqual(files(dir), [`${ID}.jpg`]);
  assert.deepEqual(fs.readFileSync(path.join(dir, `${ID}.jpg`)), JPEG);
  await assert.rejects(saveAttachment(local, ID, 'image/svg+xml', body(Buffer.from('<svg/>'))), (e) => e.status === 415 && e.extra.code === 'image-unsupported');
  const png = await saveAttachment(local, ID, 'image/png', body(Buffer.from('png')));
  assert.deepEqual([png.ext, png.mime], ['png', 'image/png']);
  // From the repository's file tree.
  fs.writeFileSync(path.join(repo, 'IMG_1.HEIC'), 'heic bytes');
  fs.writeFileSync(path.join(repo, 'figure.svg'), '<svg/>');
  const c = await copyRepoImage(local, repo, 'IMG_1.HEIC', '21111111-2222-4333-8444-555555555555', { convert: stub });
  assert.deepEqual([c.ext, c.mime, c.name], ['jpg', 'image/jpeg', 'IMG_1.jpg']);
  await assert.rejects(copyRepoImage(local, repo, 'figure.svg', '31111111-2222-4333-8444-555555555555'), (e) => e.status === 415);
  fs.rmSync(repo, { recursive: true, force: true });
});
