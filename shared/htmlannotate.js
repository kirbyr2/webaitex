// Source lines for the HTML reader: every start tag gets data-wl="<line>"
// (1-based line of its "<"; data-wle="<line>" of its ">" when they differ), so a selection, a rectangle or a click in the
// rendered page maps back to the source and a source line to the page.
// A small tokenizer: comments, doctype, processing instructions and the raw
// text of <script>, <style>, <textarea> and <title> are left alone.

const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'plaintext', 'noscript']);

export function annotateHtml(src) {
  const s = String(src || '');
  let out = '';
  let line = 1;
  let i = 0;
  let last = 0;
  const advance = (to) => { for (let k = i; k < to; k += 1) if (s.charCodeAt(k) === 10) line += 1; i = to; };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    advance(lt);
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); advance(e < 0 ? s.length : e + 3); continue; }
    if (s[i + 1] === '!' || s[i + 1] === '?') { const e = s.indexOf('>', i); advance(e < 0 ? s.length : e + 1); continue; }
    const m = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(s.slice(i, i + 64));
    if (!m) { advance(i + 1); continue; }
    const name = m[1].toLowerCase();
    const at = i + m[0].length;
    // The rest of the tag (quoted attribute values may contain ">").
    let k = at;
    let q = null;
    for (; k < s.length; k += 1) {
      const c = s[k];
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
    }
    const start = line;
    advance(Math.min(s.length, k + 1));
    // A start tag over several lines also records the line of its ">", where its text begins.
    out += s.slice(last, at) + ` data-wl="${start}"${line !== start ? ` data-wle="${line}"` : ''}`;
    last = at;
    if (RAW.has(name)) {
      const close = s.toLowerCase().indexOf(`</${name}`, i);
      advance(close < 0 ? s.length : close);
    }
  }
  return out + s.slice(last);
}

/**
 * The document the preview frame shows: the annotated source with a <base>
 * for relative resources and the reader's own styles, inserted at the start
 * of <head> (or of the document).
 */
export function previewDocument(src, { base, style = '' } = {}) {
  const annotated = annotateHtml(src);
  const inject = `<base href="${base.replace(/"/g, '&quot;')}"><style data-webaitex>${style}</style>`;
  const head = /<head\b[^>]*>/i.exec(annotated);
  if (head) return annotated.slice(0, head.index + head[0].length) + inject + annotated.slice(head.index + head[0].length);
  const html = /<html\b[^>]*>/i.exec(annotated);
  if (html) return `${annotated.slice(0, html.index + html[0].length)}<head>${inject}</head>${annotated.slice(html.index + html[0].length)}`;
  return `<!doctype html><head>${inject}</head>${annotated}`;
}
