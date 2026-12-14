// The chat's navigation rail (update30): opened from a button beside Jump to
// the latest message while reading back, it floats on the right of the chat
// (the messages don't rewrap) with one mark per user message by order. The
// turn being read is highlighted; hovering previews the message under the
// pointer (its time and first lines; ↑ ↓ step, Enter jumps); a click jumps
// there, loading only the batch around it. On a phone, sliding a finger
// along it previews, and tapping the preview jumps.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t, fmtOpened } from '../i18n.js';
import { railMarks, indexAt, yOf, markOf } from '../chatrail.js';

const timeOf = (at) => {
  const ms = typeof at === 'number' ? at : Date.parse(at || '');
  return Number.isFinite(ms) && ms > 0 ? fmtOpened(ms) : '';
};

/** entries: [{ seq, id, at, text }]; current: the index being read; onJump(i); onClose(). */
export function ChatRail({ entries, current, onJump, onClose }) {
  const railRef = useRef(null);
  const [px, setPx] = useState(0);
  const [preview, setPreview] = useState(-1);
  const touch = useRef(false);
  const n = entries.length;
  useLayoutEffect(() => {
    const el = railRef.current;
    if (!el) return undefined;
    const measure = () => setPx(el.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // ↑ ↓ step one message while a preview shows, Enter jumps; Esc closes the rail.
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') {
        // Not from a field (the find bar, the composer): only the history itself, the rail or nothing focused.
        const a = document.activeElement;
        const list = railRef.current && railRef.current.closest('.messages-wrap')?.querySelector('.messages');
        const inHistory = !!(list && a && (a === list || list.contains(a)) && !/^(INPUT|TEXTAREA)$/.test(a.tagName));
        if (preview >= 0 || inHistory || a === document.body || !a) { e.preventDefault(); e.stopPropagation(); onClose(); }
        return;
      }
      if (preview < 0) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation();
        setPreview((p) => Math.max(0, Math.min(n - 1, p + (e.key === 'ArrowUp' ? -1 : 1))));
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        onJump(preview);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [preview, n]);
  const at = (e) => {
    const r = railRef.current.getBoundingClientRect();
    return indexAt(e.clientY - r.top, n, r.height);
  };
  const marks = railMarks(n, px);
  const curMark = current >= 0 ? markOf(current, n, px) : -1;
  const e = preview >= 0 ? entries[preview] : null;
  const top = preview >= 0 && px ? Math.max(0, Math.min(px - 8, yOf(preview, n, px))) : 0;
  return (
    <div class="chat-rail-wrap" data-chat-rail>
      <div class="chat-rail" ref={railRef} role="navigation" aria-label={t('Messages in this conversation')}
        onPointerDown={(ev) => { touch.current = ev.pointerType === 'touch'; if (touch.current) { ev.currentTarget.setPointerCapture?.(ev.pointerId); setPreview(at(ev)); } }}
        onPointerMove={(ev) => { if (!touch.current || ev.buttons) setPreview(at(ev)); }}
        onPointerLeave={(ev) => { if (ev.pointerType !== 'touch') setPreview(-1); }}
        onClick={(ev) => { if (!touch.current) onJump(at(ev)); }}>
        {marks.map((m) => (
          <span key={m.k} class={`chat-rail-mark${m.k === curMark ? ' current' : ''}${preview >= m.from && preview < m.to ? ' hover' : ''}`}
            data-rail-mark={m.k} data-from={m.from} style={{ top: `${m.y}px` }} />
        ))}
        {preview >= 0 && <span class="chat-rail-pointer" style={{ top: `${yOf(preview, n, px)}px` }} />}
      </div>
      {e && (
        <button type="button" class="chat-rail-preview" data-rail-preview={preview} style={{ top: `${top}px` }}
          onPointerDown={(ev) => ev.stopPropagation()} onClick={() => onJump(preview)}>
          <span class="chat-rail-meta">{t('Message {i} of {n}', { i: preview + 1, n })}{timeOf(e.at) ? ` · ${timeOf(e.at)}` : ''}</span>
          <span class="chat-rail-text">{e.text || '…'}</span>
        </button>
      )}
    </div>
  );
}
