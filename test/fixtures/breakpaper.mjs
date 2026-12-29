// A paper whose marked sentence (inline formulas, a footnote) runs onto the
// next page, or stands within one: only the number of lines before it differs.
// Running heads, page numbers; a figure that floats to the top of a page.
const LATER = 'The bounded operators considered here act on a separable space and we collect the estimates that are needed later in the argument. ';
const HEADS = `\\makeatletter
\\def\\ps@run{\\def\\@oddhead{Running Head of the Paper\\hfil A. Author}\\let\\@evenhead\\@oddhead\\def\\@oddfoot{\\hfil\\thepage\\hfil}\\let\\@evenfoot\\@oddfoot}
\\makeatother\\pagestyle{run}`;
export const FIRST = 'Marked sentences begin';
export const LAST = 'the final word';
export const FIGURE = `\\begin{figure}[t]
\\centering\\rule{3cm}{2cm}

Inside label
\\caption{A picture at the top of a page.}
\\end{figure}
`;

/** lines: how many one-line paragraphs stand before the sentence; two: two columns; long: so many paragraphs inside the marked text; hyphen: a word divided at the end of the page. */
export const breakPaper = ({ lines = 41, two = false, figure = false, foot = true, long = 0, hyphen = false } = {}) => `\\documentclass[10pt${two ? ',twocolumn' : ''}]{article}
\\usepackage{amsmath,graphicx}
${HEADS}\\brokenpenalty=0
\\begin{document}
${Array.from({ length: lines }, (_, i) => `Short line ${i + 1}.\n`).join('\n')}
${figure ? FIGURE : ''}${FIRST} here with a formula $a^2+b^2=c^2$ and it goes on for a while,
so that it needs several lines${foot ? '\\footnote{The footnote about the sentence stands at the bottom of its page.}' : ''} to be written down in full,
${hyphen ? 'as demon\\-strations want it' : 'because we want it'} to run over the end of a page with $x_i \\le f(t)$ and then to
continue on the following page until it stops with
${LAST}.
${Array.from({ length: long }, (_, i) => `\nMiddle paragraph ${i + 1}. ${LATER}${LATER}\n`).join('')}
${Array.from({ length: 30 }, (_, i) => `Later paragraph ${i + 1}. ${LATER}\n`).join('\n')}
\\end{document}
`;
