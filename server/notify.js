// Notification channels (Telegram, SMTP), the event routing table and
// delivery. The owner configures both channels in Settings → Login and
// Security → Notifications. Credentials stay on the server (config.json,
// mode 0600); the browser only ever sees them masked.
//
// Events:
//   loginCode  – a sign-in verification code (external channels only)
//   loginLog   – a successful sign-in or restoration
//   aiWaiting  – an agent still waits for an approval or an answer after a delay
//   longTask   – a Codex / Claude Code task that ran at least the threshold finished
//   usageLimit – an agent's usage limit holds a conversation's queue (agentqueue.js):
//                limitHit (always), queueStarted and queuePaused
// Running tasks also send, over the long-task route (its channels and pause;
// they have no rows of their own in Settings):
//   taskRunning    – a task is still running (its one-time running notification)
//   taskStopFailed – an automatic stop condition was reached but stopping failed
//   queueFinished  – a held queue was sent and its last reply finished
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { loadConfig, saveConfig, fileBrowserRoot } from './config.js';
import { relativeTo } from '../shared/links.js';
import { sendMail, SmtpError, TLS_MODES, redactSecrets } from './smtp.js';
import { noticeTime } from '../shared/holdtime.js';
import { modelName } from '../shared/agentnames.js';
import { ipPairLine } from '../shared/ip.js';

export const EVENT_TYPES = ['loginCode', 'loginLog', 'aiWaiting', 'longTask', 'usageLimit'];
export const CHANNELS = ['telegram', 'smtp'];

export const MINUTE_MS = 60_000;
export const SECOND_MS = MINUTE_MS / 60;

export const EVENT_DEFAULTS = {
  loginCode: { popup: false, telegram: false, smtp: false },
  loginLog: { popup: false, telegram: false, smtp: false },
  aiWaiting: { popup: true, telegram: false, smtp: false, delaySec: 15 },
  longTask: { popup: true, telegram: false, smtp: false, thresholdMin: 10 },
  // Telegram on by default: the point of a hold is that nobody needs to be watching.
  usageLimit: { popup: true, telegram: true, smtp: false },
};

const MASK = '••••••••';

export function notificationConfig(cfg = loadConfig()) {
  const n = cfg.notifications || {};
  const events = {};
  for (const k of EVENT_TYPES) events[k] = { ...EVENT_DEFAULTS[k], ...((n.events || {})[k] || {}) };
  events.loginCode.popup = false; // codes never appear in the workbench
  const telegram = { token: '', chatId: '', ...(n.telegram || {}) };
  const smtp = { host: '', port: 587, tls: 'starttls', user: '', password: '', from: '', to: '', ...(n.smtp || {}) };
  // Each channel has its own Enable switch. Channels saved before the switch
  // existed stay enabled when configured; new channels start disabled.
  for (const [name, c] of [['telegram', telegram], ['smtp', smtp]]) {
    if (typeof c.enabled !== 'boolean') c.enabled = channelConfigured(name, { telegram, smtp });
  }
  return {
    telegram,
    smtp,
    events,
    sound: n.sound !== false,
    pauses: { ...(n.pauses || {}) },
    linkBase: n.linkBase || '',
    lastErrors: { ...(n.lastErrors || {}) },
  };
}

function save(patch) {
  const cur = loadConfig().notifications || {};
  saveConfig({ notifications: { ...cur, ...patch } });
}

export const channelConfigured = (name, n = notificationConfig()) => (name === 'telegram'
  ? !!(n.telegram.token && n.telegram.chatId)
  : !!(n.smtp.host && n.smtp.from && n.smtp.to));

/** A channel delivers only while enabled and completely configured. */
export const channelActive = (name, n = notificationConfig()) => !!n[name].enabled && channelConfigured(name, n);

const maskTail = (s) => (s ? `${MASK}${String(s).slice(-4)}` : '');

