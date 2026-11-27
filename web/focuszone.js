// Which part of the workbench the reader last clicked: Find (Mod+F) and the
// return shortcut go there. Hovering elsewhere does not change it.
let zone = { kind: null };

export const lastZone = () => zone;
export function setZone(z) { zone = z; }

function zoneOf(target) {
  const el = target && target.closest ? target : target && target.parentElement;
  if (!el) return { kind: null };
  const chat = el.closest('.messages-wrap');
  if (chat) return { kind: 'chat', agent: chat.dataset.agent || null };
  if (el.closest('.draft, .agent-panel')) return { kind: 'composer' };
  const pane = el.closest('[data-find-pane]');
  const tab = el.closest('[data-tab-pane]');
  if (pane || tab) return { kind: 'doc', pane: pane ? pane.dataset.findPane : null, tabId: tab ? tab.dataset.tabPane : null };
  if (el.closest('.doc-area')) return { kind: 'doc', pane: null, tabId: null };
  return { kind: 'other' };
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { zone = zoneOf(e.target); }, true);
  // Clicks inside an HTML preview frame report themselves (see HtmlTab).
  window.addEventListener('webaitex:zone', (e) => { zone = e.detail; });
}
