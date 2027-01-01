// The Projects view of the repository browser (update46): a table of every
// project below the shown folder, with Sort, Filter and Search above it as in
// Obsidian's databases, and the filter files. On a phone: two lines for each
// project, and the panels as wide as the screen. Its state: web/projects.js,
// the rules of filters and sorting: shared/projectfilter.js.
import { Component } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStore, setState } from '../store.js';
import { t, fmtOpened, uiLocale } from '../i18n.js';
import { openContextMenu } from '../components/ContextMenu.jsx';
import { openProject, projectMenu } from '../components/Projects.jsx';
import { repoTypeName } from '../repotype.js';
import { REPO_TYPES } from '../../shared/repotypes.js';
import { COLUMNS, MATCHES, OPERATORS, NEWEST_FIRST, cleanTag, conditions, pickProjects, tagCounts } from '../../shared/projectfilter.js';
import { browserView, showBrowserView, filterState, setFilter, filterChanged, useProjects, useKnownTags, saveTags, saveFilterFile, saveFilterAs } from '../projects.js';
import { openInNewWindow } from '../links.js';
import { useDirScroll } from './core.js';
import { NoAccess } from './NoAccess.jsx';
import { IconSearch, IconSort, IconFilter, IconRefresh, IconMore, IconClose, IconGrip } from '../components/icons.jsx';

export const columnName = (c) => ({ name: t('Name'), tags: t('Tags'), type: t('Type'), location: t('Location'), changed: t('Changed'), opened: t('Last opened') }[c]);
const operatorName = (op) => ({
  contains: t('contains'), 'does not contain': t('does not contain'), is: t('is'), 'is not': t('is not'), 'is empty': t('is empty'), 'is not empty': t('is not empty'),
  'within days': t('within the last'), 'not within days': t('not within the last'),
}[op]);
const matchName = (m) => ({ all: t('All of the following are true'), any: t('Any of the following are true'), none: t('None of the following are true') }[m]);
const isTime = (c) => c === 'changed' || c === 'opened';
const dirName = (c, dir) => (isTime(c) ? (dir === 'desc' ? t('Newest first') : t('Oldest first')) : dir === 'desc' ? t('Descending') : t('Ascending'));
const exact = (ms) => (ms ? new Date(ms).toLocaleString(uiLocale()) : undefined);

/** Folders | Projects, at the right end of the path. */
export function ViewSwitch() {
  const view = useStore(browserView);
  return (
    <div class="seg small browser-view" role="radiogroup" aria-label={t('View')}>
      {[['folders', t('Folders')], ['projects', t('Projects')]].map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={view === v} class={view === v ? 'on' : ''} data-browser-view={v} onClick={() => showBrowserView(v)}>{label}</button>
      ))}
    </div>
  );
}

/** A panel below its button: a click beside it or Esc closes it. */
function Panel({ name, label, onClose, children }) {
  const ref = useRef();
  useEffect(() => {
    const out = (e) => { if (!ref.current.contains(e.target) && !e.target.closest(`[data-panel-of="${name}"]`)) onClose(); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', out, true);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', esc, true); };
  }, []);
  return <div class="pj-panel" ref={ref} role="dialog" aria-label={label} data-pj-panel={name}>{children}</div>;
}

