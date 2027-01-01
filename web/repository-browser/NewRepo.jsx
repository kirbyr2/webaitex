// The New Git Repository form: choose the type, then initialize the shown
// directory (or a new subfolder) with the .gitignore and optional .latexmkrc
// filled in for it, or start a conversation there to create it with help.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { visibleAgents, activityLayout } from '../../shared/activity.js';
import { useStore, getState } from '../store.js';
import { t } from '../i18n.js';
import { openDirectoryWorkspace, repoCreationPrompt, errorToast, toast } from '../actions.js';
import { IconGpt, IconClaude } from '../components/icons.jsx';
import { agentName } from '../agentnames.js';
import { AgentIcon } from '../components/AgentIcon.jsx';
import { REPO_TYPES, newRepoFiles } from '../../shared/repotypes.js';
import { repoTypeName } from '../repotype.js';

/**
 * The New Git Repository screen: initialize the shown directory, or start a
 * Codex / Claude Code conversation in it to create a repository with help.
 */
export function NewRepoScreen({ listing, onBack, onDone }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('paper');
  const [entryInfo, setEntryInfo] = useState(false); // the ⓘ text under the .webaitex checkbox
  const settings = useStore((s) => s.settings || {});
  const defs = useStore((s) => (s.serverInfo && s.serverInfo.templateDefaults) || {});
  const filled = newRepoFiles(type, { gitignore: settings.gitignoreTemplate ?? defs.gitignore ?? '' });
  const latexmkrcTemplate = settings.latexmkrcTemplate ?? defs.latexmkrc ?? '';
  // What the target folder already has (this folder; a new subfolder has nothing).
  const [existing, setExisting] = useState(null);
  // What the user changed by hand (null: what the type fills in); another type leaves it.
  const [gitignore, setGitignore] = useState(null);
  const [rcChoice, setRcChoice] = useState(null);
  const withRc = rcChoice ?? filled.latexmkrc;
  const [rc, setRc] = useState(null);
  const [rcEdited, setRcEdited] = useState(false);
  const [withEntry, setWithEntry] = useState(true);
  useEffect(() => {
    api.get('/api/fs/init-info', { path: listing.path }).then(setExisting).catch(() => setExisting({ gitignore: null, latexmkrc: null }));
  }, [listing.path]);
  const target = name.trim() ? { gitignore: null, latexmkrc: null } : (existing || { gitignore: null, latexmkrc: null });
  const giValue = gitignore != null ? gitignore : (target.gitignore != null ? target.gitignore : filled.gitignore);
  const rcValue = rc != null ? rc : (target.latexmkrc != null ? target.latexmkrc : latexmkrcTemplate);
  // An edit of this folder's own file is not for a new subfolder, nor the other way round.
  useEffect(() => {
    if (!existing) return;
    if (existing.gitignore != null) setGitignore(null);
    if (existing.latexmkrc != null) { setRc(null); setRcEdited(false); }
  }, [!!name.trim()]);
  const create = async () => {
    try {
      let dir = listing.path;
      if (name.trim()) dir = (await api.post('/api/fs/mkdir', { parent: listing.path, name: name.trim() })).path;
      const body = { path: dir, type, gitignore: giValue, entry: withEntry };
      if (withRc) { body.latexmkrc = rcValue; body.latexmkrcEdited = rcEdited; }
      const r = await api.post('/api/fs/git-init', body);
      // The listing refreshes: the new repository offers its blue Open button.
      onDone(r.path);
      toast(t('Initialized {p}', { p: r.path }));
    } catch (e) { errorToast(e); }
  };
  return (
    <div class="new-repo">
      <div class="section-label">{t('New Git Repository')}</div>
      <p class="muted small">{t('In {p}', { p: listing.path })}</p>
      <div class="seg repo-types" role="radiogroup" aria-label={t('Project type')}>
        {REPO_TYPES.map((x) => <button key={x} type="button" role="radio" aria-checked={type === x} class={type === x ? 'on' : ''} data-repo-type={x} onClick={() => setType(x)}>{repoTypeName(x)}</button>)}
      </div>
      <label class="field"><span>{t('Folder name (empty: use this folder)')}</span>
        <input value={name} placeholder={{ paper: 'paper', notes: 'notes', code: 'project' }[type]} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
      </label>
      <label class="field"><span>{target.gitignore != null ? t('.gitignore (this folder’s existing file)') : type === 'paper' ? t('.gitignore (from Settings → LaTeX)') : '.gitignore'}</span>
        <textarea class="template-editor gitignore-editor" spellcheck={false} rows={8} value={giValue} aria-label=".gitignore" onInput={(e) => setGitignore(e.currentTarget.value)} />
      </label>
      <label class="check"><input type="checkbox" class="create-latexmkrc" checked={withRc} onChange={(e) => setRcChoice(e.currentTarget.checked)} /> {t('Create .latexmkrc')}</label>
      {withRc && <label class="field"><span>{target.latexmkrc != null ? t('.latexmkrc (existing; kept unless you edit it)') : t('.latexmkrc (from Settings → LaTeX)')}</span>
        <textarea class="template-editor latexmkrc-editor" spellcheck={false} rows={10} value={rcValue} aria-label=".latexmkrc" onInput={(e) => { setRc(e.currentTarget.value); setRcEdited(true); }} />
      </label>}
      <div class="check-row">
        <label class="check">
          <input type="checkbox" class="create-entry" checked={withEntry} onChange={(e) => setWithEntry(e.currentTarget.checked)} /> {t('Create a project entry (.webaitex)')}
        </label>
        <button type="button" class="info-toggle" data-action="entry-info" aria-expanded={entryInfo} aria-controls="entry-info" aria-label={t('About the project entry')} title={t('About the project entry')} onClick={() => setEntryInfo(!entryInfo)}>ⓘ</button>
      </div>
      {entryInfo && <p id="entry-info" class="muted small info-text">{t('An empty .webaitex file at the repository root opens the repository: double-click it on a desktop with a WebAiTeX app, or use Open in the repository browser. An existing one is kept.')}</p>}
      <p class="muted small">{type === 'paper' ? t('These edits apply to this repository only. Change the defaults under Settings → LaTeX.') : t('These edits apply to this repository only.')}</p>
      <button class="btn primary small" onClick={create}>{name.trim() ? t('Create and initialize') : t('Initialize this folder')}</button>
      <div class="section-label">{t('Create with an agent')}</div>
      <p class="muted small">{t('Starts a conversation in {p} with an editable request to create the repository with these templates. Nothing is sent or initialized until you press Send.', { p: listing.path })}</p>
      <div class="browser-actions">
        {visibleAgents(activityLayout(getState())).map((a) => (
          <button key={a} class="btn small" data-agent={a} onClick={() => {
            // The form as it is at the click: blank name = this folder; .latexmkrc only when checked.
            const prompt = repoCreationPrompt({ folder: listing.path, name, gitignore: giValue, latexmkrc: withRc ? rcValue : null });
            onDone(null);
            openDirectoryWorkspace(listing.path, a, { prompt, newRepo: { name: name.trim(), type } });
          }}><AgentIcon agent={a} size={15} /> {agentName(a)}</button>
        ))}
      </div>
      <button class="btn ghost small" onClick={onBack}>{t('Cancel')}</button>
    </div>
  );
}

