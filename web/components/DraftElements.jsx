// Pieces shared by every draft element (Note cards, image thumbnails, the
// general Prompt input): pointer gestures (drag, Cmd/Ctrl-click selection),
// the element context menu and image thumbnails.
import { useState } from 'preact/hooks';
import { useStore, getState } from '../store.js';
import { t } from '../i18n.js';
import { isMac } from '../prefs.js';
import { openContextMenu } from './ContextMenu.jsx';
import { openLightbox } from './Chrome.jsx';
import { IconClose, IconImage } from './icons.jsx';
import { storeOf, activeDraftId, attachmentUrl, deleteElements, deleteElementsSaved, confirmDialog, draftView } from '../actions.js';
import { toggleElementSelection, currentSelection, effectiveSelection, moveElements, tabTitle, MAX_DRAFTS, locate } from '../drafts.js';
import { pressElement } from '../draftdrag.js';
import { uploadsIn, placeByOrder, cancelUpload, retryUpload } from '../imageuploads.js';
import { Picture, dropLocal } from '../pictures.jsx';

const modKey = (e) => (isMac ? e.metaKey : e.ctrlKey);

/** Whether an element is in the current multiple selection. */
export const useSelected = (id) => useStore((s) => { const sel = currentSelection(s); return !!(sel && sel.ids.includes(id)); });
/** Whether selection mode is on (and since when, for the entry animation). */
export const useSelecting = () => useStore((s) => { const sel = currentSelection(s); return sel ? sel.since : 0; });

/**
 * Click handling for a selectable element: Cmd/Ctrl-click enters selection
 * mode with it; in selection mode a plain click toggles it. Returns true
 * when the click was taken.
 */
export function selectionClick(e, id) {
  const selecting = !!currentSelection();
  if (!modKey(e) && !selecting) return false;
  e.preventDefault();
  e.stopPropagation();
  toggleElementSelection(id, { enter: true });
  return true;
}

/** Props of a draggable, selectable element. `drag`: whether a press anywhere on it drags. */
export function elementProps(id, type, { drag = true } = {}) {
  return {
    'data-el-id': id,
    'data-el-type': type,
    onPointerDown: drag ? (e) => { if (!modKey(e)) pressElement(e, id, { source: e.currentTarget }); } : undefined,
    onClickCapture: (e) => { selectionClick(e, id); },
    onContextMenu: (e) => elementContextMenu(e, id),
  };
}

/**
 * Whether a Note holds only its selection (and the quote or screenshot made
 * from it): no prompt beyond blanks, no attached image.
 */
export const selectionOnly = (note) => !!note && !String(note.comment || '').trim() && !(note.attachments || []).length;

/**
 * Delete elements after the confirmation that names how many go. A single
 * Note that holds only its selection goes at once (update28).
 */
export async function confirmDeleteElements(ids) {
  const targets = () => { const sel = effectiveSelection(ids); return sel.length ? sel : ids.filter(Boolean); };
  const n = targets().length;
  if (!n) return false;
  if (n === 1) {
    const el = (storeOf().elements || {})[targets()[0]];
    if (el && el.type === 'note' && selectionOnly(el) && !uploadsIn(getState().uploads, { noteId: targets()[0] }).length) return deleteElementsSaved(targets());
  }
  const ok = await confirmDialog(t('Delete'), t('Delete the selected items from this draft?'), { okLabel: t('Confirm deletion ({n} items)', { n }) });
  if (!ok) return false;
  return deleteElementsSaved(targets());
}

/**
 * Right-click on a draft element. With a multiple selection that contains it
 * the actions apply to the whole selection (which stays selected).
 */
export function elementContextMenu(e, id) {
  if (e.defaultPrevented) return;
  if (e.target.closest && e.target.closest('textarea, input, .note-quote .quote-word, .inline-editor')) {
    // Text inputs keep their own menu unless a selection is active.
    if (!currentSelection()) return;
  }
  e.preventDefault();
  e.stopPropagation();
  const sel = currentSelection();
  const ids = sel && sel.ids.includes(id) ? sel.ids : [id];
  const at = { x: e.clientX, y: e.clientY };
  openContextMenu(at, [
    { label: t('Move to draft…'), onClick: () => setTimeout(() => moveMenu(at, ids), 0) },
    { label: t('Delete…'), danger: true, onClick: () => confirmDeleteElements(ids) },
  ], { label: ids.length > 1 ? t('{n} items selected', { n: effectiveSelection(ids).length }) : t('Draft element') });
}

