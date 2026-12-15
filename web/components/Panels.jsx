// Sidebar panels: repository search, build diagnostics, Git and settings.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t, uiLocale } from '../i18n.js';
import { openPath, errorToast, toast, confirmDialog, promptText, buildPaper, activeTab, copyText, appendToDraft } from '../actions.js';
import { openContextMenu } from './ContextMenu.jsx';
import { visibleAgents, activityLayout } from '../../shared/activity.js';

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
  const name = AGENT_NAMES;
  const add = (a) => { appendToDraft(a, tab, text); toast(t('Added to the {a} draft', { a: name[a] })); };
  openContextMenu(e, [
    { label: t('Copy error'), onClick: () => copyText(diagnosticText(d)) },
    // One visible agent: add straight to it; both: choose here.
    ...(agents.length === 1 ? [{ label: t('Add error to chat draft'), title: t('Add to the {a} draft', { a: name[agents[0]] }), onClick: () => add(agents[0]) }]
      : agents.length === 2 ? [{ heading: t('Add error to chat draft') }, ...agents.map((a) => ({ label: name[a], onClick: () => add(a) }))] : []),
  ], { label: t('Diagnostic') });
}
import { IconRefresh, IconPlus, IconMinus, IconChevronRight, IconChevronDown } from './icons.jsx';
import { AGENT_NAMES } from '../agentnames.js';
import { hint } from '../hint.js';
import { clickTip } from '../prefs.js';

// ---------------------------------------------------------------------------

