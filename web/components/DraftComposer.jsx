// The editor of one draft: its Note cards (document and chat Notes, numbered
// in order), its standalone images and its general Prompt input. The lower-
// left pane and the "Draft editor" tab of Preview & edit message render this
// same component for the same draft, so edits in either show in both.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useStore, getState, setState } from '../store.js';
import { t } from '../i18n.js';
import { isMac } from '../prefs.js';
import { getDraft, activeDraftId, setPromptText, draftMessagePreview, draftBinding, setDraftBinding, currentConversation } from '../actions.js';
import { currentSelection, clearElementSelection, effectiveSelection } from '../drafts.js';
import { pressElement } from '../draftdrag.js';
import { noteKey } from '../notekeys.js';
import { NoteEditor, sendKeyHandler, imageDropProps, pasteImagesInto } from './NoteEditor.jsx';
import { AttachmentChips, selectionClick, elementContextMenu, confirmDeleteElements } from './DraftElements.jsx';
import { DeafNotice, Recording, RecordingStrip } from './Recording.jsx';
import { openLightbox } from './Chrome.jsx';
import { Picture } from './Picture.jsx';
import { FileRefMarkdown, SuggestionText } from './ChatMessages.jsx';
import { restoreNoteSelection, locateNote, screenshotNote } from '../notes.js';
import { justAsked, openReplyAnnotation } from '../replynotes.jsx';
import { IconClose, IconEdit } from './icons.jsx';
import { isAttachment } from '../../shared/recording.js';
import { noteQuote } from '../../shared/message.js';
import { noteQuoteAs } from '../../shared/draftmodel.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { useAgentName } from '../agentnames.js';
import { hint as quickHint } from '../hint.js';

const letters = (x) => String(x || '').replace(/[^\p{L}\p{N}]/gu, '');
/**
 * Send preview: a Note's TeX source quotation shows as it is sent, in a
 * monospace font on the Note's tint with its own line breaks (Markdown would
 * fold its lines and render its math).
 */
function markSourceQuotes(root, notes) {
  if (!root) return;
  const quotes = [...root.querySelectorAll(':scope > .md > blockquote')];
  let k = 0;
  for (const n of notes) {
    const q = noteQuote(n);
    if (!q) continue;
    let i = k;
    while (i < quotes.length && !letters(quotes[i].textContent).length && letters(q).length) i += 1;
    const bq = quotes[i];
    if (!bq) break;
    k = i + 1;
    if (noteQuoteAs(n) !== 'code') continue;
    bq.className = 'source-q';
    bq.style.setProperty('--note-color', noteColor(n.num));
    bq.textContent = q;
  }
}


/** Esc, Cancel selection and clicks on blank space leave selection mode. */
function useSelectionExit() {
  const on = useStore((s) => !!currentSelection(s));
  useEffect(() => {
    if (!on) return undefined;
    const key = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); clearElementSelection(); } };
    const click = (e) => {
      const el = e.target;
      if (!el || !el.closest) return;
      if (el.closest('[data-el-id], button, input, textarea, select, a, .context-menu, .modal, .menu, [role="menu"], .draft-strip-wrap')) return;
      clearElementSelection();
    };
    window.addEventListener('keydown', key);
    document.addEventListener('click', click, true);
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('click', click, true); };
  }, [on]);
}

/**
 * The composer of the selected draft.
 *   agent: the panel's agent (placeholder, Send)
 *   big: the enlarged copy in Preview & edit message
 *   onSend(): Enter in an input
 *   suggestion: { inline, strip, accept(), dismiss() } or null
 *   onUpArrow(): ↑ in the empty input (recall the last prompt)
 */
