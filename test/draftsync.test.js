// Drafts on several devices (update44 §14): what one device writes is never
// lost to another, and what was sent is never sent again (shared/draftsync.js
// and server/draftstore.js mergeDrafts). First each rule by itself, then
// devices that write, send, close and lose their connection at random.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyChanges, draftChanges, moveBase, moveDraft, rebase, snapOf } from '../shared/draftsync.js';
import { emptyStore, normalizeStore, pruneElements, uuid, draftIsEmpty } from '../shared/draftmodel.js';

let local = null;
let store = null;
before(async () => { local = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-drafts-')); process.env.WEBAITEX_CONFIG_DIR = path.join(local, 'config'); store = await import('../server/draftstore.js'); });
after(() => fs.rmSync(local, { recursive: true, force: true }));

const texts = (st) => Object.values(st.drafts).flatMap((d) => d.members.map((m) => st.elements[m.uuid]).filter((e) => e.type === 'prompt').map((e) => e.text)).filter(Boolean).sort();
const textOf = (st, id) => st.drafts[id].members.map((m) => st.elements[m.uuid].text).filter(Boolean).join();
const write = (st, id, text) => {
  const m = st.drafts[id].members.find((x) => x.type === 'prompt');
  if (m) return { ...st, elements: { ...st.elements, [m.uuid]: { ...st.elements[m.uuid], text } } };
  const p = uuid();
  return { ...st, drafts: { ...st.drafts, [id]: { ...st.drafts[id], members: [...st.drafts[id].members, { uuid: p, type: 'prompt' }] } }, elements: { ...st.elements, [p]: { type: 'prompt', text } } };
};
const add = (st, id, el, u = uuid()) => ({ ...st, drafts: { ...st.drafts, [id]: { ...st.drafts[id], members: [...st.drafts[id].members, { uuid: u, type: el.type }] } }, elements: { ...st.elements, [u]: el } });
const remove = (st, id) => { const { [id]: _gone, ...drafts } = st.drafts; return pruneElements(normalizeStore({ ...st, drafts, order: st.order.filter((x) => x !== id), active: st.active === id ? null : st.active })); };
/** Out of the strip, as it is sent; a new empty draft is selected. */
const out = (st, id) => { const e = uuid(); return { ...st, drafts: { ...st.drafts, [id]: { ...st.drafts[id], sending: { order: st.order } }, [e]: { members: [] } }, order: [...st.order.filter((x) => x !== id), e], active: e }; };
const changesOf = (base, mine) => draftChanges({ store: base, over: {} }, mine);
const start = (text = '') => { const st = emptyStore(); return text ? write(st, st.active, text) : st; };

test('a draft sent elsewhere goes; what was written into it here becomes a draft of its own at its place', () => {
  const base = start();
  const D = base.active;
  const now = remove(base, D); // sent on the computer, which has a new empty one
  // Nothing written: nothing to change, and it goes with the others.
  assert.equal(changesOf(base, base), null);
  assert.equal(rebase({ store: base, over: {} }, base, now).store.drafts[D], undefined);
  // Written.
  const mine = write(base, D, 'from the phone');
  const r = applyChanges(now, changesOf(base, mine), { sent: new Set([D]) });
  assert.deepEqual(r.moved.map((m) => [m.from, m.mine]), [[D, true]]);
  const [{ to }] = r.moved;
  assert.notEqual(to, D);
  assert.deepEqual([textOf(r.store, to), r.store.order.length, r.store.drafts[D]], ['from the phone', 2, undefined]);
  // The page keeps it under the old id until it hears that.
  const here = rebase({ store: base, over: {} }, mine, now);
  assert.deepEqual([here.kept, textOf(here.store, D), here.store.active], [[D], 'from the phone', D]);
  // Emptied again: nothing is kept.
  assert.deepEqual(texts(applyChanges(now, changesOf(base, write(base, D, '  ')), { sent: new Set([D]) }).store), []);
});

test('a draft that waits in the queue elsewhere stays as it was sent; the text written here gets its own draft, with its own Notes and image files', () => {
  let base = start('the question');
  const D = base.active;
  const img = uuid();
  const shot = uuid();
  base = add(add(base, D, { type: 'image', name: 'a.png', ext: 'png' }, img), D, { type: 'note', comment: 'here', attachments: [], capture: { uuid: shot, ext: 'png' } });
  const now = out(base, D);
  const mine = write(base, D, 'the question, and more');
  const r = applyChanges(now, changesOf(base, mine), {});
  const [{ to, ids }] = r.moved;
  assert.equal(textOf(r.store, D), 'the question');
  assert.equal(r.store.order.includes(D), false, 'still on its way');
  assert.equal(textOf(r.store, to), 'the question, and more');
  assert.deepEqual(r.files.map(([a, b]) => [a, b === ids[a]]).sort(), [[img, true], [shot, true]].sort());
  const uuids = Object.values(r.store.drafts).flatMap((d) => d.members.map((m) => m.uuid));
  assert.equal(new Set(uuids).size, uuids.length, 'no element is in two drafts');
  // About to be sent here too, unchanged: the other device has it.
  assert.deepEqual(applyChanges(now, changesOf(base, out(base, D)), {}).taken, [D]);
  // A label or a place the page set by itself is nothing written.
  const n = base.drafts[D].members.find((m) => m.type === 'note').uuid;
  const auto = { ...base, elements: { ...base.elements, [n]: { ...base.elements[n], texSource: 'x', reply: { label: 'Reply 2' } } } };
  assert.deepEqual(applyChanges(now, changesOf(base, auto), {}).moved, []);
});

test('two devices in one draft: a Note here and the text there are put together, two texts become two drafts', () => {
  const base = start('begun');
  const D = base.active;
  const noted = add(base, D, { type: 'note', comment: 'a Note', attachments: [] });
  const both = applyChanges(noted, changesOf(base, write(base, D, 'begun and done')), {});
  assert.deepEqual([both.moved, both.store.order, textOf(both.store, D)], [[], [D], 'begun and done']);
  assert.equal(both.store.drafts[D].members.length, 2);
  const two = applyChanges(write(base, D, 'theirs'), changesOf(base, write(base, D, 'mine')), {});
  assert.deepEqual([texts(two.store), textOf(two.store, D), two.store.order.length], [['mine', 'theirs'], 'theirs', 2]);
  // Two empty drafts written in at once, too.
  const e = start();
  assert.deepEqual(texts(applyChanges(write(e, e.active, 'a'), changesOf(e, write(e, e.active, 'b')), {}).store), ['a', 'b']);
  // One was emptied: the other's text.
  assert.deepEqual(texts(applyChanges(write(base, D, ''), changesOf(base, write(base, D, 'kept')), {}).store), ['kept']);
  // The comments of one Note.
  const n = noted.drafts[D].members.find((m) => m.type === 'note').uuid;
  const say = (c) => ({ ...noted, elements: { ...noted.elements, [n]: { ...noted.elements[n], comment: c } } });
  const c = applyChanges(say('one'), changesOf(noted, say('two')), {}).store;
  assert.deepEqual(Object.values(c.elements).filter((x) => x.type === 'note').map((x) => x.comment).sort(), ['one', 'two']);
});

test('closed elsewhere it goes here too, unless it was written in; sent here while it was written in there, what was written there stays', () => {
  const base = { ...start('text'), closed: [] };
  const D = base.active;
  const E = uuid();
  const closed = { ...base, drafts: { ...base.drafts, [E]: { members: [] } }, order: [E], active: E, closed: [{ id: D, pos: 0 }] };
  assert.equal(rebase({ store: base, over: {} }, base, closed).store.order.includes(D), false);
  const r = applyChanges(closed, changesOf(base, write(base, D, 'text and more')), {}).store;
  assert.deepEqual([textOf(r, D), r.order.includes(D), (r.closed || []).length], ['text and more', true, 0]);
  const sending = applyChanges(write(base, D, 'text, theirs'), changesOf(base, out(base, D)), {});
  assert.deepEqual(sending.moved.map((m) => m.mine), [false]);
  assert.deepEqual([textOf(sending.store, D), sending.store.order.includes(D), textOf(sending.store, sending.moved[0].to), sending.store.order.includes(sending.moved[0].to)], ['text', false, 'text, theirs', true]);
});

test('new tabs, their order and the selected one: each device keeps its own', () => {
  const base = start('a');
  const A = base.active;
  const tab = (st, text, at = null) => { const id = uuid(); const s = write({ ...st, drafts: { ...st.drafts, [id]: { members: [] } }, order: at === 0 ? [id, ...st.order] : [...st.order, id], active: id }, id, text); return [s, id]; };
  const [theirs, B] = tab(base, 'b');
  const [mine, C] = tab(base, 'c');
  const r = applyChanges(theirs, changesOf(base, mine), {}).store;
  assert.deepEqual([r.order, r.active], [[A, B, C], C]);
  const here = rebase({ store: base, over: {} }, mine, theirs);
  assert.deepEqual([here.store.order, here.store.active], [[A, B, C], C]);
  // Nothing chosen here: the other's choice, unless the user is writing.
  assert.equal(rebase({ store: base, over: {} }, base, theirs).store.active, B);
  const stays = rebase({ store: base, over: {} }, base, theirs, { stay: true });
  assert.equal(stays.store.active, A);
  assert.equal(draftChanges(stays.base, stays.store), null, 'and that is no change to save');
  // Moved here, added there.
  const [three, T] = tab(theirs, 't');
  const moved = { ...theirs, order: [B, A] };
  assert.deepEqual(applyChanges(three, changesOf(theirs, moved), {}).store.order, [B, A, T]);
});

test('an answer that never came, a save that arrives late, and a file for each of two drafts', () => {
  const dir = path.join(local, 'repo');
  fs.mkdirSync(path.join(dir, 'attachments'), { recursive: true });
  const base = start();
  const D = base.active;
  const save = (saved, page, seq, seen, mine, from = base, sent = []) => store.mergeDrafts(dir, saved, { page, seq, seen, changes: changesOf(from, mine) }, { sent });
  const one = save(base, 'phone', 1, store.draftsRev(dir), write(base, D, 'ab'));
  // The phone didn't hear of it and goes on from what it knew.
  const two = save(one.store, 'phone', 2, 0, write(base, D, 'abcd'));
  assert.deepEqual([texts(two.store), two.moved], [['abcd'], []]);
  const late = save(two.store, 'phone', 1, 0, write(base, D, 'ab'));
  assert.equal(late.stale, true);
  // Another device with the same old state has written its own.
  const other = save(two.store, 'mac', 1, 0, write(base, D, 'xy'));
  assert.deepEqual(texts(other.store), ['abcd', 'xy']);
  // Sent elsewhere; the phone's first save made a draft of its own of it, and that answer was lost.
  const sent = [D];
  const gone = remove(base, D);
  const f1 = save(gone, 'p2', 1, store.draftsRev(dir), write(base, D, 'own'), base, sent);
  const f2 = save(f1.store, 'p2', 2, f1.rev - 1, write(base, D, 'own text'), base, sent);
  assert.deepEqual([texts(f2.store), f2.moved.length, f2.moved[0].to === f1.moved[0].to], [['own text'], 1, true]);
  // Images.
  const img = uuid();
  fs.writeFileSync(path.join(dir, 'attachments', `${img}.png`), 'bytes');
  const pic = add(base, D, { type: 'image', name: 'a.png', ext: 'png' }, img);
  const r = save(out(pic, D), 'p3', 1, store.draftsRev(dir), write(pic, D, 'and this'), pic);
  const copy = Object.keys(r.store.elements).find((u) => r.store.elements[u].type === 'image' && u !== img);
  assert.equal(fs.readFileSync(path.join(dir, 'attachments', `${copy}.png`), 'utf8'), 'bytes');
});

// ---------------------------------------------------------------------------

/** A device as web/draftsync.js is: its drafts, the base, one save at a time. */
function device(name, server) {
  const w = { name, seq: 0, online: true, base: null, seen: 0, mine: null, sending: null, held: [] };
  const take = (msg, base, { stay = false } = {}) => {
    if (!(msg.rev > w.seen)) return;
    let { mine } = w;
    let from = base;
    for (const m of msg.moved || []) { mine = moveDraft(mine, m); from = moveBase(from, m); w.names = w.names.map((id) => (id === m.from ? m.to : id)); }
    const r = rebase(from, mine, normalizeStore(msg.store), { stay });
    if (!r) return;
    w.base = r.base; w.seen = msg.rev; w.mine = r.store;
  };
  w.names = [];
  w.open = () => { const r = server.current(name, 0); w.base = { store: r.store, over: {} }; w.mine = r.store; w.seen = r.rev; };
  w.remote = (msg) => { if (!w.online) return; if (w.sending) w.held.push(msg); else take(msg, w.base); };
  w.begin = () => { const changes = draftChanges(w.base, w.mine); if (!changes) return null; w.sending = w.mine; w.seq += 1; return { page: name, seq: w.seq, seen: w.seen, changes }; };
  w.end = (r) => {
    const sent = w.sending; w.sending = null;
    if (r) { for (const id of r.taken) if (w.names[0] === id) w.gone = true; take(r, r.stale ? w.base : { store: sent, over: {} }, { stay: true }); }
    for (const m of w.held.splice(0)) take(m, w.base);
  };
  w.sync = () => { if (w.online && !w.sending) take(server.current(name, w.seen), w.base); };
  return w;
}
test('three devices at random, with lost requests and lost answers: every text is in a draft or was sent once, and in the end all have the same', () => {
  let seed = Number(process.env.SEED) || 44;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 150; round += 1) {
    const first = seed;
    const dir = path.join(local, `r${round}`);
    fs.mkdirSync(path.join(dir, 'attachments'), { recursive: true });
    const sent = [];
    const got = []; // what the agent received
    const server = {
      store: emptyStore(),
      current: (page, seen) => { store.writeWorkspace(dir, { draftStore: server.store }); const r = store.currentDrafts(dir, { page, seen, sent }); server.store = r.store; return r; },
      save(body, from) {
        const r = store.mergeDrafts(dir, server.store, JSON.parse(JSON.stringify(body)), { sent });
        if (!r.stale) { server.store = r.store; for (const d of devices) if (d.name !== from) d.remote({ store: r.store, rev: r.rev, moved: r.others }); }
        return r;
      },
      send(id) {
        assert.ok(!sent.includes(id), 'a draft is sent once');
        if (!server.store.drafts[id]) return false;
        got.push(textOf(server.store, id));
        sent.push(id);
        store.writeWorkspace(dir, { draftStore: server.store });
        server.store = store.releaseSavedDraft(dir, id);
        for (const d of devices) d.remote({ store: server.store, rev: store.draftsRev(dir), moved: [] });
        return true;
      },
    };
    const devices = [];
    for (const n of ['mac', 'phone', 'ipad']) { const d = device(`${n}${round}`, server); devices.push(d); d.open(); }
    const alive = new Set(); // every text the user has written and not replaced, closed or sent
    let k = 0;
    let quiet = false;
    const save = (d, how) => {
      const body = d.begin();
      if (!body) return;
      if (how === 'lost' || !d.online) { d.end(null); return; }
      const r = JSON.parse(JSON.stringify(server.save(body, d.name)));
      if (!quiet && rnd(3) === 0) type(d); // (written while the answer is on its way)
      d.end(how === 'no answer' ? null : r);
    };
    const type = (d) => {
      const id = d.mine.active;
      const was = textOf(d.mine, id);
      const text = `${was}${was ? ' ' : ''}${d.name[0]}${k += 1}`;
      d.mine = write(d.mine, id, text);
      alive.add(text.split(' ').at(-1));
    };
    for (let i = 0; i < 60; i += 1) {
      const d = devices[rnd(3)];
      switch (rnd(9)) {
        case 0: case 1: case 2: type(d); break;
        case 3: save(d, ['ok', 'ok', 'lost', 'no answer'][rnd(4)]); break;
        case 4: { const id = uuid(); d.mine = { ...d.mine, drafts: { ...d.mine.drafts, [id]: { members: [] } }, order: [...d.mine.order, id], active: id }; break; }
        case 5: d.mine = { ...d.mine, active: d.mine.order[rnd(d.mine.order.length)] }; break;
        case 6: d.online = !d.online; if (d.online && rnd(2)) d.sync(); break;
        default: { // send: out of the strip, saved, sent
          const id = d.mine.active;
          if (draftIsEmpty(d.mine, id) || !d.online) break;
          const before = d.mine;
          d.mine = out(d.mine, id);
          d.names = [id]; d.gone = false;
          const body = d.begin();
          d.end(JSON.parse(JSON.stringify(server.save(body, d.name))));
          if (!d.gone) { assert.ok(before && server.send(d.names[0]), `sent (seed ${first})`); }
        }
      }
    }
    quiet = true;
    for (const d of devices) { d.online = true; d.sync(); }
    for (let i = 0; i < 4; i += 1) for (const d of devices) { save(d, 'ok'); d.sync(); }
    for (const d of devices) assert.deepEqual([texts(d.mine), draftChanges(d.base, d.mine)?.drafts || {}], [texts(server.store), {}], `the same everywhere (seed ${first})`);
    const words = new Set([...texts(server.store), ...got].flatMap((x) => x.split(' ')));
    for (const x of alive) assert.ok(words.has(x), `${x} was lost (seed ${first})`);
    assert.equal(new Set(got).size, got.length, `nothing is sent twice (seed ${first}): ${got}`);
    const uuids = Object.values(server.store.drafts).flatMap((d) => d.members.map((m) => m.uuid));
    assert.equal(new Set(uuids).size, uuids.length);
    assert.ok(snapOf(server.store, server.store.active));
  }
});
