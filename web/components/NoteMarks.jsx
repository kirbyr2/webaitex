// The marks of the Notes other than the current one in a Markdown or HTML
// preview (update29): each area lighter, in its card's colour, and its
// number; a click on a number makes it the current Note (its card expands,
// its popup opens), Cmd/Ctrl-click adds it to the selection.
import { setState } from '../store.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { toggleElementSelection } from '../drafts.js';
import { isMac } from '../prefs.js';

/** Open a Note from its number (any Note of the draft). */
export function openNoteFromMark(e, id) {
  if (isMac ? e.metaKey : e.ctrlKey) { toggleElementSelection(id, { enter: true }); return; }
  setState({ activeNoteId: id, popupNoteId: id });
}

/** items: [{ note, box }] (box in content px), zoom, stacks: Map(id → offset index). */
export function NoteMarks({ items, zoom, stacks }) {
  return (
    <>
      {items.map(({ note, box }) => {
        const c = noteColor(note.num);
        return (
          <div key={note.id} class="note-mark-other" data-note-mark={note.id}>
            {box.lines && <div class="md-note-lines dim" style={{ top: `${box.y * zoom}px`, height: `${box.h * zoom}px`, borderColor: c }} />}
            {note.preview?.rect && <div class="md-note-rect dim" style={{ left: `${box.x * zoom}px`, top: `${box.y * zoom}px`, width: `${box.w * zoom}px`, height: `${box.h * zoom}px`, borderColor: c, background: `${c}14` }} />}
            {note.preview?.caret && <div class="md-note-caret dim" style={{ left: `${box.x * zoom}px`, top: `${box.y * zoom}px`, height: `${box.h * zoom}px`, background: c }} />}
            <button class="md-marker" data-note-id={note.id} style={{ top: `${box.y * zoom}px`, background: c, '--stack': stacks.get(note.id) || 0 }}
              onPointerDown={(e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) e.stopPropagation(); }}
              onClick={(e) => openNoteFromMark(e, note.id)}>{note.num}</button>
          </div>
        );
      })}
    </>
  );
}

/**
 * The Notes of a file for its source view (update29): every Note of the
 * draft quoting `file`, numbered as in the sidebar, in its card's colour;
 * current: the current Note (kept in today's style).
 */
export function sourceNotesOf(notes, file, activeId) {
  return (notes || []).map((n, i) => ({ n, num: i + 1 }))
    .filter(({ n }) => n.origin === 'source' && n.source && n.source.file === file)
    .map(({ n, num }) => ({ id: n.id, num, color: noteColor(num), source: n.source, current: n.id === activeId }));
}
