// When the messages of a Codex conversation were sent and its replies
// finished (update43): Codex keeps only the times of whole turns, in seconds.
// One record per turn that ran here, in the configuration directory:
// codex/times/<thread>.json: [{ turn, sent, steers: [ms], replies: [ms], done }],
// replies[i] the end of what was written before steers[i], done the turn's end.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, writeJsonAtomic } from '../config.js';

const ID = /^[\w.-]{1,128}$/;
const fileOf = (id) => path.join(CONFIG_DIR, 'codex', 'times', `${id}.json`);

export function readTimes(id) {
  if (!ID.test(String(id || ''))) return [];
  try { const r = JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); return Array.isArray(r) ? r : []; } catch { return []; }
}

/** Keep a turn's record, in place of what it had (never throws: a full disk must not stop the reply). */
export function saveTimes(id, rec) {
  if (!ID.test(String(id || '')) || !rec || !rec.turn) return;
  try { writeJsonAtomic(fileOf(id), [...readTimes(id).filter((r) => r.turn !== rec.turn), rec]); } catch (e) { console.error('codex times', e.message); }
}

/** The times of the turn that runs. sent: its prompt's; null: Codex started it by itself (a goal). */
export class TurnTimes {
  constructor(sent = null) { this.rec = { turn: null, sent, steers: [], replies: [], done: null }; this.workAt = null; this.taken = 0; }

  /** Something of the reply arrived. */
  work() { this.workAt = Date.now(); }

  /** A message was sent into the reply, which ends here for now. */
  steer() { const at = Date.now(); this.rec.steers.push(at); this.rec.replies.push(this.workAt); return { at, doneAt: this.workAt }; }

  /** Codex took a user's message into the turn: what it wrote since the message was sent comes before it. */
  user() {
    const i = this.taken++ - (this.rec.sent == null ? 0 : 1);
    if (i >= 0 && i < this.rec.replies.length) this.rec.replies[i] = this.workAt;
    if (i === this.rec.replies.length - 1) this.workAt = null;
  }

  end() { this.rec.done = Date.now(); return { at: this.rec.done }; }
}

/** A branch has the turns of its original, with their times. */
export function copyTimes(from, to) {
  const all = readTimes(from);
  if (!all.length || !ID.test(String(to || ''))) return;
  try { writeJsonAtomic(fileOf(to), all); } catch (e) { console.error('codex times', e.message); }
}
