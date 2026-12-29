// Where the reader is in a tab's source view, and back there (the return
// position after a jump from the document's navigation rail, update41).
import { editorApis } from './panes.js';
import { getState } from './store.js';
import { updateTab } from './actions.js';

const tabOf = (id) => getState().tabs.find((x) => x.id === id) || null;
const editorOf = (id) => editorApis.get(id)?.current?.editor?.() || null;
const shownFile = (tab) => (tab.type === 'paper' ? tab.texFile || tab.root : tab.path);

/** { file, line, frac } at the middle of the source view; null when it isn't shown. */
export function sourcePlace(id) {
  const tab = tabOf(id);
  const c = tab && editorOf(id)?.centerLine();
  return c ? { file: shownFile(tab), line: c.line, frac: c.frac } : null;
}

export function toSourcePlace(id, to) {
  const tab = tabOf(id);
  if (!tab || !to) return;
  if (shownFile(tab) === to.file) editorOf(id)?.openAtLine(to.line, to.frac);
  else updateTab(id, { texFile: to.file, reveal: { file: to.file, line: to.line, flash: false, at: Date.now() } });
}
