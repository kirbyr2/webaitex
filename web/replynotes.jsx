// Notes on agent replies.
//
// A reply is one assistant text of the native conversation: a Codex
// agentMessage item (codex/<threadId>/<turnId>/<itemId>) or a Claude Code
// assistant message (claude/<sessionId>/<messageId>); each id is URL-encoded
// on its own. Its prose blocks carry data-reply-ref. Positions are half-open
// UTF-16 offsets into the reply's visible text (#text=a-b, several ranges
// separated by ';', a point when a = b): the text of the rendered blocks in
// reading order, block boundaries as line breaks, code indentation kept and
// interface text (buttons, labels, MathML copies) left out. A typeset formula
// or a reference shown as the paper's number counts as its source (data-tex),
// whole: a Note quotes `By \eqref{eq:e}`, never "By (2.3)" (update35). The
// same mapping captures and resolves offsets.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { getState, setState, useStore } from './store.js';
import { t } from './i18n.js';
import { addNote, getDraft, openNoteAgent, chatTool, chatToolActionDone } from './actions.js';
import { usePreviewGestures, caretAt } from './gestures.js';
import { noteColor } from './pdf/PdfViewer.jsx';

const enc = encodeURIComponent;
const CONTEXT = 40;

/** The reply ref (without #text) of an assistant item, or null when its native ids are not known yet. */
export function replyBase(agent, sessionId, item) {
  if (!sessionId || !item || !item.id) return null;
  if (agent === 'codex') return item.turnId ? `codex/${enc(sessionId)}/${enc(item.turnId)}/${enc(item.id)}` : null;
  const msgId = String(item.id).split(':')[0];
  return msgId ? `claude/${enc(sessionId)}/${enc(msgId)}` : null;
}

export const chatDoc = (agent, sessionId) => `chat:${agent}:${sessionId}`;

