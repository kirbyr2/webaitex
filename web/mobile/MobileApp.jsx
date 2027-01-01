// The signed-in workbench on phones (mode.js), the same in portrait and
// landscape. Before a repository is open, a
// full-screen, read-only repository picker (browse, preview, download, open).
// Inside a repository, one document fills the screen (TeX → its compiled
// PDF, Markdown and HTML → their previews, PDF and DjVu → pages) with
// rectangle Notes that go straight to the current agent; a button on the left
// opens the files, agent chat and history over it, never beside it, and the
// browser's Back returns to the document (back.js). Opening another document
// replaces the one shown. No source views, editor, terminal or Git controls:
// Settings → UI → Desktop mode gives the full desktop workbench.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { openRepo, closeRepo, openPath, updateTab, activateTab, closeTab, openDirectoryWorkspace, firstVisibleAgent } from '../actions.js';
import { visibleAgents, AGENT_IDS, activityLayout } from '../../shared/activity.js';
import { isEntryName, openEntryFile, openRecent } from '../components/Projects.jsx';
import { PhoneProjects, ViewSwitch } from '../repository-browser/ProjectsView.jsx';
import { NoAccess } from '../repository-browser/NoAccess.jsx';
import { filterMenu, filterName } from '../repository-browser/RecentPanel.jsx';
import { browserView, folderShown } from '../projects.js';
import { crumbs, fmtSize, fmtTime, previewable, useDirectory, useDirScroll, recentOf, downloadPaths, repoRootOf, useSortRule, sortEntries, sortLabel, openSortMenu } from '../repository-browser/core.js';
import { isSystemFile } from '../../shared/sysfiles.js';
import { rootCheck, linkable, outsideTip, copyLink, sharingAvailable } from '../links.js';
import { FilePreview } from '../repository-browser/preview.jsx';
import { openContextMenu, ContextMenuHost } from '../components/ContextMenu.jsx';
import { ShareDialog, openShareDialog } from '../components/ShareDialog.jsx';
import { AgentPanel } from '../components/AgentPanel.jsx';
import { SettingsPanel } from '../components/Settings.jsx';
import { TabContent } from '../components/DocumentArea.jsx';
import { PageFrames } from '../components/PageFrames.jsx';
import { IconMenu, IconClose, IconChevronLeft, IconFolder, IconFile, IconRepo, IconDownload, IconMore, IconGpt, IconClaude, IconSettings, IconHome, IconSort, IconFilter } from '../components/icons.jsx';
import { ServerVersion } from '../components/Chrome.jsx';
import { AGENT_NAMES } from '../agentnames.js';
import { mediaKind } from '../../shared/filekind.js';
import { AgentIcon } from '../components/AgentIcon.jsx';
import { HeaderSlot } from './header.js';
import { WaitingNotice } from './waiting.jsx';

const AGENT_NAME = AGENT_NAMES;

export function MobileApp() {
  const repo = useStore((s) => s.repo);
  const sheet = useStore((s) => s.mobileSheet || null);
  // Back closes Settings, returns to the conversations left by a link to a reply, then closes the chat or the files over
  // a document, and then goes to the place before (overlays in address.js). The conversations left are forgotten with the chat.
  const trail = useStore((s) => (s.chatTrail || []).length);
  const chat = useStore((s) => !!s.repo && (!!s.mobileDrawer || !!s.repo.directoryOnly));
  useEffect(() => { if (trail && !chat) setState({ chatTrail: [] }); }, [trail, chat]);
  return (
    <div class="mobile-app">
      {repo ? <MobileWorkbench key={repo.path} repo={repo} /> : <MobilePicker />}
      {sheet === 'settings' && (
        <div class="m-sheet" role="dialog" aria-label={t('Settings')}>
          <div class="m-bar"><button class="btn icon" aria-label={t('Close')} onClick={() => setState({ mobileSheet: null })}><IconClose size={18} /></button><b>{t('Settings')}</b></div>
          <div class="m-sheet-body"><SettingsPanel /></div>
        </div>
      )}
      <ContextMenuHost />
      <ShareDialog />
    </div>
  );
}

