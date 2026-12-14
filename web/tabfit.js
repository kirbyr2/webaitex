// Fitting tabs to the available width (update28 conversation tabs; update29
// draft tabs too): every
// title shows whole while the row fits. When it doesn't, the longest tabs
// narrow first, all to the same cap, showing as much of their beginning as
// fits with "…" after it; short titles that fit stay whole. A long title
// narrows no further than its shortest form, the first three Chinese
// characters or the first two whole words, with "…". Only when every long
// title is at that form and the row still overflows does it scroll sideways.

const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/;

/** The shortest form a title narrows to: "另外还…", "Chat history…", or the title itself when that is shorter. */
export function minTitle(title) {
  const s = String(title || '').trim().replace(/\s+/g, ' ');
  if (!s) return s;
  if (CJK.test(s[0])) {
    const chars = [...s];
    return chars.length > 3 ? `${chars.slice(0, 3).join('')}…` : s;
  }
  const words = s.split(' ');
  return words.length > 2 ? `${words.slice(0, 2).join(' ')}…` : s;
}

/**
 * The width of each tab: natural[i] its whole title's width, min[i] its
 * shortest form's (never above natural). Returns { widths, scroll }: the
 * widths summing to at most `available` (gaps excluded), else the minimum
 * widths and scroll true.
 */
export function fitWidths(natural, min, available) {
  const n = natural.length;
  const lo = natural.map((w, i) => Math.min(w, min[i]));
  const total = natural.reduce((a, b) => a + b, 0);
  if (total <= available) return { widths: natural.slice(), scroll: false };
  const floor = lo.reduce((a, b) => a + b, 0);
  if (floor >= available) return { widths: lo, scroll: floor > available };
  // One cap C for the long tabs: sum(min(natural, max(C, lo))) = available.
  const at = (c) => natural.reduce((a, w, i) => a + Math.min(w, Math.max(c, lo[i])), 0);
  let a = 0; let b = Math.max(...natural);
  for (let k = 0; k < 40; k += 1) { const m = (a + b) / 2; if (at(m) > available) b = m; else a = m; }
  const cap = Math.floor(a);
  return { widths: natural.map((w, i) => Math.min(w, Math.max(cap, lo[i]))), scroll: false, cap, count: n };
}

let canvas = null;
/** A text's width in the font of `el` (canvas measurement). */
export function textWidth(text, el) {
  if (typeof document === 'undefined') return String(text).length * 7;
  canvas = canvas || document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const cs = getComputedStyle(el);
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return Math.ceil(ctx.measureText(String(text)).width);
}

/**
 * Lay out the tabs of `strip` (children matching `tab`, each with a `title`
 * element; conversation tabs by default): sets each tab's width and the
 * strip's scrolling class. A tab's width beyond its title (padding, the close
 * button, a dot or pin) is measured from it; other children of the strip
 * (＋, a drop gap) take their own width first; closing tabs don't count.
 */
export function layoutTabs(strip, { tab: tabSel = '.conv-tab', title: titleSel = '.conv-tab-title' } = {}) {
  if (!strip) return;
  const isTab = (c) => c.matches(tabSel) && !c.classList.contains('tab-closing');
  const tabs = [...strip.children].filter(isTab);
  if (!tabs.length) { strip.classList.remove('scrolling'); return; }
  const cs = getComputedStyle(strip);
  const gap = parseFloat(cs.columnGap || cs.gap) || 0;
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const trailing = [...strip.children].filter((c) => !isTab(c) && !c.classList.contains('tab-closing')).reduce((a, c) => a + c.getBoundingClientRect().width + gap, 0);
  const available = strip.clientWidth - pad - trailing - gap * (tabs.length - 1);
  const natural = []; const min = [];
  for (const tab of tabs) {
    const title = tab.querySelector(titleSel);
    const text = tab.dataset.title || (title ? title.textContent : '');
    const tcs = getComputedStyle(tab);
    const chrome = (parseFloat(tcs.paddingLeft) || 0) + (parseFloat(tcs.paddingRight) || 0) + (parseFloat(tcs.borderLeftWidth) || 0) + (parseFloat(tcs.borderRightWidth) || 0)
      + [...tab.children].filter((c) => c !== title).reduce((a, c) => a + c.getBoundingClientRect().width, 0) + (parseFloat(tcs.columnGap || tcs.gap) || 0) * Math.max(0, tab.children.length - 1);
    const el = title || tab;
    natural.push(Math.ceil(textWidth(text, el) + chrome + 1));
    min.push(Math.ceil(textWidth(minTitle(text), el) + chrome + 1));
  }
  const { widths, scroll } = fitWidths(natural, min, available);
  tabs.forEach((tab, i) => { tab.style.width = `${widths[i]}px`; tab.style.flex = 'none'; });
  strip.classList.toggle('scrolling', scroll);
}
