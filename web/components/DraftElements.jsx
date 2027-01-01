// Pieces shared by every draft element (Note cards, image thumbnails, the
// general Prompt input): pointer gestures (drag, Cmd/Ctrl-click selection),
// the element context menu and image thumbnails.
import { useRef, useState } from 'preact/hooks';
import { useStore, getState } from '../store.js';
import { t } from '../i18n.js';
import { isMac } from '../prefs.js';
import { openContextMenu } from './ContextMenu.jsx';
import { openLightbox } from './Chrome.jsx';
import { IconClose, IconImage } from './icons.jsx';
import { storeOf, activeDraftId, attachmentUrl, deleteElements, deleteElementsSaved, confirmDialog, draftView } from '../actions.js';
import { toggleElementSelection, currentSelection, effectiveSelection, moveElements, tabTitle, MAX_DRAFTS, locate } from '../drafts.js';
import { pressElement } from '../draftdrag.js';
import { uploadsIn, placeByOrder, cancelUpload, retryUpload, reasonText, addAgain } from '../imageuploads.js';
import { forgetRecording, Recording } from './Recording.jsx';
import { dropLocal, isLocal } from '../pictures.js';
import { isAttachment } from '../../shared/recording.js';
import { Picture } from './Picture.jsx';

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
  const onlyImages = moving.every((x) => isAttachment((locate(st, x) || {}).type));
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

/** The local picture of an image on its way, or an icon where this browser can't show the format (HEIC). */
export function UploadThumb({ up }) {
  const [broken, setBroken] = useState(false);
  return broken ? <IconImage size={22} /> : <img class="attachment-thumbnail" src={up.preview} alt={up.name} draggable={false} onError={() => { dropLocal(up.id); setBroken(true); }} />;
}

/** An image on its way (imageuploads.js): its share sent, Processing, or why it stopped with Retry; × cancels or removes it. */
function UploadChip({ up, onOpen }) {
  const failed = up.phase === 'failed' || up.phase === 'lost';
  const processing = up.phase === 'processing';
  const percent = Math.round(up.share * 100);
  const x = failed ? t('Remove') : t('Cancel upload');
  return (
    <span class={`attach-chip uploading ${up.phase}`} data-upload={up.id} data-phase={up.phase} title={failed ? reasonText(up.error) : up.name}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <span class="upload-thumb">
        {isLocal(up) ? <button class="chip-open" title={t('View image')} onClick={onOpen}><UploadThumb up={up} /></button> : <UploadThumb up={up} />}
        {!failed && <span class="upload-bar" role="progressbar" aria-label={up.name || t('Image')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={processing ? undefined : percent}><span class="upload-fill" style={processing ? undefined : { width: `${percent}%` }} /></span>}
      </span>
      {failed ? (
        <span class="upload-failed" role="alert">
          <span class="upload-reason">{reasonText(up.error)}{up.phase === 'lost' ? ` ${t('The upload goes on when it is back.')}` : ''}</span>
          <button class="linkish" data-action="retry-upload" onClick={() => retryUpload(up.id)}>{t('Retry')}</button>
        </span>
      ) : <span class="upload-state">{processing ? t('Processing') : `${percent}%`}</span>}
      <button class="chip-x" data-action="cancel-upload" title={x} aria-label={x} onClick={() => cancelUpload(up.id)}><IconClose size={12} /></button>
    </span>
  );
}

/** A recording in a draft or a Note: played, dragged, selected, deleted; its upload's progress below it. up: this page uploads it; img.pending without it: another device does. */
function RecordingChip({ img, up, sel }) {
  const failed = !!up && up.phase === 'failed';
  const lost = !!up && up.phase === 'lost';
  const rec = { id: img.id, sha: img.sha, name: img.name, seconds: img.seconds, url: attachmentUrl(img.id), waits: img.pending };
  const remove = (e) => { e.stopPropagation(); forgetRecording(rec); if (up && !up.joined) cancelUpload(img.id); else deleteElements([img.id]); };
  const percent = up ? Math.round(up.share * 100) : 0;
  return (
    <span class={`attach-chip audio ${up ? `uploading ${up.phase}` : ''} ${sel && sel.ids.includes(img.id) ? 'el-selected' : ''} ${sel ? 'el-selectable' : ''}`} {...elementProps(img.id, 'audio')} data-upload={up ? up.id : undefined} data-phase={up ? up.phase : img.pending ? 'elsewhere' : undefined}>
      <span class="audio-chip-main">
        <Recording rec={rec} />
        {up && !failed && !lost && <span class="upload-bar" role="progressbar" aria-label={t('Uploading')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={up.phase === 'processing' ? undefined : percent}><span class="upload-fill" style={up.phase === 'processing' ? undefined : { width: `${percent}%` }} /></span>}
        {lost && <span class="audio-note small muted">{t('The connection was lost.')} {t('The upload goes on when it is back.')}</span>}
        {failed && <span class="upload-failed" role="alert"><span class="upload-reason">{reasonText(up.error, 'audio')}</span> <button class="linkish" data-action="retry-upload" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); retryUpload(up.id); }}>{t('Retry')}</button></span>}
        {img.pending && !up && <span class="audio-note small muted">{t('Not uploaded yet by the device it was recorded on.')}</span>}
      </span>
      <button class="chip-x" data-action="delete-recording" title={t('Delete')} aria-label={t('Delete')} onPointerDown={(e) => e.stopPropagation()} onClick={remove}><IconClose size={12} /></button>
    </span>
  );
}

