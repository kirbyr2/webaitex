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
    const pg = /^page=(\d+)(?:&|$)/i.exec(h);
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
