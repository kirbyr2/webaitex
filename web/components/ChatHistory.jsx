// The conversation history: follows new output only while the reader is at
// the bottom; a Down arrow remembers the reading position and jumps to the
// bottom, then an Up arrow returns there (8 s visible, 8 s fade, hover keeps
// it). Mod+F after a click in the history searches the whole conversation.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { keyBinding, matchesKey, keyLabel } from '../prefs.js';
import { lastZone } from '../focuszone.js';
import { findRanges, showHighlights, scrollRangeIntoView } from '../domfind.js';
import { IconArrowDown, IconArrowUp, IconChevronLeft, IconChevronRight, IconClose } from './icons.jsx';
import { measuredOf, spaceOf, seqAtOffset, viewPlace } from '../chatspace.js';

const BOTTOM_PX = 24;
const UP_SHOW_MS = 8000;
const UP_FADE_MS = 8000;

const SKIP_FIND = (el) => el.classList && (el.classList.contains('chat-arrow') || el.classList.contains('msg-tools'));

/** Open what hides text inside a message (tool output, folded quotes) so a match can show. */
function expandWithin(el) {
  for (const d of el.querySelectorAll('details:not([open])')) d.open = true;
  for (const q of el.querySelectorAll('.quote-fold:not(.expanded) [data-quote-toggle]')) q.click();
  for (const b of el.querySelectorAll('[aria-expanded="false"][data-expand]')) b.click();
}

/**
 * Find in the conversation (update28): the server searches every message,
 * loaded or not; the bar shows current / total, and a match outside the
 * loaded window loads a window around it (the pages between are skipped).
 */
