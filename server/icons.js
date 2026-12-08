// Uploaded images for the model icons and the user avatar (Settings → Agents →
// Customize third-party model name and icon; Settings → UI → Avatar). The
// browser draws any SVG, PNG, JPEG or WebP onto a 256 × 256 transparent canvas
// and uploads only that PNG; the server takes nothing else: a PNG of at most
// 256 × 256 pixels and 512 KB. Each is stored once, named by its content, in
// the settings directory (icons/), so every device sees the same; the settings
// keep only the name.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_DIR } from './config.js';
import { HttpError } from './files.js';

export const ICON_DIR = path.join(CONFIG_DIR, 'icons');
export const MAX_ICON_BYTES = 512 * 1024;
export const MAX_ICON_SIZE = 256;
const NAME = /^[0-9a-f]{20}\.png$/;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Whether v is the name of a stored icon. */
export function isIconName(v) {
  return typeof v === 'string' && NAME.test(v) && fs.existsSync(path.join(ICON_DIR, v));
}

/** The stored icon's path; 404 for any other name. */
export function iconPath(name) {
  if (!isIconName(name)) throw new HttpError(404, 'Icon not found');
  return path.join(ICON_DIR, name);
}

/** Check that buf is a PNG of at most 256 × 256 and 512 KB; throws 400 / 413. */
export function checkIconPng(buf) {
  if (buf.length > MAX_ICON_BYTES) throw new HttpError(413, 'The image is larger than 512 KB');
  // The signature, then IHDR first: length 13, "IHDR", width and height (big-endian).
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE) || buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR') throw new HttpError(400, 'Only PNG images are accepted');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (!w || !h || w > MAX_ICON_SIZE || h > MAX_ICON_SIZE) throw new HttpError(400, 'The image must be at most 256 × 256 pixels');
  return { width: w, height: h };
}

/** Store an uploaded PNG (a request stream); returns its name. */
export async function saveIcon(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    // Too big: read on (up to a limit) so that the client gets the answer rather than a reset connection.
    if (size > 16 * MAX_ICON_BYTES) break;
    if (size <= MAX_ICON_BYTES) chunks.push(c);
  }
  if (size > MAX_ICON_BYTES) throw new HttpError(413, 'The image is larger than 512 KB');
  const buf = Buffer.concat(chunks);
  checkIconPng(buf);
  const name = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20)}.png`;
  await fsp.mkdir(ICON_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(ICON_DIR, name);
  if (fs.existsSync(file)) {
    const now = new Date();
    await fsp.utimes(file, now, now); // uploaded again: fresh for pruneIcons
  } else {
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, buf, { mode: 0o600 });
    await fsp.rename(tmp, file);
  }
  return name;
}

/** The icon names the settings use (the avatar and each harness's icon). */
export function usedIcons(settings) {
  const used = new Set();
  if (NAME.test(settings.userAvatar || '')) used.add(settings.userAvatar);
  for (const a of Object.values(settings.agentAppearance || {})) if (a && NAME.test(a.icon || '')) used.add(a.icon);
  return used;
}

/**
 * Delete stored icons the settings no longer use (replaced, removed, restored
 * to the default). One uploaded in the last minute is kept: its settings
 * change may still be on its way.
 */
export async function pruneIcons(settings, now = Date.now()) {
  const used = usedIcons(settings);
  let names = [];
  try { names = await fsp.readdir(ICON_DIR); } catch { return; }
  for (const n of names) {
    if (!NAME.test(n) || used.has(n)) continue;
    const st = await fsp.stat(path.join(ICON_DIR, n)).catch(() => null);
    if (st && now - st.mtimeMs > 60_000) await fsp.rm(path.join(ICON_DIR, n), { force: true });
  }
}
