/* Development asset compiler; Playwright already used by browser tests. No network at build time.
   Input: locally downloaded, verified NASA/Chris Gunn photograph (see art/2026-12-21/README.md).
   Outputs are committed; python scripts/build.py never needs Node or an image library. */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
(async () => {
  if (!process.argv[2]) throw Error('Pass the local NASA webb_4.jpg source path');
  const original = fs.readFileSync(process.argv[2]);
  if (createHash('sha256').update(original).digest('hex') !== '313a63f70e89009580640c0cf249b73eec7ef42a62859a6d7c72744d065c0f0d') {
    throw Error('Source differs from the verified NASA/Chris Gunn image; re-check provenance before changing this guard.');
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 1 });
    const source = 'data:image/jpeg;base64,' + original.toString('base64');
    // Editorial crop for the cover composition, with an explicit monochrome reproduction.
    const photo = await page.evaluate(async src => {
      const img = new Image(); img.src = src; await img.decode();
      const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 400;
      const c = canvas.getContext('2d'); c.filter = 'grayscale(1) contrast(1.12)';
      const cropHeight = img.width * 2 / 3;
      c.drawImage(img, 0, (img.height - cropHeight) * .45, img.width, cropHeight, 0, 0, 600, 400);
      return canvas.toDataURL('image/jpeg', .88).split(',')[1];
    }, source);
    fs.writeFileSync(path.join(root, 'media/2026-12-21/webb-photo.jpg'), Buffer.from(photo, 'base64'));
    await page.goto('file:///' + path.join(root, 'art/2026-12-21/cover.html').replaceAll('\\', '/'));
    await page.addStyleTag({ content: 'html {filter:grayscale(1)}' });
    await page.screenshot({ path: path.join(root, 'media/2026-12-21/cover-portrait.png') });
    await page.goto('file:///' + path.join(root, 'art/2026-12-21/shade.svg').replaceAll('\\', '/'));
    await page.screenshot({ path: path.join(root, 'media/2026-12-21/shade-editorial.png'), clip: { x: 0, y: 0, width: 600, height: 240 } });
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
