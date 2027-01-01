// The single-row toolbar of a document pane and the Split layout helpers.
//
// The toolbar adapts to the width of its own pane: as space runs out it moves
// the zoom buttons into the … menu first, then Find, then the comparison and
// build-status controls, and finally the tool groups and page navigation.
import { dividerProps } from '../divider.js';
import { openHtmlInBrowser } from './HtmlTab.jsx';
import { openPageInBrowser } from './PageFrames.jsx';
import { isExplainPage } from '../../shared/explain.js';
import { printTab, canPrint, printTip } from '../print.js';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { HeaderSlot, useWideHeader } from '../mobile/header.js';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { copyLink, linkable, outsideTip, sharingAvailable } from '../links.js';
import { openShareDialog } from './ShareDialog.jsx';
import { pageZoomOf, setPageZoom } from '../pagezoom.js';
import { updateTab, buildPaper, saveRepoSettings, errorToast, toast, downloadRepoFile, downloadUrl, copyText, openNoteAgent, selectTool, togglePinTool, pinTool, savePdfMargins, openPageOutline, trimDefaultOf, discardReviewRounds, setDocMode } from '../actions.js';
import { trimCommand, trimKindOf, marginsWithDefault } from '../pdf/trim.js';
import { viewerApis } from '../panes.js';
import {
  IconPointer, IconTextCursor, IconRect, IconChevronLeft, IconChevronRight, IconChevronDown, IconSearch, IconChanges, IconPlay, IconMore, IconCheck, IconEdit, IconNoteSource, IconDownload, IconPrint, IconExternal, IconPin, IconLink, IconShare, IconRotate, IconUndo, IconRedo, IconTrimTopBottom, IconTrimAllSides, IconTrimNone, IconOutline, IconWarning, IconStop,
} from './icons.jsx';
import { openContextMenu, SwitchRow } from './ContextMenu.jsx';
import { openDefaultOf } from '../opensettings.js';
import { openBuildPanel } from '../buildpanel.js';
import { placeMenu, visibleView } from '../menuplace.js';
import { noteToolClicked } from './GestureTip.jsx';
import { flushPendingSaves } from './TextFilePane.jsx';
import { cursorPlace, useEditHistory, undoFile, redoFile } from '../edithistory.js';
import { writePlace } from '../../shared/links.js';
import { readerDefaults, editorDefaults, clickTip, pointerTooltip, editingTooltip, isMac, keyLabel, keyBinding, settingsInUse } from '../prefs.js';
import { pendingCount } from '../reviews.js';
import { hint } from '../hint.js';
import { sidebarRight } from '../rails.js';

export function Menu({ open, onClose, children }) {
  const ref = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest?.('.menu-toggle')) onClose(); };
    // Esc closes; the arrow keys move between the rows (items, switches, buttons in a row).
    const k = (e) => {
      if (e.key === 'Escape') { onClose(); return; }
      if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !ref.current) return;
      const f = document.activeElement;
      if (f && (f.isContentEditable || f.tagName === 'TEXTAREA' || f.tagName === 'SELECT' || (f.tagName === 'INPUT' && f.getAttribute('role') !== 'switch'))) return;
      const items = [...ref.current.querySelectorAll('button:not(:disabled), input[role=switch]:not(:disabled), select:not(:disabled)')].filter((x) => x.offsetParent);
      if (!items.length) return;
      const at = items.indexOf(document.activeElement);
      if (at < 0 && !ref.current.contains(document.activeElement) && document.activeElement !== document.body && !document.activeElement?.closest?.('.menu-wrap')) return;
      e.preventDefault();
      const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    };
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  // Placed like every other menu: below its button, above it when it does not
  // fit, aligned with the button's right edge when it does not fit to the right.
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!open || !ref.current) { setPos(null); return; }
    const el = ref.current;
    const anchor = el.parentElement && (el.parentElement.querySelector('.menu-toggle') || el.parentElement);
    const a = anchor.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setPos(placeMenu({ rect: { left: a.left, top: a.top - 6, right: a.right, bottom: a.bottom + 6 } }, { width: r.width, height: r.height }, visibleView()));
  }, [open]);
  if (!open) return null;
  return <div class="menu placed" role="menu" ref={ref} style={pos ? { position: 'fixed', left: `${pos.left}px`, top: `${pos.top}px`, right: 'auto', maxHeight: `min(${pos.maxHeight}px, 80vh, 640px)` } : { visibility: 'hidden' }}>{children}</div>;
}

/**
 * A menu item. A pick-one item (given `checked`) has the check slot; a plain
 * action starts at the left edge like the switch rows and the Zoom and Trim
 * rows (0.4.0 §5). `checkSlot` keeps the slot on the plain items of a group
 * that has check items, so they stay aligned.
 */
export const MenuItem = ({ checked, onClick, children, disabled, role, checkSlot = checked !== undefined, ...rest }) => (
  <button class="menu-item" role={role || (checked !== undefined ? 'menuitemradio' : 'menuitem')} aria-checked={checked == null ? undefined : !!checked} disabled={disabled} onClick={onClick} data-action={rest['data-action']} title={rest.title}>{checkSlot && <span class="menu-check">{checked ? <IconCheck size={14} /> : null}</span>}{children}</button>
);

/**
 * An on/off row (update21 §1): the label on the left, the app's switch on the
 * right; the whole row toggles it (Space or Enter on the switch too) and the
 * menu stays open. Pick-one rows keep MenuItem's check mark.
 */
export const MenuSwitch = ({ checked, onChange, children, disabled, ...rest }) => (
  <SwitchRow checked={checked} onChange={onChange} label={children} disabled={disabled} action={rest['data-action']} title={rest.title} />
);

