/* 十一點半 eleven-game.js — 流程：押注、輪流、電腦動作、籌碼、存檔（畫面在 eleven.js，規則在 eleven-engine.js） */
(function () {
  'use strict';
  var E = window.ElevenEngine, KEY = 'catmj-eleven-solo', START = 1000, BETS = [10, 50, 100];
  var AIS = [{ name: '張飛', brave: 0.52 }, { name: '關公', brave: 0.43 }, { name: '劉備', brave: 0.35 }]; // brave：敢冒多大的爆牌機會
  var G = { money: START, ais: [START, START, START], count: 2, bet: 10, rounds: 0, wins: 0, g: null, onChange: function () {}, active: false }, timer = null; // active：有開著畫面電腦才會動
  load();
  function whole(v, d) { return typeof v === 'number' && isFinite(v) && v >= 0 ? Math.floor(v) : d; }
  function load() {
    var s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {} if (!s || typeof s !== 'object') return;
    G.money = whole(s.money, START); G.count = Math.min(3, whole(s.count, 2)); G.bet = BETS.indexOf(s.bet) >= 0 ? s.bet : 10;
    G.rounds = whole(s.rounds, 0); G.wins = whole(s.wins, 0);
    if (Array.isArray(s.ais)) G.ais = AIS.map(function (a, i) { return whole(s.ais[i], START); });
    if (s.g && Array.isArray(s.g.hands) && s.g.hands.length === s.g.n + 1 && Array.isArray(s.g.deck)) G.g = s.g;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ money: G.money, ais: G.ais, count: G.count, bet: G.bet, rounds: G.rounds, wins: G.wins, g: G.g })); } catch (e) {}
  }
  function playing() { return !!G.g && G.g.phase === 'play'; }
  function myTurn() { return playing() && G.g.turn === 0; }
  function fitBet() { while (G.bet > G.money && G.bet > BETS[0]) G.bet = BETS[BETS.indexOf(G.bet) - 1]; }
  function setBet(b) { if (playing() || BETS.indexOf(b) < 0 || b > G.money) return; G.bet = b; changed(); }
  function setCount(n) { if (playing() || !(n >= 0 && n <= 3)) return; G.count = n; G.g = null; changed(); }
  function refill() { if (playing() || G.money >= BETS[0]) return; G.money = START; G.g = null; changed(); }
  function deal() {
    if (playing() || G.money < BETS[0]) return false; fitBet();
    var bets = [G.bet];
    for (var i = 0; i < G.count; i++) { if (G.ais[i] < 100) G.ais[i] = START; bets.push(BETS[Math.floor(Math.random() * 3)]); }
    G.g = E.newGame(bets); changed(); return true;
  }
  function act(more) { if (!myTurn()) return false; if (more) E.hit(G.g, 0); else E.stand(G.g, 0); moved(); return true; }
  function moved() { // 每動一步：結束了就算籌碼（和存檔同一步，重新整理不會重算）
    var g = G.g;
    if (g.phase === 'over') {
      G.rounds++; if (g.results[0].chips > 0) G.wins++;
      g.results.forEach(function (r, i) { if (i) G.ais[i - 1] += r.chips; else G.money += r.chips; });
      fitBet();
    }
    changed();
  }
  function changed() { save(); G.onChange(); plan(); }
  function plan() {
    clearTimeout(timer); if (!G.active || !playing() || G.g.turn === 0) return; var g = G.g;
    timer = setTimeout(function () {
      if (G.g !== g || g.phase !== 'play') return; var p = g.turn;
      if (E.think(g, p, p < g.n ? AIS[p - 1].brave : 0)) E.hit(g, p); else E.stand(g, p); moved();
    }, E.isDealer(g) ? 1300 : 1000);
  }
  window.ElevenGame = { state: G, BETS: BETS, AIS: AIS, START: START, playing: playing, myTurn: myTurn, setBet: setBet, setCount: setCount, refill: refill, deal: deal, hit: function () { return act(true); }, stand: function () { return act(false); }, resume: function () { G.active = true; plan(); }, pause: function () { G.active = false; clearTimeout(timer); } };
})();