/** The sort button of a file list ('picker' or 'tree'): the computer's four choices, each list with its own on this device. */
function SortButton({ which }) {
  const label = `${t('Sort')}: ${sortLabel(useSortRule(which))}`;
  return <button class="btn icon" data-action="sort" aria-haspopup="menu" aria-label={label} title={label} onClick={(ev) => openSortMenu(ev.currentTarget, which, openContextMenu)}><IconSort size={18} /></button>;
}

// ---------------------------------------------------------------------------
// Repository picker (read-only): browse, recent list, preview, download, open.

async function entryMenu(ev, entry, listing) {
  const repoRoot = entry.isRepo ? entry.path : repoRootOf(listing);
  const rel = repoRoot && entry.path.startsWith(`${repoRoot}/`) ? entry.path.slice(repoRoot.length + 1) : null;
  if (repoRoot) await rootCheck([repoRoot]);
  const off = repoRoot && !linkable(repoRoot) ? { disabled: true, title: outsideTip() } : {};
  openContextMenu(ev, [
    entry.isRepo && { label: t('Open'), onClick: () => openRepo(entry.path) },
    !entry.isDir && isEntryName(entry.name) && { label: t('Open'), onClick: () => openEntryFile(entry.path) },
    !entry.isDir && previewable(entry.name) && { label: t('Preview'), onClick: () => setState({ mobilePreview: entry.path }) },
    !entry.isDir && { label: t('Download'), onClick: () => downloadPaths([entry.path]) },
    entry.isRepo && { label: t('Copy direct link'), ...off, onClick: () => copyLink('direct', entry.path) },
    entry.isRepo && { label: t('Copy WebAiTeX link'), ...off, onClick: () => copyLink('webaitex', entry.path) },
    !entry.isDir && rel && { label: t('Copy direct link'), ...off, onClick: () => copyLink('direct', repoRoot, rel) },
    !entry.isDir && rel && { label: t('Copy WebAiTeX link'), ...off, onClick: () => copyLink('webaitex', repoRoot, rel) },
    !entry.isDir && rel && sharingAvailable() && { label: t('Share file…'), ...off, onClick: () => openShareDialog({ repo: repoRoot, path: rel, name: entry.name }) },
  ], { label: entry.name });
}


/**
 * The agent the phone opens when none is chosen: the last one used while it
 * is visible, else the main agent (the sidebar's leftmost); with every agent
 * hidden, Codex (a folder workspace still needs a chat).
 */
function fallbackAgent(s = getState()) {
  const vis = visibleAgents(activityLayout(s));
  if (s.lastAgent && vis.includes(s.lastAgent)) return s.lastAgent;
  return firstVisibleAgent(s) || 'codex';
}

