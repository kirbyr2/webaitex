// Application actions: repository/tab management, workspace persistence,
// live server events, drafts and agent conversations.
import { texPaperBuilt, texFilesChanged } from './texdisplay.js';
import { writeClipboard } from './clipboard.js';
import { newDraftWithText, newBlankDraft, releaseDraft, restoreDraftTab, restoreRefused, takeOutDraft, discardDraft, focusInput } from './drafts.js';
import { filesChanged, everythingChanged, releaseClosedTabs } from './doccache.js';
import { filesChanged as historyFilesChanged, historyMessage, historyLost, leaveUnsaved, saveAll, tabSourceFile } from './edithistory.js';
import { clearDirectoryCache } from './repository-browser/core.js';
import { cyclicIndex } from './tabstrip.js';
import { clearReturn } from './returnpos.js';
import { rememberRootState } from './links.js';
import { inOnePlace, correctPlace } from './places.js';
import { api, live } from './api.js';
import { getState, setState, updateIn, subscribe } from './store.js';
import { forgetProjects, projectsChanged } from './projects.js';
import { forgetPhoneZooms, movePhoneZooms } from './phonezoom.js';
import { buildFailed, buildSucceeded, forgetBuildPanel } from './buildpanel.js';
import { resetStateText } from './repostate.js';
import { t, withLanguage } from './i18n.js';
import { buildMessage } from '../shared/message.js';
import { newConversationId, isNewConversation, startedId } from '../shared/convid.js';
import { replyLabel } from './replylabel.js';
import { emptyStore, normalizeStore, resolveDraft, pruneElements, draftIsEmpty as draftIsEmptyIn, draftHasAudio, draftHasImage, uuid } from '../shared/draftmodel.js';
import { readerDefaults, newViewPrefs, newTabView, KEY_SET } from './prefs.js';
import { isExplainPage } from '../shared/explain.js';
import { goToAnchor, htmlView, isPage } from './pages.js';
import { visibleActivities, visibleAgents, activityLayout, AGENT_IDS } from '../shared/activity.js';
import { newConversationSettings, conversationSettings, withSettingsPatch, mergeNotes } from './agentsettings.js';
import { holdWaiting } from './holdui.js';
import { sendQueues, sendButtonState, holdLineState, btwAvailable, deafText, uploadBlockText } from './sendstate.js';
import { openDrafts, leaveDrafts, draftsToSave, draftsDiffer, draftsBody, draftsBodyClosing, draftsSaved, draftsNotSaved, remoteDrafts, refreshDrafts, whenDraftsDiffer, followDraft, unfollow } from './draftsync.js';
import { addImages, draftUploads, uploadBlock, imageMimeOf, joinUploads, cancelUpload, leaveUploads, imagesIn } from './imageuploads.js';
import { finishRecording, recordingIn, recordingOf } from './recorder.js';
import { canHear } from '../shared/agentmodel.js';
import { CANT_LISTEN, isAttachment } from '../shared/recording.js';
import { contentOf, pictureSrc, namesFromHistory } from './pictures.js';
import { agentName } from './agentnames.js';
import { MAX_CONV_TABS } from './convtabs.js';
import { turnPart, joinTurn, withSnapshot } from '../shared/liveturn.js';

export { sendQueues, sendButtonState, holdLineState, btwAvailable };

let uid = 0;
export const newId = (p = 'id') => `${p}${Date.now().toString(36)}${(uid++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------------------------------------------------------------------------
// Toasts and dialogs.

// Each toast dismisses itself after `ms`; its timer pauses while the pointer
// is inside it (Toasts in Chrome.jsx) and resumes with the time left.
const toastTimers = new Map(); // id → { left, started, handle }
/** Show a toast. `extra.action` ({ label, onClick, name }) adds a button to it. Returns its id. */
export function toast(message, kind = 'info', ms = 4000, extra = {}) {
  const id = newId('t');
  setState((s) => ({ toasts: [...(s.toasts || []), { id, message, kind, ...extra }] }));
  toastTimers.set(id, { left: ms, started: Date.now(), handle: setTimeout(() => dismissToast(id), ms) });
  return id;
}
export function dismissToast(id) {
  const tm = toastTimers.get(id);
  if (tm) clearTimeout(tm.handle);
  toastTimers.delete(id);
  setState((s) => ({ toasts: (s.toasts || []).filter((x) => x.id !== id) }));
}
/** Pause (held) or resume a toast's timer; resuming continues with the remaining time. */
export function holdToast(id, held) {
  const tm = toastTimers.get(id);
  if (!tm || !!tm.held === !!held) return;
  if (held) { clearTimeout(tm.handle); tm.left = Math.max(0, tm.left - (Date.now() - tm.started)); tm.held = true; return; }
  tm.held = false;
  tm.started = Date.now();
  tm.handle = setTimeout(() => dismissToast(id), Math.max(600, tm.left));
}

export function showDialog(dialog) {
  return new Promise((resolve) => setState({ dialog: { ...dialog, resolve: (v) => { setState({ dialog: null }); resolve(v); } } }));
}

export async function promptText(title, value = '', { placeholder = '' } = {}) {
  return showDialog({ kind: 'prompt', title, value, placeholder });
}

export async function confirmDialog(title, body, { okLabel, danger = false } = {}) {
  return showDialog({ kind: 'confirm', title, body, okLabel, danger });
}

/**
 * Discard review rounds… (0.4.0 §4): every review round of this repository
 * with its snapshots, comparison PDFs and the changes not yet accepted or
 * rejected, after a confirmation that says how many go.
 */
export async function discardReviewRounds() {
  const repo = getState().repo && getState().repo.path;
  if (!repo) return false;
  let sum;
  try { sum = await api.get('/api/review/summary', { repo }); } catch (e) { errorToast(e); return false; }
  if (!sum.rounds) return false;
  const body = [
    t('This deletes all of this repository’s review rounds and comparison files: the snapshots taken before the agents’ edits and the before and after PDFs.'),
    sum.pending ? (sum.pending === 1 ? t('1 change not yet accepted or rejected is discarded with them.') : t('{n} changes not yet accepted or rejected are discarded with them.', { n: sum.pending })) : null,
    t('This cannot be undone.'),
  ].filter(Boolean).join(' ');
  if (!(await confirmDialog(t('Discard review rounds?'), body, { okLabel: t('Discard'), danger: true }))) return false;
  try {
    await api.post('/api/review/clear-cache', { repo });
    setState({ reviews: {} });
    toast(t('Review rounds discarded'));
    return true;
  } catch (e) { errorToast(e); return false; }
}

export function errorToast(e) { toast(e && e.message ? (e.message === CANT_LISTEN ? t(CANT_LISTEN) : e.message) : String(e), 'error', 6000); }

/**
 * Codex lets one program at a time use a conversation (update39). A message it
 * refused for that stays: its draft remembers the conversation and Codex's own
 * message (inUse: { key, error, at }), or it waits in the queue as Not sent. The
 * notice above that conversation's input (InUseNotice.jsx) is made from them,
 * so it is still there after a reload; without a message (a goal, a turn that
 * failed later) the chat itself remembers it.
 */
export const isCodexLockError = (text) => /already has an active writer/.test(text || '');
const inUseError = (agent, sessionId, text) => agent === 'codex' && !!sessionId && isCodexLockError(text);
function setDraftInUse(did, inUse) {
  writeStore((st) => {
    const d = st.drafts[did];
    if (!d || (!d.inUse && !inUse)) return null;
    const { inUse: _old, ...rec } = d;
    return { ...st, drafts: { ...st.drafts, [did]: inUse ? { ...rec, inUse } : rec } };
  });
}
/**
 * A conversation's notice, or null: { error, drafts (in the order they were
 * refused), queued, again (what Retry repeats when no message waits), there
 * (the same in a branch), before (the turn a waiting draft rewrites), busy,
 * branching, branchError }.
 */
export function inUseOf(s, key) {
  const st = storeOf(s);
  const c = s.chats[key];
  const closed = new Set((st.closed || []).map((x) => x.id));
  const drafts = Object.keys(st.drafts).filter((id) => { const d = st.drafts[id]; return d.inUse && d.inUse.key === key && !closed.has(id); })
    .sort((a, b) => ((st.drafts[a].inUse.at || '') < (st.drafts[b].inUse.at || '') ? -1 : 1));
  const queued = ((c && c.queue) || []).find((q) => isCodexLockError(q.error) && q.status === 'failed' && q.id !== (c && c.inUseClosed)) || null;
  if (!drafts.length && !queued && !(c && c.inUse)) return null;
  const { error, again = null, there = null } = queued || (drafts.length ? st.drafts[drafts[0]].inUse : c.inUse);
  const rewrite = drafts.map((id) => st.drafts[id].rewind).find((r) => r && !r.rewound);
  return {
    error, again, there, drafts, queued: queued && queued.id, before: (rewrite && rewrite.target && rewrite.target.turnId) || null,
    busy: !!(c && c.branching) || drafts.some((id) => st.drafts[id].sending), branching: !!(c && c.branching), branchError: (c && c.branchError) || null,
  };
}
export function closeInUse(key) {
  const v = inUseOf(getState(), key);
  if (!v) return;
  for (const id of v.drafts) setDraftInUse(id, null);
  updateIn('chats', key, (c) => ({ ...(c || {}), inUse: null, inUseClosed: v.queued || null, branchError: null }));
}
/** Retry: the messages that were refused go out again, in their order, until one is refused. */
export async function retryInUse(key, tab = activeTab()) {
  const v = inUseOf(getState(), key);
  if (!v || v.busy) return;
  const agent = key.slice(0, key.indexOf(':'));
  if (v.branchError) updateIn('chats', key, (c) => ({ ...c, branchError: null }));
  // Both a queue and drafts: in the order they were sent.
  if (v.queued && v.drafts.length && !v.before) {
    if (!v.drafts.some((id) => uploadsBlockSend(id))) try { await moveWaiting(key, v, currentSessionOfKey(key, agent), tab); } catch (e) { errorToast(e); }
    return;
  }
  if (v.queued) await retryQueued(agent, key, v.queued);
  for (const draftId of v.drafts) if (chatKey(agent, shownConversation(agent)) !== key || !(await sendDraft({ agent, tab, draftId }))) return;
  if (!v.queued && !v.drafts.length && v.again) { updateIn('chats', key, (c) => ({ ...(c || {}), inUse: null })); v.again(); }
}
/**
 * Branch conversation in the notice (update39): a new conversation with the
 * history up to the last finished reply (before the message a waiting draft
 * rewrites), where all that waited is sent, each message once; it is opened.
 * The original stays as it is, with the program that uses it. When that fails,
 * the notice says why and everything still waits there.
 */
export async function branchInUse(key, tab = activeTab()) {
  const v = inUseOf(getState(), key);
  if (!v || v.busy || v.drafts.some((id) => uploadsBlockSend(id))) return;
  const { repo } = getState();
  const agent = key.slice(0, key.indexOf(':'));
  const here = chatsHere();
  const patch = (p) => updateIn('chats', key, (c) => ({ ...(c || {}), ...p }));
  // (One made already, whose messages could not go there: not another one.)
  let to = (getState().chats[key] || {}).branchMade || null;
  patch({ branching: true, branchError: null });
  try {
    if (!to) to = (await api.post('/api/agents/branch', { agent, repo: repo.path, directoryOnly: repo.directoryOnly, sessionId: currentSessionOfKey(key, agent), last: true, before: v.before })).sessionId;
    if (!here()) return;
    const own = getState().agentSettings[key];
    if (own) setState((s) => ({ agentSettings: { ...s.agentSettings, [chatKey(agent, to)]: own } }));
    if (v.queued || v.drafts.length) await moveWaiting(key, v, to, tab);
    if (!here()) return;
    patch({ branching: false, branchMade: null, inUse: null, inUseClosed: null });
    selectConversation(agent, tab, to);
    toast(t('Branched into a new conversation'));
    if (v.there) v.there();
  } catch (e) {
    if (here()) patch({ branching: false, branchMade: to, branchError: to ? t('The branch was made, but the messages could not be sent there: {e}', { e: e.message }) : t('The branch could not be made: {e}', { e: e.message }) });
  }
}
/** What waits in a conversation that is in use goes to the conversation `to` (its branch, or itself: another try), and out from there in the order it was sent. */
async function moveWaiting(key, v, to, tab) {
  const { repo } = getState();
  const agent = key.slice(0, key.indexOf(':'));
  const refused = (id) => storeOf().drafts[id].inUse.at || '';
  // (A rewritten message comes first: the branch ends before it.)
  const items = v.drafts.filter((id) => !isDraftEmpty(id)).map((id) => {
    labelReplies(id, { agent, sessionId: to });
    return followDraft({ ...queueItem(id, tab, { agent, conversation: to }), at: draftBinding(id) ? '' : refused(id) });
  });
  for (const x of items) takeOutDraft(x.draftId);
  const here = chatsHere();
  try {
    await inTurn(key, async () => {
      await saveWorkspaceAwait();
      if (items.length && items.every((x) => x.gone)) return; // (another device has them)
      await api.post('/api/agents/queue', { action: 'move', agent, repo: repo.path, directoryOnly: repo.directoryOnly, sessionId: currentSessionOfKey(key, agent), to, settings: agentSettingsFor(agent, to), page: PAGE_ID, items: items.filter((x) => !x.gone).map(({ snap, ...x }) => x) });
    });
  } catch (e) {
    if (here()) for (const x of items.reverse()) restoreDraftTab(x.draftId);
    throw e;
  } finally { items.forEach(unfollow); }
  if (here()) for (const id of [...v.drafts, ...items.map((x) => x.draftId)]) { setDraftInUse(id, null); setDraftBinding(id, null); }
}
/**
 * An action Codex refused because the conversation is in use elsewhere: the
 * notice says so, with the message's draft (draftId) or what repeats the
 * action (again(); there(): in a branch). False for any other error.
 */
function refusedInUse(agent, sessionId, e, { draftId = null, again = null, there = null } = {}) {
  if (!inUseError(agent, sessionId, e && e.message)) return false;
  const key = chatKey(agent, sessionId);
  if (draftId) setDraftInUse(draftId, { key, error: e.message, at: ((storeOf().drafts[draftId] || {}).inUse || {}).at || new Date().toISOString() });
  else updateIn('chats', key, (c) => ({ ...(c || {}), inUse: { error: e.message, again, there } }));
  return true;
}

// ---------------------------------------------------------------------------
// Settings and capabilities.

export async function loadSettings() {
  const r = await api.get('/api/settings');
  // The interface language is per browser: a saved choice, else the device preferences.
  setState({ settings: withLanguage(r.settings), ...(r.root ? { serverRoot: r.root } : {}), ...(r.version ? { serverVersion: r.version } : {}), serverInfo: { sandbox: r.sandbox, configDir: r.configDir, version: r.version, checkout: r.checkout, listen: r.listen || null, home: r.home, platform: r.platform || null, terminal: r.terminal || null, encodings: r.encodings || ['UTF-8'], templateDefaults: r.templateDefaults || {}, texTools: r.texTools || {} } });
}

/** A command for the user, typed at the prompt of the Terminal: it runs when they press Enter there. Not on phones, which have no Terminal. */
export const typeInTerminal = (text) => setState({ activity: 'terminal', terminalCommand: { text, at: Date.now() } });

/** Download a URL with the browser's normal download flow (its save location preferences apply). */
export function downloadUrl(url, name = '') {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Download a repository file with its original name and bytes. */
export function downloadRepoFile(rel) {
  const s = getState();
  downloadUrl(api.url('/api/repo/download', { repo: s.repo.path, path: rel }), rel.split('/').pop());
}

/**
 * Copy text with the shared helper (web/clipboard.js). Success: the toast
 * `done`, and any earlier failure note goes. Failure: no dialog; a note with
 * the text to select and the manual instructions (CopyFailure in Chrome.jsx).
 */
export async function copyText(text, done = t('Copied')) {
  const r = await writeClipboard(text);
  if (r.ok) { setState({ copyFailure: null }); toast(done); return true; }
  setState({ copyFailure: { text: String(text ?? ''), at: Date.now() } });
  return false;
}

export async function saveSettings(patch) {
  try {
    const r = await api.put('/api/settings', patch);
    setState((s) => ({ settings: withLanguage(r.settings), ...(r.texTools ? { serverInfo: { ...s.serverInfo, texTools: r.texTools } } : {}) }));
  } catch (e) { errorToast(e); }
}

/** Settings → LaTeX: look up the TeX programs again (after installing TeX or changing PATH). */
export async function refreshTexTools() {
  try {
    const r = await api.get('/api/settings');
    setState((s) => ({ serverInfo: { ...s.serverInfo, texTools: r.texTools || {} } }));
  } catch (e) { errorToast(e); }
}

/**
 * Restore this client's set of keyboard shortcuts (macOS, or Windows and
 * Linux) to the defaults, after confirmation; the other set, gestures and
 * other settings are unchanged.
 */
export async function restoreDefaultShortcuts() {
  const mac = KEY_SET === 'mac';
  const ok = await confirmDialog(mac ? t('Restore all macOS shortcuts?') : t('Restore all Windows and Linux shortcuts?'),
    mac ? t('Every macOS keyboard shortcut returns to this version’s default, including the ones you changed. The Windows and Linux shortcuts, mouse gestures, tab-switching directions and all other settings stay as they are.')
      : t('Every Windows and Linux keyboard shortcut returns to this version’s default, including the ones you changed. The macOS shortcuts, mouse gestures, tab-switching directions and all other settings stay as they are.'),
    { okLabel: t('Restore shortcuts') });
  if (!ok) return false;
  await saveSettings({ keyBindings: { set: KEY_SET, reset: true } });
  toast(t('Keyboard shortcuts restored to their defaults'), 'info');
  return true;
}

/**
 * Restore all default settings (Settings home), after confirmation: the
 * application preferences on the server and this browser's UI preferences.
 */
export async function restoreAllDefaultSettings() {
  const ok = await confirmDialog(t('Restore all default settings?'),
    t('These return to this version’s defaults: UI (theme, toolbar and panel layout, reader and editor defaults, sidebar auto-hide, file-browser sorting, your avatar), keyboard shortcuts, mouse gestures and tab switching, agent defaults and next-message suggestions, LaTeX build and review options, templates and new-file defaults. Uploaded model icons are removed. Not affected: repositories, documents, conversations, drafts, share links, sign-in and security settings, signed-in devices, notification channels, TeX paths, the file-browser root and this device’s language.'),
    { okLabel: t('Restore all defaults') });
  if (!ok) return false;
  try {
    const r = await api.post('/api/settings/restore-defaults', {});
    // This browser's preferences: sidebar, sorting, first-use tips. The language stays: it is this device's choice.
    for (const k of ['webaitex.sidebarAutoHide', 'webaitex.sort.picker', 'webaitex.sort.tree', 'webaitex.expandButton']) { try { localStorage.removeItem(k); } catch { /* blocked */ } }
    setState({ settings: withLanguage(r.settings), sidebarAutoHide: false, gestureTipShown: {} });
    toast(t('All settings restored to their defaults'), 'info');
    return true;
  } catch (e) { errorToast(e); return false; }
}

/**
 * Settings → Set for repository (update24): `set` { key: value } (a group: the
 * fields to set) and `unset` [path] (Follow global: 'autoBuild',
 * 'readerDefaults.pdfZoom'). Only those keys of the repository's
 * settings.json change; s.repo.settings becomes its new contents.
 */
export async function saveRepoSettings({ set = {}, unset = [] } = {}) {
  const repo = getState().repo && getState().repo.path;
  if (!repo) return false;
  try {
    const r = await api.put('/api/repo/settings', { repo, set, unset });
    if (getState().repo?.path === repo) updateIn('repo', 'settings', () => r.settings);
    return true;
  } catch (e) { errorToast(e); return false; }
}

/**
 * Save the panel icon layout: in a repository (dragging its toolbar icons),
 * that repository's activityIcons (shown at once); elsewhere the global one.
 */
export function saveActivityLayout(next) {
  const s = getState();
  if (!s.repo || s.repo.directoryOnly) return saveSettings({ activityIcons: next });
  updateIn('repo', 'settings', (st) => ({ ...st, activityIcons: next }));
  return saveRepoSettings({ set: { activityIcons: next } });
}

export async function loadCapabilities() {
  try {
    const r = await api.get('/api/agents/capabilities');
    setState({ caps: r.capabilities, agentAuth: r.auth });
  } catch (e) { /* not signed in yet */ }
}

export async function refreshModels(agent) {
  try {
    const r = await api.post('/api/agents/refresh-models', { agent });
    setState({ caps: r.capabilities });
  } catch (e) { errorToast(e); }
}

// ---------------------------------------------------------------------------
// Repository.

export const PROJECT_NAME_PLACEHOLDER = '[project name]';

/**
 * The editable draft that asks an agent to create a paper repository: the
 * folder shown in the repository browser, the folder name from the creation
 * form (or a placeholder) and the full .gitignore and .latexmkrc templates
 * (Settings → LaTeX defaults, or the form's edited copies).
 */
/**
 * The repository-creation request of the New Git Repository form ("Create with
 * an agent"): the form's directory, folder name (blank: initialize that
 * directory itself) and .gitignore; `latexmkrc` (its template) only when
 * "Create .latexmkrc" is checked — otherwise the request does not mention it.
 */
export function repoCreationPrompt({ folder, name = '', gitignore = null, latexmkrc = null }) {
  const s = getState();
  const settings = s.settings || {};
  const defs = (s.serverInfo && s.serverInfo.templateDefaults) || {};
  const gi = gitignore ?? settings.gitignoreTemplate ?? defs.gitignore ?? '';
  const block = (text) => { const body = String(text).replace(/\s+$/, ''); const fence = body.includes('```') ? '~~~~' : '```'; return `${fence}\n${body}\n${fence}`; };
  const project = (name || '').trim();
  const where = project
    ? `Create a folder named \`${project}\` inside \`${folder}\` and initialize a Git repository in the new folder. At the root of the new repository, create`
    : `Initialize a Git repository in \`${folder}\`. At the root of the repository, create`;
  if (latexmkrc == null || latexmkrc === false) return `${where} \`.gitignore\` using the template below.\n\n.gitignore:\n${block(gi)}\n`;
  return `${where} \`.gitignore\` and \`.latexmkrc\` using the templates below.\n\n.gitignore:\n${block(gi)}\n\n.latexmkrc:\n${block(latexmkrc)}\n`;
}

/** Codex or Claude Code in an ordinary folder (no repository); `prompt` seeds a fresh, editable draft once; newRepo { name, type }: the repository it is to create there. */
export async function openDirectoryWorkspace(path, agent, { prompt = null, newRepo = null, choice = chooseRepo() } = {}) {
  let r;
  try { r = await api.post('/api/fs/agent-workspace', { path, newRepo }); } catch (e) {
    if (isChosen(choice)) errorToast(e);
    return e.status ? false : 'later';
  }
  if (!isChosen(choice) || !await editsSaved() || !isChosen(choice)) return false;
  const shown = agent || firstVisibleAgent();
  leaveRepo(r.path);
  document.title = 'WebAiTeX';
  setState({
    ...nothingOpen(),
    repo: { path: r.path, name: r.path.split('/').pop() || '/', directoryOnly: true },
    activity: shown, lastAgent: shown, sessionScope: 'repo', treeVersion: 0,
    conversations: {}, agentSettings: {}, draftStore: normalizeStore((r.workspace || {}).draftStore), suggestions: {},
  });
  openDrafts(r.path, true, getState().draftStore, r.draftsRev);
  workspaceReady = true;
  // The repository-creation request: an editable draft of its own, selected.
  if (prompt) newDraftWithText(prompt);
  live.subscribe(r.path, true);
  return true;
}

