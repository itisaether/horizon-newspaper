/* Rendering-model checks, not a physical DIGMA acceptance test. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const project = path.resolve(__dirname, '..');
execFileSync(process.env.PYTHON || 'python', [path.join(__dirname, 'export_epub.py')]);
const root = path.join(project, 'test-results/epub-preview');
const server = http.createServer((req, res) => {
  const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const mime = { '.xhtml': 'application/xhtml+xml; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file));
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(); const errors = [], external = [];
    context.on('request', request => { if (!request.url().startsWith(base)) external.push(request.url()); });
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    for (const viewport of [{ width: 600, height: 800 }, { width: 600, height: 700 }, { width: 450, height: 600 }, { width: 360, height: 480 }]) {
      await page.setViewportSize(viewport);
      for (const font of [20, 30, 36]) {
        await page.goto(base + 'OEBPS/cover.xhtml'); await page.addStyleTag({ content: `body {font-size:${font}px}` });
        assert.equal(await page.locator('img').count(), 1);
        assert.deepEqual(await page.evaluate(() => ({
          loaded: document.images[0].complete && document.images[0].naturalWidth === 600,
          vertical: document.documentElement.scrollHeight > innerHeight + 1,
          horizontal: document.documentElement.scrollWidth > innerWidth,
          bottom: document.images[0].getBoundingClientRect().bottom > innerHeight + 1
        })), { loaded: true, vertical: false, horizontal: false, bottom: false }, JSON.stringify(viewport));
      }
    }
    await page.setViewportSize({ width: 600, height: 800 }); await page.goto(base + 'OEBPS/cover.xhtml');
    await page.screenshot({ path: path.join(project, 'test-results/epub-cover.png') });
    await page.locator('link[rel=stylesheet]').evaluate(el => el.remove());
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'conservative image dimensions also fit this CSS-disabled model');
    const source = JSON.parse(fs.readFileSync(path.join(project, 'issues/2026-12-21.json'), 'utf8'));
    for (const doc of ['contents.xhtml', ...source.articles.map((_, i) => `article-${i}.xhtml`), 'sources.xhtml', 'credits.xhtml']) {
      await page.goto(base + 'OEBPS/' + doc);
      for (const size of [22, 30]) {
        await page.addStyleTag({ content: `body {font-size:${size}px}` });
        assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).fontSize), size + 'px', 'reader font size remains adjustable');
        assert.equal(await page.locator('h1,h2,h3,p,a,span,strong').evaluateAll(nodes => nodes.every(el => getComputedStyle(el).textAlign === 'left' && ['normal', '0px'].includes(getComputedStyle(el).wordSpacing))), true, 'explicit left alignment, no stretched words');
      }
      assert.equal(await page.locator('img').evaluateAll(nodes => nodes.every(img => img.complete && img.naturalWidth > 0)), true, 'all embedded raster formats decode');
      if (doc.startsWith('article-')) assert.ok((await page.locator('p').allTextContents()).join('').length > 30, 'articles remain accessible text');
      if (doc === 'contents.xhtml') {
        assert.equal(await page.locator('ol,ul').count(), 0, 'visual contents has editorial entries, not a bullet list');
        assert.equal(await page.locator('.toc-main').count(), 1);
        for (const href of await page.locator('a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')))) assert.ok(fs.existsSync(path.join(root, 'OEBPS', href)));
        await page.screenshot({ path: path.join(project, 'test-results/epub-contents.png') });
      }
      if (doc === 'article-1.xhtml') await page.screenshot({ path: path.join(project, 'test-results/epub-article.png') });
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('PASS: EPUB cover 4 viewports × 3 fonts, CSS-disabled fallback, left alignment, adjustable text, editorial TOC, PNG/JPEG decoding and local resources. Not a DIGMA visual confirmation.');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
