// The Repositories screen's "Recent" tool panel: what was opened last above
// (the filter files of the Projects view, then the repositories), and below a folder tree for navigation that follows the
// main file browser's shown folder (store.browserPath) both ways. The tree's
// folders accept the browser's drag-and-drop moves and files from the
// computer (dragmove.js).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState } from '../store.js';
import { t, fmtOpened, uiLocale } from '../i18n.js';
import { copyText } from '../actions.js';
import { pathsText } from '../copypath.js';
import { openContextMenu } from '../components/ContextMenu.jsx';
import { openGesture, crumbs } from './core.js';
import { dropTargetProps } from './dragmove.js';
import { IconRepo, IconFolder, IconFilter, IconChevronRight, IconChevronDown, IconMore } from '../components/icons.jsx';
import { hint } from '../hint.js';
import { clickTip } from '../prefs.js';
import { openRecent, projectMenu, removeRecent, showInFolders } from '../components/Projects.jsx';
import { ENTRY_EXT } from '../../shared/links.js';

const browse = (p) => setState({ browserPath: p });

const recentMenu = (ev, r) => projectMenu(ev, { path: r }, { open: () => openGesture(r).onClick({ button: 0, stopPropagation() {}, preventDefault() {} }), remove: () => removeRecent(r) });

/** A filter file's name, as its row shows it. */
export const filterName = (p) => p.split('/').pop().slice(0, -ENTRY_EXT.length) || p.split('/').pop();
/** The menu of a filter file under Recently opened. */
export function filterMenu(ev, p) {
  ev.preventDefault();
  openContextMenu(ev, [
    { label: t('Open'), action: 'open-filter', onClick: () => openRecent(p) },
    { label: t('Show in file browser'), action: 'show-in-folders', onClick: () => showInFolders(p.slice(0, p.lastIndexOf('/')) || '/') },
    { label: t('Copy path'), action: 'copy-path', onClick: () => copyText(pathsText([p])) },
    { sep: true },
    { label: t('Remove from recently opened'), action: 'remove-recent', danger: true, title: t('Only this history entry goes; the file stays'), onClick: () => removeRecent(p) },
  ], { label: filterName(p) });
}

export function RecentPanel() {
  const recent = useStore((s) => s.browserRecent || []);
  const opened = useStore((s) => s.browserRecentOpened || {});
  const filters = useStore((s) => s.recentFilters || []);
  const time = (ms) => <span class="muted small recent-time" data-recent-time title={ms ? new Date(ms).toLocaleString(uiLocale()) : ''}>{fmtOpened(ms)}</span>;
  return (
    <div class="panel recent-panel" data-panel="recent">
      <div class="panel-title">{t('Recently opened')}</div>
      <div class="recent-list" aria-label={t('Recently opened')}>
        {!recent.length && !filters.length && <p class="muted small pad">{t('Nothing opened yet.')}</p>}
        {filters.map((f) => (
          <div key={f.path} class="hb-recent-row tree-row" data-filter={f.path} onContextMenu={(ev) => filterMenu(ev, f.path)}>
            <button class="hb-recent-open" title={f.path} onClick={() => openRecent(f.path)}><IconFilter size={16} /><span class="tree-name">{filterName(f.path)}</span></button>
            {time(f.opened)}
            <button class="btn icon tiny" data-action="recent-more" aria-label={t('More actions for {n}', { n: filterName(f.path) })} onClick={(ev) => { ev.stopPropagation(); filterMenu(ev, f.path); }}><IconMore size={15} /></button>
          </div>
        ))}
        {recent.map((r) => (
          // The name opens the workbench; the time is when it was last opened; ⋯ is its menu.
          <div key={r} class="hb-recent-row tree-row" data-repo={r} onContextMenu={(ev) => recentMenu(ev, r)}>
            <button class="hb-recent-open" {...hint(`${r}\n${clickTip(t('open the workbench'), t('open the repository menu'), t('open it in a new window'))}`)} {...openGesture(r)}>
              <IconRepo size={16} /><span class="tree-name">{r.split('/').pop()}</span>
            </button>
            {time(opened[r])}
            <button class="btn icon tiny" data-action="recent-more" aria-label={t('More actions for {n}', { n: r.split('/').pop() })} onClick={(ev) => { ev.stopPropagation(); recentMenu(ev, r); }}><IconMore size={15} /></button>
          </div>
        ))}
      </div>
      <div class="section-label recent-tree-label">{t('Folders')}</div>
      <DirTree />
    </div>
  );
}