function ChatFind({ listRef, onClose, focusAt, version, search, goTo }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState({ total: 0, matches: [] });
  const [i, setI] = useState(0);
  const input = useRef();
  const seqRef = useRef(0);
  useEffect(() => { input.current && (input.current.focus(), input.current.select()); }, [focusAt]);
  const highlight = async (r, k) => {
    const m = r.matches[k];
    if (!m) { showHighlights(window, 'chat-find', []); return; }
    const el = await goTo(m);
    const list = listRef.current;
    if (!list) return;
    const all = findRanges(list, q, { skip: SKIP_FIND });
    let mine = el ? findRanges(el, q, { skip: SKIP_FIND }) : [];
    if (el && mine.length <= m.index) { expandWithin(el); await new Promise((x) => requestAnimationFrame(x)); mine = findRanges(el, q, { skip: SKIP_FIND }); }
    const cur = mine[Math.min(m.index, mine.length - 1)];
    const ranges = cur ? [...all.filter((x) => !(x.startContainer === cur.startContainer && x.startOffset === cur.startOffset)), cur] : all;
    showHighlights(window, 'chat-find', ranges, cur ? ranges.length - 1 : -1);
    if (cur) scrollRangeIntoView(cur, list); else if (el) el.scrollIntoView({ block: 'center' });
  };
  const run = async (query, keep = false) => {
    const n = ++seqRef.current;
    if (!query.trim()) { setRes({ total: 0, matches: [] }); setI(0); showHighlights(window, 'chat-find', []); return; }
    let r;
    try { r = await search(query.trim()); } catch { r = { total: 0, matches: [] }; }
    if (n !== seqRef.current) return;
    const k = keep ? Math.min(i, Math.max(0, r.matches.length - 1)) : 0;
    setRes(r);
    setI(k);
    if (!keep) highlight(r, k);
  };
  useEffect(() => { const id = setTimeout(() => run(q), 180); return () => clearTimeout(id); }, [q]);
  // New output: search again, keeping the selected match.
  useEffect(() => { if (q) run(q, true); }, [version]);
  useEffect(() => () => showHighlights(window, 'chat-find', []), []);
  const go = (d) => {
    if (!res.matches.length) return;
    const k = (i + d + res.matches.length) % res.matches.length;
    setI(k);
    highlight(res, k);
  };
  return (
    <div class="chat-find" role="search">
      <input ref={input} value={q} placeholder={t('Find in conversation')} aria-label={t('Find in conversation')} spellcheck={false}
        onInput={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <span class="find-count muted small" aria-live="polite" data-find-count>{q ? (res.total ? `${i + 1} / ${res.total}` : '0 / 0') : ''}</span>
      <button class="btn icon tiny" title={t('Previous match (Shift+Enter)')} aria-label={t('Previous match')} onClick={() => go(-1)}><IconChevronLeft size={13} /></button>
      <button class="btn icon tiny" title={t('Next match (Enter)')} aria-label={t('Next match')} onClick={() => go(1)}><IconChevronRight size={13} /></button>
      <button class="btn icon tiny" title={t('Close (Esc)')} aria-label={t('Close find')} onClick={onClose}><IconClose size={13} /></button>
    </div>
  );
}

const GAP_PX = 10; // .messages' gap between messages
const SETTLE_MS = 220; // a scroll deep into the placeholders settles
const DRAG_PAUSE_MS = 350; // a dragged scroll bar that pauses

/**
 * paging (update28): { start, end, total, est, chatKey, bottomCollapsed,
 * loadingOlder, olderError, loadingNewer, newerError, olderVersion,
 * newerVersion, jumpVersion, onOlder, onNewer, onLatest, onSettle, onTrim,
 * search, goTo }: the batch above loads near the top (the reading position
 * stays), the batch below near the bottom after a jump, and Jump to the
 * latest message goes straight to the latest batch.
 *
 * The scroll bar stands for the whole conversation (update29): the messages
 * not loaded keep their space as light placeholders (measured heights where
 * known, else the server's estimates). The next batch loads about a screen
 * before the placeholders come into view; a place deep inside them (the
 * scroll bar dragged there and released or paused, or a long jump of the
 * view) loads the batch around it, the pages between skipped, and nothing
 * loads while the scroll bar is being dragged.
 */
export function ChatHistory({ agent, chatId, listRef, version, children, onCopy, paging = null }) {
  const atBottom = useRef(true);
  const programmatic = useRef(false);
  const [down, setDown] = useState(false);
  const [saved, setSaved] = useState(null); // the remembered reading position (scrollTop)
  const [phase, setPhase] = useState('shown'); // Up arrow: shown → fading → hidden
  const timers = useRef([]);
  const [find, setFind] = useState(null); // focusAt while the find bar is open

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const startUpTimers = () => {
    clearTimers();
    setPhase('shown');
    timers.current.push(setTimeout(() => setPhase('fading'), UP_SHOW_MS));
    timers.current.push(setTimeout(() => { setPhase('hidden'); setSaved(null); }, UP_SHOW_MS + UP_FADE_MS));
  };
  useEffect(() => clearTimers, []);

  const scrollTo = (top) => {
    const el = listRef.current;
    if (!el) return;
    programmatic.current = true;
    el.scrollTop = top;
    requestAnimationFrame(() => { programmatic.current = false; });
  };
  // To the end, and again for a few frames while messages coming into view settle at their real height.
  const toBottom = () => {
    const el = listRef.current;
    if (!el) return;
    scrollTo(el.scrollHeight);
    let n = 0;
    const again = () => {
      const l = listRef.current;
      if (!l || !atBottom.current || ++n > 6) return;
      if (l.scrollHeight - l.scrollTop - l.clientHeight > 2) scrollTo(l.scrollHeight);
      requestAnimationFrame(again);
    };
    requestAnimationFrame(again);
  };

  // The batch above: keep the message being read where it is on screen.
  // Only the reader's own scrolling loads more (a conversation that opens
  // scrolls by itself, and its list starts at the top for a moment).
  const anchor = useRef(null);
  const intent = useRef(0);
  const markIntent = () => { intent.current = Date.now(); };
  const readAnchor = (el) => {
    const top = el.getBoundingClientRect().top;
    const first = [...el.querySelectorAll(':scope > .msg[data-seq]')].find((m) => m.getBoundingClientRect().bottom > top + 1);
    return first ? { seq: first.dataset.seq, offset: first.getBoundingClientRect().top - top } : null;
  };
  const topSpace = useRef(null);
  const bottomSpace = useRef(null);
  const dragging = useRef(false); // the scroll bar is held
  const settleTimer = useRef(0);
  const pendingPlace = useRef(null); // { seq, into, offset }: where the view goes once its batch is loaded
  const settling = useRef(false);
  const place = (el) => {
    const t0 = topSpace.current ? topSpace.current.offsetTop + topSpace.current.offsetHeight : 0;
    const b0 = bottomSpace.current ? bottomSpace.current.offsetTop : el.scrollHeight;
    return viewPlace({ top: el.scrollTop, bottom: el.scrollTop + el.clientHeight, loadedTop: t0, loadedBottom: b0, margin: el.clientHeight, hasTop: !!topSpace.current, hasBottom: !!bottomSpace.current });
  };
  // A place deep in the placeholders: the batch around the message there, which then shows where the placeholder was.
  const settle = async () => {
    clearTimeout(settleTimer.current);
    const el = listRef.current;
    if (!el || !paging || !paging.onSettle || settling.current) return;
    const where = place(el);
    if (where !== 'deep-top' && where !== 'deep-bottom') { edges(el); return; }
    const probe = el.scrollTop + el.clientHeight * 0.3;
    let conv;
    if (where === 'deep-top') conv = probe - (topSpace.current ? topSpace.current.offsetTop : 0);
    else conv = spaceOf(0, paging.end, paging.est, measuredOf(paging.chatKey)) + (probe - bottomSpace.current.offsetTop);
    const at = seqAtOffset(Math.max(0, conv), paging.total, paging.est, measuredOf(paging.chatKey));
    pendingPlace.current = { ...at, offset: probe - el.scrollTop };
    settling.current = true;
    try { await paging.onSettle(at.seq); } catch { pendingPlace.current = null; } finally { settling.current = false; }
  };
  const edges = (el, dir = 0) => {
    if (!paging || dragging.current) return;
    const where = place(el);
    if (where === 'deep-top' || where === 'deep-bottom') {
      clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(settle, SETTLE_MS);
      return;
    }
    // The start of a list that doesn't scroll yet counts as near the top.
    const nearTop = where === 'near-top' || el.scrollTop < 2;
    const nearEnd = where === 'near-bottom' || el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    if (dir <= 0 && nearTop && paging.start > 0 && !paging.loadingOlder && !paging.olderError) {
      anchor.current = readAnchor(el);
      paging.onOlder();
    }
    if (dir >= 0 && nearEnd && paging.bottomCollapsed && !paging.loadingNewer && !paging.newerError) {
      anchor.current = readAnchor(el);
      paging.onNewer();
    }
  };
  // The scroll bar held: nothing loads until it is released or pauses there.
  const onBarDown = (e) => {
    const el = listRef.current;
    if (!el || e.target !== el) return;
    markIntent();
    if (e.offsetX < el.clientWidth) return;
    dragging.current = true;
    const up = () => {
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      dragging.current = false;
      markIntent();
      clearTimeout(settleTimer.current);
      if (listRef.current) edges(listRef.current);
    };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };
  useEffect(() => () => clearTimeout(settleTimer.current), []);
  // A wheel turned at an edge (also where the list does not scroll yet).
  const onWheel = (e) => { markIntent(); const el = listRef.current; if (el) edges(el, Math.sign(e.deltaY)); };
  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const user = dragging.current || Date.now() - intent.current < 1500;
    if (!programmatic.current && dragging.current) {
      // A pause while dragging loads the batch there; the layout doesn't change before.
      clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => { if (dragging.current) settle(); }, DRAG_PAUSE_MS);
    } else if (!programmatic.current && user) edges(el);
    // At the end, content that grows (a message settling at its height, the browser keeping its place)
    // does not leave it: only the reader's own scrolling, or a jump elsewhere, does.
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (atBottom.current && !user && !programmatic.current && gap < 300 && !(paging && paging.bottomCollapsed)) { scrollTo(el.scrollHeight); return; }
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_PX && !(paging && paging.bottomCollapsed);
    atBottom.current = bottom;
    setDown(!bottom);
    // Scrolling away by hand forgets the remembered position.
    if (!bottom && !programmatic.current) setSaved(null);
  };

  useLayoutEffect(() => {
    const el = listRef.current;
    const a = anchor.current;
    if (!el || !a) return;
    anchor.current = null;
    const m = el.querySelector(`:scope > .msg[data-seq="${a.seq}"]`);
    if (!m) return;
    programmatic.current = true;
    el.scrollTop += (m.getBoundingClientRect().top - el.getBoundingClientRect().top) - a.offset;
    requestAnimationFrame(() => { programmatic.current = false; });
  }, [paging && paging.olderVersion, paging && paging.newerVersion]);
  // Measured heights are remembered (update29): a part shown again, or left again, keeps its length.
  const measure = (el) => {
    if (!paging || !paging.chatKey) return;
    const m = measuredOf(paging.chatKey);
    for (const c of el.querySelectorAll(':scope > .msg[data-seq]')) { const h = c.offsetHeight; if (h) m.set(Number(c.dataset.seq), h + GAP_PX); }
  };
  useLayoutEffect(() => { if (listRef.current) measure(listRef.current); });
  // After a settle load: the message that was at the place shows there.
  useLayoutEffect(() => {
    const el = listRef.current;
    const p = pendingPlace.current;
    if (!el || !p) return;
    pendingPlace.current = null;
    const m = el.querySelector(`:scope > .msg[data-seq="${p.seq}"]`);
    if (!m) return;
    programmatic.current = true;
    el.scrollTop = Math.max(0, m.offsetTop + Math.min(p.into, m.offsetHeight) - p.offset);
    requestAnimationFrame(() => { programmatic.current = false; });
  }, [paging && paging.jumpVersion]);
  // At the end, it stays there while what is shown grows without a scroll (a message settling at its height).
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      measure(el);
      if (!atBottom.current || (paging && paging.bottomCollapsed)) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 2) scrollTo(el.scrollHeight);
    });
    const watch = () => { ro.disconnect(); for (const c of el.children) ro.observe(c); };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  });
  // A jump (search, a reply Note) shows a window: not at the bottom.
  useEffect(() => {
    if (!paging || !paging.jumpVersion) return;
    atBottom.current = false;
    setDown(true);
  }, [paging && paging.jumpVersion]);

  // A different conversation opens at its end.
  useEffect(() => {
    atBottom.current = true;
    setSaved(null);
    setDown(false);
    clearTimers();
    requestAnimationFrame(toBottom);
  }, [chatId]);
  // New output is followed only at the bottom (where the oldest messages leave the view past its limit).
  useEffect(() => {
    if (atBottom.current) { toBottom(); if (paging && paging.onTrim) paging.onTrim(); }
    else setDown(true);
  }, [version]);

  const jumpDown = async () => {
    const el = listRef.current;
    if (!el) return;
    // After a jump: straight to the latest batch, skipping the pages between.
    if (paging && paging.bottomCollapsed) {
      setSaved(null);
      await paging.onLatest();
      atBottom.current = true;
      setDown(false);
      requestAnimationFrame(toBottom);
      return;
    }
    setSaved(el.scrollTop);
    toBottom();
    atBottom.current = true;
    setDown(false);
    startUpTimers();
  };
  const jumpUp = () => {
    if (saved == null) return;
    clearTimers();
    const top = saved;
    setSaved(null);
    scrollTo(top);
    atBottom.current = false;
    setDown(true);
  };
  const swap = () => { if (saved != null && !down) jumpUp(); else if (down) jumpDown(); };

  // Mod+F and the return shortcut after a click in the history.
  useEffect(() => {
    const onKey = (e) => {
      const z = lastZone();
      if (z.kind !== 'chat' || (z.agent && z.agent !== agent)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setFind(Date.now());
        return;
      }
      if (matchesKey(e, keyBinding('returnSwap'))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        swap();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const showUp = saved != null && !down && phase !== 'hidden';
  const key = keyLabel(keyBinding('returnSwap'));
  return (
    <div class={`messages-wrap agent-${agent}`} data-agent={agent}>
      {find && paging && <ChatFind listRef={listRef} focusAt={find} version={version} search={paging.search} goTo={paging.goTo} onClose={() => setFind(null)} />}
      <div class="messages" ref={listRef} onCopy={onCopy} onScroll={onScroll} onWheel={onWheel} onTouchMove={markIntent} onPointerDown={onBarDown}
        onKeyDown={(e) => { if (/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End| )$/.test(e.key)) markIntent(); }}>
        {paging && paging.start > 0 && (
          <div class="history-edge history-space top" data-history-edge="top" ref={topSpace} aria-hidden={paging.olderError ? undefined : 'true'}
            style={{ height: `${Math.max(40, spaceOf(0, paging.start, paging.est, measuredOf(paging.chatKey)) - GAP_PX)}px` }}>
            {paging.olderError
              ? <span class="small bad">{t('Earlier messages could not be loaded.')} <button class="linkish" data-action="retry-older" onClick={() => paging.onOlder()}>{t('Retry')}</button></span>
              : paging.loadingOlder ? <span class="muted small">{t('Loading earlier messages…')}</span> : null}
          </div>
        )}
        {children}
        {paging && paging.bottomCollapsed && (
          <div class="history-edge history-space bottom" data-history-edge="bottom" ref={bottomSpace} aria-hidden={paging.newerError ? undefined : 'true'}
            style={{ height: `${Math.max(40, spaceOf(paging.end, paging.total, paging.est, measuredOf(paging.chatKey)) - GAP_PX)}px` }}>
            {paging.newerError
              ? <span class="small bad">{t('Later messages could not be loaded.')} <button class="linkish" onClick={() => paging.onNewer()}>{t('Retry')}</button></span>
              : paging.loadingNewer ? <span class="muted small">{t('Loading later messages…')}</span> : null}
          </div>
        )}
      </div>
      {(down || (paging && paging.bottomCollapsed)) && (
        <button class="chat-arrow down" data-chat-arrow="down" title={t('Jump to the latest message ({k} swaps back)', { k: key })} aria-label={t('Jump to the latest message')} onClick={jumpDown}>
          <IconArrowDown size={16} />
        </button>
      )}
      {showUp && (
        <button class={`chat-arrow up ${phase === 'fading' ? 'fading' : ''}`} data-chat-arrow="up" title={t('Back to where you were reading ({k})', { k: key })} aria-label={t('Back to where you were reading')}
          onMouseEnter={() => { clearTimers(); setPhase('shown'); }} onMouseLeave={startUpTimers} onClick={jumpUp}>
          <IconArrowUp size={16} />
        </button>
      )}
    </div>
  );
}
