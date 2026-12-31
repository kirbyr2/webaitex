// "Other changes": the review panel below a paper tab (spanning both panes in
// Split): every change of the round as one scrolling list of cards, each
// collapsible from its header, with typeset Before / After excerpts. On a
// pending change a click on the red Before row rejects it and on the green
// After row accepts it. "PDF
// first" shows the typeset comparison with the source diff folded below;
// "Source first" shows the diff with the typeset comparison folded below.
import { dividerProps } from '../divider.js';
import { openSourceCompare } from './CompareTab.jsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { errorToast, updateTab, openPath } from '../actions.js';
import { loadDocument, getTextContent, wordsInRect, diffWords, itemBox } from '../pdf/pdf.js';
import { modeSwitch } from './DocToolbar.jsx';
import { IconChevronDown, IconChevronRight, IconCheck, IconClose, IconSettings } from './icons.jsx';

const wordsCache = new Map();

async function regionWords(url, region) {
  const key = `${url}#${region.page}:${region.left}:${region.top}:${region.right}:${region.bottom}`;
  if (wordsCache.has(key)) return wordsCache.get(key);
  const doc = await loadDocument(url);
  const page = await doc.getPage(region.page);
  const content = await getTextContent(doc, region.page);
  const h = page.view[3] - page.view[1];
  const rect = { x: region.left - 2, y: region.top - 2, w: region.right - region.left + 4, h: region.bottom - region.top + 4 };
  const words = wordsInRect(content, h, rect);
  wordsCache.set(key, words);
  return words;
}

/** Typeset excerpt of a PDF region with highlighted words. */
function Excerpt({ url, region, marks, kind }) {
  const canvasRef = useRef();
  const boxRef = useRef();
  const [geom, setGeom] = useState(null);
  useEffect(() => {
    if (!url || !region) return undefined;
    let cancelled = false;
    (async () => {
      const doc = await loadDocument(url);
      const page = await doc.getPage(region.page);
      const [, , pw, ph] = page.view;
      const pad = 6;
      // Use the full text width so the excerpt reads like the paper.
      const x0 = Math.max(0, Math.min(region.left, 60) - pad);
      const x1 = Math.min(pw, Math.max(region.right, pw - 60) + pad);
      let y0 = Math.max(0, region.top - pad);
      let y1 = region.bottom + pad + 2;
      // Snap to whole text lines so neighbouring lines are not cut in half.
      try {
        const content = await getTextContent(doc, region.page);
        const lines = new Map();
        for (const it of content.items) {
          if (!it.str || !it.str.trim() || !it.transform) continue;
          const b = itemBox(it, ph);
          const k = Math.round(b.base);
          const cur = lines.get(k) || { base: b.base, top: Infinity, bottom: -Infinity };
          cur.top = Math.min(cur.top, b.y);
          cur.bottom = Math.max(cur.bottom, b.base + b.h * 0.28);
          lines.set(k, cur);
        }
        const all = [...lines.values()].sort((a, b) => a.base - b.base);
        const inside = all.filter((l) => l.base > region.top + 2 && l.base <= region.bottom + 2);
        if (inside.length) {
          const first = inside[0]; const last = inside[inside.length - 1];
          const above = all.filter((l) => l.base < first.base - 1).pop();
          const below = all.find((l) => l.base > last.base + 1);
          y0 = Math.max(first.top - pad, above ? above.bottom + 1 : 0);
          y1 = Math.min(last.bottom + pad, below ? below.top - 1 : ph);
          y0 = Math.min(y0, first.top - 1);
          y1 = Math.max(y1, last.bottom + 1);
        }
      } catch { /* keep the SyncTeX box */ }
      const avail = (boxRef.current ? boxRef.current.clientWidth : 600) - 8;
      const scale = Math.max(0.6, Math.min(2.2, avail / (x1 - x0)));
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: scale * dpr });
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      canvas.width = Math.ceil((x1 - x0) * scale * dpr);
      canvas.height = Math.ceil((y1 - y0) * scale * dpr);
      canvas.style.width = `${(x1 - x0) * scale}px`;
      canvas.style.height = `${(y1 - y0) * scale}px`;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -x0 * scale * dpr, -y0 * scale * dpr] }).promise.catch(() => {});
      if (!cancelled) setGeom({ x0, y0, scale });
    })();
    return () => { cancelled = true; };
  }, [url, region && region.page, region && region.top, region && region.left]);
  return (
    <div class="excerpt" ref={boxRef}>
      <div class="excerpt-inner">
        <canvas ref={canvasRef} />
        {geom && (marks || []).map((m, i) => (
          <div key={i} class={`excerpt-mark ${kind}`} style={{ left: `${(m.x - geom.x0) * geom.scale}px`, top: `${(m.y - geom.y0) * geom.scale}px`, width: `${m.w * geom.scale}px`, height: `${m.h * geom.scale}px` }} />
        ))}
      </div>
    </div>
  );
}

