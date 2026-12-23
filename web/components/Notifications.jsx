// Notifications: the Settings page (Telegram, SMTP and the event table), the
// workbench popups in the upper right, desktop system notifications for
// background tabs, and the links in Telegram / email messages.
import { holdClock, holdDuration } from '../holdui.js';
import { desktop } from '../desktop.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t, uiLocale } from '../i18n.js';
import { errorToast, toast, showDialog, confirmDialog, openRepo, selectConversation, activeTab } from '../actions.js';
import { IconClose, IconSettings, IconBell } from './icons.jsx';
import { TaskNoticePopup } from './GoalTask.jsx';
import { AGENT_NAMES } from '../agentnames.js';

export const EVENT_LABELS = {
  loginCode: 'Login verification code',
  loginLog: 'Login log',
  aiWaiting: 'AI waiting for input',
  longTask: 'Long task finished',
  usageLimit: 'Usage limit',
};
/** Notices without a row of their own follow this row's channels and pause (server/notify.js). */
const ROUTE_OF = { taskRunning: 'longTask', taskStopFailed: 'longTask', limitHit: 'usageLimit', queueStarted: 'usageLimit', queuePaused: 'usageLimit', queueFinished: 'longTask' };
export const routeOf = (type) => (EVENT_LABELS[type] ? type : ROUTE_OF[type] || 'longTask');
const AGENT = AGENT_NAMES;
const MASK = '••••••••';

export async function loadNotifications() {
  try { setState({ notifications: await api.get('/api/notifications') }); } catch { /* signed out */ }
}

// ---------------------------------------------------------------------------
// Per-browser preferences (desktop system notifications need this browser's permission).

const SYSTEM_KEY = 'webaitex-system-notifications';

/**
 * The desktop app (WebAiTeX): the app's bridge for native
 * notifications (null in a browser). The app shows them while its window is
 * minimized, hidden in the background or not focused; a click restores the
 * window and calls back with the notification's id.
 */
export const desktopApp = desktop;
const desktopEvents = new Map(); // native notification id -> event
let desktopSeq = 0;
// The part of an event a notification's click needs (the app hands it to the
// window that shows the event's repository, which may be another window).
const clickEvent = (ev) => ({
  id: ev.id, type: ev.type, repo: ev.repo || null, agent: ev.agent || null, sessionId: ev.sessionId || null,
  requestId: ev.requestId || null, itemId: ev.itemId || null, final: ev.final ? String(ev.final).slice(0, 200) : null, sessionRecord: ev.sessionRecord || null,
});
if (desktopApp) {
  desktopApp.onNotificationClick((id, ev) => {
    const mine = desktopEvents.get(id);
    desktopEvents.delete(id);
    const target = mine || (ev && typeof ev === 'object' ? ev : null);
    if (target) openNotificationTarget(target);
  });
}

// A browser asks first (this browser's switch). The desktop app has the switch
// in its menu bar (Show System Notifications), and notify() answers false when it is off.
const systemEnabled = () => {
  if (desktopApp) return true;
  try { const v = localStorage.getItem(SYSTEM_KEY); return v === '1' || (v === null && !!desktopApp); } catch { return !!desktopApp; }
};
const systemUsable = () => systemEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted';
/** The workbench is out of sight: a hidden tab, or (desktop app) a minimized, hidden or unfocused window. */
const inBackground = () => document.visibilityState !== 'visible' || (!!desktopApp && !document.hasFocus());

// ---------------------------------------------------------------------------
// Settings page.

function ChannelResult({ result }) {
  if (!result) return null;
  if (result.pending) return <div class="channel-result muted small" role="status" data-seq={result.seq}>{t('Sending a test message…')}</div>;
  return (
    <div class={`channel-result small ${result.ok ? 'ok' : 'bad'}`} role={result.ok ? 'status' : 'alert'} data-seq={result.seq}>
      {result.ok ? result.message : `${t(KIND_LABELS[result.kind] || 'Error')}: ${result.message}`}
    </div>
  );
}