// ---------------------------------------------------------------------------
// Which repository is open (update39). The last choice wins, also when an
// earlier one is answered later; and what is still under way for a repository
// (an answer, a message from the server) is dropped once another is open.

let choices = 0;
/** A repository, a folder or the repository list is chosen: an earlier choice that is still opening no longer counts. */
export const chooseRepo = () => { choices += 1; return choices; };
export const isChosen = (choice) => choice === choices;
let opening = null; // { choice, agent }: the repository on its way (a link, a reload, one picked in the list)
export const startOpening = (choice) => { if (!opening || opening.choice !== choice) opening = { choice, agent: null }; };
export const endOpening = (choice) => { if (opening && opening.choice === choice) opening = null; };
/** An agent's icon pressed while a repository is on its way: that agent, there, once it is open. False: none is. */
export function agentWhenOpen(agent) {
  if (!opening || !isChosen(opening.choice)) return false;
  opening.agent = agent;
  return true;
}
/** Whether an answer about this repository (state.repo, or its path) still belongs to the open one. */
export const isOpen = (repo) => { const now = getState().repo; return !!repo && !!now && now.path === (repo.path || repo); };

/** What the store holds of an open repository, empty: nothing of one stays when another is shown. */
const nothingOpen = () => ({
  tabs: [], activeTabId: null, docSplit: null, docHidden: false, missingFile: null, missingFileNote: null,
  chats: noChats(), tasks: {}, reviews: {}, paperStatus: {}, diagnostics: {}, buildOutput: {}, buildPanels: {},
  markdownRound: null, markdownCounts: null, pdfMargins: null, deletedFiles: {}, dirtyFiles: {}, undoWait: {}, fsChange: null,
  selectedFile: null, treePicked: [], treeAnchor: null, chatReturn: null, chatTrail: [],
  elementSelection: null, elementDrag: null, activeNoteId: null, popupNoteId: null, focusNoteId: null, focusCardId: null,
});

/**
 * Before the open repository is left: its unsaved edits are saved to it. When
 * some can't be (the server is away, both sides changed the same place, the
 * file was deleted), the user decides; false: stay.
 */
let leaving = null; // the repository whose unsaved edits the user gives up, once it is left
async function editsSaved() {
  const { repo } = getState();
  if (!repo) return true;
  const { flushPendingSaves } = await import('./components/TextFilePane.jsx');
  const left = await saveAll(repo.path, { panes: flushPendingSaves });
  if (!left.length) return true;
  const leave = await confirmDialog(t('Leave without saving?'), t('The latest edits of these files could not be saved: {files}. If you leave now, they are lost.', { files: left.join(', ') }), { okLabel: t('Leave without saving'), danger: true });
  leaving = leave ? repo.path : null;
  return !!leave;
}

/** The open repository goes, for `next` (null: the list): its workspace is saved, its images finish uploading into its drafts, its popups close. */
function leaveRepo(next = null) {
  flushPosition(null); // the readers' last positions
  const { repo, tabs } = getState();
  if (repo && leaving === repo.path) leaveUnsaved(repo.path);
  leaving = null;
  if (repo && repo.path !== next) { dismissPopupsOf(repo.path); releaseClosedTabs(repo.path, tabs, []); }
  if (repo) leaveUploads(repo);
  if (draftsDiffer(draftsToSave())) scheduleWorkspaceSave();
  flushWorkspaceSave();
  leaveDrafts();
  workspaceReady = false;
  clearTimeout(saveTimer);
  saveTimer = null;
  lastSaved = '';
  savedParts = {};
}

/** Write a pending workspace change of the current repository now (before switching away). */
export function flushWorkspaceSave() {
  if (!saveTimer || !workspaceReady) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  saveWorkspaceNow().catch(() => {});
}

/** Switching repositories closes the previous repository's notification popups (sign-in alerts stay). */
function dismissPopupsOf(repoPath) {
  if (repoPath) setState((s) => ({ popups: (s.popups || []).filter((ev) => !ev.repo || ev.repo !== repoPath) }));
}

/**
 * The counts on Markdown tabs' changes buttons: each file's changed passages
 * in the latest Markdown round, until its comparison is opened (server/mdrounds.js).
 */
export async function loadMarkdownCounts() {
  const repo = getState().repo;
  if (!repo || repo.directoryOnly) return;
  try {
    const r = await api.get('/api/markdown/counts', { repo: repo.path });
    if (isOpen(repo)) setState({ markdownCounts: r });
  } catch { /* signed out or gone */ }
}
/** Trimmed reading: what is set for each PDF (its sides, edges set by hand), per path (server/pdfmargins.js); null until loaded. */
export async function loadPdfMargins() {
  const repo = getState().repo;
  if (!repo || repo.directoryOnly) return;
  try {
    const r = await api.get('/api/pdf/margins', { repo: repo.path });
    if (isOpen(repo)) setState({ pdfMargins: r.margins || {} });
  } catch { /* signed out or gone */ }
}
/** Open a PDF or DjVu tab's navigation panel on its outline (document ⋯ → Outline and pages). Not saved. */
export function openPageOutline(tabId) { setState({ [`pageOutline:${tabId}`]: Date.now() }); }
/** Close it. */
export function closePageOutline(tabId) { setState({ [`pageOutline:${tabId}`]: null }); }

/** The trim a PDF with nothing saved opens with: Settings → Reader defaults, for every repository (0.4.0 §1). */
export { trimDefaultOf } from './prefs.js';

/** Save what is set for one PDF (trim.js marginsRecord; null: nothing), here and on every device. */
export async function savePdfMargins(rel, margins) {
  const s = getState();
  if (!s.repo || !rel) return;
  const all = { ...(s.pdfMargins || {}) };
  if (margins) all[rel] = margins; else delete all[rel];
  setState({ pdfMargins: all });
  try { await api.put('/api/pdf/margins', { repo: s.repo.path, path: rel, margins }); } catch (e) { errorToast(e); }
}
function applyPdfMargins(rel, margins) {
  const all = { ...(getState().pdfMargins || {}) };
  if (margins) all[rel] = margins; else delete all[rel];
  setState({ pdfMargins: all });
}
function clearMarkdownCount(rel) {
  const c = getState().markdownCounts;
  if (!c || !c.counts || !(rel in c.counts)) return;
  const counts = { ...c.counts };
  delete counts[rel];
  setState({ markdownCounts: { ...c, counts } });
}
/** The comparison of a Markdown file was opened: its count clears here and on every device. */
export function markMarkdownSeen(rel) {
  const s = getState();
  if (!s.repo || !(s.markdownCounts?.counts || {})[rel]) return;
  clearMarkdownCount(rel);
  api.post('/api/markdown/seen', { repo: s.repo.path, path: rel, id: s.markdownCounts.id }).catch(() => {});
}

/**
 * The saved tabs, the active one and the split. They are saved together
 * (TAB_KEYS), but a tab id that names no tab never stays: the last tab is
 * shown instead of an empty document area, and such a split is dropped.
 */
export function restoredTabs(ws) {
  // A restored tab selects its pinned tool; tabs saved without a pin keep their tool.
  const tabs = (Array.isArray(ws.tabs) ? ws.tabs : []).filter((x) => x && x.id).map((x) => (x.pinnedTool ? { ...x, tool: x.pinnedTool } : x));
  const has = (id) => tabs.some((x) => x.id === id);
  const split = ws.docSplit && has(ws.docSplit.left) && has(ws.docSplit.right) ? ws.docSplit : null;
  const activeTabId = has(ws.activeTabId) ? ws.activeTabId : tabs.length ? tabs[tabs.length - 1].id : null;
  return { tabs, activeTabId, docSplit: split };
}

/**
 * Open a repository, with its tabs as they were. then(): what to show in it
 * (a link's document), as the same step for the address and the history.
 * failed(e): why it could not be opened; what is open stays. Resolves to
 * whether it is open now (or what then or failed say).
 */
export async function openRepo(repo, { choice = chooseRepo(), ...how } = {}) {
  startOpening(choice);
  try { return await openChosen(repo, { choice, ...how }); } finally { endOpening(choice); }
}
async function openChosen(repo, { choice, then = null, failed = errorToast }) {
  flushWorkspaceSave();
  if (pendingSave && savingRepo === repo) await pendingSave; // (opened again: with the change just saved)
  let r;
  try { r = await api.post('/api/repo/open', { repo }); } catch (e) { return (isChosen(choice) && failed(e)) || false; }
  if (!isChosen(choice) || !await editsSaved() || !isChosen(choice)) return false;
  leaveRepo(r.repo);
  const ws = r.workspace || {};
  savedParts = Object.fromEntries(WS_KEYS.map((k) => [k, JSON.stringify(ws[k] ?? null)]));
  rememberRootState(r.repo, r);
  document.title = `${r.name} — WebAiTeX`;
  const tabs = getState().mobile ? phoneTabs(r.repo, restoredTabs(ws)) : restoredTabs(ws);
  const agent = opening && opening.choice === choice ? opening.agent : null;
  endOpening(choice);
  return inOnePlace(async () => {
    setState({
      ...nothingOpen(),
      deepLinkError: null,
      repo: { path: r.repo, name: r.name, papers: r.papers, settings: r.settings },
      ...tabs,
      layout: { sidebarSize: 400, ...(ws.layout || {}) },
      // (the sidebar side chosen by dragging stays for this browser session, across repositories)
      activity: agent || (ws.activity && ws.activity !== 'diagnostics' ? ws.activity : 'files'), ...(agent ? { lastAgent: agent } : {}),
      conversations: savedConversations(ws.conversations),
      agentSettings: ws.agentSettings || {},
      treeVersion: 1,
      expandedDirs: ws.expandedDirs || {},
      selectedDir: ws.selectedDir || '.',
      draftStore: normalizeStore(ws.draftStore), suggestions: ws.suggestions || {},
      readingPositions: ws.readingPositions && typeof ws.readingPositions === 'object' ? ws.readingPositions : {},
    });
    openDrafts(r.repo, false, getState().draftStore, r.draftsRev);
    live.subscribe(r.repo);
    // Re-open paper tabs to get build status.
    for (const tab of getState().tabs) if (tab.type === 'paper') refreshPaper(tab.root);
    // Every paper's latest round: the changes button of other tabs counts the latest one.
    api.get('/api/review/rounds', { repo: r.repo }).then((x) => {
      if (isOpen(r.repo)) setState((st) => ({ reviews: { ...(x.rounds || {}), ...st.reviews } }));
    }).catch(() => {});
    workspaceReady = true;
    return then ? then() : true;
  });
}

/** Back to the repository list; false when the user stays (unsaved edits). */
export async function closeRepo({ choice = chooseRepo() } = {}) {
  if (!await editsSaved() || !isChosen(choice)) return false;
  leaveRepo();
  document.title = 'WebAiTeX';
  live.subscribe(null);
  setState({ ...nothingOpen(), repo: null, activity: 'files' });
  return true;
}

// ---------------------------------------------------------------------------
// Workspace persistence (.webaitex-local/workspace.json).

let workspaceReady = false;
let saveTimer = null;
const WS_KEYS = ['tabs', 'activeTabId', 'docSplit', 'layout', 'activity', 'conversations', 'agentSettings', 'expandedDirs', 'selectedDir', 'suggestions', 'readingPositions'];
// The drafts belong to all devices: only what changed in them is sent (draftsync.js). A folder without a repository keeps nothing else.
const FOLDER_KEYS = [];
// Saved together: the active tab and the split name tabs by id, and each page
// has its own ids, so a patch with only one of them from one page would pair
// with another page's tabs (no tab shown after a reload).
const TAB_KEYS = ['tabs', 'activeTabId', 'docSplit'];
// This page, in its saves: the server's 'drafts' event names the page that saved.
export const PAGE_ID = uuid();
/** The changed keys, with all of TAB_KEYS when one of them changed. */
export function keysToSave(changed) {
  return changed.some((k) => TAB_KEYS.includes(k)) ? [...new Set([...changed, ...TAB_KEYS])] : changed;
}
let lastSaved = '';
let savingRepo = null; // the repository pendingSave is for
let savedParts = {}; // key -> JSON of the last workspace sent in full
let safeParts = {}; // the same, of the last one that arrived, while a save is on its way (pendingSave)
let unsaved = false; // the last save failed: again once the connection is back
const KEEPALIVE_BUDGET = 60000;

function saveWorkspaceNow({ keepalive = false } = {}) {
  const s = getState();
  if (!s.repo) return Promise.resolve();
  const folder = !!s.repo.directoryOnly;
  let keys = folder ? FOLDER_KEYS : WS_KEYS;
  const ws = {};
  for (const k of keys) ws[k] = s[k];
  // A phone keeps one document, its own (phoneDoc): the computers' tabs stay as they are.
  if (s.mobile) { keys = keys.filter((k) => !TAB_KEYS.includes(k)); for (const k of TAB_KEYS) delete ws[k]; savePhoneDoc(s); }
  // A source comparison tab is temporary: it is not saved with the workspace.
  else if (!folder) ws.tabs = (s.tabs || []).filter((x) => x.type !== 'compare').map(({ transient, ...rest }) => rest);
  const json = JSON.stringify(ws);
  const drafts = draftsToSave();
  if (json === lastSaved && !draftsDiffer(drafts) && !(keepalive && pendingSave)) return pendingSave || Promise.resolve();
  lastSaved = json;
  const parts = Object.fromEntries(keys.map((k) => [k, JSON.stringify(ws[k] ?? null)]));
  const where = { repo: s.repo.path, directoryOnly: folder || undefined, page: PAGE_ID, phone: s.mobile ? true : undefined };
  if (keepalive) {
    // The page is going away, and with it a save still on its way (a slow
    // connection): the request must outlive it, and a keepalive
    // body is limited to 64 KB. Send only the changed keys, smallest first
    // (model preferences, layout, …), so large drafts cannot crowd them out.
    // The tab keys go as one group (or not at all).
    const safe = pendingSave ? safeParts : savedParts;
    const changed = keysToSave(keys.filter((k) => parts[k] !== safe[k]));
    const groups = [...changed.filter((k) => !TAB_KEYS.includes(k)).map((k) => [k]), ...(changed.includes('tabs') ? [TAB_KEYS] : [])]
      .map((g) => ({ g, n: g.reduce((n, k) => n + parts[k].length + k.length + 4, 0) })).sort((a, b) => a.n - b.n);
    const patch = {};
    let size = 200 + s.repo.path.length;
    const add = ({ g, n }) => {
      if (size + n > KEEPALIVE_BUDGET) return;
      for (const k of g) patch[k] = ws[k];
      size += n;
    };
    // What was written goes before everything else.
    const written = drafts && draftsBodyClosing(drafts, KEEPALIVE_BUDGET - size);
    if (written) size += JSON.stringify(written).length;
    groups.forEach(add);
    if (!Object.keys(patch).length && !written) return Promise.resolve();
    fetch('/api/repo/workspace/patch', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...where, patch, ...(written ? { drafts: written } : {}) }) }).catch(() => {});
    return Promise.resolve();
  }
  // After one full save, later saves send only the keys that changed (a tab
  // switch sends activeTabId, not every tab and draft).
  const prev = savedParts;
  const changed = keysToSave(keys.filter((k) => parts[k] !== prev[k]));
  const full = !s.mobile && (!Object.keys(prev).length || changed.length === keys.length);
  if (!pendingSave) safeParts = prev;
  savedParts = parts;
  // Saves reach the server in order (a patch never overtakes the full save before it).
  const send = async () => {
    // (The drafts as they are when it goes out: the answer to the save before this one is in them.)
    const written = drafts && draftsBody(drafts);
    const patch = Object.fromEntries(changed.map((k) => [k, ws[k]]));
    if (!full && !written && !changed.length) return;
    try {
      const r = full ? await api.put('/api/repo/workspace', { ...where, workspace: ws, ...(written ? { drafts: written } : {}) }) : await api.post('/api/repo/workspace/patch', { ...where, patch, ...(written ? { drafts: written } : {}) });
      if (written) draftsSaved(drafts, r.drafts);
    } catch (e) {
      if (written) draftsNotSaved(drafts);
      throw e;
    }
  };
  const p = (pendingSave ? pendingSave.then(send) : send()).then(() => { unsaved = false; }, (e) => { savedParts = {}; lastSaved = ''; unsaved = true; throw e; });
  const tracked = p.then(() => {}, () => {}).then(() => { if (pendingSave === tracked) pendingSave = null; });
  pendingSave = tracked;
  savingRepo = s.repo.path;
  return p;
}
let pendingSave = null;

// A phone shows one document (update38 §10). Which one is remembered in its
// browser, per repository; the first time it is the workspace's active tab.
const phoneDocKey = (repo) => `webaitex.phoneDoc:${repo}`;
function savePhoneDoc(s) {
  if (!s.repo || s.repo.directoryOnly) return;
  const tab = (s.tabs || []).find((x) => x.id === s.activeTabId && x.type !== 'compare');
  try {
    if (tab) { const { transient, ...rest } = tab; localStorage.setItem(phoneDocKey(s.repo.path), JSON.stringify(rest)); } else localStorage.setItem(phoneDocKey(s.repo.path), 'null');
  } catch { /* storage blocked: the workspace's document next time */ }
}
function phoneTabs(repo, tabs) {
  let saved;
  try { const v = localStorage.getItem(phoneDocKey(repo)); saved = v ? JSON.parse(v) : undefined; } catch { /* none */ }
  if (saved === null) return { tabs: [], activeTabId: null, docSplit: null };
  const tab = saved && saved.id && saved.type ? saved : tabs.tabs.find((x) => x.id === tabs.activeTabId);
  return { tabs: tab ? [tab] : [], activeTabId: tab ? tab.id : null, docSplit: null };
}
/** On a phone, the tab just opened replaces the one shown. */
function keepOneTab(id) {
  const s = getState();
  if (!s.mobile || s.tabs.length < 2) return;
  for (const x of s.tabs) if (x.id !== id) { flushPosition(x.id); clearReturn(x.id); if (x.type === 'paper') forgetBuildPanel(x.root); }
  const before = getState().tabs;
  setState((st) => ({ tabs: st.tabs.filter((x) => x.id === id), activeTabId: id, docSplit: null }));
  if (s.repo) releaseClosedTabs(s.repo.path, before, getState().tabs);
}
// Phone mode switched on or off in an open page: one document, and the tabs back.
let deskTabs = null;
let wasPhone = null;
subscribe((s = getState()) => {
  const phone = !!s.mobile;
  if (wasPhone === phone) return;
  const first = wasPhone === null;
  wasPhone = phone;
  if (first || !s.repo || s.repo.directoryOnly) { deskTabs = null; return; }
  if (phone) {
    deskTabs = { repo: s.repo.path, tabs: s.tabs, activeTabId: s.activeTabId, docSplit: s.docSplit };
    if (s.activeTabId) keepOneTab(s.activeTabId);
    setState({ mobileDrawer: false });
  } else {
    const shown = s.tabs.find((x) => x.id === s.activeTabId);
    const was = deskTabs && deskTabs.repo === s.repo.path ? deskTabs : null;
    if (was) setState({ tabs: shown && !was.tabs.some((x) => x.id === shown.id) ? [...was.tabs, shown] : was.tabs.map((x) => (shown && x.id === shown.id ? shown : x)), activeTabId: shown ? shown.id : was.activeTabId, docSplit: shown && shown.id !== was.activeTabId ? null : was.docSplit });
    deskTabs = null;
    scheduleWorkspaceSave();
  }
});

/** Save the workspace now and wait for the server (before sending a draft it resolves). */
export async function saveWorkspaceAwait() {
  if (!workspaceReady) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  if (pendingSave) await pendingSave.catch(() => {});
  await saveWorkspaceNow();
}

export function scheduleWorkspaceSave() {
  if (!workspaceReady) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; saveWorkspaceNow().catch(() => {}); }, 500);
}

whenDraftsDiffer(() => { if (workspaceReady) { clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveTimer = null; saveWorkspaceNow().catch(() => {}); }, 0); } });
/** Connected again, or back in front: the drafts as they are now, and what couldn't be saved is saved. */
async function backAgain() {
  await refreshDrafts();
  if (unsaved && workspaceReady) scheduleWorkspaceSave();
}

// Closing or reloading the page within the debounce must not lose the last change.
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && workspaceReady) backAgain(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted && workspaceReady) backAgain(); });
  window.addEventListener('pagehide', () => {
    if ((!saveTimer && !pendingSave && !unsaved) || !workspaceReady) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    saveWorkspaceNow({ keepalive: true });
  });
}

/** Sign out of this browser (Settings → Security, the repository overview). */
export const localMode = () => getState().auth?.mode === 'local';

export async function signOut() {
  try { const m = await import('./repository-browser/core.js'); m.clearDirectoryCache(); } catch { /* none */ }
  await api.post('/api/logout');
  location.reload();
}

// ---------------------------------------------------------------------------
// Reset WebAiTeX state for a repository (the repository overview and the
// recent repositories' menu): its whole .webaitex-local/ is deleted.

/** Delete a repository's WebAiTeX state after confirmation. */
export async function resetRepoState(repoPath) {
  const name = repoPath.split('/').pop();
  let summary = {};
  try { summary = await api.get('/api/repo/state', { repo: repoPath }); } catch (e) { errorToast(e); return false; }
  const ok = await confirmDialog(t('Reset WebAiTeX state for “{n}”?', { n: name }), resetStateText(repoPath, summary), { okLabel: t('Reset') });
  if (!ok) return false;
  const open = getState().repo && getState().repo.path === repoPath;
  if (open) { clearTimeout(saveTimer); saveTimer = null; workspaceReady = false; }
  try {
    await api.post('/api/repo/state/reset', { repo: repoPath });
  } catch (e) { errorToast(e); if (open) workspaceReady = true; return false; }
  if (open) await applyStateReset(repoPath);
  toast(t('WebAiTeX state of “{n}” reset', { n: name }));
  return true;
}

/** The open repository's state was deleted (here or in another browser): open it again from fresh state. */
export async function applyStateReset(repoPath) {
  clearTimeout(saveTimer);
  saveTimer = null;
  workspaceReady = false;
  lastSaved = '';
  savedParts = {};
  forgetPhoneZooms(repoPath);
  setState({
    tabs: [], activeTabId: null, docSplit: null, reviews: {}, markdownRound: null, markdownCounts: null, pdfMargins: null, deletedFiles: {}, paperStatus: {}, buildPanels: {},
    elementSelection: null, elementDrag: null, activeNoteId: null, popupNoteId: null,
  });
  await openRepo(repoPath);
}

// ---------------------------------------------------------------------------
// Tabs.

export function activeTab() {
  const s = getState();
  return (s.tabs || []).find((x) => x.id === s.activeTabId) || null;
}

export function tabKey(tab) {
  if (!tab) return null;
  if (tab.type === 'paper') return `paper:${tab.root}`;
  if (tab.type === 'pdf') return `pdf:${tab.path}`;
  if (tab.type === 'markdown') return `md:${tab.path}`;
  if (tab.type === 'html') return `html:${tab.path}`;
  if (tab.type === 'djvu') return `djvu:${tab.path}`;
  return `file:${tab.path}`;
}

/**
 * Reader tools (Pointer, Text Note, Rectangle Note) with a pin: selecting a
 * tool other than the pinned one activates it for one completed action; then
 * (or on returning to the tab) the pinned tool resumes.
 */
export function selectTool(id, tool) { updateTab(id, { tool }); }

/** Pin a tool (the selected one by default), or unpin it when it is already pinned. */
export function togglePinTool(id, which = null) {
  const tab = getState().tabs.find((x) => x.id === id);
  if (!tab) return;
  const tool = which || tab.tool || 'normal';
  updateTab(id, tab.pinnedTool === tool ? { pinnedTool: null } : { pinnedTool: tool, tool });
}

