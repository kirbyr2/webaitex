// Codex / Claude Code chat: native sessions, messages, approvals, the
// draft of notes and general comment, model and permission pickers.
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStore, getState, setState, updateIn } from '../store.js';
import { api } from '../api.js';
import { ContextReminder } from './ContextReminder.jsx';
import { t, uiLocale } from '../i18n.js';
import {
  shownConversation, keyNow, underWay, convTabRow, stepConversationTab, closeConversationTab, moveConversationTab, loadOlder, loadNewer, loadAround, seqLoaded, trimChatTop, jumpToLatest, getDraft, activeDraftId, isDraftEmpty, setPromptText, selectConversation, loadChat, ensureHistory, chatKey, sendDraft,
  agentSettingsFor, setAgentSettings, restoreAgentDefaults, newConversation, refreshModels, stopAgent, promptText, errorToast, toast, openTaskSettings,
  dismissSuggestion, currentSuggestion, setConversationMeta, copyText, chooseRepo, isChosen, openRepo, openDirectoryWorkspace, activeTab,
  forceSendQueue, setHoldNotices, storeOf, draftView, draftMessagePreview, askSideQuestion, dismissSideQuestion, draftHasImageIn, confirmDialog, agentHears, draftUnheard, sendButtonState, holdLineState, openContextPanel,
  chatTool, selectChatTool, pinChatTool, togglePinChatTool, chatToolActionDone,
} from '../actions.js';
import { openContextMenu } from './ContextMenu.jsx';
import { openSettingsAt } from '../opensettings.js';
import { shq } from '../../shared/shellquote.js';
import { clickTip, isMac } from '../prefs.js';
import { copyMathSource } from '../math.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { renderMarkdown } from '../markdown.js';
import { chatReading } from './peekchat.jsx';
import { ChatHistory } from './ChatHistory.jsx';
import { DraftStrip } from './DraftStrip.jsx';
import { useTouchOnly } from '../touch.js';
import { closeDraft, newDraftWithText, mergeDraft, mergeTargets, tabTitle, selectDraft, justSent } from '../drafts.js';
import { UserMessage, AssistantMessage, RetryDialog } from './ChatMessages.jsx';
import { dayLines } from './ChatTimes.jsx';
import { DraftComposer, PreviewDialog } from './DraftComposer.jsx';
import { ImageButton } from './NoteEditor.jsx';
import { MicButton } from './Recording.jsx';
import { canRecordHere } from '../microphone.js';
import { doubleClick, startRecording } from '../recorder.js';
import { saidIn, titledHere } from '../voicetitle.js';
import { useNoTouchPan } from '../touchpan.js';
import { useReplyGestures, useChatToolClass, ReplyMarkers } from '../replynotes.jsx';
import { noteTitles, useReplyTitles } from '../replylabel.js';
import { GoalIndicator, openGoalMenu } from './GoalTask.jsx';
import { holdClock, holdDuration, holdWaiting } from '../holdui.js';
import { openNotificationSettings } from './Notifications.jsx';
import { openCliVersion } from './Updates.jsx';
import { InUseNotice } from './InUseNotice.jsx';
import { ENVIRONMENT } from '../../shared/environment.js';
import { repoTypeName, useProjectInfo } from '../repotype.js';
import { QueuedMessages } from './QueuedMessages.jsx';
import { isNewConversation, startedId } from '../../shared/convid.js';
import { uploadBlock } from '../imageuploads.js';
import { IconChevronDown, IconChevronRight, IconMicrophone, IconStop, IconPlus, IconRefresh, IconGpt, IconClaude, IconShield, IconBolt, IconUndo, IconCheck, IconPin, IconClose, IconInfo,
  IconShieldPencil, IconShieldSparkle, IconShieldSlash, IconShieldCheck, IconClipboardPlan, IconWarning, IconPointer, IconTextCursor, IconRect } from './icons.jsx';
import { FULL_ACCESS, menuModes, modeKind, modeLabel, networkOn } from '../../shared/permission-modes.js';
import { can } from '../../shared/agentfeatures.js';
import { effectiveModel, findModel } from '../../shared/agentmodel.js';
import { ApprovalCard, ApprovalDock } from './Approval.jsx';
import { registerPromptSend } from '../promptsend.js';
import { registerPrompt, focusPromptAfterReply, isCatcher } from '../typefocus.js';
import { settingsNoticeVisible, interleaveNotes, permissionView, needsFullAccessConfirm } from '../agentsettings.js';
import { foldNotes, noteCounts } from '../chatfold.js';
import { AGENT_NAMES, NATIVE_NAMES } from '../agentnames.js';
import { AgentIcon } from './AgentIcon.jsx';
import { hint } from '../hint.js';
import { useStripGestures, revealSelected, useAnimatedTabs, animProps, edgeScroll } from '../tabstrip.js';
import { railTurns } from '../chatrail.js';


function timeAgo(ms) {
  if (!ms) return '';
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return t('just now');
  if (d < 3600) return t('{n} min ago', { n: Math.round(d / 60) });
  if (d < 86400) return t('{n} h ago', { n: Math.round(d / 3600) });
  return new Date(ms).toLocaleDateString(uiLocale());
}

/** Re-render every half minute while a usage-limit hold shows its relative time. */
function useMinuteTick(on) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [on]);
}

/**
 * The status line of a usage-limit hold, above the queue: when the queue
 * starts (the time opens this hold's notices) and Force send now; or, after
 * three rejected tries, that the queue is paused.
 */
function HoldLine({ agent, cKey, hold, queued }) {
  const [open, setOpen] = useState(false);
  useMinuteTick(true);
  const st = holdLineState(hold, queued);
  if (!st) return null;
  // Nothing waits: only that the agent is limited until the reset (no Force send, no start/finish notices).
  if (st.kind === 'limited') {
    return (
      <div class="hold-line limited" role="status" data-hold="limited">
        <span class="hold-text">{t('Usage limit reached · resets at {t}', { t: holdClock(hold.until) })}{' · '}{t('in {d}', { d: holdDuration(hold.until) })}</span>
      </div>
    );
  }
  const label = st.kind === 'paused'
    ? t('Paused after {n} rejected tries', { n: hold.rejections || 3 })
    : null;
  return (
    <div class={`hold-line ${st.kind === 'paused' ? 'paused' : ''}`} role="status" data-hold={st.kind}>
      {label ? <span class="hold-text">{label}</span> : (
        <span class="hold-text">
          <button class="linkish hold-time" data-action="hold-notices" aria-haspopup="dialog" aria-expanded={open} title={t('Notifications for this hold')} onClick={() => setOpen(!open)}>
            {queued === 1 ? t('1 message sends at {t}', { t: holdClock(hold.until) }) : t('{n} messages send at {t}', { n: queued, t: holdClock(hold.until) })}
          </button>
          {' · '}{t('in {d}', { d: holdDuration(hold.until) })}
        </span>
      )}
      <span class="spacer" />
      {queued > 0 && <button class="btn small" data-action="force-send" title={t('Send the queue now, for when the limit is already gone; if the agent is still limited, the message returns to the head of the queue')} onClick={() => forceSendQueue(agent, cKey)}>{t('Force send now')}</button>}
      <Popover open={open} onClose={() => setOpen(false)} className="hold-pop" width={300}>
        <div class="hold-pop-body">
          <label class="check"><input type="checkbox" role="switch" data-setting="notify-start" checked={hold.notifyStart !== false} onChange={(e) => setHoldNotices(agent, cKey, { notifyStart: e.currentTarget.checked })} /> {t('Notify me when it starts')}</label>
          <label class="check"><input type="checkbox" role="switch" data-setting="notify-finish" checked={hold.notifyFinish !== false} onChange={(e) => setHoldNotices(agent, cKey, { notifyFinish: e.currentTarget.checked })} /> {t('Notify me when it finishes')}</label>
          <div class="muted small">
            {t('Delivered through the channels enabled in Settings → Notifications.')}{' '}
            <button class="linkish" data-action="open-limit-settings" onClick={() => { setOpen(false); openNotificationSettings('usageLimit'); }}>{t('Open')}</button>
          </div>
        </div>
      </Popover>
    </div>
  );
}

/** The limit message in the chat: the same time as the status line, and how to let a run finish unattended. */
function LimitNotice({ agent, hold, queued }) {
  useMinuteTick(true);
  if (!holdLineState(hold, queued)) return null;
  return (
    <div class="limit-note" role="status" data-limit-note>
      <div>{hold.paused
        ? t('{a} refused the queued message {n} times in a row. The queue is paused; use Force send now when the limit is gone.', { a: AGENT_NAMES[agent], n: hold.rejections || 3 })
        : queued ? t('{a} reached its usage limit. The queue sends at {t} (in {d}).', { a: AGENT_NAMES[agent], t: holdClock(hold.until), d: holdDuration(hold.until) })
          : t('{a} reached its usage limit. It resets at {t} (in {d}).', { a: AGENT_NAMES[agent], t: holdClock(hold.until), d: holdDuration(hold.until) })}</div>
      <div class="muted small">{t('For runs that should finish unattended, choose Allow all (in sandbox) in the permission menu: requests that need approval wait for you.')}</div>
    </div>
  );
}

function Popover({ open, onClose, children, className = '', anchor = 'up', width: wanted = 320 }) {
  const marker = useRef();
  const popup = useRef();
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    if (!open) return;
    const parent = marker.current.parentElement;
    const place = () => {
      const box = parent.getBoundingClientRect();
      const width = Math.min(window.innerWidth - 16, className === 'sessions-pop' ? Math.max(260, box.width) : wanted);
      const spaceAbove = box.top - 12;
      const spaceBelow = window.innerHeight - box.bottom - 12;
      const above = anchor === 'up' ? spaceAbove >= 120 || spaceAbove > spaceBelow : spaceBelow < 120 && spaceAbove > spaceBelow;
      setPosition({
        width, minWidth: 0, left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)),
        top: above ? 'auto' : box.bottom + 4, bottom: above ? window.innerHeight - box.top + 4 : 'auto',
        maxHeight: Math.max(40, Math.min(480, above ? spaceAbove : spaceBelow)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(parent);
    const scroll = (e) => { if (!popup.current?.contains(e.target)) place(); };
    window.addEventListener('resize', place);
    document.addEventListener('scroll', scroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', scroll, true);
    };
  }, [open, anchor, className, wanted]);
  useEffect(() => {
    if (!open) return;
    const outside = (e) => {
      if (e.target.closest && e.target.closest('.context-menu')) return; // a row's context menu belongs to the popover
      if (!popup.current?.contains(e.target) && !marker.current?.parentElement.contains(e.target)) onClose();
    };
    const escape = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, onClose]);
  return <><span hidden ref={marker} />{open && position && createPortal(
    <div ref={popup} class={`popover chat-popup ${className}`} style={position}>{children}</div>, document.body
  )}</>;
}

