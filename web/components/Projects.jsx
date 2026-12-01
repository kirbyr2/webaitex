// Opening and creating projects beyond the repository browser:
//   - project entries (.webaitex files): open them (repository browser, file
//     tree, desktop apps) and create them (Create Project Entry dialog);
//   - Electron Local: the home screen with native folder selection instead
//     of the repository browser, File menu actions and Open Recent;
//   - Electron Remote: a local folder paired with the server's starting
//     directory, so that folders and entries opened on this computer open the
//     same project on the server;
//   - folders and entries dropped on a desktop app's window.
// The desktop bridge is window.webaitexDesktop (electron/src/shared/preload.js).
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { openRepo, openResolved, openDirectoryWorkspace, closeRepo, errorToast, toast } from '../actions.js';
import { NewRepoScreen } from '../repository-browser/NewRepo.jsx';
import { refreshBrowser } from '../repository-browser/core.js';
import { openContextMenu } from './ContextMenu.jsx';
import { IconRepo, IconFolder, IconFile, IconPlus, IconRecent, IconMore } from './icons.jsx';

const bridge = typeof window !== 'undefined' && window.webaitexDesktop && typeof window.webaitexDesktop.onProjects === 'function' ? window.webaitexDesktop : null;
/** 'local' or 'remote' in a desktop app, else null. */
export const desktopEdition = bridge ? bridge.edition : null;
/** Electron Local: projects are chosen with the system's dialogs (the server's files are this computer's). */
export const nativeProjects = desktopEdition === 'local';

export const ENTRY_EXT = '.webaitex';
export const isEntryName = (name) => typeof name === 'string' && name.toLowerCase().endsWith(ENTRY_EXT);

const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p;
const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';

// ---------------------------------------------------------------------------
// Problems: a message with the paths involved and what to do next.

/** Show a problem dialog: { title, body, paths: [[label, path]], actions: [{ label, run, primary }] }. */
export function showProblem(problem) { setState({ projectProblem: problem }); }

