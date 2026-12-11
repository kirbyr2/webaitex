// Repository settings (update24): <repo>/.webaitex-local/settings.json has the
// format of the global config.json, limited to the keys below, and is merged
// on top of it when read. Used by the server (what applies in a repository)
// and the web app (what Settings and the views show).

/** The settings a repository may set: the per-repository items of Settings → UI and LaTeX. */
export const REPO_SETTING_KEYS = [
  'activityIcons', 'swapPanels', 'swapSplit', 'readerDefaults', 'trimDefault', 'editorDefaults',
  'autoBuild', 'reviewMode', 'texmfHome', 'bibInputs', 'newTexDefaults', 'mdEncoding',
];

/** Plain-object settings: merged field by field, and set or followed per field. */
export const OBJECT_SETTING_KEYS = ['readerDefaults', 'editorDefaults', 'newTexDefaults'];

export const isRepoSettingKey = (k) => REPO_SETTING_KEYS.includes(k);

const plainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The settings in effect in a repository: `own` (the repository file) on top
 * of `global`. Plain objects merge key by key; arrays (also activityIcons) and
 * every other value replace as a whole; a key missing from `own` follows global.
 */
export function mergeSettings(global, own) {
  const out = { ...(global || {}) };
  for (const [k, v] of Object.entries(own || {})) {
    if (v === undefined) continue;
    out[k] = plainObject(v) && plainObject(out[k]) ? { ...out[k], ...v } : v;
  }
  return out;
}

/**
 * The overrides of a repository as setting paths: 'autoBuild' for a whole
 * value, 'readerDefaults.pdfZoom' for one field of a group.
 */
export function overridePaths(own) {
  const out = [];
  for (const [k, v] of Object.entries(own || {})) {
    if (OBJECT_SETTING_KEYS.includes(k) && plainObject(v)) for (const f of Object.keys(v)) out.push(`${k}.${f}`);
    else out.push(k);
  }
  return out;
}

/** Whether `own` sets a path ('autoBuild', 'readerDefaults.pdfZoom'). */
export function hasOverride(own, p) {
  const [k, f] = String(p).split('.');
  if (!own || !Object.hasOwn(own, k)) return false;
  return f ? plainObject(own[k]) && Object.hasOwn(own[k], f) : true;
}

/** The value of a path in a settings object. */
export function settingAt(settings, p) {
  const [k, f] = String(p).split('.');
  const v = (settings || {})[k];
  return f ? (plainObject(v) ? v[f] : undefined) : v;
}

/**
 * `own` without one path: Follow global for that setting (or that field of a
 * group). A group left empty goes too. Returns a new object.
 */
export function withoutOverride(own, p) {
  const [k, f] = String(p).split('.');
  const next = { ...(own || {}) };
  if (!Object.hasOwn(next, k)) return next;
  if (!f) { delete next[k]; return next; }
  if (!plainObject(next[k])) return next;
  const group = { ...next[k] };
  delete group[f];
  if (Object.keys(group).length) next[k] = group;
  else delete next[k];
  return next;
}

/** The per-repository settings of each Settings page (the bar's count and Follow global for all). */
export const PAGE_REPO_KEYS = {
  ui: ['activityIcons', 'swapPanels', 'swapSplit', 'readerDefaults', 'trimDefault', 'editorDefaults'],
  latex: ['autoBuild', 'reviewMode', 'texmfHome', 'bibInputs', 'newTexDefaults', 'mdEncoding'],
};

/** The override paths of `own` on a Settings page. */
export const pageOverrides = (own, page) => overridePaths(own).filter((p) => (PAGE_REPO_KEYS[page] || []).includes(p.split('.')[0]));
