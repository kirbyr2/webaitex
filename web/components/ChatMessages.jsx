// Messages of an agent conversation: user messages (Markdown from native
// history, images, hover actions: Edit message, Copy message, Message
// details) and replies (Markdown with annotation targets, copy buttons on
// tables and formulas, wrap toggles on code, Copy, Retry and Branch).
import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { h, render as renderInto } from 'preact';
import { writeClipboard } from '../clipboard.js';
import { CopyHelp } from './CopyHelp.jsx';
import { getState, setState, useStore } from '../store.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { copyText, editSentMessage, retryReply, branchAtReply, toast } from '../actions.js';
import { isRead, startReading, stopReading, voiceOf } from '../readaloud.js';
import { VOICE_TITLE, isAttachment, lengthText } from '../../shared/recording.js';
import { can } from '../../shared/agentfeatures.js';
import { copyMathSource } from '../math.js';
import { redact } from '../../shared/message.js';
import { visibleItem, msOf } from '../../shared/chattimes.js';
import { fullTime } from '../chattimes.js';
import { BubbleTime, timeMark } from './ChatTimes.jsx';
import { openLightbox } from './Chrome.jsx';
import { Recording } from './Recording.jsx';
import { Picture } from './Picture.jsx';
import { contentOf } from '../pictures.js';
import { renderMarkdown, codeBlockText, toggleQuoteFold } from '../markdown.js';
import { fileRefClick, chatLinkDown } from '../filerefs.js';
import { fitNotes, noteClick, watchNotes } from '../marknotes.js';
import { hideMarks, isMarked, leftOut, linksToMark, markReply, marksShown } from '../docmarks.js';
import { isMac } from '../prefs.js';
import { replyBase } from '../replynotes.jsx';
import { effortLabel } from './AgentPanel.jsx';
import { IconCopy, IconInfo, IconImage, IconMarks, IconMicrophone, IconSpeaker, IconStop, IconEdit, IconRefresh, IconGpt, IconClaude } from './icons.jsx';
import { AGENT_NAMES } from '../agentnames.js';
import { foldReasoning } from '../chatfold.js';
import { UserMark, userAvatar } from './AgentIcon.jsx';
import { ReplyMark } from './ReplyMark.jsx';
import { openSettingsAt } from '../opensettings.js';

/** An avatar in the chat opens where it is set: Settings → UI → Avatar, or the settings of the agent that replied. */
function AvatarButton({ side, label, onClick, children }) {
  return <button type="button" class={`avatar-btn ${side}`} data-action={side === 'user' ? 'avatar-settings' : 'agent-settings'} data-ui aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }}>{children}</button>;
}

/** The images and recordings of a user message, in order: live (attachment URLs) or from native history (inline data). */
export function messageImages(msg) {
  if (msg.images && msg.images.length) return msg.images;
  return (msg.parts || []).filter((p) => isAttachment(p.type));
}

/**
 * Markdown with file links that work like a reply's (filerefs.js): left click
 * opens and focuses, middle or Cmd/Ctrl click opens in the background, Shift
 * focuses, hovering shows the excerpt, Back returns here. Links resolve
 * against the repository and the conversation's working directory.
 * onOpen: called after a left click opened a link in the foreground.
 */
