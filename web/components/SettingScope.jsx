// Settings → UI and LaTeX in two modes (update24): the global settings (the
// default), or "Set for repository", entered explicitly with the button at the
// top of the page. In repository mode a pinned bar says so, global-only items
// are greyed out and disabled, and a blue dot before a setting's name marks
// what this repository sets (hover: ↺, click: Follow global). In the global
// mode a hollow dot marks what the open repository sets differently.
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { saveSettings, saveRepoSettings, confirmDialog } from '../actions.js';
import { hasOverride, settingAt, pageOverrides, mergeSettings } from '../../shared/reposettings.js';

/** The open Git repository (not a plain folder), or null. */
export const openRepoOf = (s) => (s.repo && s.repo.path && !s.repo.directoryOnly ? s.repo : null);

/** Whether Settings is in repository mode on `page` for the open repository. */
export const repoModeOn = (s, page) => {
  const m = s.settingsRepoMode;
  const repo = openRepoOf(s);
  return !!(m && repo && m.page === page && m.repo === repo.path);
};

/** Enter repository mode on a page (optionally scrolled to a setting). */
export function enterRepoMode(page, at = null) {
  const repo = openRepoOf(getState());
  if (!repo) return;
  setState({ settingsPage: page, settingsRepoMode: { page, repo: repo.path }, settingsAnchor: at ? { ...at, at: Date.now() } : null });
}

export const leaveRepoMode = () => setState({ settingsRepoMode: null });

const Scope = createContext(null);

/**
 * The scope of a page: what its controls show and where they save.
 *   values   the settings shown: global, or in repository mode the merged ones
 *   save     (key, value) a whole value, or a group's fields ({ pdfZoom })
 */
export function useSettingScope(page) {
  const repo = useStore(openRepoOf);
  const global = useStore((s) => s.settings || {});
  const own = (repo && repo.settings) || {};
  const repoMode = useStore((s) => repoModeOn(s, page));
  const values = repoMode ? mergeSettings(global, own) : global;
  const save = (key, value) => (repoMode ? saveRepoSettings({ set: { [key]: value } }) : saveSettings({ [key]: value }));
  return { page, repo, own, global, repoMode, values, save };
}

export function ScopeProvider({ scope, children }) {
  return <Scope.Provider value={scope}>{children}</Scope.Provider>;
}

export const useScope = () => useContext(Scope);

/**
 * The dot before a per-repository setting's name. `path`: 'autoBuild' or
 * 'readerDefaults.pdfZoom'; `fmt`: a value as the tooltip shows it.
 */
export function Mark({ path, fmt = String }) {
  const scope = useScope();
  if (!scope || !scope.repo) return null;
  const set = hasOverride(scope.own, path);
  const show = (v) => (v === undefined || v === null || v === '' ? t('(empty)') : fmt(v));
  const mine = show(settingAt(scope.own, path));
  const theirs = show(settingAt(scope.global, path));
  if (!set) return scope.repoMode ? <span class="scope-mark none" data-setting-path={path} aria-hidden="true" /> : null;
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  if (scope.repoMode) {
    return (
      <button type="button" class="scope-mark set" data-setting-path={path} data-mark="repo"
        title={t('This repository: {a} · Global: {b} · Click to follow global', { a: mine, b: theirs })}
        aria-label={t('Follow global')}
        onClick={(e) => { stop(e); saveRepoSettings({ unset: [path] }); }}>
        <span class="dot-on" aria-hidden="true">●</span><span class="dot-undo" aria-hidden="true">↺</span>
      </button>
    );
  }
  return (
    <button type="button" class="scope-mark differs" data-setting-path={path} data-mark="global"
      title={t('Repository {name} is set differently: {a}', { name: scope.repo.name, a: mine })}
      onClick={(e) => { stop(e); enterRepoMode(scope.page, { path }); }}>○</button>
  );
}

/** Settings that are global only: greyed out and disabled in repository mode. */
export function GlobalOnly({ children, as: Tag = 'div', ...rest }) {
  const scope = useScope();
  if (!scope || !scope.repoMode) return <Tag {...rest}>{children}</Tag>;
  return (
    <Tag {...rest} class={`${rest.class || ''} global-only`} title={t('Global only')} data-global-only>
      <fieldset disabled class="global-only-set">{children}</fieldset>
    </Tag>
  );
}

/** The top of the UI and LaTeX pages: the Set for repository button, or the pinned bar of repository mode. */
export function ScopeBar() {
  const scope = useScope();
  if (!scope || !scope.repo) return null;
  const paths = pageOverrides(scope.own, scope.page);
  const n = paths.length;
  if (!scope.repoMode) {
    return (
      <div class="scope-enter">
        <button class="btn small" data-action="set-for-repository" title={t('Set these settings for repository {name} only', { name: scope.repo.name })}
          onClick={() => enterRepoMode(scope.page)}>{n ? t('Set for repository · {n}', { n }) : t('Set for repository')}</button>
      </div>
    );
  }
  const followAll = async () => {
    if (!n) return;
    const ok = await confirmDialog(t('Follow global for all?'),
      t('The {n} settings repository {name} sets on this page are deleted from its settings file, and it follows the global settings again. Other pages are not affected.', { n, name: scope.repo.name }),
      { okLabel: t('Follow global for all') });
    if (ok) saveRepoSettings({ unset: paths });
  };
  return (
    <div class="scope-bar" role="status" data-scope-bar>
      <span class="scope-bar-text">
        <span>{t('Setting for repository {name}', { name: scope.repo.name })}</span>
        <span class="scope-bar-sep">·</span>
        <span data-scope-count={n}>{n === 1 ? t('1 set on this page') : t('{n} set on this page', { n })}</span>
        {n > 0 && <><span class="scope-bar-sep">·</span><button type="button" class="link-btn" data-action="follow-global-all" onClick={followAll}>{t('Follow global for all')}</button></>}
      </span>
      <button class="btn small" data-action="back-to-global" onClick={leaveRepoMode}>{t('Back to global')}</button>
    </div>
  );
}