const Choice = ({ value, options, onChange, label, className = '' }) => (
  <select class={className} aria-label={label} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
    {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
  </select>
);

/** Filter: one condition on each line. A line that isn't filled in yet doesn't count. */
function FilterPanel({ projects, onClose }) {
  const f = useStore(filterState);
  const tags = tagCounts(projects);
  const set = (i, c) => setFilter({ filters: f.filters.map((x, j) => (j === i ? c : x)) });
  const value = (c, i) => {
    const [column, op, v] = c;
    const put = (x) => set(i, [column, op, x]);
    if (op === 'is empty' || op === 'is not empty') return <span class="pj-value" />;
    if (column === 'type') return <Choice className="pj-value" label={t('Value')} value={v || ''} onChange={put} options={[['', t('Choose…')], ...REPO_TYPES.map((x) => [x, repoTypeName(x)])]} />;
    if (column === 'tags') {
      const known = tags.map(({ tag, n }) => [tag, `${tag} (${n})`]);
      return <Choice className="pj-value" label={t('Value')} value={v || ''} onChange={put} options={[['', t('Choose…')], ...known, ...(v && !known.some(([x]) => x === v) ? [[v, `${v} (0)`]] : [])]} />;
    }
    if (isTime(column)) return <span class="pj-value pj-days"><input type="number" min="1" step="1" aria-label={t('Days')} value={v ?? ''} onInput={(e) => put(e.currentTarget.value)} /> {t('days')}</span>;
    return <input class="pj-value" type="text" spellcheck={false} aria-label={t('Value')} value={v || ''} onInput={(e) => put(e.currentTarget.value)} />;
  };
  return (
    <Panel name="filter" label={t('Filter')} onClose={onClose}>
      <Choice className="pj-match" label={t('Conditions')} value={f.match} onChange={(match) => setFilter({ match })} options={MATCHES.map((m) => [m, matchName(m)])} />
      {f.filters.map((c, i) => (
        <div class="pj-line" key={i} data-condition={i}>
          <span class="pj-word muted small">{i ? (f.match === 'all' ? t('and') : t('or')) : ''}</span>
          <Choice className="pj-column" label={t('Column')} value={c[0]} onChange={(column) => set(i, [column, OPERATORS[column][0], ''])} options={COLUMNS.map((x) => [x, columnName(x)])} />
          <Choice className="pj-op" label={t('Comparison')} value={c[1]} onChange={(op) => set(i, [c[0], op, c[2]])} options={OPERATORS[c[0]].map((x) => [x, operatorName(x)])} />
          {value(c, i)}
          <button type="button" class="btn icon tiny" data-action="remove-condition" aria-label={t('Remove this condition')} title={t('Remove this condition')} onClick={() => setFilter({ filters: f.filters.filter((_, j) => j !== i) })}><IconClose size={13} /></button>
        </div>
      ))}
      <button type="button" class="link-btn pj-add" data-action="add-condition" onClick={() => setFilter({ filters: [...f.filters, ['tags', 'contains', '']] })}>+ {t('Add a condition')}</button>
    </Panel>
  );
}

/** Sort: one rule on each line; the handle moves it, the arrow reverses it. */
function SortPanel({ onClose }) {
  const { sort } = useStore(filterState);
  const list = useRef();
  const [dragged, setDragged] = useState(null);
  const free = COLUMNS.filter((c) => !sort.some((r) => r[0] === c));
  const set = (i, r) => setFilter({ sort: sort.map((x, j) => (j === i ? r : x)) });
  const move = (from, to) => { const next = [...sort]; next.splice(to, 0, ...next.splice(from, 1)); setFilter({ sort: next }); };
  const drag = (e, i) => {
    if (e.button) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    let at = i;
    setDragged(at);
    const over = (ev) => {
      const rows = [...list.current.children].map((el) => el.getBoundingClientRect());
      const to = rows.findIndex((r) => ev.clientY < r.bottom);
      const next = to < 0 ? rows.length - 1 : to;
      if (next === at) return;
      const cur = filterState().sort;
      const order = [...cur];
      order.splice(next, 0, ...order.splice(at, 1));
      at = next;
      setDragged(at);
      setFilter({ sort: order });
    };
    const el = e.currentTarget;
    const end = () => { el.removeEventListener('pointermove', over); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); setDragged(null); };
    el.addEventListener('pointermove', over);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  return (
    <Panel name="sort" label={t('Sort')} onClose={onClose}>
      <div class="pj-lines" ref={list}>
        {sort.map(([column, dir], i) => (
          <div class={`pj-line ${dragged === i ? 'dragged' : ''}`} key={column} data-rule={column}>
            <span class="pj-grip" role="button" tabIndex={0} aria-label={t('Move this rule')} title={t('Drag to change the order')} onPointerDown={(e) => drag(e, i)}
              onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d && sort[i + d]) { e.preventDefault(); move(i, i + d); } }}><IconGrip size={14} /></span>
            <Choice className="pj-column" label={t('Column')} value={column} onChange={(c) => set(i, [c, isTime(c) ? 'desc' : 'asc'])} options={COLUMNS.filter((c) => c === column || free.includes(c)).map((c) => [c, columnName(c)])} />
            <button type="button" class="btn small pj-dir" data-action="reverse-rule" title={t('Reverse')} onClick={() => set(i, [column, dir === 'desc' ? 'asc' : 'desc'])}>{dir === 'desc' ? '↓' : '↑'} {dirName(column, dir)}</button>
            <span class="spacer" />
            {sort.length > 1 && <button type="button" class="btn icon tiny" data-action="remove-rule" aria-label={t('Remove this rule')} title={t('Remove this rule')} onClick={() => setFilter({ sort: sort.filter((_, j) => j !== i) })}><IconClose size={13} /></button>}
          </div>
        ))}
      </div>
      {free.length > 0 && <button type="button" class="link-btn pj-add" data-action="add-rule" onClick={() => setFilter({ sort: [...sort, [free[0], isTime(free[0]) ? 'desc' : 'asc']] })}>+ {t('Add a rule')}</button>}
    </Panel>
  );
}