/**
 * A document's own mode (update38): its switch, and a link to the default it
 * started from. A row of the Build menu, of "…" when its button is there or on
 * a phone; "Review each change" stands in the review panel's bar (ChangesView).
 */
export const modeSwitch = (root, which, done = null) => {
  const status = (getState().paperStatus || {})[root] || {};
  const link = { label: t('Go to default settings'), action: `default-${which}`, onClick: () => { done?.(); openDefaultOf(which); } };
  return which === 'autoBuild'
    ? { switch: true, label: t('Automatic build'), action: 'auto-build', checked: !!status.autoBuild, title: t('Only this document, on every device that has it open; the default is in Settings.'), onChange: (on) => setDocMode(root, { autoBuild: on }), link }
    : { switch: true, label: t('Review each change'), action: 'review-each-change', checked: status.reviewMode === 'review', title: t('On: each of the agents’ changes waits for you to accept or reject it. Off: direct edits. Only this document, on every device that has it open; the default is in Settings.'), onChange: (on) => setDocMode(root, { reviewMode: on ? 'review' : 'direct' }), link };
};

export const Splitter = ({ onDrag }) => <div class="splitter h" aria-orientation="vertical" {...dividerProps(() => onDrag)} />;

/** Whether a tab's Split shows the preview (PDF) on the left: the default order, swapped for this tab. */
export function splitSwapped(tab, s = getState()) {
  return !!settingsInUse(s).swapSplit !== !!tab.splitSwap;
}

/**
 * Source | rendered side by side. `ratio` is the source share. The default
 * order comes from Settings → UI; clicking Split again swaps it for this tab.
 * Swapping only reverses the visual order, so both panes keep their state.
 * `below` (the review panel) spans both panes.
 */
/**
 * keepSource: the source pane stays built while hidden (a paper's code pane
 * prepared ahead), laid out at the width it will have in the split.
 */
export function SplitBody({ tab, source, rendered, showSource, showRendered, keepSource = false, below = null }) {
  const swapped = useStore((s) => splitSwapped(tab, s));
  const ref = useRef();
  const ratio = tab.splitRatio || 0.5;
  const both = showSource && showRendered;
  const hidden = !showSource && keepSource;
  return (
    <div class="paper-body" ref={ref}>
      <div class={`split ${swapped ? 'swapped' : ''}`}>
        {(showSource || keepSource) && <div key="source" style={hidden ? { width: `${ratio * 100}%` } : { flex: `${both ? ratio : 1} 1 0` }} class={`split-a${hidden ? ' split-prepared' : ''}`} aria-hidden={hidden || undefined} inert={hidden || undefined}>{source}</div>}
        {both && <Splitter onDrag={(e) => {
          const r = ref.current.getBoundingClientRect();
          const x = swapped ? r.right - e.clientX : e.clientX - r.left;
          updateTab(tab.id, { splitRatio: Math.min(0.85, Math.max(0.15, x / r.width)) });
        }} />}
        {showRendered && <div key="rendered" style={{ flex: `${both ? 1 - ratio : 1} 1 0` }} class="split-b">{rendered}</div>}
      </div>
      {below}
    </div>
  );
}

/**
 * When the toolbar is too narrow, groups go into the "…" menu one level at a
 * time (update21 §5): 1 Find, 2 the Note selection tools (one row in the
 * menu), 3 Zoom, 4 Changes and the build status, 5 Undo/Redo and the pager.
 * 6: what is left stands in two rows, the views and the navigation rail's
 * button in the first (update41).
 */
const MAX_LEVEL = 6;

/**
 * Undo and Redo for the file the tab edits (edithistory.js), in every view;
 * the view stays as it is. In the "…" menu (`menu`) when the toolbar is narrow.
 */
export function UndoRedo({ tab, menu = false, onDone = null }) {
  const h = useEditHistory(tab);
  const run = (fn) => { if (h.repo && h.file) fn(h.repo, h.file); onDone?.(); };
  const tips = [`${t('Undo')} (${keyLabel('Mod+Z')})`, `${t('Redo')} (${keyLabel('Mod+Shift+Z')})`];
  if (menu) {
    return (
      <>
        <MenuItem role="menuitem" data-action="undo-edit" disabled={!h.canUndo} title={tips[0]} onClick={() => run(undoFile)}><IconUndo size={14} /> {t('Undo')}</MenuItem>
        <MenuItem role="menuitem" data-action="redo-edit" disabled={!h.canRedo} title={tips[1]} onClick={() => run(redoFile)}><IconRedo size={14} /> {t('Redo')}</MenuItem>
      </>
    );
  }
  return (
    <div class="tool-group undo-group" role="group" aria-label={t('Edit history')}>
      <button class="tb-btn" data-action="undo-edit" disabled={!h.canUndo} title={tips[0]} aria-label={t('Undo')} onClick={() => run(undoFile)}><IconUndo /></button>
      <button class="tb-btn" data-action="redo-edit" disabled={!h.canRedo} title={tips[1]} aria-label={t('Redo')} onClick={() => run(redoFile)}><IconRedo /></button>
    </div>
  );
}

/** Measure the toolbar and raise the overflow level until its contents fit. */
function useOverflowLevel(ref, deps) {
  const [level, setLevel] = useState(0);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Start from the full toolbar whenever the width or contents change.
  useLayoutEffect(() => { setLevel(0); }, [width, ...deps]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    const style = getComputedStyle(el);
    const gap = parseFloat(style.columnGap) || 0;
    let need = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    for (const c of el.children) if (!c.classList.contains('spacer')) need += c.offsetWidth + gap;
    if (need > el.clientWidth + 1 && level < MAX_LEVEL) setLevel(level + 1);
  });
  return level;
}

