/* 十一點半 eleven-engine.js — 規則、電腦對手、算輸贏（沒有畫面，node 也能跑）
   點數一律用「半點」當單位存整數：A＝2、2～10＝4～20、J Q K＝1，11 點半＝23。
   座位 0～n-1 是閒家（0 是我），座位 n 是莊家。 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.ElevenEngine = make(); })(this, function () {
  'use strict';
  var LIMIT = 23, FIVE = 5, DEALER_HIT = 17; // 莊家 8 點半以下補牌、滿 9 點就停（模擬過，這樣輸贏最接近五五波）
  var SUITS = ['♠', '♥', '♦', '♣'], LABEL = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function cardOf(id) { var s = Math.floor(id / 13); return { label: LABEL[id % 13], suit: SUITS[s], red: s === 1 || s === 2 }; }
  function worth(id) { var r = id % 13 + 1; return r > 10 ? 1 : r * 2; }
  function points(cards) { return cards.reduce(function (s, c) { return s + worth(c); }, 0); }
  function text(p) { return p === 1 ? '半點' : Math.floor(p / 2) + ' 點' + (p % 2 ? '半' : ''); }
  function kind(cards) { // bust 爆掉、five 過五關、top 剛好 11 點半
    var p = points(cards); return p > LIMIT ? 'bust' : cards.length >= FIVE ? 'five' : p === LIMIT ? 'top' : '';
  }
  function shuffled(rnd) {
    var d = [], i, j, t; for (i = 0; i < 52; i++) d.push(i);
    for (i = 51; i > 0; i--) { j = Math.floor(rnd() * (i + 1)); t = d[i]; d[i] = d[j]; d[j] = t; } return d;
  }
  function newGame(bets, rnd) {
    var g = { n: bets.length, bets: bets.slice(), deck: shuffled(rnd || Math.random), hands: [], done: [], turn: 0, phase: 'play', results: null };
    for (var i = 0; i <= g.n; i++) { g.hands.push([g.deck.pop()]); g.done.push(false); }
    return g;
  }
  function isDealer(g) { return g.turn === g.n; }
  function hit(g, p) {
    if (g.phase !== 'play' || g.turn !== p) return false;
    g.hands[p].push(g.deck.pop()); if (kind(g.hands[p])) finish(g); return true; // 爆掉、11 點半、過五關都自動停
  }
  function stand(g, p) { if (g.phase !== 'play' || g.turn !== p) return false; finish(g); return true; }
  function finish(g) {
    g.done[g.turn] = true;
    if (isDealer(g)) { settle(g); return; }
    g.turn++;
    // 閒家不是爆掉就是過五關，輸贏都定了，莊家不必補牌
    if (isDealer(g) && g.hands.slice(0, g.n).every(function (h) { var k = kind(h); return k === 'bust' || k === 'five'; })) settle(g);
  }
  /* 回傳倍數：-1 輸，1／2／3 贏 */
  function outcome(hand, dealer) {
    var k = kind(hand), d = kind(dealer);
    if (k === 'bust') return -1;                 // 先爆先輸，莊家後來爆也一樣
    if (k === 'five') return 3;                  // 過五關直接贏
    var win = d === 'bust' || (d !== 'five' && points(hand) > points(dealer)); // 同點莊家贏
    return win ? (k === 'top' ? 2 : 1) : -1;
  }
  function settle(g) {
    g.phase = 'over';
    g.results = g.bets.map(function (b, i) { var x = outcome(g.hands[i], g.hands[g.n]); return { times: x, chips: b * x }; });
  }

  /* ---------- 電腦：只看自己的牌和桌上翻開的牌 ---------- */
  function seen(g, me) { // 別人的第一張是暗牌；爆掉的會攤開
    var s = []; g.hands.forEach(function (h, i) { s = s.concat(i === me || kind(h) === 'bust' ? h : h.slice(1)); }); return s;
  }
  function bustChance(g, me) {
    var known = seen(g, me), room = LIMIT - points(g.hands[me]), all = 0, bad = 0;
    for (var c = 0; c < 52; c++) if (known.indexOf(c) < 0) { all++; if (worth(c) > room) bad++; }
    return bad / all;
  }
  function think(g, p, brave) { // 回傳 true 表示補牌；brave 是敢冒的爆牌機會
    if (p === g.n) return points(g.hands[p]) <= DEALER_HIT;
    return bustChance(g, p) < (brave || 0.5) + (g.hands[p].length === FIVE - 1 ? 0.2 : 0);
  }
  return { LIMIT: LIMIT, FIVE: FIVE, DEALER_HIT: DEALER_HIT, cardOf: cardOf, worth: worth, points: points, text: text, kind: kind, newGame: newGame, isDealer: isDealer, hit: hit, stand: stand, outcome: outcome, seen: seen, bustChance: bustChance, think: think };
});
