// The document's navigation rail (update41): the sections, theorems and
// numbered formulas of a paper, the headings of a Markdown file (Rail.jsx).
// Its button is at the top of the document's scroll bar or in its toolbar
// (rails.js docButtonInBar), the rail in the margin on the side away from the
// chat. Entries come from the sources as they are now
// (POST /api/paper/outline; a Markdown file's from its text here), their
// numbers and places in the PDF from the last build. Jumping keeps the view;
// the return control goes back.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { getState, useStore, setState } from '../store.js';
import { updateTab } from '../actions.js';
import { editorApis, previewApis, viewerApis } from '../panes.js';
import { offerReturn, stillOffered } from '../returnpos.js';
import { sourcePlace } from '../sourceplace.js';
import { notInPdf } from '../linkplace.js';
import { MIN_ENTRIES } from '../chatrail.js';
import { docButtonInBar, edgeBody, railAt, railKinds, setRailKinds, sidebarRight, useRailOpen } from '../rails.js';
import { entryHtml } from '../outlinetext.js';
import { readNumbers } from '../outlinenumbers.js';
import { loadDocument } from '../pdf/pdf.js';
import { renderMarkdownDocument } from '../mdrender.js';
import { Rail, RailButton } from './Rail.jsx';
import { BarColumn } from './BarColumn.jsx';
import { splitSwapped } from './DocToolbar.jsx';
import { pdfReading, pageCorner } from '../pdf/peekpdf.js';
import { linesPart, fileText, markdownPart } from '../peekpaper.js';
import { wholeReading } from '../peekread.js';

const TOP = 40; // a jump leaves this much above the entry
const KINDS = ['section', 'theorem', 'formula'];
const HEAD_H = 60; // the three small buttons
const RANK = { theorem: 10, formula: 20 };

/** Each document's rail as the reader last left it on this page. */
const documentOf = (tab, s = getState()) => `${s.repo ? s.repo.path : ''}\n${tab.independent ? tab.id : tab.root || tab.path}`; // (a preview beside its document has its own)
export const setDocRail = (tab, on) => setState((s) => ({ docRails: { ...(s.docRails || {}), [documentOf(tab, s)]: on } }));

// ---- entries

/** The headings of a Markdown file: [{ kind, level, line, html }], levels counted from the highest there is. */
export function markdownEntries(text) {
  if (!text) return [];
  const doc = new DOMParser().parseFromString(renderMarkdownDocument(text), 'text/html');
  const list = [...doc.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => ({ kind: 'section', level: Number(h.tagName[1]), line: Number((h.closest('[data-line]') || h).dataset.line), html: h.innerHTML.trim() })).filter((e) => e.line && e.html);
  const levels = [...new Set(list.map((e) => e.level))].sort((a, b) => a - b);
  return list.map((e) => ({ ...e, level: levels.indexOf(e.level) }));
}

function useMarkdownEntries(on, text) {
  const [entries, setEntries] = useState([]);
  const first = useRef(true);
  useEffect(() => {
    if (!on || text == null) return undefined;
    const read = () => setEntries(markdownEntries(text));
    if (first.current) { first.current = false; read(); return undefined; }
    const h = setTimeout(read, 200);
    return () => clearTimeout(h);
  }, [on, text]);
  return entries;
}

/** A paper's entries; places (its numbers and places in the PDF) once the rail was open. */
function usePaperEntries(on, tab, expanded, url) {
  const repo = useStore((s) => s.repo && s.repo.path);
  const fsChange = useStore((s) => s.fsChange);
  const version = useStore((s) => { const p = (s.paperStatus || {})[tab.root]; return p ? `${p.version}:${p.buildCount}` : ''; });
  const [data, setData] = useState({ entries: [], version: null });
  const [numbers, setNumbers] = useState(null); // { of: the PDF's version, map }
  const st = useRef({ places: false, busy: null, again: false, version: null });
  const load = () => {
    const c = st.current;
    if (c.busy) { c.again = true; return c.busy; }
    c.busy = api.post('/api/paper/outline', { repo, root: tab.root, places: c.places, have: c.version }).then((r) => {
      if (r.same || st.current !== c) return;
      c.version = r.version;
      setData(r);
    }).catch(() => {}).finally(() => { c.busy = null; if (c.again) { c.again = false; load(); } });
    return c.busy;
  };
  useEffect(() => {
    if (!on || !repo) return;
    if (expanded) st.current.places = true;
    load();
  }, [on, repo, version, expanded]);
  useEffect(() => { if (on && fsChange && (fsChange.paths || []).some((p) => /\.(?:tex|ltx|sty|cls)$/i.test(p))) load(); }, [fsChange]);
  // Numbers without a label: from the PDF itself.
  useEffect(() => {
    if (!on || !expanded || !url || !data.pdfVersion || !data.entries.some((e) => e.pdf)) return undefined;
    let alive = true;
    loadDocument(url).then((doc) => readNumbers(doc, data.entries, tab.page || 1, (map) => { if (alive) setNumbers({ of: data.pdfVersion, map: new Map(map) }); }, () => alive)).catch(() => {});
    return () => { alive = false; };
  }, [on, expanded, url, data]);
  const entries = useMemo(() => {
    const map = numbers && numbers.of === data.pdfVersion ? numbers.map : null;
    if (!map) return data.entries;
    return data.entries.map((e) => {
      const r = e.built != null && map.get(e.built);
      if (!r) return e;
      return { ...e, number: e.number || (e.numbered && r.number) || null, ...(r.y != null && e.pdf ? { pdf: { ...e.pdf, y: r.y, h: r.h } } : {}) };
    });
  }, [data, numbers]);
  return { entries, settled: () => st.current.busy || Promise.resolve() };
}

