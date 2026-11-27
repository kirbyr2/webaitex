// The guest share pages (/s/<uuid>): a welcome page with the file name, its
// modification time and the link's expiry, then a read-only reader. No
// workbench account is needed; the link authorizes reads of the shared
// content only. The language follows the device preferences for each visit;
// the switcher applies to this visit only.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState } from '../store.js';
import { t, detectLanguage } from '../i18n.js';
import { LanguageSwitcher } from '../components/Chrome.jsx';
import { ReadOnlyDoc, zoomStep } from '../repository-browser/preview.jsx';
import { PdfNavigation } from '../components/PdfNavigation.jsx';
import { PdfViewer } from '../pdf/PdfViewer.jsx';
import { findRanges, showHighlights, scrollRangeIntoView } from '../domfind.js';
import { IconDownload, IconPlus, IconMinus, IconSearch, IconClose, IconChevronLeft, IconFile } from '../components/icons.jsx';
import { ReturnControl } from '../components/ReturnControl.jsx';

const STATUS_TEXT = {
  expired: 'This share link has expired',
  revoked: 'This share has been revoked',
  missing: 'The shared file no longer exists',
  invalid: 'This share link is invalid or no longer available',
};
const fmt = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });

/** The downloads a file type offers (welcome page and reader alike). */
function downloadsFor(info) {
  switch (info.kind) {
    case 'tex': return [['original', t('Download TeX')], ['pdf', t('Download PDF')]];
    case 'markdown': return [['original', t('Download Markdown')]];
    case 'html': return [];
    default: return [['original', t('Download original file')]];
  }
}
const viewable = (kind) => kind !== 'other';