const SKIP = 'button, [data-ui], .code-lang, .katex-mathml, .copy-btn, .md-copy, .reply-marker, .code-tools';
const BLOCK = new Set(['P', 'LI', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TR', 'TABLE', 'UL', 'OL', 'DIV', 'HR', 'DT', 'DD', 'FIGURE']);

/** The blocks of a reply in the list, in reading order. */
export function replyBlocks(root, base) {
  if (!root || !base) return [];
  return [...root.querySelectorAll('[data-reply-ref]')].filter((el) => el.dataset.replyRef === base);
}

/** The visible text of a reply and where each text node sits in it. */
export function replyText(blocks) {
  let text = '';
  const nodes = [];
  const brk = () => { if (text && !text.endsWith('\n')) text += '\n'; };
  blocks.forEach((b, i) => {
    if (i > 0) { brk(); text += '\n'; }
    const walk = (el) => {
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { if (n.nodeValue) { nodes.push({ node: n, start: text.length }); text += n.nodeValue; } continue; }
        if (n.nodeType !== 1 || n.matches(SKIP)) continue;
        if (n.tagName === 'BR') { text += '\n'; continue; }
        // A formula or a reference: its source, as one unit.
        if (n.dataset && n.dataset.tex != null) {
          const block = BLOCK.has(n.tagName);
          if (block) brk();
          nodes.push({ el: n, start: text.length, len: n.dataset.tex.length });
          text += n.dataset.tex;
          if (block) brk();
          continue;
        }
        const block = BLOCK.has(n.tagName);
        if (block) brk();
        walk(n);
        if (block) brk();
      }
    };
    walk(b);
  });
  return { text: text.replace(/\n+$/, ''), nodes };
}

const unitNode = (x) => x.node || x.el;
const unitLen = (x) => (x.node ? x.node.nodeValue.length : x.len);

/** The offset of a DOM position (text node + offset) in a reply text map, or null; end: the position ends a range. */
export function offsetOf(map, node, offset, end = false) {
  const hit = map.nodes.find((x) => x.node === node);
  if (hit) return hit.start + Math.min(offset, node.nodeValue.length);
  // Inside a formula or a reference: all of it.
  const unit = map.nodes.find((x) => x.el && (x.el === node || x.el.contains(node)));
  if (unit) return end ? unit.start + unit.len : unit.start;
  // An element position: the start of the first text node at or after it.
  if (node.nodeType === 1) {
    const child = node.childNodes[offset];
    for (const x of map.nodes) { const u = unitNode(x); if (child ? (child === u || child.contains(u) || (child.compareDocumentPosition(u) & 4)) : (node.compareDocumentPosition(u) & 4)) return x.start; }
    return map.text.length;
  }
  return null;
}

/** A DOM Range for [a, b) of a reply text map, or null. */
export function rangeOf(map, a, b) {
  const pos = (o, end) => {
    for (let i = 0; i < map.nodes.length; i += 1) {
      const x = map.nodes[i];
      const len = unitLen(x);
      if (o < x.start + len || (end && o === x.start + len) || i === map.nodes.length - 1) {
        if (x.el) {
          // A formula or a reference is selected whole.
          const parent = x.el.parentNode;
          const at = Array.prototype.indexOf.call(parent.childNodes, x.el);
          return { node: parent, offset: end && o > x.start ? at + 1 : at };
        }
        if (o < x.start) return { node: x.node, offset: 0 };
        return { node: x.node, offset: Math.max(0, Math.min(len, o - x.start)) };
      }
    }
    return null;
  };
  const s = pos(a, false);
  const e = pos(b, true);
  if (!s || !e) return null;
  const r = document.createRange();
  try { r.setStart(s.node, s.offset); r.setEnd(e.node, e.offset); } catch { return null; }
  return r;
}

const parseRanges = (ref) => {
  const m = /#text=([\d;-]+)$/.exec(ref || '');
  if (!m) return [];
  return m[1].split(';').map((x) => x.split('-').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
};
export const refWithRanges = (base, ranges) => `${base}#text=${ranges.map(([a, b]) => `${a}-${b}`).join(';')}`;

function quoteOf(text, ranges, kind) {
  if (kind === 'point') {
    const a = ranges[0][0];
    return { quote: '', before: text.slice(Math.max(0, a - CONTEXT), a).replace(/^\S*\s/, ''), after: text.slice(a, a + CONTEXT).replace(/\s\S*$/, '') };
  }
  const quote = ranges.map(([a, b]) => text.slice(a, b)).join('\n');
  const a = ranges[0][0];
  const b = ranges[ranges.length - 1][1];
  return { quote, before: text.slice(Math.max(0, a - CONTEXT), a), after: text.slice(b, b + CONTEXT) };
}

/**
 * Where a reply Note's passage is now: { ranges, status } with status
 * 'ok' (offsets verified against the quotation), 'moved' (found again by its
 * quotation and context, uniquely) or 'unresolved'.
 */
export function resolveReply(map, reply, kind) {
  const ranges = (reply.ranges && reply.ranges.length ? reply.ranges : parseRanges(reply.ref)) || [];
  const text = map.text;
  const check = (rs) => {
    if (!rs.length) return false;
    if (kind === 'point') {
      const a = rs[0][0];
      return text.slice(Math.max(0, a - (reply.before || '').length), a) === (reply.before || '') && text.slice(a, a + (reply.after || '').length) === (reply.after || '');
    }
    return rs.map(([a, b]) => text.slice(a, b)).join('\n') === (reply.quote || '');
  };
  if (check(ranges)) return { ranges, status: 'ok' };
  // Search this reply only, by the quotation with its context.
  const needle = kind === 'point' ? `${reply.before || ''}${reply.after || ''}` : (reply.quote || '').split('\n')[0];
  if (!needle) return { ranges: [], status: 'unresolved' };
  const hits = [];
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) hits.push(i);
  let pick = hits.length === 1 ? hits[0] : null;
  if (hits.length > 1 && kind !== 'point') {
    const ctx = hits.filter((i) => text.slice(Math.max(0, i - (reply.before || '').length), i) === (reply.before || ''));
    if (ctx.length === 1) pick = ctx[0];
  }
  if (pick == null) return { ranges: [], status: 'unresolved' };
  if (kind === 'point') { const a = pick + (reply.before || '').length; return { ranges: [[a, a]], status: 'moved' }; }
  if (ranges.length <= 1) return { ranges: [[pick, pick + (reply.quote || '').length]], status: 'moved' };
  return { ranges: [[pick, pick + needle.length]], status: 'moved' };
}

/** Create a Note on a reply in the selected draft and focus its comment. */
function addReplyNote(agent, sessionId, base, kind, ranges, map) {
  const q = quoteOf(map.text, ranges, kind);
  const ref = refWithRanges(base, ranges);
  const quote = kind === 'point' ? `${q.before}▏${q.after}` : q.quote;
  if (kind !== 'point' && !quote.trim()) return null;
  const id = addNote(chatDoc(agent, sessionId), {
    kind, quote, origin: 'reply',
    reply: { agent, sessionId, ref, base, ranges, quote: kind === 'point' ? '' : q.quote, before: q.before, after: q.after },
  });
  window.getSelection()?.removeAllRanges();
  setState({ popupNoteId: null, activeNoteId: id, focusCardId: id });
  // A temporary chat tool gives way to the pinned one after one Note (update36).
  chatToolActionDone(agent, sessionId);
  return id;
}

const blockOf = (el) => (el && el.closest ? el.closest('[data-reply-ref]') : null);

/**
 * Pointer-mode gestures on the replies of a chat list: middle/right click on
 * a selection quotes it; elsewhere a point with context; middle-drag selects
 * text, right-drag quotes the text inside a rectangle. One reply at a time.
 * The chat's own tool (update36): with Text Note a left drag quotes the text,
 * with Rectangle Note it draws the box, and a click on plain text marks a
 * point (the list shows the document's cursors for them: chatToolClass).
 */
export function useReplyGestures(listRef, agent, sessionId) {
  const rubber = useRef(null);
  const anchorBlock = useRef(null);
  const ctx = () => ({ base: anchorBlock.current && anchorBlock.current.dataset.replyRef });
  usePreviewGestures(listRef, {
    active: () => !!sessionId,
    tool: () => { const x = chatTool(getState(), agent, sessionId).tool; return x === 'normal' ? null : x; },
    accept: (target) => !!blockOf(target) && !target.closest('button, input, textarea, .tool-item, pre.out, .reply-marker'),
    textUpdate: (anchor, x, y) => {
      const block = anchor && blockOf(anchor.node.parentElement);
      anchorBlock.current = block;
      if (!block) return;
      const base = block.dataset.replyRef;
      const blocks = replyBlocks(listRef.current, base);
      const root = blocks.find((b) => b.contains(document.elementFromPoint(x, y))) || block;
      const focus = caretAt(root, x, y);
      if (!focus) return;
      try { window.getSelection().setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset); } catch { /* outside */ }
    },
    textCommit: () => {
      const sel = window.getSelection();
      const base = ctx().base;
      if (!sel || sel.isCollapsed || !base) return;
      const map = replyText(replyBlocks(listRef.current, base));
      const r = sel.getRangeAt(0);
      let a = offsetOf(map, r.startContainer, r.startOffset);
      let b = offsetOf(map, r.endContainer, r.endOffset, true);
      if (a == null || b == null) return;
      if (a > b) [a, b] = [b, a];
      addReplyNote(agent, sessionId, base, 'text', [[a, b]], map);
    },
    rectUpdate: (down, x, y) => {
      const block = blockOf(document.elementFromPoint(down.x0, down.y0));
      anchorBlock.current = block;
      if (!rubber.current) { rubber.current = document.createElement('div'); rubber.current.className = 'reply-rubber'; document.body.appendChild(rubber.current); }
      const l = Math.min(down.x0, x); const tp = Math.min(down.y0, y);
      Object.assign(rubber.current.style, { left: `${l}px`, top: `${tp}px`, width: `${Math.abs(x - down.x0)}px`, height: `${Math.abs(y - down.y0)}px` });
    },
    rectCommit: (down, x, y) => {
      if (rubber.current) { rubber.current.remove(); rubber.current = null; }
      const base = ctx().base;
      if (!base) return;
      const box = { l: Math.min(down.x0, x), r: Math.max(down.x0, x), t: Math.min(down.y0, y), b: Math.max(down.y0, y) };
      const map = replyText(replyBlocks(listRef.current, base));
      const ranges = [];
      const range = document.createRange();
      for (const { node, el, start, len } of map.nodes) {
        if (el) {
          // A formula or a reference inside the box: its whole source.
          const nb = el.getBoundingClientRect();
          const cx = (nb.left + nb.right) / 2; const cy = (nb.top + nb.bottom) / 2;
          if (cx < box.l || cx > box.r || cy < box.t || cy > box.b) continue;
          const last = ranges[ranges.length - 1];
          if (last && last[1] === start) last[1] = start + len; else ranges.push([start, start + len]);
          continue;
        }
        range.selectNodeContents(node);
        const nb = range.getBoundingClientRect();
        if (nb.right < box.l || nb.left > box.r || nb.bottom < box.t || nb.top > box.b) continue;
        for (let i = 0; i < node.nodeValue.length; i += 1) {
          range.setStart(node, i); range.setEnd(node, i + 1);
          const c = range.getBoundingClientRect();
          const cx = (c.left + c.right) / 2; const cy = (c.top + c.bottom) / 2;
          if (cx < box.l || cx > box.r || cy < box.t || cy > box.b) continue;
          const o = start + i;
          const last = ranges[ranges.length - 1];
          if (last && last[1] === o) last[1] = o + 1; else ranges.push([o, o + 1]);
        }
      }
      // Trim whitespace at the range edges and drop empty ones.
      const clean = ranges.map(([a, b]) => { while (a < b && /\s/.test(map.text[a])) a += 1; while (b > a && /\s/.test(map.text[b - 1])) b -= 1; return [a, b]; }).filter(([a, b]) => b > a);
      if (clean.length) addReplyNote(agent, sessionId, base, 'rect', clean, map);
    },
    cancel: () => { if (rubber.current) { rubber.current.remove(); rubber.current = null; } },
    note: (e, { inSelection }) => {
      // Under pointer capture the release targets the list: hit-test the point.
      const hit = blockOf(e.target) ? e.target : document.elementFromPoint(e.clientX, e.clientY);
      const block = blockOf(hit);
      if (!block) return;
      const base = block.dataset.replyRef;
      const map = replyText(replyBlocks(listRef.current, base));
      const sel = window.getSelection();
      if (inSelection && sel && !sel.isCollapsed) {
        const r = sel.getRangeAt(0);
        let a = offsetOf(map, r.startContainer, r.startOffset);
        let b = offsetOf(map, r.endContainer, r.endOffset, true);
        if (a != null && b != null) { if (a > b) [a, b] = [b, a]; addReplyNote(agent, sessionId, base, 'text', [[a, b]], map); return; }
      }
      // A middle-click on a file link without a selection opens the file (in the background).
      if (hit.closest && hit.closest('a.file-ref')) return;
      const c = caretAt(block, e.clientX, e.clientY);
      const o = c ? offsetOf(map, c.node, c.offset) : null;
      if (o == null) return;
      addReplyNote(agent, sessionId, base, 'point', [[o, o]], map);
    },
  });
}

