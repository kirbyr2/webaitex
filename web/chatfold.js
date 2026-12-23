// What the chat folds by default (update37): the thinking segments of a turn
// that follow each other become one collapsed "Reasoning (N)", and requests
// answered automatically one after the other a collapsed summary with their
// counts. Pure.

/**
 * A reply's visible items, each run of reasoning as one
 * { reasoning: [items], key }; the rest as { item }.
 */
export function foldReasoning(items, visible = () => true) {
  const out = [];
  for (const it of items || []) {
    if (!it || !visible(it)) continue;
    if (it.kind !== 'reasoning') { out.push({ item: it }); continue; }
    if (!String(it.text || '').trim()) continue;
    const last = out[out.length - 1];
    if (last && last.reasoning) last.reasoning.push(it);
    else out.push({ reasoning: [it] });
  }
  return out;
}

/**
 * interleaveNotes' list with each run of two or more automatic answers in
 * the same mode as one { notes: [...] }; errors stay lines of their own.
 */
export function foldNotes(list) {
  const out = [];
  for (const x of list || []) {
    const last = out[out.length - 1];
    if (!x.note || x.note.type !== 'auto_answer' || !last) { out.push(x); continue; }
    const run = last.notes || (last.note && last.note.type === 'auto_answer' ? [last.note] : null);
    if (run && run[0].mode === x.note.mode) out[out.length - 1] = { notes: [...run, x.note] };
    else out.push(x);
  }
  return out;
}

/** How many of a run were allowed and denied. */
export const noteCounts = (notes) => {
  const allowed = notes.filter((n) => n.decision === 'allow').length;
  return { allowed, denied: notes.length - allowed };
};