export function FileRefMarkdown({ text, cwd, className = 'md', onOpen = null, foldKey = null }) {
  const repo = getState().repo && getState().repo.path;
  useStore((s) => `${s.texDisplayVersion} ${s.replyLinksVersion}`); // the papers' macros and numbers (update35), links to replies that are gone
  // Long quotes fold (update28): "… N more lines" expands and collapses them; copying takes the full text.
  const fold = (e) => {
    const btn = e.target.closest && e.target.closest('[data-quote-toggle]');
    if (!btn) return false;
    const q = btn.closest('.quote-fold');
    const open = toggleQuoteFold(q.dataset.foldKey);
    q.classList.toggle('expanded', open);
    btn.setAttribute('aria-expanded', String(open));
    return true;
  };
  return (
    <div class={className} data-chat-cwd={cwd || repo || undefined}
      onClick={(e) => { if (fold(e)) return; if (!fileRefClick(e)) markdownControls(e); else if (onOpen && e.button === 0 && !(isMac ? e.metaKey : e.ctrlKey)) onOpen(); }}
      onMouseOver={titleControls}
      onAuxClick={(e) => { if (e.button === 1) fileRefClick(e); }}
      onMouseDown={(e) => { if (e.button === 1 && e.target.closest && e.target.closest('a.file-ref, a.tex-ref, [data-texref]')) e.preventDefault(); }}
      onPointerDown={chatLinkDown}
      onCopy={copyMathSource}
      dangerouslySetInnerHTML={{ __html: renderMarkdown(text, { roots: [repo, cwd], notes: true, foldQuotes: true, foldKey: foldKey || text.length + ':' + text.slice(0, 64) }) }} />
  );
}

/**
 * A user message as Markdown with its images below (an image-only message
 * shows just the images, with no text container). of: its conversation ({ agent,
 * sessionId }), which has the recordings once their files in the drafts are gone.
 */
export function UserMessageBody({ text, images, cwd = null, foldKey = null, of = null }) {
  const [broken, setBroken] = useState({}); // those that cannot be shown
  const shown = images.filter((im) => im.type !== 'audio' && (im.url || im.data));
  const gallery = shown.map((im) => ({ pic: im, name: im.name }));
  return (
    <>
      {(text || '').trim() && <FileRefMarkdown className="md user-md" text={text} cwd={cwd} foldKey={foldKey} />}
      {images.length > 0 && (
        <div class="msg-images">
          {images.map((im, i) => {
            if (im.type === 'audio') return <Recording key={i} rec={im.lazy || !of || !contentOf(im) ? im : { ...im, also: `/api/agents/session/image?${new URLSearchParams({ agent: of.agent, id: of.sessionId, seq: '-1', path: '', sha: contentOf(im) })}` }} />;
            const at = shown.indexOf(im);
            // A reopened conversation's images load as they come into view, in space reserved by their size (update28).
            if (im.unavailable || broken[i]) return <span key={i} class="agent-image unavailable"><IconImage size={15} /> {t('Image preview unavailable')}{im.name ? <code>{im.name}</code> : null}</span>;
            return at >= 0 ? <Picture key={i} pic={im} onError={() => setBroken((b) => ({ ...b, [i]: true }))} alt={im.name || ''} loading={im.lazy ? 'lazy' : undefined} width={im.w || undefined} height={im.h || undefined} style={im.w && im.h ? { aspectRatio: `${im.w} / ${im.h}` } : undefined} onClick={() => openLightbox(gallery, at)} /> : <span key={i} class="attach-chip">{im.name || im.path || t('image')}</span>;
          })}
        </div>
      )}
    </>
  );
}

/**
 * The suggested next message as a reply shows it: formulas, references,
 * citations and file links with their previews (update38 §13). onAccept (the
 * strip above the input): a click anywhere, links included, accepts it.
 * Without it (inside the input): the links open, everything else lets the
 * press through to the input.
 */
export function SuggestionText({ text, cwd = null, onAccept = null, ...rest }) {
  const repo = getState().repo && getState().repo.path;
  useStore((s) => s.texDisplayVersion);
  const html = renderMarkdown(text, { roots: [repo, cwd] });
  const ref = useRef();
  // On the strip the links are no stops of their own: the strip is one button.
  useLayoutEffect(() => { if (onAccept) for (const a of ref.current.querySelectorAll('a')) a.tabIndex = -1; });
  const link = (e) => e.target.closest && e.target.closest('a, [data-texref]');
  return (
    <div {...rest} ref={ref} class={`suggestion-text md ${onAccept ? 'suggestion-preview-text' : ''}`} data-chat-cwd={cwd || repo || undefined}
      aria-hidden={!onAccept && !/<a /.test(html) ? 'true' : undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        if (onAccept) { e.preventDefault(); onAccept(); return; }
        if (link(e)) fileRefClick(e);
      }}
      onAuxClick={(e) => { if (e.button !== 1 || !link(e)) return; if (onAccept) e.preventDefault(); else fileRefClick(e); }}
      dangerouslySetInnerHTML={{ __html: html }} />
  );
}

