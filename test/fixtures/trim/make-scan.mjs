// Makes scan.jpg, the "scanned" page of scan.tex: page 2 of article.pdf as a
// 120 dpi greyscale image with a few specks of dust, and no text layer.
// node test/fixtures/trim/make-scan.mjs, then pdflatex scan.tex.
import fs from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const here = new URL('.', import.meta.url);
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(new URL('article.pdf', here))), isEvalSupported: false }).promise;
const page = await doc.getPage(2);
const viewport = page.getViewport({ scale: 120 / 72 });
const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#fff';
ctx.fillRect(0, 0, canvas.width, canvas.height);
await page.render({ canvas, canvasContext: ctx, viewport }).promise;
// Dust: a few grey specks inside the text block.
ctx.fillStyle = '#999';
for (const [x, y] of [[0.3, 0.4], [0.62, 0.55], [0.45, 0.7]]) ctx.fillRect(Math.round(x * canvas.width), Math.round(y * canvas.height), 2, 2);
fs.writeFileSync(new URL('scan.jpg', here), canvas.toBuffer('image/jpeg', 80));
