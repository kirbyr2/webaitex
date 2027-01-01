// Inline SVG icons (stroke style, 24px grid).
const S = ({ children, size = 18, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...p}>{children}</svg>
);

export const IconFiles = (p) => <S {...p}><path d="M8 3h7l4 4v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M15 3v4h4" /><path d="M4 7v12a3 3 0 0 0 3 3h8" /></S>;
export const IconSearch = (p) => <S {...p}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></S>;
export const IconWarning = (p) => <S {...p}><path d="M12 3.5L2.5 20h19z" /><path d="M12 10v4.5" /><path d="M12 17.2v.3" /></S>;
// The models' marks: the OpenAI mark for GPT, Claude's star for Claude (the
// sidebar, the panels, replies). The harnesses' own marks, Codex and Claude
// Code, are below (Settings → Agents shows "harness + model"); their
// originals are in branding/harness-icons/.
export const IconGpt = ({ size = 18, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M13.795 23.856q-1.188 0-2.256-.448a6.1 6.1 0 0 1-1.9-1.247 5.8 5.8 0 0 1-1.875.306 5.8 5.8 0 0 1-2.944-.777 6.1 6.1 0 0 1-2.184-2.12q-.807-1.34-.808-2.99 0-.682.19-1.482a6.3 6.3 0 0 1-1.472-2.002 5.76 5.76 0 0 1 .024-4.85q.546-1.177 1.52-2.024a5.5 5.5 0 0 1 2.303-1.2A5.55 5.55 0 0 1 5.485 2.62 6.06 6.06 0 0 1 7.575.925 5.85 5.85 0 0 1 10.21.313q1.187 0 2.255.447a6.1 6.1 0 0 1 1.9 1.248 5.8 5.8 0 0 1 1.875-.306q1.59 0 2.944.776a5.9 5.9 0 0 1 2.16 2.12q.832 1.34.832 2.99 0 .682-.19 1.483a6.2 6.2 0 0 1 1.472 2.024q.522 1.13.522 2.378 0 1.272-.546 2.449a6.1 6.1 0 0 1-1.543 2.048 5.45 5.45 0 0 1-2.28 1.177 5.4 5.4 0 0 1-1.115 2.402 5.8 5.8 0 0 1-2.066 1.695 5.85 5.85 0 0 1-2.635.612M7.93 20.913q1.188 0 2.066-.495l4.463-2.542a.52.52 0 0 0 .238-.448v-2.024L8.95 18.676a.97.97 0 0 1-1.044 0L3.419 16.11a.7.7 0 0 1-.024.165v.282q0 1.201.57 2.213.594.99 1.639 1.554 1.044.59 2.326.589m.238-3.838q.143.07.26.07a.46.46 0 0 0 .238-.07l1.781-1.012-5.722-3.296q-.522-.306-.522-.918v-5.11a4.27 4.27 0 0 0-1.9 1.602 4.13 4.13 0 0 0-.712 2.354q0 1.155.594 2.213.593 1.06 1.543 1.601zm5.627 5.227q1.258 0 2.279-.565a4.25 4.25 0 0 0 1.614-1.554q.594-.99.594-2.213v-5.085q0-.283-.237-.424l-1.805-1.036v6.568q0 .613-.522.919l-4.487 2.566q1.163.825 2.564.824m.902-8.617v-3.202l-2.683-1.507-2.707 1.507v3.202l2.707 1.507zm-6.933-7.51q0-.612.522-.918l4.488-2.567a4.34 4.34 0 0 0-2.564-.824q-1.26 0-2.28.565a4.25 4.25 0 0 0-1.614 1.554q-.57.99-.57 2.213v5.062q0 .283.237.447l1.781 1.036zm12.061 11.253a4.13 4.13 0 0 0 1.876-1.6 4.2 4.2 0 0 0 .712-2.355q0-1.154-.593-2.213-.594-1.06-1.544-1.6l-4.44-2.543q-.142-.095-.26-.071a.46.46 0 0 0-.238.07l-1.78.99 5.745 3.319q.26.141.38.377a.9.9 0 0 1 .142.518zm-4.772-11.96q.522-.33 1.045 0l4.51 2.614v-.424q0-1.13-.57-2.142a4.1 4.1 0 0 0-1.59-1.648q-1.02-.613-2.374-.613-1.187 0-2.066.495L9.545 6.292a.52.52 0 0 0-.238.448v2.025z" />
  </svg>
);
export const IconClaude = ({ size = 18, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...p}>
    <g stroke="#d97757" stroke-width="2.2" stroke-linecap="round">
      {[0, 30, 60, 90, 120, 150].map((a) => <line key={a} x1="12" y1="3" x2="12" y2="21" transform={`rotate(${a} 12 12)`} />)}
    </g>
  </svg>
);
/** The Codex harness's mark. */
export const IconCodex = ({ size = 18, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <path fill-rule="evenodd" clip-rule="evenodd" d="M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z" />
  </svg>
);
// Each drawing of a mark with a gradient has its own gradient id, since several are on a page.
let agyIds = 0;
/** Gemini's mark (update38): the four-pointed star in its gradient, for Antigravity's model. */
export const IconGemini = ({ size = 18, ...p }) => {
  const id = `gemini-grad-${(agyIds += 1)}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" data-mark="gemini" {...p}>
      <defs>
        <linearGradient id={id} x1="3" y1="19" x2="20" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#4285f4" /><stop offset="0.55" stop-color="#9b72cb" /><stop offset="1" stop-color="#d96570" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id})`} d="M12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0z" />
    </svg>
  );
};
/** The Antigravity harness's mark (update33): an arch in its gradient (blue, violet, red). */
export const IconAntigravity = ({ size = 18, ...p }) => {
  const id = `agy-grad-${(agyIds += 1)}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...p}>
      <defs>
        <linearGradient id={id} x1="2" y1="20" x2="22" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#3b7cf0" /><stop offset="0.5" stop-color="#8a5ae0" /><stop offset="1" stop-color="#e0514a" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id})`} d="M12 2.2c-1.6 0-2.7 1.1-3.6 3.1L3.1 17.6c-.9 2.1-.1 3.9 1.6 4.2 1.3.2 2.2-.5 3-2.1l2.3-4.7c.5-1 1.2-1.5 2-1.5s1.5.5 2 1.5l2.3 4.7c.8 1.6 1.7 2.3 3 2.1 1.7-.3 2.5-2.1 1.6-4.2L15.6 5.3c-.9-2-2-3.1-3.6-3.1z" />
    </svg>
  );
};
/** The Claude Code harness's mark. */
export const IconClaudeCode = ({ size = 18, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...p}>
    <path fill="#d97757" fill-rule="evenodd" clip-rule="evenodd" d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z" />
  </svg>
);
export const IconGit = (p) => <S {...p}><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10" /><path d="M18 10c0 4-6 3-11.5 7.5" /></S>;
export const IconSettings = (p) => <S {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></S>;
export const IconFolder = (p) => <S {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></S>;
export const IconRecent = (p) => <S {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></S>;
export const IconReveal = (p) => <S {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3" /><path d="M3 7v10a2 2 0 0 0 2 2h6" /><circle cx="17" cy="16" r="3" /><path d="M19.2 18.2 21.5 20.5" /></S>;
export const IconFile = (p) => <S {...p}><path d="M7 3h7l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v4h4" /><path d="M9 13h6M9 17h4" /></S>;
export const IconPdf = (p) => <S {...p}><path d="M7 3h7l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v4h4" /><text x="7.3" y="17" font-size="5.5" stroke="none" fill="currentColor" font-family="sans-serif" font-weight="700">PDF</text></S>;
export const IconChevronRight = (p) => <S {...p}><path d="M9 6l6 6-6 6" /></S>;
export const IconChevronDown = (p) => <S {...p}><path d="M6 9l6 6 6-6" /></S>;
export const IconChevronLeft = (p) => <S {...p}><path d="M15 6l-6 6 6 6" /></S>;
export const IconClose = (p) => <S {...p}><path d="M6 6l12 12M18 6L6 18" /></S>;
export const IconPlus = (p) => <S {...p}><path d="M12 5v14M5 12h14" /></S>;
export const IconPanelHide = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15.5 10l-2 2 2 2" /></S>;
export const IconMaximize = (p) => <S {...p}><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></S>;
export const IconMinimize = (p) => <S {...p}><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></S>;
export const IconSort = (p) => <S {...p}><path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5" /></S>;
export const IconFilter = (p) => <S {...p}><path d="M3.5 5h17l-6.5 8v6l-4-2v-4z" /></S>;
export const IconGrip = (p) => <S {...p}><path d="M9 5.5v.01M15 5.5v.01M9 12v.01M15 12v.01M9 18.5v.01M15 18.5v.01" stroke-width="2.6" stroke-linecap="round" /></S>;
export const IconMinus = (p) => <S {...p}><path d="M5 12h14" /></S>;
export const IconUpload = (p) => <S {...p}><path d="M12 16V4M7 9l5-5 5 5" /><path d="M5 20h14" /></S>;
export const IconPrint = (p) => <S {...p}><path d="M7 9V3h10v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" /></S>;
export const IconDownload = (p) => <S {...p}><path d="M12 4v12M7 11l5 5 5-5" /><path d="M5 20h14" /></S>;
export const IconSend = (p) => <S {...p}><path d="M4 12 20 4l-4 16-4-7z" /><path d="m12 13 8-9" /></S>;
export const IconReturn = (p) => <S {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></S>;
export const IconPin = ({ filled = false, ...p }) => <S {...p}><path d="M9 4h6l-1 6 3 3H7l3-3z" fill={filled ? 'currentColor' : 'none'} /><path d="M12 13v7" /></S>;
export const IconNewFile = (p) => <S {...p}><path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z" /><path d="M13 3v6h6" /><path d="M12 12v6M9 15h6" /></S>;
export const IconNewFolder = (p) => <S {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 10v6M9 13h6" /></S>;
export const IconPointer = (p) => <S {...p}><path d="m5 3 14 10-7 1-3 7z" /></S>;
export const IconTextCursor = (p) => <S {...p}><path d="M9 4h6M9 20h6M12 4v16" /></S>;
export const IconRect = (p) => <S {...p}><rect x="4" y="5" width="16" height="14" rx="1.5" stroke-dasharray="3 2.5" /></S>;
export const IconChanges = (p) => <S {...p}><path d="M7 3h7l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v4h4" /><path d="M11.5 9.5v5M9 12h5M9 17h5" /></S>;
export const IconPause = ({ size = 18, ...p }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...p}><path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z" fill="currentColor" /></svg>;
export const IconMicrophone = (p) => <S {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6" /></S>;
/** Underlined lines with a bubble beside them: a reply's marks in the document. */
export const IconMarks = (p) => <S {...p}><path d="M4 6h9M4 11.5h9M4 17h9M4 20h9" /><circle cx="18.5" cy="14.5" r="3" fill="currentColor" /></S>;
export const IconSpeaker = (p) => <S {...p}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" /></S>;
export const IconPlay = ({ size = 18, ...p }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...p}><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>;
export const IconMore = (p) => <S {...p}><circle cx="5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="19" cy="12" r="1" fill="currentColor" /></S>;
export const IconCheck = (p) => <S {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></S>;
export const IconCamera = (p) => <S {...p}><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></S>;
export const IconCode = (p) => <S {...p}><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" /></S>;
export const IconPaperclip = (p) => <S {...p}><path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15 7" /></S>;
export const IconImage = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></S>;
export const IconCopy = (p) => <S {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></S>;
export const IconInfo = (p) => <S {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></S>;
export const IconStop = (p) => <S {...p}><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" /></S>;
export const IconRefresh = (p) => <S {...p}><path d="M20 11a8 8 0 0 0-14.3-4.6L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.6L20 16M20 20v-4h-4" /></S>;
export const IconTrash = (p) => <S {...p}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></S>;
export const IconLink = (p) => <S {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></S>;
export const IconLock = (p) => <S {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></S>;
/** Locate in document: a crosshair inside a circle. */
export const IconLocate = (p) => <S {...p}><circle cx="12" cy="12" r="7" /><path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5" /></S>;
export const IconTarget = (p) => <S {...p}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r=".8" fill="currentColor" /></S>;
export const IconLayout = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M10 4v16" /></S>;
export const IconLayoutV = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 12h18" /></S>;
export const IconExternal = (p) => <S {...p}><path d="M14 4h6v6M20 4l-9 9" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></S>;
export const IconRepo = (p) => <S {...p}><path d="M5 4a2 2 0 0 1 2-2h12v17H7a2 2 0 0 0-2 2z" /><path d="M5 21a2 2 0 0 1 2-2h12v3H7" /></S>;
export const IconTerminal = (p) => <S {...p}><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5" /></S>;
export const IconNoteSource = (p) => <S {...p}><path d="M5 4h14a1 1 0 0 1 1 1v10l-5 5H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" /><path d="M15 20v-5h5" /><path d="M8 9h8M8 12.5h5" /></S>;
export const IconSidebar = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M10 4v16M5 8h3M5 11h3" /></S>;
export const IconEye = (p) => <S {...p}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></S>;
export const IconSplitPanes = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></S>;
export const IconEdit = (p) => <S {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></S>;
export const IconShield = (p) => <S {...p}><path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z" /><path d="M12 8v4.5" /><path d="M12 15.6v.3" /></S>;
const SHIELD = 'M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z';
export const IconShieldPencil = (p) => <S {...p}><path d={SHIELD} /><path d="M9 15.5l.6-2.3 4.2-4.2 1.7 1.7-4.2 4.2z" /></S>;
export const IconShieldSparkle = (p) => <S {...p}><path d={SHIELD} /><path d="M12 7.8l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1z" /></S>;
export const IconShieldSlash = (p) => <S {...p}><path d={SHIELD} /><path d="M8.6 8.6l6.8 6.8" /></S>;
export const IconShieldCheck = (p) => <S {...p}><path d={SHIELD} /><path d="M8.8 12.2l2.2 2.2 4.2-4.6" /></S>;
/** Plan: a clipboard with a top clip and three lines, the last one shorter. */
export const IconClipboardPlan = (p) => <S {...p}><rect x="5.5" y="4.5" width="13" height="16.5" rx="2" /><rect x="9" y="3" width="6" height="3.2" rx="1" /><path d="M8.8 10.5h6.4M8.8 13.8h6.4M8.8 17.1h3.8" /></S>;
export const IconBell = (p) => <S {...p}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></S>;
export const IconArrowDown = (p) => <S {...p}><path d="M12 5v14M6 13l6 6 6-6" /></S>;
export const IconArrowUp = (p) => <S {...p}><path d="M12 19V5M6 11l6-6 6 6" /></S>;
export const IconUndo = (p) => <S {...p}><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4 4.5v4h4" /></S>;
export const IconRedo = (p) => <S {...p}><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M20 4.5v4h-4" /></S>;
/** Speed: filled when on, outlined when off. */
export const IconBolt = ({ size = 18, filled = false, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true" {...p}>
    <path d="M13.5 2.5L5 13.5h6l-1.5 8 8.5-11h-6z" />
  </svg>
);
export const IconShare = (p) => <S {...p}><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4" /></S>;
export const IconMove = (p) => <S {...p}><path d="M3 7h6l2 2h10v10H3z" /><path d="M10 14h7M14 11l3 3-3 3" /></S>;
export const IconArchive = (p) => <S {...p}><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v12h14V8M10 12h4" /></S>;
export const IconMenu = (p) => <S {...p}><path d="M4 6h16M4 12h16M4 18h16" /></S>;
export const IconHome = (p) => <S {...p}><path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" /></S>;

export const IconRotate = ({ size = 16, ...p }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" {...p}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>
);
// Trim (document ⋯ menu): chevrons push in from outside toward the page in the middle, like sliding doors.
export const IconTrimTopBottom = (p) => <S {...p}><rect x="6.5" y="9" width="11" height="6" rx="1" /><path d="M8.5 2.5 12 5.5l3.5-3" /><path d="M8.5 21.5 12 18.5l3.5 3" /></S>;
export const IconTrimAllSides = (p) => <S {...p}><rect x="8.5" y="9" width="7" height="6" rx="1" /><path d="M8.5 2.5 12 5.5l3.5-3" /><path d="M8.5 21.5 12 18.5l3.5 3" /><path d="M2.5 8.5 5.5 12l-3 3.5" /><path d="M21.5 8.5 18.5 12l3 3.5" /></S>;
/** The page outline (document ⋯ menu). */
export const IconOutline = (p) => <S {...p}><path d="M4 6h.01M8 6h12M7 12h.01M11 12h9M7 18h.01M11 18h9" /></S>;
// No trim (document ⋯ menu): four chevrons pushing outward from the page, the whole page shown.
export const IconTrimNone = (p) => <S {...p}><rect x="7.5" y="8.5" width="9" height="7" rx="1" /><path d="M8.5 5.5 12 2.5l3.5 3" /><path d="M8.5 18.5 12 21.5l3.5-3" /><path d="M5.5 8.5 2.5 12l3 3.5" /><path d="M18.5 8.5 21.5 12l-3 3.5" /></S>;
// Back to the composer (a queued message, 0.4.0 §9): ↩, the arrow curving up and back to the left; not a ×.
export const IconBack = (p) => <S {...p}><path d="M9 10 4 15l5 5" /><path d="M4 15h10a6 6 0 0 0 0-12h-4" /></S>;
