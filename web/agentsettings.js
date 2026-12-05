// Per-conversation agent settings and the chat's own records of them. Pure
// (no store, no DOM): actions.js and AgentPanel.jsx use it, and the tests
// import it directly.
//
// Every setting (model, effort, speed, permission mode, Codex's work mode,
// the network switches) belongs to one conversation. A new conversation
// starts from Settings → Agent defaults (model, effort, speed); the
// permission mode starts at the native session setting and both network
// switches start on. Nothing carries over from another conversation.
import { FULL_ACCESS, modeKind } from '../shared/permission-modes.js';

/** The settings a new conversation starts with. */
export function newConversationSettings(globalDefaults = {}) {
  return { model: globalDefaults.model || null, effort: globalDefaults.effort || null, speed: globalDefaults.speed || null };
}

/**
 * The settings WebAiTeX passes for a conversation: its own, else (a new
 * conversation) the defaults, else (an existing native session without
 * WebAiTeX overrides) none, so the session keeps its own.
 */
export function conversationSettings(agentSettings, key, isNew, globalDefaults) {
  const own = (agentSettings || {})[key];
  if (own) return own;
  return isNew ? newConversationSettings(globalDefaults) : {};
}

/** agentSettings after a change to one conversation: no other conversation changes. */
export function withSettingsPatch(agentSettings, key, base, patch) {
  return { ...(agentSettings || {}), [key]: { ...(base || {}), ...patch } };
}

/**
 * Whether the empty-conversation settings notice shows: only while the
 * conversation has no messages (none sent, none in its history) and is not
 * loading or working.
 */
export function settingsNoticeVisible(chat) {
  if (!chat) return true;
  if (chat.loading || chat.running) return false;
  return !((chat.messages || []).length);
}

const time = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);

/**
 * The history with the chat's notes (automatic answers, refused mode
 * changes) in place: each note before the first user message sent after it.
 * Returns [{ msg } | { note }].
 */
export function interleaveNotes(messages, notes) {
  const list = (messages || []).map((msg) => ({ msg }));
  const sorted = [...(notes || [])].sort((a, b) => time(a.at) - time(b.at));
  if (!sorted.length) return list;
  const out = [];
  let n = 0;
  for (const item of list) {
    if (item.msg.role === 'user' && item.msg.at) {
      const at = time(item.msg.at);
      while (n < sorted.length && time(sorted[n].at) < at) out.push({ note: sorted[n++] });
    }
    out.push(item);
  }
  while (n < sorted.length) out.push({ note: sorted[n++] });
  return out;
}

/** Notes from two sources (live events, the server's record) without duplicates, oldest first. */
export function mergeNotes(a, b) {
  const seen = new Map();
  for (const x of [...(a || []), ...(b || [])]) if (x && x.id && !seen.has(x.id)) seen.set(x.id, x);
  return [...seen.values()].sort((x, y) => time(x.at) - time(y.at)).slice(-200);
}

/**
 * What the conversation's permission mode is: the selected value (null =
 * native session setting), the native mode, the mode in effect now and
 * whether a selection waits for the next turn.
 */
export function permissionView(agent, settings, chat, caps) {
  const legacyPlan = agent === 'codex' && settings.permissionMode === 'plan';
  const selected = legacyPlan ? null : settings.permissionMode || null;
  const workMode = agent === 'codex' ? settings.workMode || (legacyPlan ? 'plan' : 'default') : null;
  const native = (chat && chat.native) || null;
  const nativeMode = agent === 'claude'
    ? (native && native.permissionMode) || (caps && caps.claude && caps.claude.nativePermissionMode) || null
    : (native && native.approvalPolicy) || (caps && caps.codex && caps.codex.nativeDefaults && caps.codex.nativeDefaults.approvalPolicy) || null;
  const ps = chat && chat.running && chat.permState && chat.permState.running ? chat.permState : null;
  const active = ps && ps.active ? ps.active : null;
  const effective = active || selected || nativeMode;
  const pending = !!(active && selected && active !== selected);
  const kind = workMode === 'plan' ? 'plan' : modeKind(agent, effective);
  return { selected, workMode, nativeMode, active, effective, pending, kind };
}

/** Full access asks for confirmation once per conversation. */
export const needsFullAccessConfirm = (settings, value) => value === FULL_ACCESS && !(settings && settings.fullAccessConfirmed);