const KIND_LABELS = {
  connection: 'Connection error', tls: 'TLS error', authentication: 'Authentication error', recipient: 'Recipient error',
  sender: 'Sender error', message: 'Message rejected', configuration: 'Incomplete settings',
};

/** Enable switch (effective and saved at once) and Clear configuration, shared by both channels. */
function ChannelHead({ channel, title, view, onCleared }) {
  const c = view[channel];
  const setEnabled = async (on) => {
    try { setState({ notifications: await api.put('/api/notifications/channel-enabled', { channel, enabled: on }) }); } catch (e) { errorToast(e); }
  };
  const clear = async () => {
    const ok = await confirmDialog(t('Clear the {c} configuration?', { c: title }), t('The saved values of this channel are deleted. Its Enable switch and the event selections are kept.'), { okLabel: t('Clear configuration') });
    if (!ok) return;
    try { setState({ notifications: await api.post('/api/notifications/channel-clear', { channel }) }); onCleared(); toast(t('{c} configuration cleared', { c: title })); } catch (e) { errorToast(e); }
  };
  return (
    <div class="channel-head">
      <h4>{title} {c.configured && <span class="status-pill accepted">{t('Configured')}</span>}</h4>
      <label class="check channel-enable"><input type="checkbox" role="switch" data-action="enable" checked={!!c.enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} /> {t('Enable')}</label>
      <span class="spacer" />
      <button class="btn small" data-action="clear" onClick={clear} title={t('Delete the saved values of this channel')}>{t('Clear configuration')}</button>
    </div>
  );
}

let testSeq = 0;
async function testSaved(channel, setResult) {
  const seq = ++testSeq;
  setResult({ pending: true, seq });
  try { setResult({ ...(await api.post('/api/notifications/test', { channel })), seq }); } catch (e) { setResult({ ok: false, kind: 'connection', message: e.message, seq }); }
}

function TelegramForm({ view }) {
  const [token, setToken] = useState('');
  const [chatId, setChatId] = useState(view.telegram.chatId || '');
  const [result, setResult] = useState(null);
  useEffect(() => { setChatId(view.telegram.chatId || ''); }, [view.telegram.chatId]);
  const enabled = !!view.telegram.enabled;
  const dirty = token !== '' || chatId !== (view.telegram.chatId || '');
  const save = async () => {
    try {
      setState({ notifications: await api.put('/api/notifications/channel', { channel: 'telegram', values: { token, chatId } }) });
      setToken('');
      toast(t('Telegram settings saved'));
    } catch (e) { errorToast(e); }
  };
  return (
    <section id="notify-telegram" class={`channel-form ${enabled ? '' : 'disabled'}`} data-enabled={enabled ? 'true' : 'false'}>
      <ChannelHead channel="telegram" title="Telegram" view={view} onCleared={() => { setToken(''); setChatId(''); setResult(null); }} />
      <fieldset disabled={!enabled}>
        <label class="field"><span>{t('Bot token')}</span>
          <input type="password" autocomplete="off" spellcheck={false} data-field="token" value={token}
            placeholder={view.telegram.tokenSet ? `${view.telegram.tokenMasked} (${t('saved; leave blank to keep')})` : '123456:ABC…'}
            onInput={(e) => { setToken(e.currentTarget.value); setResult(null); }} />
        </label>
        <label class="field"><span>{t('Destination chat ID')}</span>
          <input type="text" spellcheck={false} data-field="chatId" value={chatId} placeholder="123456789" onInput={(e) => { setChatId(e.currentTarget.value); setResult(null); }} />
        </label>
        <div class="row-actions">
          <button class="btn small" data-action="test" disabled={!view.telegram.configured || dirty} onClick={() => testSaved('telegram', setResult)}
            title={t('Send a test message with the saved configuration')}>{t('Test')}</button>
          <button class="btn small primary" data-action="save" disabled={!dirty} onClick={save}>{t('Save')}</button>
        </div>
      </fieldset>
      <ChannelResult result={result} />
    </section>
  );
}

const smtpForm = (v0) => ({ host: v0.host || '', port: String(v0.port || 587), tls: v0.tls || 'starttls', user: v0.user || '', password: '', from: v0.from || '', to: v0.to || '' });