/** Folders from the file browser root down, expanded along the shown folder. */
function DirTree() {
  const current = useStore((s) => s.browserPath || null);
  const root = useStore((s) => s.browserRoot || '/');
  const version = useStore((s) => s.browserVersion || 0);
  const [dirs, setDirs] = useState({}); // path -> [{ name, path, isRepo }] | 'loading' | 'error'
  const [open, setOpen] = useState(() => new Set());
  const box = useRef();
  const base = current && (current === root || current.startsWith(root === '/' ? '/' : `${root}/`)) ? root : '/';
  const load = async (p, force = false) => {
    if (!force && dirs[p] && dirs[p] !== 'error') return;
    setDirs((d) => ({ ...d, [p]: d[p] && d[p] !== 'error' ? d[p] : 'loading' }));
    try {
      const r = await api.get('/api/fs/list', { path: p });
      setDirs((d) => ({ ...d, [p]: r.entries.filter((e) => e.isDir).map((e) => ({ name: e.name, path: e.path, isRepo: e.isRepo })) }));
    } catch { setDirs((d) => ({ ...d, [p]: 'error' })); }
  };
  // Follow the shown folder: expand its ancestors and reveal its row.
  useEffect(() => {
    if (!current) return;
    const chain = crumbs(current).map((c) => c.path).filter((p) => p === base || p.startsWith(base === '/' ? '/' : `${base}/`));
    setOpen((o) => { const n = new Set(o); for (const p of chain) n.add(p); return n; });
    for (const p of chain) load(p);
  }, [current, base]);
  // Moves and other changes: reload the loaded folders.
  useEffect(() => { if (version) for (const p of Object.keys(dirs)) load(p, true); }, [version]);
  useEffect(() => {
    const el = box.current && current && box.current.querySelector(`.dir-row[data-dir-path="${CSS.escape(current)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [current, dirs]);
  const toggle = (p) => {
    setOpen((o) => { const n = new Set(o); if (n.has(p)) n.delete(p); else { n.add(p); load(p); } return n; });
  };
  const row = (node, depth) => {
    const isOpen = open.has(node.path);
    const kids = dirs[node.path];
    return (
      <div key={node.path} role="treeitem" aria-expanded={isOpen}>
        <div class={`dir-row tree-row ${current === node.path ? 'current' : ''}`} data-dir-path={node.path} style={{ paddingLeft: `${6 + depth * 14}px` }} title={node.path}
          onClick={() => browse(node.path)} {...dropTargetProps(node.path, { files: true })}
          onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); openContextMenu(ev, [{ label: t('Copy path'), action: 'copy-path', onClick: () => copyText(pathsText([node.path])) }], { label: node.name }); }}>
          <button class="dir-twisty" aria-label={isOpen ? t('Collapse') : t('Expand')} onClick={(e) => { e.stopPropagation(); toggle(node.path); }}>
            {isOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
          </button>
          {node.isRepo ? <IconRepo size={15} /> : <IconFolder size={15} class="folder-icon" />}
          {/* A repository's name opens its workbench; a folder's browses it (the row). */}
          {node.isRepo
            ? <span class="tree-name dir-open-repo" data-action="open-repo" role="button" {...openGesture(node.path)}>{node.name}</span>
            : <span class="tree-name">{node.name}</span>}
        </div>
        {isOpen && Array.isArray(kids) && <div role="group">{kids.map((k) => row(k, depth + 1))}</div>}
        {isOpen && kids === 'loading' && <div class="muted small" style={{ paddingLeft: `${26 + depth * 14}px` }}>{t('Loading…')}</div>}
      </div>
    );
  };
  return (
    <div class="dir-tree" role="tree" aria-label={t('Folders')} ref={box}>
      {row({ name: base === '/' ? '/' : base.split('/').pop(), path: base, isRepo: false }, 0)}
    </div>
  );
}
