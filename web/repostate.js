// Reset WebAiTeX state for a repository: the confirmation's text (pure).
import { t } from './i18n.js';

/**
 * What a reset deletes (the repository's .webaitex-local/), naming unreviewed
 * changes and unsent drafts when there are any (`summary` from GET /api/repo/state).
 */
export function resetStateText(repoPath, summary = {}) {
  const lines = [
    t('This deletes {p}/.webaitex-local/:', { p: repoPath }),
    `• ${t('open tabs and the layout')}`,
    `• ${t('reading positions')}`,
    `• ${t('unsent drafts and their attachments')}`,
    `• ${t('the repository’s settings (they return to the defaults)')}`,
    `• ${t('review snapshots and build caches')}`,
  ];
  if (summary.pages > 0) lines.push(`• ${t('the interactive pages agents wrote ({n})', { n: summary.pages })}`);
  const warn = [];
  if (summary.unreviewed > 0) warn.push(t('{n} changes from agents have not been reviewed: their comparison will be lost.', { n: summary.unreviewed }));
  if (summary.drafts > 0) warn.push(t('{n} unsent drafts will be deleted.', { n: summary.drafts }));
  if (summary.queued > 0) warn.push(t('{n} queued messages will not be sent.', { n: summary.queued }));
  return [...lines, ...(warn.length ? ['', ...warn] : []), '', t('Files, .webaitex entries and conversations are kept.')].join('\n');
}
