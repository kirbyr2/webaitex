// A sidebar Note card's two states (update29), by focus: while typing (the
// focus in this card's question field) its quote preview and its question
// field use the normal text size and are taller, so a longer text needs
// little scrolling; once the focus leaves the card both take a smaller size
// and their compact heights, so more cards fit. Neither size changes with the
// content. The Note popup keeps its own size; a collapsed card is one row in
// either state.

/** Font sizes (px) and the most lines shown before scrolling, per state. */
export const CARD_STATES = {
  typing: { input: 15, preview: 15, previewCode: 13, inputLines: 8, previewLines: 8 },
  compact: { input: 12, preview: 12, previewCode: 11.5, inputLines: 2, previewLines: 3 },
};

/** The state of an expanded card: typing while its question field has the focus. */
export const cardState = (typing) => (typing ? CARD_STATES.typing : CARD_STATES.compact);

/**
 * The question field's height in px: its content (`scrollHeight`), at most
 * the state's lines of `line` px plus `extra` (padding and borders).
 */
export function cardInputHeight({ scrollHeight, line, extra = 0, typing }) {
  return Math.min(scrollHeight, Math.ceil(cardState(typing).inputLines * line + extra));
}
