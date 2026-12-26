/** The page zoom over a preview while it changes (update39, pagezoom.js). */
export function PageZoomBadge({ percent }) {
  return percent == null ? null : <div class="page-zoom-badge" role="status" data-page-zoom={percent}>{percent}%</div>;
}
