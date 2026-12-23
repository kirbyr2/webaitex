// The Undo and Redo of a menu bar (the desktop app's menu, the browser's Edit
// menu) run the browser's own undo, which reaches the page as a beforeinput
// event, historyUndo or historyRedo; the source editor turns it into the
// server's (CodeEditor). But the browser sends it only while its own undo (or
// redo) stack has something, and it knows nothing of an agent's edits, of
// steps from before a reload, or, since each event is taken by the page, of
// anything to redo. So while a source editor has the focus, a hidden field
// puts one entry on each stack; their events count as the editor's. The field
// goes when the editor loses the focus, and its entries with it: a text
// field's own undo is never in its way.
// (Not on touch screens: they have no menu bar, and the focus must not move under their keyboard.)
const touch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return true; } };
const usable = () => !touch() && !/firefox/i.test(navigator.userAgent);

/** onUndo(dir): the menu's Undo or Redo with this element focused. Returns { refresh, dispose }. */
export function nativeUndo(content, onUndo) {
  let field = null;
  let busy = false;
  let timer = 0;
  const remove = () => { if (field) { const f = field; field = null; f.remove(); } };
  const fill = () => {
    timer = 0;
    if (busy || document.activeElement !== content || !usable()) return;
    const sel = document.getSelection();
    const kept = sel && sel.rangeCount ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null;
    busy = true;
    try {
      remove();
      const f = document.createElement('textarea');
      f.className = 'native-undo';
      f.tabIndex = -1;
      f.setAttribute('aria-hidden', 'true');
      document.body.append(f);
      f.focus({ preventScroll: true });
      document.execCommand('insertText', false, 'a');
      f.setSelectionRange(0, 0); // (a second entry, not one run of typing)
      document.execCommand('insertText', false, 'b');
      document.execCommand('undo');
      f.addEventListener('beforeinput', (e) => {
        if (!/^history(Undo|Redo)$/.test(e.inputType)) return;
        e.preventDefault();
        if (document.activeElement === content) onUndo(e.inputType === 'historyUndo' ? 'undo' : 'redo');
      });
      field = f;
      content.focus({ preventScroll: true });
      if (kept && kept[0] && kept[0].isConnected && kept[2].isConnected) sel.setBaseAndExtent(...kept);
    } catch { /* the keys still work */ } finally { busy = false; }
  };
  const refresh = () => { if (!timer) timer = setTimeout(fill, 0); };
  // Nothing outside hears of the focus going to the field and back.
  const quiet = (e) => { if (busy) e.stopImmediatePropagation(); };
  const focus = () => { if (!busy) refresh(); };
  const blur = () => { if (!busy) { clearTimeout(timer); timer = 0; remove(); } };
  for (const type of ['focus', 'blur', 'focusin', 'focusout', 'selectionchange']) window.addEventListener(type, quiet, true);
  content.addEventListener('focus', focus);
  content.addEventListener('blur', blur);
  return {
    refresh,
    dispose() {
      clearTimeout(timer);
      remove();
      for (const type of ['focus', 'blur', 'focusin', 'focusout', 'selectionchange']) window.removeEventListener(type, quiet, true);
      content.removeEventListener('focus', focus);
      content.removeEventListener('blur', blur);
    },
  };
}
