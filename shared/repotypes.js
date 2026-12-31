// The three types of repository (update44): what a new one starts with, and
// what its agents are told (server/repotype.js finds the type).
export const REPO_TYPES = ['paper', 'notes', 'code'];

const PLAIN = ['.DS_Store', '.webaitex-local/'];

/** What New Git Repository fills in for a type; `templates` (Settings → LaTeX) are for papers only. */
export function newRepoFiles(type, templates) {
  if (type === 'paper') return { gitignore: templates.gitignore, latexmkrc: true };
  const lines = type === 'code' ? [...PLAIN, 'node_modules/', '__pycache__/', '.env'] : PLAIN;
  return { gitignore: `${lines.join('\n')}\n`, latexmkrc: false };
}
