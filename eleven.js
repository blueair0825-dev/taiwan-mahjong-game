/* 十一點半 eleven.js — 畫面、進出。只有單人跟電腦玩，不連線、不進排行榜。流程在 eleven-game.js，規則在 eleven-engine.js */
(function () {
  'use strict';
  var E = window.ElevenEngine, F = window.ElevenGame, G = F.state, BR = window.__stairsBridge, KIND = { bust: '爆掉了', five: '過五關！', top: '11 點半！' };
  var drawn = {}, mode = '', lockUntil = 0, heard = '';
  function $(id) { return document.getElementById(id); }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  /* 多一張牌、結束各出一聲；剛進來時只記住，不出聲 */
  function soundNow(quiet) {
    var g = G.g, now = g ? g.phase + g.hands.map(function (h) { return h.length; }).join() : ''; if (now === heard) return; heard = now; if (quiet || !g) return;
    if (g.phase === 'over') BR.sfx(g.results[0].chips > 0 ? 'b2-win' : 'b2-lose'); else BR.sfx(g.hands.every(function (h) { return h.length === 1; }) ? 'b2-deal' : 'b2-select');
  }
  function card(id, open, fresh) {
    var cls = fresh ? ' new' : ''; if (!open) return '<div class="ev-card back' + cls + '" role="img" aria-label="暗牌"></div>';
    var c = E.cardOf(id);
    return '<div class="ev-card' + (c.red ? ' red' : '') + cls + '" role="img" aria-label="' + c.suit + c.label + '"><b>' + c.label + '</b><i>' + c.suit + '</i></div>';
  }
  function hand(seat, all) { // all：整手攤開；不然第一張蓋著
    var h = G.g.hands[seat], had = drawn[seat] || 0; drawn[seat] = h.length;
    return h.map(function (c, i) { return card(c, all || i > 0, i >= had); }).join('');
  }
  function signed(n) { return (n > 0 ? '+' : '') + n; }
  function open(seat) { var g = G.g; return seat === 0 || g.phase === 'over' || E.kind(g.hands[seat]) === 'bust' || (seat === g.n && E.isDealer(g)); }
  function score(seat, brief) {
    var h = G.g.hands[seat], k = E.kind(h); if (!open(seat)) return G.g.done[seat] ? '停牌' : '';
    if (k && brief) return KIND[k];
    return (k ? KIND[k] + (k === 'top' ? '' : ' ' + E.text(E.points(h))) : E.text(E.points(h)));
  }
  function message() {
    var g = G.g; if (G.money < F.BETS[0] && !F.playing()) return '籌碼輸光了，領一份再來！';
    if (!g) return '選好押多少，按「發牌」';
    if (g.phase === 'play') return g.turn === 0 ? '輪到你：要補牌嗎？' : (E.isDealer(g) ? '莊家' : F.AIS[g.turn - 1].name) + '想一下…';
    var r = g.results[0], k = E.kind(g.hands[0]), d = E.kind(g.hands[g.n]);
    if (r.times < 0) return (k === 'bust' ? '你爆掉了' : E.points(g.hands[0]) === E.points(g.hands[g.n]) ? '同點，莊家贏' : d === 'five' ? '莊家過五關' : '莊家比較大') + '，輸 ' + -r.chips;
    return (k ? KIND[k] : d === 'bust' ? '莊家爆掉，' : '你比較大，') + '贏 ' + r.chips + (r.times > 1 ? '（' + r.times + ' 倍）' : '');
  }
  function draw() {
    var g = G.g, over = g && g.phase === 'over', now = F.playing() ? (F.myTurn() ? 'mine' : 'wait') : 'bet', i, html = '';
    if (!g || (g.phase === 'play' && g.hands.every(function (h) { return h.length === 1; }) && g.turn === 0)) drawn = {};
    if (now !== mode) { mode = now; lockUntil = Date.now() + 450; } // 按鈕剛換掉時先不收，免得連點按錯
    $('ev-money').textContent = G.money; $('ev-record').textContent = G.rounds ? '你玩了 ' + G.rounds + ' 局，贏 ' + G.wins + ' 局' : '還沒玩過';
    $('ev-dealer').classList.toggle('turn', !!g && g.phase === 'play' && E.isDealer(g));
    $('ev-dealer-cards').innerHTML = g ? hand(g.n, open(g.n)) : ''; $('ev-dealer-score').textContent = g ? score(g.n) : '';
    for (i = 1; i <= G.count; i++) {
      var r = over ? g.results[i].chips : 0;
      html += '<div class="ev-other' + (g && g.phase === 'play' && g.turn === i ? ' turn' : '') + '"><div class="ev-who"><b>' + F.AIS[i - 1].name + '</b> <span>' + (over ? '<em class="' + (r > 0 ? 'win' : 'lose') + '">' + signed(r) + '</em>' : g ? '押 ' + g.bets[i] : '') + '</span></div>' +
        '<div class="ev-cards small' + (g && g.hands[i].length > 3 ? ' many' : '') + '">' + (g ? hand(i, open(i)) : '') + '</div><div class="ev-score">' + (g ? score(i, true) : '') + '</div></div>';
    }
    $('ev-others').innerHTML = html; show('ev-others', G.count > 0);
    var msg = $('ev-msg'); if (msg.textContent !== message()) msg.textContent = message();
    msg.className = 'ev-msg' + (over ? g.results[0].chips > 0 ? ' win' : ' lose' : '');
    $('ev-me').classList.toggle('turn', F.myTurn());
    $('ev-my-cards').innerHTML = g ? hand(0, true) : ''; $('ev-my-score').textContent = g ? score(0) : ''; $('ev-my-bet').textContent = g ? '押 ' + g.bets[0] : '';
    var broke = now === 'bet' && G.money < F.BETS[0];
    show('ev-play', now !== 'bet'); show('ev-setup', now === 'bet' && !broke); show('ev-broke', broke);
    $('ev-hit').disabled = $('ev-stand').disabled = now !== 'mine'; $('ev-deal').textContent = over ? '再來一局' : '發牌';
    Array.prototype.forEach.call($('eleven').querySelectorAll('[data-ev-bet]'), function (b) { var v = +b.getAttribute('data-ev-bet'); b.disabled = v > G.money; b.classList.toggle('on', v === G.bet); b.setAttribute('aria-pressed', v === G.bet); });
    Array.prototype.forEach.call($('eleven').querySelectorAll('[data-ev-count]'), function (b) { var on = +b.getAttribute('data-ev-count') === G.count; b.disabled = F.playing(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  }
  function tap(el, fn) { el.addEventListener('click', function () { if (Date.now() < lockUntil) return; BR.ensureAudio(); fn(); }); }
  tap($('ev-hit'), function () { if (F.hit()) lockUntil = Date.now() + 450; }); tap($('ev-stand'), F.stand); tap($('ev-deal'), F.deal); tap($('ev-refill'), F.refill);
  Array.prototype.forEach.call($('eleven').querySelectorAll('[data-ev-bet]'), function (b) { tap(b, function () { F.setBet(+b.getAttribute('data-ev-bet')); }); });
  Array.prototype.forEach.call($('eleven').querySelectorAll('[data-ev-count]'), function (b) { tap(b, function () { F.setCount(+b.getAttribute('data-ev-count')); }); });
  /* ---------- 選單、進出 ---------- */
  function menu(on) {
    show('ev-panel', on); if (!on) return;
    $('ev-music').textContent = '音樂：' + (BR.state.musicOn ? '開' : '關'); $('ev-sfx').textContent = '音效：' + (BR.state.sfxOn ? '開' : '關'); $('ev-panel').scrollTop = 0;
  }
  function enter() { BR.showScreen('eleven'); menu(false); heard = ''; soundNow(true); draw(); F.resume(); }
  function leave() { F.pause(); menu(false); BR.backToHall(); }
  $('btn-enter-eleven').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); enter(); });
  $('ev-help').addEventListener('click', function () { BR.sfx('click'); menu(true); });
  $('ev-close').addEventListener('click', function () { BR.sfx('click'); menu(false); });
  $('ev-hall').addEventListener('click', function () { BR.sfx('click'); leave(); });
  $('ev-music').addEventListener('click', function () { BR.toggleMusic(); menu(true); });
  $('ev-sfx').addEventListener('click', function () { BR.toggleSfx(); menu(true); });
  G.onChange = function () { soundNow(); draw(); };
  window.Eleven = { open: enter, leave: leave };
})();
