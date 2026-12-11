// Sign-in notifications on page loads (0.4.0 §10): restoreVisit reports an
// event only after more than 12 hours away or when the browser's public IP
// changed; visits within 12 hours from the same IP make one record entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.WEBAITEX_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-visit-'));
const auth = await import('../server/auth.js');

const H = 3600_000;

test('a reload within 12 hours from the same IP: no event and no new entry; more than 12 hours away or another IP: an event and an entry', () => {
  let now = 1_800_000_000_000;
  auth.setClock(() => now);
  try {
    const { session: s } = auth.issueSession({ ip: '10.0.0.1', userAgent: 'test', browserIp: '203.0.113.5' }, 'Passkey');
    // The load right after the sign-in: nothing new.
    let r = auth.restoreVisit(s, '10.0.0.1', '203.0.113.5');
    assert.equal(r.event, false);
    assert.deepEqual(s.activity.map((a) => a.what), ['Signed in']);
    // Reloads, a new tab, a reconnect: no event; one Restored entry whose time follows.
    now += 5 * 60_000;
    r = auth.restoreVisit(s, '10.0.0.1', '203.0.113.5');
    assert.equal(r.event, false);
    assert.deepEqual(s.activity.map((a) => a.what), ['Restored', 'Signed in']);
    for (let i = 0; i < 5; i++) {
      now += 2 * H;
      r = auth.restoreVisit(s, '10.0.0.1', '203.0.113.5');
      assert.equal(r.event, false, `reload ${i}`);
    }
    assert.deepEqual(s.activity.map((a) => a.what), ['Restored', 'Signed in'], 'still one entry');
    assert.equal(s.activity[0].at, now, 'its time updated');
    // An IP not reported (undefined) is not a change.
    now += H;
    assert.equal(auth.restoreVisit(s, '10.0.0.1').event, false);
    // Another public IP: an event and a new entry.
    now += 60_000;
    r = auth.restoreVisit(s, '10.0.0.1', '198.51.100.7');
    assert.equal(r.event, true);
    assert.equal(s.activity.length, 3);
    // More than 12 hours away from the same IP: an event and a new entry.
    now += 12 * H + 60_000;
    r = auth.restoreVisit(s, '10.0.0.1', '198.51.100.7');
    assert.equal(r.event, true);
    assert.equal(s.activity.length, 4);
    // Exactly 12 hours later is still the same visit.
    now += 12 * H;
    r = auth.restoreVisit(s, '10.0.0.1', '198.51.100.7');
    assert.equal(r.event, false);
    assert.equal(s.activity.length, 4);
  } finally {
    auth.setClock(null);
  }
});
