// Tabs and the document area: paper tabs (TeX / PDF / Split), Markdown tabs
// (Source / Preview / Split), standalone PDF reader tabs and plain file tabs.
// Two tabs can be shown side by side by dragging a tab onto the left or right
// half of the document area.
import { useStripGestures, revealSelected, useAnimatedTabs, animProps } from '../tabstrip.js';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { docVersion } from '../doccache.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import {
  activateTab, closeTab, moveTab, updateTab, toolActionDone, getDraft, activeDraftId, noteOnDoc, errorToast, toast, openNoteAgent, validSplit, splitTab, focusSplitPane, setSplitRatio, copyText, scheduleWorkspaceSave, stepDocumentTab, openIndependentPreview,
  savePdfMargins, tabFiles, deletePaperPdf, closePageOutline, trimDefaultOf,
} from '../actions.js';
import { DeletedBar } from './DeletedBar.jsx';
import { openContextMenu } from './ContextMenu.jsx';
import { flushPendingSaves, prefetchFile } from './TextFilePane.jsx';
import { clickTip, keyLabel, keyBinding } from '../prefs.js';
import { trimmed, marginsWithDefault } from '../pdf/trim.js';
import { toggleDocFullscreen, toggleFocus, setDocHidden } from '../layoutmodes.js';
import { IconReturn } from './icons.jsx';
import { ReturnButton } from './ReturnButton.jsx';
import { useReturn, getReturn, setReturn, useSwapper } from '../returnpos.js';
import { sourcePlace, toSourcePlace } from '../sourceplace.js';
import { SourceReturn } from './SourceReturn.jsx';
import { BackToTop } from './BackToTop.jsx';
import { useDocRail } from './DocRail.jsx';
import { docButtonInBar } from '../rails.js';
import { backToTopOffered, explicitNavigation } from '../readpos.js';
import { returnToChat } from '../filerefs.js';
import { PdfViewer } from '../pdf/PdfViewer.jsx';
import { PdfNavigation } from './PdfNavigation.jsx';
import './document-tools.css';
import { TextFilePane } from './TextFilePane.jsx';
import { FindBar } from './FindBar.jsx';
import { ChangesDock, EmptyDock, changeHighlights } from './ChangesView.jsx';
import { CompareTab } from './CompareTab.jsx';
import { MarkBubbles, bubbleSize, useMarkState, usePdfMarks } from './DocMarks.jsx';
import { NoteEditor } from './NoteEditor.jsx';
import { createNote, createSourceNote, locateNote } from '../notes.js';
import { viewerApis, editorApis } from '../panes.js';
import { Toolbar, SplitBody, Splitter, UndoRedo } from './DocToolbar.jsx';
import { MarkdownTab } from './MarkdownTab.jsx';
import { BuildPanel } from './BuildPanel.jsx';
import { MediaView } from './FileViews.jsx';
import { mediaKind } from '../../shared/filekind.js';
import { openBuildPanel } from '../buildpanel.js';
import { IconClose, IconPdf, IconPanelHide, IconTarget, IconMaximize, IconMinimize } from './icons.jsx';

export { viewerApis, editorApis };
export { syncMarkdown } from './MarkdownTab.jsx';
export { syncHtml } from './HtmlTab.jsx';
import { HtmlTab } from './HtmlTab.jsx';
import { isExplainPage } from '../../shared/explain.js';
import { DjvuTab } from '../djvu/DjvuTab.jsx';
import { hint } from '../hint.js';
import { sourceNotesOf } from './NoteMarks.jsx';

const TAB_MIME = 'application/x-webaitex-tab';

/** Show a file in the Files tree: expand its folders, select it and scroll to it. */
export function revealInTree(rel) {
  const parts = rel.split('/');
  const dirs = {};
  for (let i = 1; i < parts.length; i += 1) dirs[parts.slice(0, i).join('/')] = true;
  setState((s) => ({ activity: 'files', expandedDirs: { ...s.expandedDirs, ...dirs }, selectedFile: rel, selectedDir: parts.length > 1 ? parts.slice(0, -1).join('/') : '.', revealFile: { path: rel, at: Date.now() } }));
  scheduleWorkspaceSave();
}

function tabMenu(e, tab) {
  e.preventDefault();
  const s = getState();
  const split = validSplit(s);
  const side = split && (split.left === tab.id ? 'left' : split.right === tab.id ? 'right' : null);
  const rel = tab.type === 'paper' ? tab.root : tab.path;
  // Moving uses the drag-to-split behaviour: shown in one pane → the other; otherwise opposite the focused pane.
  const target = side ? (side === 'left' ? 'right' : 'left') : split ? (split.focus === 'left' ? 'right' : 'left') : 'right';
  const keep = new Set([tab.id]);
  if (split && side) keep.add(split[side === 'left' ? 'right' : 'left']); // the other pane keeps its tab
  const others = (s.tabs || []).filter((x) => !keep.has(x.id));
  openContextMenu(e, [
    { label: t('Move to other pane'), disabled: (s.tabs || []).length < 2, onClick: () => splitTab(tab.id, target) },
    !isExplainPage(rel) && { label: t('Reveal in file tree'), onClick: () => revealInTree(rel) }, // (.webaitex-local/ is not in the tree)
    { label: t('Copy relative path'), onClick: () => copyText(rel) },
    { sep: true },
    { label: t('Close other tabs'), disabled: !others.length, onClick: async () => { await flushPendingSaves(); for (const x of others) closeTab(x.id); activateTab(tab.id); } },
  ], { label: tab.title });
}
// A click or drag in a reader with a temporary Pointer (another tool pinned)
// is its one action: the pinned tool resumes.
if (typeof window !== 'undefined') {
  window.addEventListener('pointerup', (e) => {
    if (e.button !== 0) return;
    const el = e.target && e.target.closest ? e.target : null;
    const pane = el && el.closest('[data-tab-pane]');
    if (!pane || el.closest('.toolbar, .note-popup, .note-card, .source-note-editor, .changes-dock')) return;
    afterPointerAction(pane.dataset.tabPane);
  }, true);
  window.addEventListener('webaitex:preview-action', (e) => afterPointerAction(e.detail));
}
function afterPointerAction(id) {
  const tab = getState().tabs.find((x) => x.id === id);
  if (tab && tab.pinnedTool && (tab.tool || 'normal') === 'normal' && tab.pinnedTool !== 'normal') setTimeout(() => toolActionDone(id), 0);
}
let draggingTab = null; // id of the tab being dragged (dataTransfer is unreadable during dragover)