/** The chat's three tools (update36): what each does on the agent's replies; separate from the document area's. */
const CHAT_TOOL_LIST = [
  { id: 'normal', label: () => t('Pointer'), Icon: IconPointer, tip: () => t('Pointer (chat): read and select text in the agent’s replies; the Note gestures keep working. Separate from the document area’s tools.') },
  { id: 'text', label: () => t('Text Note'), Icon: IconTextCursor, tip: () => t('Text Note (chat): drag over a reply to quote it, click to mark a point. Separate from the document area’s tools.') },
  { id: 'rect', label: () => t('Rectangle Note'), Icon: IconRect, tip: () => t('Rectangle Note (chat): drag a box over a reply to quote the text inside it, click to mark a point. Separate from the document area’s tools.') },
];

/**
 * The chat's own tool (update36): one small icon in the composer's bottom row
 * showing the current tool (with its pin when pinned). Open, it is a row of
 * three square buttons like the document's (update37): the current one
 * pressed, the pin in the corner, right-click (Control-click on macOS) to
 * select and pin. A click on the icon opens the row and leaves it open; a
 * tool click selects and closes it; the icon again, a click outside or Esc
 * closes it. Press, drag, release: pressing the icon opens the row at once,
 * moving onto a button highlights it, releasing there selects it (on its pin:
 * toggles the pin), releasing anywhere else closes it unchanged. Kept per
 * conversation tab.
 */
function ChatToolButton({ agent, sessionId }) {
  const tool = useStore((s) => chatTool(s, agent, sessionId).tool);
  const pinnedTool = useStore((s) => chatTool(s, agent, sessionId).pinnedTool);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(null); // the button under a press-drag: { id, pin }
  const press = useRef(null); // { x, y, wasOpen, moved }
  const cur = CHAT_TOOL_LIST.find((x) => x.id === tool) || CHAT_TOOL_LIST[0];
  const pin = (id) => { pinChatTool(agent, sessionId, id); setOpen(false); };
  const choose = (id) => { selectChatTool(agent, sessionId, id); setOpen(false); };
  // Leaving the conversation tab (or closing the panel): a temporary tool gives way to the pinned one, as a document tab's does.
  useEffect(() => () => chatToolActionDone(agent, sessionId), [agent, sessionId]);
  /** The row's button at a point: { id, pin } or null. */
  const targetAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const b = el && el.closest && el.closest('.chat-tool-menu [data-tool], .chat-tool-menu [data-pin-tool]');
    if (!b) return null;
    return b.dataset.pinTool ? { id: b.dataset.pinTool, pin: true } : { id: b.dataset.tool, pin: false };
  };
  const onPointerDown = (e) => {
    if (e.button !== 0 || (isMac && e.ctrlKey)) return;
    e.preventDefault(); // the composer keeps the focus; no text selection while dragging
    press.current = { x: e.clientX, y: e.clientY, wasOpen: open, moved: false };
    setOver(null);
    setOpen(true);
    const move = (ev) => {
      const p = press.current;
      if (!p) return;
      if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 4) p.moved = true;
      const tgt = targetAt(ev.clientX, ev.clientY);
      setOver((o) => (o && tgt && o.id === tgt.id && o.pin === tgt.pin ? o : tgt));
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      const p = press.current;
      press.current = null;
      setOver(null);
      if (!p) return;
      const tgt = targetAt(ev.clientX, ev.clientY);
      if (tgt && tgt.pin) { togglePinChatTool(agent, sessionId, tgt.id); setOpen(false); return; }
      if (tgt) { choose(tgt.id); return; }
      const onIcon = ev.target && ev.target.closest && ev.target.closest('[data-action=chat-tool]');
      // A click on the icon: opens the row and leaves it open, or closes an open one.
      if (onIcon && !p.moved) { setOpen(!p.wasOpen); return; }
      setOpen(false);
    };
    const cancel = () => { press.current = null; setOver(null); up({ clientX: -1, clientY: -1, target: null }); };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
  };
  return (
    <div class="picker chat-tool">
      <button class={`picker-btn chat-tool-btn ${tool !== 'normal' ? 'on' : ''}`} data-action="chat-tool" data-tool={tool} data-pinned={pinnedTool === tool ? 'true' : undefined}
        aria-haspopup="true" aria-expanded={open} aria-label={t('Chat tool: {t}', { t: cur.label() })}
        {...hint(`${cur.tip()}\n${t('Click: choose the chat’s tool')}\n${t('Press, drag to a tool and release: choose it at once')}`)}
        onPointerDown={onPointerDown}
        // The keyboard (Enter, Space): the pointer is handled above.
        onClick={(e) => { if (e.detail === 0) setOpen(!open); }}>
        <cur.Icon size={15} />
        {pinnedTool === tool && <span class="chat-tool-pin" aria-hidden="true"><IconPin size={8} filled /></span>}
      </button>
      <Popover open={open} onClose={() => { if (!press.current) setOpen(false); }} className="chat-tool-menu" width={124}>
        <div class="chat-tool-buttons" role="toolbar" aria-label={t('Chat tool')}>
          {CHAT_TOOL_LIST.map((x) => {
            const pinned = pinnedTool === x.id;
            const hot = over && over.id === x.id;
            return (
              <span key={x.id} class={`tool-wrap ${pinned ? 'is-pinned' : ''} ${hot ? 'hot' : ''}`}>
                <button class={`tb-btn ${tool === x.id ? 'on' : ''} ${hot && !over.pin ? 'drag-over' : ''}`} aria-pressed={tool === x.id} data-tool={x.id} data-pinned={pinned ? 'true' : undefined}
                  aria-label={x.label()} {...hint(`${x.tip()}\n${t('Right-click: select and pin this tool')}`)}
                  onClick={(e) => { if (isMac && e.ctrlKey) { e.preventDefault(); pin(x.id); return; } choose(x.id); }}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); pin(x.id); }}>
                  <x.Icon size={16} />
                </button>
                <button class={`tool-pin ${pinned ? 'on' : ''} ${hot && over.pin ? 'drag-over' : ''}`} data-action="pin-chat-tool" data-pin-tool={x.id} aria-pressed={pinned}
                  title={pinned ? t('Unpin {t}', { t: x.label() }) : t('Pin {t}', { t: x.label() })} aria-label={pinned ? t('Unpin {t}', { t: x.label() }) : t('Pin {t}', { t: x.label() })}
                  onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); togglePinChatTool(agent, sessionId, x.id); }}>
                  <IconPin size={10} filled={pinned} />
                </button>
              </span>
            );
          })}
        </div>
      </Popover>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pickers.

const EFFORT_LABELS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };
/** An effort's name: WebAiTeX's for the usual levels, else the CLI's own (Antigravity names its levels), else the value. */
export const effortLabel = (e, entry) => (e ? (EFFORT_LABELS[e] ? t(EFFORT_LABELS[e]) : (entry && entry.effortNames && entry.effortNames[e]) || t(e.charAt(0).toUpperCase() + e.slice(1))) : t('Default effort'));

/** "1.5x speed" → "1.5×" (the native multiplier, when the CLI states one). */
const speedFactor = (tier) => { const m = /(\d+(?:\.\d+)?)\s*x\b/i.exec((tier && (tier.description || tier.name)) || ''); return m ? `${m[1]}×` : null; };


/**
 * What the next request will use: the user's settings for this conversation,
 * else what the running native session reported, else the CLI's defaults.
 */
export function resolveAgentSettings(agent, caps, settings, native) {
  const { models, modelId, entry } = effectiveModel(agent, caps, settings, native);
  const nd = ((caps && caps[agent]) || {}).nativeDefaults || {};
  const nat = settings.useDefaults ? {} : native || {};
  const modelName = (entry && entry.displayName) || (!settings.model && nd.modelName) || modelId || t('Follow CLI default');
  const efforts = entry ? entry.efforts || [] : [];
  let effort = settings.effort || null;
  if (!effort && !settings.model) effort = nat.effort || nd.effort || null;
  if (!effort && entry && entry.defaultEffort) effort = entry.defaultEffort;
  const speeds = entry ? entry.speeds || [] : [];
  const speed = settings.speed || nat.speed || nd.speed || 'standard';
  const tier = speeds.find((x) => x.id === speed) || null;
  return { models, entry, modelId, modelName, efforts, effort, speeds, speed, tier, fast: speed !== 'standard' && speed !== 'default' };
}

const speedText = (r) => (r.fast ? `${t(r.tier ? r.tier.name : 'Fast')}${r.tier && r.tier.description ? ` (${r.tier.description})` : ''}` : t('Standard'));

function EffortSlider({ efforts, value, onChange, agent, entry }) {
  const track = useRef();
  const [drag, setDrag] = useState(null);
  const n = efforts.length;
  const idx = drag != null ? drag : efforts.indexOf(value);
  const pos = (i) => (n > 1 ? (i / (n - 1)) * 100 : 50);
  const at = (clientX) => {
    const b = track.current.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - b.left - 14) / Math.max(1, b.width - 28)));
    return Math.round(f * (n - 1));
  };
  if (!n) return <div class="effort-slider empty muted small">{t('This model has no effort levels.')}</div>;
  return (
    <div class={`effort-slider agent-${agent}`} ref={track} role="slider" tabIndex={0} aria-label={t('Reasoning effort')}
      aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={idx < 0 ? undefined : idx} aria-valuetext={effortLabel(efforts[idx], entry)}
      onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag(at(e.clientX)); }}
      onPointerMove={(e) => { if (drag != null && e.currentTarget.hasPointerCapture(e.pointerId)) setDrag(at(e.clientX)); }}
      onPointerUp={(e) => { if (drag == null) return; const i = at(e.clientX); setDrag(null); if (efforts[i] !== value) onChange(efforts[i]); }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const i = Math.min(n - 1, Math.max(0, (idx < 0 ? 0 : idx) + d));
        if (efforts[i] !== value) onChange(efforts[i]);
      }}>
      <div class="effort-rail">
        <div class="effort-fill" style={{ width: idx < 0 ? '0' : `calc(${pos(idx)}% * (100% - 28px) / 100% + 14px)` }} />
        {efforts.map((e, i) => <span key={e} class={`effort-tick ${i <= idx ? 'in' : ''}`} style={{ left: `calc(14px + (100% - 28px) * ${pos(i) / 100})` }} title={effortLabel(e, entry)} />)}
        {idx >= 0 && <span class="effort-thumb" style={{ left: `calc(14px + (100% - 28px) * ${pos(idx) / 100})` }} />}
      </div>
    </div>
  );
}

