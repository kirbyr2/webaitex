// Document find for Markdown and HTML tabs: the source text in a source pane
// (literal: `**short**` matches the asterisks) or the rendered text in a
// preview (matches span tags: "a short proof" in "a **short** proof").
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { findRanges, showHighlights, scrollRangeIntoView } from '../domfind.js';
import { IconChevronLeft, IconChevronRight, IconClose } from './icons.jsx';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Literal matches in source text as { line, column, length } (1-based lines). */
export function sourceMatches(text, query, { caseSensitive = false } = {}) {
  if (!query) return [];
  const re = new RegExp(escapeRe(query), caseSensitive ? 'g' : 'gi');
  const out = [];
  const lines = String(text || '').split('\n');
  lines.forEach((l, i) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(l))) { out.push({ line: i + 1, column: m.index, length: m[0].length }); if (!m[0].length) re.lastIndex += 1; }
  });
  return out;
}

/**
 * pane: 'source' | 'preview'.
 * source: { editor: () => editorApi } (gotoLine, setSearchMarks, getText).
 * preview: { root: () => element, win: () => window, scroller: () => element }.
 */
export function DocFind({ pane, source, preview, focusAt, onClose, version }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [i, setI] = useState(0);
  const input = useRef();
  useEffect(() => { if (input.current) { input.current.focus(); input.current.select(); } }, [focusAt]);

  const clear = () => {
    const ed = source && source.editor();
    if (ed && ed.setSearchMarks) ed.setSearchMarks([], null);
    if (preview) showHighlights(preview.win(), 'doc-find', []);
  };
  const show = (all, k) => {
    if (pane === 'source') {
      const ed = source.editor();
      if (!ed) return;
      ed.setSearchMarks(all, all[k] || null);
      if (all[k]) ed.gotoLine(all[k].line, all[k].column, { flash: false, length: all[k].length });
    } else {
      showHighlights(preview.win(), 'doc-find', all, k);
      if (all[k]) { if (preview.reveal) preview.reveal(all[k]); else scrollRangeIntoView(all[k], preview.scroller()); }
    }
  };
  const run = (keep) => {
    clear();
    let all = [];
    if (q) {
      if (pane === 'source') { const ed = source && source.editor(); all = ed ? sourceMatches(ed.getText(), q) : []; }
      else { const root = preview && preview.root(); all = root ? findRanges(root, q) : []; }
    }
    const k = keep ? Math.min(i, Math.max(0, all.length - 1)) : 0;
    setList(all);
    setI(k);
    show(all, k);
  };
  useEffect(() => { run(false); }, [q, pane]);
  useEffect(() => { if (q) run(true); }, [version]);
  // A diagram was drawn, or turned to its source: other words are shown.
  useEffect(() => {
    if (!q || pane === 'source') return undefined;
    const again = () => run(true);
    document.addEventListener('webaitex:diagram', again);
    return () => document.removeEventListener('webaitex:diagram', again);
  });
  useEffect(() => clear, [pane]);
  const go = (d) => {
    if (!list.length) return;
    const k = (i + d + list.length) % list.length;
    setI(k);
    show(list, k);
  };
  return (
    <div class="doc-find" role="search" data-find-target={pane}>
      <span class="doc-find-pane muted small">{pane === 'source' ? t('Source') : t('Preview')}</span>
      <input ref={input} value={q} spellcheck={false} enterkeyhint="search" autocomplete="off" autocapitalize="off" placeholder={pane === 'source' ? t('Find in source') : t('Find in preview')} aria-label={pane === 'source' ? t('Find in source') : t('Find in preview')}
        onInput={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        }} />
      <span class="find-count muted small" aria-live="polite">{q ? (list.length ? `${i + 1} / ${list.length}` : '0 / 0') : ''}</span>
      <button class="btn icon tiny" title={t('Previous match (Shift+Enter)')} aria-label={t('Previous match')} disabled={!list.length} onClick={() => go(-1)}><IconChevronLeft size={13} /></button>
      <button class="btn icon tiny" title={t('Next match (Enter)')} aria-label={t('Next match')} disabled={!list.length} onClick={() => go(1)}><IconChevronRight size={13} /></button>
      <button class="btn icon tiny" title={t('Close (Esc)')} aria-label={t('Close find')} onClick={onClose}><IconClose size={13} /></button>
    </div>
  );
}
