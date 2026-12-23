// Adding WebAiTeX to a phone's Home Screen: the web app manifest, the
// browser's own install prompt where it has one, and the steps to offer after
// a sign-in by hand, once per browser and site.
import { getState, setState } from './store.js';

const SHOWN = 'webaitex.homeScreenOffered';
const shownBefore = () => { try { return !!localStorage.getItem(SHOWN); } catch { return true; /* storage blocked: it would come back every time */ } };
const recordShown = () => { try { localStorage.setItem(SHOWN, String(Date.now())); } catch { /* blocked */ } };

/**
 * The browser of a phone whose steps are known: 'ios-safari', 'ios-chrome',
 * 'android-chrome', 'android-firefox' or 'android-samsung'; 'android' for
 * another Android browser (only its own install prompt); null otherwise.
 */
export function phoneBrowser(ua = navigator.userAgent || '') {
  if (/iPhone|iPod/.test(ua)) {
    if (/CriOS\//.test(ua)) return 'ios-chrome';
    if (/(FxiOS|EdgiOS|OPiOS|OPT|DuckDuckGo|Brave|GSA|YaBrowser|MicroMessenger|Instagram|FBAN|FBAV|Line)\b/.test(ua)) return null;
    return /Version\/[\d.]+.*Safari\//.test(ua) ? 'ios-safari' : null; // (an app's own web view has no Safari/)
  }
  if (/Android/.test(ua) && /Mobile/.test(ua)) {
    if (/; wv\)|MicroMessenger|Instagram|FBAN|FBAV/.test(ua)) return null;
    if (/Firefox\//.test(ua)) return 'android-firefox';
    if (/SamsungBrowser\//.test(ua)) return 'android-samsung';
    if (/(EdgA|OPR|YaBrowser|UCBrowser|MiuiBrowser|DuckDuckGo|Vivaldi|HuaweiBrowser|HeyTapBrowser|VivoBrowser)\//.test(ua)) return 'android';
    return /Chrome\//.test(ua) ? 'android-chrome' : null;
  }
  return null;
}

/** Opened from the Home Screen, as an app of its own. */
export const standalone = () => !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

let installEvent = null; // the browser's install prompt, held until Install is tapped

/** On a phone's pages of the workbench: the manifest, and the browser's install events. */
export function watchInstall() {
  if (!phoneBrowser()) return;
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.href = '/app.webmanifest';
  document.head.append(link);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    if (getState().homeScreen) setState({ homeScreen: { ...getState().homeScreen, install: true } });
  });
  window.addEventListener('appinstalled', () => { installEvent = null; recordShown(); setState({ homeScreen: null }); });
}

/** Show the offer, unless it was shown in this browser before, this is the app already, or the page is plain HTTP. */
export function offerHomeScreen() {
  const browser = phoneBrowser();
  if (!browser || standalone() || !window.isSecureContext || shownBefore()) return;
  if (browser === 'android' && !installEvent) return; // its steps are not known
  recordShown();
  setState({ homeScreen: { browser, install: !!installEvent } });
}

/** Install, tapped: the browser's own prompt (it can be opened once). */
export async function installApp() {
  const e = installEvent;
  installEvent = null;
  if (e) { try { await e.prompt(); await e.userChoice; } catch { /* closed */ } }
  setState({ homeScreen: null });
}
