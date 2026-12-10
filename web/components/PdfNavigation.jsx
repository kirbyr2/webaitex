// Navigation for a compiled paper or a standalone PDF.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { loadDocument } from '../pdf/pdf.js';
import { IconClose } from './icons.jsx';

function Thumbnail({ doc, number, selected, onGo }) {
  const button = useRef(null);
  const canvas = useRef(null);
  useEffect(() => {
    let cancelled = false;
    let task;
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || cancelled) return;
      observer.disconnect();
      try {
        const page = await doc.getPage(number);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 180 / page.getViewport({ scale: 1 }).width });
        const el = canvas.current;
        el.width = Math.ceil(viewport.width);
        el.height = Math.ceil(viewport.height);
        task = page.render({ canvas: el, viewport });
        await task.promise;
      } catch { /* The page-number button remains usable. */ }
    }, { root: button.current.closest('.pdf-nav-list'), rootMargin: '160px' });
    observer.observe(button.current);
    return () => { cancelled = true; observer.disconnect(); task?.cancel(); };
  }, [doc, number]);
  return <button type="button" ref={button} class={selected ? 'pdf-thumb selected' : 'pdf-thumb'} aria-current={selected ? 'page' : undefined} onClick={() => onGo(number)}><canvas ref={canvas} />{number}</button>;
}

async function flattenOutline(doc, nodes, depth = 0) {
  const items = [];
  for (const node of nodes || []) {
    let page = null;
    try {
      const dest = typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest;
      if (dest) page = Number.isInteger(dest[0]) ? dest[0] + 1 : (await doc.getPageIndex(dest[0])) + 1;
    } catch { /* Keep headings with no resolvable destination. */ }
    items.push({ title: node.title, page, depth });
    if (node.items?.length) items.push(...await flattenOutline(doc, node.items, depth + 1));
  }
  return items;
}

/**
 * The navigation panel: page thumbnails or the document outline.
 * Uncontrolled (shared links, the repository browser's preview): its own
 * toggle in the corner. Controlled (document tabs, `shown` a timestamp or
 * null): opened from the document's ⋯ menu (Outline and pages), on the
 * outline each time (on the pages when the PDF has none), with a close
 * button and no corner icon.
 */
export function PdfNavigation({ url, page, onGo, shown, onClose }) {
  const controlled = shown !== undefined;
  const [own, setOwn] = useState(false);
  const open = controlled ? !!shown : own;
  const [mode, setMode] = useState(controlled ? 'outline' : 'pages');
  // Each opening starts on the outline; without one it moves on to the pages (not after a choice in the drop-down).
  const auto = useRef(false);
  useEffect(() => { if (controlled && shown) { setMode('outline'); auto.current = true; } }, [shown]);
  const [doc, setDoc] = useState(null);
  const [outline, setOutline] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setDoc(null); setOutline(null); setError('');
    if (open && url) {
      loadDocument(url).then(async (pdf) => {
        if (!live) return;
        setDoc(pdf);
        if (mode === 'outline') {
          const rows = await flattenOutline(pdf, await pdf.getOutline());
          if (!live) return;
          if (!rows.length && auto.current) { auto.current = false; setMode('pages'); return; }
          auto.current = false;
          setOutline(rows);
        }
      }).catch((e) => { if (live) setError(e.message); });
    }
    return () => { live = false; };
  }, [open, url, mode]);
  if (!url) return null;
  return <>
    {!controlled && <button type="button" class="tb-btn pdf-nav-toggle" title={t('PDF navigation')} aria-label={t('PDF navigation')} aria-expanded={open} onClick={() => setOwn(!own)}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16M5 8h3M5 11h3"/></svg>
    </button>}
    {open && <aside class={`pdf-nav ${controlled ? 'pdf-nav-menu' : ''}`}>
      <div class="pdf-nav-head">
        <select aria-label={t('PDF navigation')} value={mode} onChange={(e) => { auto.current = false; setMode(e.currentTarget.value); }}>
          <option value="outline">{t('Document outline')}</option><option value="pages">{t('Pages')}</option>
        </select>
        {controlled && onClose && <button type="button" class="tb-btn pdf-nav-close" data-action="close-outline" title={t('Close')} aria-label={t('Close')} onClick={onClose}><IconClose size={14} /></button>}
      </div>
      <div class="pdf-nav-list">
        {error ? <p>{error}</p> : !doc || (mode === 'outline' && !outline) ? <p>{t('Loading…')}</p> :
          mode === 'pages' ? Array.from({ length: doc.numPages }, (_, i) => <Thumbnail key={i} doc={doc} number={i + 1} selected={i + 1 === page} onGo={onGo} />) :
          outline.length ? outline.map((row, i) => <button key={i} class="outline-item" data-outline-page={row.page || ''} style={{ paddingLeft: 8 + 12 * row.depth }} disabled={!row.page} onClick={() => onGo(row.page)}>{row.title}</button>) : <p>{t('This PDF has no outline.')}</p>}
      </div>
    </aside>}
  </>;
}