function ModelSelector({ agent, sessionId }) {
  const caps = useStore((s) => s.caps);
  const own = useStore((s) => (s.agentSettings || {})[chatKey(agent, sessionId)]);
  useStore((s) => JSON.stringify(((s.settings || {}).agentDefaults || {})[agent] || {})); // re-render when defaults change
  const native = useStore((s) => ((s.chats || {})[chatKey(agent, sessionId)] || {}).native || null);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(false);
  const settings = own || agentSettingsFor(agent, sessionId);
  const r = resolveAgentSettings(agent, caps, settings, native);
  const label = `${r.modelName} · ${effortLabel(r.effort, r.entry)}`;
  const speedLabel = t('Speed: {s}', { s: speedText(r) });
  const c = (caps && caps[agent]) || {};
  const nd = c.nativeDefaults || {};
  const chooseModel = (m) => {
    const patch = { model: m ? m.id : null };
    const efforts = m ? m.efforts || [] : (findModel(r.models, nd.model) || {}).efforts || [];
    // Keep the level when the new model has it; otherwise the model's default.
    patch.effort = settings.effort && efforts.includes(settings.effort) ? settings.effort : null;
    const speeds = m ? m.speeds || [] : (findModel(r.models, nd.model) || {}).speeds || [];
    if (settings.speed && settings.speed !== 'standard' && !speeds.some((x) => x.id === settings.speed)) patch.speed = null;
    setAgentSettings(agent, sessionId, patch);
    setList(false);
  };
  const toggleSpeed = () => {
    if (!r.speeds.length) return;
    // Standard → each native tier in turn → Standard.
    const order = ['standard', ...r.speeds.map((x) => x.id)];
    const next = order[(order.indexOf(r.fast ? r.speed : 'standard') + 1) % order.length];
    setAgentSettings(agent, sessionId, { speed: next });
  };
  const factor = r.fast ? speedFactor(r.tier) : null;
  return (
    <div class="picker model-picker">
      <button class={`picker-btn model-btn agent-${agent}`} {...hint(`${label} · ${speedLabel}\n${clickTip(t('open model, effort and speed settings'), t('open the full model list'))}`)} aria-label={t('Model: {m}, effort: {e}, {s}', { m: r.modelName, e: effortLabel(r.effort, r.entry), s: speedLabel })} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { setOpen(!open); setList(false); if (!open) refreshModels(agent); }}
        onContextMenu={(e) => { e.preventDefault(); setOpen(true); setList(true); refreshModels(agent); }}>
        <span class="ellipsis">{label} ·</span>
        <span class={`speed-mark ${r.fast ? 'on' : 'off'}`} title={speedLabel}><IconBolt size={14} filled={r.fast} /><span class="sr-only">{speedLabel}</span></span>
        <IconChevronDown size={12} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className={`model-pop agent-${agent}`} width={340}>
        {!list ? (
          <div class="model-compact" role="dialog" aria-label={t('Model settings')}>
            <div class="model-top">
              <button class={`speed-toggle ${r.fast ? 'on' : ''}`} disabled={!r.speeds.length} aria-pressed={r.fast}
                title={r.speeds.length ? speedLabel : t('This model offers only standard speed')} aria-label={speedLabel} onClick={toggleSpeed}>
                <IconBolt size={22} filled={r.fast} />
                <span class="speed-caption">{r.fast ? (factor || t(r.tier ? r.tier.name : 'Fast')) : (r.speeds.length ? t('Standard') : '')}</span>
              </button>
              <div class="model-center">
                <div class="effort-name">{effortLabel(r.effort, r.entry)}</div>
                <button class="model-name" title={t('Choose a model')} onClick={() => setList(true)} aria-haspopup="listbox">{r.modelName} <IconChevronRight size={14} /></button>
              </div>
              <button class="set-default" title={t('Restore the model, effort and speed set in Agent defaults')} onClick={() => restoreAgentDefaults(agent, sessionId)}>
                <IconUndo size={16} /> {t('Set default')}
              </button>
            </div>
            <EffortSlider agent={agent} entry={r.entry} efforts={r.efforts} value={r.effort} onChange={(e) => setAgentSettings(agent, sessionId, { effort: e })} />
            <div class="model-foot muted small">
              {[settings.model ? null : t('model: CLI default'), settings.effort ? null : t('effort: CLI default'), settings.speed ? null : t('speed: CLI default')].filter(Boolean).join(' · ')}
            </div>
          </div>
        ) : (
          <div class="model-list-view">
            <div class="pop-title"><button class="linkish" onClick={() => setList(false)}>‹ {t('Back')}</button><span>{t('Model')}</span>{!getState().mobile && <button class="linkish cli-version-link" data-action="open-cli-version" onClick={() => { setOpen(false); openCliVersion(agent); }}>{t('CLI version')}</button>}</div>
            {c.error && r.models.length > 0 && (
              <div class="model-list-stale muted small" data-models-stale>{t('The model list could not be refreshed; this is the previous list.')} <button class="linkish" onClick={() => refreshModels(agent)}>{t('Retry')}</button></div>
            )}
            <div class="model-list" role="listbox" aria-label={t('Model')}>
              <button role="option" aria-selected={!settings.model} class={`pop-item ${!settings.model ? 'sel' : ''}`} onClick={() => chooseModel(null)}>
                <span class="menu-check">{!settings.model && <IconCheck size={14} />}</span>{t('Use CLI default')}{nd.modelName ? <span class="muted small"> ({nd.modelName})</span> : ''}
              </button>
              {r.models.map((m) => (
                <button key={m.id} role="option" aria-selected={settings.model === m.id} class={`pop-item ${settings.model === m.id ? 'sel' : ''}`} title={m.description} onClick={() => chooseModel(m)}>
                  <span class="menu-check">{settings.model === m.id && <IconCheck size={14} />}</span>{m.displayName}<span class="muted small"> {m.description ? `— ${m.description}` : ''}</span>
                </button>
              ))}
              {!r.models.length && <div class="muted small pad">{c.error ? c.error : t('Loading models…')}</div>}
            </div>
          </div>
        )}
      </Popover>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The chat's permission mode: one menu, opened from the composer's icon or
// from a permission card's "Chat permissions" trigger. Both change the same
// per-conversation setting (shared/permission-modes.js lists the modes).

const MODE_ICONS = { ask: IconShield, acceptEdits: IconShieldPencil, auto: IconShieldSparkle, plan: IconClipboardPlan, deny: IconShieldSlash, allow: IconShieldCheck, full: IconWarning };

/** The icon of a permission mode: gray, Allow all amber, Full access red, Plan in its own color. */
export function ModeIcon({ kind, size = 17 }) {
  const I = MODE_ICONS[kind] || IconShield;
  return <I size={size} class={`mode-icon mode-${kind}`} />;
}

/** One line explaining how a level works. */
function levelHelp(agent, level) {
  if (level === 'allow') {
    if (agent === 'antigravity') return t('Antigravity runs in its own sandbox (agy acp --sandbox), in its Auto mode or, where that isn’t offered, in Accept edits, and WebAiTeX approves what it still asks. Where this system can’t provide that sandbox, the flag has no effect.');
    return agent === 'codex'
      ? t('Codex stays in its workspace-write sandbox and WebAiTeX approves every request without asking. Codex’s requests are mostly sandbox escalations, so an approved command runs outside the sandbox.')
      : t('Claude Code stays in WebAiTeX’s sandbox (it writes only inside this folder) and its tool requests are approved without asking.');
  }
  if (level === 'full') return t('No sandbox at all: the agent can read and write anything this account can. From the next turn.');
  if (level === 'deny') {
    if (agent === 'antigravity') return t('WebAiTeX denies every request of Antigravity without asking; what its own permission rules allow still runs. Open requests are denied.');
    return agent === 'codex'
      ? t('Codex never asks: anything that needs approval fails and goes back to Codex. Requests still open in this turn are denied.')
      : t('Anything your Claude Code settings do not already allow is denied without asking. Open requests are denied.');
  }
  return '';
}

const ALLOW_ALL_UNAVAILABLE = {
  'no-sandbox': 'Unavailable: WebAiTeX’s sandbox (bubblewrap) is not available on this server.',
  policy: 'Unavailable: a Claude Code policy turns off bypassPermissions.',
};

const modeText = (agent, value) => t(modeLabel(agent, value));

/** The label of the selected mode: its own, or the native session setting with its value. */
function selectedText(agent, view) {
  if (view.selected) return modeText(agent, view.selected);
  return view.nativeMode ? `${t('Native session setting')} (${modeText(agent, view.nativeMode)})` : t('Native session setting');
}

function CheckItem({ on, onClick, children, role = 'menuitemradio', disabled = false, title }) {
  return <button role={role} aria-checked={on} disabled={disabled} title={title} class={`pop-item check-item ${on ? 'sel' : ''}`} onClick={onClick}><span class="menu-check">{on && <IconCheck size={14} />}</span><span class="check-body">{children}</span></button>;
}

function NetworkSwitch({ agent, settings, selected, workMode, onChange }) {
  const on = networkOn(settings, agent);
  const key = agent === 'codex' ? 'networkAccess' : 'webTools';
  const na = agent === 'codex' && selected === FULL_ACCESS;
  const note = agent === 'codex'
    ? (na ? t('Not applicable: Full access always has network access.') : workMode === 'plan' ? t('Plan’s read-only sandbox stays offline either way.') : t('Codex’s sandbox may use the network. Applies from the next turn.'))
    : t('Turning this off only disables these two tools. Shell commands can still reach the network: Claude Code itself needs it for its API calls. Applies from the next turn.');
  return (
    <label class={`pop-item switch-item ${na ? 'na' : ''}`} data-network={key}>
      <input type="checkbox" role="switch" checked={na || on} disabled={na} onChange={() => onChange({ [key]: !on })} />
      <span class="check-body">{t(agent === 'codex' ? 'Allow network access' : 'Web tools (WebFetch, WebSearch)')}<span class="perm-help muted small">{note}</span></span>
    </label>
  );
}

function PermissionsMenu({ agent, sessionId, variant = 'composer' }) {
  const caps = useStore((s) => s.caps);
  const own = useStore((s) => (s.agentSettings || {})[chatKey(agent, sessionId)]);
  const chat = useStore((s) => (s.chats || {})[chatKey(agent, sessionId)] || null);
  const sandbox = useStore((s) => (s.serverInfo || {}).sandbox || null);
  const folder = useStore((s) => (s.repo ? s.repo.path : ''));
  const [open, setOpen] = useState(false);
  const settings = own || agentSettingsFor(agent, sessionId);
  const view = permissionView(agent, settings, chat, caps);
  const { selected, workMode } = view;
  const native = (caps && caps[agent] && caps[agent].permissionModes) || [];
  const modes = menuModes(agent, native);
  const allowAll = agent === 'claude' ? (caps && caps.claude && caps.claude.allowAll) || 'ok' : 'ok';
  const setMode = (patch) => setAgentSettings(agent, sessionId, patch);
  const choose = async (value) => {
    setOpen(false);
    const keep = agent === 'codex' ? { workMode } : {};
    if (needsFullAccessConfirm(settings, value)) {
      const ok = await confirmDialog(t('Full access (no sandbox)'), t('With Full access the agent runs without any sandbox. It can change files anywhere in this account, including WebAiTeX’s own settings, its service (restarting it ends this session) and ~/.claude. It applies to this conversation only, from its next turn.'), { okLabel: t('Allow full access') });
      if (ok !== true) return;
      setMode({ ...keep, permissionMode: value, fullAccessConfirmed: true });
      return;
    }
    setMode({ ...keep, permissionMode: value });
  };
  const title = agent === 'codex' ? t('Work mode and execution approval') : t('Permission mode');
  const summary = agent === 'codex' ? `${t(workMode === 'plan' ? 'Plan' : 'Default')} · ${selectedText(agent, view)}` : selectedText(agent, view);
  const pendingText = view.pending ? t('This turn: {a}. From the next turn: {b}.', { a: modeText(agent, view.active), b: modeText(agent, selected) }) : '';
  const tip = `${title}: ${summary}${pendingText ? `\n${pendingText}` : ''}`;
  const items = modes.map((m) => {
    const unavailable = agent === 'claude' && (m.level === 'allow' || m.level === 'full') && allowAll !== 'ok' && (m.level === 'allow' || allowAll === 'policy');
    return (
      <CheckItem key={m.value} on={selected === m.value} disabled={unavailable} title={unavailable ? t(ALLOW_ALL_UNAVAILABLE[allowAll]) : undefined} onClick={() => choose(m.value)}>
        <span class="mode-line"><ModeIcon kind={m.kind} size={14} />{t(m.label)}<span class="muted small"> {m.hint}</span></span>
        {m.level && <span class="perm-help muted small">{unavailable ? t(ALLOW_ALL_UNAVAILABLE[allowAll]) : levelHelp(agent, m.level)}</span>}
      </CheckItem>
    );
  });
  const nativeItem = (
    <CheckItem on={!selected} onClick={() => choose(null)}>
      <span class="mode-line"><ModeIcon kind={modeKind(agent, view.nativeMode)} size={14} />{t('Native session setting')}{view.nativeMode ? <span class="muted small"> ({view.nativeMode})</span> : ''}</span>
    </CheckItem>
  );
  return (
    <div class={`picker perm-picker ${variant}`}>
      {variant === 'card'
        ? <button class="btn chat-perm-btn" data-action="chat-permissions" title={tip} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Chat permissions')} <IconChevronDown size={12} /></button>
        : (
          <button class={`btn icon shield-btn mode-${view.kind} ${selected || workMode === 'plan' ? 'on' : ''} ${view.kind === 'plan' ? 'plan-on' : ''}`} data-mode-kind={view.kind} title={tip} aria-label={tip}
            aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ModeIcon kind={view.kind} />
          </button>
        )}
      <Popover open={open} onClose={() => setOpen(false)} className={`perm-pop agent-${agent}`} width={360}>
        <div role="menu" aria-label={title}>
          {agent === 'codex' && <>
            <div class="pop-title">{t('Working mode')}</div>
            <div class="perm-row">
              {['default', 'plan'].map((m) => <CheckItem key={m} on={workMode === m} onClick={() => setMode({ workMode: m, permissionMode: selected })}>{t(m === 'plan' ? 'Plan' : 'Default')}</CheckItem>)}
            </div>
            <div class="pop-sep" />
          </>}
          <div class="pop-title">{agent === 'codex' ? t('Execution approval') : t('Permission mode')}</div>
          {pendingText && <div class="perm-pending small" role="status">{pendingText}</div>}
          <div class="perm-list">
            {nativeItem}
            {items}
          </div>
          {can(agent, 'network') && <><div class="pop-sep" />
            <NetworkSwitch agent={agent} settings={settings} selected={selected} workMode={workMode} onChange={setMode} /></>}
          <div class="muted small pad perm-note">
            {t('These settings apply to this conversation only.')}{' '}
            {agent === 'antigravity'
              ? <>{t('Modes offered by the installed Antigravity CLI. It works in {f} under its own permission rules (~/.gemini/antigravity-cli/settings.json).', { f: folder })}{' '}{t('Permission requests appear in this chat for you to allow or deny.')}</>
              : agent === 'codex'
              ? <>{workMode === 'plan'
                ? t('Plan: Codex plans without editing. WebAiTeX runs the turn in Codex’s read-only sandbox under every approval policy.')
                : t('Default: Codex runs in its workspace-write sandbox. It can write only inside {f} and a private temporary directory.', { f: folder })}
                {' '}{t('Execution approval decides when Codex asks you before it runs a command or makes a change outside the sandbox; requests appear in this chat.')}</>
              : <>{t('Modes supported by the installed Claude Code CLI, passed as --permission-mode.')}{' '}
                {sandbox && sandbox.claude === 'bubblewrap'
                  ? t('WebAiTeX runs Claude Code in a bubblewrap sandbox: it can write only inside {f}, its own state directories and a private temporary directory, except in Full access.', { f: folder })
                  : t('No sandbox is available on this server: the permission mode is the only limit on what Claude Code may do.')}
                {' '}{t('Permission requests appear in this chat for you to allow or deny.')}</>}
          </div>
        </div>
      </Popover>
    </div>
  );
}

/** A line in the chat: a request WebAiTeX answered on the conversation's behalf, or a mode it could not use. */
function AutoNote({ agent, note }) {
  if (note.type === 'permission_error') {
    const why = ALLOW_ALL_UNAVAILABLE[note.reason] ? t(ALLOW_ALL_UNAVAILABLE[note.reason]) : note.reason;
    return <div class="msg-note-line auto-note error" data-note={note.id}>{t('Could not switch to {m}: {e} In effect: {x}.', { m: modeText(agent, note.mode), e: why, x: note.effective ? modeText(agent, note.effective) : t('Native session setting') })}</div>;
  }
  const label = t(note.decision === 'allow' ? 'Allowed automatically: {tool} · {mode}' : 'Denied automatically: {tool} · {mode}', { tool: t(note.tool || ''), mode: modeText(agent, note.mode) });
  return <div class={`msg-note-line auto-note ${note.decision}`} data-note={note.id}>{label}</div>;
}

/** Automatic answers in a row: one collapsed summary with the counts and the mode; a click shows each line. */
function AutoNotes({ agent, notes }) {
  const { allowed, denied } = noteCounts(notes);
  const text = [allowed && t('Allowed automatically ({n})', { n: allowed }), denied && t('Denied automatically ({n})', { n: denied }), modeText(agent, notes[0].mode)].filter(Boolean).join(' · ');
  return (
    <details class="auto-notes">
      <summary class="msg-note-line">{text}</summary>
      {notes.map((n) => <AutoNote key={n.id} agent={agent} note={n} />)}
    </details>
  );
}

/**
 * The empty conversation's settings, shown in the input's placeholder below
 * its first line: the values this conversation will use, so they can be set
 * before the first message. Not interactive; the input's description.
 */
function SettingsHint({ agent, sessionId, chat }) {
  const caps = useStore((s) => s.caps);
  const own = useStore((s) => (s.agentSettings || {})[chatKey(agent, sessionId)]);
  useStore((s) => JSON.stringify(((s.settings || {}).agentDefaults || {})[agent] || {}));
  const settings = own || agentSettingsFor(agent, sessionId);
  const r = resolveAgentSettings(agent, caps, settings, chat && chat.native);
  const view = permissionView(agent, settings, chat, caps);
  const speedLabel = t('Speed: {s}', { s: speedText(r) });
  const net = networkOn(settings, agent);
  const netText = !can(agent, 'network') ? null : agent === 'codex'
    ? (view.selected === FULL_ACCESS ? t('Network access: on (Full access)') : view.workMode === 'plan' ? t('Network access: off (Plan is read-only)') : net ? t('Network access: on') : t('Network access: off'))
    : (net ? t('Web tools: on') : t('Web tools: off'));
  const permission = agent === 'codex' ? `${t(view.workMode === 'plan' ? 'Plan' : 'Default')} · ${selectedText(agent, view)}` : selectedText(agent, view);
  return (
    <>
      <span class="settings-hint-line" data-row="settings">{r.modelName} · {effortLabel(r.effort, r.entry)} · <span class={`speed-mark ${r.fast ? 'on' : 'off'}`}><IconBolt size={12} filled={r.fast} /><span class="sr-only">{speedLabel}</span></span> · {permission}{netText ? ` · ${netText}` : ''}</span>
      <span class="settings-hint-foot">{t('These settings apply to this conversation only.')}</span>
    </>
  );
}
// ---------------------------------------------------------------------------
// Conversation titles: the same presentation in the title bar, the history
// and the recent list. The title truncates with an ellipsis (full text in a
// 400 ms tooltip); a small floating pin sits in reserved space: filled when
// pinned, an outline on hover otherwise. Clicking the pin toggles it.

/** How long a single click on a list row waits for a possible double-click. */
export const CONFIRM_CLICK_MS = 260;

function InlineRename({ value, onDone }) {
  const ref = useRef();
  const done = useRef(false);
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.select(); } }, []);
  const finish = (v) => { if (done.current) return; done.current = true; onDone(v); };
  return (
    <input ref={ref} class="conv-rename" value={value} aria-label={t('Rename conversation')}
      onClick={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); }
        if (e.key === 'Escape') { e.preventDefault(); finish(null); }
      }}
      onBlur={(e) => finish(e.currentTarget.value)} />
  );
}

