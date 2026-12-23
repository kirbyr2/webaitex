// Builds the WebAiTeX logo in three sizes (SVG + PNG): node branding/build-logo.cjs
const fs = require('fs');
const path = require('path');
const OUT = __dirname;

const star = (cx, cy, r, k = 0.16) => {
  const c = r * k;
  return `M${cx} ${cy - r}Q${cx + c} ${cy - c} ${cx + r} ${cy}Q${cx + c} ${cy + c} ${cx} ${cy + r}Q${cx - c} ${cy + c} ${cx - r} ${cy}Q${cx - c} ${cy - c} ${cx} ${cy - r}Z`;
};

/** The mark on a 128 grid. detail: 'full' | 'small'. */
function mark(id, detail = 'full') {
  const small = detail === 'small';
  const sw = small ? 15 : 12;
  const integral = small ? 'M22 92C22 112 45 113 48 93L57 37C61 17 82 17 82 34' : 'M18 92C18 112 41 114 45 94L55 36C59 15 80 15 80 31';
  return `<defs>
    <linearGradient id="${id}bg" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#2563eb"/><stop offset=".55" stop-color="#7c3aed"/><stop offset="1" stop-color="#db2777"/>
    </linearGradient>
    <radialGradient id="${id}hl" cx="24" cy="12" r="110" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff" stop-opacity=".32"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id}sp" x1="80" y1="14" x2="116" y2="60" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fde68a"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="url(#${id}bg)"/>
  <rect width="128" height="128" rx="28" fill="url(#${id}hl)"/>
  <path d="${integral}" fill="none" stroke="#fff" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="${small ? star(103, 54, 17, 0.2) : star(102, 42, 16)}" fill="url(#${id}sp)"/>
  ${small ? '' : `<path d="${star(108, 72, 6.5, 0.2)}" fill="#fff" opacity=".85"/>
  <rect x="62" y="97" width="26" height="9" rx="4.5" fill="#fff" opacity=".8"/>`}`;
}

/** The Home Screen icon: the background to the edges (the system cuts its own shape), the mark inside the part every shape keeps. */
function appIcon() {
  const [defs, , , ...rest] = mark('A', 'small').split(/(?=<rect|<path)/);
  return `${defs}<rect width="128" height="128" fill="url(#Abg)"/><rect width="128" height="128" fill="url(#Ahl)"/>
  <g transform="translate(64 64) scale(.72) translate(-68 -64)">${rest.join('')}</g>`;
}

/** Monoline wordmark: Web Ai TeX (TeX with the lowered E). Returns {svg, width}. */
function wordmark(id, x0, B) {
  const H = 60, X = 44, w = 10, r = (X - w) / 2, gap = 9;
  let x = x0 + w / 2;
  const ink = []; const ai = [];
  const line = (pts) => `M${pts.map((p) => p.join(' ')).join('L')}`;
  const e = (cx, base) => { const cy = base - X / 2; const a = 40 * Math.PI / 180; return `M${cx - r} ${cy}L${cx + r} ${cy}A${r} ${r} 0 1 0 ${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`; };
  // W
  ink.push(line([[x, B - H], [x + 15, B], [x + 31, B - H * 0.72], [x + 47, B], [x + 62, B - H]])); x += 62 + w + gap - 2;
  // e
  ink.push(e(x + r, B)); x += 2 * r + w + gap - 2;
  // b
  ink.push(`M${x} ${B - H - 4}L${x} ${B}`, `M${x} ${B - X / 2}A${r} ${r} 0 1 1 ${x + 2 * r} ${B - X / 2}A${r} ${r} 0 1 1 ${x} ${B - X / 2}`); x += 2 * r + w + gap + 6;
  // A
  ai.push(line([[x, B], [x + 27, B - H], [x + 54, B]]), `M${x + 11} ${B - 20}L${x + 43} ${B - 20}`); x += 54 + w + gap - 4;
  // i
  ai.push(`M${x} ${B - X}L${x} ${B}`); const dot = [x, B - X - 15]; x += w + gap + 6;
  // T
  ink.push(`M${x} ${B - H}L${x + 52} ${B - H}`, `M${x + 26} ${B - H}L${x + 26} ${B}`);
  // lowered E
  const ex = x + 42, lo = 22;
  ink.push(line([[ex + 34, B - H + lo], [ex, B - H + lo], [ex, B + lo], [ex + 34, B + lo]]), `M${ex} ${B - H / 2 + lo}L${ex + 27} ${B - H / 2 + lo}`);
  // X
  const xx = ex + 36;
  ink.push(`M${xx} ${B - H}L${xx + 48} ${B}`, `M${xx + 48} ${B - H}L${xx} ${B}`);
  const end = xx + 48 + w / 2;
  const svg = `<defs><linearGradient id="${id}ai" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2563eb"/><stop offset=".55" stop-color="#7c3aed"/><stop offset="1" stop-color="#db2777"/></linearGradient></defs>
  <g fill="none" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">
    <path class="ink" d="${ink.join('')}" stroke="#111827"/>
    <path d="${ai.join('')}" stroke="url(#${id}ai)"/>
  </g>
  <path d="${star(dot[0], dot[1], 9.5, 0.2)}" fill="#db2777"/>`;
  return { svg, width: end - x0 };
}