// ---------------------------------------------------------------------------

export function TabBar() {
  const tabs = useStore((s) => s.tabs || []);
  const activeId = useStore((s) => s.activeTabId);
  const split = useStore((s) => validSplit(s));
  const deleted = useStore((s) => s.deletedFiles) || {};
  const strip = useRef(null);
  // Swipes and wheel steps over the strip pan it or select the adjacent tab.
  useStripGestures(strip, stepDocumentTab);
  useEffect(() => { requestAnimationFrame(() => revealSelected(strip.current)); }, [activeId]);
  const { list } = useAnimatedTabs(tabs, (x) => x.id, strip);
  // The layout buttons sit beside the scrolling strip, never over it: the
  // strip takes the remaining width, so no tab can pass under them.
  return (
    <div class="tabrow">
      <div class="tabbar" role="tablist" ref={strip}>
        {list.map((entry) => {
          const tab = entry.item;
          const a = animProps(entry, `tab ${tab.id === activeId && !entry.closing ? 'active' : ''}`);
          if (entry.closing) return <div key={`x${entry.key}`} {...a} role="presentation"><span class="tab-title">{tab.title}</span></div>;
          const side = split && (split.left === tab.id ? 'left' : split.right === tab.id ? 'right' : null);
          return (
            <div key={tab.id} {...a} role="tab" aria-selected={tab.id === activeId} data-tab-id={tab.id} class={`${a.class} ${side ? `in-pane pane-${side}` : ''}`} draggable
              onDragStart={(e) => { draggingTab = tab.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(TAB_MIME, tab.id); e.dataTransfer.setData('text/plain', tab.title); document.body.classList.add('tab-dragging'); }}
              onDragEnd={() => { draggingTab = null; document.body.classList.remove('tab-dragging'); window.dispatchEvent(new CustomEvent('webaitex:tabdragend')); }}
              onDragOver={(e) => { if (draggingTab) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
              onDrop={(e) => { e.preventDefault(); if (draggingTab && draggingTab !== tab.id) moveTab(draggingTab, tab.id); draggingTab = null; }}
              onClick={() => activateTab(tab.id)} onAuxClick={(e) => { if (e.button === 1) closeTab(tab.id); }} onContextMenu={(e) => tabMenu(e, tab)}
              {...hint(`${tab.root || tab.path}\n${clickTip(t('show this tab'), t('move, reveal, copy the path or close other tabs'), t('close this tab'))}`)}>
              {side && <span class="tab-side" aria-label={side === 'left' ? t('Left pane') : t('Right pane')}>{side === 'left' ? '◧' : '◨'}</span>}
              <span class={`tab-title${tabFiles(tab).some((p) => deleted[p]) ? ' deleted' : ''}`}>{tab.title}</span>
              <button class="tab-close" title={t('Close {name}', { name: tab.title })} aria-label={t('Close {name}', { name: tab.title })} onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}><IconClose size={14} /></button>
            </div>
          );
        })}
      </div>
      <WorkspaceLights />
    </div>
  );
}

// ---------------------------------------------------------------------------

const EMPTY_IDS = [];

/** For an agent that builds the paper itself (copied from a damaged PDF's message). */
export const NO_BUILD_PROMPT = 'WebAiTeX builds this paper by itself after your changes. Don\'t build it yourself from now on, even if the project\'s instructions allow it.';

/** pdf.js's error for a PDF that isn't there (HTTP 404): not a damaged file. */
const missingPdf = (e) => !!(e && (e.missing || e.name === 'MissingPDFException' || e.status === 404));

/**
 * A compiled paper's PDF that PDF.js can't open (any load error but a missing
 * file): another writer may just be finishing it, so the viewer waits for the
 * next change of the file (at most a few seconds) and tries once more. If that fails too, the pane says
 * the PDF is damaged and offers Delete PDF (the PDF and its SyncTeX go, then
 * WebAiTeX builds again) and a prompt to copy for an agent that builds the
 * paper itself. A later load that works clears it. Only for papers: a
 * standalone PDF shows the error alone.
 */
function useDamagedPdf(tab, url, status) {
  const pdfRel = status && status.pdfRel;
  const [stage, setStage] = useState(null); // null | 'waiting' | 'damaged'
  const [retry, setRetry] = useState(0);
  const failedUrl = useRef(null);
  const stageRef = useRef(null);
  const fsChange = useStore((s) => (pdfRel ? s.fsChange : null));
  const viewUrl = url && retry ? `${url}&retry=${retry}` : url;
  useEffect(() => {
    if (stage !== 'waiting' || !fsChange || !pdfRel) return;
    if ((fsChange.paths || []).includes(pdfRel)) setRetry((n) => n + 1);
  }, [fsChange]);
  // No change at all (the file was left damaged): try again anyway after a while.
  useEffect(() => {
    if (stage !== 'waiting') return undefined;
    const h = setTimeout(() => setRetry((n) => n + 1), 3000);
    return () => clearTimeout(h);
  }, [stage, retry]);
  if (!status) return { viewUrl: url, onLoadResult: null, renderError: null };
  // Load results arrive after renders: the stage is read from a ref, not a closure.
  stageRef.current = stage;
  const onLoadResult = (loaded, err) => {
    const now = stageRef.current;
    const set = (v) => { stageRef.current = v; setStage(v); };
    if (!err) { failedUrl.current = null; if (now) set(null); return; }
    if (missingPdf(err)) return;
    if (now === null) { failedUrl.current = loaded; set('waiting'); return; }
    if (now === 'waiting' && loaded !== failedUrl.current) set('damaged');
  };
  const renderError = (message) => {
    if (stage === 'waiting') return <span hidden data-pdf-waiting />; // the last PDF that opened stays shown meanwhile
    if (stage !== 'damaged') return <div class="pdf-error">{message}</div>;
    return (
      <div class="pdf-error pdf-damaged" role="alert" data-pdf-damaged>
        <span>{t('The PDF is damaged, maybe because two builds wrote it at the same time.')}</span>
        <button class="btn small" disabled={status.state === 'building'} onClick={() => deletePaperPdf(tab.root)}>{t('Delete PDF')}</button>
        <button class="btn small" onClick={() => copyText(t(NO_BUILD_PROMPT))}>{t('Copy a prompt for the agent')}</button>
      </div>
    );
  };
  return { viewUrl, onLoadResult, renderError };
}

function PdfPane({ tab, url, version, pdfPath, extraHighlights = [], round, status, emptyMessage, findHighlights, onUserScroll, bar = null }) {
  const draft = useStore((s) => getDraft(s));
  const activeNoteId = useStore((s) => s.activeNoteId);
  const popupNoteId = useStore((s) => s.popupNoteId);
  // Notes selected with Cmd/Ctrl-click also show their markers (for a group drag).
  const picked = useStore((s) => (s.elementSelection && s.elementSelection.draftId === activeDraftId(s) ? s.elementSelection.ids : EMPTY_IDS));
  const notes = useMemo(() => ((draft && draft.notes) || []).map((n, i) => ({ ...n, num: i + 1 })), [draft && draft.notes]);
  const apiRef = useRef(null);
  const damaged = useDamagedPdf(tab, url, tab.type === 'paper' ? status : null);
  const spots = usePdfMarks(tab, damaged.viewUrl); // the places a reply talks about (update46)
  const markState = useMarkState();
  const [pageInfo, setPageInfo] = useState({ page: tab.page || 1, num: 0 });
  useEffect(() => { viewerApis.set(tab.id, apiRef); return () => { if (viewerApis.get(tab.id) === apiRef) viewerApis.delete(tab.id); }; }, [tab.id]);

  // A viewer that mounts for the request (TeX → Split) counts from its mount.
  const mountedAt = useRef(Date.now());
  const fresh = (at, ms) => Date.now() - Math.max(at, mountedAt.current) < ms;
  const flash = tab.flashNote && fresh(tab.flashNote.at, 2500) ? notes.find((n) => n.id === tab.flashNote.id) : null;
  const sync = tab.syncHighlight && fresh(tab.syncHighlight.at, 5000) ? tab.syncHighlight.boxes : [];
  const highlights = [
    ...(tab.changesOpen ? changeHighlights(round, version, tab.focusItem) : []),
    ...sync.map((b) => ({ ...b, kind: 'sync', at: tab.syncHighlight.at })),
    ...(findHighlights || []),
    ...extraHighlights,
  ];
  if (flash && flash.id === activeNoteId && flash.pdfVersion === version) {
    const rs = flash.kind === 'text' ? flash.rects : flash.kind === 'rect' ? flash.parts || [{ ...flash.rect, page: flash.page }] : [{ page: flash.page, x: flash.point.x - 3, y: flash.point.y - 9, w: 6, h: 18 }];
    for (const r of rs || []) highlights.push({ page: r.page || flash.page, x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h + 4, kind: 'flash' });
  }

  const [, force] = useState(0);
  useEffect(() => {
    if (!tab.syncHighlight && !tab.flashNote) return undefined;
    const h = setTimeout(() => force((x) => x + 1), 5100);
    return () => clearTimeout(h);
  }, [tab.syncHighlight && tab.syncHighlight.at, tab.flashNote && tab.flashNote.at]);

  // The navigation panel, opened from the document's ⋯ menu (Outline and pages); not saved.
  const navShown = useStore((s) => s[`pageOutline:${tab.id}`] || null);
  // Trimmed reading: always, unless No trim was chosen for this PDF; margins belong to the PDF (every device).
  // With nothing saved for it, the repository's default trim (a folder: the global one).
  const savedMargins = useStore((s) => (pdfPath && s.pdfMargins ? s.pdfMargins[pdfPath] || null : null));
  const trimDefault = useStore(trimDefaultOf);
  const margins = useMemo(() => marginsWithDefault(savedMargins, trimDefault), [savedMargins, trimDefault]);
  const trim = trimmed(margins);
  // Until the repository's are loaded, a first opening is not decided (the automatic alignment waits).
  const marginsReady = useStore((s) => !!s.pdfMargins);
  // The return position and its button (per tab, see returnpos.js); a place in the source alone needs the source beside it.
  const saved = useReturn(tab.id);
  const returnButton = saved && (saved.pos.page || (tab.view === 'split' && saved.pos.source)) ? saved.button : null;
  const paneRef = useRef(null);
  const swapRef = useRef(null);
  swapRef.current = () => {
    const r = getReturn(tab.id);
    const api = apiRef.current;
    if (!r || !api || !api.numPages() || !paneRef.current || !paneRef.current.offsetParent) return false;
    const cur = api.capturePosition();
    const src = tab.view === 'split' ? sourcePlace(tab.id) : null;
    if (r.pos.page) api.restorePosition(r.pos); // (a place left in the source alone has none)
    if (src && r.pos.source) toSourcePlace(tab.id, r.pos.source);
    if (cur) setReturn(tab.id, { ...cur, ...(src ? { source: src } : {}) }, { swapped: true });
    return true;
  };
  useSwapper(tab.id, swapRef);
  // Back to top: offered once when the reader restores a saved position away from the top.
  const [topAt, setTopAt] = useState(() => {
    if (backToTopOffered.has(tab.id) || explicitNavigation(tab)) return null;
    backToTopOffered.add(tab.id);
    return (tab.page || 1) > 1 || (tab.pageFrac || 0) > 0.02 ? Date.now() : null;
  });
  const toTop = () => {
    const sc = paneRef.current && paneRef.current.querySelector('.pdf-scroll');
    if (sc) { sc.scrollTop = 0; sc.scrollLeft = 0; }
    setTopAt(null);
  };

  return (
    <div class="pdf-pane" ref={paneRef}>
      <div class="pdf-reading-area">
      <PdfNavigation url={url} page={pageInfo.page} shown={navShown} onClose={() => closePageOutline(tab.id)} onGo={(page) => updateTab(tab.id, { scrollRequest: { page, y: 0, top: true, at: Date.now() } })} />
      {topAt && !returnButton && <div class="pdf-corner pdf-corner-bottom"><BackToTop key={topAt} scroller={() => paneRef.current?.querySelector('.pdf-scroll')} ready={() => !!paneRef.current?.querySelector('.pdf-page')} onTop={toTop} onDone={() => setTopAt(null)} /></div>}
      {returnButton && <div class="pdf-corner"><ReturnButton tabId={tab.id} button={returnButton} /></div>}
      <PdfViewer
        url={damaged.viewUrl}
        onLoadResult={damaged.onLoadResult}
        renderError={damaged.renderError}
        version={version}
        zoom={tab.zoom || 'fit-width'}
        onZoom={(z) => updateTab(tab.id, { zoom: z })}
        initialPage={tab.page || 1}
        initialFrac={tab.pageFrac || 0}
        rotation={tab.type === 'pdf' ? (tab.rotation || 0) : 0}
        onPosition={(page, frac) => { const live = getState().tabs.find((x) => x.id === tab.id); if (live && (live.page !== page || live.pageFrac !== frac)) updateTab(tab.id, { page, pageFrac: frac }); }}
        onPage={(p, n) => { setPageInfo({ page: p, num: n }); const live = getState().tabs.find((x) => x.id === tab.id); if (live && p !== live.page) updateTab(tab.id, { page: p }); setState({ [`pageInfo:${tab.id}`]: { page: p, num: n } }); }}
        tool={tab.tool || 'normal'}
        notes={notes.filter((n) => noteOnDoc(n, tab) && n.origin !== 'source' && (n.id === activeNoteId || picked.includes(n.id)))}
        notesDraggable
        pickedIds={picked}
        popupNoteId={popupNoteId}
        renderPopup={(n) => <NoteEditor note={n} mode="popup" onDelete={() => { if (n.kind === 'text' && n.pdfVersion === version) apiRef.current?.restoreSelection(n.selection); }} onLocate={(note, o) => locateNote(note, o)} />}
        onCreateNote={(info, existingId) => {
          openNoteAgent();
          return createNote(tab, info, { pdfUrl: url, version, pdfPath }, existingId);
        }}
        onNoteClick={(id) => setState({ popupNoteId: id, activeNoteId: id })}
        onPopupDismiss={() => setState({ popupNoteId: null })}
        onReverse={(pt) => reverseSync(tab, pt)}
        marks={spots.length ? { url: damaged.viewUrl, spots, on: markState.on, size: bubbleSize(), bubbles: (items, room) => <MarkBubbles items={items} state={markState} paper={tab.root} {...room} /> } : null}
        layoutOf={tab.type === 'paper' ? (page) => api.post('/api/paper/page-layout', { repo: getState().repo.path, root: tab.root, page }).then((r) => (r.version === version ? r.layout : null)) : null}
        highlights={highlights}
        scrollRequest={tab.scrollRequest}
        apiRef={apiRef}
        emptyMessage={emptyMessage}
        onUserScroll={onUserScroll}
        onLinkJump={(pos) => setReturn(tab.id, pos)}
        onLinkNewTab={pdfPath ? ({ page, frac }, { background }) => openIndependentPreview(pdfPath, { page, frac, background }) : undefined}
        positionId={tab.id}
        trim={trim}
        margins={margins}
        marginsReady={marginsReady}
        onMargins={pdfPath ? (m) => savePdfMargins(pdfPath, m) : null}
        bar={bar}
      />
      </div>
    </div>
  );
}

function ReviewPanel({ tab, round }) {
  if (!tab.changesOpen) return null;
  if (round) return <ChangesDock tab={tab} round={round} />;
  return <EmptyDock tab={tab} />;
}

/**
 * Cmd/Ctrl+click on the PDF: the split view at once (its code pane shows the
 * TeX file viewed last, else the main file), then the line SyncTeX names.
 * An answer within a few frames (the server's SyncTeX index) comes with the
 * split view in one step; a slower one (the `synctex` command) after it.
 * Nothing found: back to the previous view, with the message.
 */
const SPLIT_WAIT = 50;
export async function reverseSync(tab, pt) {
  if (tab.type !== 'paper') return;
  const before = tab.view || 'pdf';
  const switchable = before === 'pdf';
  let switched = false;
  const timer = switchable ? setTimeout(() => { switched = true; updateTab(tab.id, { view: 'split' }); }, SPLIT_WAIT) : null;
  const back = () => {
    clearTimeout(timer);
    const live = getState().tabs.find((x) => x.id === tab.id);
    if (switched && live && live.view === 'split') updateTab(tab.id, { view: before });
  };
  try {
    const r = await api.post('/api/paper/reverse', { repo: getState().repo.path, root: tab.root, page: pt.page, x: pt.x, y: pt.y });
    if (!r.found) { back(); toast(r.reason || t('No source location here'), 'error'); return; }
    if (r.file.startsWith('/')) { back(); toast(t('The source is outside this repository: {f}', { f: r.file }), 'error'); return; }
    clearTimeout(timer);
    updateTab(tab.id, (live) => ({ texFile: r.file, view: live.view === 'pdf' && (switchable || switched) ? 'split' : live.view, reveal: { file: r.file, line: r.line, at: Date.now() } }));
  } catch (e) { back(); errorToast(e); }
}

export async function forwardSync(tab, file, line, column = 0) {
  try {
    const r = await api.post('/api/paper/forward', { repo: getState().repo.path, root: tab.root, file, line, column });
    if (!r.results.length) { toast(t('No PDF location for this line'), 'error'); return null; }
    const page = r.results[0].page;
    const boxes = [];
    const seen = new Set();
    for (const b of r.results.filter((x) => x.page === page)) {
      const k = `${b.h}:${b.v}`;
      if (seen.has(k)) continue;
      seen.add(k);
      boxes.push({ page, x: b.h, y: b.v - b.H, w: b.W, h: b.H + 2 });
    }
    updateTab(tab.id, {
      view: tab.view === 'tex' ? 'split' : tab.view,
      syncHighlight: { boxes, at: Date.now() },
      scrollRequest: { page, y: boxes[0].y, x: boxes[0].x, at: Date.now(), smooth: false },
    });
    return { page, boxes };
  } catch (e) { errorToast(e); return null; }
}

function TexPane({ tab, sources, searchMarks, onUserScroll, bar = null }) {
  const file = tab.texFile || tab.root;
  const notes = useStore((s) => getDraft(s).notes);
  const popupId = useStore((s) => s.popupNoteId);
  const activeId = useStore((s) => s.activeNoteId);
  const current = notes?.find((n) => n.id === activeId && n.origin === 'source' && n.source.file === file);
  const noteMode = tab.sourceTool === 'note';
  const apiRef = useRef(null);
  useEffect(() => { editorApis.set(tab.id, apiRef); return () => { if (editorApis.get(tab.id) === apiRef) editorApis.delete(tab.id); }; }, [tab.id]);
  // The switcher appears only when the paper has two or more available TeX sources.
  const choices = [...new Set([file, ...(sources || []).map((s) => s.file).filter((f) => /\.tex$/i.test(f))])].filter((f) => !f.startsWith('/'));
  const header = choices.length >= 2 ? (
    <div class="tex-head">
      <select class="file-select" value={file} title={t('TeX source file of this paper')} aria-label={t('TeX source file')} onChange={(e) => updateTab(tab.id, { texFile: e.currentTarget.value })}>
        {choices.map((f) => <option key={f} value={f}>{f}</option>)}
      </select>
    </div>
  ) : null;
  const repoPath = useStore((s) => s.repo && s.repo.path);
  const assist = useMemo(() => ({ kind: 'tex', repo: repoPath, root: tab.root, file }), [repoPath, tab.root, file]);
  return (
    <div class="tex-pane" data-tab={tab.id}>
      <TextFilePane key={file} path={file} sourceTools={tab} sourceAnchor={current?.source} sourceNotes={sourceNotesOf(notes, file, activeId)} assist={assist}
        onSourceNote={noteMode ? (info, writable) => createSourceNote(tab, file, info, writable) : null}
        onGestureNote={!noteMode ? (info, writable) => createSourceNote(tab, file, info, writable) : null}
        onFontSize={(texFontSize) => updateTab(tab.id, { texFontSize })} apiRef={apiRef} reveal={tab.reveal && tab.reveal.file === file ? tab.reveal : null} header={header} searchMarks={searchMarks} onUserScroll={onUserScroll} />
      {current && popupId === current.id && <div class="source-note-editor">
        <NoteEditor note={{ ...current, num: notes.indexOf(current) + 1 }} mode="popup"
          onLocate={(n, opts) => locateNote(n, opts)} />
      </div>}
      {tab.view === 'tex' && <SourceReturn tab={tab} />}
      {bar}
    </div>
  );
}

function PaperTab({ tab }) {
  const repo = useStore((s) => s.repo);
  const status = useStore((s) => (s.paperStatus || {})[tab.root]);
  const round = useStore((s) => (s.reviews || {})[tab.root]);
  const pageInfo = useStore((s) => s[`pageInfo:${tab.id}`]) || { page: tab.page || 1, num: 0 };
  const fsChange = useStore((s) => s.fsChange);
  const [sources, setSources] = useState([]);
  const [find, setFind] = useState(null);
  const [findHl, setFindHl] = useState([]);
  const [texMarks, setTexMarks] = useState(null);
  const file = tab.texFile || tab.root;
  const syncOn = !!tab.syncScroll && tab.view === 'split' && !!(status && status.synctex);
  const follow = useScrollSync(syncOn, {
    // TeX → PDF: the line at the centre of the editor, through SyncTeX forward search.
    source: async () => {
      const ed = editorApis.get(tab.id)?.current?.editor?.();
      const viewer = viewerApis.get(tab.id)?.current;
      const c = ed && ed.centerLine();
      if (!c || !viewer) return null;
      const r = await api.post('/api/paper/forward', { repo: repo.path, root: tab.root, file, line: c.line, column: 0 });
      const b = r.results && r.results[0];
      return b ? () => viewer.scrollToPoint(b.page, b.v - b.H / 2) : null;
    },
    // PDF → TeX: the text nearest the centre of the PDF, through SyncTeX reverse search.
    rendered: async () => {
      const viewer = viewerApis.get(tab.id)?.current;
      const pt = viewer && await viewer.centerPoint();
      if (!pt) return null;
      const r = await api.post('/api/paper/reverse', { repo: repo.path, root: tab.root, page: pt.page, x: pt.x, y: pt.y });
      if (!r.found || r.file !== file) return null; // no mapping in the open file: stay put
      return () => editorApis.get(tab.id)?.current?.editor?.()?.scrollToLine(r.line);
    },
  });

  // The paper's source files change only with a build: cached per build.
  useEffect(() => {
    const k = `${repo.path}\n${tab.root}`;
    const build = status ? status.buildCount : null;
    const hit = sourcesCache.get(k);
    if (hit && hit.build === build) { setSources(hit.files); return; }
    api.post('/api/paper/sources', { repo: repo.path, root: tab.root }).then((r) => { sourcesCache.set(k, { build, files: r.files }); setSources(r.files); }).catch(() => {});
  }, [tab.root, status && status.buildCount]);

  useEffect(() => {
    const h = (e) => { if (e.detail === tab.id) setFind({ at: Date.now() }); };
    window.addEventListener('webaitex:find', h);
    return () => window.removeEventListener('webaitex:find', h);
  }, [tab.id]);

  const url = status && status.pdf ? api.url('/api/paper/pdf', { repo: repo.path, root: tab.root, v: status.version }) : null;
  const version = status ? status.version : null;
  let emptyMessage = t('Building the PDF…');
  if (status && status.state !== 'building' && !status.pdf) emptyMessage = status.ok === false ? t('The build failed. Open Build Diagnostics for the log.') : t('No PDF yet. Press Build to compile.');

  const onTexMatch = async (m, all, { quiet = false } = {}) => {
    if (!m) { setTexMarks(null); return; }
    const sameFile = all.filter((x) => x.file === m.file);
    setTexMarks({ file: m.file, matches: sameFile, current: m });
    if (quiet) return;
    if (!m.file.startsWith('/') && (tab.view !== 'pdf')) updateTab(tab.id, { texFile: m.file, reveal: { file: m.file, line: m.line, column: m.column, length: m.length, at: Date.now() } });
    // Locate the match in the PDF via SyncTeX, highlighting the word when possible.
    if (!status || !status.synctex) return;
    try {
      const r = await api.post('/api/paper/forward', { repo: repo.path, root: tab.root, file: m.file, line: m.line, column: m.column });
      if (!r.results.length) { setFindHl([]); return; }
      const first = r.results[0];
      const box = { y: first.v - first.H, h: first.H + 2, cx: first.x };
      const viewer = viewerApis.get(tab.id);
      const word = viewer && viewer.current ? await viewer.current.findWordNear(first.page, box, m.text) : null;
      const hl = word ? [{ page: first.page, ...word, kind: 'search-current' }] : r.results.filter((x) => x.page === first.page).slice(0, 1).map((b) => ({ page: b.page, x: b.h, y: b.v - b.H, w: b.W, h: b.H + 2, kind: 'search-line' }));
      setFindHl(hl);
      updateTab(tab.id, { scrollRequest: { page: first.page, y: hl[0].y, x: hl[0].x, at: Date.now() } });
    } catch { setFindHl([]); }
  };
  const onPdfHighlights = (list, target) => {
    setFindHl(list);
    if (target) updateTab(tab.id, { scrollRequest: { ...target, at: Date.now() } });
  };

  const view = tab.view || 'pdf';
  const paneRef = useRef(null);
  const rail = useDocRail(tab, { kind: 'paper', url, paneRef });
  const pdf = <PdfPane tab={tab} bar={rail.bar('rendered')} url={url} version={version} pdfPath={status && status.pdfRel} round={round} status={status} emptyMessage={emptyMessage} findHighlights={findHl} onUserScroll={() => { rail.moved(); follow('rendered'); }} />;
  const tex = <TexPane tab={tab} bar={rail.bar('source')} sources={sources} searchMarks={texMarks && texMarks.file === file ? texMarks : null} onUserScroll={() => { rail.moved(); follow('source'); }} />;
  const prepared = usePreparedSource(tab, view, url);

  return (
    <div class="paper-tab" data-tab-pane={tab.id} ref={paneRef}>
      <Toolbar tab={tab} kind="paper" rail={rail.button} status={status} pdfUrl={url} pageInfo={pageInfo} round={round} onFind={() => setFind({ at: Date.now() })} />
      {find && <FindBar tab={tab} hasSource viewerApi={viewerApis.get(tab.id) || { current: null }} focusAt={find.at} onClose={() => { setFind(null); setFindHl([]); setTexMarks(null); }} onTexMatch={onTexMatch} onPdfHighlights={onPdfHighlights} />}
      {status && status.ok === false && status.pdf && <div class="file-banner warn small">{t('The last build failed; showing the last readable PDF.')} <button class="linkish" onClick={() => openBuildPanel(tab.root)}>{t('Show diagnostics')}</button></div>}
      <SplitBody tab={tab} source={tex} rendered={pdf} showSource={view !== 'pdf'} keepSource={prepared} showRendered={view !== 'tex'} below={<ReviewPanel tab={tab} round={round} />} />
      <BuildPanel tab={tab} />
      {rail.rail}
    </div>
  );
}

const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 400));
const cancelIdle = (h) => (typeof cancelIdleCallback === 'function' ? cancelIdleCallback(h) : clearTimeout(h));

