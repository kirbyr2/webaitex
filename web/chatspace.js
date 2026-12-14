// The chat's scroll space for the messages not loaded (update29): the scroll
// bar stands for the whole conversation from the start. The server sends an
// estimated height for every message; the heights measured while a message
// was shown are remembered and used instead, so a part loaded again or left
// again keeps its length and the thumb doesn't move.

export const FALLBACK_PX = 120;
const measuredByChat = new Map(); // chat key -> Map(seq -> px)

/** The remembered measured heights of a conversation (seq -> px). */
export function measuredOf(key) {
  let m = measuredByChat.get(key);
  if (!m) { m = new Map(); measuredByChat.set(key, m); }
  return m;
}

/** One message's height: measured, else estimated, else a fallback. */
export const heightOf = (seq, est, measured) => (measured && measured.has(seq) ? measured.get(seq) : (est && est[seq] > 0 ? est[seq] : FALLBACK_PX));

/** The space of messages [from, to). */
export function spaceOf(from, to, est, measured) {
  let px = 0;
  for (let s = Math.max(0, from); s < to; s += 1) px += heightOf(s, est, measured);
  return px;
}

/**
 * The message at `offset` px from the start of the conversation: { seq, into }
 * (into: px past that message's top). Past the end: the last message.
 */
export function seqAtOffset(offset, total, est, measured) {
  let y = 0;
  for (let s = 0; s < total; s += 1) {
    const h = heightOf(s, est, measured);
    if (offset < y + h) return { seq: s, into: Math.max(0, offset - y) };
    y += h;
  }
  return { seq: Math.max(0, total - 1), into: 0 };
}

/**
 * Where the view is relative to the loaded part: 'in' (it shows loaded
 * messages or is within `margin` px of them), 'near-top' / 'near-bottom'
 * (the placeholders above / below are within `margin`: load the next batch),
 * or 'deep-top' / 'deep-bottom' (only placeholders, farther than `margin`:
 * load the batch around the place instead). Arguments in px of the list's
 * content: the view's top and bottom, and the loaded part's top and bottom.
 */
export function viewPlace({ top, bottom, loadedTop, loadedBottom, margin, hasTop, hasBottom }) {
  if (hasTop && bottom < loadedTop - margin) return 'deep-top';
  if (hasBottom && top > loadedBottom + margin) return 'deep-bottom';
  if (hasTop && top < loadedTop + margin) return 'near-top';
  if (hasBottom && bottom > loadedBottom - margin) return 'near-bottom';
  return 'in';
}
