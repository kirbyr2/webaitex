// Source comparison · Read-only: a temporary tab with a file's complete source
// before the latest agent task that changed it (left) and after it (right),
// side by side and aligned line by line (one scroller: both sides always move
// together), opened from a Before · line N / After · line N label of the
// change overview. Data comes from the existing change review only (Markdown:
// the repository's record; TeX: the paper's round, rebuilt when reliable); it
// is loaded when the tab opens and dropped when it closes. Not saved with the
// workspace.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, getState, setState } from '../store.js';
import { t, fmtAgo, uiLocale } from '../i18n.js';
import { activateTab, updateTab } from '../actions.js';
import { IconArrowDown, IconArrowUp } from './icons.jsx';
import { agentName } from '../agentnames.js';

const basename = (p) => String(p || '').split('/').pop();
const ago = (time) => (time ? fmtAgo(time.at, { seconds: true, narrow: true }) : '—');
const splitLines = (text) => { if (text == null) return []; const l = text.split('\n'); if (l.length && l[l.length - 1] === '') l.pop(); return l; };

/**
 * Open (or show again) the comparison of a file. kind: 'markdown' | 'tex';
 * root: the paper of a TeX round; target: the clicked label { side, line }.
 */
export function openSourceCompare({ kind, file, root = null, side = 'after', line = 1 }) {
  const s = getState();
  const target = { side, line, at: Date.now() };
  const found = s.tabs.find((x) => x.type === 'compare' && x.file === file && x.kind === kind && (x.root || null) === root);
  if (found) { updateTab(found.id, { target }); activateTab(found.id); return found; }
  const tab = { id: `cmp-${Math.random().toString(36).slice(2, 10)}`, type: 'compare', kind, file, root, title: `${basename(file)} · …`, target, transient: true };
  const i = s.tabs.findIndex((x) => x.id === s.activeTabId);
  const tabs = [...s.tabs];
  tabs.splice(i < 0 ? tabs.length : i + 1, 0, tab);
  setState({ tabs });
  activateTab(tab.id);
  return tab;
}

/** The changed part of a modified line (common start and end kept plain). */
function markChange(text, other) {
  if (text == null || other == null) return text;
  let p = 0;
  while (p < text.length && p < other.length && text[p] === other[p]) p += 1;
  let s = 0;
  while (s < text.length - p && s < other.length - p && text[text.length - 1 - s] === other[other.length - 1 - s]) s += 1;
  if (p + s >= text.length) return text;
  return <>{text.slice(0, p)}<mark>{text.slice(p, text.length - s)}</mark>{text.slice(text.length - s)}</>;
}

