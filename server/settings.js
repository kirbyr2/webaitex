// Checking changes to the server's settings: one set of rules for web
// Settings (PUT /api/settings) and the command line (`webaitex config set`).
// Also which settings need a restart and which can lock the user out.
import { serverPathOf } from './desktopresolve.js';
import { AGENT_IDS } from '../shared/activity.js';
import fs from 'node:fs';
import { validActivityLayout } from '../shared/activity.js';
import { isIconName } from './icons.js';
import { loadConfig, saveConfig, DEFAULTS, TRIM_DEFAULTS, UI_LANGUAGES, UI_APPEARANCES } from './config.js';
import { THEMES } from '../shared/themes.js';
import { HttpError } from './files.js';
import { normalizeEncoding } from './encoding.js';
import { checkTexBinDir } from './texenv.js';
import { isLoopbackHost } from './localmode.js';
import { FIELD_CHECKS } from './reposettings.js';

/** Settings that web Settings may change. */
export const EDITABLE_SETTINGS = new Set(['autoFocusPrompt', 'httpWarning', 'activityIcons', 'swapPanels', 'swapSplit', 'fileBrowserRoot', 'autoBuild', 'reviewMode', 'trimDefault', 'uiLanguage', 'uiAppearance', 'texmfHome', 'bibInputs', 'texBinDir', 'sessionDays', 'theme', 'cookieSecure', 'host', 'port', 'trustProxy', 'agentDefaults',
  'predictNext', 'contextReminder', 'readerDefaults', 'editorDefaults', 'gitignoreTemplate', 'latexmkrcTemplate', 'newTexDefaults', 'mdEncoding', 'gestures', 'keyBindings',
  'reverseTrackpadTabs', 'reverseWheelTabs', 'userAvatar', 'agentAppearance']);

/** Settings only the command line (or config.json) changes. */
export const CLI_ONLY_SETTINGS = new Set(['tlsCert', 'tlsKey', 'trustedProxies', 'sandbox', 'latexmkPath', 'synctexPath', 'claudePath', 'codexPath', 'antigravityPath', 'passkey', 'recentRepositories']);

/** Settings that take effect only after the server restarts. */
export const RESTART_SETTINGS = new Set(['host', 'port', 'tlsCert', 'tlsKey', 'sandbox', 'claudePath', 'codexPath', 'antigravityPath']);

/** Settings whose change can make WebAiTeX unreachable or sign everyone out. */
export const LOCKOUT_SETTINGS = new Set(['host', 'port', 'trustProxy', 'trustedProxies', 'cookieSecure', 'sessionDays', 'tlsCert', 'tlsKey', 'passkey']);

const plainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** The sets of custom keyboard shortcuts: macOS, and Windows with Linux. */
export const KEY_SETS = ['mac', 'other'];
const bad = (message) => new HttpError(400, message);

