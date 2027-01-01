// This computer's root in its form (shared/serverroot.js): the server's own
// setting, read and written through its session, and looked into at once.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { readRoot, writeRoot, visitRoot } = require('../src/shared/serverroot');

test('the root is the server\'s setting: read, written, refused with the server\'s reason, and looked into', async () => {
  const asked = [];
  let root = '';
  const s = await new Promise((done) => {
    const srv = http.createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      asked.push([req.method, req.url, body]);
      const answer = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/fs/root') return answer({ root: root || '/Users/mei', home: '/Users/mei' });
      if (req.url === '/api/fs/list') return answer({ error: 'no access' }, 403);
      if (req.url !== '/api/settings' || req.method !== 'PUT') return answer({}, 404);
      const next = JSON.parse(body).fileBrowserRoot;
      if (next === '/gone') return answer({ error: 'Directory does not exist' }, 400);
      root = next;
      return answer({});
    }).listen(0, '127.0.0.1', () => done(srv));
  });
  const base = `http://127.0.0.1:${s.address().port}/`;
  assert.deepEqual(await readRoot(fetch, base), { root: '/Users/mei', home: '/Users/mei' });
  assert.deepEqual(await writeRoot(fetch, base, '/Users/mei/Papers'), { ok: true, root: '/Users/mei/Papers' });
  assert.deepEqual(await writeRoot(fetch, base, '/gone'), { ok: false, message: 'Directory does not exist' });
  assert.equal(root, '/Users/mei/Papers', 'as it was');
  assert.deepEqual(await writeRoot(fetch, base, ''), { ok: true, root: '/Users/mei' }, 'the home folder again');
  // Looking into it is what makes macOS ask; what it answers is the page's matter.
  asked.length = 0;
  await visitRoot(fetch, base);
  assert.deepEqual(asked, [['GET', '/api/fs/list', '']]);
  s.closeAllConnections();
  await new Promise((done) => s.close(done));
  assert.equal(await readRoot(fetch, base), null, 'no server: no answer');
  assert.equal((await writeRoot(fetch, base, '/x')).ok, false);
});
