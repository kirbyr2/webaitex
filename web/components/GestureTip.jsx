// The first-use tip for Note gestures: once per browser sign-in session, the
// first explicit click on Pointer (preview) or Normal editing (source) shows
// that pane's active gestures, with Show details opening their settings.
import { useEffect } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { gesturesEnabled, gestureSummary, editingTooltip } from '../prefs.js';
import { IconClose } from './icons.jsx';

const storeKey = () => `webaitex.gestureTip.${(getState().auth || {}).sessionId || 'anon'}`;

function seen() {
  const mem = getState().gestureTipShown;
  if (mem) return mem;
  try { return JSON.parse(localStorage.getItem(storeKey()) || '{}') || {}; } catch { return {}; }
}

/** Call from an explicit click on the Pointer / Normal editing tool. */
export function noteToolClicked(kind) {
  if (!gesturesEnabled()) return;
  const done = seen();
  if (done[kind]) return;
  const next = { ...done, [kind]: true };
  try { localStorage.setItem(storeKey(), JSON.stringify(next)); } catch { /* private mode: this page only */ }
  setState({ gestureTipShown: next, gestureTip: { kind, at: Date.now() } });
}

export function GestureTip() {
  const tip = useStore((s) => s.gestureTip || null);
  useEffect(() => {
    if (!tip) return undefined;
    const key = (e) => { if (e.key === 'Escape') setState({ gestureTip: null }); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [tip && tip.at]);
  if (!tip) return null;
  const lines = gestureSummary(tip.kind) || [];
  const head = tip.kind === 'source' ? editingTooltip().split('\n')[0] : t('Pointer mode: left-click and drag read and select as usual. Note shortcuts:');
  return (
    <div class="gesture-tip" role="status" data-kind={tip.kind}>
      <button class="btn icon tiny gesture-tip-close" title={t('Dismiss')} aria-label={t('Dismiss')} onClick={() => setState({ gestureTip: null })}><IconClose size={12} /></button>
      <b>{head}</b>
      <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      <div class="row-actions">
        <button class="btn small" onClick={() => {
          setState({ gestureTip: null, activity: 'settings', settingsPage: 'shortcuts', settingsAnchor: { id: tip.kind === 'source' ? 'gestures-source' : 'gestures-preview', at: Date.now() } });
        }}>{t('Show details')}</button>
        <button class="btn small ghost" onClick={() => setState({ gestureTip: null })}>{t('Got it')}</button>
      </div>
    </div>
  );
}
