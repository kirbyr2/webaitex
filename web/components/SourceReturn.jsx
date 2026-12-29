// The return control of a source shown alone (TeX, Source), after a jump from
// the document's navigation rail. With a PDF or a preview beside it, theirs
// takes the source back too.
import { useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { keyLabel, keyBinding } from '../prefs.js';
import { getReturn, setReturn, useOffered, useReturn, useSwapper } from '../returnpos.js';
import { sourcePlace, toSourcePlace } from '../sourceplace.js';
import { ReturnControl } from './ReturnControl.jsx';

export function SourceReturn({ tab }) {
  const saved = useReturn(tab.id);
  const [btnAt, setBtnAt] = useState(null);
  const swap = useRef(null);
  swap.current = () => {
    const r = getReturn(tab.id);
    const cur = sourcePlace(tab.id);
    if (!r || !r.pos.source || !cur) return false;
    toSourcePlace(tab.id, r.pos.source);
    setReturn(tab.id, { source: cur }, { show: false });
    setBtnAt(Date.now());
    return true;
  };
  useSwapper(tab.id, swap);
  useOffered(saved, setBtnAt);
  if (!saved || !saved.pos.source || !btnAt) return null;
  return <div class="return-corner"><ReturnControl key={btnAt} title={t('Swap with the return position ({k})', { k: keyLabel(keyBinding('returnSwap')) })} onReturn={() => swap.current()} onExpire={() => setBtnAt(null)} /></div>;
}
