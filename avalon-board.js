/* 阿瓦隆 avalon-board.js — 存成績、排行榜那一頁。雲端和 leaderboard.js 同一個，另放 /leaderboard/avalon/games
   整局玩完由房主存一次（至少兩個真人）；沒網路先留在手機，之後補送。整理和排名在 avalon-engine.js */
(function () {
  'use strict';
  var E = window.AvalonEngine, NET = window.AvalonNet, BR = window.__avalonBridge, LB = window.MJLeaderboard;
  if (!E || !NET || !BR || !LB) return;
  var QUEUE = 'catmj-avalon-queue', CACHE = 'catmj-avalon-games', games = read(CACHE), queue = read(QUEUE), sending = null, state = '';
  function read(k) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function cloud(path, body) {
    return LB.lbFetchJSON(LB.LB_URL + '/leaderboard/avalon/' + path + '.json', body ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  }
  function save(rec) { if (!rec) return; queue[Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)] = rec; write(QUEUE, queue); flush(); }
  function flush() {
    if (sending) return sending; var chain = Promise.resolve();
    Object.keys(queue).forEach(function (id) { chain = chain.then(function () { return cloud('games/' + id, queue[id]); }).then(function () { games[id] = queue[id]; delete queue[id]; write(QUEUE, queue); write(CACHE, games); }); });
    sending = chain.then(function () { sending = null; return true; }, function () { sending = null; return false; }); return sending;
  }
  function refresh(then) {
    state = 'wait'; return flush().then(function () { return cloud('games'); }).then(function (d) { games = d && typeof d === 'object' ? d : {}; write(CACHE, games); state = ''; }, function () { state = 'off'; }).then(function () { if (then) then(); });
  }
  function listHTML(my) {
    var all = Object.assign({}, games, queue), esc = BR.esc, rows = E.standings(Object.keys(all).map(function (k) { return E.normRecord(all[k]); }).filter(Boolean));
    if (!rows.length) return '<div class="lb-empty">' + (state === 'wait' ? '下載中…' : state === 'off' ? '現在連不上，等一下再看' : '還沒有紀錄<br>跟家人玩完一局就會記在這裡') + '</div>';
    return rows.map(function (r) { var me = r.name === my;
      return '<div class="lb-row' + (me ? ' me' : '') + '"><span class="lb-rank">' + r.rank + '</span><span class="lb-avatar">' + BR.avatarSVG(me ? BR.state.avatarId : r.avatar, 52, r.name) + '</span><span class="lb-mid"><span class="lb-nameline"><span class="lb-name">' + esc(r.name) + '</span>' + (me ? '<span class="lb-you">你</span>' : '') + '</span>' +
        '<span class="lb-wl av-wl">' + ['玩 ' + r.games + ' 局', '贏 ' + r.wins + ' 局', '好人贏 ' + r.good, '壞人贏 ' + r.evil, '梅林躲過 ' + r.hid + ' 次', '刺客猜中 ' + r.hits + ' 次'].map(function (t) { return '<span>' + t + '</span>'; }).join(' ') + '</span></span><span class="lb-pts"><b>' + r.points + '</b><span>分</span></span></div>'; }).join('');
  }
  window.addEventListener('online', function () { flush(); }); if (Object.keys(queue).length) setTimeout(flush, 5000);
  NET.state.onOver = save;
  window.AvalonBoard = { listHTML: listHTML, refresh: refresh, debug: function () { return { games: games, queue: queue }; } };
})();