/** Validate (and merge into the saved values) the nested preference groups. */
function checkPreferences(patch) {
  const cur = loadConfig();
  if ('predictNext' in patch) {
    const v = patch.predictNext;
    if (!plainObject(v) || !Object.entries(v).every(([k, x]) => AGENT_IDS.includes(k) && typeof x === 'boolean')) throw bad('Invalid prediction setting');
    patch.predictNext = { ...cur.predictNext, ...v };
  }
  if ('contextReminder' in patch) {
    const v = patch.contextReminder;
    if (!plainObject(v) || !Object.entries(v).every(([k, x]) => AGENT_IDS.includes(k) && Number.isInteger(x) && x >= 1 && x <= 100)) throw bad('The context reminder threshold is a whole percentage from 1 to 100');
    patch.contextReminder = { ...cur.contextReminder, ...v };
  }
  // The groups a repository may also set (reposettings.js): the same check for each field.
  for (const [k, label] of [['readerDefaults', 'Invalid reader defaults'], ['editorDefaults', 'Invalid editor defaults']]) {
    if (!(k in patch)) continue;
    const v = patch[k];
    if (!plainObject(v) || !Object.entries(v).every(([f, x]) => FIELD_CHECKS[k](f, x) !== undefined)) throw bad(label);
    patch[k] = { ...cur[k], ...v };
  }
  for (const k of ['gitignoreTemplate', 'latexmkrcTemplate']) {
    if (k in patch && (typeof patch[k] !== 'string' || patch[k].length > 200000)) throw bad('Invalid template');
  }
  if ('newTexDefaults' in patch) {
    const v = patch.newTexDefaults;
    if (!plainObject(v) || !Object.entries(v).every(([f, x]) => FIELD_CHECKS.newTexDefaults(f, x) !== undefined)) throw bad('Invalid new TeX file defaults');
    patch.newTexDefaults = { ...cur.newTexDefaults, ...v, ...(v.encoding ? { encoding: normalizeEncoding(v.encoding) } : {}) };
  }
  if ('mdEncoding' in patch) {
    if (!normalizeEncoding(patch.mdEncoding)) throw bad('Unsupported encoding');
    patch.mdEncoding = normalizeEncoding(patch.mdEncoding);
  }
  if ('gestures' in patch) {
    const v = patch.gestures;
    const binding = (b) => b === null || (plainObject(b) && Object.entries(b).every(([k, x]) => (['mouse', 'key'].includes(k) && (x === null || (typeof x === 'string' && x.length < 40)))
      || (k === 'shiftClick' && typeof x === 'boolean')));
    if (!plainObject(v) || ('enabled' in v && typeof v.enabled !== 'boolean') || ('bindings' in v && !(plainObject(v.bindings) && Object.values(v.bindings).every(binding)))) throw bad('Invalid gesture settings');
    patch.gestures = { ...cur.gestures, ...v };
  }
  if ('keyBindings' in patch) {
    // Two sets of custom shortcuts, 'mac' and 'other' (Windows and Linux), each { id: keys } with
    // overrides only ('' is None). A client sends one action of its own set, { set, id, keys }
    // (keys null removes the entry), or clears its set, { set, reset: true }; it is merged here,
    // so clients on the two platforms never overwrite each other's set.
    const v = patch.keyBindings;
    const KEYS = /^(?:(?:Mod|Ctrl|Alt|Shift|Meta)\+){1,4}[^\s+]{1,20}$/;
    const only = (keys) => Object.keys(v).every((k) => keys.includes(k));
    const valid = plainObject(v) && KEY_SETS.includes(v.set) && (v.reset === true ? only(['set', 'reset'])
      : only(['set', 'id', 'keys']) && typeof v.id === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(v.id)
        && (v.keys === null || v.keys === '' || (typeof v.keys === 'string' && KEYS.test(v.keys))));
    if (!valid) throw bad('Invalid keyboard shortcuts');
    const kb = cur.keyBindings || {};
    const next = { mac: { ...(kb.mac || {}) }, other: { ...(kb.other || {}) } };
    if (v.reset) next[v.set] = {};
    else if (v.keys === null) delete next[v.set][v.id];
    else next[v.set][v.id] = v.keys;
    patch.keyBindings = next;
  }
  for (const k of ['reverseTrackpadTabs', 'reverseWheelTabs']) if (k in patch && typeof patch[k] !== 'boolean') throw bad('Invalid tab-switching direction');
  // 'default' (the built-in avatar), null (none) or an uploaded image's name (icons.js).
  if ('userAvatar' in patch && !(patch.userAvatar === 'default' || patch.userAvatar === null || isIconName(patch.userAvatar))) throw bad('Upload the image first');
  // { codex?: { enabled?, name?, icon? }, claude?: … }: merged per harness; a blank icon is the native one, else an uploaded image's name.
  if ('agentAppearance' in patch) {
    const v = patch.agentAppearance;
    if (!plainObject(v) || !Object.keys(v).every((k) => AGENT_IDS.includes(k) && plainObject(v[k]))) throw bad('Invalid model name and icon');
    const next = { ...cur.agentAppearance };
    for (const [agent, a] of Object.entries(v)) {
      if (!Object.keys(a).every((k) => ['enabled', 'name', 'icon'].includes(k))) throw bad('Invalid model name and icon');
      if ('enabled' in a && typeof a.enabled !== 'boolean') throw bad('Invalid model name and icon');
      if ('name' in a && (typeof a.name !== 'string' || a.name.length > 40 || /[\u0000-\u001f]/.test(a.name))) throw bad('The display name can have at most 40 characters');
      if ('icon' in a && !(a.icon === '' || isIconName(a.icon))) throw bad('Upload the image first');
      next[agent] = { ...next[agent], ...a, ...('name' in a ? { name: a.name.trim() } : {}) };
    }
    patch.agentAppearance = next;
  }
}