/** The chat list's class for its tool's cursors (update36). */
export function useChatToolClass(agent, sessionId) {
  const tool = useStore((s) => chatTool(s, agent, sessionId).tool);
  return sessionId && tool !== 'normal' ? `chat-tool-${tool}` : '';
}

/**
 * Highlights and numbers of the selected draft's reply Notes over the chat
 * list. Clicking a number or a highlighted passage opens its Note card.
 */
export function ReplyMarkers({ listRef, agent, sessionId, version }) {
  const notes = useStore((s) => getDraft(s).notes);
  const mine = notes.filter((n) => n.reply && n.reply.agent === agent && n.reply.sessionId === sessionId);
  const [boxes, setBoxes] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setTick((x) => x + 1));
    ro.observe(el);
    const inner = el.firstElementChild;
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [listRef.current]);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || !mine.length) { if (boxes.length) setBoxes([]); return; }
    const lr = el.getBoundingClientRect();
    const out = [];
    for (const n of mine) {
      const blocks = replyBlocks(el, n.reply.base);
      if (!blocks.length) continue;
      const map = replyText(blocks);
      const res = resolveReply(map, n.reply, n.kind);
      const rects = [];
      for (const [a, b] of res.ranges) {
        const r = rangeOf(map, a, b);
        if (!r) continue;
        if (a === b) { const c = r.getBoundingClientRect(); rects.push({ l: c.left, t: c.top, w: 2, h: Math.max(14, c.height), caret: true }); continue; }
        for (const c of r.getClientRects()) if (c.width > 0.5) rects.push({ l: c.left, t: c.top, w: c.width, h: c.height });
      }
      const first = rects[0] || (() => { const c = blocks[0].getBoundingClientRect(); return { l: c.left, t: c.top, w: 0, h: 16 }; })();
      out.push({
        id: n.id, num: n.num, status: res.status, color: noteColor(n.num),
        rects: rects.map((r) => ({ ...r, l: r.l - lr.left + el.scrollLeft, t: r.t - lr.top + el.scrollTop })),
        badge: { t: first.t - lr.top + el.scrollTop, l: blocks[0].getBoundingClientRect().left - lr.left + el.scrollLeft - 20 },
      });
    }
    const key = JSON.stringify(out);
    if (key !== JSON.stringify(boxes)) setBoxes(out);
  });
  useEffect(() => {
    // A click on a highlighted passage opens its Note (a plain click, not a selection).
    const el = listRef.current;
    if (!el) return undefined;
    const click = (e) => {
      if (e.button !== 0 || !window.getSelection().isCollapsed) return;
      const lr = el.getBoundingClientRect();
      const x = e.clientX - lr.left + el.scrollLeft; const y = e.clientY - lr.top + el.scrollTop;
      const hit = boxes.find((b) => b.rects.some((r) => x >= r.l - 2 && x <= r.l + r.w + 2 && y >= r.t - 2 && y <= r.t + r.h + 2));
      if (hit) openNoteCard(hit.id);
    };
    el.addEventListener('click', click);
    return () => el.removeEventListener('click', click);
  }, [boxes]);
  void version; void tick;
  if (!boxes.length) return null;
  return (
    <div class="reply-markers" aria-hidden="false">
      {boxes.map((b) => [
        ...b.rects.map((r, i) => <div key={`${b.id}-${i}`} class={`reply-hl ${r.caret ? 'caret' : ''}`} style={{ left: `${r.l}px`, top: `${r.t}px`, width: `${r.w}px`, height: `${r.h}px`, '--note-color': b.color }} />),
        <button key={`${b.id}-n`} class={`reply-marker ${b.status}`} data-note-id={b.id} style={{ left: `${Math.max(0, b.badge.l)}px`, top: `${b.badge.t}px`, background: b.color }}
          title={b.status === 'unresolved' ? t('The location of this Note cannot be uniquely resolved in the reply') : t('Open Note {n}', { n: b.num })}
          onClick={(e) => { e.stopPropagation(); openNoteCard(b.id); }}>{b.num}</button>,
      ])}
    </div>
  );
}

