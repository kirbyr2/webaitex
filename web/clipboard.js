// One copy helper for every text copy action (update28): the sign-in
// command, agent replies and their code blocks, file paths, share links. It
// stops at the first step that works:
//   1. the web clipboard (navigator.clipboard.writeText), and when that is
//      missing (an HTTP page is not a secure context) or fails, a copy command
//      on a hidden text field within the same click;
//   2. in the desktop app only, its native clipboard (main process,
//      clipboard.writeText) through the preload bridge: text writes the user
//      started, nothing more;
//   3. otherwise the caller shows the inline help (CopyHelp.jsx).
import { desktop } from './desktop.js';

/** Tests may make every automatic method fail (window.__webaitexCopyFail = true). */
const forcedFail = () => typeof window !== 'undefined' && window.__webaitexCopyFail === true;

function execCopy(text) {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  const sel = window.getSelection ? window.getSelection() : null;
  const ranges = sel ? [...Array(sel.rangeCount).keys()].map((i) => sel.getRangeAt(i)) : [];
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;white-space:pre';
  document.body.appendChild(box);
  let ok = false;
  try {
    box.focus({ preventScroll: true });
    box.select();
    box.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
  } catch { ok = false; }
  box.remove();
  try { if (active && active.focus) active.focus({ preventScroll: true }); } catch { /* gone */ }
  if (sel) { try { sel.removeAllRanges(); for (const r of ranges) sel.addRange(r); } catch { /* detached */ } }
  return ok;
}

/**
 * Copy text: resolves to { ok, method } where method is 'clipboard', 'exec'
 * or 'native' (the desktop app), or ok false when every method failed.
 */
export async function writeClipboard(text) {
  const value = String(text ?? '');
  if (forcedFail()) return { ok: false, method: null };
  const web = typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function';
  if (!web) {
    // No web clipboard (HTTP): the copy command now, while the click still counts.
    if (execCopy(value)) return { ok: true, method: 'exec' };
  } else {
    try { await navigator.clipboard.writeText(value); return { ok: true, method: 'clipboard' }; } catch { /* next */ }
    if (execCopy(value)) return { ok: true, method: 'exec' };
  }
  if (desktop && typeof desktop.writeClipboard === 'function') {
    try { if (await desktop.writeClipboard(value)) return { ok: true, method: 'native' }; } catch { /* failed */ }
  }
  return { ok: false, method: null };
}

/** Whether to show the Chrome setup for one-click copying: Chrome (not the desktop app) on an insecure HTTP page. */
export function chromeHttpHelp() {
  if (typeof window === 'undefined' || desktop) return false;
  if (window.isSecureContext || window.location.protocol !== 'http:') return false;
  const brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
  if (brands.length) return brands.some((b) => /Google Chrome|Chromium/.test(b.brand));
  return /Chrome\//.test(navigator.userAgent) && !/Edg\/|OPR\//.test(navigator.userAgent);
}
