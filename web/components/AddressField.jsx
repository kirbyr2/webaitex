// The desktop app's address field (update44): the complete address of what is
// shown, selected, with Copy link and Copy WebAiTeX link below it; another one
// can be pasted, and Enter goes there as in a browser's address bar. Opened by
// a click on the place in the title bar (TitleBar.jsx), whose room it takes,
// or by ⌘L / Ctrl+L; without a title bar of the page's (a Mac in full screen,
// Linux) it lies at the top of the window. A browser has its own.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { setState, useStore } from '../store.js';
import { isMac, matchesKey } from '../prefs.js';
import { copyText } from '../actions.js';
import { goToAddress, linkProblem, titlePlace } from '../address.js';
import { linksFor, outsideTip, rootCheck, rootState } from '../links.js';
import { isInternalName, isLoopbackName } from '../../shared/loopback.js';

const ADDRESS_KEYS = 'Mod+L';

/** Open the field (again: its text is selected anew). An ordinary folder has no address. */
export function openAddressField() {
  if (titlePlace().url) setState({ addressField: Date.now() });
}
const close = () => setState({ addressField: null });

/** Whether an address leads elsewhere, or nowhere, on another device: localhost, 127.x, an internal name. */
const staysHere = (url) => { const h = new URL(url).hostname; return isLoopbackName(h) || isInternalName(h); };

export function AddressField() {
  const at = useStore((s) => s.addressField || null);
  useEffect(() => {
    const key = (e) => {
      if (e.isComposing || !matchesKey(e, ADDRESS_KEYS)) return;
      // Ctrl+L in the terminal clears the shell's screen.
      if (!isMac && e.target.closest && e.target.closest('.terminal-host')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) openAddressField();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return at ? <Field at={at} /> : null;
}

function Field({ at }) {
  const place = JSON.parse(useStore((s) => JSON.stringify(titlePlace(s))));
  const { url, repo, file } = place;
  const [text, setText] = useState(url);
  const [problem, setProblem] = useState(null);
  const input = useRef(null);
  const box = useRef(null);
  const before = useRef(document.activeElement);
  useEffect(() => { if (repo) rootCheck([repo]).then(() => setState({})); }, [repo]);
  // What is shown changed meanwhile: its address, unless another one is being written.
  const shown = useRef(url);
  useEffect(() => {
    if (!url) { close(); return; }
    setText((v) => (v === shown.current ? url : v));
    shown.current = url;
  }, [url]);
  useEffect(() => { input.current.focus(); input.current.select(); }, [at]);
  useEffect(() => {
    const down = (e) => { if (box.current && !box.current.contains(e.target)) close(); };
    // A click into a preview's frame tells only that the focus went there.
    const blur = () => { if (document.activeElement && document.activeElement.tagName === 'IFRAME') close(); };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('blur', blur); };
  }, []);
  const leave = () => { close(); if (before.current && before.current.isConnected) before.current.focus(); };
  const keys = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave(); }
    if (e.key === 'Enter' && e.target === input.current) {
      e.preventDefault();
      e.stopPropagation();
      const r = goToAddress(text);
      if (r.ok) leave(); else { setProblem(linkProblem(r.reason, r)); input.current.select(); }
    }
  };
  if (!url) return null;
  const known = repo ? rootState(repo) : null;
  const inApp = repo && known ? linksFor(repo, file).webaitex : null;
  const why = !repo ? t('A WebAiTeX link opens a repository, and none is open.') : known && !known.inRoot ? outsideTip() : null;
  return (
    <div class="address-field" ref={box} onKeyDown={keys} data-address-field>
      <input ref={input} type="text" value={text} aria-label={t('Address')} spellcheck={false} autocomplete="off" autocapitalize="off"
        aria-invalid={problem ? 'true' : undefined} onInput={(e) => { setText(e.currentTarget.value); setProblem(null); }} />
      <div class="address-panel">
        {problem && <div class="address-problem" role="alert">{problem}</div>}
        <div class="address-links">
          <button type="button" class="btn small" data-action="address-copy" onClick={() => copyText(url, t('Direct link copied'))}>{t('Copy link')}</button>
          <button type="button" class="btn small" data-action="address-copy-webaitex" disabled={!inApp} title={why || t('Opens in the desktop app')} onClick={() => copyText(inApp, t('WebAiTeX link copied'))}>{t('Copy WebAiTeX link')}</button>
          {why && <span class="muted small">{why}</span>}
        </div>
        {staysHere(url) && <div class="muted small" data-address-here>{t('This link may not open on other devices.')}</div>}
      </div>
    </div>
  );
}

/** The place in the title bar: the repository and the open file; a long path gives way in the middle. */
export function TitlePlace() {
  const { name, repo, file, url } = JSON.parse(useStore((s) => JSON.stringify(titlePlace(s))));
  const cut = file ? file.lastIndexOf('/') : -1;
  const words = (
    <>
      <span class="tb-repo">{name}</span>
      {file && <><span class="tb-slash">{' / '}</span>{cut > 0 && <span class="tb-dir">{file.slice(0, cut)}</span>}<span class="tb-file">{file.slice(cut > 0 ? cut : 0)}</span></>}
    </>
  );
  if (!url) return <span class="tb-place">{words}</span>;
  const full = repo ? `${name}${file ? ` / ${file}` : ''}` : name;
  return <button type="button" class="tb-place" data-action="titlebar-address" title={full} aria-label={t('Address of {p}', { p: full })} onClick={openAddressField}>{words}</button>;
}
