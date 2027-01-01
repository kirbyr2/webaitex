// Global preferences shared by the views: reader and editor defaults, Note
// mouse gestures, keyboard shortcuts, platform key names and the combined
// left/right-click tooltips.
import { getState } from './store.js';
import { t } from './i18n.js';
import { mergeSettings } from '../shared/reposettings.js';

let inUse = { g: null, o: null, v: null };
/**
 * The settings in effect (update24): in a repository, its own settings
 * (s.repo.settings, its settings.json) on top of the global ones; elsewhere
 * the global ones. Computed on read, so a global change shows at once.
 */
export function settingsInUse(s = getState()) {
  const g = s.settings || {};
  const own = s.repo && s.repo.settings;
  if (!own || !Object.keys(own).length) return g;
  if (inUse.g !== g || inUse.o !== own) inUse = { g, o: own, v: mergeSettings(g, own) };
  return inUse.v;
}

/**
 * Which set of custom keyboard shortcuts a client uses (settings.keyBindings
 * holds one per set): 'mac' for the desktop app on macOS and for macOS, iPadOS
 * and iOS browsers; 'other' for Windows, Linux, Android, ChromeOS and anything
 * else (their defaults are the same). desktopPlatform: the desktop app's
 * process.platform, else null.
 */
export function keySetOf({ desktopPlatform = null, platform = '', userAgent = '' } = {}) {
  if (desktopPlatform) return desktopPlatform === 'darwin' ? 'mac' : 'other';
  const s = `${platform || ''} ${userAgent || ''}`;
  if (/Android|CrOS/.test(s)) return 'other';
  return /Mac|iPhone|iPad|iPod/.test(s) ? 'mac' : 'other';
}
const nav = typeof navigator !== 'undefined' ? navigator : {};
const bridge = typeof window !== 'undefined' && window.webaitexDesktop && typeof window.webaitexDesktop === 'object' ? window.webaitexDesktop : null;
/** This client's shortcut set. */
export const KEY_SET = keySetOf({ desktopPlatform: bridge && typeof bridge.platform === 'string' ? bridge.platform : null, platform: nav.platform, userAgent: nav.userAgent });
export const isMac = KEY_SET === 'mac';

export const READER_DEFAULTS = { pdfZoom: 'fit-width', showLineNumbers: true, wordWrap: true, showStatusBar: true, syncScroll: false, mdZoom: 1, paperView: 'pdf', docView: 'preview' };
export const PAPER_VIEWS = ['pdf', 'tex', 'split'];
export const DOC_VIEWS = ['preview', 'source', 'split'];
export const EDITOR_DEFAULTS = { fontSize: 14, tabWidth: 4, indentWithTabs: false };

/** The trim a PDF with nothing saved opens with: Default trim for new PDFs in effect (the repository's, else the global one). */
export const trimDefaultOf = (s) => settingsInUse(s).trimDefault || 'whole';

export function readerDefaults(s = getState()) { return { ...READER_DEFAULTS, ...(settingsInUse(s).readerDefaults || {}) }; }
export function editorDefaults(s = getState()) { return { ...EDITOR_DEFAULTS, ...(settingsInUse(s).editorDefaults || {}) }; }

/** The per-view settings a newly opened view starts with. */
export function newViewPrefs(kind, s = getState()) {
  const r = readerDefaults(s);
  const e = editorDefaults(s);
  const p = { showLineNumbers: r.showLineNumbers, wordWrap: r.wordWrap, showStatusBar: r.showStatusBar, texFontSize: e.fontSize };
  if (kind === 'paper' || kind === 'pdf') Object.assign(p, { zoom: r.pdfZoom });
  if (kind === 'paper' || kind === 'markdown') p.syncScroll = r.syncScroll;
  if (kind === 'markdown') p.mdZoom = r.mdZoom;
  return p;
}

/**
 * The view a newly opened tab starts in. kind: 'paper' | 'markdown' (also
 * HTML). A request for a place keeps its own view: an explicit view, or a
 * line (its source); a paper's .tex file other than the root opens in Source.
 * A plain open uses Settings → Reader defaults (paperView, docView); a paper
 * set to PDF without a PDF yet opens in Split.
 */