/** The last entry at or above y, in order (columns: before the first one below it), and how far to the next: { i, frac }. */
export function placeAmong(tops, y, end) {
  let i = -1;
  let next = null;
  for (let k = 0; k < tops.length; k += 1) {
    if (tops[k] == null) continue;
    if (tops[k] <= y) i = k; else { next = tops[k]; break; }
  }
  if (i < 0) return { i: -1, frac: 0 };
  const to = next ?? Math.max(end, tops[i] + 1);
  return { i, frac: Math.max(0, Math.min(0.999, (y - tops[i]) / Math.max(1, to - tops[i]))), start: y - tops[i] < TOP + 12 };
}

/**
 * The rail of a tab: { button, bar, rail, moved } for its toolbar, its panes,
 * its body and the reader's own scrolling. bar('source' | 'rendered'): what
 * that pane holds, the button at the top of the scroll bar of the outermost
 * one. kind: 'paper' | 'markdown'; text: a Markdown file's; url: a paper's PDF.
 */
export function useDocRail(tab, { kind, text = null, url = null, paneRef }) {
  const on = useStore((s) => !s.mobile) && !tab.guest && !tab.readOnly;
  const { shown: expanded, button: pressed } = useRailOpen(useStore((s) => !!(s.docRails || {})[documentOf(tab, s)]), (v) => setDocRail(tab, v));
  const view = tab.view || (kind === 'paper' ? 'pdf' : 'split');
  const paper = usePaperEntries(on && kind === 'paper', tab, expanded, url);
  const headings = useMarkdownEntries(on && kind === 'markdown', text);
  const all = kind === 'paper' ? paper.entries : headings;
  const picked = useStore((s) => s.railKinds) || railKinds();
  const entries = useMemo(() => {
    const l = kind === 'paper' ? all.filter((e) => picked[e.kind]) : all;
    const least = Math.min(...l.map((e) => e.level));
    return least > 0 && Number.isFinite(least) ? l.map((e) => ({ ...e, level: e.level - least })) : l;
  }, [all, kind === 'paper' && KINDS.map((k) => +picked[k]).join('')]);
  const control = useRef(null);
  const jumped = useRef(null); // the entry gone to, until the reader scrolls: it is where the reader is
  const ready = on && all.length >= MIN_ENTRIES;
  const title = kind === 'paper'
    ? (expanded ? t('Collapse the navigation: sections, theorems and formulas') : t('Expand the navigation: sections, theorems and formulas'))
    : (expanded ? t('Collapse the navigation: the headings of this document') : t('Expand the navigation: the headings of this document'));
  const inBar = useStore(docButtonInBar);
  const swapped = useStore((s) => splitSwapped(tab, s));
  const outer = view === 'split' ? (swapped ? 'source' : 'rendered') : view === 'tex' || view === 'source' ? 'source' : 'rendered';
  const button = ready ? <RailButton which="doc" inBar={inBar} {...pressed} control={control} title={title} /> : null;
  return {
    button: inBar ? null : button,
    bar: (pane) => (button && inBar && pane === outer ? <BarColumn>{button}</BarColumn> : null),
    rail: ready && expanded ? <DocRail key={tab.id} tab={tab} view={view} kind={kind} entries={entries} control={control} picked={picked} paneRef={paneRef} jumped={jumped} settled={paper.settled} url={url} text={text} /> : null,
    moved: () => { if (jumped.current && Date.now() - jumped.at > 1000) jumped.current = null; }, // (not by the jump itself, still loading its file)
  };
}

