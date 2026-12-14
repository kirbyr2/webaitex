// Project configuration files (update29): deleting one quietly changes how
// the paper builds, how the project opens or what Git does, so deleting asks
// first, saying what each does. A kind per name, or null for an ordinary file.
//   latexmkrc     .latexmkrc: the build settings
//   entry         *.webaitex: a project entry
//   gitignore     .gitignore: what Git leaves out
//   webaitex-local  .webaitex-local/: this repository's WebAiTeX state
//   git           .git/: Git's entire history

/** The kind of a configuration file by its name (and whether it is a folder), or null. */
export function configKind(name, { dir = false } = {}) {
  const n = String(name || '');
  if (dir) return n === '.git' ? 'git' : n === '.webaitex-local' ? 'webaitex-local' : null;
  if (n === '.latexmkrc' || n === 'latexmkrc') return 'latexmkrc';
  if (n === '.gitignore') return 'gitignore';
  if (n.toLowerCase().endsWith('.webaitex')) return 'entry';
  // .git as a file: a worktree's or submodule's link to its history.
  if (n === '.git') return 'git';
  return null;
}

/** Folders whose own contents aren't searched for configuration files (they are listed, or irrelevant, as a whole). */
export const SKIP_INSIDE = new Set(['.git', '.webaitex-local', 'node_modules']);