const sortIsPlain = (sort) => JSON.stringify(sort) === JSON.stringify(NEWEST_FIRST);

/** What stands above the table: the number, the open file, Sort, Filter, Search and saving. `phone`: icons. */
function Bar({ dir, projects, shown, looking, refresh, phone }) {
  const f = useStore(filterState);
  const [panel, setPanel] = useState(null);
  const [searching, setSearching] = useState(!!f.query);
  const input = useRef();
  const field = useRef();
  const count = conditions(f.filters).length;
  const limited = count > 0 || !!f.query.trim();
  const n = projects ? projects.length : 0;
  const toggle = (p) => setPanel((x) => (x === p ? null : p));
  const noSearch = () => { setSearching(false); setFilter({ query: '' }); };
  const lit = (on) => (on ? 'lit' : '');
  const text = (x) => (phone ? null : x);
  const changed = filterChanged(f);
  return (
    <div class="hb-toolbar pj-bar" role="toolbar" aria-label={t('Projects')}>
      {f.file && <b class="pj-file" data-filter-file={f.file.path} title={f.file.path}><IconFilter size={15} /> {f.file.name}</b>}
      <span class="pj-count" role="status" data-count={projects ? `${shown.length}/${n}` : ''}>{!projects ? t('Looking for projects…') : limited ? t('{a} / {n} projects', { a: shown.length, n }) : n === 1 ? t('1 project') : t('{n} projects', { n })}</span>
      {looking && projects && <span class="spinner" title={t('Looking for projects…')} />}
      <span class="spacer" />
      <span class="pj-anchor">
        <button type="button" class={`btn small ${lit(!sortIsPlain(f.sort))}`} data-action="projects-sort" data-panel-of="sort" aria-expanded={panel === 'sort'} title={t('Sort')} aria-label={t('Sort')} onClick={() => toggle('sort')}><IconSort size={15} /> {text(t('Sort'))}</button>
        {panel === 'sort' && <SortPanel onClose={() => setPanel(null)} />}
      </span>
      <span class="pj-anchor">
        <button type="button" class={`btn small ${lit(count)}`} data-action="projects-filter" data-panel-of="filter" aria-expanded={panel === 'filter'} title={t('Filter')} aria-label={t('Filter')} onClick={() => toggle('filter')}><IconFilter size={15} /> {text(t('Filter'))}{count > 0 && <b class="pj-number">{count}</b>}</button>
        {panel === 'filter' && <FilterPanel projects={projects || []} onClose={() => setPanel(null)} />}
      </span>
      <button type="button" class={`btn small ${lit(f.query.trim())}`} data-action="projects-search" aria-expanded={searching} title={t('Search')} aria-label={t('Search')}
        onClick={() => { if (searching) { noSearch(); return; } field.current.hidden = false; input.current.focus(); setSearching(true); }}><IconSearch size={15} /> {text(t('Search'))}</button>
      {!f.file && !phone && <button type="button" class="btn small" data-action="save-filter" onClick={() => saveFilterAs(dir)}>{t('Save Filter…')}</button>}
      {!f.file && phone && <button type="button" class="btn icon" data-action="filter-more" aria-label={t('More actions')} title={t('More actions')} onClick={(ev) => openContextMenu(ev.currentTarget, [{ label: t('Save Filter…'), action: 'save-filter', onClick: () => saveFilterAs(dir) }])}><IconMore size={16} /></button>}
      {changed && <button type="button" class="btn small primary" data-action="save-filter-file" onClick={saveFilterFile}>{t('Save')}</button>}
      {changed && <button type="button" class="btn small" data-action="save-filter-as" onClick={() => saveFilterAs(dir)}>{t('Save As…')}</button>}
      <button type="button" class="btn icon" data-action="projects-refresh" title={t('Refresh')} aria-label={t('Refresh')} onClick={refresh}><IconRefresh size={15} /></button>
      {/* (Always there, so that the tap itself focuses it: a phone opens its keyboard only then.) */}
      <div class="pj-search" ref={field} hidden={!searching}>
        <IconSearch size={16} class="muted" />
        <input ref={input} type="search" class="hb-search-input" data-action="search-projects" placeholder={t('Search names, locations and tags')} aria-label={t('Search names, locations and tags')} value={f.query}
          onInput={(e) => setFilter({ query: e.currentTarget.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); noSearch(); } }} />
        <button type="button" class="btn icon tiny" aria-label={t('Close')} title={t('Close')} data-action="close-search" onClick={noSearch}><IconClose size={13} /></button>
      </div>
    </div>
  );
}

