// "This conversation is in use by another program" (update39): Codex lets one
// program at a time use a conversation. Above that conversation's input until
// a retry is taken, what waited went to a branch, or it is closed; what was
// not sent stays (actions.js inUseOf). Release session…, in Details, only when
// the server can really end the process that holds it (a Codex CLI in a
// terminal, on Linux).
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { setState, useStore } from '../store.js';
import { branchInUse, chatKey, closeInUse, inUseOf, isCodexLockError, retryInUse } from '../actions.js';
import { IconClose } from './icons.jsx';

export const inUseReason = () => t('This conversation is in use by another program, which may still be running in the background. Quit that program completely and try again, or continue in a branch of this conversation.');

export function InUseNotice({ agent, sessionId }) {
  const key = chatKey(agent, sessionId);
  const notice = useStore((s) => JSON.stringify(inUseOf(s, key), (k, v) => (typeof v === 'function' ? true : v)));
  const v = JSON.parse(notice);
  const releasing = useStore((s) => !!s.releaseDialog);
  const [lock, setLock] = useState(null); // who holds it, and whether it can be branched
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);
  const shown = !!v;
  const before = (v && v.before) || '';
  useEffect(() => { setDetails(false); setLock(null); }, [shown, sessionId]);
  useEffect(() => {
    if (!shown || !sessionId) return undefined;
    let gone = false;
    api.get('/api/agents/codex-lock', { sessionId, before }).then((r) => { if (!gone) setLock(r); }, () => {});
    return () => { gone = true; };
  }, [shown, sessionId, before, busy, releasing]);
  if (!v) return null;
  const retry = async () => { setBusy(true); try { await retryInUse(key); } finally { setBusy(false); } };
  const waiting = busy || v.busy;
  const able = v.queued || v.drafts.length || v.again;
  return (
    <div class="in-use-notice" role="alert" data-in-use={sessionId}>
      <div class="in-use-text">
        {lock && !lock.branch ? t('This conversation is in use by another program, which may still be running in the background. Quit that program completely and try again.') : inUseReason()}
      </div>
      <button class="btn icon tiny in-use-close" data-action="close-in-use" aria-label={t('Close')} title={t('Close')} onClick={() => closeInUse(key)}><IconClose size={12} /></button>
      {v.branchError && <div class="in-use-failed">{v.branchError}</div>}
      <div class="in-use-actions">
        {able && <button class="btn small primary" data-action="retry-in-use" disabled={waiting} onClick={retry}>{waiting && !v.branching ? t('Retrying…') : t('Retry')}</button>}
        {lock && lock.branch && <button class="btn small" data-action="branch-in-use" disabled={waiting} onClick={() => branchInUse(key)}>{v.branching ? t('Branching…') : t('Branch conversation')}</button>}
        <button class="btn small" data-action="in-use-details" aria-expanded={details} onClick={() => setDetails(!details)}>{t('Details')}</button>
      </div>
      {details && (
        <div class="in-use-details">
          <div>{t('Usually it is ChatGPT, or Codex in a terminal.')}{lock && lock.platform === 'darwin' ? ` ${t('⌘Q quits a program; closing its window is not enough.')}` : ''}</div>
          <code>{v.error}</code>
          {lock && lock.status === 'owned' && <button class="btn small" data-action="release-session" onClick={() => setState({ releaseDialog: { sessionId } })}>{t('Release session…')}</button>}
        </div>
      )}
    </div>
  );
}

/** Why a queued message was not sent, beside it: the notice above says it while it shows. */
export function queuedError(q, noticeShown) {
  if (!q.error) return null;
  if (!isCodexLockError(q.error)) return q.error;
  return noticeShown ? null : inUseReason();
}
