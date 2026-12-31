// The place in the desktop app's title bar and the address field (update44 §9),
// with a stand-in for the app's bridge.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';
import { parseServerAddress } from '../shared/links.js';
import { titlePlace } from '../web/address.js';

const LONG = 'a folder with a long name/另一个很长的文件夹名字/and one more folder that is long/chapter one (final).md';
let wb; let other;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': '# A\n\nWords.\n', 'sections/intro.md': '# Intro\n', [LONG]: '# Long\n', 'page.html': '<p>Hello</p>' } });
  other = path.join(path.dirname(wb.repo), '第二个 仓库');
  fs.mkdirSync(path.join(other, '.git'), { recursive: true });
  fs.writeFileSync(path.join(other, 'b.md'), '# B\n');
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

/** The app's bridge: titleBar 'darwin', 'win32' or null; __fs: in full screen. */
const bridge = (titleBar) => `window.__calls = []; window.__copied = []; window.__fs = false;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied.push(t); } } });
  window.webaitexDesktop = new Proxy({ version: '0.5.8', titleBar: ${JSON.stringify(titleBar)},
    titleInfo: async () => ({ appName: 'WebAiTeX', repo: 'old name', fullScreen: window.__fs, server: { id: 'a', display: 'tex.example.org', kind: 'remote', run: false, phase: null }, servers: [{ id: 'a', display: 'tex.example.org', current: true }] }),
    onTitleChanged: (fn) => { window.__changed = fn; return () => {}; }, openLink: async (u) => { window.__calls.push(u); return { ok: true }; },
  }, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : typeof k === 'string' ? () => Promise.resolve(null) : undefined) });`;
const PLACE = '.app-titlebar .tb-place';
const placed = (page, text) => page.waitFor(`document.querySelector('${PLACE}')?.textContent === ${JSON.stringify(text)}`);
const L = (page) => page.key('l', 'KeyL', 76, 2);
const field = (page) => page.eval(`document.querySelector('.address-field input')?.value ?? null`);
const opened = (page) => page.waitFor(`(() => { const i = document.querySelector('.address-field input'); return !!i && document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length; })()`);
const gone = (page) => page.waitFor(`!document.querySelector('.address-field')`);
const enter = async (page, text) => { await page.eval(`document.querySelector('.address-field input').select()`); await page.type(text); await page.key('Enter', 'Enter', 13); };
/** Another file of the repository in front. */
const go = (page, f) => page.eval(`void (location.hash = location.hash.replace(/\\/\\/[^/].*$/, '//' + encodeURI(${JSON.stringify(f)})))`);
const file = (page, f) => page.waitFor(`decodeURIComponent(location.hash).endsWith(${JSON.stringify(f)})`);

test('an address that names only a server', () => {
  assert.deepEqual(parseServerAddress(' https://Tex.example.org/ '), { protocol: 'https', host: 'tex.example.org', port: 443 });
  assert.equal(parseServerAddress('http://localhost:9400/#/').port, 9400);
  for (const s of ['https://a.org/#/papers', 'https://a.org/x', 'https://u:p@a.org/', 'https://a.org/?q=1', 'webaitex://a.org', 'a.org', '']) assert.equal(parseServerAddress(s), null, s);
});

test('while changes are compared their file stays named; an ordinary folder has its name and no address', () => {
  globalThis.location = new URL('https://tex.example.org/#/papers/algebra//main.tex');
  const auth = { authenticated: true };
  const repo = { path: '/srv/papers/algebra', name: 'algebra' };
  const tabs = [{ id: '1', type: 'markdown', path: 'notes.md' }, { id: '2', type: 'compare', kind: 'tex', file: 'sections/intro.tex', root: 'main.tex' }];
  const at = (activeTabId) => titlePlace({ auth, repo, tabs, activeTabId });
  assert.deepEqual([at('1').name, at('1').file], ['algebra', 'notes.md']);
  assert.equal(at('2').file, 'sections/intro.tex');
  assert.match(at('2').url, /\/\/sections\/intro\.tex$/);
  assert.equal(at(null).file, '');
  assert.deepEqual(titlePlace({ auth, repo: { path: '/srv/plain folder', name: 'plain folder', directoryOnly: true }, tabs: [] }), { name: 'plain folder' });
  assert.deepEqual(titlePlace({ auth, repo: null }), { name: 'WebAiTeX', url: 'https://tex.example.org/' });
  delete globalThis.location;
});

