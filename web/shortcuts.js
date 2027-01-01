// Tab and view switching shortcuts (Settings → Shortcuts and gestures):
// previous / next document tab, prompt tab and conversation tab (the agent
// panel's), each pair wherever the focus is, and Source / Preview / Split for
// TeX, Markdown and HTML tabs. In the desktop app Ctrl+Tab and Ctrl+Shift+Tab
// switch the tabs that go with the focus (update29): prompt tabs from a
// prompt field, conversation tabs from the conversation tabs or the chat
// history, document tabs anywhere else; another field or a dialog keeps the
// key's default. In a browser they stay the browser's.
// Each press acts once; held-key repeats are ignored.
import { getState } from './store.js';
import { matchesKey, keyBinding } from './prefs.js';
import { lastZone } from './focuszone.js';
import { stepDocumentTab, switchView, stepConversationTab } from './actions.js';
import { hasReturn, swapReturn } from './returnpos.js';
import { stepDraftTab, newDraftTab, reopenDraftTab } from './drafts.js';
import { tabSourceFile, undoFile, redoFile } from './edithistory.js';
import { noteKeyAction } from './desktopmenu.js';
import { desktop } from './desktop.js';
import { recordShortcut } from './recordkey.js';

/** The document tab a view shortcut targets: the last clicked pane of a split layout, else the active tab. */
export function targetTab() {
  const s = getState();
  const z = lastZone();
  return (z && z.kind === 'doc' && z.tabId && (s.tabs || []).find((x) => x.id === z.tabId)) || (s.tabs || []).find((x) => x.id === s.activeTabId) || null;
}

const ACTIONS = [
  ['prevTab', () => stepDocumentTab(-1)],
  ['nextTab', () => stepDocumentTab(1)],
  ['prevPromptTab', () => stepDraftTab(-1)],
  ['nextPromptTab', () => stepDraftTab(1)],
  ['newPromptTab', () => newDraftTab()],
  ['reopenPromptTab', () => reopenDraftTab()],
  ['recordVoice', () => recordShortcut()],
  ['prevConvTab', () => stepConversationTab(-1)],
  ['nextConvTab', () => stepConversationTab(1)],
  ['viewSource', () => { const t = targetTab(); if (t) switchView(t.id, 'source'); }],
  ['viewPreview', () => { const t = targetTab(); if (t) switchView(t.id, 'preview'); }],
  ['viewSplit', () => { const t = targetTab(); if (t) switchView(t.id, 'split'); }],
];

const PROMPT_FIELD = '.general-input, .note-input';
const DIALOG = '[role=dialog]:not(.note-popup), .modal, .dialog, .m-sheet, .settings-panel';
const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * Which tabs Ctrl+Tab switches from the focus (update29): 'prompt' (the agent
 * prompt, a Note card's or popup's question field, the general comment),
 * 'conversation' (the conversation tabs, the chat history, or after a click in
 * it), 'document' (anywhere else: a PDF, a preview, the source editor, the
 * file tree, no clear focus) or null (another field or a dialog: the key's default).
 */
export function ctrlTabTarget(active, zone) {
  const el = active && active.closest ? active : null;
  if (el && el.closest(PROMPT_FIELD)) return 'prompt';
  if (el && el.closest('.conv-tabs, .messages-wrap')) return 'conversation';
  if (el && el.closest(DIALOG)) return null;
  if (el && el.closest(FIELD) && !el.closest('.cm-editor')) return null;
  if (zone && zone.kind === 'chat') return 'conversation';
  return 'document';
}

const CTRL_TAB = { prompt: ['prevPromptTab', 'nextPromptTab'], conversation: ['prevConvTab', 'nextConvTab'], document: ['prevTab', 'nextTab'] };

/** Ctrl+Tab / Ctrl+Shift+Tab in the desktop app: the next / previous tab of the focus's kind (an action id); else null. */
export function ctrlTabAction(e, inDesktop = !!desktop, active = typeof document !== 'undefined' ? document.activeElement : null, zone = lastZone()) {
  if (!inDesktop || e.key !== 'Tab' || !e.ctrlKey || e.altKey || e.metaKey) return null;
  const kind = ctrlTabTarget(active, zone);
  return kind ? CTRL_TAB[kind][e.shiftKey ? 0 : 1] : null;
}

/** Prompt tabs switched from a prompt field: the focus goes to the same kind of field of the new draft. */
function stepPromptFrom(field, dir) {
  const card = !!(field && field.closest && field.closest('.note-card'));
  stepDraftTab(dir);
  requestAnimationFrame(() => {
    const panel = document.querySelector(`.agent-panel[data-agent="${getState().activity}"]`) || document;
    const el = (card && panel.querySelector('.note-card .note-input')) || panel.querySelector('.draft .general-input');
    if (el) { el.focus(); if (el.setSelectionRange) el.setSelectionRange(el.value.length, el.value.length); }
  });
}

/** Handle a keydown (window, capture phase); returns true when it was one of these shortcuts. */
export function tabViewShortcut(e) {
  if (e.isComposing) return false;
  const fixed = ctrlTabAction(e);
  for (const [id, run] of ACTIONS) {
    if (fixed === id) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        noteKeyAction(id);
        if (id === 'prevPromptTab' || id === 'nextPromptTab') stepPromptFrom(document.activeElement, id === 'nextPromptTab' ? 1 : -1);
        else run();
      }
      return true;
    }
  }
  for (const [id, run] of ACTIONS) {
    if (!matchesKey(e, keyBinding(id))) continue;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) { noteKeyAction(id); run(); }
    return true;
  }
  return false;
}

