// A screenshot of a region of a rendered document (update25: a Markdown
// preview's rectangle Note), as the page draws it: formulas, images and
// layout included. The document is copied into an SVG <foreignObject> with
// the page's style sheets, its fonts and images inlined as data URLs (an SVG
// image loads nothing of its own), drawn on a canvas and cut to the region.

const dataUrls = new Map(); // url → Promise<data URL | null>

function toDataUrl(url) {
  if (!url || url.startsWith('data:')) return Promise.resolve(url || null);
  if (!dataUrls.has(url)) {
    dataUrls.set(url, fetch(url, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => b && new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); }))
      .catch(() => null));
  }
  return dataUrls.get(url);
}

let cssCache = null; // { key, text }
/** The page's style sheets as text, their font files inlined. */
async function pageCss() {
  const sheets = [...document.styleSheets];
  const key = sheets.map((s) => s.href || s.ownerNode?.textContent?.length || 0).join('|');
  if (cssCache && cssCache.key === key) return cssCache.text;
  const parts = [];
  for (const sheet of sheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; } // another origin's sheet
    for (const rule of rules) {
      let text = rule.cssText;
      if (rule.type === CSSRule.FONT_FACE_RULE) {
        const base = sheet.href || location.href;
        const urls = [...text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
        for (const u of urls) {
          const abs = new URL(u, base).href;
          const d = await toDataUrl(abs);
          if (d) text = text.split(u).join(d);
        }
      }
      parts.push(text);
    }
  }
  cssCache = { key, text: parts.join('\n') };
  return cssCache.text;
}

/** Custom properties (--name) the style sheets declare, with their values at `el`. */
function customProperties(el, css) {
  const cs = getComputedStyle(el);
  const names = new Set(css.match(/--[\w-]+(?=\s*:)/g) || []);
  return [...names].map((n) => [n, cs.getPropertyValue(n)]).filter(([, v]) => v !== '');
}

const INHERITED = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'direction', 'white-space', 'tab-size', 'font-feature-settings', 'font-variant-ligatures', 'text-rendering', '-webkit-font-smoothing'];

/**
 * A PNG data URL of `rect` (CSS pixels of `root`'s own box, unscaled by any
 * zoom: { x, y, w, h }) of the element `root`, drawn at `scale` × its size on
 * screen. `zoom`: the factor `root` is shown at (its font size scaled);
 * `shown`: how much larger the page it is on is drawn (a transform, which the
 * screenshot leaves out); `skip(el)`: elements left out (markers, popups).
 */
export async function captureRegion(root, rect, { zoom = 1, shown = 1, scale = 2, skip = () => false, background = null } = {}) {
  const css = await pageCss();
  const width = root.offsetWidth;
  const r = { x: rect.x * zoom, y: rect.y * zoom, w: Math.max(1, rect.w * zoom), h: Math.max(1, rect.h * zoom) };
  const clone = root.cloneNode(true);
  // Leave out what the screenshot doesn't show, and what lies wholly below the region.
  const live = [...root.querySelectorAll('*')];
  const copies = [...clone.querySelectorAll('*')];
  const top = root.getBoundingClientRect().top;
  for (let i = live.length - 1; i >= 0; i -= 1) {
    const el = live[i];
    const c = copies[i];
    if (skip(el)) { c.remove(); continue; }
    if (el.parentElement === root && (el.getBoundingClientRect().top - top) / shown > r.y + r.h + 40) { c.remove(); continue; }
    if (el.tagName === 'IMG') {
      const src = el.currentSrc || el.src;
      const d = await toDataUrl(src);
      if (d) c.setAttribute('src', d);
      else { c.removeAttribute('src'); c.setAttribute('style', `${c.getAttribute('style') || ''};width:${el.offsetWidth}px;height:${el.offsetHeight}px;background:rgba(127,127,127,.15)`); }
      c.removeAttribute('srcset');
      c.removeAttribute('loading');
    }
    if (el.tagName === 'INPUT' && el.checked) c.setAttribute('checked', '');
  }
  // The root's own place in the page: its ancestors' classes (for selectors), none of their box.
  const NS = 'http://www.w3.org/1999/xhtml';
  const neutral = 'display:block;position:static;margin:0;padding:0;border:0;width:auto;height:auto;max-width:none;overflow:visible;transform:none;zoom:1;background:none;box-shadow:none';
  let outer = clone;
  for (let p = root.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const w = document.createElementNS(NS, 'div');
    if (p.className && typeof p.className === 'string') w.setAttribute('class', p.className);
    for (const a of p.attributes) if (a.name.startsWith('data-') && !a.name.startsWith('data-note')) w.setAttribute(a.name, a.value);
    w.setAttribute('style', neutral);
    w.appendChild(outer);
    outer = w;
  }
  const rcs = getComputedStyle(root);
  // The copy holds its children's margins (it is the frame's only block); in the page the first
  // child's top margin may collapse through `root`: the copy moves up by the difference.
  let shift = 0;
  const first = root.firstElementChild;
  if (first) {
    const live = (first.getBoundingClientRect().top - root.getBoundingClientRect().top) / shown;
    const fcs = getComputedStyle(first);
    shift = (parseFloat(rcs.paddingTop) || 0) + (parseFloat(rcs.borderTopWidth) || 0) + (parseFloat(fcs.marginTop) || 0) - live;
  }
  clone.setAttribute('style', `${clone.getAttribute('style') || ''};display:flow-root;margin:0;width:${width}px;box-sizing:border-box;transform:none`);
  const bg = background || pageBackground(root);
  const vars = customProperties(root, css).map(([n, v]) => `${n}:${v}`).join(';');
  const inherited = INHERITED.map((p) => `${p}:${rcs.getPropertyValue(p)}`).join(';');
  const frame = document.createElementNS(NS, 'div');
  frame.setAttribute('xmlns', NS);
  frame.setAttribute('style', `${vars};${inherited};position:absolute;left:${-r.x}px;top:${-(r.y + shift)}px;width:${width}px;background:${bg}`);
  const style = document.createElementNS(NS, 'style');
  style.textContent = css;
  frame.appendChild(style);
  frame.appendChild(outer);
  const body = new XMLSerializer().serializeToString(frame);
  const W = Math.ceil(r.w);
  const H = Math.ceil(r.h);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}"><div xmlns="${NS}" style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${bg}">${body}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, W, H);
  return canvas.toDataURL('image/png');
}

/** The first opaque background behind `el`. */
function pageBackground(el) {
  for (let p = el; p; p = p.parentElement) {
    const c = getComputedStyle(p).backgroundColor;
    if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c;
  }
  return '#fff';
}
