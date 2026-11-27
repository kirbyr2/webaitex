// WebAiTeX's own conversation metadata: pins, display titles and hidden
// flags, keyed by agent and native conversation id. The native CLI history
// is never modified.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, writeJsonAtomic } from './config.js';

const FILE = () => path.join(CONFIG_DIR, 'conversations.json');
let cache = null;

export function conversationMeta() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE(), 'utf8')) || {}; } catch { cache = {}; }
  return cache;
}

/** patch: { pinned?: boolean, title?: string|null, hidden?: boolean } */
export function setConversationMeta(agent, id, patch) {
  const all = { ...conversationMeta() };
  const key = `${agent}:${id}`;
  const cur = { ...(all[key] || {}) };
  if ('pinned' in patch) { if (patch.pinned) cur.pinned = true; else delete cur.pinned; }
  if ('hidden' in patch) { if (patch.hidden) cur.hidden = true; else delete cur.hidden; }
  if ('title' in patch) {
    const title = typeof patch.title === 'string' ? patch.title.trim().slice(0, 200) : '';
    if (title) cur.title = title; else delete cur.title;
  }
  if (Object.keys(cur).length) all[key] = cur; else delete all[key];
  writeJsonAtomic(FILE(), all);
  cache = all;
  return cur;
}
