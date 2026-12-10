// Per-repository runtime state: papers and their builds, the file watcher,
// review rounds and connected browser tabs.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Paper } from './papers.js';
import { ReviewManager } from './review.js';
import { LOCAL_DIR, ensureLocalDir, relPath, writeText, HttpError } from './files.js';
import { loadConfig, writeJsonAtomic, TRIM_DEFAULTS } from './config.js';
import { indexChanged } from './fileindex.js';
import { readStateFile, isObject } from './localstate.js';
import { readWorkspace, writeWorkspace } from './draftstore.js';
import { HOLD_LIMIT_MS } from './agentbuild.js';
import { validActivityLayout, visibleActivities } from '../shared/activity.js';

// activityIcons: the panel icon layout (order and visibility), per repository since 0.3.5.
// trimDefault: what its PDFs with nothing saved open with (TRIM_DEFAULTS), since 0.3.7.
const SETTING_KEYS = ['autoBuild', 'reviewMode', 'activityIcons', 'trimDefault'];
const validSettings = (v) => isObject(v) && (!('autoBuild' in v) || typeof v.autoBuild === 'boolean') && (!('reviewMode' in v) || ['direct', 'review'].includes(v.reviewMode))
  && (!('activityIcons' in v) || validActivityLayout(v.activityIcons)) && (!('trimDefault' in v) || TRIM_DEFAULTS.includes(v.trimDefault));
/** The global panel icon layout (Settings on the home page): a new repository's. */
const globalLayout = () => visibleActivities(loadConfig().activityIcons);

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
    // The repository's settings: the global defaults when first opened, then its own.
    const defaults = loadConfig();
    const saved = readStateFile(this.settingsFile, { validate: validSettings, fields: SETTING_KEYS, localDir }) || {};
    this.settings = { autoBuild: defaults.autoBuild, reviewMode: defaults.reviewMode, activityIcons: globalLayout(), trimDefault: TRIM_DEFAULTS.includes(defaults.trimDefault) ? defaults.trimDefault : 'whole', ...saved };
    if (SETTING_KEYS.some((k) => !Object.hasOwn(saved, k))) writeJsonAtomic(this.settingsFile, this.settings);
    this.review = new ReviewManager(this);
    this.review.on('round', (ev) => this.emit('broadcast', { type: 'review', ...ev }));
    this.review.on('deletionRejected', (ev) => this.emit('deletionRejected', ev));
    this.startWatcher();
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
        if (!fs.existsSync(p.mainAbs)) {
          p.dispose();
          this.papers.delete(root);
          this.paperInits.delete(root);
          continue;
        }
        if (p.isRelevantChange(abs)) p.sourceChanged(abs);
      }
      // A new directory needs its own watch.
      try { if (!this.dirWatchers.has(f) && fs.lstatSync(abs).isDirectory()) this.watchTree(f); } catch { /* gone */ }
      pendingFs.add(f.split(path.sep).join('/'));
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
    const p = new Paper(this.repo, root, this.settings);
    if (this.agentBuilds.size) p.hold();
    this.papers.set(root, p);
    const init = p.init().catch(() => {});
    this.paperInits.set(root, init);
    p.on('state', () => this.emit('broadcast', { type: 'paper', root, status: p.status() }));
    p.on('built', (res) => this.emit('broadcast', { type: 'built', root, status: p.status(), ok: res.ok, diagnostics: res.diagnostics }));
    p.on('output', (chunk) => this.emit('broadcast', { type: 'build-output', root, chunk }));
    await init;
    return p;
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

  updateSettings(patch) {
    if ('autoBuild' in patch && typeof patch.autoBuild !== 'boolean') throw new HttpError(400, 'Invalid build mode');
    if ('reviewMode' in patch && !['direct', 'review'].includes(patch.reviewMode)) throw new HttpError(400, 'Invalid review mode');
    if ('activityIcons' in patch && patch.activityIcons !== null && !validActivityLayout(patch.activityIcons)) throw new HttpError(400, 'Invalid activity icon layout');
    if ('trimDefault' in patch && !TRIM_DEFAULTS.includes(patch.trimDefault)) throw new HttpError(400, 'Invalid default trim');
    const next = { ...this.settings };
    for (const key of SETTING_KEYS) if (key in patch) next[key] = patch[key];
    // null: back to the global layout (Restore the default layout).
    if (next.activityIcons === null) next.activityIcons = globalLayout();
    writeJsonAtomic(this.settingsFile, next);
    Object.assign(this.settings, next);
    if ('autoBuild' in patch) {
      for (const p of this.papers.values()) {
        if (!next.autoBuild) clearTimeout(p.timer);
        else if (p.pending && !p.held) p.scheduleBuild(100);
      }
    }
    this.emit('broadcast', { type: 'repo-settings', repo: this.repo, settings: next });
    return next;
  }

  loadWorkspace() { return readWorkspace(path.join(this.repo, LOCAL_DIR)); }

  saveWorkspace(ws) { writeWorkspace(ensureLocalDir(this.repo), ws); }

  rel(abs) { return relPath(this.repo, abs); }

  async writeFile(abs, text, opts) { return writeText(this.repo, abs, text, opts); }

  dispose() {
    for (const w of (this.dirWatchers || new Map()).values()) { try { w.close(); } catch { /* closed */ } }
    this.dirWatchers = new Map();
    for (const t of this.agentBuilds.values()) clearTimeout(t);
    this.agentBuilds.clear();
    for (const p of this.papers.values()) p.dispose();
  }
}

export function getRepoContext(repo) {
  let c = contexts.get(repo);
  if (!c) { c = new RepoContext(repo); contexts.set(repo, c); }
  return c;
}

export function allContexts() { return [...contexts.values()]; }

/** Forget a repository's runtime state (its .webaitex-local/ is being deleted): the next use starts fresh. */
export function dropRepoContext(repo) {
  const c = contexts.get(repo);
  if (!c) return;
  contexts.delete(repo);
  c.dispose();
}
