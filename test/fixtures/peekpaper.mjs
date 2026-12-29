// A paper of more than 100 pages for the hover previews (update42): its first
// page refers to a formula, a theorem and the bibliography near the end, to
// something on the first page and to a label the PDF doesn't have yet.
const words = 'We continue with the next step of the argument and recall what was shown before, so that the reader can follow every line without going back. ';
const para = (n, k = 4) => `Paragraph ${n} of the text. ${words.repeat(k)}`;
export const PAGES = 112;
export const PEEK_TEX = `\\documentclass{article}
\\usepackage{amsmath,amsthm}
\\usepackage[hidelinks]{hyperref}
\\newtheorem{theorem}{Theorem}
\\begin{document}
\\section{Beginning}\\label{sec:begin}
First of all, see~\\eqref{eq:first}, \\eqref{eq:mid}, Theorem~\\ref{thm:mid}, \\cite{knuth} and Section~\\ref{sec:end}.
\\begin{equation}\\label{eq:first}
a + b = c .
\\end{equation}
${para(0)}
${Array.from({ length: PAGES - 2 }, (_, i) => `\\newpage
\\section{Part ${i + 1}}
${para(`${i + 1}a`)}

${i === 59 ? `\\begin{equation}\\label{eq:mid}
x^2 + y^2 = z^2 .
\\end{equation}
\\begin{theorem}\\label{thm:mid}
Every middle page has a theorem.
\\end{theorem}` : para(`${i + 1}b`)}

${para(`${i + 1}c`, 3)} Back to~\\eqref{eq:first}.`).join('\n')}
\\newpage
\\section{The end}\\label{sec:end}
${para('last')}
\\begin{thebibliography}{9}
\\bibitem{lamport} L. Lamport, LaTeX, 1994.
\\bibitem{knuth} D. Knuth, The TeXbook, 1984.
\\end{thebibliography}
\\end{document}
`;