/** Select a tool and pin it (right-click on a tool button); a pinned tool stays pinned. */
export function pinTool(id, tool) { updateTab(id, { pinnedTool: tool, tool }); }

/** One action with a temporary tool completed: the pinned tool resumes. */
export function toolActionDone(id) {
  const tab = getState().tabs.find((x) => x.id === id);
  if (tab && tab.pinnedTool && (tab.tool || 'normal') !== tab.pinnedTool) updateTab(id, { tool: tab.pinnedTool });
}

// ---- The chat's own tool (update36): Pointer, Text Note or Rectangle Note
// on the agent's replies, with its pin, per conversation tab
// (conversations.tools[agent][sessionId | 'new'], saved with the workspace).
// Independent of the document tabs' tools; the gesture bindings stay one set.
const CHAT_TOOLS = ['normal', 'text', 'rect'];
const chatToolSlot = (sessionId) => startedId(sessionId) || 'new';
/** The chat tool of a conversation tab: { tool, pinnedTool } (Pointer, pinned, by default). */
export function chatTool(s, agent, sessionId) {
  const x = ((((s.conversations || {}).tools || {})[agent]) || {})[chatToolSlot(sessionId)] || {};
  return { tool: CHAT_TOOLS.includes(x.tool) ? x.tool : 'normal', pinnedTool: x.pinnedTool === null ? null : CHAT_TOOLS.includes(x.pinnedTool) ? x.pinnedTool : 'normal' };
}
function setChatTool(agent, sessionId, patch) {
  setState((s) => {
    const c = s.conversations || {};
    const tools = c.tools || {};
    const mine = tools[agent] || {};
    const next = { ...chatTool(s, agent, sessionId), ...patch };
    // At most the open conversation tabs' worth of entries.
    const kept = Object.fromEntries(Object.entries({ ...mine, [chatToolSlot(sessionId)]: next }).slice(-(MAX_CONV_TABS + 1)));
    return { conversations: { ...c, tools: { ...tools, [agent]: kept } } };
  });
}
export function selectChatTool(agent, sessionId, tool) { setChatTool(agent, sessionId, { tool }); }
/** Select a chat tool and pin it (right-click in the menu); a pinned tool stays pinned. */
export function pinChatTool(agent, sessionId, tool) { setChatTool(agent, sessionId, { tool, pinnedTool: tool }); }
/** The pin in the menu: pin that tool, or unpin it when it is pinned. */
export function togglePinChatTool(agent, sessionId, tool) {
  const cur = chatTool(getState(), agent, sessionId);
  setChatTool(agent, sessionId, cur.pinnedTool === tool ? { pinnedTool: null } : { tool, pinnedTool: tool });
}
/** One reply Note made with a temporary chat tool: the pinned tool resumes. */
export function chatToolActionDone(agent, sessionId) {
  const cur = chatTool(getState(), agent, sessionId);
  if (cur.pinnedTool && cur.tool !== cur.pinnedTool) setChatTool(agent, sessionId, { tool: cur.pinnedTool });
}

export function updateTab(id, patch) {
  setState((s) => ({ tabs: s.tabs.map((x) => (x.id === id ? { ...x, ...(typeof patch === 'function' ? patch(x) : patch) } : x)) }));
  rememberPosition(id);
  scheduleWorkspaceSave();
}

// ---------------------------------------------------------------------------
// Reading positions by file. Each PDF (a compiled TeX paper by its root),
// Markdown and HTML document keeps its last reading position in the
// workspace (readingPositions, saved with it about 500 ms after a change), so
// closing its tab and opening the file again restores it. The record outlives
// the tab and its released rendering cache; a workspace reset forgets it.

// A Markdown or HTML document also keeps its page zoom and its text size (update39), when they are not the usual ones.
// The page zoom is the computers' and tablets': a phone has its own (phonezoom.js) and leaves it as it is.
const POSITION_FIELDS = { pdf: ['page', 'pageFrac'], paper: ['page', 'pageFrac'], markdown: ['readPos', 'pageZoom', 'mdZoom'], html: ['readPos', 'pageZoom', 'mdZoom'] };
const SIZE_FIELDS = ['pageZoom', 'mdZoom'];
const MAX_POSITIONS = 300;

/** The readingPositions key of a tab's document, or null for other tabs. */
export function readingKey(tab) {
  if (!tab || !POSITION_FIELDS[tab.type]) return null;
  return `${tab.type}:${tab.type === 'paper' ? tab.root : tab.path}`;
}

function rememberPosition(id) {
  const s = getState();
  const tab = (s.tabs || []).find((x) => x.id === id);
  const key = readingKey(tab);
  if (!key || tab.readOnly) return;
  const rec = {};
  const usual = { pageZoom: 1, mdZoom: readerDefaults(s).mdZoom };
  const all = s.readingPositions || {};
  const old = all[key];
  for (const f of POSITION_FIELDS[tab.type]) { const v = f === 'pageZoom' && s.mobile ? old && old[f] : tab[f]; if (v != null && v !== usual[f]) rec[f] = v; }
  if (!old && !Object.keys(rec).length) return;
  if (old && POSITION_FIELDS[tab.type].every((f) => JSON.stringify(old[f]) === JSON.stringify(rec[f]))) return;
  keepReadAt(key, rec);
}
function keepReadAt(key, rec) {
  let next = { ...(getState().readingPositions || {}), [key]: { ...rec, at: Date.now() } };
  const keys = Object.keys(next);
  if (keys.length > MAX_POSITIONS) {
    keys.sort((a, b) => (next[a].at || 0) - (next[b].at || 0));
    next = Object.fromEntries(keys.slice(keys.length - MAX_POSITIONS).map((k) => [k, next[k]]));
  }
  setState({ readingPositions: next });
}

/** Where a file's source was read (update39): the line in the middle of its editor, { line, frac, at }, or null. */
export const sourcePosition = (path) => (getState().readingPositions || {})[`source:${path}`] || null;
export function rememberSource(repo, path, { line, frac }) {
  if (!isOpen(repo)) return;
  const old = sourcePosition(path);
  if (old && old.line === line && Math.abs(old.frac - frac) < 0.01) return;
  keepReadAt(`source:${path}`, { line, frac });
  scheduleWorkspaceSave();
}

/**
 * The saved position for a new tab of this document (the reader restores it and may offer Back to top).
 * place: false for a document opened at a line or an anchor: its sizes only.
 */
function savedPosition(type, file, place = true) {
  const rec = (getState().readingPositions || {})[`${type}:${file}`];
  if (!rec) return {};
  const out = {};
  for (const f of POSITION_FIELDS[type]) if (rec[f] != null && (place || SIZE_FIELDS.includes(f))) out[f] = rec[f];
  return out;
}

/** Ask the readers of a tab to report a pending (debounced) reading position now. */
export function flushPosition(id) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('webaitex:flush-position', { detail: id }));
}

/**
 * Show a tab's source, preview or split view (the view shortcuts), like the
 * toolbar's view buttons: TeX papers map to TeX / PDF / Split, Markdown and
 * HTML to Source / Preview / Split. Unlike clicking Split again, repeating
 * the split shortcut keeps the pane order.
 */
export function switchView(tabId, which) {
  const tab = (getState().tabs || []).find((x) => x.id === tabId);
  if (!tab) return false;
  const map = tab.type === 'paper' ? { source: 'tex', preview: 'pdf', split: 'split' }
    : tab.type === 'markdown' || tab.type === 'html' ? { source: 'source', preview: 'preview', split: 'split' } : null;
  if (!map) return false;
  if (isPage(tab)) { // (an interactive page has no Split: update46)
    if (which !== 'split' && htmlView(tab) !== which) updateTab(tabId, { view: which });
    return true;
  }
  if ((tab.view || (tab.type === 'paper' ? 'pdf' : 'split')) !== map[which]) updateTab(tabId, { view: map[which] });
  return true;
}

/** Select the previous (-1) or next (+1) document tab, wrapping around (wheel, swipe and shortcuts). */
export function stepDocumentTab(dir) {
  const st = getState();
  const list = st.tabs || [];
  const next = list[cyclicIndex(list.findIndex((x) => x.id === st.activeTabId), list.length, dir)];
  if (next && next.id !== st.activeTabId) activateTab(next.id);
}

export function activateTab(id) {
  const s = getState();
  let tab = s.tabs.find((x) => x.id === id);
  if (!tab) return;
  // Returning to a document tab resumes its pinned tool.
  if (id !== s.activeTabId && tab.pinnedTool && tab.tool && tab.tool !== tab.pinnedTool) {
    updateTab(id, { tool: tab.pinnedTool });
    tab = getState().tabs.find((x) => x.id === id);
  }
  // A background tab with pending review items opens the comparison.
  if (tab.type === 'paper') {
    const round = s.reviews[tab.root];
    if (round && round.status === 'ready' && round.reviewMode === 'review' && round.items.some((i) => i.status === 'pending') && round.unseen) {
      updateTab(id, { changesOpen: true });
      updateIn('reviews', tab.root, { unseen: false });
    }
  }
  // Side by side: a tab already shown takes the focus; another tab replaces
  // the focused pane.
  const split = validSplit(s);
  if (split) {
    if (split.left === id) setState({ docSplit: { ...split, focus: 'left' } });
    else if (split.right === id) setState({ docSplit: { ...split, focus: 'right' } });
    else setState({ docSplit: { ...split, [split.focus]: id } });
  }
  setState(s.mobile && !s.drawerHeld ? { activeTabId: id, mobileDrawer: false } : { activeTabId: id }); // (held: mobile/linktrip.js)
  keepOneTab(id);
  scheduleWorkspaceSave();
}

/** The side-by-side layout if both of its tabs still exist. */
export function validSplit(s = getState()) {
  const d = s.docSplit;
  if (!d || !d.left || !d.right || d.left === d.right) return null;
  const ids = new Set((s.tabs || []).map((x) => x.id));
  if (!ids.has(d.left) || !ids.has(d.right)) return null;
  return { ratio: 0.5, focus: 'left', ...d };
}

/** Show `id` in the left or right half, next to the tab currently shown. */
export function splitTab(id, side) {
  const s = getState();
  const cur = validSplit(s);
  const other = side === 'left' ? 'right' : 'left';
  let next;
  if (cur) {
    next = { ...cur, [side]: id, focus: side };
    if (cur[other] === id) next[other] = cur[side]; // dropping a shown tab on the other half swaps
  } else {
    const shown = s.activeTabId;
    if (!shown || shown === id) {
      const alt = (s.tabs || []).find((x) => x.id !== id);
      if (!alt) return;
      next = { [side]: id, [other]: alt.id, ratio: 0.5, focus: side };
    } else next = { [side]: id, [other]: shown, ratio: 0.5, focus: side };
  }
  setState({ docSplit: next, activeTabId: id });
  scheduleWorkspaceSave();
}

export function focusSplitPane(side) {
  const cur = validSplit();
  if (!cur || cur.focus === side) return;
  setState({ docSplit: { ...cur, focus: side }, activeTabId: cur[side] });
  scheduleWorkspaceSave();
}

export function setSplitRatio(ratio) {
  const cur = validSplit();
  if (cur) { setState({ docSplit: { ...cur, ratio } }); scheduleWorkspaceSave(); }
}

// ---- Deleted files in open tabs. A file an fs event names (or a folder
// above it) is checked again about a second later: editors and agents often
// save by deleting and recreating or renaming over it, so a file missing for a
// moment is no deletion. deletedFiles: { path: true } while it is gone.

/** The repository files a tab shows: a paper's main file and its TeX file, else its file. */
export function tabFiles(tab) {
  if (!tab || tab.guest || tab.type === 'compare') return [];
  if (tab.type === 'paper') return [tab.root, tab.texFile].filter(Boolean);
  return tab.path ? [tab.path] : [];
}
const tabFilesOf = (tabs) => new Set((tabs || []).flatMap(tabFiles));
/** Whether one of a tab's files is deleted (its title is struck through, a bar says so). */
export const tabDeleted = (s, tab) => tabFiles(tab).some((p) => s.deletedFiles && s.deletedFiles[p]);

const deletedCheck = { timer: null, paths: new Set() };
/** Files or folders changed (repository-relative): the open tabs' files among them are checked after delayMs. */
export function checkDeleted(changed, delayMs = 1000) {
  const s = getState();
  if (!s.repo || !changed || !changed.length) return;
  const open = [...tabFilesOf(s.tabs)].filter((p) => changed.some((c) => c === p || p.startsWith(`${c}/`)));
  if (!open.length) return;
  for (const p of open) deletedCheck.paths.add(p);
  clearTimeout(deletedCheck.timer);
  deletedCheck.timer = setTimeout(runDeletedCheck, delayMs);
}
async function runDeletedCheck() {
  const repo = getState().repo;
  const paths = [...deletedCheck.paths];
  deletedCheck.paths.clear();
  if (!repo || !paths.length) return;
  let r;
  try { r = await api.post('/api/repo/exists', { repo: repo.path, directoryOnly: repo.directoryOnly, paths }); } catch { return; }
  if (!isOpen(repo)) return;
  setDeleted(Object.fromEntries(paths.filter((p) => p in r.exists).map((p) => [p, !r.exists[p]])));
}
/** Mark files deleted (true) or there again (false). */
export function setDeleted(map) {
  setState((st) => {
    const d = { ...(st.deletedFiles || {}) };
    let changed = false;
    for (const [p, gone] of Object.entries(map)) {
      if (gone && !d[p]) { d[p] = true; changed = true; }
      if (!gone && d[p]) { delete d[p]; changed = true; }
    }
    return changed ? { deletedFiles: d } : {};
  });
}

/**
 * Files or folders moved inside the open repository ([{ from, to }],
 * repository-relative): open tabs, their reading positions and the tree's
 * selection follow to the new paths. A paper reopens at its new root.
 */
export function retargetTabs(map) {
  if (!map || !map.length) return;
  const move = (p) => {
    if (!p) return p;
    for (const { from, to } of map) {
      if (p === from) return to;
      if (p.startsWith(`${from}/`)) return to + p.slice(from.length);
    }
    return p;
  };
  const moveKey = (k) => { const i = k.indexOf(':'); return `${k.slice(0, i)}:${move(k.slice(i + 1))}`; }; // (of readingKey)
  const papers = [];
  correctPlace();
  setState((s) => {
    const tabs = (s.tabs || []).map((tab) => {
      if (tab.guest || tab.type === 'compare') return tab;
      if (tab.type === 'paper') {
        const root = move(tab.root); const texFile = move(tab.texFile);
        if (root === tab.root && texFile === tab.texFile) return tab;
        papers.push(texFile || root);
        return { ...tab, root, texFile, title: basename(root) };
      }
      const p = move(tab.path);
      if (p === tab.path) return tab;
      return { ...tab, path: p, ...(tab.independent ? {} : { title: basename(p) }) };
    });
    const positions = s.readingPositions ? Object.fromEntries(Object.entries(s.readingPositions).map(([k, v]) => [moveKey(k), v])) : s.readingPositions;
    const deletedFiles = s.deletedFiles ? Object.fromEntries(Object.entries(s.deletedFiles).filter(([p]) => move(p) === p)) : s.deletedFiles;
    return {
      tabs, readingPositions: positions, deletedFiles,
      selectedFile: s.selectedFile ? move(s.selectedFile) : s.selectedFile,
      selectedDir: s.selectedDir && s.selectedDir !== '.' ? move(s.selectedDir) : s.selectedDir,
    };
  });
  scheduleWorkspaceSave();
  const repo = getState().repo;
  if (repo) movePhoneZooms(repo.path, moveKey);
  for (const file of papers) {
    if (!repo) break;
    api.post('/api/paper/open', { repo: repo.path, file }).then((r) => { if (isOpen(repo)) applyPaperStatus(r.root, r.status); }).catch(() => {});
  }
}

export function closeTab(id) {
  flushPosition(id); // a pending position is saved before the tab goes
  const before = getState().tabs;
  setState((s) => {
    const idx = s.tabs.findIndex((x) => x.id === id);
    const tabs = s.tabs.filter((x) => x.id !== id);
    let activeTabId = s.activeTabId;
    let docSplit = s.docSplit;
    const split = validSplit(s);
    if (split && (split.left === id || split.right === id)) {
      // Closing one pane expands the other.
      activeTabId = split.left === id ? split.right : split.left;
      docSplit = null;
    } else if (activeTabId === id) activeTabId = tabs.length ? tabs[Math.max(0, idx - 1)].id : null;
    return { tabs, activeTabId, docSplit };
  });
  clearReturn(id);
  const closed = before.find((x) => x.id === id);
  if (closed && closed.type === 'paper') forgetBuildPanel(closed.root);
  // The last tab of a file closed: its cached document is released.
  const r = getState().repo;
  if (r) releaseClosedTabs(r.path, before, getState().tabs);
  scheduleWorkspaceSave();
}

export function moveTab(fromId, toId) {
  setState((s) => {
    const tabs = [...s.tabs];
    const a = tabs.findIndex((x) => x.id === fromId);
    const b = tabs.findIndex((x) => x.id === toId);
    if (a < 0 || b < 0) return null;
    const [m] = tabs.splice(a, 1);
    tabs.splice(b, 0, m);
    return { tabs };
  });
  scheduleWorkspaceSave();
}

const basename = (p) => p.split('/').pop();

/**
 * The open paper whose built PDF this is (its status's pdfRel), or null.
 * (0.3.4 §6; papers not open are asked of the server: paperOfPdf.)
 */
export function openPaperOfPdf(rel, tabs, paperStatus) {
  const t = (tabs || []).find((x) => x.type === 'paper' && paperStatus && paperStatus[x.root] && paperStatus[x.root].pdfRel === rel);
  return t ? t.root : null;
}

/** The paper (root) whose build output this PDF is, or null: an open paper's pdfRel, else the SyncTeX file beside it. */
export async function paperOfPdf(rel) {
  const s = getState();
  const open = openPaperOfPdf(rel, s.tabs, s.paperStatus);
  if (open) return open;
  if (!s.repo) return null;
  try { return (await api.post('/api/paper/of-pdf', { repo: s.repo.path, path: rel })).root || null; } catch { return null; }
}

/**
 * A compiled PDF opened anywhere opens as its paper (0.3.4 §6): the paper's
 * tab (reused when open), showing Preview (Split stays Split); `page` goes
 * to that page, a `line` is a line of the main TeX file (forward SyncTeX).
 */
export async function openPdfAsPaper(root, { line, page, background = false } = {}) {
  const { repo } = getState();
  const before = getState().tabs.find((x) => x.type === 'paper' && x.root === root);
  let tab = before;
  if (before) {
    // Open already: its tab as it is (the source file it shows stays), with the PDF showing.
    updateTab(before.id, { side: 'pdf', ...(before.view === 'tex' ? { view: 'pdf' } : {}) });
    if (!background) activateTab(before.id);
  } else tab = await openPath(root, { view: 'pdf', background });
  if (!tab || !isOpen(repo)) return null;
  const cur = () => getState().tabs.find((x) => x.id === tab.id) || tab;
  if (line) {
    const st = getState().paperStatus?.[root];
    if (st && st.pdf) { const { forwardSync } = await import('./components/DocumentArea.jsx'); await forwardSync(cur(), root, line); }
    else updateTab(tab.id, { view: 'split', side: 'src', texFile: root, reveal: { file: root, line, at: Date.now() } });
  } else if (page) updateTab(tab.id, { page, pageFrac: 0, scrollRequest: { page, y: 0, top: true, at: Date.now() } });
  return cur();
}

/**
 * Open a file of the open repository in its tab. line (to endLine, or at
 * column, counted from 1), page and anchor: where to go in it; view: which
 * view shows it; background: without showing the tab; link: for a link in the
 * agent panel, which goes to its place itself (web/linkplace.js): an open document
 * keeps its view, another opens in the one of Settings → Reader defaults (update40).
 */
export async function openPath(rel, { line, endLine = null, column = null, view, anchor = null, page = null, background = false, link = false } = {}) {
  const s = getState();
  const revealAt = () => ({ file: rel, line, ...(endLine ? { endLine } : {}), ...(column ? { column: column - 1 } : {}), at: Date.now() });
  if (s.mobile) background = false; // (a phone shows one document)
  if (s.repo && s.repo.directoryOnly && !isExplainPage(rel)) return null; // (all that a folder without Git opens in a tab: update46)
  const lower = rel.toLowerCase();
  // DjVu: a desktop reader like the standalone PDF one.
  if (/\.djvu?$/.test(lower)) {
    const found = s.tabs.find((x) => x.type === 'djvu' && x.path === rel);
    if (found) { if (!background) activateTab(found.id); return found; }
    const tab = { id: newId('tab'), type: 'djvu', path: rel, title: basename(rel), page: 1, zoom: 'fit-width', tool: 'normal', pinnedTool: 'normal', ...newViewPrefs('pdf') };
    setState({ tabs: [...getState().tabs, tab] });
    if (!background) activateTab(tab.id);
    return tab;
  }
  // Static HTML: Source / Preview / Split. A link may name an anchor and open in the background.
  if (/\.html?$/.test(lower)) {
    const found = s.tabs.find((x) => x.type === 'html' && x.path === rel && !x.independent);
    if (found) {
      const patch = {};
      if (line) patch.reveal = revealAt();
      if (anchor && isPage(found)) goToAnchor(found.id, anchor); else if (anchor) patch.previewReveal = { anchor, at: Date.now() };
      if (Object.keys(patch).length) updateTab(found.id, patch);
      if (!background) activateTab(found.id);
      return found;
    }
    // An interactive page opens running (update46); a link to one of its lines shows that line.
    const first = isExplainPage(rel) ? (line && !link ? 'source' : 'preview') : newTabView('markdown', { view, line });
    const tab = { id: newId('tab'), type: 'html', path: rel, title: basename(rel), view: first, tool: 'normal', pinnedTool: 'normal', sourceTool: 'edit', openAnchor: anchor || null, reveal: line ? revealAt() : null, ...newViewPrefs('markdown'), ...savedPosition('html', rel, !anchor && !line) };
    setState({ tabs: [...getState().tabs, tab] });
    if (!background) activateTab(tab.id);
    return tab;
  }
  if (lower.endsWith('.pdf')) {
    const paper = await paperOfPdf(rel);
    if (!isOpen(s.repo)) return null;
    if (paper) return openPdfAsPaper(paper, { line, page, background });
    // A plain PDF; `page` (a link's #page=N) goes to that page (also its starting place, should its view mount now).
    const go = page ? { page, pageFrac: 0, scrollRequest: { page, y: 0, top: true, at: Date.now() } } : {};
    const existing = getState().tabs.find((x) => x.type === 'pdf' && x.path === rel && !x.independent);
    if (existing) { if (!background) activateTab(existing.id); if (page) updateTab(existing.id, go); return existing; }
    const tab = { id: newId('tab'), type: 'pdf', path: rel, title: basename(rel), page: 1, tool: 'normal', pinnedTool: 'normal', ...newViewPrefs('pdf'), ...(page ? {} : savedPosition('pdf', rel)), ...go };
    setState({ tabs: [...getState().tabs, tab] });
    if (!background) activateTab(tab.id);
    return tab;
  }
  if (lower.endsWith('.tex')) {
    try {
      const r = await api.post('/api/paper/open', { repo: s.repo.path, file: rel });
      if (!isOpen(s.repo)) return null;
      applyPaperStatus(r.root, r.status);
      // (one that became ready while the paper was closed here is still unseen: its comparison opens, update39)
      if (r.review) updateIn('reviews', r.root, (cur) => ({ ...r.review, unseen: !!cur && cur.id === r.review.id && !!cur.unseen }));
      const st = getState();
      let tab = st.tabs.find((x) => x.type === 'paper' && x.root === r.root);
      if (tab) {
        const patch = link ? {} : { texFile: rel, side: 'src' };
        if (line) patch.reveal = revealAt();
        if (view) patch.view = view;
        else if (!link && (rel !== r.root || line)) patch.view = tab.view === 'pdf' ? 'tex' : tab.view;
        updateTab(tab.id, patch);
        if (!background) activateTab(tab.id);
        return tab;
      }
      const hasPdf = !!(r.status && r.status.pdf);
      tab = {
        id: newId('tab'), type: 'paper', root: r.root, title: basename(r.root), texFile: rel,
        view: newTabView('paper', { view, line, hasPdf, isRoot: link || rel === r.root }), page: 1, tool: 'normal', pinnedTool: 'normal', changesOpen: false, ...newViewPrefs('paper'),
        reveal: line ? revealAt() : null, ...savedPosition('paper', r.root),
      };
      setState({ tabs: [...getState().tabs, tab] });
      if (!background) activateTab(tab.id);
      return tab;
    } catch (e) { if (isOpen(s.repo)) errorToast(e); return null; }
  }
  if (/\.(md|markdown)$/.test(lower)) {
    const found = s.tabs.find((x) => x.type === 'markdown' && x.path === rel && !x.independent);
    if (found) {
      const patch = {};
      if (line) patch.reveal = revealAt();
      if (anchor) patch.previewReveal = { anchor, at: Date.now() };
      if (Object.keys(patch).length) updateTab(found.id, patch);
      if (!background) activateTab(found.id);
      return found;
    }
    const tab = { id: newId('tab'), type: 'markdown', path: rel, title: basename(rel), view: newTabView('markdown', { view, line }), tool: 'normal', pinnedTool: 'normal', sourceTool: 'edit', reveal: line ? revealAt() : null, ...newViewPrefs('markdown'), ...savedPosition('markdown', rel, !line && !anchor), previewReveal: anchor ? { anchor, at: Date.now() } : null };
    setState({ tabs: [...s.tabs, tab] });
    if (!background) activateTab(tab.id);
    return tab;
  }
  const existing = s.tabs.find((x) => x.type === 'file' && x.path === rel);
  if (existing) { if (line) updateTab(existing.id, { reveal: revealAt() }); if (!background) activateTab(existing.id); return existing; }
  const tab = { id: newId('tab'), type: 'file', path: rel, title: basename(rel), reveal: line ? revealAt() : null, ...newViewPrefs('file') };
  setState({ tabs: [...s.tabs, tab] });
  if (!background) activateTab(tab.id);
  return tab;
}