export function UserMessage({ msg, agent, sessionId, cwd = null }) {
  const [showDetails, setShowDetails] = useState(false);
  const images = messageImages(msg);
  const hasAvatar = useStore((s) => !!userAvatar(s));
  const copy = () => copyText(msg.text || '');
  return (
    <div class={`msg user ${msg.pending ? 'pending' : ''} ${images.length && !(msg.text || '').trim() ? 'image-only' : ''}`} data-msg-id={msg.id} data-seq={msg.seq != null ? msg.seq : undefined} data-time={timeMark(msg)}>
      {hasAvatar && <AvatarButton side="user" label={t('Avatar settings')} onClick={() => openSettingsAt('ui', { id: 'user-avatar' })}><UserMark /></AvatarButton>}
      <UserMessageBody text={msg.text} images={images} cwd={cwd} foldKey={msg.id} of={sessionId && { agent, sessionId }} />
      {msg.voice && !images.length && <span class="rec-gone small muted"><IconMicrophone size={14} /> {t(VOICE_TITLE)}</span>}
      <BubbleTime msg={msg} />
      <div class="msg-actions" data-ui>
        {sessionId && !msg.pending && can(agent, 'rewind') && (
          <button class="btn icon tiny" data-action="edit-message" title={t('Edit message')} aria-label={t('Edit message')}
            onClick={() => editSentMessage({ agent, sessionId, msg })}><IconEdit size={14} /></button>
        )}
        <button class="btn icon tiny" data-action="copy-message" title={t('Copy message')} aria-label={t('Copy message')} onClick={copy}><IconCopy size={14} /></button>
        <button class={`btn icon tiny ${showDetails ? 'on' : ''}`} data-action="message-details" title={t('Message details')} aria-label={t('Message details')} aria-pressed={showDetails} onClick={() => setShowDetails((x) => !x)}><IconInfo size={14} /></button>
      </div>
      {showDetails && (
        <pre class="msg-details">{redact({
          agent: AGENT_NAMES[agent],
          text: msg.text,
          images: images.filter((im) => im.type !== 'audio').map((im) => `${im.name || im.path || 'image'} (${im.mime || 'image'})`),
          ...(images.some((im) => im.type === 'audio') ? { recordings: images.filter((im) => im.type === 'audio').map((im) => `${im.name || 'recording'} (${lengthText(im.seconds)})`) } : {}),
          parameters: msg.details ? { ...msg.details, text: undefined, images: undefined, locations: undefined } : (msg.params || {}),
          submittedAt: msOf(msg.at) ? fullTime(msOf(msg.at)) : undefined,
        })}</pre>
      )}
    </div>
  );
}

function ToolItem({ item }) {
  const [open, setOpen] = useState(false);
  return (
    <div class={`tool-item ${item.status || ''}`}>
      <button class="tool-head" onClick={() => setOpen((x) => !x)}>
        <span class={`tool-dot ${item.status || ''}`} />
        <span class="tool-title">{item.title}</span>
      </button>
      {open && (
        <div class="tool-body">
          {item.detail && <pre>{item.detail}</pre>}
          {item.output && <pre class="out">{item.output}</pre>}
        </div>
      )}
    </div>
  );
}