function validAgentDefaults(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const value = (x) => x === null || (typeof x === 'string' && x.length > 0 && x.length < 200);
  return Object.entries(v).every(([agent, d]) => AGENT_IDS.includes(agent) && d && typeof d === 'object'
    && Object.entries(d).every(([k, x]) => (k === 'at' ? x == null || Number.isFinite(x) : ['model', 'effort', 'speed'].includes(k) && value(x))));
}

/** The settings of the command line only. */
async function checkCliOnly(patch) {
  for (const k of ['tlsCert', 'tlsKey']) {
    if (!(k in patch)) continue;
    if (typeof patch[k] !== 'string') throw bad(`${k} must be a file path, or empty`);
    if (patch[k] && !fs.existsSync(patch[k])) throw bad(`${k}: file not found: ${patch[k]}`);
  }
  if ('trustedProxies' in patch && !(Array.isArray(patch.trustedProxies) && patch.trustedProxies.every((x) => typeof x === 'string' && x.length < 64))) throw bad('trustedProxies must be a JSON array of addresses, such as ["127.0.0.1","::1"]');
  if ('sandbox' in patch && !['auto', 'bwrap', 'off'].includes(patch.sandbox)) throw bad('sandbox must be auto, bwrap or off');
  for (const k of ['latexmkPath', 'synctexPath', 'claudePath', 'codexPath', 'antigravityPath']) {
    if (k in patch && (typeof patch[k] !== 'string' || !patch[k].trim())) throw bad(`${k} must be a program name or path`);
  }
  if ('passkey' in patch && patch.passkey !== null) {
    const { normalizeConfig } = await import('./passkeys.js');
    try { patch.passkey = normalizeConfig(patch.passkey); } catch (e) { throw bad(e.message); }
  }
  if ('recentRepositories' in patch && !(Array.isArray(patch.recentRepositories) && patch.recentRepositories.every((x) => typeof x === 'string' && x.startsWith('/')))) throw bad('recentRepositories must be a JSON array of absolute paths');
}

/**
 * Check a change of settings and return the values to save. `keys`: the
 * settings this caller may change (web Settings: EDITABLE_SETTINGS; the
 * command line: both sets). Unknown keys are dropped (web) or rejected
 * (`strict`, the command line). Throws HttpError(400) with the reason.
 */
