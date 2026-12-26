// The configurable actions (Settings → Keyboard shortcuts) by id, so that a
// key press and a desktop app's menu bar item run the same code. The
// workbench registers the actions it owns (sidebar, full screen, Focus,
// SyncTeX); the tab and view actions live in shortcuts.js. Also: what each
// action applies to right now, which the desktop app's menu shows as enabled
// or disabled items.
import { AGENT_IDS } from '../shared/activity.js';
import { getState } from './store.js';
import { targetTab } from './shortcuts.js';
import { stepDocumentTab, switchView, stepConversationTab } from './actions.js';
import { stepDraftTab, newDraftTab, reopenDraftTab, canReopenDraft } from './drafts.js';
import { hasReturn, swapReturn } from './returnpos.js';
import { printability } from './printdoc.js';
import { printTab } from './print.js';
import { goBack, goForward } from './places.js';
import { desktop } from './desktop.js';

const runners = new Map();
/** A component's action: registerKeyAction('toggleSidebar', fn) → unregister. */
export function registerKeyAction(id, run) {
  runners.set(id, run);
  return () => { if (runners.get(id) === run) runners.delete(id); };
}

const VIEW_TYPES = new Set(['paper', 'markdown', 'html']);
const AGENT_PANELS = new Set(AGENT_IDS);
runners.set('goBack', goBack);
runners.set('goForward', goForward);
runners.set('prevTab', () => stepDocumentTab(-1));
runners.set('nextTab', () => stepDocumentTab(1));
runners.set('prevPromptTab', () => stepDraftTab(-1));
runners.set('nextPromptTab', () => stepDraftTab(1));
runners.set('newPromptTab', () => newDraftTab());
runners.set('reopenPromptTab', () => reopenDraftTab());
runners.set('prevConvTab', () => stepConversationTab(-1));
runners.set('nextConvTab', () => stepConversationTab(1));
for (const [id, view] of [['viewSource', 'source'], ['viewPreview', 'preview'], ['viewSplit', 'split']]) {
  runners.set(id, () => { const t = targetTab(); if (t && VIEW_TYPES.has(t.type)) switchView(t.id, view); });
}
runners.set('print', () => { printTab(targetTab()); });
runners.set('returnSwap', () => { const t = targetTab(); if (t && hasReturn(t.id)) swapReturn(t.id, null); });

/** Run an action (from a key press or a menu item); false when it does not apply here. */
export function runKeyAction(id) {
  if (!availableActions()[id]) return false;
  const run = runners.get(id);
  if (!run) return false;
  run();
  return true;
}

/** Back and Forward are a browser's own; in the desktop app they end at the first and the last place shown in the window. */
const canGo = (which) => !desktop || !window.navigation || !!window.navigation[which];

/**
 * Which actions apply now: nothing before sign-in or without a repository
 * (Open Settings and the sidebar excepted); view items only in a TeX,
 * Markdown or HTML tab; document tab items only with tabs open; prompt tab
 * items only with an agent panel shown.
 */
export function availableActions(s = getState()) {
  const signedIn = !!(s.auth && s.auth.authenticated);
  const repo = s.repo && !s.repo.directoryOnly ? s.repo : null;
  const tabs = s.tabs || [];
  const tab = repo && (targetTab() || null);
  const docTab = !!tab && VIEW_TYPES.has(tab.type);
  const agentPanel = AGENT_PANELS.has(s.activity);
  return {
    goBack: signedIn && canGo('canGoBack'),
    goForward: signedIn && canGo('canGoForward'),
    openSettings: signedIn,
    toggleSidebar: signedIn,
    viewSource: signedIn && docTab,
    viewPreview: signedIn && docTab,
    viewSplit: signedIn && docTab,
    sync: signedIn && !!tab && ['paper', 'pdf', 'markdown'].includes(tab.type),
    returnSwap: signedIn && !!tab && hasReturn(tab.id),
    docFullscreen: signedIn && !!repo,
    focusMode: signedIn && !!repo,
    prevTab: signedIn && !!repo && tabs.length > 0,
    nextTab: signedIn && !!repo && tabs.length > 0,
    prevPromptTab: signedIn && !!repo && agentPanel,
    nextPromptTab: signedIn && !!repo && agentPanel,
    // ⌘T / ⌘⇧T switch to an agent panel themselves (update30).
    newPromptTab: signedIn && !!s.repo,
    reopenPromptTab: signedIn && !!s.repo && canReopenDraft(s),
    prevConvTab: signedIn && !!repo && agentPanel,
    nextConvTab: signedIn && !!repo && agentPanel,
    save: signedIn && !!tab && ['paper', 'markdown'].includes(tab.type),
    find: signedIn && !!repo,
    print: signedIn && !!tab && printability(tab, tab.type === 'paper' ? (s.paperStatus || {})[tab.root] : null).ok,
  };
}