function ConvTitle({ s, editing = false, onRename, onPin, pinnable = true }) {
  const title = (s && s.title) || '';
  return (
    <span class={`conv-title ${s && s.pinned ? 'pinned' : ''}`}>
      {editing
        ? <InlineRename value={title} onDone={onRename} />
        : <span class="conv-title-text" data-tip={title}>{title}</span>}
      {pinnable && (
        <button type="button" class={`conv-pin ${s.pinned ? 'on' : ''}`} data-action="pin" aria-pressed={!!s.pinned}
          title={s.pinned ? t('Unpin') : t('Pin')} aria-label={s.pinned ? t('Unpin') : t('Pin')}
          onPointerDown={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onPin(); }}>
          <IconPin size={11} filled={!!s.pinned} />
        </button>
      )}
    </span>
  );
}

/** Pinned first, then by most recent activity. */
export function sortConversations(list) {
  return [...list].sort((a, b) => ((b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)) || ((Date.parse(b.updatedAt) || b.updatedAt || 0) - (Date.parse(a.updatedAt) || a.updatedAt || 0)));
}

/** A row of the history or the recent list: a confirmed single click opens it, a double-click renames it in place. */
function SessionRow({ s, agent, selected, detail, editing, onOpen, onEdit, onRename, onPin, onMenu }) {
  const running = useStore((st) => !!((st.chats || {})[`${agent}:${s.id}`] || {}).running || !!(st.runningSessions || {})[`${agent}:${s.id}`]);
  const timer = useRef(null);
  const editingNow = useRef(editing);
  editingNow.current = editing;
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div role="button" tabIndex={0} class={`session-item ${selected ? 'sel' : ''} ${s.pinned ? 'pinned' : ''}`} data-session={s.id} data-id={s.id}
      {...hint(clickTip(t('continue this conversation'), t('pin, rename, copy the resume command, open its repository or hide it')))}
      onContextMenu={onMenu}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(); } if (e.key === 'F2') { e.preventDefault(); onEdit(); } }}
      // The second press of a double-click cancels the pending open at once, and
      // a row being renamed never opens, whatever the order of late events.
      onMouseDown={(e) => { if (e.detail > 1) clearTimeout(timer.current); }}
      onClick={(e) => {
        if (editing || e.detail > 1) return;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { if (!editingNow.current) onOpen(); }, CONFIRM_CLICK_MS);
      }}
      onDblClick={(e) => { e.preventDefault(); clearTimeout(timer.current); onEdit(); }}>
      {running && <span class={`run-dot agent-${agent}`} data-running aria-label={t('Running')} />}
      <ConvTitle s={s} editing={editing} onRename={onRename} onPin={onPin} />
      <span class="muted small session-detail">{detail}</span>
    </div>
  );
}