function SourceDiff({ item, tab }) {
  return (
    <>
    {tab && <div class="source-diff-labels"><CompareLabel tab={tab} item={item} side="before" /><CompareLabel tab={tab} item={item} side="after" /></div>}
    <pre class="source-diff">
      {item.oldLines.map((l, i) => <div key={`o${i}`} class="del">- {l}</div>)}
      {item.newLines.map((l, i) => <div key={`n${i}`} class="add">+ {l}</div>)}
    </pre>
    </>
  );
}

const normWord = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** Words that differ between the old and new source lines of an item (TeX markup dropped). */
function sourceChangedWords(item) {
  const words = (lines) => lines.join(' ').replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\[a-zA-Z@]+\*?/g, ' ').replace(/[{}$~^_&]/g, ' ').split(/\s+/).map(normWord).filter(Boolean);
  const a = words(item.oldLines || []);
  const b = words(item.newLines || []);
  const { changedA, changedB } = diffWords(a, b);
  return { deleted: new Set(a.filter((_, i) => changedA[i])), inserted: new Set(b.filter((_, i) => changedB[i])) };
}

/** Before · line N / After · line N: opens the source comparison tab at this change. */
function CompareLabel({ tab, item, side }) {
  const line = side === 'before' ? item.oldStart : item.newStart;
  return (
    <button class="excerpt-label linkish" data-compare={side} title={t('Open the complete sources side by side (read-only)')}
      onClick={(e) => { e.stopPropagation(); openSourceCompare({ kind: 'tex', file: item.file, root: tab.root, side, line }); }}
      onKeyDown={(e) => e.stopPropagation()}>
      {t(side === 'before' ? 'Before' : 'After')} · {t('line {n}', { n: line })}
    </button>
  );
}

