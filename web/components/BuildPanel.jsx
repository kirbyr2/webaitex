// The build panel at the bottom of a paper's tab, under whatever the tab
// shows (PDF, source or both): the last build's errors and warnings, and its
// log. It belongs to the tab's root document (buildpanel.js).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { toast, buildPaper, activeTab, copyText, appendToDraft, updateTab, scheduleWorkspaceSave } from '../actions.js';
import { openContextMenu } from './ContextMenu.jsx';
import { visibleAgents, activityLayout } from '../../shared/activity.js';
import { AGENT_NAMES } from '../agentnames.js';
import { hint } from '../hint.js';
import { clickTip } from '../prefs.js';
import { setBuildPage, collapseBuildPanel } from '../buildpanel.js';
import { forwardSync } from './DocumentArea.jsx';
import { IconChevronDown } from './icons.jsx';

/** Text of a diagnostic for copying or quoting to an agent. */
export function diagnosticText(d) {
  const loc = d.file || d.line ? ` (${d.file || ''}${d.line ? `:${d.line}` : ''})` : '';
  return `${d.severity === 'error' ? 'Error' : 'Warning'}${loc}: ${d.message}${d.context ? `\n${d.context}` : ''}`;
}

function diagnosticMenu(e, d, root) {
  e.preventDefault();
  const s = getState();
  const agents = visibleAgents(activityLayout(s));
  const tab = (s.tabs || []).find((x) => x.type === 'paper' && x.root === root) || activeTab();
  const text = `${t('Fix this LaTeX build problem:')}\n\n\`\`\`\n${diagnosticText(d)}\n\`\`\``;
  const add = (a) => { appendToDraft(a, tab, text); toast(t('Added to the {a} draft', { a: AGENT_NAMES[a] })); };
  openContextMenu(e, [
    { label: t('Copy error'), onClick: () => copyText(diagnosticText(d)) },
    // One visible agent: add straight to it; more: choose here.
    ...(agents.length === 1 ? [{ label: t('Add error to chat draft'), title: t('Add to the {a} draft', { a: AGENT_NAMES[agents[0]] }), onClick: () => add(agents[0]) }]
      : agents.length ? [{ heading: t('Add error to chat draft') }, ...agents.map((a) => ({ label: AGENT_NAMES[a], onClick: () => add(a) }))] : []),
  ], { label: t('Diagnostic') });
}

/** An error's place, in this tab: its file at the line (on a phone, which shows no source, the PDF there). */
function goTo(tab, d) {
  const file = d.file || tab.root;
  const line = d.line || 1;
  if (getState().mobile) { forwardSync(tab, file, line); return; }
  updateTab(tab.id, { texFile: file, view: tab.view === 'pdf' ? 'split' : tab.view, reveal: { file, line, at: Date.now() } });
}

const MIN_HEIGHT = 90;
const DEFAULT_HEIGHT = 220;

export function BuildPanel({ tab }) {
  const panel = useStore((s) => (s.buildPanels || {})[tab.root]);
  return panel && panel.open ? <OpenBuildPanel tab={tab} panel={panel} /> : null;
}

