// The modes of the open documents (update38): automatic builds and review
// mode belong to the document while a page has it open. Kept here in memory,
// so every device shows the same; the settings in effect give the first
// values, when a document opens. Closed in its last page, or after a server
// restart, a document starts from the settings again. The same moment decides
// what the server watches and builds (update39): opened(root) and
// closed(root, its modes then) say it.
import { HttpError } from './files.js';

/** A page that went away without closing its documents (a reload) has this long to come back. */
export const RELOAD_GRACE_MS = 5000;
/** A page that lost its connection (a sleeping phone) still counts as open this long. */
export const AWAY_MS = 12 * 3600_000;

export class DocModes {
  /** defaults(): the { autoBuild, reviewMode } in effect now. */
  constructor(defaults, { graceMs = RELOAD_GRACE_MS, awayMs = AWAY_MS, opened = () => {}, closed = () => {} } = {}) {
    this.defaults = defaults;
    this.opened = opened;
    this.closed = closed;
    this.graceMs = graceMs;
    this.awayMs = awayMs;
    this.docs = new Map(); // root -> { autoBuild, reviewMode }
    this.pages = new Map(); // page id -> { roots: Set, timer }
    this.fresh = new Map(); // root -> timer: opened, and no page has named it yet
  }

  /** A document's modes: its own while it is open, else the settings'. */
  of(root) {
    const { autoBuild, reviewMode } = this.docs.get(root) || this.defaults();
    return { autoBuild: !!autoBuild, reviewMode: reviewMode === 'review' ? 'review' : 'direct' };
  }

  isOpen(root) { return this.docs.has(root); }

  openRoots() { return [...this.docs.keys()]; }

  /** A page opens a document: its modes start from the settings unless it is open already. */
  open(root) {
    if (this.docs.has(root)) return;
    this.docs.set(root, this.of(root));
    if (!this.held(root)) this.fresh.set(root, this.later(() => { this.fresh.delete(root); this.drop(root); }, this.graceMs));
    this.opened(root);
  }

  set(root, patch) {
    const next = { ...this.of(root) };
    if ('autoBuild' in patch) {
      if (typeof patch.autoBuild !== 'boolean') throw new HttpError(400, 'autoBuild must be true or false');
      next.autoBuild = patch.autoBuild;
    }
    if ('reviewMode' in patch) {
      if (!['direct', 'review'].includes(patch.reviewMode)) throw new HttpError(400, 'Invalid review mode');
      next.reviewMode = patch.reviewMode;
    }
    this.open(root);
    this.docs.set(root, next);
    return next;
  }

  /**
   * The documents a page has open now (all of them, each time they change).
   * browser: whose page it is. A new page takes the place of that browser's
   * pages that went away: a reload is one page, not two.
   */
  page(id, roots, browser = null) {
    const before = this.pages.get(id);
    if (before) clearTimeout(before.timer);
    this.pages.set(id, { roots: new Set(roots), timer: null, browser });
    const replaced = before || !browser ? [] : [...this.pages].filter(([, p]) => p.timer && p.browser === browser);
    for (const [old, p] of replaced) { clearTimeout(p.timer); this.pages.delete(old); }
    for (const r of roots) {
      clearTimeout(this.fresh.get(r));
      this.fresh.delete(r);
      this.open(r);
    }
    for (const p of [before, ...replaced.map(([, x]) => x)]) if (p) for (const r of p.roots) this.drop(r);
  }

  /** A page's connection ended; `closed`: the browser closed it (left, reloaded), else it was lost. */
  pageGone(id, { closed = false } = {}) {
    const p = this.pages.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    p.timer = this.later(() => { this.pages.delete(id); for (const r of p.roots) this.drop(r); }, closed ? this.graceMs : this.awayMs);
  }

  held(root) { return [...this.pages.values()].some((p) => p.roots.has(root)); }

  drop(root) {
    if (!this.docs.has(root) || this.held(root) || this.fresh.has(root)) return;
    const modes = this.of(root);
    this.docs.delete(root);
    this.closed(root, modes);
  }

  later(fn, ms) { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; }

  dispose() {
    for (const p of this.pages.values()) clearTimeout(p.timer);
    for (const t of this.fresh.values()) clearTimeout(t);
    this.pages.clear();
    this.fresh.clear();
    this.docs.clear();
  }
}