export function newTabView(kind, { view = null, line = null, hasPdf = false, isRoot = true } = {}, s = getState()) {
  if (s.mobile) return kind === 'paper' ? 'pdf' : 'preview'; // (a phone shows no source)
  if (view) return view;
  const r = readerDefaults(s);
  if (kind === 'paper') {
    if (!isRoot || line) return 'tex';
    const v = PAPER_VIEWS.includes(r.paperView) ? r.paperView : 'pdf';
    return v === 'pdf' && !hasPdf ? 'split' : v;
  }
  if (line) return 'split';
  return DOC_VIEWS.includes(r.docView) ? r.docView : 'preview';
}

/** A view's value, falling back to the reader default for views opened before the setting existed. */
export function viewPref(tab, key, s = getState()) {
  return tab && tab[key] !== undefined && tab[key] !== null ? tab[key] : readerDefaults(s)[key];
}

// ---------------------------------------------------------------------------
// Note gestures. A binding is { mouse, key } (drag actions) or
// { mouse, shiftClick } (click actions): mouse is a button gesture
// ('middle-drag', 'right-drag', 'right-click', 'middle-click',
// 'right-middle-click') or null, key a modifier held with a left drag
// ('Shift', 'Space', 'Alt') or null; shiftClick is the optional Shift +
// left-click shortcut of a click action. Every click action creates the Note
// directly (there is no Note menu); a double-click always selects a word.

export const GESTURE_ACTIONS = {
  preview: [
    { id: 'previewText', label: 'Text Note', help: 'Highlight the text you drag across and open its Note on release, like Text Note mode.', def: { mouse: 'middle-drag', key: 'Shift' }, drag: true },
    { id: 'previewRect', label: 'Rectangle Note', help: 'Draw a rectangle while you drag and open its Note on release, like Rectangle Note mode.', def: { mouse: 'right-drag', key: 'Space' }, drag: true },
    // previewMenu and sourceClick share the Insert Note label but keep separate bindings.
    { id: 'previewMenu', label: 'Insert Note', help: 'Click inside selected text to quote it in a Note, or elsewhere to open an insertion Note at that point. The Note opens at once with its prompt focused.', def: { mouse: 'right-middle-click', key: null, shiftClick: true }, drag: false },
  ],
  source: [
    { id: 'sourceClick', label: 'Insert Note', help: 'Click inside selected text to quote it in a Note, or elsewhere to open an insertion Note at that line and column.', def: { mouse: 'middle-click', key: null, shiftClick: true }, drag: false },
    { id: 'sourceDrag', label: 'Note for a dragged range', help: 'Hold the wheel button, drag across source text, and release to open one Note quoting that range.', def: { mouse: 'middle-drag', key: 'Shift' }, drag: true },
  ],
};

/** Mouse choices per context: the source editor leaves the right button to the browser. */
export const MOUSE_CHOICES = {
  preview: { drag: ['middle-drag', 'right-drag'], click: ['right-click', 'middle-click', 'right-middle-click'] },
  source: { drag: ['middle-drag'], click: ['middle-click'] },
};
export const KEY_CHOICES = ['Shift', 'Space', 'Alt'];

export function gesturesEnabled(s = getState()) { return ((s.settings || {}).gestures || {}).enabled !== false; }

/** The active binding of every action in a context ('preview' | 'source'). */
export function gestureBindings(context, s = getState()) {
  const saved = ((s.settings || {}).gestures || {}).bindings || {};
  const out = {};
  for (const a of GESTURE_ACTIONS[context]) {
    const b = { ...a.def, ...(saved[a.id] || {}) };
    if (b.mouse && !MOUSE_CHOICES[context][a.drag ? 'drag' : 'click'].includes(b.mouse)) b.mouse = a.def.mouse;
    if (!a.drag) b.shiftClick = b.shiftClick !== undefined ? !!b.shiftClick : !!a.def.shiftClick;
    out[a.id] = b;
  }
  return out;
}

/** Bindings used twice within one context: [{ value, actions }]. */
export function gestureConflicts(context, bindings) {
  const uses = new Map();
  for (const a of GESTURE_ACTIONS[context]) {
    const b = bindings[a.id] || {};
    for (const v of [b.mouse, b.key && `${b.key}+left-drag`]) {
      if (!v) continue;
      if (!uses.has(v)) uses.set(v, []);
      uses.get(v).push(a.id);
    }
  }
  return [...uses.entries()].filter(([, ids]) => ids.length > 1).map(([value, actions]) => ({ value, actions }));
}

const BUTTON_NAMES = {
  'middle-drag': 'Middle-button drag', 'right-drag': 'Right-button drag', 'right-click': 'Right-click', 'middle-click': 'Middle-click',
  'right-middle-click': 'Right and middle click',
};
export const mouseName = (m) => (m ? t(BUTTON_NAMES[m] || m) : t('None'));
export const keyName = (k) => (k ? t('Hold {k} and left-drag', { k: k === 'Alt' && isMac ? 'Option' : t(k) }) : t('None'));