/** The model of a reply without its own record: the request's model, else the conversation's current one. */
export function replyModel(msgs, k, chat) {
  for (let i = k - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m.role !== 'user') continue;
    const model = (m.details && m.details.model) || (m.params && m.params.model);
    if (model && !/^\(/.test(model)) return model;
    break;
  }
  return (chat.native && chat.native.model) || null;
}


/**
 * The agent's conversation tabs (update28, update29): the only row at the top
 * of the panel, with ＋ fixed on its right. The conversations opened in this
 * repository, in the order opened, and a "New conversation" tab at the end
 * while no conversation is shown. A click shows one, × or a middle click
 * closes it (the conversation stays), a double-click or F2 renames it, a
 * right-click opens the conversation menu, the mouse drags it to another
 * place (update46); a pin shows on a pinned one and
 * the running dot on a running one. The tabs share the row's width equally
 * (CSS) and it scrolls when they no longer fit; the shown tab scrolls into view. Wheel and trackpad
 * gestures, the arrow keys and the animations are the draft tabs'
 * (web/tabstrip.js).
 */
function ConvTabs({ agent, sessionId, infoOf, editing, onEdit, onRename, onMenu, onNew, railSlot }) {
  const row = useStore((s) => convTabRow(s, agent));
  const info = useStore((s) => JSON.stringify(row.map((id) => (id === 'new'
    ? { title: t('New conversation') }
    : { ...infoOf(id, s), underWay: isNewConversation(id) && underWay((s.chats || {})[chatKey(agent, id)]), running: !!((s.chats || {})[chatKey(agent, id)] || {}).running || !!(s.runningSessions || {})[`${agent}:${id}`] }))));
  const list = JSON.parse(info);
  const strip = useRef();
  const items = row.map((id, i) => ({ id, ...list[i] }));
  const { list: anim } = useAnimatedTabs(items, (x) => x.id, strip);
  const selected = sessionId || 'new';
  const step = (dir) => stepConversationTab(dir, agent);
  useStripGestures(strip, step, [agent]);
  // Dragging a tab: a gap shows where it goes; the blank new conversation stays last.
  const [drag, setDrag] = useState(null); // { id, before: undefined (not over the row) | id | null: at the end }
  const [edges] = useState(() => edgeScroll(strip));
  const dragEnd = () => { edges.stop(); setDrag(null); };
  const onDragOver = (e) => {
    if (!drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    edges.at(e.clientX);
    const el = e.target.closest?.('.conv-tab[data-conv-tab]');
    let before = null;
    if (el) {
      const r = el.getBoundingClientRect();
      const id = el.dataset.convTab;
      before = e.clientX > r.left + r.width / 2 ? row[row.indexOf(id) + 1] || null : id;
    } else if (drag.before !== undefined) before = drag.before; // (over the gap itself)
    if (before !== drag.before) setDrag({ ...drag, before });
  };
  const onDrop = (e) => {
    if (!drag) return;
    e.preventDefault();
    if (drag.before !== undefined) moveConversationTab(agent, drag.id, drag.before);
    dragEnd();
  };
  useEffect(() => { requestAnimationFrame(() => revealSelected(strip.current)); }, [selected, row.length]);
  const close = (id) => {
    if (id !== 'new') { closeConversationTab(agent, id); return; }
    const ids = row.filter((x) => x !== 'new');
    if (ids.length) selectConversation(agent, null, ids[ids.length - 1]);
  };
  return (
    <div class="agent-head conv-head">
      <div class="conv-tabs" role="tablist" aria-label={t('Open conversations')} tabIndex={0} ref={strip}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
          if (e.key === 'F2' && startedId(sessionId)) { e.preventDefault(); onEdit(sessionId); }
        }}
        onDragOver={onDragOver} onDrop={onDrop} onDragLeave={(e) => { if (drag && !e.currentTarget.contains(e.relatedTarget)) { edges.stop(); setDrag({ ...drag, before: undefined }); } }}>
        {anim.map((entry) => {
          const { item } = entry;
          const id = item.id;
          const sel = id === selected && !entry.closing;
          const a = animProps(entry, `conv-tab ${sel ? 'active' : ''} ${id === 'new' ? 'new' : ''} ${item.pinned ? 'pinned' : ''} ${drag && drag.before === id && drag.id !== id ? 'gap-before' : ''}`);
          if (entry.closing) return <div key={`x${entry.key}`} {...a} role="presentation"><span class="conv-tab-title">{item.title}</span></div>;
          const renaming = editing === id;
          // The blank new one alone, or a new one on its way (nothing else leads to it until it has an id).
          const fixed = item.underWay || (id === 'new' && row.length === 1);
          const named = id !== 'new' && !isNewConversation(id);
          return (
            <div key={entry.key} {...a} role="tab" aria-selected={sel} data-conv-tab={id} data-title={item.title} title={item.title}
              draggable={renaming ? false : undefined /* (dragging in the name's field selects) */}
              onPointerDown={(e) => { e.currentTarget.draggable = !fixed && id !== 'new' && !renaming && e.pointerType !== 'touch'; /* (a long press with a finger opens the menu) */ }}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-webaitex-conversation', id); setDrag({ id }); }}
              onDragEnd={dragEnd}
              onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
              onAuxClick={(e) => { if (e.button === 1 && !fixed) { e.preventDefault(); close(id); } }}
              onClick={(e) => { if (renaming || e.detail > 1) return; if (id !== selected) { if (id === 'new') onNew(); else selectConversation(agent, null, id); } }}
              onDblClick={(e) => { if (!named) return; e.preventDefault(); if (id !== selected) selectConversation(agent, null, id); onEdit(id); }}
              onContextMenu={!named ? (e) => e.preventDefault() : (e) => onMenu(e, id)}>
              {item.running && <span class={`run-dot agent-${agent}`} data-running aria-label={t('Running')} />}
              {renaming
                ? <InlineRename value={item.title} onDone={(v) => onRename(id, v)} />
                : <span class="conv-tab-title">{item.title}</span>}
              {item.pinned && !renaming && <span class="conv-tab-pin" aria-label={t('Pinned')} title={t('Pinned')}><IconPin size={10} filled /></span>}
              {!fixed && (
                <button type="button" class="conv-tab-close" tabIndex={-1} aria-label={t('Close this conversation tab')} title={t('Close this conversation tab')}
                  onClick={(e) => { e.stopPropagation(); close(id); }}><IconClose size={11} /></button>
              )}
            </div>
          );
        })}
        {drag && drag.before === null && <span class="draft-gap-end" aria-hidden="true" />}
      </div>
      <button class="btn icon conv-new" title={t('Start a new conversation')} aria-label={t('Start a new conversation')} onClick={onNew}><IconPlus size={16} /></button>
      {/* The navigation rail's button (ChatHistory) where it isn't at the top of the scroll bar. */}
      {railSlot && <span class="rail-slot" ref={railSlot} />}
    </div>
  );
}

/** On a new conversation's page: the text WebAiTeX adds to the agent's instructions here, and the type of repository it is for. */
function Environment({ agent, repo }) {
  const [open, setOpen] = useState(false);
  const v = useProjectInfo(repo.directoryOnly ? null : repo.path);
  const type = repo.directoryOnly ? 'code' : v && v.type;
  return (
    <div class="environment" data-environment={type || ''}>
      <p class="muted small">{t('Messages go to the native {a} CLI on the server, which works in this folder. WebAiTeX only adds a short text to its instructions, so that it knows where you read its replies.', { a: NATIVE_NAMES[agent] })}</p>
      <p class="muted small environment-row">
        <button type="button" class="link-btn" data-action="show-environment" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide the text') : t('Show the text')}</button>
        {!repo.directoryOnly && v && <>
          <span aria-hidden="true">·</span>
          <button type="button" class="link-btn" data-action="open-project-type" title={t('Change the project type')} onClick={() => openSettingsAt('project', { id: 'project-type', focus: true })}>{t('Project type: {x}', { x: repoTypeName(v.type) })}</button>
        </>}
      </p>
      {open && type && <pre class="environment-text" data-environment-text>{ENVIRONMENT[type]}</pre>}
    </div>
  );
}

