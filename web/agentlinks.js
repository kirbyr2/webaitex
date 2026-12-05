// Send to Claude / Send to Codex (the file tree's menu): files and folders
// reach an agent as Markdown links in the prompt text (the agent APIs take no
// files; the agent reads them with its own tools). Pure, so it can be tested
// without a browser.

/** Characters that would end or break a Markdown link destination. */
const BREAKS = /[\s()<>[\]\\]/;

/**
 * One item as `[name](path)`, the path relative to the conversation's working
 * directory (`cwd`); outside it, absolute. Folders end with `/`. A path with
 * spaces, parentheses or similar uses the angle-bracket form.
 *   item: { path (repository-relative), isDir }
 */
export function agentLink(item, { repo, cwd = repo }) {
  const root = String(repo).replace(/\/+$/, '');
  const abs = item.path === '.' || item.path === '' ? root : `${root}/${item.path.replace(/^\/+|\/+$/g, '')}`;
  const base = String(cwd || root).replace(/\/+$/, '');
  let p;
  if (abs === base) p = '.';
  else if (abs.startsWith(`${base}/`)) p = abs.slice(base.length + 1);
  else p = abs;
  const name = abs.split('/').pop() || abs;
  const label = (item.isDir ? `${name}/` : name).replace(/([[\]\\])/g, '\\$1');
  let dest = item.isDir ? `${p.replace(/\/+$/, '')}/` : p;
  if (BREAKS.test(dest)) dest = `<${dest.replace(/</g, '%3C').replace(/>/g, '%3E')}>`;
  return `[${label}](${dest})`;
}

/** Several items, separated by spaces. */
export function agentLinks(items, ctx) {
  return items.map((it) => agentLink(it, ctx)).join(' ');
}

/**
 * Insert `text` into `value` at [start, end) (replacing a selection), with a
 * space on either side where it would otherwise touch other text.
 * Returns { value, caret } (caret: after the inserted text).
 */
export function insertAt(value, start, end, text) {
  const v = String(value || '');
  const a = Math.max(0, Math.min(start == null ? v.length : start, v.length));
  const b = Math.max(a, Math.min(end == null ? a : end, v.length));
  const before = v.slice(0, a);
  const after = v.slice(b);
  const pre = before && !/\s$/.test(before) ? ' ' : '';
  const post = after && !/^\s/.test(after) ? ' ' : '';
  const out = `${before}${pre}${text}${post}${after}`;
  return { value: out, caret: before.length + pre.length + text.length };
}

/** Append after existing text, separated by a space. */
export function appendText(value, text) {
  const v = String(value || '').replace(/\s+$/, '');
  return v ? { value: `${v} ${text}`, caret: v.length + 1 + text.length } : { value: text, caret: text.length };
}

/**
 * Where the links go: the remembered field when it belongs to this agent and
 * the current draft, else the end of the Prompt.
 *   remembered: { agent, draftId, kind: 'prompt' | 'note', noteId, start, end } | null
 */
export function insertionTarget(remembered, { agent, draftId, noteExists = () => true }) {
  if (remembered && remembered.agent === agent && remembered.draftId === draftId) {
    if (remembered.kind === 'prompt') return { kind: 'prompt', start: remembered.start, end: remembered.end };
    if (remembered.kind === 'note' && remembered.noteId && noteExists(remembered.noteId)) return { kind: 'note', noteId: remembered.noteId, start: remembered.start, end: remembered.end };
  }
  return { kind: 'append' };
}