/** An image that was sent while uploading and isn't on the server (its page was closed, or another device uploads it): it can be chosen again. */
function MissingChip({ img }) {
  const pick = useRef();
  return (
    <span class="attach-chip uploading failed" data-missing={img.id} title={t('This image is not on the server: the page it was added on was closed, or another device is still uploading it.')}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <span class="upload-thumb"><IconImage size={22} /></span>
      <span class="upload-failed" role="alert">
        <span class="upload-reason">{t('Image missing')}{img.name ? `: ${img.name}` : ''}</span>
        <button class="linkish" data-action="add-image-again" onClick={() => pick.current.click()}>{t('Add it again')}</button>
        <input ref={pick} type="file" accept="image/*,.heic,.heif" hidden onChange={(e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) addAgain(img.id, f); }} />
      </span>
      <button class="chip-x" data-action="remove-missing" title={t('Remove')} aria-label={t('Remove')} onClick={() => deleteElements([img.id])}><IconClose size={12} /></button>
    </span>
  );
}

/** Image thumbnails and recordings of a draft or a Note (owner { draftId } or { noteId }): drag, select, open, remove; those on their way among them, in the order added. */
export function AttachmentChips({ images, owner, className = '' }) {
  const repo = useStore((s) => s.repo);
  const sel = useStore((s) => currentSelection(s));
  const uploads = useStore((s) => s.uploads);
  const all = uploadsIn(uploads, owner);
  const list = images || [];
  if (!list.length && !all.length) return null;
  // (One that was sent while uploading and came back has its place in the list already.)
  const ups = all.filter((up) => !list.some((x) => x.id === up.id));
  const pic = (x) => ({ id: x.id, sha: x.sha, mime: x.mime, url: attachmentUrl(x.id) });
  const rows = ups.reduce((all, up) => placeByOrder(all, { id: up.id, up }), list.map((img) => ({ id: img.id, img, up: img.pending && (uploads || {})[img.id] })));
  // Enlarged: all of them, those still uploading from their local file.
  const open = (id) => {
    const shown = rows.filter(({ up, img }) => (up || img).type !== 'audio').filter(({ up, img }) => (up ? isLocal(up) : !img.pending)).map(({ id: x, up, img }) => ({ id: x, name: (up || img).name, pic: up ? { id: x } : pic(img) }));
    openLightbox(shown, shown.findIndex((x) => x.id === id));
  };
  return (
    <div class={`attach-chips ${className}`}>
      {rows.map(({ up, img }) => ((up || img).type === 'audio' ? <RecordingChip key={(up || img).id} img={img || { ...up, pending: true }} up={up} sel={sel} /> : up ? <UploadChip key={up.id} up={up} onOpen={() => open(up.id)} /> : img.pending ? <MissingChip key={img.id} img={img} /> : (
        <span class={`attach-chip ${sel && sel.ids.includes(img.id) ? 'el-selected' : ''} ${sel ? 'el-selectable' : ''}`} key={img.id} {...elementProps(img.id, 'image')} title={img.name}>
          <button class="chip-open" data-drag-ok title={t('View image')} onClick={(e) => { e.stopPropagation(); open(img.id); }}>
            {repo && <Picture class="attachment-thumbnail" pic={pic(img)} alt={img.name} draggable={false} />}
          </button>
          <button class="chip-x" title={t('Remove')} aria-label={t('Remove')} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); deleteElements([img.id]); }}><IconClose size={12} /></button>
        </span>
      )))}
    </div>
  );
}
