// The draft tab strip above the composer: every prompt draft of the
// workspace and a trailing +. With a single draft the strip collapses into a
// gap between the chat history and the composer; hovering the gap reveals it.
// Tabs reorder by drag and close with × or a middle-click. Right-clicking a
// tab selects it and opens the same menu as the Send dropdown.
// The tabs share the strip's width equally, like the conversation tabs (CSS, update37).
// While draft elements are dragged (web/draftdrag.js) a tab under the pointer
// highlights at once and is selected after 150 ms; + shows a translucent
// preview tab.
// A touch screen cannot hover (update41): there the strip stands above the
// composer as soon as the only draft holds something. Its tabs are larger,
// only the selected one has a ×, and + stays in view.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { useStripGestures, revealSelected, useAnimatedTabs, animProps } from '../tabstrip.js';
import { storeOf, activeDraftId, draftView, elementsView, isDraftEmpty } from '../actions.js';
import { getState } from '../store.js';
import { hint } from '../hint.js';
import { clickTip } from '../prefs.js';
import { tabTitle, selectDraft, stepDraftTab, newBlankDraft, closeDraft, reorderDrafts, focusInputNow, MAX_DRAFTS } from '../drafts.js';
import { IconClose, IconPlus } from './icons.jsx';

const TAB_MIME = 'application/x-webaitex-draft-tab';

/** The tabs as the strip shows them: [{ id, title, full (for the hint) }] (titles change only with contents). */
function useTabs() {
  const key = useStore((s) => {
    const st = storeOf(s);
    return JSON.stringify([st.order.map((id) => [id, tabTitle(draftView(s, id)), tabTitle(draftView(s, id), 200)]), activeDraftId(s)]);
  });
  const [order, active] = JSON.parse(key);
  return { items: order.map(([id, title, full]) => ({ id, title, full })), selected: active };
}