/** An image the agent output as native image content: inline data, or a file it generated on the VPS. */
function AgentImage({ agent, sessionId, cwd, item }) {
  const [failed, setFailed] = useState(false);
  const file = item.path && !item.unavailable && !item.data && !item.lazy ? api.url('/api/agents/image', { agent, sessionId, cwd, path: item.path }) : null;
  const src = item.data ? `data:${item.mime || 'image/png'};base64,${item.data}` : (item.lazy && item.url) || file;
  const pic = { sha: item.sha, mime: item.mime, data: item.data, url: src };
  const name = item.path ? item.path.split('/').pop() : 'image.png';
  const download = file ? `${file}&download=1` : src;
  if (!src || failed) {
    return <div class="agent-image unavailable"><IconImage size={15} /> {t('Image preview unavailable')}{item.path ? <code>{item.path}</code> : null}</div>;
  }
  return (
    <figure class="agent-image">
      <Picture pic={pic} alt={name} loading="lazy" width={item.w || undefined} height={item.h || undefined} style={item.w && item.h ? { aspectRatio: `${item.w} / ${item.h}` } : undefined} onError={() => setFailed(true)} onClick={() => openLightbox([{ pic, name, download, file: item.path ? name : undefined }])} title={t('Click to enlarge')} />
      <figcaption>
        <span class="ellipsis">{item.path || name}</span>
        <a class="btn tiny" href={download} download={name}>{t('Download')}</a>
      </figcaption>
    </figure>
  );
}

/** Thinking between two visible parts of a reply: one collapsed row, its segments in order. */
function Reasoning({ items }) {
  return (
    <details class="reasoning">
      <summary>{items.length > 1 ? t('Reasoning ({n})', { n: items.length }) : t('Reasoning')}</summary>
      {items.map((it, i) => <div key={it.id || i} class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(it.text) }} />)}
    </details>
  );
}

/** Clicks on the controls inside rendered Markdown: code copy and wrap, table and formula copy. */
function markdownControls(e) {
  const btn = e.target.closest && e.target.closest('[data-copy-code], [data-wrap-code], [data-copy-md], [data-expand-code]');
  if (!btn) return false;
  e.preventDefault();
  e.stopPropagation();
  if (btn.hasAttribute('data-wrap-code')) {
    const pre = btn.closest('pre');
    const off = pre.classList.toggle('nowrap');
    btn.setAttribute('aria-pressed', off ? 'false' : 'true');
    return true;
  }
  if (btn.hasAttribute('data-expand-code')) { openCodeViewer(btn.closest('pre')); return true; }
  if (btn.hasAttribute('data-copy-code')) copyCodeBlock(btn.closest('pre'));
  else copyText(btn.dataset.copyMd || '', t('Copied'));
  btn.classList.add('copied');
  setTimeout(() => btn.classList.remove('copied'), 1200);
  return true;
}

/**
 * A code block's Copy (update28): the shared helper; when every method fails,
 * the inline help below the block (no dialog), gone after a copy that works.
 */
async function copyCodeBlock(pre) {
  if (!pre) return;
  const r = await writeClipboard(codeBlockText(pre));
  let host = pre.nextElementSibling && pre.nextElementSibling.classList.contains('copy-help-host') ? pre.nextElementSibling : null;
  if (r.ok) {
    if (host) { renderInto(null, host); host.remove(); }
    toast(t('Code copied'));
    return;
  }
  if (!host) {
    host = document.createElement('div');
    host.className = 'copy-help-host';
    host.setAttribute('data-ui', '');
    pre.after(host);
  }
  renderInto(h(CopyHelp, { key: Date.now() }), host);
}

/** Expand code: the large window with this block alone (the same text Copy copies). */
function openCodeViewer(pre) {
  if (!pre) return;
  const code = pre.querySelector('code');
  const scroller = pre.closest('.chat-scroll, .messages, [data-chat-scroll]');
  setState({ codeViewer: { text: codeBlockText(pre), lang: (code && code.dataset.lang) || '', scroll: scroller ? { el: scroller, top: scroller.scrollTop } : null, at: Date.now() } });
}