function MobilePicker() {
  const { listing, error, failure, setError, load } = useDirectory();
  const projects = useStore((s) => browserView(s) === 'projects');
  const preview = useStore((s) => s.mobilePreview || null);
  const deepLinkError = useStore((s) => s.deepLinkError);
  const scroller = useRef();
  const rule = useSortRule('picker');
  useDirScroll(scroller, !projects && listing && listing.path);
  useEffect(() => { if (listing) folderShown(listing.path); }, [listing && listing.path]);
  const denied = failure && (failure.data || {}).reason === 'no-access' ? <NoAccess path={failure.data.path} error={failure} onRetry={() => load(failure.data.path)} /> : null;
  if (!listing) return <div class="m-picker"><div class="m-bar"><b>WebAiTeX</b></div>{denied || <div class="pad muted">{error || t('Loading…')}</div>}</div>;
  const entries = sortEntries(listing.entries, rule);
  const dirs = entries.filter((e) => e.isDir);
  const files = entries.filter((e) => !e.isDir);
  const recent = recentOf(listing);
  const filters = listing.recentFilters || [];
  const withRecent = (recent.length > 0 || filters.length > 0) && listing.path === listing.root;
  return (
    <div class="m-picker" data-browser-path={listing.path}>
      <div class="m-bar">
        <button class="btn icon" disabled={!listing.parent} aria-label={t('Go to the parent folder')} title={t('Go to the parent folder')} onClick={() => load(listing.parent)}><IconChevronLeft size={18} /></button>
        <b class="m-title" title={listing.path}>{listing.path === '/' ? '/' : listing.path.split('/').pop()}</b>
        <span class="spacer" />
        {!projects && <SortButton which="picker" />}
        <button class="btn icon" aria-label={t('Settings')} title={t('Settings')} onClick={() => setState({ mobileSheet: 'settings' })}><IconSettings size={18} /></button>
      </div>
      <nav class="m-crumbs browser-path" aria-label={t('Path')}>
        <code class="crumbs">{crumbs(listing.path).map((c, i, all) => (
          <span key={c.path} class="crumb-wrap">{i > 1 && <span class="crumb-sep">/</span>}<button class={`crumb ${i === all.length - 1 ? 'current' : ''}`} onClick={() => load(c.path)}>{c.name}</button></span>
        ))}</code>
        <ViewSwitch />
      </nav>
      {deepLinkError && <div class="file-banner warn deep-link-error" role="alert">{deepLinkError}<button class="btn icon tiny" aria-label={t('Close')} onClick={() => setState({ deepLinkError: null })}><IconClose size={12} /></button></div>}
      {denied || (error && <div class="file-banner warn" role="alert">{error}<button class="btn icon tiny" aria-label={t('Close')} onClick={() => setError(null)}><IconClose size={12} /></button></div>)}
      {projects ? <PhoneProjects dir={listing.path} /> : <div class="m-list" ref={scroller}>
        {listing.isRepo && (
          <div class="m-here"><span class="muted small">{t('This folder is a Git repository.')}</span><button class="btn primary open-repo-btn" onClick={() => openRepo(listing.path)}>{t('Open')}</button></div>
        )}
        {withRecent && (
          <section class="m-section m-recent">
            <div class="section-label">{t('Recently opened')}</div>
            {filters.map((f) => (
              <div key={f.path} class="m-row" data-filter={f.path}>
                <button class="m-main" onClick={() => openRecent(f.path)} title={f.path}><IconFilter size={18} /><span class="m-name">{filterName(f.path)}</span><span class="m-sub muted small">{f.path}</span></button>
                <button class="btn icon" aria-label={t('More actions for {n}', { n: filterName(f.path) })} onClick={(e) => filterMenu(e, f.path)}><IconMore size={16} /></button>
              </div>
            ))}
            {recent.map((r) => (
              <div key={r} class="m-row is-repo" data-repo={r}>
                <button class="m-main" onClick={() => openRepo(r)} title={r}><IconRepo size={18} /><span class="m-name">{r.split('/').pop()}</span><span class="m-sub muted small">{r}</span></button>
                <button class="btn icon" aria-label={t('More actions for {n}', { n: r.split('/').pop() })} onClick={(e) => entryMenu(e, { path: r, name: r.split('/').pop(), isDir: true, isRepo: true }, listing)}><IconMore size={16} /></button>
              </div>
            ))}
          </section>
        )}
        <section class="m-section">
          {withRecent && <div class="section-label">{t('Browse')}</div>}
          {dirs.map((e) => (
            <div key={e.path} class={`m-row ${e.isRepo ? 'is-repo' : ''}`} data-path={e.path} data-repo={e.isRepo ? e.path : undefined}>
              <button class="m-main" onClick={() => load(e.path)}>{e.isRepo ? <IconRepo size={18} /> : <IconFolder size={18} class="folder-icon" />}<span class="m-name">{e.name}</span></button>
              {e.isRepo && <button class="btn small primary open-repo-btn" onClick={() => openRepo(e.path)}>{t('Open')}</button>}
              {e.isRepo && <button class="btn icon" aria-label={t('More actions for {n}', { n: e.name })} onClick={(ev) => entryMenu(ev, e, listing)}><IconMore size={16} /></button>}
            </div>
          ))}
          {files.map((e) => (
            <div key={e.path} class="m-row is-file" data-path={e.path}>
              <button class="m-main" onClick={(ev) => (isEntryName(e.name) ? openEntryFile(e.path) : previewable(e.name) ? setState({ mobilePreview: e.path }) : entryMenu(ev, e, listing))}>
                {e.isFilter ? <IconFilter size={18} /> : <IconFile size={18} />}<span class="m-name">{e.name}</span><span class="m-sub muted small">{fmtSize(e.size)} · {fmtTime(e.mtime)}</span>
              </button>
              <button class="btn icon" data-action="download" aria-label={t('Download {n}', { n: e.name })} title={t('Download')} onClick={() => downloadPaths([e.path])}><IconDownload size={16} /></button>
              <button class="btn icon" aria-label={t('More actions for {n}', { n: e.name })} onClick={(ev) => entryMenu(ev, e, listing)}><IconMore size={16} /></button>
            </div>
          ))}
          {!dirs.length && !files.length && <div class="pad muted small">{t('This folder is empty.')}</div>}
        </section>
        {!listing.isRepo && (
          <section class="m-section m-folder-chat">
            <div class="muted small">{t('Ask an agent to work in this folder (no Git repository needed):')}</div>
            <div class="m-agent-buttons">
              {visibleAgents(activityLayout(getState())).map((a) => <button key={a} class="btn" data-agent={a} onClick={() => openDirectoryWorkspace(listing.path, a)}><AgentIcon agent={a} size={15} /> {AGENT_NAME[a]}</button>)}
            </div>
          </section>
        )}
      </div>}
      {preview && <FilePreview path={preview} onClose={() => setState({ mobilePreview: null })} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inside a repository: one document and the drawer.

/** Mobile readers: TeX shows its PDF, Markdown and HTML their previews. */
function readingView(tab) {
  if (tab.type === 'paper') return tab.view === 'pdf' ? null : 'pdf';
  if (tab.type === 'markdown' || tab.type === 'html') return tab.view === 'preview' ? null : 'preview';
  return null;
}
const readable = (name) => /\.(tex|pdf|djvu?|md|markdown|html?)$/i.test(name) || !!mediaKind(name);

function MobileWorkbench({ repo }) {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeTabId);
  const drawer = useStore((s) => s.mobileDrawer);
  // A link of the chat was followed (linktrip.js): the chat slides away; its place may still be loading.
  const leaving = useStore((s) => !!s.drawerLeaving && !s.mobileDrawer);
  const loading = useStore((s) => !!s.documentLoading);
  const activity = useStore((s) => s.activity);
  const missingFile = useStore((s) => s.missingFile);
  const missingNote = useStore((s) => s.missingFileNote || null);
  const tab = tabs.find((x) => x.id === activeId) || null;
  // The drawer starts collapsed; a folder without Git starts in its agent chat.
  useEffect(() => {
    setState({ mobileDrawer: false, mobilePane: repo.directoryOnly ? 'agent' : 'files', mobileFilesDir: null });
    if (repo.directoryOnly && !AGENT_IDS.includes(getState().activity)) setState({ activity: fallbackAgent() });
  }, [repo.path]);
  // A folder was asked for (a link to it, a project in a larger repository): the files show it.
  const folder = useStore((s) => s.mobileFolder || null);
  useEffect(() => { if (folder) setState({ mobileFolder: null, ...(folder.startsWith(`${repo.path}/`) ? { mobileDrawer: true, mobilePane: 'files', mobileFilesDir: folder } : {}) }); }, [folder]);
  useEffect(() => { const v = tab && readingView(tab); if (v) updateTab(tab.id, { view: v }); }, [tab && tab.id, tab && tab.view]);
  const agent = AGENT_IDS.includes(activity) ? activity : null;
  const open = (pane) => setState({ mobileDrawer: true, mobilePane: pane });
  const [slot, setSlot] = useState(null);
  const sending = useStore((s) => s.phoneSending || null);
  const shown = agent || fallbackAgent();
  return (
    <div class="m-workbench" data-repo={repo.path}>
      <PageFrames />
      <div class="m-bar m-topbar">
        <button class="btn icon m-drawer-btn" data-action="open-drawer" aria-label={t('Files, chat and history')} title={t('Files, chat and history')} aria-expanded={!!drawer} onClick={() => open(getState().mobilePane)}><IconMenu size={20} /></button>
        <b class="m-title" title={tab ? tab.path || tab.root : repo.path}>{tab ? tab.title : repo.name}</b>
        <div class="m-tools" ref={setSlot} />
        {(!repo.directoryOnly || tab) && (
          <button class="btn icon" data-action="open-agent" data-agent={shown} aria-label={t('Open {a}', { a: AGENT_NAME[shown] })} title={AGENT_NAME[shown]}
            onClick={() => { if (repo.directoryOnly) { setState({ activeTabId: null }); return; } setState({ activity: shown }); open('agent'); }}>
            <AgentIcon agent={shown} size={18} />
          </button>
        )}
      </div>
      {missingFile && <div class="file-banner warn missing-file" role="alert">{missingNote || t('File not found in this repository: {p}', { p: missingFile })}<button class="btn icon tiny" aria-label={t('Close')} onClick={() => setState({ missingFile: null })}><IconClose size={12} /></button></div>}
      {!drawer && !sending && <WaitingNotice shown={repo.directoryOnly ? shown : null} className="over" />}
      {sending && <div class="m-sending" role="status"><span class="spinner" />{t('Sending to {a}…', { a: AGENT_NAME[sending.agent] })}</div>}
      {/* A folder without Git shows its chat; an interactive page of an agent's (update46) lies over it until Back or the agent's button. */}
      <main class={`m-doc ${repo.directoryOnly && tab ? 'page-over-chat' : ''}`}>
        {repo.directoryOnly ? <><AgentPanel key={shown} agent={shown} />{tab && !readingView(tab) && <div class="m-folder-page"><HeaderSlot.Provider value={slot}><TabContent key={tab.id} tab={tab} /></HeaderSlot.Provider></div>}</>
          : tab ? (readingView(tab) ? null : <HeaderSlot.Provider value={slot}><TabContent key={tab.id} tab={tab} /></HeaderSlot.Provider>)
            : (
              <div class="m-empty">
                <p class="muted">{t('Choose a document to read.')}</p>
                <button class="btn primary" onClick={() => open('files')}>{t('Browse files')}</button>
              </div>
            )}
        {loading && <div class="m-loading" role="status"><span class="spinner" />{t('Loading…')}</div>}
      </main>
      {(drawer || leaving) && <MobileDrawer key="drawer" repo={repo} leaving={leaving} onClose={() => setState({ mobileDrawer: false })} />}
    </div>
  );
}

function MobileDrawer({ repo, leaving, onClose }) {
  const pane = useStore((s) => s.mobilePane || 'files');
  const activity = useStore((s) => s.activity);
  const agent = AGENT_IDS.includes(activity) ? activity : fallbackAgent();
  // The agents in the sidebar's order, without a hidden agent.
  const panes = [
    !repo.directoryOnly && ['files', t('Files')],
    ...visibleAgents(activityLayout(getState())).map((a) => [a, AGENT_NAME[a]]),
  ].filter(Boolean);
  const current = pane === 'agent' ? agent : pane;
  const pick = (p) => {
    if (AGENT_IDS.includes(p)) setState({ activity: p, lastAgent: p, mobilePane: 'agent' });
    else setState({ mobilePane: p });
  };
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape' && !getState().dialog) onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  // (Without the animation's end, as in a page in the background, it goes all the same.)
  useEffect(() => { if (!leaving) return undefined; const h = setTimeout(() => setState({ drawerLeaving: false }), 400); return () => clearTimeout(h); }, [leaving]);
  return (
    <div class={`m-drawer-back ${leaving ? 'leaving' : ''}`} onAnimationEnd={(e) => { if (leaving && e.animationName === 'm-drawer-out') setState({ drawerLeaving: false }); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside class="m-drawer" role="dialog" aria-label={t('Files, chat and history')}>
        <div class="m-bar">
          <div class="seg m-panes" role="tablist">
            {panes.map(([p, label]) => <button key={p} role="tab" data-pane={p} aria-selected={current === p} class={current === p ? 'on' : ''} onClick={() => pick(p)}>{label}</button>)}
          </div>
          <span class="spacer" />
          <button class="btn icon" aria-label={t('Close')} data-action="close-drawer" onClick={onClose}><IconClose size={18} /></button>
        </div>
        <WaitingNotice shown={current === 'files' ? null : current} />
        <div class="m-drawer-body">
          {current === 'files' ? <MobileFiles repo={repo} onOpened={onClose} />
            : <AgentPanel key={current} agent={current} />}
        </div>
        <div class="m-drawer-foot">
          <button class="btn small" data-action="back-to-repositories" onClick={() => { onClose(); closeRepo(); }}><IconHome size={14} /> {t('Back to repositories')}</button>
          <span class="spacer" />
          <ServerVersion class="m-version" />
          <button class="btn icon" aria-label={t('Settings')} title={t('Settings')} onClick={() => setState({ mobileSheet: 'settings' })}><IconSettings size={16} /></button>
        </div>
      </aside>
    </div>
  );
}

/** The open document, then the repository's folders and files (browse, open, download, links). */
function MobileFiles({ repo, onOpened }) {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeTabId);
  const start = useStore((s) => s.mobileFilesDir) || repo.path;
  const { listing, error, load } = useDirectory({ initialPath: start, fixed: true });
  const scroller = useRef();
  useDirScroll(scroller, listing && listing.path);
  const entries = sortEntries(listing && listing.entries.filter((e) => !isSystemFile(e.name)), useSortRule('tree')); // (as the tree on the computer)
  useLayoutEffect(() => { if (listing) setState({ mobileFilesDir: listing.path }); }, [listing && listing.path]); // (at once: the drawer may show something else right after)
  const relOf = (p) => (p === repo.path ? '.' : p.slice(repo.path.length + 1));
  const openFile = async (e) => {
    const tab = await openPath(relOf(e.path));
    if (tab) { activateTab(tab.id); onOpened(); }
  };
  const menu = async (ev, e) => {
    await rootCheck([repo.path]);
    const off = linkable(repo.path) ? {} : { disabled: true, title: outsideTip() };
    openContextMenu(ev, [
      readable(e.name) && { label: t('Open'), onClick: () => openFile(e) },
      { label: t('Download'), onClick: () => downloadPaths([e.path]) },
      { label: t('Copy direct link'), ...off, onClick: () => copyLink('direct', repo.path, relOf(e.path)) },
      { label: t('Copy WebAiTeX link'), ...off, onClick: () => copyLink('webaitex', repo.path, relOf(e.path)) },
      sharingAvailable() && { label: t('Share file…'), ...off, onClick: () => openShareDialog({ repo: repo.path, path: relOf(e.path), name: e.name }) },
    ], { label: e.name });
  };
  return (
    <div class="m-files" ref={scroller}>
      {tabs.length > 0 && (
        <section class="m-section m-open-docs">
          <div class="section-label">{t('Open document')}</div>
          {tabs.map((x) => (
            <div key={x.id} class={`m-row ${x.id === activeId ? 'sel' : ''}`} data-tab-id={x.id}>
              <button class="m-main" onClick={() => { activateTab(x.id); onOpened(); }}><IconFile size={16} /><span class="m-name">{x.title}</span></button>
              <button class="btn icon" aria-label={t('Close {n}', { n: x.title })} onClick={() => closeTab(x.id)}><IconClose size={14} /></button>
            </div>
          ))}
        </section>
      )}
      {!listing ? <div class="pad muted">{error || t('Loading…')}</div> : (
        <section class="m-section">
          <div class="m-dir-head">
            <button class="btn icon" disabled={listing.path === repo.path} aria-label={t('Go to the parent folder')} onClick={() => load(listing.parent)}><IconChevronLeft size={16} /></button>
            <code class="small">{listing.path === repo.path ? repo.name : `${repo.name}/${relOf(listing.path)}`}</code>
            <span class="spacer" />
            <SortButton which="tree" />
          </div>
          {entries.filter((e) => e.isDir && e.name !== '.git' && e.name !== '.webaitex-local').map((e) => (
            <div key={e.path} class="m-row" data-path={e.path}>
              <button class="m-main" onClick={() => load(e.path)}><IconFolder size={16} class="folder-icon" /><span class="m-name">{e.name}</span></button>
            </div>
          ))}
          {entries.filter((e) => !e.isDir).map((e) => (
            <div key={e.path} class="m-row is-file" data-path={e.path} data-rel={relOf(e.path)}>
              <button class="m-main" onClick={(ev) => (readable(e.name) ? openFile(e) : menu(ev, e))}><IconFile size={16} /><span class="m-name">{e.name}</span><span class="m-sub muted small">{fmtSize(e.size)} · {fmtTime(e.mtime)}</span></button>
              <button class="btn icon" data-action="download" aria-label={t('Download {n}', { n: e.name })} onClick={() => downloadPaths([e.path])}><IconDownload size={15} /></button>
              <button class="btn icon" aria-label={t('More actions for {n}', { n: e.name })} onClick={(ev) => menu(ev, e)}><IconMore size={15} /></button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