export function DraftComposer({ agent, big = false, onSend, suggestion = null, onUpArrow = null, hint = null }) {
  const agentName = useAgentName(agent);
  const draft = useStore((s) => getDraft(s));
  const draftId = useStore((s) => activeDraftId(s));
  const activeNoteId = useStore((s) => s.activeNoteId);
  const focusCardId = useStore((s) => s.focusCardId);
  const sel = useStore((s) => currentSelection(s));
  const drag = useStore((s) => s.elementDrag || null);
  const binding = useStore((s) => draftBinding(draftId, s));
  const [collapsedIds, setCollapsed] = useState({});
  const [handle, setHandle] = useState(false);
  const inputRef = useRef();
  const composing = useRef(false);
  // The phone layout: a phone keyboard has no Tab, so a space typed into the empty input accepts the suggestion.
  const phone = useStore((s) => !!s.mobile);
  const hintRef = useRef();
  const hintId = useRef(`input-hint-${Math.random().toString(36).slice(2)}`).current;
  useSelectionExit();
  const notes = draft.notes;
  const promptId = draft.prompt ? draft.prompt.id : null;
  const selecting = !!sel;
  const wiggle = sel && Date.now() - sel.since < 700;

  // A Note opened from the chat or a reader marker: expand its card and focus its comment.
  useEffect(() => {
    if (!focusCardId || big) return;
    setCollapsed((c) => ({ ...c, [focusCardId]: false }));
    setTimeout(() => {
      const card = document.querySelector(`.agent-panel .draft-body .note-card[data-note-id="${focusCardId}"]`);
      if (card) { card.scrollIntoView({ block: 'nearest' }); const ta = card.querySelector('.note-input'); if (ta) ta.focus({ preventScroll: true }); }
      setState({ focusCardId: null });
    }, 0);
  }, [focusCardId]);

  const target = drag && drag.target && drag.target.draftId === draftId ? drag.target : null;
  const lifted = (id) => !!(drag && drag.ids.includes(id));
  const promptSelected = !!(sel && promptId && sel.ids.includes(promptId));
  const text = draft.text;
  const owner = () => ({ draftId: activeDraftId() });

  // The empty conversation's settings in the placeholder: the input keeps the
  // height that fits them until the first message, so typing does not move it.
  const placeholder = notes.length ? t('General comment (optional)') : t('Message {a}…', { a: agentName });
  const showHint = !!hint && !big;
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const h = showHint && hintRef.current ? hintRef.current.offsetHeight : 0;
    el.style.minHeight = h ? `${h}px` : '';
  });

  /** Phone layout: a single space typed into the empty input, outside a composition, while a suggestion shows. */
  const spaceAccepts = (el, inserted) => phone && !big && !!(suggestion && suggestion.inline) && !composing.current && inserted && !(text || '').length && el && (el.value === '' || el.value === ' ');

  // Writing in the card of a Note on another conversation's reply stays in this conversation; its location label goes there (update39).
  const here = (r) => r.agent === agent && r.sessionId === currentConversation(agent);
  const onLocate = (note, opts) => {
    if (!note.reply) return locateNote(note, opts);
    if (opts && opts.keepFocus && (justAsked(note) || !here(note.reply))) { setState({ activeNoteId: note.id }); return undefined; }
    return openReplyAnnotation(note);
  };

  return (
    <div class={`draft-body ${big ? 'big' : ''} ${selecting ? 'selecting' : ''} ${wiggle ? 'wiggle' : ''}`} data-draft={draftId}>
      {selecting && !big && (
        <div class="selection-bar small" role="status">
          <span>{t('{n} items selected', { n: effectiveSelection(sel.ids).length })}</span>
          <span class="spacer" />
          <button class="btn tiny" onClick={() => confirmDeleteElements(sel.ids)}>{t('Delete…')}</button>
          <button class="btn tiny" data-action="cancel-selection" onClick={clearElementSelection}>{t('Cancel selection')}</button>
        </div>
      )}
      {notes.length > 0 && (
        <div class={`draft-notes ${target && target.noteId == null && drag && drag.types.includes('note') ? 'reordering' : ''}`} data-drop="notes">
          {notes.map((n) => (
            <NoteEditor key={noteKey(n.id)} note={n} mode="card" total={notes.length}
              gapBefore={!!target && !target.noteId && target.before === n.id && drag.types.includes('note')}
              collapsed={!big && n.id !== activeNoteId && (collapsedIds[n.id] === true || (notes.length > 1 && collapsedIds[n.id] !== false))}
              onToggle={(collapse) => {
                setCollapsed((c) => ({ ...c, [n.id]: !!collapse }));
                if (collapse) { if (getState().activeNoteId === n.id) setState({ activeNoteId: null }); } else setState({ activeNoteId: n.id });
              }}
              onSend={onSend}
              onDelete={() => restoreNoteSelection(n)}
              onLocate={onLocate}
              screenshotFn={screenshotNote} />
          ))}
          {target && !target.noteId && target.before == null && drag.types.includes('note') && <div class="note-gap-end" aria-hidden="true" />}
        </div>
      )}
      <div class={`general ${target && !target.noteId && drag && drag.types.every(isAttachment) ? 'drop-target' : ''}`} data-drop="general" {...imageDropProps(owner)}>
        <AttachmentChips images={draft.images} owner={{ draftId }} className="general-images" />
        {binding && (
          <div class="file-banner small rewind-banner" data-rewind={binding.rewound ? 'rewound' : 'pending'} role="status">
            <IconEdit size={13} />
            <span>{binding.rewound ? t('Conversation rewound. Revision not sent.') : t('Sending will restart from this message and delete all later chat history.')}</span>
            <button class="banner-x" title={t('Send as an ordinary message')} aria-label={t('Clear the binding')} onClick={() => setDraftBinding(draftId, null)}><IconClose size={12} /></button>
          </div>
        )}
        {suggestion && suggestion.strip && !big && (
          <div class="suggestion-preview suggestion-hover" data-suggestion-preview>
            <SuggestionText text={suggestion.strip} cwd={suggestion.cwd} onAccept={() => suggestion.accept()} role="button" tabIndex={0} aria-label={suggestion.strip} {...quickHint(t('Click: {a}', { a: t('open in a new draft') }))}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); suggestion.accept(); } }} />
            <button class="suggestion-dismiss" title={t('Dismiss suggestion')} aria-label={t('Dismiss suggestion')}
              onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); suggestion.dismiss(); }}><IconClose size={11} /></button>
          </div>
        )}
        <DeafNotice agent={agent} />
        <RecordingStrip owner={{ draftId }} />
        <div class={`general-wrap ${promptSelected ? 'el-selected' : ''} ${selecting ? 'el-selectable' : ''} ${promptId && lifted(promptId) ? 'lifted' : ''} ${handle ? 'handle-near' : ''}`}
          data-el-id={promptId || undefined} data-el-type="prompt"
          onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const near = e.clientX - r.left < 22; if (near !== handle) setHandle(near); }}
          onPointerLeave={() => setHandle(false)}
          onMouseDownCapture={(e) => { if (selecting && promptId && e.button === 0) e.preventDefault(); }}
          onClickCapture={(e) => { if (promptId) selectionClick(e, promptId); }}
          onContextMenu={(e) => { if (promptId && (selecting || e.target.closest('.prompt-handle'))) elementContextMenu(e, promptId); }}>
          {promptId && (text || '').length > 0 && (
            <span class="prompt-handle" role="button" tabIndex={-1} aria-label={t('Drag the prompt text')} {...quickHint(t('Drag: {a}', { a: t('move the prompt text') }))}
              onPointerDown={(e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) pressElement(e, promptId, { source: e.currentTarget.closest('.general-wrap') }); }}>⋮</span>
          )}
          {suggestion && suggestion.inline && !big && (
            <div class="suggestion">
              <SuggestionText text={suggestion.inline} cwd={suggestion.cwd} />
              <button type="button" class="suggestion-key" tabIndex={-1} aria-label={t('Accept the suggestion')} {...quickHint(phone ? t('Type a space or tap to accept') : t('Tab or click: {a}', { a: t('accept the suggestion') }))}
                onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); e.stopPropagation(); suggestion.accept(); }}>{phone ? t('Space') : t('Tab')}</button>
            </div>
          )}
          {showHint && (
            <div ref={hintRef} id={hintId} class={`input-hint${(text || '').length || (suggestion && suggestion.inline) ? ' hidden' : ''}`} data-input-hint aria-hidden="true">
              <span class="input-hint-first">{placeholder}</span>
              {hint}
            </div>
          )}
          <textarea
            ref={inputRef}
            class={`general-input${showHint ? ' with-hint' : ''}`}
            aria-describedby={showHint ? hintId : undefined}
            placeholder={suggestion && suggestion.inline ? '' : showHint ? '' : placeholder}
            aria-label={suggestion && suggestion.inline ? t(phone ? 'Message {a}. Suggested: {s}. Type a space to accept.' : 'Message {a}. Suggested: {s}. Press Tab to accept.', { a: agentName, s: suggestion.inline }) : t('Message {a}', { a: agentName })}
            value={text}
            rows={big ? 6 : 3}
            readOnly={selecting}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            // Phone keyboards often send keydown with key "Unidentified": the space is recognized from the input itself.
            onBeforeInput={(e) => {
              if (e.isComposing || !spaceAccepts(e.currentTarget, e.inputType === 'insertText' && e.data === ' ') || e.currentTarget.value !== '') return;
              e.preventDefault();
              suggestion.accept();
            }}
            onInput={(e) => {
              const el = e.currentTarget;
              // Where beforeinput couldn't be cancelled: "" became " ".
              if (!e.isComposing && el.value === ' ' && spaceAccepts(el, true)) { el.value = ''; suggestion.accept(); return; }
              setPromptText(el.value);
            }}
            onKeyDown={(e) => {
              const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing;
              if (e.key === 'Tab' && plain && suggestion && suggestion.inline) { e.preventDefault(); suggestion.accept(); return; }
              if (e.key === 'ArrowUp' && plain && !e.currentTarget.value && onUpArrow) { if (onUpArrow()) e.preventDefault(); return; }
              if (onSend) sendKeyHandler(onSend)(e);
            }}
            onPaste={(e) => pasteImagesInto(e, owner())}
          />
        </div>
      </div>
      {drag && !big && (
        <div class={`drop-delete ${drag.over === 'delete' ? 'drop-over' : ''}`} data-drop="delete" aria-label={t('Delete')}>
          {t('Drop here to delete')}{drag.count > 1 ? ` (${drag.count})` : ''}
        </div>
      )}
    </div>
  );
}

