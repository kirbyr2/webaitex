// An agent's permission request or question. In the chat (computers) it is a
// card after the messages. On a phone the request is above the message box,
// one at a time, whatever the messages do meanwhile (still loading, scrolled
// up): what it is about first, the rest to expand (update38 §15). An answer
// that could not be sent says so, and can be given again.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { respondApproval } from '../actions.js';
import { requestParts, splitOptions } from '../approvals.js';

/** Sends one answer to this request only. */
function useAnswer(agent, sessionId, req) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const answer = async (decision, answers) => {
    if (busy) return;
    setBusy(decision); setError(null);
    const e = await respondApproval(agent, sessionId, req.requestId, decision, answers);
    setBusy(null);
    if (e) setError(e);
  };
  return { busy, error, answer };
}
const Failed = ({ error }) => (error ? <div class="approval-error" role="alert">{t('Not sent: {e}', { e: error })} {t('Choose again to retry.')}</div> : null);
const primary = (o) => ['allow', 'accept'].includes(o.id);

function Questions({ req, answers, setAnswers, phone }) {
  return (req.questions || []).map((q, i) => {
    const k = q.id || q.question;
    return (
      <div class="approval-q" key={i}>
        <div>{q.question || q.header}</div>
        <div class="approval-opts">
          {(q.options || []).map((o) => (
            <button key={o.label} class={`btn small ${answers[k] === o.label ? 'primary' : ''}`} aria-pressed={answers[k] === o.label} title={o.description || ''} onClick={() => setAnswers({ ...answers, [k]: o.label })}>
              {o.label}{phone && o.description && <span class="approval-hint">{o.description}</span>}
            </button>
          ))}
        </div>
      </div>
    );
  });
}

export function ApprovalCard({ agent, sessionId, req, menu }) {
  const [answers, setAnswers] = useState({});
  const { busy, error, answer } = useAnswer(agent, sessionId, req);
  const question = req.kind === 'question';
  return (
    <div class="approval" data-request-id={req.requestId}>
      <div class="approval-title">{t(req.title)}</div>
      {question ? <Questions req={req} answers={answers} setAnswers={setAnswers} /> : <>
        {req.tool && <div class="muted small">{req.tool}</div>}
        {(req.detail || req.input) && <pre class="approval-detail">{req.detail || JSON.stringify(req.input, null, 2)}</pre>}
      </>}
      <Failed error={error} />
      <div class="approval-actions">
        {question ? <>
          <button class="btn" disabled={!!busy} onClick={() => answer('deny')}>{t('Dismiss')}</button>
          <button class="btn primary" disabled={!!busy} onClick={() => answer('allow', answers)}>{t('Answer')}</button>
        </> : <>
          {req.options.map((o) => <button key={o.id} class={`btn ${primary(o) ? 'primary' : ''}`} data-option={o.id} disabled={!!busy} title={o.scope || undefined} onClick={() => answer(o.id)}>{t(o.label)}</button>)}
          {menu}
        </>}
      </div>
    </div>
  );
}

// A request that takes the place of another does not take the end of a double tap.
const SETTLE_MS = 500;

/** The phone's: the oldest request of the conversation. */
export function ApprovalDock({ agent, sessionId, requests, menu }) {
  const req = requests[0];
  const last = useRef(null);
  // (Two conversations' requests can have the same id.)
  const id = `${sessionId}:${req.requestId}`;
  const replaced = !!last.current && last.current !== id;
  useEffect(() => { last.current = id; }, [id]);
  return (
    <section class="approval-dock" aria-label={t('Waiting for approval')}>
      <PhoneApproval key={id} agent={agent} sessionId={sessionId} req={req} total={requests.length} menu={menu} settle={replaced} />
    </section>
  );
}

function PhoneApproval({ agent, sessionId, req, total, menu, settle }) {
  const [answers, setAnswers] = useState({});
  const [all, setAll] = useState(false);
  const [more, setMore] = useState(false);
  const { busy, error, answer } = useAnswer(agent, sessionId, req);
  const [ready, setReady] = useState(!settle);
  useEffect(() => {
    if (ready) return undefined;
    const timer = setTimeout(() => setReady(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  const off = !!busy || !ready;
  const question = req.kind === 'question';
  const { target, reason, rest } = requestParts(req);
  const long = target.length > 160 || target.split('\n').length > 4 || reason.length > 140 || !!rest;
  const { main, more: others } = splitOptions(req.options);
  const option = (o) => (
    <button key={o.id} class={`btn ${primary(o) ? 'primary' : ''}`} data-option={o.id} disabled={off} onClick={() => answer(o.id)}>
      {busy === o.id && <span class="spinner" />}{t(o.label)}{o.scope && <span class="approval-hint">{o.scope}</span>}
    </button>
  );
  return (
    <div class={`approval ${all ? 'all' : ''}`} data-request-id={req.requestId}>
      <div class="approval-status" role="status">{question ? t('Waiting for your answer') : t('Waiting for approval')}{total > 1 && <span class="approval-count">{t('1 of {n}', { n: total })}</span>}</div>
      <div class="approval-body">
        <div class="approval-title">{t(req.title)}</div>
        {question ? <Questions req={req} answers={answers} setAnswers={setAnswers} phone /> : <>
          {target && <pre class="approval-target">{target}</pre>}
          {reason && <div class="approval-reason">{reason}</div>}
          {all && rest && <pre class="approval-detail">{typeof rest === 'string' ? rest : JSON.stringify(rest, null, 2)}</pre>}
          {long && <button class="link-btn approval-all" data-action="approval-details" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('Hide details') : t('Show details')}</button>}
        </>}
      </div>
      <Failed error={error} />
      <div class="approval-actions">
        {question ? <>
          <button class="btn primary" disabled={off} onClick={() => answer('allow', answers)}>{t('Answer')}</button>
          <button class="btn" disabled={off} onClick={() => answer('deny')}>{t('Dismiss')}</button>
        </> : <>
          {main.map(option)}
          {more && others.map(option)}
          {others.length > 0 && !more && <button class="btn" data-action="more-choices" aria-expanded="false" onClick={() => setMore(true)}>{t('More choices ({n})', { n: others.length })}</button>}
          {menu}
        </>}
      </div>
    </div>
  );
}