// ---------------------------------------------------------------------------
// Keyboard shortcuts. A key string is like 'Mod+Ctrl+J' (Mod = Cmd on macOS,
// Ctrl elsewhere; Ctrl is the Control key on macOS only). macOS defaults use
// Cmd+Control (Cmd+Option+letter is often taken by Chrome and macOS, e.g.
// Cmd+Option+C opens Inspect); Windows / Linux defaults are unchanged.

const KEY_ACTION_LIST = [
  // As in browsers (update39): the documents and repositories shown before, in the desktop app as well.
  { id: 'goBack', label: 'Go back', where: 'Everywhere: the document or repository shown before (in the terminal, Alt+arrows stay the shell’s)', defs: { mac: 'Mod+[', other: 'Alt+ArrowLeft' }, editable: true },
  { id: 'goForward', label: 'Go forward', where: 'Everywhere: the document or repository gone back from', defs: { mac: 'Mod+]', other: 'Alt+ArrowRight' }, editable: true },
  { id: 'sync', label: 'Jump between source and preview', where: 'TeX, PDF and Markdown views', defs: { mac: 'Mod+Ctrl+J', other: 'Mod+Alt+J' }, editable: true },
  { id: 'returnSwap', label: 'Swap with the return position', where: 'Chat history, PDF, Markdown, HTML and DjVu readers', defs: { mac: 'Mod+Ctrl+Z', other: 'Alt+Shift+Z' }, editable: true },
  { id: 'prevTab', label: 'Documents: Previous tab', where: 'Document tabs, wherever the focus is', defs: { mac: 'Mod+Ctrl+A', other: 'Alt+Shift+A' }, editable: true },
  { id: 'nextTab', label: 'Documents: Next tab', where: 'Document tabs, wherever the focus is', defs: { mac: 'Mod+Ctrl+S', other: 'Alt+Shift+S' }, editable: true },
  // The document pair plus Shift on macOS (⌘⌃Q, ⌘⌃D and ⌘⌃F are the system's); Q / W elsewhere (no Ctrl+Alt: AltGr types characters).
  { id: 'prevPromptTab', label: 'Prompt: Previous tab', where: 'The current agent panel’s prompt tabs, wherever the focus is', defs: { mac: 'Mod+Ctrl+Shift+A', other: 'Alt+Shift+Q' }, editable: true },
  { id: 'nextPromptTab', label: 'Prompt: Next tab', where: 'The current agent panel’s prompt tabs, wherever the focus is', defs: { mac: 'Mod+Ctrl+Shift+S', other: 'Alt+Shift+W' }, editable: true },
  // ⌘T / ⌘⇧T (update30): a browser opens a new tab or reopens a closed one with them, so they act in the desktop app.
  { id: 'newPromptTab', label: 'Prompt: New tab', where: 'The current agent panel (the last-used one when another panel is shown), wherever the focus is', defs: { mac: 'Mod+T', other: 'Mod+T' }, editable: true, browserMayTake: 'newTab' },
  { id: 'reopenPromptTab', label: 'Prompt: Reopen closed tab', where: 'The current agent panel (the last-used one when another panel is shown), wherever the focus is', defs: { mac: 'Mod+Shift+T', other: 'Mod+Shift+T' }, editable: true, browserMayTake: 'reopenTab' },
  // Starts and ends a recording for the Note whose field or popup is open, else for the Prompt (update46).
  { id: 'recordVoice', label: 'Prompt: Record a voice message', where: 'The Note that is open, else the current agent panel’s prompt; press it again to end the recording', defs: { mac: 'Mod+Ctrl+M', other: 'Alt+Shift+M' }, editable: true },
  // Conversation tabs (update29): the document pair plus Option on macOS; 1 / 2 above Q / W elsewhere (matched by physical key).
  { id: 'prevConvTab', label: 'Conversations: Previous tab', where: 'The current agent panel’s conversation tabs, wherever the focus is', defs: { mac: 'Mod+Ctrl+Alt+A', other: 'Alt+Shift+1' }, editable: true },
  { id: 'nextConvTab', label: 'Conversations: Next tab', where: 'The current agent panel’s conversation tabs, wherever the focus is', defs: { mac: 'Mod+Ctrl+Alt+S', other: 'Alt+Shift+2' }, editable: true },
  { id: 'viewSource', label: 'Show source', where: 'TeX, Markdown and HTML tabs', defs: { mac: 'Mod+Ctrl+X', other: 'Alt+Shift+X' }, editable: true },
  { id: 'viewPreview', label: 'Show preview', where: 'TeX (PDF), Markdown and HTML tabs', defs: { mac: 'Mod+Ctrl+C', other: 'Alt+Shift+C' }, editable: true },
  { id: 'viewSplit', label: 'Show split view', where: 'TeX, Markdown and HTML tabs', defs: { mac: 'Mod+Ctrl+V', other: 'Alt+Shift+V' }, editable: true },
  { id: 'toggleSidebar', label: 'Pin or auto-hide the sidebar', where: 'Repository home screen and workbench', defs: { mac: 'Mod+B', other: 'Mod+B' }, editable: true },
  { id: 'docFullscreen', label: 'Toggle document full screen', where: 'Document workspace', defs: { mac: 'Mod+Ctrl+E', other: 'Alt+Shift+E' }, editable: true },
  { id: 'focusMode', label: 'Toggle Focus mode', where: 'Document workspace', defs: { mac: 'Mod+Ctrl+R', other: 'Alt+Shift+R' }, editable: true },
  // Chrome and Safari use Mod+, for their own settings: in a browser the key may never reach the page.
  { id: 'openSettings', label: 'Open Settings', where: 'Everywhere (the server settings, in this window)', defs: { mac: 'Mod+,', other: 'Mod+,' }, editable: true, browserMayTake: 'settings' },
];
/** The actions with their defaults for both sets (defs) and this client's (def). */
export const KEY_ACTIONS = KEY_ACTION_LIST.map((a) => ({ ...a, def: a.defs[KEY_SET] }));
export const KEY_REFERENCE = [
  { label: 'Find', keys: 'Mod+F', where: 'The last clicked view: PDF, TeX, Markdown, HTML, DjVu or the chat history' },
  { label: 'Save the focused source editor', keys: 'Mod+S', where: 'TeX and Markdown source' },
  { label: 'Print', keys: 'Mod+P', where: 'PDF, Markdown and HTML tabs (the browser never prints the workbench)' },
  { label: 'Show the address', keys: 'Mod+L', where: 'The desktop app (in the terminal, Ctrl+L stays the shell’s)', desktop: true },
  { label: 'Undo', keys: 'Mod+Z', where: 'The focused document: source, preview, PDF or split view' },
  { label: 'Redo', keys: 'Mod+Shift+Z', where: 'The focused document: source, preview, PDF or split view' },
  { label: 'Dismiss a Note popup', keys: 'Escape', where: 'Note popups' },
  { label: 'Inverse SyncTeX: show the source of a point', keys: 'Mod+Click', where: 'Compiled PDF' },
];

