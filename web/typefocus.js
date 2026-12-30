// Typing while reading goes to the Prompt, and Tab accepts the suggestion
// (update38 §11). Desktop only, with the conversation's agent panel in view.
//
// A printable key pressed while a document, the chat or an empty part of the
// workspace has the focus moves there with its character; every other key
// (arrows, Page Down, Space, Enter, Backspace, shortcuts) does what it did.
//
// An input method works only in a text field that has the focus before the
// key: moving there with the key would lose the first letter of a Pinyin
// word. In a browser that uses one, a hidden field over the Prompt (the
// catcher) has the focus while nothing else does. A composition begun there
// shows in the Prompt's place, with its text, and becomes the draft's when it
// ends. Any key that isn't text goes back to what was being read, before
// anything else sees it.
import { getState, subscribe } from './store.js';

const prompts = new Map(); // agent → { accept() or null (no suggestion), text(), setText(text), draftId() } of its open panel
/** Whether a key pressed on this element is typed into it. */
export const typingIn = (el) => el instanceof Element && !isCatcher(el) && !!el.closest(EDITABLE);
/** Whether a dialog, a menu or the like is open over the workspace, with keys of its own. */
export const coveredByOverlay = () => [...document.querySelectorAll(OVER)].some(shown);
/** The agent panel's Prompt. Returns the unregister function. */
export function registerPrompt(agent, api) {
  prompts.set(agent, api);
  return () => { if (prompts.get(agent) === api) prompts.delete(agent); };
}

/** Settings → UI → Automatically focus the Prompt. */
export const autoFocuses = () => (getState().settings || {}).autoFocusPrompt !== false;
const shown = (el) => !!el && el.getClientRects().length > 0;
const EDITABLE = 'input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select, [contenteditable=""], [contenteditable=true], .cm-editor, .xterm';
// Whatever is open over the workspace has its own keys.
const OVER = '.modal-back, .modal, .menu, .context-menu, [role=menu], .popover, .lightbox, .goal-menu, .context-help-pop, .file-preview, .http-warning-dialog';
const CONTROL = 'button, a[href], summary, [role=button], [role=tab], [role=treeitem], [role=menuitem], [role=option], [role=slider], [role=separator]';

/** The Prompt a key may go to now: { agent, api, field }, or null. */
function target() {
  const s = getState();
  if (s.mobile || !s.repo || s.dialog || s.elementDrag || s.elementSelection) return null;
  const api = prompts.get(s.activity);
  const field = api && document.querySelector(`.agent-panel[data-agent="${s.activity}"] .draft-body:not(.big) .general-input`);
  if (!field || !shown(field) || field.readOnly || field.disabled) return null;
  if (coveredByOverlay()) return null;
  return { agent: s.activity, api, field };
}

/** The document that has the focus: this page's, or an HTML preview's. */
function readingDocument() {
  const a = document.activeElement;
  if (a && a.tagName === 'IFRAME') { try { return a.contentDocument; } catch { return null; } }
  return document;
}
const selecting = () => { const d = readingDocument(); const s = d && d.getSelection && d.getSelection(); return !!(s && !s.isCollapsed && String(s)); };
const atEnd = (field) => { field.focus({ preventScroll: true }); try { field.setSelectionRange(field.value.length, field.value.length); } catch { /* hidden */ } };

/** Put the caret at the end of the Prompt, without scrolling anything (a reply has ended: AgentPanel.jsx). */
export function focusPromptAfterReply(agent) {
  if (!autoFocuses() || !document.hasFocus()) return;
  const to = target();
  if (!to || to.agent !== agent || composing || document.activeElement === to.field || selecting()) return;
  atEnd(to.field);
}

// ---------------------------------------------------------------------------
// Keys.

let byKey = false; // the last thing pressed was a key …
let reached = false; // … and what has the focus was reached with one: Tab goes on from there
let buttons = 0; // a mouse button is down: a click, a selection or a drag
const down = new Set(); // keys held
const isText = (e) => e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && (!e.altKey || (e.getModifierState && e.getModifierState('AltGraph')));
const isInputMethod = (e) => e.isComposing || e.keyCode === 229 || e.key === 'Process' || e.key === 'Dead';

/** After every other handler: a key nobody took. */
function onKey(e) {
  if (e.defaultPrevented || e.isComposing || buttons || e.repeat) return;
  const el = e.target instanceof Element ? e.target : null;
  const tab = e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
  if (!tab && !isText(e)) return;
  const to = target();
  if (!to) return;
  if (el && el !== to.field && el.closest(EDITABLE)) return;
  if (selecting() && el !== to.field) return;
  if (tab) {
    if (!to.api.accept || (reached && el && el.closest(CONTROL))) return;
    e.preventDefault();
    to.api.accept();
    return;
  }
  if (el === to.field || !autoFocuses()) return;
  e.preventDefault();
  atEnd(to.field);
  // (The browser's own edit, so that its undo knows it.)
  if (!document.execCommand('insertText', false, e.key)) to.api.setText(to.field.value + e.key);
}

// ---------------------------------------------------------------------------
// The catcher.

const USES_IM = 'webaitex.inputMethod';
let usesInputMethod = null;
function inputMethodUsed() {
  if (usesInputMethod == null) {
    try { usesInputMethod = localStorage.getItem(USES_IM) === '1'; } catch { usesInputMethod = false; }
    if (!usesInputMethod) usesInputMethod = (navigator.languages || [navigator.language || '']).some((l) => /^(zh|ja|ko)\b/i.test(l));
  }
  return usesInputMethod;
}

let catcher = null;
let from = null; // what had the focus before it, or null (the page)
let pressed = null; // where the last press was: Tab goes on from there
let composing = null; // { to, draftId } while a composition runs in it
/** It takes the focus by itself: no sign that the user went anywhere. */
export const isCatcher = (el) => !!catcher && el === catcher;

