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
// on another document silences nothing here. A file outside the repository
// that a paper includes through a link (update39) is another program's to
// write as a rule: only a task whose tools may have written it, or one that
// is changing this paper anyway, holds its report. Success clears everything.
//
// Only open documents have reports (repos.js watches and forgets them), and a
// failure with no error that the last one didn't have is not reported again
// until a build succeeds (update39): only its count changes.
import crypto from 'node:crypto';
import { isOwnWrite } from './ownwrites.js';

export const REPORT_MS = 3000;
/** The watcher reports a turn's last write about when the turn ends: look a moment later. */
const SETTLE_MS = 200;

const noLines = (text) => String(text || '').replace(/\b(lines?) \d+(?:\s*-+\s*\d+)?/g, '$1').replace(/(\.\w+):\d+/g, '$1');
/** The errors of a failure, for "the same failure again": each file, message and the word TeX stopped at, without line numbers or how often. */
export function failureErrors(diagnostics) {
  return [...new Set((diagnostics || []).filter((d) => d.severity === 'error').map((d) => `${d.file || ''}|${noLines(d.message)}|${/\S*$/.exec((d.context || '').replace(/^l\.\d+/, '').trimEnd())[0]}`))].sort();
}
export const failureId = (diagnostics) => crypto.createHash('sha1').update(failureErrors(diagnostics).join('\n')).digest('hex').slice(0, 12);

/** What the pages show of a reported failure: its number of errors, and which failure it is. */
export const failureOf = (diagnostics) => ({ errors: diagnostics.filter((x) => x.severity === 'error').length || 1, id: failureId(diagnostics) });

/** Whether a build of the current source is running or on its way. */
const buildComing = (p) => p.state === 'building' || p.queued || p.rerun || (p.pending && !!p.settings.autoBuild);

export class BuildReports {
  /**
   * report(root, news): the failure is due; the pages are told (repos.js),
   * news: with an error they were not told about. writers(files): the ids of
   * the tasks that may just have written one of these files.
   */
  constructor(report, { reportMs = REPORT_MS, settleMs = SETTLE_MS, writers = () => [] } = {}) {
    this.report = report;
    this.writers = writers;
    this.reportMs = reportMs;
    this.settleMs = settleMs;
    this.tasks = new Map(); // running task -> when it started
    // root -> { paper, tasks: Set (edited since the last good build), turns: Set (edited at all), told: Set (the errors last reported), built (since it was opened), due, timer }
    this.docs = new Map();
  }

  /** An open paper's builds, from now on (before the paper's other listeners: they send its status). */
  watch(paper) {
    this.forget(paper.root);
    const d = { paper, tasks: new Set(), turns: new Set(), told: new Set(), built: false, due: false, timer: null };
    d.on = {
      pending: (change) => this.changed(d, change),
      state: () => { if (paper.state === 'building') clearTimeout(d.timer); },
      built: (res) => this.built(d, res),
    };
    for (const [name, fn] of Object.entries(d.on)) paper.prependListener(name, fn);
    this.docs.set(paper.root, d);
  }

  forget(root) {
    const d = this.docs.get(root);
    if (!d) return;
    clearTimeout(d.timer);
    for (const [name, fn] of Object.entries(d.on)) d.paper.off(name, fn);
    this.docs.delete(root);
  }

  changed(d, { file, outside = null }) {
    clearTimeout(d.timer);
    if (isOwnWrite(file)) return;
    this.by(d, outside ? [...this.writers(outside), ...d.turns] : this.tasks.keys());
  }

  by(d, tasks) { for (const t of [...tasks]) if (this.tasks.has(t)) { d.tasks.add(t); d.turns.add(t); } }

  running(d) { return [...d.tasks].some((t) => this.tasks.has(t)); }

  built(d, res) {
    clearTimeout(d.timer);
    // Changed during a running task before it was opened: maybe by that task.
    if (!d.built) this.by(d, [...this.tasks].filter(([, at]) => d.paper.changedSince(at).some((f) => !isOwnWrite(f))).map(([t]) => t));
    d.built = true;
    if (res.ok) { d.tasks.clear(); d.told.clear(); d.due = false; d.paper.reported = null; return; }
    // A newer source: its own build decides.
    if (buildComing(d.paper) || d.paper.pending || this.running(d)) return;
    if (d.due) this.now(d);
    else d.timer = setTimeout(() => { if (!buildComing(d.paper) && !d.paper.pending && !this.running(d)) this.now(d); }, this.reportMs);
  }

  now(d) {
    clearTimeout(d.timer);
    d.due = false;
    const { diagnostics } = d.paper.lastResult;
    const errors = failureErrors(diagnostics);
    const news = !d.told.size || errors.some((e) => !d.told.has(e));
    d.told = new Set(errors.length ? errors : ['']);
    d.paper.reported = failureOf(diagnostics);
    this.report(d.paper.root, news);
  }

  taskStarted(id) { this.tasks.set(id, Date.now()); }

  /** A task ended: finished, stopped or failed. */
  taskEnded(id) {
    setTimeout(() => {
      this.tasks.delete(id);
      for (const d of this.docs.values()) {
        d.turns.delete(id);
        if (!d.tasks.has(id) || this.running(d)) continue;
        if (buildComing(d.paper)) d.due = true;
        else if (!d.paper.pending && d.paper.lastResult && !d.paper.lastResult.ok) this.now(d);
      }
    }, this.settleMs);
  }

  dispose() { for (const root of [...this.docs.keys()]) this.forget(root); }
}
