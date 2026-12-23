/* 家人遊戲大廳 photos.js — 用自己的照片當頭像
   - 照片裁成 160×160，只存在手機裡；網站、GitHub、雲端排行榜都沒有照片，只有代號 ph-xxxx。
   - 代號是照片內容算出來的，所以換照片代號就跟著換，也能檢查收到的圖對不對。
   - 看到沒有圖的代號會問一聲，在線上、手機裡有這張圖的人就傳過來，之後存在自己手機。
   - 自己選過的照片都留在 catmj-my-photos（新的在前，最多 30 張），可以點回來用，也可以刪除。
   - 圖放進頁面的 <defs>，頭像用 <use> 引用；圖晚一點到，畫面上的頭像會自己出現。 */
(function (root) {
  'use strict';
  var ID = /^ph-[0-9a-z]{6,14}$/, IMG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
  var MAX_LEN = 40000, KEEP = 24, SIZE = 160;
  var CACHE_KEY = 'catmj-photos', MINE_KEY = 'catmj-my-photo', LIST_KEY = 'catmj-my-photos', MAX_MINE = 30;
  var h = null, photos = {}, mine = '', own = [], asks = {}, queue = [], queueT = 0, pending = {}, sentAt = {};

  function hash(s) { // cyrb53：只用來認圖，不是加密
    var a = 0xdeadbeef, b = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  function idOf(img) { return 'ph-' + ('000000' + hash(img)).slice(-11); }
  function valid(id) { return typeof id === 'string' && ID.test(id); }
  function okImage(img) { return typeof img === 'string' && img.length <= MAX_LEN && IMG.test(img); }
  if (typeof module === 'object' && module.exports) {
    module.exports = { idOf: idOf, valid: valid, okImage: okImage };
    return;
  }
  function read(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; } }
  function save() {
    var ids = Object.keys(photos).filter(function (id) { return id !== mine && own.indexOf(id) < 0; })
      .sort(function (a, b) { return photos[b].ts - photos[a].ts; }).slice(0, KEEP), out = {};
    ids.forEach(function (id) { out[id] = photos[id]; });
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(out)); } catch (e) {} // 手機空間滿了：這次先用，不存
  }
  function defs() {
    var el = document.getElementById('photo-defs');
    if (el) return el;
    var box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    box.innerHTML = '<svg width="0" height="0"><defs id="photo-defs"><clipPath id="photo-clip"><circle cx="50" cy="50" r="46.5"/></clipPath></defs></svg>';
    document.body.appendChild(box);
    return document.getElementById('photo-defs');
  }
  function add(id, img, ts) { // id、img 都檢查過才會進來
    if (photos[id]) return;
    photos[id] = { img: img, ts: ts || Date.now() };
    var im = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    im.setAttribute('id', 'img-' + id); im.setAttribute('width', 100); im.setAttribute('height', 100);
    im.setAttribute('href', img);
    defs().appendChild(im);
    delete asks[id];
  }
  function init(hooks) {
    h = hooks;
    var my = null; try { my = localStorage.getItem(MINE_KEY); } catch (e) {}
    if (okImage(my)) { mine = idOf(my); add(mine, my); }
    readOwn();
    if (mine && own.indexOf(mine) < 0) { own.unshift(mine); saveOwn(); } // 這功能之前就選好的照片
    var old = read(CACHE_KEY, {});
    Object.keys(old).forEach(function (id) {
      if (valid(id) && old[id] && okImage(old[id].img) && idOf(old[id].img) === id) add(id, old[id].img, Number(old[id].ts) || 1);
    });
  }
  function readOwn() { // 每次改之前重讀，開兩個分頁也不會互相蓋掉
    var list = read(LIST_KEY, []);
    if (!Array.isArray(list)) list = [];
    own = list.filter(okImage).slice(0, MAX_MINE).map(function (img) { var id = idOf(img); add(id, img); return id; });
  }
  function saveOwn() {
    try { localStorage.setItem(LIST_KEY, JSON.stringify(own.map(function (id) { return photos[id].img; }))); return true; }
    catch (e) { return false; }
  }
  function useOwn(id) { // 點回以前用過的照片
    if (own.indexOf(id) < 0 || id === mine) return;
    try { localStorage.setItem(MINE_KEY, photos[id].img); } catch (e) {}
    mine = id;
  }
  function remove(id) { // 從這支手機整張刪掉
    readOwn();
    own = own.filter(function (x) { return x !== id; });
    saveOwn();
    if (mine === id) { mine = ''; try { localStorage.removeItem(MINE_KEY); } catch (e) {} }
    delete photos[id];
    var im = document.getElementById('img-' + id);
    if (im) im.parentNode.removeChild(im);
    save();
  }
  /* 沒有這張圖：問大家。集中一起問，問不到就慢慢拉長間隔，最多問 6 次 */
  function want(id) {
    if (!h || photos[id] || asks[id]) return;
    asks[id] = { n: 0 }; ask(id);
  }
  function ask(id) {
    var a = asks[id];
    if (!a || photos[id]) return;
    if (a.n >= 6) { setTimeout(function () { if (asks[id] === a) delete asks[id]; }, 120000); return; }
    if (h.connected()) {
      a.n++; queue.push(id);
      if (!queueT) queueT = setTimeout(function () {
        var ids = queue.splice(0, 12); queue = []; queueT = 0;
        h.publish({ type: 'photo-ask', ids: ids });
      }, 300);
    }
    setTimeout(function () { ask(id); }, 4000 * Math.pow(1.6, a.n));
  }
  function send(id) {
    if (!photos[id] || Date.now() - (sentAt[id] || 0) < 2000) return;
    sentAt[id] = Date.now();
    h.publish({ type: 'photo', id: id, img: photos[id].img });
  }
  function onMessage(m) {
    if (!m || !h) return;
    if (m.type === 'photo-ask' && Array.isArray(m.ids)) {
      m.ids.slice(0, 12).forEach(function (id) {
        if (!valid(id) || !photos[id] || pending[id]) return;
        // 本人馬上回；別人等一下，有人回了就不用再傳
        pending[id] = setTimeout(function () { delete pending[id]; send(id); }, own.indexOf(id) >= 0 ? 50 : 1500 + Math.random() * 2500);
      });
    } else if (m.type === 'photo' && valid(m.id)) {
      if (pending[m.id]) { clearTimeout(pending[m.id]); delete pending[m.id]; }
      if (photos[m.id] || !asks[m.id] || !okImage(m.img) || idOf(m.img) !== m.id) return; // 只收我問過、內容也對的
      add(m.id, m.img); save(); h.arrived(m.id);
    }
  }
  function setMine(img) {
    if (!okImage(img)) return '';
    var id = idOf(img);
    try { localStorage.setItem(MINE_KEY, img); } catch (e) { return ''; }
    mine = id; add(id, img); readOwn();
    if (own.indexOf(id) < 0) {
      own.unshift(id);
      var extra = own.slice(MAX_MINE); own = own.slice(0, MAX_MINE);
      if (!saveOwn()) setTimeout(function () { h.toast('手機空間滿了，這張下次可能要重選'); }, 2500);
      else if (extra.length) { extra.forEach(remove); setTimeout(function () { h.toast('照片最多存 30 張，最舊的那張刪掉了'); }, 2500); }
    }
    save();
    return id;
  }

  /* ---------- 選照片、拖曳縮放、裁成圓形 ---------- */
  var ed = null;
  function $(id) { return document.getElementById(id); }
  function pick() { var f = $('photo-file'); f.value = ''; f.click(); }
  function load(file) {
    if (!file) return;
    var url = URL.createObjectURL(file), im = new Image();
    im.onload = function () {
      URL.revokeObjectURL(url);
      if (!im.naturalWidth || !im.naturalHeight) { h.toast('這張照片打不開，換一張試試'); return; }
      // 先縮小，手機拖曳才順
      var k = Math.min(1, 1200 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      ed = { src: c, zoom: 1, x: c.width / 2, y: c.height / 2, pts: {} };
      $('photo-zoom').value = 1; $('photo-overlay').classList.remove('hidden'); paint();
    };
    im.onerror = function () { URL.revokeObjectURL(url); h.toast('這張照片打不開，換一張試試'); };
    im.src = url;
  }
  function side() { return Math.min(ed.src.width, ed.src.height) / ed.zoom; } // 圓圈裡看到原圖多寬
  function drawTo(c, size) {
    var s = side(), g = c.getContext('2d');
    ed.x = Math.max(s / 2, Math.min(ed.src.width - s / 2, ed.x));
    ed.y = Math.max(s / 2, Math.min(ed.src.height - s / 2, ed.y));
    g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
    g.imageSmoothingQuality = 'high';
    g.drawImage(ed.src, ed.x - s / 2, ed.y - s / 2, s, s, 0, 0, size, size);
  }
  function paint() { if (ed) drawTo($('photo-canvas'), $('photo-canvas').width); }
  function setZoom(z) { ed.zoom = Math.max(1, Math.min(5, z)); $('photo-zoom').value = ed.zoom; paint(); }
  function close() { ed = null; $('photo-overlay').classList.add('hidden'); }
  function use() {
    if (!ed) return;
    var c = document.createElement('canvas'), img = '';
    c.width = c.height = SIZE; drawTo(c, SIZE);
    [0.82, 0.7, 0.55, 0.4].some(function (q) { img = c.toDataURL('image/jpeg', q); return img.length <= MAX_LEN; });
    var id = setMine(img);
    if (!id) { h.toast('照片存不進手機，可能空間滿了'); return; }
    close(); h.chosen(id);
  }
  function gap(p) { var k = Object.keys(p); return Math.hypot(p[k[0]].x - p[k[1]].x, p[k[0]].y - p[k[1]].y); }
  function bind() {
    var cv = $('photo-canvas');
    $('photo-file').addEventListener('change', function (e) { load(e.target.files && e.target.files[0]); });
    $('photo-zoom').addEventListener('input', function (e) { if (ed) setZoom(Number(e.target.value)); });
    $('btn-photo-use').addEventListener('click', use);
    $('btn-photo-again').addEventListener('click', pick);
    $('btn-photo-cancel').addEventListener('click', close);
    cv.addEventListener('pointerdown', function (e) {
      if (!ed) return; e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      ed.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    });
    cv.addEventListener('pointermove', function (e) {
      var p = ed && ed.pts[e.pointerId]; if (!p) return;
      var two = Object.keys(ed.pts).length === 2, before = two ? gap(ed.pts) : 0;
      var k = side() / cv.getBoundingClientRect().width / (two ? 2 : 1);
      ed.x -= (e.clientX - p.x) * k; ed.y -= (e.clientY - p.y) * k;
      p.x = e.clientX; p.y = e.clientY;
      if (two && before) setZoom(ed.zoom * gap(ed.pts) / before); else paint();
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (t) {
      cv.addEventListener(t, function (e) { if (ed) delete ed.pts[e.pointerId]; });
    });
  }
  root.MJPhotos = { init: init, bind: bind, valid: valid, want: want, onMessage: onMessage, pick: pick, load: load,
    get: function (id) { return photos[id] ? photos[id].img : ''; }, own: function () { return own.slice(); }, useOwn: useOwn, remove: remove };
})(typeof self !== 'undefined' ? self : this);
