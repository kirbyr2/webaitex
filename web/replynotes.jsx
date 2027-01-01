// Notes on agent replies.
//
// A reply is one assistant text of the native conversation: a Codex
// agentMessage item (codex/<threadId>/<turnId>/<itemId>), a Claude Code
// assistant message (claude/<sessionId>/<messageId>) or a text of
// Antigravity's, by the name the server gives it
// (antigravity/<sessionId>/<name>, server/agents/replynames.js); see
// shared/replyref.js. Its prose blocks carry data-reply-ref. Positions are half-open
// UTF-16 offsets into the reply's visible text (#text=a-b, several ranges
// separated by ';', a point when a = b): the text of the rendered blocks in
// reading order, block boundaries as line breaks, code indentation kept and
// interface text (buttons, labels, MathML copies) left out. A typeset formula
// or a reference shown as the paper's number counts as its source (data-tex),
// whole: a Note quotes `By \eqref{eq:e}`, never "By (2.3)" (update35). The
// same mapping captures and resolves offsets. So is a Mermaid diagram while it
// is drawn (update40): its text is its code's, as when its source is shown.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { getState, setState, useStore } from './store.js';
import { t } from './i18n.js';
import { addNote, updateNote, getDraft, openNoteAgent, chatTool, chatToolActionDone, chatKey, currentConversation, selectConversation, loadAround, toast } from './actions.js';
import { parseReplyRef, replyRef, refWithRanges, rangesOf, sentencesAround } from '../shared/replyref.js';
import { conversationTitle } from './replylabel.js';
import { findReply } from './replystatus.js';
import { renderMarkdown } from './markdown.js';
import { leaveChat } from './mobile/chattrail.js';
import { chatList, chatLoaded, frames, settleChat } from './chatplace.js';
import { usePreviewGestures, caretAt } from './gestures.js';
import { noteColor } from './pdf/PdfViewer.jsx';
import { DRAWN, diagramSource, drawingOf } from './diagramblock.js';
import { unfoldIn } from './marknotes.js';

const CONTEXT = 40;

