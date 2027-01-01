// Drafts on several devices (update44 §14): what a page changed is merged with
// what the others changed meanwhile, draft by draft, so saving on one never
// removes or replaces what was written on another.
//
// A page knows the drafts as the server last had them (the base) and sends
// only what it changed since: for each changed draft how it was and how it is,
// and the tab order, the selected tab and the closed drafts likewise. The
// server merges that into the drafts it has now (applyChanges) and answers
// with the result; the page merges the result, and what other pages saved,
// with what was written on it meanwhile (rebase).
//
// The rules: a draft nothing was written into follows the other device (it is
// closed or sent there, it goes here too). Text written into a draft that was
// sent elsewhere, or that another device wrote into as well, becomes a draft
// of its own with a new id ("moved": the page that had it goes on in it).
// Different parts of one draft (a Note here, the text there) are put together.
import { uuid, isUuid, normalizeStore, pruneElements, MAX_CLOSED } from './draftmodel.js';
import { isAttachment } from './recording.js';

/** v with its keys in one order, as text: equal exactly when the values are. */
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
const same = (a, b) => a === b || canon(a) === canon(b);

/** The uuids a draft's record and elements hold: its members, its Notes' images and captures. */
function* idsOf({ d, elements }) {
  for (const m of d.members) {
    yield m.uuid;
    const el = elements[m.uuid];
    if (!el || el.type !== 'note') continue;
    for (const a of el.attachments || []) yield a.uuid;
    if (el.capture && el.capture.uuid) yield el.capture.uuid;
  }
}

/** One draft of a store by itself: { d: its record, elements, at: 'tab' | 'closed' | 'out' (being sent, or in the queue) }, or null. */
export function snapOf(store, id) {
  const d = store && store.drafts && store.drafts[id];
  if (!d) return null;
  const elements = {};
  for (const u of idsOf({ d, elements: store.elements })) if (store.elements[u]) elements[u] = store.elements[u];
  return { d, elements, at: store.order.includes(id) ? 'tab' : (store.closed || []).some((c) => c.id === id) ? 'closed' : 'out' };
}
const contentOf = (s) => [s.d.members, s.elements];
const sameContent = (a, b) => same(contentOf(a), contentOf(b));
/**
 * What the user wrote or added in a draft: its text, its Notes with their
 * comments and edited quotations, its images. The rest a page also changes by
 * itself (a Note's place in a rebuilt PDF, an image that arrived).
 */
const writtenOf = (s) => s.d.members.map((m) => {
  const el = s.elements[m.uuid] || {};
  return [m.uuid, el.text, el.comment, (el.attachments || []).map((a) => a.uuid), el.codeEdited ? [el.texSource, el.texPoint] : null];
});
const wroteIn = (a, b) => !same(writtenOf(a), writtenOf(b));
/** Nothing in it: no Note or image, and only blanks as text. */
const blank = (s) => !s.d.members.some((m) => m.type !== 'prompt' || ((s.elements[m.uuid] || {}).text || '').trim());

/**
 * What changed from base to mine, or null: { order, active, closed: [base,
 * mine], drafts: { id: [how it was, how it is] } } (snapOf, null: not there).
 * base: { store, over }: over holds drafts the page knows in another state than
 * the store's (rebase).
 */
export function draftChanges(base, mine) {
  const { store, over = {} } = base;
  const drafts = {};
  for (const id of new Set([...Object.keys(store.drafts), ...Object.keys(mine.drafts), ...Object.keys(over)])) {
    const b = id in over ? over[id] : snapOf(store, id);
    const m = snapOf(mine, id);
    if (!same(b, m)) drafts[id] = [b, m];
  }
  const closed = [store.closed || [], mine.closed || []];
  if (!Object.keys(drafts).length && same(store.order, mine.order) && store.active === mine.active && same(...closed)) return null;
  return { order: [store.order, mine.order], active: [store.active, mine.active], closed, drafts };
}

/** Two orders of one list as one: mine where it was changed here, else theirs, and what only the other has at its place in it. */
function mergeOrder(base, mine, theirs, keep) {
  const common = (a, b) => a.filter((x) => b.includes(x));
  const reordered = common(mine, base).join() !== common(base, mine).join();
  const [first, second] = reordered ? [mine, theirs] : [theirs, mine];
  const out = first.filter((x, i) => keep(x) && first.indexOf(x) === i);
  for (let i = second.length - 1; i >= 0; i -= 1) {
    if (!keep(second[i]) || out.includes(second[i])) continue;
    const next = second.slice(i + 1).find((x) => out.includes(x));
    out.splice(next === undefined ? out.length : out.indexOf(next), 0, second[i]);
  }
  return out;
}

