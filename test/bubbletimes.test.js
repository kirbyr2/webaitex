// The time on every bubble of the chat, the lines between days and the date
// that floats while the reader scrolls (update43 §3), with the three fake
// agents. Where the times come from: test/chattimes.test.js.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

const P = (agent) => `.agent-panel[data-agent=${agent}]`;
const LIST = (agent) => `${P(agent)} .messages`;
const DAY = 86_400_000;
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n\nText.\n' } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

async function show(page, agent, phone = false) {
  if (phone) {
    if (!(await page.eval(`!!document.querySelector('${P(agent)}')`))) { await page.click('[data-action=open-drawer], [data-action=open-agent]'); await sleep(300); }
    if (!(await page.eval(`!!document.querySelector('${P(agent)}')`))) await page.click(`[data-pane=${agent}]`);
  } else if (!(await page.eval(`!!document.querySelector('${P(agent)}')`))) await page.click(`[data-activity=${agent}]`);
  await page.waitFor(`!!document.querySelector('${P(agent)} textarea.general-input')`);
}
async function send(page, agent, text) {
  await page.eval(`document.querySelector('${P(agent)} textarea.general-input').focus()`);
  await page.type(text);
  await page.click(`${P(agent)} [data-action=send]`);
}
/** What the bubbles say: [user or reply, first words, the time as ms ("now" while it is written), its text]. */
const bubbles = (page, agent) => page.eval(`[...document.querySelectorAll('${LIST(agent)} > .msg')].map((m) => [m.classList.contains('user') ? 'user' : 'reply', (m.querySelector('.md')?.textContent || '').trim().slice(0, 12), m.dataset.time === 'now' ? 'now' : m.dataset.time ? +m.dataset.time : null, m.querySelector('.msg-time')?.textContent || null])`);
/** All of the conversation from the agent's own history. */
const settled = async (page, agent) => { await wb.idle(page); await page.waitFor(`(() => { const l = [...document.querySelectorAll('${LIST(agent)} > .msg')]; return l.length && l.every((m) => m.dataset.seq != null); })()`); await sleep(100); };
const clock = (ms, locale = 'en', timeZone = undefined) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(ms);
const near = (a, b, ms, what) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= ms, `${what}: ${a} for ${b}`);
const seconds = (label) => { const m = / · (\d+) s$/.exec(label || ''); assert.ok(m, `a duration in ${label}`); return Number(m[1]); };

