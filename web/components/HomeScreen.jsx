// Add to Home Screen, offered on a phone after a sign-in (homescreen.js).
import { useEffect } from 'preact/hooks';
import { t } from '../i18n.js';
import { setState, useStore } from '../store.js';
import { installApp } from '../homescreen.js';

/** The steps of a browser, in its own words. */
function steps(browser) {
  switch (browser) {
    case 'ios-safari': return [t('Tap Share (some versions keep it behind the “…” button).'), t('Choose “Add to Home Screen”.'), t('Tap “Add”. If “Open as Web App” appears, leave it on.')];
    case 'ios-chrome': return [t('Tap Share at the end of the address bar.'), t('Choose “Add to Home Screen”.'), t('Tap “Add”. If “Open as Web App” appears, leave it on.')];
    case 'android-chrome': return [t('Tap the ⋮ menu.'), t('Choose “Add to Home screen” or “Install app” (the name depends on the version).'), t('Confirm with “Install” or “Add”.')];
    case 'android-firefox': return [t('Tap the ⋮ menu.'), t('Choose “Add to Home screen” or “Install” (the name depends on the version).'), t('Confirm with “Add”.')];
    case 'android-samsung': return [t('Tap the ≡ menu.'), t('Choose “Add page to” (or “Add to”), then “Home screen”.'), t('Confirm with “Add”.')];
    default: return [];
  }
}

export function HomeScreenDialog() {
  const offer = useStore((s) => s.homeScreen || null);
  const close = () => setState({ homeScreen: null });
  useEffect(() => {
    if (!offer) return undefined;
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [!!offer]);
  if (!offer) return null;
  return (
    <div class="modal-back" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal home-screen" role="dialog" aria-modal="true" aria-label={t('Add WebAiTeX to the Home Screen')} data-home-screen={offer.install ? 'install' : offer.browser}>
        <div class="modal-title">{t('Add WebAiTeX to the Home Screen')}</div>
        <p>{t('Opened from there, it has the whole screen to itself, like an app.')}</p>
        {!offer.install && <ol>{steps(offer.browser).map((x) => <li key={x}>{x}</li>)}</ol>}
        <div class="row-actions">
          {offer.install && <button class="btn primary" data-action="home-screen-install" onClick={installApp}>{t('Install')}</button>}
          <button class="btn" data-action="home-screen-close" onClick={close}>{offer.install ? t('Not now') : t('Got it')}</button>
        </div>
      </div>
    </div>
  );
}
