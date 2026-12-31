// The environment instructions (shared/environment.js) as each agent gets them:
// Claude Code with every process (--append-system-prompt), Codex with a
// thread (developer instructions), Antigravity, which has no such
// way, in front of a new conversation's first message, marked so that it can be
// left out wherever that message is shown. Each session already has a private
// $TMPDIR (server/sandbox.js).
import { ENVIRONMENT } from '../../shared/environment.js';
import { isGitRepo } from '../files.js';
import { typeOf } from '../repotype.js';

/** The text for a repository, by its saved type; a folder without Git gets the one for code or other. */
export const environmentText = (repo) => ENVIRONMENT[isGitRepo(repo) ? typeOf(repo) : 'code'];

const OPEN = '<webaitex-environment>';
const CLOSE = '</webaitex-environment>';
export const markedEnvironment = (repo) => `${OPEN}\n${environmentText(repo)}\n${CLOSE}`;

/** What stood there before (until 0.5.7), without a mark. */
const BEFORE = 'WebAiTeX compiles the paper by itself after your changes; to check that it compiles, run latexmk with -outdir in your temporary directory ($TMPDIR), never in the paper\'s output directory.';

/** A user's message, or a title made from it, without the instructions in front; of a title cut off inside them nothing is left. */
export function withoutEnvironment(text) {
  if (text.startsWith(OPEN)) { const i = text.indexOf(CLOSE); return i < 0 ? '' : text.slice(i + CLOSE.length).trimStart(); }
  if (text.startsWith(BEFORE)) return text.slice(BEFORE.length).trimStart();
  return text.length > 40 && BEFORE.startsWith(text.replace(/\s*(?:…|\.\.\.)$/, '')) ? '' : text;
}
