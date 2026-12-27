/* 十一點半 eleven-engine.js — 規則、電腦對手、算輸贏（沒有畫面，node 也能跑）
   點數一律用「半點」當單位存整數：A＝2、2～10＝4～20、J Q K＝1，11 點半＝23。
   座位 0～n-1，其中一個是莊家（dealer）。閒家先補，從莊家的下一位開始，莊家最後。
   一局：bet 押注 → play 輪流補牌 → over 算輸贏。補牌分兩步：hit 抽一張蓋著（pend），咪完 open 才翻開。 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.ElevenEngine = make(); })(this, function () {
  'use strict';
  var MAX = 6, LIMIT = 23, FIVE = 5, DEALER_HIT = 17, BETS = [10, 50, 100], START = 1000; // 電腦莊家 8 點半以下補牌、滿 9 點就停（模擬過，這樣輸贏最接近五五波）
  var SUITS = ['♠', '♥', '♦', '♣'], LABEL = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  function cardOf(id) { var s = Math.floor(id / 13); return { label: LABEL[id % 13], suit: SUITS[s], red: s === 1 || s === 2, file: 'shdc'[s] + ('0' + (id % 13 + 1)).slice(-2) }; }
  function worth(id) { var r = id % 13 + 1; return r > 10 ? 1 : r * 2; }
  function points(cards) { return cards.reduce(function (s, c) { return s + worth(c); }, 0); }
  function text(p) { return p === 1 ? '半點' : Math.floor(p / 2) + ' 點' + (p % 2 ? '半' : ''); }
  function kind(cards) { // bust 爆掉、five 過五關、top 剛好 11 點半
    var p = points(cards); return p > LIMIT ? 'bust' : cards.length >= FIVE ? 'five' : p === LIMIT ? 'top' : '';
  }
  function safe(cards) { return LIMIT - points(cards) >= 20 ? 0 : Math.floor((LIMIT - points(cards)) / 2) + 1; } // 再拿幾點以上會爆；0 是拿什麼都不會爆
  function shuffled(rnd) {
    var d = [], i, j, t; for (i = 0; i < 52; i++) d.push(i);
    for (i = 51; i > 0; i--) { j = Math.floor(rnd() * (i + 1)); t = d[i]; d[i] = d[j]; d[j] = t; } return d;
  }
  /* money：每個人現在的籌碼 */
  function newGame(money, dealer, rnd) {
    var g = { n: money.length, dealer: dealer, money: money.slice(), bets: [], deck: shuffled(rnd || Math.random), hands: [], done: [], turn: -1, pend: null, phase: 'bet', ply: 0, results: null };
    for (var i = 0; i < g.n; i++) { g.hands.push([]); g.done.push(false); g.bets.push(0); }
    return g;
  }
  function bet(g, p, b) { // 發牌前都可以改
    if (g.phase !== 'bet' || p === g.dealer || BETS.indexOf(b) < 0 || b > g.money[p]) return false;
    g.bets[p] = b; return true;
  }
  function betsDone(g) { return g.bets.every(function (b, i) { return b > 0 || i === g.dealer; }); }
  function refill(g, p) { if (g.phase !== 'bet' || g.money[p] >= BETS[0]) return false; g.money[p] = START; return true; }
  function deal(g) {
    if (g.phase !== 'bet' || !betsDone(g)) return false;
    g.hands = g.hands.map(function () { return [g.deck.pop()]; }); g.phase = 'play'; g.turn = (g.dealer + 1) % g.n; g.ply++; return true;
  }
  function isDealer(g) { return g.turn === g.dealer; }
  function hit(g, p) { if (g.phase !== 'play' || g.turn !== p || g.pend) return false; g.pend = { p: p, c: g.deck.pop() }; g.ply++; return true; }
  function open(g, p) {
    if (g.phase !== 'play' || !g.pend || g.pend.p !== p) return false;
    g.hands[p].push(g.pend.c); g.pend = null; g.ply++; if (kind(g.hands[p])) finish(g); return true; // 爆掉、11 點半、過五關都自動停
  }
  function stand(g, p) { if (g.phase !== 'play' || g.turn !== p || g.pend) return false; g.ply++; finish(g); return true; }
  function finish(g) {
    g.done[g.turn] = true; if (isDealer(g)) { settle(g); return; }
    g.turn = (g.turn + 1) % g.n;
    // 閒家不是爆掉就是過五關，輸贏都定了，莊家不必補牌
    if (isDealer(g) && g.hands.every(function (h, i) { var k = kind(h); return i === g.dealer || k === 'bust' || k === 'five'; })) settle(g);
  }
  /* 回傳倍數：-1 輸，1／2／3 贏 */
  function outcome(hand, dealer) {
    var k = kind(hand), d = kind(dealer);
    if (k === 'bust') return -1;                 // 先爆先輸，莊家後來爆也一樣
    if (k === 'five') return 3;                  // 過五關直接贏
    var win = d === 'bust' || (d !== 'five' && points(hand) > points(dealer)); // 同點莊家贏
    return win ? (k === 'top' ? 2 : 1) : -1;
  }
  function settle(g) { // 莊家最多賠到 0，不夠的由系統補給贏的人
    var d = g.dealer, sum = 0; g.phase = 'over'; g.turn = -1;
    g.results = g.bets.map(function (b, i) { if (i === d) return null; var x = outcome(g.hands[i], g.hands[d]); sum -= b * x; return { times: x, chips: b * x }; });
    g.results[d] = { times: 0, chips: Math.max(-g.money[d], sum), short: Math.max(0, -sum - g.money[d]) };
    g.money = g.money.map(function (m, i) { return m + g.results[i].chips; });
  }

  /* ---------- 大家看得到什麼 ---------- */
  function shown(g, i) { return g.phase === 'over' || kind(g.hands[i]) === 'bust' || (g.phase === 'play' && i === g.dealer && isDealer(g)); } // 第一張翻開了沒
  function view(g) { // 蓋著的牌是 -1
    return JSON.parse(JSON.stringify({ n: g.n, dealer: g.dealer, money: g.money, bets: g.bets, left: g.deck.length, turn: g.turn, phase: g.phase, ply: g.ply, done: g.done, results: g.results, pend: g.pend ? g.pend.p : -1,
      hands: g.hands.map(function (h, i) { return shown(g, i) ? h : h.map(function (c, k) { return k ? c : -1; }); }) }));
  }
  function secret(g, p) { return { a: g.hands[p] && g.hands[p].length ? g.hands[p][0] : -1, c: g.pend && g.pend.p === p ? g.pend.c : -1 }; } // 只給他自己：暗牌、正在咪的那張

  /* ---------- 電腦：只看自己的牌和桌上翻開的牌 ---------- */
  function seen(g, me) { var s = []; g.hands.forEach(function (h, i) { s = s.concat(i === me || shown(g, i) ? h : h.slice(1)); }); return s; }
  function bustChance(g, me) {
    var known = seen(g, me), room = LIMIT - points(g.hands[me]), all = 0, bad = 0;
    for (var c = 0; c < 52; c++) if (known.indexOf(c) < 0) { all++; if (worth(c) > room) bad++; }
    return bad / all;
  }
  function think(g, p, brave) { // 回傳 true 表示補牌；brave 是敢冒的爆牌機會
    if (p === g.dealer) return points(g.hands[p]) <= DEALER_HIT;
    return bustChance(g, p) < (brave || 0.43) + (g.hands[p].length === FIVE - 1 ? 0.2 : 0);
  }
  function aiBet(g, p, rnd) { var ok = BETS.filter(function (b) { return b <= g.money[p]; }); return ok[Math.floor((rnd || Math.random)() * ok.length)] || 0; }
  return { MAX: MAX, LIMIT: LIMIT, FIVE: FIVE, DEALER_HIT: DEALER_HIT, BETS: BETS, START: START, cardOf: cardOf, worth: worth, points: points, text: text, kind: kind, safe: safe, newGame: newGame, bet: bet, betsDone: betsDone, refill: refill, deal: deal, isDealer: isDealer,
    hit: hit, open: open, stand: stand, outcome: outcome, view: view, secret: secret, seen: seen, bustChance: bustChance, think: think, aiBet: aiBet };
});
