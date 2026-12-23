// A phone's header is one row: the drawer button, the title, the document's
// tools and the agent. The tools belong to the document (DocToolbar.jsx),
// which draws them into the header's place given here.
import { createContext } from 'preact';
import { useEffect, useState } from 'preact/hooks';

export const HeaderSlot = createContext(null);

/** Whether the row has room for Find and Zoom beside the title (landscape); else they are in the … menu. */
export function useWideHeader() {
  const [wide, setWide] = useState(() => window.innerWidth >= 600);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= 600);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return wide;
}