for (const agent of ['claude', 'codex', 'antigravity']) {
  test(`${agent}: sent and finished as the clock says, a message into a running reply and a stopped reply too; the same after a reload and on another device`, { skip, timeout: 120000 }, async () => {
    const page = await wb.open('a.md');
    await show(page, agent);
    // Three replies of a few seconds each.
    const slow = { live: true, blocks: [{ type: 'text', text: 'Part one.' }, { type: 'sleep', ms: 1700 }, { type: 'text', text: 'Part two.' }, { type: 'sleep', ms: 1700 }, { type: 'text', text: 'Part three.' }, { type: 'sleep', ms: 400 }] };
    wb.script(slow, slow, slow);
    fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify(Array.from({ length: 3 }, () => ({ text: 'Part one two three four five six seven eight nine ten.', pause: 380 }))));
    const running = `document.querySelector('${P(agent)} .running-line') && [...document.querySelectorAll('${LIST(agent)} > .msg.assistant .md')].at(-1)?.textContent.length > 4 && [...document.querySelectorAll('${LIST(agent)} > .msg')].at(-1).dataset.time === 'now'`;

    // 1. A message and its reply.
    const t0 = Date.now();
    await send(page, agent, 'slow one');
    await page.waitFor(running);
    let b = await bubbles(page, agent);
    assert.deepEqual([b.length, b[0][0], b[0][3], b[1][2], b[1][3]], [2, 'user', clock(b[0][2]), 'now', null], 'the message has its time, the reply being written none');
    await wb.idle(page);
    const t1 = Date.now();
    await settled(page, agent);
    b = await bubbles(page, agent);
    near(b[0][2], t0, 2500, 'sent');
    near(b.at(-1)[2], t1, 2500, 'finished');
    assert.ok(b.at(-1)[3].startsWith(`${clock(b.at(-1)[2])} · `), b.at(-1)[3]);
    near(seconds(b.at(-1)[3]) * 1000, b.at(-1)[2] - b[0][2], 501, 'the duration');
    near(seconds(b.at(-1)[3]) * 1000, t1 - t0, 2600, 'the duration by the clock');
    const first = b.length;

    // 2. A message sent while the reply is running.
    await send(page, agent, 'slow two');
    await page.waitFor(running);
    await send(page, agent, 'and this');
    await page.waitFor(`!!document.querySelector('${P(agent)} .steer-btn')`);
    const t2 = Date.now();
    await page.click(`${P(agent)} .steer-btn`);
    await page.waitFor(`[...document.querySelectorAll('${LIST(agent)} > .msg.user')].at(-1).textContent.includes('and this')`);
    const live = await bubbles(page, agent);
    const into = live.findIndex((x) => x[1] === 'and this');
    near(live[into][2], t2, 2500, 'the message into the reply');
    assert.equal(live[into][3], clock(live[into][2]));
    assert.ok(live[into - 1][2] <= live[into][2] && live[into - 1][0] === 'reply', 'the reply so far ended before it');
    await settled(page, agent);
    b = (await bubbles(page, agent)).slice(first);
    assert.deepEqual(b.map((x) => x[0]), ['user', 'reply', 'user', 'reply']);
    near(b[2][2], t2, 2500, 'the same from the history');
    assert.equal(b[1][3], clock(b[1][2]), 'no duration before the end of the turn');
    near(seconds(b[3][3]) * 1000, b[3][2] - b[0][2], 501, 'since the prompt that started the turn');

    // 3. A stopped reply.
    await send(page, agent, 'slow three');
    await page.waitFor(running);
    const t3 = Date.now();
    await page.click(`${P(agent)} [data-action=stop]`);
    await wb.idle(page);
    await settled(page, agent);
    b = await bubbles(page, agent);
    const stopped = b.findLast((x) => x[0] === 'reply');
    near(stopped[2], t3, 2500, 'when it stopped');
    seconds(stopped[3]);
    await shot(page, `times-${agent}`);

    // The same after a reload, and on a phone in another time zone (its own local time).
    await page.reload();
    await show(page, agent);
    await settled(page, agent);
    assert.deepEqual(await bubbles(page, agent), b);
    const phone = await wb.open(null, { phone: true, timezone: 'Asia/Kolkata' });
    await show(phone, agent, true);
    await settled(phone, agent);
    const p = await bubbles(phone, agent);
    assert.deepEqual(p.map((x) => x[2]), b.map((x) => x[2]));
    assert.deepEqual(p.map((x) => x[3].split(' · ')[0]), b.map((x) => clock(x[2], 'en', 'Asia/Kolkata')));
    assert.deepEqual([...page.errors, ...phone.errors], []);
  });
}

