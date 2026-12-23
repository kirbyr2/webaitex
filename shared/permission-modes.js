// A conversation's permission mode, as WebAiTeX shows it: one list of modes
// per agent, each once, with the native value it stands for. Used by the
// server (what to pass to the CLI, which requests WebAiTeX answers itself)
// and by the client (the menu, the composer icon, the empty-conversation
// notice). Pure: no imports.
//
// Stored values (`permissionMode` of a conversation's settings; null = the
// native session setting):
// - Claude Code: its own --permission-mode values. `bypassPermissions` is
//   "Allow all (in sandbox)": bypassPermissions inside WebAiTeX's bubblewrap
//   sandbox. `dontAsk` is "Deny all". `fullAccess` is bypassPermissions
//   without the sandbox.
// - Codex: its approval policies. `never` is "Deny all". `allowAll` is
//   on-request in the workspace-write sandbox, with WebAiTeX approving every
//   request. `fullAccess` is never with danger-full-access.
// - Antigravity: its session modes (default, accept-edits, auto, plan, as the
//   installed CLI offers them). `allowAll` is launched with --sandbox in the
//   mode that asks least there (agyAllowAllMode), WebAiTeX approving what is
//   still asked; `denyAll` is its default
//   mode, WebAiTeX denying every request; `fullAccess` is launched with
//   --dangerously-skip-permissions.

export const FULL_ACCESS = 'fullAccess';

/** The stored value of "Allow all (in sandbox)" and "Deny all" for each agent. */
export const ALLOW_ALL = { claude: 'bypassPermissions', codex: 'allowAll', antigravity: 'allowAll' };
export const DENY_ALL = { claude: 'dontAsk', codex: 'never', antigravity: 'denyAll' };

/** The menu label of each native mode that is not one of the levels above (English: the interface key). */
export const MODE_LABELS = {
  default: 'Default', manual: 'Ask before actions', acceptEdits: 'Accept edits', 'accept-edits': 'Accept edits', auto: 'Auto', plan: 'Plan (read-only)',
  untrusted: 'Ask for untrusted commands', 'on-request': 'Ask when needed',
};
export const LEVEL_LABELS = { allow: 'Allow all (in sandbox)', deny: 'Deny all', full: 'Full access (no sandbox)' };

/**
 * The kind of a mode: what its icon shows. ask | acceptEdits | auto | plan |
 * deny | allow | full. A native value (what a session reports) counts as
 * what it does: native bypassPermissions is "allow".
 */
export function modeKind(agent, value) {
  if (value === FULL_ACCESS) return 'full';
  if (agent === 'codex') {
    if (value === 'allowAll') return 'allow';
    if (value === 'never') return 'deny';
    if (value === 'plan') return 'plan';
    return 'ask';
  }
  if (agent === 'antigravity') {
    if (value === 'allowAll') return 'allow';
    if (value === 'denyAll') return 'deny';
    if (value === 'accept-edits') return 'acceptEdits';
    if (value === 'auto' || value === 'plan') return value;
    return 'ask';
  }
  if (value === 'bypassPermissions') return 'allow';
  if (value === 'dontAsk') return 'deny';
  if (value === 'acceptEdits' || value === 'auto' || value === 'plan') return value;
  return 'ask';
}

/**
 * The Antigravity mode "Allow all (in sandbox)" runs in: Auto (offered only
 * where its sandbox works), else Accept edits, else its default mode.
 * --dangerously-skip-permissions is not used: it lets the agent read and
 * write outside the workspace (agy's release notes), sandbox or not.
 */
export const agyAllowAllMode = (native = []) => ['auto', 'accept-edits'].find((m) => native.includes(m)) || 'default';

/** The native value a stored mode passes to the CLI (Codex: the approval policy). `native`: the modes the CLI offers. */
export function nativeValue(agent, value, native = []) {
  if (agent === 'antigravity' && value === 'allowAll') return agyAllowAllMode(native);
  if (agent === 'antigravity') return value === FULL_ACCESS || value === 'denyAll' ? 'default' : value || null;
  if (value === FULL_ACCESS) return agent === 'codex' ? 'never' : 'bypassPermissions';
  if (agent === 'codex' && value === 'allowAll') return 'on-request';
  return value || null;
}

/** The English label of a stored or native mode. */
export function modeLabel(agent, value) {
  const k = modeKind(agent, value);
  if (k === 'allow' || k === 'deny' || k === 'full') return LEVEL_LABELS[k];
  return MODE_LABELS[value] || value || 'Default';
}

/** The small gray native name the menu shows next to a label. */
export function nativeHint(agent, value, native = []) {
  const n = nativeValue(agent, value, native);
  if (agent === 'antigravity') return value === FULL_ACCESS ? '--dangerously-skip-permissions' : value === 'allowAll' ? `${n} · --sandbox` : n;
  return value === FULL_ACCESS ? `${n} · ${agent === 'codex' ? 'danger-full-access' : 'no sandbox'}` : n;
}

/**
 * The menu's entries, each mode once: { value, label, hint, kind, level }.
 * `native`: the modes the installed CLI supports (Claude Code's
 * --permission-mode choices; Codex's approval policies).
 */
export function menuModes(agent, native = []) {
  const has = (m) => native.includes(m);
  const out = [];
  const add = (value, level = null) => out.push({ value, label: modeLabel(agent, value), hint: nativeHint(agent, value, native), kind: modeKind(agent, value), level });
  if (agent === 'codex') {
    for (const m of ['untrusted', 'on-request']) if (has(m)) add(m);
    if (has('on-request')) add('allowAll', 'allow');
    if (has('never')) { add('never', 'deny'); add(FULL_ACCESS, 'full'); }
    return out;
  }
  if (agent === 'antigravity') {
    for (const m of ['default', 'accept-edits', 'auto', 'plan']) if (has(m)) add(m);
    if (has('default')) { add('allowAll', 'allow'); add('denyAll', 'deny'); add(FULL_ACCESS, 'full'); }
    return out;
  }
  for (const m of ['default', 'manual', 'acceptEdits', 'auto', 'plan']) if (has(m)) add(m);
  if (has('bypassPermissions')) add('bypassPermissions', 'allow');
  if (has('dontAsk')) add('dontAsk', 'deny');
  if (has('bypassPermissions')) add(FULL_ACCESS, 'full');
  return out;
}

/**
 * The mode in effect: the conversation's own choice, else the native
 * session's (what the running session reported, else the CLI's default).
 */
export function effectiveMode(agent, selected, native) {
  return selected || native || null;
}

/** Whether the mode runs the agent without any sandbox. */
export const isFullAccess = (value) => value === FULL_ACCESS;

/**
 * WebAiTeX's own answer to a request while the conversation is in `mode`,
 * or null when the request waits for the user. `question`: a question to
 * the user (AskUserQuestion, Codex's requestUserInput), never answered
 * automatically; `planExit`: Claude Code's ExitPlanMode, which leaves Plan
 * and is the user's to approve.
 */
export function autoDecision(agent, mode, { question = false, planExit = false } = {}) {
  if (question || planExit) return null;
  const k = modeKind(agent, mode);
  if (k === 'allow') return 'allow';
  if (k === 'deny') return 'deny';
  return null;
}

/** Whether a network switch is on (both start on; only `false` turns them off). */
export const networkOn = (settings, agent) => (agent === 'codex' ? (settings || {}).networkAccess !== false : (settings || {}).webTools !== false);

/** Whether the agent has a network switch (Antigravity's network use follows its own permission rules). */
export const hasNetworkSwitch = (agent) => agent === 'codex' || agent === 'claude';
