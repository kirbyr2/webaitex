// Links in the web app: Copy direct link and Copy WebAiTeX link (plain or
// Markdown), written with shared/links.js relative to the server root. A
// repository or file outside the root cannot be linked: the server decides
// (after resolving symbolic links), and the link, share and entry items are
// disabled with a tooltip. Everything else (browsing, file operations,
// opening) is unrestricted outside the root.
import { api } from './api.js';
import { getState } from './store.js';
import { t } from './i18n.js';
import { copyText, toast } from './actions.js';
import { writeDirectLink, writeWebaitexLink, serverFromUrl, markdownLink, normalizePosix } from '../shared/links.js';

export const outsideTip = () => t('Outside the root: links and entries are not available');

// The server's answers, per absolute path; forgotten when the root changes.
const known = new Map();
let knownRoot = null;

const rootNow = () => ((getState().settings || {}).fileBrowserRoot || '');

function forgetIfRootChanged() {
  const r = rootNow();
  if (r !== knownRoot) { known.clear(); knownRoot = r; }
}

/** Ask the server which of these absolute paths are inside the root: { path: { inRoot, rel } }. */
export async function rootCheck(paths) {
  forgetIfRootChanged();
  const want = [...new Set(paths.filter(Boolean).map((p) => normalizePosix(p)))].filter((p) => !known.has(p));
  if (want.length) {
    try {
      const r = await api.post('/api/fs/root-check', { paths: want });
      for (const [p, v] of Object.entries(r.results || {})) known.set(p, v);
    } catch { /* unknown: treated as outside until asked again */ }
  }
  return Object.fromEntries(paths.filter(Boolean).map((p) => [p, known.get(normalizePosix(p)) || null]));
}

/** The cached answer for a path (null: not asked yet). */
export function rootState(abs) {
  forgetIfRootChanged();
  return known.get(normalizePosix(abs)) || null;
}

/** Remember the answer that came with a response (/api/repo/open, /api/fs/resolve). */
export function rememberRootState(abs, v) {
  forgetIfRootChanged();
  if (abs && v && typeof v.inRoot === 'boolean') known.set(normalizePosix(abs), { inRoot: v.inRoot, rel: v.rel });
}

const pageServer = () => serverFromUrl(location.origin);
const joinPath = (repo, file) => (file ? `${repo}/${file}` : repo);

/**
 * Both links of a target: { direct, webaitex } (null each outside the root).
 * `repo`: absolute on the server; `file`: relative to the repository.
 */
export function linksFor(repo, file = null) {
  const st = rootState(repo);
  if (!st || !st.inRoot) return { direct: null, webaitex: null };
  const server = pageServer();
  if (!server) return { direct: null, webaitex: null };
  const target = { server, repo, file: file || '', rel: st.rel };
  return { direct: writeDirectLink(target, null), webaitex: writeWebaitexLink(target, null) };
}

/** The repository path in the address bar: relative inside the root, else absolute. */
export function urlRepo(repo) {
  const st = rootState(repo);
  return st && st.inRoot ? st.rel : repo;
}

const labelOf = (repo, file) => (file ? file.split('/').pop() : repo.split('/').filter(Boolean).pop() || repo);

/** Copy a link: kind 'direct' or 'webaitex', plain or as Markdown. */
export async function copyLink(kind, repo, file = null, { markdown = false } = {}) {
  await rootCheck([repo]);
  const l = linksFor(repo, file);
  const url = kind === 'webaitex' ? l.webaitex : l.direct;
  if (!url) { toast(outsideTip()); return false; }
  let text = url;
  if (markdown) {
    const name = labelOf(repo, file);
    // A webaitex:// link also carries its https:// form, for devices without a desktop app.
    text = kind === 'webaitex' ? `${markdownLink(name, url)} (${markdownLink(t('web'), l.direct)})` : markdownLink(name, url);
  }
  return copyText(text, kind === 'webaitex' ? t('WebAiTeX link copied') : t('Direct link copied'));
}

/**
 * The link items of a context menu for a repository or one of its files
 * (call rootCheck first). With `entry`, also Share file… (not in local mode)
 * and Create WebAiTeX Entry for This File… for a file. Outside the root they
 * are disabled.
 */
export function linkItems(repo, file = null, { share = null, entry = null } = {}) {
  const st = rootState(repo);
  const inRoot = !!(st && st.inRoot);
  const off = inRoot ? {} : { disabled: true, title: outsideTip() };
  const items = [
    { label: t('Copy direct link'), action: 'copy-direct-link', ...off, onClick: () => copyLink('direct', repo, file) },
    { label: t('Copy direct link as Markdown'), action: 'copy-direct-link-md', ...off, onClick: () => copyLink('direct', repo, file, { markdown: true }) },
    { label: t('Copy WebAiTeX link'), action: 'copy-webaitex-link', ...off, onClick: () => copyLink('webaitex', repo, file) },
    { label: t('Copy WebAiTeX link as Markdown'), action: 'copy-webaitex-link-md', ...off, onClick: () => copyLink('webaitex', repo, file, { markdown: true }) },
  ];
  if (share && sharingAvailable()) items.push({ label: t('Share file…'), action: 'share-file', ...off, onClick: share });
  if (entry) items.push({ label: entry.label, action: entry.action, ...off, onClick: entry.onClick });
  return items;
}

/**
 * Share links give a file to someone else; local mode serves this computer
 * only, so it has none (the server refuses them too).
 */
export const sharingAvailable = () => getState().auth?.mode !== 'local';

/** Whether the target can be linked (cached; false until the server answered). */
export const linkable = (repo) => !!(rootState(repo) || {}).inRoot;

export { joinPath };
