import { installPageAddress } from './pageaddress.js';
import { themeName } from '../shared/themes.js';
import { render } from 'preact';
import { clearDirectoryCache } from './repository-browser/core.js';
import { forgetProjects } from './projects.js';
import { useEffect } from 'preact/hooks';
import 'katex/dist/katex.min.css';
import './styles.css';
import './tooltip.js';
import './hint.js';
import { api, live, setUnauthorizedHandler } from './api.js';
import { initState, useStore, setState, getState } from './store.js';
import { applyLanguage, watchLanguage } from './i18n.js';
import { watchScheme } from './colorscheme.js';
import { loadSettings, loadCapabilities, handleLive, isOpen, scheduleWorkspaceSave } from './actions.js';
import { followPageAddress } from './address.js';
import { Workbench } from './components/Workbench.jsx';
import { Login, Dialog, Toasts, Lightbox, pageOutboundIp } from './components/Chrome.jsx';
import { CodeViewer } from './components/ChatMessages.jsx';
import './diagrams.js';
import { TrashDialog } from './components/TrashDialog.jsx';
import { rememberLoadedVersion } from './serverupdate.js';
import { UpdateBar } from './components/UpdateBar.jsx';
import { ShareApp } from './share/ShareApp.jsx';
import { initLayoutModes } from './layoutmodes.js';
import { watchScrollBars } from './rails.js';
import { MobileApp } from './mobile/MobileApp.jsx';
import { watchMobile } from './mobile/mode.js';
import { NotificationPopups, PauseLinkDialog, handleNotification, handleNotifyLink, loadNotifications } from './components/Notifications.jsx';
import { TaskSettingsDialog } from './components/GoalTask.jsx';
import { RecordingMark } from './components/Recording.jsx';
import { DesktopProjects, startDesktopProjects } from './components/Projects.jsx';
import { TitleBar, hasTitleBar } from './components/TitleBar.jsx';
import { AddressField } from './components/AddressField.jsx';
import { UpdateNoticesDialog } from './components/Updates.jsx';
import { HomeScreenDialog } from './components/HomeScreen.jsx';
import { afterSignIn } from './aftersignin.js';
import { watchInstall } from './homescreen.js';
import { PasskeyHandoffPage, PasskeyReminder, openPasskeySettingsFromUrl } from './components/Passkeys.jsx';
import { startDesktopMenu } from './desktopmenu.js';
import { desktop } from './desktop.js';
import { startDraftFieldMemory } from './sendtoagent.js';
import { startTypeFocus } from './typefocus.js';
import { followNoteSources } from './notes.js';
import { OpenInAppPrompt, decideOpenInApp } from './components/OpenInApp.jsx';
import { LocalRefusal, HttpWarning } from './components/Safety.jsx';

// Every request to this server reports the page's address (update37), before any request is made.
installPageAddress();

initState({
  auth: null, settings: { language: 'en' }, repo: null, tabs: [], activeTabId: null, activity: 'files',
  layout: { sidebarSize: 400 }, paperStatus: {}, diagnostics: {}, reviews: {}, draftStore: null, suggestions: {}, chats: {},
  conversations: {}, agentSettings: {}, toasts: [], expandedDirs: {}, selectedDir: '.',
});
initLayoutModes();
watchScrollBars();

async function boot({ manual = false } = {}) {
  decideOpenInApp(); // a direct link opened from outside: offered to the desktop app (before its target opens here)
  // Local mode has no sign-in (and no outbound IP lookup). Otherwise one visit
  // per page load restores access (renewing the session and the cookie) or
  // reports that this browser must verify first.
  // A page on a non-loopback host cannot be local mode (local mode answers
  // loopback hosts only): its IP lookup starts alongside /api/auth.
  if (!/^(localhost|127\.[\d.]+|\[.*\])$/i.test(location.hostname)) pageOutboundIp();
  const mode = await api.get('/api/auth');
  setState({ authInfo: mode });
  const a = mode.mode === 'local' ? mode : await api.post('/api/session/visit', { browserIp: await pageOutboundIp() });
  // The server's version, shown before sign-in too (kept when a later 401 replaces auth).
  setState({ auth: a, serverVersion: mode.version || a.version || getState().serverVersion || null });
  applyLanguage(); // the server's Language (GET /api/auth), or this device's
  rememberLoadedVersion(mode.version || a.version);
  if (!a.authenticated) return;
  await loadSettings();
  live.connect();
  loadCapabilities();
  loadNotifications();
  // The link the page was opened with (after sign-in, if it was needed): its address, or one from a Telegram or
  // email notification. The desktop app's Add a passkey opens /?settings=passkeys in the browser.
  await followPageAddress(() => { openPasskeySettingsFromUrl(); return handleNotifyLink(); });
  // The reminder after a sign-in.
  afterSignIn({ local: mode.mode === 'local', manual });
  // Desktop apps: folders and project entries opened from the system (pending ones arrive now).
  startDesktopProjects().catch((e) => console.error(e));
}

