// What is read aloud of a reply, in which language and by which of the
// device's voices (update46). No state and no sound here: readaloud.js speaks.

// --- The language -----------------------------------------------------------

// Words that tell languages in Latin letters apart.
const WORDS = {
  en: 'the of and to is in that for with this are we it as by be not from which on',
  fr: 'le la les des une est et dans que pour qui sur pas avec ce cette nous on il sont du',
  de: 'der die das und ist nicht ein eine von mit den für auf dem wir zu sich im auch es',
  es: 'el la los las una es y en que para por con no se del lo como más esta son',
  it: 'il la gli una è di che per non con del della sono nel si come anche questo le',
  pt: 'o a os as uma é de que para não com do da em se como mais são isso por',
};
const WORDS_OF = Object.entries(WORDS).map(([code, words]) => [code, new Set(words.split(' '))]);
const SCRIPTS = { ru: /\p{Script=Cyrillic}{2,}/gu, ko: /\p{Script=Hangul}+/gu, ar: /\p{Script=Arabic}{2,}/gu, he: /\p{Script=Hebrew}{2,}/gu, el: /\p{Script=Greek}{2,}/gu, hi: /\p{Script=Devanagari}+/gu, th: /\p{Script=Thai}+/gu };
// Common characters that are written in one of the two ways only.
const SIMPLIFIED = /[这个们为来时说对会过还没样发经现实点问题种应该关间证设类则与给从两区数义论结单连续极阶负变换图边开产总满值确条线误书读写请让进运动环带处组标记动态积继归纳尔维积级简显]/g;
const TRADITIONAL = /[這個們為來時說對會過還沒樣發經現實點問題種應該關間證設類則與給從兩區數義論結單連續極階負變換圖邊開產總滿值確條線誤書讀寫請讓進運動環帶處組標記動態積繼歸納爾維積級簡顯]/g;
const BOTH = new Set([...TRADITIONAL.source].filter((c) => SIMPLIFIED.source.includes(c)));
const count = (text, re) => (text.match(re) || []).length;
const written = (text, re) => (text.match(re) || []).filter((c) => !BOTH.has(c)).length;

