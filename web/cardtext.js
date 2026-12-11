// The text sizes of a sidebar Note card (update26): its question field and
// its quote preview take the size from their content, in fixed steps, large
// when there is little and smaller as it grows. The question field shrinks
// before it wraps; the preview takes the first size at which it fits in three
// lines. No continuous scaling, so the text doesn't keep changing size.

/** The question field's sizes, in px: the popup's size first. */
export const INPUT_STEPS = [15, 14, 13, 12.5];
/** The quote preview's sizes, in px: plain text (serif) and code (monospace). */
export const PREVIEW_STEPS = { text: [15.5, 14, 13, 12.5], code: [13, 12.5, 12] };

/**
 * The question field's size: `widthAt(size)` is the width of its widest line
 * at that size, `avail` the width a line has, `current` the size shown now.
 * When the text no longer fits on its line at the current size, step down
 * until it does (at the smallest it wraps); step back up only when the larger
 * size fits with `spare` to spare (default: one character of that size), so
 * the size doesn't flicker at a boundary.
 */
export function inputFontSize(widthAt, avail, current = INPUT_STEPS[0], { steps = INPUT_STEPS, spare = (size) => size } = {}) {
  let i = steps.indexOf(current);
  if (i < 0) i = 0;
  const fits = (k, room = 0) => widthAt(steps[k]) <= avail - room;
  if (!fits(i)) {
    while (i < steps.length - 1 && !fits(i)) i += 1;
    return steps[i];
  }
  while (i > 0 && fits(i - 1, spare(steps[i - 1]))) i -= 1;
  return steps[i];
}

/**
 * The quote preview's size: the first of `steps` at which `linesAt(size)`
 * (the number of lines it takes) is at most `maxLines`; the smallest when it
 * never is (it then scrolls).
 */
export function previewFontSize(linesAt, steps = PREVIEW_STEPS.text, maxLines = 3) {
  for (const size of steps) if (linesAt(size) <= maxLines) return size;
  return steps[steps.length - 1];
}

let canvas = null;
/** A function measuring the widest line of `text` at a size in the font of `el` (a text field). */
export function lineWidths(el, text) {
  if (!canvas) canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const cs = getComputedStyle(el);
  const lines = String(text || '').split('\n');
  return (size) => {
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
    let w = 0;
    for (const line of lines) w = Math.max(w, ctx.measureText(line).width);
    return w;
  };
}

/** The width a line of a text field has (its content box), in px. */
export function lineRoom(el) {
  const cs = getComputedStyle(el);
  // A caret at the end of the line needs a pixel or two.
  return el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - 2;
}

/** Size a card's question field to its text (it never moves the caret: only the font size changes). */
export function fitCardInput(el) {
  const now = parseFloat(el.style.fontSize) || INPUT_STEPS[0];
  const size = inputFontSize(lineWidths(el, el.value), lineRoom(el), now);
  if (size !== now || !el.style.fontSize) el.style.fontSize = `${size}px`;
  return size;
}

/** Size a card's quote preview (`el`: its text block) to its content. */
export function fitCardPreview(el, code) {
  const cs0 = getComputedStyle(el);
  const pad = (parseFloat(cs0.paddingTop) || 0) + (parseFloat(cs0.paddingBottom) || 0);
  const size = previewFontSize((size) => {
    el.style.fontSize = `${size}px`;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 1.4 * size;
    return Math.round((el.scrollHeight - pad) / line);
  }, code ? PREVIEW_STEPS.code : PREVIEW_STEPS.text);
  el.style.fontSize = `${size}px`;
  return size;
}