/** Open and focus a Note's card above the composer (the sole editor location). */
export function openNoteCard(id) {
  openNoteAgent();
  setState({ activeNoteId: id, focusCardId: id, popupNoteId: null });
}

/** The draft card's location label: open the original conversation at the annotation. */
export async function openReplyAnnotation(note) {
  const { selectConversation, activeTab, loadAround, chatKey } = await import('./actions.js');
  const r = note.reply;
  setState({ activity: r.agent, lastAgent: r.agent, activeNoteId: note.id });
  selectConversation(r.agent, activeTab(), r.sessionId);
  // The reply's native id (Claude Code: the message; Codex: the item): a window around it when it isn't loaded (update28).
  const ids = String(r.base || '').split('/').slice(2).map(decodeURIComponent);
  const target = ids[ids.length - 1] || null;
  let around = false;
  // Wait for the conversation to render, then bring the passage into view.
  for (let i = 0; i < 60; i += 1) {
    await new Promise((res) => setTimeout(res, 100));
    const list = document.querySelector('.agent-panel .messages');
    let blocks = list ? replyBlocks(list, r.base) : [];
    const chat = getState().chats[chatKey(r.agent, r.sessionId)];
    if (!blocks.length && !around && target && chat && !chat.loading) {
      around = true;
      try { await loadAround(r.agent, r.sessionId, { target }); } catch { /* the passage stays unresolved */ }
      continue;
    }
    // Sections that hide it (tool output, folded quotes) open.
    if (!blocks.length && list) {
      const msg = [...list.querySelectorAll('.msg')].find((m) => m.querySelector(`[data-reply-ref="${CSS.escape(r.base)}"]`));
      if (msg) { for (const d of msg.querySelectorAll('details:not([open])')) d.open = true; blocks = replyBlocks(list, r.base); }
    }
    if (!blocks.length) continue;
    const map = replyText(blocks);
    const res = resolveReply(map, r, note.kind);
    const range = res.ranges.length ? rangeOf(map, res.ranges[0][0], res.ranges[0][1]) : null;
    const target = range ? range.getBoundingClientRect() : blocks[0].getBoundingClientRect();
    const lr = list.getBoundingClientRect();
    list.scrollTop += target.top - lr.top - lr.height / 3;
    return res.status;
  }
  return 'unresolved';
}

/** The hover preview of a reply Note's passage: context before, the passage, context after. */
export function replyPreviewText(note) {
  const r = note.reply || {};
  const mid = note.kind === 'point' ? '▏' : `«${r.quote || note.quote || ''}»`;
  return `…${r.before || ''}${mid}${r.after || ''}…`;
}

void getState;