function ChangeCard({ tab, item, index, collapsed, onToggle, onFocus, onDecide, beforeUrl, afterUrl }) {
  const [marks, setMarks] = useState({ before: [], after: [] });
  useEffect(() => {
    let cancelled = false;
    setMarks({ before: [], after: [] });
    (async () => {
      try {
        const [a, b] = await Promise.all([
          item.beforeRegion && beforeUrl ? regionWords(beforeUrl, item.beforeRegion) : [],
          item.afterRegion && afterUrl ? regionWords(afterUrl, item.afterRegion) : [],
        ]);
        const { changedA, changedB } = diffWords(a.map((w) => w.text), b.map((w) => w.text));
        // The two crops can hold different amounts of surrounding text, so
        // mark only words that also changed in the source.
        const src = sourceChangedWords(item);
        const keep = (words, flags, set) => {
          if (!set.size) return words.filter((_, i) => flags[i]);
          const out = new Set();
          words.forEach((w, i) => {
            if (!flags[i]) return;
            if (set.has(normWord(w.text))) out.add(i);
            else if (/-$/.test(w.text) && words[i + 1] && set.has(normWord(w.text.slice(0, -1) + words[i + 1].text))) { out.add(i); out.add(i + 1); }
          });
          return words.filter((_, i) => out.has(i));
        };
        if (!cancelled) setMarks({ before: keep(a, changedA, src.deleted).map((w) => w.box), after: keep(b, changedB, src.inserted).map((w) => w.box) });
      } catch { /* marks are optional */ }
    })();
    return () => { cancelled = true; };
  }, [item.id, beforeUrl, afterUrl]);

  const typeset = item.beforeRegion || item.afterRegion;
  const sourceFirst = tab.reviewFirst === 'source';
  const pending = item.status === 'pending';
  // On a pending change the whole Before row rejects it and the After row accepts it.
  const rowProps = (decision) => (!pending ? {} : {
    role: 'button',
    tabIndex: 0,
    title: decision === 'reject' ? t('Click to reject this change') : t('Click to accept this change'),
    'aria-label': decision === 'reject' ? t('Reject this change') : t('Accept this change'),
    onClick: (e) => { e.stopPropagation(); onDecide([item.id], decision); },
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDecide([item.id], decision); } },
  });
  const pdfCompare = typeset && (
    <>
      <div class={`excerpt-row before ${pending ? 'decidable' : ''}`} {...rowProps('reject')}>
        <CompareLabel tab={tab} item={item} side="before" />
        {item.beforeRegion && beforeUrl ? <Excerpt url={beforeUrl} region={item.beforeRegion} marks={marks.before} kind="del" /> : <div class="excerpt empty muted small">{item.oldLines.length ? t('Not typeset in the previous PDF') : t('(new text)')}</div>}
      </div>
      <div class={`excerpt-row after ${pending ? 'decidable' : ''}`} {...rowProps('accept')}>
        <CompareLabel tab={tab} item={item} side="after" />
        {item.afterRegion && afterUrl ? <Excerpt url={afterUrl} region={item.afterRegion} marks={marks.after} kind="add" /> : <div class="excerpt empty muted small">{item.newLines.length ? t('Not typeset in the new PDF') : t('(removed)')}</div>}
      </div>
    </>
  );
  return (
    <div class={`change-card status-${item.status} ${collapsed ? 'collapsed' : ''}`} data-item={item.id}>
      <div class="change-head" title={collapsed ? t('Click to expand this change') : t('Click to collapse this change')} onClick={(e) => {
        // The source link and the action buttons keep their own behaviour.
        if (e.target.closest('button:not(.change-num), a, input')) return;
        onToggle();
        onFocus();
      }}>
        <button class="change-num" aria-expanded={!collapsed} aria-label={t('Change {n}', { n: index + 1 })}>{collapsed ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}<b>{t('Change {n}', { n: index + 1 })}</b></button>
        <button class="linkish muted" onClick={() => openPath(item.file, { line: item.newStart })}>{item.file}:{item.newLines.length ? item.newStart : item.oldStart}</button>
        <span class="spacer" />
        {item.status === 'pending' ? (
          <>
            <button class="btn icon accept" title={t('Accept this change')} aria-label={t('Accept this change')} onClick={() => onDecide([item.id], 'accept')}><IconCheck size={18} /></button>
            <button class="btn icon reject" title={t('Reject this change')} aria-label={t('Reject this change')} onClick={() => onDecide([item.id], 'reject')}><IconClose size={18} /></button>
          </>
        ) : <span class={`status-pill ${item.status}`}>{t(item.status === 'accepted' ? 'Accepted' : item.status === 'rejected' ? 'Rejected' : 'Conflict')}</span>}
      </div>
      {!collapsed && item.conflict && <div class="file-banner warn">{t(item.conflict)}</div>}
      {collapsed ? null : !typeset ? <SourceDiff item={item} tab={tab} /> : sourceFirst ? (
        <>
          <SourceDiff item={item} tab={tab} />
          <details class="src-details pdf-details"><summary>{t('PDF')}</summary>{pdfCompare}</details>
        </>
      ) : (
        <>
          {pdfCompare}
          <details class="src-details"><summary>{t('Source')}</summary><SourceDiff item={item} tab={tab} /></details>
        </>
      )}
    </div>
  );
}

/**
 * The panel's bar: what comes first, this paper's own "Review each change"
 * (update44 §13; a phone has it in "…"), and at the right what there is to
 * decide. Too narrow for one line, that goes below as a whole.
 */
function DockHead({ tab, children }) {
  useStore((s) => (s.paperStatus || {})[tab.root]);
  const mobile = useStore((s) => s.mobile);
  const { link, ...review } = modeSwitch(tab.root, 'reviewMode');
  const first = (which) => {
    const on = (tab.reviewFirst === 'source') === (which === 'source');
    return <button role="radio" aria-checked={on} class={on ? 'on' : ''} onClick={() => updateTab(tab.id, { reviewFirst: which })}>{which === 'source' ? t('Source first') : t('PDF first')}</button>;
  };
  return (
    <div class="dock-head">
      <span class="dock-title">{t('Other changes')}</span>
      <div class="seg small review-first" role="radiogroup" aria-label={t('Comparison order')}>{first('pdf')}{first('source')}</div>
      {!mobile && <div class="review-switch">
        <label data-action={review.action} title={review.title}>
          <input type="checkbox" role="switch" checked={review.checked} aria-checked={review.checked} onChange={() => review.onChange(!review.checked)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); review.onChange(!review.checked); } }} />
          <span>{review.label}</span>
        </label>
        <button type="button" class="btn icon tiny" data-action={link.action} title={link.label} aria-label={link.label} onClick={link.onClick}><IconSettings size={14} /></button>
      </div>}
      {children && <div class="dock-decide">{children}</div>}
    </div>
  );
}

