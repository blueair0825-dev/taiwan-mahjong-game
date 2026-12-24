/* 小朋友下樓梯 stairs-board.js — 排行榜（最高層數）、最後畫面、後台設定
   資料放在 leaderboard.js 用的同一個雲端；檢查與排名規則在 stairs-engine.js。 */
(function () {
  'use strict';
  var E = window.StairsEngine, V = window.StairsVoice, BR = window.__stairsBridge, LB = window.MJLeaderboard;
  if (!E || !V || !BR || !LB) return;
  function $(id) { return document.getElementById(id); }
  var esc = BR.esc, AVATARS = window.MJ.AVATARS;
  var VERSION = ((document.currentScript && document.currentScript.src) || '').split('?v=')[1] || '';

  /* ---------- 後台設定（全家共用一份） ---------- */
  var CONFIG_ID = 'stairs-config';
  /* cry：每個人物用哪一種，例如 { cat: '21' } ＝ 阿～第 2 種、阿阿～～第 1 種；沒設過都是第 1 種 */
  /* 小鳥沒有自己的叫聲，借用 engine.js 裡 voice 指定的人物，後台也跟著那個人物 */
  function voiceOf(id) {
    var a = AVATARS.filter(function (x) { return x.id === id; })[0];
    return (a && a.voice) || (a ? id : 'handsome'); // 自己的照片沒有叫聲，借帥哥的
  }
  function config() {
    var c = LB.lbRaw()[CONFIG_ID] || {}, cry = {};
    AVATARS.forEach(function (a) {
      var v = c.cry && c.cry[a.id];
      cry[a.id] = typeof v === 'string' && /^[1-3][1-3]$/.test(v) ? v : '11';
    });
    return { game: 'stairs-config', cry: cry, hearts: E.normHearts(c.hearts), heal: E.normHeal(c.heal), pin: typeof c.pin === 'string' ? c.pin : '' };
  }
  /* 速度：玩之前自己選，記在自己的手機；沒選過是「快」。跟家人玩時用房主選的 */
  var SPEED_KEY = 'catmj-stairs-speed';
  function mySpeed() {
    var s = null; try { s = localStorage.getItem(SPEED_KEY); } catch (e) {}
    return E.SPEEDS.hasOwnProperty(s) ? s : 'fast';
  }
  function setSpeed(s) { try { localStorage.setItem(SPEED_KEY, E.normSpeed(s)); } catch (e) {} }
  function loadCries() { return V.load('stairs-cries.js?v=' + VERSION); }
  /* 重新拿一次雲端資料；剛好有別的更新在跑就等一下再試 */
  function refresh() {
    return LB.lbFetch(true).then(function (ok) {
      if (ok) return true;
      return new Promise(function (res) { setTimeout(res, 1500); }).then(function () { return LB.lbFetch(true); });
    });
  }

  /* ---------- 成績 ---------- */
  function rows(type, speed) { return E.standings(LB.lbRaw(), type, speed); }
  function rankOf(type, speed, name) {
    return rows(type, speed).map(function (r) { return r.name; }).indexOf(name) + 1;
  }
  /* 比自己榜上的紀錄高才送出 */
  function submit(rec) {
    var r = E.normRecord(rec);
    if (!r) return false;
    var mine = rows(r.type, r.speed).filter(function (x) { return x.name === r.name; })[0];
    if (mine && mine.floor >= r.floor) return false;
    LB.lbPut(E.recordId(r.type, r.speed, r.name), r);
    return true;
  }
  function matesText(r) {
    return r.mates.length ? '跟 ' + r.mates.map(function (m) { return esc(m.name); }).join('、') + ' 一起玩' : '';
  }
  function listHTML(type, speed, myName) {
    var list = rows(type, speed);
    if (type === 'human' && !list.length) return '<div class="lb-empty">還沒有人一起玩過<br>跟家人玩完一局就會記在這裡</div>';
    if (!list.length) return '<div class="lb-empty">這個榜還沒有紀錄<br>玩完一局就會記在這裡</div>';
    return list.map(function (r, i) {
      return '<button class="lb-row' + (r.name === myName ? ' me' : '') + '" data-lb-stairs="' + i + '">' +
        '<span class="lb-rank">' + (i + 1) + '</span><span class="lb-avatar">' + BR.avatarSVG(r.avatar, 52, r.name) + '</span>' +
        '<span class="lb-mid"><span class="lb-nameline"><span class="lb-name">' + esc(r.name) + '</span>' +
        (r.name === myName ? '<span class="lb-you">你</span>' : '') + '</span>' +
        '<span class="lb-wl">' + (matesText(r) || dateText(r.ts)) + '</span></span>' +
        '<span class="lb-pts"><b>' + r.floor + '</b><span>層</span></span></button>';
    }).join('');
  }
  function dateText(ts) {
    var d = new Date(ts); if (!ts || isNaN(d.getTime())) return '';
    var h = d.getHours(), part = h < 6 ? '凌晨' : h < 12 ? '上午' : h < 18 ? '下午' : '晚上';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + part + ' ' + (h % 12 || 12) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  var WHY = { top: '被頂端的尖刺刺到了', spike: '踩到尖刺平台了', fall: '掉下去了', left: '斷線了' };

  /* ---------- 最後畫面 ---------- */
  function openLast(type, speed, idx) {
    var r = rows(type, speed)[idx]; if (!r) return;
    var n = r.mates.length + 1, s = r.snap, html = '<div class="st-last-who">' + BR.avatarSVG(r.avatar, 48, r.name) +
      '<div><b>' + esc(r.name) + '</b><span>地下 ' + r.floor + ' 層</span></div></div>' +
      '<p>' + dateText(r.ts) + '・' + E.SPEED_LABELS[r.speed] + (n > 1 ? '・' + ['', '', '雙人', '三人', '四人'][n] : '') + '</p>';
    if (s) html += '<canvas id="st-last-canvas"></canvas><p><b>' + (n > 1 && s.name ? '最後剩下 ' + esc(s.name) + '，' : '') + WHY[s.why] + '</b></p>';
    else html += '<p>這一局沒有留下畫面</p>';
    if (n > 1) html += '<div class="st-last-mates"><b>當時一起玩的人</b>' +
      [{ name: r.name, avatar: r.avatar, floor: r.floor }].concat(r.mates).sort(function (a, b) { return b.floor - a.floor; })
        .map(function (m, i) {
          return '<div><i>' + (i + 1) + '</i>' + BR.avatarSVG(m.avatar, 30, m.name) + '<span>' + esc(m.name) + '</span><b>' + m.floor + ' 層</b></div>';
        }).join('') + '</div>';
    show(html + '<button class="btn btn-pink" data-sb="close">關閉</button>');
    if (s) window.Stairs.paintSnap($('st-last-canvas'), s);
  }
  function show(html) { $('st-board-card').innerHTML = html; $('st-board-overlay').classList.remove('hidden'); $('st-board-card').scrollTop = 0; }
  function close() { $('st-board-overlay').classList.add('hidden'); if (draft) quiet(); draft = null; }

  /* ---------- 後台：密碼只防家人誤按，不是真正的保全 ---------- */
  var draft = null;
  function hash(t) {
    var a = 0x9e3779b9, b = 0x41c6ce57; t = 'stairs:' + t;
    for (var k = 0; k < 2000; k++) for (var i = 0; i < t.length; i++) {
      a = Math.imul(a ^ t.charCodeAt(i), 2654435761); a ^= a >>> 15;
      b = Math.imul(b ^ t.charCodeAt(i), 1597334677); b ^= b >>> 13;
    }
    return (a >>> 0).toString(16) + (b >>> 0).toString(16);
  }
  function openAdmin() {
    show('<h2>🔧 後台</h2><p>讀取設定中…</p>');
    refresh().then(function (ok) {
      if (!ok) {
        show('<h2>🔧 後台</h2><p>現在連不到雲端，沒辦法進後台。<br>請確認網路後再試一次。</p><button class="btn btn-pink" data-sb="close">關閉</button>');
        return;
      }
      var first = !config().pin;
      show('<h2>🔧 後台</h2><p>' + (first ? '第一次使用，請設一組密碼（至少 4 個字）。<br>不要用你平常的密碼。' : '請輸入後台密碼') + '</p>' +
        '<input type="password" id="st-pin" autocomplete="off" maxlength="20" aria-label="後台密碼" placeholder="密碼">' +
        (first ? '<input type="password" id="st-pin2" autocomplete="off" maxlength="20" aria-label="再輸入一次" placeholder="再輸入一次">' : '') +
        '<p class="st-err" id="st-pin-err" role="alert"></p>' +
        '<button class="btn btn-pink" data-sb="' + (first ? 'setpin' : 'login') + '">' + (first ? '設定密碼' : '進入') + '</button>' +
        '<button class="btn btn-cream" data-sb="close">取消</button>');
      $('st-pin').focus();
    });
  }
  function pinError(m) { $('st-pin-err').textContent = m; }
  function save(c, done) {
    LB.lbPutNow(CONFIG_ID, c).then(function () { done(true); }, function () { done(false); });
  }
  function setPin() {
    var a = $('st-pin').value;
    if (a.length < 4) { pinError('密碼至少要 4 個字'); return; }
    if (a !== $('st-pin2').value) { pinError('兩次輸入的不一樣'); return; }
    var c = config(); c.pin = hash(a);
    save(c, function (ok) { if (ok) { draft = c; openEditor(); } else if ($('st-pin-err')) pinError('雲端沒有存成功，請稍後再試'); });
  }
  function login() {
    if (hash($('st-pin').value) !== config().pin) { pinError('密碼不對'); return; }
    draft = config(); openEditor();
  }
  function choice(key, val, text, on) {
    return '<button data-sb="set" data-k="' + key + '" data-v="' + val + '" aria-pressed="' + on + '">' + text + '</button>';
  }
  function renderAdmin(note) {
    var top = $('st-board-card').scrollTop, d = draft;
    show('<h2>🔧 後台：下樓梯</h2><p>點一下就試聽，按「套用給大家」才會換。</p>' +
      (BR.state.sfxOn ? '' : '<p class="st-err">音效目前是關的，所以聽不到</p>') +
      '<h3>愛心數量</h3><div class="st-choices five">' + [1, 2, 3, 4, 5].map(function (n) {
        return choice('hearts', n, n + ' 顆', d.hearts === n); }).join('') + '</div>' +
      '<h3>補愛心（每次補半顆）</h3><div class="st-choices two">' + E.HEALS.map(function (h, i) {
        return choice('heal', h, ['照舊', '拉長 1 倍', '拉長 2 倍', '不補'][i] + (h ? '<small>每 ' + h + ' 層</small>' : '<small>最難</small>'), d.heal === h); }).join('') + '</div>' +
      '<h3>每個人物的叫聲</h3><div class="st-party"><button data-sb="party" data-v="0">試聽四人一起玩（一）</button><button data-sb="party" data-v="1">試聽四人一起玩（二）</button></div>' +
      '<div class="st-cries">' + AVATARS.filter(function (a) { return !a.voice; }).map(function (a) {
        return '<section><h4>' + BR.avatarSVG(a.id, 36, a.label) + a.label + '</h4>' + V.KINDS.map(function (k, ki) {
          var btns = '';
          for (var n = 1; n <= V.COUNT; n++) btns += '<button data-sb="cry" data-k="' + a.id + '" data-i="' + ki + '" data-v="' + n +
            '" aria-pressed="' + (d.cry[a.id][ki] === String(n)) + '" aria-label="' + a.label + ' ' + k[2] + ' 第 ' + n + ' 種">' + n + '</button>';
          return '<div><span>' + k[1] + '</span>' + btns + '</div>';
        }).join('') + '</section>';
      }).join('') + '</div>' +
      '<p class="st-err" role="alert">' + (note || '') + '</p>' +
      '<div class="st-admin-end"><button class="btn btn-pink" data-sb="apply">套用給大家</button><button class="btn btn-cream" data-sb="close">取消</button></div>');
    $('st-board-card').scrollTop = top;
  }
  function openEditor() {
    renderAdmin();
    loadCries().then(function (ok) { if (!ok && draft) renderAdmin('叫聲沒有載入成功，請檢查網路，關掉後台再進來一次'); });
  }
  /* 試聽：四個人輪流被刺、最後兩個死掉 */
  var PARTY = [['uncle', 'aunt', 'brother', 'rabbit'], ['handsome', 'beauty', 'sister', 'dog']];
  function party(who) {
    [[0, 0, 0], [.9, 1, 0], [1.7, 2, 0], [2.2, 3, 0], [3.1, 0, 0], [3.7, 2, 1], [5.3, 1, 0], [6, 3, 1]].forEach(function (x) {
      timers.push(setTimeout(function () { if (draft) scream(x[2] ? 'dead' : 'hurt', who[x[1]], 0, x[1], draft); }, x[0] * 1000));
    });
  }
  var timers = [];
  function quiet() { timers.forEach(clearTimeout); timers = []; V.stopAll(); }
  function apply() {
    save(draft, function (ok) {
      if (!draft) return;
      if (ok) { close(); BR.toast('套用好了，大家下次進下樓梯就會換'); if (window.Stairs) window.Stairs.onConfig(); }
      else renderAdmin('雲端沒有存成功，設定還沒換，請稍後再試');
    });
  }
  $('st-board-overlay').addEventListener('click', function (e) {
    if (e.target === $('st-board-overlay')) { close(); return; }
    var b = e.target.closest('[data-sb]'); if (!b) return;
    var act = b.dataset.sb;
    if (act !== 'cry' && act !== 'party') { BR.ensureAudio(); BR.sfx('click'); }
    if (act === 'close') close();
    else if (act === 'setpin') setPin();
    else if (act === 'login') login();
    else if (act === 'apply') apply();
    else if (act === 'set') { draft[b.dataset.k] = Number(b.dataset.v); renderAdmin(); }
    else if (act === 'party') { quiet(); party(PARTY[b.dataset.v]); }
    else if (act === 'cry') {
      var id = b.dataset.k, i = Number(b.dataset.i), old = draft.cry[id];
      draft.cry[id] = i ? old[0] + b.dataset.v : b.dataset.v + old[1];
      Array.prototype.forEach.call(b.parentNode.querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', x === b); });
      quiet(); BR.ensureAudio(); scream(V.KINDS[i][0], id, 0, 'try', draft);
    }
  });
  $('st-board-overlay').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && /^st-pin/.test(e.target.id)) { if ($('st-pin2')) setPin(); else login(); }
    if (e.key === 'Escape') close();
  });
  $('btn-admin').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); BR.closeTestMenu(); openAdmin(); });

  /* 叫一聲：用後台替這個人物選的那一種。掉下去和愛心扣完都是「死掉」 */
  function scream(kind, avatar, dup, who, c) {
    avatar = voiceOf(avatar);
    var k = kind === 'hurt' ? 0 : 1, no = (c || config()).cry[avatar] || '11';
    BR.playSound(function (ctx, dest, t) { V.play(ctx, dest, t, avatar, V.KINDS[k][0], no[k], dup, who); });
  }
  window.StairsBoard = { config: config, mySpeed: mySpeed, setSpeed: setSpeed, refresh: refresh, rows: rows, rankOf: rankOf, submit: submit,
    listHTML: listHTML, openLast: openLast, scream: scream, voiceOf: voiceOf, loadCries: loadCries, quiet: quiet, WHY: WHY };
})();
