// Widen a source line range to whole display-math environments.
//
// TeX typesets a display (\[ … \], $$ … $$, equation, align, …) only once it
// has read the closing delimiter, so SyncTeX attributes almost every box of a
// displayed formula to the line of `\]` or `\end{…}`. A rectangle drawn over
// the formula therefore maps to that single line. This finds the display
// environment that the range touches and returns its full line range.

const ENVS = 'equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|math|dmath|dgroup|darray|subequations';
const BEGIN = new RegExp(`\\\\begin\\{(${ENVS})(\\*?)\\}`, 'g');
const END = new RegExp(`\\\\end\\{(${ENVS})(\\*?)\\}`, 'g');

/** Remove comments and verbatim-like escapes that would confuse delimiter scanning. */
function strip(line) {
  let out = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '\\') { out += line.slice(i, i + 2); i += 1; continue; }
    if (c === '%') break;
    out += c;
  }
  return out;
}

/** Display-math tokens of one line: [{ pos, type: 'open'|'close'|'toggle', kind }]. */
function tokens(line) {
  const s = strip(line);
  const found = [];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\') {
      if (s[i + 1] === '[') found.push({ pos: i, type: 'open', kind: '\\[' });
      else if (s[i + 1] === ']') found.push({ pos: i, type: 'close', kind: '\\[' });
      i += 1;
      continue;
    }
    if (s[i] === '$' && s[i + 1] === '$') { found.push({ pos: i, type: 'toggle', kind: '$$' }); i += 1; }
  }
  for (const m of s.matchAll(BEGIN)) found.push({ pos: m.index, type: 'open', kind: m[1] + m[2] });
  for (const m of s.matchAll(END)) found.push({ pos: m.index, type: 'close', kind: m[1] + m[2] });
  return found.sort((a, b) => a.pos - b.pos);
}

/**
 * lines: the file's lines from its first line (lines[0] is line `base`, which
 * should be 1 so that `$$` pairs are counted correctly). Returns { from, to }
 * widened to the outermost display environment it intersects, or the input
 * range when it touches none. Displays longer than `limit` lines are ignored.
 */
export function expandDisplayMath(lines, from, to, { base = 1, limit = 80 } = {}) {
  const last = base + lines.length - 1;
  const stack = []; // open environments: { kind, line }
  const spans = []; // closed outermost environments: { from, to }
  for (let n = base; n <= last; n += 1) {
    for (const tk of tokens(lines[n - base])) {
      if (tk.type === 'open') stack.push({ kind: tk.kind, line: n });
      else if (tk.type === 'close') {
        const i = stack.map((x) => x.kind).lastIndexOf(tk.kind);
        if (i >= 0) { const [o] = stack.splice(i); if (!stack.length) spans.push({ from: o.line, to: n }); }
      } else {
        const top = stack.length ? stack[stack.length - 1] : null;
        if (top && top.kind === '$$') { stack.pop(); if (!stack.length) spans.push({ from: top.line, to: n }); } else stack.push({ kind: '$$', line: n });
      }
    }
    if (n >= to && !stack.length) break;
  }
  let a = from;
  let b = to;
  for (const sp of spans) {
    if (sp.to - sp.from > limit) continue;
    if (sp.to >= a && sp.from <= b) { a = Math.min(a, sp.from); b = Math.max(b, sp.to); }
  }
  return { from: a, to: b };
}

/** Every outermost display-math environment of a file, in one pass: [{ from, to }] (lines); longer than `limit` lines: left out. */
export function allDisplays(lines, { base = 1, limit = 80 } = {}) {
  const stack = [];
  const spans = [];
  for (let n = base; n < base + lines.length; n += 1) {
    for (const tk of tokens(lines[n - base])) {
      if (tk.type === 'open') stack.push({ kind: tk.kind, line: n });
      else if (tk.type === 'close') {
        const i = stack.map((x) => x.kind).lastIndexOf(tk.kind);
        if (i >= 0) { const [o] = stack.splice(i); if (!stack.length) spans.push({ from: o.line, to: n }); }
      } else {
        const top = stack.length ? stack[stack.length - 1] : null;
        if (top && top.kind === '$$') { stack.pop(); if (!stack.length) spans.push({ from: top.line, to: n }); } else stack.push({ kind: '$$', line: n });
      }
    }
  }
  return spans.filter((sp) => sp.to - sp.from <= limit);
}