// ---------------------------------------------------------------------------
// A conversation over several days: 6 prompts a day, the last day today.
const midnight = (ago) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago).getTime(); };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
function days(id, { ago = [400, 9, 2, 1, 0], per = 6 } = {}) {
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  let parent = null;
  let n = 0;
  for (const a of ago) for (let i = 0; i < per; i += 1) for (const role of ['user', 'assistant']) {
    // Early in the day (today's messages are in the past whenever this runs).
    const at = midnight(a) + (a ? 9 * 3600e3 : 0) + i * (a ? 600e3 : 3e3) + (role === 'user' ? 0 : a ? 184e3 : 2e3);
    const uuid = `${id}-${n}-${role}`;
    const content = role === 'user' ? (n === 28 ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] : `Question ${n}, day ${a}`) : [{ type: 'text', text: `Answer ${n}. ${'More of it. '.repeat(25)}` }];
    lines.push(JSON.stringify({ type: role, uuid, parentUuid: parent, sessionId: id, cwd: wb.repo, timestamp: new Date(at).toISOString(), message: role === 'user' ? { role, content } : { id: `m-${uuid}`, role, model: 'fake', content } }));
    parent = uuid;
    if (role === 'assistant') n += 1;
  }
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
}
const L = LIST('claude');
async function openDays(id, opts = {}) {
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { conversations: { repo: { claude: id }, tabs: { claude: [id] } }, activity: 'claude' } });
  const page = await wb.open(opts.phone ? null : 'a.md', opts);
  await show(page, 'claude', !!opts.phone);
  await page.waitFor(`document.querySelectorAll('${L} > .msg').length >= 40`);
  await sleep(500);
  return page;
}
const RECT = `(e) => { const r = e && e.getBoundingClientRect(); return r && r.width && r.height ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null; }`;
const rect = (page, sel) => page.eval(`(${RECT})(document.querySelector('${sel}'))`);
const apart = (a, b) => a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5;
const middle = async (page) => { const r = await rect(page, L); return [r.l + r.w / 2, r.t + r.h / 2]; };
const floating = (page) => page.eval(`(() => { const e = document.querySelector('.chat-day.floating'); return e && e.classList.contains('on') ? e.textContent : null; })()`);
const dateOf = (ms, locale = 'en') => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', ...(new Date(ms).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }).format(ms);

