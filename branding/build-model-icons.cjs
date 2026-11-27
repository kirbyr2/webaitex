// Builds the tiny model marks shown on agent replies (PNG, transparent):
//   node branding/build-model-icons.cjs
// openai.png / openai-dark.png: the OpenAI mark (GPT models in Codex) for light / dark themes;
// claude.png: the Claude mark (Claude models), the same on both themes.
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'model-icons');
const OPENAI = fs.readFileSync(path.join(__dirname, '..', 'web', 'components', 'icons.jsx'), 'utf8').match(/IconCodex[\s\S]*?<path d="([^"]+)"/)[1];
const claude = [0, 30, 60, 90, 120, 150].map((a) => `<line x1="12" y1="3" x2="12" y2="21" transform="rotate(${a} 12 12)"/>`).join('');
const ICONS = {
  'openai.png': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#111827" d="${OPENAI}"/></svg>`,
  'openai-dark.png': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#e5e7eb" d="${OPENAI}"/></svg>`,
  'claude.png': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g stroke="#d97757" stroke-width="2.4" stroke-linecap="round">${claude}</g></svg>`,
};
(async () => {
  const puppeteer = require('puppeteer-core');
  const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  fs.mkdirSync(OUT, { recursive: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 48, height: 48, deviceScaleFactor: 1 });
  for (const [name, svg] of Object.entries(ICONS)) {
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="48" height="48" ')}</body></html>`);
    await page.screenshot({ path: path.join(OUT, name), omitBackground: true, clip: { x: 0, y: 0, width: 48, height: 48 } });
  }
  await browser.close();
  console.log('wrote', Object.keys(ICONS).join(', '));
})();