export function AgentPanel({ agent }) {
  const repo = useStore((s) => s.repo);
  const tab = useStore((s) => (s.tabs || []).find((x) => x.id === s.activeTabId) || null);
  // The conversation shown (new-… while a new one has no id yet, null: the blank new one), and its id with the agent.
  const conversation = useStore((s) => shownConversation(agent, s));
  const sessionId = startedId(conversation);
  const cKey = chatKey(agent, conversation);
  const chat = useStore((s) => (s.chats || {})[cKey] || null);
  const draftId = useStore((s) => activeDraftId(s));
  const draft = useStore((s) => getDraft(s));
  const draftCount = useStore((s) => storeOf(s).order.length);
  const auth = useStore((s) => s.agentAuth && s.agentAuth[agent]);
  const scope = useStore((s) => s.repo?.directoryOnly ? 'repo' : s.sessionScope || 'repo');
  const [sessions, setSessions] = useState(null);
  const [recent, setRecent] = useState(null); // This repository, for the empty chat area
  const [editing, setEditing] = useState(null); // `tab:${id}` | `list:${id}`
  const [menu, setMenu] = useState(false);
  const [preview, setPreview] = useState(false);
  const panelRef = useRef();
  const draftRef = useRef();
  const touch = useTouchOnly();
  const [draftHeight, setDraftHeight] = useState(null);
  const resizeDraft = (pointerY) => {
    const panel = panelRef.current.getBoundingClientRect();
    const el = draftRef.current;
    const controls = el.querySelector('.composer-row').offsetHeight;
    // Never smaller than the fixed parts (draft tabs, suggestion, controls) plus a usable input or Notes list.
    const flexible = el.querySelector(el.classList.contains('with-notes') ? '.draft-notes' : '.general-input');
    const fixed = el.getBoundingClientRect().height - (flexible ? flexible.getBoundingClientRect().height : 0);
    const minimum = Math.max(controls + 100, Math.ceil(fixed) + 64);
    setDraftHeight(Math.max(minimum, Math.min(panel.height - 76, panel.bottom - pointerY)));
  };
  const listRef = useRef();
  useReplyGestures(listRef, agent, sessionId);
  const toolClass = useChatToolClass(agent, sessionId);
  useNoTouchPan(listRef, !!toolClass, '[data-reply-ref]'); // a finger draws, as on a document

  // Its history, whatever of the conversation arrived first (a queue, a running turn, a request), and again after a lost connection.
  const reconnects = useStore((s) => s.reconnects || 0);
  useEffect(() => { if (sessionId) ensureHistory(agent, sessionId); }, [agent, sessionId, !!(chat && chat.loaded), !!(chat && chat.stale), reconnects]);

  const [showHidden, setShowHidden] = useState(false);
  const loadSessions = async (sc = scope) => {
    try {
      const r = await api.get('/api/agents/sessions', { agent, repo: repo.path, directoryOnly: repo.directoryOnly, scope: sc });
      setSessions(titledHere(r.sessions));
      noteTitles(agent, titledHere(r.sessions));
      if (sc === 'repo') setRecent(titledHere(r.sessions));
    } catch (e) { setSessions([]); errorToast(e); }
  };
  const loadRecent = async () => {
    try {
      const r = await api.get('/api/agents/sessions', { agent, repo: repo.path, directoryOnly: repo.directoryOnly, scope: 'repo' });
      setRecent(titledHere(r.sessions));
      noteTitles(agent, titledHere(r.sessions));
    } catch { setRecent([]); }
  };
  useEffect(() => { loadRecent(); setEditing(null); }, [agent, repo && repo.path, sessionId]);

  // The conversation's suggestion: inline in an empty Prompt input (even with
  // Notes or images), in the strip above the input while it holds text.
  const convSuggestion = useStore((s) => currentSuggestion(s, cKey));
  const draftEmpty = useStore((s) => isDraftEmpty(activeDraftId(s), s));
  const hasText = !!(draft.text || '').length;
  const focusInput = () => setTimeout(() => { const el = draftRef.current && draftRef.current.querySelector('.general-input'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 0);
  /** Accept: an empty draft takes it; a draft with text, a Note or an image stays and a new draft holds the suggestion. */
  const acceptSuggestion = () => {
    if (!convSuggestion) return;
    if (draftEmpty) { dismissSuggestion(agent, conversation); setPromptText(convSuggestion); focusInput(); return; }
    const id = newDraftWithText(convSuggestion, { foreground: true, focus: true });
    if (id) dismissSuggestion(agent, conversation);
  };
  const suggestion = convSuggestion ? {
    inline: hasText ? null : convSuggestion,
    strip: hasText ? convSuggestion : null,
    cwd: (chat && chat.cwd) || null,
    accept: acceptSuggestion,
    dismiss: () => dismissSuggestion(agent, conversation),
  } : null;
  /** ↑ in the empty composer: the last prompt the user sent in this conversation, as an editable draft. */
  const recallLastPrompt = () => {
    const users = ((chat && chat.messages) || []).filter((m) => m.role === 'user' && (m.text || '').trim());
    if (!users.length) return false;
    dismissSuggestion(agent, conversation);
    setPromptText(users[users.length - 1].text);
    focusInput();
    return true;
  };
  const patchMeta = async (s0, patch) => {
    const m = await setConversationMeta(agent, s0.id, patch);
    if (!m) return;
    const upd = (list) => (list ? list.map((x) => (x.id === s0.id ? { ...x, pinned: !!m.pinned, hidden: !!m.hidden, title: m.title || x.nativeTitle || x.title } : x)) : list);
    setSessions(upd);
    setRecent(upd);
    noteTitles(agent, [{ id: s0.id, title: m.title || s0.nativeTitle || s0.title }]);
    setTitleMeta((cur) => (cur && cur.id === s0.id ? { ...cur, pinned: !!m.pinned, title: m.title || cur.nativeTitle || cur.title } : cur));
  };
  const renameTo = (s0, v) => {
    setEditing(null);
    if (v == null) return;
    const trimmed = v.trim();
    if (trimmed === (s0.title || '')) return;
    patchMeta(s0, { title: !trimmed || trimmed === (s0.nativeTitle || '') ? null : trimmed });
  };
  const account = useStore((s) => ((s.serverInfo || {}).terminal || {}).account || '');
  const resumeCommand = (s0) => {
    const dir = s0.cwd || repo.path;
    const how = { codex: ['codex', 'resume'], antigravity: ['agy', '--conversation'], claude: ['claude', '--resume'] }[agent];
    return `cd ${shq(dir)} && ${(auth && auth.program) || how[0]} ${how[1]} ${shq(s0.id)}`;
  };
  const openContaining = async (s0) => {
    const dir = s0.cwd;
    if (!dir) return;
    try {
      const choice = chooseRepo();
      const info = await api.get('/api/fs/init-info', { path: dir });
      if (!isChosen(choice)) return;
      if (!await (info.isRepo ? openRepo(info.path || dir, { choice }) : openDirectoryWorkspace(dir, agent, { choice }))) return;
      setState({ activity: agent, lastAgent: agent });
      selectConversation(agent, activeTab(), s0.id);
    } catch (e) { errorToast(e); }
  };
  const sessionMenu = (e, s0) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu(e, [
      { label: s0.pinned ? t('Unpin') : t('Pin'), onClick: () => patchMeta(s0, { pinned: !s0.pinned }) },
      { label: t('Rename'), onClick: async () => { const v = await promptText(t('Rename conversation'), s0.title || ''); if (v != null) renameTo(s0, v); } },
      { label: t('Copy terminal resume command'), disabled: !s0.id, title: s0.id ? resumeCommand(s0) : t('The native conversation id is not available'), onClick: () => copyText(resumeCommand(s0), account ? t('Resume command copied. On the server, run it as {u}, the account WebAiTeX runs as.', { u: account }) : t('Resume command copied')) },
      { label: t('Open containing repository'), disabled: !s0.cwd, title: s0.cwd || undefined, onClick: () => openContaining(s0) },
      { sep: true },
      s0.hidden ? { label: t('Restore conversation'), onClick: () => patchMeta(s0, { hidden: false }) } : { label: t('Hide conversation'), onClick: () => patchMeta(s0, { hidden: true }) },
    ], { label: s0.title });
  };
  const listed = sortConversations((sessions || []).filter((x) => (showHidden ? x.hidden : !x.hidden)));
  // The new conversation's page lists the conversation history (update29): loaded when it shows.
  useEffect(() => { if (!conversation) loadSessions(); }, [conversation, scope, agent, repo && repo.path]);

  const historyVersion = `${(chat && chat.autoNotes && chat.autoNotes.length) || 0}:${(chat && chat.messages && chat.messages.length) || 0}:${chat && chat.messages && chat.messages.length ? JSON.stringify(chat.messages[chat.messages.length - 1]).length : 0}:${((chat && chat.approvals) || []).length}:${chat && chat.running ? 1 : 0}`;

  const running = !!(chat && chat.running);
  const dayLine = dayLines(!!chat && !(chat.start > 0));
  const phone = useStore((s) => !!s.mobile);
  const [railSlot, setRailSlot] = useState(null); // where the navigation rail's button goes (the tabs row), if not to the scroll bar
  const approvals = (chat && chat.approvals) || [];
  const permissions = <PermissionsMenu agent={agent} sessionId={conversation} variant="card" />;
  const queue = (chat && chat.queue) || [];
  // A usage limit holds the queue until its start time (the server sends it then).
  const hold = (chat && chat.hold) || null;
  const held = holdWaiting(hold);
  useMinuteTick(held);
  const numbered = draft.notes;
  useReplyTitles(numbered);
  const hasImage = useStore((s) => draftHasImageIn(activeDraftId(s), s));
  // Send, Queue or Send at: the same decision as sendDraft's (and a Note's Send).
  const uploads = useStore((s) => uploadBlock(activeDraftId(s), s));
  const deaf = useStore((s) => draftUnheard(agent, activeDraftId(s), s));
  const sendState = sendButtonState(chat, { count: numbered.length, agent, sessionId, draftEmpty, uploads, deaf });
  // With nothing in the draft, Send is a microphone: the whole message is spoken (update46).
  const hears = useStore((s) => agentHears(agent, conversation, s) === true);
  const speaks = draftEmpty && hears && canRecordHere();
  // While Claude Code works on a nonempty draft: Queue (Enter) and BTW (Cmd/Ctrl+Enter).
  const btwMode = sendState.btw;

  const doSend = async (id = null, here = true) => {
    if (here) stayed.current = cKey;
    await sendDraft({ agent, tab, draftId: id });
  };
  const onSend = (from) => {
    // With nothing written, Send accepts the visible suggestion and submits it once.
    // (Not the second of two quick presses, which meets the new empty draft.)
    if (draftEmpty && convSuggestion) { if (justSent()) return; dismissSuggestion(agent, conversation); setPromptText(convSuggestion); }
    doSend(null, from !== 'note');
  };
  const onSendClick = () => {
    if (!speaks) { if (!doubleClick()) onSend(); return; }
    if (!justSent()) { stayed.current = cKey; startRecording({ draftId: activeDraftId() }, { whole: true }); } // (not the second click of a double click on Send)
  };
  // Enter in a Note popup's question field submits this prompt box's draft (update24).
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  useEffect(() => registerPromptSend(agent, () => onSendRef.current('note')), [agent]);
  // Typing while reading and Tab (typefocus.js).
  const promptApi = useRef({});
  Object.assign(promptApi.current, { accept: convSuggestion ? acceptSuggestion : null, text: () => getDraft().text || '', setText: (v) => setPromptText(v), draftId: () => activeDraftId() });
  useEffect(() => registerPrompt(agent, promptApi.current), [agent]);
  // The end of a reply: the Prompt has the focus again if the user stayed in the composer since sending.
  const stayed = useRef(null); // the conversation sent to from here, until the user does something else
  useEffect(() => {
    const away = (e) => { if (!draftRef.current || !(e.target instanceof Node) || !(draftRef.current.contains(e.target) || isCatcher(e.target))) stayed.current = null; };
    const reading = (e) => { if (!e.target.closest || !e.target.closest('.agent-panel')) stayed.current = null; };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('focusin', away, true);
    window.addEventListener('wheel', reading, { capture: true, passive: true });
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('focusin', away, true); window.removeEventListener('wheel', reading, true); };
  }, []);
  const ran = useRef({ key: null, running: false });
  useEffect(() => {
    const was = ran.current;
    ran.current = { key: cKey, running };
    // (A new conversation gets its name when it is sent, and its id during its first reply.)
    if (was.key !== cKey && !(was.key && stayed.current === was.key && keyNow(was.key) === cKey)) { stayed.current = null; return; }
    if (was.key !== cKey) stayed.current = cKey;
    if (was.running && !running && stayed.current === cKey) focusPromptAfterReply(agent);
  }, [cKey, running]);
  const onBtw = () => {
    if (!btwMode || hasImage) return;
    const text = draftMessagePreview(activeDraftId(), { to: { agent, sessionId } }).text;
    if (text) askSideQuestion(agent, sessionId, text, { draftId: activeDraftId() });
  };
  // Cmd/Ctrl+Enter in the composer: BTW while Claude works (inactive when the draft holds an image).
  useEffect(() => {
    const key = (e) => {
      if (e.key !== 'Enter' || !(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (!draftRef.current || !draftRef.current.contains(document.activeElement)) return;
      if (!btwMode) return;
      e.preventDefault();
      e.stopPropagation();
      onBtw();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  /** The Send dropdown and a draft tab's context menu: the same entries, order and actions. */
  const menuItems = () => {
    const did = activeDraftId();
    const targets = mergeTargets(did);
    const items = [
      { label: t('Preview & edit message'), onClick: () => setPreview(true) },
      // The Goal submenu: the native goal's state and the agent's own operations (also during execution).
      ...(can(agent, 'goal') ? [{ label: t('Goal'), action: 'goal', openAt: (at) => openGoalMenu(at, agent) }] : []),
      // The context reminder's panel, opened at any time (update34): only in a conversation that exists.
      ...(sessionId && can(agent, 'compact') ? [{
        label: chat && chat.context ? t('Compact conversation… ({p}% used)', { p: Math.round(chat.context.percent) }) : t('Compact conversation…'),
        action: 'compact-conversation', disabled: !!(chat && chat.compacting), onClick: () => openContextPanel(agent, sessionId),
      }] : []),
      { label: t('Task notification settings…'), action: 'task-settings', disabled: !running, title: running ? undefined : t('Available while a task runs in this conversation'), onClick: () => openTaskSettings(agent, sessionId, !sessionId && chat.task ? chat.task.id : null) },
      // Closes at once, without asking (update30): Reopen in its notice, or Reopen closed tab, brings it back.
      { label: t('Delete current draft'), action: 'delete-draft', onClick: () => closeDraft(activeDraftId()) },
    ];
    if (storeOf().order.length > 1) {
      items.push({ label: t('Merge into another draft'), action: 'merge', disabled: !targets.length, title: targets.length ? undefined : t('No other draft holds anything'),
        sub: () => targets.map((id) => ({ label: `${storeOf().order.indexOf(id) + 1} · ${tabTitle(draftView(getState(), id))}`, onClick: () => mergeDraft(did, id) })) });
    }
    return items;
  };
  const openMenuAt = (at) => {
    const items = menuItems();
    openContextMenu(at, items.map((it) => ({ ...it, label: it.openAt ? `${it.label} ›` : it.label, onClick: it.openAt ? () => setTimeout(() => it.openAt(at), 0) : it.sub ? () => setTimeout(() => openContextMenu(at, [{ heading: t('Merge into another draft') }, ...it.sub()], { label: t('Merge into another draft') }), 0) : it.onClick })), { label: t('Draft') });
  };

  const foreign = chat && chat.cwd && repo && chat.cwd !== repo.path;
  const known = sessionId ? ((sessions || []).find((x) => x.id === sessionId) || (recent || []).find((x) => x.id === sessionId)) : null;
  const [titleMeta, setTitleMeta] = useState(null);
  useEffect(() => { setTitleMeta(null); }, [sessionId]);
  const sessionTitle = sessionId ? ((titleMeta && titleMeta.title) || (known && known.title) || (chat && chat.title) || (chat && chat.messages && saidIn(chat.messages.find((m) => m.role === 'user'))) || sessionId) : (chat && chat.branchOf ? t('Branch of a conversation') : t('New conversation'));
  const current = sessionId ? { ...(known || { id: sessionId, cwd: chat && chat.cwd, updatedAt: 0 }), ...(titleMeta || {}), id: sessionId, title: String(sessionTitle).replace(/\s+/g, ' ') } : null;
  /** A conversation tab's conversation, for its menu and renaming. */
  const tabSession = (id) => {
    if (id === sessionId && current) return current;
    const k = (sessions || []).find((x) => x.id === id) || (recent || []).find((x) => x.id === id);
    const c = getState().chats[chatKey(agent, id)];
    const first = c && c.messages && c.messages.find((m) => m.role === 'user');
    return { ...(k || { id, cwd: c && c.cwd, updatedAt: 0 }), id, title: String((k && k.title) || (c && c.title) || (first && saidIn(first)) || id).replace(/\s+/g, ' ') };
  };
  // After a jump the newer messages are unloaded: live ones arriving meanwhile wait below (update28).
  const msgs = ((chat && chat.messages) || []).filter((m) => !(chat.bottomCollapsed && (m.seq == null || m.turn)));
  const paging = sessionId && chat ? {
    start: chat.start || 0, bottomCollapsed: !!chat.bottomCollapsed,
    loadingOlder: !!chat.loadingOlder, olderError: chat.olderError || null, loadingNewer: !!chat.loadingNewer, newerError: chat.newerError || null,
    olderVersion: chat.olderVersion || 0, jumpVersion: chat.jumpVersion || 0, jumping: !!chat.jumping, fillVersion: chat.fillVersion || 0,
    // The navigation rail (update31): the turns, from the server's index and what was shown since.
    rail: railTurns(chat.rail, chat.railTotal, msgs),
    onOlder: () => loadOlder(agent, sessionId), onNewer: () => loadNewer(agent, sessionId), onLatest: () => jumpToLatest(agent, sessionId),
    onTrim: () => trimChatTop(agent, sessionId),
    reading: (turn, width) => chatReading(agent, sessionId, turn, { width, cwd: chat.cwd || repo.path }),
    search: (q) => api.get('/api/agents/session/search', { agent, id: sessionId, q }),
    // A match: its message, loaded around it first when it is outside the window.
    goTo: async (m) => {
      if (!seqLoaded(agent, sessionId, m.seq)) {
        await loadAround(agent, sessionId, { seq: m.seq });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      return listRef.current ? listRef.current.querySelector(`[data-seq="${m.seq}"]`) : null;
    },
  } : null;
  // Reading the history, apart from the turn's own progress below; a failed read is repeated by itself, nothing is sent again.
  const historyState = !chat || !sessionId ? null : chat.error && !chat.loading
    ? <div class="history-state bad small" role="alert" data-history-state="error">{t('The conversation’s history could not be loaded: {e}', { e: chat.error })} <button class="btn small" data-action="retry-history" onClick={() => loadChat(agent, sessionId, { silent: !!chat.loaded })}>{t('Retry')}</button></div>
    : chat.loading ? <div class="history-state muted small" role="status" data-history-state="loading"><span class="spinner" /> {t('Loading conversation…')}</div> : null;
  const lastAssistant = (() => { for (let k = msgs.length - 1; k >= 0; k -= 1) if (msgs[k].role === 'assistant') return k; return -1; })();

  return (
    <div class={`agent-panel${phone && approvals.length ? ' waiting' : ''}`} data-agent={agent} data-session-id={sessionId || undefined} ref={panelRef}>
      <ConvTabs agent={agent} sessionId={conversation} editing={editing && editing.startsWith('tab:') ? editing.slice(4) : null}
        infoOf={(id, s) => {
          const k = (sessions || []).find((x) => x.id === id) || (recent || []).find((x) => x.id === id);
          const c = (s.chats || {})[chatKey(agent, id)];
          const first = c && c.messages && c.messages.find((m) => m.role === 'user');
          // A new conversation is called after its first message, also while that one waits for its images, or was refused.
          const waits = (isNewConversation(id) || (c && c.messages && !c.messages.length)) && saidIn(((c && c.queue) || [])[0]);
          const title = String((id === sessionId && titleMeta && titleMeta.title) || (k && k.title) || (c && c.title) || (first && saidIn(first)) || (id === sessionId && sessionTitle) || waits || (isNewConversation(id) ? t('New conversation') : id)).replace(/\s+/g, ' ').slice(0, 200);
          const pinned = id === sessionId && titleMeta && titleMeta.pinned != null ? !!titleMeta.pinned : !!(k && k.pinned);
          return { title, pinned };
        }}
        onEdit={(id) => setEditing(`tab:${id}`)}
        onRename={(id, v) => renameTo(tabSession(id), v)}
        onMenu={(e, id) => sessionMenu(e, tabSession(id))}
        onNew={() => newConversation(agent, tab)} railSlot={phone ? null : setRailSlot} />
      {auth && !auth.signedIn && (
        <div class="signin-banner">
          {auth.installed === false
            ? <><b>{t('{a} is not installed on this server.', { a: NATIVE_NAMES[agent] })}</b> <button class="linkish" onClick={() => openSettingsAt(`agent:${agent}`, 'sign-in')}>{t('Go to settings')}</button></>
            : <><b>{t('{a} is not signed in.', { a: NATIVE_NAMES[agent] })}</b> {t('Sign in on the server as {u}:', { u: account })} <code>{auth.signInCommand}</code></>}
          <button class="btn small" onClick={async () => { const r = await api.get('/api/agents/capabilities'); setState({ caps: r.capabilities, agentAuth: r.auth }); }}>{t('Check again')}</button>
        </div>
      )}
      <ChatHistory agent={agent} chatId={cKey} listRef={listRef} toolClass={toolClass} version={historyVersion} onCopy={copyMathSource} paging={paging} railSlot={railSlot}>
        {chat && !chat.loaded && historyState}
        {!conversation && !(chat && chat.messages && chat.messages.length) && (
          <div class="empty-chat">
            <div class="recent-convs" data-recent-conversations>
              <h3 class="recent-heading">{t('Recent chat history')}</h3>
              {/* The conversation history (update29): the scope, Hidden and Refresh, then every conversation. */}
              <div class="seg small history-scope">
                <button class={scope === 'repo' && !showHidden ? 'on' : ''} onClick={() => { setShowHidden(false); setState({ sessionScope: 'repo' }); }}>{t(repo.directoryOnly ? 'Current folder' : 'This repository')}</button>
                <button hidden={repo.directoryOnly} class={scope === 'all' && !showHidden ? 'on' : ''} onClick={() => { setShowHidden(false); setState({ sessionScope: 'all' }); }}>{t('All repositories')}</button>
                <button class={`hidden-view ${showHidden ? 'on' : ''}`} title={t('Conversations you hid from this list')} onClick={() => setShowHidden(!showHidden)}>{t('Hidden')}{(sessions || []).some((x) => x.hidden) ? ` (${sessions.filter((x) => x.hidden).length})` : ''}</button>
                <button class="btn icon tiny" title={t('Refresh the list')} aria-label={t('Refresh the list')} onClick={() => loadSessions()}><IconRefresh size={13} /></button>
              </div>
              {sessions == null && <div class="muted small pad">{t('Loading…')}</div>}
              {sessions && !listed.length && <div class="muted small recent-empty">{showHidden ? t('No hidden conversations.') : scope === 'repo' ? t('No conversations here yet. Your next message starts one.') : t('No conversations yet.')}</div>}
              {listed.length > 0 && (
                <div class="recent-list sessions-list" data-recent-list>
                  {listed.map((s) => (
                    <div key={s.id} class={`session-row-wrap ${s.pinned ? 'pinned' : ''}`}>
                      <SessionRow s={s} agent={agent} selected={false} editing={editing === `list:${s.id}`}
                        detail={`${timeAgo(s.updatedAt)}${(scope === 'all' || showHidden) && s.cwd ? ` · ${s.cwd}` : ''}`}
                        onOpen={() => selectConversation(agent, tab, s.id)}
                        onEdit={() => setEditing(`list:${s.id}`)} onRename={(v) => renameTo(s, v)}
                        onPin={() => patchMeta(s, { pinned: !s.pinned })} onMenu={(e) => sessionMenu(e, s)} />
                      {showHidden && <button class="btn small restore-btn" onClick={() => patchMeta(s, { hidden: false })}>{t('Restore')}</button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <p>{t('Select text in the PDF to add notes, or write a general comment below.')}</p>
            <Environment agent={agent} repo={repo} />
          </div>
        )}
        {chat && foldNotes(interleaveNotes(msgs, chat.autoNotes)).flatMap(({ msg: m, note, notes }) => {
          if (notes) return <AutoNotes key={notes[0].id} agent={agent} notes={notes} />;
          if (note) return <AutoNote key={note.id} agent={agent} note={note} />;
          const k = msgs.indexOf(m);
          return [dayLine(m), m.role === 'user'
            ? <UserMessage key={m.id} msg={m} agent={agent} sessionId={sessionId} cwd={chat.cwd || repo.path} />
            : <AssistantMessage key={m.id} msg={m} agent={agent} sessionId={sessionId} cwd={chat.cwd || repo.path} later={k < lastAssistant} running={running} model={replyModel(msgs, k, chat)} />];
        })}
        {chat && chat.loaded && historyState}
        {!phone && approvals.map((a) => <ApprovalCard key={a.requestId} agent={agent} sessionId={conversation} req={a} menu={permissions} />)}
        {chat && chat.hold && chat.hold.phase === 'waiting' && <LimitNotice agent={agent} hold={chat.hold} queued={(chat.queue || []).length} />}
        {running && <div class="running-line"><span class="spinner" /> {approvals.length ? (approvals[0].kind === 'question' ? t('Waiting for your answer') : t('Waiting for approval')) : t('{a} is working…', { a: AGENT_NAMES[agent] })} {chat.task && chat.task.paper ? <span class="muted small">({chat.task.paper})</span> : ''}</div>}
        {sessionId && <ReplyMarkers listRef={listRef} agent={agent} sessionId={sessionId} version={historyVersion} />}
      </ChatHistory>
      {phone && approvals.length > 0 && <ApprovalDock agent={agent} sessionId={conversation} requests={approvals} menu={permissions} />}
      {can(agent, 'goal') && <GoalIndicator agent={agent} sessionId={conversation} />}
      {sessionId && can(agent, 'compact') && <ContextReminder agent={agent} sessionId={sessionId} />}
      {foreign && <div class="file-banner warn">{t('This conversation belongs to {p}. Open that repository to continue it.', { p: chat.cwd })}</div>}
      {chat && chat.btw && (
        <div class={`btw-view ${chat.btw.status}`} role="status" data-btw>
          <div class="btw-head"><b>/btw</b> <span class="muted">{chat.btw.question}</span><span class="spacer" /><button class="btn icon tiny" aria-label={t('Dismiss')} title={t('Dismiss')} onClick={() => dismissSideQuestion(agent, sessionId)}><IconClose size={12} /></button></div>
          {chat.btw.status === 'asking' && <div class="muted small"><span class="spinner" /> {t('Asking…')}</div>}
          {chat.btw.status === 'answered' && <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(chat.btw.answer || '') }} />}
          {chat.btw.status === 'error' && <div class="msg-error">{t('Side question unavailable: {e}', { e: chat.btw.error })}</div>}
        </div>
      )}
      {agent === 'codex' && sessionId && <InUseNotice agent={agent} sessionId={sessionId} />}
      <div class="compose-resize" role="separator" aria-orientation="horizontal" aria-label={t('Resize message area')} tabIndex={0}
        onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); } }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resizeDraft(e.clientY + (touch ? draftRef.current.previousElementSibling.offsetHeight : 0)); }}
        onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); resizeDraft(draftRef.current.getBoundingClientRect().top + (e.key === 'ArrowUp' ? -18 : 18)); } }} />
      {touch && <DraftStrip touch onTabMenu={(e) => openMenuAt(e)} />}
      <div class={`draft ${touch ? 'touch' : ''} ${draftHeight != null ? 'manual-height' : ''} ${numbered.length ? 'with-notes' : ''} ${draftCount > 1 ? 'multi-drafts' : 'single-draft'}`} ref={draftRef} style={draftHeight == null ? undefined : { height: draftHeight }}>
        {!touch && <DraftStrip onTabMenu={(e) => openMenuAt(e)} />}
        {hold && hold.phase === 'waiting' && <HoldLine agent={agent} cKey={cKey} hold={hold} queued={queue.length} />}
        <QueuedMessages queue={queue} agent={agent} conversation={conversation} chat={chat} running={running} />
        <DraftComposer agent={agent} onSend={onSend} suggestion={suggestion} onUpArrow={recallLastPrompt}
          hint={settingsNoticeVisible(chat) ? <SettingsHint agent={agent} sessionId={conversation} chat={chat} /> : null} />
        <div class="composer-row">
          <PermissionsMenu agent={agent} sessionId={conversation} />
          <ModelSelector agent={agent} sessionId={conversation} />
          <ChatToolButton agent={agent} sessionId={sessionId} />
          <ImageButton owner={() => ({ draftId: activeDraftId() })} className="btn ghost icon small" />
          <MicButton owner={() => ({ draftId: activeDraftId() })} agent={agent} className="btn ghost icon small" />
          <span class="spacer" />
          {running && <button class="btn danger" data-action="stop" disabled={!!(chat && chat.stopping)} title={chat && chat.goal && chat.goal.status === 'active' ? t('Stop the whole execution, including the goal’s further turns') : t('Stop the running turn')} onClick={() => stopAgent(agent, conversation)}><IconStop size={14} /> {chat && chat.stopping ? t('Stopping…') : t('Stop')}</button>}
          {btwMode && (
            <span class="tip-wrap" data-tip={hasImage ? t('Text only') : undefined}>
              <button class="btn btw-btn" data-action="btw" disabled={hasImage} aria-disabled={hasImage} title={hasImage ? undefined : t('Ask a side question about this conversation ({k}+Enter)', { k: isMac ? 'Cmd' : 'Ctrl' })} onClick={onBtw}>BTW</button>
            </span>
          )}
          <div class={`split-btn send-${agent}`} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu(true); }}>
            <button class={`btn primary main${speaks ? ' speaks' : ''}`} data-action="send" disabled={foreign || !!sendState.blocked} data-send-state={speaks ? 'voice' : sendState.kind} aria-label={speaks ? t('Speak the message') : undefined}
              {...hint(sendState.blocked ? sendState.tip : clickTip(speaks ? t('speak the message') : sendState.tip, t('open send options')))} onClick={onSendClick}>{speaks ? <IconMicrophone size={17} /> : sendState.label}</button>
            <button class="btn primary arrow" {...hint(clickTip(t('open send options'), t('open send options')))} aria-label={t('More send options')} aria-haspopup="menu" onClick={() => setMenu(!menu)}><IconChevronDown size={14} /></button>
            <Popover open={menu} onClose={() => setMenu(false)} className="send-menu">
              {menuItems().map((it) => (it.sub || it.openAt
                ? <button key={it.label} class="pop-item" data-action={it.action} disabled={it.disabled} title={it.title} aria-haspopup="menu" onClick={(e) => { setMenu(false); const r = e.currentTarget.getBoundingClientRect(); const at = { x: r.left, y: r.top }; setTimeout(() => (it.openAt ? it.openAt(at) : openContextMenu(at, [{ heading: t('Merge into another draft') }, ...it.sub()], { label: t('Merge into another draft') })), 0); }}>{it.label} ›</button>
                : <button key={it.label} class="pop-item" data-action={it.action} disabled={it.disabled} title={it.title} onClick={() => { setMenu(false); it.onClick(); }}>{it.label}</button>))}
            </Popover>
          </div>
        </div>
      </div>
      {preview && <PreviewDialog agent={agent} cwd={(chat && chat.cwd) || repo.path} onClose={() => setPreview(false)}
        onSend={() => { setPreview(false); doSend(); }}
        onDelete={(id) => { closeDraft(id); setPreview(false); }} />}
      <RetryDialog />
    </div>
  );
}