/**
 * With the PDF view open, the code pane is prepared while the browser is
 * idle: the paper's TeX sources are read ahead (the file viewed last and the
 * main file) and the pane is built hidden, so Cmd/Ctrl+click or Split only
 * show it. File changes keep it current like a shown pane (fsChange).
 */
function usePreparedSource(tab, view, url) {
  const repoPath = useStore((s) => s.repo && s.repo.path);
  const [prepared, setPrepared] = useState(false);
  useEffect(() => {
    if (prepared || view !== 'pdf' || !url) return undefined;
    const h = idle(() => {
      const file = tab.texFile || tab.root;
      prefetchFile(repoPath, file);
      if (tab.root !== file) prefetchFile(repoPath, tab.root);
      setPrepared(true);
    });
    return () => cancelIdle(h);
  }, [prepared, view, !!url]);
  return prepared;
}

/**
 * Synchronised scrolling between two panes. The pane the user scrolls drives
 * the other; lookups are coalesced to one in flight (the latest request wins)
 * and results that arrive after a newer scroll, or after sync is turned off,
 * are discarded. Programmatic scrolling never reports back (see the panes).
 */
export function useScrollSync(enabled, lookups) {
  const st = useRef({ gen: 0, busy: false, queued: null, frame: 0 });
  const on = useRef(enabled);
  on.current = enabled;
  const fns = useRef(lookups);
  fns.current = lookups;
  useEffect(() => { const c = st.current; c.gen += 1; c.queued = null; cancelAnimationFrame(c.frame); }, [enabled]);
  useEffect(() => () => { st.current.gen += 1; cancelAnimationFrame(st.current.frame); }, []);
  const run = async (side) => {
    const c = st.current;
    if (c.busy) { c.queued = side; return; }
    c.busy = true;
    const gen = c.gen;
    let apply = null;
    try { apply = await fns.current[side](); } catch { apply = null; }
    c.busy = false;
    if (gen !== c.gen || !on.current) return;
    if (c.queued) { const q = c.queued; c.queued = null; run(q); return; } // stale: a newer scroll is waiting
    if (apply) apply();
  };
  return (side) => {
    if (!on.current) return;
    const c = st.current;
    cancelAnimationFrame(c.frame);
    c.frame = requestAnimationFrame(() => run(side));
  };
}

