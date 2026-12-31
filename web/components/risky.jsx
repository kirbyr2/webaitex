// Settings that can lock you out (the listening address, cookies, the session
// lifetime, passkeys): before saving, say what will happen and how to undo it
// over SSH with `webaitex config set`.
import { shq } from '../../shared/shellquote.js';
import { t } from '../i18n.js';
import { confirmDialog } from '../actions.js';
import { getState } from '../store.js';
import { CopyCommand, RunAs } from './CopyHelp.jsx';

/**
 * Before saving a setting that can make WebAiTeX unreachable or sign you out:
 * what will happen, and the `webaitex` commands that undo it over SSH.
 */
export function confirmRisky({ title, what, undo, restart = false }) {
  return confirmDialog(title, (
    <div class="listen-confirm risky-confirm">
      <p>{what}</p>
      <p class="warn-text">{restart ? t('If you cannot reach WebAiTeX afterwards, run this over SSH, then restart WebAiTeX:') : t('If you cannot reach WebAiTeX afterwards, run this over SSH:')}</p>
      {undo.map((c) => <CopyCommand key={c} command={`${((getState().serverInfo || {}).terminal || {}).webaitex || 'webaitex'} ${c}`} label={t('Copy the command')} data-undo-command />)}
      <RunAs only />
    </div>
  ), { okLabel: t('Save') });
}

/** A value for `webaitex config set` in a shell: text as is, other values as JSON, quoted when needed. */
export const cliValue = (v) => shq(typeof v === 'string' ? v : JSON.stringify(v));

