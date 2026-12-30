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
import { createPortal } from 'preact/compat';
import { ChatRail } from './ChatRail.jsx';
import { RailButton } from './Rail.jsx';
import { BarColumn } from './BarColumn.jsx';
import { FloatingDay } from './ChatTimes.jsx';
import { MIN_ENTRIES, OPEN_MESSAGES, OPEN_SCREENS } from '../chatrail.js';
import { chatButtonInBar, findExpands, useRailWithFind } from '../rails.js';
import { useStore } from '../store.js';

const BOTTOM_PX = 24;
const UP_SHOW_MS = 8000;
const UP_FADE_MS = 8000;

const SKIP_FIND = (el) => el.classList && ['chat-arrow', 'msg-tools', 'msg-time', 'chat-day'].some((c) => el.classList.contains(c));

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

const NEAR_TOP_PX = 300;

/**
 * paging (update28): { start, bottomCollapsed, loadingOlder, olderError,
 * loadingNewer, newerError, olderVersion, jumpVersion, onOlder, onNewer,
 * onLatest, onTrim, search, goTo }: the batch above loads near the top (the
 * reading position stays), the batch below near the bottom after a jump, and
 * Jump to the latest message goes straight to the latest batch.
 *
 * The navigation rail (update31): paging.rail, the turns, from the server's
 * index and what was shown since; paging.total, the messages in all. Its
 * button is always there with two prompts (update41), at the top of the
 * scroll bar or in railSlot, the end of the row of conversation tabs
 * (update43). In a conversation of more than OPEN_MESSAGES messages the rail
 * opens by itself once the reader has scrolled OPEN_SCREENS screens up from
 * the end, unless it was collapsed on this way back; it goes at the end or
 * when a message is sent. Opening Find expands it, closing Find puts it back.
 * Desktop only.
 */
