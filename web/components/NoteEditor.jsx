// The note editor shared by the PDF popup and the sidebar draft card. Both
// render the same component bound to the same draft state, so the quotation,
// question and attachments stay synchronised while the user types.
import { useTouchOnly } from '../touch.js';
import { DeafNotice, MicButton, RecordingStrip } from './Recording.jsx';
import { AttachmentChips, elementProps, useSelected, selectionClick, confirmDeleteElements } from './DraftElements.jsx';
import { pressElement } from '../draftdrag.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { t } from '../i18n.js';
import { notePages } from '../../shared/message.js';
import { useStore, setState, getState } from '../store.js';
import { updateNote, errorToast, attachmentUrl, activeDraftId, droppedImages, noteRecipient, chatKey, shownConversation, copyText, agentHears, draftUnheard } from '../actions.js';
import { startedId } from '../../shared/convid.js';
import { recordingOf } from '../recorder.js';
import { addImages, unreadableImageToast, imageMimeOf, uploadBlock, uploadsIn } from '../imageuploads.js';
import { sendButtonState } from '../sendstate.js';
import { noteUsesCapture, noteQuoteChoices, noteQuoteAs, isMarkdownRect, isMarkdownText } from '../../shared/draftmodel.js';
import { captureNote, refreshCapture } from '../notes.js';
import { SourceQuote } from './SourceQuote.jsx';
import { ReplyQuote } from './ReplyQuote.jsx';
import { replyRangeMoved, resetReplyRange } from '../replynotes.jsx';
import { sentText, sentLines, sentRange, rangeAdjusted } from '../../shared/texquote.js';
import { matchesKey, keyBinding, keyLabel, isMac } from '../prefs.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { IconCamera, IconImage, IconMinus, IconClose, IconCode, IconChevronDown, IconChevronRight, IconFile, IconEdit, IconLocate, IconWarning, IconSend, IconCopy } from './icons.jsx';
import { QuoteEditor } from './QuoteEditor.jsx';
import { Picture } from './Picture.jsx';
import { AGENT_NAMES, agentName } from '../agentnames.js';
import { hint } from '../hint.js';
import { sendFromPromptBox } from '../promptsend.js';
import { cardInputHeight } from '../cardtext.js';

/** Images pasted into an input (clipboard files). */
export const pastedImages = (e) => [...(e.clipboardData?.files || [])].filter((f) => !!imageMimeOf(f));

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

/**
 * Phones (update37) and tablets without a mouse (update44): the system's photo
 * library and camera, several photos at once; they become attachments like
 * pasted ones (HEIC converted by the server). Nothing on a computer, where
 * images are pasted or dropped.
 */
const usePicksPhotos = () => { const touch = useTouchOnly(); return useStore((s) => !!s.mobile) || touch; };
export function ImageButton({ owner, className = '' }) {
  const shown = usePicksPhotos();
  const inputRef = useRef();
  const target = useRef(null); // whose photos these are: known when the picker opens
  if (!shown) return null;
  return (
    <>
      <button type="button" class={`image-btn ${className}`} data-action="attach-images" title={t('Attach images')} aria-label={t('Attach images')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); target.current = owner(); inputRef.current.click(); }}><IconImage size={17} /></button>
      <input ref={inputRef} type="file" accept="image/*" multiple hidden data-image-picker onClick={(e) => e.stopPropagation()}
        onChange={(e) => { const files = [...e.currentTarget.files]; e.currentTarget.value = ''; if (files.length) addImages(target.current || owner(), { files }); }} />
    </>
  );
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
  if (note.origin !== 'source' || !note.source) { const [p, q] = notePages(note); return q ? t('Pages {a}–{b}', { a: p, b: q }) : t('Page {n}', { n: p }); }
  const a = note.source.startLine;
  const b = note.source.endLine || a;
  return b > a ? t('Lines {a}–{b}', { a, b }) : t('Line {n}', { n: a });
}

/** The screenshot a Note sends. */
const Shot = ({ capture }) => <Picture class="note-shot" pic={{ id: capture.uuid, sha: capture.sha, url: attachmentUrl(capture.uuid) }} alt={t('Screenshot of the selected area')} draggable={false} />;