export function CompareTab({ tab }) {
  const repo = useStore((s) => s.repo);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const scrollRef = useRef();
  useEffect(() => {
    let live = true;
    setData(null);
    api.get('/api/review/source-compare', { repo: repo.path, kind: tab.kind, path: tab.file, root: tab.root || '' })
      .then((r) => {
        if (!live) return;
        setData(r);
        // The title names both versions' times (it stays as opened).
        if (!r.unavailable) updateTab(tab.id, { title: `${basename(tab.file)} · ${ago(r.beforeTime)} ↔ ${ago(r.afterTime)}` });
        else updateTab(tab.id, { title: basename(tab.file) });
      })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [tab.file, tab.kind, tab.root]);
  const before = useMemo(() => (data && !data.unavailable ? splitLines(data.before) : []), [data]);
  const after = useMemo(() => (data && !data.unavailable ? splitLines(data.after) : []), [data]);
  const rows = (data && data.rows) || [];
  // Change blocks (runs of non-equal rows), for the previous / next buttons.
  const blocks = useMemo(() => {
    const out = [];
    rows.forEach((r, i) => { if (r.t !== 'eq' && (i === 0 || rows[i - 1].t === 'eq')) out.push(i); });
    return out;
  }, [rows]);
  const [cur, setCur] = useState(-1);
  const goRow = (i, flash = true) => {
    const el = scrollRef.current && scrollRef.current.querySelector(`[data-row="${i}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    if (flash) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  };
  // Navigate to the clicked change once loaded (and when the tab is asked again).
  useLayoutEffect(() => {
    if (!rows.length || !tab.target) return;
    const key = tab.target.side === 'before' ? 'a' : 'b';
    let i = rows.findIndex((r) => r[key] === tab.target.line);
    if (i < 0) i = rows.findIndex((r) => r[key] != null && r[key] >= tab.target.line);
    if (i < 0) return;
    // The first changed row at or after it (a passage may start with unchanged context).
    const j = rows.findIndex((r, k) => k >= i && r.t !== 'eq');
    const row = j >= 0 && j - i < 40 ? j : i;
    goRow(row);
    setCur(blocks.findIndex((b, k) => b <= row && (k === blocks.length - 1 || blocks[k + 1] > row)));
  }, [rows, tab.target && tab.target.at]);
  const step = (d) => {
    if (!blocks.length) return;
    const n = cur < 0 ? (d > 0 ? 0 : blocks.length - 1) : Math.min(blocks.length - 1, Math.max(0, cur + d));
    setCur(n);
    goRow(blocks[n]);
  };
  const timeLabel = (time, which) => {
    if (!time) return null;
    const exact = new Date(time.at).toLocaleString(uiLocale());
    return time.kind === 'mtime'
      ? <span class="muted small" title={t('Last modified {d}', { d: exact })}>{t('modified {a}', { a: fmtAgo(time.at, { seconds: true }) })}</span>
      : <span class="muted small" title={t('No file modification time was recorded for this version; this is when the agent task {w} ({d}).', { w: which === 'before' ? t('started') : t('ended'), d: exact })}>{which === 'before' ? t('snapshot at task start, {a}', { a: fmtAgo(time.at, { seconds: true }) }) : t('snapshot at task end, {a}', { a: fmtAgo(time.at, { seconds: true }) })}</span>;
  };
  return (
    <div class="compare-tab" data-compare-tab>
      <div class="toolbar compare-toolbar">
        <b class="compare-badge">{t('Source comparison · Read-only')}</b>
        <span class="compare-file" title={tab.file}>{tab.file}</span>
        {data && data.agent && <span class="muted small">{agentName(data.agent)}</span>}
        <span class="spacer" />
        {blocks.length > 0 && <span class="muted small">{t('Change {i} of {n}', { i: cur < 0 ? '–' : cur + 1, n: blocks.length })}</span>}
        <button class="btn icon small" data-action="prev-change" disabled={!blocks.length} title={t('Previous change')} aria-label={t('Previous change')} onClick={() => step(-1)}><IconArrowUp size={14} /></button>
        <button class="btn icon small" data-action="next-change" disabled={!blocks.length} title={t('Next change')} aria-label={t('Next change')} onClick={() => step(1)}><IconArrowDown size={14} /></button>
      </div>
      {error && <div class="file-banner warn pad" role="alert">{error}</div>}
      {!data && !error && <div class="muted pad">{t('Loading…')}</div>}
      {data && data.unavailable && <div class="compare-unavailable pad" role="status" data-unavailable><p><b>{t('The complete sources are not available.')}</b></p><p class="muted">{t(data.unavailable)}</p><p class="muted small">{t('The change overview still shows what changed. The current file is not shown as a past version.')}</p></div>}
      {data && !data.unavailable && (
        <>
          <div class="compare-heads">
            <div class="compare-head before"><b>{t('Before')}</b> {timeLabel(data.beforeTime, 'before')}{data.before == null && <span class="muted small"> · {t('(the file did not exist)')}</span>}</div>
            <div class="compare-head after"><b>{t('After')}</b> {timeLabel(data.afterTime, 'after')}{data.after == null && <span class="muted small"> · {t('(the file was deleted)')}</span>}</div>
          </div>
          <div class="compare-body" ref={scrollRef} tabIndex={0} aria-label={t('Source comparison · Read-only')}>
            {rows.map((r, i) => (
              <div key={i} class={`cmp-row ${r.t}`} data-row={i} data-a={r.a ?? undefined} data-b={r.b ?? undefined}>
                <span class="cmp-ln">{r.a ?? ''}</span>
                <span class="cmp-code a">{r.a != null ? (r.t === 'mod' ? markChange(before[r.a - 1], after[r.b - 1]) : before[r.a - 1]) : ''}</span>
                <span class="cmp-ln">{r.b ?? ''}</span>
                <span class="cmp-code b">{r.b != null ? (r.t === 'mod' ? markChange(after[r.b - 1], before[r.a - 1]) : after[r.b - 1]) : ''}</span>
              </div>
            ))}
            {!rows.length && <div class="muted pad">{t('(empty file)')}</div>}
          </div>
        </>
      )}
    </div>
  );
}
