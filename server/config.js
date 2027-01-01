import { activityIds } from '../shared/activity.js';
import { DEFAULT_THEME, themeName } from '../shared/themes.js';
// Global application configuration (recent repositories, server
// options and other global preferences). Workspace layout is stored per
// repository in .webaitex-local/workspace.json instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CONFIG_DIR = process.env.WEBAITEX_CONFIG_DIR
  || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'webaitex');

const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export const READER_DEFAULTS = {
  pdfZoom: 'fit-width', // 'fit-width' | 'fit-page'
  showLineNumbers: true,
  wordWrap: true,
  showStatusBar: true,
  syncScroll: false,
  mdZoom: 1,
  paperView: 'pdf', // a paper opens in: 'pdf' | 'tex' | 'split'
  docView: 'preview', // Markdown and HTML open in: 'preview' | 'source' | 'split'
};
export const EDITOR_DEFAULTS = { fontSize: 14, tabWidth: 4, indentWithTabs: false };

// The machine-wide template for new repositories' .gitignore.
export const GITIGNORE_TEMPLATE = ['.DS_Store', '*.aux', '*.log', '*.fls', '*.fdb_latexmk', '*.synctex.gz', '*.out', '*.toc', '*.bbl', '*.blg', '*.nav', '*.snm', '*.vrb', '*.pdf', '*.xdv', '_build/', '.webaitex-local/', ''].join('\n');

// The starter .latexmkrc for new repositories (editable in Settings).
export const LATEXMKRC_TEMPLATE = [
  "$pdf_mode = 1;  # Keep 1 for pdfLaTeX, or change to 5 for XeLaTeX.",
  "$out_dir = '_build';",
  '',
  "set_tex_cmds('-synctex=1 -interaction=nonstopmode -file-line-error %O %S');",
  '',
].join('\n');

/** A repository's default trim for PDFs with nothing saved: Trim top and bottom, Trim all sides, No trim (web/pdf/trim.js sides). */
export const TRIM_DEFAULTS = ['whole', 'auto', 'none'];
/** Settings → UI Language (0.4.0 §2): 'browser' (Follow browser: each device's own) or a language for every device. */
export const UI_LANGUAGES = ['browser', 'en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru'];
/** Settings → UI Appearance: 'browser' (Follow browser) or light or dark for every device. Not the UI style (`theme`). */
export const UI_APPEARANCES = ['browser', 'light', 'dark'];