const sourcesCache = new Map(); // `${repo}\n${root}` -> { build, files }

function PdfTab({ tab }) {
  const repo = useStore((s) => s.repo);
  const pageInfo = useStore((s) => s[`pageInfo:${tab.id}`]) || { page: tab.page || 1, num: 0 };
  const fsChange = useStore((s) => s.fsChange);
  // A stable version until the file changes: the loaded document is reused from memory.
  void fsChange; // re-render on file changes (docVersion follows them)
  const version = docVersion(repo.path, tab.path);
  const [find, setFind] = useState(null);
  const [findHl, setFindHl] = useState([]);
  useEffect(() => {
    const h = (e) => { if (e.detail === tab.id) setFind({ at: Date.now() }); };
    window.addEventListener('webaitex:find', h);
    return () => window.removeEventListener('webaitex:find', h);
  }, [tab.id]);
  const url = api.rawUrl({ repo: repo.path, path: tab.path, v: version });
  return (
    <div class="paper-tab" data-tab-pane={tab.id}>
      <Toolbar tab={tab} kind="pdf" pdfUrl={url} pageInfo={pageInfo} onFind={() => setFind({ at: Date.now() })} />
      {find && <FindBar tab={tab} hasSource={false} viewerApi={viewerApis.get(tab.id) || { current: null }} focusAt={find.at} onClose={() => { setFind(null); setFindHl([]); }} onTexMatch={() => {}} onPdfHighlights={(list, target) => { setFindHl(list); if (target) updateTab(tab.id, { scrollRequest: { ...target, at: Date.now() } }); }} />}
      <div class="paper-body"><PdfPane tab={tab} url={url} version={String(version)} pdfPath={tab.path} findHighlights={findHl} /></div>
    </div>
  );
}

