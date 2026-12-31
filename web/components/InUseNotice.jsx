// "This conversation is in use by another program" (update39): Codex lets one
// program at a time use a conversation. Above that conversation's input until
// a retry is taken, what waited went to a branch, or it is closed; what was
// not sent stays (actions.js inUseOf). While it shows it keeps up with the
// server (update44): whether the conversation is free again, whether it can be
// branched by now, and in Details which Codex to quit. Nothing is sent,
// branched or ended by itself.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t, uiLocale } from '../i18n.js';
import { useStore } from '../store.js';
import { branchInUse, chatKey, closeInUse, inUseOf, isCodexLockError, retryInUse } from '../actions.js';
import { CopyCommand, RunAs } from './CopyHelp.jsx';
import { IconClose } from './icons.jsx';

export const inUseReason = () => t('This conversation is in use by another program, which may still be running in the background. Quit that program completely and try again, or continue in a branch of this conversation.');
const KEEP_UP_MS = 3000;

const when = (ms) => { const d = new Date(ms); const today = d.toDateString() === new Date().toDateString(); return d.toLocaleString(uiLocale(), { ...(today ? {} : { month: 'short', day: 'numeric' }), hour: '2-digit', minute: '2-digit' }); };

/** Which program it is, and how to quit it: never the background service of Codex, which other conversations need. */
function Holder({ lock }) {
  const phone = useStore((s) => !!s.mobile);
  const list = lock.terminals || [];
  if (list.length) {
    return (
      <>
        <p>{list.length === 1 ? t('Codex is running in a terminal on the server. Quit it there:') : t('Codex is running in several terminals on the server. Quit the one that has this conversation open:')}</p>
        <ul>
          {list.map((x) => (
            <li key={x.pid} data-codex-terminal={x.pid}>
              <span>{x.cwd ? t('Started {t} in {d}', { t: when(x.start), d: x.cwd }) : t('Started {t}', { t: when(x.start) })}{x.here ? ` — ${t('the folder of this conversation')}` : ''}</span>
              <CopyCommand command={`kill ${x.pid}`} label={t('Copy the command')} />
            </li>
          ))}
        </ul>
        <p class="muted">{t('If you can’t find that terminal, run its command on the server. It ends only that Codex, as quitting it would.')}</p>
        <RunAs only={phone} />
        <p class="muted">{t('After quitting, Codex may keep the conversation for about a minute.')}</p>
      </>
    );
  }
  if (lock.status === 'service') return <p>{lock.branch ? t('A background service of Codex has it open, and no Codex is running in a terminal. Wait a little and try again, or branch the conversation.') : t('A background service of Codex has it open, and no Codex is running in a terminal. Wait a little and try again.')}</p>;
  return <p>{t('Usually it is ChatGPT, or Codex in a terminal.')}{lock.platform === 'darwin' ? ` ${t('⌘Q quits a program; closing its window is not enough.')}` : ''}</p>;
}

export function InUseNotice({ agent, sessionId }) {
  const key = chatKey(agent, sessionId);
  const notice = useStore((s) => JSON.stringify(inUseOf(s, key), (k, v) => (typeof v === 'function' ? true : v)));
  const v = JSON.parse(notice);
  const folder = useStore((s) => (s.chats[key] || {}).cwd || (s.repo && s.repo.path) || '');
  const [lock, setLock] = useState(null); // who holds it, and whether it can be branched
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);
  const shown = !!v;
  const before = (v && v.before) || '';
  useEffect(() => { setDetails(false); setLock(null); }, [shown, sessionId]);
  // As long as it shows, unless the page is hidden (then as soon as it is back).
  useEffect(() => {
    if (!shown || !sessionId) return undefined;
    let gone = false; let timer = null; let branch = false; let asking = false;
    const ask = async () => {
      if (asking || gone) return;
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      asking = true;
      try {
        const r = await api.get('/api/agents/codex-lock', { sessionId, before, folder, ...(branch ? { branch: '1' } : {}) });
        if (gone) return;
        branch = r.branch;
        setLock(r);
      } catch { /* asked again */ } finally { asking = false; }
      if (!gone) timer = setTimeout(ask, KEEP_UP_MS);
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { gone = true; clearTimeout(timer); document.removeEventListener('visibilitychange', ask); };
  }, [shown, sessionId, before, folder, busy]);
  if (!v) return null;
  const retry = async () => { setBusy(true); try { await retryInUse(key); } finally { setBusy(false); } };
  const waiting = busy || v.busy;
  const able = v.queued || v.drafts.length || v.again;
  const free = !!lock && lock.status === 'free';
  const text = free ? (able ? t('This conversation is free again. Retry sends what is waiting.') : t('This conversation is free again.'))
    : lock && !lock.branch ? t('This conversation is in use by another program, which may still be running in the background. Quit that program completely and try again.') : inUseReason();
  return (
    <div class={`in-use-notice${free ? ' free' : ''}`} role="alert" data-in-use={sessionId}>
      <div class="in-use-text">
        <div>{text}</div>
        {lock && !lock.branch && !free && !before && <div class="muted" data-no-branch-yet>{t('You can branch this conversation once its first reply is finished.')}</div>}
      </div>
      <button class="btn icon tiny in-use-close" data-action="close-in-use" aria-label={t('Close')} title={t('Close')} onClick={() => closeInUse(key)}><IconClose size={12} /></button>
      {v.branchError && <div class="in-use-failed">{v.branchError}</div>}
      <div class="in-use-actions">
        {able && <button class="btn small primary" data-action="retry-in-use" disabled={waiting} onClick={retry}>{waiting && !v.branching ? t('Retrying…') : t('Retry')}</button>}
        {lock && lock.branch && <button class="btn small" data-action="branch-in-use" disabled={waiting} onClick={() => branchInUse(key)}>{v.branching ? t('Branching…') : t('Branch conversation')}</button>}
        {!free && <button class="btn small" data-action="in-use-details" aria-expanded={details} onClick={() => setDetails(!details)}>{t('Details')}</button>}
      </div>
      {details && !free && (
        <div class="in-use-details">
          <Holder lock={lock || {}} />
          <code>{v.error}</code>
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