export const DEFAULTS = {
  host: '127.0.0.1',
  port: 9328,
  // 'auto' sets Secure on cookies when the request arrived over HTTPS
  // (directly or via a reverse proxy that sends X-Forwarded-Proto: https).
  cookieSecure: 'auto',
  trustProxy: true,
  // Peers whose X-Forwarded-* headers are believed (the reverse proxy).
  trustedProxies: ['127.0.0.1', '::1'],
  tlsCert: '',
  tlsKey: '',
  sessionDays: 180,
  // Sign-in mode: a banner when a page is opened over HTTP at an address that isn't this computer (update37),
  // except at the addresses (scheme://host:port) where someone signed in chose Don't show again.
  httpWarning: true,
  // Typing while reading goes to the Prompt; a reply's end gives it the focus back (Settings → UI).
  autoFocusPrompt: true,
  httpWarningDismissed: [],
  fileBrowserRoot: '', // empty = service user's home directory
  recentRepositories: [],
  recentOpened: {}, // repository path -> when it was last opened (ms), for the Recent lists
  recentFilters: [], // filter files of the Projects view: [{ path, opened }], before the repositories and apart from them
  newRepoTypes: {}, // folder -> the type chosen for the repository an agent is to create there (repotype.js)
  autoBuild: true,
  reviewMode: 'direct', // 'direct' | 'review'
  trimDefault: 'whole', // TRIM_DEFAULTS: what a PDF with no margins saved opens with (every repository)
  uiLanguage: 'browser', // UI_LANGUAGES
  uiAppearance: 'browser', // UI_APPEARANCES
  texmfHome: '', // optional TEXMFHOME override for builds (personal texmf tree)
  bibInputs: '', // optional extra BIBINPUTS directories (e.g. Zotero export)
  texBinDir: '', // optional TeX bin directory put first on PATH for latexmk, synctex and the engines (server/texenv.js)
  latexmkPath: 'latexmk',
  synctexPath: 'synctex',
  claudePath: 'claude',
  codexPath: 'codex',
  antigravityPath: 'agy',
  sandbox: 'auto', // 'auto' | 'bwrap' | 'off'
  // The UI style (one of THEMES); light or dark follows each device.
  theme: DEFAULT_THEME,
  activityIcons: activityIds,
  swapPanels: false,
  swapSplit: false,
  // Model, effort and speed for new agent conversations; null = the CLI's own default.
  agentDefaults: { codex: { model: null, effort: null, speed: null }, claude: { model: null, effort: null, speed: null }, antigravity: { model: null, effort: null, speed: null } },
  // Next-message suggestions after each assistant turn, per agent.
  predictNext: { codex: true, claude: true, antigravity: true },
  // Remind about a long conversation when its context usage exceeds this percentage (update28).
  contextReminder: { codex: 80, claude: 80, antigravity: 80 },
  // Per harness: a display name and icon (an uploaded image's name, icons.js) for a third-party model behind it (appearance only; off by default, values kept when off).
  agentAppearance: { codex: { enabled: false, name: '', icon: '' }, claude: { enabled: false, name: '', icon: '' }, antigravity: { enabled: false, name: '', icon: '' } },
  // Defaults for newly opened views (each view's … menu can override them).
  readerDefaults: { ...READER_DEFAULTS },
  // Source editors (TeX and Markdown).
  editorDefaults: { ...EDITOR_DEFAULTS },
  // New Git repositories: .gitignore and the optional .latexmkrc.
  gitignoreTemplate: GITIGNORE_TEMPLATE,
  latexmkrcTemplate: LATEXMKRC_TEMPLATE,
  // New TeX files (New File / New TeX File) and new Markdown files.
  newTexDefaults: { encoding: 'UTF-8', engine: 'project' },
  mdEncoding: 'UTF-8',
  // Note mouse shortcuts and keyboard shortcuts (null = installation default).
  gestures: { enabled: true, bindings: {} },
  // Custom keyboard shortcuts (overrides only), one set for macOS and one for Windows and Linux.
  keyBindings: { mac: {}, other: {} },
  // Horizontal tab switching on the document and draft tab strips: reverse the
  // direction of trackpad swipes (on by default) or of a mouse wheel (off).
  reverseTrackpadTabs: true,
  reverseWheelTabs: false,
  // The avatar at the upper right of your chat messages: 'default' (branding/user-avatar.svg), null (none) or an uploaded image's name (icons.js).
  userAvatar: 'default',
  // The reminder to set up a passkey after a sign-in (false: Don't ask again, for every browser and the desktop app).
  passkeyReminder: true,
};

let cache = null;

export function ensureConfigDir() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
}

