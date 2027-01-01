/* 歡樂遊戲館 leaderboard.js — 雲端排行榜、頭銜升級、本機戰績、中途離開扣分（由 app.js 拆出）
   計分公式在 engine.js；這裡負責送出、排隊補送、榜單畫面。
   app.js 啟動時呼叫 MJLeaderboard.init(state, { esc, avatarSVG, currentName })，
   其他檔案只用最下面列出的功能。要在 engine.js、sound.js 之後載入。 */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MJ = root.MJ, sfx = root.MJSound.sfx, ensureAudio = root.MJSound.ensureAudio;
  var state = null, esc = null, avatarSVG = null, currentName = null;
  function init(s, h) {
    state = s; esc = h.esc; avatarSVG = h.avatarSVG; currentName = h.currentName;
    lbOpenStore();
  }

  /* ---------------- 戰績紀錄（只存在自己裝置 localStorage） ---------------- */
  var RECORDS_KEY = 'catmj-records-v1';
  function loadRecords() {
    try {
      var list = JSON.parse(localStorage.getItem(RECORDS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function saveRecords(list) {
    try { localStorage.setItem(RECORDS_KEY, JSON.stringify(list.slice(0, 100))); } catch (e) {}
  }
  /* 家人排行榜（20261219-35）：依名字累計輸贏/胡牌/場次，AI 也記；
     只存在自己裝置，每支手機各一份；同一場用 matchId 防重複累計。 */
  var LEADERBOARD_KEY = 'catmj-leaderboard-v1';
  function loadLeaderboard() {
    try {
      var data = JSON.parse(localStorage.getItem(LEADERBOARD_KEY) || '{}');
      return {
        entries: MJ.normalizeLeaderboard(data.entries),
        counted: Array.isArray(data.counted) ? data.counted : []
      };
    } catch (e) { return { entries: [], counted: [] }; }
  }
  function saveLeaderboard(data) {
    try {
      localStorage.setItem(LEADERBOARD_KEY, JSON.stringify({
        entries: MJ.normalizeLeaderboard(data.entries),
        counted: (data.counted || []).slice(-200)
      }));
    } catch (e) {}
  }
  function recordLeaderboard(v, id) {
    var data = loadLeaderboard();
    if (data.counted.indexOf(id) >= 0) return;
    var results = v.players.map(function (pl, seat) {
      return {
        name: pl.name, net: pl.score - MJ.START_SCORE,
        hu: state.matchHuCounts[seat] || 0
      };
    });
    data.entries = MJ.leaderboardApply(data.entries, results);
    data.counted.push(id);
    saveLeaderboard(data);
  }
  function formatMoney(n) {
    var v = Number(n) || 0;
    var sign = v > 0 ? '+' : v < 0 ? '−' : '';
    return sign + Math.abs(v).toLocaleString('en-US') + ' 元';
  }
  function renderLeaderboard(entriesOverride) {
    var list = MJ.normalizeLeaderboard(entriesOverride || loadLeaderboard().entries);
    var medals = ['🥇', '🥈', '🥉'];
    $('leaderboard-list').innerHTML = list.length ? list.map(function (e, i) {
      return '<div class="leaderboard-row' + (i === 0 ? ' first' : '') + '">' +
        '<span class="leaderboard-rank">' + (medals[i] || (i + 1)) + '</span>' +
        '<span class="leaderboard-main"><span class="leaderboard-name">' + esc(e.name) + '</span>' +
        '<span class="leaderboard-sub">胡 ' + e.hu + ' 次・' + e.matches + ' 場</span></span>' +
        '<span class="leaderboard-net ' + (e.net >= 0 ? 'plus' : 'minus') + '">' +
        esc(formatMoney(e.net)) + '</span></div>';
    }).join('') : '<p class="records-empty">還沒有排行榜，打完一場就會記在這裡。</p>';
  }
  function openLeaderboard() {
    ensureAudio(); sfx('click');
    renderLeaderboard();
    $('leaderboard-overlay').classList.remove('hidden');
  }
  function closeLeaderboard() { $('leaderboard-overlay').classList.add('hidden'); }

  /* ---------------- 雲端排行榜（20261221-67） ----------------
     麻將榜/大老二榜完全分開，各有真人榜/單人榜；麻將單人分簡單/普通/厲害，
     大老二單人不分難度。榜上只列真人，麻將每局照台數給分（胡 +(5+台數) 封頂 +20、放槍 -(5+台數) 封頂 -20、自摸三家各扣、平 +1），頭銜可升可降。
     資料在 Firebase Realtime Database（REST，不用 SDK），全家人共用一份；
     寫入由房主/單人玩家在計分時做一次（id 固定，重送不會重複），
     失敗先排隊存本機，下次進大廳/開排行榜自動補送。 */
  var LB_URL = 'https://family-game-hall-default-rtdb.asia-southeast1.firebasedatabase.app';
  var LB_CACHE_KEY = 'catmj-lb-cache-v1';
  var LB_QUEUE_KEY = 'catmj-lb-queue-v1';
  var LB_TITLES_KEY = 'catmj-lb-titles-v1';
  var lbUI = { game: 'mahjong', type: 'human', difficulty: 'normal', speed: 'normal', person: null };
  var lbCache = null; // {matches:{id:record}, fetchedAt}
  var lbQueue = null; // {id:record} 尚未送上雲端的紀錄
  var lbLastFetchAt = 0, lbFetching = false, lbDemoMode = false, lbAutoBoard = false;
  var lbPromoQueue = [], lbPromoTimer = null;
  /* 紀錄存在手機的 IndexedDB（一筆一格），不放 localStorage：那裡大約 5 MB 就滿，
     滿了連還沒送出的成績都存不進去。沒有 IndexedDB 的環境照舊放 localStorage。 */
  var LB_DB = 'catmj-lb', LB_FULL_KEY = 'catmj-lb-full-v1', LB_FULL_MS = 7 * 86400000;
  var lbDb = null, lbDbUsed = false, lbSure = false, lbList = null; // lbSure：手上有完整的紀錄，才能判斷有沒有升級
  var lbReady = Promise.resolve();
  function lbOpenStore() {
    var idb = null;
    try { idb = root.indexedDB; } catch (e) {}
    if (Object.keys(lbLoadCache().matches).length) lbSure = true; // 舊版存的，先拿來用
    if (!idb || lbDemoMode) return;
    lbReady = new Promise(function (done) {
      var timer = setTimeout(done, 3000); // 打不開就不等，改從雲端拿
      function end() { clearTimeout(timer); done(); }
      try {
        var q = idb.open(LB_DB, 1);
        q.onupgradeneeded = function () { q.result.createObjectStore('m'); };
        q.onerror = end;
        q.onsuccess = function () {
          var db = q.result, st = db.transaction('m').objectStore('m'), ks = st.getAllKeys(), vs = st.getAll();
          ks.transaction.onerror = ks.transaction.onabort = end;
          ks.transaction.oncomplete = function () {
            if (lbDemoMode) { end(); return; }
            var mine = lbLoadCache().matches, had = Object.keys(mine);
            ks.result.forEach(function (id, i) { if (!mine[id]) mine[id] = vs.result[i]; });
            lbDb = db; lbDbUsed = true; lbList = null;
            db.onversionchange = function () { db.close(); lbDb = null; };
            if (ks.result.length) lbSure = true;
            // 舊版那一份確定搬完才刪
            lbKeep(had, [], function () { try { localStorage.removeItem(LB_CACHE_KEY); } catch (e) {} });
            end();
            if (!$('lb-overlay').classList.contains('hidden')) renderLb();
          };
        };
      } catch (e) { end(); }
    });
  }
  /* 把有變的那幾筆存進手機 */
  function lbKeep(ids, gone, done) {
    lbList = null;
    if (!lbDb) { if (!lbDbUsed) lbSaveCache(); return; } // 中途斷掉就不存，下次開會從雲端補
    try {
      var t = lbDb.transaction('m', 'readwrite'), st = t.objectStore('m'), m = lbLoadCache().matches;
      ids.forEach(function (id) { if (m[id]) st.put(m[id], id); });
      gone.forEach(function (id) { st.delete(id); });
      if (done) t.oncomplete = done;
    } catch (e) { lbDb = null; }
  }
  function lbLoadCache() {
    if (lbCache) return lbCache;
    try {
      var data = JSON.parse(localStorage.getItem(LB_CACHE_KEY) || '{}');
      lbCache = { matches: (data && data.matches) || {}, fetchedAt: Number(data && data.fetchedAt) || 0 };
    } catch (e) { lbCache = { matches: {}, fetchedAt: 0 }; }
    return lbCache;
  }
  function lbSaveCache() {
    try { localStorage.setItem(LB_CACHE_KEY, JSON.stringify(lbLoadCache())); } catch (e) {}
  }
  function lbLoadQueue() {
    if (lbQueue) return lbQueue;
    try {
      var data = JSON.parse(localStorage.getItem(LB_QUEUE_KEY) || '{}');
      lbQueue = (data && typeof data === 'object') ? data : {};
    } catch (e) { lbQueue = {}; }
    return lbQueue;
  }
  function lbSaveQueue() {
    lbList = null;
    try { localStorage.setItem(LB_QUEUE_KEY, JSON.stringify(lbLoadQueue())); } catch (e) {}
  }
  function lbMatches() {
    if (lbList) return lbList; // 紀錄沒變就不用重算
    var merged = {}, cache = lbLoadCache(), queue = lbLoadQueue();
    Object.keys(cache.matches).forEach(function (id) { merged[id] = cache.matches[id]; });
    Object.keys(queue).forEach(function (id) { merged[id] = queue[id]; });
    return (lbList = MJ.lbMatchList(merged));
  }
  function lbFetchJSON(url, opts, ms) {
    var controller = null, timer = null;
    if (window.AbortController) {
      controller = new AbortController();
      timer = setTimeout(function () { controller.abort(); }, ms || 8000);
      opts = opts || {}; opts.signal = controller.signal;
    }
    return fetch(url, opts).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }, function (err) { if (timer) clearTimeout(timer); throw err; });
  }
  function lbPutNow(id, rec) {
    return lbFetchJSON(lbUrlOf(id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec) })
      .then(function () { lbLoadCache().matches[id] = rec; lbKeep([id], []); return true; });
  }
  function lbUrlOf(id) { return LB_URL + '/leaderboard/matches/' + encodeURIComponent(id) + '.json'; }
  /* 下樓梯每人只留最高層數：先看雲端是不是已經更高（例如同一人用兩支手機） */
  function lbPutIfBetter(id, rec) {
    if (rec.game !== 'stairs') return lbPutNow(id, rec);
    return lbFetchJSON(lbUrlOf(id)).then(function (old) {
      return old && Number(old.floor) >= rec.floor ? true : lbPutNow(id, rec);
    });
  }
  /* 下樓梯用：直接拿原始資料（含還沒送出的）、排隊送出 */
  function lbRaw() { return Object.assign({}, lbLoadCache().matches, lbLoadQueue()); }
  function lbPut(id, rec) {
    lbLoadQueue()[id] = rec; lbSaveQueue();
    return lbFlushQueue();
  }
  function lbFlushQueue() {
    if (lbDemoMode) return Promise.resolve(false);
    var queue = lbLoadQueue(), ids = Object.keys(queue);
    if (!ids.length) return Promise.resolve(true);
    var chain = Promise.resolve(true);
    ids.forEach(function (id) {
      chain = chain.then(function () {
        return lbPutIfBetter(id, lbLoadQueue()[id]).then(function () {
          delete lbLoadQueue()[id]; lbSaveQueue();
          return true;
        });
      });
    });
    return chain.catch(function () { return false; }); // 失敗留著下次補送
  }
  /* 更新紀錄：先問雲端有哪些編號，只下載手機上沒有的。
     編號固定的紀錄不會再改；只有下樓梯（stairs 開頭）會蓋掉舊的，每次都重拿。
     缺太多、或每 7 天，整份重拿一次。 */
  function lbPull() {
    var base = LB_URL + '/leaderboard/matches.json', all = lbLoadCache().matches, known = Object.keys(all);
    function take(data, gone) {
      var ids = Object.keys(data || {}).filter(function (id) { return !all[id] || JSON.stringify(all[id]) !== JSON.stringify(data[id]); });
      ids.forEach(function (id) { all[id] = data[id]; });
      gone.forEach(function (id) { delete all[id]; });
      lbKeep(ids, gone);
    }
    function missingFrom(data) { return known.filter(function (id) { return !data[id]; }); }
    function whole(data) {
      data = data && typeof data === 'object' ? data : {};
      take(data, missingFrom(data));
      try { localStorage.setItem(LB_FULL_KEY, String(Date.now())); } catch (e) {}
    }
    function full() { return lbFetchJSON(base, undefined, 30000).then(whole); }
    function diff() {
      return lbFetchJSON(base + '?shallow=true').then(function (keys) {
        keys = keys && typeof keys === 'object' ? keys : {};
        var ids = Object.keys(keys);
        if (ids.some(function (id) { return keys[id] !== true; })) return whole(keys); // 直接給了整份
        var need = ids.filter(function (id) { return !all[id] && id < 'stairs'; });
        if (need.length > 300 || need.length * 3 > ids.length) return full();
        return lbFetchJSON(base + '?orderBy=%22%24key%22&startAt=%22stairs%22').then(function (live) {
          take(live, missingFrom(keys));
          return lbGetEach(need, take);
        });
      });
    }
    var last = 0;
    try { last = Number(localStorage.getItem(LB_FULL_KEY)) || 0; } catch (e) {}
    if (!known.length) return full();
    return Date.now() - last > LB_FULL_MS ? full().catch(diff) : diff();
  }
  /* 一筆一筆拿，同時最多 8 筆；拿到的先存，有一筆失敗就停，下次再補 */
  function lbGetEach(ids, take) {
    return new Promise(function (ok, fail) {
      var next = 0, left = ids.length, got = {}, bad = false;
      if (!left) { ok(); return; }
      function one() {
        if (bad || next >= ids.length) return;
        var id = ids[next++];
        lbFetchJSON(lbUrlOf(id)).then(function (rec) {
          if (rec) got[id] = rec;
          if (!--left) { take(got, []); ok(); } else if (bad) take(got, []); else one();
        }).catch(function (e) { if (!bad) { bad = true; take(got, []); fail(e); } });
      }
      for (var i = 0; i < 8; i++) one();
    });
  }
  function lbFetch(force) {
    if (lbDemoMode || lbFetching) return Promise.resolve(false);
    if (!force && Date.now() - lbLastFetchAt < 15000) return Promise.resolve(false);
    lbFetching = true; lbLastFetchAt = Date.now();
    return lbReady.then(lbFlushQueue).then(lbPull).then(function () {
      lbFetching = false; lbSure = true;
      lbCheckPromotions();
      if (!$('lb-overlay').classList.contains('hidden')) {
        if (lbAutoBoard && !lbUI.person) lbPickDefaultBoard();
        renderLb();
      }
      return true;
    }).catch(function () { lbFetching = false; return false; });
  }
  // 房主/單人計分寫入：id 固定（同一局重送覆蓋同一筆，不會重複計分）
  function lbSubmit(id, record) {
    var clean = MJ.lbNormalizeMatch(record);
    if (!clean) return false;
    id = String(id).replace(/[^A-Za-z0-9_-]/g, '-');
    lbLoadCache().matches[id] = clean; lbKeep([id], []);
    lbLoadQueue()[id] = clean; lbSaveQueue();
    lbCheckPromotions();
    lbFlushQueue();
    return true;
  }
  /* 中途離開扣分（-73）：自己按離開牌局/放棄續玩存檔，麻將扣 2 分、
     大老二和白癡大老二扣 10 分（跟大頭一樣，不然快輸時離開比較划算），
     寫一筆 leave 紀錄進對應的榜（單人照難度、真人 >=2 進真人榜），
     個人頁最近紀錄顯示「中途離開」。斷線/關 App/打完/等待房間/觀戰/測試局不扣。 */
  function lbLeavePenalty(game) { return game === 'big2' || game === 'idiot2' ? 10 : 2; }
  function lbSubmitLeave(opts) {
    if (!opts || !Array.isArray(opts.players) || opts.players.length !== 4) return false;
    var humans = opts.players.filter(function (p) { return p.human; }).length;
    var type = humans >= 2 ? 'human' : 'solo';
    var id = opts.id || ('leave-' + Date.now().toString(36) +
      Math.random().toString(36).slice(2, 8));
    return lbSubmit(id, {
      ts: Date.now(), game: opts.game, type: type, leave: true,
      difficulty: opts.game === 'mahjong' && type === 'solo' ? opts.difficulty : null,
      players: opts.players.map(function (p, i) {
        return {
          name: p.name, human: !!p.human, avatar: p.avatar,
          money: 0, points: i === opts.myIndex ? -lbLeavePenalty(opts.game) : 0,
          rank: i === opts.myIndex ? 4 : 1
        };
      })
    });
  }
  var leaveConfirmCb = null;
  function confirmLeavePenalty(text, cb, game) {
    ensureAudio(); sfx('click');
    var pts = lbLeavePenalty(game);
    $('leave-confirm-text').textContent = text ||
      '這一局還沒打完，中途離開會扣排行榜積分 ' + pts + ' 分喔。';
    $('btn-leave-confirm-yes').textContent = '確定離開（扣 ' + pts + ' 分）';
    leaveConfirmCb = cb;
    $('leave-confirm-overlay').classList.remove('hidden');
  }
  function closeLeaveConfirm(yes) {
    $('leave-confirm-overlay').classList.add('hidden');
    var cb = leaveConfirmCb; leaveConfirmCb = null;
    if (cb) cb(!!yes);
  }
  function lbMyName() { return String(currentName('') || state.nickname || '').trim(); }
  function lbCheckPromotions() {
    var myName = lbMyName();
    if (!myName || !lbSure) return;
    var stored;
    try { stored = JSON.parse(localStorage.getItem(LB_TITLES_KEY) || '{}'); }
    catch (e) { stored = {}; }
    if (!stored || stored.name !== myName || !stored.boards) stored = { name: myName, boards: {} };
    var matches = lbMatches(), changed = false;
    MJ.LB_BOARDS.forEach(function (key) {
      var row = null;
      MJ.lbStandings(matches, key).forEach(function (r) { if (r.name === myName) row = r; });
      var points = row ? row.points : 0;
      var title = MJ.lbTitleOf(points);
      var prev = stored.boards[key];
      if (prev != null && title.index > prev) {
        lbPromoQueue.push({
          boardKey: key, name: myName, points: points,
          fromIdx: prev, toIdx: title.index, toNext: title.toNext,
          nextName: title.nextName
        });
      }
      if (prev !== title.index) { stored.boards[key] = title.index; changed = true; }
    });
    if (changed) {
      try { localStorage.setItem(LB_TITLES_KEY, JSON.stringify(stored)); } catch (e) {}
    }
    lbPromoWatch();
  }
  function lbPromoWatch() {
    if (!lbPromoQueue.length || lbPromoTimer) return;
    lbPromoTimer = setInterval(function () {
      // 等結算/胡牌/擲骰畫面關掉再慶祝，不擋老人家按「再來一局」
      var busy = ['settle-overlay', 'b2-settle', 'b2-finish', 'hu-overlay', 'dice-overlay', 'lb-promo-overlay']
        .some(function (id) {
          var el = $(id); return el && !el.classList.contains('hidden');
        });
      if (busy) return;
      var promo = lbPromoQueue.shift();
      if (!lbPromoQueue.length) { clearInterval(lbPromoTimer); lbPromoTimer = null; }
      if (promo) showLbPromo(promo);
    }, 600);
  }
  function lbBadgeHTML(points) {
    var t = MJ.lbTitleOf(points);
    return '<span class="lb-badge lb-badge-' + t.index + '">' + esc(t.name) + '</span>';
  }
  function lbPointsText(points) {
    var p = Math.round((Number(points) || 0) * 10) / 10;
    return String(p);
  }
  function showLbPromo(promo) {
    var from = MJ.LB_TIERS[promo.fromIdx], to = MJ.LB_TIERS[promo.toIdx];
    $('lb-promo-who').textContent = promo.name + ' 的' + MJ.lbBoardLabel(promo.boardKey) + '頭銜升級了';
    $('lb-promo-arrow').innerHTML =
      '<span class="lb-badge lb-badge-' + promo.fromIdx + '">' + esc(from.name) + '</span> ➜ ' +
      '<span class="lb-badge lb-badge-' + promo.toIdx + '">' + esc(to.name) + '</span>';
    $('lb-promo-pts').textContent = '積分 ' + lbPointsText(promo.points) +
      (promo.nextName ? '・差 ' + lbPointsText(promo.toNext) + ' 分升' + promo.nextName
        : '・已是最高頭銜 👑');
    $('lb-promo-overlay').classList.remove('hidden');
    ensureAudio(); sfx('hu');
  }
  function lbBoardKeyNow() { return MJ.lbBoardKey(lbUI.game, lbUI.type, lbUI.difficulty); }
  function lbNoteText() {
    if (lbUI.game === 'avalon') return '贏一局 2 分・梅林躲過、刺客猜中多 1 分<br>兩個真人以上、整局玩完才算・要用同一個名字';
    if (lbUI.game === 'spy') return '比誰分數最多・整局玩完才算<br>抓到臥底每人 1 分，臥底撐到最後 3 分・要用同一個名字';
    if (lbUI.game === 'bluff') return '比誰贏最多局・兩個真人以上、整局玩完才算<br>跟電腦單人玩的不算・每次要用同一個名字';
    if (lbUI.game === 'boom') return '比誰贏最多局・兩個真人以上、整局玩完才算<br>跟電腦單人玩的不算・每次要用同一個名字';
    if (lbUI.game === 'richman') return '比誰贏最多局・整局玩完才算，電腦不上榜<br>跟家人玩和自己跟電腦玩可以分開看・每次要用同一個名字';
    if (lbUI.game === 'camel') return '照金幣排名計分・點名字看戰績<br>猜中冠軍、墊底的次數會一起統計';
    if (lbUI.game === 'draw') return '猜中：猜的人和畫的人各 +1<br>整局翻完才算・每次要用同一個名字<br>點名字看他畫過的圖';
    if (lbUI.game === 'sketch') return '猜對 +1・全對：畫的人 +2・全錯：-1<br>最好笑獎 +1・每次要用同一個名字<br>點名字看他畫過的圖';
    if (lbUI.game === 'stairs') return '只比最高層數，每人留最好的一次<br>點頭像可以看那一局的最後畫面';
    if (lbUI.game === 'mahjong')
      return '胡 +(5+台數)・放槍 -(5+台數)・平 +1<br>中途離開扣 2 分・點名字看戰績';
    return '贏 +15・小頭 +5・中頭 0・大頭 -10<br>中途離開扣 10 分・點名字看戰績<br>小中大＝當過幾次小頭、中頭、大頭';
  }
  function lbIsBig2() { return lbUI.game === 'big2' || lbUI.game === 'idiot2'; }
  // 有頭銜的榜：麻將、大老二、白癡大老二、駱駝；其他是比贏幾局、幾分、幾層
  function lbHasTitles() { return ['mahjong', 'big2', 'idiot2', 'camel'].indexOf(lbUI.game) >= 0; }
  function openLbInfo() {
    var titles = lbHasTitles(), html = '<h3>' + (titles ? '🏅 頭銜說明' : '📖 計分說明') + '</h3>', me = null, mine;
    if (titles) {
      MJ.lbStandings(lbMatches(), lbBoardKeyNow()).forEach(function (r) { if (r.name === lbMyName()) me = r; });
      mine = me ? MJ.lbTitleOf(me.points) : null;
      html += '<p>每個榜分開算・分數掉了頭銜也會降</p><ol>' + MJ.LB_TIERS.map(function (t, i) {
        var on = mine && mine.index === i;
        return '<li' + (on ? ' class="me"' : '') + '><span class="lb-badge lb-badge-' + i + '">' + t.name + '</span><span class="need">' +
          (i ? t.min + ' 分' : '不到 ' + MJ.LB_TIERS[1].min + ' 分') +
          (on ? '<small>你在這裡' + (mine.nextName ? '・差 ' + Math.ceil(mine.toNext) + ' 分升級' : '・最高 👑') + '</small>' : '') + '</span></li>';
      }).reverse().join('') + '</ol>';
    }
    $('lb-info-body').innerHTML = html + '<p class="how">' + lbNoteText() + '</p>';
    $('lb-info-overlay').classList.remove('hidden'); $('lb-info-body').parentNode.scrollTop = 0;
  }
  function closeLbInfo() { $('lb-info-overlay').classList.add('hidden'); }
  // 自己那列用目前選的頭像，不用舊紀錄裡存的舊頭像（換熊貓後榜上還是小男生）
  function lbAvatarFor(name, avatar, myName) {
    return (myName && name === myName) ? state.avatarId : avatar;
  }
  function renderLb() {
    var body = $('lb-body'), myName = lbMyName();
    $('lb-back').textContent = lbUI.person ? '← 排行榜' : '← 大廳';
    $('lb-title').textContent = lbUI.person ? lbUI.person + '的戰績' : '🏆 家人排行榜';
    if (lbUI.person) {
      body.innerHTML = '<div class="lb-list">' + lbPersonHTML(lbUI.person, myName) + '</div>';
      return;
    }
    var key = lbBoardKeyNow();
    var rows = MJ.lbStandings(lbMatches(), key);
    // 表頭（說明＋麻將/大老二＋真人/單人＋難度）固定不捲，名單區固定高度自己捲；
    // 切到沒資料的榜，整張卡片與表頭都不會縮排跳動（-72）
    if (lbUI.game === 'richman' && ['all', 'human', 'solo'].indexOf(lbUI.type) < 0) lbUI.type = 'all';
    var lbNoFilter = lbUI.game === 'bluff' || lbUI.game === 'boom' || lbUI.game === 'spy' || lbUI.game === 'avalon';
    var html = '<div class="lb-head"><div class="lb-tabs">' +
      '<button data-lb-game="mahjong" class="' + (lbUI.game === 'mahjong' ? 'on' : '') + '"><i>🀄 </i>麻將</button>' +
      '<button data-lb-game="big2" class="' + (lbUI.game === 'big2' ? 'on' : '') + '"><i>🃏 </i>大老二</button>' +
      '<button data-lb-game="idiot2" class="' + (lbUI.game === 'idiot2' ? 'on' : '') + '"><i>🤪 </i>白癡</button>' +
      '<button data-lb-game="stairs" class="' + (lbUI.game === 'stairs' ? 'on' : '') + '"><i>🪜 </i>下樓梯</button>' +
      '<button data-lb-game="sketch" class="' + (lbUI.game === 'sketch' ? 'on' : '') + '"><i>🎨 </i>猜一猜</button>' +
      '<button data-lb-game="draw" class="' + (lbUI.game === 'draw' ? 'on' : '') + '"><i>✏️ </i>傳情</button>' +
      '<button data-lb-game="bluff" class="' + (lbUI.game === 'bluff' ? 'on' : '') + '"><i>🎲 </i>吹牛</button>' +
      '<button data-lb-game="boom" class="' + (lbUI.game === 'boom' ? 'on' : '') + '"><i>💣 </i>爆炸貓</button>' +
      '<button data-lb-game="spy" class="' + (lbUI.game === 'spy' ? 'on' : '') + '"><i>🕵️ </i>臥底</button>' +
      '<button data-lb-game="avalon" class="' + (lbUI.game === 'avalon' ? 'on' : '') + '"><i>🏰 </i>阿瓦隆</button>' +
      '<button data-lb-game="richman" class="' + (lbUI.game === 'richman' ? 'on' : '') + '"><i>🏙️ </i>地產</button>' +
      '<button data-lb-game="camel" class="' + (lbUI.game === 'camel' ? 'on' : '') + '"><i>🐫 </i>駱駝</button></div>' +
      (lbNoFilter ? '' : '<div class="lb-filters">') + (lbNoFilter ? '' : lbUI.game === 'richman' ?
      '<button data-lb-type="all" class="' + (lbUI.type === 'all' ? 'on' : '') + '">全部</button>' +
      '<button data-lb-type="human" class="' + (lbUI.type === 'human' ? 'on' : '') + '">👨‍👩‍👧 跟家人</button>' +
      '<button data-lb-type="solo" class="' + (lbUI.type === 'solo' ? 'on' : '') + '">🤖 自己玩</button></div>' :
      lbUI.game === 'sketch' || lbUI.game === 'draw' ? '<button data-lb-gallery="' + lbUI.game + '">🎨 看大家畫的圖（畫廊）</button></div>' :
      '<button data-lb-type="human" class="' + (lbUI.type === 'human' ? 'on' : '') + '">👨‍👩‍👧 ' + (lbUI.game === 'stairs' ? '連線榜' : '真人榜') + '</button>' +
      '<button data-lb-type="solo" class="' + (lbUI.type === 'solo' ? 'on' : '') + '">🤖 單人榜</button></div>');
    if (lbUI.game === 'stairs') {
      html += '<div class="lb-filters">' + [['slow', '慢'], ['normal', '普通'], ['fast', '快']].map(function (s) {
        return '<button data-lb-speed="' + s[0] + '" class="' + (lbUI.speed === s[0] ? 'on' : '') + '">' + s[1] + '</button>';
      }).join('') + '</div>';
    } else if ((lbUI.game === 'mahjong' || lbUI.game === 'camel') && lbUI.type === 'solo') {
      html += '<div class="lb-filters">' + ['easy', 'normal', 'hard'].map(function (lv) {
        return '<button data-lb-diff="' + lv + '" class="' +
          (lbUI.difficulty === lv ? 'on' : '') + '">' +
          (lv === 'hard' ? '🔥 ' : '') + MJ.aiLevelLabel(lv) + '</button>';
      }).join('') + '</div>';
    }
    html += '</div><div class="lb-list">';
    if (lbUI.game === 'avalon') html += root.AvalonBoard.listHTML(myName);
    else if (lbUI.game === 'spy') html += root.SpyBoard.listHTML(myName);
    else if (lbUI.game === 'bluff') html += root.BluffBoard.listHTML(myName);
    else if (lbUI.game === 'boom') html += root.BoomBoard.listHTML(myName);
    else if (lbUI.game === 'richman') html += root.RichmanBoard ? root.RichmanBoard.listHTML(myName, lbUI.type)
      : '<div class="lb-empty">還沒有紀錄<br>玩完一局就會記在這裡</div>';
    else if (lbUI.game === 'sketch') html += root.SketchBoard.listHTML(myName);
    else if (lbUI.game === 'draw') html += root.DrawBoard.listHTML(myName);
    else if (lbUI.game === 'stairs') {
      html += root.StairsBoard.listHTML(lbUI.type, lbUI.speed, myName);
    } else if (!rows.length) {
      html += '<div class="lb-empty">這個榜還沒有紀錄<br>' +
        (lbUI.game === 'mahjong' ? '打完一局就會記在這裡' : '打完一局就會記在這裡') + '</div>';
    } else {
      html += rows.map(function (r, i) {
        var t = MJ.lbTitleOf(r.points);
        return '<button class="lb-row' + (r.name === myName ? ' me' : '') +
          '" data-lb-person="' + esc(r.name) + '">' +
          '<span class="lb-rank">' + (i + 1) + '</span>' +
          '<span class="lb-avatar">' + avatarSVG(lbAvatarFor(r.name, r.avatar, myName), 52, r.name) + '</span>' +
          '<span class="lb-mid"><span class="lb-nameline"><span class="lb-name">' + esc(r.name) +
          '</span>' + (r.name === myName ? '<span class="lb-you">你</span>' : '') +
          '<b class="lb-pt">' + lbPointsText(r.points) + '</b></span>' +
          '<span class="lb-line2">' + lbBadgeHTML(r.points) +
          (lbIsBig2() ? '' : '<span class="lb-wl">贏' + r.wins + ' 輸' + r.losses + '</span>') +
          '<span class="lb-gap">' + (t.nextName ? '差' + Math.ceil(t.toNext) + '升級' : '最高 👑') + '</span></span>' +
          (lbIsBig2() ? '<span class="lb-cnt"><span class="win">贏<b>' + r.wins + '</b></span><span>小<b>' + r.small +
            '</b></span><span>中<b>' + r.mid + '</b></span><span>大<b>' + r.big + '</b></span></span>' : '') +
          (lbUI.game === 'camel' ? '<span class="lb-more">猜中冠軍 ' + (r.champHits || 0) +
            ' 次・墊底 ' + (r.loserHits || 0) + ' 次</span>' : '') +
          '</span></button>';
      }).join('');
    }
    html += '</div><div class="lb-foot"><button type="button" class="lb-info-btn" data-lb-info="1">' +
      (lbHasTitles() ? '🏅 頭銜說明' : '📖 計分說明') + '</button></div>';
    body.innerHTML = html;
    // 名字長的字小一點，才放得下（每款遊戲的榜都一樣）
    [].forEach.call(body.querySelectorAll('.lb-row .lb-name'), function (n) { if (n.textContent.length > 6) n.classList.add('long'); });
  }
  function lbDateText(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function lbPersonHTML(name, myName) {
    var matches = lbMatches();
    var key = lbBoardKeyNow();
    var rows = MJ.lbStandings(matches, key);
    var me = null, rank = 0;
    rows.forEach(function (r, i) { if (r.name === name) { me = r; rank = i + 1; } });
    var points = me ? me.points : 0;
    var t = MJ.lbTitleOf(points);
    var personal = MJ.lbPersonal(matches, name, lbUI.game);
    var html = '<div class="lb-hero"><div class="lb-avatar">' +
      avatarSVG(lbAvatarFor(name, me ? me.avatar : null, myName), 64, name) + '</div>' +
      '<div class="lb-nameline" style="justify-content:center"><span class="lb-name">' + esc(name) +
      '</span>' + lbBadgeHTML(points) +
      (name === myName ? '<span class="lb-you">你</span>' : '') + '</div>' +
      '<div class="lb-hero-pts">' + lbPointsText(points) + ' <small>積分・' +
      esc(MJ.lbBoardLabel(key)) + (rank ? '第 ' + rank + ' 名' : '還沒上榜') + '</small></div>' +
      '<div class="lb-bar"><i style="width:' + t.pct + '%"></i></div>' +
      '<div class="lb-next">' + (t.nextName
        ? '差 ' + lbPointsText(t.toNext) + ' 分升' + t.nextName : '已是最高頭銜 👑') + '</div>' +
      (lbUI.game === 'camel' && me
        ? '<div class="lb-next">累計贏 ' + me.wins + ' 場・猜中冠軍 ' +
          (me.champHits || 0) + ' 次・猜中墊底 ' + (me.loserHits || 0) +
          ' 次・共 ' + me.matches + ' 場</div>'
        : '') + '</div>';
    html += '<div class="lb-h2">對誰戰績</div>';
    if (!personal.vs.length) {
      html += '<div class="lb-empty">還沒有跟真人對打的紀錄</div>';
    } else {
      html += personal.vs.map(function (v) {
        return '<div class="lb-vs"><span class="who">對' + esc(v.name) + '</span>' +
          '<span class="rec">贏 ' + v.w + '・輸 ' + v.l + '</span>' +
          '<span class="net ' + (v.net >= 0 ? 'lb-pos' : 'lb-neg') + '">' +
          (lbUI.game === 'camel' ? '同桌金幣共 ' + v.net + ' 枚'
            : (v.net >= 0 ? '淨贏 ' : '淨輸 ') + Math.abs(v.net) + ' 元') + '</span></div>';
      }).join('');
    }
    html += '<div class="lb-h2">最近對戰紀錄</div>';
    if (!personal.recent.length) {
      html += '<div class="lb-empty">還沒有對戰紀錄</div>';
    } else {
      html += personal.recent.map(function (r) {
        var others = r.others.map(function (o) { return o.name; }).join('、');
        var kind = r.type === 'solo'
          ? '單人' + (r.difficulty ? '・' + MJ.aiLevelLabel(r.difficulty) : '') : '真人';
        var won = r.money > 0 || (!r.money && (r.rank === 1 || !/^(big2|idiot2)$/.test(r.game))); // 付 0 元的大老二看名次
        return '<div class="lb-rec"><span class="d">' + lbDateText(r.ts) + '</span>' +
          '<span class="g">' + MJ.lbGameLabel(r.game) + '</span>' +
          '<span class="w">跟' + esc(others) + '（' + kind + '）</span>' +
          '<span class="m ' + (r.leave || !won ? 'lb-neg' : 'lb-pos') + '">' +
          (r.leave ? '中途離開'
            : r.game === 'camel' ? '第 ' + r.rank + ' 名・金幣 ' + r.money + ' 枚'
            : (won ? '贏 ' : '輸 ') + Math.abs(r.money) + ' 元') +
          '<span class="p">積分 ' + (r.points > 0 ? '+' : '') + lbPointsText(r.points) +
          '</span></span></div>';
      }).join('');
    }
    return html;
  }
  // 打開排行榜先跳到自己最近一場所在的榜（例：剛打單人厲害就開單人厲害榜），
  // 不然預設真人榜會讓人以為沒紀錄。沒有自己的紀錄才維持真人榜。
  function lbPickDefaultBoard() {
    var myName = lbMyName();
    if (!myName) return;
    var mine = lbMatches().filter(function (m) {
      return m.players.some(function (p) { return p.human && p.name === myName; });
    });
    if (!mine.length) return;
    var last = mine[mine.length - 1];
    lbUI.game = last.game;
    lbUI.type = last.type;
    if ((last.game === 'mahjong' || last.game === 'camel') && last.type === 'solo' && last.difficulty)
      lbUI.difficulty = last.difficulty;
  }
  function openLb() {
    ensureAudio(); sfx('click');
    lbUI.person = null;
    lbAutoBoard = true;
    lbPickDefaultBoard();
    renderLb();
    $('lb-overlay').classList.remove('hidden');
    lbFetch(true);
    if (lbUI.game === 'richman' && root.RichmanBoard)
      root.RichmanBoard.refresh(function () { if (lbUI.game === 'richman' && !lbUI.person) renderLb(); });
  }
  function closeLb() { closeLbInfo(); $('lb-overlay').classList.add('hidden'); }
  function bindLbUI() {
    $('btn-hall-leaderboard').addEventListener('click', openLb);
    $('lb-back').addEventListener('click', function () {
      ensureAudio(); sfx('click');
      if (lbUI.person) { lbUI.person = null; renderLb(); }
      else closeLb();
    });
    $('lb-overlay').addEventListener('click', function (e) {
      if (e.target === $('lb-overlay')) { closeLb(); return; }
      var btn = e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      if (btn.dataset.lbInfo) { ensureAudio(); sfx('click'); openLbInfo(); return; }
      if (btn.dataset.lbGame) { lbAutoBoard = false;
        if (btn.dataset.lbGame === 'richman' && lbUI.game !== 'richman') lbUI.type = 'all';
        if (btn.dataset.lbGame !== 'richman' && lbUI.type === 'all') lbUI.type = 'human';
        lbUI.game = btn.dataset.lbGame; lbUI.person = null;
        if (lbUI.game === 'stairs') { lbUI.type = 'solo'; lbUI.speed = root.StairsBoard.mySpeed(); }
        if (lbUI.game === 'avalon') root.AvalonBoard.refresh(function () { if (lbUI.game === 'avalon' && !lbUI.person) renderLb(); });
        if (lbUI.game === 'spy') root.SpyBoard.refresh(function () { if (lbUI.game === 'spy' && !lbUI.person) renderLb(); });
        if (lbUI.game === 'bluff') root.BluffBoard.refresh(function () { if (lbUI.game === 'bluff' && !lbUI.person) renderLb(); });
        if (lbUI.game === 'boom') root.BoomBoard.refresh(function () { if (lbUI.game === 'boom' && !lbUI.person) renderLb(); });
        if (lbUI.game === 'richman' && root.RichmanBoard) root.RichmanBoard.refresh(function () { if (lbUI.game === 'richman' && !lbUI.person) renderLb(); });
        if (lbUI.game === 'draw') root.DrawBoard.refresh(function () { if (lbUI.game === 'draw' && !lbUI.person) renderLb(); });
        if (lbUI.game === 'sketch') root.SketchBoard.refresh(function () { if (lbUI.game === 'sketch' && !lbUI.person) renderLb(); });
        ensureAudio(); sfx('click'); renderLb();
      } else if (btn.dataset.lbType) { lbAutoBoard = false;
        lbUI.type = btn.dataset.lbType; lbUI.person = null;
        ensureAudio(); sfx('click'); renderLb();
      } else if (btn.dataset.lbDiff) { lbAutoBoard = false;
        lbUI.difficulty = btn.dataset.lbDiff; lbUI.person = null;
        ensureAudio(); sfx('click'); renderLb();
      } else if (btn.dataset.lbSpeed) { lbAutoBoard = false;
        lbUI.speed = btn.dataset.lbSpeed;
        ensureAudio(); sfx('click'); renderLb();
      } else if (btn.dataset.lbStairs) {
        ensureAudio(); sfx('click');
        root.StairsBoard.openLast(lbUI.type, lbUI.speed, Number(btn.dataset.lbStairs));
      } else if (btn.dataset.lbGallery) {
        ensureAudio(); sfx('click'); (btn.dataset.lbGallery === 'draw' ? root.DrawBoard : root.SketchBoard).open();
      } else if (btn.dataset.lbDraw) {
        ensureAudio(); sfx('click'); root.DrawBoard.open(btn.dataset.lbDraw);
      } else if (btn.dataset.lbSketch) {
        ensureAudio(); sfx('click'); root.SketchBoard.open(btn.dataset.lbSketch);
      } else if (btn.dataset.lbPerson) {
        lbUI.person = btn.dataset.lbPerson;
        ensureAudio(); sfx('click'); renderLb();
        $('lb-overlay').querySelector('.lb-card').scrollTop = 0;
      }
    });
    $('lb-info-overlay').addEventListener('click', function (e) {
      if (e.target !== $('lb-info-overlay') && e.target !== $('lb-info-ok')) return;
      ensureAudio(); sfx('click'); closeLbInfo();
    });
    $('lb-promo-ok').addEventListener('click', function () {
      ensureAudio(); sfx('click');
      $('lb-promo-overlay').classList.add('hidden');
      lbPromoWatch();
    });
    window.addEventListener('online', function () { lbFlushQueue(); });
  }
  /* 麻將計分：每一局結算就計分，不用打完一風。房主/單人端在該局
     settlement 產生時呼叫；金額是這一局各家淨輸贏（settlement.payments），
     積分照台數算：胡 +(5+總台數) 封頂 +20、放槍 -(5+總台數) 封頂 -20、
     自摸三家各 -(2+台數一半) 封頂 -10 且胡牌者得總和、沒輸沒贏/流局 +1。
     真人 >=2 進真人榜，
     只有 1 個真人（單人或房主自己跟電腦打）進單人榜照難度分。
     moneys/handKey/info 參數只供測試直接餵一局金額與結算資訊；正式流程不帶參數，
     以 settlement 物件本身去重，同一局重複呼叫只記一次。 */
  function lbScoreMahjongHand(moneys, handKey, info) {
    if (state.huTest || state.spectatorTest || state.layoutTest) return false;
    if (state.mode !== 'host' && state.mode !== 'single') return false;
    var seats = state.lbSeatPlayers;
    if (!seats || seats.length !== 4 || !state.matchId) return false;
    var settlement = state.game && state.game.settlement;
    if (!moneys) {
      if (!settlement || !Array.isArray(settlement.payments) ||
          settlement.payments.length !== 4) return false;
      if (state.lbLastScoredSettlement === settlement) return false;
      moneys = settlement.payments.slice();
    }
    if (!Array.isArray(moneys) || moneys.length !== 4) return false;
    if (handKey == null) {
      if (state.lbHandSeq == null) state.lbHandSeq = 0;
      handKey = state.lbHandSeq;
    }
    if (!state.lbHandScored) state.lbHandScored = {};
    if (state.lbHandScored[handKey]) return false;
    state.lbHandScored[handKey] = true;
    if (settlement) state.lbLastScoredSettlement = settlement;
    if (typeof handKey === 'number' && handKey >= (state.lbHandSeq || 0))
      state.lbHandSeq = handKey + 1;
    if (!info && settlement) info = {
      type: settlement.type, winner: settlement.winner,
      discarder: settlement.discarder, selfDraw: settlement.selfDraw,
      totalTai: settlement.totalTai
    };
    var scored = MJ.lbMahjongPoints(moneys, info);
    var humans = seats.filter(function (p) { return !p.isAI; }).length;
    var type = humans >= 2 ? 'human' : 'solo';
    return lbSubmit('mj-' + state.matchId + '-h' + handKey, {
      ts: Date.now(), game: 'mahjong', type: type,
      difficulty: type === 'solo' ? state.roomAiLevel : null,
      players: seats.map(function (p, seat) {
        return {
          name: p.name, human: !p.isAI, avatar: p.avatar,
          money: moneys[seat], points: scored.points[seat], rank: scored.ranks[seat]
        };
      })
    });
  }
  function lbSeatBecameHuman(seat, name, avatar) {
    // 中途接管電腦位置：之後每一局照真人算（名字用接管者）
    if (state.lbSeatPlayers && state.lbSeatPlayers[seat])
      state.lbSeatPlayers[seat] = { name: name, isAI: false, avatar: avatar };
  }
  // 測試掛鉤（full-test-67 用假 fetch 驗證寫入/排隊/升階，不碰真 Firebase）
  window.__lbTest = {
    submit: lbSubmit, fetch: lbFetch, matches: lbMatches, open: openLb,
    scoreHand: lbScoreMahjongHand, ui: lbUI
  };
  function recordMatch(v) {
    if (state.huTest || state.spectatorTest || state.layoutTest || state.spectator) return; // 測試局/觀戰不計入戰績與排行榜
    if (!v || v.phase !== 'matchOver') return;
    var id = state.matchId || ('match-' + Date.now());
    if (state.recordSavedFor === id) return;
    recordLeaderboard(v, id);
    var list = loadRecords();
    if (list.some(function (r) { return r.id === id; })) { state.recordSavedFor = id; return; }
    var me = v.players[state.mySeat];
    var rank = 1 + v.players.filter(function (p) { return p.score > me.score; }).length;
    var modeLabel = state.mode === 'host' ? '連線（房主）'
      : state.mode === 'guest' ? '連線（客人）' : '單人';
    list.unshift({
      id: id, date: new Date().toISOString(), mode: modeLabel, rank: rank,
      net: me.score - MJ.START_SCORE, score: me.score,
      huCount: state.matchHuCounts[state.mySeat] || 0
    });
    saveRecords(list);
    state.recordSavedFor = id;
  }
  function formatRecordDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function renderRecords(recordsOverride) {
    var list = recordsOverride || loadRecords();
    var totalNet = list.reduce(function (a, r) { return a + (Number(r.net) || 0); }, 0);
    var firsts = list.filter(function (r) { return r.rank === 1; }).length;
    var totalHu = list.reduce(function (a, r) { return a + (Number(r.huCount) || 0); }, 0);
    $('records-summary').innerHTML =
      '<div class="records-total">共 ' + list.length + ' 場</div>' +
      '<div class="records-total ' + (totalNet >= 0 ? 'plus' : 'minus') + '">總輸贏 ' +
      (totalNet > 0 ? '+' : '') + totalNet + ' 元</div>' +
      '<div class="records-sub">拿第一 ' + firsts + ' 次・總共胡牌 ' + totalHu + ' 次</div>';
    $('records-list').innerHTML = list.length ? list.map(function (r) {
      var net = Number(r.net) || 0;
      return '<div class="record-row"><div class="record-main">' +
        '<span class="record-date">' + esc(formatRecordDate(r.date)) + '</span>' +
        '<span class="record-mode">' + esc(r.mode || '單人') + '</span></div>' +
        '<div class="record-detail"><span>第 ' + esc(r.rank) + ' 名</span>' +
        '<span class="' + (net >= 0 ? 'plus' : 'minus') + '">' + (net > 0 ? '+' : '') + net + ' 元</span>' +
        '<span>胡牌 ' + esc(r.huCount || 0) + ' 次</span></div></div>';
    }).join('') : '<p class="records-empty">還沒有戰績，打完一場就會記在這裡。</p>';
  }
  function openRecords() {
    ensureAudio(); sfx('click');
    renderRecords();
    $('records-overlay').classList.remove('hidden');
  }
  function closeRecords() { $('records-overlay').classList.add('hidden'); }

  /* ---------- 給 app.js 的對接 ---------- */
  function pausePromo() { // 縮到背景時停掉慶祝檢查
    if (lbPromoTimer) { clearInterval(lbPromoTimer); lbPromoTimer = null; }
  }
  function setDemoMode() { lbDemoMode = true; } // 示範畫面：不碰雲端
  function demoSeed(matches, now, ui) {
    lbCache = { matches: matches, fetchedAt: now }; lbList = null; lbSure = true;
    lbUI = ui;
    return lbUI;
  }

  root.MJLeaderboard = {
    init: init, pausePromo: pausePromo, setDemoMode: setDemoMode, demoSeed: demoSeed,
    saveRecords: saveRecords,
    loadLeaderboard: loadLeaderboard,
    saveLeaderboard: saveLeaderboard,
    renderLeaderboard: renderLeaderboard,
    openLeaderboard: openLeaderboard,
    closeLeaderboard: closeLeaderboard,
    lbMatches: lbMatches, lbRaw: lbRaw, lbPut: lbPut, lbPutNow: lbPutNow,
    lbFetch: lbFetch, lbFetchJSON: lbFetchJSON, LB_URL: LB_URL, // sketch-board.js 也用
    lbSubmit: lbSubmit,
    lbSubmitLeave: lbSubmitLeave,
    confirmLeavePenalty: confirmLeavePenalty,
    closeLeaveConfirm: closeLeaveConfirm,
    lbMyName: lbMyName,
    lbPromoWatch: lbPromoWatch,
    showLbPromo: showLbPromo,
    renderLb: renderLb,
    bindLbUI: bindLbUI,
    lbScoreMahjongHand: lbScoreMahjongHand,
    lbSeatBecameHuman: lbSeatBecameHuman,
    recordMatch: recordMatch,
    renderRecords: renderRecords,
    openRecords: openRecords,
    closeRecords: closeRecords
  };
})(window);
