// The return control of a source shown alone (TeX, Source), after a jump from
// the document's navigation rail. With a PDF or a preview beside it, theirs
// takes the source back too.
import { useRef } from 'preact/hooks';
import { getReturn, setReturn, useReturn, useSwapper } from '../returnpos.js';
import { sourcePlace, toSourcePlace } from '../sourceplace.js';
import { ReturnButton } from './ReturnButton.jsx';

export function SourceReturn({ tab }) {
  const saved = useReturn(tab.id);
  const swap = useRef(null);
  swap.current = () => {
    const r = getReturn(tab.id);
    const cur = sourcePlace(tab.id);
    if (!r || !r.pos.source || !cur) return false;
    toSourcePlace(tab.id, r.pos.source);
    setReturn(tab.id, { source: cur }, { swapped: true });
    return true;
  };
  useSwapper(tab.id, swap);
  if (!saved || !saved.pos.source || !saved.button) return null;
  return <div class="return-corner"><ReturnButton tabId={tab.id} button={saved.button} /></div>;
}
