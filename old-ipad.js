/* 舊 iPad（iPadOS 14）補丁：index.html 發現瀏覽器太舊才會載入，新手機完全不受影響。
   舊 Safari 沒有 flex 的 gap 和 :has()，這裡用 margin 和 class 補上；其他寫法在 old-ipad.css。
   HAS 由 tools/make-old-ipad.js 自動填，不要手改。 */
(function () {
  'use strict';
  var HAS = /*HAS*/[["#hand",".tile.selected"],["#game","#voice-bar-game:not(:empty)"],["#own-bar",".tenpai-hint"],["#topbar","#kick-spectator-bar.has-kick"],["#game","#voice-bar-game .voice-mute"],["#game","#voice-bar-game .voice-ptt"],["#game","#voice-bar-game .voice-unblock"],["#game","#voice-bar-game.voice-collapsed"],["#game","#voice-bar-game.voice-expanded"],["#own-bar","#own-melds[data-meld-groups=\"5\"]"],["#own-bar","#own-melds[data-meld-groups=\"5\"]:not([data-flowers=\"0\"])"],["#own-bar","#own-melds[data-meld-groups=\"4\"]"],[".hall-lobby-chat-row","#btn-hall-code"],["#game","#voice-bar-game.voice-has-ptt"],[".rm-n16 .rm-tile",".rm-lab-full"],[".rm-n24 .rm-tile",".rm-lab-full"],[".rm-n32 .rm-tile",".rm-lab-full"]]/*END*/;
  var root = document.documentElement, gcs = window.getComputedStyle.bind(window);
  var pending = [], busy = false, noGap = null, wraps = new WeakSet(), outs = new WeakSet();
  var SIDE = { l: 'margin-left', r: 'margin-right', t: 'margin-top', b: 'margin-bottom' };
  var PROP = { l: 'marginLeft', r: 'marginRight', t: 'marginTop', b: 'marginBottom' };

  function flexGapMissing() { // 14.1 之後的版本其實有 gap，量一次才知道
    var d = document.createElement('div');
    d.style.cssText = 'display:flex;flex-direction:column;gap:9px;position:absolute;visibility:hidden';
    d.innerHTML = '<i></i><i></i>'; document.body.appendChild(d);
    var miss = d.scrollHeight < 9; document.body.removeChild(d); return miss;
  }
  function setVh() { root.style.setProperty('--dvh', window.innerHeight / 100 + 'px'); }
  setVh();

  function clear(el) { if (el.oldGap) { for (var k in el.oldGap) el.style.removeProperty(SIDE[k]); el.oldGap = null; } }
  function put(it, side, add) {
    var el = it.el, st = it.cs;
    if (it.base[side] == null) { if (st.getPropertyValue('--m' + side).trim() === '1') return false; it.base[side] = parseFloat(st[PROP[side]]) || 0; }
    it.want[side] = it.base[side] + add; return true;
  }
  function write(items) {
    items.forEach(function (it) { for (var k in it.want) { it.el.style.setProperty(SIDE[k], it.want[k] + 'px', 'important'); (it.el.oldGap = it.el.oldGap || {})[k] = 1; } it.want = {}; });
  }
  function collect(el, boxes) {
    var cs = gcs(el); if (cs.display === 'none') return;
    if (/flex/.test(cs.display)) {
      var cg = parseFloat(cs.columnGap) || 0, rg = parseFloat(cs.rowGap) || 0;
      if (cg || rg) boxes.push({ el: el, col: /column/.test(cs.flexDirection), rev: /reverse/.test(cs.flexDirection), wrap: cs.flexWrap !== 'nowrap', wrev: cs.flexWrap === 'wrap-reverse', cg: cg, rg: rg });
    }
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') return;
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) collect(c, boxes);
  }
  /* ::before／::after 畫的小圓點也算一個元件，間距加在它自己身上 */
  // 舊 Safari 沒有 ::before 時 content 回空字串，不是 none；真的有畫圓點才會有寬度
  function pseudo(box) {
    var g = box.col ? box.rg : box.cg, many = box.items.length || box.lead;
    [['::before', 'old-pb'], ['::after', 'old-pa']].forEach(function (p) {
      var cs = g && many ? gcs(box.el, p[0]) : null, on = !!cs && cs.content !== 'none' && cs.content !== 'normal' && (cs.content !== '' || parseFloat(cs.width) > 0) && cs.display !== 'none' && !/absolute|fixed/.test(cs.position);
      [p[1], p[1] + 'c'].forEach(function (c, i) { var want = on && i === +box.col; if (want !== box.el.classList.contains(c)) box.el.classList.toggle(c, want); });
      if (on) box.el.style.setProperty('--oldg', g + 'px');
    });
  }
  function itemsOf(box) {
    var out = [], text = false;
    (function each(parent) { for (var n = parent.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { if (n.data.trim()) { if (out.length) out[out.length - 1].text = true; else text = true; } continue; }
      if (n.nodeType !== 1) continue;
      var cs = gcs(n); var out0 = /absolute|fixed/.test(cs.position); if (out0) outs.add(n); else outs.delete(n);
      if (cs.display === 'none' || out0) continue;
      if (cs.display === 'contents') { each(n); continue; }
      out.push({ el: n, cs: cs, order: +cs.order || 0, i: out.length, base: {}, want: {} });
    } })(box.el);
    box.lead = text; // 最前面是文字（例如「圖示文字＋按鈕」）
    return out.sort(function (a, b) { return a.order - b.order || a.i - b.i; });
  }
  function fixGaps(roots) {
    roots.forEach(function (r) { [].forEach.call(r.getElementsByTagName('*'), clear); });
    var boxes = [], all = []; roots.forEach(function (r) { collect(r, boxes); });
    boxes.forEach(function (b) {
      b.items = itemsOf(b);
      b.main = b.col ? (b.rev ? 'b' : 't') : (b.rev ? 'r' : 'l'); b.end = { t: 'b', b: 't', l: 'r', r: 'l' }[b.main];
      b.cross = b.col ? (b.wrev ? 'r' : 'l') : (b.wrev ? 'b' : 't');
      b.g = b.col ? b.rg : b.cg; b.x = b.col ? b.cg : b.rg;
      b.items.forEach(function (it, i) {
        if (b.g && (i || b.lead) && !put(it, b.main, b.g) && i) put(b.items[i - 1], b.end, b.g); // 自己是 auto 就放在前一個的後面
        if (b.g && it.text && !b.wrap) put(it, b.end, b.g);
      });
      all = all.concat(b.items);
      if (b.wrap) wraps.add(b.el);
    });
    boxes.forEach(pseudo);
    write(all);
    /* 會換行的：每一行第一個不要左邊距，第二行起加上邊距 */
    var live = boxes.filter(function (b) { return b.wrap && b.items.length > 1; });
    for (var round = 0; round < 6 && live.length; round++) {
      live.forEach(function (b) {
        var line = 0, prev = null; b.dirty = false;
        b.items.forEach(function (it, i) {
          var e = it.el, at = b.col ? e.offsetTop : e.offsetLeft, start = !i;
          if (at == null) return;
          var own = i && !it.start && !it.pin ? b.g : 0; if (b.rev) at += own; else at -= own; // 扣掉自己補的邊距
          if (i && (b.rev ? at + e.offsetWidth * !b.col + e.offsetHeight * b.col <= prev ? false : true : at < prev)) { start = true; line++; }
          prev = b.rev ? at : at + (b.col ? e.offsetHeight : e.offsetWidth) - 1;
          if (i && start !== !!it.start && !it.pin) {
            if (it.start && !start) { it.pin = true; put(b.items[i - 1], b.end, b.g); } // 沒邊距就擠得上去：把邊距放在前一個的後面
            else { it.start = start; put(it, b.main, start ? 0 : b.g); }
            b.dirty = true;
          }
          if (b.x && (it.line || 0) !== line && (line || it.line)) { put(it, b.cross, line ? b.x : 0); if (!!it.line !== !!line) b.dirty = true; it.line = line; }
        });
      });
      live = live.filter(function (b) { return b.dirty; });
      live.forEach(function (b) { write(b.items); });
    }
  }
  /* 改了又改回一樣的不用算（量位置時常常先清掉再放回去） */
  function real(recs) {
    var seenAt = new Map();
    return recs.filter(function (m) {
      if (m.type !== 'attributes') return true;
      var k = seenAt.get(m.target); if (!k) seenAt.set(m.target, k = {});
      if (k[m.attributeName]) return false; // 同一個屬性只看第一筆的舊值
      k[m.attributeName] = 1;
      return m.oldValue !== m.target.getAttribute(m.attributeName);
    });
  }
  /* 浮在上面的（選單、左右家）不影響旁邊的人，只算它自己 */
  function rootOf(m) {
    var t = m.target; if (m.type !== 'attributes') return t;
    return outs.has(t) && /absolute|fixed/.test(gcs(t).position) ? t : t.parentElement || t;
  }
  function flush(more) {
    if (busy || !document.body) return;
    var recs = seen.takeRecords(); if (more && more.length) recs = more.concat(recs);
    if (recs.length) recs = real(recs);
    if (!recs.length && !pending.length) return;
    busy = true;
    try {
      if (noGap == null) noGap = flexGapMissing();
      var roots = pending; pending = [];
      recs.forEach(function (m) { var t = rootOf(m); if (roots.indexOf(t) < 0) roots.push(t); });
      HAS.forEach(function (h, n) {
        [].forEach.call(document.querySelectorAll(h[0]), function (e) {
          var on = !!e.querySelector(h[1]); if (on !== e.classList.contains('old-has' + n)) { e.classList.toggle('old-has' + n, on); roots.push(e); }
        });
      });
      if (noGap) {
        roots = roots.map(function (r) { if (!r.getElementsByTagName) return document.body; var top = r; for (var p = r; p; p = p.parentElement) if (wraps.has(p) || (p === top && p.parentElement && gcs(p).display === 'contents')) top = wraps.has(p) ? p : p.parentElement; return root.contains(top) ? top : null; }).filter(Boolean);
        roots = roots.filter(function (r, i) { return roots.indexOf(r) === i && !roots.some(function (o) { return o !== r && o.contains(r); }); });
        if (roots.length) fixGaps(roots);
      }
    } finally { seen.takeRecords(); busy = false; }
  }
  /* 點牌專用：只改幾個元件，不要整桌重算。fn 改完後只補 el 這一塊的間距 */
  window.__oldIpad = { quick: function (fn, el) {
    flush(); busy = true;
    try {
      fn();
      HAS.forEach(function (h, n) { if (h[0] === '#hand') { var e = document.querySelector(h[0]); e.classList.toggle('old-has' + n, !!e.querySelector(h[1])); } });
      if (noGap && el) fixGaps([el]);
    } finally { seen.takeRecords(); busy = false; }
  } };
  var seen = new MutationObserver(function (m) { flush(m); });
  seen.observe(document, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'data-view', 'data-tight', 'data-meld-groups', 'data-meld-tiles', 'data-action-placement', 'data-hand-count', 'data-flowers'] });
  function everything() { if (document.body) { pending = [document.body]; flush(); } }
  window.addEventListener('resize', function () { setVh(); everything(); }, true);
  window.addEventListener('load', everything);
  /* 遊戲自己會量位置再擺東西：量之前先把間距補好 */
  [[HTMLElement, ['offsetWidth', 'offsetHeight', 'offsetLeft', 'offsetTop']], [Element, ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight']]].forEach(function (p) {
    p[1].forEach(function (k) {
      var d = Object.getOwnPropertyDescriptor(p[0].prototype, k); if (!d || !d.get) return;
      Object.defineProperty(p[0].prototype, k, { configurable: true, enumerable: d.enumerable, set: d.set, get: function () { flush(); return d.get.call(this); } });
    });
  });
  var rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { flush(); return rect.call(this); };
})();
