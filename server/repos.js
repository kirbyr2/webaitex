// Per-repository runtime state: papers and their builds, the file watcher,
// review rounds and connected browser tabs.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Paper } from './papers.js';
import { ReviewManager } from './review.js';
import { DocModes } from './docmodes.js';
import { UndoHistory } from './undo.js';
import { BuildReports } from './buildreport.js';
import { LOCAL_DIR, ensureLocalDir, relPath, writeText, walkFiles } from './files.js';
import { watchPages } from './folderwatch.js';
import { loadConfig, writeJsonAtomic } from './config.js';
import { indexChanged } from './fileindex.js';
import { TexIndex } from './texindex.js';
import { outlineAfterBuild } from './outline.js';
import { readStateFile } from './localstate.js';
import { cleanRepoSettings, changeRepoSettings } from './reposettings.js';
import { REPO_SETTING_KEYS, mergeSettings } from '../shared/reposettings.js';
import { readWorkspace, writeWorkspace } from './draftstore.js';
import { HOLD_LIMIT_MS } from './agentbuild.js';
import { visibleActivities } from '../shared/activity.js';

/** The global values of the settings a repository may set: what a repository without its own follows. */
const globalRepoSettings = () => {
  const cfg = loadConfig();
  return Object.fromEntries(REPO_SETTING_KEYS.map((k) => [k, k === 'activityIcons' ? visibleActivities(cfg.activityIcons) : cfg[k]]));
};

/** Whether a file or link is there (a link also while its target is away). */
const present = (abs) => { try { return !!fs.lstatSync(abs); } catch { return false; } };

const contexts = new Map();

export class RepoContext extends EventEmitter {
  constructor(repo) {
    super();
    this.repo = repo;
    this.papers = new Map();
    this.paperInits = new Map();
    this.agentBuilds = new Map(); // an agent's running build commands → their fallback timers
    const localDir = ensureLocalDir(repo);
    this.localDir = localDir;
    this.settingsFile = path.join(localDir, 'settings.json');
    // The repository's own settings (update24): only what it sets; everything
    // else follows the global settings, read each time (ctx.settings).
    this.own = cleanRepoSettings(readStateFile(this.settingsFile, { localDir }) || {});
    // Each open document's build and review mode; the settings are their defaults.
    // Only an open document is watched, built by itself and reported on (update39).
    this.modes = new DocModes(() => this.settings, { opened: (root) => this.paperOpened(root), closed: (root, modes) => this.paperClosed(root, modes) });
    // Failed builds are reported when they are due (buildreport.js), to every page; the same errors again only change the count.
    this.reports = new BuildReports((root, news) => {
      const p = this.papers.get(root);
      if (p) this.emit('broadcast', { type: news ? 'build-report' : 'paper', root, status: p.status() });
    }, { writers: (files) => this.undo.writers(files, Date.now()).map((t) => t.id) });
    // What every paper reads: always the values in effect now.
    const ctx = this;
    this.liveSettings = {
      get texmfHome() { return ctx.settings.texmfHome; },
      get bibInputs() { return ctx.settings.bibInputs; },
    };
    // Undo and redo of every source file (undo.js), the agents' and other programs' changes included.
    this.undo = new UndoHistory(repo);
    this.undo.on('changed', (st) => this.emit('broadcast', { type: 'undo', ...st }));
    this.undo.on('lost', (ev) => this.emit('broadcast', { type: 'undo-lost', ...ev }));
    this.review = new ReviewManager(this);
    this.undo.onStep = (...args) => this.review.stepMoved(...args);
    this.review.on('round', (ev) => this.emit('broadcast', { type: 'review', ...ev }));
    this.review.on('deletionRejected', (ev) => this.emit('deletionRejected', ev));
    // Papers, macros, labels and places of references (texindex.js), built while the user is idle.
    this.texIndex = new TexIndex(repo, { background: true, building: () => this.agentBuilds.size > 0 || [...this.papers.values()].some((p) => p.state === 'building') });
    this.texIndex.paperOf = (root) => this.papers.get(root) || null;
    this.startWatcher();
    this.undo.scan().catch((e) => console.warn(`WebAiTeX: undo history: ${e.message}`));
  }