function PdfTools({ tab }) {
  return <div class="tool-group" role="group" aria-label={t('PDF tools')} data-group="pdf"><PdfToolsInner tab={tab} /></div>;
}

function SourceTools({ tab, label }) {
  const note = tab.sourceTool === 'note';
  const tip = useStore((s) => editingTooltip(s));
  const writeTip = t('Write Note: drag over source text, or click to mark an insertion point');
  return (
    <div class="tool-group" role="group" aria-label={label} data-group="source">
      <button class={`tb-btn ${!note ? 'on' : ''}`} aria-pressed={!note} {...hint(tip)} aria-label={t('Normal editing')} data-tool="edit"
        onClick={() => { updateTab(tab.id, { sourceTool: 'edit' }); noteToolClicked('source'); }}><IconEdit /></button>
      <button class={`tb-btn ${note ? 'on' : ''}`} aria-pressed={note} {...hint(writeTip)} aria-label={t('Write Note')} data-tool="note" onClick={() => updateTab(tab.id, { sourceTool: 'note' })}><IconNoteSource /></button>
    </div>
  );
}

/** Left/right arrows in the active Split button: the arrow toward the source is blue. */
function SplitArrows({ sourceLeft }) {
  return (
    <span class="split-arrows" aria-hidden="true">
      <svg width="14" height="10" viewBox="0 0 14 10"><path d="M5 1 1 5l4 4M1 5h5" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class={sourceLeft ? 'arrow-source' : 'arrow-other'} /><path d="M9 1l4 4-4 4M13 5H8" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class={sourceLeft ? 'arrow-other' : 'arrow-source'} /></svg>
    </span>
  );
}

/** Download the source file shown in a tab, after saving pending edits. */
async function downloadSource(path) {
  await flushPendingSaves(path);
  downloadRepoFile(path);
}

function downloadPdf(tab, status) {
  const repo = getState().repo.path;
  if (tab.type === 'pdf') { downloadRepoFile(tab.path); return; }
  if (!status || !status.pdf) return;
  const name = (status.pdfRel || `${tab.root.replace(/\.tex$/i, '')}.pdf`).split('/').pop();
  downloadUrl(api.url('/api/paper/pdf', { repo, root: tab.root, v: status.version, download: '1' }), name);
}

/**
 * The "…" menu's File group (desktop and mobile), the same in every view:
 * Download, Open in browser, Create share link and Copy direct link, as each
 * format allows (a TeX paper: TeX and PDF separately; HTML: no download, it
 * would lose its relative resources; Markdown and DjVu: no browser view).
 * Downloads save pending edits first; nothing here moves the reading position.
 */
function FileMenu({ tab, kind, status, close }) {
  const repo = getState().repo.path;
  const isPaper = kind === 'paper';
  const path = isPaper ? (tab.texFile || tab.root) : tab.path;
  const pdfReady = !!(status && status.pdfRel);
  const item = (action, icon, label, run, disabled = false, title = undefined) => (
    <MenuItem role="menuitem" data-action={action} disabled={disabled} title={title} onClick={() => { close(); run(); }}>{icon} {label}</MenuItem>
  );
  // Links, sharing and entries need the repository inside the root.
  const inRoot = linkable(repo);
  const off = inRoot ? undefined : outsideTip();
  // Print… right after Download (HTML has no Download: first).
  const explain = kind === 'html' && isExplainPage(path); // an agent's page (update46): it keeps running there, and a shared page runs no scripts
  const printItem = item('print', <IconPrint size={14} />, t('Print…'), () => printTab(tab), !canPrint(tab), printTip(tab));
  // A place in the file, next to its link: the cursor's line of an open source, the page shown of a PDF.
  const line = cursorPlace(repo, path);
  const lineItem = line && item('copy-line-link', <IconLink size={14} />, t('Copy link to this line'), () => copyLink('direct', repo, path, { place: line }), !inRoot, off || `${path}${writePlace(line)}`);
  const pageItem = (file) => {
    const place = { page: (getState()[`pageInfo:${tab.id}`] || tab).page || 1 };
    return item('copy-page-link', <IconLink size={14} />, t('Copy link to this page'), () => copyLink('direct', repo, file, { place }), !inRoot, off || `${file}${writePlace(place)}`);
  };
  const openPdf = () => window.open(isPaper ? api.url('/api/paper/pdf', { repo, root: tab.root, v: status && status.version }) : api.url('/api/raw', { repo, path: tab.path }), '_blank', 'noopener');
  return (
    <div class="menu-group file-group" role="group" aria-label={t('File')}>
      <div class="menu-label">{t('File')}</div>
      {isPaper && <>
        {item('download-tex', <IconDownload size={14} />, t('Download TeX'), () => downloadSource(path))}
        {item('download-pdf', <IconDownload size={14} />, t('Download PDF'), () => downloadPdf(tab, status), !pdfReady)}
        {printItem}
        {item('open-in-browser', <IconExternal size={14} />, t('Open in browser'), openPdf, !pdfReady)}
      </>}
      {(kind === 'pdf' || kind === 'markdown' || kind === 'djvu') && item('download', <IconDownload size={14} />, t('Download'), () => downloadSource(path))}
      {kind !== 'paper' && printItem}
      {kind === 'pdf' && item('open-in-browser', <IconExternal size={14} />, t('Open in browser'), openPdf)}
      {kind === 'html' && item('open-html', <IconExternal size={14} />, t('Open in browser'), () => (explain ? openPageInBrowser(tab.path).catch(errorToast) : openHtmlInBrowser(tab.path)))}
      {sharingAvailable() && !explain && item('share-file', <IconShare size={14} />, t('Create share link…'), () => openShareDialog({ repo, path }), !inRoot, off)}
      {isPaper ? <>
        {item('copy-tex-link', <IconLink size={14} />, t('Copy TeX source link'), () => copyLink('direct', repo, path), !inRoot, off)}
        {lineItem}
        {item('copy-pdf-link', <IconLink size={14} />, t('Copy compiled PDF link'), () => copyLink('direct', repo, status.pdfRel), !pdfReady || !inRoot, off)}
        {pdfReady && tab.view !== 'tex' && pageItem(status.pdfRel)}
      </> : <>
        {item('copy-direct-link', <IconLink size={14} />, t('Copy direct link'), () => copyLink('direct', repo, tab.path), !inRoot, off)}
        {kind === 'pdf' ? pageItem(tab.path) : lineItem}
      </>}
      {item('copy-webaitex-link', <IconLink size={14} />, t('Copy WebAiTeX link'), () => copyLink('webaitex', repo, path), !inRoot, off)}
      {item('copy-webaitex-link-md', <IconLink size={14} />, t('Copy WebAiTeX link as Markdown'), () => copyLink('webaitex', repo, path, { markdown: true }), !inRoot, off)}
    </div>
  );
}