export function SearchPanel() {
  const repo = useStore((s) => s.repo);
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState({ case: false, word: false, regex: false });
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const inputRef = useRef();
  useEffect(() => { inputRef.current && inputRef.current.focus(); }, []);
  useEffect(() => {
    if (!q) { setRes(null); return undefined; }
    const h = setTimeout(async () => {
      try {
        const r = await api.get('/api/repo/search', { repo: repo.path, q, case: opts.case ? 1 : 0, word: opts.word ? 1 : 0, regex: opts.regex ? 1 : 0 });
        setRes(r); setErr(null);
      } catch (e) { setErr(e.message); }
    }, 250);
    return () => clearTimeout(h);
  }, [q, opts.case, opts.word, opts.regex]);
  return (
    <div class="panel">
      <div class="panel-title">{t('Search')}</div>
      <div class="search-box">
        <input ref={inputRef} placeholder={t('Search the repository')} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        <button class={`chip ${opts.case ? 'on' : ''}`} title={t('Match case')} onClick={() => setOpts({ ...opts, case: !opts.case })}>Aa</button>
        <button class={`chip ${opts.word ? 'on' : ''}`} title={t('Whole word')} onClick={() => setOpts({ ...opts, word: !opts.word })}>ab</button>
        <button class={`chip ${opts.regex ? 'on' : ''}`} title={t('Regular expression')} onClick={() => setOpts({ ...opts, regex: !opts.regex })}>.*</button>
      </div>
      {err && <div class="file-banner warn small">{err}</div>}
      <div class="panel-body">
        {res && <div class="muted small pad">{t('{n} results in {f} files', { n: res.total, f: res.results.length })}{res.truncated ? ` (${t('truncated')})` : ''}</div>}
        {res && res.results.map((f) => (
          <div key={f.file} class="search-file">
            <div class="search-file-name">{f.file}</div>
            {f.matches.slice(0, 200).map((m, i) => (
              <button key={i} class="search-hit" onClick={() => openPath(f.file, { line: m.line })}>
                <span class="muted small">{m.line}</span>
                <span class="hit-text">{m.preview.slice(Math.max(0, m.column - 40), m.column)}<mark>{m.preview.substr(m.column, m.length)}</mark>{m.preview.slice(m.column + m.length, m.column + m.length + 80)}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function DiagnosticsPanel() {
  const repo = useStore((s) => s.repo);
  const tab = useStore((s) => (s.tabs || []).find((x) => x.id === s.activeTabId) || null);
  const tabs = useStore((s) => s.tabs || []);
  const papers = tabs.filter((x) => x.type === 'paper');
  const [root, setRoot] = useState(tab && tab.type === 'paper' ? tab.root : (papers[0] && papers[0].root));
  const diags = useStore((s) => (s.diagnostics || {})[root] || []);
  const status = useStore((s) => (s.paperStatus || {})[root]);
  const output = useStore((s) => (s.buildOutput || {})[root] || '');
  const [log, setLog] = useState(null);
  const showLogReq = useStore((s) => s.showBuildLog || null);
  const [showLog, setShowLog] = useState(false);
  const logRef = useRef();
  useEffect(() => { if (tab && tab.type === 'paper') setRoot(tab.root); }, [tab && tab.root]);
  useEffect(() => {
    if (!showLogReq) return;
    if (showLogReq.root) setRoot(showLogReq.root);
    setShowLog(true);
    setTimeout(() => logRef.current && logRef.current.scrollIntoView({ block: 'start' }), 50);
  }, [showLogReq && showLogReq.at]);
  useEffect(() => {
    if (!root) return;
    api.get('/api/paper/log', { repo: repo.path, root }).then((r) => { setLog(r); setState((s) => ({ diagnostics: { ...s.diagnostics, [root]: r.diagnostics } })); }).catch(() => {});
  }, [root, status && status.buildCount]);
  if (!root) return <div class="panel"><div class="panel-title">{t('Build Diagnostics')}</div><div class="pad muted">{t('Open a paper to see its build log.')}</div></div>;
  const errors = diags.filter((d) => d.severity === 'error');
  const warnings = diags.filter((d) => d.severity === 'warning');
  return (
    <div class="panel">
      <div class="panel-title">{t('Build Diagnostics')}</div>
      <div class="diag-head">
        {papers.length > 1 && <select value={root} onChange={(e) => setRoot(e.currentTarget.value)}>{papers.map((p) => <option key={p.root} value={p.root}>{p.root}</option>)}</select>}
        <span class={`status-pill ${status && status.ok === false ? 'rejected' : 'accepted'}`}>{status ? (status.state === 'building' ? t('Building…') : status.ok === false ? t('Failed') : status.ok ? t('OK') : t('Not built')) : '…'}</span>
        <span class="muted small">{t('{e} errors, {w} warnings', { e: errors.length, w: warnings.length })}</span>
        <span class="spacer" />
        <button class="btn small" onClick={() => buildPaper(root)}>{t('Build')}</button>
        <button class="btn small" title={t('Run a full rebuild (latexmk -g)')} onClick={() => buildPaper(root, { force: true })}>{t('Force full rebuild')}</button>
      </div>
      {status && <div class="muted small pad">{t('Output directory: {d}', { d: status.outDir })}{status.auxDir !== status.outDir ? ` · aux: ${status.auxDir}` : ''}</div>}
      <div class="panel-body">
        {[...errors, ...warnings].map((d, i) => (
          <button key={i} class={`diag ${d.severity}`} {...hint(clickTip(t('open the source line'), t('copy or send to an agent')))} onContextMenu={(e) => diagnosticMenu(e, d, root)} onClick={() => d.file && !d.file.startsWith('/') ? openPath(d.file, { line: d.line || 1 }) : (d.line ? openPath(root, { line: d.line }) : null)}>
            <span class="diag-sev">{d.severity === 'error' ? '✖' : '⚠'}</span>
            <span class="diag-msg">{d.message}{d.context ? <span class="muted small"> {d.context}</span> : null}</span>
            {(d.file || d.line) && <span class="muted small diag-loc">{d.file || ''}{d.line ? `:${d.line}` : ''}</span>}
          </button>
        ))}
        {!diags.length && <div class="pad muted small">{t('No problems in the last build.')}</div>}
        <button class="linkish pad" onClick={() => setShowLog(!showLog)}>{showLog ? t('Hide build log') : t('Show build log')}</button>
        {showLog && <pre class="build-log" ref={logRef}>{(output || (log && log.output) || '') + '\n' + ((log && log.log) || '')}</pre>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function DiffView({ diff }) {
  return (
    <pre class="diff-view">
      {diff.split('\n').map((l, i) => {
        let cls = '';
        if (l.startsWith('+') && !l.startsWith('+++')) cls = 'add';
        else if (l.startsWith('-') && !l.startsWith('---')) cls = 'del';
        else if (l.startsWith('@@')) cls = 'hunk';
        else if (/^(diff|index|commit|Author|Date)/.test(l)) cls = 'meta';
        return <div key={i} class={cls}>{l || ' '}</div>;
      })}
    </pre>
  );
}

export function GitPanel() {
  const repo = useStore((s) => s.repo);
  const gitVersion = useStore((s) => s.gitVersion || 0);
  const [st, setSt] = useState(null);
  const [tabName, setTabName] = useState('changes');
  const [msg, setMsg] = useState('');
  const [diff, setDiff] = useState(null);
  const [branches, setBranches] = useState([]);
  const [commits, setCommits] = useState([]);
  const [openCommit, setOpenCommit] = useState(null);
  const [err, setErr] = useState(null);

  const load = async () => {
    try {
      setSt(await api.get('/api/git/status', { repo: repo.path }));
      if (tabName === 'branches') setBranches((await api.get('/api/git/branches', { repo: repo.path })).branches);
      if (tabName === 'history') setCommits((await api.get('/api/git/log', { repo: repo.path })).commits);
      setErr(null);
    } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [gitVersion, tabName]);

  const act = async (fn) => { try { await fn(); await load(); } catch (e) { errorToast(e); } };
  const showDiff = async (path, staged) => {
    try { const r = await api.get('/api/git/diff', { repo: repo.path, path, staged: staged ? 1 : 0 }); setDiff({ title: path, diff: r.diff || t('(no textual changes)') }); } catch (e) { errorToast(e); }
  };
  const fileRow = (f, kind) => (
    <div key={`${kind}${f.path}`} class="git-row">
      <span class={`git-st st-${f.status}`}>{f.status}</span>
      <button class="git-path" onClick={() => showDiff(f.path, kind === 'staged')} title={f.path}>{f.path}</button>
      {kind === 'staged' && <button class="btn icon tiny" title={t('Unstage')} onClick={() => act(() => api.post('/api/git/unstage', { repo: repo.path, paths: [f.path] }))}><IconMinus size={13} /></button>}
      {kind !== 'staged' && <button class="btn icon tiny" title={t('Stage')} onClick={() => act(() => api.post('/api/git/stage', { repo: repo.path, paths: [f.path] }))}><IconPlus size={13} /></button>}
      {kind === 'unstaged' && <button class="btn icon tiny" title={t('Discard changes (restore from HEAD)')} onClick={async () => { if (await confirmDialog(t('Restore file'), t('Discard local changes to {p}?', { p: f.path }), { okLabel: t('Discard') })) act(() => api.post('/api/git/restore', { repo: repo.path, paths: [f.path] })); }}>↺</button>}
      {kind === 'untracked' && <button class="btn icon tiny" title={t('Delete untracked file')} onClick={async () => { if (await confirmDialog(t('Delete'), t('Delete untracked file {p}?', { p: f.path }), { okLabel: t('Delete') })) act(() => api.post('/api/git/clean', { repo: repo.path, paths: [f.path] })); }}>✕</button>}
    </div>
  );

  return (
    <div class="panel">
      <div class="panel-title">{t('Git')} {st && <span class="muted small">— {st.branch || t('(no branch)')}{st.ahead ? ` ↑${st.ahead}` : ''}{st.behind ? ` ↓${st.behind}` : ''}</span>}
        <span class="spacer" /><button class="btn icon tiny" title={t('Refresh')} onClick={load}><IconRefresh size={13} /></button></div>
      <div class="seg small full">
        {['changes', 'branches', 'history'].map((k) => <button key={k} class={tabName === k ? 'on' : ''} onClick={() => { setTabName(k); setDiff(null); }}>{t(k === 'changes' ? 'Changes' : k === 'branches' ? 'Branches' : 'History')}</button>)}
      </div>
      {err && <div class="file-banner warn small">{err}</div>}
      <div class="panel-body">
        {tabName === 'changes' && st && (
          <>
            <div class="commit-box">
              <textarea placeholder={t('Commit message')} value={msg} rows={3} onInput={(e) => setMsg(e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.form; } }} />
              <button class="btn primary" disabled={!msg.trim() || !st.staged.length} onClick={() => act(async () => { await api.post('/api/git/commit', { repo: repo.path, message: msg }); setMsg(''); toast(t('Committed')); })}>{t('Commit ({n} staged)', { n: st.staged.length })}</button>
            </div>
            {st.conflicted.length > 0 && <><div class="section-label">{t('Conflicts')}</div>{st.conflicted.map((f) => fileRow(f, 'conflict'))}</>}
            <div class="section-label">{t('Staged')} <span class="muted">{st.staged.length}</span></div>
            {st.staged.map((f) => fileRow(f, 'staged'))}
            <div class="section-label">{t('Changes')} <span class="muted">{st.unstaged.length}</span>
              {st.unstaged.length > 0 && <button class="linkish small" onClick={() => act(() => api.post('/api/git/stage', { repo: repo.path, paths: st.unstaged.map((f) => f.path) }))}>{t('Stage all')}</button>}</div>
            {st.unstaged.map((f) => fileRow(f, 'unstaged'))}
            <div class="section-label">{t('Untracked')} <span class="muted">{st.untracked.length}</span>
              {st.untracked.length > 0 && <button class="linkish small" onClick={() => act(() => api.post('/api/git/stage', { repo: repo.path, paths: st.untracked.map((f) => f.path) }))}>{t('Stage all')}</button>}</div>
            {st.untracked.map((f) => fileRow(f, 'untracked'))}
          </>
        )}
        {tabName === 'branches' && (
          <>
            <button class="btn small" onClick={async () => { const n = await promptText(t('New branch'), '', { placeholder: 'feature/my-change' }); if (n) act(() => api.post('/api/git/checkout', { repo: repo.path, name: n, create: true })); }}><IconPlus size={14} /> {t('New branch')}</button>
            {branches.map((b) => (
              <div key={b.name} class={`git-row ${b.current ? 'current' : ''}`}>
                <span class="git-branch">{b.current ? '● ' : ''}{b.name}</span>
                <span class="muted small ellipsis">{b.subject}</span>
                {!b.current && <button class="btn small" onClick={() => act(() => api.post('/api/git/checkout', { repo: repo.path, name: b.name }))}>{t('Switch')}</button>}
              </div>
            ))}
          </>
        )}
        {tabName === 'history' && commits.map((c) => (
          <div key={c.sha} class="commit">
            <button class="commit-head" onClick={async () => {
              if (openCommit && openCommit.sha === c.sha) { setOpenCommit(null); return; }
              const r = await api.get('/api/git/commit-files', { repo: repo.path, sha: c.sha });
              setOpenCommit({ sha: c.sha, files: r.files });
            }}>
              {openCommit && openCommit.sha === c.sha ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
              <span class="commit-subj">{c.subject}</span>
              <span class="muted small">{c.short} · {c.author} · {new Date(c.date).toLocaleDateString(uiLocale())}</span>
            </button>
            {openCommit && openCommit.sha === c.sha && openCommit.files.map((f) => (
              <div key={f.path} class="git-row sub">
                <span class={`git-st st-${f.status[0]}`}>{f.status[0]}</span>
                <button class="git-path" onClick={async () => { const r = await api.get('/api/git/diff', { repo: repo.path, commit: c.sha, path: f.path }); setDiff({ title: `${c.short} ${f.path}`, diff: r.diff }); }}>{f.path}</button>
                {f.status[0] !== 'D' && <button class="btn small" title={t('Restore this file to this commit')} onClick={async () => { if (await confirmDialog(t('Restore file'), t('Restore {p} to its version in {c}? Local changes to it are replaced.', { p: f.path, c: c.short }), { okLabel: t('Restore') })) act(() => api.post('/api/git/restore', { repo: repo.path, paths: [f.path], source: c.sha })); }}>{t('Restore')}</button>}
              </div>
            ))}
          </div>
        ))}
        {diff && (
          <div class="diff-box">
            <div class="diff-title"><b>{diff.title}</b><span class="spacer" /><button class="btn small" onClick={() => setDiff(null)}>{t('Close')}</button></div>
            <DiffView diff={diff.diff} />
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
