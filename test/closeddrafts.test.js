// Recently closed drafts (update30): kept with the store, reopened newest first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uuid, emptyStore, normalizeStore, recoverPending, closeDraftIn, reopenClosedIn, referencedFiles, pruneElements, MAX_CLOSED } from '../shared/draftmodel.js';

/** A store with n drafts, each with text (and the first with an image). */
function storeWith(n) {
  const st = emptyStore();
  st.order = []; st.drafts = {}; st.elements = {};
  for (let i = 0; i < n; i++) {
    const id = uuid(); const p = uuid();
    st.order.push(id);
    st.drafts[id] = { members: [{ uuid: p, type: 'prompt' }] };
    st.elements[p] = { type: 'prompt', text: `draft ${i}` };
    if (i === 0) { const img = uuid(); st.drafts[id].members.push({ uuid: img, type: 'image' }); st.elements[img] = { type: 'image', mime: 'image/png', ext: 'png' }; }
  }
  st.active = st.order[0];
  return st;
}

test('closing keeps a draft with content, newest first, at most 10; reopening restores it at its place', () => {
  let st = storeWith(4);
  const [a, b, c] = st.order;
  st = closeDraftIn(st, b);
  st = closeDraftIn(st, a);
  assert.deepEqual(st.closed.map((x) => x.id), [a, b]);
  assert.ok(!st.order.includes(a) && st.drafts[a], 'kept off the strip');
  assert.ok(referencedFiles(st).size === 1, 'its image stays referenced');
  st = normalizeStore(JSON.parse(JSON.stringify(st)));
  st = recoverPending(st, []);
  assert.ok(!st.order.includes(a), 'not put back as an in-flight draft');
  let r = reopenClosedIn(st);
  assert.equal(r.id, a);
  assert.equal(r.store.order.indexOf(a), 0, 'its old place');
  assert.equal(r.store.active, a);
  r = reopenClosedIn(r.store);
  assert.equal(r.id, b);
  assert.equal(r.store.order.indexOf(b), 1);
  assert.equal(reopenClosedIn(r.store).id, null, 'nothing more');
  void c;
});

test('an empty draft is not kept; past 10 the oldest goes with its attachments', () => {
  let st = emptyStore();
  const blank = st.order[0];
  st = { ...storeWith(1), order: [...storeWith(1).order] };
  st = closeDraftIn(emptyStore(), blank);
  assert.equal(st.closed, undefined);
  st = storeWith(12);
  const first = st.order[0];
  for (const id of [...st.order]) st = closeDraftIn(st, id);
  assert.equal(st.closed.length, MAX_CLOSED);
  assert.ok(!st.drafts[first], 'the oldest dropped off');
  st = pruneElements(st);
  assert.equal(referencedFiles(st).size, 0, 'its image is no longer referenced');
});

test('reopening at the tab limit: the selected empty draft gives way, else nothing', () => {
  let st = storeWith(3);
  st = closeDraftIn(st, st.order[0]);
  const full = reopenClosedIn(st, { max: 2 });
  assert.equal(full.id, null);
  assert.ok(full.full);
});