const darkStyle = '<style>@media (prefers-color-scheme: dark){.ink{stroke:#f3f4f6}}</style>';

function lockup(id, scaleMark, pad) {
  // Mark (scaled) then the wordmark, vertically centred on the mark.
  const m = 128 * scaleMark;
  const gapX = m * 0.2;
  const B = pad + m / 2 + 30 - 2; // wordmark body (cap height 60) centred on the mark
  const wm = wordmark(id, pad + m + gapX, B);
  const W = Math.ceil(pad + m + gapX + wm.width + pad);
  const Hh = Math.ceil(m + 2 * pad);
  return { W, H: Hh, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="WebAiTeX">${darkStyle}
<g transform="translate(${pad} ${pad}) scale(${scaleMark})">${mark(id + 'm', 'full')}</g>
${wm.svg}
</svg>\n` };
}

const files = {
  'webaitex-logo-large.svg': lockup('L', 1.25, 24),
  'webaitex-logo-medium.svg': lockup('M', 0.95, 12),
  'webaitex-logo-small.svg': { W: 128, H: 128, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128" role="img" aria-label="WebAiTeX">${mark('S', 'small')}</svg>\n` },
  'webaitex-app-icon.svg': { W: 128, H: 128, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128" role="img" aria-label="WebAiTeX">${appIcon()}</svg>\n` },
};
for (const [name, f] of Object.entries(files)) fs.writeFileSync(path.join(OUT, name), f.svg);

// PNG renders (transparent background) through headless Chrome.
const renders = [
  ['webaitex-logo-large.svg', 'webaitex-logo-large.png', 2],
  ['webaitex-logo-medium.svg', 'webaitex-logo-medium.png', 1],
  ['webaitex-logo-small.svg', 'webaitex-logo-small-512.png', 4],
  ['webaitex-logo-small.svg', 'webaitex-logo-small-64.png', 0.5],
  ['webaitex-logo-small.svg', 'webaitex-logo-small-32.png', 0.25],
  ['webaitex-logo-small.svg', 'webaitex-logo-small-192.png', 1.5],
  ['webaitex-app-icon.svg', 'webaitex-app-icon-512.png', 4],
  ['webaitex-app-icon.svg', 'webaitex-app-icon-180.png', 1.40625],
];
(async () => {
  const puppeteer = require('puppeteer-core');
  const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  for (const [src, out, scale] of renders) {
    const f = Object.values(files)[Object.keys(files).indexOf(src)];
    const W = Math.round(f.W * scale); const H = Math.round(f.H * scale);
    await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${f.svg.replace(/width="\d+" height="\d+"/, `width="${W}" height="${H}"`)}</body></html>`);
    await page.screenshot({ path: path.join(OUT, out), omitBackground: true, clip: { x: 0, y: 0, width: W, height: H } });
    console.log(out, `${W}x${H}`);
  }
  await browser.close();
})();
