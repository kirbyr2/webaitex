// File transfer for the repository browser and the in-repository file tree:
// uploads with conflict handling (files, folders, drag and drop), archive
// extraction with its destination rules, and moving server files.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { showDialog, errorToast, toast } from '../actions.js';
import { crumbs, isArchive, fmtSize, recordMove, recordBlocked } from './core.js';
import { IconFolder, IconFile, IconUpload, IconChevronLeft, IconCheck } from '../components/icons.jsx';
import { isSystemFile } from '../../shared/sysfiles.js';

// ---------------------------------------------------------------------------
// A small choice dialog (buttons), shared by extraction and moves.

export function choose(title, body, options) {
  return new Promise((resolve) => setState({ choiceDialog: { title, body, options, resolve } }));
}
export function ChoiceDialog() {
  const d = useStore((s) => s.choiceDialog);
  useEffect(() => {
    if (!d) return undefined;
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [d]);
  if (!d) return null;
  const done = (v) => { setState({ choiceDialog: null }); d.resolve(v); };
  return (
    <div class="modal-back choice-back" onMouseDown={(e) => { if (e.target === e.currentTarget) done(null); }}>
      <div class="modal choice-dialog" role="dialog" aria-label={d.title}>
        <div class="modal-title">{d.title}</div>
        {d.body && <div class="modal-body pre-line">{d.body}</div>}
        <div class="modal-actions">
          <span class="spacer" />
          {d.options.map((o) => <button key={o.value} class={`btn ${o.primary ? 'primary' : ''} ${o.danger ? 'danger' : ''}`} data-choice={o.value} onClick={() => done(o.value)}>{o.label}</button>)}
        </div>
      </div>
    </div>
  );
}

const conflictChoice = (names) => choose(
  t('Some names already exist'),
  t('These names already exist in the destination:\n{n}', { n: names.slice(0, 12).join('\n') + (names.length > 12 ? '\n…' : '') }),
  [
    { value: null, label: t('Cancel') },
    { value: 'skip', label: t('Skip existing') },
    { value: 'rename', label: t('Keep both') },
    { value: 'replace', label: t('Replace'), danger: true },
  ],
);

// ---------------------------------------------------------------------------
// Uploads.

/**
 * Upload files ([{ file, rel }] or File[]) one by one. `send(params, file,
 * { onProgress, signal })` performs one upload; params: { name, sub,
 * conflict }. A name conflict asks Rename / Replace / Cancel (Cancel: this
 * file is not uploaded); with Apply to all, the choice also answers the later
 * conflicts of the same kind (an existing file, or an existing folder) of this
 * batch. Returns the uploaded results; `.canceled` is set when `signal`
 * stopped it (the active request aborted, later files not started).
 * onBytes(index, loaded) reports each file's progress, onFile(index, state)
 * its state ('uploading', 'done' once the server confirmed it, 'skipped',
 * 'failed'); quiet: no toast. where: the destination's name for the questions,
 * or a function of the subfolder ('' for none) giving it.
 */
export async function uploadAll(items, send, { where = '', signal = null, onBytes = null, onFile = null, quiet = false } = {}) {
  const list = items.map((x) => (x instanceof Blob ? { file: x, rel: x.webkitRelativePath || x.name } : x));
  const applyAll = {}; // conflict kind -> action, for this batch only
  const place = (sub) => (typeof where === 'function' ? where(sub) : sub ? `${where}/${sub}` : where) || t('this folder');
  const done = [];
  const told = new Set(); // an error every file of a folder has is shown once
  for (const [index, { file, rel }] of list.entries()) {
    if (signal && signal.aborted) { done.canceled = true; break; }
    const parts = String(rel || file.name || 'pasted-file').split('/').filter(Boolean);
    let name = parts.pop() || 'pasted-file';
    const sub = parts.join('/');
    let conflict = 'fail';
    onFile?.(index, 'uploading');
    for (;;) {
      try {
        const r = await send({ name, sub, conflict }, file, { signal, onProgress: onBytes ? (n) => onBytes(index, n) : null });
        if (!r.skipped) done.push(r);
        if (onBytes) onBytes(index, file.size || 0);
        onFile?.(index, r.skipped ? 'skipped' : 'done', r);
        break;
      } catch (e) {
        if (e.data && e.data.aborted) { done.canceled = true; onFile?.(index, 'canceled'); return done; }
        if (e.status === 409 && e.data && e.data.conflict) {
          const kind = e.data.kind || 'file';
          let choice = applyAll[kind] ? { action: applyAll[kind] } : null;
          if (!choice) {
            choice = await showDialog({
              kind: 'conflict', conflictKind: kind,
              title: kind === 'folder' ? t('A folder “{n}” already exists', { n: name }) : t('“{n}” already exists', { n: name }),
              body: kind === 'folder' ? t('A folder with this name already exists in {d}.', { d: place(sub) }) : t('A file with this name already exists in {d}.', { d: place(sub) }),
              suggestion: e.data.suggestion, multiple: list.length > 1,
            });
            choice = choice || { action: 'cancel' };
            if (choice.all) applyAll[kind] = choice.action;
          }
          if (choice.action === 'cancel') { onFile?.(index, 'skipped'); break; }
          if (choice.action === 'rename') {
            if (choice.name && choice.name !== name) { name = choice.name; conflict = 'fail'; } else conflict = 'rename';
            continue;
          }
          conflict = 'overwrite';
          continue;
        }
        onFile?.(index, 'failed');
        if (!told.has(e.message)) { told.add(e.message); errorToast(e); }
        break;
      }
    }
  }
  if (done.length && !quiet) toast(t('Uploaded {n} file(s)', { n: done.length }));
  return done;
}

/** Upload into an absolute directory (the browser before a repository is open). */
export const uploadToDir = (dir, items, opts = {}) => uploadAll(items, (p, file, x) => api.putRawProgress('/api/fs/upload', { dir, name: p.name, sub: p.sub || '', conflict: p.conflict }, file, x), { where: dir, ...opts });

/** The file browser's upload window for these files, their destination `dir`: a drop on its list or on a folder's row, there or in the sidebar (update39). */
export async function openUpload(dir, dt) {
  let items = [];
  try { items = await droppedItems(dt); } catch (e) { errorToast(e); }
  if (items.length) setState({ browserUpload: { dir, initial: items } });
}

/** Files of a drop, folders included, with their relative paths. */
export async function droppedItems(dt) {
  const entries = [...(dt.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
  if (!entries.length) return [...(dt.files || [])].map((f) => ({ file: f, rel: f.name }));
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ file, rel: `${prefix}${entry.name}` });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

// ---------------------------------------------------------------------------
// Extraction.

/**
 * Extract an archive into `dest` following the rules: a single top-level
 * entry, or an empty destination, extracts directly; several entries into an
 * occupied folder ask Create folder and extract / Extract here / Cancel.
 * Conflicting names are resolved before anything is replaced. Returns true
 * when extracted.
 */
export async function extractArchive(archive, dest, { deleteArchive = false } = {}) {
  let body = { archive, dest, mode: 'auto', deleteArchive };
  for (;;) {
    try {
      await api.post('/api/fs/extract', body);
      recordBlocked('extract');
      toast(deleteArchive ? t('Extracted; the uploaded archive was deleted') : t('Extracted'));
      return true;
    } catch (e) {
      if (e.status === 409 && e.data && e.data.needsChoice) {
        const v = await choose(t('Extract {n}', { n: archive.split('/').pop() }),
          t('The archive has {k} top-level items and this folder is not empty.', { k: (e.data.top || []).length }),
          [{ value: null, label: t('Cancel') }, { value: 'here', label: t('Extract here') }, { value: 'folder', label: t('Create folder and extract'), primary: true }]);
        if (!v) return false;
        body = { ...body, mode: v, folder: v === 'folder' ? e.data.suggestion : null };
        continue;
      }
      if (e.status === 409 && e.data && e.data.conflicts) {
        const r = await conflictChoice(e.data.conflicts);
        if (!r) return false;
        body = { ...body, mode: body.mode === 'auto' ? 'here' : body.mode, resolution: r };
        continue;
      }
      errorToast(e);
      return false;
    }
  }
}

// ---------------------------------------------------------------------------
// Moving server files.

export async function moveFiles(sources, dest, { onMoved = null } = {}) {
  let resolution = null;
  for (;;) {
    try {
      const r = await api.post('/api/fs/move', { sources, dest, resolution });
      // Undo restores moves; a move that replaced files cannot be restored.
      if (r.replaced) recordBlocked('move-replace'); else recordMove(r.moved);
      toast(t('Moved {n} item(s)', { n: r.moved.length }));
      if (onMoved) onMoved(r.moved);
      return true;
    } catch (e) {
      if (e.status === 409 && e.data && e.data.conflicts) {
        resolution = await conflictChoice(e.data.conflicts);
        if (!resolution) return false;
        continue;
      }
      errorToast(e);
      return false;
    }
  }
}

/** Copy files and folders (recursively) into `dest` in one operation; the originals stay. */
export async function copyFiles(sources, dest) {
  let resolution = null;
  for (;;) {
    try {
      const r = await api.post('/api/fs/copy', { sources, dest, resolution });
      recordBlocked('copy');
      toast(t('Copied {n} item(s)', { n: r.copied.length }));
      return true;
    } catch (e) {
      if (e.status === 409 && e.data && e.data.conflicts) {
        resolution = await conflictChoice(e.data.conflicts);
        if (!resolution) return false;
        continue;
      }
      errorToast(e);
      return false;
    }
  }
}

const inside = (p, bound) => !bound || p === bound || p.startsWith(`${bound}/`);

/**
 * A compact directory browser inside dialogs. `pick`: 'dir' or 'files'.
 * `bound`: a folder it does not leave (the open repository, whose own
 * .webaitex-local/ and system files are not shown).
 */
function MiniBrowser({ start, pick, selected, onSelect, onPath, bound = null }) {
  const [listing, setListing] = useState(null);
  const [error, setError] = useState(null);
  const load = async (p) => {
    try { const r = await api.get('/api/fs/list', { path: p }); setListing(r); setError(null); if (onPath) onPath(r.path); } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(start); }, []);
  if (!listing) return <div class="muted small pad">{error || t('Loading…')}</div>;
  return (
    <div class="mini-browser">
      <div class="mini-crumbs">
        <button class="btn icon tiny" disabled={!listing.parent || (bound && listing.path === bound)} aria-label={t('Go to the parent folder')} onClick={() => load(listing.parent)}><IconChevronLeft size={14} /></button>
        {crumbs(listing.path).filter((c) => !bound || inside(c.path, bound)).map((c, i) => <span key={c.path}>{(bound ? i > 0 : i > 1) && <span class="crumb-sep">/</span>}<button class="crumb" onClick={() => load(c.path)}>{c.name}</button></span>)}
      </div>
      {error && <div class="file-banner warn small">{error}</div>}
      <div class="mini-list">
        {listing.entries.filter((e) => (pick === 'files' || e.isDir) && (!bound || (!isSystemFile(e.name) && !(listing.path === bound && e.name === '.webaitex-local')))).map((e) => (
          <div key={e.path} class={`mini-row ${selected && selected.includes(e.path) ? 'sel' : ''}`}
            onClick={() => (e.isDir ? load(e.path) : onSelect && onSelect(e.path))}>
            {pick === 'files' && <input type="checkbox" checked={selected.includes(e.path)} onClick={(ev) => { ev.stopPropagation(); onSelect(e.path); }} aria-label={e.name} />}
            {e.isDir ? <IconFolder size={15} /> : <IconFile size={15} />}
            <span class="mini-name">{e.name}</span>
            {!e.isDir && <span class="muted small">{fmtSize(e.size)}</span>}
          </div>
        ))}
        {!listing.entries.length && <div class="muted small pad">{t('This folder is empty.')}</div>}
      </div>
    </div>
  );
}

/**
 * Move dialog. With `sources`, choose the destination folder; with `dest`,
 * choose files from another folder to move into it (Move server files…).
 * Source and destination are shown before confirming.
 */
export function MoveDialog({ sources = null, dest = null, start, onClose, onDone, copy = false, bound = null, onMoved = null }) {
  const [target, setTarget] = useState(dest || start);
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const pickFiles = !sources;
  const list = sources || picked;
  const from = list.length ? list[0].slice(0, list[0].lastIndexOf('/')) || '/' : null;
  // A folder cannot go into itself or one of its own folders.
  const intoItself = !pickFiles && list.some((p) => target === p || String(target).startsWith(`${p}/`));
  const confirm = async () => {
    setBusy(true);
    const ok = copy ? await copyFiles(list, target) : await moveFiles(list, target, { onMoved });
    setBusy(false);
    if (ok) { if (onDone) onDone(target); onClose(); }
  };
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class={`modal wide move-dialog ${copy ? 'copy-dialog' : ''}`} role="dialog" aria-label={copy ? t('Copy to…') : t('Move files')}>
        <div class="modal-title">{pickFiles ? t('Move server files…') : copy ? t('Copy to…') : bound ? t('Move to…') : t('Move files')}</div>
        <p class="muted small">{pickFiles ? t('Choose files in another folder to move here.') : t('Choose the destination folder.')}</p>
        <MiniBrowser start={pickFiles ? start : target} pick={pickFiles ? 'files' : 'dir'} selected={picked}
          onSelect={(p) => setPicked((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]))}
          onPath={pickFiles ? null : setTarget} bound={bound} />
        <div class="move-summary small">
          <div><b>{t('Source')}</b> <code>{from || '—'}</code> {list.length > 0 && <span class="muted">({list.map((p) => p.split('/').pop()).slice(0, 6).join(', ')}{list.length > 6 ? '…' : ''})</span>}</div>
          <div><b>{t('Destination')}</b> <code data-move-dest>{target}</code></div>
          {intoItself && <div class="warn-text" data-move-invalid>{t('A folder cannot be moved or copied into itself.')}</div>}
        </div>
        <div class="modal-actions">
          <span class="spacer" />
          <button class="btn" onClick={onClose}>{t('Cancel')}</button>
          {copy
            ? <button class="btn primary" data-action="confirm-copy" disabled={busy || !list.length || intoItself} onClick={confirm}>{t('Copy {n} item(s) here', { n: list.length })}</button>
            : <button class="btn primary" data-action="confirm-move" disabled={busy || !list.length || intoItself || list.every((p) => (p.slice(0, p.lastIndexOf('/')) || '/') === target)} onClick={confirm}>{t('Move {n} item(s) here', { n: list.length })}</button>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The upload panel.

/** "12.5 MB" (decimal megabytes, one decimal) for the upload totals. */
export const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

/**
 * The upload panel. Files queued by drop or choice (or `initial`, e.g. a drop
 * on the file list; `autoStart` starts them at once) upload one by one, each
 * on its own row with a progress bar, percentage and MB, and a checkmark once
 * the server confirmed it (the row stays). Cancel aborts the active request and skips the
 * rest (finished files stay; the server removes the incomplete one). The
 * destination listing refreshes after a finish or a cancel.
 */
export function UploadPanel({ dir, onClose, onDone, initial = null, autoStart = false }) {
  const [items, setItems] = useState(initial || []);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sent, setSent] = useState(null); // per-file bytes while uploading
  const [states, setStates] = useState(null); // per-file 'queued' | 'uploading' | 'done' | 'skipped' | 'failed' | 'canceled'
  const [status, setStatus] = useState(null); // 'complete' | 'canceled'
  const ctl = useRef(null);
  const fileRef = useRef();
  const folderRef = useRef();
  const archives = items.filter((x) => isArchive(x.rel));
  const allArchives = items.length > 0 && archives.length === items.length && items.every((x) => !x.rel.includes('/'));
  const total = items.reduce((a, x) => a + (x.file.size || 0), 0);
  const loaded = sent ? sent.reduce((a, n) => a + n, 0) : 0;
  // After a finished or canceled run, new files start a new queue.
  const add = (list) => { const fresh = !!status; setStatus(null); setSent(null); setStates(null); setItems((cur) => (fresh ? list : [...cur, ...list])); };
  const upload = async (extract) => {
    const ac = new AbortController();
    ctl.current = ac;
    setBusy(true); setStatus(null);
    const bytes = items.map(() => 0);
    setSent(bytes.slice());
    const st = items.map(() => 'queued');
    setStates(st.slice());
    const onFile = (i, v) => { st[i] = v; setStates(st.slice()); };
    let frame = 0;
    const onBytes = (i, n) => {
      bytes[i] = Math.min(n, items[i].file.size || 0);
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setSent(bytes.slice()); });
    };
    try {
      const done = await uploadToDir(dir, items, { signal: ac.signal, onBytes, onFile, quiet: true });
      if (done.length) recordBlocked('upload');
      cancelAnimationFrame(frame);
      setSent(bytes.slice());
      if (done.canceled) { setStatus('canceled'); onDone && onDone(); return; }
      if (extract) {
        for (const r of done) if (isArchive(r.name)) await extractArchive(r.abs, dir, { deleteArchive: true });
      }
      setStatus(done.length || !items.length ? 'complete' : null);
      onDone && onDone();
    } finally { ctl.current = null; setBusy(false); }
  };
  const cancel = () => { if (ctl.current) ctl.current.abort(); else onClose(); };
  const started = useRef(false);
  useEffect(() => { if (autoStart && !started.current && items.length) { started.current = true; upload(false); } }, []);
  // Leaving the panel while uploading cancels.
  useEffect(() => () => { if (ctl.current) ctl.current.abort(); }, []);
  if (moving) return <MoveDialog dest={dir} start={getState().browserMoveFrom || dir} onClose={() => setMoving(false)} onDone={() => { onDone && onDone(); onClose(); }} />;
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div class="modal wide upload-panel" role="dialog" aria-label={t('Upload')}>
        <div class="modal-title">{t('Upload')}</div>
        <div class="small"><b>{t('Destination')}</b> <code data-upload-dest>{dir}</code></div>
        <div class={`drop-area ${over ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={async (e) => { e.preventDefault(); setOver(false); if (!busy) add(await droppedItems(e.dataTransfer)); }}>
          <IconUpload size={22} />
          <div>{t('Drop files or folders here')}</div>
          <div class="drop-buttons">
            <button class="btn small" disabled={busy} onClick={() => fileRef.current.click()}>{t('Choose files')}</button>
            <button class="btn small" disabled={busy} onClick={() => folderRef.current.click()}>{t('Choose folder')}</button>
          </div>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { add([...e.currentTarget.files].map((f) => ({ file: f, rel: f.name }))); e.currentTarget.value = ''; }} />
          <input ref={folderRef} type="file" multiple hidden webkitdirectory="" directory="" onChange={(e) => { add([...e.currentTarget.files].map((f) => ({ file: f, rel: f.webkitRelativePath || f.name }))); e.currentTarget.value = ''; }} />
        </div>
        {items.length > 0 && (
          <div class="upload-list small" data-upload-list>
            {items.slice(0, 200).map((x, i) => {
              const size = x.file.size || 0;
              const got = sent ? sent[i] || 0 : 0;
              const state = states ? states[i] : null;
              const p = state === 'done' ? 100 : size ? Math.min(100, Math.floor((got / size) * 100)) : 0;
              return (
                <div key={i} class={`upload-item ${state ? `is-${state}` : ''}`} data-upload-state={state || 'queued'} data-upload-name={x.rel}>
                  <IconFile size={13} />
                  <span class="upload-name" title={x.rel}>{x.rel}</span>
                  {state && state !== 'queued' && state !== 'skipped' && state !== 'failed'
                    ? <span class="upload-item-bar" role="progressbar" aria-label={x.rel} aria-valuemin="0" aria-valuemax="100" aria-valuenow={p}><span class="upload-item-fill" style={{ width: `${p}%` }} /></span>
                    : <span class="upload-item-bar empty" />}
                  <span class="upload-pct" data-item-pct>{state === 'skipped' ? t('Skipped') : state === 'failed' ? t('Failed') : `${p}%`}</span>
                  <span class="muted upload-mb" data-item-bytes>{`${mb(state === 'done' ? size : got)} / ${mb(size)}`}</span>
                  <span class="upload-ok" aria-label={state === 'done' ? t('Uploaded') : undefined}>{state === 'done' ? <IconCheck size={14} /> : null}</span>
                </div>
              );
            })}
            {items.length > 200 && <div class="muted">{t('…and {n} more', { n: items.length - 200 })}</div>}
          </div>
        )}
        {(sent || status) && (
          <div class="upload-progress" data-upload-status={status || (busy ? 'uploading' : '')}>
            <div class="upload-bar-row small upload-totals">
              <span data-upload-bytes>{`${mb(loaded)} / ${mb(total)}`}</span>
              {states && <span class="muted">{t('{d} of {n} files', { d: states.filter((x) => x === 'done').length, n: items.length })}</span>}
              {status === 'complete' && <b class="ok-text">{t('Upload complete')}</b>}
              {status === 'canceled' && <b class="warn-text">{t('Upload canceled')}</b>}
              <span class="spacer" />
              {busy && <button class="btn small" data-action="upload-cancel" onClick={cancel}>{t('Cancel')}</button>}
            </div>
          </div>
        )}
        <div class="modal-actions">
          <button class="btn" data-action="move-server-files" disabled={busy} onClick={() => setMoving(true)}>{t('Move server files…')}</button>
          <span class="spacer" />
          {!busy && <button class="btn" data-action="upload-close" onClick={onClose}>{status ? t('Close') : t('Cancel')}</button>}
          {allArchives && !status && <button class="btn" data-action="upload-extract" disabled={busy} onClick={() => upload(true)}>{t('Upload, extract, and delete archive')}</button>}
          {!status && <button class="btn primary" data-action="upload" disabled={busy || !items.length} onClick={() => upload(false)}>{busy ? t('Uploading…') : t('Upload')}</button>}
        </div>
      </div>
    </div>
  );
}