function SmtpForm({ view }) {
  const v0 = view.smtp;
  const [f, setF] = useState(() => smtpForm(v0));
  const [result, setResult] = useState(null);
  useEffect(() => { setF((x) => ({ ...smtpForm(v0), password: x.password })); }, [v0.host, v0.port, v0.tls, v0.user, v0.from, v0.to]);
  // Editing clears the result of a test of the previous configuration.
  const set = (k) => (e) => { const val = e.currentTarget.value; setResult(null); setF((x) => ({ ...x, [k]: val, ...(k === 'tls' && (x.port === '587' || x.port === '465' || x.port === '25') ? { port: val === 'tls' ? '465' : val === 'none' ? '25' : '587' } : {}) })); };
  const enabled = !!v0.enabled;
  const saved = smtpForm(v0);
  const dirty = Object.keys(saved).some((k) => String(f[k]) !== String(saved[k]));
  const save = async () => {
    try {
      setState({ notifications: await api.put('/api/notifications/channel', { channel: 'smtp', values: { ...f, port: Number(f.port) } }) });
      setF((x) => ({ ...x, password: '' }));
      toast(t('Email settings saved'));
    } catch (e) { errorToast(e); }
  };
  const field = (k, label, props = {}) => (
    <label class="field"><span>{label}</span><input data-field={k} value={f[k]} onInput={set(k)} spellcheck={false} {...props} /></label>
  );
  return (
    <section id="notify-smtp" class={`channel-form ${enabled ? '' : 'disabled'}`} data-enabled={enabled ? 'true' : 'false'}>
      <ChannelHead channel="smtp" title={t('Email (SMTP)')} view={view} onCleared={() => { setF(smtpForm({})); setResult(null); }} />
      <fieldset disabled={!enabled}>
        <div class="field-grid">
          {field('host', t('SMTP host'), { placeholder: 'smtp.example.com' })}
          {field('port', t('Port'), { type: 'number', min: 1, max: 65535 })}
        </div>
        <label class="field"><span>{t('TLS')}</span>
          <select data-field="tls" value={f.tls} onChange={set('tls')}>
            <option value="starttls">{t('STARTTLS (usually port 587)')}</option>
            <option value="tls">{t('TLS from the start (usually port 465)')}</option>
            <option value="none">{t('None (trusted local relay only)')}</option>
          </select>
        </label>
        <div class="field-grid">
          {field('user', t('Username'), { autocomplete: 'off' })}
          <label class="field"><span>{t('Password')}</span>
            <input type="password" data-field="password" autocomplete="new-password" value={f.password} onInput={set('password')}
              placeholder={v0.passwordSet ? `${MASK} (${t('saved; leave blank to keep')})` : ''} />
          </label>
        </div>
        <div class="field-grid">
          {field('from', t('Sender'), { type: 'email', placeholder: 'webaitex@example.com' })}
          {field('to', t('Recipient'), { type: 'email', placeholder: 'you@example.com' })}
        </div>
        <div class="row-actions">
          <button class="btn small" data-action="test" disabled={!v0.configured || dirty} onClick={() => testSaved('smtp', setResult)}
            title={t('Send a test email to the saved recipient with the saved configuration')}>{t('Test')}</button>
          <button class="btn small primary" data-action="save" disabled={!dirty} onClick={save}>{t('Save')}</button>
        </div>
      </fieldset>
      <ChannelResult result={result} />
    </section>
  );
}

