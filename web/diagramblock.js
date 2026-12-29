// The Markdown of a Mermaid diagram (update40), as the preview (mdrender.js)
// and the chat (markdown.js) write it: the code block with its source as
// always, and a <diagram-view> after the code that draws it (diagrams.js).
// While the drawing is shown the <pre> has the class `drawn` and its code is
// hidden; the text stays where it was, so what is kept by a place in it (Notes)
// is found as before. A drawn diagram counts as its source, whole.

export const isDiagram = (lang) => /^mermaid$/i.test(lang || '');

const icon = (d) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
/** The button between a diagram's drawing and its source (its tooltip: diagrams.js). */
export const TOGGLE = `<button type="button" class="code-copy diagram-toggle" data-diagram-toggle>${icon('<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>').replace('<svg', '<svg class="to-source"')}${icon('<rect x="4" y="4" width="7" height="5" rx="1"/><rect x="13" y="15" width="7" height="5" rx="1"/><path d="M7.5 9v8.5H13"/>').replace('<svg', '<svg class="to-drawing"')}</button>`;
const COPY = `<button type="button" class="code-copy" data-diagram-copy>${icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>')}</button>`;

/** What draws the block it stands in. open: the block is still being written; tools: its buttons (the chat's blocks have their own). */
export const diagramView = ({ open = false, tools = false } = {}) => `<diagram-view data-ui${open ? ' open' : ''}>${tools ? `<span class="code-corner">${TOGGLE}${COPY}</span>` : ''}</diagram-view>`;

/** A diagram whose drawing is shown. */
export const DRAWN = 'pre.diagram.drawn';
/** The drawn diagram an element or text is in, or null. */
export const drawnAt = (node) => (node && (node.nodeType === 1 ? node : node.parentElement)?.closest(DRAWN)) || null;
/** Its source, without the fences (what its code block shows). */
export const diagramSource = (pre) => pre.querySelector('code').textContent;
/** The drawing itself, without the empty space beside it. */
export const drawingOf = (pre) => pre.querySelector('.diagram-drawing svg');
/** An end of a range that lies in a drawn diagram, moved to its edge: the diagram whole. */
export function aroundDrawn(range) {
  const a = drawnAt(range.startContainer);
  const b = drawnAt(range.endContainer);
  if (a) range.setStartBefore(a);
  if (b) range.setEndAfter(b);
  return range;
}