test('the title bar names what is shown, the server first and in its place; long names give way in the middle, with room left to drag', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md', { init: bridge('win32') });
  const name = path.basename(wb.repo);
  await placed(page, `${name} / a.md`);
  const server = () => page.eval(`(() => { const r = document.querySelector('.app-titlebar .tb-server').getBoundingClientRect(); return [r.left, r.width]; })()`);
  const at = await server();
  await go(page, 'sections/intro.md');
  await placed(page, `${name} / sections/intro.md`);
  assert.deepEqual(await server(), at);
  await go(page, LONG);
  await placed(page, `${name} / ${LONG}`);
  const narrow = await wb.open(LONG, { init: bridge('win32'), width: 640 });
  await placed(narrow, `${name} / ${LONG}`);
  for (const [p, width] of [[page, 1400], [narrow, 640]]) {
    const g = await p.eval(`(() => { const q = (s) => document.querySelector('.app-titlebar ' + s); const cut = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().width > e.getBoundingClientRect().width + 0.02; }; const p = q('.tb-place').getBoundingClientRect(); const m = q('.tb-main').getBoundingClientRect(); return { server: cut(q('.tb-address-text')), repo: cut(q('.tb-repo')), dir: cut(q('.tb-dir')), file: cut(q('.tb-file')), room: m.right - p.right, height: p.height }; })()`);
    assert.ok(!g.server && !g.file && (width === 640 || !g.repo), `readable at ${width}: ${JSON.stringify(g)}`);
    assert.equal(g.dir, width === 640);
    assert.ok(g.room >= 60 && g.height <= 30, JSON.stringify(g));
    await shot(p, `title-${width}`);
  }
  assert.deepEqual(await server(), at);
  assert.deepEqual([...page.errors, ...narrow.errors], []);
});

test('a click opens the whole address, selected; the copies; Esc and a click elsewhere close it; an address goes there and Back returns', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('sections/intro.md', { init: bridge('darwin') });
  await page.click(PLACE);
  await opened(page);
  const url = await field(page);
  assert.equal(url, await page.eval('location.href'));
  await page.waitFor(`!document.querySelector('[data-action=address-copy-webaitex]').disabled`);
  await shot(page, 'address-open');
  await page.click('[data-action=address-copy]');
  await page.click('[data-action=address-copy-webaitex]');
  const copied = await page.eval('window.__copied');
  assert.equal(copied[0], url);
  assert.match(copied[1], /^webaitex:\/\/127\.0\.0\.1:\d+\/open\?repo=.*&file=sections\/intro\.md$/);
  // (this server is at 127.0.0.1)
  assert.match(await page.eval(`document.querySelector('[data-address-here]').textContent`), /may not open on other devices/);
  await page.key('Escape', 'Escape', 27);
  await gone(page);
  await page.click(PLACE);
  await opened(page);
  await page.click('.md-doc');
  await gone(page);
  // Another file's address; Back.
  await page.click(PLACE);
  await opened(page);
  await enter(page, url.replace('sections/intro.md', 'a.md'));
  await gone(page);
  await file(page, 'a.md');
  await placed(page, `${path.basename(wb.repo)} / a.md`);
  await page.eval('history.back()');
  await file(page, 'sections/intro.md');
  await placed(page, `${path.basename(wb.repo)} / sections/intro.md`);
  // A webaitex:// link to this server, and an address without https://.
  await page.click(PLACE); await opened(page);
  await enter(page, copied[1].replace('sections/intro.md', 'a.md'));
  await file(page, 'a.md');
  await page.click(PLACE); await opened(page);
  await enter(page, url.replace(/^http:\/\//, ''));
  await file(page, 'sections/intro.md');
  // Not an address: said, and nothing moves.
  await page.click(PLACE); await opened(page);
  for (const [text, says] of [['hello', /not a WebAiTeX link/], ['webaitex://127.0.0.1:1/open?repo=a&x=1', /does not know: x/], [`${url.split('#')[0]}s/12345678-1234-1234-1234-123456789012`, /share link/]]) {
    await enter(page, text);
    await page.waitFor(`!!document.querySelector('.address-problem')`);
    assert.match(await page.eval(`document.querySelector('.address-problem').textContent`), says);
  }
  await shot(page, 'address-problem');
  assert.equal(await page.eval('location.href'), url);
  // A missing file: the repository opens and says so.
  await enter(page, url.replace('sections/intro.md', 'gone.md'));
  await page.waitFor(`/gone\\.md/.test(document.querySelector('.missing-file, .file-banner.warn')?.textContent || '')`);
  // Another server's: to the app, whole.
  for (const u of ['https://other.example.org/#/papers/x//y.tex', 'https://other.example.org/', 'webaitex://other.example.org:443/open?repo=papers/x']) { await page.click(PLACE); await opened(page); await enter(page, u); await gone(page); }
  assert.deepEqual(await page.eval('window.__calls'), ['https://other.example.org/#/papers/x//y.tex', 'https://other.example.org/', 'webaitex://other.example.org:443/open?repo=papers/x']);
  assert.deepEqual(page.errors, []);
});

test('the repository list, another repository, one outside the root and an ordinary folder', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md', { init: bridge('darwin') });
  const origin = await page.eval('location.origin');
  await page.click(PLACE); await opened(page);
  await enter(page, `${origin}/`);
  await placed(page, 'WebAiTeX');
  await page.click(PLACE); await opened(page);
  assert.equal(await field(page), `${origin}/`);
  assert.deepEqual(await page.eval(`(() => { const b = document.querySelector('[data-action=address-copy-webaitex]'); return [b.disabled, /none is open/.test(b.parentElement.textContent)]; })()`), [true, true]);
  // By its full path: a repository outside the root says so.
  await enter(page, `#/${encodeURI(other)}//b.md`);
  await placed(page, '第二个 仓库 / b.md');
  await page.click(PLACE); await opened(page);
  assert.match(decodeURIComponent(await field(page)), /第二个 仓库\/\/b\.md$/);
  await sleep(300);
  const root = (await wb.get('/api/settings')).settings.fileBrowserRoot;
  const inside = !root || other.startsWith(root);
  assert.equal(await page.eval(`document.querySelector('[data-action=address-copy-webaitex]').disabled`), !inside);
  await page.key('Escape', 'Escape', 27);
  await gone(page);
  assert.deepEqual(page.errors, []);
});