export function ChatHistory({ agent, chatId, listRef, version, children, onCopy, paging = null, toolClass = '', railSlot = null }) {
  const atBottom = useRef(true);
  const programmatic = useRef(false);
  const [down, setDown] = useState(false);
  const [saved, setSaved] = useState(null); // the remembered reading position (scrollTop)
  const [phase, setPhase] = useState('shown'); // Up arrow: shown → fading → hidden
  const timers = useRef([]);
  const [find, setFind] = useState(null); // focusAt while the find bar is open
  const rail = (paging && paging.rail) || [];
  const pagingNow = useRef(paging); // for what goes on after a load
  pagingNow.current = paging;
  const railReady = !!paging && !!railSlot && rail.length >= MIN_ENTRIES;
  const [railExpanded, setRailExpanded] = useState(false);
  const [railLeaving, setRailLeaving] = useState(false);
  const railDrag = useRef(false); // the pointer holds the rail: it stays until released
  const railControl = useRef(null);
  const wasAway = useRef(false); // the reader has left the end since the rail opened or was last there
  const leaveTimer = useRef(0);
  const collapsedHere = useRef(false); // by the reader, on this way back through the history: it doesn't open by itself
  const inBar = useStore(chatButtonInBar);
  const lastTop = useRef(0);
  const floatDay = useRef(null);
  const barHeld = useRef(false); // the pointer holds the list's own scroll bar
  const [reading, setReading] = useState(null); // { seq, frac }: the message at the top of the view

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
  // A scroll bar held for a while still scrolls by hand; no event tells of its release but the next move.
  useEffect(() => {
    const free = (e) => { if (barHeld.current && !e.buttons) { barHeld.current = false; markIntent(); } };
    for (const n of ['pointermove', 'pointerup', 'mouseup']) window.addEventListener(n, free, true);
    return () => { for (const n of ['pointermove', 'pointerup', 'mouseup']) window.removeEventListener(n, free, true); };
  }, []);
  const readAnchor = (el) => {
    const top = el.getBoundingClientRect().top;
    const first = [...el.querySelectorAll(':scope > .msg[data-seq]')].find((m) => m.getBoundingClientRect().bottom > top + 1);
    if (!first) return null;
    const r = first.getBoundingClientRect();
    return { seq: first.dataset.seq, offset: r.top - top, frac: r.height > 0 ? Math.max(0, Math.min(1, (top - r.top) / r.height)) : 0 };
  };
  // What is on screen while reading away from the end: a refreshed history keeps it there.
  const place = useRef([]);
  const readPlace = (el) => {
    const box = el.getBoundingClientRect();
    place.current = [...el.querySelectorAll(':scope > .msg')].map((m) => [m, m.getBoundingClientRect()]).filter(([, r]) => r.bottom > box.top + 1 && r.top < box.bottom)
      .slice(0, 6).map(([m, r]) => ({ seq: m.dataset.seq, id: m.dataset.msgId, offset: r.top - box.top }));
  };
  const readPosition = (el) => { const a = readAnchor(el); setReading(a ? { seq: Number(a.seq), frac: a.frac } : null); };
  const setRail = (on) => {
    clearTimeout(leaveTimer.current);
    setRailLeaving(false);
    setRailExpanded(on);
  };
  const railFind = useRailWithFind('chat', !!(find && paging), railExpanded && !railLeaving, setRail);
  const railToggle = (on) => { collapsedHere.current = !on && !atBottom.current; railFind.toggle(on); };
  // With a short fade.
  const hideRail = () => {
    if (!railExpanded || railLeaving) return;
    setRailLeaving(true);
    leaveTimer.current = setTimeout(() => setRail(false), 160);
  };
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  const edges = (el, dir = 0) => {
    if (!paging) return;
    const nearTop = el.scrollTop < NEAR_TOP_PX;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_TOP_PX;
    if (dir <= 0 && nearTop && paging.start > 0 && !paging.loadingOlder && !paging.olderError) {
      anchor.current = readAnchor(el);
      paging.onOlder();
    }
    if (dir >= 0 && nearEnd && paging.bottomCollapsed && !paging.loadingNewer && !paging.newerError) paging.onNewer();
  };
  // A wheel turned at an edge (also where the list does not scroll yet).
  const onWheel = (e) => { markIntent(); const el = listRef.current; if (el) edges(el, Math.sign(e.deltaY)); };
  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const user = barHeld.current || Date.now() - intent.current < 1500;
    const up = el.scrollTop < lastTop.current;
    lastTop.current = el.scrollTop;
    if (user || railDrag.current) floatDay.current();
    if (paging && paging.jumping) { atBottom.current = false; readPlace(el); setDown(true); return; }
    if (!programmatic.current && user) edges(el);
    // At the end, content that grows (a message settling at its height, the browser keeping its place)
    // does not leave it: only the reader's own scrolling, or a jump elsewhere, does.
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    // (Also when it grew between the page's own scroll to the end and this event of it.)
    if (atBottom.current && !user && (programmatic.current ? gap >= BOTTOM_PX : gap < 300) && !(paging && paging.bottomCollapsed)) { scrollTo(el.scrollHeight); return; }
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_PX && !(paging && paging.bottomCollapsed);
    atBottom.current = bottom;
    if (bottom) place.current = []; else readPlace(el);
    if (railExpanded) readPosition(el);
    // Reading back: only the reader's own way up opens the rail, not what loads or arrives meanwhile.
    else if (user && up && !programmatic.current && !bottom && railReady && !find && !collapsedHere.current && paging.total > OPEN_MESSAGES
      && (paging.bottomCollapsed || gap >= OPEN_SCREENS * el.clientHeight)) setRail(true);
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
  }, [paging && paging.olderVersion]);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || atBottom.current) return;
    for (const a of place.current) {
      const m = (a.seq != null && el.querySelector(`:scope > .msg[data-seq="${a.seq}"]`)) || (a.id && el.querySelector(`:scope > .msg[data-msg-id="${CSS.escape(a.id)}"]`));
      if (!m) continue;
      const by = (m.getBoundingClientRect().top - el.getBoundingClientRect().top) - a.offset;
      if (Math.abs(by) > 1) { programmatic.current = true; el.scrollTop += by; requestAnimationFrame(() => { programmatic.current = false; }); }
      return;
    }
  }, [paging && paging.fillVersion]);
  // At the end, it stays there while what is shown grows without a scroll (a message settling at its height).
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      if (!atBottom.current || (paging && (paging.bottomCollapsed || paging.jumping))) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 2) scrollTo(el.scrollHeight);
    });
    // (The list itself too: the composer or an approval below it takes height from it.)
    const watch = () => { ro.disconnect(); ro.observe(el); for (const c of el.children) ro.observe(c); };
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

  // Back at the bottom (the Jump to the latest message arrow goes) or a message sent: the rail goes; not while Find is open there.
  const away = down || !!(paging && paging.bottomCollapsed);
  const backAtEnd = () => {
    if (wasAway.current && !find) hideRail();
    wasAway.current = false;
    collapsedHere.current = false;
  };
  useEffect(() => { if (away) wasAway.current = true; else if (!railDrag.current) backAtEnd(); }, [away]);
  const sent = paging ? paging.sentCount || 0 : 0;
  const sentBefore = useRef(sent);
  useEffect(() => { if (sent !== sentBefore.current) { sentBefore.current = sent; collapsedHere.current = false; railFind.forget(); hideRail(); } }, [sent]);
  useEffect(() => { if (railExpanded && listRef.current) readPosition(listRef.current); }, [railExpanded, paging && paging.jumpVersion, paging && paging.olderVersion]);
  /** The element of turn i's prompt, when loaded. */
  const promptEl = (i) => {
    const e = rail[i];
    const el = listRef.current;
    if (!e || !el) return null;
    return e.seq != null ? el.querySelector(`:scope > .msg[data-seq="${e.seq}"]`) : e.id ? el.querySelector(`:scope > .msg[data-msg-id="${CSS.escape(e.id)}"]`) : null;
  };
  // A turn: the batch around its prompt only (when not loaded), then the prompt at the top, highlighted on a click.
  const railGo = async (i, { flash = true, again = false } = {}) => {
    const e = rail[i];
    if (!e || !listRef.current || !paging || again) return; // (again: a drag released where it already went)
    intent.current = 0; // a wheel turned just before must not load the batch above from here
    let m = promptEl(i);
    if (!m && e.seq != null) m = await paging.goTo({ seq: e.seq });
    if (!m) return;
    const place = (x) => { programmatic.current = true; x.scrollIntoView({ block: 'start' }); requestAnimationFrame(() => { programmatic.current = false; }); };
    place(m);
    // A window too short below to bring the prompt to the top: the batch after it too.
    const el = listRef.current;
    if (el && pagingNow.current.bottomCollapsed && !pagingNow.current.loadingNewer && m.getBoundingClientRect().top - el.getBoundingClientRect().top > 2) {
      await pagingNow.current.onNewer();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const again = promptEl(i);
      if (again) { m = again; place(m); }
    }
    const l = listRef.current;
    atBottom.current = !!l && l.scrollHeight - l.scrollTop - l.clientHeight < BOTTOM_PX && !pagingNow.current.bottomCollapsed;
    setDown(!atBottom.current);
    if (l) readPosition(l);
    if (flash) {
      m.classList.remove('flash');
      void m.offsetWidth;
      m.classList.add('flash');
      setTimeout(() => m.classList.remove('flash'), 1600);
    }
  };
  const railDragging = (on) => {
    railDrag.current = on;
    // Released back at the bottom: it goes now.
    if (!on) { const l = listRef.current; if (l && !(l.scrollHeight - l.scrollTop - l.clientHeight >= BOTTOM_PX || (paging && paging.bottomCollapsed))) backAtEnd(); }
  };

  // A different conversation opens at its end.
  useEffect(() => {
    railFind.forget();
    setRail(!!find && findExpands('chat'));
    wasAway.current = false;
    collapsedHere.current = false;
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
    intent.current = 0; // a wheel turned just before is over: the end is followed from here on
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
  const railButton = railReady && (
    <RailButton which="chat" inBar={inBar} expanded={railExpanded && !railLeaving} control={railControl} onToggle={railToggle}
      title={railExpanded ? t('Collapse the navigation: your messages in this conversation') : t('Expand the navigation: your messages in this conversation')} />
  );
  return (
    <div class={`messages-wrap agent-${agent}${railReady && inBar ? ' button-in-bar' : ''}${railReady && railExpanded ? ' rail-open' : ''}`} data-agent={agent}>
      {find && paging && <ChatFind listRef={listRef} focusAt={find} version={version} search={paging.search} goTo={paging.goTo} onClose={() => setFind(null)} />}
      <div class={`messages${toolClass ? ` ${toolClass}` : ''}`} ref={listRef} onCopy={onCopy} onScroll={onScroll} onWheel={onWheel} onTouchMove={markIntent} onPointerDown={(e) => { if (e.target !== e.currentTarget) return; markIntent(); barHeld.current = e.button === 0 && e.offsetX >= e.currentTarget.clientWidth; }}
        onKeyDown={(e) => { if (/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End| )$/.test(e.key)) markIntent(); }}>
        {paging && paging.start > 0 && (
          <div class="history-edge top" data-history-edge="top">
            {paging.olderError
              ? <span class="small bad">{t('Earlier messages could not be loaded.')} <button class="linkish" data-action="retry-older" onClick={() => paging.onOlder()}>{t('Retry')}</button></span>
              : <span class="muted small">{paging.loadingOlder ? t('Loading earlier messages…') : t('Scroll up for earlier messages')}</span>}
          </div>
        )}
        {children}
        {paging && paging.bottomCollapsed && (
          <div class="history-edge bottom" data-history-edge="bottom">
            {paging.newerError
              ? <span class="small bad">{t('Later messages could not be loaded.')} <button class="linkish" onClick={() => paging.onNewer()}>{t('Retry')}</button></span>
              : <span class="muted small">{paging.loadingNewer ? t('Loading later messages…') : t('Scroll down for later messages')}</span>}
          </div>
        )}
      </div>
      <FloatingDay listRef={listRef} control={floatDay} />
      {(down || (paging && paging.bottomCollapsed)) && (
        <button class="chat-arrow down" data-chat-arrow="down" title={t('Jump to the latest message ({k} swaps back)', { k: key })} aria-label={t('Jump to the latest message')} onClick={jumpDown}>
          <IconArrowDown size={16} />
        </button>
      )}
      {railButton && (inBar ? <BarColumn onScrolled={markIntent}>{railButton}</BarColumn> : createPortal(railButton, railSlot))}
      {railReady && railExpanded && (
        <ChatRail reader={paging.reading} turns={rail} leaving={railLeaving} listRef={listRef} reading={reading} isLoaded={(i) => !!promptEl(i)} onGo={railGo} onDrag={railDragging} control={railControl} />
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