/** A click on a tag in the table: a condition with it. */
function filterByTag(tag) {
  const f = filterState();
  if (!f.filters.some((c) => c[0] === 'tags' && c[1] === 'contains' && c[2] === tag)) setFilter({ filters: [...f.filters, ['tags', 'contains', tag]] });
}
export const Tag = ({ tag, onClick = null, children = null }) => (onClick
  ? <button type="button" class="pj-tag" data-tag={tag} title={t('Filter by this tag')} onClick={(e) => { e.stopPropagation(); onClick(tag); }} onDblClick={(e) => e.stopPropagation()}>{tag}</button>
  : <span class="pj-tag" data-tag={tag}>{tag}{children}</span>);

/** Edit Tags…, for these of the projects in the list. */
const tagsItem = (paths, projects) => [{ label: t('Edit Tags…'), action: 'edit-tags', onClick: () => setState({ tagsDialog: { paths, projects, at: Date.now() } }) }];

/** One row, drawn again only when it changed: typing in the search field doesn't lag with hundreds of them. */
class Row extends Component {
  shouldComponentUpdate(next) { return next.p !== this.props.p || next.selected !== this.props.selected || next.day !== this.props.day; }

  render({ p, selected, on }) {
    const open = (e) => {
      e.stopPropagation();
      if (e.button === 1 || e.metaKey || e.ctrlKey) { e.preventDefault(); if (p.isRepo) openInNewWindow(p.path); else openProject(p.path); return; }
      if (!e.button) openProject(p.path);
    };
    return (
      <div role="row" aria-selected={selected} class={`pj-row ${selected ? 'sel' : ''}`} data-project={p.path}
        onClick={(e) => on.current.select(p, e)} onDblClick={() => openProject(p.path)} onContextMenu={(e) => on.current.menu(e, p)}>
        <span class="hb-check" onClick={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()}>
          <input type="checkbox" class="hb-row-check" aria-label={p.name} checked={selected} onChange={() => on.current.toggle(p)} />
        </span>
        <span class="pj-name" title={p.path}><button type="button" class="pj-name-btn" onClick={(e) => { e.stopPropagation(); if (e.metaKey || e.ctrlKey || e.shiftKey) on.current.select(p, e); else openProject(p.path); }}>{p.name}</button></span>
        <span class="pj-tags">{p.tags.map((x) => <Tag key={x} tag={x} onClick={filterByTag} />)}</span>
        <span class="pj-type" data-type={p.type}>{repoTypeName(p.type)}</span>
        <span class="pj-location muted">{p.location}</span>
        <span class="pj-time muted" data-time="changed" title={exact(p.changed)}>{fmtOpened(p.changed)}</span>
        <span class="pj-time muted" data-time="opened" title={exact(p.opened)}>{fmtOpened(p.opened)}</span>
        <span class="hb-actions"><button type="button" class="btn primary small open-repo-btn" data-open-project={p.path} onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} onClick={open} onAuxClick={(e) => { if (e.button === 1) open(e); }} onDblClick={(e) => e.stopPropagation()}>{t('Open')}</button></span>
      </div>
    );
  }
}

