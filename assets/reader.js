/* ES5. Discrete pages on every screen. No scroll or hardware refresh simulation. */
(function () {
  'use strict';
  var edition = document.getElementById('edition');
  if (!edition || !document.createRange) { return; }
  var archive = edition.getAttribute('data-kind') === 'archive';
  // An old cached HTML document can briefly outlive its unversioned assets during this update.
  if (!archive && !document.getElementById('resume')) { return; }
  var cover = document.getElementById(archive ? 'archive' : 'cover');
  var contents = document.getElementById('contents-panel');
  var source = document.getElementById('source-content');
  var articles = source ? source.getElementsByTagName('article') : [];
  var reader = document.getElementById('reader');
  var viewport = document.getElementById('viewport');
  var paper = document.getElementById('paper');
  var key = 'horizon:position:' + edition.getAttribute('data-issue');
  var fontKey = 'horizon:font', sizes = [18, 21, 24, 27, 30];
  var size = 1, active = 0, page = 0, pages = [], mode = '', timer;
  var cache = {}, articleCache = null, readingAnchor = null, storageFailed = false;
  var uiAnchors = {}, lastWidth = 0, lastHeight = 0;
  var meter = document.createElement('div');
  meter.id = 'meter'; meter.setAttribute('aria-hidden', 'true');
  document.body.appendChild(meter);
  function readStorage(k) {
    try { return JSON.parse(window.localStorage.getItem(k)); } catch (e) { return null; }
  }
  function writeStorage(k, value) {
    try { window.localStorage.setItem(k, JSON.stringify(value)); }
    catch (e) { storageFailed = true; }
  }
  function label(id, value) {
    var node = document.getElementById(id);
    if (node.textContent !== value) { node.textContent = value; }
  }
  function disable(id, value) {
    var node = document.getElementById(id);
    if (node.disabled !== value) { node.disabled = value; }
  }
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
    } else if (mode) { uiAnchors[mode] = anchorNow(); }
  }
  function heightNow() {
    var vv = window.visualViewport;
    return Math.floor(vv && vv.scale === 1 ? Math.min(window.innerHeight, vv.height) : window.innerHeight);
  }
  function paginate(blocks, style, height, width, font) {
    meter.className = 'page ' + style;
    meter.style.width = width + 'px'; meter.style.fontSize = font + 'px'; meter.innerHTML = '';
    var result = [], first = null;
    function finish() {
      if (!meter.firstChild) { return; }
      var element = document.createElement('div');
      element.id = 'paper'; element.className = 'page ' + style;
      element.style.fontSize = font + 'px'; element.setAttribute('aria-label', 'Страница');
      while (meter.firstChild) { element.appendChild(meter.firstChild); }
      result.push({ element: element, anchor: first }); first = null;
    }
    function fits(candidate) {
      meter.appendChild(candidate);
      var ok = meter.offsetHeight <= height - 2 && meter.scrollWidth <= width;
      meter.removeChild(candidate); return ok;
    }
    function add(candidate, bi, offset) {
      if (!first) { first = { block: blocks[bi].getAttribute('data-block'), offset: offset, index: bi }; }
      meter.appendChild(candidate);
    }
    for (var bi = 0; bi < blocks.length; bi += 1) {
      var block = blocks[bi], value = block.textContent, start = 0;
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
          add(whole, bi, start); start = value.length;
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
          add(slice(block, start, best), bi, start); start = best; finish();
        }
      }
    }
    finish(); return result;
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
    // One visible content replacement: move a ready page, with no layout measurements here.
    var nextPaper = pages[page].element;
    if (paper !== nextPaper) { viewport.replaceChild(nextPaper, paper); paper = nextPaper; }
    var first = page === 0 && (mode !== 'reader' || active === 0);
    var last = page === pages.length - 1 && (mode !== 'reader' || active === articles.length - 1);
    disable('prev', first); disable('edge-prev', first);
    disable('next', last); disable('edge-next', last);
    var title = mode === 'reader' ? (active + 1) + ' / ' + articles.length : mode === 'cover' ? 'Обложка' : mode === 'contents' ? 'Оглавление' : 'Архив';
    label('position', title + ' · Стр. ' + (page + 1) + ' из ' + pages.length);
    remember();
    label('reader-message', storageFailed ? 'Хранение недоступно: позиция только до закрытия страницы.' : mode === 'reader' && last ? 'E-Ink · Конец выпуска. До следующего утра.' : 'E-Ink · без прокрутки');
  }
  function show(nextMode, anchor, last) {
    if (mode !== nextMode) {
      remember(); mode = nextMode;
      edition.className = mode === 'reader' || mode === 'contents' ? 'reading' : 'browsing';
      edition.setAttribute('data-screen', mode);
      if (!archive) {
        document.querySelector('.type-controls').hidden = mode !== 'reader';
        document.getElementById('resume').hidden = mode === 'reader';
        disable('home', mode === 'cover'); disable('contents', mode === 'contents');
      }
    }
    var container = mode === 'reader' ? articles[active] : mode === 'contents' ? contents : cover;
    var blocks = units(container), font = mode === 'reader' ? sizes[size] : 21;
    var style = mode === 'reader' ? 'article-page' : mode + '-page';
    var width = viewport.clientWidth, height = viewport.clientHeight;
    var signature = mode + ':' + width + ':' + height + ':' + font;
    var cached = mode === 'reader' ? articleCache : cache[mode];
    if (!cached || cached.signature !== signature || (mode === 'reader' && cached.article !== active)) {
      cached = { signature: signature, article: active, pages: paginate(blocks, style, height, width, font) };
      if (mode === 'reader') { articleCache = cached; } else { cache[mode] = cached; }
    }
    pages = cached.pages; selectAnchor(anchor, blocks);
    if (last) { page = pages.length - 1; }
    if (!archive) { disable('smaller', size === 0); disable('larger', size === sizes.length - 1); }
    draw();
  }
  function openArticle(index, anchor, last) {
    if (index < 0 || index >= articles.length) { return; }
    remember(); active = index;
    // Prevent saving the old page with the newly selected article id.
    if (mode === 'reader') { mode = ''; }
    show('reader', anchor, last);
  }
  function move(direction) {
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
  viewport.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== viewport) {
      if (node.hasAttribute('data-article')) { event.preventDefault(); openArticle(Number(node.getAttribute('data-article'))); return; }
      if (node.getAttribute('data-action') === 'start') { event.preventDefault(); restore(); return; }
      if (node.getAttribute('data-action') === 'back') { event.preventDefault(); openArticle(active, readingAnchor); return; }
      node = node.parentNode;
    }
  });
  document.getElementById('prev').onclick = document.getElementById('edge-prev').onclick = function () { move(-1); };
  document.getElementById('next').onclick = document.getElementById('edge-next').onclick = function () { move(1); };
  if (!archive) {
    document.getElementById('contents').onclick = showContents;
    document.getElementById('home').onclick = function () { show('cover', uiAnchors.cover); };
    document.getElementById('resume').onclick = restore;
    var resizeFont = function (delta) {
      var anchor = anchorNow();
      size = Math.max(0, Math.min(sizes.length - 1, size + delta));
      writeStorage(fontKey, size); show('reader', anchor);
    };
    document.getElementById('smaller').onclick = function () { resizeFont(-1); };
    document.getElementById('larger').onclick = function () { resizeFont(1); };
  }
  document.addEventListener('keydown', function (event) {
    if (event.altKey || event.ctrlKey || event.metaKey) { return; }
    if (event.keyCode === 39 || event.keyCode === 34) { event.preventDefault(); move(1); }
    if (event.keyCode === 37 || event.keyCode === 33) { event.preventDefault(); move(-1); }
    if (!archive && event.keyCode === 27 && mode === 'reader') { event.preventDefault(); showContents(); }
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
      var anchor = anchorNow(); cache = {}; articleCache = null; show(mode, anchor);
    }, 100);
  }
  window.addEventListener('resize', resize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', function () { if (window.visualViewport.scale === 1) { resize(); } });
  }
  // Without JS, the ordinary source document and print/EPUB links remain available.
  cover.hidden = true; reader.hidden = false;
  document.documentElement.className = 'eink';
  document.documentElement.setAttribute('data-eink', 'true');
  lastHeight = heightNow(); lastWidth = edition.clientWidth; edition.style.height = lastHeight + 'px';
  if (archive) { show('archive'); }
  else {
    var hash = window.location.hash.replace('#read-', ''), found = false;
    for (var i = 0; hash && i < articles.length; i += 1) {
      if (articles[i].id === hash) { openArticle(i); found = true; break; }
    }
    if (!found) { if (readStorage(key)) { restore(); } else { show('cover'); } }
  }
}());