/** An action's default keys in a set. */
export function keyDefault(id, set = KEY_SET) {
  const a = KEY_ACTIONS.find((x) => x.id === id);
  return a ? a.defs[set] : null;
}

/** A set's custom shortcuts (overrides only): { id: keys | '' }. */
export function keyOverrides(s = getState(), set = KEY_SET) {
  const v = ((s.settings || {}).keyBindings || {})[set];
  return v && typeof v === 'object' ? v : {};
}

/** The current keys of an action in this client's set: its entry, else its platform's default; null when set to None (''). */
export function keyBinding(id, s = getState(), set = KEY_SET) {
  const saved = keyOverrides(s, set)[id];
  if (saved === '') return null;
  return saved || keyDefault(id, set);
}

/** Every action's current keys, for the desktop app's menu bar: { id: keys | null }. */
export function keyBindings(s = getState(), set = KEY_SET) {
  return Object.fromEntries(KEY_ACTIONS.map((a) => [a.id, keyBinding(a.id, s, set)]));
}

/**
 * The settings patch that records keys for an action in a set: one action at a
 * time (the server merges it, so another set is never overwritten). keys: a
 * key string, '' (None) or null (the default). Recording the set's default
 * removes the entry.
 */
export function keyBindingPatch(id, keys, set = KEY_SET) {
  return { keyBindings: { set, id, keys: keys === keyDefault(id, set) ? null : keys } };
}