/** Nothing to show: why. */
function Empty({ projects, error, looking }) {
  if (error) return null;
  return (
    <div class="hb-empty" data-projects-empty>
      {!projects || (looking && !projects.length) ? <p class="muted">{t('Looking for projects…')}</p> : projects.length ? <p class="muted">{t('No project fits.')}</p> : <>
        <p>{t('No projects below this folder yet.')}</p>
        <p class="muted small">{t('Every repository opened with WebAiTeX is a project. Other folders become one with “Make WebAiTeX Project” in their menu under Folders.')}</p>
      </>}
    </div>
  );
}
function Unreadable({ list }) {
  if (!list || !list.length) return null;
  return <div class="pj-unreadable" role="status">{list.slice(0, 5).map((p) => <NoAccess key={p} path={p} compact />)}{list.length > 5 && <p class="muted small">{t('and {n} more folders that can’t be read', { n: list.length - 5 })}</p>}</div>;
}

/** The list with what is shown of it, the same for both layouts. */
function useShown(dir) {
  const f = useStore(filterState);
  const { list, looking, error, refresh } = useProjects(dir);
  const projects = list && list.projects;
  const shown = useMemo(() => (projects ? pickProjects(projects, f, f.query) : []), [projects, f.match, f.filters, f.sort, f.query]);
  return { f, projects, shown, looking, error, refresh, unreadable: list && list.unreadable };
}

export function ProjectsView({ dir }) {
  const { f, projects, shown, looking, error, refresh, unreadable } = useShown(dir);
  const [selected, setSelected] = useState([]);
  const anchor = useRef(null);
  const body = useRef();
  const all = useRef();
  useDirScroll(body, `projects:${dir}`);
  useEffect(() => { setSelected([]); anchor.current = null; }, [dir]);
  const sel = shown.filter((p) => selected.includes(p.path)).map((p) => p.path);
  useLayoutEffect(() => { if (all.current) all.current.indeterminate = sel.length > 0 && sel.length < shown.length; });
  // What the rows call: always the current list, without drawing every row again.
  const on = useRef({});
  on.current = {
    toggle(p) { anchor.current = p.path; setSelected(sel.includes(p.path) ? sel.filter((x) => x !== p.path) : [...sel, p.path]); },
    select(p, e) {
      const paths = shown.map((x) => x.path);
      const from = anchor.current ? paths.indexOf(anchor.current) : -1;
      if (e.shiftKey && from >= 0) { const to = paths.indexOf(p.path); setSelected(paths.slice(Math.min(from, to), Math.max(from, to) + 1)); return; }
      anchor.current = p.path;
      if (e.metaKey || e.ctrlKey) setSelected(sel.includes(p.path) ? sel.filter((x) => x !== p.path) : [...sel, p.path]);
      else setSelected([p.path]);
    },
    // (A right-click selects nothing: on a selected row the tags are those of all selected ones.)
    menu(e, p) { projectMenu(e, p, { first: tagsItem(sel.includes(p.path) ? sel : [p.path], projects) }); },
  };
  const sortBy = (c) => {
    const only = f.sort.length === 1 && f.sort[0][0] === c ? f.sort[0][1] : null;
    setFilter({ sort: [[c, only ? (only === 'desc' ? 'asc' : 'desc') : isTime(c) ? 'desc' : 'asc']] });
  };
  const day = new Date().toDateString(); // (“Today” ends at midnight)
  return (
    <>
      <Bar dir={dir} projects={projects} shown={shown} looking={looking} refresh={refresh} />
      <div class="hb-body" ref={body} tabIndex={-1} data-projects={dir}>
        {error && <NoAccess path={(error.data && error.data.path) || dir} error={error} onRetry={refresh} />}
        {(projects || !error) && (
          <div class="pj-table" role="grid" aria-label={t('Projects in {p}', { p: dir })}>
            <div class="pj-row pj-header" role="row">
              <span class="hb-check"><input ref={all} type="checkbox" class="hb-check-all" aria-label={t('Select all')} title={t('Select all')} disabled={!shown.length} checked={shown.length > 0 && sel.length === shown.length} onChange={() => { anchor.current = null; setSelected(sel.length === shown.length ? [] : shown.map((p) => p.path)); }} /></span>
              {COLUMNS.map((c) => {
                const rule = f.sort.find((r) => r[0] === c);
                return <span key={c} role="columnheader" aria-sort={rule ? (rule[1] === 'desc' ? 'descending' : 'ascending') : 'none'}><button type="button" class="pj-sort" data-sort-by={c} onClick={() => sortBy(c)}>{columnName(c)}{rule && <span class="pj-arrow">{rule[1] === 'desc' ? '↓' : '↑'}</span>}</button></span>;
              })}
              <span />
            </div>
            {shown.map((p) => <Row key={p.path} p={p} selected={sel.includes(p.path)} day={day} on={on} />)}
            {!shown.length && <Empty projects={projects} error={error} looking={looking} />}
          </div>
        )}
        <Unreadable list={unreadable} />
      </div>
      {sel.length > 0 && <div class="hb-status muted small">{t('{n} selected', { n: sel.length })}</div>}
    </>
  );
}

