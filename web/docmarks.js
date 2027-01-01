// The places a reply talks about, marked in the PDFs and the Markdown
// previews (update46, item 7): the words its links quote are underlined, with
// a small bubble beside each passage (components/DocMarks.jsx). One reply at
// a time: the last one that finished with such links in the conversation
// shown, or the one whose "Mark in the document" was clicked. Until the next
// one, Hide marks, or another conversation or repository; not saved.
//
// State: marks: null or { key, agent, conversation, id, seq, text, model,
// links, bases, wait, docs }. links: linksToMark(). bases: replyPlaces(). docs: what was found, by document
// ("paper:<root>", "md:<path>"): { found, missing: numbers of links, shown:
// whether its view has looked (else only the sources), url, spots }.
import { getState, setState, subscribe } from './store.js';
import { AGENT_IDS } from '../shared/activity.js';
import { parseFileRef, repoRelative } from '../shared/fileref.js';
import { chatKey, isOpen, shownConversation, taskEnds, updateTab } from './actions.js';
import { loadText } from './doccache.js';
import { openDocument } from './filerefs.js';
import { quotingLinks } from './marklinks.js';
import { inPdf, inSources, pdfUrl, wordsInMarkdown } from './markfind.js';
import { replyModel, replySource, replyTexts, sameReply } from './samereply.js';
import { askFollowUp, replyBase } from './replynotes.jsx';
import { followOnPhone } from './mobile/linktrip.js';

