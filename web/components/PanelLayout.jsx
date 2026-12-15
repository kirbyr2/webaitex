// The toolbar icon layout (Settings → UI, update24): the global one, or in
// repository mode the open repository's own activityIcons. One line with the
// icons in order until Edit… opens the draggable list.
import { useState, useEffect } from 'preact/hooks';
import { t } from '../i18n.js';
import { useStore } from '../store.js';
import { activityIds, visibleActivities } from '../../shared/activity.js';
import { useScope, Mark } from './SettingScope.jsx';
import { IconFiles, IconSearch, IconWarning, IconGpt, IconClaude, IconGit, IconTerminal } from './icons.jsx';
import { agentName } from '../agentnames.js';
import { AgentIcon } from './AgentIcon.jsx';

const icons = { files: IconFiles, search: IconSearch, diagnostics: IconWarning, codex: IconGpt, claude: IconClaude, terminal: IconTerminal, git: IconGit };
const MIME = 'application/x-webaitex-activity';

export function activityLabel(id) {
  return { files: t('Files'), search: t('Search'), diagnostics: t('Build Diagnostics'), codex: agentName('codex'), claude: agentName('claude'), antigravity: agentName('antigravity'), terminal: t('Terminal'), git: t('Git') }[id];
}

/** Drag icons within Visible to reorder, to Hidden to hide, and back to restore. */
export function PanelLayout() {
  const { values, save: put, repoMode } = useScope();
  const layout = values.activityIcons;
  const save = (next) => put('activityIcons', next);
  const visible = visibleActivities(layout);
  const hidden = activityIds.filter((id) => !visible.includes(id));
  // The toolbar's context menu opens the list at once.
  const anchor = useStore((s) => s.settingsAnchor);
  const [editing, setEditing] = useState(!!(anchor && anchor.id === 'activity-layout'));
  useEffect(() => { if (anchor && anchor.id === 'activity-layout') setEditing(true); }, [anchor && anchor.at]);
  const iconOf = (id) => { const Icon = icons[id]; return id === 'codex' || id === 'claude' || id === 'antigravity' ? <AgentIcon agent={id} size={16} /> : <Icon size={16} />; };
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
        return <span key={id} data-activity-id={id} class="activity-chip" title={activityLabel(id)} draggable
          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(MIME, id); }}>
          {iconOf(id)}{activityLabel(id)}
        </span>;
      })}
      {!(show ? visible : hidden).length && <span class="muted small">{show ? t('Drag icons here to show them') : t('Drag icons here to hide them')}</span>}
    </div>
  );
  const names = (v) => visibleActivities(v).map(activityLabel).join(', ') || t('None');
  return <section id="activity-layout" data-scope={repoMode ? 'repo' : 'global'}>
    <h4><Mark path="activityIcons" fmt={names} />{t('Toolbar icons')}</h4>
    <div class="activity-line" data-activity-line>
      <span class="activity-line-icons" title={names(layout)}>{visible.length ? visible.map((id) => <span key={id} class="activity-line-icon" title={activityLabel(id)}>{iconOf(id)}</span>) : <span class="muted small">{t('None')}</span>}</span>
      <button class="btn small" data-action="edit-activity-layout" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? t('Done') : t('Edit…')}</button>
    </div>
    {editing && <>
      <p class="muted small">{t('Drag to reorder the sidebar toolbar icons, or move them to Hidden. You can also drag icons in the toolbar itself, or onto its “Hide from toolbar” target. The Settings gear always stays at the end.')}</p>
      <span class="small muted">{t('Visible')}</span>
      {area(true)}
      <span class="small muted">{t('Hidden')}</span>
      {area(false)}
    </>}
  </section>;
}
