// What a conversation or a message without text is called when it holds a
// recording (update46): "Voice message", in this page's language.
import { t } from './i18n.js';
import { VOICE_TITLE, isSpoken } from '../shared/recording.js';
import { plainLinks } from '../shared/fileref.js';

/** A title as the server has it, in this language. */
export const titleHere = (title) => (title === VOICE_TITLE ? t(VOICE_TITLE) : title);
/** The server's list of conversations, the same. */
export const titledHere = (sessions) => (sessions || []).map((x) => (x.title === VOICE_TITLE || x.nativeTitle === VOICE_TITLE ? { ...x, title: titleHere(x.title), ...(x.nativeTitle ? { nativeTitle: titleHere(x.nativeTitle) } : {}) } : x));
/** What a message of the user's says, to name its conversation after: its links as they show. */
export const saidIn = (m) => (m ? plainLinks(m.text) || (isSpoken(m) ? t(VOICE_TITLE) : '') : '');
