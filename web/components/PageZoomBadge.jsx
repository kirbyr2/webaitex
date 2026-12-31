import { useEffect, useReducer } from 'preact/hooks';

/** The page zoom's percentage over a Markdown or HTML preview, while it changes and a moment longer (pagezoom.js). It draws itself, the page doesn't. */
export function PageZoomBadge({ badge }) {
  const [, draw] = useReducer((n) => n + 1, 0);
  useEffect(() => { badge.draw = draw; return () => { badge.draw = null; }; }, [badge]);
  return badge.value == null ? null : <div class="page-zoom-badge" role="status" data-page-zoom={badge.value}>{badge.value}%</div>;
}