// Desktop apps: the menu bar shows this window's shortcuts and enabled items (also before sign-in).
startDesktopMenu();
startDraftFieldMemory();
startTypeFocus();
followNoteSources(); // Notes follow edits of the code they quote

window.addEventListener('webaitex:origin-rejected', (e) => setState({ originRejected: e.detail }));
// Local mode refused this page (update37): nothing else runs, the WebSocket stays closed.
window.addEventListener('webaitex:local-refused', (e) => { live.close(); setState({ localRefused: e.detail }); });

// A 401 from a background request: show the sign-in (or verification) page without renewing anything.
setUnauthorizedHandler((data) => {
  clearDirectoryCache(); // signed out: no cached listings
  forgetProjects();
  if (data && data.verify) {
    // Ask which verification this browser needs (the visit renews nothing for it).
    api.post('/api/session/visit').then((a) => setState({ auth: a })).catch(() => setState({ auth: { authenticated: false } }));
    return;
  }
  setState({ auth: { authenticated: false } });
});
// Middle-click gestures (suggestions, drafts, Notes, file links) cancel their
// mousedown. On Linux the browser pastes the primary selection into the
// focused text field on the middle button's mouseup, so cancel that too.
// A plain middle-click into a text field still pastes.
let middleGesture = false;
window.addEventListener('mousedown', (e) => { if (e.button === 1) middleGesture = e.defaultPrevented; });
window.addEventListener('mouseup', (e) => { if (e.button === 1 && middleGesture) { e.preventDefault(); middleGesture = false; } });

live.on(handleLive);
window.addEventListener('pagehide', () => live.leaving());
window.addEventListener('pageshow', (e) => { if (e.persisted) live.sendDocs(); });
live.on((msg) => {
  if (msg.repo && !isOpen(msg.repo)) return;
  if (msg.type === 'notification') handleNotification(msg.event);
  if (msg.type === 'notifications') setState({ notifications: msg.view });
});

// Persist layout-affecting changes.
let lastLayout = null;
setInterval(() => {
  const s = getState();
  const l = JSON.stringify([s.layout, s.activity]);
  if (l !== lastLayout) { lastLayout = l; scheduleWorkspaceSave(); }
}, 1000);

function App() {
  const auth = useStore((s) => s.auth);
  // The UI style (theme name); light or dark is colorscheme.js's (data-scheme).
  const theme = useStore((s) => themeName(s.settings && s.settings.theme));
  const language = useStore((s) => s.settings?.language || 'en');
  const mobile = useStore((s) => !!s.mobile);
  const refused = useStore((s) => s.localRefused || null);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const bar = desktop && !refused ? <>{hasTitleBar() && <TitleBar />}<AddressField /></> : hasTitleBar() ? <TitleBar /> : null;
  if (refused) return <>{bar}<LocalRefusal refusal={refused} /></>;
  if (!auth) return <>{bar}<div class="boot">WebAiTeX</div></>;
  if (!auth.authenticated) return <>{bar}<HttpWarning /><Login onDone={() => { setState({ revoked: false }); boot({ manual: true }); }} /><Toasts /><OpenInAppPrompt /></>;
  return (
    <>
      {bar}
      <HttpWarning />
      <UpdateBar />
      {mobile ? <MobileApp /> : <Workbench />}
      <TrashDialog />
      <Dialog />
      <Toasts />
      <Lightbox />
      <CodeViewer />
      <PasskeyReminder />
      <UpdateNoticesDialog />
      <HomeScreenDialog />
      <NotificationPopups />
      <PauseLinkDialog />
      <TaskSettingsDialog />
      <RecordingMark />
      <DesktopProjects />
      <OpenInAppPrompt />
    </>
  );
}

// A share link (/s/<uuid>) opens the guest reader: no workbench, no sign-in.
watchMobile();
watchScheme(); // light or dark on <html data-scheme>, on every page
const shareMatch = /^\/s\/([0-9a-fA-F-]{36})\/?$/.exec(location.pathname);
// The browser page of the desktop app's passkey sign-in (no workbench, no sign-in of its own).
const handoffId = new URLSearchParams(location.search).get('passkey-handoff');
if (shareMatch) {
  render(<><ShareApp id={shareMatch[1].toLowerCase()} /><Lightbox /><Toasts /></>, document.getElementById('app'));
} else if (handoffId && /^[A-Za-z0-9_-]{10,64}$/.test(handoffId)) {
  watchLanguage();
  render(<><PasskeyHandoffPage id={handoffId} /><Toasts /></>, document.getElementById('app'));
} else {
  watchLanguage();
  watchInstall();
  render(<App />, document.getElementById('app'));
  boot().catch((e) => { console.error(e); setState({ auth: { authenticated: false } }); });
}
