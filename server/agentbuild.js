// An agent's own TeX build. WebAiTeX sees an agent's shell command before it
// runs (Claude Code's Bash tool, Codex's commandExecution item). A command that
// builds a paper where WebAiTeX builds it (anywhere but a temporary directory)
// holds the repository's builds until it ends, so the two never write the same
// PDF at once (server/repos.js, Paper.hold in server/papers.js).

const ENGINES = /(^|[^\w.-])(latexmk|pdflatex|xelatex|lualatex|tectonic)(?![\w-])/;
// Options naming the output (or aux) directory: latexmk -outdir/-auxdir, the
// engines' -output-directory, tectonic's --outdir / -o.
const OUTDIR = /(?:^|\s)(?:--?(?:outdir|out-dir|output-directory|auxdir|aux-directory)|-o)(?:=|\s+)("[^"]*"|'[^']*'|\S+)/g;
const TEMP = /^(?:\$\{?TMPDIR\b|\$\(mktemp\b|`mktemp\b|\/tmp(?:\/|$)|\/private\/tmp(?:\/|$)|\/var\/folders\/)/;

/** Whether a shell command builds a paper outside a temporary directory. */
export function isBuildCommand(command) {
  const cmd = Array.isArray(command) ? command.join(' ') : String(command || '');
  if (!ENGINES.test(cmd)) return false;
  const dirs = [...cmd.matchAll(OUTDIR)].map((m) => m[1].replace(/^["']|["']$/g, ''));
  // Every output directory it names is a temporary one: it writes nothing WebAiTeX reads.
  if (dirs.length && dirs.every((d) => TEMP.test(d))) return false;
  return true;
}

/** How long a build command holds WebAiTeX's builds when its end never arrives. */
export const HOLD_LIMIT_MS = 10 * 60_000;
