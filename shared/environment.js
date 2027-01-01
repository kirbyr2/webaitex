// The environment instructions (update44, update46): what every agent is told
// about working in WebAiTeX, by the type of the repository (repotypes.js). The
// server sends them (server/agents/instructions.js); the new conversation page
// shows them as they are.
const READER = 'The user reads this project in WebAiTeX, next to your replies.';
const places = (examples) => `- Give places in files as links with the path from the project root, not as bare line numbers: ${examples}.`;
const marks = (what, example) => `- To mark words in ${what}, copy them exactly from the source into the link's title: ${example}. The text in the brackets opens beside them; in your reply, only its first line shows. Add the colon and an explanation only where one is needed; explain, don't restate.`;
const page = (href) => `- When interaction would explain better than text, write a self-contained page to .webaitex-local/explain/<name>.html and link it. Its scripts run without network, and KaTeX is already loaded as \`katex\`. In it, link the passages it explains by the same paths: href="${href}".`;
const EDITING = '- When editing, don\'t reflow text you don\'t change.';

export const ENVIRONMENT = {
  paper: [
    `${READER} Replies render math, mermaid, the paper's own macros, \\eqref{…}, \\ref{…} and \\cite{…}.`,
    places('[proof of Lemma 2](<sections/intro.tex:120-135>), [main estimate](<main.pdf#page=3>)'),
    marks('the PDF', '[by orthogonality: the cross term in $\\|u+v\\|^2$ vanishes because $\\langle u,v\\rangle=0$](<sections/intro.tex:135> "orthogonal")'),
    page('sections/intro.tex:120'),
    EDITING,
    '- WebAiTeX compiles the paper by itself; to check a compile yourself, run latexmk with -outdir in $TMPDIR.',
  ].join('\n'),
  notes: [
    `${READER} Replies and Markdown files render math ($…$, $$…$$) and mermaid.`,
    places('[definition of capacity](<notes/capacity.md:40-52>)'),
    marks('the preview of a Markdown file', '[by countable subadditivity: the union has capacity zero because every term in the upper bound $\\sum_n \\operatorname{cap}(E_n)$ is zero](<notes/capacity.md:46> "is negligible")'),
    page('notes/capacity.md:40'),
    EDITING,
  ].join('\n'),
  code: [
    `${READER} Replies render math and mermaid.`,
    places('[the parser](<src/parse.js:120-135>)'),
    page('src/parse.js:120'),
    EDITING,
  ].join('\n'),
};
