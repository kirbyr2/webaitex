// Tab and view switching shortcuts (Settings → Shortcuts and gestures):
// previous / next tab in the document or draft strip, chosen by the last
// clicked area, and Source / Preview / Split for TeX, Markdown and HTML tabs.
// In the desktop app Ctrl+Tab and Ctrl+Shift+Tab are next and previous tab as
// well (the Control key on macOS too); in a browser they stay the browser's.
// Each press acts once; held-key repeats are ignored.
import { getState } from './store.js';
import { matchesKey, keyBinding } from './prefs.js';
import { lastZone } from './focuszone.js';
import { stepDocumentTab, switchView } from './actions.js';
import { hasReturn, swapReturn } from './returnpos.js';
import { stepDraftTab } from './drafts.js';
import { tabSourceFile, undoFile, redoFile } from './edithistory.js';
import { noteKeyAction } from './desktopmenu.js';
import { desktop } from './desktop.js';

/** The strip the previous / next tab shortcuts move in: drafts while the agent panel has focus. */
export function shortcutStrip(zone = lastZone()) {
  return zone && (zone.kind === 'composer' || zone.kind === 'chat') ? 'drafts' : 'documents';
}

/** The document tab a view shortcut targets: the last clicked pane of a split layout, else the active tab. */
export function targetTab() {
  const s = getState();
  const z = lastZone();
  return (z && z.kind === 'doc' && z.tabId && (s.tabs || []).find((x) => x.id === z.tabId)) || (s.tabs || []).find((x) => x.id === s.activeTabId) || null;
}

const ACTIONS = [
  ['prevTab', () => (shortcutStrip() === 'drafts' ? stepDraftTab(-1) : stepDocumentTab(-1))],
  ['nextTab', () => (shortcutStrip() === 'drafts' ? stepDraftTab(1) : stepDocumentTab(1))],
  ['viewSource', () => { const t = targetTab(); if (t) switchView(t.id, 'source'); }],
  ['viewPreview', () => { const t = targetTab(); if (t) switchView(t.id, 'preview'); }],
  ['viewSplit', () => { const t = targetTab(); if (t) switchView(t.id, 'split'); }],
];

/** Ctrl+Tab → 'nextTab', Ctrl+Shift+Tab → 'prevTab' in the desktop app; else null. */
export function ctrlTabAction(e, inDesktop = !!desktop) {
  if (!inDesktop || e.key !== 'Tab' || !e.ctrlKey || e.altKey || e.metaKey) return null;
  return e.shiftKey ? 'prevTab' : 'nextTab';
}

/** Handle a keydown (window, capture phase); returns true when it was one of these shortcuts. */
export function tabViewShortcut(e) {
  if (e.isComposing) return false;
  const fixed = ctrlTabAction(e);
  for (const [id, run] of ACTIONS) {
    if (fixed === id) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) { noteKeyAction(id); run(); }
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
