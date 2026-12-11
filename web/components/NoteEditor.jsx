// The note editor shared by the PDF popup and the sidebar draft card. Both
// render the same component bound to the same draft state, so the quotation,
// question and attachments stay synchronised while the user types.
import { AttachmentChips, elementProps, useSelected, selectionClick, confirmDeleteElements } from './DraftElements.jsx';
import { pressElement } from '../draftdrag.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { t } from '../i18n.js';
import { useStore, setState, getState } from '../store.js';
import { updateNote, errorToast, attachmentUrl, addImages, droppedImages, unreadableImageToast } from '../actions.js';
import { noteUsesCapture, noteQuoteChoices, noteQuoteAs } from '../../shared/draftmodel.js';
import { captureNote } from '../notes.js';
import { SourceQuote } from './SourceQuote.jsx';
import { sentText, sentLines, sentRange, rangeAdjusted } from '../../shared/texquote.js';
import { matchesKey, keyBinding, keyLabel, isMac } from '../prefs.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { IconCamera, IconMinus, IconClose, IconCode, IconChevronDown, IconChevronRight, IconFile, IconEdit } from './icons.jsx';
import { QuoteEditor } from './QuoteEditor.jsx';
import { openLightbox } from './Chrome.jsx';
import { AGENT_NAMES } from '../agentnames.js';
import { hint } from '../hint.js';

/** Images pasted into an input (clipboard files). */
export const pastedImages = (e) => [...(e.clipboardData?.files || [])].filter((f) => (f.type || '').startsWith('image/'));

/**
 * A paste that announces a file but delivers no readable one (e.g. an image
 * chosen from a clipboard history list): the user is asked to copy the
 * original image again instead of seeing a failed upload.
 */
export function pasteImagesInto(e, owner) {
  const files = pastedImages(e);
  if (files.length) { e.preventDefault(); addImages(owner, { files }); return true; }
  const types = [...(e.clipboardData?.types || [])];
  const text = types.includes('text/plain') ? e.clipboardData.getData('text/plain') : '';
  if (types.includes('Files') && !text) { e.preventDefault(); unreadableImageToast(); return true; }
  return false;
}

/** Drop handlers that add dropped images (local files or repository images) to `owner`. */
export function imageDropProps(owner) {
  const has = (e) => [...(e.dataTransfer?.types || [])].some((x) => x === 'Files' || x === 'application/x-webaitex-repo-files');
  return {
    onDragOver: (e) => { if (has(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } },
    onDrop: (e) => {
      if (!has(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const d = droppedImages(e.dataTransfer);
      if (d.files.length || d.repoPaths.length) addImages(owner(), d);
    },
  };
}

/** Keyboard handling shared by every chat and note input. */
export function sendKeyHandler(onSend, { onEscape } = {}) {
  return (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      onSend();
    } else if (e.key === 'Escape' && onEscape) {
      e.preventDefault();
      onEscape();
    }
  };
}

/** Character offset of a click inside `root`'s text. */
function clickOffset(e, root) {
  let node = null; let offset = 0;
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(e.clientX, e.clientY);
    if (p) { node = p.offsetNode; offset = p.offset; }
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (r) { node = r.startContainer; offset = r.startOffset; }
  }
  if (!node || !root.contains(node)) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let total = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) return total + offset;
    total += n.textContent.length;
  }
  return null;
}


/** Header location: Line 81 / Lines 81–83 for code Notes, Page 4 for PDF Notes. */
export function noteLocation(note) {
  if (note.reply) return t('{a} reply', { a: AGENT_NAMES[note.reply.agent] });
  if (note.kind === 'point' && note.texPoint) return t('Line {n}', { n: note.texPoint.line });
  if (note.texSource && note.kind !== 'point') {
    // A PDF Note quoting the source: the lines of the part that is sent.
    const l = sentLines(note);
    return l.endLine > l.startLine ? t('Lines {a}–{b}', { a: l.startLine, b: l.endLine }) : t('Line {n}', { n: l.startLine });
  }
  if (note.origin !== 'source' || !note.source) return t('Page {n}', { n: note.page });
  const a = note.source.startLine;
  const b = note.source.endLine || a;
  return b > a ? t('Lines {a}–{b}', { a, b }) : t('Line {n}', { n: a });
}

