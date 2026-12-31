// Files that are no text (update38, shared/filekind.js): images, the browser's
// own player for video and audio, and for anything else the file's name and
// size, what it is not, and Download.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { getState, useStore } from '../store.js';
import { t } from '../i18n.js';
import { downloadRepoFile } from '../actions.js';
import { fmtSize } from '../repository-browser/core.js';
import { typingIn, coveredByOverlay } from '../typefocus.js';
import { ImageZoom, SaveImage } from './ImageZoom.jsx';

/** The notice in place of an editor. size: asked of the server when not known. */
export function NoTextNotice({ path, size = null, large = false }) {
  const repo = useStore((s) => s.repo);
  const [asked, setAsked] = useState(null);
  useEffect(() => {
    if (size != null) return undefined;
    let live = true;
    // The server answers with the size and nothing of the file.
    api.get('/api/repo/file', { repo: repo.path, path }).catch((e) => { if (live && e.data && e.data.size != null) setAsked(e.data.size); });
    return () => { live = false; };
  }, [path, size]);
  const n = size != null ? size : asked;
  return (
    <div class="no-text" data-no-text>
      <b>{path.split('/').pop()}</b>
      {n != null && <span class="muted small" data-size={n}>{fmtSize(n)}</span>}
      <span>{large ? t('This file is too large to show as text.') : t('This file cannot be shown as text.')}</span>
      <button type="button" class="btn" data-action="download-file" onClick={() => downloadRepoFile(path)}>{t('Download')}</button>
    </div>
  );
}

/**
 * An image file's tab. The keys are its own while it is the document in use:
 * not while something is typed, and not once the chat or its draft was clicked
 * after the image was opened (+, − and 0 then begin a message, typefocus.js).
 */
function ImageTab({ tabId, src, path, download, onError }) {
  const active = useStore((s) => s.activeTabId === tabId);
  const elsewhere = useRef(false);
  useEffect(() => {
    elsewhere.current = false;
    const press = (e) => { elsewhere.current = !!(e.target instanceof Element && e.target.closest('.agent-panel')); };
    window.addEventListener('pointerdown', press, true);
    return () => window.removeEventListener('pointerdown', press, true);
  }, [active]);
  const keysOn = (e) => getState().activeTabId === tabId && !elsewhere.current && !typingIn(e.target) && !coveredByOverlay();
  return <ImageZoom key={src} src={src} alt={path} keep={tabId} keysOn={keysOn} onError={onError} after={<SaveImage href={download} src={src} name={path.split('/').pop()} />} />;
}

/** kind: 'image' | 'video' | 'audio' (mediaKind). What the browser can't show or play gets the notice. */
export function MediaView({ tabId, path, kind }) {
  const repo = useStore((s) => s.repo);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [path]);
  if (failed) return <NoTextNotice path={path} />;
  const src = api.rawUrl({ repo: repo.path, path });
  const fail = () => setFailed(true);
  return (
    <div class="image-view" data-media={kind}>
      {kind === 'image' ? <ImageTab tabId={tabId} src={src} path={path} download={api.url('/api/repo/download', { repo: repo.path, path })} onError={fail} />
        : kind === 'video' ? <video src={src} controls playsInline preload="metadata" onError={fail} />
          : <audio src={src} controls preload="metadata" onError={fail} />}
    </div>
  );
}