/**
 * A Note card's preview (update24): what the Note sends now, in the mode
 * chosen in its popup (Code: the source between the handles; PDF or Preview:
 * the text; Screenshot: the image), in a block of about three lines that
 * scrolls with the wheel (past its top or bottom the prompt box scrolls).
 * Clicking it does nothing, so its text can be selected.
 */
function CardPreview({ note, code, usingCapture }) {
  const text = usingCapture ? '' : note.quoteDeleted && note.kind === 'point' && code ? t('(The quoted text was deleted)') : code ? sentText(note) : note.kind === 'rect' && !(note.quote || '').trim() ? t('Selected region') : note.kind === 'point' ? (note.quote || '') : (note.quote || '').replace('▏', '');
  if (usingCapture) {
    return (
      <div class="note-preview shot" data-preview="screenshot">
        <Shot capture={note.capture} />
      </div>
    );
  }
  return <CardPreviewText text={text} code={code} />;
}

/**
 * A card's quote preview text: its size and height follow the card's state
 * (update29: normal and taller while typing, smaller and compact after; CSS),
 * never its content.
 */
function CardPreviewText({ text, code }) {
  return (
    <div class="note-preview" data-preview={code ? 'code' : 'text'}>
      <div class={`note-preview-text${code ? ' code' : ''}`} data-kind={code ? 'code' : 'text'}>{text}</div>
    </div>
  );
}

/**
 * The notice a Note's popup shows (the PDF rebuilt, the quote deleted, the
 * source still being looked up, the source not found), or null: the card
 * shows it as a small ⚠ with the same text.
 */
export function noteNotice(note) {
  if (note.pdfRebuilt) return t('The PDF was rebuilt');
  if (note.quoteDeleted) return t('The quoted text was deleted');
  if (note.mapping && !note.texSource && !note.texPoint) return t('Looking up the TeX source…');
  if (note.sourceError) return note.sourceError;
  return null;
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

/** Two lines of a card's question field (its line height and padding), in px. */
/** A card's question field height in its state (update29): its text, at most the state's lines. */
/** The question field of a Note (card or popup) took the focus: its card grows (update30). */
export function noteQuestionFocus(id) {
  if (getState().typingNoteId !== id) setState({ typingNoteId: id });
}
/** It lost the focus: the card goes back to compact unless the focus went to the same Note's other field. */
export function noteQuestionBlur(id) {
  setTimeout(() => {
    const a = document.activeElement;
    if (a && a.dataset && a.dataset.noteQuestion === id) return;
    if (getState().typingNoteId === id) setState({ typingNoteId: null });
  }, 0);
}

function cardInputPx(el, typing) {
  const cs = getComputedStyle(el);
  const line = parseFloat(cs.lineHeight) || 1.4 * (parseFloat(cs.fontSize) || 12);
  const extra = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  return cardInputHeight({ scrollHeight: el.scrollHeight, line, extra, typing });
}

/** A Note on a Markdown document (its preview). */
const isMarkdownNote = (note) => typeof note.doc === 'string' && note.doc.startsWith('md:');

/**
 * A document Note's send icon (update25), in the lower-right corner of its
 * question field: it does what Enter there does, submitting the whole draft
 * to the recipient (the focused agent, else the leftmost one shown in the
 * toolbar), queued while that conversation works. Its colour, tooltip and
 * label follow the recipient at once; with every agent hidden it is off.
 */
/** A Note's question field with its buttons in the corner: photos on a touch screen, the microphone, in a popup the send icon. A card's field without any stands alone. */
function InputBox({ popup, owner, children }) {
  const photos = usePicksPhotos();
  const mic = useStore((s) => { const a = noteRecipient(s); return recordingOf(owner(), s) || (!!a && agentHears(a, undefined, s) === true); });
  const box = popup || photos || mic ? `note-input-box${photos ? ' with-image' : ''}${popup ? '' : ' no-send'}` : 'note-input-plain';
  return <div class={box}>{children}<ImageButton owner={owner} className="note-image" /><MicButton owner={owner} className="note-mic" size={photos ? 17 : 15} />{popup && <NoteSendIcon />}</div>;
}

export function NoteSendIcon() {
  const mobile = useStore((s) => !!s.mobile);
  const agent = useStore((s) => noteRecipient(s));
  const conversation = useStore((s) => (agent ? shownConversation(agent, s) : null));
  const chat = useStore((s) => (agent ? (s.chats || {})[chatKey(agent, conversation)] || null : null));
  useStore((s) => (agent ? agentName(agent, s) : '')); // a new display name shows at once
  const uploads = useStore((s) => uploadBlock(activeDraftId(s), s));
  const deaf = useStore((s) => draftUnheard(agent, activeDraftId(s), s));
  const state = agent ? sendButtonState(chat, { agent, sessionId: startedId(conversation), draftEmpty: false, uploads, deaf }) : null;
  const label = state ? state.iconTip : t('Every agent is hidden in the toolbar');
  return (
    <button type="button" class={`note-send${agent ? ` send-${agent}` : ''}`} data-action="note-send" data-agent={agent || undefined} data-send-state={state ? state.kind : undefined}
      disabled={!agent || state.blocked} title={label} aria-label={label}
      // The question field keeps the focus (and its caret).
      onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); sendFromPromptBox(); }}>{state && state.kind === 'uploading' ? <span class="spinner" /> : <IconSend size={mobile ? 20 : 14} />}</button>
  );
}