/**
 * Preview & edit message: "Draft editor" (selected each time it opens) is
 * the enlarged editor of the same draft; "Send preview" shows the Markdown
 * that Send submits, with the images below in submission order.
 */
export function PreviewDialog({ agent, title = null, cwd = null, onClose, onSend, onDelete }) {
  const [view, setView] = useState('editor');
  const draftId = useStore((s) => activeDraftId(s));
  useStore((s) => getDraft(s)); // re-render with the draft
  useStore((s) => s.convTitles); // the titles its links to agent replies name
  useStore((s) => `${s.texDisplayVersion} ${s.replyLinksVersion}`); // (its text is drawn again: the quotations are marked again)
  const msg = view === 'preview' ? draftMessagePreview(draftId, { to: { agent, sessionId: currentConversation(agent) } }) : null;
  const previewRef = useRef();
  const notesNow = useStore((s) => getDraft(s)).notes;
  useLayoutEffect(() => { if (view === 'preview') markSourceQuotes(previewRef.current, notesNow); });
  const gallery = msg ? msg.images.filter((x) => x.type !== 'audio').map((x) => ({ pic: x, name: x.name })) : [];
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="modal wide preview-dialog" role="dialog" aria-label={title || t('Preview & edit message')}>
        <div class="modal-title">{title || t('Preview & edit message')}</div>
        <div class="seg small preview-views" role="tablist">
          <button role="tab" aria-selected={view === 'editor'} class={view === 'editor' ? 'on' : ''} onClick={() => setView('editor')}>{t('Draft editor')}</button>
          <button role="tab" aria-selected={view === 'preview'} class={view === 'preview' ? 'on' : ''} onClick={() => setView('preview')}>{t('Send preview')}</button>
        </div>
        {view === 'editor' && <div class="preview-editor"><DraftComposer agent={agent} big onSend={null} /></div>}
        {view === 'preview' && (
          <div class="preview-parts send-preview" tabIndex={0} ref={previewRef}>
            {/* File links work as in the sent message; opening one in the foreground closes the preview. */}
            {msg.text != null && <FileRefMarkdown text={msg.text} cwd={cwd} onOpen={onClose} />}
            {msg.images.length > 0 && (
              <div class="msg-images">
                {msg.images.map((img) => (img.type === 'audio' ? <Recording key={img.id} rec={img} /> : <Picture key={img.id} pic={img} alt={img.name} title={img.name} onClick={() => openLightbox(gallery, gallery.findIndex((x) => x.pic === img))} />))}
              </div>
            )}
            {msg.text == null && !msg.images.length && <div class="muted">{t('(empty message)')}</div>}
          </div>
        )}
        <div class="modal-actions preview-actions">
          <button class="btn danger delete-draft" data-action="delete-draft" onClick={() => onDelete(draftId)}>{t('Delete current draft')}</button>
          <span class="spacer" />
          <button class="btn" onClick={onClose}>{t('Close')}</button>
          <button class="btn primary" onClick={() => onSend(draftId)}>{t('Send')}</button>
        </div>
      </div>
    </div>
  );
}
