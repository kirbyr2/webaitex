// A second scroll bar for something that scrolls (update43): a scroll bar of
// the system's own always begins at the top of what it scrolls. To begin
// further down, another native one of the right length lies over it (bar, a
// scroller that holds nothing but fill), and the two are kept in step.

/** main scrolls the content; onScrolled(): the reader moved the bar. { measure, off }. */
export function inStep(main, bar, fill, onScrolled) {
  let put = null; // where the bar was put from here: that is no scrolling by the reader
  let given = null; // where the bar last took the content
  const toBar = () => {
    if (given != null && Math.abs(main.scrollTop - given) < 1) return;
    given = null;
    if (Math.abs(bar.scrollTop - main.scrollTop) >= 1) bar.scrollTop = main.scrollTop;
    put = bar.scrollTop;
  };
  const measure = () => {
    const was = bar.scrollTop;
    fill.style.height = `${Math.max(0, main.scrollHeight - main.clientHeight) + bar.clientHeight}px`;
    if (Math.abs(bar.scrollTop - was) >= 1) put = bar.scrollTop; // (shorter now)
    toBar();
  };
  const fromBar = () => {
    const y = bar.scrollTop;
    if (put != null && Math.abs(y - put) < 1) return;
    put = null;
    onScrolled?.();
    main.scrollTop = bar.scrollHeight - bar.clientHeight - y < 1 ? main.scrollHeight : y;
    given = main.scrollTop;
  };
  let height = 0; // (what lies over the content, a Note's window, lengthens it unseen)
  const onMain = () => { if (main.scrollHeight !== height) { height = main.scrollHeight; measure(); } else toBar(); };
  main.addEventListener('scroll', onMain, { passive: true });
  bar.addEventListener('scroll', fromBar, { passive: true });
  const ro = new ResizeObserver(measure);
  const watch = () => { ro.disconnect(); ro.observe(main); ro.observe(bar); for (const c of main.children) ro.observe(c); };
  const mo = new MutationObserver(() => { watch(); measure(); });
  watch();
  mo.observe(main, { childList: true });
  measure();
  return { measure, off() { ro.disconnect(); mo.disconnect(); main.removeEventListener('scroll', onMain); bar.removeEventListener('scroll', fromBar); } };
}
