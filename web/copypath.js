// The text "Copy path" and "Copy relative path" put on the clipboard
// (update26): plain paths, one per line, no quotes and no trailing slash, the
// same paths the rows' tooltips show.

/** A path without a trailing slash ("/" stays "/"). */
const bare = (p) => { const s = String(p || ''); return s.length > 1 ? s.replace(/\/+$/, '') || '/' : s; };

/**
 * The clipboard text for `paths`, one per line. With `root` (a repository's
 * absolute path) the paths are relative to it and are made absolute; without,
 * they are copied as they are (absolute paths, or relative ones for "Copy
 * relative path").
 */
export function pathsText(paths, root = null) {
  const abs = (p) => {
    if (root == null) return p;
    const r = bare(root);
    const rel = String(p || '').replace(/^\.?\/+/, '');
    if (!rel || rel === '.') return r;
    return `${r === '/' ? '' : r}/${rel}`;
  };
  return (paths || []).map((p) => bare(abs(p))).join('\n');
}
