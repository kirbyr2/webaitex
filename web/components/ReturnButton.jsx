// The Return button of a tab (returnpos.js), where its reader shows it.
import { t } from '../i18n.js';
import { keyLabel, keyBinding } from '../prefs.js';
import { hideReturn, swapReturn } from '../returnpos.js';
import { ReturnControl } from './ReturnControl.jsx';

export function ReturnButton({ tabId, button }) {
  return <ReturnControl key={button.key} clock={button} title={t('Swap with the return position ({k})', { k: keyLabel(keyBinding('returnSwap')) })} onReturn={() => swapReturn(tabId)} onExpire={() => hideReturn(tabId)} />;
}
