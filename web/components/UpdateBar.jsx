// "WebAiTeX was updated to X · Reload" (serverupdate.js): stays until the page reloads.
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { reloadForUpdate } from '../serverupdate.js';

export function UpdateBar() {
  const v = useStore((s) => s.serverUpdate);
  if (!v) return null;
  return (
    <div class="update-bar" role="status" data-update-bar={v}>
      <span>{t('WebAiTeX was updated to {v}', { v })}</span>
      <button class="btn small primary" data-action="reload-update" onClick={() => reloadForUpdate()}>{t('Reload')}</button>
    </div>
  );
}