function FileTab({ tab }) {
  const media = mediaKind(tab.path);
  if (media) return <MediaView tabId={tab.id} path={tab.path} kind={media} />;
  return (
    <div class="file-tab">
      <div class="toolbar file-toolbar"><UndoRedo tab={tab} /><span class="spacer" /></div>
      <TextFilePane path={tab.path} reveal={tab.reveal} />
    </div>
  );
}

/**
 * A tab whose file was deleted (actions.js checkDeleted): the bar above its
 * content, which stays readable. Close closes the tab; Save Again (with
 * unsaved edits) writes the edits back to disk.
 */
function TabBody({ tab }) {
  if (tab.type === 'paper') return <PaperTab key={tab.id} tab={tab} />;
  if (tab.type === 'pdf') return <PdfTab key={tab.id} tab={tab} />;
  if (tab.type === 'markdown') return <MarkdownTab key={tab.id} tab={tab} />;
  if (tab.type === 'html') return <HtmlTab key={tab.id} tab={tab} />;
  if (tab.type === 'djvu') return <DjvuTab key={tab.id} tab={tab} />;
  if (tab.type === 'compare') return <CompareTab key={tab.id} tab={tab} />;
  return <FileTab key={tab.id} tab={tab} />;
}

export function TabContent({ tab }) {
  return <><DeletedBar tab={tab} /><TabBody key={tab.id} tab={tab} /></>;
}

