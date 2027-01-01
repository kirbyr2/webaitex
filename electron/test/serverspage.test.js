// The server list page (src/pages/servers.html), in headless Chrome with the
// main process stubbed (window.webaitexServers records what the page asks):
// the list first, each row's Connect and ⋯ menu, "This window", each kind's
// own form (no kind choice), checking before saving, the roots (This
// computer's own chosen here, update46), and
// the setup guide (× and Esc, its kept tab, Update the Server from the
// notice). Skips without Chrome.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { STRINGS } = require('../src/shared/i18n');
const { PROMPTS, STARTS } = require('../src/shared/prompts');
const { AGENT_PROMPT } = require('../src/shared/compat');
const { DEFAULT_PORTS } = require('../src/shared/connection');

const PAGE = pathToFileURL(path.join(__dirname, '..', 'src', 'pages', 'servers.html')).href;
const fixture = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'test', 'fixtures', 'browser.mjs')).href);
let CHROME = null;
try { CHROME = require('node:child_process').execFileSync(process.execPath, ['--input-type=module', '-e', `import('${pathToFileURL(path.join(__dirname, '..', '..', 'test', 'fixtures', 'browser.mjs')).href}').then((m) => process.stdout.write(m.findChrome() || ''))`], { encoding: 'utf8' }) || null; } catch { CHROME = null; }
const skip = CHROME ? false : 'no Chrome or Chromium on this machine (set CHROME to one)';

const S = STRINGS.en;
const server = (o) => ({
  run: false, checkout: null, localRoot: null, serverRoot: null, rootFetchedAt: null, isDefault: false, windows: 0, ...o,
  display: o.display, label: o.display,
});
const VPS = server({ id: 'v', kind: 'remote', address: { protocol: 'https', host: 'tex.example.org', port: 443 }, display: 'tex.example.org', isDefault: true, serverRoot: '/srv/papers' });
const HERE = server({ id: 'h', kind: 'local', address: { protocol: 'http', host: '127.0.0.1', port: 9328 }, display: '127.0.0.1:9328', run: true, checkout: '~/.local/share/webaitex' });

/** The stub of the main process: state(), the calls the page made (window.__calls), previews by the kind's default port. */
function stub(state) {
  const full = {
    lang: 'en', strings: S, icon: null, platform: 'darwin', mode: 'manager', windowServer: null, connecting: false, error: null,
    edit: null, focus: null, add: null, guide: null, update: false, servers: [], defaultId: null,
    prompts: PROMPTS, updatePrompt: AGENT_PROMPT, starts: STARTS, defaultPorts: DEFAULT_PORTS, installAgentUrl: '', defaultCheckout: '~/.local/share/webaitex',
    ...state,
  };
  return `(() => {
    const st = ${JSON.stringify(full)};
    window.__calls = [];
    const rec = (name) => (...a) => { window.__calls.push([name, ...a]); return Promise.resolve({ ok: true }); };
    const def = (protocol) => st.defaultPorts[protocol];
    window.webaitexServers = {
      state: () => Promise.resolve(JSON.parse(JSON.stringify(st))),
      preview: (a, exceptId) => {
        window.__calls.push(['preview', a, exceptId]);
        if (!a.host) return Promise.resolve({ ok: false, field: 'host', message: 'Enter the address' });
        const port = a.port === '' || a.port == null ? def(a.protocol) : Number(a.port);
        const shown = port === def(a.protocol) ? a.host : a.host + ':' + port;
        // Plain HTTP elsewhere than this computer: the hosts a test lists (the main process decides it, update37).
        const insecure = a.protocol === 'http' && (window.__insecureHosts || []).includes(a.host);
        return Promise.resolve({ ok: true, url: a.protocol + '://' + a.host + ':' + port + '/', display: shown, insecure });
      },
      probe: (id) => { window.__calls.push(['probe', id]); return Promise.resolve(id === 'down' ? { ok: false, message: 'refused' } : { ok: true, version: '0.4.4', ms: 86 }); },
      checkUpdates: rec('checkUpdates'), restart: rec('restart'),
      // add and update answer window.__saveResult when a test sets one (a failed check), after a moment.
      add: (...a) => { window.__calls.push(['add', ...a]); return new Promise((r) => setTimeout(() => r(window.__saveResult || { ok: true }), 150)); },
      update: (...a) => { window.__calls.push(['update', ...a]); return new Promise((r) => setTimeout(() => r(window.__saveResult || { ok: true }), 150)); }, remove: rec('remove'), setDefault: rec('setDefault'), reorder: rec('reorder'),
      clearCookies: rec('clearCookies'), connect: rec('connect'), cancel: rec('cancel'), changeRoot: rec('changeRoot'),
      chooseFolder: (purpose) => { window.__calls.push(['chooseFolder', purpose]); return Promise.resolve('/Users/mei/Sync'); },
      root: (id) => { window.__calls.push(['root', id]); return Promise.resolve(window.__root || null); },
      checkCheckout: () => Promise.resolve({ ok: true }), copy: rec('copy'), openGuide: rec('openGuide'), openLog: rec('openLog'), manage: rec('manage'),
      onChanged: () => {}, onShow: (fn) => { window.__show = fn; }, onLanguage: () => () => {},
    };
  })();`;
}