const COPIED = ['font', 'lineHeight', 'letterSpacing', 'padding', 'border', 'borderRadius', 'textAlign', 'color', 'backgroundColor', 'boxSizing', 'whiteSpace', 'overflowWrap', 'direction'];
/** Over the Prompt and with its text, so that a composition (and its candidates) starts where its text will be. */
function place(to) {
  const r = to.field.getBoundingClientRect();
  const cs = getComputedStyle(to.field);
  for (const k of COPIED) catcher.style[k] = cs[k];
  Object.assign(catcher.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  const text = to.api.text();
  if (catcher.value !== text) catcher.value = text;
  catcher.setSelectionRange(text.length, text.length);
  catcher.scrollTop = catcher.scrollHeight;
}

function finish() {
  const c = composing;
  composing = null;
  catcher.classList.remove('on');
  if (!c) return;
  const text = catcher.value;
  if (c.to.api.draftId() === c.draftId && text !== c.to.api.text()) c.to.api.setText(text);
  requestAnimationFrame(() => { if (document.activeElement === catcher || document.activeElement === document.body) atEnd(c.to.field); });
}

function makeCatcher() {
  catcher = document.createElement('textarea');
  catcher.className = 'type-catcher';
  catcher.tabIndex = -1;
  catcher.setAttribute('aria-hidden', 'true');
  catcher.setAttribute('autocomplete', 'off');
  catcher.spellcheck = false;
  const begin = () => {
    if (composing) return;
    const to = target();
    if (!to) return;
    composing = { to, draftId: to.api.draftId() };
    catcher.classList.add('on');
  };
  catcher.addEventListener('compositionstart', begin);
  catcher.addEventListener('compositionend', () => setTimeout(finish, 0));
  // Punctuation of an input method arrives without a composition; so do the digits and signs that are a view's own keys (an image's zoom).
  catcher.addEventListener('input', (e) => {
    if (e.isComposing) return;
    if (!composing && e.data && !window.dispatchEvent(new CustomEvent('webaitex:typed', { detail: e.data, cancelable: true }))) { const to = target(); if (to) place(to); return; }
    begin(); finish();
  });
  catcher.addEventListener('blur', () => { if (composing) finish(); });
  document.body.appendChild(catcher);
}

/** Give the focus back to what was being read. */
function release() {
  if (document.activeElement !== catcher) return;
  if (from && from.isConnected) from.focus({ preventScroll: true }); else catcher.blur();
}

let queued = false;
function arm() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    if (!inputMethodUsed() || !autoFocuses() || buttons || down.size || composing || !document.hasFocus()) return;
    const to = target();
    const a = document.activeElement;
    if (!to) { if (a === catcher) release(); return; }
    if (a === catcher) { if (catcher.value !== to.api.text()) place(to); return; }
    // The page, a reader's scroller or an HTML preview; a control or a field keeps the focus.
    if (a && a !== document.body && (a.closest(EDITABLE) || a.closest(CONTROL) || a.closest('[role=dialog], .note-popup'))) return;
    if (selecting()) return;
    if (!catcher) makeCatcher();
    from = a && a !== document.body ? a : null;
    place(to);
    catcher.focus({ preventScroll: true });
  }, 0);
}

/** Before every other handler: a key in the catcher that isn't an input method's belongs to what was being read. */
function onCaught(e) {
  if (e.target !== catcher || composing || isInputMethod(e)) return;
  const back = from && from.isConnected ? from : null;
  release();
  if (e.key === 'Tab' && !back && pressed && pressed.isConnected) {
    // Tab goes on from the last press, not from the catcher.
    const had = pressed.getAttribute('tabindex');
    if (had == null) pressed.setAttribute('tabindex', '-1');
    pressed.focus({ preventScroll: true });
    pressed.blur();
    if (had == null) pressed.removeAttribute('tabindex');
  }
  e.stopImmediatePropagation();
  const init = { key: e.key, code: e.code, keyCode: e.keyCode, which: e.which, location: e.location, repeat: e.repeat, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true, composed: true };
  if (!(back || document.body).dispatchEvent(new KeyboardEvent('keydown', init))) e.preventDefault();
}

/** Once, at start; the listeners come first and last. */
export function startTypeFocus() {
  window.addEventListener('keydown', (e) => { onCaught(e); }, true);
  window.addEventListener('keydown', (e) => { byKey = true; if (!isInputMethod(e)) down.add(e.code); }, true);
  window.addEventListener('focusin', (e) => { if (!isCatcher(e.target)) reached = byKey; }, true);
  window.addEventListener('keyup', (e) => { down.delete(e.code); if (e.key === 'Meta') down.clear(); arm(); }, true);
  window.addEventListener('blur', () => { down.clear(); });
  window.addEventListener('focus', arm);
  window.addEventListener('pointerdown', (e) => { byKey = false; buttons = e.buttons || 1; if (e.target instanceof Element) pressed = e.target; }, true);
  for (const n of ['pointerup', 'pointercancel', 'dragend']) window.addEventListener(n, (e) => { buttons = n === 'pointerup' ? e.buttons : 0; arm(); }, true);
  document.addEventListener('focusout', arm);
  document.addEventListener('compositionstart', () => { usesInputMethod = true; try { localStorage.setItem(USES_IM, '1'); } catch { /* storage blocked */ } }, true);
  window.addEventListener('keydown', onKey);
  let last = null;
  subscribe((s = getState()) => { const now = [s.activity, s.repo, s.draftStore, s.contextMenu, s.dialog, s.mobile]; if (last && now.every((x, i) => x === last[i])) return; last = now; arm(); });
}