/**
 * A link's new-tab gesture in a PDF, Markdown or HTML reader (middle-click or
 * Cmd/Ctrl+click: background; with Shift: foreground): an independent tab of
 * the destination (also when the file is already open, and for destinations
 * in the same file), rendered — Markdown and HTML as their preview, a PDF in
 * the PDF reader. Its name says where it opened (xxx.pdf:page30, xxx.md#heading,
 * xxx.html#section; the file name alone without one) and stays as it is while
 * reading. A background open keeps the current tab and focus.
 */
export const independentTitle = (rel, { anchor = null, page = null } = {}) => `${basename(rel)}${page ? `:page${page}` : anchor ? `#${anchor}` : ''}`;
export function openIndependentPreview(rel, { anchor = null, page = null, frac = 0, background = true } = {}) {
  if (getState().mobile) background = false;
  const lower = rel.toLowerCase();
  const base = { id: newId('tab'), path: rel, tool: 'normal', pinnedTool: 'normal', independent: true };
  let tab;
  if (/\.(md|markdown)$/.test(lower)) tab = { ...base, title: independentTitle(rel, { anchor }), type: 'markdown', view: 'preview', sourceTool: 'edit', ...newViewPrefs('markdown'), ...savedPosition('markdown', rel, false), previewReveal: anchor ? { anchor, at: Date.now() } : null };
  else if (/\.html?$/.test(lower)) tab = { ...base, title: independentTitle(rel, { anchor }), type: 'html', view: 'preview', sourceTool: 'edit', openAnchor: anchor || null, ...newViewPrefs('markdown'), ...savedPosition('html', rel, false) };
  else if (lower.endsWith('.pdf')) tab = { ...base, title: independentTitle(rel, { page }), type: 'pdf', page: page || 1, pageFrac: frac || 0, ...newViewPrefs('pdf') };
  else return openPath(rel, { background });
  const s = getState();
  // The new tab goes right after the current one.
  const i = s.tabs.findIndex((x) => x.id === s.activeTabId);
  const tabs = [...s.tabs];
  tabs.splice(i < 0 ? tabs.length : i + 1, 0, tab);
  setState({ tabs });
  if (!background) activateTab(tab.id);
  scheduleWorkspaceSave();
  return tab;
}

// ---------------------------------------------------------------------------
// Papers and builds.

export function applyPaperStatus(root, status) {
  if (!status) return;
  // An older status than the one shown (a slow answer after a live event).
  const cur = (getState().paperStatus || {})[root];
  if (cur && cur.stamp > status.stamp) return;
  if (status.state === 'building' && !(cur && cur.state === 'building')) updateIn('buildOutput', root, () => '');
  updateIn('paperStatus', root, () => status);
  // Notes whose code was edited since the PDF they were made on: once the
  // paper is rebuilt, their box goes and they send Code only (0.4.0 §7).
  if (status.version == null) return;
  const doc = `paper:${root}`;
  const els = (storeOf(getState()).elements) || {};
  const ids = Object.keys(els).filter((id) => { const n = els[id]; return n.type === 'note' && n.doc === doc && n.codeEdited && !n.pdfRebuilt && n.editedVersion !== status.version; });
  if (!ids.length) return;
  writeStore((st) => {
    const elements = { ...st.elements };
    for (const id of ids) if (elements[id]) elements[id] = { ...elements[id], pdfRebuilt: true, quoteAs: null, capture: null };
    return { ...st, elements };
  });
}

export async function refreshPaper(root) {
  const { repo } = getState();
  try {
    const r = await api.get('/api/paper/status', { repo: repo.path, root });
    if (!isOpen(repo)) return;
    applyPaperStatus(root, r.status);
    updateIn('diagnostics', root, () => r.diagnostics || []);
    updateIn('reviews', root, () => r.review);
  } catch { /* paper may be gone */ }
}

/** Switch this document's automatic builds or review mode, on every device that has it open; the settings stay (update38). */
export async function setDocMode(root, patch) {
  const s = getState();
  const before = s.paperStatus[root];
  if (before) updateIn('paperStatus', root, patch); // the switch moves at once
  try {
    const r = await api.post('/api/paper/mode', { repo: s.repo.path, root, ...patch });
    if (isOpen(s.repo)) applyPaperStatus(root, r.status);
  } catch (e) {
    if (before && isOpen(s.repo)) updateIn('paperStatus', root, () => before);
    errorToast(e);
  }
}

// The server keeps those modes while any page has the document open: this page names its open ones.
let docsKey = '';
subscribe((s = getState()) => {
  const roots = s.repo && !s.repo.directoryOnly ? [...new Set((s.tabs || []).filter((x) => x.type === 'paper' && !x.guest).map((x) => x.root))].sort() : [];
  const key = `${s.repo ? s.repo.path : ''}\n${roots.join('\n')}`;
  if (key === docsKey) return;
  docsKey = key;
  live.setDocs(s.repo ? s.repo.path : null, PAGE_ID, roots);
});

export async function buildPaper(root, { force = false } = {}) {
  const s = getState();
  try {
    const r = await api.post('/api/paper/build', { repo: s.repo.path, root, force });
    if (isOpen(s.repo)) applyPaperStatus(root, r.status);
  } catch (e) { errorToast(e); }
}

/** A damaged PDF: delete it and its SyncTeX, then build again. */
export async function deletePaperPdf(root) {
  const s = getState();
  try {
    const r = await api.post('/api/paper/delete-pdf', { repo: s.repo.path, root });
    if (isOpen(s.repo)) applyPaperStatus(root, r.status);
  } catch (e) { errorToast(e); }
}

// ---------------------------------------------------------------------------
// Live events.

export function handleLive(msg) {
  // A message about a repository names it: one that is no longer open here has nothing to change (update39).
  if (msg.repo && !isOpen(msg.repo)) return;
  if (msg.type === 'repo-state-reset') { if (workspaceReady) applyStateReset(msg.repo); return; }
  const s = getState();
  switch (msg.type) {
    case 'paper':
      applyPaperStatus(msg.root, msg.status);
      break;
    case 'built':
      applyPaperStatus(msg.root, msg.status);
      if (s.repo) texPaperBuilt(s.repo.path, msg.root); // numbers and links follow the new .aux
      updateIn('diagnostics', msg.root, () => msg.diagnostics || []);
      if (msg.ok) buildSucceeded(msg.root);
      break;
    case 'build-report':
      applyPaperStatus(msg.root, msg.status);
      buildFailed(msg.root, msg.status);
      break;
    case 'build-output':
      updateIn('buildOutput', msg.root, (cur) => `${cur || ''}${msg.chunk}`.slice(-200000));
      break;
    case 'trash-changed':
      // An agent's deletions went to the trash (or a rejected one left it): Recently Deleted and the deleted bars ask again.
      setState((st) => ({ trashVersion: (st.trashVersion || 0) + 1 }));
      break;
    case 'undo':
      if (s.repo) historyMessage(s.repo.path, msg);
      break;
    case 'undo-lost':
      if (s.repo) historyLost(s.repo.path, msg);
      break;
    case 'fs':
      if (s.repo) { filesChanged(s.repo.path, msg.paths); historyFilesChanged(s.repo.path, msg.paths); checkDeleted(msg.paths); texFilesChanged(s.repo.path, msg.paths); }
      // A computed repository size (overview) is out of date after a change.
      setState((st) => ({ treeVersion: (st.treeVersion || 0) + 1, fsChange: { paths: msg.paths, at: Date.now() }, ...(st.repo && st.repoSizes && st.repoSizes[st.repo.path] != null ? { repoSizes: { ...st.repoSizes, [st.repo.path]: undefined } } : {}) }));
      break;
    case 'git':
      setState((st) => ({ gitVersion: (st.gitVersion || 0) + 1 }));
      break;
    case 'review':
      onReviewEvent(msg);
      break;
    case 'agent':
      if (msg.event) onAgentEvent(msg.event);
      break;
    case 'markdown-round':
      setState({ markdownRound: { id: msg.id, changed: msg.changed, at: Date.now() }, markdownCounts: { id: msg.id, counts: msg.counts || {} } });
      break;
    case 'markdown-seen':
      clearMarkdownCount(msg.path);
      break;
    case 'pdf-margins':
      applyPdfMargins(msg.path, msg.margins);
      break;
    case 'drafts':
      remoteDrafts(msg);
      break;
    case 'task-end':
      onTaskEnd(msg);
      if (s.repo?.directoryOnly) setState({ treeVersion: (s.treeVersion || 0) + 1 });
      break;
    case 'task-start':
      // Also a task the agent started by itself (a goal it continues).
      if (msg.sessionId && !placeOf(msg.agent, msg.task)) markRunning(msg, { started: true });
      break;
    case 'task-state':
      onTaskState(msg.task, msg);
      break;
    case 'queue':
      if (msg.conv) applyQueue(msg.conv, msg);
      break;
    case 'queue-sent':
      applyQueueSent(msg);
      break;
    case 'usage-limit':
      // A limit without a reset time: shown, nothing held.
      updateIn('chats', chatKey(msg.agent, msg.sessionId), (cur) => {
        const msgs = [...((cur && cur.messages) || [])];
        msgs.push({ id: newId('a'), role: 'assistant', doneAt: Date.now(), items: [{ id: newId('e'), kind: 'error', text: t('Usage limit reached. No reset time was reported, so nothing is held.') }] });
        return { ...(cur || {}), messages: msgs };
      });
      break;
    case 'cli-update': // (its section of the settings reads it again)
      setState((s) => ({ cliUpdates: { ...s.cliUpdates, [msg.agent]: Date.now() } }));
      break;
    case 'models':
      setState({ caps: msg.capabilities });
      break;
    case 'repo-type':
      setState((s) => ({ repoTypeRev: (s.repoTypeRev || 0) + 1 }));
      break;
    case 'projects': // (tags, a type or a last opening, from any device)
      projectsChanged(msg.changed);
      break;
    case 'repo-settings':
      updateIn('repo', 'settings', () => msg.settings);
      break;
    case 'settings':
      // The interface language stays this browser's own; the server root goes to the desktop app's cache.
      setState({ settings: withLanguage(msg.settings), ...(msg.root ? { serverRoot: msg.root } : {}) });
      break;
    case 'subscribed':
      settleNames(msg);
      syncTasks(msg.running || [], msg.ended || []);
      // The requests that wait now: this page may have missed one, or its answer.
      setState((st) => ({ chats: withApprovals(st.chats, msg.running || []) }));
      setState({ tasks: {} });
      for (const task of msg.tasks || []) onTaskState(task, {});
      for (const conv of msg.queues || []) applyQueue(conv);
      backAgain(); // (first: what is written next goes into the drafts as they are now)
      if (wasDropped) { wasDropped = false; refreshHistories(); }
      loadMarkdownCounts();
      loadPdfMargins();
      checkDeleted([...tabFilesOf(getState().tabs)], 0);
      break;
    case 'revoked':
      clearDirectoryCache();
      forgetProjects();
      setState({ auth: { authenticated: false }, revoked: true });
      break;
    case 'connected':
      // Changes may have been missed while disconnected: cached documents are checked again when shown.
      if (s.connected === false) {
        everythingChanged();
        const open = [...new Set((s.tabs || []).flatMap((tab) => [tab.path, tabSourceFile(tab)]).filter(Boolean))];
        if (s.repo) historyFilesChanged(s.repo.path, open);
        setState((st) => ({ treeVersion: (st.treeVersion || 0) + 1, fsChange: { paths: open, at: Date.now() } }));
        checkDeleted(open);
      }
      setState({ connected: true });
      // The server may have been updated meanwhile (serverupdate.js).
      import('./serverupdate.js').then((m) => m.checkServerVersion()).catch(() => {});
      if (s.repo) for (const tab of s.tabs || []) if (tab.type === 'paper') refreshPaper(tab.root);
      break;
    case 'disconnected':
      wasDropped = true;
      setState({ connected: false });
      break;
    default: break;
  }
}

function onReviewEvent(msg) {
  const s = getState();
  if (msg.chatOnly) return; // chat-only turn: keep the reading view
  const round = msg.round;
  updateIn('reviews', msg.paper, () => (round ? { ...round, unseen: !!msg.ready } : null));
  if (!round || !msg.ready) {
    // All items reviewed and compiled: return to the final PDF.
    if (round && round.status === 'reviewed') maybeCloseChanges(msg.paper);
    return;
  }
  const tab = s.tabs.find((x) => x.type === 'paper' && x.root === msg.paper);
  if (round.reviewMode === 'review') {
    if (tab && tab.id === s.activeTabId) {
      updateTab(tab.id, { changesOpen: true, view: tab.view === 'tex' ? 'pdf' : tab.view, focusItem: round.items.find((i) => i.status === 'pending')?.id || null });
      updateIn('reviews', msg.paper, { unseen: false });
    }
  }
}

function maybeCloseChanges(paper) {
  const s = getState();
  const st = s.paperStatus[paper];
  const close = () => {
    const tab = getState().tabs.find((x) => x.type === 'paper' && x.root === paper);
    if (tab && tab.changesOpen) updateTab(tab.id, { changesOpen: false });
  };
  if (st && st.state === 'building') setTimeout(() => maybeCloseChanges(paper), 800);
  else close();
}

// ---------------------------------------------------------------------------
// Prompt drafts: one store per workspace (shared/draftmodel.js). Components
// read a draft through draftView(), a resolved view whose identity (and the
// identity of its `notes` list) changes only when its contents change.

const FALLBACK_ID = '00000000-0000-4000-8000-000000000000';
const EMPTY_STORE = Object.freeze({ v: 2, order: Object.freeze([FALLBACK_ID]), active: FALLBACK_ID, drafts: Object.freeze({ [FALLBACK_ID]: Object.freeze({ members: Object.freeze([]) }) }), elements: Object.freeze({}) });

/** The workspace's draft store (never without a draft). */
export function storeOf(s = getState()) {
  const st = s.draftStore;
  return st && st.v === 2 && Array.isArray(st.order) && st.order.length ? st : EMPTY_STORE;
}

/** The selected draft's id. */
export function activeDraftId(s = getState()) {
  const st = storeOf(s);
  return st.order.includes(st.active) ? st.active : st.order[0];
}

/** Change the store; `fn` returns the next store (null: no change). Elements nothing references are dropped. */
export function writeStore(fn) {
  setState((s) => {
    const cur = storeOf(s);
    const base = cur === EMPTY_STORE ? emptyStore() : cur;
    const next = fn(base, s);
    return next ? { draftStore: pruneElements(next) } : null;
  });
  scheduleWorkspaceSave();
}

const viewCache = new Map(); // draft id → { deps, noteDeps, view }
const EMPTY_VIEW = Object.freeze({ id: null, notes: Object.freeze([]), prompt: null, images: Object.freeze([]), members: Object.freeze([]), text: '' });
const sameList = (a, b) => a && b && a.length === b.length && a.every((x, i) => x === b[i]);

/** A draft resolved for display: { id, notes, prompt, images, members, text }. */
export function draftView(s, id) {
  const store = storeOf(s);
  const d = store.drafts[id];
  if (!d) return EMPTY_VIEW;
  const deps = [d.members];
  const noteDeps = [];
  for (const m of d.members) {
    const el = store.elements[m.uuid];
    deps.push(el);
    if (el && el.type === 'note') {
      noteDeps.push(m.uuid, el);
      for (const a of el.attachments || []) { const x = store.elements[a.uuid]; deps.push(x); noteDeps.push(x); }
    }
  }
  const c = viewCache.get(id);
  if (c && sameList(c.deps, deps)) return c.view;
  const r = resolveDraft(store, id);
  const notes = c && sameList(c.noteDeps, noteDeps) ? c.view.notes : r.notes;
  const view = { ...r, notes, text: r.prompt ? r.prompt.text : '' };
  viewCache.set(id, { deps, noteDeps, view });
  if (viewCache.size > 64) for (const k of viewCache.keys()) if (!store.drafts[k]) viewCache.delete(k);
  return view;
}

/** The view a new draft holding just these elements would have (the + preview tab's title). */
export function elementsView(s, ids) {
  const store = storeOf(s);
  const members = ids.map((id) => ({ uuid: id, type: (store.elements[id] || {}).type })).filter((m) => m.type);
  const key = '__preview__';
  const r = resolveDraft({ ...store, drafts: { ...store.drafts, [key]: { members } } }, key);
  return { ...r, text: r.prompt ? r.prompt.text : '' };
}

/** The selected draft's view. */
export function getDraft(s = getState()) { return draftView(s, activeDraftId(s)); }

/** Whether a draft holds an image (standalone, a Note's, or a Note's capture). */
export const draftHasImageIn = (id, s = getState()) => draftHasImage(storeOf(s), id) || draftUploads(id, s).length > 0;

/** Whether a draft is empty (no text, Note, image or recording, also none on its way, and none is being recorded). */
export const isDraftEmpty = (id, s = getState()) => draftIsEmptyIn(storeOf(s), id) && !draftUploads(id, s).length && !recordingIn(id, s);

/** Whether the model a conversation's next message goes to can listen to recordings; null: not known. */
export function agentHears(agent, conversation = shownConversation(agent), s = getState()) {
  const key = chatKey(agent, conversation);
  return canHear(agent, s.caps, conversationSettings(s.agentSettings, key, !startedId(conversation), ((s.settings || {}).agentDefaults || {})[agent] || {}), ((s.chats || {})[key] || {}).native);
}
/** Whether a draft holds a recording, also one that is running, and the model it would go to can't listen. */
export const draftUnheard = (agent, id, s = getState()) => !!agent && (draftHasAudio(storeOf(s), id) || recordingIn(id, s)) && agentHears(agent, shownConversation(agent, s), s) === false;

/** The selected draft's Notes, numbered from 1 in member order; with doc, only that document's. */
export function numberedNotes(view, doc = null) {
  const all = (view && view.notes) || [];
  return doc == null ? all : all.filter((n) => n.doc === doc);
}

/** Whether a Note belongs to the document shown in a tab. */
export const noteOnDoc = (n, tab) => (n.doc != null ? n.doc === tabKey(tab) : n.tabId === tab.id);

/** The draft holding an element (directly, or a Note's attachment): { draftId, noteId|null }. */
export function ownerOf(uuid, s = getState()) {
  const st = storeOf(s);
  for (const [id, d] of Object.entries(st.drafts)) {
    for (const m of d.members) {
      if (m.uuid === uuid) return { draftId: id, noteId: null };
      const el = st.elements[m.uuid];
      if (el && el.type === 'note' && (el.attachments || []).some((a) => a.uuid === uuid)) return { draftId: id, noteId: m.uuid };
    }
  }
  return null;
}

/** A new Note in the selected draft, after its other Notes. doc: the document's tab key (or a chat key). */
export function addNote(doc, note) {
  const id = uuid();
  const draftId = activeDraftId();
  writeStore((st) => {
    const d = st.drafts[draftId];
    const members = [...d.members];
    let at = 0;
    members.forEach((m, i) => { if (m.type === 'note') at = i + 1; });
    members.splice(at, 0, { uuid: id, type: 'note' });
    return { ...st, drafts: { ...st.drafts, [draftId]: { ...d, members } }, elements: { ...st.elements, [id]: { type: 'note', comment: '', attachments: [], doc, ...note } } };
  });
  setState({ activeNoteId: id, popupNoteId: id, focusNoteId: id });
  return id;
}

/** A Note (resolved, with its images) by id, in any draft. */
export function findNote(id, s = getState()) {
  const own = ownerOf(id, s);
  if (!own || own.noteId) return null;
  return draftView(s, own.draftId).notes.find((n) => n.id === id) || null;
}

export function updateNote(id, patch) {
  writeStore((st) => {
    const el = st.elements[id];
    if (!el || el.type !== 'note') return null;
    const p = typeof patch === 'function' ? patch({ ...el, id }) : patch;
    const { id: _i, num: _n, images: _m, ...clean } = p || {};
    return { ...st, elements: { ...st.elements, [id]: { ...el, ...clean } } };
  });
}

/** Remove elements (Notes with their attachments, images, prompt text) from wherever they are. */
export function deleteElements(ids) {
  const set = new Set(ids);
  // (A recording that runs in a Note goes with it, and comes back with it if it can't be deleted.)
  if (ids.some((id) => recordingOf({ noteId: id }))) finishRecording();
  writeStore((st) => {
    const drafts = {};
    for (const [id, d] of Object.entries(st.drafts)) drafts[id] = { ...d, members: d.members.filter((m) => !set.has(m.uuid)) };
    const elements = { ...st.elements };
    for (const [id, el] of Object.entries(elements)) {
      if (el.type === 'note' && (el.attachments || []).some((a) => set.has(a.uuid))) elements[id] = { ...el, attachments: el.attachments.filter((a) => !set.has(a.uuid)) };
    }
    return { ...st, drafts, elements };
  });
  const s = getState();
  if (set.has(s.popupNoteId)) setState({ popupNoteId: null });
  if (set.has(s.activeNoteId)) setState({ activeNoteId: null });
}

export function deleteNote(id) { deleteElements([id]); }

