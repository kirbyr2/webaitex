// Explaining project configuration files before deleting them (update29):
// when what is being deleted includes .latexmkrc, a project entry
// (*.webaitex), .gitignore, .webaitex-local/ or .git/ (also inside a selected
// folder), a confirmation lists each with what it does, and the rest as a
// count. Nothing else asks: other deletes go straight to the trash with Undo.
import { t } from '../i18n.js';
import { confirmDialog } from '../actions.js';

const what = (kind) => ({
  latexmkrc: t('The build settings. WebAiTeX and latexmk use it to choose the engine, the output folder and so on. Without it, the paper builds the default way.'),
  entry: t('A project entry: it opens this repository and document when double-clicked or opened from a link. Without it, that entry stops working.'),
  gitignore: t('Tells Git which files to leave out of version control. Without it, build output and similar files may show up among Git’s changes.'),
  'webaitex-local': t('This repository’s WebAiTeX state: tabs, reading positions, unsent drafts and so on.'),
  git: t('Git’s entire history of this repository.'),
}[kind] || '');

/** The rest of what is deleted, as a count: "and 2 other files" (folders among them: "items"). */
function othersLine({ files = 0, folders = 0 } = {}) {
  const n = files + folders;
  if (!n) return null;
  if (folders) return n === 1 ? t('and 1 other item') : t('and {n} other items', { n });
  return n === 1 ? t('and 1 other file') : t('and {n} other files', { n });
}

/**
 * Ask before deleting when `check` (a delete-check answer: { found, others })
 * names configuration files; true to go on. No such file: true at once.
 */
export async function confirmConfigDelete(check) {
  const found = (check && check.found) || [];
  if (!found.length) return true;
  const rest = othersLine(check.others);
  const body = (
    <div class="config-delete" data-config-delete>
      <p>{found.length === 1 ? t('This file controls how the project works:') : t('These files control how the project works:')}</p>
      <ul class="config-delete-list">
        {found.map((f) => (
          <li key={f.path} data-config-kind={f.kind}><code>{f.kind === 'git' || f.kind === 'webaitex-local' ? `${f.path}/` : f.path}</code><span class="muted">{what(f.kind)}</span></li>
        ))}
      </ul>
      {rest && <p class="muted" data-config-others>{rest}</p>}
      <p class="muted small">{t('They go to the trash, and the notice offers Undo.')}</p>
    </div>
  );
  return !!(await confirmDialog(found.length === 1 ? t('Delete a project configuration file?') : t('Delete project configuration files?'), body, { okLabel: t('Delete'), danger: true }));
}

/** Run the check (a function returning the server's answer), then ask; a failed check keeps today's flow. */
export async function askBeforeConfigDelete(runCheck) {
  let check = null;
  try { check = await runCheck(); } catch { return true; }
  return confirmConfigDelete(check);
}