/** On a phone: the name above, tags, type and time below; a tap opens it, ⋯ is its menu. */
export function PhoneProjects({ dir }) {
  const scroller = useRef();
  const { f, projects, shown, looking, error, refresh, unreadable } = useShown(dir);
  useDirScroll(scroller, `projects:${dir}`);
  const time = f.sort[0] && f.sort[0][0] === 'opened' ? 'opened' : 'changed';
  return (
    <>
      <Bar dir={dir} projects={projects} shown={shown} looking={looking} refresh={refresh} phone />
      <div class="m-list" ref={scroller} data-projects={dir}>
        {error && <NoAccess path={(error.data && error.data.path) || dir} error={error} onRetry={refresh} />}
        {shown.map((p) => (
          <div key={p.path} class="m-row pj-two" data-project={p.path}>
            <button type="button" class="m-main" onClick={() => openProject(p.path)}>
              <span class="pj-name">{p.name}</span>
              <span class="pj-below">{p.tags.map((x) => <Tag key={x} tag={x} />)}<span class="muted small"><span data-type={p.type}>{repoTypeName(p.type)}</span> · <span data-time={time}>{fmtOpened(p[time])}</span></span></span>
            </button>
            <button type="button" class="btn icon" data-action="project-more" aria-label={t('More actions for {n}', { n: p.name })} onClick={(e) => projectMenu(e, p, { first: tagsItem([p.path], projects) })}><IconMore size={16} /></button>
          </div>
        ))}
        {!shown.length && <Empty projects={projects} error={error} looking={looking} />}
        <Unreadable list={unreadable} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Edit Tags….

/** The dialog for one or more projects ({ paths, projects: the list they are in }): a click adds or removes a tag, for all of them. */
export function TagsDialog() {
  const d = useStore((s) => s.tagsDialog || null);
  return d ? <TagsForm key={d.at} d={d} /> : null;
}
function TagsForm({ d }) {
  const mine = d.projects.filter((p) => d.paths.includes(p.path));
  const [change, setChange] = useState({}); // tag → true (all get it) | false (none has it)
  const [text, setText] = useState('');
  const input = useRef();
  const close = () => setState({ tagsDialog: null });
  useLayoutEffect(() => input.current.focus(), []); // (with the dialog, so nothing typed goes elsewhere, Esc included)
  useLayoutEffect(() => { const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, []);
  const known = tagCounts(d.projects);
  const fresh = Object.keys(change).filter((x) => !known.some((k) => k.tag === x));
  const stateOf = (x) => { if (x in change) return change[x] ? 'all' : 'none'; const n = mine.filter((p) => p.tags.includes(x)).length; return n === mine.length && n ? 'all' : n ? 'some' : 'none'; };
  const words = cleanTag(text).toLowerCase();
  const fits = [...fresh.map((tag) => ({ tag, n: 0 })), ...known].filter(({ tag }) => tag.toLowerCase().includes(words));
  const same = [...fresh, ...known.map((k) => k.tag)].find((x) => x.toLowerCase() === words);
  const put = (x, on) => setChange((c) => ({ ...c, [x]: on }));
  const add = () => { const x = same || cleanTag(text); if (x) put(x, true); setText(''); };
  const save = async () => {
    const typed = cleanTag(text) && !same ? { [cleanTag(text)]: true } : same ? { [same]: true } : {};
    const all = Object.entries({ ...change, ...typed });
    if (!all.length || await saveTags(d.paths, { add: all.filter(([, on]) => on).map(([x]) => x), remove: all.filter(([, on]) => !on).map(([x]) => x) })) close();
  };
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal tags-dialog" role="dialog" aria-modal="true" aria-label={t('Edit Tags…')}>
        <div class="modal-title">{d.paths.length > 1 ? t('Tags of {n} projects', { n: d.paths.length }) : t('Tags of {n}', { n: d.paths[0].split('/').pop() })}</div>
        <input ref={input} class="modal-input" type="text" data-action="tag-text" placeholder={t('Find a tag or type a new one')} aria-label={t('Find a tag or type a new one')} value={text} onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); if (cleanTag(text)) add(); else save(); }} />
        <div class="tag-choices" role="group" aria-label={t('Tags')}>
          {words && !same && <button type="button" class="tag-choice new" data-action="new-tag" onClick={add}>+ {cleanTag(text)}</button>}
          {fits.map(({ tag, n }) => { const s = stateOf(tag); return <button key={tag} type="button" class="tag-choice" role="checkbox" aria-checked={s === 'all' ? 'true' : s === 'some' ? 'mixed' : 'false'} data-tag-choice={tag} onClick={() => put(tag, s !== 'all')}><span class="tag-box" aria-hidden="true">{s === 'all' ? '✓' : s === 'some' ? '–' : ''}</span>{tag}{n > 0 && <span class="muted small">{n}</span>}</button>; })}
          {!fits.length && !words && <p class="muted small">{t('No tags yet.')}</p>}
        </div>
        <div class="modal-actions">
          <button type="button" class="btn" data-choice="close" onClick={close}>{t('Cancel')}</button>
          <button type="button" class="btn primary" data-action="save-tags" onClick={save}>{t('Save')}</button>
        </div>
      </div>
    </div>
  );
}

