// The queued messages above the input (agentqueue.js on the server). One whose
// images are still uploading (update39) shows each with its progress on the
// page that uploads it, and all together in its first line (update44); on
// others only that it waits for them; when one can't be uploaded, why, and
// what to do about it. Recordings (update46) the same, only that one waits as
// long as the device it was recorded on is away.
import { useRef } from 'preact/hooks';
import { t } from '../i18n.js';
import { useStore } from '../store.js';
import { agentName } from '../agentnames.js';
import { attachmentUrl, chatKey, steerQueued, retryQueued, unqueueToDraft, removeQueued, sendWithoutImages } from '../actions.js';
import { addAgain, canRetryUpload, reasonText, retryUpload, uploadProgress } from '../imageuploads.js';
import { UploadThumb } from './DraftElements.jsx';
import { FileRefMarkdown } from './ChatMessages.jsx';
import { queuedError } from './InUseNotice.jsx';
import { Recording } from './Recording.jsx';
import { IconBack, IconClose, IconImage, IconMicrophone } from './icons.jsx';
import { CANT_LISTEN } from '../../shared/recording.js';

/** The images and recordings a message waits for: [{ id, type, name, up: this page's upload, why: why it isn't coming }]. This page knows its own uploads best. */
const awaited = (q, uploads) => (q.needs || []).map((id) => {
  const up = uploads[id] || null;
  const of = (q.images || []).find((x) => x.id === id) || {};
  return { id, up, type: of.type || (up && up.type) || 'image', name: (up && up.name) || of.name || '', why: up ? (up.phase === 'failed' ? up.error : null) : (q.lost || {})[id] || null };
});

