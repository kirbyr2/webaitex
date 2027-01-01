// The signs of a PDF's page as they are drawn, each with its place (update46,
// item 7): from the page's drawing operations, which name every glyph with its
// width, in the order in which TeX set them. The page's text content only
// gives whole pieces of lines.
import { sign } from '../../shared/texglyphs.js';

const pagesOf = new WeakMap(); // document -> Map(page -> promise)

/** A page's signs: { c (one character each), x, y (the baseline), w, size, base: the page's size }, in points from its top left. Kept with the document. */
export function pageGlyphs(pdfjs, doc, num) {
  let m = pagesOf.get(doc);
  if (!m) pagesOf.set(doc, (m = new Map()));
  if (!m.has(num)) {
    const p = read(pdfjs, doc, num);
    m.set(num, p);
    p.catch(() => m.delete(num));
  }
  return m.get(num);
}

/** A font that was loaded with the operations; null when it can't be had. */
const fontOf = (page, name) => new Promise((resolve) => {
  const store = name.startsWith('g_') ? page.commonObjs : page.objs;
  const timer = setTimeout(() => resolve(null), 1500);
  try { store.get(name, (f) => { clearTimeout(timer); resolve(f || null); }); } catch { clearTimeout(timer); resolve(null); }
});

async function read({ OPS, Util }, doc, num) {
  const page = await doc.getPage(num);
  const { fnArray, argsArray } = await page.getOperatorList();
  const names = new Set();
  fnArray.forEach((fn, i) => { if (fn === OPS.setFont) names.add(argsArray[i][0]); });
  const fonts = new Map();
  await Promise.all([...names].map(async (n) => fonts.set(n, await fontOf(page, n))));
  const [vx, , , vy1] = page.view;
  const c = [];
  const x = []; const y = []; const w = []; const size = [];
  let st = { m: [1, 0, 0, 1, 0, 0], font: null, size: 0, char: 0, word: 0, scale: 1, rise: 0, leading: 0 };
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0]; // the text matrix
  let lx = 0; let ly = 0; let tx = 0; let ty = 0;
  const line = (dx, dy) => { lx += dx; ly += dy; tx = lx; ty = ly; };
  const show = (glyphs) => {
    const f = st.font;
    const fm = (f && f.fontMatrix) || [0.001, 0, 0, 0.001, 0, 0];
    const dir = st.size < 0 ? -1 : 1;
    const fs = Math.abs(st.size);
    const t = Util.transform(st.m, tm);
    const sx = Math.hypot(t[0], t[1]);
    const sy = Math.hypot(t[2], t[3]);
    const flat = Math.abs(t[1]) < 0.01 * Math.abs(t[0]) && t[0] * dir > 0;
    for (const g of glyphs) {
      if (typeof g === 'number') { if (f && f.vertical) ty += (-g * fs) / 1000; else tx += ((-g * fs) / 1000) * st.scale * dir; continue; }
      if (!g) { tx += st.word; continue; }
      const adv = (g.width * fs * fm[0] + st.char + (g.isSpace ? st.word : 0)) * st.scale * dir;
      if (flat && !(f && f.vertical)) {
        const signs = sign0(g.unicode);
        if (signs) {
          const px = t[0] * tx + t[2] * (ty + st.rise) + t[4] - vx;
          const py = vy1 - (t[1] * tx + t[3] * (ty + st.rise) + t[5]);
          // (what a presentation shows only in a later step is set beside the page)
          if (px < -2 || py < -2 || px > page.view[2] - vx + 2 || py > vy1 - page.view[1] + 2) { tx += adv; continue; }
          const wide = (g.width * fs * fm[0] * st.scale * sx) / signs.length;
          for (let k = 0; k < signs.length; k += 1) { c.push(signs[k]); x.push(px + k * wide); y.push(py); w.push(wide); size.push(fs * sy); }
        }
      }
      tx += adv;
    }
  };
  fnArray.forEach((fn, i) => {
    const a = argsArray[i];
    switch (fn) {
      case OPS.save: stack.push({ ...st }); break;
      case OPS.restore: st = stack.pop() || st; break;
      case OPS.transform: st.m = Util.transform(st.m, a); break;
      case OPS.paintFormXObjectBegin: stack.push({ ...st }); if (a[0]) st.m = Util.transform(st.m, a[0]); break;
      case OPS.paintFormXObjectEnd: st = stack.pop() || st; break;
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; lx = 0; ly = 0; tx = 0; ty = 0; break;
      case OPS.setFont: st.font = fonts.get(a[0]) || null; [, st.size] = a; break;
      case OPS.setCharSpacing: [st.char] = a; break;
      case OPS.setWordSpacing: [st.word] = a; break;
      case OPS.setHScale: st.scale = a[0] / 100; break;
      case OPS.setLeading: st.leading = -a[0]; break;
      case OPS.setTextRise: [st.rise] = a; break;
      case OPS.moveText: line(a[0], a[1]); break;
      case OPS.setLeadingMoveText: st.leading = a[1]; line(a[0], a[1]); break;
      case OPS.setTextMatrix: tm = a.length === 1 ? [...a[0]] : [...a]; lx = 0; ly = 0; tx = 0; ty = 0; break;
      case OPS.nextLine: line(0, st.leading); break;
      case OPS.showText: show(a[0]); break;
      default:
    }
  });
  return { c: c.join(''), x, y, w, size, view: { w: page.view[2] - vx, h: vy1 - page.view[1] } };
}

/** A glyph may stand for several characters (a ligature). */
const sign0 = (u) => { let r = ''; for (const ch of String(u || '')) r += sign(ch); return r; };
