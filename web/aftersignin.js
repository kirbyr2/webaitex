// The dialogs after a sign-in, one at a time in a fixed order, each once the
// one before has closed: the passkey reminder, the update notices, Add to
// Home Screen (phones, after a sign-in by hand that showed neither).
import { getState, subscribe } from './store.js';
import { checkPasskeyReminder } from './components/Passkeys.jsx';
import { checkUpdateNotices } from './components/Updates.jsx';
import { offerHomeScreen } from './homescreen.js';

/** Resolves once the dialog behind this state key is closed. */
const closed = (key) => new Promise((resolve) => {
  if (!getState()[key]) { resolve(); return; }
  const off = subscribe(() => { if (!getState()[key]) { off(); resolve(); } });
});
/** A server that does not answer holds up nothing after it. */
const soon = (promise, ms = 8000) => Promise.race([promise, new Promise((r) => setTimeout(() => r(false), ms))]);

export async function afterSignIn({ local, manual }) {
  const reminder = !local && await soon(checkPasskeyReminder());
  await closed('passkeyReminder');
  const notices = await soon(checkUpdateNotices());
  await closed('updateNotices');
  if (manual && !local && !reminder && !notices) offerHomeScreen();
}