/** The Build split button: the icon builds; the chevron (or a right-click anywhere on it) opens the build menu. */
function BuildButton({ tab, status }) {
  const building = status && status.state === 'building';
  const errors = status && status.reported ? status.reported.errors : 0;
  const menu = (e) => {
    e.preventDefault();
    openContextMenu(e.type === 'contextmenu' ? e : e.currentTarget.closest('.build-split'), () => [
      modeSwitch(tab.root, 'autoBuild'),
      { sep: true },
      { label: t('Force full rebuild'), title: t('Run latexmk -g for this paper, including its bibliography rules'), disabled: ((getState().paperStatus || {})[tab.root] || {}).state === 'building', onClick: () => buildPaper(tab.root, { force: true }) },
      { label: t('View build log'), onClick: () => openBuildPanel(tab.root, { page: 'log' }) },
      { label: t('Build Diagnostics'), action: 'build-diagnostics', onClick: () => openBuildPanel(tab.root) },
    ], { label: t('Build options') });
  };
  return (
    <div class="build-split" onContextMenu={menu}>
      <button class="build-btn" {...hint(clickTip(t('build this paper'), t('open the build menu')))} aria-label={t('Build')} onClick={() => buildPaper(tab.root)} disabled={building}><IconPlay size={18} /></button>
      {errors > 0 && <span class="badge" data-build-errors={errors} aria-label={t('{n} errors in the last build', { n: errors })}>{errors}</span>}
      <button class="build-chevron" {...hint(clickTip(t('open the build menu'), t('open the build menu')))} aria-label={t('Build options')} aria-haspopup="menu" onClick={menu}><IconChevronDown size={12} /></button>
    </div>
  );
}

/**
 * kind: 'paper' | 'pdf' | 'markdown'. Views: paper tex/pdf/split, markdown
 * source/preview/split. live: an interactive page (update46), with Source and
 * Preview only, and nothing in its Preview that would look into it; run: the
 * Run / Stop button of another HTML file with scripts, { on, toggle }.
 */
