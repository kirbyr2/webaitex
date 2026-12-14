// Files the operating system writes into folders for itself (Finder and
// Explorer metadata). The repository file tree hides them at every level;
// they stay on disk. Project files such as .gitignore and .latexmkrc are not
// among them.
const NAMES = new Set(['.ds_store', 'thumbs.db', 'ehthumbs.db', 'ehthumbs_vista.db', 'desktop.ini', '.localized', 'icon\r', '.spotlight-v100', '.trashes', '.fseventsd', '.temporaryitems', '.apdisk']);

/** Whether a file or folder name is operating-system metadata (macOS ._ AppleDouble files included). */
export function isSystemFile(name) {
  const n = String(name || '');
  return NAMES.has(n.toLowerCase()) || (n.startsWith('._') && n.length > 2);
}
