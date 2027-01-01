// WebAiTeX's own conversation metadata: pins, display titles and hidden
// flags, keyed by agent and native conversation id. The native CLI history
// is never modified.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, writeJsonAtomic } from './config.js';
import { VOICE_TITLE } from '../shared/recording.js';

const FILE = () => path.join(CONFIG_DIR, 'conversations.json');
let cache = null;

/**
 * What a conversation without a name of its own is called in the agent's list: its first message, or that it was
 * spoken. Codex lists one that begins with recordings alone as "[Audio]", and as "[Image]" with an image beside them.
 */
export function nativeTitle(agent, x) {
  const spoken = (agent === 'codex' && x.title === '[Audio]') || (['(untitled)', '[Image]'].includes(x.title) && (conversationMeta()[`${agent}:${x.id}`] || {}).voice);
  return spoken ? VOICE_TITLE : x.title;
}

export function conversationMeta() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE(), 'utf8')) || {}; } catch { cache = {}; }
  return cache;
}

/** patch: { pinned?: boolean, title?: string|null, hidden?: boolean, voice?: boolean (it begins with a recording and no text) } */
export function setConversationMeta(agent, id, patch) {
  const all = { ...conversationMeta() };
  const key = `${agent}:${id}`;
  const cur = { ...(all[key] || {}) };
  if ('pinned' in patch) { if (patch.pinned) cur.pinned = true; else delete cur.pinned; }
  if ('hidden' in patch) { if (patch.hidden) cur.hidden = true; else delete cur.hidden; }
  if (patch.voice) cur.voice = true;
  if ('title' in patch) {
    const title = typeof patch.title === 'string' ? patch.title.trim().slice(0, 200) : '';
    if (title) cur.title = title; else delete cur.title;
  }
  if (Object.keys(cur).length) all[key] = cur; else delete all[key];
  writeJsonAtomic(FILE(), all);
  cache = all;
  return cur;
}