test('several days: a line where the day changes, also in messages loaded later; the date floats while the reader scrolls and covers neither Find nor the navigation button', { skip, timeout: 90000 }, async () => {
  days('days');
  // (The page's clock can be moved, for midnight.)
  const page = await openDays('days', { init: `{ const D = Date; window.__ahead = 0; window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + window.__ahead); } static now() { return D.now() + window.__ahead; } }; }` });
  /** The lines, each with the first words of the message after it. */
  const lines = () => page.eval(`[...document.querySelectorAll('${L} > .chat-day')].map((d) => [d.textContent, d.nextElementSibling.querySelector('.md')?.textContent.split(',')[0]])`);
  const [d400, d9, d2] = [400, 9, 2].map((a) => dateOf(midnight(a)));
  // 40 of the 60 messages: from the middle of the second day on (no line at a cut).
  assert.deepEqual(await lines(), [[d2, 'Question 12'], ['Yesterday', 'Question 18'], ['Today', 'Question 24']]);
  assert.equal(await floating(page), null, 'nothing floats before the reader scrolls');
  const [x, y] = await middle(page);
  const seen = new Set();
  let shots = 0;
  const topOf = () => page.eval(`document.querySelector('${L}').scrollTop`);
  for (let i = 0; i < 90; i += 1) {
    await page.wheel(x, y, 0, -260);
    await sleep(60);
    // What floats is the day of the message at the top of the view, and no line says it there already.
    const at = await page.eval(`(() => { const l = document.querySelector('${L}'); const t = l.getBoundingClientRect().top; const m = [...l.querySelectorAll(':scope > .msg')].find((e) => e.getBoundingClientRect().bottom > t + 1); const f = document.querySelector('.chat-day.floating'); const near = [...l.querySelectorAll(':scope > .chat-day')].some((e) => { const r = e.getBoundingClientRect(); return r.bottom > t && r.top < t + 40; }); return [+m.dataset.time, f.classList.contains('on') ? f.textContent : null, near, f.getAnimations().length]; })()`);
    if (at[1]) {
      const d = new Date(at[0]);
      const ago = Math.round((midnight(0) - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / DAY);
      if (await page.eval(`+[...document.querySelectorAll('${L} > .msg')].find((e) => e.getBoundingClientRect().bottom > document.querySelector('${L}').getBoundingClientRect().top + 1).dataset.time`) === at[0]) assert.equal(at[1], ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : dateOf(at[0]));
      seen.add(at[1]);
      if (shots++ === 5) await shot(page, 'days-floating');
      const f = await rect(page, '.chat-day.floating > span');
      const b = await rect(page, '[data-action=chat-rail-toggle]');
      assert.ok(apart(f, b), 'clear of the navigation button');
    }
    if ((await topOf()) <= 0 && !(await page.eval(`!!document.querySelector('${L} > .history-edge.top')`))) break;
  }
  assert.deepEqual([...seen].sort(), [d400, d9, d2, 'Yesterday', 'Today'].sort());
  await page.waitFor(`!document.querySelector('${L} > .history-edge.top')`);
  assert.deepEqual(await lines(), [[d400, 'Question 0'], [d9, 'Question 6'], [d2, 'Question 12'], ['Yesterday', 'Question 18'], ['Today', 'Question 24']]);
  // It fades when the scrolling stops.
  await page.wheel(x, y, 0, 700);
  await sleep(200);
  assert.equal(await floating(page), d400);
  await sleep(1700);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.chat-day.floating')).opacity`), '0');
  // With Find open it stands below it.
  await page.click(`${L} > .msg .md`);
  await page.key('f', 'KeyF', 70, process.platform === 'darwin' ? 4 : 2);
  await page.waitFor(`!!document.querySelector('.chat-find')`);
  await page.wheel(x, y, 0, 300);
  await sleep(200);
  assert.ok(await floating(page));
  assert.ok(apart(await rect(page, '.chat-day.floating > span'), await rect(page, '.chat-find')), 'clear of Find');
  await shot(page, 'days-find');
  // Past midnight with the page open.
  await page.eval(`window.__ahead = ${DAY}; document.dispatchEvent(new Event('visibilitychange'))`);
  await page.waitFor(`[...document.querySelectorAll('${L} > .chat-day')].at(-1).textContent === 'Yesterday'`);
  assert.deepEqual(page.errors, []);
});

test('the time stands at the left of the bubble\'s last row, the buttons at its right: hovering moves nothing and they never meet, also in a narrow sidebar, under images alone, in the dark and on a phone', { skip, timeout: 90000 }, async () => {
  days('days2');
  for (const [name, opts] of [['wide', {}], ['narrow', { narrow: true }], ['dark', { dark: true }], ['phone', { phone: true, languages: ['zh-CN', 'zh'] }]]) {
    const page = await openDays('days2', opts);
    if (opts.narrow) { await page.eval(`document.querySelector('.sidebar').style.width = '240px'`); await sleep(300); }
    if (opts.dark) { await page.scheme('dark'); await sleep(200); }
    const all = () => page.eval(`(() => { const box = ${RECT}; const l = document.querySelector('${L}'); const v = l.getBoundingClientRect();
      return [...l.querySelectorAll(':scope > .msg')].filter((m) => { const r = m.getBoundingClientRect(); return r.top >= v.top && r.bottom <= v.bottom; }).map((m) => ({ seq: +m.dataset.seq, user: m.classList.contains('user'), images: m.classList.contains('image-only'), box: box(m), time: box(m.querySelector('.msg-time')), text: m.querySelector('.msg-time')?.textContent, cut: (() => { const t = m.querySelector('.msg-time'); return t && t.scrollWidth > t.clientWidth + 1; })(), md: box(m.querySelector('.md, .msg-images')), buttons: [...m.querySelectorAll('.msg-actions .btn, .reply-tools .btn')].map(box) })); })()`);
    // The message of images alone, the last question but one, in view.
    await page.eval(`document.querySelector('${L} > .msg.image-only').scrollIntoView({ block: 'center' })`);
    await sleep(400);
    const before = await all();
    assert.ok(before.length >= 3 && before.some((m) => m.images), `${name}: ${before.length} in view`);
    for (const m of before) {
      assert.ok(m.time && m.text, `${name}: message ${m.seq} has its time`);
      assert.ok(!m.cut, `${name}: ${m.text} is not cut`);
      assert.ok(m.time.l - m.box.l < 20 && m.box.b - m.time.b < 8 && m.time.t >= m.md.b - 1, `${name}: at the lower left, below the text: ${JSON.stringify(m)}`);
      assert.equal(m.buttons.length, 3);
      for (const b of m.buttons) { assert.ok(b.l > m.time.r + 4, `${name}: a button beside the time`); assert.ok(Math.abs((b.t + b.b) / 2 - (m.time.t + m.time.b) / 2) < 2, `${name}: in one line`); assert.ok(m.box.r - b.r < 100); }
    }
    if (opts.phone) { assert.match(before[0].text, /^\d\d:\d\d( · 3 分钟| · 2 秒)?$/); assert.equal(await page.eval(`[...document.querySelectorAll('.chat-day')].at(-1).textContent`), '今天'); }
    else for (const m of before.slice(0, 3)) {
      await page.mouseTo(m.box.l + m.box.w / 2, m.box.t + 12);
      await sleep(250);
      assert.equal(await page.eval(`getComputedStyle(document.querySelector('${L} > .msg[data-seq="${m.seq}"] ${m.user ? '.msg-actions' : '.reply-tools'}')).opacity`), '1');
      assert.deepEqual(await all(), before, `${name}: nothing moves`);
    }
    await shot(page, `bubbles-${name}`);
    assert.deepEqual(page.errors, []);
    await page.close();
  }
});

/** Of the bubbles in view: [seq, its time shows, its buttons show]; `box` too: where each and its text stands. */
const shown = (page, boxes = false) => page.eval(`(() => { const box = ${RECT}; const l = document.querySelector('${L}'); const v = l.getBoundingClientRect(); const on = (e) => !!e && getComputedStyle(e).opacity === '1';
  return [...l.querySelectorAll(':scope > .msg')].filter((m) => { const r = m.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; }).map((m) => ${boxes} ? [+m.dataset.seq, box(m), box(m.querySelector('.md')), box(m.querySelector('.msg-time'))] : [m.dataset.seq === undefined ? null : +m.dataset.seq, on(m.querySelector('.msg-time')), on(m.querySelector('.msg-actions, .reply-tools'))]); })()`);
const RAIL = '[data-action=chat-rail-toggle]';

test('the time comes and goes with the bubble\'s buttons, for the pointer and the keyboard; with the navigation rail open every bubble has it, also at the end and after a message; nothing moves', { skip, timeout: 90000 }, async () => {
  days('days5');
  const page = await openDays('days5');
  const away = async () => { await page.mouseTo(1000, 600); await sleep(250); };
  await away();
  const still = await shown(page, true);
  const none = async (what) => assert.ok((await shown(page)).every(([, time, buttons]) => !time && !buttons), `${what}: ${JSON.stringify(await shown(page))}`);
  await none('nothing pointed at');
  // Over a message and over a reply.
  const list = await shown(page);
  assert.ok(list.length >= 3);
  for (const user of [true, false]) {
    const seq = (await page.eval(`(() => { const v = document.querySelector('${L}').getBoundingClientRect(); return [...document.querySelectorAll('${L} > .msg.${user ? 'user' : 'assistant'}')].filter((m) => { const r = m.getBoundingClientRect(); return r.top >= v.top && r.bottom <= v.bottom; }).map((m) => +m.dataset.seq); })()`)).at(-1);
    const r = await rect(page, `${L} > .msg[data-seq="${seq}"]`);
    await page.mouseTo(r.l + r.w / 2, r.t + 12);
    await sleep(250);
    assert.deepEqual((await shown(page)).filter(([, time, buttons]) => time || buttons), [[seq, true, true]]);
    assert.deepEqual(await shown(page, true), still, 'nothing moves');
    await away();
    await none('left again');
    // By the keyboard.
    await page.eval(`document.querySelector('${L} > .msg[data-seq="${seq}"] :is(.msg-actions, .reply-tools) button').focus()`);
    await sleep(250);
    assert.deepEqual((await shown(page)).filter(([, time, buttons]) => time || buttons), [[seq, true, true]], 'focus on a button');
    await page.eval('document.activeElement.blur()');
    await sleep(250);
    await none('the focus left');
  }
  // The rail open: all times, the buttons as before.
  await page.click(RAIL);
  await page.waitFor(`!!document.querySelector('[data-chat-rail]')`);
  await away();
  assert.ok((await shown(page)).every(([, time, buttons]) => time && !buttons), JSON.stringify(await shown(page)));
  assert.deepEqual(await shown(page, true), still);
  await shot(page, 'times-rail');
  wb.script({ blocks: [{ type: 'text', text: 'Done.' }] });
  await send(page, 'claude', 'One more');
  await page.waitFor(`/Done\\./.test([...document.querySelectorAll('${L} > .msg.assistant')].at(-1).textContent)`, 15000);
  await settled(page, 'claude');
  await away();
  const last = await shown(page);
  assert.ok(last.every(([, time]) => time), 'after a message, at the end');
  assert.match(await page.eval(`[...document.querySelectorAll('${L} > .msg.assistant .msg-time')].at(-1).textContent`), / · /, 'the duration of the reply just finished');
  const before = await shown(page, true);
  await page.click(RAIL);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await away();
  await none('collapsed');
  assert.deepEqual(await shown(page, true), before);
  assert.deepEqual(page.errors, []);
});

for (const [name, opts] of [['a phone', { phone: true }], ['a tablet', { touch: true, width: 1180, height: 820 }]]) test(`${name}: a tap on a bubble shows its time and its buttons, on another one those of that one; also in a conversation too short for a rail`, { skip, timeout: 90000 }, async () => {
  days('days6');
  const page = await openDays('days6', opts);
  const tapEach = async () => {
    for (const kind of ['user', 'assistant']) {
      const [seq, x, y] = await page.eval(`(() => { const v = document.querySelector('${L}').getBoundingClientRect(); const m = [...document.querySelectorAll('${L} > .msg.${kind}')].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= v.top && r.top + 30 <= v.bottom; }).at(-1); const r = m.getBoundingClientRect(); return [m.dataset.seq === undefined ? null : +m.dataset.seq, r.left + r.width / 2, r.top + 14]; })()`);
      await page.tap(x, y);
      await sleep(300);
      assert.deepEqual((await shown(page)).filter(([, time, buttons]) => time || buttons), [[seq, true, true]], kind);
    }
  };
  assert.ok((await shown(page)).every(([, time]) => !time));
  await tapEach();
  // One question and its reply: no rail, the same.
  await page.eval(`document.querySelector('${P('claude')} .conv-new').click()`);
  await sleep(300);
  wb.script({ blocks: [{ type: 'text', text: 'Done.' }] });
  await send(page, 'claude', 'Short');
  await page.waitFor(`document.querySelectorAll('${L} > .msg.assistant .msg-time').length === 1`, 15000);
  await settled(page, 'claude');
  await tapEach();
  assert.deepEqual(page.errors, []);
});

test('the full date and time on hover and in Message details; copied, found and quoted text has no times and dates', { skip, timeout: 90000 }, async () => {
  days('days3');
  const page = await openDays('days3');
  const full = (ms) => new Intl.DateTimeFormat('en', { dateStyle: 'full', timeStyle: 'medium' }).format(ms);
  // The line "Today" and the messages around it.
  await page.eval(`[...document.querySelectorAll('${L} > .chat-day')].at(-1).scrollIntoView({ block: 'center' })`);
  await sleep(400);
  const T = `[...document.querySelectorAll('${L} > .chat-day')].at(-1)`;
  const after = await page.eval(`${T}.nextElementSibling.dataset.seq`);
  const msg = `${L} > .msg[data-seq="${after}"]`;
  const ms = await page.eval(`+document.querySelector('${msg}').dataset.time`);
  const t = await rect(page, `${msg} .msg-time`);
  await page.mouseTo(t.l + 5, t.t + 8);
  await page.waitFor(`document.querySelector('.app-tooltip')?.textContent.includes(${JSON.stringify(full(ms))})`);
  await page.click(`${msg} [data-action=message-details]`);
  await page.waitFor(`document.querySelector('${msg} .msg-details')?.textContent.includes(${JSON.stringify(full(ms))})`);
  await page.click(`${msg} [data-action=message-details]`);
  // Selected across the line, from the reply before to the reply after, and copied.
  await page.eval(`(() => { const s = getSelection(); const d = ${T}; s.setBaseAndExtent(d.previousElementSibling.querySelector('.md p'), 0, d.nextElementSibling.nextElementSibling.querySelector('.md p'), 1); })()`);
  await page.menuCommand('copy');
  await page.eval(`(() => { getSelection().removeAllRanges(); const a = document.createElement('textarea'); a.id = 'paste-here'; document.body.append(a); a.focus(); })()`);
  await page.menuCommand('paste');
  const copied = await page.waitFor(`document.querySelector('#paste-here').value`);
  assert.match(copied, /Answer 23\.[^]*Question 24, day 0[^]*Answer 24\./);
  assert.doesNotMatch(copied, /Today|\d\d:\d\d|[AP]M|\d s\b/);
  await page.eval(`document.querySelector('#paste-here').remove()`);
  // Find knows neither.
  await page.click(`${msg} .md`);
  await page.key('f', 'KeyF', 70, process.platform === 'darwin' ? 4 : 2);
  await page.waitFor(`document.activeElement?.matches('.chat-find input')`);
  const marks = () => page.eval(`CSS.highlights.get('chat-find')?.size || 0`);
  for (const [words, some] of [['Today', false], [clock(ms), false], ['Question 24', true]]) {
    await page.eval(`(() => { const i = document.querySelector('.chat-find input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); })()`);
    await page.type(words);
    await page.waitFor(`/^${some ? '1 \\/ ' : '0 \\/ 0'}/.test(document.querySelector('[data-find-count]').textContent)`);
    await sleep(100);
    if (!some) assert.equal(await marks(), 0, words);
  }
  await page.key('Escape', 'Escape', 27);
  // A Note on a reply, the selection drawn past its end over the time.
  await page.eval(`document.querySelector('${L} > .msg[data-seq="${Number(after) + 1}"]').scrollIntoView({ block: 'center' })`);
  await page.click(`${P('claude')} [data-action=chat-tool]`);
  await page.waitFor(`!!document.querySelector('.chat-tool-menu')`);
  await page.click('.chat-tool-menu .tb-btn[data-tool=text]');
  await sleep(300);
  const r = await page.eval(`(() => { const m = document.querySelector('${L} > .msg[data-seq="${Number(after) + 1}"]'); const p = (${RECT})(m.querySelector('.md p')); const x = (${RECT})(m.querySelector('.msg-time')); return [p.l + 80, p.t + 30, x.r - 2, x.t + 10]; })()`);
  await page.mouseDown(r[0], r[1]);
  for (let i = 1; i <= 6; i += 1) { await page.mouseMove(r[0] + (r[2] - r[0]) * i / 6, r[1] + (r[3] - r[1]) * i / 6); await sleep(40); }
  await page.mouseUp(r[2], r[3]);
  const quote = async () => Object.values((await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore?.elements || {}).find((e) => e.type === 'note')?.quote;
  const got = await wb.until(quote, 15000, 'the Note');
  assert.match(got, /^[Moreofit. \n]+$/, 'only words of the reply');
  assert.deepEqual(page.errors, []);
});

test('an old Antigravity conversation: no times, no lines and nothing in their place; a new message in it has its own', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('a.md');
  await show(page, 'antigravity');
  await send(page, 'antigravity', 'From before');
  await settled(page, 'antigravity');
  // As from an earlier version: Antigravity's history alone.
  const dir = path.join(wb.cfg, 'antigravity', 'sent');
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  await wb.restart();
  await page.reload();
  await show(page, 'antigravity');
  await settled(page, 'antigravity');
  assert.deepEqual((await bubbles(page, 'antigravity')).map((b) => [b[0], b[2], b[3]]), [['user', null, null], ['reply', null, null]]);
  assert.equal(await page.eval(`document.querySelectorAll('.msg-time, .chat-day').length`), 0);
  await send(page, 'antigravity', 'And now');
  await settled(page, 'antigravity');
  const b = await bubbles(page, 'antigravity');
  assert.deepEqual(b.map((x) => x[2] != null && x[3] != null), [false, false, true, true]);
  assert.equal(await page.eval(`[...document.querySelectorAll('${LIST('antigravity')} > .chat-day')].map((d) => d.textContent + ' ' + d.nextElementSibling.querySelector('.md').textContent.trim()).join()`), 'Today And now');
  assert.deepEqual(page.errors, []);
});
