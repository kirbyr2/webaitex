// The environment instructions (update44): what every agent is told about
// working in WebAiTeX, by the type of the repository (repotypes.js). The
// server sends them (server/agents/instructions.js); the new conversation page
// shows them as they are.
const READER = 'The user reads this project in WebAiTeX, next to your replies. Give places in files as links with the path from the project root, not as bare line numbers:';
const EDITING = 'When editing, don\'t reflow text you don\'t change.';

export const ENVIRONMENT = {
  paper: `${READER} [proof of Lemma 2](<sections/intro.tex:120-135>), [main estimate](<main.pdf#page=3>). Replies render math, mermaid, the paper's own macros, \\eqref{…}, \\ref{…} and \\cite{…}. ${EDITING} WebAiTeX compiles the paper by itself; to check a compile yourself, run latexmk with -outdir in $TMPDIR.`,
  notes: `${READER} [definition of capacity](<notes/capacity.md:40-52>). Replies and Markdown files render math ($…$, $$…$$) and mermaid. ${EDITING}`,
  code: `${READER} [the parser](<src/parse.js:120-135>). Replies render math and mermaid. ${EDITING}`,
};