/** What the browser sees: no secrets, only whether they are set. */
export function publicView() {
  const n = notificationConfig();
  const now = Date.now();
  const pauses = {};
  for (const [k, until] of Object.entries(n.pauses)) if (until > now) pauses[k] = until;
  return {
    telegram: { enabled: n.telegram.enabled, chatId: n.telegram.chatId, tokenSet: !!n.telegram.token, tokenMasked: maskTail(n.telegram.token), configured: channelConfigured('telegram', n) },
    smtp: { enabled: n.smtp.enabled, host: n.smtp.host, port: n.smtp.port, tls: n.smtp.tls, user: n.smtp.user, from: n.smtp.from, to: n.smtp.to, passwordSet: !!n.smtp.password, configured: channelConfigured('smtp', n) },
    events: n.events, sound: n.sound, pauses, linkBase: n.linkBase, lastErrors: n.lastErrors,
    minuteMs: MINUTE_MS,
  };
}

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Form values → a full channel config; blank secrets keep the saved ones. */
export function channelValues(name, values = {}) {
  const n = notificationConfig();
  if (name === 'telegram') {
    const token = str(values.token, 200);
    return { token: token && !token.startsWith(MASK) ? token : (values.clearToken ? '' : n.telegram.token), chatId: str(values.chatId, 100) };
  }
  if (name === 'smtp') {
    const password = typeof values.password === 'string' ? values.password : '';
    const port = Number(values.port);
    return {
      host: str(values.host, 255), port: Number.isInteger(port) && port > 0 && port < 65536 ? port : (values.tls === 'tls' ? 465 : 587),
      tls: TLS_MODES.includes(values.tls) ? values.tls : 'starttls', user: str(values.user, 255),
      password: password && !password.startsWith(MASK) ? password : (values.clearPassword ? '' : n.smtp.password),
      from: str(values.from, 255), to: str(values.to, 255),
    };
  }
  throw new Error('Unknown channel');
}

export function saveChannel(name, values) {
  const v = channelValues(name, values);
  save({ [name]: { ...v, enabled: notificationConfig()[name].enabled } });
  return publicView();
}

/** The channel's Enable switch: takes effect and is saved at once. */
export function setChannelEnabled(name, enabled) {
  const cur = notificationConfig()[name];
  save({ [name]: { ...cur, enabled: !!enabled } });
  return publicView();
}

/** Forget the channel's saved values (also while it is disabled). */
export function clearChannel(name) {
  const cur = notificationConfig()[name];
  const blank = name === 'telegram' ? { token: '', chatId: '' } : { host: '', port: 587, tls: 'starttls', user: '', password: '', from: '', to: '' };
  save({ [name]: { ...blank, enabled: cur.enabled } });
  recordError(name, null);
  return publicView();
}

export function saveEvents(events, extra = {}) {
  const n = notificationConfig();
  const next = { ...n.events };
  for (const [k, e] of Object.entries(events || {})) {
    if (!EVENT_TYPES.includes(k) || !e || typeof e !== 'object') continue;
    const cur = { ...next[k] };
    for (const c of ['popup', 'telegram', 'smtp']) if (typeof e[c] === 'boolean') cur[c] = e[c];
    if (k === 'aiWaiting' && e.delaySec != null) {
      const d = Number(e.delaySec);
      if (!Number.isFinite(d) || d < 1 || d > 3600) throw new Error('The waiting delay must be between 1 and 3600 seconds');
      cur.delaySec = Math.round(d);
    }
    if (k === 'longTask' && e.thresholdMin != null) {
      const m = Number(e.thresholdMin);
      if (!Number.isInteger(m) || m < 1 || m > 60) throw new Error('The long-task threshold must be 1–60 minutes');
      cur.thresholdMin = m;
    }
    if (k === 'loginCode') cur.popup = false;
    next[k] = cur;
  }
  const patch = { events: next };
  if (typeof extra.sound === 'boolean') patch.sound = extra.sound;
  if (typeof extra.linkBase === 'string' && /^https?:\/\/[^\s/]+$/.test(extra.linkBase)) patch.linkBase = extra.linkBase;
  save(patch);
  return publicView();
}

// ---------------------------------------------------------------------------
// Delivery.

const TELEGRAM_API = () => (process.env.WEBAITEX_TELEGRAM_API || 'https://api.telegram.org').replace(/\/$/, '');

export class DeliveryError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