/** The large code window: read, select or copy one block; Esc or Close restores the reading position. */
export function CodeViewer() {
  const v = useStore((s) => s.codeViewer);
  const [wrap, setWrap] = useState(true);
  const [failed, setFailed] = useState(false);
  const box = useRef();
  const close = () => {
    const sc = v && v.scroll;
    setState({ codeViewer: null });
    setFailed(false);
    if (sc && sc.el && sc.el.isConnected) requestAnimationFrame(() => { sc.el.scrollTop = sc.top; });
  };
  useEffect(() => {
    if (!v) return undefined;
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', esc, true);
    if (box.current) box.current.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', esc, true);
  }, [v && v.at]);
  if (!v) return null;
  const copy = async () => {
    const r = await writeClipboard(v.text);
    setFailed(!r.ok);
    if (r.ok) toast(t('Code copied'));
  };
  return (
    <div class="modal-back code-viewer-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal code-viewer" role="dialog" aria-label={t('Expand code')} data-code-viewer>
        <div class="modal-title code-viewer-title">
          <span>{v.lang || t('Code')}</span>
          <span class="spacer" />
          <button type="button" class={`btn small ${wrap ? 'on' : ''}`} aria-pressed={String(wrap)} data-action="viewer-wrap" onClick={() => setWrap((x) => !x)}>{t('Wrap long lines')}</button>
          <button type="button" class="btn small" data-action="viewer-copy" onClick={copy}>{t('Copy')}</button>
          <button type="button" class="btn small" data-action="viewer-close" onClick={close}>{t('Close')}</button>
        </div>
        {failed && <CopyHelp />}
        <pre class={`code-viewer-body ${wrap ? '' : 'nowrap'}`} tabIndex={0} ref={box}><code>{v.text}</code></pre>
      </div>
    </div>
  );
}