/** The panel before there is anything to compare. */
export function EmptyDock({ tab }) {
  return <div class="changes-dock empty"><DockHead tab={tab} /><div class="muted pad">{t('No agent edits to review yet. Changes appear here after an agent edits this paper.')}</div></div>;
}

export function ChangesDock({ tab, round }) {
  const repo = useStore((s) => s.repo);
  const [height, setHeight] = useState(tab.changesHeight || 300);
  const items = round.items || [];
  const pending = items.filter((i) => i.status === 'pending');
  const reviewed = items.length - pending.length;
  const focusId = tab.focusItem && items.some((i) => i.id === tab.focusItem) ? tab.focusItem : (pending[0] || items[0] || {}).id;
  const index = Math.max(0, items.findIndex((i) => i.id === focusId));
  const item = items[index];
  // Each card's own collapsed state (for this round).
  const [collapsedIds, setCollapsed] = useState(() => new Set());
  useEffect(() => setCollapsed(new Set()), [round.id]);
  const toggle = (id) => setCollapsed((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const beforeUrl = round.before ? api.url('/api/review/pdf', { repo: repo.path, root: tab.root, which: 'before', v: round.before.version }) : null;
  const afterUrl = round.after ? api.url('/api/review/pdf', { repo: repo.path, root: tab.root, which: 'after', v: round.after.version }) : null;

  const focus = (i) => {
    const it = items[(i + items.length) % items.length];
    if (!it) return;
    const patch = { focusItem: it.id };
    if (it.afterRegion) patch.scrollRequest = { page: it.afterRegion.page, y: it.afterRegion.top, at: Date.now() };
    updateTab(tab.id, patch);
  };

  useEffect(() => { if (item) focus(index); }, [round.id]);

  // The list stays where the reader is: a decision only updates the cards and the count.
  const decide = async (ids, decision) => {
    try {
      await api.post('/api/review/decide', { repo: repo.path, root: tab.root, ids, decision });
    } catch (e) { errorToast(e); }
  };

  const startDrag = (e) => {
    const y0 = e.clientY; const h0 = height;
    let h = h0;
    return {
      move: (ev) => { h = Math.max(140, Math.min(window.innerHeight - 160, h0 - (ev.clientY - y0))); setHeight(h); },
      done: () => updateTab(tab.id, { changesHeight: h }),
    };
  };

  return (
    <div class="changes-dock" style={{ height: `${height}px` }}>
      <div class="dock-resizer" aria-orientation="horizontal" {...dividerProps(startDrag)} />
      <DockHead tab={tab}>
        {round.status === 'awaiting-build' && <span class="muted small">{t('Waiting for a successful build…')}</span>}
        <span class="review-count">{t('{a} / {b} reviewed', { a: reviewed, b: items.length })}</span>
        <button class="btn" disabled={!pending.length} onClick={() => decide(pending.map((i) => i.id), 'accept')}><IconCheck size={15} class="accept" /> {t('Accept all ({n})', { n: pending.length })}</button>
        <button class="btn" disabled={!pending.length} onClick={() => decide(pending.map((i) => i.id), 'reject')}><IconClose size={15} class="reject" /> {t('Reject all ({n})', { n: pending.length })}</button>
      </DockHead>
      <div class="dock-body change-list">
        {items.length ? items.map((it, i) => (
          <ChangeCard key={it.id} tab={tab} item={it} index={i} collapsed={collapsedIds.has(it.id)} onToggle={() => toggle(it.id)} onFocus={() => focus(i)} onDecide={decide} beforeUrl={beforeUrl} afterUrl={afterUrl} />
        )) : <div class="muted pad">{t('No changes in the latest round.')}</div>}
      </div>
    </div>
  );
}

/** Highlights of all change regions on the current PDF (when it matches the round's PDF). */
export function changeHighlights(round, version, focusId) {
  if (!round || !round.after || round.after.version !== version) return [];
  const out = [];
  for (const it of round.items || []) {
    if (!it.afterRegion || it.status === 'rejected') continue;
    const r = it.afterRegion;
    out.push({ page: r.page, x: r.left - 2, y: r.top - 2, w: r.right - r.left + 4, h: r.bottom - r.top + 4, kind: it.id === focusId ? 'change-focus' : (it.status === 'pending' ? 'change' : 'change-done') });
  }
  return out;
}