/** Send one Telegram message; resolves { accepted, chatId } or throws DeliveryError (token redacted). */
export async function sendTelegram(cfg, text, { timeoutMs = 15000 } = {}) {
  const token = String(cfg.token || '');
  const scrub = (s) => redactSecrets(s, [token]);
  if (!token) throw new DeliveryError('configuration', 'No bot token is set');
  if (!cfg.chatId) throw new DeliveryError('configuration', 'No destination chat ID is set');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${TELEGRAM_API()}/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({ chat_id: cfg.chatId, text: String(text).slice(0, 4000), disable_web_page_preview: true }),
    });
  } catch (e) {
    throw new DeliveryError('connection', scrub(`Could not reach the Telegram Bot API: ${e.name === 'AbortError' ? 'timed out' : (e.cause && e.cause.code) || e.message}`));
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.ok && data && data.ok) return { accepted: true, chatId: cfg.chatId };
  const desc = scrub((data && data.description) || `HTTP ${res.status}`);
  if (res.status === 401 || res.status === 404) throw new DeliveryError('authentication', `Telegram rejected the bot token (${desc})`);
  if (res.status === 400 || res.status === 403) throw new DeliveryError('recipient', `Telegram could not deliver to chat ${cfg.chatId} (${desc})`);
  throw new DeliveryError('connection', `Telegram error: ${desc}`);
}

export async function sendEmail(cfg, subject, text) {
  try { return await sendMail(cfg, { subject, text }); }
  catch (e) { throw new DeliveryError(e instanceof SmtpError ? e.kind : 'connection', e.message); }
}

/** Test: send with the given (unsaved) form values. */
/** Send a test message with the configuration saved on the server. */
export async function testChannel(name) {
  const n = notificationConfig();
  const cfg = n[name];
  if (!channelConfigured(name, n)) return { ok: false, kind: 'configuration', message: 'Save a complete configuration first.' };
  const when = new Date().toLocaleString();
  try {
    if (name === 'telegram') {
      const r = await sendTelegram(cfg, `WebAiTeX test message (${when}). Telegram notifications work.`);
      return { ok: true, message: `Telegram accepted the message for chat ${r.chatId}.` };
    }
    const r = await sendEmail(cfg, 'WebAiTeX test message', `This is a test message from WebAiTeX (${when}).\n\nEmail notifications work.`);
    return { ok: true, message: `The SMTP server accepted the message for ${cfg.to} (${r.response}).` };
  } catch (e) {
    return { ok: false, kind: e.kind || 'connection', message: e.message };
  }
}

// ---------------------------------------------------------------------------
// Events.

export const events = new EventEmitter(); // 'popup' { scope: 'all' | repo, event }, 'changed'