export async function checkSettings(body, { local = false, cli = false } = {}) {
  const allowed = (k) => EDITABLE_SETTINGS.has(k) || (cli && CLI_ONLY_SETTINGS.has(k));
  const patch = {};
  for (const [k, v] of Object.entries(body || {})) {
    if (allowed(k)) patch[k] = v;
    else if (cli) throw bad(`Unknown setting: ${k}`);
  }
  if ('activityIcons' in patch && patch.activityIcons !== null && !validActivityLayout(patch.activityIcons)) throw bad('Invalid activity icon layout');
  if ('swapPanels' in patch && typeof patch.swapPanels !== 'boolean') throw bad('Invalid panel position');
  if ('swapSplit' in patch && typeof patch.swapSplit !== 'boolean') throw bad('Invalid split order');
  for (const k of ['autoBuild', 'trustProxy', 'httpWarning', 'autoFocusPrompt']) if (k in patch && typeof patch[k] !== 'boolean') throw bad(`${k} must be true or false`);
  if ('cookieSecure' in patch && ![true, false, 'auto'].includes(patch.cookieSecure)) throw bad('cookieSecure must be auto, true or false');
  if ('theme' in patch && !THEMES.includes(patch.theme)) throw bad(`theme must be one of: ${THEMES.join(', ')}`);
  if ('sessionDays' in patch && !(Number.isInteger(Number(patch.sessionDays)) && Number(patch.sessionDays) >= 1 && Number(patch.sessionDays) <= 3650)) throw bad('Session lifetime must be 1–3650 days');
  if ('sessionDays' in patch) patch.sessionDays = Number(patch.sessionDays);
  checkPreferences(patch);
  if ('fileBrowserRoot' in patch) {
    if (typeof patch.fileBrowserRoot !== 'string') throw bad('The root must be an absolute path, or empty');
    patch.fileBrowserRoot = patch.fileBrowserRoot.trim().replace(/(.)\/+$/, '$1');
    // (Chosen in the desktop app on Windows: the same folder as WSL sees it.)
    if (patch.fileBrowserRoot && !patch.fileBrowserRoot.startsWith('/')) patch.fileBrowserRoot = serverPathOf(patch.fileBrowserRoot) || patch.fileBrowserRoot;
    if (patch.fileBrowserRoot && !patch.fileBrowserRoot.startsWith('/')) throw bad('The root must be an absolute path, or empty');
    if (patch.fileBrowserRoot && !fs.existsSync(patch.fileBrowserRoot)) throw bad('Directory does not exist');
  }
  for (const k of ['texmfHome', 'bibInputs']) if (k in patch && typeof patch[k] !== 'string') throw bad(`${k} must be a path, or empty`);
  if (patch.reviewMode && !['direct', 'review'].includes(patch.reviewMode)) throw bad('Invalid review mode');
  if ('uiLanguage' in patch && !UI_LANGUAGES.includes(patch.uiLanguage)) throw bad(`uiLanguage must be one of: ${UI_LANGUAGES.join(', ')}`);
  if ('uiAppearance' in patch && !UI_APPEARANCES.includes(patch.uiAppearance)) throw bad(`uiAppearance must be one of: ${UI_APPEARANCES.join(', ')}`);
  if ('trimDefault' in patch && !TRIM_DEFAULTS.includes(patch.trimDefault)) throw bad(`trimDefault must be one of: ${TRIM_DEFAULTS.join(', ')}`);
  if ('agentDefaults' in patch) {
    if (!validAgentDefaults(patch.agentDefaults)) throw bad('Invalid agent defaults');
    const cur = loadConfig().agentDefaults || DEFAULTS.agentDefaults;
    // `at`: when the defaults were last chosen; a repository's own model
    // preferences apply only when they were chosen later.
    const stamp = (agent) => (patch.agentDefaults[agent] ? { at: Date.now() } : {});
    patch.agentDefaults = Object.fromEntries(AGENT_IDS.map((a) => [a, { ...DEFAULTS.agentDefaults[a], ...cur[a], ...patch.agentDefaults[a], ...stamp(a) }]));
  }
  if ('host' in patch && (typeof patch.host !== 'string' || !patch.host.trim() || /[\s/]/.test(patch.host.trim()))) throw bad('Invalid host');
  if ('host' in patch) patch.host = patch.host.trim();
  if ('host' in patch && local && !isLoopbackHost(patch.host)) throw bad('Local mode listens on this computer only (127.0.0.1, ::1 or localhost). Use authenticated mode for remote access.');
  if ('port' in patch && !(Number.isInteger(Number(patch.port)) && Number(patch.port) >= 1 && Number(patch.port) <= 65535)) throw bad('Invalid port');
  if ('port' in patch) patch.port = Number(patch.port);
  if ('texBinDir' in patch) {
    try { patch.texBinDir = checkTexBinDir(patch.texBinDir); } catch (e) { throw bad(e.message); }
  }
  // Warning again about unencrypted HTTP forgets the addresses where it was turned off.
  if (patch.httpWarning === true) patch.httpWarningDismissed = [];
  if (cli) await checkCliOnly(patch);
  return patch;
}

/**
 * A command-line value: JSON when it parses (true, 9328, ["a"], {"rpId":…},
 * null), else the text itself ("127.0.0.1", "/home/me/papers").
 */
export function parseCliValue(text) {
  const s = String(text);
  try { return JSON.parse(s); } catch { return s; }
}

/** Every setting the command line knows (its keys in config.json). */
export const CLI_KEYS = [...EDITABLE_SETTINGS, ...CLI_ONLY_SETTINGS].sort();

/**
 * Change settings from the command line: `set` { key: value } and `unset`
 * [key] (back to the default). Returns { old, value, restart }: the previous
 * and new values, and the keys that need a restart.
 */
export async function applySettings({ set = {}, unset = [] }, { local = false } = {}) {
  const body = { ...set };
  for (const k of unset) {
    if (!CLI_KEYS.includes(k)) throw bad(`Unknown setting: ${k}`);
    body[k] = k === 'passkey' ? null : structuredClone(DEFAULTS[k] === undefined ? null : DEFAULTS[k]);
  }
  const patch = await checkSettings(body, { local, cli: true });
  const before = loadConfig();
  const old = Object.fromEntries(Object.keys(patch).map((k) => [k, before[k] === undefined ? null : structuredClone(before[k])]));
  saveConfig(patch);
  return { old, value: patch, restart: Object.keys(patch).filter((k) => RESTART_SETTINGS.has(k)) };
}
