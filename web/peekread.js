// What scrolling in a hover preview shows (peek.js): the document around the
// excerpt, as one element that may grow at both ends while it is read. A
// reading: { el, at(y) (where the excerpt's y is in it), start() (where the
// passage begins), width, left(x), edge, near(view), more(direction), close() }.

// ---- the place kept while something above it changes its height

const childAt = (el, y) => {
  const list = el.children;
  let a = 0; let b = list.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (list[m].offsetTop <= y) a = m; else b = m - 1; }
  return list[a] || null;
};
/** Remember what is at the top of the view. */
export function pin(view, read) {
  const at = childAt(read.el, view.scrollTop);
  read.pinned = at && { el: at, off: at.offsetTop - view.scrollTop };
}
/** Put it back there. */
export function hold(view, read) {
  const p = read.pinned;
  if (!p || !p.el.isConnected) return;
  const d = p.el.offsetTop - view.scrollTop - p.off;
  if (Math.abs(d) >= 1) view.scrollTop += d;
}

// ---- contents that load on the way

const AHEAD = 1200; // px ready above and below what is seen

/**
 * Blocks added before and after a first one. more(direction, block) → the
 * next block's element, or null at the end; seen(view): after each scroll.
 */
export function strip({ first, more, className = '' }) {
  const el = document.createElement('div');
  el.className = `peek-strip ${className}`;
  el.append(first);
  let seen = null; // the view it is read in
  const ends = { [-1]: false, 1: false };
  const busy = { [-1]: null, 1: null };
  let closed = false;
  const add = (dir) => {
    if (ends[dir] || busy[dir] || closed) return busy[dir];
    busy[dir] = Promise.resolve(more(dir, dir < 0 ? el.firstElementChild : el.lastElementChild)).catch(() => null).then((b) => {
      busy[dir] = null;
      if (closed) return;
      if (!b) { ends[dir] = true; return; }
      if (dir < 0) el.prepend(b); else el.append(b);
      if (seen) { hold(seen, me); me.near(seen); }
    });
    return busy[dir];
  };
  const me = {
    el,
    more: (dir) => !ends[dir],
    /** Load until enough is ready around the view. */
    near(view) {
      seen = view;
      const over = view.scrollTop; const under = el.offsetHeight - view.scrollTop - view.clientHeight;
      if (over < AHEAD) add(-1);
      if (under < AHEAD) add(1);
    },
    /** So much on either side before it is shown (it stands nowhere yet: counted in blocks). */
    async ready(blocks = 1) { for (let i = 0; i < blocks; i += 1) await Promise.all([add(1), add(-1)]); },
    close() { closed = true; },
  };
  return me;
}

// ---- text and code

const CHUNK = 200; // lines
const AROUND = 80; // lines looked at for the width
export const preWidth = (lines, from, to) => Math.min(110, Math.max(20, ...lines.slice(Math.max(0, from - AROUND), to + AROUND).map((l) => l.replace(/\t/g, '        ').length)) + 1);

/**
 * A text file from line `line` (1-based) of the excerpt on; mark: [first,
 * last] lines. The excerpt is a <pre> of the same lines and width.
 */
export function textReading(text, { line, mark, pre: excerpt }) {
  const lines = text.split('\n');
  const chunk = (a) => { // the lines from a (0-based, a multiple of CHUNK)
    if (a < 0 || a >= lines.length) return null;
    const pre = document.createElement('pre');
    pre.className = excerpt.className;
    pre.dataset.from = a;
    const b = Math.min(lines.length, a + CHUNK);
    const say = (p, q) => (q > p ? `${lines.slice(p, q).join('\n')}\n` : '');
    const m0 = Math.max(a, mark ? mark[0] - 1 : b); const m1 = Math.min(b, mark ? mark[1] : b);
    pre.append(say(a, m1 > m0 ? m0 : b));
    if (m1 > m0) { const s = document.createElement('span'); s.className = 'peek-mark'; s.textContent = say(m0, m1); pre.append(s, say(m1, b)); }
    return pre;
  };
  const from = Math.max(0, Math.min(lines.length, line) - 1);
  const base = from - (from % CHUNK);
  const s = strip({ first: chunk(base), more: (dir, el) => chunk(Number(el.dataset.from) + dir * CHUNK), className: 'peek-text' });
  const top = () => { // where the excerpt's first line is
    const pre = s.el.querySelector(`[data-from="${base}"]`);
    let k = lines.slice(base, from).join('\n').length + (from > base ? 1 : 0);
    const w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (k < n.length) {
        const r = document.createRange();
        r.setStart(n, k); r.setEnd(n, k + 1);
        const b = r.getClientRects()[0] || pre.getBoundingClientRect();
        return b.top - s.el.getBoundingClientRect().top;
      }
      k -= n.length;
    }
    return pre.offsetTop + pre.offsetHeight;
  };
  let offset = 0;
  return s.ready().then(() => Object.assign(s, { before: () => { offset = lineTop(excerpt) - excerpt.parentElement.getBoundingClientRect().top + excerpt.parentElement.scrollTop; }, at: (y) => top() + y - offset, start: () => Math.max(0, top() - 6) }));
}
/** Where a <pre>'s first line of text is. */
function lineTop(pre) {
  const n = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT).nextNode();
  if (!n || !n.length) return pre.getBoundingClientRect().top;
  const r = document.createRange();
  r.setStart(n, 0); r.setEnd(n, 1);
  return (r.getClientRects()[0] || pre.getBoundingClientRect()).top;
}

// ---- a rendered page, shown whole from the start

/**
 * A whole rendered document standing in the view, scrolled to `target`: the
 * excerpt is what is seen of it. height: the most of it seen at first; until:
 * the element the excerpt ends with.
 */
export function wholeReading(view, el, target, { height, until = null, marks = [target] }) {
  el.classList.add('peek-whole');
  el.setAttribute('inert', '');
  view.classList.add('peek-view');
  view.replaceChildren(el);
  for (const m of marks) m?.classList.add('peek-mark');
  const y = (n) => n.getBoundingClientRect().top - el.getBoundingClientRect().top;
  const start = () => (target ? Math.max(0, y(target)) : 0);
  const show = () => {
    const end = until ? y(until) + until.getBoundingClientRect().height : el.offsetHeight;
    view.style.height = `${Math.max(24, Math.min(height, end - start()))}px`;
    view.scrollTop = start();
  };
  return { el, show, at: (v) => v, start };
}

/** A whole reply around a passage marked in both, the excerpt's and the reply's first mark at one height. */
export function passageReading(el, excerpt) {
  const top = (e, view) => { const m = e.querySelector('mark, .marked'); return m ? (m.getClientRects()[0] || m.getBoundingClientRect()).top - view.getBoundingClientRect().top + view.scrollTop : 0; };
  let offset = 0;
  return { el, before: (view) => { offset = top(excerpt, view); }, at: (y, view) => top(el, view) + y - offset };
}
