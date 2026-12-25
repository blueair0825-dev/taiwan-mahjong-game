/* 爆炸貓 boom-engine.js — 規則、電腦對手、成績整理（沒有畫面，node 也能跑）
   照桌遊基本版：整副 56 張，每人 7 張加 1 張拆除，爆炸貓是人數減 1。輪流摸牌，摸到爆炸貓又沒有拆除就出局。
   階段：play 出牌或摸牌 → nope 等人喊「休想」→ give 恩惠：對方選一張給 → bomb 拆掉了，選放回哪裡 → boom 爆炸 → over */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.BoomEngine = make(); })(this, function () {
  'use strict';
  var MAX = 5, LEVELS = ['easy', 'normal', 'hard'];
  /* 每種牌：[名字, 整副幾張, 說明] */
  var CARDS = {
    bomb: ['爆炸貓', 4, '摸到就爆炸，除非你有「拆除」'],
    defuse: ['拆除', 6, '摸到爆炸貓時自動用掉，再把炸彈偷偷放回牌堆'],
    attack: ['攻擊', 4, '不用摸牌，下一位要連續玩兩回合'],
    skip: ['跳過', 4, '不用摸牌，直接結束這一回合'],
    favor: ['恩惠', 4, '選一個人，他要挑一張牌給你'],
    shuffle: ['洗混', 4, '把牌堆重新洗過'],
    future: ['預見未來', 5, '偷看牌堆最上面 3 張'],
    nope: ['休想', 5, '別人出牌時可以擋掉，擋不了爆炸貓和拆除'],
    cat1: ['瓜貓', 4], cat2: ['塔可貓', 4], cat3: ['毛茸茸馬鈴薯貓', 4], cat4: ['鬍子貓', 4], cat5: ['口吐彩虹貓', 4]
  };
  var KINDS = Object.keys(CARDS), WORTH = { defuse: 99, nope: 9, attack: 8, skip: 7, future: 5, shuffle: 4, favor: 3 };
  KINDS.forEach(function (k) { if (!CARDS[k][2]) CARDS[k][2] = '一張沒有用，兩張一樣可以隨機抽別人一張牌'; });
  function known(k) { return KINDS.indexOf(k) >= 0; }
  function normLevel(v) { return LEVELS.indexOf(v) >= 0 ? v : 'normal'; }
  function mix(a, rnd) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rnd() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function count(hand, k) { return hand.filter(function (x) { return x === k; }).length; }
  function living(g) { return g.alive.filter(Boolean).length; }
  function after(g, p) { for (var i = 1; i <= g.n; i++) { var k = (p + i) % g.n; if (g.alive[k]) return k; } return p; }

  function newGame(n, rnd) {
    rnd = rnd || Math.random; var g = { n: n, deck: [], hands: [], alive: [], peek: [], note: [], sv: [], stats: [], pile: [], log: [], seq: 0, turn: Math.floor(rnd() * n), left: 1, atk: false, phase: 'play', pend: null, give: null, ply: 0, winner: -1, out: [] }, i;
    KINDS.forEach(function (k) { if (k !== 'bomb' && k !== 'defuse') for (var c = 0; c < CARDS[k][1]; c++) g.deck.push(k); });
    mix(g.deck, rnd);
    for (i = 0; i < n; i++) { g.hands.push(['defuse'].concat(g.deck.splice(0, 7))); g.alive.push(1); g.peek.push(null); g.note.push(null); g.sv.push(1); g.stats.push({ defused: 0, nopes: 0 }); }
    for (i = 0; i < n - 1; i++) g.deck.push('bomb');
    for (i = 0; i < (n === 2 ? 2 : 6 - n); i++) g.deck.push('defuse'); // 兩個人玩只放回 2 張，照說明書
    mix(g.deck, rnd); return g;
  }
  function log(g, t, p, to, k) { g.log.push([++g.seq, t, p, to == null ? -1 : to, k || '']); if (g.log.length > 8) g.log.shift(); }
  function tell(g, p, t, k, q) { g.note[p] = { id: g.seq, t: t, k: k, q: q == null ? -1 : q }; g.sv[p]++; } // 只告訴這個人
  function drop(g, p, k) { var i = g.hands[p].indexOf(k); if (i < 0) return false; g.hands[p].splice(i, 1); g.sv[p]++; return true; }
  function forget(g) { g.peek.forEach(function (x, i) { if (x) { g.peek[i] = null; g.sv[i]++; } }); } // 牌堆順序變了，之前偷看的不準了
  function endTurn(g) { g.phase = 'play'; g.left--; if (g.left < 1 || !g.alive[g.turn]) { g.turn = after(g, g.turn); g.left = 1; g.atk = false; } }

  /* 這幾張可以怎麼出：單張看牌名；pair 兩張一樣、three 三張一樣、five 五張都不一樣；不行就空字串 */
  function combo(cards) {
    if (!Array.isArray(cards) || !cards.every(known) || cards.indexOf('bomb') >= 0) return '';
    var kinds = cards.filter(function (k, i) { return cards.indexOf(k) === i; }).length;
    if (cards.length === 1) return ['attack', 'skip', 'favor', 'shuffle', 'future'].indexOf(cards[0]) >= 0 ? cards[0] : '';
    if (kinds === 1) return cards.length === 2 ? 'pair' : cards.length === 3 ? 'three' : '';
    return cards.length === 5 && kinds === 5 ? 'five' : '';
  }
  function needsTarget(t) { return t === 'favor' || t === 'pair' || t === 'three'; }
  function play(g, p, cards, to, want) {
    var t = combo(cards); if (g.phase !== 'play' || g.turn !== p || !t) return false;
    if (cards.some(function (k) { return count(g.hands[p], k) < count(cards, k); })) return false;
    if (needsTarget(t)) { if (!(to >= 0 && to < g.n && to % 1 === 0) || to === p || !g.alive[to] || !g.hands[to].length) return false; } else to = -1;
    if (t === 'three' && (!known(want) || want === 'bomb')) return false;
    if (t === 'five' && g.pile.indexOf(want) < 0) return false;
    cards.forEach(function (k) { drop(g, p, k); g.pile.push(k); });
    g.pend = { p: p, t: t, cards: cards.slice(), to: to, want: t === 'three' || t === 'five' ? want : '', n: 0, last: p };
    log(g, 'play', p, to, t); g.phase = 'nope'; g.ply++; return true;
  }
  function canNope(v, hand, p) { return v.phase === 'nope' && !!v.alive[p] && v.pend.last !== p && hand.indexOf('nope') >= 0; }
  function nope(g, p) {
    if (!canNope(g, g.hands[p] || [], p)) return false;
    drop(g, p, 'nope'); g.pile.push('nope'); g.pend.n++; g.pend.last = p; g.stats[p].nopes++; log(g, 'nope', p); g.ply++; return true;
  }
  function move(g, from, to, k) { drop(g, from, k); g.hands[to].push(k); tell(g, from, 'lost', k, to); tell(g, to, 'got', k, from); }
  function close(g, rnd) { // 沒有人再喊「休想」：看有沒有效
    if (g.phase !== 'nope') return false; rnd = rnd || Math.random;
    var a = g.pend, p = a.p, h = g.hands[a.to]; g.pend = null; g.phase = 'play'; g.ply++;
    if (a.n % 2) { log(g, 'off', p, a.to, a.t); return true; }
    if (a.t === 'skip') { log(g, 'did', p, -1, 'skip'); endTurn(g); }
    else if (a.t === 'attack') { g.left = g.atk ? g.left + 2 : 2; g.turn = after(g, p); g.atk = true; log(g, 'did', p, g.turn, 'attack'); }
    else if (a.t === 'shuffle') { mix(g.deck, rnd); forget(g); log(g, 'did', p, -1, 'shuffle'); }
    else if (a.t === 'future') { g.peek[p] = g.deck.slice(0, 3); log(g, 'did', p, -1, 'future'); tell(g, p, 'peek', ''); }
    else if (a.t === 'five') { var i = g.pile.lastIndexOf(a.want); g.pile.splice(i, 1); g.hands[p].push(a.want); log(g, 'did', p, -1, 'five'); tell(g, p, 'got', a.want); }
    else if (!h.length) log(g, 'none', p, a.to, a.t);
    else if (a.t === 'favor') { g.give = { p: a.to, to: p }; g.phase = 'give'; }
    else if (a.t === 'pair') { log(g, 'did', p, a.to, 'pair'); move(g, a.to, p, h[Math.floor(rnd() * h.length)]); }
    else if (h.indexOf(a.want) >= 0) { log(g, 'did', p, a.to, 'three'); move(g, a.to, p, a.want); }
    else log(g, 'none', p, a.to, 'three');
    return true;
  }
  function give(g, p, k) {
    if (g.phase !== 'give' || g.give.p !== p || g.hands[p].indexOf(k) < 0) return false;
    var to = g.give.to; g.give = null; g.phase = 'play'; log(g, 'did', to, p, 'favor'); move(g, p, to, k); g.ply++; return true;
  }
  function draw(g, p) {
    if (g.phase !== 'play' || g.turn !== p || !g.deck.length) return false;
    var k = g.deck.shift(); g.ply++;
    g.peek.forEach(function (x, i) { if (x) { x.shift(); if (!x.length) g.peek[i] = null; g.sv[i]++; } });
    if (k === 'bomb') { g.phase = count(g.hands[p], 'defuse') ? 'bomb' : 'boom'; log(g, g.phase, p); return true; }
    g.hands[p].push(k); log(g, 'draw', p); tell(g, p, 'draw', k); endTurn(g); return true;
  }
  function place(g, p, at, rnd) { // at：0 是最上面，牌堆張數是最下面，-1 隨便放
    if (g.phase !== 'bomb' || g.turn !== p || at % 1 || at < -1 || at > g.deck.length) return false;
    if (at < 0) at = Math.floor((rnd || Math.random)() * (g.deck.length + 1));
    drop(g, p, 'defuse'); g.pile.push('defuse'); g.deck.splice(at, 0, 'bomb'); forget(g); g.stats[p].defused++; log(g, 'defused', p); g.ply++; endTurn(g); return true;
  }
  function next(g) { // 爆炸看完了
    if (g.phase !== 'boom') return false;
    var p = g.turn; g.alive[p] = 0; g.out.push(p); g.hands[p] = []; g.peek[p] = null; g.note[p] = null; g.sv[p]++; g.ply++; endTurn(g);
    if (living(g) < 2) { g.phase = 'over'; g.winner = g.alive.indexOf(1); } return true;
  }
  function actor(g) { return g.phase === 'play' || g.phase === 'bomb' ? g.turn : g.phase === 'give' ? g.give.p : -1; } // 現在等誰
  function cheapest(hand) { // 最捨得給的：落單的貓先給
    return hand.slice().sort(function (a, b) { return (WORTH[a] || count(hand, a)) - (WORTH[b] || count(hand, b)); })[0];
  }
  function auto(g, p) { return g.phase === 'give' ? give(g, p, cheapest(g.hands[p])) : g.phase === 'bomb' ? place(g, p, -1) : draw(g, p); } // 時間到

  /* 給大家看的：只有張數，沒有牌堆順序和別人的手牌 */
  function view(g) {
    var v = { n: g.n, cnt: g.hands.map(function (h) { return h.length; }), alive: g.alive, deck: g.deck.length, bombs: living(g) - 1, turn: g.turn, left: g.left, atk: g.atk, phase: g.phase, pend: g.pend, give: g.give, ply: g.ply, log: g.log, sv: g.sv,
      top: g.pile.slice(-1)[0] || '', pile: KINDS.filter(function (k) { return g.pile.indexOf(k) >= 0; }), winner: g.winner, out: g.out };
    if (g.phase === 'over') v.stats = g.stats; return JSON.parse(JSON.stringify(v));
  }
  function secret(g, p) { return JSON.parse(JSON.stringify({ sv: g.sv[p], hand: g.hands[p], peek: g.peek[p], note: g.note[p] })); } // 只給本人

  /* ---------- 電腦：只看公開的東西和自己的牌 ---------- */
  function richest(v, me, rnd) { var b = -1, s = -1; v.cnt.forEach(function (c, i) { if (i === me || !v.alive[i] || !c) return; var x = c + rnd() * 3; if (x > s) { s = x; b = i; } }); return b; }
  /* 輪到我：回傳 { cards, to, want } 或 { draw: true } */
  function think(v, sec, me, level, rnd) {
    rnd = rnd || Math.random; level = normLevel(level);
    var h = sec.hand, has = function (k) { return h.indexOf(k) >= 0; }, peek = sec.peek, sure = peek && peek.length, risk = sure ? (peek[0] === 'bomb' ? 1 : 0) : v.bombs / Math.max(1, v.deck), safe = has('defuse'), to = richest(v, me, rnd), k, one = function (x) { return { cards: [x] }; };
    if (level === 'easy') { // 簡單：亂出，看到炸彈也常常照摸
      if (rnd() < 0.3) { k = h.filter(function (x) { return combo([x]) && (x !== 'favor' || to >= 0); }); if (k.length) { k = k[Math.floor(rnd() * k.length)]; return { cards: [k], to: to }; } }
      return { draw: true };
    }
    var fear = level === 'hard' ? (safe ? 0.3 : 0.14) : (safe ? 0.4 : 0.22);
    if (!sure && has('future') && risk >= fear * 0.6) return one('future');
    if (risk === 1 || (!sure && risk >= fear && !(safe && rnd() < 0.4))) {
      if (has('attack')) return one('attack'); if (has('skip')) return one('skip');
      if (risk === 1 && has('shuffle')) return one('shuffle');
    }
    if (to >= 0) {
      var want = !safe ? 'defuse' : ['nope', 'attack', 'skip'][Math.floor(rnd() * 3)], cats = KINDS.slice(8), eager = !safe || risk === 1 ? 0.9 : level === 'hard' ? 0.4 : 0.25;
      if (rnd() < eager) {
        k = cats.filter(function (x) { return count(h, x) >= 3; })[0]; if (k) return { cards: [k, k, k], to: to, want: want };
        k = cats.filter(function (x) { return count(h, x) >= 2; })[0]; if (k) return { cards: [k, k], to: to };
        if (has('favor')) return { cards: ['favor'], to: to };
      }
    }
    return { draw: true };
  }
  function wantNope(v, hand, me, level, rnd) {
    if (!canNope(v, hand, me)) return false; var a = v.pend, on = a.n % 2 === 0, c;
    if (a.p === me) c = on ? 0 : 0.6; else if (!on) c = 0; // 已經被擋掉了，不用再擋
    else c = a.to === me ? 0.7 : a.t === 'attack' && after(v, a.p) === me ? 0.65 : a.t === 'three' || a.t === 'five' ? 0.2 : 0.06;
    return (rnd || Math.random)() < c * (level === 'easy' ? 0.5 : 1);
  }
  function wherePut(v, level, rnd) { // 下一個還是我摸，就別放上面
    rnd = rnd || Math.random; if (level === 'easy') return -1;
    if (v.left > 1) return v.deck > v.left ? v.left + Math.floor(rnd() * (v.deck - v.left + 1)) : v.deck;
    return rnd() < (level === 'hard' ? 0.65 : 0.4) ? 0 : -1;
  }

  /* ---------- 排行榜 ---------- */
  function record(g, who, ts) { // 至少兩個真人一起玩、整局玩完才算
    if (g.phase !== 'over') return null;
    var ps = who.map(function (w, i) { return { ai: w.ai, n: w.name, a: w.avatar, w: i === g.winner ? 1 : 0, d: g.stats[i].defused, x: g.stats[i].nopes }; }).filter(function (p) { return !p.ai; });
    if (ps.length < 2) return null; ps.forEach(function (p) { delete p.ai; }); return { ts: ts, n: g.n, ps: ps };
  }
  function num(v) { return typeof v === 'number' && isFinite(v) && v > 0 ? Math.min(999, Math.floor(v)) : 0; }
  function normRecord(r) {
    if (!r || typeof r !== 'object' || !(r.ts > 0) || !Array.isArray(r.ps)) return null;
    var ps = r.ps.slice(0, MAX).map(function (p) { return p && typeof p.n === 'string' && p.n.trim() ? { n: p.n.trim().slice(0, 10), a: String(p.a || '').slice(0, 60), w: p.w ? 1 : 0, d: num(p.d), x: num(p.x) } : null; }).filter(Boolean);
    return ps.length > 1 ? { ts: r.ts, ps: ps } : null;
  }
  function standings(list) {
    var by = Object.create(null);
    list.slice().sort(function (a, b) { return a.ts - b.ts; }).forEach(function (r) { r.ps.forEach(function (p) {
      var x = by[p.n] = by[p.n] || { name: p.n, games: 0, wins: 0, defused: 0, nopes: 0 };
      x.avatar = p.a; x.games++; x.wins += p.w; x.defused += p.d; x.nopes += p.x; }); });
    var rows = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.wins - a.wins || b.wins / b.games - a.wins / a.games || b.defused - a.defused || (a.name < b.name ? -1 : 1); });
    rows.forEach(function (r, i) { var p = rows[i - 1]; r.rank = p && p.wins === r.wins && p.games === r.games ? p.rank : i + 1; }); return rows;
  }
  return { MAX: MAX, CARDS: CARDS, KINDS: KINDS, known: known, normLevel: normLevel, count: count, living: living, after: after, newGame: newGame, combo: combo, needsTarget: needsTarget, play: play, canNope: canNope, nope: nope, close: close, give: give, draw: draw, place: place,
    next: next, actor: actor, auto: auto, cheapest: cheapest, view: view, secret: secret, think: think, wantNope: wantNope, wherePut: wherePut, record: record, normRecord: normRecord, standings: standings };
});
