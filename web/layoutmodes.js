// Reading layout switches (Workbench and the document workspace):
//  - sidebarAutoHide: the sidebar is tucked away and revealed as an overlay
//    by hovering its docking edge (☰ button, Mod+B). Kept for this browser.
//  - docFullscreen: the document tab bar and toolbars hide and give their
//    height to the documents; hovering the document top reveals them.
//  - docHidden: the document workspace is hidden (a pinned sidebar fills the
//    window; with the sidebar hidden too, the repository overview shows).
// Focus mode is document full screen plus sidebar auto-hide.
import { getState, setState } from './store.js';

const KEY = 'webaitex.sidebarAutoHide';

export function initLayoutModes() {
  let v = false;
  try { v = localStorage.getItem(KEY) === '1'; } catch { /* storage blocked */ }
  setState({ sidebarAutoHide: v });
}

export function setSidebarAutoHide(on) {
  setState({ sidebarAutoHide: !!on, sidebarPeek: false });
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage blocked */ }
}

/** ☰ and Mod+B: pinned ⇄ auto-hidden (pinning keeps the width and the panel). */
export const toggleSidebarPin = () => setSidebarAutoHide(!getState().sidebarAutoHide);

/** Save the reading positions of the shown documents before the layout changes. */
const flushPositions = () => window.dispatchEvent(new CustomEvent('webaitex:flush-position', { detail: null }));

export function setDocFullscreen(on) { flushPositions(); setState({ docFullscreen: !!on, docBarsRevealed: false }); }
export const toggleDocFullscreen = () => setDocFullscreen(!getState().docFullscreen);

/** Focus: document full screen and sidebar auto-hide; with both already on, pin both open. */
export function toggleFocus() {
  const s = getState();
  const both = !!s.docFullscreen && !!s.sidebarAutoHide;
  setDocFullscreen(!both);
  setSidebarAutoHide(!both);
}

export function setDocHidden(on) { flushPositions(); setState({ docHidden: !!on, docBarsRevealed: false }); }
