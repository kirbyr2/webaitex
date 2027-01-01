// A folder that can't be read (update46): which one, on a Mac where System
// Settings allows it, and Retry. `compact`: one line for a folder inside the
// shown one, whose other projects are listed.
import { t } from '../i18n.js';
import { useStore } from '../store.js';

export function NoAccess({ path, error = null, onRetry = null, compact = false }) {
  const mac = useStore((s) => (s.serverInfo || {}).platform === 'darwin');
  const reason = error && error.data && error.data.reason;
  const denied = compact || reason === 'no-access';
  const hint = denied && mac ? t('Allow it in System Settings → Privacy & Security → Files and Folders. Full Disk Access is not needed.') : null;
  if (compact) return <p class="muted small" data-unreadable={path}>{t('{p} can’t be read, so nothing in it is listed.', { p: path })}{hint && ` ${hint}`}</p>;
  return (
    <div class="file-banner warn no-access" role="alert" data-unreadable={path}>
      <span>{denied ? t('{p} can’t be read: the WebAiTeX server has no access to it.', { p: path }) : error.message}{hint && ` ${hint}`}</span>
      {onRetry && <button type="button" class="btn small" data-action="retry-folder" onClick={onRetry}>{t('Retry')}</button>}
    </div>
  );
}