/** The destinations of "Move to draft…": other drafts, a new draft, and for images the Notes of a draft. */
function moveMenu(at, ids) {
  const st = storeOf();
  const moving = effectiveSelection(ids, st);
  const onlyImages = moving.every((x) => (locate(st, x) || {}).type === 'image');
  const active = activeDraftId();
  const items = [{ heading: t('Move to draft') }];
  st.order.forEach((id, i) => {
    const v = draftView(getState(), id);
    const title = `${i + 1} · ${tabTitle(v)}`;
    if (id !== active || onlyImages) items.push({ label: id === active ? `${title} (${t('general attachments')})` : title, disabled: id === active && moving.every((x) => (locate(st, x) || {}).draftId === id && !(locate(st, x) || {}).noteId), onClick: () => moveElements(moving, { draftId: id }) });
    if (onlyImages) {
      for (const n of v.notes) {
        if (moving.includes(n.id)) continue;
        items.push({ label: ` ${t('Note {n}', { n: n.num })}${n.comment ? ` — ${n.comment.slice(0, 30)}` : ''}`, onClick: () => moveElements(moving, { draftId: id, noteId: n.id }) });
      }
    }
  });
  items.push({ sep: true });
  const full = st.order.length >= MAX_DRAFTS;
  items.push({ label: t('New draft'), disabled: full, title: full ? t('Up to {n} drafts', { n: MAX_DRAFTS }) : undefined, onClick: () => moveElements(moving, { draftId: '+' }, { select: true }) });
  openContextMenu(at, items, { label: t('Move to draft') });
}

/** An image on its way (imageuploads.js): its share sent, Processing, or why it failed with Retry; × cancels or removes it. */
function UploadChip({ up }) {
  const [broken, setBroken] = useState(false); // this browser can't show the format (HEIC)
  const failed = up.phase === 'failed';
  const processing = up.phase === 'processing';
  const percent = Math.round(up.share * 100);
  const x = failed ? t('Remove') : t('Cancel upload');
  return (
    <span class={`attach-chip uploading ${up.phase}`} data-upload={up.id} data-phase={up.phase} title={failed ? up.error : up.name}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <span class="upload-thumb">
        {broken ? <IconImage size={22} /> : <img class="attachment-thumbnail" src={up.preview} alt={up.name} draggable={false} onError={() => { dropLocal(up.id); setBroken(true); }} />}
        {!failed && <span class="upload-bar" role="progressbar" aria-label={up.name || t('Image')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={processing ? undefined : percent}><span class="upload-fill" style={processing ? undefined : { width: `${percent}%` }} /></span>}
      </span>
      {failed ? (
        <span class="upload-failed" role="alert">
          <span class="upload-reason">{up.error}</span>
          <button class="linkish" data-action="retry-upload" onClick={() => retryUpload(up.id)}>{t('Retry')}</button>
        </span>
      ) : <span class="upload-state">{processing ? t('Processing') : `${percent}%`}</span>}
      <button class="chip-x" data-action="cancel-upload" title={x} aria-label={x} onClick={() => cancelUpload(up.id)}><IconClose size={12} /></button>
    </span>
  );
}

/** Image thumbnails of a draft or a Note (owner { draftId } or { noteId }): drag, select, open, remove; those on their way among them, in the order added. */
export function AttachmentChips({ images, owner, className = '' }) {
  const repo = useStore((s) => s.repo);
  const sel = useStore((s) => currentSelection(s));
  const ups = uploadsIn(useStore((s) => s.uploads), owner);
  const list = images || [];
  if (!list.length && !ups.length) return null;
  const pic = (x) => ({ id: x.id, sha: x.sha, url: attachmentUrl(x.id) });
  const gallery = () => list.map((x) => ({ pic: pic(x), name: x.name }));
  const rows = ups.reduce((all, up) => placeByOrder(all, { id: up.id, up }), list.map((img, i) => ({ id: img.id, img, i })));
  return (
    <div class={`attach-chips ${className}`}>
      {rows.map(({ up, img, i }) => (up ? <UploadChip key={up.id} up={up} /> : (
        <span class={`attach-chip ${sel && sel.ids.includes(img.id) ? 'el-selected' : ''} ${sel ? 'el-selectable' : ''}`} key={img.id} {...elementProps(img.id, 'image')} title={img.name}>
          <button class="chip-open" data-drag-ok title={t('View image')} onClick={(e) => { e.stopPropagation(); openLightbox(gallery(), i); }}>
            {repo && <Picture class="attachment-thumbnail" pic={pic(img)} alt={img.name} draggable={false} />}
          </button>
          <button class="chip-x" title={t('Remove')} aria-label={t('Remove')} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); deleteElements([img.id]); }}><IconClose size={12} /></button>
        </span>
      )))}
    </div>
  );
}