const ARROWS = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
/** Human-readable keys for this platform: ⌘⌃J on macOS, Ctrl+Alt+J elsewhere. */
export function keyLabel(keys, mac = isMac) {
  if (!keys) return t('None');
  const parts = keys.split('+');
  if (mac) {
    const sym = { Mod: '⌘', Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Escape: 'Esc', ...ARROWS };
    return parts.map((p) => sym[p] || (p === 'Click' ? t('click') : p)).join(parts.includes('Click') ? '' : '');
  }
  const name = { Mod: 'Ctrl', Meta: 'Win', Escape: 'Esc', ...ARROWS };
  return parts.map((p) => name[p] || (p === 'Click' ? t('click') : p)).join('+');
}

/** Whether a keydown event matches a key string. */
export function matchesKey(e, keys) {
  if (!keys) return false;
  const parts = keys.split('+');
  const key = parts[parts.length - 1];
  const want = new Set(parts.slice(0, -1));
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (want.has('Mod') !== mod) return false;
  if (want.has('Alt') !== e.altKey || want.has('Shift') !== e.shiftKey) return false;
  if (isMac && want.has('Ctrl') !== e.ctrlKey) return false;
  if (key.length === 1) return e.code === `Key${key.toUpperCase()}` || e.code === `Digit${key}` || e.key.toUpperCase() === key.toUpperCase();
  return e.key === key;
}

/** A key string from a keydown event (for rebinding), or null for a lone modifier. */
export function keyFromEvent(e) {
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (isMac && e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (!parts.length) return null; // a shortcut needs a modifier
  const k = /^Key([A-Z])$/.exec(e.code) ? e.code.slice(3) : /^Digit(\d)$/.exec(e.code) ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(k);
  return parts.join('+');
}

/**
 * Shortcuts that are taken in the same context: the reference keys, other
 * actions and, in the desktop app, the native menu's own shortcuts
 * (`nativeShortcuts`: [{ keys, label }] from the app, e.g. Reload, Full
 * Screen, New Window). In a browser, Open Settings is not checked: the
 * browser may take its key anyway.
 */
/** What else uses these keys in this client's set (its platform's defaults and the set's entries), or null. */
export function keyConflict(id, keys, s = getState(), nativeShortcuts = s.nativeShortcuts || null, set = KEY_SET) {
  if (!keys) return null;
  const action = KEY_ACTIONS.find((a) => a.id === id);
  if (action && action.browserMayTake && !nativeShortcuts) return null;
  const ref = KEY_REFERENCE.find((r) => r.keys === keys);
  if (ref) return t(ref.label);
  const other = KEY_ACTIONS.find((a) => a.id !== id && keyBinding(a.id, s, set) === keys);
  if (other) return t(other.label);
  const native = (nativeShortcuts || []).find((n) => n.keys === keys);
  return native ? t('{m} in the menu bar', { m: native.label }) : null;
}

// ---------------------------------------------------------------------------
// Tooltips for controls with a custom right-click action.

export function clickTip(left, right, middle = null) {
  return `${t('Left-click: {a}', { a: left })}\n${t('Right-click: {a}', { a: right })}${middle ? `\n${t('Middle-click: {a}', { a: middle })}` : ''}`;
}

/** The Pointer / Normal editing tooltips, from the active bindings. */
export function gestureSummary(context, s = getState()) {
  if (!gesturesEnabled(s)) return null;
  const b = gestureBindings(context, s);
  const parts = [];
  for (const a of GESTURE_ACTIONS[context]) {
    const x = b[a.id];
    if (a.drag) {
      const ways = [x.mouse && mouseName(x.mouse), x.key && t('{k}+drag', { k: x.key === 'Alt' && isMac ? 'Option' : t(x.key) })].filter(Boolean);
      if (ways.length) parts.push(`${ways.join(t(' or '))}: ${t(a.label)}`);
      continue;
    }
    // Click actions create the Note directly.
    const direct = [x.mouse && mouseName(x.mouse), x.shiftClick && t('Shift + left-click')].filter(Boolean);
    if (direct.length) parts.push(`${direct.join(t(' or '))}: ${t('Note at the click: quotes selected text inside it, or inserts a Note at that point')}`);
  }
  return parts;
}

export function pointerTooltip(s = getState()) {
  const parts = gestureSummary('preview', s);
  const base = t('Pointer: left-click and drag to read, follow links and select text');
  return parts ? `${base}\n${parts.join('\n')}` : base;
}

export function editingTooltip(s = getState()) {
  if (!gesturesEnabled(s)) return t('Normal editing: click to place the cursor, drag to select');
  const parts = gestureSummary('source', s);
  return `${t('Left-click to edit.')}\n${parts.join('\n')}`;
}
