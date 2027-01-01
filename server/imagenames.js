// The names of the images and recordings sent to an agent, by content
// (SHA-256): the CLIs' histories keep only the content, and it is downloaded under its own name also
// after a reload and on another device (update44 §8). In the configuration
// directory, the latest KEEP of them.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, writeJsonAtomic } from './config.js';

const KEEP = 5000;
const FILE = () => path.join(CONFIG_DIR, 'image-names.json');
let names = null; // sha → name, the oldest first

function all() {
  if (!names) { try { names = new Map(Object.entries(JSON.parse(fs.readFileSync(FILE(), 'utf8')))); } catch { names = new Map(); } }
  return names;
}

/** images: [{ sha, name }] of a message. Never throws: a full disk must not stop it. */
export function rememberNames(images) {
  const fresh = images.filter((x) => x.sha && x.name && all().get(x.sha) !== x.name);
  if (!fresh.length) return;
  for (const { sha, name } of fresh) { names.delete(sha); names.set(sha, String(name).slice(0, 255)); }
  names = new Map([...names].slice(-KEEP));
  try { writeJsonAtomic(FILE(), Object.fromEntries(names)); } catch (e) { console.error('image names', e.message); }
}

export const nameOfImage = (sha) => all().get(sha) || null;
