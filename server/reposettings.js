// A repository's settings file (update24): <repo>/.webaitex-local/settings.json,
// the format of config.json limited to REPO_SETTING_KEYS. Reading drops global-
// only, unknown and invalid keys (and invalid fields of a group); they go from
// the file on the next save. Changing writes or deletes one key (or one field
// of a group) and leaves the rest as it is.
import { validActivityLayout, visibleActivities } from '../shared/activity.js';
import { REPO_SETTING_KEYS, OBJECT_SETTING_KEYS, withoutOverride } from '../shared/reposettings.js';
import { TRIM_DEFAULTS } from './config.js';
import { normalizeEncoding } from './encoding.js';
import { HttpError } from './files.js';

const plainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** One field of a settings group: its value as saved, or undefined when invalid. Shared with web Settings (settings.js). */
export const FIELD_CHECKS = {
  readerDefaults: (k, x) => {
    if (k === 'pdfZoom') return ['fit-width', 'fit-page'].includes(x) ? x : undefined;
    if (k === 'mdZoom') return typeof x === 'number' && x >= 0.5 && x <= 3 ? x : undefined;
    if (k === 'paperView') return ['pdf', 'tex', 'split'].includes(x) ? x : undefined;
    if (k === 'docView') return ['preview', 'source', 'split'].includes(x) ? x : undefined;
    return ['showLineNumbers', 'wordWrap', 'showStatusBar', 'syncScroll'].includes(k) && typeof x === 'boolean' ? x : undefined;
  },
  editorDefaults: (k, x) => {
    if (k === 'fontSize') return Number.isInteger(x) && x >= 8 && x <= 40 ? x : undefined;
    if (k === 'tabWidth') return Number.isInteger(x) && x >= 1 && x <= 16 ? x : undefined;
    return k === 'indentWithTabs' && typeof x === 'boolean' ? x : undefined;
  },
  newTexDefaults: (k, x) => {
    if (k === 'encoding') return normalizeEncoding(x) || undefined;
    return k === 'engine' && ['project', 'pdflatex', 'xelatex', 'lualatex'].includes(x) ? x : undefined;
  },
};

const VALUE_CHECKS = {
  activityIcons: (v) => (validActivityLayout(v) ? visibleActivities(v) : undefined),
  swapPanels: (v) => (typeof v === 'boolean' ? v : undefined),
  swapSplit: (v) => (typeof v === 'boolean' ? v : undefined),
  autoBuild: (v) => (typeof v === 'boolean' ? v : undefined),
  reviewMode: (v) => (['direct', 'review'].includes(v) ? v : undefined),
  trimDefault: (v) => (TRIM_DEFAULTS.includes(v) ? v : undefined),
  texmfHome: (v) => (typeof v === 'string' && v.length < 4096 ? v : undefined),
  bibInputs: (v) => (typeof v === 'string' && v.length < 4096 ? v : undefined),
  mdEncoding: (v) => normalizeEncoding(v) || undefined,
};

/** The valid fields of a group value, or undefined when none is valid. */
function cleanGroup(key, v) {
  if (!plainObject(v)) return undefined;
  const out = {};
  for (const [f, x] of Object.entries(v)) {
    const ok = FIELD_CHECKS[key](f, x);
    if (ok !== undefined) out[f] = ok;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A repository setting's value as saved, or undefined when the key may not be set per repository or the value is invalid. */
export function cleanRepoValue(key, v) {
  if (!REPO_SETTING_KEYS.includes(key)) return undefined;
  return OBJECT_SETTING_KEYS.includes(key) ? cleanGroup(key, v) : VALUE_CHECKS[key](v);
}

/** A repository file as read: only the keys a repository may set, with valid values. */
export function cleanRepoSettings(raw) {
  const out = {};
  if (!plainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const ok = cleanRepoValue(k, v);
    if (ok !== undefined) out[k] = ok;
  }
  return out;
}

/**
 * Apply one change from Settings to a repository's own settings and return the
 * new ones: `set` { key: value } (a group's value: the fields to set, merged
 * into the repository's own fields) and `unset` ['autoBuild',
 * 'readerDefaults.pdfZoom']: Follow global. Throws HttpError(400) for a key a
 * repository may not set or an invalid value; nothing else changes.
 */
export function changeRepoSettings(own, { set = {}, unset = [] } = {}) {
  let next = { ...(own || {}) };
  if (!plainObject(set) || !Array.isArray(unset)) throw new HttpError(400, 'Invalid repository settings');
  for (const p of unset) {
    const [k, f, extra] = String(p).split('.');
    if (!REPO_SETTING_KEYS.includes(k) || extra !== undefined || (f && !OBJECT_SETTING_KEYS.includes(k))) throw new HttpError(400, `Not a repository setting: ${p}`);
    next = withoutOverride(next, p);
  }
  for (const [k, v] of Object.entries(set)) {
    if (!REPO_SETTING_KEYS.includes(k)) throw new HttpError(400, `Not a repository setting: ${k}`);
    if (OBJECT_SETTING_KEYS.includes(k)) {
      const fields = cleanGroup(k, v);
      if (!fields || Object.keys(fields).length !== Object.keys(v).length) throw new HttpError(400, `Invalid value for ${k}`);
      next[k] = { ...(plainObject(next[k]) ? next[k] : {}), ...fields };
    } else {
      const ok = VALUE_CHECKS[k](v);
      if (ok === undefined) throw new HttpError(400, `Invalid value for ${k}`);
      next[k] = ok;
    }
  }
  return next;
}
