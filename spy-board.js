/* 誰是臥底 spy-board.js — 存成績、排行榜那一頁。雲端和 leaderboard.js 同一個，另放 /leaderboard/spy/games
   整局玩完由房主存一次；沒網路先留在手機，之後補送。整理和排名在 spy-engine.js */
(function () {
  'use strict';
  var E = window.SpyEngine, NET = window.SpyNet, BR = window.__spyBridge, LB = window.MJLeaderboard;
  if (!E || !NET || !BR || !LB) return;
  var QUEUE = 'catmj-spy-queue', CACHE = 'catmj-spy-games', games = read(CACHE), queue = read(QUEUE), sending = null, state = '';
  function read(k) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function cloud(path, body) {
    return LB.lbFetchJSON(LB.LB_URL + '/leaderboard/spy/' + path + '.json', body ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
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
        '<span class="lb-wl">玩 ' + r.games + ' 局・投中臥底 ' + r.hits + ' 次<br>當臥底 ' + r.spies + ' 次，贏 ' + r.spyWins + ' 次</span></span><span class="lb-pts"><b>' + r.points + '</b><span>分</span></span></div>'; }).join('');
  }
  window.addEventListener('online', function () { flush(); }); if (Object.keys(queue).length) setTimeout(flush, 5000);
  NET.state.onOver = save;
  window.SpyBoard = { listHTML: listHTML, refresh: refresh, debug: function () { return { games: games, queue: queue }; } };
})();
