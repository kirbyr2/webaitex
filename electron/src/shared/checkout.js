// The checkout of a server the app runs (Run this server with the app): a
// clone of WebAiTeX with bin/webaitex.js, its dependencies installed and its
// web app built. When something is missing, the server form says what and
// shows the one command that fixes it (scripts/install.sh in that checkout).
// Pure: exists(p) is given (on Windows it looks inside WSL).
'use strict';

const path = require('node:path');
const { folderWord } = require('./releasefiles.js');

/** The install guide's section for a server on this computer, in a language (else English). */
const GUIDE = 'https://github.com/kirbyr2/webaitex/blob/main/docs/install';
const GUIDE_LANGS = ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru'];
function guideUrl(lang, section = 'this-computer') {
  const l = GUIDE_LANGS.includes(lang) ? lang : 'en';
  // Each guide marks its sections with the same anchors (<a id="…"></a>), in every language.
  return `${GUIDE}/${l}.md${['app', 'this-computer', 'vps', 'update'].includes(section) ? `#${section}` : ''}`;
}

/**
 * { ok: true } or { ok: false, missing: 'checkout' | 'deps' | 'build', command }.
 * dir: the checkout (POSIX; ~ expanded by the caller or kept for display).
 */
function checkCheckout(dir, { exists }) {
  const d = String(dir || '').replace(/\/+$/, '') || '~/.local/share/webaitex';
  const q = folderWord(d);
  const at = (p) => path.posix.join(d, p);
  const install = `cd ${q} && scripts/install.sh`;
  if (!exists(at('bin/webaitex.js'))) return { ok: false, missing: 'checkout', command: `git clone https://github.com/kirbyr2/webaitex.git ${q} && ${install}` };
  if (!exists(at('node_modules/ws/package.json'))) return { ok: false, missing: 'deps', command: install };
  if (!exists(at('dist/index.html'))) return { ok: false, missing: 'build', command: install };
  return { ok: true };
}

module.exports = { checkCheckout, guideUrl, GUIDE_LANGS };
