// The target of a file link in the chat: "dir/a.tex:12-15", "/abs/b.md#L5-L9",
// "c.html#intro", "x.pdf#page=11", or a file URI of this server
// ("file:///abs/web/api.js#L56-L128", what Antigravity writes; update37).
// Pure, shared by the renderer, the click and the hover.

/** { path, line, endLine, anchor, page }, or null: not a file of the server (another scheme, a file URI of another host). */
export function parseFileRef(target) {
  let s = String(target || '').trim();
  let uri = false;
  const file = /^file:(?:\/\/([^/]*))?(\/.*)$/i.exec(s);
  if (file) {
    if (file[1] && !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(file[1])) return null;
    s = file[2];
    uri = true;
  } else try { s = decodeURI(s); } catch { /* keep */ }
  if (!s || /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(mailto|javascript|data|file):/i.test(s)) return null;
  let line = null;
  let endLine = null;
  let anchor = null;
  let page = null;
  const range = (a, b) => { line = Number(a); if (b && Number(b) > line) endLine = Number(b); };
  const hash = s.indexOf('#');
  if (hash >= 0) {
    const h = s.slice(hash + 1);
    s = s.slice(0, hash);
    const m = /^L(\d+)(?:C\d+)?(?:-L?(\d+))?/i.exec(h);
    const pg = /^page=(\d+)(?:-\d+)?(?:&|$)/i.exec(h);
    if (m && /^L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i.test(h)) range(m[1], m[2]); else if (pg && Number(pg[1]) > 0) page = Number(pg[1]); else if (h) anchor = h;
  }
  // A URI escapes its path whole ("%20", "%23"); undone after the fragment is off.
  if (uri) try { s = decodeURIComponent(s); } catch { /* keep */ }
  const lc = /:(\d+)(?::\d+)?(?:-(\d+))?$/.exec(s);
  if (lc && !line) { range(lc[1], lc[2]); s = s.slice(0, lc.index); }
  if (!s || s.includes('\0')) return null;
  return { path: s, line, endLine, anchor, page };
}

const normalize = (p) => {
  const out = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!out.length) return null; out.pop(); } else out.push(seg);
  }
  return out.join('/');
};

/** The repository-relative path, or null for a file outside the repository. */
export function repoRelative(p, repoPath, cwd = repoPath) {
  if (!repoPath) return null;
  const root = repoPath.replace(/\/+$/, '');
  let abs = p;
  if (abs.startsWith('~/')) return null;
  if (!abs.startsWith('/')) abs = `${(cwd || root).replace(/\/+$/, '')}/${abs}`;
  const n = normalize(abs);
  if (n == null) return null;
  const full = `/${n}`;
  if (full === root) return '.';
  return full.startsWith(`${root}/`) ? full.slice(root.length + 1) : null;
}

/** How many columns a text takes: a Chinese, Japanese or Korean character two. */
export const wide = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uff60\u{20000}-\u{3ffff}]/u.test(c) ? 2 : 1), 0);
/** A long file name shortened in the middle: its beginning, its ending and the extension stay ("frequency…estimate.tex"). */
export function shortName(name, max = 28) {
  if (wide(name) <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 9 ? name.slice(dot) : '';
  const chars = [...name.slice(0, name.length - ext.length)];
  const room = max - 1 - wide(ext);
  const take = (list, n) => { const out = []; let w = 0; for (const c of list) { w += wide(c); if (w > n) break; out.push(c); } return out; };
  const head = take(chars, Math.ceil(room / 2)).join('').replace(/[-_ .]+$/, '');
  const tail = take(chars.slice().reverse(), Math.floor(room / 2)).reverse().join('').replace(/^[-_ .]+/, '');
  return `${head}…${tail}${ext}`;
}

/**
 * How a link's label shows (update37): a label that is the target's path
 * with a line, a range or a PDF page (or the bare file name) shows only the
 * file name, shortened when long. null: a label in words, shown as it is.
 */
export function compactLabel(label, target) {
  const to = parseFileRef(target);
  const l = parseFileRef(String(label).trim());
  if (!to || !l || l.anchor || /\/$/.test(l.path)) return null;
  const base = (p) => p.split('/').pop();
  if (base(l.path) !== base(to.path)) return null;
  if (!l.line && !l.page && (l.path.includes('/') || shortName(l.path) === l.path)) return null;
  return shortName(base(l.path));
}

/** A Markdown link to a file: the file's name with its lines or page, the full target in angle brackets (update39). label: to name more than the target. */
export const fileLinkSource = (target, label = target) => `[${label.split('/').pop().replace(/[[\]\\]/g, '\\$&')}](<${target}>)`;

/** Text for one plain line (a conversation's title, a notification): links as their labels, those to file lines compact. */
export function plainLinks(text) {
  return String(text || '')
    .replace(/\[((?:\\.|[^\]\\\n])+)\]\((?:<([^<>\n]+)>|([^)\s]+))(?:\s+"[^\n]*?")?\)/g, (_, l, a, b) => { const label = l.replace(/\\([[\]\\])/g, '$1'); return compactLabel(label, a || b) || label; })
    // Cut off in the middle of its target.
    .replace(/\[((?:\\.|[^\]\\\n])+)\]\((?:<[^<>\n]*)?$/, (_, l) => { const label = l.replace(/\\([[\]\\])/g, '$1'); return compactLabel(label, label) || label; });
}