/** One half of the side-by-side layout. Pointer or keyboard focus makes it the active tab. */
function DocPane({ tab, side, focused, style }) {
  return (
    <section class={`doc-pane ${focused ? 'focused' : ''}`} data-side={side} style={style} aria-label={tab.title}
      onPointerDownCapture={() => focusSplitPane(side)} onFocusCapture={() => focusSplitPane(side)}>
      <TabContent tab={tab} />
    </section>
  );
}

/** Drag a tab over the document: the half under the pointer gets a dashed outline. */
function useTabDrop(ref) {
  const [target, setTarget] = useState(null);
  useEffect(() => {
    const end = () => setTarget(null);
    const key = (e) => { if (e.key === 'Escape') setTarget(null); };
    window.addEventListener('webaitex:tabdragend', end);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('webaitex:tabdragend', end); window.removeEventListener('keydown', key); };
  }, []);
  const side = (e) => { const r = ref.current.getBoundingClientRect(); return e.clientX < r.left + r.width / 2 ? 'left' : 'right'; };
  const handlers = {
    onDragOver: (e) => {
      if (!draggingTab || ![...e.dataTransfer.types].includes(TAB_MIME)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const sd = side(e);
      if (sd !== target) setTarget(sd);
    },
    onDragLeave: (e) => { if (!ref.current.contains(e.relatedTarget)) setTarget(null); },
    onDrop: (e) => {
      if (!draggingTab) return;
      e.preventDefault();
      const id = draggingTab;
      draggingTab = null;
      setTarget(null);
      splitTab(id, side(e));
    },
  };
  return [target, handlers];
}