function DocRail({ tab, view, kind, entries, control, picked, paneRef, jumped, settled, url, text }) {
  useStore((s) => s.texDisplayVersion || 0); // the paper's macros and numbers have arrived
  const right = useStore((s) => !sidebarRight(s));
  const paper = kind === 'paper';
  const source = view === 'tex' || view === 'source';
  const now = useRef({});
  now.current = { tab, view, entries };
  const [at, setAt] = useState(null); // { i, frac, start } the reader's place
  const seen = useRef('');
  const tops = useRef({ key: '', list: [] });
  const viewer = () => viewerApis.get(tab.id)?.current || null;
  const editor = () => editorApis.get(tab.id)?.current?.editor?.() || null;
  const preview = () => previewApis.get(tab.id)?.current || null;
  const file = tab.texFile || tab.root;

  // Where the reader is, looked at every frame while the rail shows.
  const onFrame = () => {
    let key; let read;
    if (source) {
      const c = editor()?.centerLine();
      key = c && `${file}:${c.line}:${c.frac.toFixed(2)}`;
      read = () => {
        if (!paper) return placeAmong(entries.map((e) => e.line), c.line + c.frac, c.total + 1);
        const mine = entries.map((e) => (e.file === file ? e.line : null));
        const p = placeAmong(mine, c.line + c.frac, c.total + 1);
        if (p.i >= 0) return p;
        const first = mine.findIndex((x) => x != null);
        return { i: first < 0 ? -1 : first - 1, frac: 0.999 }; // (before this file's first: in the one above it)
      };
    } else {
      const el = paper ? viewer()?.scroller?.() : preview()?.scroller();
      if (!el || !el.clientHeight) return;
      key = `${Math.round(el.scrollTop)}`;
      const layout = `${el.scrollHeight}:${el.clientWidth}:${paper ? viewer().scale() : ''}`;
      read = () => {
        if (tops.current.key !== layout || tops.current.of !== entries) {
          tops.current = { key: layout, of: entries, list: paper ? entries.map((e) => (e.pdf ? viewer().topOf(e.pdf.page, e.pdf.x, e.pdf.y) : null)) : preview().tops(entries.map((e) => e.line)) };
        }
        return placeAmong(tops.current.list, el.scrollTop + TOP + 8, el.scrollHeight);
      };
      key += `:${layout}`;
    }
    if (jumped.arrived && !stillOffered(tab.id)) jumped.current = null; // back, or elsewhere by a link
    const j = jumped.current;
    const i = j ? entries.findIndex((e) => e === j || (e.line === j.line && e.file === j.file && e.kind === j.kind && e.row === j.row)) : -1;
    const k = `${view}|${key}|${i}|${entries.length}`;
    if (k === seen.current && now.current.last === entries) return;
    seen.current = k;
    now.current.last = entries;
    if (!key) { setAt(null); return; }
    const p = i >= 0 ? { i, frac: 0, start: true } : read();
    setAt((o) => (o && o.i === p.i && Math.abs(o.frac - p.frac) < 0.002 && o.start === p.start ? o : p));
  };

  // The place left, offered by the return control after the jump (several jumps in a row: the first one's).
  const left = useRef(null);
  const leave = () => {
    if (left.current || (jumped.current && jumped.arrived && stillOffered(tab.id))) return;
    const src = sourcePlace(tab.id);
    const pos = source ? {} : paper ? viewer()?.capturePosition?.() : preview()?.position();
    left.current = pos ? { ...pos, ...(src ? { source: src } : {}) } : null;
  };
  const arrived = () => { const p = left.current; left.current = null; offerReturn(tab.id, p); jumped.arrived = stillOffered(tab.id); };

  const go = async (i, { flash = true, drag = false } = {}) => {
    let e = entries[i];
    if (!e) return;
    leave();
    if (paper && view === 'pdf' && !e.pdf && !drag) { // its place may be on its way
      await settled();
      leave();
      e = now.current.entries.find((x) => x.line === e.line && x.file === e.file && x.kind === e.kind && x.row === e.row) || e;
      if (!e.pdf) { left.current = null; notInPdf(tab.id, { file: e.file, line: e.line }); return; }
    }
    if (!(jumped.current && jumped.arrived && stillOffered(tab.id))) jumped.arrived = false;
    jumped.current = e;
    jumped.at = Date.now();
    if (drag) {
      if (!source) { if (!paper) preview()?.scrollToLine(e.line, 0, { top: true }); else if (e.pdf) viewer()?.scrollToPlace(e.pdf); }
      if (source || view === 'split') { if (!paper || e.file === file) editor()?.openAtLine(e.line); else updateTab(tab.id, { texFile: e.file, reveal: { file: e.file, line: e.line, flash: false, at: Date.now() } }); }
      return;
    }
    const when = Date.now();
    if (paper) {
      updateTab(tab.id, {
        texFile: e.file, reveal: { file: e.file, line: e.line, endLine: e.kind === 'section' ? e.end : e.line, flash, at: when },
        ...(e.pdf ? {
          ...(flash ? { syncHighlight: { boxes: e.kind === 'formula' && e.parts && e.pdf === e.parts[0] ? e.parts : [e.pdf], at: when } } : {}),
          scrollRequest: { page: e.pdf.page, y: Math.max(0.1, e.pdf.y), x: e.pdf.x, top: true, at: when, waits: true },
        } : {}),
      });
    } else updateTab(tab.id, { previewReveal: { line: e.line, top: true, flash, link: true, at: when }, reveal: { file: tab.path, line: e.line, flash, at: when } });
    arrived();
  };

  /** Scrolling an entry's preview: the PDF around it, or the source where it isn't in the PDF; the Markdown file. */
  const reading = async (i, width) => {
    let e = entries[i];
    if (!paper) {
      const { whole } = markdownPart(getState().repo.path, tab.path, text || '', { line: e.line });
      const w = wholeReading(document.createElement('div'), whole.el, whole.target, { height: 0, marks: whole.marks });
      return Object.assign(w, { width, start: ((s) => () => Math.max(0, s() - 6))(w.start) });
    }
    await settled();
    e = now.current.entries.find((x) => x.line === e.line && x.file === e.file && x.kind === e.kind && x.row === e.row) || e;
    if (e.pdf && url) {
      const mark = e.pdf.w && e.pdf.h ? e.pdf : null;
      return pdfReading(await loadDocument(url), { page: e.pdf.page, y: e.pdf.y, fit: width, mark, label: pageLabel() });
    }
    const part = linesPart(await fileText(getState().repo.path, e.file), e.line, 1, { mark: [e.line, e.kind === 'section' ? e.line : Math.max(e.line, e.end || e.line)] });
    return Object.assign(await part.reading(), { width });
  };
  const pageLabel = () => { let say = null; return (n) => { const el = document.querySelector('.nav-rail-preview.reading'); if (!say && el) say = pageCorner(el); say?.(n); }; };

  const html = (i, display) => {
    const e = entries[i];
    if (!paper) return { name: e.html, rest: '' };
    return entryHtml(tab.root, e, { display });
  };
  const put = (tag, cls, h) => { const Tag = tag; return <Tag class={cls} dangerouslySetInnerHTML={{ __html: h }} />; };
  const kindTips = { section: t('Sections'), theorem: t('Theorems, definitions and the like'), formula: t('Numbered formulas') };
  const signs = { section: '§', theorem: 'T', formula: '∑' };
  const head = paper && (
    <div class="nav-rail-kinds" role="group" aria-label={t('Shown in the navigation')}>
      {KINDS.map((k) => (
        <button key={k} type="button" class="nav-rail-kind" data-rail-kind={k} aria-pressed={picked[k] ? 'true' : 'false'} title={kindTips[k]} aria-label={kindTips[k]}
          onClick={() => setRailKinds({ ...picked, [k]: !picked[k] })}>{signs[k]}</button>
      ))}
    </div>
  );
  return (
    <Rail which="doc" id={`doc:${tab.id}`} n={entries.length} control={control} head={head} headH={paper ? HEAD_H : 0}
      placeOf={() => {
        const el = paneRef.current;
        if (!el || !el.offsetParent) return null;
        const side = right ? 'right' : 'left';
        const p = railAt(edgeBody(el, side), side);
        return p.height > HEAD_H + 40 ? p : null;
      }}
      onFrame={onFrame}
      position={(layout) => (at && at.i < layout.length ? { i: at.i, start: !!at.start, y: at.i < 0 ? 0 : layout[at.i].top + layout[at.i].h * at.frac } : null)}
      look={(i) => ({ level: entries[i].level, kind: entries[i].kind, rank: RANK[entries[i].kind] || entries[i].level })}
      line={(i) => { const h = html(i, false); return put('span', '', `<span class="nav-rail-name">${h.name}</span> ${h.rest}`); }}
      preview={(i) => { const h = html(i, true); return <>{h.name && put('span', 'nav-rail-title', h.name)}{h.rest && put('span', `nav-rail-text kind-${entries[i].kind}`, h.rest)}</>; }}
      isLoaded={(i) => !paper || view === 'pdf' || entries[i].file === file}
      reading={reading} onGo={go} onDrag={(v) => { if (v) leave(); else if (left.current) { if (jumped.current) arrived(); else left.current = null; } }}
      tips={{ nav: t('Outline of this document'), previous: t('Previous entry'), next: t('Next entry') }} />
  );
}