/** A reply's Markdown without what is no prose: code, formulas, addresses. */
const prose = (md) => md.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\2[`~]*[ \t]*$|$(?![\s\S]))/gm, ' ').replace(/`[^`\n]*`/g, ' ')
  .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g, ' ').replace(/\]\((?:<[^>\n]*>|[^()\s]*)(?:\s+"[^"\n]*")?\)/g, '] ').replace(/https?:\/\/\S+/g, ' ');

/**
 * The language most of a reply is in, as the voices name it: 'en', 'fr', …,
 * 'zh-Hans' or 'zh-Hant'. A voice for another script reads English words in
 * between, but an English one no other script: a mixed reply counts as
 * written in the other one as soon as that is a fifth of it.
 */
export function languageOf(md) {
  const text = prose(md);
  const latin = text.match(/\p{Script=Latin}{2,}/gu) || [];
  const han = count(text, /\p{Script=Han}/gu);
  const kana = count(text, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const units = { ...Object.fromEntries(Object.entries(SCRIPTS).map(([code, re]) => [code, count(text, re)])), han: (han + kana) / 2 }; // (about two characters a word)
  const [most, n] = Object.entries(units).sort((a, b) => b[1] - a[1])[0];
  if (n && n >= latin.length / 4) {
    if (most !== 'han') return most;
    if (kana > (han + kana) / 10) return 'ja';
    return written(text, TRADITIONAL) > written(text, SIMPLIFIED) ? 'zh-Hant' : 'zh-Hans';
  }
  const found = WORDS_OF.map(([code, words]) => [code, latin.reduce((k, w) => k + (words.has(w.toLowerCase()) ? 1 : 0), 0)]);
  const best = found.reduce((a, b) => (b[1] > a[1] ? b : a));
  return best[1] ? best[0] : 'en';
}

// --- The voice --------------------------------------------------------------

/** A voice's language as [language, region]: devices write en-US, en_US, cmn-Hans-CN or zh_CN_#Hans. */
function spoken(voice) {
  const [first = '', ...rest] = String(voice.lang || '').replace(/_/g, '-').replace(/#/g, '').split('-');
  const region = rest.find((x) => /^([a-z]{2}|\d{3})$/i.test(x)) || '';
  const script = rest.find((x) => /^han[st]$/i.test(x)) || '';
  const base = first.toLowerCase();
  if (['cmn', 'yue', 'zh'].includes(base)) return ['zh', base === 'yue' ? 'HK' : region.toUpperCase() || (/hant/i.test(script) ? 'TW' : 'CN')];
  return [base, region.toUpperCase()];
}
// Apple's joke voices and its old robotic ones: only where there is no other.
const ODD = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Good News|Hysterical|Jester|Organ|Pipe Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Kathy|Princess|Ralph|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/;
// Without a default: the ones Apple's systems come with for the language.
const PLAIN = /^(?:(?:Samantha|Daniel|Karen|Ting-?Ting|Mei-?Jia|Kyoko|Yuna|Thomas|Am[eé]lie|Anna|Milena|M[oó]nica|Paulina|Alice|Luciana|Joana)\b|婷婷|美佳)/i;
const REGION = { en: 'US', fr: 'FR', de: 'DE', es: 'ES', it: 'IT', pt: 'BR', ja: 'JP', ko: 'KR', ru: 'RU', 'zh-Hans': 'CN', 'zh-Hant': 'TW' };

/**
 * The device's voice for a language, or null. Only voices that work on the
 * device itself: the others send the text to a service. The system's own
 * choice first, then the reader's region (locales: navigator.languages).
 */
export function voiceFor(voices, language, locales = []) {
  const [base, script] = language.split('-');
  const mine = script ? null : locales.map((l) => spoken({ lang: l })).find(([b, r]) => b === base && r);
  const rank = (v) => {
    const [, region] = spoken(v);
    const wanted = region === ((mine && mine[1]) || REGION[language]);
    return [
      !ODD.test(v.name),
      !script || wanted || (script === 'Hant' && region === 'HK') || region === 'SG', // (the other way of writing isn't read well)
      region !== 'HK', // Cantonese, for Mandarin
      !!v.default,
      wanted,
      /premium|enhanced/i.test(`${v.name} ${v.voiceURI}`),
      PLAIN.test(v.name),
    ].reduce((n, yes) => 2 * n + (yes ? 1 : 0), 0);
  };
  return voices.filter((v) => v.localService && spoken(v)[0] === base).reduce((best, v) => (!best || rank(v) > rank(best) ? v : best), null);
}

// --- The text ---------------------------------------------------------------

const BLOCKS = new Set(['P', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'CAPTION', 'BLOCKQUOTE', 'DIV', 'SECTION', 'DETAILS', 'SUMMARY', 'HR', 'BR']);
const SILENT = 'pre, [data-ui], .math-display, svg, img, video, audio, script, style, template';

/** What is read of a reply's text as it is shown (its elements), one string for each paragraph, item or row. */
export function readText(roots) {
  const out = [];
  let now = '';
  const end = () => { const s = now.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, ''); if (/[\p{L}\p{N}]/u.test(s)) out.push(s); now = ''; };
  const walk = (node) => {
    if (node.nodeType === 3) { now += node.data; return; }
    if (node.nodeType !== 1 || node.matches(SILENT)) return;
    // A formula in a line, as it is written; so is one that can't be shown.
    if (node.matches('.math-inline, .math-error')) {
      const tex = node.getAttribute('data-tex') || '';
      if (!/^(\$\$|\\\[|\\begin)/.test(tex)) now += tex.replace(/^(\$|\\\()([\s\S]*?)(\$|\\\))$/, '$2');
      return;
    }
    const block = BLOCKS.has(node.tagName);
    if (block) end();
    for (const c of node.childNodes) walk(c);
    if (block) end();
    else if (node.tagName === 'TD' || node.tagName === 'TH') now += ', ';
  };
  for (const r of roots) { walk(r); end(); }
  return out;
}

const MOST = 400; // characters at once: some devices stop in the middle of long texts
/** The pieces that are spoken one after another: paragraphs, long ones cut between sentences. */
export function pieces(paragraphs, language, most = MOST) {
  const cut = new Intl.Segmenter(language, { granularity: 'sentence' });
  const words = new Intl.Segmenter(language, { granularity: 'word' });
  const out = [];
  for (const p of paragraphs) {
    if (p.length <= most) { out.push(p); continue; }
    let now = '';
    const add = (s) => { if (now && now.length + s.length > most) { out.push(now.trim()); now = ''; } now += s; };
    for (const { segment: s } of cut.segment(p)) {
      if (s.length <= most) { add(s); continue; }
      // A sentence that is too long: at its commas, else between words.
      for (const part of s.match(/[^,;:，；：、]+[,;:，；：、]*\s*|[,;:，；：、]+\s*/g)) {
        if (part.length <= most) { add(part); continue; }
        for (const { segment: w } of words.segment(part)) for (let i = 0; i < w.length; i += most) add(w.slice(i, i + most));
      }
    }
    if (now.trim()) out.push(now.trim());
  }
  return out.filter(Boolean);
}
