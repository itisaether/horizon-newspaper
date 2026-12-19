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
  if (url.pathname === '/horizon-newspaper/stress-archive/') {
    const original = fs.readFileSync(path.join(root, '_site/archive/index.html'), 'utf8');
    const cards = Array.from({ length: 24 }, (_, i) => `<li><p class="eyebrow">Архивный номер ${i + 1}</p><h2><a href="../issues/2026-12-19.html">${('Длинный заголовок архивного выпуска ' + (i + 1) + ' ').repeat(12)}</a></h2><p>${'Полный текст описания должен оставаться доступным. '.repeat(12)}</p><p><a href="../issues/2026-12-19.html">Читать →</a> · <a href="../issues/2026-12-19.epub">EPUB ↓</a></p></li>`).join('');
    res.writeHead(200, { 'Content-Type': types['.html'] });
    res.end(original.replace(/<ol class="archive-list">[\s\S]*?<\/ol>/, `<ol class="archive-list">${cards}</ol>`));
    return;
  }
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
    const context = await browser.newContext({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 1, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => { if (!req.url().startsWith(base)) { external.push(req.url()); } });
    let turns = 0, screens = 0;
    const next = () => page.evaluate(() => document.getElementById('next').click());
    async function fit() {
      const state = await page.evaluate(() => {
        const p = document.getElementById('paper'), v = document.getElementById('viewport');
        return {
          clipped: p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth,
          horizontal: document.documentElement.scrollWidth > innerWidth,
          vertical: document.documentElement.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight,
          bottom: document.querySelector('.pager').getBoundingClientRect().bottom > innerHeight,
          top: v.getBoundingClientRect().top < 0,
          x: scrollX, y: scrollY,
          animation: Array.from(document.querySelectorAll('#edition, #edition *')).some(el => {
            const s = getComputedStyle(el);
            return s.animationName !== 'none' || s.transitionDuration !== '0s' || s.scrollBehavior !== 'auto';
          })
        };
      });
      assert.deepEqual(state, { clipped: false, horizontal: false, vertical: false, bottom: false, top: false, x: 0, y: 0, animation: false }, await page.locator('#position').textContent());
    }
    async function firstPage() {
      while (!await page.locator('#prev').isDisabled()) { await page.evaluate(() => document.getElementById('prev').click()); }
    }
    async function openArticle(i) {
      if (await page.locator('#edition').getAttribute('data-screen') !== 'contents') { await page.locator('#contents').click(); }
      await firstPage();
      while (!await page.locator(`#paper [data-article="${i}"]`).count()) {
        assert.equal(await page.locator('#next').isDisabled(), false, `article ${i} is reachable`);
        await next();
      }
      await page.locator(`#paper [data-article="${i}"]`).evaluate(el => el.click());
    }
    async function allPages(selector) {
      const expected = await page.locator(selector).evaluate(el => Array.from(el.children).map(c => c.textContent).join(''));
      const expectedLinks = await page.locator(selector + ' a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')));
      const count = Number((await page.locator('#position').textContent()).match(/из (\d+)/)[1]);
      let actual = '';
      const links = [];
      for (let n = 0; n < count; n++) {
        await fit();
        actual += await page.locator('#paper').textContent();
        links.push(...await page.locator('#paper a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href'))));
        if (n + 1 < count) { await next(); turns++; }
      }
      assert.equal(actual, expected, `text order/loss/duplication: ${selector}`);
      for (const link of expectedLinks) { assert.ok(links.includes(link), `reachable link ${link}`); }
      screens++;
    }
    await page.goto(base);
    assert.equal(await page.locator('html').getAttribute('data-eink'), 'true');
    await fit();
    await page.screenshot({ path: process.env.HORIZON_COVER_SHOT || path.join(root, 'test-results/cover.png') });
    await page.locator('#resume').click();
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
    const resizedText = await page.locator('#paper').textContent();
    await page.locator('#contents').click();
    assert.equal(await page.locator('#edition').getAttribute('data-screen'), 'contents');
    await page.locator('#resume').click();
    assert.equal(await page.locator('#paper').textContent(), resizedText, 'menu returns to same page');
    await page.screenshot({ path: process.env.HORIZON_READER_SHOT || path.join(root, 'test-results/reader.png') });

    for (const viewport of [{ width: 600, height: 800 }, { width: 360, height: 640 }, { width: 800, height: 600 }, { width: 320, height: 480 }]) {
      await page.setViewportSize(viewport);
      for (let font = 0; font < 5; font++) {
        await page.evaluate(font => { localStorage.clear(); localStorage.setItem('horizon:font', JSON.stringify(font)); }, font);
        await page.goto(base);
        await allPages('#cover');
        await page.locator('#contents').click();
        if (viewport.width === 600 && font === 1) { await page.screenshot({ path: path.join(root, 'test-results/contents.png') }); }
        await allPages('#contents-panel');
        for (let article = 0; article < 7; article++) {
          await openArticle(article);
          await allPages(`#source-content article:nth-child(${article + 1})`);
        }
        assert.equal(await page.locator('#next').isDisabled(), true);
        assert.match(await page.locator('#reader-message').textContent(), /Конец выпуска/);
      }
      await page.goto(base + 'archive/');
      if (viewport.width === 600) { await page.screenshot({ path: path.join(root, 'test-results/archive.png') }); }
      await allPages('#archive');
    }
    // Cached turns: one viewport replacement, zero measurement DOM mutations, same node on return.
    await page.setViewportSize({ width: 600, height: 800 });
    await page.evaluate(() => localStorage.clear());
    await page.goto(base);
    await page.evaluate(() => {
      window.originalPage = document.getElementById('paper'); window.pageChanges = []; window.measureChanges = [];
      window.pageObserver = new MutationObserver(records => window.pageChanges.push(...records.map(r => [r.addedNodes.length, r.removedNodes.length])));
      window.measureObserver = new MutationObserver(records => window.measureChanges.push(...records));
      window.pageObserver.observe(document.getElementById('viewport'), { childList: true });
      window.measureObserver.observe(document.getElementById('meter'), { childList: true, subtree: true });
      document.getElementById('next').click();
    });
    assert.deepEqual(await page.evaluate(() => window.pageChanges), [[1, 1]]);
    assert.equal(await page.evaluate(() => window.measureChanges.length), 0);
    await page.locator('#prev').click();
    assert.equal(await page.evaluate(() => document.getElementById('paper') === window.originalPage), true);
    await page.evaluate(() => { window.pageObserver.disconnect(); window.measureObserver.disconnect(); });
    await page.evaluate(() => {
      window.idleChanges = 0;
      window.idleObserver = new MutationObserver(records => { window.idleChanges += records.length; });
      window.idleObserver.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.idleChanges), 0, 'no background DOM updates');
    await page.evaluate(() => window.idleObserver.disconnect());
    // Both article boundaries preserve the prior last page and save the correct article id.
    await openArticle(0);
    while (!/Стр\. (\d+) из \1$/.test(await page.locator('#position').textContent())) { await next(); }
    const endOfFirst = await page.locator('#paper').textContent();
    await next();
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('horizon:position:2026-12-19'))).article, 'sky-notebook');
    await page.locator('#prev').click();
    assert.equal(await page.locator('#paper').textContent(), endOfFirst);
    await page.locator('#home').click();
    await firstPage();
    // No browser scrolling from mouse, touch, scroll keys or programmatic requests on any screen.
    const cdp = await context.newCDPSession(page);
    for (const screen of ['cover', 'contents', 'reader', 'archive']) {
      if (screen === 'contents') { await page.locator('#contents').click(); }
      if (screen === 'reader') { await page.locator('#resume').click(); }
      if (screen === 'archive') { await page.goto(base + 'archive/'); }
      const before = await page.locator('#paper').textContent();
      await page.mouse.wheel(0, 900);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 290, y: 550 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 290, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.keyboard.press('End');
      await page.evaluate(() => window.scrollTo(0, 900));
      await page.waitForTimeout(120);
      await fit();
      assert.equal(await page.locator('#paper').textContent(), before, 'swipe is not a turn or scroll');
    }
    // Archive cards exceeding one screen and many issues must remain complete and reachable.
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto(base + 'stress-archive/');
    assert.equal(await page.locator('#archive .archive-list li').count(), 24);
    await allPages('#archive');
    // Preserve anchor markup inside a source broken over several pages.
    await page.goto(base);
    await page.evaluate(() => {
      const p = document.createElement('p'); p.className = 'source'; p.dataset.block = 's0';
      p.appendChild(document.createTextNode('Источник: '));
      const a = document.createElement('a'); a.href = 'https://example.org/source'; a.textContent = 'Проверенная ссылка на источник '.repeat(10);
      p.appendChild(a); p.appendChild(document.createTextNode(' · проверен 2026-12-19'));
      document.querySelector('#source-content article:last-child').appendChild(p);
    });
    await openArticle(6);
    await allPages('#source-content article:last-child');
    // Old-browser fallbacks without VisualViewport or CSS gesture protection.
    const legacy = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true });
    await legacy.addInitScript(() => { Object.defineProperty(window, 'visualViewport', { value: undefined }); });
    const old = await legacy.newPage();
    old.on('pageerror', e => errors.push(e.message));
    await old.goto(base);
    await old.addStyleTag({ content: 'html, body { touch-action: auto !important; overscroll-behavior: auto !important; }' });
    const cancelled = await old.evaluate(() => {
      function touch(count) {
        const event = new Event('touchmove', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: new Array(count) });
        document.body.dispatchEvent(event); return event.defaultPrevented;
      }
      return [touch(1), touch(2)];
    });
    assert.deepEqual(cancelled, [true, false], 'single touch blocked, multitouch zoom permitted');
    await old.locator('#next').click();
    assert.equal(await old.evaluate(() => scrollY), 0);
    await legacy.close();
    // Resize and font changes retain a paragraph, including old saved-position format.
    await page.goto(base);
    await openArticle(6);
    await next(); await next();
    const anchor = JSON.parse(await page.evaluate(() => localStorage.getItem('horizon:position:2026-12-19')));
    await page.setViewportSize({ width: 360, height: 640 });
    await page.waitForTimeout(200);
    assert.ok(await page.locator(`#paper [data-block="${anchor.block}"]`).count());
    await page.locator('#larger').click();
    assert.ok(await page.locator(`#paper [data-block="${anchor.block}"]`).count());
    await context.setOffline(true);
    await page.locator('#prev').click();
    await page.locator('#contents').click();
    await fit();
    await context.setOffline(false);
    await page.goto(base + 'archive/');
    while (!await page.locator('#paper .archive-list h2 a').count()) { await next(); }
    await page.locator('#paper .archive-list h2 a').click();
    assert.match(page.url(), /issues\/2026-12-19.html$/);
    const download = await context.request.get(base + 'issues/2026-12-19.epub');
    assert.equal(download.status(), 200);
    assert.equal((await download.body()).subarray(0, 2).toString(), 'PK');

    const noJS = await browser.newContext({ javaScriptEnabled: false });
    const plain = await noJS.newPage();
    await plain.goto(base);
    await plain.locator('[data-action="start"]').click();
    assert.match(plain.url(), /-full.html$/);
    assert.equal(await plain.locator('article').count(), 7);
    await noJS.close();
    const blocked = await browser.newContext();
    await blocked.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } }); });
    const fallback = await blocked.newPage();
    fallback.on('pageerror', e => errors.push(e.message));
    await fallback.goto(base);
    await fallback.locator('#resume').click();
    await fallback.locator('#next').click();
    assert.match(await fallback.locator('#reader-message').textContent(), /Хранение недоступно/);
    await blocked.close();
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log(`PASS: ES5, ${screens} complete screens, ${turns} turns, 4 viewports x 5 fonts; exact text/links, no scrolling, single DOM swap, cache, storage, offline, archive, EPUB, no JS.`);
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