/**
 * Delete draft elements and wait until the server has the drafts without
 * them (update24: a Note deleted with the red × goes from its popup, its mark
 * in the document and its sidebar card together, and stays gone after a
 * reload). When that fails nothing is deleted: the drafts, the popup and the
 * active Note come back as they were, and the user is asked to try again.
 * Returns whether the elements are gone.
 */
export async function deleteElementsSaved(ids) {
  const s0 = getState();
  const before = s0.draftStore;
  const keep = { popupNoteId: s0.popupNoteId ?? null, activeNoteId: s0.activeNoteId ?? null };
  deleteElements(ids);
  const st = storeOf(getState());
  const left = ids.some((id) => st.elements[id] || Object.values(st.drafts).some((d) => d.members.some((m) => m.uuid === id)));
  try {
    if (left) throw new Error('not deleted');
    await saveWorkspaceAwait();
    return true;
  } catch {
    setState({ draftStore: before, ...keep });
    scheduleWorkspaceSave();
    toast(ids.length > 1 ? t('The items could not be deleted. Try again.') : t('This could not be deleted. Try again.'), 'error', 6000);
    return false;
  }
}

/** Set the general Prompt text of a draft (the selected one by default). */
export function setPromptText(text, draftId = activeDraftId()) {
  writeStore((st) => {
    const d = st.drafts[draftId];
    if (!d) return null;
    const m = d.members.find((x) => x.type === 'prompt');
    if (m) {
      if ((st.elements[m.uuid] || {}).text === text) return null;
      return { ...st, elements: { ...st.elements, [m.uuid]: { ...st.elements[m.uuid], text } } };
    }
    if (!text) return null;
    const id = uuid();
    return { ...st, drafts: { ...st.drafts, [draftId]: { ...d, members: [...d.members, { uuid: id, type: 'prompt' }] } }, elements: { ...st.elements, [id]: { type: 'prompt', text } } };
  });
}

/** The URL of an attachment's original (thumbnails, previews). */
export function attachmentUrl(id, s = getState()) {
  const r = s.repo;
  if (!r || !id) return '';
  return api.url('/api/drafts/attachment', { repo: r.path, directoryOnly: r.directoryOnly ? 'true' : '', id });
}

/** Image files or repository image paths carried by a drop (a mixed drop adds only the images). */
export function droppedImages(dt) {
  if (!dt) return { files: [], repoPaths: [] };
  const files = [...(dt.files || [])].filter((f) => !!imageMimeOf(f));
  let repoPaths = [];
  try { const raw = dt.getData(REPO_FILES_MIME); if (raw) repoPaths = JSON.parse(raw).filter((p) => typeof p === 'string'); } catch { /* none */ }
  return { files, repoPaths };
}
/** The drag type of files dragged from the repository file browser. */
export const REPO_FILES_MIME = 'application/x-webaitex-repo-files';

/** Empty the selected draft (its tab stays). */
export function clearDraft(draftId = activeDraftId()) {
  writeStore((st) => (st.drafts[draftId] ? { ...st, drafts: { ...st.drafts, [draftId]: { ...st.drafts[draftId], members: [] } } } : null));
  setState({ popupNoteId: null, activeNoteId: null });
}

// ---------------------------------------------------------------------------
// Agent conversations.

// A conversation on this page is its id with the agent; new-… for a new one
// from its first message until it has an id (shared/convid.js); null for the
// blank new one, which only a first message turns into a conversation.

export const chatKey = (agent, sessionId) => `${agent}:${sessionId || 'new'}`;

// The selected conversation of each agent belongs to the repository: switching
// document tabs keeps it shown, and the next message goes to it.
export const CONV_KEY = 'repo';
/** The conversation state a Send to agent goes to (sendDraft's), or null. */
export const sendChat = (s, agent) => (s.chats || {})[chatKey(agent, shownConversation(agent, s))] || null;
/** The conversation an agent's panel shows: its id, new-… or null. */
export const shownConversation = (agent, s = getState()) => ((s.conversations || {})[CONV_KEY] || {})[agent] || null;
/** Its id with the agent, or null while it has none. */
export const currentConversation = (agent) => startedId(shownConversation(agent));

/**
 * The saved selection of each agent's conversation ({ repo: { agent:
 * sessionId } }) and its open conversation tabs ({ tabs: { agent: [ids] } });
 * anything else is dropped.
 */
function savedConversations(c) {
  const sel = c && typeof c === 'object' && c[CONV_KEY] && typeof c[CONV_KEY] === 'object' ? c[CONV_KEY] : null;
  const tabs = c && typeof c === 'object' && c.tabs && typeof c.tabs === 'object' ? c.tabs : null;
  const cleanTabs = tabs ? Object.fromEntries(Object.entries(tabs).filter(([, v]) => Array.isArray(v)).map(([a, v]) => [a, [...new Set(v.filter((x) => typeof x === 'string' && x))].slice(0, MAX_CONV_TABS)])) : null;
  // The chat tools (update36): a restored conversation tab takes its pinned tool.
  const tools = c && typeof c === 'object' && c.tools && typeof c.tools === 'object' ? c.tools : null;
  const cleanTools = tools ? Object.fromEntries(Object.entries(tools).filter(([, v]) => v && typeof v === 'object').map(([a, v]) => [a, Object.fromEntries(Object.entries(v)
    .filter(([, x]) => x && typeof x === 'object').map(([k, x]) => [k, x.pinnedTool ? { tool: x.pinnedTool, pinnedTool: x.pinnedTool } : { tool: x.tool, pinnedTool: x.pinnedTool ?? null }]))])) : null;
  return { ...(sel ? { [CONV_KEY]: sel } : {}), ...(cleanTabs ? { tabs: cleanTabs } : {}), ...(cleanTools ? { tools: cleanTools } : {}) };
}

// ---- Conversation tabs (update28): each agent's opened conversations, in
// the order opened, above its chat. Selecting a conversation opens its tab.
export { MAX_CONV_TABS };
/** The open conversation tabs of an agent. */
export const convTabs = (s, agent) => (((s.conversations || {}).tabs || {})[agent]) || [];
/** A new conversation something is still to come of: it runs, starts, or messages wait in it. (Else its first message came to nothing.) */
export const underWay = (c) => !!(c && (c.running || c.starting || c.hold || (c.queue || []).length));
/** New conversations that wait for their images or start right now and have no tab of their own here (sent from another page). */
const startingHere = (s, agent) => Object.entries(s.chats || {})
  .filter(([k, c]) => k.startsWith(`${agent}:new-`) && underWay(c))
  .map(([k]) => k.slice(agent.length + 1)).filter((id) => !convTabs(s, agent).includes(id));
/** conversations with `id` selected for `agent` and its tab open (added at the end). */
function withConversation(conversations, agent, id) {
  const c = conversations || {};
  const tabs = { ...(c.tabs || {}) };
  if (id && !(tabs[agent] || []).includes(id)) tabs[agent] = [...(tabs[agent] || []), id].slice(-MAX_CONV_TABS);
  return { ...c, [CONV_KEY]: { ...(c[CONV_KEY] || {}), [agent]: id }, tabs };
}
/** Close a conversation tab; closing the shown one shows its neighbour (right, else left), else a new conversation. */
export function closeConversationTab(agent, id) {
  const s = getState();
  const list = convTabs(s, agent);
  const i = list.indexOf(id);
  if (i < 0 || (isNewConversation(id) && underWay(s.chats[chatKey(agent, id)]))) return; // (a new one stays until it has an id: nothing else leads to it)
  const rest = list.filter((x) => x !== id);
  const shown = shownConversation(agent, s);
  // The tab and, when it was shown, the selection change together (the store keeps the shown one's tab open).
  const next = shown === id ? rest[Math.min(i, rest.length - 1)] || null : shown;
  setState((st) => {
    const c = st.conversations || {};
    const conversations = { ...c, [CONV_KEY]: { ...(c[CONV_KEY] || {}), [agent]: next }, tabs: { ...(c.tabs || {}), [agent]: rest } };
    if (!isNewConversation(id)) return { conversations };
    // One that never got an id is gone with its tab.
    const { [chatKey(agent, id)]: _chat, ...chats } = st.chats;
    const { [chatKey(agent, id)]: _own, ...agentSettings } = st.agentSettings;
    return { conversations, chats, agentSettings };
  });
  if (shown === id) {
    if (next) openHistory(agent, next); else newConversation(agent, null);
  }
  scheduleWorkspaceSave();
}

/** Move a conversation tab before another (null, or one without a place of its own: to the end). Only the order changes; the shown conversation stays. */
export function moveConversationTab(agent, id, before = null) {
  const was = convTabs(getState(), agent);
  if (!was.includes(id) || id === before) return;
  const tabs = was.filter((x) => x !== id);
  tabs.splice(tabs.includes(before) ? tabs.indexOf(before) : tabs.length, 0, id);
  if (tabs.join() === was.join()) return;
  setState((st) => ({ conversations: { ...(st.conversations || {}), tabs: { ...((st.conversations || {}).tabs || {}), [agent]: tabs } } }));
  scheduleWorkspaceSave();
}

/**
 * The conversation tabs as the row shows them (update29): the open tabs, and
 * a "New conversation" tab at the end while no conversation is shown (also
 * when no tab is open, so the row is never empty). 'new' stands for it.
 */
export function convTabRow(s, agent) {
  const ids = [...convTabs(s, agent), ...startingHere(s, agent)];
  return shownConversation(agent, s) ? ids : [...ids, 'new'];
}

/** The agent whose panel is shown (the conversation tab shortcuts act on it), or null. */
const shownAgent = (s = getState()) => (AGENT_IDS.includes(s.activity) ? s.activity : null);

/** Previous / next conversation tab of the shown agent panel, wrapping around at the ends (update29). */
export function stepConversationTab(dir, agent = shownAgent()) {
  if (!agent) return;
  const s = getState();
  const row = convTabRow(s, agent);
  const shown = shownConversation(agent, s);
  const next = row[cyclicIndex(row.indexOf(shown || 'new'), row.length, dir)];
  if (!next || next === (shown || 'new')) return;
  if (next === 'new') newConversation(agent, null);
  else selectConversation(agent, null, next);
}

/**
 * A suggestion was dismissed or accepted (Tab, its hint, sent directly or
 * saved to a draft): it goes away for that conversation and stays handled
 * across tab switches and reloads; only a new suggestion appears.
 */
export function dismissSuggestion(agent, sessionId) {
  const key = chatKey(agent, sessionId);
  const s = getState();
  const cur = s.chats[key];
  const saved = (s.suggestions || {})[key];
  const text = (cur && cur.suggestion) || (saved && saved.text) || null;
  if (cur && (cur.suggestion || !cur.typedSince)) updateIn('chats', key, { suggestion: null, typedSince: true });
  if (text && !(saved && saved.handled && saved.text === text)) {
    setState((st) => ({ suggestions: { ...(st.suggestions || {}), [key]: { text, handled: true, at: Date.now() } } }));
    scheduleWorkspaceSave();
  }
}

/** The conversation's current suggestion: live, or saved with the workspace and not yet handled. */
export function currentSuggestion(s, key) {
  const chat = (s.chats || {})[key];
  if (chat && chat.suggestion) return chat.suggestion;
  if (chat && (chat.running || chat.typedSince)) return null;
  const saved = (s.suggestions || {})[key];
  return saved && !saved.handled ? saved.text : null;
}

/** Turning predictions off clears every suggestion of that agent. */
export function clearSuggestions(agent) {
  setState((s) => {
    const chats = { ...s.chats };
    for (const [k, c] of Object.entries(chats)) if (k.startsWith(`${agent}:`) && c && c.suggestion) chats[k] = { ...c, suggestion: null };
    return { chats };
  });
}

export async function setConversationMeta(agent, id, patch) {
  try {
    const r = await api.put('/api/agents/conversation-meta', { agent, id, patch });
    return r.meta;
  } catch (e) { errorToast(e); return null; }
}

/** Append text (e.g. a compiler error) to an agent's draft, keeping its text, Notes and attachments. */
export function appendToDraft(agent, tab, text) {
  const cur = getDraft().text;
  setPromptText(cur ? `${cur.replace(/\s+$/, '')}\n\n${text}` : text);
  setState({ activity: agent, lastAgent: agent });
  scheduleWorkspaceSave();
}

export function selectConversation(agent, _tab, sessionId) {
  setState((s) => ({ conversations: withConversation(s.conversations, agent, sessionId) }));
  scheduleWorkspaceSave();
  if (startedId(sessionId)) openHistory(agent, sessionId);
  // (its notice that a message was not sent has led here)
  for (const x of getState().toasts || []) if (sessionId && x.unsent === sessionId) dismissToast(x.id);
}

/**
 * A conversation gets another name on this page, with its messages, queue,
 * settings and tab: from null (the blank new one) to new-… when its first
 * message goes out, then to its id (null: nothing came of it, a blank new one
 * again). Its tab keeps its place, and it stays shown if it was.
 */
function renameConversation(agent, from, to) {
  const a = chatKey(agent, from);
  const b = chatKey(agent, to);
  if (a === b) return;
  renamed.set(a, b);
  renamed.delete(b);
  if (turns.has(a)) { turns.set(b, turns.get(a)); turns.delete(a); }
  setState((s) => {
    const { [a]: had, ...chats } = s.chats;
    const was = had || {};
    const { [a]: own, ...agentSettings } = s.agentSettings;
    const there = chats[b];
    // (Another blank new conversation, a branch for example, stays as it is.)
    if (to || !there || !(there.messages || []).length) chats[b] = { ...was, ...(there || {}), messages: was.messages || [], ...(startedId(to) ? { loaded: true } : {}) }; // all of it is here: nothing to load
    if (own && !agentSettings[b]) agentSettings[b] = own;
    const c = s.conversations || {};
    const tabs = convTabs(s, agent);
    const list = to && !tabs.includes(to) ? tabs.map((x) => (x === from ? to : x)) : tabs.filter((x) => x !== from);
    const next = { ...c, tabs: { ...(c.tabs || {}), [agent]: list } };
    return { chats, agentSettings, conversations: shownConversation(agent, s) === from ? withConversation(next, agent, to) : next };
  });
  scheduleWorkspaceSave();
}
const shownIdOf = (key) => key.slice(key.indexOf(':') + 1);
const renamed = new Map(); // a chat's key → its next one, for what was started under the first
/** What this page asks of the server for one conversation goes there one after the other, in the order it was done here. */
const turns = new Map(); // chat key → the last of them
function inTurn(key, fn) {
  const run = (turns.get(keyNow(key)) || Promise.resolve()).then(fn);
  const done = run.catch(() => {});
  turns.set(keyNow(key), done);
  done.then(() => { for (const [k, v] of turns) if (v === done) turns.delete(k); });
  return run;
}
export const keyNow = (key) => { let k = key; while (renamed.has(k) && !getState().chats[k]) k = renamed.get(k); return k; };
/** The blank new conversation's first message goes out (its task's id): what the conversation is called until it has an id. Returns its chat's key. */
function beginConversation(agent, taskId) {
  renameConversation(agent, null, newConversationId(taskId));
  return chatKey(agent, newConversationId(taskId));
}
/** Nothing is left of a new conversation (its message was taken back, or never went out): blank again. */
function endIfBlank(key) {
  const at = key.indexOf(':');
  const id = key.slice(at + 1);
  const c = getState().chats[key] || {};
  if (!isNewConversation(id) || underWay(c) || (c.messages || []).some((m) => !m.branchedFrom)) return;
  renameConversation(key.slice(0, at), id, null);
}
/** The server's names (its answer to a subscription): new conversations this page still calls by their first name, or that are gone. */
function settleNames({ named = {}, queues = [], running = [] }) {
  const s = getState();
  for (const [from, id] of Object.entries(named)) if (!renamed.has(from)) renamed.set(from, chatKey(from.slice(0, from.indexOf(':')), id));
  for (const agent of AGENT_IDS) {
    for (const id of new Set([...convTabs(s, agent), shownConversation(agent, s)].filter(isNewConversation))) {
      const key = chatKey(agent, id);
      if (named[key]) {
        renameConversation(agent, id, named[key]);
        updateIn('chats', chatKey(agent, named[key]), (c) => ({ ...c, stale: true }));
      } else if (running.some((x) => x.agent === agent && x.task && x.task.fresh === id)) updateIn('chats', key, (c) => c || {}); // (its turn shows here: placeOf)
      else if (!queues.some((x) => x.agent === agent && x.fresh === id && (x.items.length || x.hold || x.starting))) endIfBlank(key);
    }
  }
}

// ---------------------------------------------------------------------------
// Long conversations in batches (update28): a window of the conversation
// [start, end) of total messages, each with its position (seq). The latest
// batch opens; scrolling to the top loads the one before; a jump (search, a
// reply Note) loads a window around its target and leaves the newer messages
// unloaded (bottomCollapsed) until the reader reaches them or jumps to the
// bottom. The view keeps at most MAX_WINDOW messages.

export const CHAT_BATCH = 40;
export const MAX_WINDOW = 240;
/** The navigation rail's index from a batch answer (update31): sent when the conversation changed, else the one kept. */
const railOf = (r, cur) => (r.rail ? { rail: r.rail, railTotal: r.railTotal } : { rail: (cur && cur.rail) || [], railTotal: cur ? cur.railTotal : null });
/** Ask for the index only when the page's copy is out of date. */
const railHave = (agent, sessionId) => { const c = getState().chats[chatKey(agent, sessionId)]; return c && c.rail && c.railTotal != null ? { railHave: c.railTotal } : {}; };
const withDetails = (msgs, details) => msgs.map((m) => (m.role === 'user' && details[m.text] ? { ...m, details: details[m.text] } : m));

/** The batch before the window, above it (the view keeps the reading position). */
export async function loadOlder(agent, sessionId) {
  const key = chatKey(agent, sessionId);
  const c = getState().chats[key];
  if (!c || !(c.start > 0) || c.loadingOlder) return;
  const here = chatsHere();
  updateIn('chats', key, { loadingOlder: true, olderError: null });
  let hidden = false;
  try {
    const r = await api.get('/api/agents/session', { agent, id: sessionId, page: 'before', before: c.start, limit: CHAT_BATCH, ...railHave(agent, sessionId) });
    if (!here()) return;
    updateIn('chats', key, (cur) => {
      if (!cur || cur.start !== c.start) return { ...(cur || {}), loadingOlder: false };
      let messages = [...withDetails(r.messages, cur.details || {}), ...historyPart(cur)];
      const loaded = messages.length;
      let end = cur.end;
      let collapsed = !!cur.bottomCollapsed;
      // Too many: the newest loaded ones go (loaded again when the reader comes back down).
      if (messages.length > MAX_WINDOW) {
        const keep = messages.slice(0, MAX_WINDOW);
        messages = keep;
        end = keep.length ? keep[keep.length - 1].seq + 1 : r.start;
        collapsed = end < Math.max(r.total, cur.total || 0) || collapsed;
      }
      messages = withTurn(messages, cur, { apart: collapsed });
      // All of it is part of the running turn, which is shown already: the batch before it.
      hidden = !collapsed && r.start > 0 && loaded > 0 && !historyPart({ messages }).length;
      return { ...cur, loadingOlder: false, messages, start: r.start, end, total: r.total, ...railOf(r, cur), bottomCollapsed: collapsed, olderVersion: (cur.olderVersion || 0) + 1 };
    });
    if (hidden) await loadOlder(agent, sessionId);
  } catch (e) {
    if (here()) updateIn('chats', key, { loadingOlder: false, olderError: e.message });
  }
}

/** The batch after the window (only after a jump left the newer messages unloaded). */
export async function loadNewer(agent, sessionId) {
  const key = chatKey(agent, sessionId);
  const c = getState().chats[key];
  if (!c || !c.bottomCollapsed || c.loadingNewer) return;
  const here = chatsHere();
  updateIn('chats', key, { loadingNewer: true, newerError: null });
  try {
    const r = await api.get('/api/agents/session', { agent, id: sessionId, page: 'after', after: c.end, limit: CHAT_BATCH, ...railHave(agent, sessionId) });
    if (!here()) return;
    updateIn('chats', key, (cur) => {
      if (!cur || cur.end !== c.end) return { ...(cur || {}), loadingNewer: false };
      let messages = [...historyPart(cur), ...withDetails(r.messages, cur.details || {})];
      let start = cur.start;
      if (messages.length > MAX_WINDOW) { messages = messages.slice(messages.length - MAX_WINDOW); start = messages[0].seq; }
      const collapsed = r.end < r.total;
      messages = withTurn(messages, cur, { apart: collapsed });
      // Back at the end: the live messages (sent or streamed meanwhile) come back with a fresh read.
      if (!collapsed) setTimeout(() => loadChat(agent, sessionId, { silent: true }), 0);
      return { ...cur, loadingNewer: false, messages, start, end: r.end, total: r.total, ...railOf(r, cur), bottomCollapsed: collapsed };
    });
  } catch (e) {
    if (here()) updateIn('chats', key, { loadingNewer: false, newerError: e.message });
  }
}

/** A window around a message (a native id) or a position: the target and a few messages on either side. */
export async function loadAround(agent, sessionId, { target = null, seq = null } = {}) {
  const key = chatKey(agent, sessionId);
  const here = chatsHere();
  const r = await api.get('/api/agents/session', { agent, id: sessionId, page: 'around', ...(target ? { target } : {}), ...(seq != null ? { seq } : {}), ...railHave(agent, sessionId) });
  if (here()) updateIn('chats', key, (cur) => ({
    ...(cur || {}), loading: false, loaded: true, error: null, cwd: r.cwd || (cur && cur.cwd) || null,
    messages: withTurn(withDetails(r.messages, (cur && cur.details) || {}), cur, { apart: r.end < r.total }), start: r.start, end: r.end, total: r.total, ...railOf(r, cur),
    bottomCollapsed: r.end < r.total, olderError: null, newerError: null, jumpVersion: ((cur && cur.jumpVersion) || 0) + 1,
  }));
  return r;
}

/** The loaded history, without the running turn. */
const historyPart = (c) => { const all = (c && c.messages) || []; return all.slice(0, all.length - turnPart(all).length); };

/** A window of the history with the running turn after it, nothing twice; apart: the window ends before it (the turn waits below, not shown). */
function withTurn(history, cur, { running = false, apart = false } = {}) {
  if (!cur || !(cur.running || running)) return history;
  const turn = turnPart(cur.messages);
  if (!turn.length) return history;
  if (apart) return [...history, ...turn];
  return joinTurn(history, turn, { after: turn[0].seq != null ? turn[0].seq : cur.loaded && !cur.bottomCollapsed && cur.end != null ? cur.end : null });
}

/** Whether a position is in the loaded window. */
export function seqLoaded(agent, sessionId, seq) {
  const c = getState().chats[chatKey(agent, sessionId)];
  return !!(c && (c.messages || []).some((m) => m.seq === seq));
}

/** The view keeps at most MAX_WINDOW messages: the oldest go from the top (the reader is at the bottom). */
export function trimChatTop(agent, sessionId) {
  const key = chatKey(agent, sessionId);
  const c = getState().chats[key];
  if (!c || !c.messages || c.messages.length <= MAX_WINDOW || c.bottomCollapsed) return false;
  const drop = c.messages.length - MAX_WINDOW;
  const head = c.messages.slice(0, drop);
  if (head.some((m) => m.seq == null)) return false;
  const messages = c.messages.slice(drop);
  const first = messages.find((m) => m.seq != null);
  updateIn('chats', key, { messages, start: first ? first.seq : c.start });
  return true;
}

/** Jump to the bottom: after a jump, straight to the latest batch (the pages between are skipped). */
export async function jumpToLatest(agent, sessionId) {
  const c = getState().chats[chatKey(agent, sessionId)];
  if (c && c.bottomCollapsed) {
    updateIn('chats', chatKey(agent, sessionId), (cur) => ({ ...cur, bottomCollapsed: false, messages: cur.running ? turnPart(cur.messages) : [], start: null, end: null }));
    await loadChat(agent, sessionId, { silent: true });
  }
}

