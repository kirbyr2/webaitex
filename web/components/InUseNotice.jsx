// "This conversation is open in another program" (update39): Codex lets one
// program at a time use a conversation. Above that conversation's input until
// a retry is taken or it is closed; what was not sent stays (actions.js
// inUseOf). Release session… only when the server can really end the process
// that holds it (a Codex CLI in a terminal, on Linux).
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { setState, useStore } from '../store.js';
import { chatKey, closeInUse, inUseOf, isCodexLockError, retryInUse } from '../actions.js';
import { IconClose } from './icons.jsx';

export const inUseReason = () => t('This conversation is open in another program, such as ChatGPT. Quit that program completely and try again, or start a new conversation.');

export function InUseNotice({ agent, sessionId }) {
  const key = chatKey(agent, sessionId);
  const notice = useStore((s) => JSON.stringify(inUseOf(s, key), (k, v) => (typeof v === 'function' ? true : v)));
  const v = JSON.parse(notice);
  const releasing = useStore((s) => !!s.releaseDialog);
  const [lock, setLock] = useState(null);
  const [busy, setBusy] = useState(false);
  const shown = !!v;
  useEffect(() => {
    if (!shown || !sessionId) { setLock(null); return undefined; }
    let gone = false;
    api.get('/api/agents/codex-lock', { sessionId }).then((r) => { if (!gone) setLock(r); }, () => {});
    return () => { gone = true; };
  }, [shown, sessionId, busy, releasing]);
  if (!v) return null;
  const retry = async () => { setBusy(true); try { await retryInUse(key); } finally { setBusy(false); } };
  const waiting = busy || v.busy;
  const able = v.queued || v.drafts.length || v.again;
  return (
    <div class="in-use-notice" role="alert" data-in-use={sessionId}>
      <div class="in-use-text">
        {inUseReason()}{lock && lock.platform === 'darwin' ? ` ${t('⌘Q quits it; closing its window is not enough.')}` : ''}
      </div>
      <button class="btn icon tiny in-use-close" data-action="close-in-use" aria-label={t('Close')} title={t('Close')} onClick={() => closeInUse(key)}><IconClose size={12} /></button>
      <div class="in-use-actions">
        {able && <button class="btn small primary" data-action="retry-in-use" disabled={waiting} onClick={retry}>{waiting ? t('Retrying…') : t('Retry')}</button>}
        {lock && lock.status === 'owned' && <button class="btn small" data-action="release-session" onClick={() => setState({ releaseDialog: { sessionId } })}>{t('Release session…')}</button>}
      </div>
      <details class="in-use-details"><summary>{t('Details')}</summary><code>{v.error}</code></details>
    </div>
  );
}

/** Why a queued message was not sent, beside it: the notice above says it while it shows. */
export function queuedError(q, noticeShown) {
  if (!q.error) return null;
  if (!isCodexLockError(q.error)) return q.error;
  return noticeShown ? null : inUseReason();
}