/** The reply ref (without #text) of an assistant item, or null when its native ids are not known yet. */
export function replyBase(agent, sessionId, item) {
  if (!sessionId || !item || !item.id) return null;
  if (agent === 'codex') return item.turnId ? replyRef(agent, sessionId, [item.turnId, item.id]) : null;
  if (agent === 'antigravity') return item.ref ? replyRef(agent, sessionId, [item.ref]) : null;
  const msgId = String(item.id).split(':')[0];
  return msgId ? replyRef(agent, sessionId, [msgId]) : null;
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
        // A formula, a reference or a drawn diagram: its source, as one unit.
        const diagram = n.matches(DRAWN);
        if (diagram || (n.dataset && n.dataset.tex != null)) {
          const source = diagram ? diagramSource(n) : n.dataset.tex;
          const block = BLOCK.has(n.tagName);
          if (block) brk();
          nodes.push({ el: n, start: text.length, len: source.length });
          text += source;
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
  const ranges = (reply.ranges && reply.ranges.length ? reply.ranges : rangesOf(reply.ref)) || [];
  const text = map.text;
  // (A link in a message has the places only.)
  if (reply.quote == null) return ranges.length && ranges.every(([, b]) => b <= text.length) ? { ranges, status: 'ok' } : { ranges: [], status: 'unresolved' };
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
    reply: { agent, sessionId, ref, base, ranges, quote: kind === 'point' ? '' : q.quote, before: q.before, after: q.after, title: conversationTitle(agent, sessionId) },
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
          // (A diagram the box touches.)
          const diagram = el.matches(DRAWN);
          const nb = (diagram ? drawingOf(el) : el).getBoundingClientRect();
          const cx = (nb.left + nb.right) / 2; const cy = (nb.top + nb.bottom) / 2;
          if (diagram ? nb.right < box.l || nb.left > box.r || nb.bottom < box.t || nb.top > box.b : cx < box.l || cx > box.r || cy < box.t || cy > box.b) continue;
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
  const flash = useStore((s) => (s.replyFlash && s.replyFlash.agent === agent && s.replyFlash.sessionId === sessionId ? s.replyFlash : null));
  // A passage just gone to (goToReply) is drawn like a Note's, without a number, for a moment.
  const mine = [...notes.filter((n) => n.reply && n.reply.agent === agent && n.reply.sessionId === sessionId), ...(flash ? [{ id: 'flash', flash: true, kind: flash.kind, reply: flash.reply }] : [])];
  const [boxes, setBoxes] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const el = listRef.current;
    if (!el || !mine.length) return undefined;
    // (Every message: one that comes into view settles at its real height, which moves those below it.)
    const ro = new ResizeObserver(() => setTick((x) => x + 1));
    const watch = () => { ro.disconnect(); ro.observe(el); for (const c of el.children) if (!c.classList.contains('reply-markers')) ro.observe(c); };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true });
    const drawn = () => setTick((x) => x + 1);
    el.addEventListener('webaitex:diagram', drawn);
    return () => { ro.disconnect(); mo.disconnect(); el.removeEventListener('webaitex:diagram', drawn); };
  }, [listRef.current, mine.length > 0]);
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
      const edge = blocks[0].getBoundingClientRect().right; // (a formula wider than the chat goes on beyond it)
      for (const [a, b] of res.ranges) {
        const r = rangeOf(map, a, b);
        if (!r) continue;
        if (a === b) { const c = r.getBoundingClientRect(); rects.push({ l: c.left, t: c.top, w: 2, h: Math.max(14, c.height), caret: true }); continue; }
        // A drawn diagram: one area, not one for each of its texts.
        const drawn = map.nodes.filter((x) => x.el && x.start < b && x.start + x.len > a && x.el.matches(DRAWN)).map((x) => [x.el.getBoundingClientRect(), drawingOf(x.el).getBoundingClientRect()]);
        // (an element within the passage has a box, and its text another one in it, soon after it)
        const all = [...r.getClientRects()].filter((c, i, list) => !list.slice(Math.max(0, i - 100), i + 100).some((d, j) => { const k = Math.max(0, i - 100) + j; return k !== i && c.left >= d.left - 0.5 && c.right <= d.right + 0.5 && c.top >= d.top - 0.5 && c.bottom <= d.bottom + 0.5 && (k < i || d.width > c.width + 0.5 || d.height > c.height + 0.5); }));
        for (const c of all) { const w = Math.min(c.right, edge) - c.left; if (w > 0.5 && !drawn.some(([p]) => c.top >= p.top - 1 && c.bottom <= p.bottom + 1)) rects.push({ l: c.left, t: c.top, w, h: c.height }); }
        for (const [, c] of drawn) rects.push({ l: c.left, t: c.top, w: c.width, h: c.height });
        if (drawn.length) rects.sort((x, y) => x.t - y.t);
      }
      const first = rects[0] || (() => { const c = blocks[0].getBoundingClientRect(); return { l: c.left, t: c.top, w: 0, h: 16 }; })();
      out.push({
        id: n.id, num: n.num, status: res.status, color: n.flash ? 'var(--accent)' : noteColor(n.num), flash: !!n.flash,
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
      const hit = boxes.find((b) => !b.flash && b.rects.some((r) => x >= r.l - 2 && x <= r.l + r.w + 2 && y >= r.t - 2 && y <= r.t + r.h + 2));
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
        ...b.rects.map((r, i) => <div key={`${b.id}-${i}`} class={`reply-hl${r.caret ? ' caret' : ''}${b.flash ? ' flash' : ''}`} style={{ left: `${r.l}px`, top: `${r.t}px`, width: `${r.w}px`, height: `${r.h}px`, '--note-color': b.color }} />),
        !b.flash && <button key={`${b.id}-n`} class={`reply-marker ${b.status}`} data-note-id={b.id} style={{ left: `${Math.max(0, b.badge.l)}px`, top: `${b.badge.t}px`, background: b.color }}
          title={b.status === 'unresolved' ? t('The location of this Note cannot be uniquely resolved in the reply') : t('Open Note {n}', { n: b.num })}
          onClick={(e) => { e.stopPropagation(); openNoteCard(b.id); }}>{b.num}</button>,
      ])}
    </div>
  );
}

/** A reply's texts rendered as the chat shows them, a block each. */
const renderedReply = (texts, opts = {}) => texts.map((x) => { const d = document.createElement('div'); d.innerHTML = renderMarkdown(x, opts); return d; });

/** The visible text of a whole reply (as its Notes' places count it): from the chat, else from the server; null when it can't be had. */
export async function currentReplyText({ agent, sessionId, base }) {
  const shown = replyBlocks(chatList(agent, sessionId), base);
  if (shown.length) return replyText(shown).text;
  const found = await findReply(base);
  return found.status === 'ok' && found.texts ? replyText(renderedReply(found.texts)).text : null;
}

