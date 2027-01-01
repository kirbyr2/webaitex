// Settings: a category list (This Project while a repository is open / UI / Shortcuts and gestures /
// Agents / LaTeX / Login) and one page per category, with a way back. Opening Settings or the agent list never asks the
// CLIs for their models; only opening an agent's default-model picker does.
import { TRIM_DEFAULT_OPTIONS } from '../pdf/trim.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { clearDirectoryCache } from '../repository-browser/core.js';
import { useStore, setState, getState } from '../store.js';
import { allAgentsOrdered, activityLayout } from '../../shared/activity.js';
import { t, LANGUAGES, deviceLanguage, uiLocale } from '../i18n.js';
import { deviceDark, onDeviceSchemeChange } from '../colorscheme.js';
import { BrowserNotificationSwitch } from './Notifications.jsx';
import { shareUrl } from './ShareDialog.jsx';
import { errorToast, toast, saveSettings, confirmDialog, refreshModels, loadCapabilities, clearSuggestions, copyText, signOut, restoreDefaultShortcuts, restoreAllDefaultSettings, refreshTexTools, localMode, resetRepoState, typeInTerminal } from '../actions.js';
import { IconChevronRight, IconChevronLeft, IconRefresh, IconCodex, IconAntigravity, IconClaudeCode, IconTerminal } from './icons.jsx';
import { CopyCommand, NeedsAdmin, RunAs } from './CopyHelp.jsx';
import { PanelLayout } from './PanelLayout.jsx';
import { useSettingScope, ScopeProvider, ScopeBar, Mark, GlobalOnly, useScope, leaveRepoMode, enterRepoMode, openRepoOf } from './SettingScope.jsx';
import { READER_DEFAULTS, EDITOR_DEFAULTS } from '../prefs.js';
import {
  GESTURE_ACTIONS, MOUSE_CHOICES, KEY_CHOICES, gestureBindings, gestureConflicts, gesturesEnabled,
  mouseName, KEY_ACTIONS, KEY_REFERENCE, KEY_SET, keyBinding, keyBindingPatch, keyLabel, keyFromEvent, keyConflict, isMac,
} from '../prefs.js';
import { NotificationSettings } from './Notifications.jsx';
import { PasskeySettings } from './Passkeys.jsx';
import { CheckForUpdatesButton, CliVersion } from './Updates.jsx';
import { RestartBackend } from './RestartBackend.jsx';
import { confirmRisky, cliValue } from './risky.jsx';
import { desktop } from '../desktop.js';
import { pickAndUploadIcon } from '../iconupload.js';
import { NATIVE_NAMES, agentListParts } from '../agentnames.js';
import { AgentIcon, UserMark, userAvatar } from './AgentIcon.jsx';
import { setDeviceMode } from '../mobile/mode.js';
import { ipPairValue } from '../../shared/ip.js';
import { can } from '../../shared/agentfeatures.js';
import { REPO_TYPES } from '../../shared/repotypes.js';
import { repoTypeName, useProjectInfo } from '../repotype.js';
import { TagsField } from '../repository-browser/ProjectsView.jsx';

const AGENT_NAME = NATIVE_NAMES;
const HARNESS_ICONS = { codex: IconCodex, claude: IconClaudeCode, antigravity: IconAntigravity };
const EFFORT_NAMES = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };
const ENGINES = [['project', 'Use project engine'], ['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX']];

/** What a browser does with an action's key, for the note under it (update30: per shortcut). */
function browserTakes(what) {
  if (what === 'newTab') return t('May be taken by the browser: Chrome and Safari use this key to open a new tab. It always works in the desktop app.');
  if (what === 'reopenTab') return t('May be taken by the browser: Chrome and Safari use this key to reopen a closed tab. It always works in the desktop app.');
  return t('May be taken by the browser: Chrome and Safari use this key for their own settings. It always works in the desktop app.');
}

function fmt(ms) { return ms ? new Date(ms).toLocaleString(uiLocale()) : '—'; }

const go = (page) => setState({ settingsPage: page, settingsAnchor: null });

function PageHead({ title, back = null }) {
  return (
    <div class="panel-title settings-head">
      {back !== undefined && back !== false && (
        <button class="btn icon tiny settings-back" title={t('Back')} aria-label={t('Back')} onClick={() => go(back)}><IconChevronLeft size={14} /></button>
      )}
      <span>{title}</span>
    </div>
  );
}

function Check({ checked, onChange, children, title }) {
  return <label class="check" title={title || undefined}><input type="checkbox" role="switch" checked={!!checked} onChange={(e) => onChange(e.currentTarget.checked)} /> {children}</label>;
}

