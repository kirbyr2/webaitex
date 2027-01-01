// How long a chat message shows by default, in lines (update31): the weight
// that shares out the navigation rail between the turns of a conversation.
// Only the rail uses it, so a rough figure does no harm: text by its length,
// one line for each collapsed tool call or output, a fixed number of lines
// for an image, at least one line per message. Shared by the server (the
// rail's index) and the browser (messages shown since the index).

export const LINE_CHARS = 70; // characters per line in a sidebar of usual width
export const IMAGE_LINES = 10;

/** The lines a text takes: each line by its length, an empty one half a line. */
export function textLines(s) {
  if (typeof s !== 'string' || !s) return 0;
  let n = 0;
  for (const line of s.split('\n')) n += line.trim() ? Math.ceil(line.length / LINE_CHARS) : 0.5;
  return n;
}

const TEXT_KINDS = new Set(['assistant', 'error', 'plan', 'question']);

/** One message's weight in lines (at least 1). */
export function messageWeight(m) {
  if (!m) return 1;
  let n = 0;
  if (m.role === 'user') {
    let text = typeof m.text === 'string' ? m.text : '';
    const parts = Array.isArray(m.parts) ? m.parts : [];
    if (!text) text = parts.filter((p) => p && p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n');
    n = textLines(text) + parts.filter((p) => p && p.type === 'image').length * IMAGE_LINES + parts.filter((p) => p && p.type === 'audio').length * 2;
  } else if (Array.isArray(m.items)) {
    for (const it of m.items) {
      if (!it) continue;
      if (it.kind === 'image') n += IMAGE_LINES;
      else if (TEXT_KINDS.has(it.kind) && typeof it.text === 'string') n += Math.max(1, textLines(it.text));
      else n += 1; // a tool call, a command, reasoning, a notice: one collapsed line
    }
  } else n = textLines(m.text);
  return Math.max(1, Math.ceil(n));
}
