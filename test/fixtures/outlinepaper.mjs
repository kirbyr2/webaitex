// A paper for the document's navigation rail: included files, an appendix, a
// section without a number, named and unlabelled theorems, a tagged formula.
const words = (n, w = 'Some ordinary words of the running text stand here so that the paper has pages to read. ') => w.repeat(n);
export const OUTLINE = {
  'paper/main.tex': String.raw`\documentclass[11pt]{article}
\usepackage{amsmath,amsthm,amssymb,lipsum}
\input{macros}
\numberwithin{equation}{section}
\title{A paper with an outline}\author{A. Uthor}
\begin{document}
\maketitle
\section{Introduction}\label{sec:intro}
${words(20)}
\begin{equation}\label{eq:one}
  a^2 + b^2 = c^2.
\end{equation}
${words(12)}
\begin{thm}[Parseval]\label{thm:pars}
For all $f\in L^2$ we have $\norm{f}=\norm{\hat f}$, which is used below.
\end{thm}
\begin{proof} Clear from \eqref{eq:one}. \end{proof}
\section*{Notation}
${words(14)}

\begin{lem}
An unlabelled lemma about \emph{things} and $\R$.
\begin{align}
  x &= y, \label{eq:x} \\
  y &= z, \notag \\
  z &= w \tag{$\ast$}, \\
  w &= v.
\end{align}
\end{lem}
${words(12)}
\input{chapters/two}
\appendix
\section{Proof of Theorem \ref{thm:pars} in $\R$}
${words(25)}
\begin{equation} u = v \end{equation}
\begin{rem} A remark without a number. \end{rem}
${words(30)}
\end{document}
`,
  'paper/macros.tex': String.raw`\newtheorem{thm}{Theorem}[section]
\newtheorem{lem}[thm]{Lemma}
\theoremstyle{definition}
\newtheorem{defn}[thm]{Definition}
\newtheorem*{rem}{Remark}
\newcommand{\R}{\mathbb{R}}
\newcommand{\norm}[1]{\lVert #1\rVert}
\newcommand{\be}{\begin{equation}}
\newcommand{\ee}{\end{equation}}
`,
  'paper/chapters/two.tex': String.raw`\section{Main results}\label{sec:main}
${words(20)}
\subsection{A subsection with $\norm{T}\le C$}
${words(16)}
% \section{Commented out}
\begin{defn} A \textbf{thing} is a thing. \end{defn}
${words(8)}
\be
  p = q
\ee
\begin{gather}
 1 = 1 \\
 2 = 2
\end{gather}
${words(22)}
\subsubsection{Deeper still}
${words(16)}
\begin{thm} Another one, without a label. \end{thm}
${words(20)}
`,
};
/** What the rail shows with all kinds on, as it reads in the PDF: [level, kind, name, the words after it]. */
export const OUTLINE_ENTRIES = [
  [0, 'section', '1 Introduction'], [1, 'formula', '(1.1)'], [1, 'theorem', 'Theorem 1.1 (Parseval)'],
  [0, 'section', 'Notation'], [1, 'theorem', 'Lemma 1.2'], [1, 'formula', '(1.2)'], [1, 'formula', '(∗)'], [1, 'formula', '(1.3)'],
  [0, 'section', '2 Main results'], [1, 'section', '2.1 A subsection with ∥T∥≤C'], [2, 'theorem', 'Definition 2.1'], [2, 'formula', '(2.1)'], [2, 'formula', '(2.2)'], [2, 'formula', '(2.3)'],
  [2, 'section', '2.1.1 Deeper still'], [3, 'theorem', 'Theorem 2.2'],
  [0, 'section', 'A Proof of Theorem 1.1 in R'], [1, 'formula', '(A.1)'], [1, 'theorem', 'Remark'],
];