// What the user writes: two versions of it are never put into one.
const WRITTEN = ['text', 'comment'];
const conflict = Symbol('conflict');
/** An object of which two sides changed different fields; conflict: both wrote in it. The later save wins in what isn't written (a mark, a choice). */
function mergeFields(b, m, t, skip = []) {
  const out = {};
  for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
    if (skip.includes(k)) continue;
    const ours = !same(b && b[k], m[k]);
    if (ours && !same(b && b[k], t[k]) && !same(m[k], t[k]) && (WRITTEN.includes(k) || (m.codeEdited && t.codeEdited && ['texSource', 'texPoint'].includes(k)))) return conflict;
    const v = ours ? m[k] : t[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}
/** A list of { uuid } two sides changed; changed(uuid, side): whether what it names was changed there ('mine', 'theirs'). */
function mergeList(b, m, t, changed) {
  const has = (l, id) => l.some((x) => x.uuid === id);
  const all = new Map([...t, ...m].map((x) => [x.uuid, x]));
  // Removed on one side: gone, unless the other wrote in it since.
  const keep = (id) => (has(m, id) && has(t, id)) || !has(b, id) || (has(m, id) ? changed(id, 'mine') : changed(id, 'theirs'));
  const ids = (l) => l.map((x) => x.uuid);
  return mergeOrder(ids(b), ids(m), ids(t), keep).map((id) => all.get(id));
}
/** One draft written into on two devices, put together, or null when both wrote in the same place. */
function mergeContent(b, m, t) {
  const el = (s, id) => (s && s.elements[id]) || null;
  const changed = (id, side) => !same(el(b, id), el(side === 'mine' ? m : t, id));
  const elements = {};
  for (const id of new Set([...Object.keys(t.elements), ...Object.keys(m.elements)])) {
    const [be, me, te] = [el(b, id), el(m, id), el(t, id)];
    if (!me || !te) { elements[id] = me || te; continue; }
    const out = mergeFields(be, me, te, ['attachments']);
    if (out === conflict) return null;
    if (me.attachments || te.attachments) out.attachments = mergeList((be && be.attachments) || [], me.attachments || [], te.attachments || [], changed);
    elements[id] = out;
  }
  let members = mergeList(b.d.members, m.d.members, t.d.members, changed);
  // A draft has one text: a blank one gives way, two are two drafts.
  let texts = members.filter((x) => x.type === 'prompt');
  if (texts.length > 1) {
    const written = texts.filter((x) => (elements[x.uuid].text || '').trim());
    if (written.length > 1) return null;
    texts = texts.filter((x) => x !== (written[0] || texts[0]));
    members = members.filter((x) => !texts.includes(x));
  }
  return { d: { ...mergeFields(b.d, m.d, t.d, ['members']), members }, elements };
}

/** A draft with new uuids for those `taken` says are another draft's: { snap, ids: { old: new } }. */
function renew(s, taken) {
  const ids = {};
  for (const u of idsOf(s)) if (taken(u) && !ids[u]) ids[u] = uuid();
  return { snap: Object.keys(ids).length ? renamed(s, ids) : s, ids };
}
/** A draft whose uuids are called otherwise (ids: { old: new }). */
function renamed(s, ids) {
  const x = (u) => ids[u] || u;
  const elements = {};
  for (const [u, el] of Object.entries(s.elements)) {
    elements[x(u)] = el.type !== 'note' ? el : {
      ...el, ...(el.attachments ? { attachments: el.attachments.map((a) => ({ ...a, uuid: x(a.uuid) })) } : {}), ...(el.capture && el.capture.uuid ? { capture: { ...el.capture, uuid: x(el.capture.uuid) } } : {}),
    };
  }
  return { ...s, d: { ...s.d, members: s.d.members.map((m) => ({ ...m, uuid: x(m.uuid) })) }, elements };
}
/** The attachment files a draft's uuids name (old names in ids). */
const filesIn = (s, ids) => Object.keys(ids).filter((u) => isAttachment((s.elements[u] || { type: 'image' }).type));

const NOTHING = { v: 2, order: [], active: null, drafts: {}, elements: {} };

/**
 * A page's changes (draftChanges) in the drafts as they are now (theirs, null:
 * none). sent: ids of drafts that were sent (they never come back under that
 * id). With fork (the server), two versions of a draft become two drafts; else
 * (the page, which leaves that to the server) the page's own stays under its
 * id and is named in `kept`.
 * Returns {
 *   store,
 *   moved: [{ from, to, mine, ids }]: what was the draft `from` (on the page
 *     that saves: mine; on the others: not) goes on as `to`, its elements
 *     called otherwise (ids: { old: new }),
 *   files: [[from, to]]: attachments that are now in two drafts,
 *   taken: drafts the page is about to send that another device is sending already,
 *   kept },
 * or null without fork when only the server can tell the two versions' elements apart.
 */
export function applyChanges(theirs, changes, { fork = true, sent = new Set() } = {}) {
  const now = theirs || NOTHING;
  const out = new Map(Object.keys(now.drafts).map((id) => [id, snapOf(now, id)]));
  const moved = [];
  const files = [];
  const taken = [];
  const kept = [];
  const own = []; // the drafts that are not theirs as they were: their uuids give way
  const put = (id, s) => { out.set(id, s); own.push(id); };
  const second = (id, s, mine) => { const to = uuid(); moved.push({ from: id, to, mine, ids: {} }); put(to, s); };
  for (const [id, [b, m]] of Object.entries(changes.drafts)) {
    const t = out.get(id) || null;
    /** The page's version goes on by itself, theirs stays. */
    const mineApart = () => { if (fork) second(id, m, true); else { kept.push(id); put(id, m); } };
    if (!m) {
      // Removed (or sent) here: gone, unless it was written into, or is being sent, elsewhere.
      if (t && b && !wroteIn(b, t) && !(t.at === 'out' && b.at !== 'out')) out.delete(id);
      continue;
    }
    if (!t) {
      if (!b) { if (!sent.has(id)) put(id, m); else if (!blank(m)) mineApart(); continue; }
      // Closed or sent elsewhere: it goes here too, if nothing was written here.
      if (blank(m) || !wroteIn(b, m) || (b.at === 'out' && m.at === 'out')) { if (m.at === 'out' && b.at !== 'out') taken.push(id); continue; }
      if (sent.has(id) || !fork) mineApart(); else put(id, m);
      continue;
    }
    if (!b) {
      if ((t.at === 'out' && m.at !== 'out') || wroteIn(m, t)) { if (!blank(m)) mineApart(); }
      continue;
    }
    const [wrote, theyWrote] = [wroteIn(b, m), wroteIn(b, t)];
    if (t.at === 'out' && b.at !== 'out') {
      // It is being sent elsewhere, as it was there.
      if (wrote && !blank(m)) mineApart(); else if (m.at === 'out') taken.push(id);
      continue;
    }
    // Closed on one side and written into on the other: it stays open.
    let at = m.at !== b.at ? m.at : t.at;
    if (at === 'closed' && ((wrote && m.at === 'tab') || (theyWrote && t.at === 'tab'))) at = 'tab';
    const rest = () => mergeFields(b.d, m.d, t.d, ['members']);
    if (m.at === 'out' && b.at !== 'out') {
      // Sent here as it is here; what was written there meanwhile stays as a draft.
      if (theyWrote && wroteIn(m, t) && !blank(t)) { if (fork) second(id, { ...t, at: 'tab' }, false); else kept.push(id); }
      put(id, m);
    } else if (sameContent(b, t)) put(id, { ...m, d: { ...rest(), members: m.d.members }, at });
    else if (sameContent(b, m)) put(id, { ...t, d: { ...rest(), members: t.d.members }, at });
    else if (sameContent(m, t)) put(id, { ...t, d: { ...rest(), members: t.d.members }, at });
    else {
      const both = mergeContent(b, m, t);
      if (both) put(id, { ...both, at });
      else if (blank(m)) { /* theirs */ } else if (blank(t)) put(id, { ...m, at }); else mineApart();
    }
  }

  // Every element belongs to one draft: one that would be in two gets a second uuid there.
  const claimed = new Set();
  const claim = (s) => { for (const u of idsOf(s)) claimed.add(u); };
  for (const [id, s] of out) if (!own.includes(id)) claim(s);
  const theirSecond = new Set(moved.filter((x) => !x.mine).map((x) => x.to));
  for (const id of [...own.filter((x) => !theirSecond.has(x)), ...theirSecond]) {
    const s = out.get(id);
    if (!s) continue;
    const { snap, ids } = renew(s, (u) => claimed.has(u));
    if (Object.keys(ids).length) {
      if (!fork) return null;
      out.set(id, snap);
      for (const u of filesIn(s, ids)) files.push([u, ids[u]]);
      const x = moved.find((y) => y.to === id);
      if (x) x.ids = ids; else moved.push({ from: id, to: id, mine: true, ids });
    }
    claim(out.get(id));
  }

  const called = (mine) => { const to = new Map(moved.filter((x) => x.mine === mine).map((x) => [x.from, x.to])); return (id) => to.get(id) || id; };
  const [mineNow, theirsNow] = [called(true), called(false)];
  const place = (id) => out.has(id) && out.get(id).at;
  const [order0, order1] = changes.order;
  const order = mergeOrder(order0.map(mineNow), order1.map(mineNow), now.order.map(theirsNow), (id) => place(id) === 'tab');
  for (const [id, s] of out) if (s.at === 'tab' && !order.includes(id)) order.push(id);
  const [closed0, closed1] = changes.closed;
  const closed = [...(same(closed0, closed1) ? [...(now.closed || []), ...closed1] : [...closed1, ...(now.closed || [])]), ...[...out.keys()].map((id) => ({ id, pos: null }))]
    .filter((c, i, all) => c && place(c.id) === 'closed' && all.findIndex((x) => x && x.id === c.id) === i);
  for (const c of closed.splice(MAX_CLOSED)) out.delete(c.id);
  const picked = changes.active[0] !== changes.active[1] ? [mineNow(changes.active[1]), theirsNow(now.active)] : [theirsNow(now.active), mineNow(changes.active[1])];
  const store = { v: 2, order, active: picked.find((id) => order.includes(id)) || order[0], drafts: {}, elements: {}, ...(closed.length ? { closed } : {}) };
  for (const [id, s] of out) { store.drafts[id] = s.d; Object.assign(store.elements, s.elements); }
  return { store: pruneElements(normalizeStore(store)), moved, files, taken, kept };
}

/** A store in which a draft goes on under another id, or with other uuids (an entry of applyChanges' moved). */
export function moveDraft(store, { from, to, ids }) {
  const s = snapOf(store, from);
  if (!s) return store;
  const snap = Object.keys(ids || {}).length ? renamed(s, ids) : s;
  const { [from]: _was, ...drafts } = store.drafts;
  const x = (id) => (id === from ? to : id);
  return pruneElements({
    ...store, drafts: { ...drafts, [to]: snap.d }, elements: { ...store.elements, ...snap.elements }, order: store.order.map(x), active: x(store.active), ...(store.closed ? { closed: store.closed.map((c) => ({ ...c, id: x(c.id) })) } : {}),
  });
}
/** The same in a base ({ store, over }). */
export function moveBase(base, m) {
  const over = {};
  for (const [id, s] of Object.entries(base.over || {})) over[id === m.from ? m.to : id] = id === m.from && s && Object.keys(m.ids || {}).length ? renamed(s, m.ids) : s;
  return { store: moveDraft(base.store, m), over };
}

/**
 * The drafts as the server has them now, with what was written on this page
 * since base: { store, base: the next base, kept: drafts whose two versions
 * the server is to tell apart (save soon) }, or null (save first). The page goes on
 * in its selected draft when it was written in, or with stay; else it follows
 * the tab selected elsewhere.
 */
export function rebase(base, mine, theirs, { stay = false } = {}) {
  const changes = draftChanges(base, mine);
  const r = changes ? applyChanges(theirs, changes, { fork: false }) : { store: theirs, kept: [] };
  if (!r) return null;
  const over = {};
  for (const id of r.kept) [over[id]] = changes.drafts[id];
  const picked = mine.active !== base.store.active;
  const written = !!changes && !!changes.drafts[mine.active];
  const active = r.store.order.includes(mine.active) && (stay || picked || written) ? mine.active : r.store.active;
  // (Staying is no choice of a tab: it is not told to the others.)
  return { store: active === r.store.active ? r.store : { ...r.store, active }, base: { store: picked ? theirs : { ...theirs, active }, over }, kept: r.kept };
}

/** Changes (draftChanges) of a page that hasn't heard yet that a draft goes on under another id or other uuids. */
export function moveChanges(changes, m) {
  const x = (id) => (id === m.from ? m.to : id);
  const s = (snap) => (snap && Object.keys(m.ids || {}).length ? renamed(snap, m.ids) : snap);
  return {
    order: changes.order.map((l) => l.map(x)), active: changes.active.map(x), closed: changes.closed.map((l) => l.map((c) => ({ ...c, id: x(c.id) }))),
    drafts: Object.fromEntries(Object.entries(changes.drafts).map(([id, pair]) => (id === m.from ? [m.to, pair.map(s)] : [id, pair]))),
  };
}

/** The changes a request carries, or null when it is not one of ours. */
export function validChanges(v) {
  const pair = (p, ok) => Array.isArray(p) && p.length === 2 && p.every(ok);
  const list = (l) => Array.isArray(l);
  const snap = (s) => s === null || (!!s && typeof s === 'object' && !!s.d && Array.isArray(s.d.members) && s.d.members.every((m) => m && isUuid(m.uuid)) && !!s.elements && typeof s.elements === 'object' && ['tab', 'closed', 'out'].includes(s.at));
  if (!v || typeof v !== 'object' || !pair(v.order, list) || !pair(v.active, (x) => x == null || typeof x === 'string') || !pair(v.closed, list) || !v.drafts || typeof v.drafts !== 'object') return null;
  if (!v.closed.every((l) => l.every((c) => c && typeof c === 'object'))) return null;
  return Object.entries(v.drafts).every(([id, p]) => isUuid(id) && pair(p, snap)) ? v : null;
}
