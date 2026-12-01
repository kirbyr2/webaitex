import { render } from 'preact';
import { clearDirectoryCache } from './repository-browser/core.js';
import { useEffect } from 'preact/hooks';
import 'katex/dist/katex.min.css';
import './styles.css';
import './tooltip.js';
import { api, live, setUnauthorizedHandler } from './api.js';
import { initState, useStore, setState, getState } from './store.js';
import { browserLanguage } from './i18n.js';
import { loadSettings, loadCapabilities, openFromUrl, handleLive, scheduleWorkspaceSave } from './actions.js';
import { Workbench } from './components/Workbench.jsx';
import { Login, Dialog, Toasts, Lightbox, pageOutboundIp } from './components/Chrome.jsx';
import { ShareApp } from './share/ShareApp.jsx';
import { initLayoutModes } from './layoutmodes.js';
import { MobileApp, watchMobile } from './mobile/MobileApp.jsx';
import { NotificationPopups, PauseLinkDialog, handleNotification, handleNotifyLink, loadNotifications } from './components/Notifications.jsx';
import { TaskSettingsDialog } from './components/GoalTask.jsx';
import { DesktopProjects, startDesktopProjects } from './components/Projects.jsx';

initState({
  auth: null, settings: { language: 'en' }, repo: null, tabs: [], activeTabId: null, activity: 'files',
  layout: { sidebarSize: 400 }, paperStatus: {}, diagnostics: {}, reviews: {}, draftStore: null, suggestions: {}, chats: {},
  conversations: {}, agentSettings: {}, toasts: [], expandedDirs: {}, selectedDir: '.',
});
initLayoutModes();

async function boot() {
  // Local mode has no sign-in (and no outbound IP lookup). Otherwise one visit
  // per page load restores access (renewing the session and the cookie) or
  // reports that this browser must verify first.
  const mode = await api.get('/api/auth');
  const a = mode.mode === 'local' ? mode : await api.post('/api/session/visit', { browserIp: await pageOutboundIp() });
  // The server's version, shown before sign-in too (kept when a later 401 replaces auth).
  setState({ auth: a, serverVersion: mode.version || a.version || getState().serverVersion || null, settings: { ...getState().settings, language: browserLanguage() } });
  if (!a.authenticated) return;
  await loadSettings();
  live.connect();
  loadCapabilities();
  loadNotifications();
  await openFromUrl();
  // A link from a Telegram or email notification (after sign-in, if it was needed).
  handleNotifyLink();
  // Desktop apps: folders and project entries opened from the system (pending ones arrive now).
  startDesktopProjects().catch((e) => console.error(e));
}

// A 401 from a background request: show the sign-in (or verification) page without renewing anything.
setUnauthorizedHandler((data) => {
  clearDirectoryCache(); // signed out: no cached listings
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
live.on((msg) => {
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
  const theme = useStore((s) => (s.settings && s.settings.theme) || 'light');
  const language = useStore((s) => s.settings?.language || 'en');
  const mobile = useStore((s) => !!s.mobile);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  if (!auth) return <div class="boot">WebAiTeX</div>;
  if (!auth.authenticated) return <><Login onDone={() => { setState({ revoked: false }); boot(); }} /><Toasts /></>;
  return (
    <>
      {mobile ? <MobileApp /> : <Workbench />}
      <Dialog />
      <Toasts />
      <Lightbox />
      <NotificationPopups />
      <PauseLinkDialog />
      <TaskSettingsDialog />
      <DesktopProjects />
    </>
  );
}

// A share link (/s/<uuid>) opens the guest reader: no workbench, no sign-in.
watchMobile();
const shareMatch = /^\/s\/([0-9a-fA-F-]{36})\/?$/.exec(location.pathname);
if (shareMatch) {
  render(<><ShareApp id={shareMatch[1].toLowerCase()} /><Toasts /></>, document.getElementById('app'));
} else {
  render(<App />, document.getElementById('app'));
  boot().catch((e) => { console.error(e); setState({ auth: { authenticated: false } }); });
}