// ---------------------------------------------------------------------------
// Context reminders (update28, update34): the agent's own context usage.
// Above the threshold in force — this conversation's Remind me at X%, else
// the agent's threshold in Settings → Agents (default 80%) — a reminder
// offers Compact now or Remind me at X%. Compact conversation… in the Send
// menu opens the same panel at any time, with Close as well (ctxPanel).
// One rule per conversation (ctxRemind): a new choice replaces it, and a
// compaction ends it (ours, or the agent's own: the usage drops below where
// it was chosen).

export const contextThreshold = (agent, s = getState()) => {
  const v = ((s.settings || {}).contextReminder || {})[agent];
  return Number.isFinite(v) && v >= 1 && v <= 100 ? v : 80;
};

/** The reminder threshold in force for this conversation. */
export const contextThresholdFor = (agent, chat, s = getState()) => (chat && chat.ctxRemind ? chat.ctxRemind.at : contextThreshold(agent, s));

/** Remind me at's default: the Settings threshold or the usage + 5, whichever is higher (at most 100). */
export function contextRemindDefault(agent, chat, s = getState()) {
  const p = chat && chat.context ? chat.context.percent : null;
  return Math.min(100, Math.max(contextThreshold(agent, s), p == null ? 0 : Math.ceil(p + 5)));
}

function setChatContext(key, agent, context) {
  if (!context || !(context.max > 0)) return;
  updateIn('chats', key, (cur) => {
    const r = cur && cur.ctxRemind;
    return { ...(cur || {}), context, ...(r && context.percent < r.from - 5 ? { ctxRemind: null } : {}) };
  });
}

/** The context usage a live conversation last reported (none: no reminder). */
export async function refreshChatContext(agent, sessionId) {
  if (!sessionId) return;
  const here = chatsHere();
  try {
    const r = await api.get('/api/agents/context', { agent, sessionId });
    if (r.context && here()) setChatContext(chatKey(agent, sessionId), agent, r.context);
  } catch { /* unavailable */ }
}

/** Whether the reminder shows by itself now. */
export function contextReminderDue(agent, chat, s = getState()) {
  const c = chat && chat.context;
  return !!(c && !chat.compacting && c.percent > contextThresholdFor(agent, chat, s));
}

/** Compact conversation… (the Send menu): the reminder's panel, opened or closed. */
export function openContextPanel(agent, sessionId, open = true) {
  updateIn('chats', chatKey(agent, sessionId), (c) => ({ ...(c || {}), ctxPanel: open }));
  if (open) refreshChatContext(agent, sessionId);
}

/** Remind me at X%: this conversation's reminder appears once its usage passes X% (replacing an earlier choice). */
export function remindContextAt(agent, sessionId, at) {
  updateIn('chats', chatKey(agent, sessionId), (c) => ({ ...(c || {}), ctxPanel: false, ctxRemind: { at, from: (c && c.context && c.context.percent) || 0 } }));
}

/** Compact now: the agent's native compaction of this conversation; usage is reported again after it. */
export async function compactConversation(agent, sessionId) {
  const key = chatKey(agent, sessionId);
  const s = getState();
  const here = chatsHere();
  updateIn('chats', key, (c) => ({ ...(c || {}), compacting: true, compactError: null }));
  try {
    const r = await api.post('/api/agents/compact', { agent, sessionId, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, settings: agentSettingsFor(agent, sessionId) });
    if (!here()) return;
    updateIn('chats', key, (c) => ({ ...(c || {}), compacting: false, ctxPanel: false, ctxRemind: null }));
    if (r.context) setChatContext(key, agent, r.context);
    toast(t('Conversation compacted'), 'success');
    // The record gains the compaction; earlier messages stay readable.
    loadChat(agent, sessionId, { silent: true });
  } catch (e) {
    if (!here()) return;
    const inUse = refusedInUse(agent, sessionId, e, { again: () => compactConversation(agent, sessionId) });
    updateIn('chats', key, (c) => ({ ...(c || {}), compacting: false, compactError: inUse ? null : e.message }));
    if (!inUse) errorToast(e);
  }
}

// ---------------------------------------------------------------------------
// The history of a conversation, the one loader for computers and phones.
// chat.loaded: its latest batch has been read (a chat also exists before that:
// a queue, a running turn or a request can arrive first); chat.loading: the
// first read runs; chat.error: a read failed (Retry reads again); chat.stale:
// something may be missing, read again when shown.

let chatEpoch = 0; // another repository was opened: answers for the previous one are dropped
const noChats = () => { chatEpoch += 1; historyLoads.clear(); return {}; };
/** Whether the repository whose conversations are here now is still the one open, asked after an answer has come. */
const chatsHere = () => { const e = chatEpoch; return () => e === chatEpoch; };
const historyLoads = new Map(); // chat key -> the read in progress { epoch, again }
let wasDropped = false; // the connection was lost since the last subscription
const HISTORY_TIMEOUT_MS = 30_000;
const GAP_BATCHES = 5;

const timed = (promise) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(t('The server did not answer in time.'))), HISTORY_TIMEOUT_MS); })]).finally(() => clearTimeout(timer));
};

/** Show a conversation's history: read it unless that is under way, quietly when it is there already. */
export function openHistory(agent, sessionId) {
  if (historyLoads.has(chatKey(agent, sessionId))) return;
  const c = getState().chats[chatKey(agent, sessionId)];
  loadChat(agent, sessionId, { silent: !!(c && c.loaded) });
}

/** The shown conversation's history, when it is missing or may have gaps. */
export function ensureHistory(agent, sessionId) {
  const c = getState().chats[chatKey(agent, sessionId)];
  if (!c || !c.loaded || c.stale || c.error) openHistory(agent, sessionId);
}

/** Connected again: what is open may have gaps, and an answer still awaited may never come. */
function refreshHistories() {
  historyLoads.clear();
  setState((s) => ({
    chats: Object.fromEntries(Object.entries(s.chats).map(([k, c]) => [k, c ? { ...c, loading: false, stale: true } : c])),
    reconnects: (s.reconnects || 0) + 1,
  }));
}

/** Read the latest batch (joined to what is loaded) and the running turn after it. A read in progress is followed by another. */
export async function loadChat(agent, sessionId, { silent = false } = {}) {
  const key = chatKey(agent, sessionId);
  const pending = historyLoads.get(key);
  if (pending) { pending.again = true; return pending.done; }
  const load = { epoch: chatEpoch, again: false, running: !!(getState().chats[key] || {}).running };
  historyLoads.set(key, load);
  const current = () => historyLoads.get(key) === load && load.epoch === chatEpoch;
  if (!silent) updateIn('chats', key, { loading: true, error: null });
  load.done = readHistory(agent, sessionId, key, load, current);
  await load.done;
  if (!current()) return undefined;
  historyLoads.delete(key);
  return load.again ? loadChat(agent, sessionId, { silent: true }) : undefined;
}

async function readHistory(agent, sessionId, key, load, current) {
  try {
    const r = await timed(api.get('/api/agents/session', { agent, id: sessionId, page: 'latest', limit: CHAT_BATCH, ...railHave(agent, sessionId) }));
    if (!current()) return;
    // More than a batch behind (a long time away): the batches between, so the history has no gap.
    let batch = r.messages;
    let first = r.start;
    const had = getState().chats[key];
    if (had) namesFromHistory(had.messages || [], batch);
    if (had && had.loaded && !had.bottomCollapsed && had.end != null && historyPart(had).length) {
      for (let i = 0; i < GAP_BATCHES && first > had.end; i += 1) {
        const more = await timed(api.get('/api/agents/session', { agent, id: sessionId, page: 'before', before: first, limit: CHAT_BATCH, railHave: r.total }));
        if (!current()) return;
        batch = [...more.messages, ...batch];
        first = more.start;
      }
    }
    updateIn('chats', key, (cur) => {
      const seen = { loading: false, loaded: true, stale: false, error: null };
      // After a jump the window stays (the newer messages stay unloaded); only the total follows.
      if (cur && cur.bottomCollapsed) return { ...cur, ...seen, total: r.total, ...railOf(r, cur) };
      // The window: the latest batch, joined to the older ones still loaded above it.
      const older = cur && cur.start != null && cur.start < first && (cur.end == null || cur.end >= first)
        ? historyPart(cur).filter((m) => m.seq < first) : [];
      return {
        ...(cur || {}), ...seen, cwd: r.cwd || null, start: older.length ? older[0].seq : first, end: r.end, total: r.total, ...railOf(r, cur),
        // A turn that runs, or ran when this was asked for: its live view stays until the next read.
        messages: withTurn([...older, ...withDetails(batch, (cur && cur.details) || {})], cur, { running: load.running }),
        fillVersion: ((cur && cur.fillVersion) || 0) + 1,
        autoNotes: mergeNotes((cur && cur.autoNotes) || [], r.autoNotes || []),
        permState: r.permState || (cur && cur.permState) || null,
        // The goal as the native record holds it (live goal events update it).
        goal: r.goal !== undefined && !(cur && cur.running && cur.goal !== undefined) ? r.goal : cur && cur.goal,
      };
    });
  } catch (e) {
    if (current()) updateIn('chats', key, { loading: false, error: e.message });
  }
}

const taskChats = new Map(); // clientTaskId -> { key, agent }
/** Where a task's turn shows: the chat it was sent from, or the new conversation it is the first message of; null: not here, or known by its id. */
const placeOf = (agent, task) => (task && taskChats.get(task.id)) || (task && task.fresh && getState().chats[chatKey(agent, task.fresh)] ? { key: chatKey(agent, task.fresh), agent } : null);
// Tasks the live connection has reported (update29): a send whose task started needs no retry.
const startedTasks = new Set();
const sendOpts = (clientTaskId) => ({ idempotencyKey: clientTaskId, accepted: () => startedTasks.has(clientTaskId) });

/** The chats with exactly these pending requests (running: the server's list for this repository). */
function withApprovals(chats, running) {
  const now = new Map(running.map((r) => [resolveChatKey(r), r.approvals || []]).filter(([k]) => k));
  const out = { ...chats };
  for (const [k, c] of Object.entries(out)) if (c && (c.approvals || []).length && !now.has(k)) out[k] = { ...c, approvals: [] };
  for (const [k, list] of now) if (list.length || ((out[k] || {}).approvals || []).length) out[k] = { ...(out[k] || {}), approvals: list };
  return out;
}

/** The server says a conversation's turn runs. turn: what it has shown so far; started: it begins now. */
function markRunning({ agent, sessionId, task, goal, turn }, { started = false } = {}) {
  const key = resolveChatKey({ agent, sessionId, task });
  if (!key) return;
  updateIn('chats', key, (c) => {
    const messages = (c && c.messages) || [];
    return {
      ...(c || {}), running: true, task, ...(goal !== undefined ? { goal } : {}),
      ...(turn ? { messages: started ? [...messages, ...turn.messages] : withSnapshot(messages, turn) } : {}),
    };
  });
}

/** A new conversation received its native session id: its chat, tab and settings follow. */
function nameConversation(info, agent, sessionId) {
  const real = chatKey(agent, sessionId);
  if (info.key === real) return;
  const from = info.key;
  renameConversation(agent, from.slice(agent.length + 1), sessionId);
  for (const x of [info, ...taskChats.values()]) if (x.key === from) x.key = real;
}

/**
 * The server's list of running tasks (and those that just ended) for a page
 * that connects: what this page missed. A turn shown as running that the
 * server no longer runs has ended.
 */
function syncTasks(running, ended) {
  for (const r of running) {
    const info = placeOf(r.agent, r.task);
    if (info && r.sessionId) nameConversation(info, r.agent, r.sessionId);
    markRunning(r);
  }
  for (const e of ended) if (placeOf(e.agent, e.task)) onTaskEnd(e);
  const now = new Set(running.map((r) => chatKey(r.agent, r.sessionId)));
  for (const [key, c] of Object.entries(getState().chats)) {
    if (!c || !c.running || now.has(key) || (c.messages || []).some((m) => m.pending)) continue;
    if (running.some((r) => (placeOf(r.agent, r.task) || {}).key === key)) continue; // a new conversation without an id yet
    updateIn('chats', key, (cur) => ({ ...cur, running: false, approvals: [], stale: true, messages: (cur.messages || []).map((m) => (m.live ? settled(m) : m)) }));
  }
}

/**
 * The server's state of a running task (timer, notification settings, stop
 * conditions); `ended` removes it. Its ongoing-task notice is a workbench
 * popup that stays until dismissed or until the task ends.
 */
function onTaskState(task, extra = {}) {
  if (!task || !task.taskId) return;
  const id = `task-notice-${task.taskId}`;
  if (task.ended || extra.ended) {
    setState((s) => {
      const tasks = { ...(s.tasks || {}) };
      delete tasks[task.taskId];
      return { tasks, popups: (s.popups || []).filter((p) => p.id !== id), taskSettings: s.taskSettings && s.taskSettings.taskId === task.taskId ? null : s.taskSettings };
    });
    return;
  }
  setState((s) => {
    const popups = (s.popups || []).filter((p) => p.id !== id);
    const show = task.noticeShown && !task.noticeDismissed;
    const had = (s.popups || []).some((p) => p.id === id);
    return { tasks: { ...(s.tasks || {}), [task.taskId]: task }, popups: show ? (had ? s.popups : [...popups, { id, type: 'taskNotice', taskId: task.taskId, agent: task.agent, sessionId: task.sessionId, repo: task.repo, sticky: true }]) : popups };
  });
}

/** The running task of a conversation, if any. */
export function taskOf(s, agent, sessionId) {
  return Object.values(s.tasks || {}).find((x) => x.agent === agent && sessionId && x.sessionId === sessionId) || null;
}

/** A task's active time now (the server's value plus the time since, unless it waits for the user). */
export const taskActiveMs = (task, now = Date.now()) => (task ? task.activeMs + (task.waiting ? 0 : Math.max(0, now - task.at)) : 0);

/** Change the running task's own notification settings and stop conditions. */
export async function updateTask(task, patch) {
  try {
    const r = await api.put('/api/agents/task', { agent: task.agent, sessionId: task.sessionId, taskId: task.taskId, patch });
    onTaskState(r.task, {});
    return r.task;
  } catch (e) { errorToast(e); return null; }
}

export async function dismissTaskNotice(task) {
  setState((s) => ({ popups: (s.popups || []).filter((p) => p.id !== `task-notice-${task.taskId}`) }));
  try { const r = await api.post('/api/agents/task/dismiss-notice', { agent: task.agent, sessionId: task.sessionId, taskId: task.taskId }); if (r.task) onTaskState(r.task, {}); } catch { /* ended */ }
}

export function openTaskSettings(agent, sessionId, taskId) {
  setState({ taskSettings: { agent, sessionId, taskId: taskId || null, at: Date.now() } });
}

/** A reply that no longer grows (its tools' cards go). */
const settled = (m) => ({ ...m, live: false, items: (m.items || []).filter((i) => i.kind !== 'tool').map((i) => ({ ...i, streaming: false })) });

function liveAssistant(cur) {
  const msgs = [...((cur && cur.messages) || [])];
  let last = msgs[msgs.length - 1];
  if (!last || last.role !== 'assistant' || !last.live) {
    last = { id: newId('a'), role: 'assistant', items: [], live: true };
    msgs.push(last);
  } else {
    last = { ...last, items: [...last.items] };
    msgs[msgs.length - 1] = last;
  }
  return { msgs, last };
}

/** The chat an event is about; null: a new conversation of another page, which shows here once it has an id. */
function resolveChatKey(msg) {
  const place = placeOf(msg.agent, msg.task);
  return place ? place.key : msg.sessionId ? chatKey(msg.agent, msg.sessionId) : null;
}

/** An "agent is waiting for you" popup goes away once its request is answered or its turn ends. */
function withdrawWaitPopups(match) {
  const popups = getState().popups || [];
  if (popups.some((ev) => ev.type === 'aiWaiting' && match(ev))) setState({ popups: popups.filter((ev) => !(ev.type === 'aiWaiting' && match(ev))) });
}

function onAgentEvent(msg) {
  if (msg.task && msg.task.id) { startedTasks.add(msg.task.id); if (startedTasks.size > 500) startedTasks.delete(startedTasks.values().next().value); }
  const key = resolveChatKey(msg);
  if (msg.type === 'session' && msg.sessionId) {
    const info = placeOf(msg.agent, msg.task);
    if (info) nameConversation(info, msg.agent, msg.sessionId);
    return;
  }
  if (!key) return;
  switch (msg.type) {
    case 'text_delta':
      updateIn('chats', key, (cur) => {
        const { msgs, last } = liveAssistant(cur);
        const idx = last.items.findIndex((i) => i.id === msg.itemId);
        if (idx >= 0) last.items[idx] = { ...last.items[idx], text: (last.items[idx].text || '') + msg.text };
        else last.items.push({ id: msg.itemId, kind: 'assistant', text: msg.text, streaming: true });
        return { ...(cur || {}), messages: msgs, running: true };
      });
      break;
    case 'item':
      updateIn('chats', key, (cur) => {
        const all = (cur && cur.messages) || [];
        for (let k = all.length - 2; k >= Math.max(0, all.length - 6); k -= 1) {
          const m = all[k];
          const at = m.role === 'assistant' ? m.items.findIndex((i) => i.id === msg.item.id) : -1;
          if (at >= 0) {
            const msgs = [...all];
            const items = [...m.items];
            items[at] = { ...items[at], ...msg.item, streaming: false };
            msgs[k] = { ...m, items };
            return { ...(cur || {}), messages: msgs };
          }
        }
        const { msgs, last } = liveAssistant(cur);
        const idx = last.items.findIndex((i) => i.id === msg.item.id);
        if (idx >= 0) last.items[idx] = { ...last.items[idx], ...msg.item, streaming: false };
        else last.items.push(msg.item);
        return { ...(cur || {}), messages: msgs };
      });
      break;
    case 'native_settings':
      updateIn('chats', key, (cur) => ({ ...(cur || {}), native: msg.settings }));
      break;
    case 'permission_state':
      updateIn('chats', key, (cur) => ({ ...(cur || {}), permState: msg.state }));
      break;
    case 'auto_answer':
    case 'permission_error': {
      // A line in the chat: what WebAiTeX answered on the conversation's behalf, or a mode it could not use.
      const note = { id: msg.noteId || msg.id || newId('n'), at: msg.at || Date.now(), type: msg.type, decision: msg.decision, tool: msg.tool, mode: msg.mode, reason: msg.reason, effective: msg.effective };
      updateIn('chats', key, (cur) => ({ ...(cur || {}), autoNotes: mergeNotes((cur && cur.autoNotes) || [], [note]) }));
      if (msg.type === 'auto_answer') withdrawWaitPopups((ev) => ev.agent === msg.agent && ev.requestId === msg.requestId);
      break;
    }
    case 'goal':
      updateIn('chats', key, (cur) => ({ ...(cur || {}), goal: msg.goal || null }));
      break;
    case 'context':
      setChatContext(key, msg.agent, msg.context);
      break;
    case 'compacting':
      // A compaction ends the conversation's Remind me at rule.
      updateIn('chats', key, (cur) => ({ ...(cur || {}), compacting: !!msg.active, ...(msg.active ? { ctxRemind: null } : {}) }));
      if (msg.context) setChatContext(key, msg.agent, msg.context);
      break;
    case 'turn_started':
      // A turn the agent started by itself (the next turn of its goal).
      updateIn('chats', key, (cur) => ({ ...(cur || {}), running: true, task: msg.task || (cur && cur.task) || null }));
      break;
    case 'suggestion': {
      // A late suggestion is dropped once the user has typed, switched
      // conversations or turned predictions off.
      const s = getState();
      if (((s.settings || {}).predictNext || {})[msg.agent] === false) break;
      const cur = s.chats[key];
      if (!cur || cur.running || cur.typedSince) break;
      const shown = Object.values(s.conversations || {}).some((c) => c && chatKey(msg.agent, c[msg.agent] || null) === key);
      if (!shown) break;
      const saved = (s.suggestions || {})[key];
      if (saved && saved.handled && saved.text === msg.text) break; // already handled
      updateIn('chats', key, { suggestion: msg.text });
      setState((st) => ({ suggestions: { ...(st.suggestions || {}), [key]: { text: msg.text, handled: false, at: Date.now() } } }));
      scheduleWorkspaceSave();
      break;
    }
    case 'approval_request':
      updateIn('chats', key, (cur) => ({ ...(cur || {}), approvals: [...((cur && cur.approvals) || []).filter((a) => a.requestId !== msg.requestId), msg] }));
      break;
    case 'approval_resolved':
      updateIn('chats', key, (cur) => ({ ...(cur || {}), approvals: ((cur && cur.approvals) || []).filter((a) => a.requestId !== msg.requestId) }));
      withdrawWaitPopups((ev) => ev.agent === msg.agent && ev.requestId === msg.requestId);
      break;
    case 'error':
      updateIn('chats', key, (cur) => {
        const { msgs, last } = liveAssistant(cur);
        last.items.push({ id: newId('e'), kind: 'error', text: msg.message });
        return { ...(cur || {}), messages: msgs };
      });
      refusedInUse(msg.agent, currentSessionOfKey(key, msg.agent), msg);
      break;
    case 'user_message': {
      // A steered follow-up the agent took: into the running turn, or (Claude Code) as the next turn.
      updateIn('chats', key, (cur) => {
        const queue = (cur && cur.queue) || [];
        const item = queue.find((q) => q.id === msg.clientId);
        const msgs = [...((cur && cur.messages) || [])];
        const last = msgs[msgs.length - 1];
        if (last && last.role === 'assistant' && last.live) msgs[msgs.length - 1] = { ...last, live: false, doneAt: msg.doneAt, items: last.items.map((i) => ({ ...i, streaming: false })) };
        msgs.push({ id: newId('u'), role: 'user', text: item ? item.text || '' : msg.text || '', images: item ? item.images || [] : [], at: msg.at, steered: msg.mode });
        if (item) setTimeout(() => releaseDraft(item.draftId), 0); // the agent took it
        return { ...(cur || {}), messages: msgs, queue: queue.filter((q) => q.id !== msg.clientId), running: true, suggestion: null, typedSince: true };
      });
      if (msg.mode === 'next') toast(t('The reply finished before {a} took the message; it was sent as the next message.', { a: agentName(msg.agent) }));
      break;
    }
    case 'steer_failed': {
      patchQueued(key, msg.clientId, { status: 'steerFailed', error: t('Steer failed: {e}', { e: msg.error }) });
      break;
    }
    case 'turn_completed':
      // Requests of a finished turn can no longer be answered.
      if (!msg.continues) withdrawWaitPopups((ev) => ev.agent === msg.agent && (!msg.sessionId || !ev.sessionId || ev.sessionId === msg.sessionId));
      updateIn('chats', key, (cur) => {
        const msgs = [...((cur && cur.messages) || [])];
        const last = msgs[msgs.length - 1];
        if (last && last.role === 'assistant') {
          const items = [...last.items];
          if (msg.status !== 'completed' && msg.error) items.push({ id: newId('e'), kind: 'error', text: msg.error });
          // Tool cards are shown only while their tools run.
          msgs[msgs.length - 1] = { ...last, live: false, ...(last.live ? { doneAt: msg.doneAt || msg.at, took: msg.took } : {}), items: items.filter((i) => i.kind !== 'tool').map((i) => ({ ...i, streaming: false })) };
        }
        return { ...(cur || {}), messages: msgs, running: !!msg.continues, approvals: [], suggestion: null, typedSince: !!msg.continues };
      });
      // The server sends the next queued message (agentqueue.js).
      if (!msg.continues) refreshFolderListing();
      if (msg.status !== 'completed') refusedInUse(msg.agent, currentSessionOfKey(key, msg.agent), { message: msg.error });
      break;
    default: break;
  }
}

