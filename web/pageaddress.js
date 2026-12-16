// Every request of the workbench to its own server reports the address the
// page was opened at (scheme, host and port, no path), in X-WebAiTeX-Page
// (update37). A local-mode server admits workbench data only when that
// address is this computer, so a proxy or tunnel that rewrites the Host to
// 127.0.0.1 is stopped the first time the page opens, with the reason.
// Loads the browser makes itself (PDF, images, downloads) carry no header: a
// passed check gives them a pass cookie. The server also tells a sign-in
// mode page opened over plain HTTP elsewhere than its computer (a banner).
import { PAGE_HEADER } from '../shared/loopback.js';

export { PAGE_HEADER };
/** The page's address as the header reports it. */
export const pageAddress = () => location.origin;

const sameOrigin = (url) => { try { return new URL(url, location.href).origin === location.origin; } catch { return false; } };

/** Wrap window.fetch once: same-origin requests get the header (Requests and plain URLs alike). */
export function installPageAddress(win = window) {
  if (win.fetch.__pageAddress) return;
  const orig = win.fetch.bind(win);
  const wrapped = (input, init) => {
    const isRequest = typeof Request !== 'undefined' && input instanceof Request;
    const url = isRequest ? input.url : String(input instanceof URL ? input.href : input);
    if (!sameOrigin(url)) return orig(input, init);
    const headers = new Headers((init && init.headers) || (isRequest ? input.headers : undefined));
    if (!headers.has(PAGE_HEADER)) headers.set(PAGE_HEADER, pageAddress());
    return orig(input, { ...(init || {}), headers });
  };
  wrapped.__pageAddress = true;
  win.fetch = wrapped;
}