export function ShareApp({ id }) {
  // This visit's language: the device preferences, not a saved choice.
  useEffect(() => { setState((s) => ({ settings: { ...(s.settings || {}), language: detectLanguage() } })); }, []);
  const lang = useStore((s) => (s.settings && s.settings.language) || 'en');
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const [info, setInfo] = useState(null);
  const [status, setStatus] = useState(null);
  const [reading, setReading] = useState(false);
  const check = async () => {
    try { const r = await api.get('/api/share/info', { id }); setInfo(r); setStatus(null); return r; } catch (e) {
      setStatus((e.data && e.data.shareStatus) || 'invalid');
      setReading(false);
      return null;
    }
  };
  useEffect(() => { document.title = 'WebAiTeX'; check().then((r) => { if (r) document.title = `${r.name} — WebAiTeX`; }); }, [id]);
  /** Every download and reading start checks the link again. */
  const download = async (part) => {
    if (!(await check())) return;
    const a = document.createElement('a');
    a.href = `/api/share/file?${new URLSearchParams({ id, part, download: '1' })}`;
    document.body.appendChild(a); a.click(); a.remove();
  };
  const read = async () => { if (await check()) setReading(true); };

  if (status) {
    return (
      <div class="share-page share-status">
        <LanguageSwitcher onChange={() => {}} />
        <div class="share-card" role="alert">
          <img src="/logo.svg" alt="WebAiTeX" width="180" height="44" />
          <h1 data-share-status={status}>{t(STATUS_TEXT[status] || STATUS_TEXT.invalid)}</h1>
        </div>
      </div>
    );
  }
  if (!info) return <div class="share-page"><div class="share-card muted">{t('Loading…')}</div></div>;
  if (reading) return <GuestReader id={id} info={info} onBack={() => setReading(false)} onDownload={download} onStatus={check} />;
  return (
    <div class="share-page share-welcome">
      <LanguageSwitcher onChange={() => {}} />
      <div class="share-card">
        <img src="/logo.svg" alt="WebAiTeX" width="180" height="44" />
        <div class="share-file"><IconFile size={22} /> <h1 class="share-name">{info.name}</h1></div>
        <dl class="share-meta">
          <dt>{t('Last modified')}</dt><dd data-share-mtime>{fmt(info.mtime)}</dd>
          <dt>{t('Link expires')}</dt><dd data-share-expires>{info.expiresAt ? fmt(info.expiresAt) : t('Never expires')}</dd>
        </dl>
        <div class="share-actions">
          {viewable(info.kind) && <button class="btn primary" data-action="view-online" onClick={read}>{t('View online')}</button>}
          {downloadsFor(info).map(([part, label]) => (
            <button key={part} class="btn" data-download={part} disabled={part === 'pdf' && !info.pdf} title={part === 'pdf' && !info.pdf ? t('The compiled PDF is not available yet') : undefined} onClick={() => download(part)}><IconDownload size={15} /> {label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Read-only source with line numbers (fully in the page, so find reaches every line). */
function GuestSource({ text }) {
  const lines = (text || '').split('\n');
  return (
    <div class="guest-source" tabIndex={0}>
      <pre>{lines.map((l, i) => <div key={i} class="gs-line"><span class="gs-num" aria-hidden="true">{i + 1}</span><span class="gs-text">{l || '\n'}</span></div>)}</pre>
    </div>
  );
}

function GuestReader({ id, info, onBack, onDownload, onStatus }) {
  const kind = info.kind;
  const modes = kind === 'tex' || kind === 'markdown' || kind === 'html';
  const [view, setView] = useState('preview');
  const [text, setText] = useState(null);
  const [base, setBase] = useState(null);
  const [zoom, setZoom] = useState(kind === 'markdown' || kind === 'html' ? 1 : 'fit-width');
  const [page, setPage] = useState(1);
  const [req, setReq] = useState(null);
  const [find, setFind] = useState(null); // { q, i, n }
  const bodyRef = useRef();
  const findRef = useRef();
  const pdfApi = useRef(null);
  const [denied, setDenied] = useState(0); // the permission message (its time), the reader stays open
  const [ret, setRet] = useState(null); // PDF: { pos, at } before the last internal-link jump
  const deniedTimer = useRef(null);
  const deny = useMemo(() => () => {
    setDenied(Date.now());
    clearTimeout(deniedTimer.current);
    deniedTimer.current = setTimeout(() => setDenied(0), 5000);
  }, []);
  const fileUrl = `/api/share/file?${new URLSearchParams({ id, part: kind === 'tex' ? 'pdf' : 'original' })}`;
  useEffect(() => {
    if (modes) api.get('/api/share/text', { id }).then((r) => setText(r.text)).catch(() => onStatus());
    if (kind === 'markdown' || kind === 'html') api.get('/api/share/resources', { id }).then((r) => setBase(r.base)).catch(() => setBase(''));
  }, [id]);
  // Resources resolve against the shared file's own directory (served by the share's /r/ token).
  const source = useMemo(() => (base == null ? null : { raw: (rel) => `${base}${rel.split('/').map(encodeURIComponent).join('/')}`, base: async () => base }), [base]);
  // Cmd/Ctrl+F opens find (search only).
  useEffect(() => {
    const key = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); setFind((f) => f || { q: '', i: 0, n: 0 }); setTimeout(() => findRef.current && findRef.current.select(), 0); }
      if (e.key === 'Escape' && find) setFind(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [find]);
  const pdfShown = kind === 'pdf' || (kind === 'tex' && view !== 'source');
  const runFind = async (q, dir = 0) => {
    const cur = find || { i: 0 };
    if (!q) { setFind({ q, i: 0, n: 0 }); showHighlights(window, 'guest-find', [], -1); return; }
    // Document text: the visible DOM panes (source, Markdown, HTML frame).
    const ranges = [];
    let frameWin = null;
    const roots = [...bodyRef.current.querySelectorAll('.guest-source, .md-page, .md-preview')];
    for (const root of roots.filter((r) => !roots.some((o) => o !== r && o.contains(r)))) ranges.push(...findRanges(root, q));
    const frame = bodyRef.current.querySelector('iframe');
    if (frame && frame.contentDocument && frame.contentDocument.body) { frameWin = frame.contentWindow; ranges.push(...findRanges(frame.contentDocument.body, q)); }
    if (ranges.length) {
      const i = ((dir ? cur.i + dir : 0) + ranges.length) % ranges.length;
      const own = ranges.filter((r) => r.startContainer.ownerDocument === document);
      showHighlights(window, 'guest-find', own, own.indexOf(ranges[i]));
      if (frameWin) showHighlights(frameWin, 'guest-find', ranges.filter((r) => r.startContainer.ownerDocument !== document), -1);
      scrollRangeIntoView(ranges[i], ranges[i].startContainer.ownerDocument === document ? (ranges[i].startContainer.parentElement.closest('.guest-source, .md-scroll, .md-preview, .pdf-scroll') || bodyRef.current) : null);
      setFind({ q, i, n: ranges.length });
      return;
    }
    // PDF pages: search each page's text and go to the next page with a match.
    if (pdfShown && pdfApi.current) {
      const n = pdfApi.current.numPages();
      const hits = [];
      for (let p = 1; p <= n; p += 1) {
        const tc = await pdfApi.current.textContent(p);
        const s = (tc.items || []).map((x) => x.str).join(' ').toLowerCase();
        if (s.includes(q.toLowerCase())) hits.push(p);
      }
      if (hits.length) {
        const i = ((dir ? cur.i + dir : 0) + hits.length) % hits.length;
        setReq({ page: hits[i], at: Date.now() });
        setFind({ q, i, n: hits.length, pages: true });
        return;
      }
    }
    setFind({ q, i: 0, n: 0 });
  };
  const numZoom = typeof zoom === 'number' ? zoom : 1;
  const pdfPane = <ReadOnlyDocWithApi apiRef={pdfApi} kind="pdf" name={info.name} url={fileUrl} zoom={zoom} onZoom={setZoom} onPage={(p) => setPage(p)} scrollRequest={req}
    onLinkJump={(pos) => setRet({ pos, at: Date.now() })} onFileLink={deny} />;
  const preview = () => {
    if (kind === 'tex') return info.pdf ? pdfPane : <div class="muted pad">{t('The compiled PDF is not available yet')}</div>;
    if (kind === 'pdf') return pdfPane;
    if (kind === 'djvu') return <ReadOnlyDoc id={id} kind="djvu" name={info.name} url={fileUrl} zoom={zoom} />;
    if (text == null || !source) return <div class="muted pad">{t('Loading…')}</div>;
    return <ReadOnlyDoc id={id} kind={kind} name={info.name} text={text} source={source} zoom={numZoom} guest onDenied={deny} />;
  };
  return (
    <div class="guest-reader" data-kind={kind}>
      <div class="guest-bar toolbar">
        <button class="btn icon" aria-label={t('Back')} title={t('Back')} onClick={onBack}><IconChevronLeft size={16} /></button>
        <b class="guest-name" title={info.name}>{info.name}</b>
        {modes && (
          <div class="seg" role="tablist" aria-label={t('View')}>
            {[['source', t('Source')], ['preview', t('Preview')], ['split', t('Split')]].map(([v, l]) => <button key={v} role="tab" data-view={v} aria-selected={view === v} class={view === v ? 'on' : ''} onClick={() => setView(v)}>{l}</button>)}
          </div>
        )}
        <span class="spacer" />
        <button class="btn icon" aria-label={t('Find')} title={t('Find')} data-action="find" onClick={() => { setFind(find ? null : { q: '', i: 0, n: 0 }); setTimeout(() => findRef.current && findRef.current.focus(), 0); }}><IconSearch size={15} /></button>
        <button class="btn icon" aria-label={t('Zoom out')} title={t('Zoom out')} onClick={() => setZoom(zoomStep(numZoom, -1))}><IconMinus size={15} /></button>
        <span class="small muted zoom-label">{typeof zoom === 'number' ? `${Math.round(zoom * 100)}%` : t('Fit width')}</span>
        <button class="btn icon" aria-label={t('Zoom in')} title={t('Zoom in')} onClick={() => setZoom(zoomStep(numZoom, 1))}><IconPlus size={15} /></button>
        {downloadsFor(info).map(([part, label]) => <button key={part} class="btn small" data-download={part} disabled={part === 'pdf' && !info.pdf} onClick={() => onDownload(part)}><IconDownload size={14} /> {label}</button>)}
        <LanguageSwitcher onChange={() => {}} />
      </div>
      {find && (
        <div class="guest-find find-bar" role="search">
          <input ref={findRef} class="find-input" placeholder={t('Find')} value={find.q} aria-label={t('Find')}
            onInput={(e) => runFind(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); runFind(find.q, e.shiftKey ? -1 : 1); } if (e.key === 'Escape') { e.preventDefault(); setFind(null); showHighlights(window, 'guest-find', [], -1); } }} />
          <span class="small muted" data-find-count>{find.q ? (find.n ? (find.pages ? t('Page {i} of {n} with matches', { i: find.i + 1, n: find.n }) : `${find.i + 1}/${find.n}`) : t('No matches')) : ''}</span>
          <button class="btn icon tiny" aria-label={t('Close')} onClick={() => { setFind(null); showHighlights(window, 'guest-find', [], -1); }}><IconClose size={12} /></button>
        </div>
      )}
      {denied > 0 && <div class="guest-denied" role="alert" data-denied={denied}>{t('You do not have permission to access this file')}</div>}
      <div class={`guest-body view-${modes ? view : 'preview'}`} ref={bodyRef}>
        {modes && view !== 'preview' && <div class="guest-pane source-pane">{text == null ? <div class="muted pad">{t('Loading…')}</div> : <GuestSource text={text} />}</div>}
        {(!modes || view !== 'source') && (
          <div class="guest-pane preview-pane">
            {pdfShown && (kind === 'pdf' || info.pdf) && <PdfNavigation url={fileUrl} page={page} onGo={(p) => setReq({ page: p, at: Date.now() })} />}
            {preview()}
            {pdfShown && ret && <div class="return-corner"><ReturnControl key={ret.at} onReturn={() => { pdfApi.current?.restorePosition(ret.pos); setRet(null); }} onExpire={() => setRet(null)} /></div>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The PDF reader with access to its API (find across pages). */
function ReadOnlyDocWithApi({ apiRef, url, zoom, onZoom, onPage, scrollRequest, onLinkJump, onFileLink }) {
  return <PdfViewer url={url} version={0} zoom={zoom || 'fit-width'} onZoom={onZoom} tool="normal" notes={[]} onPage={onPage} scrollRequest={scrollRequest} apiRef={apiRef} className="ro-pdf" onLinkJump={onLinkJump} onFileLink={onFileLink} />;
}