/** Tooltips of the Markdown controls (translated on first hover). */
function titleControls(e) {
  const btn = e.target.closest && e.target.closest('[data-copy-code], [data-wrap-code], [data-expand-code]');
  if (btn && !btn.dataset.titled) {
    btn.dataset.titled = '1';
    const label = btn.hasAttribute('data-wrap-code') ? t('Wrap long lines') : btn.hasAttribute('data-expand-code') ? t('Expand code') : t('Copy code');
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
}

// One floating copy button for the table under the pointer (formulas get none:
// copying a selection that includes them copies their TeX source).
let floatBtn = null;
// Set by scrolling: content moving under a still pointer (which browsers report
// as mouseover) does not bring the button back; only a real pointer move does.
let copyQuiet = false;
function hoverCopy(e) {
  if (copyQuiet) return;
  const host = e.target.closest && e.target.closest('.chat-table[data-md]');
  if (!host) return;
  if (!floatBtn) {
    floatBtn = document.createElement('button');
    floatBtn.type = 'button';
    floatBtn.className = 'md-copy-float';
    floatBtn.setAttribute('data-ui', '');
    floatBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
    floatBtn.addEventListener('mousedown', (ev) => ev.preventDefault());
    floatBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const h = floatBtn.__host;
      if (!h) return;
      copyText(h.getAttribute('data-md'), t('Table copied'));
    });
    floatBtn.addEventListener('mouseleave', (ev) => { if (!floatBtn.__host || !floatBtn.__host.contains(ev.relatedTarget)) hideCopy(); });
    document.body.appendChild(floatBtn);
  }
  // Only over the part of the table itself (not its full-width wrapper) that
  // is on screen: when its top has scrolled away the button sits at the top of
  // the visible part, never above the chat (over the toolbar); a sliver too
  // small to hold it shows none.
  const vis = visibleRect(host.querySelector('table') || host);
  if (!vis || vis.bottom - vis.top < 28 || vis.right - vis.left < 28 || !inside(vis, e.clientX, e.clientY)) { hideCopy(); return; }
  floatBtn.title = t('Copy table as Markdown');
  floatBtn.setAttribute('aria-label', floatBtn.title);
  floatBtn.__host = host;
  floatBtn.__vis = vis;
  floatBtn.style.left = `${vis.right - 24}px`;
  floatBtn.style.top = `${vis.top + 2}px`;
  floatBtn.hidden = false;
  watchCopy(true);
}
/** The part of el inside the window and every clipping (scrolling) ancestor, or null. */
function visibleRect(el) {
  if (!el.isConnected || !el.getClientRects().length) return null;
  const r = el.getBoundingClientRect();
  let v = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const clip = (b) => { v = { left: Math.max(v.left, b.left), top: Math.max(v.top, b.top), right: Math.min(v.right, b.right), bottom: Math.min(v.bottom, b.bottom) }; };
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') clip(p.getBoundingClientRect());
  }
  clip({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
  return v.right > v.left && v.bottom > v.top ? v : null;
}
const inside = (v, x, y) => x >= v.left && x <= v.right && y >= v.top && y <= v.bottom;
function hideCopy() { if (floatBtn) { floatBtn.hidden = true; floatBtn.__host = null; floatBtn.__vis = null; } watchCopy(false); }
/**
 * While the button shows, it hides as soon as the pointer is anywhere but over
 * the visible part of its table or the button itself (checked by position, so
 * overlays and tooltips cannot keep it alive), when the pointer leaves the
 * window, or when the view changes under a still pointer (a key, scrolling,
 * resizing, the window losing focus): the table may be gone or have moved.
 * Scrolling hides it for good until the pointer moves again.
 */
const copyGuards = [
  ['pointermove', (e) => {
    const h = floatBtn && floatBtn.__host;
    if (!h || !h.isConnected || !h.getClientRects().length) { hideCopy(); return; }
    if (e.target !== floatBtn && !(floatBtn.__vis && inside(floatBtn.__vis, e.clientX, e.clientY) && h.contains(e.target))) hideCopy();
  }],
  ['pointerdown', (e) => { if (e.target !== floatBtn) hideCopy(); }],
  ['pointerout', (e) => { if (!e.relatedTarget) hideCopy(); }], // left the window
  ['keydown', () => hideCopy()],
  ['scroll', () => { copyQuiet = true; hideCopy(); }],
  ['wheel', () => { copyQuiet = true; hideCopy(); }],
  ['resize', () => hideCopy()],
  ['blur', () => hideCopy()],
];
let copyWatched = false;
function watchCopy(on) {
  if (on === copyWatched) return;
  copyWatched = on;
  for (const [type, f] of copyGuards) (on ? window.addEventListener : window.removeEventListener).call(window, type, f, true);
}

export function AssistantMessage({ msg, agent, sessionId, cwd, later = false, running = false, model = null }) {
  useStore((s) => `${s.texDisplayVersion} ${s.replyLinksVersion} ${isRead(agent, sessionId, msg, s)}`); // the papers' macros and numbers (update35), links to replies that are gone, this one read aloud
  const someLeft = useStore((s) => isMarked(agent, sessionId, msg, s) && leftOut(s.marks) > 0); // (MarkButton shows how many)
  // The explanations in its links: as much as fits on their line (update46).
  const own = useRef(null);
  const explained = msg.items.some((it) => it.kind === 'assistant' && /\]\([^\n]*"/.test(it.text || ''));
  useLayoutEffect(() => { if (explained && own.current) fitNotes(own.current); });
  useEffect(() => (explained && own.current ? watchNotes(own.current) : undefined), [explained]);
  if (!msg.live && !msg.items.some(visibleItem)) return null;
  const original = msg.items.filter((it) => it.kind === 'assistant').map((it) => it.text).join('\n\n');
  const mdOpts = { roots: [getState().repo && getState().repo.path, cwd] };
  const done = !msg.live && !msg.items.some((it) => it.streaming);
  return (
    <div class="msg assistant" ref={own} data-chat-cwd={cwd || undefined} data-msg-id={msg.id} data-seq={msg.seq != null ? msg.seq : undefined} data-time={timeMark(msg)} onCopy={copyMathSource}
      onClick={(e) => { if (!noteClick(e) && !fileRefClick(e)) markdownControls(e); }}
      onAuxClick={(e) => { if (e.button === 1) fileRefClick(e); }}
      onMouseDown={(e) => { if (e.button === 1 && e.target.closest && e.target.closest('a.file-ref, a.tex-ref, [data-texref]')) e.preventDefault(); }}
      onPointerDown={chatLinkDown}
      onMouseOver={(e) => { titleControls(e); hoverCopy(e); }}
      onWheel={() => { copyQuiet = true; hideCopy(); }}
      onMouseMove={(e) => {
        if (e.movementX || e.movementY) copyQuiet = false; // a real move, not content scrolling under the pointer
        if (!floatBtn || floatBtn.hidden) hoverCopy(e); /* back after a key or scroll hid it, pointer still on the table */
      }}>
      <AvatarButton side="reply" label={t('{a} settings', { a: AGENT_NAMES[agent] })} onClick={() => openSettingsAt(`agent:${agent}`)}><ReplyMark agent={agent} model={msg.model || model} /></AvatarButton>
      {foldReasoning(msg.items, visibleItem).map(({ item: it, reasoning }, i) => {
        if (reasoning) return <Reasoning key={reasoning[0].id || i} items={reasoning} />;
        if (it.kind === 'assistant') {
          const base = it.streaming ? null : replyBase(agent, sessionId, { ...it, turnId: it.turnId || msg.turnId });
          return (
            <div key={it.id || i} data-item-id={it.id || undefined}>
              <div class={`md ${it.streaming ? 'streaming' : ''}`} data-reply-text data-reply-ref={base || undefined} dangerouslySetInnerHTML={{ __html: renderMarkdown(it.text, it.streaming ? { ...mdOpts, streaming: true } : mdOpts) }} />
            </div>
          );
        }
        if (it.kind === 'image') return <AgentImage key={it.id || i} agent={agent} sessionId={sessionId} cwd={cwd} item={it} />;
        if (it.kind === 'tool') return <ToolItem key={it.id || i} item={it} />;
        if (it.kind === 'plan') return <div key={it.id || i} class="plan md" dangerouslySetInnerHTML={{ __html: renderMarkdown(it.text, mdOpts) }} />;
        if (it.kind === 'error') return <div key={it.id || i} class="msg-error">{it.text}</div>;
        if (it.kind === 'note') return <div key={it.id || i} class="msg-note-line">{it.text}</div>;
        return null;
      })}
      {done && <BubbleTime msg={msg} />}
      {done && (original || msg.doneAt) && (
        <div class={`msg-tools reply-tools ${original && isRead(agent, sessionId, msg) ? 'reading' : ''} ${someLeft ? 'some-left' : ''}`} data-ui>
          {original && <button class="btn icon tiny" data-action="copy-reply" title={t('Copy original text')} aria-label={t('Copy original text')} onClick={() => copyText(original)}><IconCopy size={14} /></button>}
          {original && sessionId && can(agent, 'rewind') && <button class="btn icon tiny" data-action="retry" title={t('Retry')} aria-label={t('Retry')} onClick={() => setState({ retryDialog: { agent, sessionId, msgId: msg.id, later } })}><IconRefresh size={14} /></button>}
          {original && sessionId && can(agent, 'branch') && <button class="btn icon tiny" data-action="branch" title={t('Branch conversation')} aria-label={t('Branch conversation')} disabled={running && agent === 'codex'} onClick={() => branchAtReply({ agent, sessionId, msg })}><IconBranch /></button>}
          {original && <MarkButton agent={agent} sessionId={sessionId} msg={msg} cwd={cwd} model={model} />}
          {original && <ReadAloud agent={agent} sessionId={sessionId} msg={msg} text={original} />}
        </div>
      )}
    </div>
  );
}
/** Marks the places the reply's links quote in the documents, and takes the marks away while they can be seen; beside it how many weren't found (update46). */
function MarkButton({ agent, sessionId, msg, cwd, model }) {
  const links = linksToMark(msg, cwd);
  const seen = useStore((s) => links.length > 0 && isMarked(agent, sessionId, msg, s) && marksShown(s));
  const left = useStore((s) => (links.length > 0 && isMarked(agent, sessionId, msg, s) ? leftOut(s.marks) : 0));
  if (!links.length) return null;
  const click = (e) => (seen ? hideMarks() : markReply({ agent, conversation: sessionId, msg, model, links }, e.currentTarget));
  const label = seen ? t('Hide marks') : t('Mark in the document');
  const lost = left === 1 ? t('1 place was not found') : t('{n} places were not found', { n: left });
  return (
    <>
      <button class="btn icon tiny" data-action={seen ? 'hide-marks' : 'mark-in-document'} title={label} aria-label={label} onClick={click}><IconMarks size={14} /></button>
      {left > 0 && <span class="marks-left" data-marks-left={left} role="img" title={lost} aria-label={lost}>{left}</span>}
    </>
  );
}
/** Reads the reply aloud, and stops (update46). Without a voice for its language on the device: nothing. */
function ReadAloud({ agent, sessionId, msg, text }) {
  const on = useStore((s) => isRead(agent, sessionId, msg, s));
  useStore((s) => s.voicesVersion);
  if (on) return <button class="btn icon tiny" data-action="stop-reading" title={t('Stop')} aria-label={t('Stop')} onClick={() => stopReading()}><IconStop size={14} /></button>;
  if (!voiceOf(text)) return null;
  const read = (e) => startReading({ agent, conversation: sessionId, msg, text, elements: e.currentTarget.closest('.msg').querySelectorAll('[data-reply-text]') });
  return <button class="btn icon tiny" data-action="read-aloud" title={t('Read aloud')} aria-label={t('Read aloud')} onClick={read}><IconSpeaker size={14} /></button>;
}

const IconBranch = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10" /><path d="M18 10c0 4-6 3-11.5 7.5" />
  </svg>
);

/**
 * Retry: choose the model and effort (the original reply's are selected),
 * then Regenerate rewinds to that turn and resends its original input.
 */
export function RetryDialog() {
  const d = useStore((s) => s.retryDialog);
  const caps = useStore((s) => s.caps);
  const chat = useStore((s) => (d ? (s.chats || {})[`${d.agent}:${d.sessionId}`] : null));
  const msgs = (chat && chat.messages) || [];
  const i = d ? msgs.findIndex((m) => m.id === d.msgId) : -1;
  const user = i > 0 ? [...msgs.slice(0, i)].reverse().find((m) => m.role === 'user') : null;
  const orig = (user && user.params) || {};
  const models = ((caps || {})[d ? d.agent : 'codex'] || {}).models || [];
  const [model, setModel] = useState(null);
  const [effort, setEffort] = useState(null);
  if (!d) return null;
  const m = model ?? (orig.model || '');
  const entry = models.find((x) => x.id === m || x.model === m) || null;
  const efforts = (entry && (entry.efforts || entry.supportedReasoningEfforts || []).map((x) => (typeof x === 'string' ? x : x.reasoningEffort || x.effort || x.id)).filter(Boolean)) || [];
  const eff = effort ?? (orig.effort && (!efforts.length || efforts.includes(orig.effort)) ? orig.effort : '');
  const later = i >= 0 && msgs.slice(i + 1).some((x) => x.role === 'user' || x.role === 'assistant');
  const close = () => { setModel(null); setEffort(null); setState({ retryDialog: null }); };
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal retry-dialog" role="dialog" aria-label={t('Retry')}>
        <div class="modal-title">{t('Retry')}</div>
        <label class="field">{t('Model')}
          <select value={m} onChange={(e) => { setModel(e.currentTarget.value); setEffort(null); }}>
            {!models.some((x) => x.id === m || x.model === m) && <option value={m}>{m || t('Native default')}</option>}
            {models.map((x) => <option key={x.id} value={x.id}>{x.displayName || x.name || x.id}</option>)}
          </select>
        </label>
        <label class="field">{t('Effort')}
          <select value={eff} onChange={(e) => setEffort(e.currentTarget.value)}>
            <option value="">{t('Default effort')}</option>
            {efforts.map((x) => <option key={x} value={x}>{effortLabel(x)}</option>)}
          </select>
        </label>
        {later && <div class="file-banner warn small" role="alert">{t('Retrying will replace this reply and delete all later messages')}</div>}
        <div class="modal-actions">
          <span class="spacer" />
          <button class="btn" onClick={close}>{t('Cancel')}</button>
          <button class="btn primary" data-action="regenerate" onClick={() => { const x = d; close(); retryReply({ agent: x.agent, sessionId: x.sessionId, msgId: x.msgId, settings: { model: m || null, effort: eff || null } }); }}>{t('Regenerate')}</button>
        </div>
      </div>
    </div>
  );
}