export function Toolbar({ tab, kind, status, pdfUrl, pageInfo, onFind, round, count = null, rail = null, live = false, run = null }) {
  const railLeft = useStore(sidebarRight); // the navigation rail's button: at the end away from the chat
  const swapped = useStore((s) => splitSwapped(tab, s));
  const reader = useStore((s) => readerDefaults(s));
  const ref = useRef();
  const [menu, setMenu] = useState(false);
  const mobile = useStore((s) => !!s.mobile);
  const slot = useContext(HeaderSlot); // a phone's one-row header takes this toolbar
  const wideHeader = useWideHeader();
  // HTML tabs have the Markdown layout: Source, Preview and Split with preview tools.
  const md = kind === 'markdown' || kind === 'html';
  const view = tab.view || (md ? 'split' : 'pdf');
  const isPaper = kind === 'paper';
  const inRepo = useStore((s) => !!(s.repo && s.repo.path && !s.repo.directoryOnly));
  // Discard review rounds… is disabled without rounds (asked when the menu opens).
  const [roundInfo, setRoundInfo] = useState(null);
  useEffect(() => {
    if (!menu || !isPaper || !inRepo) return;
    api.get('/api/review/summary', { repo: getState().repo.path }).then(setRoundInfo, () => setRoundInfo(null));
  }, [menu]);
  const showSource = kind === 'paper' ? view !== 'pdf' : md ? view !== 'preview' : false;
  const showRendered = kind === 'pdf' || kind === 'djvu' || (kind === 'paper' ? view !== 'tex' : view !== 'source');
  const sourceOnly = showSource && !showRendered;
  const split = showSource && showRendered;
  const closed = live && showRendered;
  const level = useOverflowLevel(ref, [kind, view, isPaper && !!(status && status.pending), !!rail, live, !!run && (run.on ? 2 : 1)]);
  // A paper counts its round's pending items; a Markdown tab passes its file's count.
  const pending = count != null ? count : pendingCount(round);
  const goPage = (p) => updateTab(tab.id, { scrollRequest: { page: p, y: 0, top: true, at: Date.now() } });
  const pref = (k) => (tab[k] !== undefined && tab[k] !== null ? tab[k] : reader[k]);
  // Trimmed reading (PDF only), always in effect: three buttons, Trim top and
  // bottom, Trim all sides and No trim, each setting the sides and clearing the
  // edges set by hand. The one the margins are exactly is lit (computed, not
  // stored; none after an edge is dragged by hand); clicking it does nothing.
  // The menu stays open so the result shows at once.
  const pdfRel = kind === 'pdf' ? tab.path : kind === 'paper' ? status && status.pdfRel : null;
  const curMargins = useStore((s) => (pdfRel && s.pdfMargins ? s.pdfMargins[pdfRel] || null : null));
  const trimDefault = useStore(trimDefaultOf);
  const litTrim = trimKindOf(marginsWithDefault(curMargins, trimDefault));
  const trimButton = (which, label, Icon) => {
    const lit = litTrim === which;
    return <button class={`btn small trim-btn ${lit ? 'lit' : ''}`} data-action={`trim-${which}`} data-lit={lit ? 'true' : undefined} aria-current={lit ? 'true' : undefined} aria-label={label} {...hint(label)}
      onClick={() => { if (pdfRel && !lit) savePdfMargins(pdfRel, trimCommand(which)); }}><Icon size={16} /></button>;
  };
  const trimItems = (kind === 'pdf' || kind === 'paper') && showRendered && pdfRel && (
    <div class="menu-row zoom-row trim-row">
      <span>{t('Trim')}</span>
      {trimButton('top-bottom', t('Trim top and bottom'), IconTrimTopBottom)}
      {trimButton('all-sides', t('Trim all sides'), IconTrimAllSides)}
      {trimButton('none', t('No trim'), IconTrimNone)}
    </div>
  );
  // Outline and pages (PDF and DjVu): closes the menu and opens the navigation panel (on the outline, or the pages without one).
  const outlineItem = showRendered && (kind === 'pdf' || kind === 'paper' || kind === 'djvu') && (
    <MenuItem role="menuitem" data-action="page-outline" onClick={() => { setMenu(false); openPageOutline(tab.id); }}><IconOutline size={14} /> {t('Outline and pages')}</MenuItem>
  );
  // Source files with an edit history: TeX, Markdown and HTML (disabled for standalone read-only documents; none for guests).
  const editable = (isPaper || md) && !tab.guest;

  const zoomBy = (dir) => {
    if (sourceOnly) {
      const current = tab.texFontSize || getState().codeFontSize || editorDefaults().fontSize;
      updateTab(tab.id, { texFontSize: Math.max(8, Math.min(40, current + dir)) });
      return;
    }
    if (md) {
      const z = tab.mdZoom || 1;
      updateTab(tab.id, { mdZoom: Math.max(0.5, Math.min(3, Math.round((z + dir * 0.1) * 10) / 10)) });
      return;
    }
    const api0 = viewerApis.get(tab.id);
    const cur = api0 && api0.current ? api0.current.scale() : 1;
    const f = dir > 0 ? 1.15 : 1 / 1.15;
    updateTab(tab.id, { zoom: Math.min(6, Math.max(0.25, Math.round(cur * f * 100) / 100)) });
  };
  const zoomLabels = sourceOnly ? [t(md ? 'Decrease source font size' : 'Decrease TeX font size'), t(md ? 'Increase source font size' : 'Increase TeX font size')]
    : md ? [t('Smaller text'), t('Larger text')] : [t('Zoom out PDF'), t('Zoom in PDF')];
  const textSize = md && !sourceOnly; // a preview's text; its page zooms by a pinch (pagezoom.js)
  const pageZoom = useStore((s) => (md ? pageZoomOf(tab, s) : 1));
  const rotatable = kind === 'pdf' || kind === 'djvu';
  const rotate = (dir) => updateTab(tab.id, { rotation: (((tab.rotation || 0) + dir * 90) % 360 + 360) % 360 });
  const zoom = !closed && (
    <div class="tool-group zoom-group" role="group" aria-label={t('Zoom')}>
      <button class={`tb-btn zoom-step ${textSize ? 'text-size' : ''}`} title={zoomLabels[0]} aria-label={zoomLabels[0]} onClick={() => zoomBy(-1)}>{textSize ? 'A−' : '−'}</button>
      <button class={`tb-btn zoom-step ${textSize ? 'text-size' : ''}`} title={zoomLabels[1]} aria-label={zoomLabels[1]} onClick={() => zoomBy(1)}>{textSize ? 'A+' : '+'}</button>
      {rotatable && !mobile && <button class="tb-btn rotate-btn" data-action="rotate" {...hint(`${t('Rotate clockwise')}\n${clickTip(t('rotate clockwise'), t('rotate counterclockwise'))}`)} aria-label={t('Rotate clockwise')}
        onClick={() => rotate(1)} onContextMenu={(e) => { e.preventDefault(); rotate(-1); }}><IconRotate /></button>}
    </div>
  );
  const sourceLabel = kind === 'markdown' ? t('Markdown source tools') : kind === 'html' ? t('HTML source tools') : t('TeX tools');
  const tools = !closed && (
    <>
      {showSource && <SourceTools tab={tab} label={sourceLabel} />}
      {showRendered && !md && <PdfTools tab={tab} />}
      {showRendered && md && <div class="tool-group" role="group" aria-label={t('Preview tools')} data-group="preview"><PdfToolsInner tab={tab} /></div>}
    </>
  );
  const hasPager = !md && showRendered;
  const pageMenu = (e) => {
    e.preventDefault();
    const page = pageInfo.page || 1;
    openContextMenu(e, [
      { label: t('Copy current page number'), onClick: () => copyText(String(page)) },
      { label: t('Copy page as image'), disabled: !pageInfo.num, onClick: async () => {
        const v = viewerApis.get(tab.id)?.current;
        try {
          const blob = v && await v.pageImage(page);
          if (!blob) throw new Error(t('The page is not available'));
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast(t('Page {n} copied as an image', { n: page }));
        } catch (err) { errorToast(err); }
      } },
    ], { label: t('Page') });
  };
  const pager = hasPager && (
    <div class="pager">
      <button class="tb-btn small" disabled={!pageInfo.num || pageInfo.page <= 1} onClick={() => goPage(pageInfo.page - 1)} title={t('Previous page')} aria-label={t('Previous page')}><IconChevronLeft size={16} /></button>
      <input class="page-input" aria-label={t('Page')} value={pageInfo.num ? pageInfo.page : '–'} size={3}
        {...hint(clickTip(t('type a page number and press Enter'), t('copy the page number or the page as an image')))}
        onContextMenu={pageMenu}
        onKeyDown={(e) => { if (e.key === 'Enter') { const n = parseInt(e.currentTarget.value, 10); if (n >= 1 && n <= pageInfo.num) goPage(n); } }} />
      <span class="page-total">/ {pageInfo.num || '–'}</span>
      <button class="tb-btn small" disabled={!pageInfo.num || pageInfo.page >= pageInfo.num} onClick={() => goPage(pageInfo.page + 1)} title={t('Next page')} aria-label={t('Next page')}><IconChevronRight size={16} /></button>
    </div>
  );
  const findBtn = onFind && <button class="tb-btn" data-action="find" title={t('Find (Ctrl/Cmd+F)')} aria-label={t('Find')} onClick={onFind}><IconSearch /></button>;
  const openSourceFirst = (e) => { e.preventDefault(); updateTab(tab.id, { changesOpen: true, reviewFirst: 'source', view: tab.view === 'tex' ? 'pdf' : tab.view }); };
  const changesBtn = (isPaper || kind === 'markdown') && (
    <button class={`tb-btn changes-btn ${tab.changesOpen ? 'active' : ''}`} {...hint(`${t('Before/after comparison: latest round of edits and their review status')}\n${clickTip(tab.changesOpen ? t('close the comparison') : t('open the comparison'), t('open it with the source diff first'))}`)} aria-label={tab.changesOpen ? t('Close the before/after comparison') : t('Open the before/after comparison')}
      onContextMenu={openSourceFirst}
      onClick={() => updateTab(tab.id, { changesOpen: !tab.changesOpen, view: isPaper && !tab.changesOpen && tab.view === 'tex' ? 'pdf' : tab.view })}>
      <IconChanges />{pending > 0 && <span class="badge" aria-label={t('{n} changes to review', { n: pending })}>{pending}</span>}
    </button>
  );
  const buildState = isPaper && (
    <>
      {status && status.pending && !status.autoBuild && status.state !== 'building' && <span class="build-pending">{t('Build pending')}</span>}
      {status && status.state === 'building' && <span class="build-pending building"><span class="spinner" />{t('Building…')}</span>}
    </>
  );
  const renderedName = md ? t('preview') : 'PDF';
  const views = kind === 'paper' ? [['tex', 'TeX', t('Show only the TeX source')], ['pdf', 'PDF', t('Show only the PDF')], ['split', t('Split')]]
    : kind === 'markdown' ? [['source', t('Source'), t('Show only the Markdown source')], ['preview', t('Preview'), t('Show only the preview')], ['split', t('Split')]]
      : kind === 'html' ? [['source', t('Source'), t('Show only the HTML source')], ['preview', t('Preview'), t('Show only the rendered page')], ['split', t('Split')]] : null;
  if (live && views) views.pop(); // no Split
  const runButton = run && (
    <button class={mobile ? 'tb-btn run-page' : 'btn small run-page'} data-action={run.on ? 'stop-page' : 'run-page'} aria-label={run.on ? t('Stop') : t('Run')}
      {...hint(run.on ? t('Stop the page’s scripts and go back to the static preview') : t('Run the page’s scripts, shut in and without network access'))} onClick={run.toggle}>
      {run.on ? <IconStop size={mobile ? 18 : 14} /> : <IconPlay size={mobile ? 18 : 14} />}{!mobile && <> {run.on ? t('Stop') : t('Run')}</>}</button>
  );
  const splitTip = `${view === 'split'
    ? (swapped ? t('Move source to the left') : t('Move source to the right'))
    : t('Show the source and the {r} side by side', { r: renderedName })} (${keyLabel(keyBinding('viewSplit'))})`;
  // The view buttons' tooltips name their shortcut.
  if (views) for (const v of views) if (v[2]) v[2] = `${v[2]} (${keyLabel(keyBinding(v[0] === 'tex' || v[0] === 'source' ? 'viewSource' : 'viewPreview'))})`;

  const resetPageZoom = md && showRendered && !closed && <MenuItem role="menuitem" data-action="reset-page-zoom" disabled={pageZoom === 1} onClick={() => { setMenu(false); setPageZoom(tab, 1); }}>{t('Reset page zoom')}</MenuItem>;

  if (mobile) {
    const rect = (tab.tool || 'normal') === 'rect';
    const filePath = isPaper ? (tab.texFile || tab.root) : tab.path;
    const bar = (
      <div class={`toolbar m-toolbar ${wideHeader ? '' : 'narrow'}`} ref={ref}>
        {hasPager && pager}
        {runButton}
        {!closed && <button class={`tb-btn m-rect ${rect ? 'active' : ''}`} data-tool="rect" aria-pressed={rect} title={t('Rectangle Note: draw a box to ask about it')} aria-label={t('Rectangle Note')}
          onClick={() => selectTool(tab.id, rect ? 'normal' : 'rect')}><IconRect /></button>}
        {wideHeader && zoom}
        {wideHeader && onFind && <button class="tb-btn m-find" data-action="find" title={t('Find in document')} aria-label={t('Find in document')} onClick={onFind}><IconSearch /></button>}
        <div class="menu-wrap">
          <button class="tb-btn menu-toggle" title={t('More options')} aria-label={t('More options')} aria-expanded={menu} onClick={() => setMenu(!menu)}><IconMore /></button>
          <Menu open={menu} onClose={() => setMenu(false)}>
            {/* Phones: rotating is in this menu, which keeps the toolbar within the screen width. */}
            {!wideHeader && <>
              {onFind && <MenuItem role="menuitem" data-action="find" onClick={() => { setMenu(false); onFind(); }}><IconSearch size={14} /> {t('Find in document')}</MenuItem>}
              {zoom && <div class="menu-row zoom-row m-zoom-row"><span>{t(textSize ? 'Text size' : 'Zoom')}</span>{zoom}</div>}
            </>}
            {resetPageZoom}
            {((!wideHeader && !closed) || resetPageZoom) && <div class="menu-sep" />}
            {rotatable && <><MenuItem role="menuitem" data-action="rotate" onClick={() => { setMenu(false); rotate(1); }}><IconRotate size={14} /> {t('Rotate clockwise')}</MenuItem><div class="menu-sep" /></>}
            {editable && <><UndoRedo tab={tab} menu onDone={() => setMenu(false)} /><div class="menu-sep" /></>}
            {outlineItem}
            {trimItems}
            {(outlineItem || trimItems) && <div class="menu-sep" />}
            {/* A phone's toolbar has no Build button: its commands and switch are here. */}
            {isPaper && <>
              <div class="menu-label">{t('Build')}</div>
              <MenuItem role="menuitem" data-action="build" disabled={!!status && status.state === 'building'} onClick={() => { setMenu(false); buildPaper(tab.root); }}><IconPlay size={14} /> {t('Build now')}</MenuItem>
              <MenuItem role="menuitem" data-action="build-diagnostics" onClick={() => { setMenu(false); openBuildPanel(tab.root); }}><IconWarning size={14} /> {t('Build Diagnostics')}</MenuItem>
              <SwitchRow {...modeSwitch(tab.root, 'autoBuild', () => setMenu(false))} />
              <SwitchRow {...modeSwitch(tab.root, 'reviewMode', () => setMenu(false))} />
              <div class="menu-sep" />
            </>}
            <FileMenu tab={tab} kind={kind} status={status} close={() => setMenu(false)} />
          </Menu>
        </div>
      </div>
    );
    return slot ? createPortal(bar, slot) : null;
  }
  return (
    <div class={`toolbar level-${level}`} ref={ref} data-level={level}>
      {railLeft && rail}
      {views && (
        <div class="seg" role="tablist" aria-label={t('View')}>
          {views.map(([v, label, tip]) => {
            const isSplit = v === 'split';
            const tt = isSplit ? splitTip : tip;
            return (
              <button key={v} role="tab" aria-selected={view === v} class={`${view === v ? 'on' : ''} ${isSplit ? 'split-tab' : ''}`} title={tt} aria-label={isSplit ? tt : undefined} data-view={v}
                onClick={() => {
                  if (isSplit && view === 'split') updateTab(tab.id, { splitSwap: !tab.splitSwap });
                  else updateTab(tab.id, { view: v });
                }}>
                {label}{isSplit && view === 'split' && <SplitArrows sourceLeft={!swapped} />}
              </button>
            );
          })}
        </div>
      )}
      {editable && level < 5 && <UndoRedo tab={tab} />}
      {level < 2 && tools}
      {level < 5 && pager}
      {level < 1 && findBtn}
      {level < 3 && zoom}
      <span class="spacer" />
      {runButton}
      {level < 4 && changesBtn}
      {level < 4 && buildState}
      {isPaper && <BuildButton tab={tab} status={status} />}
      <div class="menu-wrap">
        <button class="tb-btn menu-toggle" title={t('More options')} aria-label={t('More options')} aria-expanded={menu} onClick={() => setMenu(!menu)}><IconMore /></button>
        <Menu open={menu} onClose={() => setMenu(false)}>
          {editable && level >= 5 && <><UndoRedo tab={tab} menu onDone={() => setMenu(false)} /><div class="menu-sep" /></>}
          {level >= 5 && pager && <div class="menu-row overflow-row pager-overflow">{pager}</div>}
          {level >= 2 && tools && <div class="menu-row overflow-row tools-overflow">{tools}</div>}
          {level >= 1 && onFind && <MenuItem role="menuitem" data-action="find" onClick={() => { setMenu(false); onFind(); }}><IconSearch size={14} /> {t('Find')} <span class="muted small">{isMac ? '⌘F' : 'Ctrl+F'}</span></MenuItem>}
          {level >= 3 && zoom && <div class="menu-row overflow-row zoom-overflow">{zoom}{level >= 4 && changesBtn}</div>}
          {level >= 4 && isPaper && status && (status.pending || status.state === 'building') && <div class="menu-row">{buildState}</div>}
          {level >= 1 && !closed && <div class="menu-sep" />}
          {showSource && (
            <>
              <div class="menu-label">{kind === 'markdown' ? t('Markdown source') : kind === 'html' ? t('HTML source') : t('TeX source')}</div>
              <MenuSwitch checked={pref('showLineNumbers') !== false} data-action="show-line-numbers" onChange={(on) => updateTab(tab.id, { showLineNumbers: on })}>{t('Show line numbers')}</MenuSwitch>
              <MenuSwitch checked={pref('showStatusBar') !== false} data-action="show-status-bar" onChange={(on) => updateTab(tab.id, { showStatusBar: on })}>{t('Show editor status bar')}</MenuSwitch>
              <MenuSwitch checked={pref('wordWrap') !== false} data-action="word-wrap" onChange={(on) => updateTab(tab.id, { wordWrap: on })}>{t('Word wrap')}</MenuSwitch>
            </>
          )}
          {split && kind !== 'pdf' && <MenuSwitch checked={!!pref('syncScroll')} data-action="sync-scroll" onChange={(on) => updateTab(tab.id, { syncScroll: on })}>{t('Sync scrolling')}</MenuSwitch>}
          {(showSource || split) && <div class="menu-sep" />}
          {showRendered && !md && (
            <>
              <div class="menu-label">{kind === 'djvu' ? 'DjVu' : 'PDF'}</div>
              <div class="menu-row zoom-row">
                <span>{t('Zoom')}</span>
                <button class={`btn small ${tab.zoom === 'fit-width' ? 'on' : ''}`} onClick={() => updateTab(tab.id, { zoom: 'fit-width' })}>{t('Fit width')}</button>
                <button class={`btn small ${tab.zoom === 'fit-page' ? 'on' : ''}`} onClick={() => updateTab(tab.id, { zoom: 'fit-page' })}>{t('Fit page')}</button>
              </div>
              {outlineItem}
              {trimItems}
              <div class="menu-sep" />
            </>
          )}
          {resetPageZoom && <>{resetPageZoom}<MenuItem role="menuitem" data-action="reset-text-size" disabled={(tab.mdZoom || 1) === readerDefaults().mdZoom} onClick={() => { setMenu(false); updateTab(tab.id, { mdZoom: readerDefaults().mdZoom }); }}>{t('Reset text size')}</MenuItem><div class="menu-sep" /></>}
          {/* Repository settings… opens Settings → LaTeX in repository mode (update24). */}
          {inRepo && (
            <>
              <MenuItem role="menuitem" data-action="repo-settings" onClick={() => { setMenu(false); setState({ activity: 'settings', settingsPage: 'latex', settingsAnchor: null, settingsRepoMode: { page: 'latex', repo: getState().repo.path } }); }}>{t('Repository settings…')}</MenuItem>
              {isPaper && <MenuItem role="menuitem" data-action="discard-review-rounds" disabled={!!roundInfo && !roundInfo.rounds} onClick={() => { setMenu(false); discardReviewRounds(); }}>{t('Discard review rounds…')}</MenuItem>}
              <div class="menu-sep" />
            </>
          )}
          <FileMenu tab={tab} kind={kind} status={status} close={() => setMenu(false)} />
        </Menu>
      </div>
      {!railLeft && rail}
    </div>
  );
}