function AwaitedImage({ x }) {
  const { up } = x;
  const percent = up ? Math.round(up.share * 100) : 0;
  const state = x.why ? null : !up ? t('Waiting') : up.phase === 'lost' ? t('Interrupted') : up.phase === 'processing' ? t('Processing') : `${percent}%`;
  return (
    <span class={`queued-image ${x.why ? 'failed' : up ? up.phase : 'elsewhere'}`} data-awaits={x.id} title={x.name}>
      <span class="upload-thumb">
        {x.type === 'audio' ? <IconMicrophone size={18} /> : up ? <UploadThumb up={up} /> : <IconImage size={16} />}
        {up && !x.why && <span class="upload-bar" role="progressbar" aria-label={x.name || t('Image')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={up.phase === 'processing' ? undefined : percent}><span class="upload-fill" style={up.phase === 'processing' ? undefined : { width: `${percent}%` }} /></span>}
      </span>
      {state && <span class="upload-state">{state}</span>}
    </span>
  );
}

/** What is being uploaded: 'images', 'audio' (one recording), 'audios' or 'both'. */
const kindOf = (images) => { const n = images.filter((x) => x.type === 'audio').length; return !n ? 'images' : n < images.length ? 'both' : n > 1 ? 'audios' : 'audio'; };
const WAITING = { images: 'Waiting for images', audio: 'Waiting for a recording', audios: 'Waiting for recordings', both: 'Waiting for recordings and images' };
const UPLOADING = { images: 'Uploading images', audio: 'Uploading a recording', audios: 'Uploading recordings', both: 'Uploading recordings and images' };
/** The first line of a message whose images are uploading: how many are in and how much of all is sent. In a narrow place the end of the sentence goes first, never the numbers. */
function UploadLabel({ progress: p, held, kind }) {
  if (p.sent) return t(kind === 'images' ? 'Processing images' : 'Processing');
  return (
    <>
      <span class="queued-progress"><span>{t(UPLOADING[kind])}</span><b>{` ${p.of > 1 ? `${p.in}/${p.of} · ` : ''}${p.percent}%`}</b></span>
      {!held && <span>{t(', sends when done')}</span>}
    </>
  );
}

function QueuedMessage({ q, agent, conversation, chat, running }) {
  const key = chatKey(agent, conversation);
  const uploads = useStore((s) => s.uploads || {});
  const pick = useRef();
  const images = awaited(q, uploads);
  const lost = images.filter((x) => x.why);
  const status = !images.length ? q.status : lost.length ? 'failed' : 'images';
  const kind = kindOf(images);
  const progress = status === 'images' ? uploadProgress((q.images || []).map((x) => x.id).filter(Boolean), q.needs, { uploads }) : null;
  const held = chat.hold && chat.hold.phase === 'waiting' && !q.forced;
  const label = status === 'steering' ? t('Steering…') : status === 'failed' ? t('Not sent')
    : status !== 'images' ? t('Queued') : !progress ? t(WAITING[kind]) : <UploadLabel progress={progress} held={held} kind={kind} />;
  const recordings = (q.images || []).filter((x) => x.type === 'audio');
  const pictures = (q.images || []).length - recordings.length;
  const only = lost.length && lost.every((x) => x.type === 'audio') ? 'audio' : 'image'; // what could not be uploaded
  const again = lost.filter((x) => canRetryUpload(x.id));
  const gone = lost.find((x) => x.type !== 'audio' && !canRetryUpload(x.id));
  const taken = status === 'steering';
  const error = lost.length ? [...new Set(lost.map((x) => `${x.name ? `${x.name}: ` : ''}${reasonText(x.why, x.type)}`))].join(' ') : q.error === CANT_LISTEN ? t(CANT_LISTEN) : queuedError(q, chat.inUseClosed !== q.id);
  return (
    <div class={`queued-msg ${status}`} data-queue-id={q.id}>
      <span class="queued-label">{label}</span>
      {/* The queued text as the chat shows it (quotes typeset and folded), clamped to a few lines. */}
      <span class="queued-text" title={q.text || ''}>
        {(q.text || '').trim() ? <FileRefMarkdown className="md user-md queued-md" text={q.text} foldKey={`queue:${q.id}`} /> : recordings.length ? t('Voice message') : t('(image)')}
        {pictures ? <span class="muted small">{t('{n} image(s)', { n: pictures })}</span> : null}
      </span>
      {running && !taken && status !== 'failed' && status !== 'images' && <button class="btn small steer-btn" title={t('Deliver this message to the running reply now; the agent takes it into account while it keeps working')} onClick={() => steerQueued(agent, key, q.id)}>{t('Steer')}</button>}
      {!running && status === 'failed' && !lost.length && <button class="btn small" onClick={() => retryQueued(agent, key, q.id)}>{t('Send')}</button>}
      {!taken && !lost.length && <button class="btn icon tiny" data-action="unqueue" title={t('Back to the composer for editing')} aria-label={t('Back to the composer for editing')} onClick={() => unqueueToDraft(key, q.id)}><IconBack size={12} /></button>}
      {!taken && <button class="btn icon tiny" data-action="remove-queued" title={t('Remove from the queue')} aria-label={t('Remove from the queue')} onClick={() => removeQueued(key, q.id)}><IconClose size={12} /></button>}
      {recordings.length > 0 && <span class="queued-recordings">{recordings.map((x) => <Recording key={x.id} save={false} rec={{ ...x, url: attachmentUrl(x.id), waits: (q.needs || []).includes(x.id) }} />)}</span>}
      {images.length > 0 && <span class="queued-images">{images.map((x) => <AwaitedImage key={x.id} x={x} />)}</span>}
      {taken && <span class="queued-note muted small">{t('Waiting for {a} to take it into the current reply', { a: agentName(agent) })}</span>}
      {error && <span class="queued-error small" role="status">{error}{q.status === 'steerFailed' ? ` ${t('It stays queued.')}` : ''}</span>}
      {lost.length > 0 && (
        <span class="queued-choices">
          {again.length > 0 && <button class="btn small" data-action="retry-images" onClick={() => again.forEach((x) => retryUpload(x.id))}>{t('Retry')}</button>}
          {gone && <button class="btn small" data-action="add-image-again" onClick={() => pick.current.click()}>{t('Add the image again')}</button>}
          {gone && <input ref={pick} type="file" accept="image/*,.heic,.heif" hidden onChange={(e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) addAgain(gone.id, f); }} />}
          <button class="btn small" data-action="send-without" onClick={() => sendWithoutImages(key, q.id, lost.map((x) => x.id))}>{t(only === 'audio' ? (lost.length === 1 ? 'Send without this recording' : 'Send without these recordings') : lost.length === 1 ? 'Send without this image' : 'Send without these images')}</button>
          <button class="btn small" data-action="unqueue" onClick={() => unqueueToDraft(key, q.id)}>{t('Back to editing')}</button>
        </span>
      )}
    </div>
  );
}

export function QueuedMessages({ queue, ...rest }) {
  if (!queue.length) return null;
  return <div class="queued-list" aria-label={t('Queued messages')}>{queue.map((q) => <QueuedMessage key={q.id} q={q} {...rest} />)}</div>;
}
