// Names for Antigravity's replies (update39). Its CLI gives a reply no id that
// lasts: WebAiTeX's live ids are made up as the reply streams, those of the
// history are counted when it is read. A Note on a reply must lead back to it
// after a reload or a server restart, so a reply is named by what it says, in
// the live conversation and in the history alike:
//
//   <digest of its text>-<digest of the message before it>-<n>
//
// n: the same words said again within one answer. A history with two replies
// of the same name (the same words after the same message) numbers them, so
// that a reference made before cannot be taken for the wrong one.
import crypto from 'node:crypto';

const digest = (s, n) => crypto.createHash('sha256').update(String(s || '').replace(/\s+/g, ' ').trim()).digest('hex').slice(0, n);

/** The names of the replies of a conversation as they come: message() for each message sent, reply() for each reply's text. */
export class ReplyNames {
  constructor() { this.message(''); }

  message(text) { this.after = digest(text, 8); this.seen = new Map(); }

  reply(text) {
    const d = digest(text, 16);
    const n = (this.seen.get(d) || 0) + 1;
    this.seen.set(d, n);
    return `${d}-${this.after}-${n}`;
  }
}

const isReply = (it) => it.kind === 'assistant' && !!(it.text || '').trim();

/** Name the replies of a history, as the page's items carry it (item.ref). */
export function nameReplies(messages) {
  const names = new ReplyNames();
  const by = new Map();
  for (const m of messages) {
    if (m.role === 'user') { names.message(m.text); continue; }
    for (const it of m.items) {
      if (!isReply(it)) continue;
      it.ref = names.reply(it.text);
      by.set(it.ref, [...(by.get(it.ref) || []), it]);
    }
  }
  for (const same of by.values()) if (same.length > 1) same.forEach((it, i) => { it.ref += `-${i + 1}`; });
  return messages;
}

/** The reply of a history that a name means: that name, else the only one with its words; null when there is none or it could be several. */
export function namedReply(messages, name) {
  const all = messages.filter((m) => m.role !== 'user').flatMap((m) => (m.items || []).filter((it) => it.ref));
  const exact = all.find((it) => it.ref === name);
  if (exact) return exact;
  const [words, , , nth] = String(name).split('-');
  const same = nth ? [] : all.filter((it) => it.ref.split('-')[0] === words);
  return same.length === 1 ? same[0] : null;
}