let asked = null; // the Note askFollowUp just made: its question field gets the focus without going to the passage
export const justAsked = (note) => { const yes = asked === note.id; if (yes) asked = null; return yes; };
/**
 * A follow-up question on what a link of a reply explains (update46): a Note
 * that quotes its text, as if the reader had selected it there. block: which
 * text of that reply, mark: which of its links with quoted words.
 */
export async function askFollowUp({ base, block, mark }) {
  const { agent, sessionId } = parseReplyRef(base, { sure: true });
  const linkIn = (list) => list[block]?.querySelector(`a[data-mark="${mark}"]`);
  let own = base;
  let blocks = replyBlocks(chatList(agent, sessionId), base);
  if (!linkIn(blocks)) {
    const found = await findReply(base);
    if (found.status !== 'ok' || !found.texts) { toast(t('This reply can no longer be found'), 'info', 4000); return null; }
    own = found.base || base;
    blocks = renderedReply(found.texts);
  }
  const link = linkIn(blocks);
  if (!link) return null;
  const note = link.nextElementSibling?.matches('.mark-note') ? link.nextElementSibling : null;
  const map = replyText(blocks);
  const nodes = map.nodes.filter((x) => link.contains(unitNode(x)) || (note && note.contains(unitNode(x))));
  if (!nodes.length) return null;
  const last = nodes[nodes.length - 1];
  const id = addReplyNote(agent, sessionId, own, 'text', [[nodes[0].start, last.start + unitLen(last)]], map);
  if (id) { asked = id; openNoteAgent(); if (getState().mobile) setState({ mobileDrawer: true, mobilePane: 'agent' }); }
  return id;
}

/** What a move of a reply Note's handles changes: the first piece's start and the last one's end; first: as it was quoted, for Reset. */
export function moveReplyRange(note, text, pieces, [a, b]) {
  const ranges = pieces.map(([p, q], i) => [i === 0 ? a : p, i === pieces.length - 1 ? b : q]);
  return replyRangePatch(note.reply, text, ranges, note.kind, note.reply.first || pieces);
}
function replyRangePatch(reply, text, ranges, kind, first) {
  const q = quoteOf(text, ranges, kind);
  return { quote: q.quote, reply: { ...reply, ranges, ref: refWithRanges(reply.base, ranges), ...q, first } };
}
/** Whether its handles moved a reply Note's quotation (⟲ Reset shows). */
export const replyRangeMoved = (note) => !!(note.reply && note.reply.first && JSON.stringify(note.reply.first) !== JSON.stringify(note.reply.ranges));
export async function resetReplyRange(note) {
  const text = await currentReplyText(note.reply);
  if (text != null) updateNote(note.id, replyRangePatch(note.reply, text, note.reply.first, note.kind, note.reply.first));
}

/** Open and focus a Note's card above the composer (the sole editor location). */
export function openNoteCard(id) {
  openNoteAgent();
  setState({ activeNoteId: id, focusCardId: id, popupNoteId: null });
}

const FLASH_MS = 2600;
let going = 0; // the latest jump wins

/** Whether the page shows this reply already (its conversation need not be asked). */
const replyLoaded = (agent, sessionId, base) => ((getState().chats[chatKey(agent, sessionId)] || {}).messages || []).some((m) => (m.items || []).some((it) => it.kind === 'assistant' && !it.streaming && replyBase(agent, sessionId, { ...it, turnId: it.turnId || m.turnId }) === base));

/**
 * Go to a passage of a reply (update39): its conversation opens (another one,
 * another agent's, also of an agent whose icon is hidden), the history around
 * the reply loads when it isn't loaded, the passage scrolls into view and is
 * highlighted for a moment. reply: { agent, sessionId, base, ranges, … } of a
 * Note or of a link. Resolves to 'ok', 'moved', 'unresolved' (the reply is
 * there, the passage isn't found in it) or 'gone' (nothing opens).
 */