  // One non-recursive watch per directory. Directory watches report changes
  // to every entry, including files replaced by an atomic rename (editors and
  // agents commonly write that way), which per-file inode watches would miss.
  startWatcher() {
    const pendingFs = new Set();
    let timer = null;
    this.dirWatchers = new Map();
    const onEvent = (dirRel, filename) => {
      if (!filename) return;
      const f = dirRel ? path.join(dirRel, String(filename)) : String(filename);
      if (f === '.git' || f.startsWith(`.git${path.sep}`)) {
        if (/(HEAD|index|refs)/.test(f)) this.scheduleGitEvent();
        return;
      }
      if (f === LOCAL_DIR || f.startsWith(`${LOCAL_DIR}${path.sep}`)) return;
      const abs = path.join(this.repo, f);
      for (const [root, p] of this.papers) {
        // A paper whose main file was deleted (or its folder removed) is
        // forgotten rather than rebuilt; opening it again starts afresh.
        if (!present(p.mainAbs)) {
          p.dispose();
          this.papers.delete(root);
          this.reports.forget(root);
          this.paperInits.delete(root);
          continue;
        }
        if (p.isRelevantChange(abs)) p.sourceChanged(abs);
      }
      // A new directory needs its own watch; what was in it by then is told here.
      try {
        if (!this.dirWatchers.has(f) && fs.lstatSync(abs).isDirectory()) {
          this.watchTree(f);
          walkFiles(abs, { max: 5000 }).then((list) => { for (const p of list) this.undo.touched(relPath(this.repo, p)); }).catch(() => {});
        }
      } catch { /* gone */ }
      this.undo.touched(f.split(path.sep).join('/'));
      pendingFs.add(f.split(path.sep).join('/'));
      this.texIndex.changed([f.split(path.sep).join('/')]);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const paths = [...pendingFs];
        pendingFs.clear();
        indexChanged(this.repo, paths);
        this.emit('broadcast', { type: 'fs', paths });
        this.scheduleGitEvent();
      }, 250);
    };
    this.onFsEvent = onEvent;
    this.watchTree('');
    // Git: only the files that signal commits, staging and branch changes.
    for (const d of ['.git', path.join('.git', 'refs', 'heads')]) this.watchDir(d);
    // WebAiTeX's own folder: only the interactive pages in explain/, whose open tabs follow them.
    this.pages = watchPages(this.repo, (paths) => this.emit('broadcast', { type: 'fs', paths }));
  }

  watchDir(rel) {
    if (this.dirWatchers.has(rel) || this.dirWatchers.size >= 20000) return;
    try {
      const w = fs.watch(path.join(this.repo, rel), { persistent: false }, (event, filename) => {
        if (event === 'rename' && !filename) return;
        this.onFsEvent(rel, filename);
        // Drop watches of directories that disappeared.
        if (!fs.existsSync(path.join(this.repo, rel))) { try { w.close(); } catch { /* closed */ } this.dirWatchers.delete(rel); }
      });
      w.on('error', () => { try { w.close(); } catch { /* closed */ } this.dirWatchers.delete(rel); });
      this.dirWatchers.set(rel, w);
    } catch (e) {
      if (!rel) this.watchError = e.message;
    }
  }

  watchTree(rel) {
    this.watchDir(rel);
    let entries = [];
    try { entries = fs.readdirSync(path.join(this.repo, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue; // symlinked directories are not followed
      if (!rel && (e.name === '.git' || e.name === LOCAL_DIR)) continue;
      if (e.name === 'node_modules') continue;
      this.watchTree(rel ? path.join(rel, e.name) : e.name);
    }
  }

  scheduleGitEvent() {
    clearTimeout(this.gitTimer);
    this.gitTimer = setTimeout(() => this.emit('broadcast', { type: 'git' }), 400);
  }

  async getPaper(root) {
    if (this.papers.has(root)) {
      await this.paperInits.get(root);
      return this.papers.get(root);
    }
    const { liveSettings, modes } = this;
    const p = new Paper(this.repo, root, {
      get autoBuild() { return modes.of(root).autoBuild; },
      get reviewMode() { return modes.of(root).reviewMode; },
      get texmfHome() { return liveSettings.texmfHome; },
      get bibInputs() { return liveSettings.bibInputs; },
    });
    p.opened = modes.isOpen(root);
    if (this.agentBuilds.size) p.hold();
    this.papers.set(root, p);
    if (p.opened) this.reports.watch(p);
    const init = p.init().catch(() => {});
    this.paperInits.set(root, init);
    p.on('state', () => this.emit('broadcast', { type: 'paper', root, status: p.status() }));
    p.on('built', () => this.texIndex.built(root));
    p.on('built', () => outlineAfterBuild(this.texIndex, p));
    p.on('built', () => this.undo.built().catch(() => {}));
    p.on('built', (res) => this.emit('broadcast', { type: 'built', root, status: p.status(), ok: res.ok, diagnostics: res.diagnostics }));
    p.on('output', (chunk) => this.emit('broadcast', { type: 'build-output', root, chunk }));
    await init;
    return p;
  }

  /** Open on a page again after being closed on every device: afresh, with what changed meanwhile built. */
  paperOpened(root) {
    const p = this.papers.get(root);
    if (!p || p.opened) return;
    this.reports.watch(p);
    p.open();
  }

  /** Closed on every device: not watched, built or reported on any more; the build a review waits for still comes. */
  paperClosed(root, modes) {
    this.review.paperClosed(root, modes);
    this.reports.forget(root);
    const p = this.papers.get(root);
    if (p) p.close(this.review.awaitsBuild(root));
  }

  /**
   * An agent's build command started (`running`) or ended. While any runs,
   * the repository's papers don't build; one whose end never arrives stops
   * holding them after HOLD_LIMIT_MS.
   */
  agentBuild(id, running) {
    if (running) {
      if (this.agentBuilds.has(id)) return;
      const timer = setTimeout(() => this.agentBuild(id, false), HOLD_LIMIT_MS);
      if (timer.unref) timer.unref();
      this.agentBuilds.set(id, timer);
      if (this.agentBuilds.size === 1) for (const p of this.papers.values()) p.hold();
      return;
    }
    if (!this.agentBuilds.has(id)) return;
    clearTimeout(this.agentBuilds.get(id));
    this.agentBuilds.delete(id);
    if (!this.agentBuilds.size) for (const p of this.papers.values()) p.release();
  }

  /** The settings in effect in this repository: its own on top of the global ones, computed on read. */
  get settings() { return mergeSettings(globalRepoSettings(), this.own); }

  /**
   * Settings → Set for repository: `set` { key: value } and `unset` [path]
   * (Follow global). Writes only those keys; returns the repository's own settings.
   */
  updateSettings(change) {
    const before = this.settings;
    const next = changeRepoSettings(this.own, change);
    writeJsonAtomic(this.settingsFile, next);
    this.own = next;
    this.settingsChanged(before);
    this.emit('broadcast', { type: 'repo-settings', settings: next });
    return next;
  }

  /** An open document's own build or review mode (update38): every page sees it, the settings stay. */
  async setMode(root, patch) {
    const p = await this.getPaper(root);
    this.modes.set(root, patch);
    p.autoBuildChanged();
    p.emit('state');
    return p;
  }

  /**
   * The settings in effect changed (its own, or global ones it follows). An
   * open document keeps its modes; the others follow the new default. A
   * different TeX tree rebuilds the open papers.
   */
  settingsChanged(before) {
    const now = this.settings;
    if (before.autoBuild !== now.autoBuild) {
      for (const [root, p] of this.papers) if (!this.modes.isOpen(root)) p.autoBuildChanged();
    }
    if (before.texmfHome !== now.texmfHome || before.bibInputs !== now.bibInputs) {
      for (const p of this.papers.values()) if (fs.existsSync(p.mainAbs)) { p.forceNext = true; p.sourceChanged(p.mainAbs); }
    }
  }

  loadWorkspace() { return readWorkspace(path.join(this.repo, LOCAL_DIR)); }

  saveWorkspace(ws) { writeWorkspace(ensureLocalDir(this.repo), ws); }

  rel(abs) { return relPath(this.repo, abs); }

  async writeFile(abs, text, opts) { return writeText(this.repo, abs, text, opts); }

  dispose() {
    for (const w of (this.dirWatchers || new Map()).values()) { try { w.close(); } catch { /* closed */ } }
    this.dirWatchers = new Map();
    this.pages.close();
    for (const t of this.agentBuilds.values()) clearTimeout(t);
    this.agentBuilds.clear();
    this.modes.dispose();
    this.reports.dispose();
    this.undo.dispose();
    for (const p of this.papers.values()) p.dispose();
    this.texIndex.close();
  }
}

export function getRepoContext(repo) {
  let c = contexts.get(repo);
  if (!c) { c = new RepoContext(repo); contexts.set(repo, c); }
  return c;
}

/** A repository's runtime state if it is in use here, else null. */
export const openRepoContext = (repo) => contexts.get(repo) || null;

export function allContexts() { return [...contexts.values()]; }

/** Forget a repository's runtime state (its .webaitex-local/ is being deleted): the next use starts fresh. */
export function dropRepoContext(repo) {
  const c = contexts.get(repo);
  if (!c) return;
  contexts.delete(repo);
  c.dispose();
}