/** "Back to chat" after a foreground jump from a file link in the chat, while the destination tab is shown. */
function ChatReturnButton() {
  const show = useStore((s) => !!(s.chatReturn && s.chatReturn.tabId === s.activeTabId));
  if (!show) return null;
  return (
    <button class="btn small chat-return" data-action="chat-return" title={t('Back to the message in the chat ({k})', { k: keyLabel(keyBinding('returnSwap')) })}
      onClick={() => returnToChat()}>
      <IconReturn size={14} /> {t('Back to chat')}
    </button>
  );
}

/**
 * The document workspace: all document tabs (one or two panes), with one group
 * of layout controls at the right end of the tab row (hide, Focus, full
 * screen; see TabBar). In document full screen the tab bar and the toolbars give their
 * height to the documents; hovering within 32 px of the top reveals them (and
 * the controls) as an overlay until the pointer leaves them and menus close.
 * A navigation rail and its button at the top of a scroll bar don't: they are
 * used there, and the overlay ends beside the scroll bar (update43).
 */
function DocShell({ children }) {
  const fullscreen = useStore((s) => !!s.docFullscreen);
  const revealed = useStore((s) => !!s.docBarsRevealed);
  const inBar = useStore(docButtonInBar);
  const ref = useRef();
  useEffect(() => {
    if (!fullscreen) return undefined;
    let hideT = null;
    const el = ref.current;
    // The tab bar's height places the revealed toolbars below it.
    const tb = el && el.querySelector(':scope > .tabrow');
    if (tb) el.style.setProperty('--tabbar-h', `${tb.offsetHeight || 44}px`);
    const keep = (e) => {
      const r = el.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right) return false;
      if (e.target && e.target.closest && e.target.closest('.bar-col, .nav-rail-wrap')) return false;
      if (!getState().docBarsRevealed && nearInnerButton(e)) return false;
      if (e.clientY >= r.top && e.clientY < r.top + 32) return true; // the reveal band (passes events through)
      const tgt = e.target && e.target.closest ? e.target : null;
      if (tgt && el.contains(tgt) && tgt.closest('.tabbar, .toolbar, .workspace-lights, .menu')) return true;
      return false;
    };
    // The button of the left one of two documents lies under the overlay: on the way to it nothing comes.
    const nearInnerButton = (e) => [...el.querySelectorAll('.doc-pane:not(:last-of-type) .bar-col > .rail-btn')].some((b) => { const r = b.getBoundingClientRect(); return e.clientX > r.left - 60 && e.clientX < r.right + 30 && e.clientY < r.bottom + 8; });
    const menuOpen = () => !!el.querySelector('.menu-wrap .menu, .tabbar .menu') || !!document.querySelector('.menu.ctx, .context-menu');
    const onMove = (e) => {
      if (keep(e)) { clearTimeout(hideT); hideT = null; if (!getState().docBarsRevealed) setState({ docBarsRevealed: true }); return; }
      if (getState().docBarsRevealed && !hideT) hideT = setTimeout(() => { hideT = null; if (!menuOpen()) setState({ docBarsRevealed: false }); }, 350);
    };
    window.addEventListener('pointermove', onMove, true);
    return () => { clearTimeout(hideT); window.removeEventListener('pointermove', onMove, true); };
  }, [fullscreen]);
  return (
    <div class={`doc-area ${fullscreen ? 'fullscreen' : ''} ${fullscreen && revealed ? 'revealed' : ''} ${inBar ? 'button-in-bar' : ''}`} ref={ref}>
      {children}
    </div>
  );
}