const TITLES = {
  loginCode: 'WebAiTeX sign-in verification code',
  loginLog: 'WebAiTeX sign-in',
  aiWaiting: 'WebAiTeX: an agent is waiting for you',
  longTask: 'WebAiTeX: a long task finished',
  taskRunning: 'WebAiTeX: a task is still running',
  taskStopFailed: 'WebAiTeX: a task could not be stopped',
  limitHit: 'WebAiTeX: usage limit reached',
  queueStarted: 'WebAiTeX: the held queue is being sent',
  queuePaused: 'WebAiTeX: the held queue is paused',
  queueFinished: 'WebAiTeX: the held queue finished',
};
/** The settings row whose route (channels, pause) an event follows. */
const ROUTE_OF = { taskRunning: 'longTask', taskStopFailed: 'longTask', limitHit: 'usageLimit', queueStarted: 'usageLimit', queuePaused: 'usageLimit', queueFinished: 'longTask' };
const LIMIT_TYPES = { five_hour: '5-hour limit', weekly: 'weekly limit', seven_day: 'weekly limit', seven_day_opus: 'weekly Opus limit', seven_day_sonnet: 'weekly Sonnet limit' };
const limitName = (type) => LIMIT_TYPES[type] || 'usage limit';
const STOP_REASONS = { duration: 'its automatic stop duration was reached', tokens: 'its token limit was reached' };
const fmtActive = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${Math.round(min % 60)} min` : `${min} min`);

export function isPaused(type, now = Date.now()) {
  const until = notificationConfig().pauses[type];
  return !!until && until > now;
}

export function pause(type, minutes) {
  if (!EVENT_TYPES.includes(type) || type === 'loginCode') throw new Error('This notification cannot be paused');
  const m = Number(minutes);
  if (!Number.isInteger(m) || m < 1 || m > 60) throw new Error('Pause for 1–60 minutes');
  const n = notificationConfig();
  const until = Date.now() + m * MINUTE_MS;
  save({ pauses: { ...n.pauses, [type]: until } });
  events.emit('changed', publicView());
  return until;
}

export function resume(type) {
  const n = notificationConfig();
  const pauses = { ...n.pauses };
  delete pauses[type];
  save({ pauses });
  events.emit('changed', publicView());
}

function recordError(channel, message) {
  const n = notificationConfig();
  save({ lastErrors: { ...n.lastErrors, [channel]: message ? { at: Date.now(), message } : null } });
  events.emit('changed', publicView());
}

/** The agent as the notices name it: its model's name, or the custom one (as the web app shows it). */
export const agentNoticeName = (agent, cfg = loadConfig()) => modelName(agent, ((cfg && cfg.agentAppearance) || {})[agent]);

function linkFor(type, action, extra = {}) {
  const base = notificationConfig().linkBase;
  if (!base) return '';
  // The repository relative to the server root, as every stored link writes it (absolute outside the root).
  if (extra.repo) {
    const rel = relativeTo(fileBrowserRoot(), extra.repo);
    if (rel !== null) extra = { ...extra, repo: rel };
  }
  const u = new URL(base);
  u.searchParams.set('notify', action);
  u.searchParams.set('type', type);
  for (const [k, v] of Object.entries(extra)) if (v) u.searchParams.set(k, v);
  return u.toString();
}

/** The plain-text body of an external message. */
export function messageText(type, ev) {
  const lines = [];
  if (type === 'loginCode') {
    lines.push(`Your WebAiTeX sign-in verification code is ${ev.code}.`, '', `It is valid for ${ev.minutes} minutes and can be used once.`, ipPairLine(ev.ip, ev.peerIp), `Device: ${ev.device}`, 'If you did not try to sign in, ignore this message.');
    return lines.join('\n');
  }
  if (type === 'loginLog') {
    lines.push(`${ev.method} at ${new Date(ev.at).toLocaleString()}`, `Device: ${ev.device}`, ipPairLine(ev.firstIp, ev.firstPeerIp, { prefix: 'First visit — ' }), ipPairLine(ev.currentIp, ev.currentPeerIp, { prefix: 'Current visit — ' }));
  } else if (type === 'aiWaiting') {
    lines.push(`${agentNoticeName(ev.agent)} has been waiting ${ev.waitedSec} s for your ${ev.kind === 'question' ? 'answer' : 'approval'} in ${ev.repoName}.`, ev.title ? `Request: ${ev.title}` : '');
  } else if (type === 'longTask') {
    const how = ev.stopReason ? `was stopped because ${STOP_REASONS[ev.stopReason] || ev.stopReason}` : ev.outcome === 'success' ? 'finished successfully' : ev.outcome === 'interrupted' ? 'was interrupted' : 'failed';
    lines.push(`${agentNoticeName(ev.agent)} ${how} after ${fmtActive(ev.activeMin)} of work in ${ev.repoName}.`);
    if (ev.stopReason === 'tokens' && ev.tokenLimit) lines.push(`Token limit: ${ev.tokenLimit} (usage is reported with a delay, so the task may have used somewhat more).`);
    if (ev.stopReason === 'duration' && ev.durationLimitMin) lines.push(`Automatic stop duration: ${fmtActive(ev.durationLimitMin)} of active time.`);
    if (ev.title) lines.push(`Conversation: ${ev.title}`);
    if (ev.final) lines.push('', `Final message: ${String(ev.final).slice(0, 600)}`);
  } else if (type === 'taskRunning') {
    lines.push(`${agentNoticeName(ev.agent)} has been working for ${fmtActive(ev.activeMin)} in ${ev.repoName}.`);
    if (ev.title) lines.push(`Conversation: ${ev.title}`);
  } else if (type === 'limitHit' || type === 'queueStarted' || type === 'queuePaused' || type === 'queueFinished') {
    const who = agentNoticeName(ev.agent);
    const at = ev.until ? noticeTime(ev.until, { timeZone: ev.timeZone || undefined }) : null;
    if (type === 'limitHit') lines.push(`${who} reached its ${limitName(ev.limitType)} in ${ev.repoName}.`, at ? `The queue sends at ${at}.` : 'No reset time was reported; nothing is held.');
    else if (type === 'queueStarted') lines.push(`${who}'s usage limit has reset: the held queue in ${ev.repoName} is being sent.`);
    else if (type === 'queuePaused') lines.push(`${who} refused the queued message ${ev.rejections || 3} times in a row in ${ev.repoName}: the queue is paused.`, 'Open the conversation and use Force send now when the limit is gone.');
    else lines.push(`${who} finished the held queue in ${ev.repoName}.`);
    if (ev.title) lines.push(`Conversation: ${ev.title}`);
    if (ev.first && type !== 'queueFinished') lines.push(`Next message: ${String(ev.first).slice(0, 200)}`);
  } else if (type === 'taskStopFailed') {
    lines.push(`${agentNoticeName(ev.agent)} in ${ev.repoName} reached ${ev.reason === 'tokens' ? 'its token limit' : 'its automatic stop duration'}, but stopping it failed: ${ev.error}`, 'It may still be running.');
    if (ev.title) lines.push(`Conversation: ${ev.title}`);
  }
  const linkType = ROUTE_OF[type] || type;
  const open = linkFor(linkType, 'open', { repo: ev.repo, agent: ev.agent, session: ev.sessionId, request: ev.requestId, item: ev.itemId, id: ev.id, device: ev.sessionRecord });
  const pauseLink = linkFor(linkType, 'pause');
  if (open) lines.push('', `Open: ${open}`);
  if (pauseLink) lines.push(`Pause these notifications: ${pauseLink}`);
  return lines.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

