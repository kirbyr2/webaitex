// Reading positions of rendered Markdown and HTML previews: the paragraph
// (block) at the top of the viewport and where it sits in the viewport, in
// unzoomed pixels so a zoom change keeps the same paragraph in place.

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, table, figure, img, hr, dt, dd, .katex-display, section > div, article > div';

export function blocks(root) {
  return root ? [...root.querySelectorAll(BLOCKS)].filter((el) => !el.closest('[aria-hidden="true"]')) : [];
}

/**
 * The block at the top of the viewport. `top(el)` is the block's top in the
 * scroller's content coordinates (px); `viewTop` the scroller's scrollTop.
 */
export function captureBlock(root, viewTop, top, zoom = 1) {
  const list = blocks(root);
  for (let i = 0; i < list.length; i += 1) {
    const r = list[i].getBoundingClientRect();
    if (!r.height) continue;
    const t = top(list[i]);
    if (t + r.height * (list[i].ownerDocument === document ? 1 : zoom) > viewTop + 1) {
      return { i, n: list.length, dy: Math.round(((t - viewTop) / zoom) * 10) / 10 };
    }
  }
  return null;
}

/** The scrollTop that puts the saved block where it was in the viewport (null when it is gone). */
export function blockScrollTop(root, pos, top, zoom = 1) {
  if (!pos || pos.i == null) return null;
  const list = blocks(root);
  const el = list[Math.min(pos.i, list.length - 1)];
  if (!el) return null;
  return Math.max(0, top(el) - (pos.dy || 0) * zoom);
}

/** An explicit navigation (search, a Note, a link) asked for this tab just now: it wins over the saved position. */
export function explicitNavigation(tab, ms = 5000) {
  const fresh = (r) => r && r.at && Date.now() - r.at < ms;
  return !!(tab.openAnchor || fresh(tab.previewReveal) || fresh(tab.flashNote) || fresh(tab.scrollRequest));
}

/**
 * Scroll requests already applied in this page. A reader remounted for a tab
 * (switching back to it) must not replay its last request over the restored
 * reading position; after a reload the age of the request decides instead.
 */
export const handledRequests = new WeakSet();

/** A request to show lines or a heading that was followed already, or before this page was loaded: the reader has moved on since. */
export const doneRequest = (req) => handledRequests.has(req) || req.at < performance.timeOrigin;

/**
 * Tabs whose reader already restored a position in this page: Back to top is
 * offered once per tab (reopening a file or reloading the page), not again
 * when a view switch remounts the reader.
 */
export const backToTopOffered = new Set();
