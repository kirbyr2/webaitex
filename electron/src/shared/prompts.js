// Setting up a server with a coding agent: the prompts the app shows in Set
// Up a Server… (Copy Prompt) and that the install guide (docs/install/*.md)
// quotes word for word (electron/test checks that they agree). English,
// since agents read English; the panel around them is translated.
'use strict';

const INSTALL_AGENT_URL = 'https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md';

const PROMPTS = {
  local: `Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following ${INSTALL_AGENT_URL} (a server for the desktop app, on this computer). Before installing the backend, check for Node.js and Git, install whichever is missing, and verify both with \`node --version\` and \`git --version\`. On macOS, if Git reports missing developer tools, follow INSTALL_AGENT.md: run \`xcode-select --install\`, ask me to confirm the system dialog, and continue only once \`git --version\` works. When you're done, tell me what to enter in the app.`,
  vps: `Install a WebAiTeX server on my server for the WebAiTeX desktop app, following ${INSTALL_AGENT_URL} (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.`,
};

/**
 * Add Server's two entries only fill in the form (update28): the kind follows
 * the mode the server reports. This computer runs the server with the app at
 * 127.0.0.1:9328; Another server starts empty, over HTTPS (an empty port is
 * the protocol's default port).
 */
const STARTS = {
  local: { address: { protocol: 'http', host: '127.0.0.1', port: '9328' }, run: true },
  remote: { address: { protocol: 'https', host: '', port: '' }, run: false },
};

module.exports = { INSTALL_AGENT_URL, PROMPTS, STARTS };
