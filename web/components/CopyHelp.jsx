// The inline help when copying failed (update28): "Copy failed. Please copy
// manually." and a circled exclamation button beside the copy action. The
// button expands the manual instructions below the message (and collapses
// them again); in Chrome on an HTTP page they end with how to enable one-click
// copying for this origin. No dialog opens and the page stays where it is.
// `text`: shown as a selectable copy when the full text is not visible.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { isMac } from '../prefs.js';
import { chromeHttpHelp, writeClipboard } from '../clipboard.js';
import { IconCopy } from './icons.jsx';

const IconCircleAlert = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5" /><path d="M12 16.3v.4" />
  </svg>
);

/** "How to enable one-click copying" for Chrome on an HTTP page (one text for sign-in and the workspace). */
export function ChromeCopySetup() {
  const origin = window.location.origin;
  return (
    <div class="copy-chrome-setup" data-copy-chrome>
      <div class="copy-help-title">{t('How to enable one-click copying')}</div>
      <p>{t('This page is served over HTTP, so Chrome limits copying. HTTPS is recommended. For a trusted server on a trusted network, you can instead let Chrome treat this address as secure:')}</p>
      <code class="copy-origin" data-copy-origin tabIndex={0}>{origin}</code>
      <ol>
        <li>{t('Enter {flag} in Chrome’s address bar and press Enter.', { flag: 'chrome://flags/#unsafely-treat-insecure-origin-as-secure' })}</li>
        <li>{t('Append the address shown above to the flag’s text field, separated from existing entries by a comma, and set the flag to Enabled.')}</li>
        <li>{t('Save your work, click Relaunch to restart Chrome, reopen WebAiTeX and try copying again.')}</li>
      </ol>
      <p class="muted">{t('This experimental flag treats the whole origin as secure: it affects more than the clipboard, and HTTP traffic stays unencrypted. Enable it only for servers and networks you trust. Manual copying keeps working without it.')}</p>
    </div>
  );
}

export function CopyHelp({ text = null, compact = false }) {
  const [open, setOpen] = useState(false);
  return (
    <div class={`copy-help ${compact ? 'compact' : ''}`} role="alert" data-copy-help>
      <div class="copy-help-line">
        <span class="copy-help-msg">{t('Copy failed. Please copy manually.')}</span>
        <button type="button" class="copy-help-btn" data-action="copy-help" aria-expanded={String(open)} aria-label={t('How to copy manually')} title={t('How to copy manually')}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((x) => !x); }}><IconCircleAlert /></button>
      </div>
      {text != null && <textarea class="copy-help-text" data-copy-text readOnly rows={Math.min(6, String(text).split('\n').length)} value={text} onFocus={(e) => e.currentTarget.select()} />}
      {open && (
        <div class="copy-help-more" data-copy-instructions>
          <p>{isMac
            ? t('Select the text and press ⌘C, or choose Copy from the context menu.')
            : t('Select the text and press Ctrl+C, or choose Copy from the context menu.')}</p>
          {chromeHttpHelp() && <ChromeCopySetup />}
        </div>
      )}
    </div>
  );
}

/**
 * A shell command in its box with a Copy button at the right end: the whole
 * command is copied, nothing is run, and "Copied" shows for a moment. label:
 * an icon button of that name (Settings and its dialogs), else "Copy" (the
 * sign-in page). code: more attributes of the <code>.
 */
export function CopyCommand({ command, label = null, code = {}, ...rest }) {
  const [state, setState] = useState(null); // 'copied' | 'failed'
  const timer = useRef(null);
  useEffect(() => { setState(null); return () => clearTimeout(timer.current); }, [command]);
  const copy = async () => {
    const r = await writeClipboard(command);
    clearTimeout(timer.current);
    setState(r.ok ? 'copied' : 'failed');
    if (r.ok) timer.current = setTimeout(() => setState(null), 1500);
  };
  const copied = state === 'copied';
  return (
    <>
      <div class="copy-command" {...rest}>
        <code {...code}>{command}</code>
        {label && !copied
          ? <button type="button" class="btn icon tiny" data-action="copy-command" title={label} aria-label={label} onClick={copy}><IconCopy size={13} /></button>
          : <button type="button" class={`btn ${label ? 'tiny copied' : 'small'}`} data-action="copy-command" aria-live="polite" onClick={copy}>{t(copied ? 'Copied' : 'Copy')}</button>}
      </div>
      {state === 'failed' && <CopyHelp compact />}
    </>
  );
}