/**
 * Keys pressed inside a same-origin preview frame (HTML preview) never reach
 * the app's window listeners: re-dispatch them there, so the app shortcuts
 * (tabs, views, undo, full screen…) work after a click in the frame.
 */
export function forwardFrameKey(e) {
  if (e.defaultPrevented) return;
  const ev = new KeyboardEvent('keydown', {
    key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
    repeat: e.repeat, isComposing: e.isComposing, bubbles: true, cancelable: true,
  });
  window.dispatchEvent(ev);
  if (ev.defaultPrevented) e.preventDefault();
}
/** The same for the mouse's Back and Forward buttons, which the desktop app leaves to the page (desktopmenu.js). */
export function forwardFrameButton(e) {
  if (e.button !== 3 && e.button !== 4) return;
  const ev = new MouseEvent('mouseup', { button: e.button, bubbles: true, cancelable: true });
  window.dispatchEvent(ev);
  if (ev.defaultPrevented) e.preventDefault();
}

/**
 * returnSwap in a PDF (or TeX paper) and a Markdown tab: with focus in the
 * reader or its source editor, swap with the tab's return position. From a
 * source-only view the PDF / preview is shown first. With no saved position
 * the key is left to others (a tab opened from a chat file reference returns
 * to the chat). HTML and DjVu readers handle their own swap.
 */
export function returnSwapShortcut(e) {
  if (e.isComposing || !matchesKey(e, keyBinding('returnSwap'))) return false;
  const z = lastZone();
  if (!z || z.kind !== 'doc') return false;
  const tab = targetTab();
  if (!tab || !['paper', 'pdf', 'markdown'].includes(tab.type) || !hasReturn(tab.id)) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.repeat) return true;
  const sourceOnly = tab.type === 'paper' ? tab.view === 'tex' : tab.type === 'markdown' ? tab.view === 'source' : false;
  swapReturn(tab.id, sourceOnly ? () => switchView(tab.id, 'preview') : null);
  return true;
}

const editableTarget = (el) => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor'));

/**
 * Undo (Mod+Z) and Redo (Mod+Shift+Z; also Ctrl+Y off macOS) for the document
 * last clicked or switched to, from any of its views. Text fields (prompts,
 * Notes, search) keep their own undo; a source editor handles the keys itself
 * through the same entry point (CodeEditor), so each press acts once.
 */
export function undoShortcut(e) {
  if (e.isComposing) return false;
  const which = matchesKey(e, 'Mod+Z') ? 'undo' : matchesKey(e, 'Mod+Shift+Z') || (!/Mac/.test(navigator.platform) && matchesKey(e, 'Mod+Y')) ? 'redo' : null;
  if (!which || editableTarget(e.target) || editableTarget(document.activeElement)) return false;
  const z = lastZone();
  if (z && (z.kind === 'chat' || z.kind === 'composer')) return false;
  const s = getState();
  if (!s.repo) return false;
  const tab = targetTab();
  const file = tabSourceFile(tab);
  if (!file) return false;
  e.preventDefault();
  e.stopPropagation();
  (which === 'undo' ? undoFile : redoFile)(s.repo.path, file);
  return true;
}
