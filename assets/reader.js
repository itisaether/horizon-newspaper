/* ES5. Book-like E-Ink interface. No scrolling or refresh simulation. */
(function () {
  'use strict';
  var edition = document.getElementById('edition');
  if (!edition || !document.createRange || edition.getAttribute('data-layout') !== 'book') { return; }
  var archive = edition.getAttribute('data-kind') === 'archive';
  var cover = document.getElementById(archive ? 'archive' : 'cover');
  var contents = document.getElementById('contents-panel');
  var source = document.getElementById('source-content');
  var articles = source ? source.getElementsByTagName('article') : [];
  var settings = document.getElementById('settings-panel');
  var reader = document.getElementById('reader'), toolbar = document.getElementById('menu-toolbar');
  var viewport = document.getElementById('viewport'), paper = document.getElementById('paper');
  var key = 'horizon:position:' + edition.getAttribute('data-issue');
  var fontKey = 'horizon:font', sizes = [18, 21, 24, 27, 30];
  var size = 1, active = 0, page = 0, pages = [], mode = '', timer;
  var cache = {}, articleCache = null, readingAnchor = null, storageFailed = false;
  var uiAnchors = {}, lastWidth = 0, lastHeight = 0, weights = [], total = 0;
  var meter = document.createElement('div');
  meter.id = 'meter'; meter.setAttribute('aria-hidden', 'true'); document.body.appendChild(meter);
  function readStorage(k) { try { return JSON.parse(window.localStorage.getItem(k)); } catch (e) { return null; } }
  function writeStorage(k, value) { try { window.localStorage.setItem(k, JSON.stringify(value)); } catch (e) { storageFailed = true; } }
  function label(id, value) { var node = document.getElementById(id); if (node && node.textContent !== value) { node.textContent = value; } }
  function disable(id, value) { var node = document.getElementById(id); if (node.disabled !== value) { node.disabled = value; } }
  var storedSize = readStorage(fontKey);
  if (typeof storedSize === 'number' && storedSize >= 0 && storedSize < sizes.length && storedSize % 1 === 0) { size = storedSize; }
  // Trim a deep clone: Range.cloneContents alone can lose ancestor anchors.
  function slice(block, start, end) {
    var clone = block.cloneNode(true);
    var walker = document.createTreeWalker(clone, 4, null, false);
    var node, count = 0, first = null, last = null, firstOffset = 0, lastOffset = 0;
    while ((node = walker.nextNode())) {
      var length = node.nodeValue.length;
      if (first === null && start < count + length) { first = node; firstOffset = start - count; }
      if (end <= count + length) { last = node; lastOffset = end - count; break; }
      count += length;
    }
    if (first && last) {
      var range = document.createRange();
      range.setStart(last, lastOffset); range.setEnd(clone, clone.childNodes.length); range.deleteContents();
      range.setStart(clone, 0); range.setEnd(first, firstOffset); range.deleteContents();
    }
    if (start > 0) { clone.className += ' continuation'; }
    return clone;
  }
  function units(container) {
    var result = [], children = container.children;
    for (var i = 0; i < children.length; i += 1) {
      var child = children[i];
      if (child.getAttribute('data-block') === 'section' || (archive && child.tagName === 'H1')) { continue; }
      if (child.tagName === 'OL' || child.tagName === 'UL') {
        for (var j = 0; j < child.children.length; j += 1) {
          var list = child.cloneNode(false);
          list.appendChild(child.children[j].cloneNode(true));
          list.setAttribute('data-block', 'u' + i + '-' + j); result.push(list);
        }
      } else {
        var clone = child.cloneNode(true);
        if (!clone.hasAttribute('data-block')) { clone.setAttribute('data-block', 'u' + i); }
        result.push(clone);
      }
    }
    return result;
  }

  function anchorNow() { return pages[page] ? pages[page].anchor : null; }
  function remember() {
    if (mode === 'reader') {
      readingAnchor = anchorNow();
      writeStorage(key, { article: articles[active].id, block: readingAnchor.block, offset: readingAnchor.offset });
    } else if (mode === 'contents' || mode === 'archive') { uiAnchors[mode] = anchorNow(); }
  }
  function heightNow() {
    var vv = window.visualViewport;
    return Math.floor(vv && vv.scale === 1 ? Math.min(window.innerHeight, vv.height) : window.innerHeight);
  }
  // Stable text weights give progress through the whole issue, independent of font and page count.
  for (var ai = 0; ai < articles.length; ai += 1) {
    var offsets = {}, children = articles[ai].children;
    for (var ci = 0; ci < children.length; ci += 1) {
      var id = children[ci].getAttribute('data-block');
      if (id !== 'section') { offsets[id] = total; total += children[ci].textContent.length; }
    }
    weights.push(offsets);
  }
  var coverTitle = !archive ? cover.querySelector('h1') : null;
  var coverIntro = !archive ? cover.querySelector('.intro') : null;
  var originalTitle = coverTitle ? coverTitle.textContent : '';
  var originalIntro = coverIntro ? coverIntro.textContent : '';
  var coverCaption = !archive ? cover.querySelector('.cover-art .caption') : null;
  var originalCaption = coverCaption ? coverCaption.firstChild.nodeValue : '';
  function fitCover() {
    cover.className = 'cover'; coverTitle.style.fontSize = ''; coverTitle.textContent = originalTitle; coverIntro.textContent = originalIntro;
    if (coverCaption) { coverCaption.firstChild.nodeValue = originalCaption; }
    var teasers = cover.querySelectorAll('.teasers li'), ti;
    for (ti = 0; ti < teasers.length; ti += 1) { teasers[ti].textContent = teasers[ti].getAttribute('data-full'); }
    function overflow() { return cover.scrollHeight > cover.clientHeight + 1 || cover.scrollWidth > cover.clientWidth; }
    if (lastHeight < 560 || overflow()) {
      cover.className = 'cover compact'; coverIntro.textContent = coverIntro.getAttribute('data-short');
    }
    if (overflow()) { cover.className = 'cover compact tight'; }
    if (edition.getAttribute('data-format') === '2' && lastHeight < 380) { cover.className += ' low'; }
    if (overflow()) {
      coverTitle.textContent = coverTitle.getAttribute('data-short'); coverIntro.textContent = coverIntro.getAttribute('data-tiny');
    }
    // Pathological 1000-character editorial fields still get a readable, single-screen preview.
    if (overflow()) {
      coverTitle.textContent = coverTitle.textContent.slice(0, 44).replace(/[\s.,;:]+$/, '') + '…';
      coverIntro.textContent = coverIntro.textContent.slice(0, 32).replace(/[\s.,;:]+$/, '') + '…';
      coverTitle.style.fontSize = '20px';
      if (edition.getAttribute('data-format') === '2') {
        coverTitle.textContent = coverTitle.textContent.slice(0, 22).replace(/[\s.,;:]+$/, '') + '…';
        coverIntro.textContent = coverIntro.textContent.slice(0, 18).replace(/[\s.,;:]+$/, '') + '…';
        for (ti = 0; ti < teasers.length; ti += 1) { teasers[ti].textContent = teasers[ti].getAttribute('data-short').slice(0, 24).replace(/[\s.,;:]+$/, '') + '…'; }
        if (overflow() && coverCaption) { coverCaption.firstChild.nodeValue = originalCaption.slice(0, 32).replace(/[\s.,;:]+$/, '') + '… '; }
      }
    }
    var saved = readStorage(key);
    var start = cover.querySelector('[data-action="start"]');
    start.firstChild.nodeValue = saved || readingAnchor ? 'Продолжить чтение ' : 'Читать выпуск ';
  }
  function syncSettings() {
    if (!settings) { return; }
    label('font-label', (size + 1) + ' / ' + sizes.length + ' · ' + sizes[size] + ' px');
    settings.querySelector('.font-sample').style.fontSize = sizes[size] + 'px';
    disable('smaller', size === 0); disable('larger', size === sizes.length - 1);
    label('settings-status', storageFailed ? 'Хранение недоступно: настройки и позиция только до закрытия страницы.' : 'Настройки сохраняются на этом устройстве.');
  }
  function paginate(blocks, style, height, width, font, options) {
    meter.className = 'page ' + style;
    meter.style.width = width + 'px'; meter.style.fontSize = font + 'px'; meter.innerHTML = '';
    var result = [], first = null, last = null;
    options = options || {};
    function finish() {
      if (!meter.firstChild) { return; }
      var element = document.createElement('div');
      element.id = 'paper'; element.className = 'page ' + style;
      element.style.fontSize = font + 'px'; element.setAttribute('aria-label', 'Страница');
      var used = meter.offsetHeight;
      while (meter.firstChild) { element.appendChild(meter.firstChild); }
      result.push({ element: element, anchor: first, end: last, used: used }); first = null;
    }
    function fits(candidate) {
      meter.appendChild(candidate);
      var ok = meter.offsetHeight <= (result.length === 0 && options.firstHeight ? options.firstHeight : height) - 2 && meter.scrollWidth <= width;
      meter.removeChild(candidate); return ok;
    }
    function add(candidate, bi, offset, end) {
      if (!first) { first = { block: blocks[bi].getAttribute('data-block'), offset: offset, index: bi }; }
      last = { block: blocks[bi].getAttribute('data-block'), offset: end };
      meter.appendChild(candidate);
    }
    function lines(candidate) {
      meter.appendChild(candidate);
      var number = candidate.offsetHeight / parseFloat(window.getComputedStyle(candidate).lineHeight);
      meter.removeChild(candidate); return Math.round(number);
    }
    for (var bi = options.start ? options.start.index : 0; bi < blocks.length; bi += 1) {
      var block = blocks[bi], value = block.textContent, start = options.start && bi === options.start.index ? options.start.offset : 0;
      // Reserved geometry lets images paginate before decoding. Never slice/duplicate a figure.
      if (block.getAttribute('data-atomic') === 'true') {
        if (!fits(block.cloneNode(true)) && meter.firstChild) { finish(); }
        add(block.cloneNode(true), bi, 0, value.length); continue;
      }
      var cuts = [], match, regex = /\S+\s*/g;
      while ((match = regex.exec(value))) { cuts.push(match.index + match[0].length); }
      if (!cuts.length) { continue; }
      while (start < value.length) {
        var whole = slice(block, start, value.length);
        if (fits(whole)) {
          if ((block.tagName === 'H1' || block.tagName === 'H2' || block.getAttribute('data-block') === 'section') && meter.firstChild && bi + 1 < blocks.length) {
            meter.appendChild(whole);
            var together = fits(slice(blocks[bi + 1], 0, Math.min(60, blocks[bi + 1].textContent.length)));
            meter.removeChild(whole);
            if (!together) { finish(); continue; }
          }
          add(whole, bi, start, value.length); start = value.length;
        } else {
          // Keep UI rows together if possible; oversized cards may still span pages.
          if (mode !== 'reader' && block.tagName !== 'P' && meter.firstChild) { finish(); continue; }
          var lo = 0, hi = cuts.length - 1, best = start;
          while (lo <= hi) {
            var mid = Math.floor((lo + hi) / 2), end = cuts[mid];
            if (end <= start) { lo = mid + 1; continue; }
            if (fits(slice(block, start, end))) { best = end; lo = mid + 1; }
            else { hi = mid - 1; }
          }
          if (best === start && meter.firstChild) { finish(); continue; }
          if (best === start) {
            lo = start + 1; hi = value.length;
            while (lo <= hi) {
              var character = Math.floor((lo + hi) / 2);
              if (fits(slice(block, start, character))) { best = character; lo = character + 1; }
              else { hi = character - 1; }
            }
            if (best === start) { best = start + 1; }
          }
          if (block.tagName === 'P' && block.className.indexOf('source') < 0 && best < value.length) {
            if (meter.firstChild && lines(slice(block, start, best)) < 2) { finish(); continue; }
            // Avoid leaving a single line of a paragraph on the next page.
            if (lines(slice(block, best, value.length)) < 2) {
              var earlier = start;
              lo = 0; hi = cuts.length - 1;
              while (lo <= hi) {
                mid = Math.floor((lo + hi) / 2); end = cuts[mid];
                if (end <= start) { lo = mid + 1; continue; }
                if (end >= best || lines(slice(block, end, value.length)) < 2) { hi = mid - 1; }
                else { earlier = end; lo = mid + 1; }
              }
              if (earlier > start && lines(slice(block, start, earlier)) >= 2) { best = earlier; }
              else if (meter.firstChild) { finish(); continue; }
            }
          }
          add(slice(block, start, best), bi, start, best); start = best; finish();
        }
      }
    }
    finish();
    // Rebalance only a sparse final pair; the rest of the article stays untouched.
    if (!options.start && result.length > 1) {
      var tail = result[result.length - 1], previous = result[result.length - 2];
      // Include trailing paragraph margins in the reserve; two visible lines should not escape balancing.
      if (tail.used < height * .4 && previous.used > height * .4) {
        var balanced = paginate(blocks, style, height, width, font, { start: previous.anchor, firstHeight: Math.floor((previous.used + tail.used) / 2) });
        if (balanced.length === 2 && balanced[1].used > tail.used) {
          result.splice(result.length - 2, 2, balanced[0], balanced[1]);
        }
      }
    }
    return result;
  }
  function selectAnchor(anchor, blocks) {
    page = 0;
    if (!anchor) { return; }
    var target = -1;
    for (var i = 0; i < blocks.length; i += 1) {
      if (blocks[i].getAttribute('data-block') === anchor.block) { target = i; break; }
    }
    for (i = 0; i < pages.length; i += 1) {
      var p = pages[i].anchor;
      if (p.index < target || (p.index === target && p.offset <= anchor.offset)) { page = i; }
    }
  }
  function draw() {
    var nextPaper = pages[page].element;
    if (paper !== nextPaper) { viewport.replaceChild(nextPaper, paper); paper = nextPaper; }
    var first = page === 0 && (mode !== 'reader' || active === 0);
    var last = page === pages.length - 1 && (mode !== 'reader' || active === articles.length - 1);
    disable('prev', first); disable('edge-prev', first); disable('next', last); disable('edge-next', last);
    if (mode === 'reader') {
      var end = pages[page].end;
      var percent = Math.max(0, Math.min(100, Math.floor(((weights[active][end.block] || 0) + end.offset) * 100 / total)));
      if (last) { percent = 100; } else { percent = Math.min(99, percent); }
      label('progress-label', percent + '% выпуска');
      label('position', 'Стр. ' + (page + 1) + '/' + pages.length + ' · Оглавление');
      label('running-title', articles[active].querySelector('[data-block="section"]').textContent.replace(/^\d+ \/ /, '').replace(' · Демонстрационный материал', ' · Демо'));
      label('reader-message', last ? 'Конец выпуска. До следующего утра.' : storageFailed ? 'Хранение недоступно: позиция только до закрытия страницы.' : '');
    } else {
      label('running-title', mode === 'contents' ? 'Горизонт / Оглавление' : 'Горизонт / Архив выпусков');
      label('progress-label', mode === 'contents' ? 'К чтению →' : 'Свежий выпуск →');
      label('position', 'Стр. ' + (page + 1) + '/' + pages.length);
    }
    remember();
  }
  function show(nextMode, anchor, last) {
    if (mode !== nextMode) { remember(); mode = nextMode; }
    edition.setAttribute('data-screen', mode);
    if (mode === 'cover') {
      reader.hidden = true; cover.hidden = false; fitCover(); return;
    }
    cover.hidden = true; reader.hidden = false;
    toolbar.hidden = mode === 'reader' || mode === 'settings';
    viewport.hidden = mode === 'settings';
    if (settings) { settings.hidden = mode !== 'settings'; }
    if (mode === 'settings') {
      syncSettings(); label('running-title', 'Горизонт / Настройки');
      label('progress-label', 'К чтению →'); label('position', 'Закрыть настройки');
      disable('prev', true); disable('next', true); return;
    }
    var container = mode === 'reader' ? articles[active] : mode === 'contents' ? contents : cover;
    var font = mode === 'reader' ? sizes[size] : 20;
    var style = mode === 'reader' ? 'article-page' : mode + '-page';
    var width = viewport.clientWidth, height = viewport.clientHeight;
    var signature = mode + ':' + width + ':' + height + ':' + font;
    var cached = mode === 'reader' ? articleCache : cache[mode];
    if (!cached || cached.signature !== signature || (mode === 'reader' && cached.article !== active)) {
      var blocks = units(container);
      cached = { signature: signature, article: active, blocks: blocks, pages: paginate(blocks, style, height, width, font) };
      if (mode === 'reader') { articleCache = cached; } else { cache[mode] = cached; }
    }
    pages = cached.pages; selectAnchor(anchor, cached.blocks);
    if (last) { page = pages.length - 1; }
    draw();
  }
  function openArticle(index, anchor, last) {
    if (index < 0 || index >= articles.length) { return; }
    remember(); active = index;
    if (mode === 'reader') { mode = ''; }
    show('reader', anchor, last);
  }
  function move(direction) {
    if (mode === 'cover' || mode === 'settings') { return; }
    if (page + direction >= 0 && page + direction < pages.length) { page += direction; draw(); }
    else if (mode === 'reader' && active + direction >= 0 && active + direction < articles.length) { openArticle(active + direction, null, direction < 0); }
  }
  function restore() {
    var saved = readStorage(key);
    if (saved && typeof saved.offset === 'number' && isFinite(saved.offset) && saved.offset >= 0) {
      for (var i = 0; i < articles.length; i += 1) {
        if (articles[i].id === saved.article) { openArticle(i, saved); return; }
      }
    }
    openArticle(active, readingAnchor);
  }
  function showContents() { show('contents', uiAnchors.contents); }
  var root = document.documentElement;
  var fullscreenRequest = root.requestFullscreen || root.webkitRequestFullscreen || root.webkitRequestFullScreen;
  var fullscreenAvailable = fullscreenRequest && (root.requestFullscreen ? document.fullscreenEnabled !== false : document.webkitFullscreenEnabled !== false);
  function fullscreenElement() { return document.fullscreenElement || document.webkitFullscreenElement || document.webkitCurrentFullScreenElement; }
  function fullscreenFailure() { label('settings-status', 'Браузер не включил полный экран. Можно продолжать чтение.'); }
  function syncFullscreen() {
    var buttons = document.querySelectorAll('[data-action="fullscreen"]');
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].hidden = !fullscreenAvailable;
      buttons[i].textContent = fullscreenElement() ? 'Выйти из полного экрана' : 'На весь экран ↗';
    }
  }
  function toggleFullscreen() {
    try {
      var result;
      if (fullscreenElement()) {
        var exit = document.fullscreenElement ? document.exitFullscreen : document.webkitExitFullscreen || document.webkitCancelFullScreen || document.exitFullscreen;
        if (exit) { result = exit.call(document); }
      } else if (fullscreenAvailable) { result = fullscreenRequest.call(root); }
      if (result && result.then) { result.then(null, fullscreenFailure); }
    } catch (e) { fullscreenFailure(); }
  }
  edition.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== edition) {
      if (node.hasAttribute('data-article')) { event.preventDefault(); openArticle(Number(node.getAttribute('data-article'))); return; }
      var action = node.getAttribute('data-action');
      if (action === 'start') { event.preventDefault(); restore(); return; }
      if (action === 'toc') { event.preventDefault(); showContents(); return; }
      if (action === 'settings') { event.preventDefault(); show('settings'); return; }
      if (action === 'fullscreen') { event.preventDefault(); toggleFullscreen(); return; }
      node = node.parentNode;
    }
  });
  document.getElementById('prev').onclick = document.getElementById('edge-prev').onclick = function () { move(-1); };
  document.getElementById('next').onclick = document.getElementById('edge-next').onclick = function () { move(1); };
  document.getElementById('contents').onclick = function () {
    if (archive) { window.location.href = '../index.html'; }
    else if (mode === 'reader') { showContents(); } else { restore(); }
  };
  if (!archive) {
    document.getElementById('home').onclick = function () { show('cover'); };
    var resizeFont = function (delta) {
      size = Math.max(0, Math.min(sizes.length - 1, size + delta));
      writeStorage(fontKey, size); articleCache = null; syncSettings();
    };
    document.getElementById('smaller').onclick = function () { resizeFont(-1); };
    document.getElementById('larger').onclick = function () { resizeFont(1); };
  }
  document.addEventListener('keydown', function (event) {
    if (event.altKey || event.ctrlKey || event.metaKey) { return; }
    if (event.keyCode === 39 || event.keyCode === 34) { event.preventDefault(); move(1); }
    if (event.keyCode === 37 || event.keyCode === 33) { event.preventDefault(); move(-1); }
    if (!archive && event.keyCode === 27 && !fullscreenElement()) {
      if (mode === 'reader') { event.preventDefault(); showContents(); }
      else if (mode === 'settings') { event.preventDefault(); restore(); }
    }
    if (event.keyCode === 32 && event.target.tagName !== 'BUTTON' && event.target.tagName !== 'A') { event.preventDefault(); }
  });
  // Non-passive fallback is needed by older Android; two-finger browser zoom stays available.
  var passive = false;
  try {
    var options = Object.defineProperty({}, 'passive', { get: function () { passive = true; } });
    var noop = function () {};
    window.addEventListener('horizon-passive', noop, options);
    window.removeEventListener('horizon-passive', noop, options);
  } catch (e) { passive = false; }
  var listenerOptions = passive ? { passive: false } : false;
  document.addEventListener('touchmove', function (event) {
    if (event.touches.length === 1 && event.cancelable) { event.preventDefault(); }
  }, listenerOptions);
  document.addEventListener('wheel', function (event) {
    if (!event.ctrlKey && event.cancelable) { event.preventDefault(); }
  }, listenerOptions);
  function resize() {
    window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      var width = edition.clientWidth, height = heightNow();
      if (width === lastWidth && height === lastHeight) { return; }
      lastWidth = width; lastHeight = height; edition.style.height = height + 'px';
      var anchor = mode === 'reader' || mode === 'contents' || mode === 'archive' ? anchorNow() : null;
      cache = {}; articleCache = null; show(mode, anchor);
    }, 100);
  }
  window.addEventListener('resize', resize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', function () { if (window.visualViewport.scale === 1) { resize(); } });
  }
  function fullscreenChange() { syncFullscreen(); resize(); }
  document.addEventListener('fullscreenchange', fullscreenChange);
  document.addEventListener('webkitfullscreenchange', fullscreenChange);
  document.addEventListener('fullscreenerror', fullscreenFailure);
  document.addEventListener('webkitfullscreenerror', fullscreenFailure);
  document.documentElement.className = 'eink'; document.documentElement.setAttribute('data-eink', 'true');
  lastHeight = heightNow(); lastWidth = edition.clientWidth; edition.style.height = lastHeight + 'px';
  syncFullscreen();
  if (archive) { show('archive'); }
  else {
    var hash = window.location.hash.replace('#read-', ''), found = false;
    for (var i = 0; hash && i < articles.length; i += 1) {
      if (articles[i].id === hash) { openArticle(i); found = true; break; }
    }
    if (!found) { if (readStorage(key)) { restore(); } else { show('cover'); } }
  }
}());
