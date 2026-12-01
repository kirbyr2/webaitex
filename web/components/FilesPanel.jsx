// Files: the repository file tree (the browser before a repository is open
// is web/repository-browser/).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { openContextMenu } from './ContextMenu.jsx';
import { uploadAll } from '../repository-browser/transfer.jsx';
import { copyDirectLink, fmtTime, useSortRule, sortEntries, sortLabel, openSortMenu } from '../repository-browser/core.js';
import { openShareDialog } from './ShareDialog.jsx';
import { openEntryDialog, isEntryName, openEntryFile } from './Projects.jsx';
import { useStore, setState, getState } from '../store.js';
import { t, fmtAgo } from '../i18n.js';
import { openRepo, openDirectoryWorkspace, closeRepo, resetWorkspace, openPath, promptText, confirmDialog, errorToast, toast, showDialog, scheduleWorkspaceSave, downloadRepoFile, REPO_FILES_MIME } from '../actions.js';
import {
  IconFolder, IconFile, IconChevronRight, IconChevronDown, IconChevronLeft, IconUpload, IconSort, IconNewFolder, IconRefresh, IconRepo, IconPdf, IconLink, IconPlus, IconCodex, IconClaude,
} from './icons.jsx';

// ---------------------------------------------------------------------------
// Uploads with conflict handling (shared by Upload Files and paste).

/** Upload into a repository folder (relative); shares the conflict handling of the repository browser. */
const uploadFiles = (dir, files) => uploadAll(files, (p, file) => api.upload({ repo: getState().repo.path, dir: p.sub ? `${dir === '.' ? '' : `${dir}/`}${p.sub}` : dir, name: p.name, conflict: p.conflict }, file), { where: dir === '.' ? t('the repository root') : dir });

// ---------------------------------------------------------------------------
// File tree.