function fmtUntil(ms) { return new Date(ms).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' }); }

/**
 * This browser's switch for desktop notifications while its tab is in the
 * background (Settings → UI → This device, 0.4.0 §2). Kept in this browser;
 * the desktop app has its own in the menu bar.
 */
export function BrowserNotificationSwitch() {
  const [system, setSystem] = useState(systemEnabled);
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const toggleSystem = async (on) => {
    if (on && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      try { setPerm(await Notification.requestPermission()); } catch { /* unsupported */ }
    }
    try { localStorage.setItem(SYSTEM_KEY, on ? '1' : '0'); } catch { /* private window */ }
    setSystem(on);
  };
  if (desktopApp) return null;
  return (
    <>
      <label class="check"><input type="checkbox" role="switch" data-setting="system" checked={system} onChange={(e) => toggleSystem(e.currentTarget.checked)} /> {t('Desktop notifications when this tab is in the background (this browser)')}</label>
      {system && perm !== 'granted' && <div class="muted small">{perm === 'denied' ? t('The browser blocked notifications for this site; workbench popups are shown instead.') : t('The browser has not allowed notifications yet; workbench popups are shown instead.')}</div>}
    </>
  );
}

function EventTable({ view }) {
  const put = async (events, extra = {}) => {
    try { setState({ notifications: await api.put('/api/notifications/events', { events, linkBase: location.origin, ...extra }) }); } catch (e) { errorToast(e); }
  };
  // A disabled or incomplete channel greys out its event column.
  const tg = view.telegram.configured && view.telegram.enabled;
  const em = view.smtp.configured && view.smtp.enabled;
  const cell = (type, ch, enabled, why) => (
    <td class={`event-cell ${enabled ? '' : 'disabled'}`} title={enabled ? undefined : why}>
      <input type="checkbox" role="switch" data-event={type} data-channel={ch} disabled={!enabled} checked={!!view.events[type][ch] && enabled}
        aria-label={`${t(EVENT_LABELS[type])}: ${ch === 'popup' ? t('Popup or system notification (browser or desktop app)') : ch === 'telegram' ? 'Telegram' : t('Email')}`}
        onChange={(e) => put({ [type]: { [ch]: e.currentTarget.checked } })} />
    </td>
  );
  return (
    <section id="notify-events">
      <h4>{t('Events')}</h4>
      <table class="event-table">
        <thead><tr><th>{t('Event')}</th><th title={t('Popup or system notification (browser or desktop app)')}>{t('App')}</th><th class={tg ? '' : 'disabled'}>Telegram</th><th class={em ? '' : 'disabled'}>{t('Email')}</th></tr></thead>
        <tbody>
          {Object.keys(EVENT_LABELS).map((type) => {
            const paused = view.pauses && view.pauses[type];
            return (
              <tr key={type} data-row={type} id={`notify-row-${type}`}>
                <th scope="row">
                  <div>{t(EVENT_LABELS[type])}</div>
                  {type === 'aiWaiting' && <label class="inline-num small">{t('after')} <input type="number" min={1} max={3600} value={view.events.aiWaiting.delaySec} data-setting="delaySec"
                    onChange={(e) => put({ aiWaiting: { delaySec: Number(e.currentTarget.value) } })} /> {t('s')}</label>}
                  {type === 'longTask' && <label class="inline-num small">{t('at least')} <input type="number" min={1} max={60} value={view.events.longTask.thresholdMin} data-setting="thresholdMin"
                    onChange={(e) => put({ longTask: { thresholdMin: Number(e.currentTarget.value) } })} /> {t('min')}</label>}
                  {type === 'usageLimit' && (
                    // When each usage-limit notice fires (WebAiTeX learns of a limit only when a turn ends with it).
                    <ul class="event-help muted small" data-help="usageLimit">
                      <li><strong>{t('Limit reached')}</strong>: {t('when Claude or Codex ends a turn because of a usage limit. WebAiTeX learns of a limit only then, never in advance. Once per agent and reset; without a reset time, at most once an hour.')}</li>
                      <li><strong>{t('Queue started')}</strong>: {t('when the held queue starts sending after the reset. Not sent if the queue was emptied. Each hold has its own switch on the hold line.')}</li>
                      <li><strong>{t('Queue paused')}</strong>: {t('after 3 refusals in a row.')}</li>
                      <li><strong>{t('Queue finished')}</strong>: {t('when the last held message’s reply ends. It goes through Long tasks, with its own switch on the hold line.')}</li>
                    </ul>
                  )}
                  {paused && <div class="small paused-note">{t('Paused until {t}', { t: fmtUntil(paused) })} <button class="linkish" onClick={async () => { await api.post('/api/notifications/resume', { type }); loadNotifications(); }}>{t('Resume')}</button></div>}
                </th>
                {cell(type, 'popup', type !== 'loginCode', t('Verification codes are never shown in the workbench'))}
                {cell(type, 'telegram', tg, view.telegram.enabled ? t('Configure and save Telegram first') : t('Telegram is disabled'))}
                {cell(type, 'smtp', em, view.smtp.enabled ? t('Configure and save email first') : t('Email is disabled'))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="muted small">{t('Without a selected channel, a browser away for more than 30 days verifies over SSH.')}</div>
      {['telegram', 'smtp'].map((c) => view.lastErrors && view.lastErrors[c] && (
        <div key={c} class="channel-result bad small" data-delivery-error={c} role="alert">{c === 'telegram' ? 'Telegram' : t('Email')} · {new Date(view.lastErrors[c].at).toLocaleString(uiLocale())}: {view.lastErrors[c].message}</div>
      ))}
      <label class="check"><input type="checkbox" role="switch" data-setting="sound" checked={view.sound} onChange={(e) => put({}, { sound: e.currentTarget.checked })} /> {t('Play a sound with workbench popups')}</label>
      {/* This browser's background notifications: Settings → UI → This device (0.4.0 §2); the desktop app's are in its menu bar. */}
      {view.linkBase && <div class="muted small">{t('Links in messages open {u}', { u: view.linkBase })}</div>}
    </section>
  );
}

export function NotificationSettings() {
  const view = useStore((s) => s.notifications);
  useEffect(() => { loadNotifications(); }, []);
  if (!view) return <div class="muted pad">{t('Loading…')}</div>;
  return (
    <div class="notification-settings">
      <section><p class="muted small">{t('Send verification codes, sign-in logs and agent events to Telegram or email. Credentials stay on the server; saved secrets are masked.')}</p></section>
      <TelegramForm view={view} />
      <SmtpForm view={view} />
      <EventTable view={view} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Popups.

function describe(ev) {
  if (ev.type === 'loginLog') return { head: t('Sign-in: {m}', { m: t(ev.method) }), body: `${ev.device} · ${ev.ip || t('Unavailable')}` };
  if (ev.type === 'aiWaiting') return { head: t('{a} is waiting for you', { a: AGENT[ev.agent] || ev.agent }), body: `${ev.kind === 'question' ? t('Question') : t('Approval')}: ${ev.title || ''} · ${ev.repoName || ''}` };
  if (ev.type === 'longTask') {
    const how = ev.stopReason === 'tokens' ? t('was stopped at its token limit') : ev.stopReason === 'duration' ? t('was stopped at its time limit')
      : ev.outcome === 'success' ? t('finished') : ev.outcome === 'interrupted' ? t('was interrupted') : t('failed');
    return { head: t('{a} {h} after {m} min', { a: AGENT[ev.agent] || ev.agent, h: how, m: ev.activeMin }), body: `${ev.repoName || ''}${ev.final ? ` · ${String(ev.final).replace(/\s+/g, ' ').slice(0, 140)}` : ''}` };
  }
  if (ev.type === 'taskRunning') return { head: t('{a} is still working after {m} min', { a: AGENT[ev.agent] || ev.agent, m: ev.activeMin }), body: [ev.repoName, ev.title].filter(Boolean).join(' · ') };
  if (ev.type === 'taskStopFailed') return { head: t('{a} could not be stopped', { a: AGENT[ev.agent] || ev.agent }), body: `${ev.error || ''} · ${ev.repoName || ''}` };
  const a = AGENT[ev.agent] || ev.agent;
  const where = [ev.repoName, ev.title].filter(Boolean).join(' · ');
  if (ev.type === 'limitHit') return { head: ev.until ? t('{a} reached its usage limit · the queue sends at {t} (in {d})', { a, t: holdClock(ev.until), d: holdDuration(ev.until) }) : t('{a} reached its usage limit', { a }), body: where };
  if (ev.type === 'queueStarted') return { head: t('{a}: the usage limit has reset, the queue is being sent', { a }), body: where };
  if (ev.type === 'queuePaused') return { head: t('{a}: the queue is paused after {n} rejected tries', { a, n: ev.rejections || 3 }), body: where };
  if (ev.type === 'queueFinished') return { head: t('{a} finished the held queue', { a }), body: where };
  return { head: ev.title || '', body: '' };
}

let audioCtx = null;
function chime() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, audioCtx.currentTime);
    o.frequency.setValueAtTime(1175, audioCtx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.4);
  } catch { /* no audio */ }
}

/** Show each event once per browser: the first tab to claim it (visible tabs first) shows it. */
async function claim(id) {
  const key = `webaitex-notified:${id}`;
  const take = () => {
    try {
      if (localStorage.getItem(key)) return false;
      localStorage.setItem(key, String(Date.now()));
      // Forget old claims.
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith('webaitex-notified:') && Date.now() - Number(localStorage.getItem(k)) > 86400_000) localStorage.removeItem(k);
      }
      return true;
    } catch { return true; }
  };
  if (navigator.locks && navigator.locks.request) return navigator.locks.request('webaitex-notify', () => take());
  return take();
}

/** Open what a notification is about: the approval or question, the final message, or the device record. */
export async function openNotificationTarget(ev) {
  const s = getState();
  if (ev.type === 'loginLog') {
    setState({ activity: 'settings', settingsPage: 'login', settingsAnchor: { id: 'sessions', at: Date.now() }, highlightSession: ev.sessionRecord || null });
    return;
  }
  if (ev.repo && (!s.repo || s.repo.path !== ev.repo)) await openRepo(ev.repo);
  if (!ev.agent) return;
  setState({ activity: ev.agent, lastAgent: ev.agent, ...(getState().mobile ? { mobileDrawer: true, mobilePane: 'agent', mobileSheet: null } : {}) });
  if (ev.sessionId) selectConversation(ev.agent, activeTab(), ev.sessionId);
  // Scroll to the request card, or to the last message.
  const deadline = Date.now() + 4000;
  const find = () => {
    const panel = document.querySelector('.agent-panel .messages');
    const target = ev.requestId ? document.querySelector(`.approval[data-request-id="${CSS.escape(ev.requestId)}"]`) : turnMessage(panel, ev);
    if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1400); return; }
    if (Date.now() < deadline) setTimeout(find, 150);
  };
  setTimeout(find, 50);
}

/**
 * The final message of the turn an alert is about: its item, else the
 * assistant message containing its final text, else (no turn recorded) the
 * last assistant message. Later turns in the conversation do not move it.
 */
function turnMessage(panel, ev) {
  if (!panel) return null;
  if (ev.itemId) {
    const el = panel.querySelector(`[data-item-id="${CSS.escape(ev.itemId)}"]`);
    if (el) return el.closest('.msg.assistant') || el;
  }
  const all = [...panel.querySelectorAll('.msg.assistant')];
  if (ev.final) {
    const want = String(ev.final).replace(/\s+/g, ' ').trim().slice(0, 120);
    const hit = all.filter((m) => m.textContent.replace(/\s+/g, ' ').includes(want.slice(0, 60))).pop();
    if (hit) return hit;
    if (ev.itemId) return null; // keep looking while the history loads
  }
  return all.pop() || null;
}

export function openNotificationSettings(type) {
  setState({ activity: 'settings', settingsPage: 'notifications', settingsAnchor: { id: `notify-row-${type}`, at: Date.now() } });
}

/** Switching repositories: close the previous repository's popups; account-level alerts stay. */
export function dismissRepoPopups(repoPath) {
  if (!repoPath) return;
  setState((s) => ({ popups: (s.popups || []).filter((ev) => !ev.repo || ev.repo !== repoPath) }));
}

/** A notification arrived over the live connection. */
export async function handleNotification(ev) {
  if (!ev || !ev.id) return;
  const visible = document.visibilityState === 'visible';
  // A background tab (or, in the desktop app, a window not in focus) lets the visible or
  // focused one take the event first: it shows a popup, and no native notification appears.
  if (!visible || (desktopApp && !document.hasFocus())) await new Promise((r) => setTimeout(r, 700));
  if (!(await claim(ev.id))) return;
  const view = getState().notifications || {};
  // The desktop app: a native notification while the window is out of sight; the popup otherwise (never both).
  if (desktopApp && inBackground() && systemEnabled()) {
    const d = describe(ev);
    const id = `n${++desktopSeq}`;
    desktopEvents.set(id, ev);
    while (desktopEvents.size > 50) desktopEvents.delete(desktopEvents.keys().next().value);
    let shown = false;
    try { shown = await desktopApp.notify({ id, title: d.head, body: d.body, silent: view.sound === false, repo: ev.repo || null, event: clickEvent(ev) }); } catch { /* fall back to the popup */ }
    if (shown) return;
    desktopEvents.delete(id);
  }
  if (!desktopApp && document.visibilityState !== 'visible' && systemUsable()) {
    const d = describe(ev);
    try {
      const n = new Notification(d.head, { body: d.body, tag: ev.id, icon: '/favicon-64.png' });
      n.onclick = () => { window.focus(); openNotificationTarget(ev); n.close(); };
      return;
    } catch { /* fall back to the popup */ }
  }
  setState((s) => ({ popups: [...(s.popups || []), ev].slice(-5) }));
  if (view.sound !== false) chime();
}

function Popup({ ev }) {
  const [hover, setHover] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [minutes, setMinutes] = useState('10');
  const timer = useRef();
  // 12 s on screen; the timer pauses while the pointer is inside the popup
  // (its buttons included) or the duration picker is open, then resumes with
  // the time that was left.
  const left = useRef(12000);
  const started = useRef(0);
  const close = () => setState((s) => ({ popups: (s.popups || []).filter((x) => x.id !== ev.id) }));
  useEffect(() => {
    clearTimeout(timer.current);
    if (hover || pausing) return undefined;
    started.current = Date.now();
    timer.current = setTimeout(close, Math.max(600, left.current));
    return () => { clearTimeout(timer.current); left.current = Math.max(0, left.current - (Date.now() - started.current)); };
  }, [hover, pausing]);
  const d = describe(ev);
  const doPause = async () => {
    const m = Number(minutes);
    if (!PAUSE_MINUTES.includes(m)) return;
    const type = routeOf(ev.type); // notices without a row follow their route's row
    try { await api.post('/api/notifications/pause', { type, minutes: m }); toast(pausedToast(type, m)); close(); loadNotifications(); }
    catch (e) { errorToast(e); }
  };
  return (
    <div class={`notify-popup ${ev.type}`} role="alert" data-event-id={ev.id} data-event-type={ev.type}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button class="notify-main" onClick={() => { close(); openNotificationTarget(ev); }} title={t('Open')}>
        <IconBell size={16} />
        <span class="notify-text"><b>{d.head}</b><span class="muted small">{d.body}</span></span>
      </button>
      <div class="notify-actions">
        {!pausing && <button class="btn tiny" data-action="pause" onClick={() => setPausing(true)}>{t('Pause…')}</button>}
        {pausing && <PauseChooser value={minutes} onChange={setMinutes} onConfirm={doPause} onCancel={() => setPausing(false)} />}
        <button class="btn icon tiny" title={t('Notification settings')} aria-label={t('Notification settings')} onClick={() => { close(); openNotificationSettings(routeOf(ev.type)); }}><IconSettings size={13} /></button>
        <button class="btn icon tiny" title={t('Dismiss')} aria-label={t('Dismiss')} onClick={close}><IconClose size={13} /></button>
      </div>
    </div>
  );
}

/** The Mute for choices, in minutes: 1 min, 5 min, 10 min (the default), 30 min and 1 h. */
export const PAUSE_MINUTES = [1, 5, 10, 30, 60];
const minutesLabel = (m) => (m === 60 ? t('1 h') : t('{m} min', { m }));
/** Mute for: a dropdown of the five durations (default 10 min); the pause applies on confirm. */
function PauseChooser({ value, onChange, onConfirm, onCancel, autoFocus = true }) {
  const ref = useRef();
  useEffect(() => { if (autoFocus && ref.current) ref.current.focus(); }, []);
  return (
    <span class="notify-pause">
      <span class="pause-label small">{t('Mute for')}</span>
      <select ref={ref} class="pause-minutes" aria-label={t('Mute for')} value={String(value)} onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onConfirm(); } if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); } }}>
        {PAUSE_MINUTES.map((m) => <option key={m} value={String(m)}>{minutesLabel(m)}</option>)}
      </select>
      <button class="btn tiny primary" data-action="confirm-pause" onClick={onConfirm}>{t('Pause')}</button>
      {onCancel && <button class="btn tiny" onClick={onCancel}>{t('Cancel')}</button>}
    </span>
  );
}

