// Dividers (the sidebar's, Split's, the review panel's and Build Diagnostics'
// edge) follow a mouse and a finger alike (update44). A finger gets more room
// to hit them than it sees: styles.css, by html.finger (touch.js).

/**
 * What a divider's element takes. start(e): the drag begins; returns move(ev),
 * or { move, done }, done() after it was let go. With the pointer captured a
 * frame in the way (an HTML preview) doesn't swallow it.
 */
export const dividerProps = (start) => ({
  role: 'separator',
  // The focus and a selection stay where they are.
  onMouseDown: (e) => e.preventDefault(),
  onPointerDown: (e) => {
    if (e.button !== 0) return;
    const grip = e.currentTarget;
    const r = start(e);
    const { move, done = null } = typeof r === 'function' ? { move: r } : r;
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
    const end = () => {
      document.body.classList.remove('dragging');
      grip.removeEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel']) grip.removeEventListener(type, end);
      done?.();
    };
    grip.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel']) grip.addEventListener(type, end);
  },
});
