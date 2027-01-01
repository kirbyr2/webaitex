// The logo of who wrote a reply, in the chat and on its marks in the documents (DocMarks.jsx).
import { useState } from 'preact/hooks';
import { useStore } from '../store.js';
import { agentIcon, agentName } from '../agentnames.js';
import { AgentIcon, UploadedIcon } from './AgentIcon.jsx';

// Tiny identity marks: the user's avatar (upper right of their messages) and
// the model's logo (upper left of replies). With the harness customized and an
// icon uploaded, always that icon (the model name recorded with a reply is the
// harness's view of it); otherwise guessed from the model name (Antigravity's
// replies are Gemini's whichever model wrote them), else the agent's icon. Marks of model families (transparent PNG, built by
// branding/build-model-icons.cjs); the OpenAI mark has a variant for dark themes.
const MODEL_MARKS = [[/claude|opus|sonnet|haiku|fable/i, 'claude', false], [/gpt|codex|openai|^o\d/i, 'openai', true]];
/** quiet: without its name as a tooltip. */
export function ReplyMark({ agent, model, quiet = false }) {
  const [failed, setFailed] = useState(false);
  const custom = useStore((s) => agentIcon(agent, s));
  const title = quiet ? undefined : model || agentName(agent);
  if (custom) return <span class={`reply-mark custom agent-${agent}`} title={title} aria-hidden="true"><UploadedIcon name={custom} size={11} /></span>;
  const hit = model && !failed && agent !== 'antigravity' ? MODEL_MARKS.find(([re]) => re.test(model)) : null;
  if (hit) {
    return (
      <span class="reply-mark" title={title} aria-hidden="true">
        <img class={hit[2] ? 'mark-light' : ''} src={`/model-icons/${hit[1]}.png`} alt="" onError={() => setFailed(true)} />
        {hit[2] && <img class="mark-dark" src={`/model-icons/${hit[1]}-dark.png`} alt="" />}
      </span>
    );
  }
  return <span class={`reply-mark agent-${agent}`} title={title} aria-hidden="true"><AgentIcon agent={agent} size={11} /></span>;
}