test('Ctrl+L: in the editor and the chat, not in the terminal; without a title bar (Linux, a Mac in full screen) at the top of the window; a browser keeps its own', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md', { init: bridge(null) });
  await wb.claude(page);
  await page.eval(`document.querySelector('textarea.general-input').focus()`);
  await L(page);
  await opened(page);
  const r = await page.eval(`(() => { const f = document.querySelector('.address-field').getBoundingClientRect(); return [f.top, f.left, innerWidth - f.right, !!document.querySelector('.app-titlebar')]; })()`);
  assert.ok(r[0] >= 0 && r[0] < 20 && Math.abs(r[1] - r[2]) < 2 && !r[3], JSON.stringify(r));
  await shot(page, 'address-linux');
  await page.key('Escape', 'Escape', 27);
  await gone(page);
  assert.ok(await page.eval(`document.activeElement.matches('textarea.general-input')`), 'back in the prompt');
  // The terminal's Ctrl+L is the shell's.
  await page.eval(`(() => { const h = document.createElement('div'); h.className = 'terminal-host'; h.innerHTML = '<textarea></textarea>'; document.body.append(h); h.firstChild.focus(); })()`);
  await L(page);
  await sleep(200);
  assert.equal(await field(page), null);
  await page.eval(`document.querySelector('body > .terminal-host').remove()`);
  // Full screen on a Mac: the bar is gone, the field at the top.
  const mac = await wb.open('a.md', { init: bridge('darwin').replace('window.__fs = false', 'window.__fs = true'), platform: 'mac' });
  await mac.waitFor(`document.body.classList.contains('titlebar-fullscreen')`);
  await mac.key('l', 'KeyL', 76, 4);
  await opened(mac);
  assert.ok(await mac.eval(`document.querySelector('.address-field').getBoundingClientRect().top >= 4`));
  // A browser: no field, and the key is left alone.
  const plainPage = await wb.open('a.md');
  await plainPage.eval(`window.addEventListener('keydown', (e) => { if (e.key === 'l') window.__left = !e.defaultPrevented; })`);
  await L(plainPage);
  await plainPage.waitFor('window.__left === true');
  assert.equal(await field(plainPage), null);
  assert.deepEqual([...page.errors, ...mac.errors, ...plainPage.errors], []);
});