function TreeDir({ dir, depth, version }) {
  const repo = useStore((s) => s.repo);
  const expanded = useStore((s) => (s.expandedDirs || {})[dir] || dir === '.');
  const selectedDir = useStore((s) => s.selectedDir || '.');
  const selectedFile = useStore((s) => s.selectedFile);
  const activePath = useStore((s) => { const tb = (s.tabs || []).find((x) => x.id === s.activeTabId); return tb ? (tb.texFile || tb.path || tb.root) : null; });
  const [listed, setEntries] = useState(null);
  // Siblings sort at each level (folders first) by this browser's rule.
  const rule = useSortRule('tree');
  const entries = listed && sortEntries(listed, rule);
  useEffect(() => {
    if (!expanded) return;
    api.get('/api/repo/tree', { repo: repo.path, dir }).then((r) => setEntries(r.entries)).catch(() => setEntries([]));
  }, [expanded, version, dir]);
  if (!expanded) return null;
  if (!entries) return <div class="tree-row muted small" style={{ paddingLeft: `${12 + depth * 14}px` }}>{t('Loading…')}</div>;
  return (
    <>
      {entries.map((e) => {
        const isOpen = (getState().expandedDirs || {})[e.path];
        if (e.isDir) {
          return (
            <div key={e.path}>
              <div class={`tree-row ${selectedDir === e.path ? 'sel-dir' : ''}`} style={{ paddingLeft: `${4 + depth * 14}px` }}
                onClick={() => { setState((s) => ({ selectedDir: e.path, selectedFile: null, expandedDirs: { ...s.expandedDirs, [e.path]: !isOpen } })); scheduleWorkspaceSave(); }}
                onContextMenu={(ev) => { ev.preventDefault(); setState({ selectedDir: e.path, treeMenu: { x: ev.clientX, y: ev.clientY, entry: e } }); }}>
                {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                <IconFolder size={16} class="folder-icon" />
                <span class="tree-name">{e.name}</span>
                {e.link && <IconLink size={12} class="muted" title={e.link} />}
                <span class="tree-time" title={fmtTime(e.mtime)}>{fmtAgo(e.mtime)}</span>
              </div>
              <TreeDir dir={e.path} depth={depth + 1} version={version} />
            </div>
          );
        }
        const isPdf = e.name.toLowerCase().endsWith('.pdf');
        return (
          <div key={e.path} data-path={e.path} class={`tree-row file ${activePath === e.path || selectedFile === e.path ? 'sel' : ''}`} style={{ paddingLeft: `${22 + depth * 14}px` }}
            draggable
            onDragStart={(ev) => { ev.dataTransfer.effectAllowed = 'copy'; ev.dataTransfer.setData(REPO_FILES_MIME, JSON.stringify([e.path])); ev.dataTransfer.setData('text/plain', e.path); }}
            onClick={() => { const parent = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '.'; setState({ selectedDir: parent, selectedFile: e.path }); openPath(e.path); }}
            onContextMenu={(ev) => { ev.preventDefault(); setState({ selectedFile: e.path, treeMenu: { x: ev.clientX, y: ev.clientY, entry: e } }); }}
            title={e.link ? `${e.path} → ${e.link}` : e.path}>
            {isPdf ? <IconPdf size={16} /> : <IconFile size={16} />}
            <span class="tree-name">{e.name}</span>
            {e.link && <span class="link-badge" title={e.link}><IconLink size={12} />{e.writable === false ? t('read-only') : ''}</span>}
            <span class="tree-time" title={fmtTime(e.mtime)}>{fmtAgo(e.mtime)}</span>
          </div>
        );
      })}
      {!entries.length && depth > 0 && <div class="tree-row muted small" style={{ paddingLeft: `${22 + depth * 14}px` }}>{t('(empty)')}</div>}
    </>
  );
}

function TreeMenu() {
  const menu = useStore((s) => s.treeMenu);
  const repo = useStore((s) => s.repo);
  useEffect(() => {
    if (!menu) return undefined;
    const h = () => setState({ treeMenu: null });
    setTimeout(() => document.addEventListener('click', h, { once: true }), 0);
    return () => document.removeEventListener('click', h);
  }, [menu]);
  if (!menu) return null;
  const e = menu.entry;
  const dir = e.isDir ? e.path : (e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '.');
  const rename = async () => {
    const name = await promptText(t('Rename'), e.name);
    if (!name || name === e.name) return;
    const to = (e.path.includes('/') ? `${e.path.slice(0, e.path.lastIndexOf('/'))}/` : '') + name;
    try { await api.post('/api/repo/rename', { repo: repo.path, from: e.path, to }); } catch (err) { errorToast(err); }
  };
  const del = async () => {
    if (!(await confirmDialog(t('Delete'), t('Delete {p}? This cannot be undone.', { p: e.path }), { okLabel: t('Delete') }))) return;
    try { await api.post('/api/repo/delete', { repo: repo.path, path: e.path }); } catch (err) { errorToast(err); }
  };
  return (
    <div class="menu ctx" style={{ left: `${menu.x}px`, top: `${menu.y}px` }}>
      <button class="menu-item" onClick={() => newEntry(dir, 'file')}>{t('New File…')}</button>
      <button class="menu-item" onClick={() => newEntry(dir, 'dir')}>{t('New Folder…')}</button>
      <button class="menu-item" onClick={() => newTexFile(dir)}>{t('New TeX File…')}</button>
      <div class="menu-sep" />
      {!e.isDir && <button class="menu-item" onClick={() => downloadRepoFile(e.path)}>{t('Download to device')}</button>}
      {!e.isDir && <button class="menu-item" data-action="copy-direct-link" onClick={() => copyDirectLink(repo.path, e.path)}>{t('Copy direct link')}</button>}
      {!e.isDir && <button class="menu-item" data-action="share-file" onClick={() => openShareDialog({ repo: repo.path, path: e.path })}>{t('Share file…')}</button>}
      {!e.isDir && !isEntryName(e.name) && <button class="menu-item" data-action="create-file-entry" onClick={() => openEntryDialog({ repo: repo.path, file: e.path })}>{t('Create WebAiTeX Entry for This File…')}</button>}
      {!e.isDir && isEntryName(e.name) && <button class="menu-item" data-action="open-entry" onClick={() => openEntryFile(`${repo.path}/${e.path}`)}>{t('Open the project this entry names')}</button>}
      {e.isDir && <button class="menu-item" data-action="create-entry" onClick={() => openEntryDialog({ repo: repo.path })}>{t('Create Project Entry…')}</button>}
      <div class="menu-sep" />
      <button class="menu-item" onClick={rename}>{t('Rename…')}</button>
      <button class="menu-item danger" onClick={del}>{t('Delete')}</button>
    </div>
  );
}

function fileDefaults() {
  const st = getState().settings || {};
  const nt = st.newTexDefaults || {};
  return { texEncoding: nt.encoding || 'UTF-8', engine: nt.engine || 'project', mdEncoding: st.mdEncoding || 'UTF-8' };
}

/** New File / New TeX File: a .tex name offers encoding and engine (Settings → LaTeX defaults). */
async function newFile(dir, { tex = false } = {}) {
  const where = dir === '.' ? t('the repository root') : dir;
  const r = await showDialog({ kind: 'newfile', tex, title: tex ? t('New TeX file in {d}', { d: where }) : t('New file in {d}', { d: where }), placeholder: tex ? 'paper.tex' : t('File name'), okLabel: t('Create'), defaults: fileDefaults() });
  if (!r || !r.name) return;
  let name = r.name;
  if (tex && !name.toLowerCase().endsWith('.tex')) name += '.tex';
  const path = dir === '.' ? name : `${dir}/${name}`;
  try {
    const body = { repo: getState().repo.path, path, type: 'file', content: '' };
    if (r.encoding) body.encoding = r.encoding;
    if (r.tex) body.engine = r.engine || 'project';
    await api.post('/api/repo/create', body);
    setState((s) => ({ expandedDirs: { ...s.expandedDirs, [dir]: true } }));
    await openPath(path, r.tex ? { view: 'tex' } : {});
  } catch (e) { errorToast(e); }
}

async function newEntry(dir, type) {
  if (type !== 'dir') { await newFile(dir); return; }
  const name = await promptText(t('New folder'), '', { placeholder: t('Folder name') });
  if (!name) return;
  const path = dir === '.' ? name : `${dir}/${name}`;
  try {
    await api.post('/api/repo/create', { repo: getState().repo.path, path, type });
    setState((s) => ({ expandedDirs: { ...s.expandedDirs, [path]: true }, selectedDir: path }));
  } catch (e) { errorToast(e); }
}

const newTexFile = (dir) => newFile(dir, { tex: true });

export function FileTree() {
  const repo = useStore((s) => s.repo);
  const version = useStore((s) => s.treeVersion || 0);
  const selectedDir = useStore((s) => s.selectedDir || '.');
  const rule = useSortRule('tree');
  const fileRef = useRef();
  const reveal = useStore((s) => s.revealFile);
  const treeRef = useRef();
  // "Reveal in file tree": scroll to the row once its folders have loaded.
  useEffect(() => {
    if (!reveal) return undefined;
    let tries = 0;
    const h = setInterval(() => {
      const row = treeRef.current && [...treeRef.current.querySelectorAll('.tree-row.file')].find((r) => r.dataset.path === reveal.path);
      if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1200); clearInterval(h); }
      else if ((tries += 1) > 40) clearInterval(h);
    }, 50);
    return () => clearInterval(h);
  }, [reveal && reveal.at]);

  const onPaste = async (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    e.preventDefault();
    if (files.length) { await uploadFiles(selectedDir, files); return; }
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    const ok = await confirmDialog(t('No files on the clipboard'), text ? t('The clipboard contains only a path or text (“{x}”), not readable files. Choose files to upload instead?', { x: text.slice(0, 80) }) : t('The clipboard has no readable files. Choose files to upload instead?'), { okLabel: t('Choose files…') });
    if (ok) fileRef.current.click();
  };

  return (
    <div class="panel">
      <button class="back-link" onClick={closeRepo}><IconChevronLeft size={14} /> {t('Repositories')}</button>
      <div class="repo-title" title={repo.path} data-action="repo-name" onContextMenu={(e) => { e.preventDefault(); openContextMenu(e, [{ label: t('Copy direct link'), action: 'copy-direct-link', onClick: () => copyDirectLink(repo.path) }, { label: t('Back to repositories'), onClick: closeRepo }], { label: repo.name }); }}><IconFolder size={20} /> <span>{repo.name}</span></div>
      <div class="tree-actions">
        <button class="btn small" title={t('Upload files from this device into the selected folder')} onClick={() => fileRef.current.click()}><IconUpload size={15} /> {t('Upload Files')}</button>
        <span class="spacer" />
        <button class="btn icon" data-action="sort" aria-haspopup="menu" title={`${t('Sort')}: ${sortLabel(rule)}`} aria-label={`${t('Sort')}: ${sortLabel(rule)}`}
          onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); openSortMenu({ x: r.left, y: r.bottom + 4 }, 'tree', openContextMenu); }}><IconSort size={15} /></button>
        {/* New File (+): ordinary files and TeX files, in the selected folder. */}
        <button class="btn icon" data-action="new-file" aria-haspopup="menu" title={t('New file in the selected folder')} aria-label={t('New file')}
          onClick={(ev) => {
            const r = ev.currentTarget.getBoundingClientRect();
            openContextMenu({ x: r.left, y: r.bottom + 4 }, [
              { label: t('New File…'), action: 'new-plain-file', onClick: () => newEntry(selectedDir, 'file') },
              { label: t('New TeX File…'), action: 'new-tex-file', title: t('Create an empty .tex file in the selected folder'), onClick: () => newTexFile(selectedDir) },
            ], { label: t('New file') });
          }}><IconPlus size={15} /></button>
        <button class="btn icon" title={t('New folder in the selected folder')} aria-label={t('New folder')} onClick={() => newEntry(selectedDir, 'dir')}><IconNewFolder size={15} /></button>
        <button class="btn icon" title={t('Refresh the file tree')} aria-label={t('Refresh the file tree')} onClick={() => setState((s) => ({ treeVersion: (s.treeVersion || 0) + 1 }))}><IconRefresh size={15} /></button>
        <input ref={fileRef} type="file" multiple hidden onChange={async (e) => { const fl = [...e.currentTarget.files]; e.currentTarget.value = ''; await uploadFiles(selectedDir, fl); }} />
      </div>
      <div class="muted small target-dir">{t('Target folder:')} <code>{selectedDir === '.' ? '/' : selectedDir}</code></div>
      <div class="panel-body tree" ref={treeRef} tabIndex={0} onPaste={onPaste}
        onClick={(e) => { if (e.target === e.currentTarget) setState({ selectedDir: '.', selectedFile: null }); }}
        onContextMenu={(e) => {
          // Empty space: new files at the top level, and a project entry for the open repository.
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          openContextMenu(e, [
            { label: t('New File…'), action: 'new-plain-file', onClick: () => newEntry('.', 'file') },
            { label: t('New Folder…'), action: 'new-folder', onClick: () => newEntry('.', 'dir') },
            { sep: true },
            { label: t('Create Project Entry…'), action: 'create-entry', onClick: () => openEntryDialog({ repo: repo.path }) },
          ], { label: repo.name });
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={async (e) => { e.preventDefault(); if (e.dataTransfer.files.length) await uploadFiles(selectedDir, [...e.dataTransfer.files]); }}>
        <TreeDir dir="." depth={0} version={version} />
      </div>
      <TreeMenu />
    </div>
  );
}
