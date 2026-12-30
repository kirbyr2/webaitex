// A restored conversation's history (update38 §16): read once whatever
// arrives first, joined to a running turn, complete after a lost connection.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';

const N = 120;
const P = '.agent-panel[data-agent=claude]';
const LIST = `${P} .messages`;
let wb = null;
let log = null;
let made = 0;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': '# A\n' } });
  log = path.join(wb.tmp, 'claude.log');
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

/** A conversation of N messages, the one selected in the repository. */
async function conversation() {
  const id = `eeeeeeee-0000-4000-8000-${String(++made).padStart(12, '0')}`;
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const lines = Array.from({ length: N }, (_, i) => {
    const message = i % 2 ? { id: `m${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: `Answer ${i}. ${'More of it. '.repeat(12)}` }] } : { role: 'user', content: `Question ${i} here.` };
    return JSON.stringify({ type: message.role, message, uuid: `${id}-${i}`, parentUuid: i ? `${id}-${i - 1}` : null, sessionId: id, cwd: wb.repo, timestamp: new Date(Date.now() - (N + 80 - i) * 60e3).toISOString() });
  });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { conversations: { repo: { claude: id }, tabs: { claude: [id] } }, activity: 'claude' } });
  return id;
}

/** The page's network, held back or cut by the test: __reads counts the reads of the latest batch. */
const net = ({ reads = 0, live = 0, queueFirst = null } = {}) => `(() => {
  const S = window.__net = { reads: [], readDelay: ${reads}, liveDelay: ${live}, fail: false, offline: false };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const real = window.fetch;
  window.fetch = async (u, o) => {
    if (S.offline) throw new TypeError('offline');
    if (String(u).startsWith('/api/agents/session?') && String(u).includes('page=latest')) {
      S.reads.push(String(u));
      if (S.readDelay) await wait(S.readDelay);
      if (S.fail) throw new TypeError('no network');
    }
    return real(u, o);
  };
  const W = window.WebSocket;
  window.WebSocket = class extends W {
    constructor(url, ...rest) {
      if (S.offline) { const none = { readyState: 0, send() {}, close() {} }; setTimeout(() => { none.readyState = 3; if (none.onclose) none.onclose({ code: 1006 }); }, 30); return none; }
      super(url, ...rest); S.ws = this; this.chain = Promise.resolve(); }
    set onmessage(fn) {
      super.onmessage = (e) => { this.chain = this.chain.then(async () => {
        if (S.liveDelay) await wait(S.liveDelay);
        const first = ${JSON.stringify(queueFirst)};
        if (first && JSON.parse(e.data).type === 'subscribed') fn({ data: JSON.stringify(first) });
        fn(e);
      }); };
    }
  };
})();`;
const cut = (page) => page.eval('window.__net.offline = true; window.__net.ws.close()');
const back = (page) => page.eval('window.__net.offline = false; window.dispatchEvent(new Event("online"))');

/** What the conversation shows: each message's position (or - without one) and first words. */
const shown = (page) => page.eval(`[...document.querySelectorAll('${LIST} > .msg')].map((m) => [m.dataset.seq ? +m.dataset.seq : null, (m.querySelector('.md, .user-text') || m).textContent.trim().split('.')[0].slice(0, 40)])`);
const atEnd = (page) => page.eval(`(() => { const l = document.querySelector('${LIST}'); const m = l.querySelector(':scope > .msg:last-of-type'); const r = l.getBoundingClientRect(); return { gap: l.scrollHeight - l.scrollTop - l.clientHeight, height: r.height, inView: [...l.querySelectorAll(':scope > .msg')].some((x) => { const b = x.getBoundingClientRect(); return b.bottom > r.top + 10 && b.top < r.bottom - 10 && b.top < innerHeight; }) }; })()`);
async function openChat(opts) {
  const page = await wb.open(null, opts);
  if (opts.phone) {
    if (!(await page.eval(`!!document.querySelector('${P}')`))) {
      await page.click('[data-action=open-drawer], [data-action=open-agent]');
      await sleep(300);
      if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-pane=claude]');
    }
  } else await wb.claude(page);
  await page.waitFor(`!!document.querySelector('${LIST}')`);
  return page;
}
const latest = Array.from({ length: 40 }, (_, i) => N - 40 + i);
const text = (i) => (i % 2 ? `Answer ${i}` : `Question ${i} here`);
const full = (page, seq = N - 1) => page.waitFor(`!!document.querySelector('${LIST} .msg[data-seq="${seq}"]')`);
const sends = () => fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('"type":"user"')).length;
async function send(page, words) {
  await page.eval(`document.querySelector('${P} .general-input').focus()`);
  await page.type(words);
  await page.click(`${P} [data-action=send]`);
}

for (const phone of [false, true]) {
  const where = phone ? 'phone' : 'desktop';
  test(`${where}: a restored conversation reads its history once, whatever arrives first`, { skip }, async () => {
    const id = await conversation();
    const queue = { type: 'queue', conv: { agent: 'claude', sessionId: id, key: `claude:${id}`, items: [], hold: null } };
    for (const [what, how] of [['an empty queue first', { reads: 700, queueFirst: queue }], ['history first', { live: 900 }], ['both at once', {}]]) {
      const page = await openChat({ phone, init: net(how) });
      await full(page);
      await sleep(1200);
      assert.equal(await page.eval('window.__net.reads.length'), 1, `${what}: one read`);
      assert.deepEqual(await shown(page), latest.map((i) => [i, text(i)]), what);
      const end = await atEnd(page);
      assert.ok(end.gap < 30 && end.inView && end.height > 150, `${what}: ${JSON.stringify(end)}`);
      await page.close();
    }
  });

  test(`${where}: a running turn: the history above, what the reply showed so far below, the same after a lost connection, and its approval in reach`, { skip }, async () => {
    const id = await conversation();
    const other = await openChat({ init: net() });
    await full(other);
    wb.script({ blocks: [{ type: 'text', text: 'First part. Of the reply.' }, { type: 'sleep', ms: 6000 }, { type: 'text', text: 'Second part. Of the reply.' }, { type: 'ask', requests: [{ tool: 'Bash', input: { command: 'make it' } }] }, { type: 'text', text: 'Third part. The end.' }] });
    await send(other, 'Please go on');
    await other.waitFor(`document.querySelector('${LIST}').textContent.includes('First part')`);
    // Opened mid-turn, the running status before the history.
    const page = await openChat({ phone, init: net({ reads: 1500 }) });
    await page.waitFor(`document.querySelector('${LIST}').textContent.includes('First part')`);
    assert.equal(await page.eval(`document.querySelector('${P} [data-history-state]')?.dataset.historyState`), 'loading', 'told apart from the turn\'s progress');
    assert.ok(await page.eval(`!!document.querySelector('${P} .running-line')`));
    await full(page);
    const before = [...latest.slice(2).map((i) => [i, text(i)]), [N, 'Please go on']];
    const sameAs = async (extra) => {
      const got = await shown(page);
      const from = got.findIndex(([s]) => s != null);
      assert.deepEqual(got.slice(from).filter(([s]) => s == null || s >= N - 38).map(([, x]) => x), [...before.map(([, x]) => x), ...extra]);
    };
    await sameAs(['First part']);
    assert.equal(await page.eval('window.__net.reads.length'), 1);
    // Away and back, over a connection that broke meanwhile: the second part came while it was gone.
    await cut(page);
    await other.waitFor(`!!document.querySelector('${P} .approval')`, 15000);
    if (phone) await page.screen(844, 390);
    await back(page);
    await page.waitFor(`!!document.querySelector('${P} [data-option=allow]')`);
    if (phone) await page.screen(390, 844);
    await page.waitFor(`document.querySelector('${LIST}').textContent.includes('Second part')`);
    await sleep(2200);
    const reply = (await shown(page)).filter(([s]) => s == null);
    assert.equal(reply.length, 1, JSON.stringify(reply));
    assert.equal(await page.eval(`document.querySelector('${LIST}').textContent.split('First part').length + document.querySelector('${LIST}').textContent.split('Second part').length`), 4, 'each part once');
    await sameAs(['First part']);
    // Another conversation and back: still there, before the turn ends.
    await page.eval(`document.querySelector('${P} button[aria-label="Start a new conversation"]').click()`);
    await page.waitFor(`!document.querySelector('${P}').dataset.sessionId`);
    await page.eval(`document.querySelector('[data-conv-tab="${id}"]').click()`);
    await full(page);
    await page.waitFor(`!!document.querySelector('${P} [data-option=allow]')`);
    await sameAs(['First part']);
    await sleep(600);
    await page.click(`${P} [data-option=allow]`);
    await page.waitFor(`!document.querySelector('${P} .running-line') && !!document.querySelector('${LIST} .msg[data-seq="${N + 1}"]')`);
    assert.deepEqual((await shown(page)).filter(([s]) => s == null || s >= N), [[N, 'Please go on'], [N + 1, 'First part']]);
    for (const x of ['First', 'Second', 'Third']) assert.equal(await page.eval(`document.querySelector('${LIST}').textContent.split('${x} part').length`), 2, `${x} part once`);
  });

  test(`${where}: a failed read says so and is repeated alone; reading older messages stays in place when the connection returns`, { skip }, async () => {
    await conversation();
    const page = await openChat({ phone, init: `${net()} window.__net.fail = true;` });
    await page.waitFor(`document.querySelector('${P} [data-history-state]')?.dataset.historyState === 'error'`, 30000);
    const before = sends();
    await page.eval('window.__net.fail = false');
    await page.click(`${P} [data-action=retry-history]`);
    await full(page);
    assert.deepEqual(await shown(page), latest.map((i) => [i, text(i)]));
    assert.equal(sends(), before, 'nothing was sent');
    // Older messages, then the connection goes and comes back.
    const c = await page.center(LIST);
    const oldest = () => page.eval(`+document.querySelector('${LIST} .msg[data-seq]').dataset.seq`);
    for (let i = 0; i < 80 && await oldest() > 0; i += 1) {
      if (phone) await page.touchDrag(c.x, c.y - 100, c.x, c.y + 200); else await page.wheel(c.x, c.y, 0, -900);
      await sleep(120);
    }
    assert.equal(await oldest(), 0);
    const top = () => page.eval(`(() => { const l = document.querySelector('${LIST}').getBoundingClientRect(); const m = [...document.querySelectorAll('${LIST} .msg[data-seq]')].find((x) => x.getBoundingClientRect().bottom > l.top + 1); return [+m.dataset.seq, Math.round(m.getBoundingClientRect().top - l.top)]; })()`);
    await sleep(700);
    const at = await top();
    const reads = await page.eval('window.__net.reads.length');
    await cut(page); await sleep(300); await back(page);
    await page.waitFor(`window.__net.reads.length > ${reads}`);
    await sleep(700);
    const now = await top();
    assert.ok(now[0] === at[0] && Math.abs(now[1] - at[1]) <= 2, `${at} → ${now}`);
    assert.deepEqual((await shown(page)).map(([s]) => s), Array.from({ length: N }, (_, i) => i));
  });
}

test('phone: a new conversation whose reply ends while the phone is locked shows it on return', { skip }, async () => {
  const page = await openChat({ phone: true, init: net() });
  wb.script({ blocks: [{ type: 'sleep', ms: 1500 }, { type: 'text', text: 'Written meanwhile. Yes.' }] });
  await send(page, 'Start something');
  await page.waitFor(`!!document.querySelector('${P} .running-line') && !document.querySelector('${P} .msg.pending')`);
  await cut(page);
  await sleep(2600);
  await back(page);
  await page.waitFor(`document.querySelector('${LIST}').textContent.includes('Written meanwhile') && !document.querySelector('${P} .running-line')`);
  await sleep(900);
  assert.deepEqual((await shown(page)).map(([, x]) => x), ['Start something', 'Written meanwhile']);
});

test('at the end the chat stays there also when a message grows between the page\'s own scroll and its event, and right after the arrow down', { skip, timeout: 60000 }, async () => {
  await conversation();
  const page = await openChat({});
  await page.waitFor(`document.querySelectorAll('${LIST} > .msg').length >= 20`);
  await sleep(500);
  // The last message grows, the page follows, and it grows again before that scroll's event.
  const grow = () => page.eval(`new Promise((done) => {
    const m = [...document.querySelectorAll('${LIST} > .msg')].at(-1);
    const h = m.getBoundingClientRect().height;
    const ro = new ResizeObserver(() => {
      if (m.getBoundingClientRect().height < h + 20) return;
      ro.disconnect();
      const c = new MessageChannel();
      c.port1.onmessage = () => { m.style.minHeight = (h + 120) + 'px'; };
      c.port2.postMessage(0);
    });
    ro.observe(m);
    m.style.minHeight = (h + 40) + 'px';
    setTimeout(done, 500);
  })`);
  for (let i = 0; i < 3; i += 1) { await grow(); assert.ok((await atEnd(page)).gap < 3, `${(await atEnd(page)).gap} px from the end`); }
  // The wheel just turned, then the arrow: what the reader scrolled before counts no more.
  const c = await page.center(LIST);
  await page.wheel(c.x, c.y, 0, -500);
  await page.waitFor(`!!document.querySelector('[data-chat-arrow=down]')`);
  await sleep(350);
  await page.click('[data-chat-arrow=down]');
  await grow();
  assert.ok((await atEnd(page)).gap < 3, `${(await atEnd(page)).gap} px from the end after the arrow`);
  assert.deepEqual(page.errors, []);
});