/** The same for one project, at once: Settings → This Project. */
export function TagsField({ path, tags }) {
  const [text, setText] = useState('');
  const [known, ask] = useKnownTags();
  const save = (change) => saveTags([path], change);
  const add = () => { const x = cleanTag(text); setText(''); if (x) save({ add: [(known.find((k) => k.toLowerCase() === x.toLowerCase())) || x] }); };
  const left = known.filter((k) => !tags.includes(k));
  return (
    <div class="tags-field" data-setting="projectTags">
      <div class="pj-tags">{tags.map((x) => <Tag key={x} tag={x}><button type="button" class="pj-tag-x" data-action="remove-tag" aria-label={t('Remove the tag {n}', { n: x })} title={t('Remove the tag {n}', { n: x })} onClick={() => save({ remove: [x] })}>×</button></Tag>)}</div>
      <span class="field-row">
        <input type="text" list="known-tags" data-action="tag-text" placeholder={t('New tag')} aria-label={t('New tag')} value={text} onFocus={ask} onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } }} />
        <button type="button" class="btn small" data-action="add-tag" disabled={!cleanTag(text)} onClick={add}>{t('Add')}</button>
      </span>
      <datalist id="known-tags">{left.map((k) => <option key={k} value={k} />)}</datalist>
    </div>
  );
}
