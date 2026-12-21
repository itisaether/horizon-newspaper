/* Optional development checks: npm install --no-save --package-lock=false playwright acorn */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const acorn = require('acorn');
const root = path.resolve(__dirname, '..');
const { execFileSync } = require('node:child_process');
execFileSync(process.env.PYTHON || 'python', [path.join(__dirname, 'browser_fixtures.py')], { cwd: root });
const fixtureRoot = path.join(root, 'test-results/browser-fixtures');
const fixtures = JSON.parse(fs.readFileSync(path.join(fixtureRoot, 'cases.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, '_site/manifest.json'), 'utf8'));
const latest = manifest.issues.find(issue => issue.id === manifest.latest);
assert.ok(latest, 'manifest.latest exists');
const issue = JSON.parse(fs.readFileSync(path.join(root, '_site/issues', latest.id + '.json'), 'utf8'));
const articleIds = issue.articles.map(article => article.id);
const articleCount = articleIds.length;
acorn.parse(fs.readFileSync(path.join(root, 'assets/reader.js'), 'utf8'), { ecmaVersion: 5 });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.epub': 'application/epub+zip' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/horizon-newspaper/')) { res.writeHead(404).end(); return; }
  if (url.pathname === '/horizon-newspaper/stress-cover.html') {
    let original = fs.readFileSync(path.join(root, '_site/index.html'), 'utf8');
    original = original.replace(/<h1 title="[\s\S]*?<\/h1>/, `<h1 title="${'W'.repeat(1000)}" data-short="${'W'.repeat(78)}">${'W'.repeat(120)}</h1>`);
    original = original.replace(/<p class="intro"[\s\S]*?<\/p>/, `<p class="intro" data-short="${'W'.repeat(90)}" data-tiny="${'W'.repeat(60)}">${'W'.repeat(180)}</p>`);
    original = original.replace(/(<p class="caption">)[^<]*/, `$1${'W'.repeat(160)} `);
    res.writeHead(200, { 'Content-Type': types['.html'] }); res.end(original); return;
  }
  if (url.pathname === '/horizon-newspaper/stress-archive/') {
    const original = fs.readFileSync(path.join(root, '_site/archive/index.html'), 'utf8');
    const cards = Array.from({ length: 24 }, (_, i) => `<li><a class="issue-link" href="../${latest.html}"><span class="archive-date">Архивный номер ${i+1}</span><span class="archive-title">${('Заголовок архивного выпуска ' + (i+1) + ' ').repeat(4)}</span></a><a class="archive-epub" href="../${latest.epub}">EPUB ↓</a></li>`).join('');
    res.writeHead(200, { 'Content-Type': types['.html'] });
    res.end(original.replace(/<ol class="archive-list">[\s\S]*?<\/ol>/, `<ol class="archive-list">${cards}</ol>`));
    return;
  }
  const fixture = url.pathname.startsWith('/horizon-newspaper/test-fixtures/');
  const directory = fixture ? path.join(fixtureRoot, 'site') : path.join(root, '_site');
  const prefix = fixture ? '/horizon-newspaper/test-fixtures' : '/horizon-newspaper';
  let target = path.resolve(directory, '.' + decodeURIComponent(url.pathname.slice(prefix.length)));
  if (target !== directory && !target.startsWith(directory + path.sep)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) { target = path.join(target, 'index.html'); }
  if (!fs.existsSync(target)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/horizon-newspaper/`;
  const paginationURL = base + 'test-fixtures/issues/' + fixtures.pagination + '.html';
  const browser = await chromium.launch({ headless: true });
  try {
    const errors = [], external = [];
    const context = await browser.newContext({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 1, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => { if (!req.url().startsWith(base)) { external.push(req.url()); } });
    let turns = 0, screens = 0;
    const next = () => page.evaluate(() => document.getElementById('next').click());
    const currentScreen = () => page.locator('#edition').getAttribute('data-screen');
    const readPosition = (target = page) => target.evaluate(() => localStorage.getItem('horizon:position:' + document.getElementById('edition').dataset.issue));
    async function fit() {
      const state = await page.evaluate(() => {
        const height = window.visualViewport && visualViewport.scale === 1 ? Math.min(innerHeight, visualViewport.height) : innerHeight;
        const cover = document.getElementById('cover');
        const onCover = document.getElementById('edition').dataset.screen === 'cover';
        const settings = document.getElementById('settings-panel');
        const onSettings = document.getElementById('edition').dataset.screen === 'settings';
        const p = onCover ? cover : onSettings ? settings : document.getElementById('paper');
        return {
          clipped: p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth,
          horizontal: document.documentElement.scrollWidth > innerWidth,
          vertical: document.documentElement.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight,
          bottom: (onCover ? cover.querySelector('.cover-footer') : document.querySelector('.pager')).getBoundingClientRect().bottom > height + 1,
          x: scrollX, y: scrollY,
          animation: Array.from(document.querySelectorAll('#edition, #edition *')).some(el => {
            const s = getComputedStyle(el);
            return s.animationName !== 'none' || s.transitionDuration !== '0s' || s.scrollBehavior !== 'auto';
          })
        };
      });
      assert.deepEqual(state, { clipped: false, horizontal: false, vertical: false, bottom: false, x: 0, y: 0, animation: false }, await currentScreen());
    }
    async function coverFit() {
      assert.equal(await currentScreen(), 'cover');
      await fit();
      assert.equal(await page.locator('#cover .toc, #cover [data-article]').count(), 0, 'no article list on cover');
      if (await page.locator('#edition').getAttribute('data-format') === '2') {
        assert.equal(await page.locator('#cover img').count(), 1, 'one cover image');
        const teasers = await page.locator('#cover .teasers li').count(); assert.ok(teasers >= 2 && teasers <= 3);
        assert.equal(await page.locator('#cover img').evaluate(img => img.complete && img.naturalWidth > 0 && img.clientHeight > 0), true, 'cover artwork loaded');
      }
      assert.equal(await page.locator('.pager').isVisible(), false, 'cover is not paginated');
      const essentials = ['.brand', '.edition-line', 'h1', '.intro', '[data-action="start"]', '[data-action="toc"]', 'a[href$="archive/"]'];
      for (const selector of essentials) { assert.equal(await page.locator('#cover ' + selector).isVisible(), true); }
      const before = await page.locator('#cover').textContent();
      await page.keyboard.press('PageDown');
      assert.equal(await page.locator('#cover').textContent(), before, 'exactly one cover screen');
      const noOverlap = await page.evaluate(() => document.querySelector('.cover-story').getBoundingClientRect().bottom <= document.querySelector('.cover-footer').getBoundingClientRect().top + 1);
      assert.equal(noOverlap, true);
    }
    async function menu() {
      const screen = await currentScreen();
      if (screen === 'cover') { await page.locator('#cover [data-action="toc"]').evaluate(el => el.click()); }
      else if (screen !== 'contents') {
        await page.locator('#contents').evaluate(el => el.click());
        if (screen === 'settings') { await page.locator('#contents').evaluate(el => el.click()); }
      }
      assert.equal(await currentScreen(), 'contents');
    }
    async function firstPage() {
      while (!await page.locator('#prev').isDisabled()) { await page.evaluate(() => document.getElementById('prev').click()); }
    }
    async function openArticle(i) {
      await menu(); await firstPage();
      while (!await page.locator(`#paper [data-article="${i}"]`).count()) {
        assert.equal(await page.locator('#next').isDisabled(), false, `article ${i} is reachable`); await next();
      }
      await page.locator(`#paper [data-article="${i}"]`).evaluate(el => el.click());
    }
    async function settings() {
      await menu(); await page.locator('#menu-toolbar [data-action="settings"]').evaluate(el => el.click());
      assert.equal(await currentScreen(), 'settings'); await fit();
    }
    async function allPages(selector, lastProgress) {
      const expected = await page.locator(selector).evaluate(el => Array.from(el.children).filter(c => c.dataset.block !== 'section' && !(el.id === 'archive' && c.tagName === 'H1')).map(c => c.textContent).join(''));
      const expectedLinks = await page.locator(selector + ' a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')));
      const expectedImages = await page.locator(selector + ' img').evaluateAll(nodes => nodes.map(n => [n.getAttribute('src'), n.alt]));
      const count = Number((await page.locator('#position').textContent()).match(/Стр\. \d+\/(\d+)/)[1]);
      let actual = '', headingPages = 0;
      const links = [];
      const images = [];
      for (let n = 0; n < count; n++) {
        await fit();
        actual += await page.locator('#paper').textContent();
        links.push(...await page.locator('#paper a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href'))));
        images.push(...await page.locator('#paper img').evaluateAll(nodes => nodes.map(n => [n.getAttribute('src'), n.alt])));
        assert.equal(await page.locator('#paper img').evaluateAll(nodes => nodes.every(img => img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().bottom <= document.getElementById('paper').getBoundingClientRect().bottom)), true, 'images loaded and not clipped');
        if (await currentScreen() === 'reader') {
          if (await page.locator('#paper h2').count()) { headingPages++; assert.equal(n, 0, 'title only on first article page'); }
          const progress = Number((await page.locator('#progress-label').textContent()).match(/\d+/)[0]);
          if (lastProgress) { assert.ok(progress >= lastProgress.value, 'global progress is monotonic across articles'); lastProgress.value = progress; }
          const ratio = await page.evaluate(() => document.getElementById('viewport').clientHeight / Math.min(innerHeight, window.visualViewport ? visualViewport.height : innerHeight));
          assert.ok(ratio >= .74, 'reading area >=74% even with very short viewport');
          if (count > 1) {
            const fill = await page.locator('#paper').evaluate(el => Math.max(...Array.from(el.children).map(c => c.getBoundingClientRect().bottom - el.getBoundingClientRect().top)) / el.clientHeight);
            assert.ok(fill >= .25, `no almost-empty article page: ${selector}, page ${n}/${count}, fill ${fill}, viewport ${JSON.stringify(page.viewportSize())}`);
          }
        }
        if (n + 1 < count) { await next(); turns++; }
      }
      assert.equal(actual, expected, `text order/loss/duplication: ${selector}`);
      assert.deepEqual(images, expectedImages, `images kept once, in order: ${selector}`);
      for (const link of expectedLinks) { assert.ok(links.includes(link), `reachable link ${link}`); }
      if (await currentScreen() === 'reader') { assert.equal(headingPages, 1); }
      screens++; return count;
    }
    await page.goto(base);
    assert.deepEqual(await page.locator('#source-content article').evaluateAll(nodes => nodes.map(n => n.id)), articleIds, 'every JSON article rendered in order');
    assert.equal(await page.locator('html').getAttribute('data-eink'), 'true');
    await coverFit();
    await page.screenshot({ path: path.join(root, 'test-results/cover.png') });
    // Touch turns/font persistence need a real next page even for a one-page published issue.
    await page.goto(paginationURL);
    await page.locator('#cover [data-action="start"]').click();
    await page.locator('#edge-next').click();
    const text = await page.locator('#paper').textContent();
    const saved = await readPosition();
    assert.ok(saved, 'reading position persisted for the current edition');
    await page.reload();
    assert.equal(await page.locator('#paper').textContent(), text);
    assert.equal(await readPosition(), saved);
    await settings(); await page.locator('#larger').click(); await page.locator('#contents').click();
    assert.equal(await page.locator('#paper').evaluate(el => getComputedStyle(el).fontSize), '24px');
    await page.reload();
    assert.equal(await page.locator('#paper').evaluate(el => getComputedStyle(el).fontSize), '24px');
    await firstPage();
    await page.screenshot({ path: path.join(root, 'test-results/reader.png') });
    const viewports = [{ width: 600, height: 800 }, { width: 360, height: 640 }, { width: 800, height: 600 }, { width: 320, height: 480 }, { width: 360, height: 440 }, { width: 320, height: 360 }];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (let font = 0; font < 5; font++) {
        await page.evaluate(font => { localStorage.clear(); localStorage.setItem('horizon:font', JSON.stringify(font)); }, font);
        await page.goto(base); await coverFit();
        if (viewport.height === 440 && font === 1) { await page.screenshot({ path: path.join(root, 'test-results/cover-short.png') }); }
        await menu();
        if (viewport.width === 600 && font === 1) { await page.screenshot({ path: path.join(root, 'test-results/contents.png') }); }
        const tocPages = await allPages('#contents-panel');
        if (viewport.height >= 640) { assert.ok(tocPages <= 2 * Math.ceil(articleCount / 7), 'compact contents scales with article count'); }
        const progress = { value: 0 };
        for (let article = 0; article < articleCount; article++) {
          await openArticle(article); await allPages(`#source-content article:nth-child(${article + 1})`, progress);
        }
        assert.equal(await page.locator('#next').isDisabled(), true); assert.equal(progress.value, 100);
        assert.match(await page.locator('#reader-message').textContent(), /Конец выпуска/);
        await settings(); await fit();
      }
      await page.goto(base + 'archive/');
      if (viewport.width === 600) { await page.screenshot({ path: path.join(root, 'test-results/archive.png') }); }
      await allPages('#archive');
    }
    // One replacement, no measurements on a prepared reading turn; reuse the same node on return.
    await page.setViewportSize({ width: 600, height: 800 });
    await page.evaluate(() => localStorage.clear());
    await page.goto(paginationURL); await openArticle(0);
    const paginationIds = await page.locator('#source-content article').evaluateAll(nodes => nodes.map(n => n.id));
    assert.equal(paginationIds.length, 2, 'dedicated boundary fixture has two articles');
    assert.equal(await page.locator('#next').isDisabled(), false, 'fixture guarantees a forward reading turn');
    await page.evaluate(() => {
      window.originalPage = document.getElementById('paper'); window.pageChanges = []; window.measureChanges = [];
      window.po = new MutationObserver(rs => window.pageChanges.push(...rs.map(r => [r.addedNodes.length, r.removedNodes.length])));
      window.mo = new MutationObserver(rs => window.measureChanges.push(...rs));
      po.observe(document.getElementById('viewport'), { childList: true }); mo.observe(document.getElementById('meter'), { childList: true, subtree: true });
      document.getElementById('next').click();
    });
    assert.deepEqual(await page.evaluate(() => window.pageChanges), [[1, 1]]);
    assert.equal(await page.evaluate(() => window.measureChanges.length), 0);
    await page.locator('#prev').click();
    assert.equal(await page.evaluate(() => document.getElementById('paper') === window.originalPage), true);
    await page.evaluate(() => { po.disconnect(); mo.disconnect(); window.idleChanges = 0; window.io = new MutationObserver(rs => window.idleChanges += rs.length); io.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true }); });
    await page.waitForTimeout(200); assert.equal(await page.evaluate(() => window.idleChanges), 0); await page.evaluate(() => io.disconnect());
    // Both article boundaries and saved positions.
    const count = Number((await page.locator('#position').textContent()).match(/\/(\d+)/)[1]);
    for (let n = 1; n < count; n++) { await next(); }
    const endOfFirst = await page.locator('#paper').textContent(); await next();
    assert.equal(JSON.parse(await readPosition()).article, paginationIds[1]);
    await page.locator('#prev').click(); assert.equal(await page.locator('#paper').textContent(), endOfFirst);
    const cdp = await context.newCDPSession(page);
    for (const screen of ['reader', 'contents', 'cover', 'archive']) {
      if (screen === 'contents') { await menu(); }
      if (screen === 'cover') { await page.locator('#home').click(); }
      if (screen === 'archive') { await page.goto(base + 'archive/'); }
      const before = await page.locator(screen === 'cover' ? '#cover' : '#paper').textContent();
      await page.mouse.wheel(0, 900);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 290, y: 550 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 290, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.keyboard.press('End'); await page.evaluate(() => window.scrollTo(0, 900)); await page.waitForTimeout(120);
      await fit(); assert.equal(await page.locator(screen === 'cover' ? '#cover' : '#paper').textContent(), before);
    }
    await page.setViewportSize({ width: 320, height: 480 }); await page.goto(base + 'stress-archive/'); await allPages('#archive');
    await page.setViewportSize({ width: 320, height: 360 }); await page.evaluate(() => localStorage.clear());
    await page.goto(base + 'stress-cover.html'); await coverFit();
    assert.ok((await page.locator('#cover h1').textContent()).length > 20, 'extreme cover remains legible');
    // A long linked source is preserved when its text crosses page boundaries.
    await page.goto(base);
    await page.evaluate(() => {
      const p = document.createElement('p'); p.className = 'source'; p.dataset.block = 's0';
      p.appendChild(document.createTextNode('Источник: ')); const a = document.createElement('a'); a.href = 'https://example.org/source'; a.textContent = 'Проверенная ссылка на источник '.repeat(10); p.appendChild(a); document.querySelector('#source-content article:last-child').appendChild(p);
    });
    await openArticle(articleCount - 1); await allPages('#source-content article:last-child');
    // Simulate browser panels consuming 360 CSS px even when layout innerHeight is 800.
    const panels = await browser.newContext({ viewport: { width: 360, height: 800 } });
    await panels.addInitScript(() => { const vv = new EventTarget(); vv.height = 440; vv.scale = 1; Object.defineProperty(window, 'visualViewport', { value: vv }); });
    const short = await panels.newPage(); short.on('pageerror', e => errors.push(e.message)); await short.goto(base);
    assert.equal(await short.locator('#edition').evaluate(el => el.getBoundingClientRect().height), 440);
    await short.locator('#cover [data-action="start"]').click();
    const oldAnchor = JSON.parse(await readPosition(short));
    await short.evaluate(() => { visualViewport.height = 360; visualViewport.dispatchEvent(new Event('resize')); }); await short.waitForTimeout(200);
    assert.ok(await short.locator(`#paper [data-block="${oldAnchor.block}"]`).count());
    assert.equal(await short.evaluate(() => document.querySelector('.pager').getBoundingClientRect().bottom <= 360), true);
    await panels.close();
    // Actual supported Fullscreen API: trusted click, explicit exit, preserved reading position.
    const native = await browser.newContext({ viewport: { width: 360, height: 640 } });
    const full = await native.newPage(); full.on('pageerror', e => errors.push(e.message)); await full.goto(base);
    await full.locator('#cover [data-action="start"]').click();
    const nativeAnchor = await readPosition(full);
    await full.locator('#contents').click(); await full.locator('[data-action="settings"]').click();
    await full.locator('[data-action="fullscreen"]').click();
    await full.waitForFunction(() => !!document.fullscreenElement); await full.waitForTimeout(150);
    await full.locator('[data-action="fullscreen"]').click(); await full.waitForFunction(() => !document.fullscreenElement);
    await full.waitForTimeout(150); await full.locator('#contents').click();
    assert.equal(await readPosition(full), nativeAnchor);
    await native.close();
    // Legacy WebKit methods can return void; do not assume Promise or standard event names.
    const prefixed = await browser.newContext();
    await prefixed.addInitScript(() => {
      Element.prototype.requestFullscreen = undefined;
      Element.prototype.webkitRequestFullscreen = function () { Object.defineProperty(document, 'webkitFullscreenElement', { value: this, configurable: true }); document.dispatchEvent(new Event('webkitfullscreenchange')); };
      document.webkitExitFullscreen = function () { Object.defineProperty(document, 'webkitFullscreenElement', { value: null, configurable: true }); document.dispatchEvent(new Event('webkitfullscreenchange')); };
    });
    const webkit = await prefixed.newPage(); webkit.on('pageerror', e => errors.push(e.message)); await webkit.goto(base);
    await webkit.locator('#cover [data-action="toc"]').click(); await webkit.locator('[data-action="settings"]').click();
    await webkit.locator('[data-action="fullscreen"]').click(); assert.equal(await webkit.locator('[data-action="fullscreen"]').textContent(), 'Выйти из полного экрана');
    await webkit.locator('[data-action="fullscreen"]').click(); assert.match(await webkit.locator('[data-action="fullscreen"]').textContent(), /На весь экран/); await prefixed.close();
    // Fullscreen is user-triggered, optional, and fails without breaking normal reading.
    const optional = await browser.newContext();
    await optional.addInitScript(() => {
      Element.prototype.requestFullscreen = function () { window.fsRequests = (window.fsRequests || 0) + 1; return Promise.reject(new Error('Denied')); };
      Object.defineProperty(document, 'fullscreenEnabled', { value: true });
    });
    const rejected = await optional.newPage(); rejected.on('pageerror', e => errors.push(e.message)); await rejected.goto(base);
    assert.equal(await rejected.evaluate(() => window.fsRequests || 0), 0);
    await rejected.locator('#cover [data-action="toc"]').click(); await rejected.locator('[data-action="settings"]').click(); await rejected.locator('[data-action="fullscreen"]').click();
    await rejected.waitForFunction(() => document.getElementById('settings-status').textContent.includes('Можно продолжать'));
    await rejected.locator('#contents').click(); assert.equal(await rejected.locator('#edition').getAttribute('data-screen'), 'reader'); await optional.close();
    const legacy = await browser.newContext({ viewport: { width: 360, height: 440 }, hasTouch: true });
    await legacy.addInitScript(() => {
      Object.defineProperty(window, 'visualViewport', { value: undefined });
      Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; Element.prototype.webkitRequestFullScreen = undefined;
      Object.defineProperty(document, 'fullscreenEnabled', { value: false });
    });
    const old = await legacy.newPage(); old.on('pageerror', e => errors.push(e.message)); await old.goto(base);
    await old.addStyleTag({ content: 'html,body{touch-action:auto!important;overscroll-behavior:auto!important;}' });
    assert.deepEqual(await old.evaluate(() => [1, 2].map(n => { const e = new Event('touchmove', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'touches', { value: new Array(n) }); document.body.dispatchEvent(e); return e.defaultPrevented; })), [true, false]);
    await old.locator('#cover [data-action="toc"]').click(); await old.locator('[data-action="settings"]').click(); assert.equal(await old.locator('[data-action="fullscreen"]').isVisible(), false);
    await old.locator('#contents').click(); assert.equal(await old.evaluate(() => scrollY), 0); await legacy.close();
    await page.goto(paginationURL); await openArticle(1); await next();
    const anchor = JSON.parse(await readPosition());
    await page.setViewportSize({ width: 360, height: 440 }); await page.waitForTimeout(200); assert.ok(await page.locator(`#paper [data-block="${anchor.block}"]`).count());
    await context.setOffline(true); await page.locator('#prev').click(); await menu(); await fit(); await context.setOffline(false);
    await page.goto(base + 'archive/');
    const latestArchiveLink = page.locator(`#paper .issue-link[href="../${latest.html}"]`);
    while (!await latestArchiveLink.count()) { assert.equal(await page.locator('#next').isDisabled(), false, 'latest edition reachable in archive'); await next(); }
    await latestArchiveLink.click(); assert.equal(page.url(), base + latest.html);
    const publishedManifest = await context.request.get(base + 'manifest.json'); assert.equal(publishedManifest.status(), 200); assert.deepEqual(await publishedManifest.json(), manifest);
    const download = await context.request.get(base + latest.epub); assert.equal(download.status(), 200); assert.equal((await download.body()).subarray(0, 2).toString(), 'PK');
    assert.equal(require('node:crypto').createHash('sha256').update(await download.body()).digest('hex'), latest.sha256, 'manifest digest matches actual download');
    const noJS = await browser.newContext({ javaScriptEnabled: false }); const plain = await noJS.newPage(); await plain.goto(base); await plain.locator('[data-action="start"]').click(); assert.match(plain.url(), /-full.html$/); assert.deepEqual(await plain.locator('article').evaluateAll(nodes => nodes.map(n => n.id)), articleIds); await noJS.close();
    const blocked = await browser.newContext(); await blocked.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } }); });
    const fallback = await blocked.newPage(); fallback.on('pageerror', e => errors.push(e.message)); await fallback.goto(paginationURL); await fallback.locator('#cover [data-action="start"]').click(); await fallback.locator('#next').click(); await fallback.locator('#contents').click(); await fallback.locator('[data-action="settings"]').click(); assert.match(await fallback.locator('#settings-status').textContent(), /Хранение недоступно/); await blocked.close();
    // Every count allowed by ISSUE_FORMAT, including a one-article edition and the maximum.
    // Generated fixtures are served only by this test server, never copied to the published site.
    const cases = Object.entries(fixtures.counts).map(([count, id]) => ({ count: Number(count), id, width: 600, height: 800, font: 1 }));
    for (const count of [1, 35]) cases.push({ count, id: fixtures.counts[count], width: 320, height: 360, font: 4 });
    for (const test of cases) {
      await page.setViewportSize({ width: test.width, height: test.height });
      await page.evaluate(font => { localStorage.clear(); localStorage.setItem('horizon:font', JSON.stringify(font)); }, test.font);
      const fixtureIssue = JSON.parse(fs.readFileSync(path.join(fixtureRoot, 'site/issues', test.id + '.json'), 'utf8'));
      const ids = fixtureIssue.articles.map(article => article.id);
      assert.equal(ids.length, test.count);
      await page.goto(base + 'test-fixtures/issues/' + test.id + '.html'); await coverFit();
      assert.deepEqual(await page.locator('#source-content article').evaluateAll(nodes => nodes.map(n => n.id)), ids);
      await menu(); const tocPages = await allPages('#contents-panel');
      if (test.height === 800) assert.ok(tocPages <= 2 * Math.ceil(test.count / 7), 'compact fixture contents');
      const progress = { value: 0 };
      for (let article = 0; article < test.count; article++) {
        await openArticle(article);
        assert.equal(JSON.parse(await readPosition()).article, ids[article], `TOC reaches article ${article} in ${test.count}-article edition`);
        await allPages(`#source-content article:nth-child(${article + 1})`, progress);
        if (article + 1 < test.count) {
          assert.equal(await page.locator('#next').isDisabled(), false);
          await next(); assert.equal(JSON.parse(await readPosition()).article, ids[article + 1], 'forward article boundary');
          await page.locator('#prev').click(); assert.equal(JSON.parse(await readPosition()).article, ids[article], 'backward article boundary');
        }
      }
      assert.equal(progress.value, 100); assert.equal(await page.locator('#next').isDisabled(), true);
      assert.match(await page.locator('#reader-message').textContent(), /Конец выпуска/);
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log(`PASS: latest ${latest.id} (${articleCount} articles), ES5, ${screens} complete sequences, ${turns} turns, 6 viewports x 5 fonts; contract counts 1–35 and short-viewport extremes; single cover, book layout, global progress, exact text/links, viewport panels, fullscreen fallback, no scrolling, DOM cache, storage, offline, archive, manifest, EPUB, no JS.`);
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