export function loadConfig() {
  if (cache) return cache;
  ensureConfigDir();
  let data = {};
  try { data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* defaults */ }
  cache = { ...DEFAULTS, ...data };
  // Only known UI styles: anything else (also a light or dark of the past) is the default theme.
  cache.theme = themeName(data.theme);
  for (const [k, ok] of [['uiLanguage', UI_LANGUAGES], ['uiAppearance', UI_APPEARANCES], ['trimDefault', TRIM_DEFAULTS]]) if (!ok.includes(cache[k])) cache[k] = DEFAULTS[k];
  // Nested preference groups gain new keys over time.
  cache.readerDefaults = { ...READER_DEFAULTS, ...(data.readerDefaults || {}) };
  cache.editorDefaults = { ...EDITOR_DEFAULTS, ...(data.editorDefaults || {}) };
  cache.predictNext = { ...DEFAULTS.predictNext, ...(data.predictNext || {}) };
  const pct = (v, d) => (Number.isFinite(v) && v >= 1 && v <= 100 ? Math.round(v) : d);
  cache.contextReminder = Object.fromEntries(Object.entries(DEFAULTS.contextReminder).map(([a, d]) => [a, pct((data.contextReminder || {})[a], d)]));
  const appearance = (a) => { const v = { ...a }; for (const k of Object.keys(v)) if (!(k in DEFAULTS.agentAppearance.codex)) delete v[k]; return v; };
  cache.agentAppearance = Object.fromEntries(Object.keys(DEFAULTS.agentAppearance).map((a) => [a, { ...DEFAULTS.agentAppearance[a], ...appearance((data.agentAppearance || {})[a]) }]));
  cache.agentDefaults = Object.fromEntries(Object.keys(DEFAULTS.agentDefaults).map((a) => [a, { ...DEFAULTS.agentDefaults[a], ...((data.agentDefaults || {})[a] || {}) }]));
  cache.newTexDefaults = { ...DEFAULTS.newTexDefaults, ...(data.newTexDefaults || {}) };
  cache.gestures = { enabled: true, bindings: {}, ...(data.gestures || {}) };
  // The two shortcut sets; anything else stored (the earlier map shared by every client) is not read.
  const keySet = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) : {});
  const kb = data.keyBindings || {};
  cache.keyBindings = { mac: keySet(kb.mac), other: keySet(kb.other) };
  return cache;
}

/** The configuration file as saved on disk, without this process's cache. */
export function readSavedConfig() {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* defaults */ }
  return { ...DEFAULTS, ...data };
}

export const CONFIG_PATH = CONFIG_FILE;

export function saveConfig(patch) {
  const cur = loadConfig();
  Object.assign(cur, patch);
  ensureConfigDir();
  const tmp = `${CONFIG_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cur, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_FILE);
  return cur;
}

export function fileBrowserRoot() {
  const c = loadConfig();
  return c.fileBrowserRoot || os.homedir();
}

export function addRecentRepository(repo, now = Date.now()) {
  const c = loadConfig();
  // Drop repositories that have since been deleted.
  const list = [repo, ...c.recentRepositories.filter((r) => r !== repo && fs.existsSync(r))].slice(0, 20);
  const was = c.recentOpened && typeof c.recentOpened === 'object' ? c.recentOpened : {};
  const opened = Object.fromEntries(list.filter((r) => Number.isFinite(was[r])).map((r) => [r, was[r]]));
  opened[repo] = now;
  saveConfig({ recentRepositories: list, recentOpened: opened });
}

const filterList = (c) => (Array.isArray(c.recentFilters) ? c.recentFilters : []).filter((f) => f && typeof f.path === 'string');
/** A filter file was opened (or saved): first among those under Recently opened. */
export function addRecentFilter(file, now = Date.now()) {
  saveConfig({ recentFilters: [{ path: file, opened: now }, ...filterList(loadConfig()).filter((f) => f.path !== file && fs.existsSync(f.path))].slice(0, 20) });
}

/** The recent repositories still there, with when each was last opened (null: before it was recorded), and the filter files before them. */
export function recentRepositories(isRepo) {
  const c = loadConfig();
  const opened = c.recentOpened && typeof c.recentOpened === 'object' ? c.recentOpened : {};
  const recent = c.recentRepositories.filter((r) => isRepo(r));
  return { recent, opened: Object.fromEntries(recent.map((r) => [r, Number.isFinite(opened[r]) ? opened[r] : null])), filters: filterList(c).filter((f) => fs.existsSync(f.path)) };
}

/** Remove one repository or filter file from the recent lists (only the history entry). */
export function removeRecentRepository(repo) {
  const c = loadConfig();
  const opened = { ...(c.recentOpened && typeof c.recentOpened === 'object' ? c.recentOpened : {}) };
  delete opened[repo];
  saveConfig({ recentRepositories: c.recentRepositories.filter((r) => r !== repo), recentOpened: opened, recentFilters: filterList(c).filter((f) => f.path !== repo) });
}

export function writeJsonAtomic(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode });
  fs.renameSync(tmp, file);
}
