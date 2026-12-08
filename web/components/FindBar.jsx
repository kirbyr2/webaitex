// Workbench Find for a paper or PDF tab: TeX source or PDF text layer.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { updateTab, errorToast, toast } from '../actions.js';
import { IconChevronLeft, IconChevronRight, IconClose, IconChevronDown } from './icons.jsx';

/**
 * Props: tab, hasSource, viewerApi (ref), onTexMatch(match), onPdfHighlights(list), onClose
 */
export function FindBar({ tab, hasSource, viewerApi, onTexMatch, onPdfHighlights, onClose, focusAt }) {
  const repo = useStore((s) => s.repo);
  const fsChange = useStore((s) => s.fsChange);
  const pdfVersion = useStore((s) => (tab.type === 'paper' ? ((s.paperStatus || {})[tab.root] || {}).version : null));
  // The phone layout reads the PDF only: its find searches the PDF text, without replace or options.
  const mobile = useStore((s) => !!s.mobile);
  const [mode, setMode] = useState(mobile ? 'pdf' : tab.findMode || (hasSource ? 'tex' : 'pdf'));
  const [query, setQuery] = useState(tab.findQuery || '');
  const [replacement, setReplacement] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [opts, setOpts] = useState({ caseSensitive: false, wholeWord: false, regex: false });
  const [matches, setMatches] = useState([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState(null);
  const inputRef = useRef();
  const seq = useRef(0);

  useEffect(() => { inputRef.current && inputRef.current.focus(); inputRef.current && inputRef.current.select(); }, [focusAt]);
  useEffect(() => { if ((!hasSource || mobile) && mode === 'tex') { setMode('pdf'); setShowReplace(false); } }, [hasSource, mobile]);

  async function run(keepIndex = false) {
    const my = ++seq.current;
    setError(null);
    if (!query) { setMatches([]); onPdfHighlights([]); onTexMatch(null, []); return; }
    try {
      let list = [];
      if (mode === 'tex') {
        const r = await api.post('/api/paper/search', { repo: repo.path, root: tab.root, q: query, ...opts });
        list = r.results.flatMap((f) => f.matches.map((m) => ({ ...m, file: f.file, writable: f.writable })));
      } else if (viewerApi.current) {
        list = await viewerApi.current.searchText(query, opts);
      }
      if (my !== seq.current) return;
      setMatches(list);
      const i = keepIndex ? Math.min(index, Math.max(0, list.length - 1)) : 0;
      setIndex(i);
      // A refresh (files changed, a new PDF) keeps the marks current but
      // moves nothing: the code, its selection and the PDF stay where the
      // user has them since (a jump from the PDF, a drag).
      show(list, i, keepIndex);
    } catch (e) {
      if (my === seq.current) { setError(e.message); setMatches([]); }
    }
  }

  function show(list, i, quiet = false) {
    const m = list[i];
    if (mode === 'tex') {
      onPdfHighlights([]);
      onTexMatch(m || null, list, { quiet });
    } else {
      onTexMatch(null, []);
      const hl = [];
      list.forEach((x, k) => x.rects.forEach((r) => hl.push({ page: x.page, ...r, kind: k === i ? 'search-current' : 'search' })));
      onPdfHighlights(hl.slice(0, 3000), m && !quiet ? { page: m.page, y: m.rects[0].y, x: m.rects[0].x } : null);
    }
  }

  useEffect(() => { const h = setTimeout(() => run(), 200); return () => clearTimeout(h); }, [query, mode, opts.caseSensitive, opts.wholeWord, opts.regex]);
  // Refresh results when sources or the PDF change.
  useEffect(() => { if (query && mode === 'tex') run(true); }, [fsChange]);
  useEffect(() => { if (query && mode === 'pdf') run(true); }, [pdfVersion]);
  useEffect(() => { updateTab(tab.id, { findQuery: query, findMode: mode }); }, [query, mode]);
  useEffect(() => () => { onPdfHighlights([]); onTexMatch(null, []); }, []);

  const go = (d) => {
    if (!matches.length) return;
    const i = (index + d + matches.length) % matches.length;
    setIndex(i);
    show(matches, i);
  };

  const replaceOne = async () => {
    const m = matches[index];
    if (!m || mode !== 'tex') return;
    if (!m.writable) { toast(t('This file is read-only here'), 'error'); return; }
    try {
      const r = await api.post('/api/paper/replace', { repo: repo.path, root: tab.root, q: query, replacement, ...opts, edits: [{ file: m.file, line: m.line, column: m.column, length: m.length, expected: m.text }] });
      if (r.skipped.length) toast(t('The match changed; search again.'), 'error');
      setTimeout(() => run(true), 150);
    } catch (e) { errorToast(e); }
  };

  const replaceAll = async () => {
    try {
      const r = await api.post('/api/paper/replace', { repo: repo.path, root: tab.root, q: query, replacement, ...opts, all: true });
      const n = r.changed.reduce((a, c) => a + c.count, 0);
      toast(t('Replaced {n} occurrence(s) in {f} file(s).', { n, f: r.changed.length }) + (r.skipped.length ? ` ${t('{n} skipped (read-only or changed).', { n: r.skipped.length })}` : ''));
      setTimeout(() => run(), 150);
    } catch (e) { errorToast(e); }
  };

  const count = error ? <span class="error">{error}</span> : (query ? (matches.length ? `${index + 1} / ${matches.length}` : t('No results')) : '');
  if (mobile) {
    return (
      <div class="findbar m-findbar" role="search" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
        <div class="find-row">
          <input ref={inputRef} class="find-input" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck={false}
            placeholder={t('Find in PDF text')} aria-label={t('Find in PDF text')} value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } }} />
          <span class="find-count" aria-live="polite">{count}</span>
          <button class="btn icon" title={t('Previous match')} aria-label={t('Previous match')} disabled={!matches.length} onClick={() => go(-1)}><IconChevronLeft size={18} /></button>
          <button class="btn icon" title={t('Next match')} aria-label={t('Next match')} disabled={!matches.length} onClick={() => go(1)}><IconChevronRight size={18} /></button>
          <button class="btn icon" title={t('Close find')} aria-label={t('Close find')} onClick={onClose}><IconClose size={18} /></button>
        </div>
      </div>
    );
  }
  return (
    <div class="findbar" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
      <div class="find-row">
        {mode === 'tex' && <button class={`btn icon tiny ${showReplace ? 'on' : ''}`} title={t('Toggle replace')} onClick={() => setShowReplace(!showReplace)}>{showReplace ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</button>}
        <input ref={inputRef} class="find-input" placeholder={mode === 'tex' ? t('Find in TeX source') : t('Find in PDF text')} value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } }} />
        {hasSource && (
          <div class="seg small" role="tablist">
            <button class={mode === 'tex' ? 'on' : ''} onClick={() => setMode('tex')}>{t('TeX source')}</button>
            <button class={mode === 'pdf' ? 'on' : ''} onClick={() => { setMode('pdf'); setShowReplace(false); }}>{t('PDF text')}</button>
          </div>
        )}
        <button class={`chip ${opts.caseSensitive ? 'on' : ''}`} title={t('Match case')} onClick={() => setOpts({ ...opts, caseSensitive: !opts.caseSensitive })}>Aa</button>
        <button class={`chip ${opts.wholeWord ? 'on' : ''}`} title={t('Whole word')} onClick={() => setOpts({ ...opts, wholeWord: !opts.wholeWord })}>ab</button>
        {mode === 'tex' && <button class={`chip ${opts.regex ? 'on' : ''}`} title={t('Regular expression')} onClick={() => setOpts({ ...opts, regex: !opts.regex })}>.*</button>}
        <span class="find-count">{count}</span>
        <button class="btn icon tiny" title={t('Previous (Shift+Enter)')} onClick={() => go(-1)}><IconChevronLeft size={14} /></button>
        <button class="btn icon tiny" title={t('Next (Enter)')} onClick={() => go(1)}><IconChevronRight size={14} /></button>
        <button class="btn icon tiny" title={t('Close (Esc)')} onClick={onClose}><IconClose size={14} /></button>
      </div>
      {showReplace && mode === 'tex' && (
        <div class="find-row">
          <span style={{ width: '22px' }} />
          <input class="find-input" placeholder={t('Replace')} value={replacement} onInput={(e) => setReplacement(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } }} />
          <button class="btn small" disabled={!matches.length} onClick={replaceOne}>{t('Replace')}</button>
          <button class="btn small" disabled={!matches.length} onClick={replaceAll}>{t('Replace All')}</button>
        </div>
      )}
      {mode === 'tex' && matches[index] && <div class="find-loc muted small">{matches[index].file}:{matches[index].line}</div>}
    </div>
  );
}