/**
 * Quotation text as word spans the keyboard can focus (a roving tab stop):
 * `base` is the text's offset within the quotation's textContent.
 */
// A Note card's preview folds past this many lines.
/**
 * A Note card's preview of what it sends: the selected code (without its
 * context), the PDF text, or the screenshot, two rows as displayed (after
 * wrapping) until expanded; a screenshot as tall as two rows, its top part.
 * Expand / Collapse only when something is cut (measured, again when the
 * card's width changes). A click opens the Note's popup on the document,
 * where the range and the kind are changed.
 */
function CardPreview({ note, code, usingCapture, onOpen }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const box = useRef();
  const go = (e) => { e.stopPropagation(); onOpen(); };
  const keys = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } };
  // What is sent: the code, the PDF text (a point's with ▏ where it was clicked), or the region.
  const text = usingCapture ? '' : note.quoteDeleted && note.kind === 'point' && code ? t('(The quoted text was deleted)') : code ? sentText(note) : note.kind === 'rect' && !(note.quote || '').trim() ? t('Selected region') : note.kind === 'point' ? (note.quote || '') : (note.quote || '').replace('▏', '');
  const shot = usingCapture ? attachmentUrl(note.capture.uuid) : null;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return undefined; // expanded: Collapse stays until folded again
    const measure = () => {
      if (!el.isConnected) return;
      if (el.tagName === 'IMG') {
        if (!el.naturalWidth) return;
        el.style.maxWidth = `${el.naturalWidth}px`;
        setCut(el.clientWidth * (el.naturalHeight / el.naturalWidth) > el.clientHeight + 1);
      } else setCut(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    if (el.tagName === 'IMG') el.addEventListener('load', measure);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); el.removeEventListener('load', measure); };
  }, [open, text, shot, code]);
  const more = cut && <button class="linkish note-preview-more" data-action={open ? 'collapse-preview' : 'expand-preview'} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{open ? t('Collapse') : t('Expand')}</button>;
  if (usingCapture) {
    return (
      <div class={`note-preview shot${open ? '' : ' folded'}`} role="button" tabIndex={0} title={t('Show in the document')} onClick={go} onKeyDown={keys}>
        <img ref={box} class="note-shot" src={shot} alt={t('Screenshot of the selected area')} draggable={false} />
        {more}
      </div>
    );
  }
  return (
    <div class="note-preview">
      <div ref={box} class={`note-preview-text${code ? ' code' : ''}${open ? '' : ' folded'}`} data-kind={code ? 'code' : 'text'} role="button" tabIndex={0} title={t('Show in the document')} onClick={go} onKeyDown={keys}>{text}</div>
      {more}
    </div>
  );
}

function QuoteWords({ text, base, active, onFocusWord }) {
  const out = [];
  let last = 0;
  let k = 0;
  for (const m of String(text).matchAll(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const off = base + m.index;
    out.push(<span key={k++} class="quote-word" data-off={off} tabIndex={active === off ? 0 : -1} onFocus={() => onFocusWord(off)}>{m[0]}</span>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * The hover tooltip of a quotation word, rendered on <body> so no pane edge
 * clips it: above the word when there is room, else below, kept inside the
 * viewport.
 */
function QuoteTip({ rect, text }) {
  const ref = useRef();
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(vw - w - 8, rect.left + rect.width / 2 - w / 2));
    let top = rect.top - h - 8;
    if (top < 8) top = Math.min(vh - h - 8, rect.bottom + 8);
    setPos({ left, top });
  }, [rect.left, rect.top, text]);
  return createPortal(
    <div ref={ref} class="quote-tip" role="tooltip" style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : { left: '-9999px', top: '0px' }}>{text}</div>,
    document.body,
  );
}
const QUOTE_TIP_DELAY = 350;