/**
 * Deliver an event to its selected channels. Returns per-channel results.
 * Popups go to the workbench (all tabs, or the tabs of one repository).
 * Delivery failures are recorded per channel and never thrown.
 */
export async function deliver(type, ev, { channels = null } = {}) {
  const routeType = ROUTE_OF[type] || type;
  // A failed automatic stop is reported even while long-task notifications are paused.
  if (type !== 'loginCode' && type !== 'taskStopFailed' && isPaused(routeType)) return { paused: true };
  const n = notificationConfig();
  const route = type === 'taskStopFailed' ? { ...n.events.longTask, popup: true } : n.events[routeType];
  const id = ev.id || crypto.randomBytes(8).toString('hex');
  const event = { ...ev, id, type, at: ev.at || Date.now() };
  const results = {};
  if (type !== 'loginCode' && route.popup) {
    const { code, ...safe } = event;
    events.emit('popup', { scope: ev.repo || 'all', event: { ...safe, heading: TITLES[type] } });
    results.popup = { ok: true };
  }
  const text = messageText(type, event);
  const want = (c) => (channels ? channels.includes(c) : route[c]) && channelActive(c, n);
  const jobs = [];
  if (want('telegram')) {
    jobs.push(sendTelegram(n.telegram, `${TITLES[type]}\n\n${text}`).then(() => { results.telegram = { ok: true }; if (n.lastErrors.telegram) recordError('telegram', null); })
      .catch((e) => { results.telegram = { ok: false, message: e.message }; recordError('telegram', `${TITLES[type]}: ${e.message}`); }));
  }
  if (want('smtp')) {
    jobs.push(sendEmail(n.smtp, TITLES[type], text).then(() => { results.smtp = { ok: true }; if (n.lastErrors.smtp) recordError('smtp', null); })
      .catch((e) => { results.smtp = { ok: false, message: e.message }; recordError('smtp', `${TITLES[type]}: ${e.message}`); }));
  }
  await Promise.all(jobs);
  return { id, results };
}

/** The external channels a login verification code goes to (selected and configured). */
export function codeChannels() {
  const n = notificationConfig();
  return CHANNELS.filter((c) => n.events.loginCode[c] && channelActive(c, n));
}
