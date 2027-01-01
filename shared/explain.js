// The interactive pages an agent writes for the reader (update46):
// .webaitex-local/explain/<name>.html. They are the only files of
// .webaitex-local/ that a link or an address opens, and the only HTML files
// that run their scripts as soon as they are opened. Any other HTML file with
// scripts has a Run button. Pure, shared by the server and the page.

export const LOCAL_NAME = '.webaitex-local';
export const EXPLAIN_DIR = `${LOCAL_NAME}/explain`;

const parts = (rel) => String(rel || '').split('/').filter((s) => s && s !== '.');

/** Whether a repository-relative path is such a page. */
export function isExplainPage(rel) {
  const p = parts(rel);
  return p.length > 2 && p[0] === LOCAL_NAME && p[1] === 'explain' && !p.includes('..') && !p.slice(2).includes(LOCAL_NAME) && /\.html?$/i.test(p[p.length - 1]);
}

/** Whether a path is WebAiTeX's own state, which no link and no address opens (a file system may ignore the case). */
export const isPrivatePath = (rel) => !isExplainPage(rel) && parts(rel).some((s) => s.toLowerCase() === LOCAL_NAME);

const JS_TYPES = /^(?:|module|text\/(?:java|ecma)script|application\/(?:java|ecma|x-java)script)$/i;

/** Whether an HTML file has scripts to run: script elements with code (no data blocks), handlers such as onclick, javascript: links. */
export function hasScripts(html) {
  const s = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of s.matchAll(/<script\b((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi)) {
    const type = /\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[1]);
    if (JS_TYPES.test(type ? (type[1] ?? type[2] ?? type[3]).split(';')[0].trim() : '')) return true;
  }
  const tags = s.replace(/<(script|style|textarea|title)\b[\s\S]*?<\/\1\s*>/gi, '');
  for (const m of tags.matchAll(/<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi)) {
    const bare = m[0].replace(/=\s*(?:"[^"]*"|'[^']*')/g, '="" ');
    if (/\son[a-z]+\s*=/i.test(bare) || /\s(?:href|action|formaction)\s*=\s*["']?\s*javascript:/i.test(m[0])) return true;
  }
  return false;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** An HTML file's title, as text on one line; '' without one. */
export function titleOf(html) {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(String(html || '').replace(/<!--[\s\S]*?-->/g, ''));
  if (!m) return '';
  return m[1].replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, d, x, n) => {
    const code = d ? Number(d) : x ? parseInt(x, 16) : 0;
    if (code) return code < 0x110000 ? String.fromCodePoint(code) : all;
    return n && ENTITIES[n.toLowerCase()] !== undefined ? ENTITIES[n.toLowerCase()] : all;
  }).replace(/\s+/g, ' ').trim().slice(0, 300);
}
