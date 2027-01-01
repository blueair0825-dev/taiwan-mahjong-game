/* 吹牛骰子 bluff.js — 畫面：喊、抓、開骰子、房間。規則在 bluff-engine.js，房間在 bluff-net.js */
(function () {
  'use strict';
  var E = window.BluffEngine, NET = window.BluffNet, BR = window.__bluffBridge;
  if (!E || !NET || !BR) return;
  var N = NET.state, PREF = 'catmj-bluff-pref', LV = { easy: '簡單', normal: '普通', hard: '厲害' }, OPEN = 900;
  var S = { active: false, page: '', panel: false, q: 0, f: 0, key: '', opened: 0, seen: '' };
  var PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function $(id) { return document.getElementById(id); }
  function pref() { var p; try { p = JSON.parse(localStorage.getItem(PREF)); } catch (e) {} p = p || {}; return { ai: Math.max(1, Math.min(7, Math.floor(p.ai) || 3)), per: E.normPer(p.per), level: E.normLevel(p.level) }; }
  function setPref(o) { try { localStorage.setItem(PREF, JSON.stringify(Object.assign(pref(), o))); } catch (e) {} }
  function die(v, cls) { // 自己畫，不用字型裡的骰子，每支手機都一樣
    if (!v) return '<span class="bl-die hid" aria-label="蓋著">?</span>';
    return '<span class="bl-die ' + (v === 1 ? 'one ' : '') + (cls || '') + '" role="img" aria-label="' + v + ' 點"><svg viewBox="0 0 30 30">' +
      PIPS[v].map(function (p) { return '<circle cx="' + (7 + p % 3 * 8) + '" cy="' + (7 + Math.floor(p / 3) * 8) + '" r="' + (v === 1 ? 5 : 3) + '"/>'; }).join('') + '</svg></span>';
  }
  function name(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function hits(d, f) { return d.filter(function (x) { return x === 1 || x === f; }).length; }
  function myDice() { return N.me >= 0 && N.dice && N.dice[N.me] || null; }
  function myTurn() { return N.phase === 'playing' && N.v && N.v.phase === 'bid' && N.v.turn === N.me && N.v.left[N.me] > 0 && !NET.auto(); }

  /* ---------- 牌桌 ---------- */
  function draw() {
    var v = N.v, box = $('bluff'); if (!v || !S.active) return;
    var key = [N.round, v.hand, v.phase].join(), show = v.phase !== 'bid', n = v.n;
    if (key !== S.key) { S.key = key; clearInterval(S.openTimer); S.opened = show && v.phase === 'show' ? 0 : 99; if (v.phase === 'show') openUp(); if (v.phase === 'bid') { S.pick = ''; BR.sfx('b2-deal'); } }
    var order = openOrder(), done = S.opened > order.length;
    box.dataset.mode = show ? 'show' : 'bid'; box.dataset.n = n > 6 ? 'many' : n > 4 ? 'some' : 'few';
    $('bl-seats').innerHTML = N.who.map(function (w, i) {
      var dead = !v.left[i] && !(show && v.show && v.show.loser === i), last = v.hist.filter(function (h) { return h[0] === i; }).pop(), at = order.indexOf(i), open = show && at >= 0 && at < S.opened;
      var peek = !show && N.me >= 0 && !v.left[N.me] && N.dice && N.dice[i], ds = open ? v.dice[i] : peek ? N.dice[i] : null, f = v.show ? v.show.f : v.bid ? v.bid.f : 0;
      return '<div class="bl-seat' + (i === N.me ? ' me' : '') + (N.mode !== 'solo' && w.id === N.hostId || !dead && NET.off(i) ? ' boss' : '') + (!show && v.turn === i ? ' turn' : '') + (peek ? ' open' : '') + (dead ? ' dead' : '') + (done && v.show && v.show.loser === i ? ' lose' : '') + '">' +
        '<span class="bl-who">' + BR.hostAvatar(BR.avatarSVG(w.avatar, 34, w.name), N.mode !== 'solo' && w.id === N.hostId, !dead && NET.off(i)) + '<b>' + (i === N.me ? '我' : BR.esc(w.name)) + '</b><small>' + (dead ? '出局' : '剩 ' + v.left[i] + ' 顆') + '</small></span>' +
        (show || peek ? '<span class="bl-row">' + (dead ? '' : ds ? ds.map(function (d) { return die(d, f && (d === 1 || d === f) ? 'hit' : ''); }).join('') : (v.dice || [])[i].map(function () { return die(0); }).join('')) + '</span>' :
          last ? '<em>' + last[1] + ' 個 ' + last[2] + '</em>' : '') + '</div>';
    }).join('');
    var h = '';
    if (show && v.show) {
      var s = v.show, c = 0; order.slice(0, S.opened).forEach(function (i) { c += hits(v.dice[i], s.f); });
      h = '<p>' + name(s.by) + ' 抓 ' + name(s.p) + '</p><div class="bl-bid">' + s.q + ' 個 ' + die(s.f) + '</div>' + (!done ? '<p class="bl-count">數到 <b>' + c + '</b> 個…</p>' :
        '<p class="bl-count ' + (s.hit ? 'bad' : 'good') + '">' + (s.hit ? '只有 <b>' + s.count + '</b> 個，抓到了！' : '真的有 <b>' + s.count + '</b> 個！沒唬人') + '</p><p class="bl-lose">' + name(s.loser) + (v.left[s.loser] ? '少一顆，剩 ' + v.left[s.loser] + ' 顆' : '出局了') + '</p>');
    } else h = '<p>全部 ' + E.total(v) + ' 顆，' + (v.bid ? name(v.bid.p) + '喊：至少有' : name(v.turn) + '先喊') + '</p>' + (v.bid ? '<div class="bl-bid">' + v.bid.q + ' 個 ' + die(v.bid.f) + '</div>' : '<div class="bl-bid none">還沒有人喊</div>');
    $('bl-mid').innerHTML = h; mine(show, done); clock();
  }
  function openOrder() { // 誰先開：被抓的人最後，比較刺激
    var v = N.v, s = v.show, a = []; if (!s) return a;
    N.who.forEach(function (w, i) { if (v.dice && v.dice[i].length && i !== s.p) a.push(i); }); a.push(s.p); return a;
  }
  function openUp() {
    var late = N.due ? 900 * openOrder().length + 5000 - NET.left() : 0; // 中途進來：前面的直接開好
    S.opened = Math.max(0, Math.floor(late / OPEN)); BR.sfx('b2-pass');
    S.openTimer = setInterval(function () {
      if (!S.active || !N.v || N.v.phase !== 'show') { clearInterval(S.openTimer); return; }
      S.opened++; var n = openOrder().length;
      if (S.opened > n) { clearInterval(S.openTimer); var s = N.v.show; BR.sfx(s.loser === N.me ? 'b2-lose' : 'st-ten'); } else BR.sfx('discard');
      draw();
    }, OPEN);
  }
  function mine(show, done) {
    var v = N.v, d = myDice(), turn = myTurn(), alive = N.me >= 0 && v.left[N.me] > 0, auto = NET.auto(), total = E.total(v), foot = '';
    $('bl-mine').classList.toggle('hidden', show || !alive); $('bl-pad').classList.toggle('hidden', !turn); $('bl-auto').classList.toggle('hidden', !auto || show);
    if (turn && S.pick !== v.ply + '') { // 輪到我：先幫忙放好一個比較大的
      S.pick = v.ply + ''; var b = E.minBid(v); S.f = v.bid ? v.bid.f : most(d); S.q = v.bid ? v.bid.q + 1 : Math.max(1, Math.round(total / 3)); if (!E.legal(v, S.q, S.f) && b) { S.q = b.q; S.f = b.f; }
      BR.sfx('turn-mine');
    }
    if (!show && alive) {
      var f = turn ? S.f : v.bid ? v.bid.f : 0;
      $('bl-mine').innerHTML = '<div class="bl-row">' + (d ? d.map(function (x) { return die(x, f && (x === 1 || x === f) ? 'hit' : ''); }).join('') : '發骰子中…') + '</div><small>' + (d && f ? '我有 ' + hits(d, f) + ' 個 ' + f + (d.indexOf(1) >= 0 ? '（1 點也算）' : '') : '我的骰子，別人看不到') + '</small>';
    }
    if (turn) {
      $('bl-q').textContent = S.q + ' 個';
      $('bl-faces').innerHTML = [2, 3, 4, 5, 6].map(function (x) { return '<button type="button" data-f="' + x + '" aria-label="' + x + ' 點" aria-pressed="' + (x === S.f) + '">' + die(x) + '</button>'; }).join('');
      var ok = E.legal(v, S.q, S.f), top = !E.minBid(v); $('bl-say').textContent = top ? '不能再喊大了' : ok ? '喊 ' + S.q + ' 個 ' + S.f : '要喊得比 ' + v.bid.q + ' 個 ' + v.bid.f + ' 大'; $('bl-say').classList.toggle('no', !ok);
      $('bl-call').classList.toggle('hidden', !v.bid);
    }
    if (N.lost) foot = BR.lostText(N.lost); else if (N.sent && Date.now() - N.sent < 3000) foot = '送出中…';
    else if (show) foot = '';
    else if (turn || auto) foot = ''; else if (NET.off(v.turn) === 2) { foot = name(v.turn) + ' 斷線了，等他回來…'; }
    else foot = (alive ? '' : N.me < 0 ? '👀 觀戰中・' : '你出局了，看得到大家的骰子・') + '等 ' + name(v.turn) + ' ' + (BR.paceThink ? BR.paceThink() : '思考中') + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('bluff/' + N.round + '/' + v.hand + '/' + v.ply + '/' + v.turn) : 0) + ' 秒';
    $('bl-foot').textContent = foot.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"); $('bl-foot').classList.toggle('hidden', !foot); $('bl-foot').classList.toggle('room-lost', !!N.lost);
    $('bl-next').classList.toggle('hidden', !(show && done && v.phase === 'show' && NET.boss()));
  }
  function most(d) { var b = 6, n = -1; if (d) for (var f = 6; f > 1; f--) { var c = d.filter(function (x) { return x === f; }).length; if (c > n) { n = c; b = f; } } return b; }
  function clock() {
    var t = Math.ceil(NET.left() / 1000), on = N.phase === 'playing' && N.v && N.v.phase === 'bid' && t > 0;
    $('bl-time').textContent = on ? t : ''; $('bl-time').classList.toggle('low', on && t <= 10);
    if (on && myTurn() && (t === 8 || t === 3) && S.beep !== N.v.ply + '/' + t) { S.beep = N.v.ply + '/' + t; BR.sfx('turn-mine'); }
  }
  function step(n) { var t = E.total(N.v); S.q = Math.max(1, Math.min(t, S.q + n)); BR.sfx('click'); draw(); }
  function say() {
    if (!myTurn()) return; if (!E.legal(N.v, S.q, S.f)) { BR.sfx('b2-pass'); BR.toast('要喊得比上一個大：個數多一點，或點數大一點'); return; }
    BR.sfx('b2-select'); NET.act('bid', { q: S.q, f: S.f }); draw();
  }
  function grab() { if (!myTurn() || !N.v.bid) return; NET.act('call'); draw(); }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-bluff'); $('bl-voice-home').appendChild(bar);
    $('bl-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('bl-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    $('bl-panel').classList.remove('hidden'); S.panel = true;
  }
  function hidePanel() { $('bl-voice-home').appendChild($('voice-bar-bluff')); $('bl-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function choices(kind, now, list) { return '<div class="st-choices bl-c' + list.length + '">' + list.map(function (o) { return '<button data-bl="' + kind + '" data-v="' + o[0] + '" aria-pressed="' + (String(now) === String(o[0])) + '">' + o[1] + '</button>'; }).join('') + '</div>'; }
  function perHTML(per) { return '<b>骰子</b>' + choices('per', per, [[5, '一般 5 顆'], [3, '快速 3 顆']]); }
  function aiHTML(n, min, max) { return '<b>電腦</b><div class="bl-num"><button data-bl="ai" data-v="-1"' + (n <= min ? ' disabled' : '') + ' aria-label="少一個電腦">−</button><span>' + n + ' 個</span><button data-bl="ai" data-v="1"' + (n >= max ? ' disabled' : '') + ' aria-label="多一個電腦">+</button></div>'; }
  var SUB = '<div class="st-sub"><button data-bl="help">玩法說明</button><button data-bl="avatar">換人物</button></div><div class="st-sub"><button data-bl="hall">回大廳</button></div>';
  function showReady() {
    S.page = 'ready'; var p = pref(); blank();
    showPanel('<h2>吹牛骰子</h2>' + (NET.saved() ? '<button class="btn btn-mint" data-bl="resume-net">▶ 回到剛剛的連線房間</button>' : '') + (NET.saved(true) ? '<button class="btn btn-blue" data-bl="resume">▶ 繼續上一局</button>' : '') +
      '<button class="btn btn-pink btn-solo" data-bl="setup">單人遊玩</button><button class="btn btn-mint btn-multi" data-bl="rooms">多人遊玩</button>' + SUB);
  }
  function showSetup() {
    S.page = 'setup'; var p = pref();
    showPanel('<h2>跟電腦玩</h2><div class="bl-set">' + aiHTML(p.ai, 1, 7) + perHTML(p.per) + '<b>厲害</b>' + choices('level', p.level, Object.keys(LV).map(function (k) { return [k, LV[k]]; })) + '</div><button class="btn btn-pink" data-bl="solo">開始</button><div class="st-sub"><button data-bl="ready">返回</button></div>');
  }
  function help(back) {
    showPanel('<h2>玩法說明</h2><div class="st-help bl-help"><p>每人蓋著骰子，只看得到<b>自己的</b>。輪流喊「全部人加起來，<b>至少有幾個幾</b>」。</p>' +
      '<p><b>越喊越大：</b>個數變多，點數隨便選；個數一樣，點數要變大。</p><p><b>1 點是百搭</b>，可以當任何數字，所以只喊 2～6。</p>' +
      '<p><b>抓：</b>輪到你，不信上一個人就按「抓」，大家開骰子。不夠，喊的人少一顆；夠或剛好，抓的人少一顆。</p>' +
      '<p>輸的人下一輪先喊。骰子沒了就出局，<b>最後留下的人贏</b>。</p><p><b>30 秒</b>沒按會自動喊最小的。出局的人看得到大家的骰子，不要爆料喔！</p><p><b>要暫時離開：</b>選單按「開啟代打」，電腦會幫你玩；回來按「換我玩」就接手。</p></div><button class="btn btn-pink" data-bl="' + back + '">知道了</button>');
  }
  function menu() {
    if (N.phase !== 'playing') return; S.page = 'menu';
    var net = N.mode !== 'solo', play = N.me >= 0;
    showPanel('<h2>選單</h2>' + BR.hostLine(N) + '<button class="btn btn-pink" data-bl="close">繼續玩</button>' + (NET.canAuto() ? '<button class="btn btn-mint" data-bl="auto">' + (NET.auto() ? '🤖 取消代打（換我玩）' : '🤖 開啟代打') + '</button>' : '') + (net ? '<div class="st-voice"></div>' : '') +
      '<div class="st-sub"><button data-bl="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-bl="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div><div class="st-sub"><button data-bl="help">玩法說明</button>' + (NET.isHost() ? '<button data-bl="stop">結束這一局</button>' : '') + '</div>' +
      '<div class="st-sub"><button data-bl="hall">' + (!net ? '離開（下次可以繼續）' : NET.isHost() ? (BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間') : play ? '離開（電腦代打）' : '離開房間') + '</button></div>'); BR.updateVoiceUI();
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>2～8 個人，人不夠可以加電腦。</p><div class="st-rooms">' + (list.length ? list.map(function (r) {
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button data-bl="join" data-room="' + BR.esc(r.roomId) + '"' + (r.humans >= 8 ? ' disabled' : '') + '>' + (r.humans >= 8 ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button class="btn btn-mint" data-bl="create">開新房間</button><div class="st-sub"><button data-bl="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-bluff-meta'); if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    return '<div class="st-seats bl-list">' + N.seats.map(function (s) { var n = N.wins[s.id];
      return '<div class="' + (s.on ? '' : 'off') + '">' + BR.hostAvatar(BR.avatarSVG(s.avatar, 38, s.name), s.id === N.hostId) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + (n ? '・贏 ' + n + ' 局' : '') + '</small></div>'; }).join('') +
      (N.ai ? '<div><i>🤖</i><span>電腦</span><small>' + N.ai + ' 個</small></div>' : '') + (N.seats.length + N.ai < 2 ? '<div class="empty"><span>空位</span></div>' : '') + '</div>';
  }
  function startHTML(text) {
    var n = N.seats.filter(function (s) { return s.on; }).length + N.ai;
    if (!NET.isHost()) return '<p class="st-wait">' + (!N.joined ? '正在進房間…' : (N.per === 3 ? '快速 3 顆' : '一般 5 顆') + '・' + (N.lost ? BR.lostText(N.lost) : '等房主按開始')) + '</p>';
    return '<div class="bl-set">' + aiHTML(N.ai, 0, 8 - N.seats.length) + perHTML(N.per) + '</div><button class="btn btn-pink" data-bl="net-start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? '等家人進來' : text) + '</button>' + BR.awakeHint();
  }
  function roomSub(over) { return '<div class="st-voice"></div><div class="st-sub"><button data-bl="invite">🤖 邀請 Muse</button>' + (over ? '<button data-bl="peek">看骰子</button>' : '<button data-bl="help">玩法說明</button><button data-bl="avatar">換人物</button>') + '<button data-bl="hall">離開房間</button></div>'; }

  /* 邀請 Muse：跟其他 8 款同一套。提示詞帶遊戲、房主、房間名稱、快速/認真模式。 */
  function inviteText() {
    var host = N.seats.filter(function (x) { return x.id === N.hostId; })[0];
    var hostName = host ? host.name : String(N.roomName || '').replace(/的房間$/, '');
    var pace = BR.invitePace ? BR.invitePace() : 'fast';
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：吹牛骰子\n房主：' + hostName + '\n房間名稱：' + N.roomName + '\n' +
      '陪玩速度：' + (pace === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game dice --room-name "' + N.roomName + '" --host-name "' + hostName + '" --pace ' + pace + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的自己骰子、目前喊價與預算機率，自己決定喊（cmd bid <幾個> <幾點>，例如 cmd bid 7 5）或抓（cmd call）。細節看 tools/muse-player/DICE.md。\n' +
      '4. 每一步自己想，不要把你的骰子告訴別人，也不要偷看別人的骰子。1 點是百搭，只喊 2～6。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>' +
      (BR.paceHTML ? BR.paceHTML() : '') +
      '<textarea id="bl-invite-text" class="bl-invite-text" readonly aria-label="邀請 Muse 的提示詞" style="width:100%;min-height:150px"></textarea>' +
      '<p id="bl-invite-note"></p>' +
      '<button class="btn btn-pink" data-bl="copy-invite">複製提示詞</button>' +
      '<div class="st-sub"><button data-bl="invite-back">回到房間</button></div>');
    $('bl-invite-text').value = inviteText();
    if (BR.bindPace) BR.bindPace(function () { $('bl-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('bl-invite-text'), note = $('bl-invite-note'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; BR.toast('提示詞複製好了'); if (BR.inviteWait) BR.inviteWait(note, function () { return N.seats.map(function (x) { return x.id; }); }); else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function showRoom() { if (BR.seatWatch) BR.seatWatch(N.seats); S.page = 'room'; blank(); showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + roomSub()); BR.updateVoiceUI(); }
  function showOver() {
    var v = N.v, w = N.who[v.winner], net = N.mode !== 'solo', rows; if (!w) return; S.page = 'over';
    rows = [v.winner].concat(v.out.slice().reverse()).map(function (i, k) { var s = (v.stats || [])[i] || {}; return '<div' + (i === N.me ? ' class="me"' : '') + '><i>' + (k + 1) + '</i>' + BR.avatarSVG(N.who[i].avatar, 32, N.who[i].name) + '<span>' + name(i) + '</span><small>抓中 ' + (s.hits || 0) + '/' + (s.calls || 0) + '・唬過 ' + (s.bluffs || 0) + '</small></div>'; }).join('');
    showPanel('<h2>' + (v.winner === N.me ? '🎉 你贏了！' : '🏆 ' + BR.esc(w.name) + ' 贏了') + '</h2><div class="st-rank bl-rank">' + rows + '</div>' + (net ? startHTML('再玩一局') + roomSub(true) :
      '<button class="btn btn-pink" data-bl="solo">再玩一局</button><div class="st-sub"><button data-bl="peek">看骰子</button><button data-bl="setup">改設定</button></div><div class="st-sub"><button data-bl="hall">回大廳</button></div>'));
    if (net) BR.updateVoiceUI();
  }
  function blank() { if (N.v && N.mode) return; ['bl-seats', 'bl-mid', 'bl-mine', 'bl-time'].forEach(function (i) { $(i).innerHTML = ''; }); ['bl-pad', 'bl-auto', 'bl-next', 'bl-foot'].forEach(function (i) { $(i).classList.add('hidden'); }); S.key = ''; }
  function onNet(why) {
    if (!S.active || !N.mode) return;
    if (why === 'closed') { NET.leave(); showReady(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    if (N.phase === 'room') { if (S.page !== 'help' && S.page !== 'avatar' && S.page !== 'invite') showRoom(); S.over = ''; return; }
    if (N.phase === 'playing') { S.over = ''; if (S.round !== N.round || (S.page && S.page !== 'menu' && S.page !== 'help' && S.page !== 'invite')) { S.round = N.round; S.key = ''; hidePanel(); } draw(); return; }
    draw(); var id = N.round + ''; // 結束：最後的骰子已經開完了，直接看結果
    if (S.over !== id) { S.over = id; BR.sfx(N.v.winner === N.me ? 'b2-win' : 'st-ten'); showOver(); } else if (S.page === 'over') showOver();
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() { S.active = true; BR.showScreen('bluff'); NET.leave(true); S.over = ''; S.round = 0; S.key = ''; showReady(); }
  function leave() { clearInterval(S.openTimer); NET.leave(true); hidePanel(); blank(); S.active = false; BR.backToHall(); }
  function onAvatarChange() { if (S.active && N.mode) NET.updateMe(); }
  function onPanel(b) {
    var a = b.dataset.bl, v = b.dataset.v, room = N.mode === 'host';
    if (a === 'avatar') { BR.openAvatarPicker(); return; }
    if (a === 'music') { BR.toggleMusic(); menu(); return; } if (a === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'per') { if (room) NET.setRoom({ per: v }); else { setPref({ per: v }); showSetup(); } }
    else if (a === 'ai') { if (room) NET.setRoom({ ai: N.ai + Number(v) }); else { setPref({ ai: pref().ai + Number(v) }); showSetup(); } }
    else if (a === 'level') { setPref({ level: v }); showSetup(); }
    else if (a === 'setup') { NET.leave(true); showSetup(); }
    else if (a === 'solo') { var p = pref(); NET.leave(true); S.round = 0; S.over = ''; NET.solo(p.ai, p.per, p.level); }
    else if (a === 'resume') { S.round = 0; if (!NET.resume(true)) showReady(); }
    else if (a === 'resume-net') { S.round = 0; if (!NET.resume()) showReady(); }
    else if (a === 'rooms') { S.roomSig = ''; showRooms(); }
    else if (a === 'create') { NET.forget(); S.round = 0; NET.create(); }
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { S.round = 0; NET.join(r); } }
    else if (a === 'net-start') NET.start();
    else if (a === 'invite') showInvite();
    else if (a === 'copy-invite') copyInvite(b);
    else if (a === 'invite-back') { if (N.phase === 'over') showOver(); else showRoom(); }
    else if (a === 'close') hidePanel();
    else if (a === 'auto') { hidePanel(); NET.setAuto(!NET.auto()); }
    else if (a === 'peek') { hidePanel(); draw(); $('bl-next').classList.remove('hidden'); $('bl-next').textContent = '看結果'; }
    else if (a === 'ready') showReady(); else if (a === 'menu') menu(); else if (a === 'room') showRoom();
    else if (a === 'help') { var from = S.page; S.page = 'help'; help(from === 'menu' ? 'menu' : N.mode ? 'room' : 'ready'); }
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && N.mode !== 'solo' && N.phase === 'playing' && (N.me >= 0 || room) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '不算輸贏，再按一次' : room ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次'; return; }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function bind() {
    $('btn-enter-bluff').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('bl-menu').addEventListener('click', function () { BR.sfx('click'); if (N.phase === 'over') showOver(); else menu(); });
    $('bl-less').addEventListener('click', function () { step(-1); }); $('bl-more').addEventListener('click', function () { step(1); });
    $('bl-faces').addEventListener('click', function (e) { var b = e.target.closest('[data-f]'); if (b) { S.f = Number(b.dataset.f); BR.sfx('click'); draw(); } });
    $('bl-say').addEventListener('click', function () { BR.ensureAudio(); say(); }); $('bl-call').addEventListener('click', function () { BR.ensureAudio(); grab(); });
    $('bl-next').addEventListener('click', function () { BR.sfx('click'); if (N.phase === 'over') { $('bl-next').textContent = '下一輪 ▶'; showOver(); } else NET.skip(); });
    $('bl-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-bl]'); if (b) onPanel(b); });
    setInterval(function () { if (S.active && N.phase === 'playing') clock(); }, 250);
    setInterval(function () { if (!N.mode) onRooms(); }, 2000);
    $('bl-auto').querySelector('button').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); NET.setAuto(false); });
    N.onChange = onNet; N.onRooms = onRooms;
  }
  bind();
  window.Bluff = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { bl: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { bl: same ? 'resume-net' : 'create' } }); }, onAvatarChange: onAvatarChange, debug: function () { return S; } };
})();