/** touch: on a touch screen (web/touch.js). */
export function DraftStrip({ onTabMenu, touch = false }) {
  const d = useTabs();
  const holds = useStore((s) => touch && !isDraftEmpty(activeDraftId(s), s));
  const since = useRef(0); // when the selected tab, so its ×, came under the finger
  useLayoutEffect(() => { since.current = Date.now(); }, [d.selected]);
  const drag = useStore((s) => s.elementDrag || null);
  const strip = useRef(null);
  const [hover, setHover] = useState(false);
  const [gap, setGap] = useState(null); // tab reorder insertion: { before: id | null }
  const draggingTab = useRef(null);
  const { list, busy } = useAnimatedTabs(d.items, (x) => x.id, strip);

  // The hover area (single draft): only real pointer movement opens or closes
  // the strip. Opening and closing change the layout, and the browser's
  // boundary events that follow (with the pointer standing still) must not
  // toggle it again. It opens once the pointer moves inside the gap and
  // closes once it moves outside both the open strip and the gap it entered.
  const wrap = useRef(null);
  const multiNow = d.items.length >= 2 || busy;
  useEffect(() => {
    if (multiNow || touch) { setHover(false); return undefined; }
    let last = null;
    let entered = null;
    const inside = (r, e) => !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    const move = (e) => {
      if (e.pointerType === 'touch') return;
      if (last && last.x === e.clientX && last.y === e.clientY) return; // no movement: a layout change
      last = { x: e.clientX, y: e.clientY };
      const el = wrap.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setHover((h) => {
        if (!h && inside(r, e)) { entered = r; return true; }
        if (h && !inside(r, e) && !inside(entered, e)) { entered = null; return false; }
        return h;
      });
    };
    const out = (e) => { if (!e.relatedTarget) { entered = null; setHover(false); } };
    document.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('mouseleave', out);
    return () => { document.removeEventListener('pointermove', move); document.documentElement.removeEventListener('mouseleave', out); };
  }, [multiNow, touch]);

  useStripGestures(strip, stepDraftTab, []);
  useEffect(() => { requestAnimationFrame(() => revealSelected(strip.current)); }, [d.selected, d.items.length]);
  useEffect(() => {
    const end = () => { setGap(null); draggingTab.current = null; };
    window.addEventListener('dragend', end, true);
    return () => window.removeEventListener('dragend', end, true);
  }, []);

  const isTabDrag = (e) => !!draggingTab.current || [...(e.dataTransfer?.types || [])].includes(TAB_MIME);
  const onDragOver = (e) => {
    if (!isTabDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const el = e.target && e.target.closest ? e.target.closest('.draft-tab[data-draft-id]') : null;
    if (!el || el.dataset.draftId === '+' || el.dataset.draftId === 'preview') { setGap({ before: null }); return; }
    const r = el.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    const ids = d.items.map((x) => x.id);
    const id = el.dataset.draftId;
    setGap({ before: after ? (ids[ids.indexOf(id) + 1] || null) : id });
  };
  const onDrop = (e) => {
    if (!isTabDrag(e)) return;
    e.preventDefault();
    const moving = draggingTab.current || e.dataTransfer.getData(TAB_MIME);
    if (moving && gap) reorderDrafts(moving, gap.before);
    setGap(null);
    draggingTab.current = null;
  };

  const over = drag ? drag.over : null;
  const atCap = d.items.length >= MAX_DRAFTS;
  const multi = d.items.length >= 2 || busy;
  const open = multi || hover || holds || !!drag;
  // On a touch screen a tap here leaves the keyboard as it is, open or closed.
  const keepKeyboard = touch ? (e) => e.preventDefault() : undefined;
  const typing = () => !!document.activeElement?.matches?.('textarea, input');

  const tabEl = (entry, i) => {
    const { item, key } = entry;
    const { id, title, full } = item;
    const sel = id === d.selected && !entry.closing;
    const a = animProps(entry, `draft-tab ${sel ? 'active' : ''} ${over === id ? 'drop-over' : ''} ${gap && gap.before === id ? 'gap-before' : ''}`);
    if (entry.closing) return <div key={`x${key}`} {...a} role="presentation"><span class="draft-tab-title">{title}</span></div>;
    return (
      <div key={key} {...a} role="tab" aria-selected={sel} tabIndex={-1} data-draft-id={id} data-pos={i + 1}
        {...hint(`${i + 1} · ${full}\n${clickTip(t('show this draft'), t('open the draft menu'), t('close this tab'))}`)}
        draggable
        onDragStart={(e) => { draggingTab.current = id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(TAB_MIME, id); e.dataTransfer.setData('text/plain', title); }}
        onDragEnd={() => { draggingTab.current = null; setGap(null); }}
        onMouseDown={(e) => { if (touch || e.button === 1) e.preventDefault(); }}
        onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeDraft(id); } }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          selectDraft(id);
          if (onTabMenu) onTabMenu(e, id);
        }}
        onClick={() => { const focus = !touch || typing(); if (touch && focus) focusInputNow(); selectDraft(id, { focus }); }}>
        <span class="draft-tab-title">{title}</span>
        {(!touch || sel) && <button class="draft-tab-close" tabIndex={-1} title={t('Close this draft')} aria-label={t('Close this draft')} onMouseDown={keepKeyboard}
          onClick={(e) => { e.stopPropagation(); if (!touch || Date.now() - since.current > 500) closeDraft(id); }}><IconClose size={touch ? 14 : 11} /></button>}
      </div>
    );
  };

  let live = 0;
  return (
    <div ref={wrap} class={`draft-strip-wrap ${open ? 'open' : 'collapsed'} ${multi ? 'multi' : 'single'} ${drag ? 'el-drag' : ''} ${touch ? 'touch' : ''}`}>
      <div class="draft-strip" role="tablist" aria-label={t('Prompt drafts')} tabIndex={0} ref={strip}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepDraftTab(e.key === 'ArrowLeft' ? -1 : 1); requestAnimationFrame(() => revealSelected(strip.current)); }
        }}
        onDragOver={onDragOver} onDrop={onDrop}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setGap(null); }}>
        {list.map((entry) => tabEl(entry, entry.closing ? -1 : live++))}
        {gap && gap.before == null && <span class="draft-gap-end" aria-hidden="true" />}
        <div class={`draft-plus-zone ${over === '+' ? 'drop-over' : ''}`} data-drop="plus">
          {over === '+' && <div class="draft-tab drop-preview" data-draft-id="preview" aria-hidden="true"><span class="draft-tab-title">{drag && drag.count > 1 ? t('{n} items selected', { n: drag.count }) : tabTitle(elementsView(getState(), (drag && drag.ids) || []))}</span></div>}
          <button class="draft-plus" data-draft-id="+" disabled={atCap}
            title={atCap ? t('Up to {n} drafts', { n: MAX_DRAFTS }) : t('New blank draft')}
            aria-label={t('New blank draft')}
            onMouseDown={keepKeyboard}
            onClick={() => { if (touch) focusInputNow(); newBlankDraft(); }}>
            <IconPlus size={touch ? 16 : 13} />
          </button>
        </div>
      </div>
    </div>
  );
}