let browser = null;
test.before(async () => { if (!skip) browser = await (await fixture()).launchBrowser(CHROME); });
test.after(async () => { if (browser) await browser.close(); });

const open = async (state, { height } = {}) => {
  const page = await browser.newPage(PAGE, { init: stub(state), ...(height ? { height } : {}) });
  await page.waitFor('!document.getElementById("app").hidden');
  return page;
};
const text = (page, sel) => page.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || null`);
const calls = (page) => page.eval('window.__calls.filter((c) => c[0] !== "preview")');

test('with no server the list comes first: an empty row, + Add Server, "No server yet?" and Set Up a Server…', { skip }, async () => {
  const page = await open({ servers: [] });
  try {
    assert.equal(await text(page, '.list .empty'), S.noServers);
    assert.equal(await page.eval('!!document.querySelector(".setup")'), false, 'not the guide');
    assert.equal(await page.eval('document.getElementById("add-server").className'), 'primary');
    assert.match(await page.eval('document.querySelector(".actions .small").textContent'), new RegExp(`^${S.noServerYet}`));
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('the rows: Connect and a ⋯ menu each, a click on the address edits, "This window", no selection or toolbar', { skip }, async () => {
  const page = await open({ servers: [VPS, HERE], defaultId: 'v', windowServer: 'h', mode: 'window' });
  try {
    assert.equal(await page.eval('document.querySelectorAll(".list li").length'), 2);
    assert.equal(await page.eval('!!document.querySelector(".list li.selected, .toolbar")'), false);
    assert.equal(await page.eval('document.querySelector(".actions .small").textContent.includes(' + JSON.stringify(S.noServerYet) + ')'), false, '"No server yet?" only with an empty list');
    assert.equal(await text(page, 'li[data-id="h"] .this-window'), S.thisWindow);
    assert.equal(await page.eval('!!document.querySelector(\'li[data-id="v"] .this-window\')'), false);
    // The kind's icon (🌐/🖥) follows the stored kind.
    assert.deepEqual(await page.eval('[...document.querySelectorAll(".list li")].map((li) => li.dataset.kind)'), ['remote', 'local']);
    // Connect acts on its row.
    await page.click('li[data-id="h"] [data-action="connect"]');
    assert.deepEqual((await calls(page)).at(-1), ['connect', 'h']);
    // ⋯: No Default (it is the default), Edit…, Check for updates, Restart backend, Clear Cookies…, Remove…, acting on that row.
    await page.click('li[data-id="v"] .more');
    assert.deepEqual(await page.eval('[...document.querySelectorAll(\'li[data-id="v"] .pop button\')].map((b) => b.textContent)'), [S.noDefault, S.editServer, S.checkUpdates, S.restartBackend, S.clearCookies, S.removeMenu]);
    assert.equal(await page.eval('document.activeElement.textContent'), S.noDefault, 'the keyboard focus in the menu');
    await page.click('li[data-id="v"] [data-action="no-default"]');
    assert.deepEqual((await calls(page)).at(-1), ['setDefault', null]);
    await page.click('li[data-id="h"] .more');
    assert.equal(await text(page, 'li[data-id="h"] [data-action="set-default"]'), S.setDefault);
    await page.click('li[data-id="h"] [data-action="remove"]');
    assert.deepEqual((await calls(page)).at(-1), ['remove', 'h']);
    await page.click('li[data-id="v"] .more');
    await page.click('li[data-id="v"] [data-action="clear-cookies"]');
    assert.deepEqual((await calls(page)).at(-1), ['clearCookies', 'v']);
    // Esc closes the menu, back to its button; the context-menu key (and Shift+F10) opens it.
    await page.click('li[data-id="v"] .more');
    await page.key('Escape', 'Escape', 27);
    assert.equal(await page.eval('!!document.querySelector(".pop")'), false);
    assert.equal(await page.eval('document.activeElement.classList.contains("more")'), true);
    await page.eval('document.querySelector(\'li[data-id="h"] [data-action="connect"]\').focus()');
    await page.key('F10', 'F10', 121, 8);
    assert.equal(await page.eval('!!document.querySelector(\'li[data-id="h"] .pop\')'), true);
    await page.key('Escape', 'Escape', 27);
    // A click on the address: the form for that server.
    await page.click('li[data-id="v"] .addr');
    assert.equal(await page.eval('document.querySelector("h1").textContent'), S.editTitle.replace('{address}', 'tex.example.org'));
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

/** Each item of the open menu inside the window, and the item itself under its centre (elementFromPoint). */
const menuItems = (page) => page.eval(`[...document.querySelectorAll('.pop button')].map((b) => {
  const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { text: b.textContent, inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, hit: !!hit && (hit === b || b.contains(hit)) };
})`);
test('the ⋯ menu is inside the window and every item can be clicked; in a short window it opens upward; so does + Add Server', { skip }, async () => {
  // One server, in the server window's size: the menu is not cut off by the list.
  let page = await open({ servers: [VPS], defaultId: 'v' }, { height: 640 });
  try {
    await page.click('li[data-id="v"] .more');
    const items = await menuItems(page);
    // The only server is always the default: no No Default (update29).
    assert.deepEqual(items.map((i) => i.text), [S.editServer, S.checkUpdates, S.restartBackend, S.clearCookies, S.removeMenu]);
    for (const i of items) assert.ok(i.inside && i.hit, `${i.text}: ${JSON.stringify(i)}`);
    assert.equal(await page.eval(`document.querySelector('.pop').classList.contains('up')`), false, 'below, where it fits');
    // A click on the last item reaches it.
    const r = await page.eval(`(() => { const b = [...document.querySelectorAll('.pop button')].at(-1).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await page.clickAt(r.x, r.y);
    assert.deepEqual((await calls(page)).at(-1), ['remove', 'v']);
  } finally { await page.close(); }
  // A short window, the last of several rows: above its button, inside the window.
  const many = ['a', 'b', 'c', 'd', 'e'].map((id, i) => server({ id, kind: 'remote', address: { protocol: 'https', host: `s${i}.example.org`, port: 443 }, display: `s${i}.example.org` }));
  page = await open({ servers: many }, { height: 420 });
  try {
    await page.eval(`document.querySelector('li[data-id="e"] .more').scrollIntoView({ block: 'end' })`);
    const b = await page.eval(`(() => { const r = document.querySelector('li[data-id="e"] .more').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top }; })()`);
    await page.clickAt(b.x, b.y);
    await page.waitFor(`!!document.querySelector('li[data-id="e"] .pop')`);
    assert.equal(await page.eval(`document.querySelector('.pop').classList.contains('up')`), true, 'opens upward');
    const pop = await page.eval(`(() => { const r = document.querySelector('.pop').getBoundingClientRect(); return { bottom: r.bottom }; })()`);
    assert.ok(pop.bottom <= b.top, 'above its button');
    for (const i of await menuItems(page)) assert.ok(i.inside && i.hit, `${i.text}: ${JSON.stringify(i)}`);
    await page.key('Escape', 'Escape', 27);
    // + Add Server below the list, at the bottom of the short window: the same rule.
    await page.eval(`document.getElementById('add-server').scrollIntoView({ block: 'end' })`);
    const a = await page.eval(`(() => { const r = document.getElementById('add-server').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await page.clickAt(a.x, a.y);
    await page.waitFor(`!!document.querySelector('.actions .pop')`);
    assert.equal(await page.eval(`document.querySelector('.actions .pop').classList.contains('up')`), true, '+ Add Server opens upward');
    for (const i of await menuItems(page)) assert.ok(i.inside && i.hit, `${i.text}: ${JSON.stringify(i)}`);
  } finally { await page.close(); }
});

test('double-click on a row connects', { skip }, async () => {
  const page = await open({ servers: [VPS] });
  try {
    await page.eval('document.querySelector(\'li[data-id="v"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
    assert.deepEqual((await calls(page)).at(-1), ['connect', 'v']);
  } finally { await page.close(); }
});

test('the port field: empty for the protocol\'s default, a grey placeholder that follows the protocol; no kind choice', { skip }, async () => {
  const page = await open({ servers: [VPS, server({ id: 'o', kind: 'remote', address: { protocol: 'https', host: 'other.example', port: 8443 }, display: 'other.example:8443' })] });
  try {
    // A saved 443 is shown as an empty field with 443 in grey.
    await page.click('li[data-id="v"] .addr');
    assert.deepEqual(await page.eval('[document.getElementById("port").value, document.getElementById("port").placeholder]'), ['', '443']);
    await page.waitFor('document.getElementById("url").textContent === "tex.example.org"');
    // Switching the protocol keeps it empty; the placeholder becomes 80.
    await page.eval('const p = document.getElementById("protocol"); p.value = "http"; p.dispatchEvent(new Event("change"))');
    assert.deepEqual(await page.eval('[document.getElementById("port").value, document.getElementById("port").placeholder]'), ['', '80']);
    await page.key('Escape', 'Escape', 27);
    // A non-default port is shown as it is.
    await page.click('li[data-id="o"] .addr');
    assert.equal(await page.eval('document.getElementById("port").value'), '8443');
    await page.key('Escape', 'Escape', 27);
    // The entries' descriptions (update29).
    await page.click('#add-server');
    assert.deepEqual(await page.eval('[...document.querySelectorAll(".pop [data-kind] .sub")].map((e) => e.textContent)'), [S.thisComputerSub, S.anotherServerSub]);
    assert.equal(S.thisComputerSub, 'A backend in local mode that this app runs on this computer (or in WSL on it)');
    assert.equal(S.anotherServerSub, 'A server in authenticated mode: a VPS, a service on this computer, or a server reached through a tunnel');
    // This computer's form: 127.0.0.1, port 9328 and Run with the app on; never a local root, nor a kind choice.
    await page.click('.pop [data-kind="local"]');
    assert.deepEqual(await page.eval('[document.getElementById("port").value, document.getElementById("port").placeholder, document.getElementById("host").value, document.getElementById("run").checked]'), ['9328', '80', '127.0.0.1', true]);
    await page.waitFor('document.getElementById("url").textContent === "127.0.0.1:9328"');
    assert.equal(await text(page, '#form-kind strong'), S.thisComputer);
    assert.equal(await page.eval('document.querySelectorAll(".kinds, label.kind, input[name=kind]").length'), 0, 'no kind choice');
    assert.equal(await page.eval('!!document.getElementById("local-root")'), false, 'no local root');
    await page.click('#run');
    assert.equal(await page.eval('!!document.getElementById("local-root")'), false, 'not with Run with the app off either');
    await page.click('#run');
    // Check first, then save: the button shows progress while the app starts and checks the backend.
    await page.click('#save');
    await page.waitFor('window.__calls.some((c) => c[0] === "add")');
    assert.equal(await page.eval('document.getElementById("save").disabled'), true);
    assert.equal(await text(page, '#save'), S.startingAndChecking);
    const add = (await calls(page)).find((c) => c[0] === 'add')[1];
    assert.deepEqual([add.kind, add.address.port, add.run, add.localRoot], ['local', '9328', true, null], 'the kind of the entry is sent');
    await page.waitFor('!document.getElementById("port")');
    // Another server's form: HTTPS, an empty address and port (443), the local root, no Run with the app.
    await page.click('#add-server');
    await page.click('.pop [data-kind="remote"]');
    assert.deepEqual(await page.eval('[document.getElementById("port").value, document.getElementById("port").placeholder, document.getElementById("host").value, !!document.getElementById("run"), document.getElementById("protocol").value]'), ['', '443', '', false, 'https']);
    assert.equal(await text(page, '#form-kind strong'), S.anotherServer);
    assert.equal(await page.eval('!!document.getElementById("local-root")'), true);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('the roots: the server root read-only with Change on the Server…; Another server\'s local root is optional, with Not set and Clear', { skip }, async () => {
  const page = await open({ servers: [VPS, HERE] });
  try {
    await page.click('li[data-id="v"] .addr');
    assert.equal(await text(page, '#server-root'), '/srv/papers');
    assert.equal(await text(page, '#local-root'), S.rootNotSetCap);
    assert.equal(await text(page, '#root-help'), S.rootHelpRemote);
    assert.equal(await page.eval('!!document.getElementById("clear-local-root")'), false);
    await page.click('#choose-local-root');
    await page.waitFor('document.getElementById("local-root").textContent === "/Users/mei/Sync"');
    await page.click('#clear-local-root');
    assert.equal(await text(page, '#local-root'), S.rootNotSetCap);
    await page.click('#change-root');
    assert.deepEqual((await calls(page)).at(-1), ['changeRoot', 'v']);
    await page.key('Escape', 'Escape', 27);
    // This computer: no local root and no read-only server root; its own root, here unread.
    await page.click('li[data-id="h"] .addr');
    assert.equal(await page.eval('!!document.getElementById("local-root")'), false);
    assert.equal(await page.eval('!!document.getElementById("server-root") || !!document.getElementById("change-root")'), false);
    assert.equal(await text(page, '#root-path'), S.rootUnknown);
    // Edit shows its kind's form, no kind choice, and how to change the kind; turning Run with the app off is saved.
    assert.equal(await page.eval('document.querySelectorAll("label.kind").length'), 0);
    assert.equal(await text(page, '#form-kind strong'), S.thisComputer);
    assert.ok((await page.eval('document.querySelector(".card").textContent')).includes(S.kindFixed));
    await page.click('#run');
    await page.click('#save');
    await page.waitFor('window.__calls.some((c) => c[0] === "update")');
    const [, id, patch] = (await calls(page)).find((c) => c[0] === 'update');
    assert.deepEqual([id, patch.kind, patch.run, patch.checkout, 'root' in patch], ['h', 'local', false, null, false]);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('This computer\'s root: shown as the server has it, chosen with the system\'s dialog, back to the home folder, and sent only when changed (update46)', { skip }, async () => {
  for (const platform of ['darwin', 'linux']) {
    const page = await open({ servers: [HERE], platform });
    try {
      // The server's own value, read when the form opens: it may have been changed in the web Settings.
      await page.eval('window.__root = { root: "/Users/mei/Papers", home: "/Users/mei" }');
      await page.click('li[data-id="h"] .addr');
      await page.waitFor('document.getElementById("root-path").textContent === "/Users/mei/Papers"');
      // The part about macOS on a Mac only.
      assert.equal(await text(page, '#root-help'), platform === 'darwin' ? 'Choose the folder with your papers and notes. Without a choice it is your whole home folder, and macOS may ask for access a few more times.' : 'Choose the folder with your papers and notes. Without a choice it is your whole home folder.');
      await page.click('#choose-root');
      await page.waitFor('document.getElementById("root-path").textContent === "/Users/mei/Sync"');
      assert.deepEqual((await calls(page)).at(-1), ['chooseFolder', 'root']);
      // Clear: the home folder again.
      await page.click('#clear-root');
      assert.deepEqual(await page.eval('[document.getElementById("root-path").textContent, document.getElementById("clear-root").hidden]'), ['/Users/mei', true]);
      await page.click('#save');
      await page.waitFor('window.__calls.some((c) => c[0] === "update")');
      assert.equal((await calls(page)).find((c) => c[0] === 'update')[2].root, '');
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
  // A new server: the home folder unless one is chosen; a failed save keeps the choice in the form.
  const page = await open({ servers: [] });
  try {
    await page.click('#add-server');
    await page.click('.pop [data-kind="local"]');
    assert.deepEqual(await page.eval('[document.getElementById("root-path").textContent, document.getElementById("clear-root").hidden]'), [S.rootHome, true]);
    await page.click('#choose-root');
    await page.waitFor('document.getElementById("root-path").textContent === "/Users/mei/Sync"');
    await page.eval('window.__saveResult = { ok: false, message: "Directory does not exist" }');
    await page.click('#save');
    await page.waitFor('!!document.getElementById("form-error")');
    assert.equal((await calls(page)).find((c) => c[0] === 'add')[1].root, '/Users/mei/Sync');
    assert.equal(await text(page, '#root-path'), '/Users/mei/Sync');
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('a failed check saves nothing: the form keeps what was entered and shows why; a mismatch on connecting offers Edit… and Remove…', { skip }, async () => {
  let page = await open({ servers: [VPS] });
  try {
    await page.eval(`window.__saveResult = { ok: false, mismatch: true, message: ${JSON.stringify(S.kindIsAuth)} }`);
    await page.click('#add-server');
    await page.click('.pop [data-kind="local"]');
    await page.eval('const h = document.getElementById("host"); h.value = "localhost"; h.dispatchEvent(new Event("input"))');
    await page.click('#save');
    await page.waitFor('!!document.getElementById("form-error")');
    assert.equal(await text(page, '#form-error p'), 'This server runs in authenticated mode. Add it as Another server.');
    assert.deepEqual(await page.eval('[document.getElementById("host").value, document.getElementById("port").value, document.getElementById("run").checked, document.getElementById("save").disabled]'), ['localhost', '9328', true, false]);
    // Another server on a local-mode backend: its message.
    assert.equal(S.kindIsLocal, 'This server runs in local mode and can only be used by this app as This computer.');
  } finally { await page.close(); }
  // A window whose server now reports the other mode: the message, Retry, Edit… and Remove….
  page = await open({ mode: 'window', windowServer: 'v', servers: [VPS], error: { message: S.kindIsLocal, mismatch: true } });
  try {
    assert.equal(await text(page, '.banner.error p'), S.kindIsLocal);
    await page.click('.banner.error [data-action="edit"]');
    await page.waitFor('!!document.getElementById("form-kind")');
    await page.key('Escape', 'Escape', 27);
    await page.click('.banner.error [data-action="remove"]');
    assert.deepEqual((await calls(page)).at(-1), ['remove', 'v']);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('Set Up a Server… opens the guide; × and Esc close it back to the list; no Add Server or Back; the tab is kept', { skip }, async () => {
  for (const servers of [[], [VPS]]) {
    const page = await open({ servers });
    try {
      await page.click('#set-up');
      assert.equal(await page.eval('document.querySelector(".setup h1").textContent'), S.setUpTitle);
      const x = await page.eval('[document.getElementById("close-setup").title, document.getElementById("close-setup").getAttribute("aria-label")]');
      assert.deepEqual(x, ['Close', 'Close the setup guide']);
      assert.equal(await page.eval('[...document.querySelectorAll(".setup button")].some((b) => /Add Server|^Back$/.test(b.textContent))'), false);
      assert.equal(await text(page, '#setup-done'), 'Once it’s installed, close the guide and add it with + Add Server.');
      await page.click('.tabs [data-tab="vps"]');
      assert.equal(await text(page, '#prompt'), PROMPTS.vps);
      await page.click('#close-setup');
      assert.equal(await page.eval('!!document.querySelector(".setup")'), false);
      assert.equal(await page.eval('!!document.querySelector(".list")'), true);
      // Reopened: the VPS tab again.
      await page.click('#set-up');
      assert.equal(await page.eval('document.querySelector(\'.tabs [data-tab="vps"]\').getAttribute("aria-selected")'), 'true');
      await page.key('Escape', 'Escape', 27);
      assert.equal(await page.eval('!!document.querySelector(".setup")'), false);
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
});

test('opened from the version notice: Update the Server, with the update line to copy, on the tab the notice chose', { skip }, async () => {
  const page = await open({ servers: [VPS], guide: 'vps', update: true });
  try {
    await page.waitFor('!!document.querySelector(".setup")');
    assert.equal(await page.eval('document.querySelector(".setup h1").textContent'), 'Update the Server');
    assert.equal(await text(page, '#prompt'), 'Update WebAiTeX following INSTALL_AGENT.md section 9');
    assert.equal(await page.eval('document.querySelector(\'.tabs [data-tab="vps"]\').getAttribute("aria-selected")'), 'true');
    await page.click('#copy-prompt');
    assert.deepEqual((await calls(page)).at(-1), ['copy', AGENT_PROMPT]);
    await page.click('#close-setup');
    // Set Up a Server… afterwards: the setup guide again.
    await page.click('#set-up');
    assert.equal(await page.eval('document.querySelector(".setup h1").textContent'), S.setUpTitle);
    assert.equal(await text(page, '#prompt'), PROMPTS.vps);
  } finally { await page.close(); }
});

test('no server badge anywhere in the desktop app', () => {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p !== __filename && /\.(js|css|html|json)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('webaitex-server-badge')) hits.push(p);
    }
  };
  walk(path.join(__dirname, '..'));
  assert.deepEqual(hits, []);
});

test('the status of each server: probed once when the list opens (version and probe time), run with the app from its phase; Retry and Start and connect', { skip }, async () => {
  const DOWN = server({ id: 'down', kind: 'remote', address: { protocol: 'https', host: 'other.example.com', port: 443 }, display: 'other.example.com' });
  const RUNNING = server({ id: 'r', kind: 'local', mode: 'local', address: { protocol: 'http', host: '127.0.0.1', port: 9400 }, display: '127.0.0.1:9400', run: true, phase: 'running' });
  const page = await open({ servers: [VPS, HERE, DOWN, RUNNING] });
  try {
    await page.waitFor(`document.querySelector('li[data-id="v"] .status').dataset.status === 'green'`);
    await page.waitFor(`document.querySelector('li[data-id="down"] .status').dataset.status === 'red'`);
    const row = (id) => page.eval(`(() => { const li = document.querySelector('li[data-id="${id}"]'); return { dot: li.querySelector('.status').dataset.status, text: li.querySelector('.status').textContent, button: li.querySelector('[data-action="connect"], [data-action="retry"]').textContent }; })()`);
    assert.deepEqual(await row('v'), { dot: 'green', text: `v0.4.4 · ${S.probeTime.replace('{ms}', '86')}`, button: S.connect });
    assert.deepEqual(await row('h'), { dot: 'gray', text: S.statusNotStarted, button: S.startAndConnect }, 'not started: gray, not red; no probe time');
    assert.deepEqual(await row('down'), { dot: 'red', text: S.statusUnreachable, button: S.retry });
    await page.waitFor(`document.querySelector('li[data-id="r"] .status').textContent.startsWith('v0.4.4')`);
    assert.deepEqual(await row('r'), { dot: 'green', text: `v0.4.4 · ${S.statusRunning}`, button: S.connect }, 'a running backend: its version, no probe time');
    // One probe per server not run with the app, and the running one's version; none for the stopped one.
    const probes = (await page.eval('window.__calls.filter((c) => c[0] === "probe").map((c) => c[1])')).sort();
    assert.deepEqual(probes, ['down', 'r', 'v']);
    // Retry probes that server again.
    await page.click('li[data-id="down"] [data-action="retry"]');
    await page.waitFor(`window.__calls.filter((c) => c[0] === 'probe' && c[1] === 'down').length === 2`);
    // Restart backend and Check for updates act on their row.
    await page.click('li[data-id="v"] .more');
    await page.click('li[data-id="v"] [data-action="restart-backend"]');
    assert.deepEqual((await calls(page)).filter((c) => c[0] !== 'probe').at(-1), ['restart', 'v']);
    await page.waitFor(`window.__calls.filter((c) => c[0] === 'probe' && c[1] === 'v').length === 2`); // probed again once back
    await page.click('li[data-id="v"] .more');
    await page.click('li[data-id="v"] [data-action="check-updates"]');
    assert.deepEqual((await calls(page)).at(-1), ['checkUpdates', 'v']);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('Another server over plain HTTP elsewhere (update37): a danger warning once the address is complete, a confirmation with Go back focused, a guide and a prompt to copy', { skip }, async () => {
  const LAN = server({ id: 'l', kind: 'remote', address: { protocol: 'http', host: '192.0.2.5', port: 9328 }, display: '192.0.2.5:9328' });
  const page = await open({ servers: [VPS, LAN] });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await page.eval('window.__insecureHosts = ["192.0.2.5", "192.0.2.6"]');
    await page.click('#add-server');
    await page.click('.pop [data-kind="remote"]');
    await page.eval('{ const p = document.getElementById("protocol"); p.value = "http"; p.dispatchEvent(new Event("change")); }');
    await page.eval('{ const h = document.getElementById("host"); h.focus(); h.value = "192.0.2.6"; h.dispatchEvent(new Event("input")); }');
    await pause(150);
    assert.equal(await page.eval('document.getElementById("http-warning").hidden'), true, 'not while the address is typed');
    await page.eval('document.getElementById("host").dispatchEvent(new Event("blur"))');
    await page.waitFor('!document.getElementById("http-warning").hidden');
    const warning = await text(page, '#http-warning');
    assert.ok(warning.startsWith(S.httpDangerTitle) && warning.includes(S.httpDangerBody) && warning.includes(S.httpDangerUse), warning);
    assert.equal(S.httpDangerTitle, 'Danger! This connection is not encrypted.');
    // Add: a large confirmation, Go back focused; Go back and Esc add nothing and keep the form.
    await page.click('#save');
    await page.waitFor('!!document.getElementById("confirm-insecure")');
    assert.equal(await page.eval('document.getElementById("confirm-insecure").open'), true);
    assert.equal(await page.eval('document.activeElement.id'), 'insecure-back');
    assert.equal(await text(page, '#confirm-insecure-title'), S.httpConfirmTitle);
    assert.match(await text(page, '#confirm-insecure .danger-box'), /^192\.0\.2\.6 isn’t on this computer and uses unencrypted HTTP/);
    assert.deepEqual(await page.eval('[document.getElementById("insecure-back").textContent, document.getElementById("insecure-continue").textContent]'), ['Go back', 'I understand the risks, continue anyway']);
    assert.equal(await page.eval('document.getElementById("secure-guide").open'), false, 'How can I connect securely? starts collapsed');
    await page.click('#insecure-back');
    await page.waitFor('!document.getElementById("confirm-insecure")');
    await page.click('#save');
    await page.waitFor('!!document.getElementById("confirm-insecure")');
    await page.key('Escape', 'Escape', 27);
    await page.waitFor('!document.getElementById("confirm-insecure")');
    assert.equal(await page.eval('document.getElementById("host").value'), '192.0.2.6', 'the form stays');
    assert.equal((await calls(page)).some((c) => c[0] === 'add'), false);
    // The guide, and Copy prompt for AI: only the prompt, Copied, the dialog stays open.
    await page.click('#save');
    await page.waitFor('!!document.getElementById("confirm-insecure")');
    await page.click('#secure-guide summary');
    assert.equal(await page.eval('document.getElementById("secure-guide").open'), true);
    const guide = await text(page, '#secure-guide');
    for (const part of ['ssh -N -L 127.0.0.1:19328:127.0.0.1:9328 user@server', 'http://127.0.0.1:19328', 'tex.example.com', '127.0.0.1:9328', 'Let’s Encrypt', S.copyAiPrompt, S.aiPromptNote]) assert.ok(guide.includes(part), part);
    await page.click('#copy-secure-prompt');
    const copied = (await calls(page)).filter((c) => c[0] === 'copy').at(-1)[1];
    assert.match(copied, /^I want to access WebAiTeX remotely and securely\. First ask which operating systems/);
    assert.match(copied, /how to undo the changes\.$/);
    assert.equal(copied.includes('192.0.2'), false, 'no real address filled in');
    assert.equal(await text(page, '#copy-secure-prompt'), S.copied);
    assert.equal(await page.eval('!!document.getElementById("confirm-insecure")'), true);
    // Continue: the usual check runs, then the server is added.
    await page.click('#insecure-continue');
    await page.waitFor('window.__calls.some((c) => c[0] === "add")');
    await page.waitFor('!document.getElementById("port")');
    // HTTP on this computer: no warning, no dialog.
    await page.click('#add-server');
    await page.click('.pop [data-kind="remote"]');
    await page.eval('{ const p = document.getElementById("protocol"); p.value = "http"; p.dispatchEvent(new Event("change")); }');
    await page.eval('{ const h = document.getElementById("host"); h.value = "oracle.local"; h.dispatchEvent(new Event("input")); h.dispatchEvent(new Event("blur")); }');
    await pause(150);
    assert.equal(await page.eval('document.getElementById("http-warning").hidden'), true);
    await page.click('#save');
    await page.waitFor('window.__calls.filter((c) => c[0] === "add").length === 2');
    assert.equal(await page.eval('!!document.getElementById("confirm-insecure")'), false);
    await page.waitFor('!document.getElementById("port")');
    // An existing HTTP server: the warning shows; saving it unchanged asks nothing, changing its address asks.
    await page.click('li[data-id="l"] .addr');
    await page.waitFor('!document.getElementById("http-warning").hidden');
    await page.click('#save');
    await page.waitFor('window.__calls.some((c) => c[0] === "update")');
    assert.equal(await page.eval('!!document.getElementById("confirm-insecure")'), false);
    await page.waitFor('!document.getElementById("port")');
    await page.click('li[data-id="l"] .addr');
    await page.eval('{ const p = document.getElementById("port"); p.value = "9329"; p.dispatchEvent(new Event("input")); }');
    await page.click('#save');
    await page.waitFor('!!document.getElementById("confirm-insecure")');
    await page.click('#insecure-back');
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('a local-mode backend that refuses the address (update37): its reason in the form and the danger notice; nothing is saved', { skip }, async () => {
  const page = await open({ servers: [VPS] });
  try {
    const reason = S.refusedAddress.replace('{address}', 'http://192.0.2.5:9328');
    await page.eval(`window.__saveResult = { ok: false, refusal: true, message: ${JSON.stringify(reason)} }`);
    await page.click('#add-server');
    await page.click('.pop [data-kind="local"]');
    await page.click('#save');
    await page.waitFor('!!document.getElementById("refusal-danger")');
    assert.equal(await text(page, '#form-error p'), reason);
    const danger = await text(page, '#refusal-danger');
    assert.ok(danger.startsWith('Danger! Local mode has no sign-in protection.'), danger);
    assert.ok(danger.includes('Enter 127.0.0.1 or localhost.'));
    assert.ok(danger.includes('+ Add Server → Another server'));
    assert.equal(await page.eval('!!document.getElementById("port")'), true, 'the form stays: nothing saved');
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});
