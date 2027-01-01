/* 十一點半 eleven.js — 畫面：圓桌、押注、咪牌、一家一家算輸贏、房間。規則在 eleven-engine.js，房間在 eleven-net.js，咪牌動畫在 eleven-peek.js，牌面在 poker-cards.js */
(function () {
  'use strict';
  var E = window.ElevenEngine, NET = window.ElevenNet, PK = window.ElevenPeek, PC = window.PokerCards, BR = window.__elevenBridge;
  if (!E || !NET || !PK || !PC || !BR) return;
  var N = NET.state, PREF = 'catmj-eleven-pref', KIND = { bust: '爆掉', five: '過五關！', top: '11 點半！' }, COUNT = 650;
  var AT = { 2: ['me', 'T'], 3: ['me', 'L', 'R'], 4: ['me', 'L', 'T', 'R'], 5: ['me', 'LL', 'LU', 'RU', 'RL'], 6: ['me', 'LL', 'LU', 'T', 'RU', 'RL'] };
  var S = { active: false, page: '', panel: false, key: '', lens: [], html: {}, count: 0, lock: 0, btn: '', roomSig: '' };
  function $(id) { return document.getElementById(id); }
  function pref() { var p; try { p = JSON.parse(localStorage.getItem(PREF)); } catch (e) {} return { ai: Math.max(1, Math.min(3, Math.floor(p && p.ai) || 3)) }; }
  function setPref(o) { try { localStorage.setItem(PREF, JSON.stringify(Object.assign(pref(), o))); } catch (e) {} }
  function name(i) { return i === N.me ? '你' : (N.who[i] || {}).name || ''; }
  function solo() { return N.mode === 'solo'; }
  function put(id, html) { if (S.html[id] === html) return; S.html[id] = html; $(id).innerHTML = html; }

  /* ---------- 牌桌 ---------- */
  function order(v) { var a = [], i; for (i = 1; i <= v.n; i++) a.push((v.dealer + i) % v.n); return a; } // 莊家最後
  function counted(i) { return order(N.v).indexOf(i) < S.count; }
  function cards(i) { // 我看得到的牌：自己的暗牌自己知道；算輸贏時一家一家翻
    var v = N.v, h = v.hands[i].slice(); if (!h.length) return h;
    if (i === N.me && N.mine && N.mine.a >= 0) h[0] = N.mine.a;
    else if (v.phase === 'over' && i !== N.me && i !== v.dealer && !counted(i) && E.kind(h) !== 'bust') h[0] = -1;
    return h;
  }
  function handHTML(i) {
    var h = cards(i), hide = PK.seat() === i && N.v.pend !== i, n = h.length; // 正在飛回來的那張先留位置
    return h.map(function (c, k) { return hide && k === n - 1 ? '<span class="pk-card slot"></span>' : c < 0 ? '<span class="pk-card back" role="img" aria-label="暗牌"></span>' : PC.html(E.cardOf(c)); }).join('') + (N.v.pend === i ? '<span class="pk-card slot"></span>' : '');
  }
  function score(i) {
    var v = N.v, h = cards(i), hide = PK.seat() === i && v.pend !== i, k; if (!h.length) return ''; if (hide) return i === N.me && h.length > 1 ? E.text(E.points(h.slice(0, -1))) : '';
    if (v.pend === i && i !== N.me) return '咪牌中…'; if (h[0] < 0) return E.kind(h.slice(1)) === 'five' || h.length >= E.FIVE ? '過五關！' : v.done[i] ? '停牌' : '';
    k = E.kind(h); return k === 'bust' ? '爆掉 ' + E.text(E.points(h)) : k ? KIND[k] : E.text(E.points(h));
  }
  function tag(i) {
    var v = N.v, r = v.results && v.results[i];
    if (r && counted(i)) return ['<i class="' + (r.chips > 0 ? 'win' : r.chips < 0 ? 'lose' : '') + '">' + (r.chips > 0 ? '+' : '') + r.chips + '</i>'];
    if (v.phase === 'bet' && i !== v.dealer && !v.bets[i]) return ['<i>' + (i === N.me ? '想押多少…' : '押注中') + '</i>']; // 旁邊的位置窄，字要短
    return [i === v.dealer ? '<i>當莊</i>' : '<i>押 ' + v.bets[i] + '</i>'];
  }
  function seatHTML(i, at) {
    var v = N.v, w = N.who[i], me = i === N.me, king = !solo() && w.id === N.hostId, off = NET.off(i), av = BR.hostAvatar(BR.avatarSVG(w.avatar, 48, w.name), king, off), tags = (av.match(/host-tag/g) || []).length, money = v.money[i] - (v.results && !counted(i) ? v.results[i].chips : 0);
    return '<div class="ev-who"><span class="ev-av' + (tags ? ' tags t' + tags : '') + '">' + av + (i === v.dealer ? '<em>莊</em>' : '') + '</span><span class="ev-id"><b>' + (me ? '我' : BR.esc(w.name)) + '</b><small class="ev-chip">$' + money + '</small>' + tag(i)[0] + '</span></div>' +
      '<div class="ev-hand" data-n="' + (v.hands[i].length + (v.pend === i ? 1 : 0)) + '">' + handHTML(i) + '<u class="' + (/爆/.test(score(i)) ? 'bad' : '') + '">' + score(i) + '</u></div>';
  }
  /* 直拿時每一家放多高（單位是 --k）：[最少要多高, {座位: 高度}, 牌堆高度]，多的空間平均分在中間。矮的螢幕改用 SHORT */
  var TALL = { 2: [392, {}, 152, 1], 3: [378, { L: 86 }, 4, 0], 4: [526, { L: 146 }, 283, 2], 5: [394, { LU: 0, LL: 122 }, 82, 1], 6: [540, { LU: 144, LL: 263 }, 210, 1] },
    SHORT = { 4: [410, { L: 112 }, 156, 1], 6: [456, { LU: 104, LL: 226 }, 172, 1] };
  function layout() {
    var a = $('ev-area'), n = N.v.n, W = a.clientWidth, H = a.clientHeight, side = innerWidth > innerHeight, k = 0, e = 0, t = TALL[n], sh; if (!W) return;
    function fit(x) { return Math.min(1.9, W / 372, H / x[0]); }
    if (!side) { if (SHORT[n] && fit(t) < fit(SHORT[n]) * 0.88) { t = SHORT[n]; sh = true; } k = fit(t); e = (H - t[0] * k) / 3; }
    a.classList.toggle('short', !!sh);
    a.classList.toggle('tiny', (side ? Math.min(1.7, innerWidth * 0.00119, innerHeight * 0.00262) : k) < 1); // 自己和對面放兩排牌子時，頭像剩不到 15px
    $('eleven').style.setProperty('--k', side ? '' : k + 'px');
    [].forEach.call($('ev-seats').children, function (s) { var p = s.className.split(' ')[1].replace(/^R/, 'L'), y = t[1][p], i = Object.keys(t[1]).indexOf(p); s.style.top = side || y == null ? '' : y * k + e * (i + 1) + 'px'; });
    document.querySelector('.ev-mid').style.top = side ? '' : t[2] * k + e * (t[3] + (n === 2 ? 0.5 : 0)) + 'px';
    if (!side) squeeze('.LU', '.LL'), squeeze('.RU', '.RL');
  }
  function squeeze(up, low) { // 旁邊上下兩家：上面那家有牌子會變高，碰到下面那家就把頭像縮小，剩太小就只留牌子
    var a = document.querySelector('#ev-seats ' + up), b = document.querySelector('#ev-seats ' + low), v = a && a.querySelector('.ev-av.tags'), f, over; if (!v || !b) return;
    v.style.removeProperty('--av'); v.classList.remove('noface'); over = a.querySelector('.ev-who').getBoundingClientRect().bottom - b.getBoundingClientRect().top + 1; if (over <= 0) return;
    f = v.querySelector('.avatar').getBoundingClientRect().width - over; if (f < 15) v.classList.add('noface'); else v.style.setProperty('--av', f + 'px');
  }
  function draw() {
    if (BR.seatWatch && N.seats) BR.seatWatch(N.seats);
    var v = N.v; if (!v || !S.active) return;
    track(); var base = N.me < 0 ? 0 : N.me, at = AT[v.n], box = $('ev-seats');
    if (S.seats !== v.n + '/' + base + '/' + N.round) { S.seats = v.n + '/' + base + '/' + N.round; box.innerHTML = ''; S.html = {}; N.who.forEach(function (w, i) { var d = document.createElement('div'); d.id = 'ev-seat-' + i; box.appendChild(d); }); $('ev-area').dataset.n = v.n; }
    N.who.forEach(function (w, i) { var p = at[(i - base + v.n) % v.n]; put('ev-seat-' + i, seatHTML(i, p)); $('ev-seat-' + i).className = 'ev-seat ' + p + (p === 'me' ? '' : ' other') + (v.turn === i || (v.phase === 'bet' && i !== v.dealer && !v.bets[i]) ? ' turn' : ''); });
    $('ev-round').textContent = '第 ' + N.round + ' 局'; $('ev-left').textContent = '剩 ' + v.left + ' 張'; $('ev-deck').classList.toggle('empty', !v.left);
    document.querySelector('.ev-mid').style.visibility = ''; layout(); foot(); clock(); PK.size();
  }
  /* 跟上一次的畫面比：誰要咪牌、誰翻開了、這局算到誰 */
  function track() {
    var v = N.v, key = N.round + '', p = v.pend;
    if (S.key !== key) { S.key = key; S.lens = v.hands.map(function (h) { return h.length; }); S.count = 0; S.peek = ''; S.pop = ''; clearInterval(S.counter); S.counter = 0; PK.clear(); if (S.page === 'rank') hidePanel(); if (v.phase === 'bet' && v.dealer !== N.me && N.me >= 0) BR.sfx('turn-mine'); }
    v.hands.forEach(function (h, i) {
      var was = S.lens[i]; if (h.length === was) return; S.lens[i] = h.length; if (h.length < 2) { if (i === 0) BR.sfx('b2-deal'); return; }
      if (PK.seat() === i && !PK.opened()) PK.show(h[h.length - 1]); if (PK.seat() !== i) landed(i);
    });
    var tagp = p < 0 ? '' : N.round + '/' + p + '/' + v.hands[p].length;
    if (tagp && tagp !== S.peek) {
      if (p === N.me && (!N.mine || N.mine.c < 0)) return; // 我的牌還沒送到
      S.peek = tagp; setTimeout(function () { if (S.active && N.v && N.v.pend === p && S.peek === tagp) lift(p); }, 0); // 等這次畫完，才量得到位置
    } else if (!tagp && PK.busy() && !PK.opened() && PK.seat() >= 0 && v.phase !== 'play') PK.clear();
    if (v.phase === 'over' && !S.counter && S.count < v.n) countUp();
    if (v.turn === N.me && v.phase === 'play' && S.mine !== N.round) { S.mine = N.round; BR.sfx('turn-mine'); }
  }
  function slot(i) { return function () { var a = document.querySelectorAll('#ev-seat-' + i + ' .pk-card'); return a[a.length - 1]; }; }
  function lift(p) {
    var o = { seat: p, slot: slot(p), done: function () { draw(); landed(p); } };
    if (p !== N.me) { PK.watch(o); return; }
    o.card = N.mine.c; o.from = $('ev-deck'); o.onOpen = function () { BR.sfx('b2-select'); if (N.v && N.v.pend === p) NET.act('open'); }; BR.sfx('heartbeat'); PK.mine(o);
  }
  function landed(i) { // 牌放好了：爆掉、過五關、11 點半跳大字
    var v = N.v; if (!v || !v.hands[i]) return; var h = v.hands[i].slice(), k; if (i === N.me && N.mine) h[0] = N.mine.a;
    k = h[0] < 0 ? (h.length >= E.FIVE ? 'five' : '') : E.kind(h); var id = N.round + '/' + i; if (!k || S.pop === id) return; S.pop = id;
    var el = $('ev-pop'); el.textContent = (i === N.me ? '' : name(i) + ' ') + (k === 'bust' ? '爆掉了' : KIND[k]); el.className = 'ev-pop ' + k; void el.offsetWidth; el.classList.add('go'); BR.sfx(k === 'bust' ? 'b2-lose' : k === 'five' ? 'firework' : 'st-ten');
  }
  function countUp() { // 一家一家算
    S.counter = setInterval(function () {
      if (!S.active || !N.v || N.v.phase !== 'over') { clearInterval(S.counter); S.counter = 0; return; } if (PK.busy()) return;
      var i = order(N.v)[S.count++], done = S.count >= N.v.n, r = N.v.results[i];
      if (done) { clearInterval(S.counter); S.counter = -1; var m = N.me >= 0 && N.v.results[N.me]; BR.sfx(m && m.chips > 0 ? 'b2-win' : 'st-tick'); } else BR.sfx(i === N.me ? (r.chips > 0 ? 'st-ten' : 'b2-pass') : 'st-tick');
      draw(); if (done && N.rank) setTimeout(function () { if (S.active && N.rank && N.v && N.v.phase === 'over' && !S.panel) showRank(); }, 1500);
    }, COUNT);
  }

  /* ---------- 下面的字和按鈕 ---------- */
  function message() {
    var v = N.v, me = N.me, d = v.dealer, r, k, n; if (N.lost) return BR.lostText(N.lost);
    if (N.sent && Date.now() - N.sent < 2500) return '送出中…';
    if (v.phase === 'bet') {
      if (me < 0) return '👀 觀戰中，下一局換你玩'; if (v.money[me] < E.BETS[0]) return '籌碼輸光了，領一份再來！';
      if (me === d) return solo() ? '這局你當莊，按「發牌」開始' : '這局你當莊，等大家押注'; if (!v.bets[me]) return name(d).slice(0, 6) + '當莊，你要押多少？';
      return '押好了，等' + N.who.filter(function (w, i) { return i !== d && !v.bets[i]; }).map(function (w) { return w.name; }).join('、').slice(0, 14) + (BR.paceThink ? BR.paceThink() : '思考中') + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('eleven-bet/' + N.round + '/' + v.bets.join(',')) : 0) + ' 秒';
    }
    if (v.phase === 'over') {
      if (S.count < v.n) return '算輸贏…'; if (me < 0) return '👀 觀戰中，下一局換你玩'; r = v.results[me];
      if (me === d) return (r.chips > 0 ? '你當莊，贏 ' + r.chips + '！' : r.chips < 0 ? '你當莊，輸 ' + -r.chips : '你當莊，不輸不贏') + (r.short ? '（不夠的系統幫你付）' : '');
      k = E.kind(v.hands[me]); n = E.kind(v.hands[d]);
      return r.times < 0 ? (k === 'bust' ? '你爆掉了' : n === 'five' ? '莊家過五關' : E.points(v.hands[me]) === E.points(v.hands[d]) ? '同點，莊家贏' : '莊家比較大') + '，輸 ' + -r.chips : (k ? KIND[k] : n === 'bust' ? '莊家爆掉，' : '你比較大，') + '贏 ' + r.chips + (r.times > 1 ? '（' + r.times + ' 倍）' : '');
    }
    if (v.turn !== me && NET.off(v.turn) === 2) return N.who[v.turn].name.slice(0, 7) + ' 斷線了，等他回來…';
    if (v.turn !== me) return (me < 0 ? '👀 觀戰・' : '') + '等' + (v.turn === d ? '莊家' : '') + (v.turn === d && me === d ? '你' : N.who[v.turn].name.slice(0, 7)) + (v.pend >= 0 ? '咪牌…' : (BR.paceThink ? BR.paceThink() : '思考中') + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('eleven/' + N.round + '/' + v.ply + '/' + v.turn) : 0) + ' 秒');
    if (v.pend >= 0 || PK.busy()) return '慢慢咪，看看是什麼牌';
    n = E.safe(cards(me)); return (me === d ? '你當莊，' : '') + (n ? '再拿 ' + n + ' 點以上會爆' : '再拿什麼都不會爆');
  }
  function button(id, text, cls, off) { return '<button type="button" class="ev-btn ' + cls + '" data-ev="' + id + '"' + (off ? ' disabled' : '') + '>' + text + '</button>'; }
  function foot() {
    var v = N.v, me = N.me, h, sig, msg = message(), el = $('ev-msg'), r = v.results && me >= 0 && S.count >= v.n ? v.results[me].chips : 0;
    if (el.textContent !== msg) el.textContent = msg; el.className = 'ev-msg' + (r > 0 ? ' win' : r < 0 ? ' lose' : '') + (N.lost ? ' room-lost' : ''); el.setAttribute('role', 'status');
    var mine = v.phase === 'play' && v.turn === me && me >= 0 && v.pend < 0 && !PK.busy();
    if (v.phase === 'bet' && me >= 0 && v.money[me] < E.BETS[0]) { sig = 'refill'; h = button('refill', '領 1000 籌碼', 'hit'); }
    else if (v.phase === 'bet' && me >= 0 && me !== v.dealer) { sig = 'bet'; h = E.BETS.map(function (b) { return button('bet-' + b, '押 ' + b, v.bets[me] === b ? 'hit' : 'stand', b > v.money[me]); }).join(''); }
    else if (v.phase === 'bet' && me >= 0 && solo()) { sig = 'go'; h = button('go', '發牌', 'hit'); }
    else if (v.phase === 'over' && S.count >= v.n && me >= 0) {
      var nd = N.who[(v.dealer + 1) % v.n], yes = N.ready.indexOf(N.who[me].id) >= 0; sig = 'over';
      h = solo() ? button('ready', '下一局：換' + ((v.dealer + 1) % v.n === me ? '你' : BR.esc(nd.name)) + '當莊', 'hit') : button('ready', yes ? '等大家準備好' : '準備好了', 'hit', yes);
    } else { sig = 'play' + mine; h = button('stand', '停牌', 'stand', !mine) + button('hit', '補牌', 'hit', !mine); }
    if (sig !== S.btn) { S.btn = sig; S.lock = Date.now() + 400; } put('ev-acts', h); // 按鈕剛換掉時先不收，免得連點按錯
  }
  function clock() {
    if (S.active && N.v && N.phase === 'playing') { var m = message(), el2 = $('ev-msg'); if (el2 && el2.textContent !== m) el2.textContent = m; }
    var t = Math.ceil(NET.left() / 1000), v = N.v, on = N.phase === 'playing' && v && !solo() && t > 0 && (v.phase !== 'over' || S.count >= v.n);
    $('ev-time').textContent = on ? t : ''; $('ev-time').classList.toggle('low', on && t <= 5 && v.phase !== 'over');
    var wait = on && (v.turn === N.me || (v.phase === 'bet' && N.me >= 0 && N.me !== v.dealer && !v.bets[N.me]));
    if (wait && (t === 8 || t === 3) && S.beep !== v.ply + '/' + N.round + '/' + t) { S.beep = v.ply + '/' + N.round + '/' + t; BR.sfx('turn-mine'); }
    var b = $('ev-rank-go'); if (b) { var yes = N.me >= 0 && N.ready.indexOf(N.who[N.me].id) >= 0; b.disabled = yes; b.textContent = (yes ? '等大家準備好' : '繼續玩') + (on ? '（' + t + '）' : ''); }
  }
  function onAct(e) {
    var b = e.target.closest('[data-ev]'); if (!b || b.disabled || Date.now() < S.lock) return; var a = b.getAttribute('data-ev'); BR.ensureAudio(); BR.sfx('click'); S.lock = Date.now() + 350;
    if (/^bet-/.test(a)) NET.act('bet', { b: Number(a.slice(4)) }); else NET.act(a); draw();
  }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-eleven'); $('ev-voice-home').appendChild(bar); $('ev-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var s = $('ev-panel').querySelector('.st-voice'); if (s) s.appendChild(bar); $('ev-panel').classList.remove('hidden'); S.panel = true;
  }
  function hidePanel() { $('ev-voice-home').appendChild($('voice-bar-eleven')); $('ev-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function aiHTML(n, min, max) { return '<div class="bl-set"><b>電腦人數</b><div class="bl-num"><button data-evp="ai" data-v="-1"' + (n <= min ? ' disabled' : '') + ' aria-label="少一個電腦">−</button><span>' + n + ' 個</span><button data-evp="ai" data-v="1"' + (n >= max ? ' disabled' : '') + ' aria-label="多一個電腦">+</button></div></div>'; }
  function showReady() {
    S.page = 'ready'; blank();
    showPanel('<h2>十一點半</h2>' + (NET.saved() ? '<button class="btn btn-mint" data-evp="resume-net">▶ 回到剛剛的連線房間</button>' : '') + (NET.saved(true) ? '<button class="btn btn-blue" data-evp="resume">▶ 繼續上一局</button>' : '') +
      '<button class="btn btn-pink btn-solo" data-evp="setup">單人遊玩</button><button class="btn btn-mint btn-multi" data-evp="rooms">多人遊玩</button><div class="st-sub"><button data-evp="help">玩法說明</button><button data-evp="avatar">換人物</button></div><div class="st-sub"><button data-evp="hall">回大廳</button></div>');
  }
  function showSetup() {
    S.page = 'setup'; var p = NET.purse(), b = p.bank[BR.state.clientId];
    showPanel('<h2>單人遊玩</h2><p>你和電腦輪流當莊。<br>你有 <b>' + (b ? b.m : E.START) + '</b> 籌碼' + (p.games ? '，玩過 ' + p.games + ' 局，贏 ' + p.wins + ' 局' : '') + '</p>' + aiHTML(pref().ai, 1, 3) + '<button class="btn btn-pink" data-evp="solo">開始</button><div class="st-sub"><button data-evp="ready">返回</button></div>');
  }
  function help(back) {
    showPanel('<h2>玩法說明</h2><div class="st-help"><p>點數越接近 <b>11 點半</b>越好，超過就爆掉。A 算 1 點，2～10 照牌面，J、Q、K 算半點。</p><p><b>輪流當莊：</b>每局換下一個人。莊家不用押注，最後才補牌，跟每個人各比一次。</p>' +
      '<p><b>同點算莊家贏。</b>你先爆掉就輸，莊家後來爆掉也一樣。</p><p><b>剛好 11 點半：贏 2 倍</b><br><b>五張沒爆（過五關）：直接贏 3 倍</b></p><p>可以一直補牌，補到你按「停牌」為止。補牌時用手指慢慢掀，點一下就直接翻開。</p>' +
      '<p>籌碼輸光可以再領 1000。多人玩時每一步限時 30 秒，有人斷線會停下來等他，房主可以按「不等了」讓電腦代打。</p></div><button class="btn btn-pink" data-evp="' + back + '">知道了</button>');
  }
  function menu() {
    if (N.phase !== 'playing') return; S.page = 'menu'; S.boss = N.hostId; var net = !solo();
    showPanel('<h2>選單</h2>' + BR.hostLine(N) + '<button class="btn btn-pink" data-evp="close">繼續玩</button>' + (net ? '<div class="st-voice"></div>' : '') + '<div class="st-sub"><button data-evp="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-evp="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-evp="help">玩法說明</button><button data-evp="rank">看排名</button></div>' + (NET.isHost() ? '<div class="st-sub"><button data-evp="stop">結束這一桌</button></div>' : solo() ? '<div class="st-sub"><button data-evp="setup">改電腦人數</button></div>' : '') +
      '<div class="st-sub"><button data-evp="hall">' + (!net ? '離開（下次可以繼續）' : NET.isHost() ? (BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間') : N.me >= 0 ? '離開（電腦代打）' : '離開房間') + '</button></div>'); BR.updateVoiceUI();
  }
  function showRank() { // 輪完一圈：比誰籌碼多，領過的要扣掉
    var v = N.v; if (!v) return; var end = v.phase === 'over' && N.rank, rows = N.who.map(function (w, i) { return { i: i, w: w, m: v.money[i], a: NET.again(i) }; }); rows.forEach(function (r) { r.net = r.m - r.a * E.START; }); rows.sort(function (a, b) { return b.net - a.net; });
    S.page = 'rank'; rows.forEach(function (r, k) { r.k = k && rows[k - 1].net === r.net ? rows[k - 1].k : k + 1; });
    showPanel('<h2>' + (end ? '🏆 輪完一圈了' : '現在的排名') + '</h2><div class="st-rank ev-rank">' + rows.map(function (r) { return '<div' + (r.i === N.me ? ' class="me"' : '') + '><i>' + r.k + '</i>' + BR.avatarSVG(r.w.avatar, 32, r.w.name) + '<span>' + (r.i === N.me ? '我' : BR.esc(r.w.name)) + '</span><small>' + r.m + (r.a ? '<br>領過 ' + r.a + ' 次' : '') + '</small></div>'; }).join('') + '</div>' +
      (end && N.me >= 0 ? '<button class="btn btn-pink" id="ev-rank-go" data-evp="rank-go">繼續玩</button><div class="st-sub"><button data-evp="close">看牌桌</button></div>' : '<button class="btn btn-pink" data-evp="close">繼續玩</button>')); clock();
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>一桌最多 6 個，人不夠可以加電腦。</p><div class="st-rooms">' + (list.length ? list.map(function (r) {
      var full = r.humans >= E.MAX; return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button data-evp="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button class="btn btn-mint" data-evp="create">開新房間</button><div class="st-sub"><button data-evp="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-eleven-meta'); if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }

  function inviteText() {
    var hostName = (N.seats.filter(function (x) { return x.id === N.hostId; })[0] || {}).name || String(N.roomName || '').replace(/的房間$/, '');
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：' + '十一點半' + '\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + N.roomName + '\n' + 
      '陪玩速度：' + (BR.invitePace && BR.invitePace() === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game eleven --room-name "' + N.roomName + '" --host-name "' + hostName + '" --pace ' + (BR.invitePace ? BR.invitePace() : 'fast') + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的牌面，自己決定押注（cmd bet 10|50|100）、補牌（cmd hit）、翻開咪的牌（cmd open）、停牌（cmd stand）。細節看 tools/muse-player/ELEVEN.md。\n' +
      '4. 每一步自己想，不要把你的暗牌告訴別人。每一步限時 30 秒，咪牌 15 秒，逾時會自動翻開或停牌。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>' +
      (BR.paceHTML ? BR.paceHTML() : '') + '<textarea id="ev-invite-text" class="ev-invite-text" readonly aria-label="邀請 Muse 的提示詞"></textarea>' +
      '<p id="ev-invite-note" class="ev-invite-note"></p>' +
      '<button class="btn btn-pink" data-evp="copy-invite">複製提示詞</button>' +
      '<div class="st-sub"><button data-evp="invite-back">回到房間</button></div>');
    $('ev-invite-text').value = inviteText(); if (BR.bindPace) BR.bindPace(function () { $('ev-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('ev-invite-text'), note = $('ev-invite-note'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; BR.toast('提示詞複製好了'); if (BR.inviteWait) BR.inviteWait(note, function () { return NET.state.seats.map(function (x) { return x.id; }); }); else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function showRoom() { if (BR.seatWatch && N.seats) BR.seatWatch(N.seats);
    S.page = 'room'; blank(); var n = N.seats.filter(function (s) { return s.on; }).length + N.ai;
    showPanel('<h2>' + BR.esc(N.roomName) + '</h2><div class="st-seats bl-list">' + N.seats.map(function (s) { return '<div class="' + (s.on ? '' : 'off') + '">' + BR.hostAvatar(BR.avatarSVG(s.avatar, 38, s.name), s.id === N.hostId) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + '</small></div>'; }).join('') +
      (N.ai ? '<div><i>🤖</i><span>電腦</span><small>' + N.ai + ' 個</small></div>' : '') + (n < 2 ? '<div class="empty"><span>空位</span></div>' : '') + '</div>' +
      (!NET.isHost() ? '<p class="st-wait">' + (!N.joined ? '正在進房間…' : N.lost ? BR.lostText(N.lost) : '等房主按開始') + '</p>' : aiHTML(N.ai, 0, E.MAX - N.seats.length) + '<p>開始後隨機抓位置，每局換人當莊</p><button class="btn btn-pink" data-evp="net-start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? '等家人進來' : '開始遊戲') + '</button>' + BR.awakeHint()) +
      '<div class="st-voice"></div><div class="st-sub"><button data-evp="invite">🤖 邀請 Muse</button><button data-evp="help">玩法說明</button></div><div class="st-sub"><button data-evp="avatar">換人物</button><button data-evp="hall">離開房間</button></div>'); BR.updateVoiceUI();
  }
  function blank() { if (N.v && N.mode) return; clearInterval(S.counter); S.counter = 0; PK.clear(); S.key = S.seats = S.btn = ''; S.html = {}; ['ev-seats', 'ev-acts', 'ev-msg', 'ev-time', 'ev-round', 'ev-left'].forEach(function (i) { $(i).innerHTML = ''; }); document.querySelector('.ev-mid').style.visibility = 'hidden'; }
  function onNet(why) {
    if (!S.active || !N.mode) return;
    if (why === 'closed') { NET.leave(); showReady(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    if (N.phase === 'room') { if (S.page !== 'help' && S.page !== 'avatar' && S.page !== 'invite') showRoom(); return; }
    if (S.panel && ['menu', 'help', 'rank'].indexOf(S.page) < 0) hidePanel(); else if (S.panel && S.page === 'menu' && S.boss !== N.hostId) menu(); draw(); // 換房主了，選單的字跟著換
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() { S.active = true; BR.showScreen('eleven'); NET.leave(); PC.preload(true); blank(); showReady(); }
  function leave() { NET.leave(); hidePanel(); blank(); S.active = false; BR.backToHall(); }
  function onPanel(b) {
    var a = b.dataset.evp, v = b.dataset.v, room = N.mode === 'host';
    if (a === 'avatar') { BR.openAvatarPicker(); return; }
    if (a === 'music') { BR.toggleMusic(); menu(); return; } if (a === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'ai') { if (room) NET.setRoom({ ai: N.ai + Number(v) }); else { setPref({ ai: pref().ai + Number(v) }); showSetup(); } }
    else if (a === 'setup') { NET.leave(); showSetup(); }
    else if (a === 'solo') { NET.leave(); blank(); NET.solo(pref().ai); }
    else if (a === 'resume') { if (!NET.resume(true)) showReady(); }
    else if (a === 'resume-net') { if (!NET.resume()) showReady(); }
    else if (a === 'rooms') { S.roomSig = ''; showRooms(); }
    else if (a === 'create') { NET.forget(); NET.create(); }
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else NET.join(r); }
    else if (a === 'net-start') NET.start();
    else if (a === 'invite') showInvite();
    else if (a === 'copy-invite') copyInvite(b);
    else if (a === 'invite-back') { S.page = 'room'; showRoom(); }
    else if (a === 'close') hidePanel(); else if (a === 'rank') showRank(); else if (a === 'rank-go') { hidePanel(); NET.act('ready'); }
    else if (a === 'ready') showReady(); else if (a === 'menu') menu(); else if (a === 'room') showRoom();
    else if (a === 'help') { var from = S.page; S.page = 'help'; help(from === 'menu' ? 'menu' : N.mode ? 'room' : 'ready'); }
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && !solo() && N.phase === 'playing' && (N.me >= 0 || room) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '籌碼會重算，再按一次' : room ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次'; return; }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  PK.init($('ev-area'), $('ev-cv'), $('ev-tip'));
  $('btn-enter-eleven').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
  $('ev-menu').addEventListener('click', function () { BR.sfx('click'); menu(); });
  $('ev-acts').addEventListener('click', onAct);
  $('ev-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-evp]'); if (b && !b.disabled) onPanel(b); });
  window.addEventListener('resize', function () { if (S.active) { if (N.v) layout(); PK.size(); } });
  setInterval(function () { if (S.active && N.phase === 'playing') clock(); }, 250);
  setInterval(function () { if (!N.mode) onRooms(); }, 2000);
  N.onChange = onNet; N.onRooms = onRooms;
  window.Eleven = { open: open, leave: leave, joinRoom: function (id) { open(); onPanel({ dataset: { evp: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { evp: same ? 'resume-net' : 'create' } }); }, onAvatarChange: function () { if (S.active && N.mode) NET.updateMe(); }, debug: function () { return S; } };
})();