/** A text input saved on blur (or Enter). */
function TextSetting({ k, label, help, placeholder, type = 'text', settings, min, max, confirm = null, children = null, save = null, mark = null }) {
  const [v, setV] = useState(settings[k] ?? '');
  useEffect(() => setV(settings[k] ?? ''), [settings[k]]);
  const busy = useRef(false);
  const commit = async () => {
    const val = type === 'number' ? Number(v) : v;
    if (val === settings[k] || busy.current) return;
    // A setting that can lock you out (or moves links) says first what happens.
    if (confirm) {
      busy.current = true;
      const ok = await confirm(val, settings[k]);
      busy.current = false;
      if (!ok) { setV(settings[k] ?? ''); return; }
    }
    if (save) save(val); else saveSettings({ [k]: val });
  };
  return (
    <label class="field">
      <span>{mark}{label}</span>
      <input type={type} value={v} min={min} max={max} placeholder={placeholder || ''} onInput={(e) => setV(e.currentTarget.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      {help && <span class="help">{help}</span>}
      {children}
    </label>
  );
}

/**
 * The server root (web Settings → Root): where links and entries are relative
 * to, and where the repository browser starts. In the desktop app on Another
 * server, this computer's optional root for it (the local root, for links) is
 * shown beside it, read-only; on This computer there is one folder.
 */
function RootSetting({ settings, info }) {
  const [local, setLocal] = useState(null);
  useEffect(() => {
    if (!desktop) return undefined;
    let live = true;
    const load = () => desktop.localRoot().then((r) => { if (live) setLocal(r || {}); }).catch(() => {});
    load();
    window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, []);
  const confirm = (val, old) => confirmDialog(t('Change the root?'), (
    <div class="listen-confirm root-confirm">
      <div><span class="muted">{t('Current')}</span> <code>{old || info.home}</code></div>
      <div><span class="muted">{t('New')}</span> <code>{val || info.home}</code></div>
      <p>{t('Relative links and .webaitex entries will now resolve against the new root. That is the intended way to move a tree: move the folder, then change the root.')}</p>
    </div>
  ), { okLabel: t('Change root') });
  return (
    <TextSetting k="fileBrowserRoot" settings={settings} label={t('Root')} placeholder={info.home} confirm={confirm}
      help={t('The root of your WebAiTeX tree on the server. Links and entries store paths relative to it, and the repository browser starts here. Empty = home directory of the service user.')}>
      <span class="help root-scope">{t('The root is not a security boundary: AI agents can read anything the WebAiTeX user can, and the Terminal is an unrestricted shell. Files outside the root open normally; only their link, share and entry items are disabled.')}</span>
      {desktop && desktop.files === 'server' ? (
        <span class="root-other" data-local-root>
          <span class="muted small">{t('This computer’s root (optional)')}</span>
          {local && local.localRoot ? <code>{local.localRoot}</code> : <span class="muted small">{t('Not set')}</span>}
          <span class="muted small">{t('Optional. A folder on this computer with the same tree as the server root, for example one synced with Syncthing. It’s used only for links: opening WebAiTeX links and project entries (.webaitex) that are on this computer, and Copy Link. Projects on this server are opened in the repository browser either way. WebAiTeX doesn’t sync files.')}</span>
          <button type="button" class="btn small" data-action="set-local-root" onClick={() => desktop.showRootDialog()}>{t('Set this computer’s root…')}</button>
        </span>
      ) : !desktop ? <span class="help">{t('In the desktop app, a server on another computer can have a local root: a folder there with the same tree as this root, used only for links. It is set in the app, under Manage Servers.')}</span> : null}
    </TextSetting>
  );
}

/** A multiline template with explicit Save / Revert / Restore default. */
function TemplateSetting({ k, title, help, def, id }) {
  const saved = useStore((s) => (s.settings || {})[k] ?? def ?? '');
  const [v, setV] = useState(saved);
  useEffect(() => setV(saved), [saved]);
  const dirty = v !== saved;
  return (
    <section id={id}>
      <h4>{title}</h4>
      {help && <p class="muted small">{help}</p>}
      <textarea class="template-editor" spellcheck={false} rows={Math.min(18, Math.max(6, v.split('\n').length + 1))} value={v} aria-label={title}
        onInput={(e) => setV(e.currentTarget.value)} />
      <div class="row-actions">
        <button class="btn small primary" disabled={!dirty} onClick={() => saveSettings({ [k]: v })}>{t('Save')}</button>
        <button class="btn small" disabled={!dirty} onClick={() => setV(saved)}>{t('Revert')}</button>
        <button class="btn small" disabled={v === def} onClick={() => { setV(def); saveSettings({ [k]: def }); }}>{t('Restore default')}</button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function CategoryList() {
  const agentAuth = useStore((s) => s.agentAuth);
  const repo = useStore(openRepoOf);
  // The grouping of 0.3.7 (update24): by function; a repository's own settings are a mode of the UI and LaTeX pages.
  const cats = [
    repo && { id: 'project', label: t('This Project'), help: t('{n}: its type, its tags and its WebAiTeX state', { n: repo.name }) },
    { id: 'ui', label: t('UI'), help: t('Language, appearance, toolbar, layout, reader and editor defaults') },
    { id: 'shortcuts', label: t('Shortcuts and gestures'), help: t('Mouse gestures for Notes, keyboard shortcuts and tab switching') },
    { id: 'agents', label: t('Agents'), help: t('Codex, Claude Code and Antigravity: sign-in, default model, effort and speed') },
    { id: 'latex', label: t('LaTeX'), help: t('Build and review mode, TeX and BibTeX paths, templates for new repositories and new files') },
    { id: 'login', label: t('Login and Security'), help: localMode() ? t('Local mode and the listening address') : t('Browser sign-in, signed-in devices, server and cookies') },
    { id: 'notifications', label: t('Notifications'), help: t('Telegram and email: verification codes, sign-in logs and agent events') },
    !localMode() && { id: 'sharing', label: t('Sharing'), help: t('Share links: copy or revoke them') },
    { id: 'about', label: t('About Server'), help: t('The server’s version, its updates and its configuration directory') },
  ].filter(Boolean);
  return (
    <>
    <div class="settings-cats" role="list">
      {cats.map((c) => (
        <button key={c.id} role="listitem" class="settings-cat" data-page={c.id} onClick={() => go(c.id)} title={t('Open {x} settings', { x: c.label })}>
          <span class="settings-cat-text"><b>{c.label}</b><span class="muted small">{c.help}</span></span>
          {c.id === 'agents' && agentAuth && <span class="settings-cat-badges">{allAgentsOrdered(activityLayout(getState())).map((a) => <span key={a} class={`dot ${agentAuth[a] && agentAuth[a].signedIn ? 'ok' : 'bad'}`} title={`${AGENT_NAME[a]}: ${agentAuth[a] && agentAuth[a].signedIn ? t('Signed in') : t('Not signed in')}`} />)}</span>}
          <IconChevronRight size={14} />
        </button>
      ))}
    </div>
    <section class="settings-reset">
      <button class="btn" data-action="restore-all-settings" onClick={() => restoreAllDefaultSettings()}
        title={t('Preferences return to their defaults; repositories, documents, conversations, drafts, sign-in and share links are kept')}>{t('Restore all default settings')}</button>
    </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// UI

const TRIM_NAMES = Object.fromEntries(TRIM_DEFAULT_OPTIONS.map(([v, label]) => [v, label]));
const onOff = (v) => (v ? t('On') : t('Off'));

/** Reader defaults: each field has its own dot in a repository (update24). */
function ReaderDefaults() {
  const { values, save: put } = useScope();
  const r = { ...READER_DEFAULTS, ...(values.readerDefaults || {}) };
  const save = (patch) => put('readerDefaults', patch);
  const m = (f, fmt) => <Mark path={`readerDefaults.${f}`} fmt={fmt} />;
  const views = { pdf: t('PDF'), tex: t('Source'), split: t('Split'), preview: t('Preview'), source: t('Source') };
  return (
    <section id="reader-defaults">
      <h4>{t('Reader defaults')}</h4>
      <p class="muted small">{t('New views start with these “…” menu preferences.')}</p>
      <label class="field"><span>{m('pdfZoom', (v) => (v === 'fit-page' ? t('Fit page') : t('Fit width')))}{t('PDF zoom')}</span>
        <select data-setting="pdfZoom" value={r.pdfZoom} onChange={(e) => save({ pdfZoom: e.currentTarget.value })}>
          <option value="fit-width">{t('Fit width')}</option>
          <option value="fit-page">{t('Fit page')}</option>
        </select>
      </label>
      {/* Every PDF with no trim saved; a PDF's own choice wins. */}
      <label class="field"><span><Mark path="trimDefault" fmt={(v) => t(TRIM_NAMES[v] || v)} />{t('Default trim for new PDFs')}</span>
        <select data-setting="trimDefault" value={values.trimDefault || 'whole'} onChange={(e) => put('trimDefault', e.currentTarget.value)}>
          {TRIM_DEFAULT_OPTIONS.map(([v, label]) => <option value={v}>{t(label)}</option>)}
        </select>
      </label>
      <Check checked={r.showLineNumbers} onChange={(v) => save({ showLineNumbers: v })}>{m('showLineNumbers', onOff)}{t('Show line numbers')}</Check>
      <Check checked={r.wordWrap} onChange={(v) => save({ wordWrap: v })}>{m('wordWrap', onOff)}{t('Word wrap')}</Check>
      <Check checked={r.syncScroll} onChange={(v) => save({ syncScroll: v })}>{m('syncScroll', onOff)}{t('Sync scroll')}</Check>
      <Check checked={r.showStatusBar} onChange={(v) => save({ showStatusBar: v })}>{m('showStatusBar', onOff)}{t('Show editor status bar')}</Check>
      <label class="field"><span>{m('paperView', (v) => views[v] || v)}{t('Papers open in')}</span>
        <select data-setting="paperView" value={r.paperView} onChange={(e) => save({ paperView: e.currentTarget.value })}>
          <option value="pdf">{t('PDF')}</option>
          <option value="tex">{t('Source')}</option>
          <option value="split">{t('Split')}</option>
        </select>
      </label>
      <label class="field"><span>{m('docView', (v) => views[v] || v)}{t('Markdown and HTML open in')}</span>
        <select data-setting="docView" value={r.docView} onChange={(e) => save({ docView: e.currentTarget.value })}>
          <option value="preview">{t('Preview')}</option>
          <option value="source">{t('Source')}</option>
          <option value="split">{t('Split')}</option>
        </select>
      </label>
      <label class="field"><span>{m('mdZoom', (v) => `${Math.round(v * 100)}%`)}{t('Markdown text size')}</span>
        <select data-setting="mdZoom" value={String(r.mdZoom)} onChange={(e) => save({ mdZoom: Number(e.currentTarget.value) })}>
          {[0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((z) => <option key={z} value={String(z)}>{Math.round(z * 100)}%</option>)}
        </select>
      </label>
    </section>
  );
}

function EditorDefaults() {
  const { values, save: put } = useScope();
  const e = { ...EDITOR_DEFAULTS, ...(values.editorDefaults || {}) };
  const save = (patch) => put('editorDefaults', patch);
  const m = (f, fmt) => <Mark path={`editorDefaults.${f}`} fmt={fmt} />;
  return (
    <section id="editor-defaults">
      <h4>{t('Editor defaults')}</h4>
      <label class="field"><span>{m('fontSize', (v) => `${v}px`)}{t('Source font size')}</span>
        <select data-setting="fontSize" value={String(e.fontSize)} onChange={(ev) => save({ fontSize: Number(ev.currentTarget.value) })}>
          {[10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24].map((n) => <option key={n} value={String(n)}>{n}px</option>)}
        </select>
      </label>
      <label class="field"><span>{m('tabWidth')}{t('Tab width')}</span>
        <select data-setting="tabWidth" value={String(e.tabWidth)} onChange={(ev) => save({ tabWidth: Number(ev.currentTarget.value) })}>
          {[2, 3, 4, 6, 8].map((n) => <option key={n} value={String(n)}>{n}</option>)}
        </select>
      </label>
      <label class="field"><span>{m('indentWithTabs', (v) => (v ? t('Tab character') : t('Spaces')))}{t('Indentation')}</span>
        <select data-setting="indentWithTabs" value={e.indentWithTabs ? 'tabs' : 'spaces'} onChange={(ev) => save({ indentWithTabs: ev.currentTarget.value === 'tabs' })}>
          <option value="spaces">{t('Spaces')}</option>
          <option value="tabs">{t('Tab character')}</option>
        </select>
      </label>
    </section>
  );
}

function GestureContext({ context, title, bindings, onChange }) {
  const conflicts = gestureConflicts(context, bindings);
  const inConflict = (id) => conflicts.some((c) => c.actions.includes(id));
  // Rows with the same controls share one heading line: drag actions (mouse +
  // key) and click actions (mouse + Shift + left-click).
  const groups = [
    { kind: 'drag', actions: GESTURE_ACTIONS[context].filter((a) => a.drag), second: t('Key + left drag') },
    { kind: 'click', actions: GESTURE_ACTIONS[context].filter((a) => !a.drag), second: t('Left-click shortcut') },
  ].filter((g) => g.actions.length);
  const row = (a) => {
    const b = bindings[a.id];
    const mice = MOUSE_CHOICES[context][a.drag ? 'drag' : 'click'];
    return (
      <div key={a.id} class={`gesture-row ${inConflict(a.id) ? 'conflict' : ''}`} data-action={a.id}>
        <div class="gesture-name">{t(a.label)}</div>
        <div class="gesture-controls">
          <label class="gesture-ctl"><span class="ctl-label">{t('Mouse')}</span>
            <select value={b.mouse || ''} aria-label={`${t(a.label)} — ${t('Mouse')}`} onChange={(e) => onChange(a.id, { ...b, mouse: e.currentTarget.value || null })}>
              <option value="">{t('None')}</option>
              {mice.map((m) => <option key={m} value={m}>{mouseName(m)}</option>)}
            </select>
          </label>
          {a.drag ? (
            <label class="gesture-ctl"><span class="ctl-label">{t('Key + left drag')}</span>
              <select value={b.key || ''} aria-label={`${t(a.label)} — ${t('Key + left drag')}`} onChange={(e) => onChange(a.id, { ...b, key: e.currentTarget.value || null })}>
                <option value="">{t('None')}</option>
                {KEY_CHOICES.map((k) => <option key={k} value={k}>{k === 'Alt' && isMac ? 'Option' : t(k)}</option>)}
              </select>
            </label>
          ) : (
            <label class="gesture-ctl check small gesture-left-clicks">
              <input type="checkbox" role="switch" data-shortcut="shiftClick" checked={!!b.shiftClick} aria-label={`${t(a.label)} — ${t('Shift + left-click')}`} onChange={(e) => onChange(a.id, { ...b, shiftClick: e.currentTarget.checked })} />
              <span>{t('Shift + left-click')}</span>
            </label>
          )}
        </div>
      </div>
    );
  };
  return (
    <div class="gesture-context" data-context={context} id={`gestures-${context}`}>
      <b class="gesture-context-title">{title}</b>
      {groups.map((g) => (
        <div key={g.kind} class="gesture-group" data-kind={g.kind}>
          <div class="gesture-head" aria-hidden="true"><span>{t('Action')}</span><span>{t('Mouse')}</span><span>{g.second}</span></div>
          {g.actions.map(row)}
        </div>
      ))}
      {conflicts.length > 0 && <div class="warn-text small" role="alert">{conflicts.map((c) => t('“{v}” is used by: {a}. Each gesture must be unique.', { v: c.value.includes('+left-drag') ? t('{k}+drag', { k: c.value.split('+')[0] }) : mouseName(c.value), a: c.actions.map((id) => t(GESTURE_ACTIONS[context].find((x) => x.id === id).label)).join(', ') })).join(' ')}</div>}
      <details class="gesture-help">
        <summary>{t('How these gestures work')}</summary>
        <dl>
          {GESTURE_ACTIONS[context].map((a) => [<dt key={`${a.id}-t`}>{t(a.label)}</dt>, <dd key={`${a.id}-d`}>{t(a.help)}</dd>])}
        </dl>
        <p>{t('A gesture starts when the pointer moves about 5 px with the button down. Esc cancels it; releasing a key during the drag does not.')}</p>
        <p>{t('A double-click always selects the word under the pointer.')}</p>
      </details>
    </div>
  );
}

function ShortcutRow({ action }) {
  useStore((s) => s.settings);
  const cur = keyBinding(action.id);
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(null);
  const conflict = pending ? keyConflict(action.id, pending) : null;
  // Only this action in this client's set (macOS, or Windows and Linux): the server merges it.
  const save = (keys) => saveSettings(keyBindingPatch(action.id, keys));
  return (
    <div class="shortcut-row" data-action={action.id}>
      <div class="gesture-name"><span>{t(action.label)}</span><span class="muted small">{t(action.where)}</span></div>
      <button class={`btn small key-capture ${recording ? 'on' : ''}`} aria-label={t('Change the shortcut for {a}', { a: t(action.label) })} title={t('Click, then press the new key combination')}
        onClick={() => { setRecording(true); setPending(null); }}
        onBlur={() => setRecording(false)}
        onKeyDown={(e) => {
          if (!recording) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') { setRecording(false); setPending(null); return; }
          const k = keyFromEvent(e);
          if (!k) return;
          setPending(k);
          setRecording(false);
          if (!keyConflict(action.id, k)) save(k);
        }}>
        <kbd>{recording ? t('Press keys…') : keyLabel(pending && conflict ? pending : cur)}</kbd>
      </button>
      <button class="btn small" data-action="key-none" disabled={cur === null && !pending} title={t('No keyboard shortcut for this action')} onClick={() => { setPending(null); save(''); }}>{t('None')}</button>
      <button class="btn small" disabled={cur === action.def && !pending} onClick={() => { setPending(null); save(null); }}>{t('Restore default')}</button>
      {action.browserMayTake && !desktop && <div class="muted small" data-note="browser-may-take">{browserTakes(action.browserMayTake)}</div>}
      {conflict && <div class="warn-text small" role="alert">{t('{k} is already used for {a}. Choose another combination.', { k: keyLabel(pending), a: conflict })}</div>}
    </div>
  );
}

function GestureSettings({ settings }) {
  const enabled = gesturesEnabled();
  const saved = { preview: gestureBindings('preview'), source: gestureBindings('source') };
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft({ preview: gestureBindings('preview'), source: gestureBindings('source') }), [JSON.stringify((settings.gestures || {}).bindings || {})]);
  const change = (context, id, b) => {
    const next = { ...draft, [context]: { ...draft[context], [id]: b } };
    setDraft(next);
    // Only a conflict-free guide is saved.
    if (!gestureConflicts('preview', next.preview).length && !gestureConflicts('source', next.source).length) {
      saveSettings({ gestures: { bindings: { ...next.preview, ...next.source } } });
    }
  };
  return (
    <section id="gestures">
      <p class="muted small">{t('Mouse gestures create Notes in Pointer mode (PDF and Markdown preview) and Normal editing mode (source). The toolbar modes keep working as before.')}</p>
      <h4 class="sub">{t('Mouse gestures')}</h4>
      <Check checked={enabled} onChange={(v) => saveSettings({ gestures: { enabled: v } })}>{t('Note mouse shortcuts')}</Check>
      <div class={enabled ? '' : 'disabled-block'} aria-disabled={!enabled}>
        <GestureContext context="preview" title={t('PDF / Markdown preview')} bindings={draft.preview} onChange={(id, b) => change('preview', id, b)} />
        <GestureContext context="source" title={t('TeX / Markdown source')} bindings={draft.source} onChange={(id, b) => change('source', id, b)} />
      </div>
      <div class="row-actions">
        <button class="btn small" onClick={() => { saveSettings({ gestures: { enabled: true, bindings: {} } }); setDraft({ preview: gestureBindings('preview', { settings: {} }), source: gestureBindings('source', { settings: {} }) }); }}>{t('Restore default gestures')}</button>
        <button class="btn small" onClick={() => setState({ gestureTipShown: {} })}>{t('Show first-use tips again')}</button>
      </div>
      <h4 id="keyboard-shortcuts">{t('Keyboard shortcuts')}</h4>
      <p class="muted small" data-note="key-set" data-set={KEY_SET}>{KEY_SET === 'mac' ? t('These shortcuts are for macOS. Windows and Linux have their own.') : t('These shortcuts are for Windows and Linux. macOS has its own.')}</p>
      {KEY_ACTIONS.map((a) => <ShortcutRow key={a.id} action={a} />)}
      <div class="row-actions">
        <button class="btn small" data-action="restore-shortcuts" onClick={() => restoreDefaultShortcuts()}>{KEY_SET === 'mac' ? t('Restore All macOS Shortcuts') : t('Restore All Windows and Linux Shortcuts')}</button>
      </div>
      <div class="tab-direction" data-setting="tab-direction">
        <Check checked={settings.reverseTrackpadTabs !== false} onChange={(v) => saveSettings({ reverseTrackpadTabs: v })} title={t('Document tabs, draft tabs and conversation tabs')}>{t('Reverse horizontal trackpad swipes')}</Check>
        <Check checked={settings.reverseWheelTabs === true} onChange={(v) => saveSettings({ reverseWheelTabs: v })} title={t('Document tabs, draft tabs and conversation tabs')}>{t('Reverse horizontal mouse wheel')}</Check>
      </div>
      {desktop && <p class="muted small" data-note="menu-bar">{t('In the desktop app, these actions are also in the menu bar (View, Window, File and Edit), which shows the same keys.')}</p>}
      <div class="key-ref-wrap">
        <table class="key-ref">
          <tbody>
            {KEY_REFERENCE.filter((r) => !r.desktop || desktop).map((r) => <tr key={r.keys}><td><kbd>{keyLabel(r.keys)}</kbd></td><td>{t(r.label)}</td><td class="muted small">{t(r.where)}</td></tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Every shortcut and gesture setting lives on this page. */
function ShortcutsPage() {
  const settings = useStore((s) => s.settings || {});
  return <GestureSettings settings={settings} />;
}

/**
 * Upload… for an image setting: pick a file, convert and upload it
 * (iconupload.js), then save its name; a failure shows under the field.
 */
function useIconUpload(save) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const upload = async () => {
    setErr(null);
    setBusy(true);
    try {
      const name = await pickAndUploadIcon();
      if (name) await save(name);
    } catch (e) {
      setErr(e.userMessage ? e.message : t('The image could not be uploaded: {e}', { e: e.message || String(e) }));
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, setErr, upload };
}

/** The avatar on your chat messages: the built-in one by default, an uploaded image, or none (Delete). */
function AvatarSetting() {
  const cur = useStore(userAvatar);
  const { busy, err, setErr, upload } = useIconUpload((name) => saveSettings({ userAvatar: name }));
  return (
    <div id="user-avatar" class="field image-setting" data-setting="user-avatar">
      <span>{t('Avatar')}</span>
      <span class="image-setting-row">
        <span class="image-preview avatar-preview" data-preview={cur ? (cur === 'default' ? 'default' : 'uploaded') : 'none'}>{cur ? <UserMark size={32} /> : <span class="muted small">{t('None')}</span>}</span>
        <button class="btn small" data-action="upload-avatar" disabled={busy} onClick={upload}>{busy ? t('Uploading…') : t('Upload…')}</button>
        <button class="btn small" data-action="delete-avatar" disabled={!cur} onClick={() => { setErr(null); saveSettings({ userAvatar: null }); }}>{t('Delete')}</button>
        <button class="btn small" data-action="restore-avatar" disabled={cur === 'default'} onClick={() => { setErr(null); saveSettings({ userAvatar: 'default' }); }}>{t('Restore default')}</button>
      </span>
      {err ? <span class="error small" role="alert">{err}</span> : <span class="muted small">{t('Your avatar appears at the top right of your chat messages. Upload an SVG, PNG, JPEG or WebP file up to 5 MB. For SVG and PNG, you can use a transparent background and skip the extra padding around the image.')}</span>}
    </div>
  );
}

/**
 * Language and Appearance for every device (0.4.0 §2): Follow browser (each
 * device's own: the browser's, or the desktop app's menu bar) or one value.
 * Under each, what this device uses, and in the desktop app where to change it.
 */
function DisplaySettings({ settings }) {
  useStore((s) => s.settings && s.settings.language); // again when the device's language changes
  const [, redraw] = useState(0);
  useEffect(() => onDeviceSchemeChange(() => redraw((n) => n + 1)), []);
  const lang = settings.uiLanguage || 'browser';
  const look = settings.uiAppearance || 'browser';
  const devLang = (LANGUAGES.find((l) => l.id === deviceLanguage()) || LANGUAGES[0]).label;
  const devLook = deviceDark() ? t('Dark') : t('Light');
  return (
    <section id="display-settings">
      <h4>{t('Language and appearance')}</h4>
      <label class="field"><span>{t('Language')}</span>
        <select data-setting="uiLanguage" value={lang} onChange={(e) => saveSettings({ uiLanguage: e.currentTarget.value })}>
          <option value="browser">{t('Follow browser')}</option>
          {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </label>
      <div class="muted small" data-note="language-device">{t('This device is using {x}.', { x: devLang })}{desktop ? ` ${t('Change it in the menu bar under View → Language.')}` : ''}</div>
      <label class="field"><span>{t('Appearance')}</span>
        <select data-setting="uiAppearance" value={look} onChange={(e) => saveSettings({ uiAppearance: e.currentTarget.value })}>
          <option value="browser">{t('Follow browser')}</option>
          <option value="light">{t('Light')}</option>
          <option value="dark">{t('Dark')}</option>
        </select>
      </label>
      <div class="muted small" data-note="appearance-device">{t('This device is using {x}.', { x: devLook })}{desktop ? ` ${t('Change it in the menu bar under View → Appearance.')}` : ''}</div>
      <p class="muted small">{t('Follow browser: each device uses its own. Any other choice applies to every device.')}</p>
    </section>
  );
}

/** Phone or desktop layout on this device (mobile/mode.js). */
function DeviceModeSetting() {
  const mode = useStore((s) => s.deviceMode || 'auto');
  const phone = useStore((s) => !!s.mobile);
  return (
    <>
      <label class="field"><span>{t('Screen layout')}</span>
        <select data-setting="deviceMode" value={mode} onChange={(e) => setDeviceMode(e.currentTarget.value)}>
          <option value="auto">{t('Automatic')}</option>
          <option value="phone">{t('Phone mode (touch)')}</option>
          <option value="desktop">{t('Desktop mode (mouse and keyboard)')}</option>
        </select>
      </label>
      <div class="muted small" data-note="device-mode">{mode === 'auto' ? `${t('Automatic: phone mode on a phone’s screen, desktop mode on any other.')} ` : ''}{t('This device is using {x}.', { x: phone ? t('Phone mode (touch)') : t('Desktop mode (mouse and keyboard)') })}</div>
    </>
  );
}

// ---------------------------------------------------------------------------
// This Project (update46): what belongs only to the open repository and has no
// global value. Changes take effect at once, in the Projects table too.

function ProjectPage() {
  const repo = useStore(openRepoOf);
  const v = useProjectInfo(repo.path);
  const choose = async (type) => {
    try { await api.put('/api/repo/type', { repo: repo.path, type }); } catch (e) { errorToast(e); }
  };
  const own = (page, label) => <button type="button" class="link-btn" data-action={`set-${page}-for-repository`} onClick={() => enterRepoMode(page)}>{label}</button>;
  return (
    <div data-project-page={repo.path}>
      <section>
        <h4 data-project-name>{repo.name}</h4>
        <code class="project-location" data-project-location>{repo.path}</code>
      </section>
      <section id="project-type">
        <label class="field"><span>{t('Project type')}</span>
          <select data-setting="projectType" value={v ? v.type : ''} onChange={(e) => choose(e.currentTarget.value)}>
            {!v && <option value="" />}
            {REPO_TYPES.map((x) => <option key={x} value={x}>{repoTypeName(x)}</option>)}
          </select>
        </label>
        <p class="muted small">{t('It decides what agents are told about working in this project.')}</p>
      </section>
      <section id="project-tags">
        <h4>{t('Tags')}</h4>
        {v && <TagsField path={repo.path} tags={v.tags} />}
        <p class="muted small">{t('For finding it under Projects in the repository browser. They are kept in its .webaitex-local/, never in its files.')}</p>
      </section>
      <section>
        <button class="btn" data-action="reset-repo-state" title={t('Empty this repository’s .webaitex-local/: tabs, reading positions, unsent drafts, the trash, its settings, type and tags, review snapshots and build caches')}
          onClick={() => resetRepoState(repo.path)}>{t('Reset WebAiTeX state for this repository…')}</button>
      </section>
      <section><p class="muted small" data-own-settings>{t('What a repository can set differently from the global settings:')} {own('ui', t('UI'))} · {own('latex', t('LaTeX'))}</p></section>
    </div>
  );
}

function UiPage() {
  const scope = useSettingScope('ui');
  const settings = scope.global;
  const { values, save } = scope;
  const info = useStore((s) => s.serverInfo || {});
  return (
    <ScopeProvider scope={scope}>
      <ScopeBar />
      <GlobalOnly>
        <DisplaySettings settings={settings} />
        {!desktop && (
          <section id="this-device">
            <h4>{t('This device')}</h4>
            <p class="muted small">{t('Kept in this browser only.')}</p>
            <DeviceModeSetting />
            <BrowserNotificationSwitch />
          </section>
        )}
        <section>
          <h4>{t('General')}</h4>
          <div id="root-setting"><RootSetting settings={settings} info={info} /></div>
          <div id="auto-focus-prompt" data-setting="autoFocusPrompt">
            <Check checked={settings.autoFocusPrompt !== false} onChange={(v) => saveSettings({ autoFocusPrompt: v })}>{t('Automatically focus the Prompt')}</Check>
            <p class="muted small">{t('On a computer: typing while you read a document or the chat goes to the Prompt, and the Prompt has the focus again when a reply ends, if you had stayed there. Tab accepts a suggestion either way.')}</p>
          </div>
          <AvatarSetting />
        </section>
      </GlobalOnly>
      <PanelLayout />
      <section id="layout-settings">
        <h4>{t('Layout defaults')}</h4>
        <label class="field"><span><Mark path="swapPanels" fmt={(v) => (v ? t('Right') : t('Left'))} />{t('Default sidebar side')}</span>
          <select data-setting="swapPanels" value={values.swapPanels ? 'right' : 'left'} onChange={(e) => save('swapPanels', e.currentTarget.value === 'right')}>
            <option value="left">{t('Left (document on the right)')}</option>
            <option value="right">{t('Right (document on the left)')}</option>
          </select>
        </label>
        <label class="field"><span><Mark path="swapSplit" fmt={(v) => (v ? t('PDF or preview left, source right') : t('Source left, PDF or preview right'))} />{t('Default Split order')}</span>
          <select data-setting="swapSplit" value={values.swapSplit ? 'preview-left' : 'source-left'} onChange={(e) => save('swapSplit', e.currentTarget.value === 'preview-left')}>
            <option value="source-left">{t('Source left, PDF or preview right')}</option>
            <option value="preview-left">{t('PDF or preview left, source right')}</option>
          </select>
        </label>
        <p class="muted small">{t('Dragging the sidebar to the other edge, or clicking Split again, swaps sides for the current session or tab only.')}</p>
      </section>
      <ReaderDefaults />
      <EditorDefaults />
    </ScopeProvider>
  );
}

// ---------------------------------------------------------------------------
// Agents

function AgentList() {
  const agentAuth = useStore((s) => s.agentAuth);
  const settings = useStore((s) => s.settings || {});
  const info = useStore((s) => s.serverInfo || {});
  useEffect(() => { loadCapabilities(); }, []); // sign-in state only; the model list is not refreshed here
  return (
    <section>
      {/* Both agents, also a hidden one (it can still be signed in and configured), in the sidebar's order. */}
      {allAgentsOrdered(activityLayout(getState())).map((a) => {
        const st = agentAuth && agentAuth[a];
        const Harness = HARNESS_ICONS[a];
        const parts = agentListParts(a, { settings });
        return (
          <button key={a} class={`settings-cat agent-entry ${a}`} data-agent={a} onClick={() => go(`agent:${a}`)} title={t('Open {x} settings', { x: AGENT_NAME[a] })}>
            {/* "harness + model", each with its icon; an uploaded icon is the model's. */}
            <span class="settings-cat-text"><b data-agent-label class="agent-parts">
              <Harness size={18} data-icon="harness" /><span data-part="harness">{parts.harness}</span>
              <span class="plus">+</span>
              <AgentIcon agent={a} size={18} data-icon="model" /><span data-part="model">{parts.model}</span>
            </b>
              <span class={`status-pill ${st && st.signedIn ? 'accepted' : 'rejected'}`}>{st ? (st.signedIn ? t('Signed in') : t('Not signed in')) : '…'}</span>
            </span>
            <IconChevronRight size={14} />
          </button>
        );
      })}
      <div class="muted small pad">{t('Sandbox: Claude Code — {c}; Codex — {x}; Antigravity — its own (agy acp --sandbox with Allow all).', { c: info.sandbox ? info.sandbox.claude : '…', x: info.sandbox ? info.sandbox.codex : '…' })}</div>
    </section>
  );
}

/** Sign-in state and controls: the CLI's sign-in command typed into the Terminal (not on phones, which have none) or copied, and check again. */
function SignIn({ agent }) {
  const st = useStore((s) => (s.agentAuth || {})[agent]);
  const phone = useStore((s) => !!s.mobile);
  const [checking, setChecking] = useState(false);
  const check = async () => { setChecking(true); await loadCapabilities(); setChecking(false); };
  if (!st) return <div class="muted small">…</div>;
  const again = (label) => <button class="btn small" data-action="check-again" disabled={checking} onClick={check}><IconRefresh size={13} /> {checking ? t('Checking…') : label}</button>;
  // Not installed: how to install it, or the path in Settings that leads nowhere.
  if (st.installed === false) {
    const how = st.install;
    const typed = how && how.terminal && !phone;
    return (
      <section class="agent-signin" id="sign-in" data-installed="false">
        <h4>{t('Installation')}</h4>
        <div class="agent-status"><span class="status-pill rejected">{t('Not installed')}</span></div>
        {how ? <>
          <p class="muted small">{t('The {a} CLI is not installed on this server. Install it with the command below, then sign in.', { a: NATIVE_NAMES[agent] })}</p>
          <CopyCommand command={how.command} label={how.terminal || phone ? t('Copy the install command') : null} primary={!how.terminal && !phone} />
          {how.sudo && (phone || !how.terminal) ? <NeedsAdmin phone={phone} /> : <RunAs only={phone} />}
          {typed && <p class="muted small">{t('The button types this command into the Terminal panel; it runs when you press Enter there.')}</p>}
        </> : <p class="muted small">{t('There is no program at the path set for it: {p}', { p: st.missingPath })}</p>}
        <div class="row-actions">
          {typed && <button class="btn small primary" data-action="install-cli" onClick={() => typeInTerminal(how.command)}><IconTerminal size={13} /> {t('Type in the Terminal')}</button>}
          {again(t('Check again'))}
        </div>
      </section>
    );
  }
  return (
    <section class="agent-signin" id="sign-in">
      <h4>{t('Sign-in')}</h4>
      <div class="agent-status">
        <span class={`status-pill ${st.signedIn ? 'accepted' : 'rejected'}`}>{st.signedIn ? t('Signed in') : t('Not signed in')}</span>
        {st.detail && <span class="muted small">{st.detail}</span>}
      </div>
      {!st.signedIn && <p class="muted small">{t('Sign in on the server with the command below, follow its instructions, then check again.')}</p>}
      <CopyCommand command={st.signInCommand} label={t('Copy the sign-in command')} />
      <RunAs only={phone} />
      {!phone && <p class="muted small">{t('The button types this command into the Terminal panel; it runs when you press Enter there.')}</p>}
      <div class="row-actions">
        {!phone && <button class={`btn small ${st.signedIn ? '' : 'primary'}`} data-action="sign-in-cli" onClick={() => typeInTerminal(st.signInCommand)}>
          <IconTerminal size={13} /> {st.signedIn ? t('Sign in again in the Terminal') : t('Sign in in the Terminal')}
        </button>}
        {again(phone ? t('Check again') : t('Check sign-in status'))}
      </div>
    </section>
  );
}

/**
 * Customize third-party model name and icon: appearance only, per harness.
 * Off by default; on, a display name and an uploaded icon. Blank values fall
 * back to the native ones; switching off keeps the values.
 */
function AppearanceSetting({ agent, settings }) {
  const a = { enabled: false, name: '', icon: '', ...(((settings.agentAppearance || {})[agent]) || {}) };
  const [name, setName] = useState(a.name);
  useEffect(() => setName(a.name), [a.name]);
  const save = (patch) => saveSettings({ agentAppearance: { [agent]: patch } });
  const commitName = (raw) => { const v = raw.trim(); if (v !== a.name) save({ name: v }); };
  const { busy, err, setErr, upload } = useIconUpload((icon) => save({ icon }));
  const native = NATIVE_NAMES[agent];
  const [before, after] = t('Download the model’s SVG logo from an open icon library such as {x}, then upload it.').split('{x}');
  return (
    <section id="agent-appearance" data-agent={agent}>
      <h4>{t('Customize third-party model name and icon')}</h4>
      <Check checked={a.enabled} onChange={(v) => save({ enabled: v })}>{t('Customize third-party model name and icon')}</Check>
      <p class="muted small">{t('For a compatible model configured in the {a} CLI on this server. Only how the panel looks changes: sign-in, models and conversations stay {a}’s.', { a: native })}</p>
      {a.enabled && (
        <div class="agent-appearance-fields">
          <label class="field"><span>{t('Display name')}</span>
            <input type="text" value={name} maxLength={40} placeholder={native} data-setting="agent-name"
              onInput={(e) => setName(e.currentTarget.value)} onBlur={(e) => commitName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitName(e.currentTarget.value); } }} />
          </label>
          <div class="field image-setting" data-setting="agent-icon">
            <span>{t('Icon')}</span>
            <span class="image-setting-row">
              <span class="image-preview" data-preview={a.icon ? 'uploaded' : 'native'}><AgentIcon agent={agent} size={32} /></span>
              <button class="btn small" data-action="upload-icon" disabled={busy} onClick={upload}>{busy ? t('Uploading…') : t('Upload…')}</button>
              <button class="btn small" data-action="remove-icon" disabled={!a.icon} onClick={() => { setErr(null); save({ icon: '' }); }}>{t('Remove')}</button>
              <span class="muted small" data-note="icon-tip">{t('For SVG and PNG, you can use a transparent background and skip the extra padding around the image.')}</span>
            </span>
            {err && <span class="error small" role="alert">{err}</span>}
            <span class="muted small" data-note="icon-library">{before}<a href="https://lobehub.com/icons" target="_blank" rel="noopener">LobeHub Icons</a>{after}</span>
          </div>
          <span class="help">{t('Blank: the native name and icon.')}</span>
        </div>
      )}
    </section>
  );
}

/**
 * The model picker shows the saved choice; opening it asks the CLI for its
 * current models. The list is placed against the picker itself (not the
 * sidebar, which clips it), opens upward when there is more room above, and
 * is scrolled into view; it stays usable while the models load.
 */
function ModelPicker({ agent, value, nd, onPick }) {
  const caps = useStore((s) => (s.caps || {})[agent]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [up, setUp] = useState(false);
  const ref = useRef();
  const listRef = useRef();
  const models = (caps && caps.models) || [];
  const cur = models.find((m) => m.id === value);
  const label = value ? (cur ? cur.displayName : value) : `${t('Use CLI default')}${nd.modelName || nd.model ? ` (${nd.modelName || nd.model})` : ''}`;
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key); };
  }, [open]);
  // Room below in the scrolling settings page (or the window), else above.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!open || !list || !ref.current) return;
    const btn = ref.current.querySelector('.model-picker-btn').getBoundingClientRect();
    const scroller = ref.current.closest('.panel-body') || document.documentElement;
    const box = scroller === document.documentElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    const need = Math.min(list.scrollHeight, 300) + 8;
    const below = box.bottom - btn.bottom;
    const above = btn.top - box.top;
    const nextUp = below < need && above > below;
    if (nextUp !== up) { setUp(nextUp); return; }
    // Scroll only the settings page (never the sidebar around it) to show the whole list.
    if (scroller === document.documentElement) return;
    const r = list.getBoundingClientRect();
    if (r.bottom > box.bottom) scroller.scrollTop += Math.min(r.bottom - box.bottom + 6, r.top - box.top);
    else if (r.top < box.top) scroller.scrollTop -= box.top - r.top + 6;
  }, [open, up, loading, models.length]);
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setUp(false);
    setOpen(true);
    setLoading(true);
    await refreshModels(agent);
    setLoading(false);
  };
  return (
    <div class="model-picker" ref={ref}>
      <span class="field-label">{t('Model')}</span>
      <button class="btn model-picker-btn" aria-haspopup="listbox" aria-expanded={open} data-saved={value || ''} onClick={toggle} title={t('Choose the default model (the list is fetched from the CLI when opened)')}>
        <span class="ellipsis">{label}</span><span class="caret">▾</span>
      </button>
      {open && (
        <div class={`menu model-picker-list${up ? ' up' : ''}`} role="listbox" ref={listRef}>
          {loading && <div class="menu-label">{t('Loading models…')}</div>}
          <button role="option" aria-selected={!value} class={`menu-item ${!value ? 'checked' : ''}`} onClick={() => { setOpen(false); onPick(null, null); }}>{t('Use CLI default')}{nd.modelName || nd.model ? ` (${nd.modelName || nd.model})` : ''}</button>
          {models.map((m) => (
            <button key={m.id} role="option" data-model={m.id} aria-selected={value === m.id} class={`menu-item ${value === m.id ? 'checked' : ''}`} onClick={() => { setOpen(false); onPick(m.id, m); }}>
              {m.displayName}{m.description ? <span class="muted small"> — {m.description}</span> : null}
            </button>
          ))}
          {!loading && !models.length && <div class="menu-label">{t('No models reported. Is the agent signed in?')}</div>}
        </div>
      )}
    </div>
  );
}

function AgentPage({ agent }) {
  const settings = useStore((s) => s.settings || {});
  const st = useStore((s) => (s.agentAuth || {})[agent]);
  const caps = useStore((s) => (s.caps || {})[agent]);
  const d = { model: null, effort: null, speed: null, ...((settings.agentDefaults || {})[agent] || {}) };
  const models = (caps && caps.models) || [];
  const nd = (caps && caps.nativeDefaults) || {};
  const model = models.find((m) => m.id === (d.model || nd.model)) || models.find((m) => m.model === (d.model || nd.model)) || null;
  // Only what the selected model supports (unknown models: nothing beyond the CLI default).
  const efforts = model ? model.efforts || [] : [];
  const speeds = model ? model.speeds || [] : [];
  const save = (patch) => saveSettings({ agentDefaults: { [agent]: { ...d, ...patch } } });
  const cli = (v) => t('Use CLI default') + (v ? ` (${v})` : '');
  const predict = ((settings.predictNext || {})[agent]) !== false;
  return (
    <>
      <SignIn agent={agent} />
      <section id="cli-version" data-agent={agent}>
        <h4>{t('CLI version')}</h4>
        <CliVersion agent={agent} />
      </section>
      <AppearanceSetting agent={agent} settings={settings} />
      <section id="agent-defaults" data-agent={agent}>
        <h4>{t('Defaults for new conversations')}</h4>
        {!(st && st.signedIn) ? <p class="muted small">{t('Sign in to choose a default model, effort and speed.')}</p> : (
          <div class="agent-defaults" data-agent={agent}>
            <p class="muted small">{t('New conversations start with these settings. In a conversation, “Set default” in the model popover restores them.')}</p>
            <ModelPicker agent={agent} value={d.model} nd={nd} onPick={(id, m) => {
              save({ model: id, effort: d.effort && m && !(m.efforts || []).includes(d.effort) ? null : (m || !id ? d.effort : null), speed: d.speed && d.speed !== 'standard' && m && !(m.speeds || []).some((x) => x.id === d.speed) ? null : d.speed });
            }} />
            <label class="field"><span>{t('Effort')}</span>
              <select value={d.effort && efforts.includes(d.effort) ? d.effort : ''} onChange={(e) => save({ effort: e.currentTarget.value || null })}>
                <option value="">{cli(model && model.defaultEffort ? t(EFFORT_NAMES[model.defaultEffort] || model.defaultEffort) : (nd.effort && !d.model ? t(EFFORT_NAMES[nd.effort] || nd.effort) : ''))}</option>
                {efforts.map((x) => <option key={x} value={x}>{t(EFFORT_NAMES[x] || x)}</option>)}
              </select>
            </label>
            <label class="field"><span>{t('Speed')}</span>
              <select value={d.speed && (d.speed === 'standard' || speeds.some((x) => x.id === d.speed)) ? d.speed : ''} onChange={(e) => save({ speed: e.currentTarget.value || null })} disabled={!speeds.length}>
                <option value="">{cli(nd.speed ? (nd.speed === 'standard' ? t('Standard') : nd.speed) : '')}</option>
                {speeds.length > 0 && <option value="standard">{t('Standard')}</option>}
                {speeds.map((x) => <option key={x.id} value={x.id}>{t(x.name)}{x.description ? ` — ${x.description}` : ''}</option>)}
              </select>
            </label>
            {!speeds.length && <span class="help">{t('This model has no speed options.')}</span>}
          </div>
        )}
      </section>
      {can(agent, 'compact') && <section id="context-reminder" data-agent={agent}>
        <h4>{t('Context reminder')}</h4>
        <label class="field inline"><span>{t('Remind me when context usage exceeds')}</span>
          <input type="number" min="1" max="100" step="1" style={{ width: '5em' }} data-context-threshold
            value={((settings.contextReminder || {})[agent]) || 80}
            onChange={(e) => { const v = Math.round(Number(e.currentTarget.value)); if (v >= 1 && v <= 100) saveSettings({ contextReminder: { [agent]: v } }); else e.currentTarget.value = String(((settings.contextReminder || {})[agent]) || 80); }} /> %
        </label>
        <p class="muted small">{t('Measured by the agent itself; without its figures there is no reminder. The reminder offers Compact now or a reminder at a higher usage; it never compacts by itself. Compact conversation… in the Send menu opens it at any time.')}</p>
      </section>}
      {can(agent, 'suggestions') && <section id="predict-next">
        <h4>{t('Predict next message')}</h4>
        <Check checked={predict} onChange={(v) => { saveSettings({ predictNext: { [agent]: v } }); if (!v) clearSuggestions(agent); }}>
          {t('Suggest my next message in the empty composer')}
        </Check>
        <p class="muted small">{t('After each reply, a likely next message appears as faint text. Tab or a click accepts it (on a phone: a space or a tap); typing anything else dismisses it.')}</p>
      </section>}
    </>
  );
}

// ---------------------------------------------------------------------------
// LaTeX

const TEX_TOOL_NAMES = ['latexmk', 'synctex', 'pdflatex', 'xelatex', 'lualatex'];

/** Where the TeX programs are found (the TeX bin directory first, then the service's PATH). */
function TexEnvironment({ settings, tools }) {
  const missing = !tools.latexmk || !tools.synctex;
  return (
    <section id="tex-environment">
      <h4>{t('LaTeX environment')}</h4>
      <TextSetting k="texBinDir" settings={settings} label={t('TeX bin directory')} placeholder={t('use the system PATH')}
        help={t('The folder that holds latexmk, synctex and pdflatex, e.g. /usr/local/texlive/2026/bin/x86_64-linux or ~/.TinyTeX/bin/x86_64-linux. Builds, PDF ↔ source jumps and formula previews look for their programs here first.')} />
      <ul class="tex-tools">
        {TEX_TOOL_NAMES.map((n) => (
          <li key={n} class={tools[n] ? 'found' : 'missing'}>
            <span class="tex-tool-mark" aria-hidden="true">{tools[n] ? '✓' : '✗'}</span>
            <code>{n}</code>
            <span class="tex-tool-path">{tools[n] || t('not found')}</span>
          </li>
        ))}
      </ul>
      {missing && <p class="tex-tools-warn small">{t('latexmk and synctex are needed to build papers and to jump between the PDF and the source. Install TeX Live or TinyTeX, then enter its bin directory above.')}</p>}
      <button class="btn small" onClick={refreshTexTools}>{t('Check again')}</button>
    </section>
  );
}

function LatexPage() {
  const scope = useSettingScope('latex');
  const settings = scope.global;
  const { values, save } = scope;
  const info = useStore((s) => s.serverInfo || {});
  const encs = info.encodings || ['UTF-8'];
  const defs = info.templateDefaults || {};
  const nt = { encoding: 'UTF-8', engine: 'project', ...(values.newTexDefaults || {}) };
  const engineName = (v) => t((ENGINES.find(([id]) => id === v) || [v, v])[1]);
  return (
    <ScopeProvider scope={scope}>
      <ScopeBar />
      <section id="build-review">
        <h4>{t('Building and review')}</h4>
        <label class="field"><span><Mark path="autoBuild" fmt={(v) => (v ? t('Automatic') : t('Manual'))} />{t('Build mode')}</span>
          <select data-setting="autoBuild" value={values.autoBuild ? 'auto' : 'manual'} onChange={(e) => save('autoBuild', e.currentTarget.value === 'auto')}>
            <option value="auto">{t('Automatic')}</option>
            <option value="manual">{t('Manual')}</option>
          </select>
        </label>
        <label class="field"><span><Mark path="reviewMode" fmt={(v) => (v === 'review' ? t('Review each change') : t('Direct edits'))} />{t('Review mode')}</span>
          <select data-setting="reviewMode" value={values.reviewMode || 'direct'} onChange={(e) => save('reviewMode', e.currentTarget.value)}>
            <option value="direct">{t('Direct edits')}</option>
            <option value="review">{t('Review each change')}</option>
          </select>
        </label>
      </section>
      <GlobalOnly><TexEnvironment settings={settings} tools={info.texTools || {}} /></GlobalOnly>
      <section id="build-paths">
        <h4>{t('Building')}</h4>
        <TextSetting k="texmfHome" settings={values} save={(v) => save('texmfHome', v)} mark={<Mark path="texmfHome" />} label={t('Personal texmf tree (TEXMFHOME)')} placeholder={t('inherit from the VPS TeX environment')} help={t('Optional. Used for builds, e.g. a tree with your packages and the Zotero-managed .bib file.')} />
        <TextSetting k="bibInputs" settings={values} save={(v) => save('bibInputs', v)} mark={<Mark path="bibInputs" />} label={t('Extra BibTeX directories (BIBINPUTS)')} placeholder={t('optional')} />
      </section>
      <section id="new-tex-defaults">
        <h4>{t('New TeX file defaults')}</h4>
        <label class="field"><span><Mark path="newTexDefaults.encoding" />{t('Encoding')}</span>
          <select data-setting="newTexEncoding" value={nt.encoding} onChange={(e) => save('newTexDefaults', { encoding: e.currentTarget.value })}>
            {encs.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label class="field"><span><Mark path="newTexDefaults.engine" fmt={engineName} />{t('Engine')}</span>
          <select data-setting="newTexEngine" value={nt.engine} onChange={(e) => save('newTexDefaults', { engine: e.currentTarget.value })}>
            {ENGINES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </select>
        </label>
        <p class="muted small">{t('A new .tex file starts with % !TeX encoding and, unless the project engine is used, % !TeX program lines.')}</p>
      </section>
      <section id="md-encoding">
        <h4>{t('Markdown encoding default')}</h4>
        <label class="field"><span><Mark path="mdEncoding" />{t('Encoding')}</span>
          <select data-setting="mdEncoding" value={values.mdEncoding || 'UTF-8'} onChange={(e) => save('mdEncoding', e.currentTarget.value)}>
            {encs.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <p class="muted small">{t('Used for new Markdown files. Changing a default never converts existing files.')}</p>
      </section>
      <GlobalOnly>
        <h4 class="settings-group-title">{t('Templates for new LaTeX papers')}</h4>
        <TemplateSetting id="gitignore-template" k="gitignoreTemplate" def={defs.gitignore} title={t('Default .gitignore for new LaTeX papers')} help={t('The New Git Repository screen starts with this text for a LaTeX paper, or with the folder’s existing .gitignore.')} />
        <TemplateSetting id="latexmkrc-template" k="latexmkrcTemplate" def={defs.latexmkrc} title={t('Starter .latexmkrc')} help={t('Offered by “Create .latexmkrc” on the New Git Repository screen. An existing .latexmkrc is kept unless you edit it there.')} />
      </GlobalOnly>
    </ScopeProvider>
  );
}

// ---------------------------------------------------------------------------
// Login

function ListenAddress({ settings }) {
  const [host, setHost] = useState(settings.host ?? '');
  const [port, setPort] = useState(String(settings.port ?? ''));
  useEffect(() => { setHost(settings.host ?? ''); setPort(String(settings.port ?? '')); }, [settings.host, settings.port]);
  const changed = host.trim() !== String(settings.host ?? '') || Number(port) !== Number(settings.port);
  const addr = (h, p) => `${String(h).includes(':') ? `[${h}]` : h}:${p}`;
  const reset = () => { setHost(settings.host ?? ''); setPort(String(settings.port ?? '')); };
  const save = async () => {
    if (!changed) return;
    const p = Number(port);
    if (!host.trim() || !Number.isInteger(p) || p < 1 || p > 65535) { errorToast(new Error(t('Enter a host name or address and a port between 1 and 65535.'))); return; }
    const undo = [];
    if (host.trim() !== String(settings.host ?? '')) undo.push(`config set host ${cliValue(String(settings.host))}`);
    if (p !== Number(settings.port)) undo.push(`config set port ${settings.port}`);
    const ok = await confirmRisky({
      title: t('Change the listening address?'),
      what: <>
        <span class="listen-diff"><span class="muted">{t('Current')}</span> <code>{addr(settings.host, settings.port)}</code> <span class="muted">{t('New')}</span> <code>{addr(host.trim(), p)}</code></span><br />
        {t('After the restart, WebAiTeX listens on {a}. Update your reverse proxy or SSH tunnel to match.', { a: addr(host.trim(), p) })}
      </>,
      undo, restart: true,
    });
    if (!ok) { reset(); return; }
    await saveSettings({ host: host.trim(), port: p });
    toast(t('Saved. Restart the service to listen on {a}.', { a: addr(host.trim(), p) }));
  };
  // The address in effect, when --host, --port or WEBAITEX_HOST / _PORT override the saved one.
  const listen = (useStore((st) => st.serverInfo) || {}).listen;
  const ov = listen && listen.overrides ? [listen.overrides.host, listen.overrides.port].filter(Boolean) : [];
  return (
    <div class="listen-address">
      <label class="field"><span>{t('Host')}</span>
        <input type="text" value={host} onInput={(e) => setHost(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      </label>
      <label class="field"><span>{t('Port')}</span>
        <input type="number" min="1" max="65535" value={port} onInput={(e) => setPort(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      </label>
      <div class="row-actions">
        <button class="btn small primary" disabled={!changed} onClick={save}>{t('Save')}</button>
        <button class="btn small" disabled={!changed} onClick={reset}>{t('Cancel')}</button>
      </div>
      {listen && ov.length > 0 && <div class="muted small listen-effective" data-listen-effective>
        {t('In effect now: {a}', { a: addr(listen.host, listen.port) })} — {ov.map((o) => t('{v} from the {from}', { v: o.value, from: o.from })).join('; ')}. {t('These override the saved values above.')}
      </div>}
    </div>
  );
}

/** Local mode (`webaitex serve --local`): no browser sign-in, no sessions, loopback only. */
function LocalModePage() {
  const settings = useStore((s) => s.settings || {});
  const info = useStore((s) => s.serverInfo || {});
  return (
    <>
      <section data-local-mode>
        <h4>{t('Local mode')}</h4>
        <p class="muted small">{t('WebAiTeX runs in local mode: there is no browser sign-in, and only browsers on this computer can connect. Requests from other computers, through a reverse proxy, or from other websites are refused.')}</p>
        <p class="muted small">{t('For access from other devices, run the service in authenticated mode (without --local) and sign in with webaitex login.')}</p>
      </section>
      <section>
        <h4>{t('Server')}</h4>
        <div class="muted small">{t('The listening address applies after a restart. In local mode it must be 127.0.0.1, ::1 or localhost.')}</div>
        <ListenAddress settings={settings} />
        <div class="muted small">WebAiTeX {info.version} · {t('Configuration')}: <code>{info.configDir}</code></div>
      </section>
    </>
  );
}

function LoginPage() {
  return localMode() ? <LocalModePage /> : <SignInPage />;
}

function SignInPage() {
  const settings = useStore((s) => s.settings || {});
  const info = useStore((s) => s.serverInfo || {});
  const [sessions, setSessions] = useState(null);
  const [selected, setSelected] = useState(null);
  const highlight = useStore((s) => s.highlightSession || null);
  const loadSessions = async () => { try { setSessions(await api.get('/api/sessions')); } catch (e) { errorToast(e); } };
  useEffect(() => { loadSessions(); }, []);
  const revoke = async (body, label) => {
    if (!(await confirmDialog(t('Revoke sessions'), label, { okLabel: t('Revoke') }))) return;
    try { await api.post('/api/sessions/revoke', body); loadSessions(); toast(t('Revoked')); } catch (e) { errorToast(e); }
  };
  return (
    <>
      <section>
        <h4>{t('Browser sign-in')}</h4>
        <p class="muted small">{t('A browser signs in with a one-time code from webaitex login <id> on the VPS, or with a passkey registered below.')}</p>
        <TextSetting k="sessionDays" type="number" min={1} max={3650} settings={settings} label={t('Session lifetime (days)')}
          confirm={(v, old) => confirmRisky({ title: t('Change the session lifetime?'), what: t('Sessions will last {n} days from their last renewal. A device that is away longer must sign in again with a passkey, a code or SSH.', { n: v }), undo: [`config set sessionDays ${old}`] })}
          help={t('Opening the workbench renews the session and its cookie. A browser whose last visit is more than 30 days ago verifies again (code or SSH).')} />
      </section>
      <PasskeySettings />
      <section id="sessions">
        <h4>{t('Signed-in devices')}</h4>
        <div class="sessions-table">
          {sessions && sessions.sessions.map((s) => (
            <label key={s.id} data-session-id={s.id} class={`session-row ${s.id === sessions.current ? 'current' : ''} ${highlight === s.id ? 'flash' : ''}`}>
              <input type="radio" name="sess" checked={selected === s.id} onChange={() => setSelected(s.id)} />
              <div>
                <div><b>{s.userAgent ? s.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 70) : t('Unknown device')}</b>{s.id === sessions.current && <span class="status-pill accepted">{t('This device')}</span>}</div>
                {s.loginMethod && <div class="muted small" data-login-method>{t('Signed in with: {m}', { m: t(s.loginMethod) })}</div>}
                <div class="muted small">{t('Last visit {d}', { d: fmt(s.lastVisit || s.lastSeen) })} · {t('last active {d}', { d: fmt(s.lastSeen) })} · {t('expires {d}', { d: fmt(s.expiresAt) })}</div>
                <div class="muted small session-ips">
                  <span data-ip="first">{t('First visit')} — {t('Browser outbound IP (Cloudflare)')}/{t('Request source IP')} : <b>{ipPairValue(s.browserIp, s.peerIp, t('Unavailable'))}</b></span>
                  <span data-ip="current">{t('Current visit')} — {t('Browser outbound IP (Cloudflare)')}/{t('Request source IP')} : <b>{ipPairValue(s.currentIp, s.currentPeerIp, t('Unavailable'))}</b></span>
                </div>
                {s.activity && s.activity.length > 0 && <div class="muted small">{s.activity.slice(0, 3).map((a) => `${new Date(a.at).toLocaleTimeString(uiLocale())} ${a.what}`).join(' · ')}</div>}
              </div>
            </label>
          ))}
        </div>
        <div class="row-actions">
          <button class="btn small" disabled={!selected} onClick={() => revoke({ ids: [selected] }, t('Revoke the selected session? That device is signed out immediately.'))}>{t('Revoke selected')}</button>
          <button class="btn small" onClick={() => revoke({ scope: 'others' }, t('Sign out all other devices?'))}>{t('Revoke all others')}</button>
          <button class="btn small danger" onClick={() => revoke({ scope: 'all' }, t('Sign out every device, including this one?'))}>{t('Revoke all')}</button>
        </div>
        <div class="muted small">{t('On the VPS: webaitex sessions, webaitex revoke <id> or webaitex revoke --all.')}</div>
      </section>
      <section>
        <h4>{t('Server')}</h4>
        <div class="muted small">{t('Listening address and cookie options apply after a restart.')}</div>
        <ListenAddress settings={settings} />
        <label class="field"><span>{t('Secure cookies')}</span>
          <select value={String(settings.cookieSecure)} onChange={async (e) => {
            const el = e.currentTarget;
            const v = el.value === 'auto' ? 'auto' : el.value === 'true';
            const ok = await confirmRisky({
              title: t('Change secure cookies?'),
              what: v === true ? t('Sign-in cookies will be sent over HTTPS only. Browsers that reach WebAiTeX over plain HTTP can no longer sign in or stay signed in.')
                : v === false ? t('Sign-in cookies will also be sent without HTTPS. Use this only on a network you trust.') : t('Sign-in cookies will be secure when the request arrives over HTTPS.'),
              undo: [`config set cookieSecure ${cliValue(settings.cookieSecure)}`],
            });
            if (!ok) { el.value = String(settings.cookieSecure); return; }
            saveSettings({ cookieSecure: v });
          }}>
            <option value="auto">{t('Automatic (when served over HTTPS)')}</option>
            <option value="true">{t('Always')}</option>
            <option value="false">{t('Never')}</option>
          </select>
        </label>
        <div data-setting="httpWarning">
          <Check checked={settings.httpWarning !== false} onChange={(v) => saveSettings({ httpWarning: v })}>{t('Warn about unencrypted HTTP connections')}</Check>
          <div class="muted small">{t('A banner when WebAiTeX is opened over plain HTTP at an address that isn’t the server’s computer. Turning it on again forgets the addresses where Don’t show again was chosen.')}</div>
        </div>
        <div class="muted small">WebAiTeX {info.version} · {t('Configuration')}: <code>{info.configDir}</code></div>
        <button class="btn small" onClick={signOut}>{t('Sign out')}</button>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sharing: valid share links with their targets and expiry; copy and revoke.

function SharingPage() {
  const [list, setList] = useState(null);
  const load = () => api.get('/api/shares').then((r) => setList(r.shares)).catch((e) => { errorToast(e); setList([]); });
  useEffect(() => { load(); }, []);
  const revoke = async (s) => {
    if (!(await confirmDialog(t('Revoke this share link?'), `${s.file}\n${t('Anyone opening it will see that the share has been revoked.')}`, { okLabel: t('Revoke') }))) return;
    try { await api.post('/api/shares/revoke', { id: s.id }); load(); } catch (e) { errorToast(e); }
  };
  return (
    <section>
      <h4>{t('Share links')}</h4>
      <p class="muted small">{t('Anyone holding a valid link can read its file without an account. Deleting, renaming or moving the file revokes its links.')}</p>
      {list == null && <div class="muted small">{t('Loading…')}</div>}
      {list && !list.length && <div class="muted small" data-empty-shares>{t('No share links.')}</div>}
      <div class="share-list">
        {(list || []).map((s) => (
          <div key={s.id} class="share-row" data-share-id={s.id}>
            <div class="share-target"><b>{s.file}</b><span class="muted small ellipsis" title={s.repo}>{s.repo}</span>
              <span class="small">{s.expiresAt ? t('Expires {d}', { d: new Date(s.expiresAt).toLocaleString(uiLocale()) }) : t('Never expires')}</span></div>
            <button class="btn small" onClick={() => copyText(shareUrl(s.id), t('Share link copied'))}>{t('Copy')}</button>
            <button class="btn small danger" data-action="revoke-share" onClick={() => revoke(s)}>{t('Revoke')}</button>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Settings → About Server (update24), in browsers and in the desktop app: the
 * connected server's address, its running version and configuration
 * directory, and the latest version on GitHub with its release notes and
 * update guide (the running version shows also without them). Linked to the
 * desktop app's own About: in the app, its About window; in a browser, the
 * webaitex:// handler, with a guide for those without the app.
 */
function AboutPage() {
  const info = useStore((s) => s.serverInfo || {});
  const [latest, setLatest] = useState(null);
  const [handler, setHandler] = useState(false);
  useEffect(() => { api.get('/api/auth').then((a) => setLatest(a.latest || null), () => {}); }, []);
  const lang = (getState().settings && getState().settings.language) || 'en';
  const docLang = ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru'].includes(lang) ? lang : 'en';
  const guide = `https://github.com/kirbyr2/webaitex/blob/main/docs/install/${docLang}.md#update`;
  const appGuide = `https://github.com/kirbyr2/webaitex/blob/main/docs/install/${docLang}.md`;
  const address = typeof location !== 'undefined' ? location.host : '';
  return (
    <section class="about-page" data-about>
      <h4>WebAiTeX</h4>
      <div class="problem-path"><span class="muted small">{t('Server')}</span><code data-about-address>{address || '—'}</code></div>
      <div class="problem-path"><span class="muted small">{t('Running version')}</span><code data-about-server>{info.version || '—'}</code> <CheckForUpdatesButton /></div>
      {latest && (latest.newer ? (
        <div class="small" data-about-latest="new">{t('A new version {v} is available.', { v: latest.version })}{' '}
          <a href={latest.url} target="_blank" rel="noopener noreferrer">{t('Release notes')}</a>{' · '}
          <a href={guide} target="_blank" rel="noopener noreferrer">{t('How to update')}</a>
        </div>
      ) : <div class="muted small" data-about-latest="current">{t('Up to date')}</div>)}
      <div class="muted small">{t('Configuration')}: <code>{info.configDir}</code></div>
      <RestartBackend />
      <p class="muted small">{t('Each server release requires exactly one desktop app version, the one included in that release. The desktop app checks it when it connects; its About shows the result.')}</p>
      {desktop ? (
        <div class="row-actions"><button class="btn" data-action="show-about" onClick={() => desktop.showAbout && desktop.showAbout()}>{t('About Desktop App')}</button></div>
      ) : (
        <div class="about-desktop" data-about-desktop>
          <div class="row-actions">
            <a class="btn" href="webaitex://about" data-action="view-in-desktop" onClick={() => setHandler(true)}>{t('View version in desktop app')}</a>
          </div>
          <p class="muted small">{handler
            ? t('If nothing opened, the desktop app is not installed on this computer, or its webaitex:// link handler is not registered yet: install the app from the GitHub Release, open it once, then try again.')
            : t('Opens the WebAiTeX desktop app on this computer and shows its installed version.')}{' '}
            <a href={appGuide} target="_blank" rel="noopener noreferrer">{t('How to install the desktop app')}</a></p>
        </div>
      )}
    </section>
  );
}

export function SettingsPanel() {
  const page = useStore((s) => (s.settingsPage === 'project' && !openRepoOf(s) ? null : s.settingsPage || null)); // (This Project goes with the repository)
  const anchor = useStore((s) => s.settingsAnchor);
  const body = useRef();
  // Settings always opens on the global settings; repository mode ends with the page (update24).
  useEffect(() => () => leaveRepoMode(), []);
  useEffect(() => {
    const m = getState().settingsRepoMode;
    if (m && m.page !== page) leaveRepoMode();
  }, [page]);
  useLayoutEffect(() => {
    if (!body.current) return;
    if (anchor) {
      // A section (id) or one setting (path: its dot, then its row).
      const mark = anchor.path ? body.current.querySelector(`[data-setting-path="${anchor.path}"]`) : null;
      const el = mark ? mark.closest('.field, .check, section') || mark : anchor.id ? body.current.querySelector(`#${anchor.id}`) : null;
      if (el) { el.scrollIntoView({ block: anchor.path ? 'center' : 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); }
      if (el && anchor.focus) el.querySelector('select, input, textarea')?.focus({ preventScroll: true });
    } else body.current.scrollTop = 0;
  }, [page, anchor && anchor.at]);
  let title = t('Settings');
  let back = false;
  let content = <CategoryList />;
  if (page === 'project') { title = t('This Project'); back = null; content = <ProjectPage />; }
  else if (page === 'ui') { title = t('UI'); back = null; content = <UiPage />; }
  else if (page === 'shortcuts') { title = t('Shortcuts and gestures'); back = null; content = <ShortcutsPage />; }
  else if (page === 'agents') { title = t('Agents'); back = null; content = <AgentList />; }
  else if (page && page.startsWith('agent:')) { const a = page.slice(6); title = AGENT_NAME[a] || a; back = 'agents'; content = <AgentPage agent={a} />; }
  else if (page === 'latex') { title = t('LaTeX'); back = null; content = <LatexPage />; }
  else if (page === 'login') { title = t('Login and Security'); back = null; content = <LoginPage />; }
  else if (page === 'notifications') { title = t('Notifications'); back = null; content = <NotificationSettings />; }
  else if (page === 'sharing' && !localMode()) { title = t('Sharing'); back = null; content = <SharingPage />; }
  else if (page === 'about') { title = t('About Server'); back = null; content = <AboutPage />; }
  return (
    <div class="panel settings-panel" data-page={page || 'root'}>
      <PageHead title={page ? title : t('Settings')} back={page ? back : false} />
      <div class="panel-body settings" ref={body}>{content}</div>
    </div>
  );
}