/**
 * In a folder workspace the agent may have created files or initialized a
 * repository: list the folder again so a new repository gets its Open button
 * (the same refresh as refreshBrowser in repository-browser/core.js).
 */
function refreshFolderListing() {
  if (getState().repo?.directoryOnly) setState((s) => ({ browserVersion: (s.browserVersion || 0) + 1 }));
}

export const taskEnds = new Set(); // what else wants to know that an agent finished (docmarks.js)
function onTaskEnd(msg) {
  const info = placeOf(msg.agent, msg.task);
  if (info && msg.sessionId) nameConversation(info, msg.agent, msg.sessionId);
  const key = resolveChatKey(msg);
  if (key) updateIn('chats', key, { running: false, approvals: [] });
  if (msg.sessionId) setTimeout(() => loadChat(msg.agent, msg.sessionId, { silent: true }), 400);
  if (msg.task) taskChats.delete(msg.task.id);
  refreshFolderListing();
  for (const f of taskEnds) f(msg);
}

// Every agent setting belongs to one conversation (see agentsettings.js): a
// new conversation starts from Settings → Agent defaults, and nothing carries
// over from other conversations.

/** Settings → Agent defaults (null = the CLI's own default). */
export function globalAgentDefaults(agent) {
  return newConversationSettings(((getState().settings || {}).agentDefaults || {})[agent] || {});
}

/**
 * Settings WebAiTeX passes to the CLI for a conversation. A new conversation
 * starts from the global defaults; an existing native session without
 * WebAiTeX overrides keeps its own settings.
 */
export function agentSettingsFor(agent, sessionId) {
  return conversationSettings(getState().agentSettings, chatKey(agent, sessionId), !startedId(sessionId), ((getState().settings || {}).agentDefaults || {})[agent] || {});
}

/**
 * Change settings of one conversation. A running conversation follows at
 * once where it can (permission mode); the rest applies from its next turn.
 */
export function setAgentSettings(agent, sessionId, patch) {
  const k = chatKey(agent, sessionId);
  const base = agentSettingsFor(agent, sessionId);
  setState((s) => ({ agentSettings: withSettingsPatch(s.agentSettings, k, base, patch) }));
  scheduleWorkspaceSave();
  const chat = getState().chats[k] || {};
  const taskId = chat.task && chat.task.id;
  if (startedId(sessionId) || taskId) {
    api.post('/api/agents/settings', { agent, sessionId: startedId(sessionId), taskId, settings: getState().agentSettings[k] })
      .then((r) => { if (r && r.state) updateIn('chats', k, (c) => ({ ...(c || {}), permState: r.state })); })
      .catch((e) => errorToast(e));
  }
}

/** "Set default": the session's model, effort and speed go back to the global defaults. */
export function restoreAgentDefaults(agent, sessionId) {
  // useDefaults: unset values mean the CLI's own defaults, not whatever the
  // native session last used (a Codex thread keeps its last model, effort and tier).
  setAgentSettings(agent, sessionId, { ...globalAgentDefaults(agent), useDefaults: true });
}

/** Start a new conversation: it takes the current global defaults. */
export function newConversation(agent, tab) {
  selectConversation(agent, tab, null);
  updateIn('chats', chatKey(agent, null), () => null);
  setState((s) => {
    const agentSettings = { ...s.agentSettings };
    delete agentSettings[chatKey(agent, null)];
    return { agentSettings };
  });
  scheduleWorkspaceSave();
}

/** The leftmost agent shown in the sidebar icon row (Settings → UI → Panel icon layout), or null. */
export function firstVisibleAgent(s = getState()) {
  return visibleAgents(activityLayout(s))[0] || null;
}

/**
 * Entering Note mode (a PDF Note tool, or a Note started in a document):
 * a selected visible agent panel stays; otherwise the leftmost visible agent
 * opens. With no visible agent the current panel stays.
 */
export function openNoteAgent() {
  const s = getState();
  const a = noteRecipient(s);
  if (a && a !== s.activity) setState({ activity: a, lastAgent: a });
  return a;
}

/**
 * Where a document Note's Enter and send icon submit the draft (update25):
 * the focused agent (its panel open in the sidebar, its icon shown), else the
 * leftmost agent shown in the toolbar; null when every agent is hidden.
 */
export function noteRecipient(s = getState()) {
  const vis = visibleActivities(activityLayout(s));
  if (AGENT_IDS.includes(s.activity) && vis.includes(s.activity)) return s.activity;
  return firstVisibleAgent(s);
}

/** The agent a PDF Note's Send goes to: the open agent panel, else the last one used. */
export function targetAgent(s = getState()) {
  return AGENT_IDS.includes(s.activity) ? s.activity : (s.lastAgent || 'claude');
}

/**
 * The message of a draft as the chat shows it while it is being sent: its
 * Markdown and image URLs. to: the conversation it would go to ({ agent,
 * sessionId }), which its links to agent replies depend on; without it they
 * are as they were sent.
 */
export function draftMessagePreview(draftId, { to = null, s = getState() } = {}) {
  const view = draftView(s, draftId);
  const m = buildMessage(to ? { ...view, notes: view.notes.map((n) => (n.reply ? { ...n, reply: { ...n.reply, label: replyLabel(n.reply, to, s) } } : n)) } : view);
  return { text: m.text, images: m.images.map((img) => ({ id: img.id, name: img.name, mime: img.mime, sha: img.sha, url: attachmentUrl(img.id, s), ...(img.type === 'audio' ? { type: 'audio', seconds: img.seconds } : {}) })) };
}

/** A draft is being sent: the labels of its links to agent replies are the ones of this moment (the server builds the message from them). */
function labelReplies(draftId, to) {
  if (!draftView(getState(), draftId).notes.some((n) => n.reply)) return;
  writeStore((st) => {
    const elements = { ...st.elements };
    for (const m of st.drafts[draftId].members) {
      const el = elements[m.uuid];
      if (el && el.reply) elements[m.uuid] = { ...el, reply: { ...el.reply, label: replyLabel(el.reply, to) } };
    }
    return { ...st, elements };
  });
}

/**
 * Whether images of the draft keep it from being sent now (Enter says why;
 * the Send button shows it): one that failed, to be retried or removed first,
 * or, when the draft rewrites an earlier message, one on its way (that doesn't
 * go through the queue, where a message waits for its images). agent: also
 * whether its model can't listen to the draft's recordings.
 */
export function uploadsBlockSend(did = activeDraftId(), agent = null) {
  if (draftUnheard(agent, did)) { toast(deafText(agent), 'error', 7000); return true; }
  const block = uploadBlock(did);
  if (block) toast(uploadBlockText(block), block.startsWith('failed') ? 'error' : 'info', 5000);
  return !!block;
}

/**
 * Send a whole draft (the selected one by default) to an agent. The server
 * resolves the saved draft and its images, so the workspace is saved first.
 * The draft leaves the strip at once; while a reply is running in the
 * conversation, or images of it are still uploading, it is queued, and the
 * server delivers it when the reply finishes and the images are in. It is
 * released once the agent has taken it; a failure puts it back for retry.
 * A recording that runs in it ends and goes with it. A message with recordings
 * always goes through the queue: it is back there when the agent refuses it.
 */
export async function sendDraft({ agent, tab, draftId = null }) {
  const s = getState();
  const did = draftId || activeDraftId(s);
  if (isDraftEmpty(did, s)) return false;
  if (draftUnheard(agent, did)) { uploadsBlockSend(did, agent); return false; }
  if (recordingIn(did, s)) { finishRecording(); if (isDraftEmpty(did)) return false; } // (it had only begun)
  if (uploadsBlockSend(did)) return false;
  // The repository-creation request still names its placeholder folder: ask for the name.
  const token = `\`${PROJECT_NAME_PLACEHOLDER}\``;
  const text0 = draftView(s, did).text;
  if (s.repo && s.repo.directoryOnly && text0.includes(token)) {
    const name = await promptText(t('Name of the new project folder'), '', { placeholder: 'paper' });
    if (name == null || !name.trim()) return false;
    if (/[/\\]|^\.\.?$/.test(name.trim())) { toast(t('A folder name cannot contain slashes'), 'error'); return false; }
    setPromptText(text0.split(token).join(`\`${name.trim()}\``), did);
  }
  // A draft bound by the pencil rewrites its conversation from that message.
  const binding = draftBinding(did);
  if (binding && !binding.rewound) {
    if (binding.agent !== agent) { toast(t('This draft rewrites a {a} conversation. Send it from that panel, or clear the binding with ×.', { a: agentName(binding.agent) }), 'error', 7000); return false; }
    return sendRewrite({ agent, tab, did, binding });
  }
  // /btw <question> in the Claude panel: a side question, not a message.
  const v0 = draftView(getState(), did);
  if (agent === 'claude' && /^\/btw\s+\S/.test(v0.text.trim()) && !v0.notes.length && !v0.images.length && !draftUploads(did).length) {
    const sid = currentConversation(agent, tab);
    if (!sid) { toast(t('/btw asks about a started conversation.'), 'error'); return false; }
    askSideQuestion(agent, sid, v0.text.trim().replace(/^\/btw\s+/, ''), { draftId: did });
    return true;
  }
  // The conversation active at send time.
  const conversation = shownConversation(agent);
  let key = chatKey(agent, conversation);
  labelReplies(did, { agent, sessionId: startedId(conversation) });
  // The images still on their way take their places in the message.
  const id = newId('q');
  const item = followDraft(queueItem(did, tab, { agent, conversation: conversation || newConversationId(id), id }));
  const here = () => getState().repo?.path === s.repo.path && !!getState().repo?.directoryOnly === !!s.repo.directoryOnly;
  // A reply running, a queue, a usage-limit hold, or images to wait for: the server's queue takes it (at the end).
  const queues = item.needs.length > 0 || item.images.some((x) => x.type === 'audio') || sendQueues(getState().chats[key]);
  takeOutDraft(did);
  setState({ popupNoteId: null, activeNoteId: null, elementSelection: null });
  // (Its draft may go on under another id while it is saved, draftsync.js: item.draftId is its id now.)
  const back = (e) => {
    if (!here()) return;
    if (isDraftGone(e)) restoreRefused(item.draftId, item.snap); else restoreDraftTab(item.draftId);
  };
  if (!queues) {
    let why = null;
    const ok = await deliver(agent, key, item, { failed: (e) => { why = e; } });
    if (!ok) back(why);
    unfollow(item);
    return ok;
  }
  if (!conversation) key = beginConversation(agent, item.id);
  updateIn('chats', key, (c) => ({ ...(c || {}), queue: [...((c && c.queue) || []), { ...item, snap: undefined, adding: true }], suggestion: null, typedSince: true }));
  try {
    await inTurn(key, async () => {
      await saveWorkspaceAwait();
      if (item.gone) return;
      const now = keyNow(key);
      await api.post('/api/agents/queue', {
        action: 'add', agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId: currentSessionOfKey(now, agent), fresh: freshOfKey(now, agent) || freshOfKey(key, agent), taskId: runningTaskOf(now), page: PAGE_ID,
        pendingKey: (getState().chats[now] || {}).pendingKey || null, settings: agentSettingsFor(agent, now.slice(agent.length + 1)), draftId: item.draftId, item: { id: item.id, text: item.text, images: item.images, paper: item.paper, locations: item.locations, needs: item.needs },
      });
    });
    if (!here()) return true;
    if (item.gone) { dropAdding(key, item.id); return true; }
    setDraftInUse(item.draftId, null);
    // A queued message is one the user sent in this conversation (the context reminder counts it).
    updateIn('chats', keyNow(key), (c) => ({ ...(c || {}), queue: ((c && c.queue) || []).map((q) => (q.id === item.id ? { ...q, adding: false } : q)) }));
  } catch (e) {
    if (here()) dropAdding(key, item.id, () => back(e));
    errorToast(e);
    return false;
  } finally { unfollow(item); }
  return true;
}
/** A message that did not get into the queue after all. */
function dropAdding(key, id, then = () => {}) {
  updateIn('chats', keyNow(key), (c) => ({ ...(c || {}), queue: ((c && c.queue) || []).filter((q) => q.id !== id) }));
  then();
  endIfBlank(keyNow(key));
}
/** The server's refusal of a draft that was sent already (only as a last resort: a save before it tells drafts apart). */
const isDraftGone = (e) => !!e && !!e.data && e.data.code === 'draft-gone';
/** A draft as a message for a conversation; its images still on their way take their places in it (needs). */
function queueItem(did, tab, { agent, conversation, id = newId('q') }) {
  const needs = joinUploads(did, { agent, conversation });
  const preview = draftMessagePreview(did);
  const { notes } = draftView(getState(), did);
  return {
    id, draftId: did, text: preview.text, images: preview.images, needs, status: needs.length ? 'images' : 'queued', at: new Date().toISOString(),
    paper: tab && tab.type === 'paper' ? tab.root : null,
    locations: notes.map((n) => formatNoteLocation(n)),
  };
}
const formatNoteLocation = (n) => (n.reply ? n.reply.ref : n.source ? `${n.source.file}:${n.source.startLine}` : `${n.pdfPath}#page=${n.page}`);

/** Start a turn with a saved draft (from the composer or the queue); failed(e): why it did not. */
async function deliver(agent, key, item, { failed = () => {} } = {}) {
  const s = getState();
  const clientTaskId = newId('task');
  if (key === chatKey(agent, null)) key = beginConversation(agent, clientTaskId);
  const sessionId = currentSessionOfKey(key, agent);
  const fresh = freshOfKey(key, agent);
  const settings = agentSettingsFor(agent, sessionId || fresh);
  const userMsg = { id: newId('u'), role: 'user', text: item.text || '', images: item.images || [], pending: true, at: new Date().toISOString() };
  updateIn('chats', key, (c) => ({ ...(c || {}), messages: [...((c && c.messages) || []), userMsg], running: true, suggestion: null, typedSince: true }));
  if ((getState().suggestions || {})[key] && !getState().suggestions[key].handled) { setState((st) => ({ suggestions: { ...st.suggestions, [key]: { ...st.suggestions[key], handled: true } } })); scheduleWorkspaceSave(); }
  // Kept here too: a quick turn can end (and drop it from taskChats) before the request returns.
  const info = { key, agent };
  taskChats.set(clientTaskId, info);
  try {
    const r = await inTurn(key, async () => {
      await saveWorkspaceAwait();
      if (item.gone) return null;
      const pendingKey = !sessionId ? ((getState().chats[key] || {}).pendingKey || null) : null;
      return item.goalObjective
        ? api.post('/api/agents/goal', { agent, action: 'set', objective: item.goalObjective, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId, fresh, paper: item.paper, settings, clientTaskId }, sendOpts(clientTaskId))
        : api.post('/api/agents/send', {
          agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId, fresh, pendingKey, paper: item.paper, draftId: item.draftId, settings, clientTaskId,
        }, sendOpts(clientTaskId));
    });
    if (!r) {
      // Another device is sending this draft, or has: it comes from there.
      taskChats.delete(clientTaskId);
      updateIn('chats', info.key, (c) => ({ ...(c || {}), running: ((c && c.messages) || []).some((m) => m.live), messages: ((c && c.messages) || []).filter((m) => m.id !== userMsg.id) }));
      endIfBlank(info.key);
      return true;
    }
    // The agent took the message: the draft and its attachments are released.
    if (item.draftId) releaseDraft(item.draftId);
    closeInUse(key); // (free again)
    if (getState().repo?.path !== s.repo.path || getState().repo?.directoryOnly !== s.repo.directoryOnly) { taskChats.delete(clientTaskId); return true; }
    const live = taskChats.has(clientTaskId);
    taskChats.delete(clientTaskId);
    if (r.task && live) taskChats.set(r.task.id, info);
    const details = { ...r.details, text: item.text, images: (item.images || []).map((p) => p.name), locations: item.locations || [] };
    updateIn('chats', info.key, (c) => ({
      ...(c || {}),
      details: { ...((c && c.details) || {}), [item.text || '']: details },
      messages: ((c && c.messages) || []).map((m) => (m.id === userMsg.id ? { ...m, pending: false, details, at: (r.task && r.task.startedAt) || m.at } : m)),
    }));
    if (r.sessionId && !sessionId) {
      // Codex returns the thread id immediately.
      nameConversation(info, agent, r.sessionId);
    }
    return true;
  } catch (e) {
    taskChats.delete(clientTaskId);
    if (getState().repo?.path !== s.repo.path || getState().repo?.directoryOnly !== s.repo.directoryOnly) return false;
    updateIn('chats', info.key, (c) => ({ ...(c || {}), running: false, messages: ((c && c.messages) || []).filter((m) => m.id !== userMsg.id) }));
    endIfBlank(info.key);
    if (!refusedInUse(agent, sessionId, e, { draftId: item.draftId, again: () => deliver(agent, key, item) })) { if (item.draftId) setDraftInUse(item.draftId, null); errorToast(e); }
    failed(e);
    return false;
  }
}

function patchQueued(key, id, patch) {
  updateIn('chats', key, (c) => (c ? { ...c, queue: (c.queue || []).map((q) => (q.id === id ? { ...q, ...patch } : q)) } : c));
}

/**
 * A queued message's ×: it leaves the queue and its draft comes back as a
 * selected tab (the selected empty draft gives way). The running reply and
 * the rest of the queue are unaffected. Not for a message the agent is
 * already taking (Steer in progress).
 */
export async function unqueueToDraft(key, id) {
  const item = await takeFromQueue(key, id);
  if (!item) return false;
  // A saved draft comes back as it was; the server's own messages (a continuation, a refused message) as text.
  if (item.draftId && storeOf().drafts[item.draftId]) restoreDraftTab(item.draftId);
  else newDraftWithText(item.text || '');
  focusInput();
  return true;
}
/** Remove a queued message: like a closed draft, Reopen closed tab brings it back. */
export async function removeQueued(key, id) {
  const item = await takeFromQueue(key, id);
  if (!item) return false;
  if (item.draftId && storeOf().drafts[item.draftId]) discardDraft(item.draftId);
  return true;
}
/** Out of the server's queue: the message, or null (it goes to the agent right now, or the server can't be reached). */
async function takeFromQueue(key, id) {
  const c = getState().chats[key];
  const item = c && (c.queue || []).find((q) => q.id === id);
  if (!item || item.status === 'steering') return null;
  const agent = key.slice(0, key.indexOf(':'));
  const s = getState();
  try {
    const r = await inTurn(key, () => api.post('/api/agents/queue', { action: 'remove', agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, key: queueKeyOf(key), id }));
    if (!r.item) return null;
  } catch (e) { errorToast(e); return null; }
  updateIn('chats', keyNow(key), (cc) => (cc ? { ...cc, queue: (cc.queue || []).filter((q) => q.id !== id) } : cc));
  endIfBlank(keyNow(key));
  return item;
}
/** What the server calls the queue of a chat. */
const queueKeyOf = (key) => (getState().chats[keyNow(key)] || {}).queueKey || keyNow(key);

/**
 * A queued message whose images `ids` could not be uploaded goes out without
 * them (update39): they leave its draft, and it is sent as soon as its others are in.
 */
export async function sendWithoutImages(key, id, ids) {
  const c = getState().chats[key];
  const item = c && (c.queue || []).find((q) => q.id === id);
  if (!item || !storeOf().drafts[item.draftId]) return;
  for (const x of ids) cancelUpload(x);
  deleteElements(ids);
  // Nothing else in it: nothing to send.
  if (isDraftEmpty(item.draftId)) { await removeQueued(key, id); return; }
  const preview = draftMessagePreview(item.draftId);
  await saveWorkspaceAwait().catch(() => {});
  await queueAction(key.slice(0, key.indexOf(':')), key, 'without', { id, without: ids, text: preview.text, images: preview.images });
}
/** A queued message's images that failed or whose page is gone, for its conversation when another one, or something else, is shown. */
function noticeLostImages(conv, key, before) {
  for (const i of conv.items) {
    if (!Object.keys(i.lost || {}).length || before.some((q) => q.id === i.id && Object.keys(q.lost || {}).length)) continue;
    noticeUnsent({ agent: conv.agent, conversation: conv.sessionId || conv.fresh, repo: getState().repo });
  }
}
/** "A message was not sent": unless its conversation is what the user looks at; Show leads to it, also in another repository. */
export function noticeUnsent({ agent, conversation, repo, audio = false }) {
  const s = getState();
  const same = s.repo && s.repo.path === repo.path;
  if (same && s.activity === agent && shownConversation(agent, s) === conversation && (!s.mobile || s.mobileDrawer)) return;
  if ((s.toasts || []).some((x) => x.unsent === conversation)) return;
  const id = toast(t(audio ? 'A message to {a} was not sent: its recording could not be uploaded.' : 'A message to {a} was not sent: an image is missing.', { a: agentName(agent) }), 'error', 30_000, {
    unsent: conversation,
    action: {
      name: 'show-unsent', label: t('Show'), onClick: async () => {
        dismissToast(id);
        if (!getState().repo || getState().repo.path !== repo.path) await (repo.directoryOnly ? openDirectoryWorkspace(repo.path, agent) : openRepo(repo.path));
        const now = getState();
        setState({ activity: agent, lastAgent: agent, ...(now.mobile ? { mobilePane: 'agent', mobileDrawer: true } : {}) });
        const called = keyNow(chatKey(agent, conversation)).slice(agent.length + 1); // (it may have got its id meanwhile)
        if (shownConversation(agent) !== called) selectConversation(agent, null, called);
      },
    },
  });
}

/** The task id of a new conversation's running first turn (its queue waits for it). */
function runningTaskOf(key) {
  for (const [id, info] of taskChats) if (info.key === key) return id;
  const c = getState().chats[key];
  return (c && c.task && c.task.id) || null;
}
/** The conversation a chat's key names: its id, or null while it has none. */
const currentSessionOfKey = (key, agent) => { const id = key.slice(agent.length + 1); return id === 'new' ? null : startedId(id); };
/** new-… for a new conversation without an id. */
const freshOfKey = (key, agent) => { const id = key.slice(agent.length + 1); return isNewConversation(id) ? id : null; };

/** Queue operations on the server's queue of a chat: retry, force (Force send now), options (hold notices). */
async function queueAction(agent, key, action, extra = {}) {
  const s = getState();
  try {
    return await inTurn(key, () => api.post('/api/agents/queue', { action, agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, key: queueKeyOf(key), ...extra }));
  } catch (e) { errorToast(e); return null; }
}

/** Send a queued message that failed to send, now that the conversation is idle. */
export function retryQueued(agent, key, id) { return queueAction(agent, key, 'retry', { id }); }

/** Force send now: the queue's head goes out at once, whatever the hold says. */
export function forceSendQueue(agent, key) { return queueAction(agent, key, 'force'); }

/** A hold's own notices: { notifyStart, notifyFinish }. */
export function setHoldNotices(agent, key, patch) {
  updateIn('chats', key, (c) => (c && c.hold ? { ...c, hold: { ...c.hold, ...patch } } : c));
  return queueAction(agent, key, 'options', patch);
}