function ProblemDialog() {
  const p = useStore((s) => s.projectProblem || null);
  useEffect(() => {
    if (!p) return undefined;
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); setState({ projectProblem: null }); } };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [p]);
  if (!p) return null;
  const close = () => setState({ projectProblem: null });
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal project-problem" role="alertdialog" aria-modal="true" aria-label={p.title}>
        <div class="modal-title">{p.title}</div>
        {p.body && <div class="modal-body">{p.body}</div>}
        {(p.paths || []).filter(([, v]) => v).map(([label, v]) => (
          <div key={label} class="problem-path"><span class="muted small">{label}</span><code>{v}</code></div>
        ))}
        <div class="modal-actions">
          <button class="btn" data-choice="close" onClick={close}>{t('Close')}</button>
          {(p.actions || []).map((a) => (
            <button key={a.label} class={`btn ${a.primary ? 'primary' : ''}`} data-choice={a.id || undefined} onClick={() => { close(); a.run(); }}>{a.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

const entryReasons = () => ({
  'invalid-json': t('The project entry is neither empty nor valid JSON.'),
  'not-object': t('The project entry must be empty or a JSON object.'),
  'open-without-repository': t('The project entry names a document (“open”) but no “repository”.'),
  'invalid-repository': t('“repository” in the project entry must be a relative path.'),
  'invalid-open': t('“open” in the project entry must be a relative path to a file.'),
  'too-large': t('This file is too large to be a project entry.'),
  unreadable: t('The project entry could not be read.'),
});

/** The repository browser, at a folder of the server. */
function browseServer(dir) {
  if (getState().repo) closeRepo();
  setState({ browserPath: dir, activity: 'files' });
}

// ---------------------------------------------------------------------------
// Opening project entries (server paths).

/** Open a .webaitex file of the server: its repository, then its document. */
export async function openEntryFile(entryPath) {
  let r;
  try { r = await api.get('/api/entry/resolve', { path: entryPath }); } catch (e) {
    const d = e.data || {};
    const reason = entryReasons()[d.reason];
    showProblem({
      title: t('This project entry cannot be opened'),
      body: reason || (d.reason === 'missing' ? t('The repository it names does not exist.') : d.reason === 'not-repo' ? t('The folder it names is not a Git repository.') : e.message),
      paths: [[t('Project entry'), entryPath], [t('Repository'), d.path]],
      actions: [{ label: t('Show in repository browser'), run: () => browseServer(parentOf(entryPath)) }].filter(() => !nativeProjects),
    });
    return false;
  }
  return openResolved(r);
}

// ---------------------------------------------------------------------------
// Create Project Entry.

/** Open the Create Project Entry dialog: { repo, file } preselect the repository and a document. */
export function openEntryDialog({ repo = null, file = null } = {}) {
  setState({ entryDialog: { repo, file, at: Date.now() } });
}

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value]);
  return v;
}

function EntryDialog() {
  const d = useStore((s) => s.entryDialog || null);
  // A fresh form for each opening (its fields start from the preselection).
  return d ? <EntryForm key={d.at} d={d} /> : null;
}

function EntryForm({ d }) {
  const [repo, setRepo] = useState(d.repo || '');
  const [file, setFile] = useState(d.file || '');
  const [dir, setDir] = useState('');
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const req = useDebounced(JSON.stringify({ repo: repo.trim(), file: file.trim(), dir: dir.trim(), name: nameEdited ? name.trim() : '' }), 250);
  useEffect(() => {
    const q = JSON.parse(req);
    if (!q.repo) { setPlan(null); setError(null); return undefined; }
    let live = true;
    api.post('/api/entry/preview', { repo: q.repo, file: q.file || null, dir: q.dir || null, name: q.name || null })
      .then((r) => { if (!live) return; setPlan(r); setError(null); if (!nameEdited) setName(r.name); })
      .catch((e) => { if (live) { setPlan(null); setError(e.message); } });
    return () => { live = false; };
  }, [req]);
  const close = () => setState({ entryDialog: null });
  const choose = async (purpose, set) => {
    const r = await bridge.pickDirectory({ purpose, defaultPath: purpose === 'save' ? (dir || repo) : repo });
    if (!r) return;
    if (r.error) { showProblem({ title: t('This folder cannot be used'), body: t('The WebAiTeX server cannot reach this folder.'), paths: [[t('Folder'), r.native]] }); return; }
    try {
      const info = await api.get('/api/fs/dir-info', { path: r.path, ...(r.distro ? { distro: r.distro } : {}) });
      if (purpose === 'repo') {
        if (!info.repoRoot) { setError(t('{p} is not in a Git repository.', { p: r.path })); return; }
        set(info.repoRoot);
        // A folder inside the repository: the entry goes there unless another folder was chosen.
        if (info.repoRoot !== info.path && !dir) setDir(info.path);
      } else set(info.path);
    } catch (e) { setError(e.message); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post('/api/entry/create', { repo: repo.trim(), file: file.trim() || null, dir: dir.trim() || null, name: name.trim() || null });
      close();
      toast(t('Created {p}', { p: r.path }));
      refreshBrowser();
      setState((s) => ({ treeVersion: (s.treeVersion || 0) + 1 }));
    } catch (e) {
      if (e.data && e.data.reason === 'exists' && e.data.suggestion) {
        setError(t('{n} already exists there and is kept. Save under another name, such as {s}.', { n: name, s: e.data.suggestion }));
        setName(e.data.suggestion); setNameEdited(true);
      } else setError(e.message);
    } finally { setBusy(false); }
  };
  const canChoose = nativeProjects;
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal wide entry-dialog" role="dialog" aria-modal="true" aria-label={t('Create Project Entry')}>
        <div class="modal-title">{t('Create Project Entry')}</div>
        <p class="muted small">{t('A .webaitex file opens its repository (and optionally a document) in WebAiTeX: double-click it on a desktop with a WebAiTeX app, or use Open in the repository browser.')}</p>
        <label class="field"><span>{t('Repository')}</span>
          <span class="field-row">
            <input class="entry-repo" value={repo} placeholder="/home/user/papers/Algebra" onInput={(e) => setRepo(e.currentTarget.value)} />
            {canChoose && <button class="btn small" data-action="choose-repo" onClick={() => choose('repo', setRepo)}>{t('Choose…')}</button>}
          </span>
        </label>
        <label class="field"><span>{t('Document (optional, relative to the repository)')}</span>
          <input class="entry-file" value={file} placeholder="main.tex" onInput={(e) => setFile(e.currentTarget.value)} />
        </label>
        <label class="field"><span>{t('Save in (empty: the repository root)')}</span>
          <span class="field-row">
            <input class="entry-dir" value={dir} placeholder={repo || ''} onInput={(e) => setDir(e.currentTarget.value)} />
            {canChoose && <button class="btn small" data-action="choose-dir" onClick={() => choose('save', setDir)}>{t('Choose…')}</button>}
          </span>
        </label>
        <label class="field"><span>{t('File name')}</span>
          <input class="entry-name" value={name} onInput={(e) => { setName(e.currentTarget.value); setNameEdited(true); }} onKeyDown={(e) => { if (e.key === 'Enter' && plan && !busy) save(); }} />
        </label>
        {plan && (
          <div class="entry-preview" data-entry-path={plan.path}>
            <div><span class="muted small">{t('Opens repository')}</span> <code>{plan.repo}</code></div>
            <div><span class="muted small">{t('Opens document')}</span> {plan.file ? <code>{plan.file}</code> : <span class="muted">{t('none (the repository only)')}</span>}
              {plan.file && plan.fileStatus !== 'ok' && <span class="warn-text"> {t('(not found)')}</span>}</div>
            <div><span class="muted small">{t('Saved as')}</span> <code>{plan.path}</code></div>
            <div><span class="muted small">{t('Contents')}</span> {plan.content ? <code class="entry-content">{plan.content.trim()}</code> : <span class="muted">{t('empty file')}</span>}</div>
            {plan.exists && <div class="warn-text">{t('A file with this name already exists and will be kept. Suggested name: {s}', { s: plan.suggestion })} <button class="btn small" onClick={() => { setName(plan.suggestion); setNameEdited(true); }}>{t('Use it')}</button></div>}
          </div>
        )}
        {error && <div class="file-banner warn" role="alert">{error}</div>}
        <div class="modal-actions">
          <button class="btn" onClick={close}>{t('Cancel')}</button>
          <button class="btn primary" data-action="save-entry" disabled={!plan || busy || plan.exists || (plan.file && plan.fileStatus !== 'ok')} onClick={save}>{t('Create')}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Electron Local: folders chosen on this computer.

/** A folder from the system (Local): check it with the server, then open it. */
async function openLocalFolder({ path, distro, native }) {
  let info;
  try { info = await api.get('/api/fs/dir-info', { path, ...(distro ? { distro } : {}) }); } catch (e) {
    showProblem({ title: t('This folder cannot be opened'), body: e.message, paths: [[t('Folder'), native || path]] });
    return;
  }
  if (info.isRepo) { await openRepo(info.path); return; }
  if (info.repoRoot) {
    // A folder inside a repository: open the repository with that folder selected.
    await openRepo(info.repoRoot);
    const rel = info.path.slice(info.repoRoot.length + 1);
    if (getState().repo && getState().repo.path === info.repoRoot && rel) {
      const parts = rel.split('/');
      const expanded = {};
      for (let i = 1; i <= parts.length; i++) expanded[parts.slice(0, i).join('/')] = true;
      setState((s) => ({ expandedDirs: { ...s.expandedDirs, ...expanded }, selectedDir: rel, activity: 'files' }));
    }
    return;
  }
  showProblem({
    title: t('{n} is not a Git repository', { n: base(info.path) }),
    body: t('Initialize it as a Git repository, or let Codex or Claude Code work in this folder.'),
    paths: [[t('Folder'), info.path]],
    actions: [
      { label: 'Codex', id: 'codex', run: () => openDirectoryWorkspace(info.path, 'codex') },
      { label: 'Claude Code', id: 'claude', run: () => openDirectoryWorkspace(info.path, 'claude') },
      ...(info.writable ? [{ label: t('Initialize as Git repository…'), id: 'init', primary: true, run: () => setState({ newRepoDialog: { path: info.path } }) }] : []),
    ],
  });
}

async function openLocalEntry({ path, distro, native }) {
  try { await api.get('/api/fs/dir-info', { path: parentOf(path), ...(distro ? { distro } : {}) }); } catch (e) {
    showProblem({ title: t('This project entry cannot be opened'), body: e.message, paths: [[t('Project entry'), native || path]] });
    return;
  }
  await openEntryFile(path);
}

async function newRepoAt({ path, distro, native, error }) {
  if (error) { showProblem({ title: t('This folder cannot be used'), body: t('The WebAiTeX server cannot reach this folder.'), paths: [[t('Folder'), native]] }); return; }
  let info;
  try { info = await api.get('/api/fs/dir-info', { path, ...(distro ? { distro } : {}) }); } catch (e) {
    showProblem({ title: t('This folder cannot be used'), body: e.message, paths: [[t('Folder'), native || path]] });
    return;
  }
  if (info.isRepo) {
    showProblem({ title: t('This folder is already a Git repository'), paths: [[t('Folder'), info.path]], actions: [{ label: t('Open'), primary: true, run: () => openRepo(info.path) }] });
    return;
  }
  setState({ newRepoDialog: { path: info.path } });
}

function NewRepoDialog() {
  const d = useStore((s) => s.newRepoDialog || null);
  if (!d) return null;
  const close = () => setState({ newRepoDialog: null });
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal wide new-repo-dialog" role="dialog" aria-label={t('New Git Repository')}>
        <NewRepoScreen listing={{ path: d.path }} onBack={close} onDone={async (p) => { close(); if (p) await openRepo(p); }} />
      </div>
    </div>
  );
}

/** The recent repositories (the server's list), also for the native Open Recent menu. */
export async function syncRecent() {
  try {
    const r = await api.get('/api/fs/recent');
    setState({ desktopRecent: r.recent });
    if (bridge && nativeProjects) bridge.setRecent(r.recent);
    return r.recent;
  } catch { return null; }
}

async function removeRecent(p) {
  try { await api.post('/api/fs/recent/remove', { path: p }); } catch (e) { errorToast(e); }
  syncRecent();
}

/** Open Recent: a repository that was moved or deleted is reported and can leave the list. */
async function openRecent(p) {
  try { await api.get('/api/fs/resolve', { repo: p }); } catch (e) {
    showProblem({
      title: t('This repository was moved or deleted'),
      body: e.message,
      paths: [[t('Repository'), p]],
      actions: [{ label: t('Remove from Recent'), id: 'remove-recent', primary: true, run: () => removeRecent(p) }],
    });
    return;
  }
  await openRepo(p);
}

/** Electron Local's home screen: the system's folder dialogs instead of the repository browser. */
export function DesktopHome() {
  const recent = useStore((s) => s.desktopRecent || null);
  const linkError = useStore((s) => s.deepLinkError || null);
  useEffect(() => { syncRecent(); }, []);
  const run = (action) => bridge.run(action);
  const menu = (ev, p) => {
    ev.preventDefault();
    openContextMenu(ev, [
      { label: t('Open'), onClick: () => openRecent(p) },
      { label: t('Create Project Entry…'), action: 'create-entry', onClick: () => openEntryDialog({ repo: p }) },
      { sep: true },
      { label: t('Remove from Recent'), action: 'remove-recent', onClick: () => removeRecent(p) },
    ], { label: base(p) });
  };
  return (
    <div class="home-browser desktop-home" data-desktop-home>
      <div class="desktop-home-inner">
        <h2>{t('Open a project')}</h2>
        <div class="desktop-actions" role="toolbar" aria-label={t('Projects')}>
          <button class="btn primary" data-action="open-folder" onClick={() => run('openFolder')}><IconFolder size={16} /> {t('Open Repository or Folder…')}</button>
          <button class="btn" data-action="open-entry" onClick={() => run('openEntry')}><IconFile size={16} /> {t('Open Project Entry…')}</button>
          <button class="btn" data-action="new-repo" onClick={() => run('newRepo')}><IconPlus size={16} /> {t('New Git Repository…')}</button>
          <button class="btn" data-action="create-entry" onClick={() => openEntryDialog()}><IconRepo size={16} /> {t('Create Project Entry…')}</button>
        </div>
        {linkError && <div class="file-banner warn deep-link-error" role="alert">{linkError} <button class="btn icon tiny" aria-label={t('Dismiss')} onClick={() => setState({ deepLinkError: null })}>×</button></div>}
        <div class="section-label"><IconRecent size={14} /> {t('Recently opened Git repositories')}</div>
        <div class="desktop-recent" aria-label={t('Recently opened Git repositories')}>
          {recent && !recent.length && <p class="muted small">{t('No repositories opened yet.')}</p>}
          {(recent || []).map((p) => (
            <div key={p} class="desktop-recent-row" data-repo={p} onContextMenu={(ev) => menu(ev, p)}>
              <button class="desktop-recent-main" title={p} onClick={() => openRecent(p)}><IconRepo size={16} /><span class="tree-name">{base(p)}</span><span class="muted small ellipsis">{p}</span></button>
              <button class="btn icon" aria-label={t('More actions for {n}', { n: base(p) })} onClick={(ev) => menu(ev, p)}><IconMore size={16} /></button>
            </div>
          ))}
          {recent && recent.length > 0 && <button class="btn ghost small" data-action="clear-recent" onClick={async () => { await api.post('/api/fs/recent/clear', {}); syncRecent(); }}>{t('Clear Recent Projects')}</button>}
        </div>
        <p class="muted small">{t('You can also drop a repository folder or a .webaitex project entry on this window, or on the app’s icon where the system supports it.')}</p>
        <p class="muted small">{t('Inside a repository, its file tree works as before.')}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Electron Remote: paired folders.

/** The server's starting directory (the proposed paired root). */
const serverRoot = () => api.get('/api/fs/root').then((r) => r.root);

/** Open the pairing dialog; `retry` (a local path) opens again once paired. */
export async function openPairing({ retry = null } = {}) {
  let root = null;
  try { root = await serverRoot(); } catch (e) { errorToast(e); return; }
  const m = await bridge.mapping();
  setState({ pairingDialog: { root, mapping: m.mapping, retry, at: Date.now() } });
}

function PairingDialog() {
  const d = useStore((s) => s.pairingDialog || null);
  return d ? <PairingForm key={d.at} d={d} /> : null;
}

function PairingForm({ d }) {
  const [local, setLocal] = useState(d.mapping ? d.mapping.localRoot : null);
  const [error, setError] = useState(null);
  const close = () => setState({ pairingDialog: null });
  const choose = async () => {
    const r = await bridge.pickDirectory({ purpose: 'pair', root: d.root, defaultPath: local || undefined });
    if (r) setLocal(r.native);
  };
  const save = async () => {
    try {
      await bridge.setMapping({ remoteRoot: d.root, localRoot: local });
      close();
      toast(t('{a} is now paired with {b}', { a: local, b: d.root }));
      if (d.retry) bridge.openPath(d.retry);
    } catch (e) { setError(e.message); }
  };
  const later = async () => { if (!d.mapping) await bridge.dismissPairing(); close(); };
  const changed = d.mapping && d.mapping.remoteRoot !== d.root;
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal wide pairing-dialog" role="dialog" aria-modal="true" aria-label={t('Paired folders')}>
        <div class="modal-title">{t('Paired folders')}</div>
        <p class="muted small">{t('If you keep this server’s files in sync with a folder on this computer, pair the two folders once. Folders and .webaitex entries that you then open on this computer (double-click, drag and drop, the File menu or the file manager) open the same project on the server.')}</p>
        <div class="problem-path"><span class="muted small">{t('Server folder (the repository browser’s starting directory)')}</span><code data-remote-root>{d.root}</code></div>
        {changed && <div class="file-banner warn">{t('The server’s starting directory changed. It was {p} when you paired the folders.', { p: d.mapping.remoteRoot })}</div>}
        <div class="problem-path"><span class="muted small">{t('Folder on this computer')}</span>{local ? <code data-local-root>{local}</code> : <span class="muted">{t('not chosen')}</span>}</div>
        <div><button class="btn small" data-action="choose-local-root" onClick={choose}>{t('Choose…')}</button></div>
        <p class="muted small">{t('WebAiTeX does not sync files. The pairing is saved on this computer for this server only; the starting directory still only sets where the repository browser starts.')}</p>
        {error && <div class="file-banner warn" role="alert">{error}</div>}
        <div class="modal-actions">
          {d.mapping
            ? <button class="btn danger" data-action="remove-pairing" onClick={async () => { await bridge.removeMapping(); close(); }}>{t('Remove pairing')}</button>
            : <button class="btn" data-action="pair-later" onClick={later}>{t('Not now')}</button>}
          <button class="btn" onClick={close}>{t('Cancel')}</button>
          <button class="btn primary" data-action="save-pairing" disabled={!local} onClick={save}>{t('Save')}</button>
        </div>
      </div>
    </div>
  );
}

/** A folder or entry on this computer (Remote): open its project on the server through the pairing. */
async function openMapped(req) {
  const review = { label: t('Review pairing'), id: 'review-pairing', run: () => openPairing({ retry: req.native }) };
  const browse = (dir) => ({ label: t('Browse the server'), id: 'browse-server', run: () => browseServer(dir || req.remoteRoot) });
  let root;
  try { root = await serverRoot(); } catch (e) { errorToast(e); return; }
  if (root !== req.remoteRoot) {
    showProblem({
      title: t('The server’s starting directory changed'),
      body: t('The pairing uses the server folder from when it was set up. Review the pairing, or browse the server.'),
      paths: [[t('Paired server folder'), req.remoteRoot], [t('Current starting directory'), root], [t('Folder on this computer'), req.localRepo]],
      actions: [browse(root), { ...review, primary: true }],
    });
    return;
  }
  let r;
  try { r = await api.get('/api/fs/resolve', { repo: req.rel, base: req.remoteRoot, ...(req.open ? { file: req.open } : {}) }); } catch (e) {
    const d = e.data || {};
    showProblem({
      title: d.reason === 'not-repo' ? t('This folder on the server is not a Git repository') : t('This project was not found on the server'),
      body: d.reason === 'not-repo' ? null : t('It may not have synced yet, it may have moved, or the pairing may not match.'),
      paths: [[t('Folder on this computer'), req.localRepo], [t('Folder on the server'), d.path || `${req.remoteRoot}/${req.rel}`]],
      actions: [browse(d.path ? parentOf(d.path) : req.remoteRoot), review],
    });
    return;
  }
  await openResolved(r);
}

function mappedProblem(req) {
  if (req.reason === 'no-mapping') { openPairing({ retry: req.native }); return; }
  const review = { label: t('Review pairing'), id: 'review-pairing', primary: true, run: () => openPairing({ retry: req.native }) };
  const browse = { label: t('Browse the server'), id: 'browse-server', run: () => browseServer(req.remoteRoot) };
  if (req.reason === 'outside-mapping') {
    showProblem({
      title: t('This folder is outside the paired folder'),
      body: t('Only folders and entries inside the paired folder can be opened on the server.'),
      paths: [[t('Target'), req.localRepo || req.native], [t('Paired folder on this computer'), req.localRoot], [t('Paired server folder'), req.remoteRoot]],
      actions: [browse, review],
    });
    return;
  }
  showProblem({ title: t('This project entry cannot be opened'), body: entryReasons()[req.reason] || req.reason, paths: [[t('Project entry'), req.native]] });
}

// ---------------------------------------------------------------------------
// Requests from the desktop app.

function systemProblem(req) {
  const body = {
    missing: t('It no longer exists.'),
    unsupported: t('Open a folder or a .webaitex project entry.'),
    unreachable: t('The WebAiTeX server cannot reach this location. On Windows, choose a folder on a drive or inside the WSL distribution that runs WebAiTeX.'),
  }[req.reason] || req.reason;
  showProblem({ title: t('This item cannot be opened'), body, paths: [[t('Path'), req.native]] });
}

async function handleRequest(req) {
  if (!req) return;
  if (req.kind === 'error') systemProblem(req);
  else if (req.kind === 'folder') await openLocalFolder(req);
  else if (req.kind === 'entry') await openLocalEntry(req);
  else if (req.kind === 'mapped') await openMapped(req);
  else if (req.kind === 'mapped-error') mappedProblem(req);
}

async function handleMenu(m) {
  if (m.action === 'new-repo') await newRepoAt(m);
  else if (m.action === 'create-entry') {
    const s = getState();
    openEntryDialog({ repo: s.repo && !s.repo.directoryOnly ? s.repo.path : null });
  } else if (m.action === 'open-recent') await openRecent(m.path);
  else if (m.action === 'clear-recent') { try { await api.post('/api/fs/recent/clear', {}); } catch (e) { errorToast(e); } syncRecent(); }
  else if (m.action === 'pairing') openPairing();
}

/** Dropping a folder or entry on the window (where no other part of the page takes the drop). */
function setupDrops() {
  const droppable = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files');
  window.addEventListener('dragover', (e) => {
    if (e.defaultPrevented || !droppable(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('drop', (e) => {
    if (e.defaultPrevented || !droppable(e)) return;
    e.preventDefault();
    const item = [...(e.dataTransfer.items || [])].find((i) => i.kind === 'file');
    const entry = item && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
    const f = e.dataTransfer.files[0];
    if (!f || !(entry ? entry.isDirectory || isEntryName(entry.name) : isEntryName(f.name))) {
      toast(t('Drop a folder or a .webaitex project entry to open it.'));
      return;
    }
    bridge.openDropped([f]);
  });
}

let started = false;
/** After sign-in: receive the desktop app's opens and menu actions (pending ones arrive now). */
export async function startDesktopProjects() {
  if (!bridge || started) return;
  started = true;
  setupDrops();
  await bridge.onProjects((msg) => {
    if (msg.type === 'open') handleRequest(msg.request).catch(errorToast);
    else if (msg.type === 'menu') handleMenu(msg).catch(errorToast);
  });
  if (nativeProjects) syncRecent();
  if (desktopEdition === 'remote') {
    // First connection to this server: offer to pair folders (once; Settings → Desktop app later).
    const m = await bridge.mapping();
    if (!m.mapping && !m.dismissed && !getState().pairingDialog) openPairing();
  }
}

/** The repository list changed (a repository opened): keep Open Recent current. */
export function DesktopProjects() {
  const repoPath = useStore((s) => (s.repo && !s.repo.directoryOnly ? s.repo.path : null));
  useEffect(() => { if (nativeProjects && repoPath) syncRecent(); }, [repoPath]);
  return <><ProblemDialog /><EntryDialog /><NewRepoDialog />{bridge && desktopEdition === 'remote' && <PairingDialog />}</>;
}

// ---------------------------------------------------------------------------
// Settings → Desktop app.

export function DesktopSettings() {
  const [ig, setIg] = useState(null);
  const [m, setM] = useState(null);
  const pairing = useStore((s) => s.pairingDialog);
  useEffect(() => { bridge.integration().then(setIg).catch(() => setIg(null)); }, []);
  useEffect(() => { if (desktopEdition === 'remote') bridge.mapping().then(setM).catch(() => {}); }, [pairing]);
  const fm = bridge.platform === 'darwin' ? t('Finder (a Quick Action)') : bridge.platform === 'win32' ? t('File Explorer (the folder context menu)') : t('the file manager (Nautilus scripts, Dolphin and Nemo)');
  return (
    <div class="desktop-settings">
      {desktopEdition === 'remote' && (
        <section id="paired-folders">
          <h4>{t('Paired folders')}</h4>
          {m && m.mapping ? (
            <>
              <div class="problem-path"><span class="muted small">{t('Server folder')}</span><code>{m.mapping.remoteRoot}</code></div>
              <div class="problem-path"><span class="muted small">{t('Folder on this computer')}</span><code>{m.mapping.localRoot}</code></div>
            </>
          ) : <p class="muted small">{t('No folders are paired with this server.')}</p>}
          <button class="btn small" data-action="edit-pairing" onClick={() => openPairing()}>{m && m.mapping ? t('Change…') : t('Pair folders…')}</button>
        </section>
      )}
      <section id="file-manager">
        <h4>{t('Open in WebAiTeX')}</h4>
        <p class="muted small">{t('Adds “Open in WebAiTeX” for folders and .webaitex entries to {fm}. Folders still open as before by default.', { fm })}</p>
        {ig && !ig.available && <p class="muted small">{t('Available in the packaged app only.')}</p>}
        <label class="check"><input type="checkbox" data-action="file-manager" disabled={!ig || !ig.available} checked={!!(ig && ig.installed)}
          onChange={async (e) => { const on = e.currentTarget.checked; try { setIg(await bridge.setIntegration(on)); } catch (err) { errorToast(err); } }} /> {t('Show “Open in WebAiTeX” in the file manager')}</label>
      </section>
    </div>
  );
}