function WorkspaceLights() {
  const fullscreen = useStore((s) => !!s.docFullscreen);
  const focus = useStore((s) => !!s.docFullscreen && !!s.sidebarAutoHide);
  const k = (id) => keyLabel(keyBinding(id));
  const fsTip = `${fullscreen ? t('Exit document full screen') : t('Document full screen: hide the tab bar and toolbar')} (${k('docFullscreen')})`;
  const focusTip = `${focus ? t('Exit Focus mode: pin the sidebar and the document bars') : t('Focus mode: document full screen and sidebar auto-hide')} (${k('focusMode')})`;
  return (
    <div class="workspace-lights" role="group" aria-label={t('Document workspace')}>
      <button class="layout-btn" data-action="hide-doc" title={t('Hide document workspace')} aria-label={t('Hide document workspace')} onClick={() => setDocHidden(true)}><IconPanelHide size={15} /></button>
      <button class={`layout-btn ${focus ? 'on' : ''}`} data-action="focus-mode" title={focusTip} aria-label={focus ? t('Exit Focus mode') : t('Focus mode')} aria-pressed={focus} onClick={toggleFocus}><IconTarget size={15} /></button>
      <button class={`layout-btn ${fullscreen ? 'on' : ''}`} data-action="doc-fullscreen" title={fsTip} aria-label={fullscreen ? t('Exit document full screen') : t('Document full screen')} aria-pressed={fullscreen} onClick={toggleDocFullscreen}>{fullscreen ? <IconMinimize size={15} /> : <IconMaximize size={15} />}</button>
    </div>
  );
}

export function DocumentArea() {
  const tab = useStore((s) => (s.tabs || []).find((x) => x.id === s.activeTabId) || null);
  const tabs = useStore((s) => s.tabs || []);
  const split = useStore((s) => validSplit(s));
  const bodyRef = useRef();
  const [target, dropHandlers] = useTabDrop(bodyRef);
  const overlay = target && <div class={`tab-drop-target ${target}`} aria-hidden="true" />;
  const missing = useStore((s) => s.missingFile || null);
  const missingNote = useStore((s) => s.missingFileNote || null);
  const missingBanner = missing && (
    <div class="file-banner warn missing-file" role="alert">
      {missingNote || t('File not found in this repository: {p}', { p: missing })}
      <button class="btn icon tiny" aria-label={t('Dismiss')} onClick={() => setState({ missingFile: null })}>×</button>
    </div>
  );
  if (!tabs.length || !tab) {
    return (
      <DocShell>
        <TabBar />
        {missingBanner}
        <div class="doc-empty">
          <IconPdf size={42} />
          <p>{t('Open a .tex file to work on a paper, or a PDF to read it.')}</p>
        </div>
      </DocShell>
    );
  }
  if (split) {
    const left = tabs.find((x) => x.id === split.left);
    const right = tabs.find((x) => x.id === split.right);
    return (
      <DocShell>
        <TabBar />
        <div class="doc-panes" ref={bodyRef} {...dropHandlers}>
          <DocPane key={left.id} tab={left} side="left" focused={split.focus === 'left'} style={{ flex: `${split.ratio} 1 0` }} />
          <Splitter onDrag={(e) => { const r = bodyRef.current.getBoundingClientRect(); setSplitRatio(Math.min(0.8, Math.max(0.2, (e.clientX - r.left) / r.width))); }} />
          <DocPane key={right.id} tab={right} side="right" focused={split.focus === 'right'} style={{ flex: `${1 - split.ratio} 1 0` }} />
          {overlay}
          <ChatReturnButton />
        </div>
      </DocShell>
    );
  }
  return (
    <DocShell>
      <TabBar />
      {missingBanner}
      <div class="doc-panes single" ref={bodyRef} {...dropHandlers}>
        <section class="doc-pane"><TabContent key={tab.id} tab={tab} /></section>
        {overlay}
        <ChatReturnButton />
      </div>
    </DocShell>
  );
}