export function NoteEditor({ note, mode, onSend, onDelete, onLocate, collapsed, onToggle, gapBefore = false }) {
  const focusNoteId = useStore((s) => s.focusNoteId);
  // Phones: no source editing.
  const mobile = useStore((s) => !!s.mobile);
  const picked = useSelected(note.id);
  const lifted = useStore((s) => !!(s.elementDrag && s.elementDrag.ids.includes(note.id)));
  // The card is a draft element: Cmd/Ctrl-click selects it, right-click opens
  // its menu; it is dragged by its header or number (onto a tab, +, or between cards).
  const el = elementProps(note.id, 'note', { drag: false });
  const bodyGestures = { 'data-el-id': el['data-el-id'], 'data-el-type': 'note', onClickCapture: el.onClickCapture, onContextMenu: el.onContextMenu };
  // Only cards in the prompt box drag onto tabs; in a document the popup's header moves the popup (NotePopup.jsx).
  const dragProps = mode === 'popup' ? {} : { onPointerDown: (e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) pressElement(e, note.id, { source: rootRef.current || e.currentTarget.closest('.note-card') }); } };
  const inputRef = useRef();
  const rootRef = useRef();
  const quoteRef = useRef();
  const [wordFocus, setWordFocus] = useState(null); // offset of the quotation word that holds the tab stop
  // What the Note sends (Code / PDF / Screenshot); the source quotation with its handles only for Code.
  const choices = noteQuoteChoices(note);
  const quoteAs = noteQuoteAs(note);
  // Code: a text or rectangle Note's source between handles; a point Note's source line with ▏.
  const sourceQuote = quoteAs === 'code' && note.kind !== 'point';
  const pointCode = quoteAs === 'code' && note.kind === 'point';
  // While a handle is pressed the header doesn't change: ⟲ Reset shows (or not) as at the press.
  const [pressedReset, setPressedReset] = useState(null); // null: not pressed; else whether Reset showed
  const showReset = sourceQuote && (pressedReset != null ? pressedReset : rangeAdjusted(note));
  const firstWordOffset = sourceQuote ? (() => {
    const [a, b] = sentRange(note);
    const m = /[\p{L}\p{N}]/u.exec(note.texSource.text.slice(a, b));
    return m ? a - Math.min(a, note.texSource.qs) + m.index : null;
  })() : (() => {
    const q = noteUsesCapture(note) ? '' : note.quote || '';
    const m = /[\p{L}\p{N}]/u.exec(q.replace('▏', ' '));
    return m ? 1 + m.index : null;
  })();
  // null, or { caret, at }: the quote is being edited in place (the caret's offset in the quote box, or null: the selection's start).
  const [editing, setEditing] = useState(null);
  const [quoteMsg, setQuoteMsg] = useState(null);
  const color = noteColor(note.num);
  // The quotation word under the pointer ({ off, el }) and its tooltip ({ rect }).
  const hoverRef = useRef(null);
  const [quoteTip, setQuoteTip] = useState(null);
  const [handleTip, setHandleTip] = useState(null);
  const tipTimer = useRef(0);

  useEffect(() => {
    // Focus the popup editor when a note is created; keep sidebar focus otherwise.
    if (focusNoteId === note.id && mode === 'popup' && inputRef.current) {
      inputRef.current.focus();
      setState({ focusNoteId: null });
    }
  }, [focusNoteId]);

  useEffect(() => {
    const el = inputRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(220, el.scrollHeight)}px`; }
  }, [note.comment, collapsed]);

  const hidePopup = () => { if (getState().popupNoteId === note.id) setState({ popupNoteId: null }); };
  const collapse = () => { if (mode === 'popup') hidePopup(); else if (onToggle) onToggle(true); };

  const owner = () => ({ noteId: note.id });
  const usingCapture = noteUsesCapture(note);

  // Code / PDF / Screenshot: the user's choice is kept (quoteAs); a screenshot is captured when first chosen.
  const choose = async (as, e) => {
    e.stopPropagation();
    // Stored even when it is the current default: a choice made during the lookup is kept when the source arrives.
    if (!choices || !choices[as] || as === note.quoteAs) return;
    if (as === 'screenshot' && !(note.capture && note.capture.uuid)) {
      try {
        const cap = await captureNote(note);
        if (!cap) throw new Error(t('Open the PDF to capture the selected area'));
        updateNote(note.id, { quoteAs: as, capture: cap });
      } catch (err) { errorToast(err); }
      return;
    }
    updateNote(note.id, { quoteAs: as });
  };
  const choiceTitle = (as) => {
    // Rebuilt after its code was edited: the old PDF's text and screenshot are gone.
    if (note.pdfRebuilt && as !== 'code') return t('The PDF was rebuilt');
    if (note.kind === 'point') {
      if (as === 'code') return choices.code ? t('Send the source line, marked where you clicked') : note.mapping ? t('Looking up the TeX source…') : t('The place wasn’t found in the source');
      if (as === 'pdf') return choices.pdf ? t('Send the text around the click as it appears in the PDF') : t('No extractable text in the selection');
      return t('Send a screenshot of the line, marked where you clicked');
    }
    if (as === 'code') return choices.code ? t('Send the TeX source of the selection') : note.mapping ? t('Looking up the TeX source…') : (note.sourceError || t('The TeX source of the selection was not found.'));
    if (as === 'pdf') return choices.pdf ? t('Send the text as it appears in the PDF') : t('No extractable text in the selection');
    return t('Send a screenshot of the selection');
  };
  const CHOICES = [['code', t('Code'), IconCode], ['pdf', t('PDF'), IconFile], ['screenshot', t('Screenshot'), IconCamera]];

  // The quote is edited in place (Code only, not on phones): the pencil, a right-click on a word, or the sync shortcut on it.
  const canEdit = !!note.source && !!note.sourceWritable;
  const editReason = !note.source
    ? (note.mapping ? t('The source location is still being looked up.') : (note.sourceError || t('No source location')))
    : !note.sourceWritable ? t('This source file is read-only here') : null;
  const editable = sourceQuote && mode !== 'card' && !mobile;
  useEffect(() => { if (!editable && editing) setEditing(null); }, [editable]);
  /** A right-click on the quotation turns editing on with the caret at that word. */
  const onQuoteEdit = (e) => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    editQuoteAt(quoteRef.current ? clickOffset(e, quoteRef.current) : null);
  };
  // Hovering a quotation word: after a short rest a tooltip names both ways to
  // edit there; while the pointer is on the word the sync shortcut does what a
  // right-click there does, even with the caret in the prompt. Hovering never
  // moves focus, the caret or the selection.
  const hideTip = () => { clearTimeout(tipTimer.current); hoverRef.current = null; setQuoteTip(null); };
  const onQuoteMove = (e) => {
    if (!editable || !canEdit) return;
    const w = e.target.closest && e.target.closest('.quote-word');
    if (!w) { if (hoverRef.current) hideTip(); return; }
    if (hoverRef.current && hoverRef.current.el === w) return;
    clearTimeout(tipTimer.current);
    hoverRef.current = { off: Number(w.dataset.off), el: w };
    setQuoteTip(null);
    tipTimer.current = setTimeout(() => {
      if (hoverRef.current && hoverRef.current.el === w && w.isConnected) setQuoteTip({ rect: w.getBoundingClientRect(), off: hoverRef.current.off });
    }, QUOTE_TIP_DELAY);
  };
  useEffect(() => {
    if (!editable) return undefined;
    const onKey = (e) => {
      const h = hoverRef.current;
      if (!h || !h.el.isConnected || !matchesKey(e, keyBinding('sync'))) return;
      e.preventDefault();
      e.stopPropagation();
      editRef.current(h.off);
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); clearTimeout(tipTimer.current); };
  }, [editable]);
  useEffect(() => { if (!editable || editing) hideTip(); }, [editable, !!editing]);
  /** The configured shortcut (⌘⌃J / Ctrl+Alt+J) on a focused quotation word acts like right-clicking it. */
  const onQuoteKey = (e) => {
    const w = e.target.closest && e.target.closest('.quote-word');
    if (!w || !quoteRef.current) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      const all = [...quoteRef.current.querySelectorAll('.quote-word')];
      const i = all.indexOf(w);
      const next = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[i + (e.key === 'ArrowRight' ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
      return;
    }
    if (editable && matchesKey(e, keyBinding('sync'))) {
      e.preventDefault();
      e.stopPropagation();
      editQuoteAt(Number(w.dataset.off));
    }
  };
  /** Editing on, the caret at `off` in the quote box (null: the selection's start). */
  const editQuoteAt = (off) => {
    if (!canEdit) { setQuoteMsg(editReason); return; }
    setQuoteMsg(null);
    hideTip();
    setEditing({ caret: off, at: Date.now() });
  };
  const editRef = useRef(null);
  editRef.current = editQuoteAt;

  const quoteView = () => {
    if (note.quoteDeleted && note.kind === 'point' && pointCode) return <span class="quote-deleted">{t('(The quoted text was deleted)')}</span>;
    if (usingCapture) return <img class="note-shot" src={attachmentUrl(note.capture.uuid)} alt={t('Screenshot of the selected area')} draggable={false} />;
    if (note.kind === 'rect' && !(note.quote && note.quote.trim())) return <span>{t('Selected region')}</span>;
    const q = note.quote || '';
    const words = (text, base) => <QuoteWords text={text} base={base} active={wordFocus != null ? wordFocus : firstWordOffset} onFocusWord={setWordFocus} />;
    if (pointCode) {
      const code = sentText(note);
      const at = code.indexOf('▏');
      return <span class="point-code">{code.slice(0, at)}<b class="caret-mark">▏</b>{code.slice(at + 1)}</span>;
    }
    if (note.kind === 'point') {
      const [a = '', b = ''] = q.split('▏');
      return <span>“{words(a, 1)}<b class="caret-mark">▏</b>{words(b, 1 + a.length + 1)}”</span>;
    }
    return <span>“{words(q, 1)}”</span>;
  };

  if (mode === 'card' && collapsed) {
    return (
      <div ref={rootRef} class={`note-card collapsed ${picked ? 'picked el-selected' : ''} ${lifted ? 'lifted' : ''} ${gapBefore ? 'gap-before' : ''}`} data-note-id={note.id} {...hint(`${t('Click: {a}', { a: t('expand this Note') })}\n${t('Drag: {a}', { a: t('move or reorder it') })}`)} {...dragProps} {...bodyGestures}
        onClick={(e) => { if (isMac ? e.metaKey : e.ctrlKey) return; onToggle && onToggle(false); onLocate(note, {}); }}>
        <span class="note-num" style={{ background: color }}>{note.num}</span>
        <span class="note-loc-chip">{noteLocation(note)}</span>
        <span class={`note-summary${sourceQuote ? ' source' : ''}`}>{usingCapture ? t('Screenshot') : sourceQuote || pointCode ? sentText(note).replace(/\s+/g, ' ').slice(0, 80) : (note.kind === 'rect' && !note.quote ? t('Selected region') : `“${(note.quote || '').slice(0, 80)}”`)}</span>
        {note.comment && <span class="note-q-hint">— {note.comment.slice(0, 40)}</span>}
        {(note.images || []).length > 0 && <span class="note-img-count muted small">· {t('{n} image(s)', { n: note.images.length })}</span>}
        <IconChevronRight size={16} class="chev" />
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-note-id={note.id}
      {...bodyGestures}
      class={`note-card ${mode} ${editing ? 'editing' : ''} ${picked ? 'picked el-selected' : ''} ${lifted ? 'lifted' : ''} ${gapBefore ? 'gap-before' : ''}`}
      onClick={(e) => { if (e.target === e.currentTarget) onLocate(note, {}); }}
      // Image files (local or from the repository) attach to this Note.
      {...imageDropProps(owner)}
    >
      <div class="note-head" {...dragProps} {...hint(mode === 'popup' ? `${t('Click: {a}', { a: t('hide this Note') })}${mobile ? '' : `\n${t('Drag: {a}', { a: t('move this popup') })}`}` : `${t('Click: {a}', { a: t('collapse this Note') })}\n${t('Drag: {a}', { a: t('move or reorder it') })}`)} onClick={(e) => {
        if (e.target.closest('button, .note-num, .note-head-loc, .note-head-actions')) return;
        // The card re-renders collapsed before the click bubbles on; its
        // "expand" handler must not see this click.
        e.stopPropagation();
        collapse();
      }}>
        <span class="note-num" role="button" tabIndex={0} title={t('Show in the document ({k}-click to select several)', { k: isMac ? '⌘' : 'Ctrl' })} style={{ background: color }} onClick={(e) => { e.stopPropagation(); onLocate(note, {}); }}>{note.num}</span>
        <span class="note-head-loc" role="button" tabIndex={0} title={t('Show in the document')} onClick={(e) => { e.stopPropagation(); onLocate(note, {}); }}>• {noteLocation(note)}</span>
        {editable && (
          <button type="button" class={`btn ghost icon small edit-code${editing ? ' on' : ''}`} data-action="edit-code" aria-pressed={String(!!editing)} aria-label={t('Edit code')}
            disabled={!canEdit} title={canEdit ? undefined : editReason} {...(canEdit ? hint(t('Edit code')) : {})}
            onClick={(e) => { e.stopPropagation(); if (editing) setEditing(null); else editQuoteAt(null); }}><IconEdit size={14} /></button>
        )}
        <span class="spacer" />
        {choices && mode !== 'card' && (
          <span class="quote-as" role="radiogroup" aria-label={t('What this Note sends')}>
            {CHOICES.filter(([as]) => as in choices).map(([as, label, Icon]) => (
              <button key={as} type="button" role="radio" class={`quote-as-${as}`} data-quote-as={as} aria-checked={String(quoteAs === as)}
                disabled={!choices[as]} title={choiceTitle(as)} aria-label={mobile ? `${label}: ${choiceTitle(as)}` : undefined} onClick={(e) => choose(as, e)}>
                {mobile ? <Icon size={15} /> : label}
              </button>
            ))}
          </span>
        )}
        {showReset && mode !== 'card' && <button class="btn ghost small reset-range" title={t('Send the whole quotation again')} onClick={(e) => { e.stopPropagation(); updateNote(note.id, { texRange: null }); }}>⟲ {t('Reset')}</button>}
        {mode === 'popup' && <button class="dot-btn yellow" title={t('Hide (Esc)')} aria-label={t('Hide this Note')} onClick={(e) => { e.stopPropagation(); hidePopup(); }}><IconMinus size={13} /></button>}
        {mode === 'card' && onToggle && <button class="dot-btn plain" title={t('Collapse')} aria-label={t('Collapse this Note')} onClick={(e) => { e.stopPropagation(); onToggle(true); }}><IconChevronDown size={14} /></button>}
        <button class="dot-btn red" title={t('Delete note')} aria-label={t('Delete note')} onClick={async (e) => { e.stopPropagation(); if (await confirmDeleteElements([note.id])) onDelete?.(); }}><IconClose size={13} /></button>
      </div>
      {mode === 'card'
        ? <CardPreview note={note} code={(sourceQuote && !!note.texSource) || pointCode} usingCapture={usingCapture} onOpen={() => onLocate(note, {})} />
        : sourceQuote && editing
        ? <QuoteEditor key={editing.at} note={note} caret={editing.caret} onClose={() => setEditing(null)} />
        : sourceQuote
        ? <SourceQuote note={note} color={color} mobile={mobile} quoteRef={quoteRef} onTip={setHandleTip} onPress={(on) => setPressedReset(on ? rangeAdjusted(note) : null)}
            words={(text, base) => <QuoteWords text={text} base={base} active={wordFocus != null ? wordFocus : firstWordOffset} onFocusWord={setWordFocus} />}
            boxProps={{ onContextMenu: onQuoteEdit, onKeyDown: onQuoteKey, onPointerMove: onQuoteMove, onPointerLeave: hideTip }} />
        : <div class="note-quote" ref={quoteRef} data-source={note.source ? 'yes' : 'no'} onContextMenu={onQuoteEdit} onKeyDown={onQuoteKey} onPointerMove={onQuoteMove} onPointerLeave={hideTip}>{quoteView()}</div>}
      {mode !== 'card' && quoteTip && !handleTip && <QuoteTip rect={quoteTip.rect} text={t('Right-click or press {k} to edit the code at this word.', { k: keyLabel(keyBinding('sync')) })} />}
      {handleTip && <QuoteTip rect={handleTip.rect} text={handleTip.text} />}
      {mode !== 'card' && quoteMsg && <div class="note-warn">{quoteMsg}</div>}
      {mode !== 'card' && note.sourceError && !quoteMsg && <div class="note-warn">{note.sourceError}</div>}
      <textarea
        ref={inputRef}
        class="note-input"
        rows={1}
        placeholder={t('Ask about this passage…')}
        value={note.comment}
        // A popup already sits at its Note; scrolling there on focus would move the prompt out from under the pointer.
        onFocus={() => { if (mode !== 'popup') onLocate(note, { keepFocus: true }); }}
        onInput={(e) => updateNote(note.id, { comment: e.currentTarget.value })}
        onKeyDown={(e) => {
          // A popup only writes the Note (Enter: a new line; sending is the prompt box's); Esc hides it.
          if (mode === 'popup') { if (e.key === 'Escape') { e.preventDefault(); hidePopup(); } return; }
          if (onSend) sendKeyHandler(() => onSend())(e);
        }}
        onPaste={(e) => pasteImagesInto(e, owner())}
      />
      <AttachmentChips images={note.images} />
    </div>
  );
}
