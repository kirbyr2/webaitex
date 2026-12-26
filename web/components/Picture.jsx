// An image element for a picture (pictures.js); onError: it cannot be shown at
// all. One that has been shown is drawn with its element (decoding), not a
// moment later: a message taking the place of a draft doesn't blink.
import { useStore } from '../store.js';
import { isLocal, pictureLost, pictureShown, pictureSrc, wasDrawn } from '../pictures.js';

export function Picture({ pic, onError = null, loading, ...rest }) {
  useStore((s) => s.pictures); // a local file was given up
  const src = pictureSrc(pic);
  return <img {...rest} src={src || ''} loading={isLocal(pic) ? undefined : loading} decoding={wasDrawn(src) ? 'sync' : undefined}
    onLoad={() => pictureShown(pic, src)}
    onError={() => { if (!pictureLost(pic, src) && onError) onError(); }} />;
}