export function NoteEditor({ note, mode, onSend, onDelete, onLocate, collapsed, onToggle, gapBefore = false, rangePatch = null }) {
  const focusNoteId = useStore((s) => s.focusNoteId);
  // Phones: no source editing.
  const mobile = useStore((s) => !!s.mobile);
  const picked = useSelected(note.id);
  const attached = note.images || [];
  const audioCount = attached.filter((x) => x.type === 'audio').length;
  const imageCount = attached.length - audioCount + useStore((s) => uploadsIn(s.uploads, { noteId: note.id }).filter((u) => !attached.some((x) => x.id === u.id)).length);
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
  // A sidebar card is in its typing state while the question field of its Note has the focus, in the card
  // or in the Note's popup (update29, shared between the two: update30); kept while the focus moves between them.
  const typing = useStore((s) => s.typingNoteId === note.id);
  const [wordFocus, setWordFocus] = useState(null); // offset of the quotation word that holds the tab stop
  // What the Note sends (Code / PDF / Screenshot); the source quotation with its handles only for Code.
  const choices = noteQuoteChoices(note);
  const quoteAs = noteQuoteAs(note);
  const markdown = isMarkdownRect(note);
  const markdownText = isMarkdownText(note);
  // The active card of a Note on an agent reply has the handles too: it has no popup (update39).
  const activeCard = useStore((s) => s.activeNoteId === note.id);
  const replyHandles = mode === 'card' && activeCard && !!note.reply && note.kind !== 'point';
  // Code: a text or rectangle Note's source between handles; a point Note's source line with ▏.
  const sourceQuote = quoteAs === 'code' && note.kind !== 'point';
  const pointCode = quoteAs === 'code' && note.kind === 'point';
  // While a handle is pressed the header doesn't change: ⟲ Reset shows (or not) as at the press.
  const [pressedReset, setPressedReset] = useState(null); // null: not pressed; else whether Reset showed
  const moved = replyHandles ? replyRangeMoved(note) : sourceQuote && rangeAdjusted(note);
  const showReset = (sourceQuote || replyHandles) && (pressedReset != null ? pressedReset : moved);
  /** The handles' range; the source lines a Markdown Note names, and what its preview shows there, go with it. */
  const setRange = (next) => updateNote(note.id, (n) => {
    const whole = [n.texSource.qs, n.texSource.qe];
    const texRange = next && (next[0] !== whole[0] || next[1] !== whole[1]) ? next : null;
    const lines = n.texSource.lang === 'markdown' && n.source ? { source: { ...n.source, ...sentLines({ ...n, texRange }) } } : {};
    return { texRange, ...lines, ...(rangePatch ? rangePatch(n, texRange || whole) : {}) };
  });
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

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    // A card's question grows to its state's lines, then scrolls (update29); a popup's to 220 px.
    // Measuring resets its scroll: kept, and at the end while the caret is there (update25).
    const top = el.scrollTop;
    const atEnd = el.selectionStart === el.value.length;
    el.style.height = 'auto';
    el.style.height = `${mode === 'card' ? cardInputPx(el, typing) : Math.min(220, el.scrollHeight)}px`;
    el.scrollTop = atEnd && document.activeElement === el ? el.scrollHeight : top;
    // A popup sized by hand scrolls its body: the field (its last line, its send icon) stays in sight while typing.
    if (mode === 'popup' && document.activeElement === el) {
      const box = el.closest('.note-input-box') || el;
      const body = el.closest('.note-popup-body');
      if (body && body.scrollHeight > body.clientHeight) {
        const b = box.getBoundingClientRect();
        const r = body.getBoundingClientRect();
        if (b.bottom > r.bottom) body.scrollTop += b.bottom - r.bottom + 4;
        else if (b.top < r.top) body.scrollTop -= r.top - b.top + 4;
      }
    }
  }, [note.comment, collapsed, typing]);

  // A card's question field measures its height again when the sidebar's width changes.
  useEffect(() => {
    const el = inputRef.current;
    if (mode !== 'card' || !el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = 'auto';
      el.style.height = `${cardInputPx(el, typingRef.current)}px`;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed]);
  const typingRef = useRef(typing);
  typingRef.current = typing;
  // Grown for typing: the card stays in view (the cards below move down).
  useLayoutEffect(() => {
    if (mode !== 'card' || !typing || !rootRef.current) return;
    const card = rootRef.current;
    const box = card.closest('.draft-body, .draft-notes') || card.parentElement;
    if (!box) return;
    const c = card.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (c.bottom > b.bottom && c.height <= b.height) card.scrollIntoView({ block: 'nearest' });
  }, [typing]);

  // A Markdown box sending its screenshot without one (made, or the preview changed under it): taken again.
  useEffect(() => { if (markdown && quoteAs === 'screenshot' && !(note.capture && note.capture.uuid)) refreshCapture(note.id, note.preview.rect); }, [markdown, quoteAs, note.capture && note.capture.uuid, note.preview && note.preview.rect]);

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
        if (!cap) throw new Error(markdown ? t('Open the document’s preview to capture the box') : t('Open the PDF to capture the selected area'));
        updateNote(note.id, { quoteAs: as, capture: cap });
      } catch (err) { errorToast(err); }
      return;
    }
    updateNote(note.id, { quoteAs: as });
  };
  const choiceTitle = (as) => {
    // A Markdown preview's box (update25).
    if (markdown) {
      if (as === 'code') return choices.code ? t('Send the Markdown source of the box') : note.quoteDeleted ? t('The quoted text was deleted') : (note.sourceError || t('The source of this box could not be located exactly, so Code is off. Preview and Screenshot still work.'));
      if (as === 'pdf') return choices.pdf ? t('Send the text inside the box as the preview shows it') : t('No text in the box');
      return t('Send a screenshot of the box as rendered');
    }
    // Rebuilt after its code was edited: the old PDF's text and screenshot are gone.
    if (markdownText && (as !== 'code' || choices.code)) return as === 'code' ? t('Send the Markdown source of the selection') : t('Send the selected text as the preview shows it');
    if (note.pdfRebuilt && as !== 'code') return t('The PDF was rebuilt');
    if (note.kind === 'point') {
      if (as === 'code') return choices.code ? t('Send the source line, marked where you clicked') : note.mapping ? t('Looking up the TeX source…') : t('The place wasn’t found in the source');
      if (as === 'pdf') return choices.pdf ? t('Send the text around the click as it appears in the PDF') : t('No extractable text in the selection');
      return t('Send a screenshot of the line, marked where you clicked');
    }
    if (as === 'code' && note.beamer) return t("Code mode isn't supported for Beamer");
    if (as === 'code') return choices.code ? t('Send the TeX source of the selection') : note.mapping ? t('Looking up the TeX source…') : (note.sourceError || t('The TeX source of the selection was not found.'));
    if (as === 'pdf') return choices.pdf ? t('Send the text as it appears in the PDF') : t('No extractable text in the selection');
    return t('Send a screenshot of the selection');
  };
  // A Markdown Note's second choice is its preview's text.
  const CHOICES = [['code', t('Code'), IconCode], ['pdf', isMarkdownNote(note) ? t('Preview') : t('PDF'), IconFile], ['screenshot', t('Screenshot'), IconCamera]];
  const notice = noteNotice(note);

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
    if (usingCapture) return <Shot capture={note.capture} />;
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
        {imageCount > 0 && <span class="note-img-count muted small">· {t('{n} image(s)', { n: imageCount })}</span>}
        {audioCount > 0 && <span class="note-img-count muted small">· {t('{n} recording(s)', { n: audioCount })}</span>}
        <IconChevronRight size={16} class="chev" />
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-note-id={note.id}
      {...bodyGestures}
      class={`note-card ${mode} ${mode === 'card' ? (typing ? 'typing' : 'compact') : ''} ${editing ? 'editing' : ''} ${picked ? 'picked el-selected' : ''} ${lifted ? 'lifted' : ''} ${gapBefore ? 'gap-before' : ''}`}
      onClick={(e) => { if (e.target === e.currentTarget) onLocate(note, {}); }}
      // Image files (local or from the repository) attach to this Note.
      {...imageDropProps(owner)}
    >
      <div class="note-head" {...dragProps} {...hint(mode === 'popup' ? `${t('Click: {a}', { a: t('hide this Note') })}${mobile ? '' : `\n${t('Drag: {a}', { a: t('move this popup') })}`}` : `${t('Click: {a}', { a: t('collapse this Note') })}\n${t('Drag: {a}', { a: t('move or reorder it') })}`)} onClick={(e) => {
        if (e.target.closest('button, .note-num, .note-head-loc, .note-head-actions, .note-notice')) return;
        // The card re-renders collapsed before the click bubbles on; its
        // "expand" handler must not see this click.
        e.stopPropagation();
        collapse();
      }}>
        <span class="note-num" role="button" tabIndex={0} title={t('Show in the document ({k}-click to select several)', { k: isMac ? '⌘' : 'Ctrl' })} style={{ background: color }} onClick={(e) => { e.stopPropagation(); onLocate(note, {}); }}>{note.num}</span>
        <span class="note-head-loc" role="button" tabIndex={0} title={t('Show in the document')} onClick={(e) => { e.stopPropagation(); onLocate(note, {}); }}>• {noteLocation(note)}</span>
        {mode === 'card' && <button type="button" class="dot-btn plain note-locate" data-action="locate-note" title={t('Locate in document')} aria-label={t('Locate in document')} onClick={(e) => { e.stopPropagation(); onLocate(note, {}); }}><IconLocate size={14} /></button>}
        {mode === 'card' && choices && (
          <span class="quote-as card-quote-as" role="radiogroup" aria-label={t('What this Note sends')}>
            {CHOICES.filter(([as]) => as in choices).map(([as, label, Icon]) => (
              <button key={as} type="button" role="radio" class={`quote-as-${as}`} data-quote-as={as} aria-checked={String(quoteAs === as)}
                disabled={!choices[as]} title={choices[as] ? label : as === 'code' && note.beamer ? choiceTitle(as) : `${label}: ${choiceTitle(as)}`} aria-label={label} onClick={(e) => choose(as, e)}>
                <Icon size={13} />
              </button>
            ))}
          </span>
        )}
        {mode === 'card' && notice && <span class="note-notice" data-notice role="img" aria-label={notice} title={notice}><IconWarning size={13} /></span>}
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
        {showReset && (mode !== 'card' || replyHandles) && <button class="btn ghost small reset-range" title={t('Send the whole quotation again')} onClick={(e) => { e.stopPropagation(); if (replyHandles) resetReplyRange(note); else setRange(null); }}>⟲ {t('Reset')}</button>}
        {mode === 'popup' && <button class="dot-btn yellow" title={t('Hide (Esc)')} aria-label={t('Hide this Note')} onClick={(e) => { e.stopPropagation(); hidePopup(); }}><IconMinus size={13} /></button>}
        {mode === 'card' && onToggle && <button class="dot-btn plain" title={t('Collapse')} aria-label={t('Collapse this Note')} onClick={(e) => { e.stopPropagation(); onToggle(true); }}><IconChevronDown size={14} /></button>}
        <button class="dot-btn red" title={t('Delete note')} aria-label={t('Delete note')} onClick={async (e) => { e.stopPropagation(); if (await confirmDeleteElements([note.id])) onDelete?.(); }}><IconClose size={13} /></button>
      </div>
      {replyHandles
        ? <ReplyQuote note={note} color={color} mobile={mobile} quoteRef={quoteRef} onTip={setHandleTip} onPress={(on) => setPressedReset(on ? replyRangeMoved(note) : null)}
            fallback={<CardPreview note={note} code={false} usingCapture={false} />} />
        : mode === 'card'
        ? <CardPreview note={note} code={(sourceQuote && !!note.texSource) || pointCode} usingCapture={usingCapture} />
        : sourceQuote && editing
        ? <QuoteEditor key={editing.at} note={note} caret={editing.caret} onClose={() => setEditing(null)} />
        : sourceQuote
        ? <SourceQuote src={note.texSource} pieces={[sentRange(note)]} onRange={setRange} color={color} mobile={mobile} quoteRef={quoteRef} onTip={setHandleTip} onPress={(on) => setPressedReset(on ? rangeAdjusted(note) : null)}
            words={(text, base) => <QuoteWords text={text} base={base} active={wordFocus != null ? wordFocus : firstWordOffset} onFocusWord={setWordFocus} />}
            boxProps={{ onContextMenu: onQuoteEdit, onKeyDown: onQuoteKey, onPointerMove: onQuoteMove, onPointerLeave: hideTip }} />
        : <div class={`note-quote${(markdown || markdownText) && quoteAs === 'pdf' ? ' with-copy' : ''}`} ref={quoteRef} data-source={note.source ? 'yes' : 'no'} onContextMenu={onQuoteEdit} onKeyDown={onQuoteKey} onPointerMove={onQuoteMove} onPointerLeave={hideTip}>
            {quoteView()}
            {/* Preview (update25): the box's text, copied with one click. */}
            {(markdown || markdownText) && quoteAs === 'pdf' && <button type="button" class="dot-btn plain quote-copy" data-action="copy-preview-text" title={t('Copy the text')} aria-label={t('Copy the text')}
              onClick={(e) => { e.stopPropagation(); copyText(note.quote || ''); }}><IconCopy size={13} /></button>}
          </div>}
      {mode !== 'card' && quoteTip && !handleTip && <QuoteTip rect={quoteTip.rect} text={t('Right-click or press {k} to edit the code at this word.', { k: keyLabel(keyBinding('sync')) })} />}
      {handleTip && <QuoteTip rect={handleTip.rect} text={handleTip.text} />}
      {mode !== 'card' && quoteMsg && <div class="note-warn">{quoteMsg}</div>}
      {mode !== 'card' && note.sourceError && !quoteMsg && <div class="note-warn">{note.sourceError}</div>}
      <RecordingStrip owner={{ noteId: note.id }} />
      <InputBox popup={mode === 'popup'} owner={owner}>
      <textarea
        ref={inputRef}
        class="note-input"
        rows={1}
        placeholder={t('Ask about this passage…')}
        value={note.comment}
        // A popup already sits at its Note; scrolling there on focus would move the prompt out from under the pointer.
        data-note-question={note.id}
        onFocus={() => { noteQuestionFocus(note.id); if (mode !== 'popup') onLocate(note, { keepFocus: true }); }}
        onBlur={() => noteQuestionBlur(note.id)}
        onInput={(e) => updateNote(note.id, { comment: e.currentTarget.value })}
        onKeyDown={(e) => {
          // A popup: Enter submits the whole draft of the prompt box on the left, as Enter there does and
          // as its send icon does (Shift+Enter: a new line; an input method composing: only the composition);
          // Esc hides it (update24, update25).
          if (mode === 'popup') { sendKeyHandler(() => sendFromPromptBox(), { onEscape: hidePopup })(e); return; }
          if (onSend) sendKeyHandler(() => onSend())(e);
        }}
        onPaste={(e) => pasteImagesInto(e, owner())}
      />
      </InputBox>
      {mode === 'popup' && <NotSent noteId={note.id} />}
      {mode === 'popup' && <DeafNotice noteId={note.id} />}
      <AttachmentChips images={note.images} owner={{ noteId: note.id }} />
    </div>
  );
}

/** A phone's Note that could not be sent (promptsend.js): open again as it was, with the way to try once more. */
function NotSent({ noteId }) {
  const failed = useStore((s) => s.phoneSendFailed === noteId);
  if (!failed) return null;
  return <div class="note-warn note-not-sent" role="alert"><span>{t('This Note could not be sent.')}</span><button class="btn small" data-action="send-again" onClick={(e) => { e.stopPropagation(); sendFromPromptBox(); }}>{t('Try again')}</button></div>;
}