const NONE = [];
const QUOTES = /\]\([^\n]*"/;
const kindOf = (rel) => (/\.tex$/i.test(rel) ? 'tex' : /\.(?:md|markdown)$/i.test(rel) ? 'md' : null);

const read = new Map(); // a reply's text, and where its links start from → its links
/**
 * The links of a reply that can be marked: [{ i, item (which of its texts),
 * mark (which link there), label, words, file, line, endLine, kind }].
 */
export function linksToMark(msg, cwd) {
  const { repo } = getState();
  if (!repo || repo.directoryOnly || !msg.items) return NONE; // (a folder without Git opens no such documents)
  const texts = replyTexts(msg).map((it) => it.text);
  if (!texts.some((x) => QUOTES.test(x))) return NONE;
  const key = JSON.stringify([repo.path, cwd, texts]);
  if (!read.has(key)) {
    const out = [];
    texts.forEach((x, item) => {
      for (const l of quotingLinks(x)) {
        const ref = l.k != null && parseFileRef(l.target);
        const file = ref && repoRelative(ref.path, repo.path, cwd || repo.path);
        const kind = file && kindOf(file);
        if (kind) out.push({ i: out.length, item, mark: l.k, label: l.label, words: l.words, file, line: ref.line || null, endLine: ref.endLine || null, kind });
      }
    });
    if (read.size > 200) read.clear();
    read.set(key, out.length ? out : NONE);
  }
  return read.get(key);
}

/** The document a tab shows: "paper:<root>", "md:<path>", or null for others. */
export const docOf = (tab) => (!tab ? null : tab.type === 'paper' ? `paper:${tab.root}` : tab.type === 'markdown' ? `md:${tab.path}` : null);
/** Only its source is showing. */
const sourceOnly = (tab) => tab.view === (tab.type === 'paper' ? 'tex' : 'source');
const activeTab = (s = getState()) => (s.tabs || []).find((x) => x.id === s.activeTabId) || null;

/** Is this the reply that is marked? */
export const isMarked = (agent, conversation, msg, s = getState()) => !!s.marks && s.marks.agent === agent && s.marks.conversation === conversation && s.marks.id === msg.id;
/** Whether marks can be seen in the document shown. */
export function marksShown(s = getState()) {
  const tab = activeTab(s);
  const d = s.marks && tab && !sourceOnly(tab) && s.marks.docs[docOf(tab)];
  return !!d && d.shown && d.found.length > 0;
}
/** How many links weren't found, or not for sure. */
export function leftOut(m) {
  const docs = Object.values(m.docs);
  return m.links.filter((l) => docs.some((d) => d.missing.includes(l.i)) && !docs.some((d) => d.found.includes(l.i))).length;
}

/** Each text of a reply as Notes name it: { base, block: which of the texts by that name }, or null while it has none. */
function replyPlaces(msg, agent, conversation) {
  const seen = new Map();
  return replyTexts(msg).map((it) => {
    const base = replyBase(agent, conversation, { ...it, turnId: it.turnId || msg.turnId });
    const block = seen.get(base) || 0;
    seen.set(base, block + 1);
    return base && { base, block };
  });
}
/** A Note with a question on what a link of the marked reply says. */
export function askAbout(link) {
  const at = getState().marks?.bases[link.item];
  return at ? askFollowUp({ ...at, mark: link.mark }) : null;
}

/** The model that wrote a reply, for its logo: as in the chat. */
const modelOf = (chat, msg) => msg.model || replyModel(chat.messages, chat.messages.indexOf(msg), chat);

let mine = null; // what belongs to the marks there are: { key, repo, memory: link → what stood around its words, unwatch, chat, gone, surveyed }
let keys = 0;
const current = (me) => mine === me && getState().marks?.key === me.key;

export function hideMarks() {
  if (!mine) return;
  mine.unwatch();
  clearTimeout(mine.gone);
  mine = null;
  setState({ marks: null });
}

/** wait: for a build that is under way, before its PDF is marked for the first time. */
function begin({ agent, conversation, msg, model, links }, wait) {
  hideMarks();
  const me = { key: keys += 1, repo: getState().repo.path, memory: new Map(), unwatch: null, chat: null, gone: 0, surveyed: null };
  mine = me;
  setState({ marks: { key: me.key, agent, conversation, id: msg.id, seq: msg.seq ?? null, text: replySource(msg), model: msg.model || model || null, links, bases: replyPlaces(msg, agent, conversation), wait, docs: {} } });
  me.unwatch = subscribe(() => watch(me));
  me.surveyed = survey(me);
  return me;
}

/** After every change of the state: is its conversation still the one shown, and the reply in it? */
function watch(me) {
  const s = getState();
  const m = s.marks;
  if (mine !== me || !m) return;
  if (!s.repo || s.repo.path !== me.repo || shownConversation(m.agent, s) !== m.conversation || (AGENT_IDS.includes(s.activity) && s.activity !== m.agent)) { hideMarks(); return; }
  const chat = s.chats[chatKey(m.agent, m.conversation)];
  if (chat === me.chat) return;
  me.chat = chat;
  clearTimeout(me.gone);
  const same = sameReply(chat, m);
  if (!same) me.gone = setTimeout(() => { if (mine === me && !sameReply(me.chat, getState().marks)) hideMarks(); }, 1000); // (rewound: its button is gone too)
  else if (same !== true) {
    const bases = replyPlaces(same, m.agent, m.conversation);
    const now = { id: same.id, seq: same.seq ?? m.seq, model: modelOf(chat, same), bases };
    if (JSON.stringify(now) !== JSON.stringify({ id: m.id, seq: m.seq, model: m.model, bases: m.bases })) setState({ marks: { ...m, ...now } });
  }
}

const put = (doc, entry) => setState((s) => ({ marks: { ...s.marks, docs: { ...s.marks.docs, [doc]: entry } } }));
const asked = (me, links) => links.map((l) => ({ ...l, memory: me.memory.get(l.i) }));
const split = (links, ok) => ({ found: links.filter((_, k) => ok(k)).map((l) => l.i), missing: links.filter((_, k) => !ok(k)).map((l) => l.i) });

/** Look for every link in the sources: which document it belongs to, and what isn't there. A document that is shown finds its marks itself. */
async function survey(me) {
  const { links } = getState().marks;
  const tex = links.filter((l) => l.kind === 'tex');
  const s = getState();
  const tab = activeTab(s);
  const roots = [...(tab && tab.type === 'paper' ? [tab.root] : []), ...s.tabs.filter((x) => x.type === 'paper' && x !== tab).map((x) => x.root)];
  const put0 = (doc, entry) => { if (current(me) && !getState().marks.docs[doc]?.shown) put(doc, entry); };
  const papers = tex.length && inSources(me.repo, asked(me, tex), { roots }).then((r) => {
    if (!current(me)) return;
    const of = (root) => tex.map((l, k) => [l, r.places[k]]).filter(([, x]) => (x.elsewhere ? null : x.root || null) === root);
    for (const root of new Set(r.places.map((x) => (x.elsewhere ? null : x.root || null)))) {
      const own = of(root);
      for (const [l, x] of own) if (x.memory && !me.memory.has(l.i)) me.memory.set(l.i, x.memory);
      put0(root == null ? 'nowhere' : `paper:${root}`, split(own.map(([l]) => l), (k) => root != null && !own[k][1].missing));
    }
  });
  const files = [...new Set(links.filter((l) => l.kind === 'md').map((l) => l.file))].map(async (file) => {
    const own = links.filter((l) => l.file === file);
    const f = await loadText(me.repo, file).catch(() => null);
    if (!f) { put0('nowhere:' + file, split(own, () => false)); return; }
    put0(`md:${file}`, split(own, (k) => !wordsInMarkdown(String(f.text || ''), { ...own[k], memory: me.memory.get(own[k].i) }).missing));
  });
  await Promise.all([papers, ...files].map((p) => Promise.resolve(p).catch((e) => console.error('marks', e))));
}

const views = new Map(); // a paper's root → what looks for the marks in its PDF on the screen
const settled = (root, soon) => new Promise((resolve) => {
  const at = (getState().paperStatus || {})[root];
  const waits = !!getState().marks?.wait;
  const off = subscribe(() => { const s = getState(); if ((s.paperStatus || {})[root] !== at || !!s.marks?.wait !== waits) { clearTimeout(timer); off(); resolve(); } });
  const timer = setTimeout(() => { off(); resolve(); }, soon ? 300 : 3000);
});
const PATIENCE = 6; // asked that often (3 s each) while nothing builds: no build will come

/** A paper's PDF is on the screen: find the marks in it. Returns what ends the search. */
export function findInPdf(root, url) {
  const me = mine;
  if (!me || !url) return undefined;
  const look = {};
  views.set(root, look);
  const wanted = () => current(me) && views.get(root) === look;
  (async () => {
    const tex = getState().marks.links.filter((l) => l.kind === 'tex');
    if (!tex.length) return;
    for (let idle = 0; wanted();) {
      const r = await inSources(me.repo, asked(me, tex), { root });
      if (!wanted()) return;
      const own = tex.map((l, k) => [l, r.places[k]]).filter(([, x]) => !x.elsewhere);
      if (!own.length) return;
      // The reply changed the paper: its PDF is marked once it is built (again).
      const { version, building, slides } = r.papers[root];
      const status = (getState().paperStatus || {})[root] || {};
      if (status.state !== 'building' && !status.held) idle += 1;
      const first = building && getState().marks.wait && !getState().marks.docs[`paper:${root}`]?.shown;
      // (a newer PDF than the one on the screen: it is about to come)
      if ((first || (version && url !== pdfUrl(me.repo, root, version))) && idle <= PATIENCE) { await settled(root, !first); continue; }
      const spots = await inPdf(url, own.map(([, x]) => x), slides, wanted);
      if (!spots || !wanted()) return;
      for (const [l, x] of own) if (x.memory) me.memory.set(l.i, x.memory);
      put(`paper:${root}`, { ...split(own.map(([l]) => l), (k) => !!spots[k]), shown: true, url, spots: own.flatMap(([l], k) => (spots[k] || []).map((s, n) => ({ ...s, i: l.i, id: `${l.i}.${n}` }))) });
      return;
    }
  })().catch((e) => console.error('marks', e));
  return () => { if (views.get(root) === look) views.delete(root); };
}

/** The marks of a Markdown file in its text: [{ i, a, b }], for its preview; what it can't show doesn't count (foundInPreview). */
export function findInText(file, text) {
  const me = mine;
  const m = getState().marks;
  if (!me || !m) return NONE;
  const out = [];
  for (const l of m.links) {
    if (l.kind !== 'md' || l.file !== file) continue;
    const r = wordsInMarkdown(text, { ...l, memory: me.memory.get(l.i) });
    if (r.missing) continue;
    me.memory.set(l.i, r.memory);
    out.push({ i: l.i, a: r.a, b: r.b });
  }
  return out;
}
export function foundInPreview(file, numbers) {
  const m = getState().marks;
  const own = m ? m.links.filter((l) => l.kind === 'md' && l.file === file) : NONE;
  if (!own.length) return;
  const entry = { ...split(own, (k) => numbers.includes(own[k].i)), shown: true };
  if (JSON.stringify(entry) !== JSON.stringify(m.docs[`md:${file}`])) put(`md:${file}`, entry);
}

/** An agent finished a reply: what it quotes is marked by itself, in the conversation shown; nothing opens, scrolls or changes its view. */
export function replyDone({ agent, sessionId, status }) {
  if (status !== 'completed' || !sessionId) return;
  const { repo } = getState();
  const shown = (s = getState()) => isOpen(repo) && shownConversation(agent, s) === sessionId && !(AGENT_IDS.includes(s.activity) && s.activity !== agent);
  const from = getState().marks?.key;
  const last = () => {
    const chat = getState().chats[chatKey(agent, sessionId)];
    for (const m of [...((chat && chat.messages) || [])].reverse()) {
      if (m.role === 'user') return false;
      const links = m.items ? linksToMark(m, (chat && chat.cwd) || repo.path) : NONE;
      if (links.length) { begin({ agent, conversation: sessionId, msg: m, model: modelOf(chat, m), links }, true); return true; }
    }
    return false;
  };
  if (!repo || !shown() || last()) return;
  // (its text may still be on its way: once more when the history is read)
  setTimeout(() => { if (shown() && getState().marks?.key === from) last(); }, 1500);
}

/** "Mark in the document": mark this reply, and show the first of its places in the document shown, else in the first link's. */
export function markReply(reply, button) {
  const me = isMarked(reply.agent, reply.conversation, reply.msg) ? mine : begin(reply, false);
  return followOnPhone(button, async (wanted) => {
    await me.surveyed;
    if (!current(me) || !wanted()) return null;
    const { docs, links } = getState().marks;
    let tab = activeTab();
    if (!docs[docOf(tab)]) {
      const lost = Object.entries(docs).filter(([k]) => k.startsWith('nowhere')).flatMap(([, d]) => d.missing);
      const first = links.find((l) => !lost.includes(l.i));
      tab = first ? await openDocument(first.file) : null;
      if (!tab || !current(me) || !wanted()) return null;
    }
    const live = getState().tabs.find((x) => x.id === tab.id);
    if (live && sourceOnly(live)) updateTab(tab.id, { view: !getState().mobile ? 'split' : live.type === 'paper' ? 'pdf' : 'preview' });
    setState((s) => ({ marks: { ...s.marks, wait: false } }));
    const went = await firstPlace(me, tab.id, docOf(tab));
    return { tab: getState().tabs.find((x) => x.id === tab.id) || tab, went };
  });
}
/** Scroll to the uppermost mark of a document once it is found there. */
async function firstPlace(me, id, doc) {
  const until = Date.now() + 15_000;
  const paper = doc.startsWith('paper:') ? doc.slice(6) : null;
  const status = () => (getState().paperStatus || {})[paper];
  const ready = () => { const d = getState().marks?.docs[doc]; return d && d.shown && (paper == null || d.url === pdfUrl(me.repo, paper, status()?.version)) ? d : null; };
  const none = () => paper != null && status() && !status().pdf && status().state !== 'building';
  while (current(me) && !ready() && !none() && Date.now() < until) await new Promise((r) => { const off = subscribe(() => { off(); clearTimeout(timer); r(); }); const timer = setTimeout(() => { off(); r(); }, 250); });
  const d = current(me) && ready();
  const s = getState();
  if (!d || !d.found.length || s.activeTabId !== id) return false;
  const at = Date.now();
  if (!d.spots) { updateTab(id, { previewReveal: { marks: d.found, at } }); return true; }
  const [top] = d.spots.map((x) => x.rows[0]).sort((a, b) => a.page - b.page || a.top - b.top);
  updateTab(id, { scrollRequest: { page: top.page, y: top.top, x: top.x, at, smooth: false, waits: true } });
  return true;
}

taskEnds.add(replyDone);
