// When a failed build is reported (update38). A failure belongs to a root
// document; who edited its sources since its last good build decides:
//  - an agent's running task: nothing until the task ends, however long it
//    pauses between writes. At its end the build of the latest source counts:
//    failed, it is reported at once; queued or running, its result is waited
//    for; not built (automatic builds off), nothing is said.
//  - a person: REPORT_MS after the failure, unless the source changes or
//    another build starts meanwhile.
// A write the server didn't make itself while a task runs may be that task's
// (or, with several, any one's), so it waits for all of them; what a person
// edits in WebAiTeX is known for certain (ownwrites.js), so an agent at work
// on another document silences nothing here. Success clears everything.
import crypto from 'node:crypto';
import { isOwnWrite } from './ownwrites.js';

export const REPORT_MS = 3000;
/** The watcher reports a turn's last write about when the turn ends: look a moment later. */
const SETTLE_MS = 200;

/** What a failure is, for "the same failure again": its messages and TeX's quotation of the source, without line numbers. */
export function failureId(diagnostics) {
  const errors = (diagnostics || []).filter((d) => d.severity === 'error').map((d) => `${d.file || ''}|${d.message}|${(d.context || '').replace(/^l\.\d+/, '')}`).sort();
  return crypto.createHash('sha1').update(errors.join('\n')).digest('hex').slice(0, 12);
}

/** Whether a build of the current source is running or on its way. */
const buildComing = (p) => p.state === 'building' || p.queued || p.rerun || (p.pending && !!p.settings.autoBuild);

export class BuildReports {
  /** report(root): the failure is due; the pages are told (repos.js). */
  constructor(report, { reportMs = REPORT_MS, settleMs = SETTLE_MS } = {}) {
    this.report = report;
    this.reportMs = reportMs;
    this.settleMs = settleMs;
    this.tasks = new Set(); // running tasks
    this.docs = new Map(); // root -> { paper, tasks: Set (edited since the last good build), due, timer }
  }

  watch(paper) {
    const d = { paper, tasks: new Set(), due: false, timer: null };
    this.docs.set(paper.root, d);
    paper.on('pending', ({ file }) => this.changed(d, file));
    paper.on('state', () => { if (paper.state === 'building') clearTimeout(d.timer); });
    paper.on('built', (res) => this.built(d, res));
  }

  forget(root) { const d = this.docs.get(root); if (d) clearTimeout(d.timer); this.docs.delete(root); }

  changed(d, file) {
    clearTimeout(d.timer);
    if (!isOwnWrite(file)) for (const t of this.tasks) d.tasks.add(t);
  }

  running(d) { return [...d.tasks].some((t) => this.tasks.has(t)); }

  built(d, res) {
    clearTimeout(d.timer);
    if (res.ok) { d.tasks.clear(); d.due = false; d.paper.reported = null; return; }
    // A newer source: its own build decides.
    if (buildComing(d.paper) || d.paper.pending || this.running(d)) return;
    if (d.due) this.now(d);
    else d.timer = setTimeout(() => { if (!buildComing(d.paper) && !d.paper.pending && !this.running(d)) this.now(d); }, this.reportMs);
  }

  now(d) {
    clearTimeout(d.timer);
    d.due = false;
    const { diagnostics } = d.paper.lastResult;
    d.paper.reported = { errors: diagnostics.filter((x) => x.severity === 'error').length || 1, id: failureId(diagnostics) };
    this.report(d.paper.root);
  }

  taskStarted(id) { this.tasks.add(id); }

  /** A task ended: finished, stopped or failed. */
  taskEnded(id) {
    setTimeout(() => {
      this.tasks.delete(id);
      for (const d of this.docs.values()) {
        if (!d.tasks.has(id) || this.running(d)) continue;
        if (buildComing(d.paper)) d.due = true;
        else if (!d.paper.pending && d.paper.lastResult && !d.paper.lastResult.ok) this.now(d);
      }
    }, this.settleMs);
  }

  dispose() { for (const d of this.docs.values()) clearTimeout(d.timer); this.docs.clear(); }
}