export async function goToReply(reply, { kind = 'text', noteId = null } = {}) {
  const me = ++going;
  const { agent, sessionId } = reply;
  let { base } = reply;
  if (!replyLoaded(agent, sessionId, base)) {
    const found = await findReply(base);
    if (me !== going) return 'unresolved';
    if (found.status === 'gone') { toast(t('This reply can no longer be found'), 'info', 4000); return 'gone'; }
    base = found.base;
  }
  const s = getState();
  const other = s.activity !== agent || currentConversation(agent) !== sessionId;
  if (other) leaveChat();
  setState({
    activity: agent, lastAgent: agent, ...(noteId ? { activeNoteId: noteId } : {}),
    ...(s.mobile && !(s.repo && s.repo.directoryOnly) ? { mobileDrawer: true, mobilePane: 'agent' } : {}),
  });
  if (currentConversation(agent) !== sessionId) selectConversation(agent, null, sessionId);
  const current = () => me === going && currentConversation(agent) === sessionId;
  if (!await chatLoaded(agent, sessionId, current)) return 'unresolved';
  if (!replyBlocks(chatList(agent, sessionId), base).length) {
    try { await loadAround(agent, sessionId, { target: parseReplyRef(base, { sure: true }).ids.pop() }); } catch { return 'unresolved'; }
    await frames(2);
  }
  let status = 'unresolved';
  let shown = false;
  await settleChat({
    agent, sessionId, current,
    // A third of the way down the view.
    by: (list) => {
      const blocks = replyBlocks(list, base);
      if (!blocks.length) return null;
      const map = replyText(blocks);
      const res = resolveReply(map, { ...reply, base }, kind);
      const range = res.ranges.length ? rangeOf(map, res.ranges[0][0], res.ranges[0][1]) : null;
      if (range) unfoldIn(range); // (an explanation cut to its line)
      if (!shown && range) flashPassage({ agent, sessionId, kind, reply: { ...reply, base } });
      shown = true;
      status = res.status;
      const lr = list.getBoundingClientRect();
      return (range || blocks[0]).getBoundingClientRect().top - lr.top - lr.height / 3;
    },
  });
  return status;
}

/** Highlight a passage for a moment (ReplyMarkers draws it). */
function flashPassage(flash) {
  const at = Date.now();
  setState({ replyFlash: { ...flash, at } });
  setTimeout(() => setState((s) => (s.replyFlash && s.replyFlash.at === at ? { replyFlash: null } : {})), FLASH_MS);
}

/** The draft card's location label: open the original conversation at the annotation. */
export const openReplyAnnotation = (note) => goToReply(note.reply, { kind: note.kind, noteId: note.id });

/** A link of a message to a reply. */
export function openReplyLink(target) {
  const r = parseReplyRef(target);
  return r ? goToReply(r, { kind: r.ranges.length && r.ranges.every(([a, b]) => a === b) ? 'point' : 'text' }) : Promise.resolve('gone');
}

/** The hover preview of a linked passage: a few sentences of the reply as it shows them, the passage marked, and the whole reply with it; null when it can't be had. */
export async function replyPassage(target, opts = {}) {
  const r = parseReplyRef(target);
  const found = r && await findReply(r.base);
  if (!found || found.status !== 'ok' || !found.texts) return { status: found ? found.status : 'gone', el: null };
  const all = document.createElement('div');
  all.append(...renderedReply(found.texts, opts));
  const map = replyText([...all.children]);
  const ranges = r.ranges.filter(([, b]) => b <= map.text.length);
  if (!ranges.length) return { status: 'ok', el: null };
  const point = ranges.every(([a, b]) => a === b);
  const [from, to] = sentencesAround(map.text, ranges[0][0], ranges[ranges.length - 1][1]);
  for (const x of [...map.nodes].reverse()) {
    for (const [a, b] of [...ranges].reverse()) {
      const end = x.start + unitLen(x);
      if (a === b ? a < x.start || a > end || !x.node : b <= x.start || a >= end) continue;
      const mark = document.createElement('mark');
      if (a === b) { mark.className = 'caret'; mark.textContent = '▏'; x.node.splitText(a - x.start).before(mark); ranges.length = 0; break; }
      if (x.el) { x.el.classList.add('marked'); continue; }
      const mid = x.node.splitText(Math.max(0, a - x.start));
      mid.splitText(Math.min(end, b) - Math.max(x.start, a));
      mid.replaceWith(mark);
      mark.append(mid);
    }
  }
  const range = rangeOf(replyText([...all.children]), from, to + (point ? 1 : 0));
  if (!range) return { status: 'ok', el: null };
  const el = document.createElement('div');
  el.className = 'md reply-passage';
  if (from > 0) el.append('… ');
  el.append(range.cloneContents());
  if (to < map.text.length) el.append(' …');
  all.className = 'md reply-passage';
  return { status: 'ok', el, whole: all };
}
