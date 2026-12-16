// Tests talk to a local-mode server with Node's fetch, as the workbench page
// would (update37): each request to a loopback address reports that address
// in X-WebAiTeX-Page, unless the test sets the header (or Origin) itself.
// Raw http requests (rawGet in modes.test.js) stay as they are, to test refusals.
const orig = globalThis.fetch;
if (!orig.__pageAddress) {
  const wrapped = (input, init = {}) => {
    let u;
    try { u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url); } catch { return orig(input, init); }
    if (!/^(127\.|localhost$|\[::1\]$)/.test(u.hostname)) return orig(input, init);
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    if (!headers.has('x-webaitex-page') && !headers.has('origin')) headers.set('X-WebAiTeX-Page', u.origin);
    return orig(input, { ...init, headers });
  };
  wrapped.__pageAddress = true;
  globalThis.fetch = wrapped;
}
