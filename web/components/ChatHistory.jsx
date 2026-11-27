// The conversation history: follows new output only while the reader is at
// the bottom; a Down arrow remembers the reading position and jumps to the
// bottom, then an Up arrow returns there (8 s visible, 8 s fade, hover keeps
// it). Mod+F after a click in the history searches the whole conversation.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { keyBinding, matchesKey, keyLabel } from '../prefs.js';
import { lastZone } from '../focuszone.js';
import { findRanges, showHighlights, scrollRangeIntoView } from '../domfind.js';
import { IconArrowDown, IconArrowUp, IconChevronLeft, IconChevronRight, IconClose } from './icons.jsx';

const BOTTOM_PX = 24;
const UP_SHOW_MS = 8000;
const UP_FADE_MS = 8000;

function ChatFind({ listRef, onClose, focusAt, version }) {
  const [q, setQ] = useState('');
  const [ranges, setRanges] = useState([]);
  const [i, setI] = useState(0);
  const input = useRef();
  useEffect(() => { input.current && (input.current.focus(), input.current.select()); }, [focusAt]);
  const run = (query, keep = false) => {
    const list = findRanges(listRef.current, query, { skip: (el) => el.classList && (el.classList.contains('chat-arrow') || el.classList.contains('msg-tools')) });
    const k = keep ? Math.min(i, Math.max(0, list.length - 1)) : 0;
    setRanges(list);
    setI(k);
    showHighlights(window, 'chat-find', list, k);
    if (list[k]) scrollRangeIntoView(list[k], listRef.current);
  };
  useEffect(() => { run(q); }, [q]);
  // New output: search it too, keeping the current match.
  useEffect(() => { if (q) run(q, true); }, [version]);
  useEffect(() => () => showHighlights(window, 'chat-find', []), []);
  const go = (d) => {
    if (!ranges.length) return;
    const k = (i + d + ranges.length) % ranges.length;
    setI(k);
    showHighlights(window, 'chat-find', ranges, k);
    scrollRangeIntoView(ranges[k], listRef.current);
  };
  return (
    <div class="chat-find" role="search">
      <input ref={input} value={q} placeholder={t('Find in conversation')} aria-label={t('Find in conversation')} spellcheck={false}
        onInput={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <span class="find-count muted small" aria-live="polite">{q ? (ranges.length ? `${i + 1} / ${ranges.length}` : '0 / 0') : ''}</span>
      <button class="btn icon tiny" title={t('Previous match (Shift+Enter)')} aria-label={t('Previous match')} onClick={() => go(-1)}><IconChevronLeft size={13} /></button>
      <button class="btn icon tiny" title={t('Next match (Enter)')} aria-label={t('Next match')} onClick={() => go(1)}><IconChevronRight size={13} /></button>
      <button class="btn icon tiny" title={t('Close (Esc)')} aria-label={t('Close find')} onClick={onClose}><IconClose size={13} /></button>
    </div>
  );
}

export function ChatHistory({ agent, chatId, listRef, version, children, onCopy }) {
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
  const toBottom = () => { const el = listRef.current; if (el) scrollTo(el.scrollHeight); };

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_PX;
    atBottom.current = bottom;
    setDown(!bottom);
    // Scrolling away by hand forgets the remembered position.
    if (!bottom && !programmatic.current) setSaved(null);
  };

  // A different conversation opens at its end.
  useEffect(() => {
    atBottom.current = true;
    setSaved(null);
    setDown(false);
    clearTimers();
    requestAnimationFrame(toBottom);
  }, [chatId]);
  // New output is followed only at the bottom.
  useEffect(() => {
    if (atBottom.current) toBottom();
    else setDown(true);
  }, [version]);

  const jumpDown = () => {
    const el = listRef.current;
    if (!el) return;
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
      {find && <ChatFind listRef={listRef} focusAt={find} version={version} onClose={() => setFind(null)} />}
      <div class="messages" ref={listRef} onCopy={onCopy} onScroll={onScroll}>
        {children}
      </div>
      {down && (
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
