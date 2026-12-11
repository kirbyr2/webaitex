// The panel icon layout, in two places of Settings (0.4.0 §2): This repository
// edits the open repository's (its settings.json); Defaults for new
// repositories edits only the global one, which repositories opened for the
// first time later copy.
import { useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { saveActivityLayout, saveSettings } from '../actions.js';
import { useStore } from '../store.js';
import { activityIds, visibleActivities, activityLayout } from '../../shared/activity.js';
import { IconFiles, IconSearch, IconWarning, IconGpt, IconClaude, IconGit, IconTerminal } from './icons.jsx';
import { agentName } from '../agentnames.js';
import { AgentIcon } from './AgentIcon.jsx';

const icons = { files: IconFiles, search: IconSearch, diagnostics: IconWarning, codex: IconGpt, claude: IconClaude, terminal: IconTerminal, git: IconGit };
const MIME = 'application/x-webaitex-activity';

export function activityLabel(id) {
  return { files: t('Files'), search: t('Search'), diagnostics: t('Build Diagnostics'), codex: agentName('codex'), claude: agentName('claude'), terminal: t('Terminal'), git: t('Git') }[id];
}

/** Drag icons within Visible to reorder, to Hidden to hide, and back to restore. scope: 'repo' or 'defaults'. */
export function PanelLayout({ scope }) {
  const inRepo = scope === 'repo';
  const layout = useStore((s) => (inRepo ? activityLayout(s) : s.settings && s.settings.activityIcons));
  const save = (next) => (inRepo ? saveActivityLayout(next) : saveSettings({ activityIcons: next }));
  const visible = visibleActivities(layout);
  const hidden = activityIds.filter((id) => !visible.includes(id));
  const [over, setOver] = useState(null);
  function drop(e, show) {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData(MIME);
    if (!activityIds.includes(id)) return;
    const target = e.target.closest('[data-activity-id]');
    if (target?.dataset.activityId === id) return;
    const next = visible.filter((item) => item !== id);
    if (show) {
      let at = target ? next.indexOf(target.dataset.activityId) : -1;
      if (at < 0) at = next.length;
      else {
        const rect = target.getBoundingClientRect();
        if (e.clientX > rect.left + rect.width / 2) at += 1;
      }
      next.splice(at, 0, id);
    }
    save(next);
  }
  const area = (show) => (
    <div class={`activity-drop ${over === show ? 'over' : ''}`} data-area={show ? 'visible' : 'hidden'} aria-label={show ? t('Visible') : t('Hidden')}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(show); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
      onDrop={(e) => drop(e, show)}>
      {(show ? visible : hidden).map((id) => {
        const Icon = icons[id];
        return <span key={id} data-activity-id={id} class="activity-chip" title={activityLabel(id)} draggable
          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(MIME, id); }}>
          {id === 'codex' || id === 'claude' ? <AgentIcon agent={id} size={16} /> : <Icon size={16} />}{activityLabel(id)}
        </span>;
      })}
      {!(show ? visible : hidden).length && <span class="muted small">{show ? t('Drag icons here to show them') : t('Drag icons here to hide them')}</span>}
    </div>
  );
  return <section id={inRepo ? 'activity-layout' : 'default-activity-layout'} data-scope={scope}>
    <h4>{t('Toolbar icons')}</h4>
    <p class="muted small" data-note="layout-scope">{inRepo
      ? t('These apply to this repository only.')
      : t('Only repositories opened for the first time from now on start with this layout. Repositories already opened keep their own.')}</p>
    <p class="muted small">{t('Drag to reorder the sidebar toolbar icons, or move them to Hidden. You can also drag icons in the toolbar itself, or onto its “Hide from toolbar” target. The Settings gear always stays at the end.')}</p>
    <span class="small muted">{t('Visible')}</span>
    {area(true)}
    <span class="small muted">{t('Hidden')}</span>
    {area(false)}
  </section>;
}
