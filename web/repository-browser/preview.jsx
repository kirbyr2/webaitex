// Read-only documents: the repository picker's full-screen preview and the
// guest share reader reuse WebAiTeX's PDF, DjVu, Markdown and HTML readers
// with editing, annotations and sending to an agent unavailable.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { PdfViewer } from '../pdf/PdfViewer.jsx';
import { DjvuViewer } from '../djvu/DjvuTab.jsx';
import { MarkdownPreview } from '../components/MarkdownTab.jsx';
import { HtmlPreview } from '../components/HtmlTab.jsx';
import { PdfNavigation } from '../components/PdfNavigation.jsx';
import { previewKind } from './core.js';
import { IconClose, IconPlus, IconMinus, IconDownload } from '../components/icons.jsx';

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const zoomStep = (z, dir) => {
  const cur = typeof z === 'number' ? z : 1;
  if (dir > 0) return ZOOMS.find((v) => v > cur + 0.001) || ZOOMS[ZOOMS.length - 1];
  return [...ZOOMS].reverse().find((v) => v < cur - 0.001) || ZOOMS[0];
};

/**
 * One read-only document. kind: pdf | djvu | markdown | html.
 * url: the document bytes (PDF, DjVu); text: Markdown or HTML source.
 * source: { raw(rel), base() } for relative images and page resources.
 */
export function ReadOnlyDoc({ kind, name, url, text, source, zoom, onZoom, page, onPage, scrollRequest, id = 'preview', guest = false, onDenied = null }) {
  // guest: a share visitor — links to other project files call onDenied instead of opening.
  const tab = useMemo(() => ({ id: `ro-${id}`, type: kind, path: name, page: page || 1, tool: 'normal', pinnedTool: 'normal', readOnly: true, guest, onDenied, source, zoom: typeof zoom === 'number' ? zoom : 'fit-width', mdZoom: typeof zoom === 'number' ? zoom : 1 }), [kind, name, source, zoom, id, guest, onDenied]);
  if (kind === 'pdf') {
    return <PdfViewer url={url} version={0} zoom={zoom || 'fit-width'} onZoom={onZoom} tool="normal" notes={[]} onPage={onPage} scrollRequest={scrollRequest} className="ro-pdf" onFileLink={guest ? onDenied : undefined} />;
  }
  if (kind === 'djvu') {
    return <DjvuViewer tab={tab} url={url} version={0} notes={[]} total={0} popupNoteId={null} pickedIds={[]} findBoxes={[]} findCurrent={-1} onPage={onPage || (() => {})} />;
  }
  if (kind === 'markdown') return <MarkdownPreview tab={tab} text={text} />;
  if (kind === 'html') return <HtmlPreview tab={tab} text={text} />;
  return <div class="muted pad">{t('No preview for this file type.')}</div>;
}

/** The picker's preview source for an absolute path (directories without a repository too). */
function dirSource(absPath) {
  const dir = absPath.slice(0, absPath.lastIndexOf('/')) || '/';
  let base = null;
  return {
    raw: (rel) => `/api/raw?path=${encodeURIComponent(rel.startsWith('/') ? rel : `${dir}/${rel}`)}`,
    base: async () => { if (!base) base = (await api.post('/api/html/token', { dir })).base; return base; },
  };
}

/** Full-screen preview of a file in the repository picker; closing returns to the same place. */
export function FilePreview({ path, onClose }) {
  const name = path.split('/').pop();
  const kind = previewKind(name);
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  const [zoom, setZoom] = useState(kind === 'pdf' || kind === 'djvu' ? 'fit-width' : 1);
  const [page, setPage] = useState(1);
  const [req, setReq] = useState(null);
  const source = useMemo(() => dirSource(path), [path]);
  const rawUrl = `/api/raw?path=${encodeURIComponent(path)}`;
  const backRef = useRef();
  useEffect(() => {
    if (kind === 'markdown' || kind === 'html') api.get('/api/fs/text', { path }).then((r) => setText(r.text)).catch((e) => setError(e.message));
  }, [path]);
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    document.addEventListener('keydown', esc);
    if (backRef.current) backRef.current.focus();
    return () => document.removeEventListener('keydown', esc);
  }, []);
  const numZoom = typeof zoom === 'number' ? zoom : 1;
  return (
    <div class="file-preview" role="dialog" aria-label={t('Preview: {n}', { n: name })} ref={backRef} tabIndex={-1}>
      <div class="file-preview-bar">
        <b class="file-preview-name" title={path}>{name}</b>
        <span class="spacer" />
        <button class="btn icon" aria-label={t('Zoom out')} title={t('Zoom out')} onClick={() => setZoom(zoomStep(numZoom, -1))}><IconMinus size={15} /></button>
        <span class="small muted zoom-label">{typeof zoom === 'number' ? `${Math.round(zoom * 100)}%` : t('Fit width')}</span>
        <button class="btn icon" aria-label={t('Zoom in')} title={t('Zoom in')} onClick={() => setZoom(zoomStep(numZoom, 1))}><IconPlus size={15} /></button>
        <a class="btn icon" href={`/api/fs/download?path=${encodeURIComponent(path)}`} aria-label={t('Download')} title={t('Download')}><IconDownload size={15} /></a>
        <button class="btn icon" data-action="close-preview" aria-label={t('Close preview')} title={t('Close preview')} onClick={onClose}><IconClose size={16} /></button>
      </div>
      <div class={`file-preview-body kind-${kind}`}>
        {kind === 'pdf' && !error && <PdfNavigation url={rawUrl} page={page} onGo={(p) => setReq({ page: p, at: Date.now() })} />}
        {error ? <div class="file-banner warn">{error}</div>
          : (kind === 'markdown' || kind === 'html') && text == null ? <div class="muted pad">{t('Loading…')}</div>
            : <ReadOnlyDoc kind={kind} name={name} url={rawUrl} text={text} source={source} zoom={zoom} onZoom={setZoom} page={page} onPage={(p) => setPage(p)} scrollRequest={req} />}
      </div>
    </div>
  );
}
