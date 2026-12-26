// The quotation of a Note on an agent reply in its sidebar card, once the
// card is active: with the handles of the other Notes (update39). They reach
// the start and the end of the reply; a quotation of several pieces keeps
// them. The text is the reply's visible text, a formula or a reference as its
// source (replynotes.jsx replyText), read from the chat where it is shown,
// else from the server; until it is there, and when the quotation isn't
// found in it, the card shows the quotation as other cards do.
import { useEffect, useRef, useState } from 'preact/hooks';
import { updateNote } from '../actions.js';
import { currentReplyText, moveReplyRange, resolveReply } from '../replynotes.jsx';
import { SourceQuote } from './SourceQuote.jsx';

export function ReplyQuote({ note, fallback, onPress, ...rest }) {
  const { reply } = note;
  const [text, setText] = useState(null);
  const live = useRef(true);
  const read = () => currentReplyText(reply).then((x) => { if (live.current && x != null) setText(x); });
  useEffect(() => { live.current = true; read(); return () => { live.current = false; }; }, [reply.base]);
  const at = text == null ? null : resolveReply({ text }, reply, note.kind);
  const pieces = at && at.ranges;
  if (!pieces || !pieces.length || pieces.length !== (reply.ranges || pieces).length) return fallback;
  const first = reply.first || pieces;
  return (
    // (Pressed: a reply still being written has more by now.)
    <SourceQuote {...rest} onPress={(on) => { if (on) read(); onPress(on); }} class="reply-quote" src={{ text, qs: first[0][0], qe: first[first.length - 1][1] }} pieces={pieces} words={(piece) => piece}
      onRange={(next) => updateNote(note.id, moveReplyRange(note, text, pieces, next))} />
  );
}
