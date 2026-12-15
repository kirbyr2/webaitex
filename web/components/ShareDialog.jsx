// Share file: choose a lifetime and create a link (a random UUID v4 on this
// site). Anyone holding a valid link can read the file without an account.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState } from '../store.js';
import { t, uiLocale } from '../i18n.js';
import { copyText, errorToast } from '../actions.js';

export const SHARE_LIFETIMES = [
  ['1h', '1 hour'], ['5h', '5 hours'], ['24h', '24 hours'], ['1w', 'One week'], ['1m', 'One month'], ['permanent', 'Permanent'],
];
export const shareUrl = (id) => `${location.origin}/s/${id}`;

/** target: { repo, path } (repository-relative) or { absPath } (picker). */
export function openShareDialog(target) { setState({ shareDialog: { ...target, at: Date.now() } }); }

export function ShareDialog() {
  const d = useStore((s) => s.shareDialog);
  const [lifetime, setLifetime] = useState('24h');
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!d) return null;
  const name = (d.path || d.absPath || '').split('/').pop();
  const close = () => { setLink(null); setLifetime('24h'); setState({ shareDialog: null }); };
  const create = async () => {
    setBusy(true);
    try {
      const r = d.absPath ? await api.post('/api/shares/for-path', { path: d.absPath, lifetime }) : await api.post('/api/shares', { repo: d.repo, path: d.path, lifetime });
      const url = shareUrl(r.id);
      setLink({ url, expiresAt: r.expiresAt });
      copyText(url, t('Share link copied'));
    } catch (e) { errorToast(e); } finally { setBusy(false); }
  };
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal share-dialog" role="dialog" aria-label={t('Share file')}>
        <div class="modal-title">{t('Share file')}</div>
        <p class="small"><b>{name}</b></p>
        {!link && (
          <label class="field"><span>{t('Link lifetime')}</span>
            <select class="share-lifetime" value={lifetime} onChange={(e) => setLifetime(e.currentTarget.value)}>
              {SHARE_LIFETIMES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
            </select>
          </label>
        )}
        {!link && <p class="muted small">{t('Anyone with the link can read this file and download it without signing in. You can revoke it under Settings → Sharing.')}</p>}
        {link && (
          <>
            <div class="share-link-row"><input class="share-link" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} /><button class="btn small" onClick={() => copyText(link.url, t('Share link copied'))}>{t('Copy')}</button></div>
            <p class="muted small">{link.expiresAt ? t('Expires {d}', { d: new Date(link.expiresAt).toLocaleString(uiLocale()) }) : t('Never expires')}</p>
          </>
        )}
        <div class="modal-actions">
          <span class="spacer" />
          <button class="btn" onClick={close}>{link ? t('Done') : t('Cancel')}</button>
          {!link && <button class="btn primary" data-action="create-share" disabled={busy} onClick={create}>{t('Create link')}</button>}
        </div>
      </div>
    </div>
  );
}