/**
 * A tool button with its pushpin in the upper-left corner: shown on hover
 * (outlined) and kept while the tool is pinned (filled), also while another
 * tool is in temporary use. Clicking it pins that tool; again unpins it.
 * Right-clicking (or Control-clicking on macOS) the tool button itself selects
 * and pins the tool at once; it never unpins, and the browser menu is suppressed.
 */
function ToolButton({ tab, id, label, title, onSelect, children }) {
  const tool = tab.tool || 'normal';
  const pinned = (tab.pinnedTool || null) === id;
  return (
    <span class={`tool-wrap ${pinned ? 'is-pinned' : ''}`}>
      <button class={`tb-btn ${tool === id ? 'on' : ''}`} aria-pressed={tool === id} data-pinned={pinned ? 'true' : undefined} {...hint(`${title}\n${t('Acts on the document area only; the chat has its own tools.')}\n${t('Right-click: select and pin this tool')}`)} aria-label={label} data-tool={id}
        onClick={(e) => { if (isMac && e.ctrlKey) { e.preventDefault(); pinTool(tab.id, id); return; } onSelect(e); }}
        onContextMenu={(e) => { e.preventDefault(); pinTool(tab.id, id); }}>{children}</button>
      <button class={`tool-pin ${pinned ? 'on' : ''}`} data-action="pin-tool" data-pin-tool={id} aria-pressed={pinned}
        title={pinned ? t('Unpin {t}', { t: label }) : t('Pin {t}', { t: label })} aria-label={pinned ? t('Unpin {t}', { t: label }) : t('Pin {t}', { t: label })}
        onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); togglePinTool(tab.id, id); }}>
        <IconPin size={10} filled={pinned} />
      </button>
    </span>
  );
}

function PdfToolsInner({ tab }) {
  const pointerTip = useStore((s) => pointerTooltip(s));
  return (
    <>
      <ToolButton tab={tab} id="normal" label={t('Pointer')} title={pointerTip} onSelect={() => { selectTool(tab.id, 'normal'); noteToolClicked('preview'); }}><IconPointer /></ToolButton>
      <ToolButton tab={tab} id="text" label={t('Text Note')} title={t('Text Note: drag to quote, click to mark an insertion point')} onSelect={() => { selectTool(tab.id, 'text'); openNoteAgent(); }}><IconTextCursor /></ToolButton>
      <ToolButton tab={tab} id="rect" label={t('Rectangle Note')} title={t('Rectangle Note: drag a box around a formula or figure; click to mark an insertion point')} onSelect={() => { selectTool(tab.id, 'rect'); openNoteAgent(); }}><IconRect /></ToolButton>
    </>
  );
}
