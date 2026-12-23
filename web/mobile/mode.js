// Phone or desktop layout (update38 §10): by the screen, not the window, so a
// phone stays a phone in both orientations and a narrow desktop window stays
// a desktop. Settings → UI can fix either one, for this browser only.
import { setState, getState } from '../store.js';
import { phoneViewport } from './viewport.js';

/** A screen whose shorter side is at most this many px is a phone's. */
export const PHONE_SIDE = 500;
const KEY = 'webaitex.deviceMode';
export const DEVICE_MODES = ['auto', 'phone', 'desktop'];

export const smallScreen = (scr = window.screen) => !!scr && Math.min(scr.width, scr.height) > 0 && Math.min(scr.width, scr.height) <= PHONE_SIDE;

/** The choice of this browser: 'auto' (by the screen), 'phone' or 'desktop'. */
export function deviceMode() {
  try { const v = localStorage.getItem(KEY); return DEVICE_MODES.includes(v) ? v : 'auto'; } catch { return 'auto'; }
}

export const phoneMode = (mode = deviceMode(), scr = window.screen) => (mode === 'auto' ? smallScreen(scr) : mode === 'phone');

let apply = () => {};
export function setDeviceMode(mode) {
  try { if (mode === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch { /* storage blocked: this page only */ }
  apply(mode);
}

/** Keep state.mobile (and the phone's viewport) as the screen and the choice say. */
export function watchMobile() {
  if (typeof window === 'undefined') return;
  let chosen = null;
  apply = (mode = null) => {
    if (mode) chosen = mode;
    const phone = phoneMode(chosen || deviceMode());
    phoneViewport(phone, window, { small: smallScreen() });
    if (!!getState().mobile !== phone || getState().deviceMode !== (chosen || deviceMode())) setState({ mobile: phone, deviceMode: chosen || deviceMode() });
  };
  apply();
  // A foldable opened, a window moved to another screen; the choice made in another tab.
  window.addEventListener('resize', () => apply());
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { chosen = null; apply(); } });
}
