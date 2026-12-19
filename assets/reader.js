/* ES5, no fetch, no frameworks, no background work. */
(function () {
  'use strict';
  var edition = document.getElementById('edition');
  if (!edition || !document.createRange) { return; }
  var cover = document.getElementById('cover');
  var reader = document.getElementById('reader');
  var panel = document.getElementById('contents-panel');
  var paper = document.getElementById('paper');
  var viewport = document.getElementById('viewport');
  var articles = document.getElementById('source-content').getElementsByTagName('article');
  var key = 'horizon:position:' + edition.getAttribute('data-issue');
  var fontKey = 'horizon:font';
  var sizes = [18, 21, 24, 27, 30];
  var size = 1, active = 0, page = 0, pages = [], mode = 'cover', timer;
  var meter = document.createElement('div');
  meter.id = 'meter';
  meter.setAttribute('aria-hidden', 'true');
  document.body.appendChild(meter);

  function readStorage(k) {
    try { return JSON.parse(window.localStorage.getItem(k)); } catch (e) { return null; }
  }
  function writeStorage(k, value) {
    try { window.localStorage.setItem(k, JSON.stringify(value)); }
    catch (e) { document.getElementById('reader-message').textContent = 'Хранение недоступно: позиция сохранится только до закрытия страницы.'; }
  }
  var storedSize = readStorage(fontKey);
  if (typeof storedSize === 'number' && storedSize >= 0 && storedSize < sizes.length && storedSize % 1 === 0) { size = storedSize; }

  // Clone a text interval while preserving links and semantic markup.
  function slice(block, start, end) {
    var clone = block.cloneNode(false);
    var walker = document.createTreeWalker(block, 4, null, false);
    var node, count = 0, first = null, last = null, firstOffset = 0, lastOffset = 0;
    while ((node = walker.nextNode())) {
      var length = node.nodeValue.length;
      if (first === null && start < count + length) { first = node; firstOffset = start - count; }
      if (end <= count + length) { last = node; lastOffset = end - count; break; }
      count += length;
    }
    if (first && last) {
      var range = document.createRange();
      range.setStart(first, firstOffset);
      range.setEnd(last, lastOffset);
      clone.appendChild(range.cloneContents());
    }
    if (start > 0) { clone.className += ' continuation'; }
    return clone;
  }

  function currentAnchor() {
    return pages[page] ? pages[page].anchor : { block: 'section', offset: 0 };
  }
  function save() {
    var anchor = currentAnchor();
    writeStorage(key, { article: articles[active].id, block: anchor.block, offset: anchor.offset });
  }

  function paginate(anchor) {
    paper.style.fontSize = sizes[size] + 'px';
    meter.style.fontSize = sizes[size] + 'px';
    // Leave room for the visible navigation, browser chrome and a little bottom breathing space.
    var top = viewport.getBoundingClientRect().top;
    var height = Math.max(65, Math.floor(window.innerHeight - top - 91));
    viewport.style.height = height + 'px';
    meter.style.width = paper.clientWidth + 'px';
    meter.innerHTML = '';
    var blocks = articles[active].children;
    var nodes = [], first = null;
    pages = [];
    function finish() {
      if (!nodes.length) { return; }
      pages.push({ nodes: nodes, anchor: first });
      nodes = []; first = null; meter.innerHTML = '';
    }
    function fits(candidate) {
      meter.appendChild(candidate);
      var ok = meter.offsetHeight <= height - 2;
      meter.removeChild(candidate);
      return ok;
    }
    function add(candidate, bi, offset) {
      if (first === null) { first = { block: blocks[bi].getAttribute('data-block'), offset: offset, index: bi }; }
      nodes.push(candidate);
      meter.appendChild(candidate.cloneNode(true));
    }
    for (var bi = 0; bi < blocks.length; bi += 1) {
      var block = blocks[bi], value = block.textContent, start = 0;
      var cuts = [], match, regex = /\S+\s*/g;
      while ((match = regex.exec(value))) { cuts.push(match.index + match[0].length); }
      if (!cuts.length) { continue; }
      while (start < value.length) {
        var whole = slice(block, start, value.length);
        if (fits(whole)) {
          // Avoid leaving a heading alone at the bottom of a page.
          if ((block.tagName === 'H2' || block.getAttribute('data-block') === 'section') && nodes.length && bi + 1 < blocks.length) {
            meter.appendChild(whole);
            var nextProbe = slice(blocks[bi + 1], 0, Math.min(60, blocks[bi + 1].textContent.length));
            var together = fits(nextProbe);
            meter.removeChild(whole);
            if (!together) { finish(); continue; }
          }
          add(whole, bi, start); start = value.length;
        } else {
          var lo = 0, hi = cuts.length - 1, best = start;
          while (lo <= hi) {
            var mid = Math.floor((lo + hi) / 2), end = cuts[mid];
            if (end <= start) { lo = mid + 1; continue; }
            if (fits(slice(block, start, end))) { best = end; lo = mid + 1; }
            else { hi = mid - 1; }
          }
          if (best === start && nodes.length) { finish(); continue; }
          // An exceptionally long word still has to make forward progress.
          if (best === start) {
            lo = start + 1; hi = value.length;
            while (lo <= hi) {
              var character = Math.floor((lo + hi) / 2);
              if (fits(slice(block, start, character))) { best = character; lo = character + 1; }
              else { hi = character - 1; }
            }
            if (best === start) { best = start + 1; }
          }
          add(slice(block, start, best), bi, start);
          start = best; finish();
        }
      }
    }
    finish();
    meter.innerHTML = '';
    page = 0;
    if (anchor) {
      var targetIndex = -1;
      for (bi = 0; bi < blocks.length; bi += 1) {
        if (blocks[bi].getAttribute('data-block') === anchor.block) { targetIndex = bi; break; }
      }
      for (var pi = 0; pi < pages.length; pi += 1) {
        var p = pages[pi].anchor;
        if (p.index < targetIndex || (p.index === targetIndex && p.offset <= anchor.offset)) { page = pi; }
      }
    }
  }

  function draw() {
    paper.innerHTML = '';
    for (var i = 0; i < pages[page].nodes.length; i += 1) { paper.appendChild(pages[page].nodes[i].cloneNode(true)); }
    document.getElementById('position').textContent = (active + 1) + ' / ' + articles.length + ' · Стр. ' + (page + 1) + ' из ' + pages.length;
    document.getElementById('prev').disabled = active === 0 && page === 0;
    document.getElementById('edge-prev').disabled = active === 0 && page === 0;
    document.getElementById('next').disabled = active === articles.length - 1 && page === pages.length - 1;
    document.getElementById('edge-next').disabled = active === articles.length - 1 && page === pages.length - 1;
    document.getElementById('smaller').disabled = size === 0;
    document.getElementById('larger').disabled = size === sizes.length - 1;
    document.getElementById('reader-message').textContent = active === articles.length - 1 && page === pages.length - 1 ? 'Конец выпуска. До следующего утра.' : '';
    save();
  }
  function openArticle(index, anchor, last) {
    if (index < 0 || index >= articles.length) { return; }
    active = index; mode = 'reader';
    cover.hidden = true; panel.hidden = true; reader.hidden = false;
    edition.className = 'reading';
    window.scrollTo(0, 0);
    paginate(anchor);
    if (last) { page = pages.length - 1; }
    draw();
  }
  function move(direction) {
    if (mode !== 'reader') { return; }
    if (page + direction >= 0 && page + direction < pages.length) { page += direction; draw(); }
    else if (active + direction >= 0 && active + direction < articles.length) { openArticle(active + direction, null, direction < 0); }
  }
  function showContents() {
    mode = 'contents'; reader.hidden = true; panel.hidden = false;
    window.scrollTo(0, 0);
    document.getElementById('back').focus();
  }
  function restore() {
    var saved = readStorage(key);
    if (saved && typeof saved.offset === 'number' && isFinite(saved.offset) && saved.offset >= 0) {
      for (var i = 0; i < articles.length; i += 1) {
        if (articles[i].id === saved.article) { openArticle(i, saved); return; }
      }
    }
    openArticle(0);
  }
  document.getElementById('start').onclick = function (event) { event.preventDefault(); restore(); };
  if (readStorage(key)) { document.getElementById('start').firstChild.nodeValue = 'Продолжить чтение '; }
  var links = document.querySelectorAll('[data-article]');
  for (var i = 0; i < links.length; i += 1) {
    links[i].onclick = function (event) {
      event.preventDefault(); openArticle(Number(this.getAttribute('data-article')));
    };
  }
  document.getElementById('contents').onclick = showContents;
  document.getElementById('back').onclick = function () { openArticle(active, currentAnchor()); };
  document.getElementById('home').onclick = function () {
    mode = 'cover'; panel.hidden = true; reader.hidden = true; cover.hidden = false; edition.className = '';
    document.getElementById('start').firstChild.nodeValue = 'Продолжить чтение ';
    window.scrollTo(0, 0);
  };
  document.getElementById('prev').onclick = document.getElementById('edge-prev').onclick = function () { move(-1); };
  document.getElementById('next').onclick = document.getElementById('edge-next').onclick = function () { move(1); };
  function resizeFont(delta) {
    var anchor = currentAnchor();
    size = Math.max(0, Math.min(sizes.length - 1, size + delta));
    writeStorage(fontKey, size); paginate(anchor); draw();
  }
  document.getElementById('smaller').onclick = function () { resizeFont(-1); };
  document.getElementById('larger').onclick = function () { resizeFont(1); };
  document.onkeydown = function (event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.tagName === 'BUTTON' || event.target.tagName === 'A') { return; }
    if (mode === 'reader' && (event.keyCode === 39 || event.keyCode === 34)) { event.preventDefault(); move(1); }
    if (mode === 'reader' && (event.keyCode === 37 || event.keyCode === 33)) { event.preventDefault(); move(-1); }
    if (mode === 'reader' && event.keyCode === 27) { showContents(); }
  };
  window.addEventListener('resize', function () {
    window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      if (mode === 'reader') { var anchor = currentAnchor(); paginate(anchor); draw(); }
    }, 180);
  });
  // A normal visit resumes the current issue; an explicit article fragment takes priority.
  var hash = window.location.hash.replace('#read-', '');
  if (hash) {
    for (i = 0; i < articles.length; i += 1) { if (articles[i].id === hash) { openArticle(i); break; } }
  } else if (readStorage(key)) { restore(); }
}());
