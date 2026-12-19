/* Optional development checks: npm install --no-save --package-lock=false playwright acorn */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const acorn = require('acorn');
const root = path.resolve(__dirname, '..');
acorn.parse(fs.readFileSync(path.join(root, 'assets/reader.js'), 'utf8'), { ecmaVersion: 5 });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.epub': 'application/epub+zip' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/horizon-newspaper/')) { res.writeHead(404).end(); return; }
  let target = path.resolve(root, '_site', '.' + decodeURIComponent(url.pathname.slice('/horizon-newspaper'.length)));
  if (target !== path.join(root, '_site') && !target.startsWith(path.join(root, '_site') + path.sep)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) { target = path.join(target, 'index.html'); }
  if (!fs.existsSync(target)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/horizon-newspaper/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const errors = [], external = [];
    const context = await browser.newContext({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => { if (!req.url().startsWith(base)) { external.push(req.url()); } });
    await page.goto(base);
    await page.screenshot({ path: process.env.HORIZON_COVER_SHOT || path.join(root, 'test-results/cover.png'), fullPage: true });
    assert.match(await page.locator('#cover').textContent(), /Демонстрационный выпуск/);
    await page.locator('#start').click();
    await page.locator('#edge-next').click();
    const saved = await page.evaluate(() => localStorage.getItem('horizon:position:2026-12-19'));
    const text = await page.locator('#paper').textContent();
    await page.reload();
    assert.equal(await page.locator('#paper').textContent(), text, 'reload resumes exact page');
    assert.equal(await page.evaluate(() => localStorage.getItem('horizon:position:2026-12-19')), saved);
    await page.locator('#edge-prev').click();
    await page.locator('#larger').click();
    assert.equal(await page.locator('#paper').evaluate(el => getComputedStyle(el).fontSize), '24px');
    await page.reload();
    assert.equal(await page.locator('#paper').evaluate(el => getComputedStyle(el).fontSize), '24px');
    await page.locator('#contents').click();
    assert.equal(await page.locator('#contents-panel').isVisible(), true);
    await page.locator('#back').click();
    await page.screenshot({ path: process.env.HORIZON_READER_SHOT || path.join(root, 'test-results/reader.png') });

    let turns = 0;
    for (const viewport of [{ width: 600, height: 800 }, { width: 360, height: 640 }, { width: 800, height: 600 }]) {
      await page.setViewportSize(viewport);
      for (let font = 0; font < 5; font++) {
        await page.evaluate(font => { localStorage.clear(); localStorage.setItem('horizon:font', JSON.stringify(font)); }, font);
        await page.goto(base);
        const source = await page.locator('#source-content article').evaluateAll(nodes => nodes.map(a => ({ id: a.id, blocks: Array.from(a.children).map(b => ({ key: b.dataset.block, text: b.textContent })) })));
        for (let article = 0; article < source.length; article++) {
          await page.evaluate(i => document.querySelectorAll('#cover [data-article]')[i].click(), article);
          const count = Number((await page.locator('#position').textContent()).match(/из (\d+)/)[1]);
          const blocks = {};
          for (let n = 0; n < count; n++) {
            const result = await page.evaluate(() => ({
              parts: Array.from(document.querySelector('#paper').children).map(b => ({ key: b.dataset.block, text: b.textContent })),
              clipped: document.querySelector('#paper').scrollHeight > document.querySelector('#paper').clientHeight,
              horizontal: document.documentElement.scrollWidth > innerWidth,
              bottom: document.querySelector('.pager').getBoundingClientRect().bottom > innerHeight
            }));
            assert.equal(result.clipped, false, `clipped: ${viewport.width}, font ${font}, article ${article}, page ${n}`);
            assert.equal(result.horizontal, false, 'no horizontal overflow');
            assert.equal(result.bottom, false, 'navigation visible');
            for (const b of result.parts) { blocks[b.key] = (blocks[b.key] || '') + b.text; }
            if (n + 1 < count) { await page.evaluate(() => document.getElementById('next').click()); turns++; }
          }
          for (const b of source[article].blocks) { assert.equal(blocks[b.key], b.text, `loss/duplication ${article}:${b.key}`); }
        }
        assert.equal(await page.locator('#next').isDisabled(), true);
        assert.match(await page.locator('#reader-message').textContent(), /Конец выпуска/);
      }
    }
    // A changed viewport/font keeps the saved text anchor on the visible page.
    await page.goto(base);
    await page.evaluate(() => document.querySelector('#cover [data-article="6"]').click());
    await page.evaluate(() => { document.getElementById('next').click(); document.getElementById('next').click(); });
    const anchor = JSON.parse(await page.evaluate(() => localStorage.getItem('horizon:position:2026-12-19')));
    await page.setViewportSize({ width: 600, height: 800 });
    await page.waitForTimeout(250);
    assert.equal(await page.locator(`#paper [data-block="${anchor.block}"]`).count() > 0, true, 'resize preserves paragraph');
    await context.setOffline(true);
    await page.locator('#prev').click();
    await context.setOffline(false);
    await page.goto(base + 'archive/');
    await page.locator('.archive-list h2 a').click();
    assert.match(page.url(), /issues\/2026-12-19.html$/);
    const download = await context.request.get(base + 'issues/2026-12-19.epub');
    assert.equal(download.status(), 200);
    assert.equal((await download.body()).subarray(0, 2).toString(), 'PK');
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);

    const noJS = await browser.newContext({ javaScriptEnabled: false });
    const plain = await noJS.newPage();
    await plain.goto(base);
    await plain.locator('#start').click();
    assert.match(plain.url(), /-full.html$/);
    assert.equal(await plain.locator('article').count(), 7);
    await noJS.close();

    const blocked = await browser.newContext();
    await blocked.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } }); });
    const fallback = await blocked.newPage();
    fallback.on('pageerror', e => errors.push(e.message));
    await fallback.goto(base);
    await fallback.locator('#start').click();
    await fallback.locator('#next').click();
    assert.match(await fallback.locator('#reader-message').textContent(), /Хранение недоступно/);
    assert.deepEqual(errors, []);
    await blocked.close();
    console.log(`PASS: ES5, 3 viewports x 5 fonts x 7 articles, ${turns} page turns; exact text, storage, offline turns, archive, EPUB, no JS, no external requests.`);
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
