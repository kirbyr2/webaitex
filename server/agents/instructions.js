// Instructions WebAiTeX adds to every agent session, through each agent's own
// way of adding instructions (Claude Code: --append-system-prompt; Codex: the
// thread's developer instructions). Each session already has a private
// $TMPDIR (server/sandbox.js).

/** WebAiTeX builds the paper itself; an agent's own check compiles in its temporary directory. */
export const COMPILE_INSTRUCTION = 'WebAiTeX compiles the paper by itself after your changes; to check that it compiles, run latexmk with -outdir in your temporary directory ($TMPDIR), never in the paper\'s output directory.';