function OpenBuildPanel({ tab, panel }) {
  const { root } = tab;
  const repo = useStore((s) => s.repo);
  const status = useStore((s) => (s.paperStatus || {})[root]);
  const diags = useStore((s) => (s.diagnostics || {})[root] || []);
  const output = useStore((s) => (s.buildOutput || {})[root] || '');
  const height = useStore((s) => (s.layout && s.layout.buildPanelHeight) || DEFAULT_HEIGHT);
  const [log, setLog] = useState(null);
  const ref = useRef();
  const body = useRef();
  const building = !!status && status.state === 'building';
  useEffect(() => {
    let live = true;
    api.get('/api/paper/log', { repo: repo.path, root }).then((r) => { if (!live) return; setLog(r); setState((s) => ({ diagnostics: { ...s.diagnostics, [root]: r.diagnostics } })); }).catch(() => {});
    return () => { live = false; };
  }, [root, status && status.buildCount]);
  const text = building ? output : [log && log.output, log && log.log].filter(Boolean).join('\n');
  // The log opens at its end and follows a running build.
  useEffect(() => { if (panel.page === 'log' && body.current) body.current.scrollTop = body.current.scrollHeight; }, [panel.page, text]);
  const errors = diags.filter((d) => d.severity === 'error');
  const warnings = diags.filter((d) => d.severity === 'warning');
  const resize = (e) => {
    if (e.button) return;
    e.preventDefault();
    const box = ref.current.getBoundingClientRect();
    const room = ref.current.parentElement.getBoundingClientRect().height - 120;
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
    const move = (ev) => setState((s) => ({ layout: { ...s.layout, buildPanelHeight: Math.round(Math.max(MIN_HEIGHT, Math.min(room, box.bottom - ev.clientY))) } }));
    const up = () => { document.body.classList.remove('dragging'); grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); scheduleWorkspaceSave(); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  };
  const state = !status ? null : building ? ['', t('Building…')] : status.ok === false ? ['rejected', t('Build failed')] : status.ok ? ['accepted', t('Build succeeded')] : ['', t('Not built')];
  const pages = [['diagnostics', t('Diagnostics')], ['log', t('Log')]];
  return (
    <section class="build-panel" ref={ref} style={{ height: `${height}px` }} aria-label={t('Build Diagnostics')} data-build-panel={root} data-by={panel.by}>
      <div class="build-panel-grip" role="separator" aria-orientation="horizontal" onPointerDown={resize} />
      <div class="build-panel-head">
        <div class="seg" role="tablist" aria-label={t('Build Diagnostics')}>
          {pages.map(([id, label]) => <button key={id} role="tab" data-page={id} aria-selected={panel.page === id} class={panel.page === id ? 'on' : ''} onClick={() => setBuildPage(root, id)}>{label}</button>)}
        </div>
        {state && <span class={`status-pill ${state[0]}`} data-build-state={building ? 'building' : status.ok === false ? 'failed' : status.ok ? 'ok' : 'none'}>{state[1]}</span>}
        <span class="muted small build-panel-counts">{t('{e} errors, {w} warnings', { e: errors.length, w: warnings.length })}</span>
        <span class="spacer" />
        <button class="btn icon tiny" data-action="collapse-build-panel" title={t('Collapse')} aria-label={t('Collapse')} onClick={() => collapseBuildPanel(root)}><IconChevronDown size={14} /></button>
      </div>
      <div class="build-panel-body" ref={body} role="tabpanel">
        {panel.page === 'log' ? <pre class="build-log">{text || t('No build log yet.')}</pre> : <>
          {[...errors, ...warnings].map((d, i) => (
            <button key={i} class={`diag ${d.severity}`} disabled={!d.file && !d.line} {...hint(clickTip(t('open the source line'), t('copy or send to an agent')))}
              onContextMenu={(e) => diagnosticMenu(e, d, root)} onClick={() => goTo(tab, d)}>
              <span class="diag-sev">{d.severity === 'error' ? '✖' : '⚠'}</span>
              <span class="diag-msg">{d.message}{d.context ? <span class="muted small"> {d.context}</span> : null}</span>
              {(d.file || d.line) && <span class="muted small diag-loc">{d.file || ''}{d.line ? `:${d.line}` : ''}</span>}
            </button>
          ))}
          {!diags.length && !building && <div class="pad muted small">{t('No problems in the last build.')}</div>}
          {status && <div class="muted small pad build-dirs">{t('Output directory: {d}', { d: status.outDir })}{status.auxDir !== status.outDir ? ` · aux: ${status.auxDir}` : ''}</div>}
        </>}
      </div>
    </section>
  );
}