const pausedToast = (type, m) => (m === 60 ? t('{e} paused for 1 h', { e: t(EVENT_LABELS[type]) }) : t('{e} paused for {m} min', { e: t(EVENT_LABELS[type]), m }));

/** The pause picker the email and Telegram "Pause" link opens in the workbench. */
export function PauseLinkDialog() {
  const req = useStore((s) => s.pauseLink);
  const [minutes, setMinutes] = useState('10');
  useEffect(() => { setMinutes('10'); }, [req && req.at]);
  if (!req) return null;
  const close = () => setState({ pauseLink: null });
  const confirm = async () => {
    try { await api.post('/api/notifications/pause', { type: req.type, minutes: Number(minutes) }); toast(pausedToast(req.type, Number(minutes))); close(); loadNotifications(); }
    catch (e) { errorToast(e); }
  };
  return (
    <div class="modal-back" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal pause-dialog" role="dialog" aria-label={t('Pause “{e}” notifications', { e: t(EVENT_LABELS[req.type]) })}>
        <div class="modal-title">{t('Pause “{e}” notifications', { e: t(EVENT_LABELS[req.type]) })}</div>
        <p class="muted small">{t('The pause applies to every device and channel.')}</p>
        <PauseChooser value={minutes} onChange={setMinutes} onConfirm={confirm} onCancel={close} />
      </div>
    </div>
  );
}

