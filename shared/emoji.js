// The chat message emoji (Settings → UI): exactly one emoji, e.g. ✍🏻, 👩‍💻 or 🇫🇷.
export const DEFAULT_USER_EMOJI = '✍🏻';
export function isSingleEmoji(v) {
  if (typeof v !== 'string' || !v || v.length > 32) return false;
  const g = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(v)];
  return g.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(v);
}
