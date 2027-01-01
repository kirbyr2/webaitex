// The chat's navigation rail: the conversation by prompt (Rail.jsx). It
// stands beside the sidebar on the document side, as high as the document
// there; with the document area hidden, inside the chat at its right edge.
import { t, fmtOpened } from '../i18n.js';
import { useMemo } from 'preact/hooks';
import { positionOf } from '../chatrail.js';
import { edgeBody, railAt, scrollBarWidth, RAIL_W } from '../rails.js';
import { mathLine } from '../math.js';
import { titleHere } from '../voicetitle.js';
import { Rail } from './Rail.jsx';

const EDGE = 6;
const timeOf = (at) => {
  const ms = typeof at === 'number' ? at : Date.parse(at || '');
  return Number.isFinite(ms) && ms > 0 ? fmtOpened(ms) : '';
};

/** Where it goes, or null when the sidebar is hidden. */
function placeOf(list) {
  if (!list || !list.isConnected) return null;
  const r = list.getBoundingClientRect();
  if (r.height < 60 || r.width < 40) return null;
  const wb = list.closest('.workbench');
  const side = list.closest('.sidebar');
  if (!wb || !side) return null;
  const c = wb.classList;
  if (c.contains('sidebar-auto') && !c.contains('sidebar-peek')) return null;
  const area = wb.querySelector('.doc-area');
  if (!area || (c.contains('doc-hidden') && !c.contains('sidebar-auto'))) {
    return { x: r.right - Math.max(scrollBarWidth(), list.offsetWidth - list.clientWidth) - RAIL_W - 4, top: r.top + EDGE, height: r.height - 2 * EDGE, toward: 'left' };
  }
  const right = c.contains('swapped');
  const body = edgeBody(area, right ? 'right' : 'left');
  // (The sidebar laid over the document while it shows for a moment: beside it.)
  const s = side.getBoundingClientRect();
  if (c.contains('sidebar-auto')) { if (right) body.right = s.left + scrollBarWidth(); else body.left = s.right; }
  return railAt({ ...body, top: Math.max(body.top, r.top) }, right ? 'right' : 'left');
}

/**
 * turns: [{ seq, id, at, text, ws }]; listRef: the chat's list; reading: { seq, frac } at the top of the view; isLoaded(i);
 * onGo(i, { flash }) scrolls to turn i's prompt (loading its batch);
 * reader(turn, width): the conversation around a prompt, for its preview.
 */
export function ChatRail({ turns, reader, listRef, reading, isLoaded, onGo, onDrag, control }) {
  const n = turns.length;
  const tips = useMemo(() => ({ nav: t('Prompts in this conversation'), previous: t('Previous prompt'), next: t('Next prompt') }), []);
  const position = (layout) => {
    const pos = reading ? positionOf(turns, layout, reading.seq, reading.frac) : null;
    return pos && { ...pos, start: reading.seq === turns[pos.i].seq && reading.frac < 0.05 };
  };
  const text = (s) => <span dangerouslySetInnerHTML={{ __html: mathLine(titleHere(s) || '…') }} />;
  return (
    <Rail which="chat" n={n} placeOf={() => placeOf(listRef.current)} position={position} isLoaded={isLoaded} onGo={onGo} onDrag={onDrag} control={control} tips={tips} reading={reader && ((i, width) => reader(turns[i], width))}
      line={(i) => text(String(turns[i].text || '').split('\n')[0])}
      preview={(i) => (
        <>
          <span class="nav-rail-meta">{t('Prompt {i} of {n}', { i: i + 1, n })}{timeOf(turns[i].at) ? ` · ${timeOf(turns[i].at)}` : ''}</span>
          <span class="nav-rail-text">{text(turns[i].text)}</span>
        </>
      )} />
  );
}