export function NotificationPopups() {
  const all = useStore((s) => s.popups || []);
  // A phone already shows a request that waits in the open repository (mobile/waiting.jsx, Approval.jsx).
  const repo = useStore((s) => (s.mobile && s.repo ? s.repo.path : null));
  const popups = repo ? all.filter((ev) => !(ev.type === 'aiWaiting' && ev.repo === repo)) : all;
  if (!popups.length) return null;
  // The ongoing-task notice stays until dismissed or until its task ends.
  return <div class="notify-stack" aria-live="polite">{popups.map((ev) => (ev.type === 'taskNotice' ? <TaskNoticePopup key={ev.id} ev={ev} /> : <Popup key={ev.id} ev={ev} />))}</div>;
}

// ---------------------------------------------------------------------------
// Links in Telegram and email messages: ?notify=open|pause|settings&type=…

export async function handleNotifyLink() {
  const u = new URL(location.href);
  const action = u.searchParams.get('notify');
  const type = u.searchParams.get('type');
  if (!action || !EVENT_LABELS[type]) return;
  const q = u.searchParams;
  // The repository is written relative to the server root (absolute outside it).
  let repo = q.get('repo') || null;
  if (repo && !repo.startsWith('/')) {
    try { repo = (await api.get('/api/fs/resolve', { repo })).repo; } catch { repo = null; }
  }
  const ev = { type, repo, agent: q.get('agent'), sessionId: q.get('session'), requestId: q.get('request'), itemId: q.get('item'), sessionRecord: q.get('device') };
  // Leave the address bar as it would be without the link parameters (the repository stays).
  for (const k of ['notify', 'type', 'agent', 'session', 'request', 'item', 'id', 'device']) q.delete(k);
  history.replaceState(null, '', u);
  if (action === 'settings') { openNotificationSettings(type); return; }
  if (action === 'open') { openNotificationTarget(ev); return; }
  if (action === 'pause') setState({ pauseLink: { type, at: Date.now() } });
}