/** The server's queue of a conversation changed (or was sent from): this page shows the same. renamedFrom: its key before it had an id. */
function applyQueue(conv, { renamedFrom = null } = {}) {
  if (renamedFrom && getState().chats[renamedFrom]) nameConversation({ key: renamedFrom }, conv.agent, conv.sessionId);
  const key = chatKey(conv.agent, conv.sessionId || conv.fresh);
  const before = getState().chats[key];
  if (!conv.sessionId && !before && !conv.items.length && !conv.hold) return; // (nothing left of it)
  updateIn('chats', key, (c) => ({ ...(c || {}), queueKey: conv.key, hold: conv.hold || null, starting: !!conv.starting,
    // (One this page is adding right now stays until the server has it.)
    queue: [...conv.items, ...((c && c.queue) || []).filter((q) => q.adding && !conv.items.some((i) => i.id === q.id))] }));
  endIfBlank(key);
  noticeLostImages(conv, key, (before && before.queue) || []);
}

const withSent = (messages, sent) => {
  const i = sent.task ? messages.findIndex((m) => m.role === 'user' && m.task === sent.task) : -1;
  return i < 0 ? [...messages, sent] : messages.map((m, k) => (k === i ? { ...sent, id: m.id } : m));
};

/** The server sent a queued message: it shows as the conversation's next message. */
function applyQueueSent(msg) {
  const from = msg.fresh ? chatKey(msg.agent, msg.fresh) : null;
  if (from && msg.sessionId && getState().chats[from]) nameConversation({ key: from }, msg.agent, msg.sessionId);
  const key = msg.sessionId ? chatKey(msg.agent, msg.sessionId) : from;
  if (msg.taskId) taskChats.set(msg.taskId, { key, agent: msg.agent });
  const it = msg.item || {};
  updateIn('chats', key, (c) => ({
    ...(c || {}),
    queue: ((c && c.queue) || []).filter((q) => q.id !== it.id),
    // (The turn may have started, with its message, before this.)
    messages: withSent((c && c.messages) || [], { id: newId('u'), role: 'user', text: it.text || '', images: it.images || [], at: msg.at, task: msg.taskId || null }),
    running: true, starting: false, suggestion: null, typedSince: true,
  }));
  imagesIn((it.images || []).map((x) => x.id));
  if (it.draftId) setTimeout(() => releaseDraft(it.draftId), 0);
}

/**
 * Steer: deliver a queued message to the running turn now. Codex takes it
 * through turn/steer; Claude Code confirms it by echoing it back (shown when
 * it does). On failure the message stays queued with the reason.
 */
export async function steerQueued(agent, key, id) {
  const c = getState().chats[key];
  const item = c && (c.queue || []).find((q) => q.id === id);
  if (!item || item.status === 'steering') return;
  const sessionId = currentSessionOfKey(key, agent);
  if (!sessionId) { patchQueued(key, id, { status: 'steerFailed', error: t('Steering is available once the conversation has started.') }); return; }
  patchQueued(key, id, { status: 'steering', error: null });
  const s = getState();
  const here = chatsHere();
  try {
    await saveWorkspaceAwait();
    await api.post('/api/agents/steer', { agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId, draftId: item.draftId, clientId: id });
  } catch (e) {
    const k = chatKey(agent, sessionId);
    const still = ((getState().chats[k] || {}).queue || []).some((q) => q.id === id);
    if (still) patchQueued(k, id, { status: 'steerFailed', error: t('Steer failed: {e}', { e: e.message }) });
  }
}

// ---------------------------------------------------------------------------
// Rewriting sent messages (pencil), Retry, Branch conversation, /btw.

const nativeUserId = (agent, m) => (agent === 'antigravity' ? null : agent === 'codex' ? (m.turnId ? { turnId: m.turnId } : null) : (m.id && /^[0-9a-f-]{36}$/i.test(m.id) ? { messageUuid: m.id } : null));

/** A sent user message with its native target id, read from native history when the live view lacks it. */
async function nativeMessage(agent, sessionId, msg) {
  if (nativeUserId(agent, msg)) return { msg, history: null };
  const key = chatKey(agent, sessionId);
  const live = ((getState().chats[key] || {}).messages || []).filter((m) => m.role === 'user' && !m.steered);
  const idx = live.findIndex((m) => m.id === msg.id);
  const r = await api.get('/api/agents/session', { agent, id: sessionId });
  const users = (r.messages || []).filter((m) => m.role === 'user' && !m.steered);
  const byText = users.filter((m) => (m.text || '') === (msg.text || ''));
  // A message of a batch knows its position in the whole conversation.
  const bySeq = msg.seq != null ? (r.messages || [])[msg.seq] : null;
  const found = bySeq && bySeq.role === 'user' && (bySeq.text || '') === (msg.text || '') ? bySeq
    : (idx >= 0 && users[idx] && (users[idx].text || '') === (msg.text || '')) ? users[idx] : byText.length ? byText[byText.length - 1] : null;
  return { msg: found, history: r };
}

/** A recording of a sent message that its conversation no longer has: the message can't be sent again without it. */
const recordingLost = (m) => (m.parts || []).some((p) => p.type === 'audio' && p.unavailable);
const sayRecordingLost = () => toast(t('A recording of this message is no longer kept, so the message can’t be sent again.'), 'error', 8000);

/**
 * Pencil on a sent message: its Markdown, images and recordings become a draft (a new
 * tab when the selected draft has content) bound to the agent, conversation
 * and native target. The running task goes on; Send rewrites the
 * conversation from that message.
 */
export async function editSentMessage({ agent, sessionId, msg }) {
  let found;
  const here = chatsHere();
  try { found = await nativeMessage(agent, sessionId, msg); } catch (e) { errorToast(e); return; }
  if (!here()) return;
  const m = found.msg;
  const target = m && nativeUserId(agent, m);
  if (!target) { toast(t('This message cannot be edited: its native id is not in the conversation history.'), 'error', 6000); return; }
  if (recordingLost(m)) { sayRecordingLost(); return; }
  let withinTurn = false;
  if (agent === 'codex') {
    const hist = found.history ? found.history.messages : (getState().chats[chatKey(agent, sessionId)] || {}).messages || [];
    const sameTurn = hist.filter((x) => x.role === 'user' && x.turnId === m.turnId);
    withinTurn = sameTurn.length > 1 && sameTurn[0].id !== m.id;
  }
  let did = activeDraftId();
  if (!isDraftEmpty(did)) { did = newBlankDraft({ focus: false }); if (!did) return; }
  setPromptText(m.text || '', did);
  // In the order they stand in; the server takes those it can name from the conversation itself.
  const attached = (m.parts || []).some((x) => isAttachment(x.type)) ? m.parts.filter((x) => isAttachment(x.type)) : m.images || [];
  const items = [];
  for (const x of attached) {
    if (x.type !== 'audio' && !x.data && x.url) {
      try { const b = await (await fetch(pictureSrc(x))).blob(); items.push({ file: new File([b], x.name || 'image.png', { type: b.type || x.mime || 'image/png' }) }); } catch { /* unavailable */ }
    } else if (x.type !== 'audio' && x.data) {
      const bin = Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0));
      items.push({ file: new File([bin], x.name || `image.${(x.mime || 'image/png').split('/')[1]}`, { type: x.mime || 'image/png' }) });
    } else if (x.type === 'audio') items.push({ sent: { agent, sessionId, of: { ...x, sha: contentOf(x) } } });
  }
  if (!here()) return;
  if (items.length) await addImages({ draftId: did }, { items }); // (one that fails stays there and says why)
  if (!here()) return;
  setDraftBinding(did, { agent, sessionId, target, withinTurn, msgId: m.id });
  writeStore((st) => ({ ...st, active: did }));
  setState({ activity: agent, lastAgent: agent });
}

/** The pencil binding of a draft (or null). */
export const draftBinding = (id, s = getState()) => (storeOf(s).drafts[id] || {}).rewind || null;

/** Set or clear (null) the pencil binding of a draft. */
export function setDraftBinding(id, binding) {
  writeStore((st) => {
    const d = st.drafts[id];
    if (!d) return null;
    const { rewind, ...rest } = d;
    return { ...st, drafts: { ...st.drafts, [id]: binding ? { ...rest, rewind: binding } : rest } };
  });
}

/** Locally drop a message and everything after it (the native history was rewound). */
function truncateChat(key, fromId) {
  updateIn('chats', key, (c) => {
    if (!c || !c.messages) return c;
    const i = c.messages.findIndex((m) => m.id === fromId || m.turnId === fromId);
    return i < 0 ? c : { ...c, messages: c.messages.slice(0, i) };
  });
}

const turnOf = (m) => m.turnId || m.id;
/**
 * The rewound conversation with its new message, once: a quick reply may have
 * brought the history that holds it before the server's answer came. before:
 * the turns shown when it was sent; started: the live connection has told of
 * its turn, and tells when it ends.
 */
function showRewritten(key, before, fromId, msg, started) {
  updateIn('chats', key, (c) => {
    const messages = (c && c.messages) || [];
    const i = messages.findIndex((m) => m.id === fromId || m.turnId === fromId);
    const last = messages.filter((m) => m.role === 'user' && !m.steered).at(-1);
    const there = i < 0 && !!last && last.seq != null && !before.has(turnOf(last));
    return { ...(c || {}), messages: there ? messages : [...(i < 0 ? messages : messages.slice(0, i)), msg], running: started ? !!(c && c.running) : true };
  });
}

/**
 * Send a bound draft: rewind the conversation before the target message
 * (interrupting a running reply), then submit the revision there. A refusal
 * keeps the draft and its binding; when the rewind succeeded but the
 * submission failed, the binding remembers it and Send retries the
 * submission only.
 */
async function sendRewrite({ agent, tab, did, binding }) {
  const s = getState();
  const key = chatKey(agent, binding.sessionId);
  if (binding.rewound) return null; // ordinary send to the rewound conversation
  if (binding.withinTurn) {
    const ok = await confirmDialog(t('Codex rewinds whole turns'), t('This message was a follow-up inside a turn. Codex can only rewind the whole turn: sending removes that turn, including the message that started it, and every later message. Continue?'), { okLabel: t('Rewind the turn') });
    if (!ok) return false;
  }
  labelReplies(did, { agent, sessionId: binding.sessionId });
  const preview = draftMessagePreview(did);
  const clientTaskId = newId('task');
  const here = chatsHere();
  const item = followDraft({ draftId: did, images: preview.images });
  takeOutDraft(did);
  const before = new Set((((s.chats[key] || {}).messages) || []).map(turnOf));
  taskChats.set(clientTaskId, { key, agent });
  updateIn('chats', key, (c) => ({ ...(c || {}), rewriting: true })); // (what is sent meanwhile waits behind it)
  let res;
  try {
    await saveWorkspaceAwait();
    if (item.gone) { taskChats.delete(clientTaskId); updateIn('chats', key, (c) => ({ ...(c || {}), rewriting: false })); return true; }
    res = await api.post('/api/agents/rewind-send', {
      agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId: binding.sessionId,
      // How many sent messages this view shows: native history must not hold later unseen ones.
      target: { ...binding.target, seenUserCount: (((s.chats[key] || {}).messages) || []).filter((m) => m.role === 'user').length },
      draftId: item.draftId, settings: agentSettingsFor(agent, binding.sessionId), clientTaskId,
    }, sendOpts(clientTaskId));
  } catch (e) {
    taskChats.delete(clientTaskId);
    if (!here()) { errorToast(e); return false; }
    updateIn('chats', key, (c) => ({ ...(c || {}), rewriting: false }));
    const stage = (e.data && e.data.stage) || (e.status ? 'rewind' : 'unknown');
    did = item.draftId;
    if (isDraftGone(e)) restoreRefused(did, item.snap); else restoreDraftTab(did);
    if (stage === 'send') {
      setDraftBinding(did, { ...binding, rewound: true });
      truncateChat(key, binding.target.turnId || binding.msgId);
      toast(t('Conversation rewound. Revision not sent.'), 'error', 8000);
      // Claude Code records the rewind just after answering: read history a moment later.
      setTimeout(() => here() && loadChat(agent, binding.sessionId, { silent: true }), 1000);
    } else if (stage === 'unknown') {
      // The outcome is uncertain: compare with native history before anything is repeated.
      await reconcileRewrite(agent, did, binding, preview.text);
    } else if (!refusedInUse(agent, binding.sessionId, e, { draftId: did })) errorToast(e);
    return false;
  } finally { unfollow(item); }
  releaseDraft(item.draftId);
  if (!here()) { taskChats.delete(clientTaskId); return true; }
  const userMsg = { id: newId('u'), role: 'user', text: preview.text || '', images: item.images, pending: false, at: (res.task && res.task.startedAt) || Date.now(), details: res.details };
  showRewritten(key, before, binding.target.turnId || binding.msgId, userMsg, startedTasks.has(clientTaskId));
  updateIn('chats', key, (c) => ({ ...(c || {}), rewriting: false, suggestion: null }));
  if (res.task) { taskChats.set(res.task.id, taskChats.get(clientTaskId)); taskChats.delete(clientTaskId); }
  setState((st) => ({ conversations: withConversation(st.conversations, agent, binding.sessionId) }));
  return true;
}

/** After a lost connection: decide from native history whether the rewind and the submission happened. */
async function reconcileRewrite(agent, did, binding, text) {
  const here = chatsHere();
  try {
    const r = await api.get('/api/agents/session', { agent, id: binding.sessionId });
    if (!here()) return;
    const msgs = r.messages || [];
    const stillThere = msgs.some((m) => m.role === 'user' && (agent === 'codex' ? m.turnId === binding.target.turnId : m.id === binding.target.messageUuid));
    if (stillThere) { toast(t('The connection was lost before the rewind; nothing changed. Send again to retry.'), 'error', 8000); return; }
    const last = [...msgs].reverse().find((m) => m.role === 'user');
    if (last && (last.text || '') === (text || '')) { releaseDraft(did); loadChat(agent, binding.sessionId); toast(t('The revision was sent.')); return; }
    setDraftBinding(did, { ...binding, rewound: true });
    loadChat(agent, binding.sessionId);
    toast(t('Conversation rewound. Revision not sent.'), 'error', 8000);
  } catch {
    toast(t('The outcome could not be established. The draft is kept; check the conversation before sending again.'), 'error', 10000);
  }
}

/** Retry a reply: rewind to its turn and resend the turn's original input with the chosen model and effort. */
export async function retryReply({ agent, sessionId, msgId, settings }) {
  const s = getState();
  const key = chatKey(agent, sessionId);
  const msgs = ((s.chats[key] || {}).messages) || [];
  const i = msgs.findIndex((m) => m.id === msgId);
  const userLive = i > 0 ? [...msgs.slice(0, i)].reverse().find((m) => m.role === 'user' && !m.steered) : null;
  if (!userLive) { toast(t('The message of this reply is not available'), 'error'); return; }
  let found;
  const here = chatsHere();
  try { found = await nativeMessage(agent, sessionId, userLive); } catch (e) { errorToast(e); return; }
  if (!here()) return;
  const target = found.msg && nativeUserId(agent, found.msg);
  if (!target) { toast(t('This reply cannot be retried: its turn has no native id.'), 'error', 6000); return; }
  const merged = { ...agentSettingsFor(agent, sessionId), ...Object.fromEntries(Object.entries(settings).filter(([, v]) => v)) };
  const before = new Set((((getState().chats[key] || {}).messages) || []).map(turnOf));
  const clientTaskId = newId('task');
  taskChats.set(clientTaskId, { key, agent });
  try {
    const r = await api.post('/api/agents/rewind-send', { agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId, target, settings: merged, clientTaskId }, sendOpts(clientTaskId));
    if (!here()) { taskChats.delete(clientTaskId); return; }
    const { seq, ...again } = userLive; // (not of the history read before)
    showRewritten(key, before, userLive.id, { ...again, pending: false, at: (r.task && r.task.startedAt) || Date.now() }, startedTasks.has(clientTaskId));
    if (r.task) { taskChats.set(r.task.id, taskChats.get(clientTaskId)); taskChats.delete(clientTaskId); }
  } catch (e) {
    taskChats.delete(clientTaskId);
    if (!here()) errorToast(e);
    else if (e.data && e.data.code === 'recording-gone') sayRecordingLost();
    else if (e.data && e.data.stage === 'send') { loadChat(agent, sessionId); toast(t('Conversation rewound. The reply was not regenerated: {e}', { e: e.message }), 'error', 8000); }
    else if (!refusedInUse(agent, sessionId, e, { again: () => retryReply({ agent, sessionId, msgId, settings }) })) errorToast(e);
  }
}

/** Branch conversation at a reply: a new conversation with the history through it; the original stays. */
export async function branchAtReply({ agent, sessionId, msg }) {
  const s = getState();
  const key = chatKey(agent, sessionId);
  const here = chatsHere();
  const msgs = ((s.chats[key] || {}).messages) || [];
  let at = null;
  let hist = msgs;
  if (agent === 'codex') {
    let turnId = msg.turnId || (msg.items.find((it) => it.turnId) || {}).turnId;
    if (!turnId) {
      const r = await api.get('/api/agents/session', { agent, id: sessionId });
      hist = r.messages || [];
      const n = msgs.filter((m) => m.role === 'assistant').indexOf(msg);
      const a = hist.filter((m) => m.role === 'assistant')[n];
      turnId = a && a.turnId;
    }
    if (turnId) at = { turnId };
  } else {
    let uuid = [...msg.items].reverse().find((it) => it.uuid)?.uuid;
    if (!uuid) {
      const r = await api.get('/api/agents/session', { agent, id: sessionId });
      hist = r.messages || [];
      const n = msgs.filter((m) => m.role === 'assistant').indexOf(msg);
      const a = hist.filter((m) => m.role === 'assistant')[n];
      uuid = a && [...a.items].reverse().find((it) => it.uuid)?.uuid;
    }
    if (uuid) at = { uuid };
  }
  if (!here()) return;
  if (!at) { toast(t('This reply cannot be branched: its native id is not known.'), 'error', 6000); return; }
  try {
    const r = await api.post('/api/agents/branch', { agent, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId, at });
    if (!here()) return;
    const tab = activeTab();
    if (r.sessionId) { selectConversation(agent, tab, r.sessionId); toast(t('Branched into a new conversation')); return; }
    // Claude Code: the branch starts with its first message; its history shows the copy through this reply.
    const i = msgs.indexOf(msg);
    newConversation(agent, tab);
    updateIn('chats', chatKey(agent, null), () => ({ messages: msgs.slice(0, i + 1).map((m) => ({ ...m, branchedFrom: sessionId })), pendingKey: r.pendingKey, branchOf: sessionId }));
    toast(t('Branched: your next message starts the new conversation'));
  } catch (e) { errorToast(e); }
}

/** /btw: ask Claude Code about the running conversation; the answer is shown apart and kept out of its history. */
export async function askSideQuestion(agent, sessionId, question, { draftId = null } = {}) {
  const key = chatKey(agent, sessionId);
  updateIn('chats', key, (c) => ({ ...(c || {}), btw: { question, status: 'asking', at: Date.now() } }));
  const here = chatsHere();
  const item = followDraft({ draftId });
  if (draftId) takeOutDraft(draftId);
  try {
    const r = await api.post('/api/agents/btw', { agent, sessionId, question });
    if (draftId) releaseDraft(item.draftId);
    if (!here()) return;
    const a = r.answer || {};
    const text = typeof a === 'string' ? a : a.answer || a.text || a.response || a.result || JSON.stringify(a);
    updateIn('chats', key, (c) => ({ ...(c || {}), btw: { question, status: 'answered', answer: text } }));
  } catch (e) {
    if (!here()) { errorToast(e); return; }
    if (draftId) restoreDraftTab(item.draftId);
    updateIn('chats', key, (c) => ({ ...(c || {}), btw: { question, status: 'error', error: e.message } }));
  } finally { unfollow(item); }
}

export const dismissSideQuestion = (agent, sessionId) => updateIn('chats', chatKey(agent, sessionId), (c) => (c ? { ...c, btw: null } : c));

/** Answer one request. Returns null, or why it could not be sent (it still waits). */
export async function respondApproval(agent, sessionId, requestId, decision, answers) {
  const here = chatsHere();
  try {
    const r = await api.post('/api/agents/approval', { agent, sessionId, requestId, decision, answers });
    // Answered elsewhere, or its turn ended.
    if (r && r.ok === false) toast(t('This request is no longer waiting.'));
  } catch (e) { return e.message; }
  if (here()) updateIn('chats', keyNow(chatKey(agent, sessionId)), (c) => ({ ...(c || {}), approvals: ((c && c.approvals) || []).filter((a) => a.requestId !== requestId) }));
  return null;
}

/**
 * Stop: the whole ongoing execution, goal turns included. The server answers
 * once the agent has stopped and will not continue by itself; the result
 * says what happened to the goal (Codex pauses it; Claude Code keeps it set,
 * idle until the next message).
 */
export async function stopAgent(agent, sessionId) {
  const key = chatKey(agent, sessionId);
  if ((getState().chats[key] || {}).stopping) return;
  const here = chatsHere();
  updateIn('chats', key, (c) => ({ ...(c || {}), stopping: true }));
  try {
    // (After the message that is just being sent: before it, there is nothing to stop yet.)
    const r = await inTurn(key, () => api.post('/api/agents/stop', { agent, sessionId: shownIdOf(keyNow(key)) }));
    const g = r.goal;
    toast(g && g.status === 'paused' && agent === 'codex' ? t('Stopped. The goal is paused; resume it from the Goal menu.')
      : g && g.status === 'active' && agent === 'claude' ? t('Stopped. The goal stays set; your next message continues it.')
        : t('Stopped.'), 'info');
  } catch (e) {
    toast(t('Could not stop {a}: {e}', { a: agentName(agent), e: e.message }), 'error', 10000);
  } finally {
    if (here()) updateIn('chats', keyNow(key), (c) => ({ ...(c || {}), stopping: false }));
  }
}

/** Read the conversation's goal from its native record. */
export async function refreshGoal(agent, sessionId) {
  if (!sessionId) return null;
  const here = chatsHere();
  try {
    const r = await api.get('/api/agents/goal', { agent, sessionId });
    if (here()) updateIn('chats', chatKey(agent, sessionId), (c) => ({ ...(c || {}), goal: r.goal || null }));
    return r.goal;
  } catch (e) { errorToast(e); return null; }
}

/**
 * A native goal operation: Codex set / edit / pause / resume / clear / get;
 * Claude Code get (/goal) and clear (/goal clear). Setting a Claude Code goal
 * is its /goal message (setGoalMessage).
 */
export async function goalAction(agent, action, objective = '') {
  const s = getState();
  const shown = shownConversation(agent);
  const sessionId = startedId(shown);
  const tab = activeTab();
  const here = chatsHere();
  try {
    const r = await api.post('/api/agents/goal', {
      agent, action, objective, repo: s.repo.path, directoryOnly: s.repo.directoryOnly, sessionId, fresh: sessionId ? null : shown, settings: agentSettingsFor(agent, shown),
      paper: tab && tab.type === 'paper' ? tab.root : null,
    });
    if (!here()) return r.goal;
    const sid = r.sessionId || sessionId;
    if (sid && !sessionId && shown) nameConversation({ key: chatKey(agent, shown) }, agent, sid);
    else if (sid && !sessionId) selectConversation(agent, tab, sid);
    if (sid) updateIn('chats', chatKey(agent, sid), (c) => ({ ...(c || {}), goal: r.goal || null }));
    if (action === 'clear') toast(t('Goal cleared'), 'info');
    return r.goal;
  } catch (e) {
    const again = () => goalAction(agent, action, objective);
    if (!here() || !refusedInUse(agent, sessionId, e, { again, there: action === 'set' ? again : null })) errorToast(e);
    return undefined;
  }
}

/** Claude Code: set or replace the goal with its /goal message (it starts working at once). */
export async function setGoalMessage(agent, objective) {
  return deliver(agent, chatKey(agent, shownConversation(agent)), { text: `/goal ${objective}`, goalObjective: objective, paper: (activeTab() || {}).type === 'paper' ? activeTab().root : null });
}
