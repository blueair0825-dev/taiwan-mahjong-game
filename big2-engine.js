/* 歡樂大老二 big2-engine.js — 純規則/AI/結算（browser + Node UMD）
   家人規則（2026-12-21 使用者定版）：
   - 2 最大，花色 ♠>♥>♦>♣；梅花 3 先出、第一手要帶梅花 3。
   - 順子沒有 JQKA2：12345 最小，34567…10JQKA，23456 最大；
     同順比最後一張花色，只有 23456 比老二（2）的花色。
   - 三條只有最後一手能出：手上剛好剩 3 張同點數，領出時一次出完
     （白癡大老二也可以用接牌接成三條出完）。
   - 順子只能壓順子、葫蘆只能壓葫蘆，兩種不能互壓。
   - 鐵支、同花順什麼都能壓：單張、對子（含對 2）、順子、葫蘆，不限張數；
     壓下去後桌上就是 5 張，要更大的鐵支或同花順才能再壓。
   - 有人出完立刻結算：剩最多張的是大頭、再來中頭、小頭；張數一樣比最大那張
     的點數，再一樣比花色，比較大的付比較多，所以不會同分。
     大頭 50／中頭 30／小頭 20（房主可改）。剩 8 張以上加倍一次、10 張以上
     再一次、手上每張老二各一次；每次加自己那一級的金額（大頭 +50、中頭 +30、小頭 +20）。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Big2Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // 牌 id 0..51：id = (rank-3)*4 + suit；rank 3..10,J=11,Q=12,K=13,A=14,2=15
  // suit 0=♣ 1=♦ 2=♥ 3=♠（數字越大花色越大）
  var SUITS = ['♣', '♦', '♥', '♠'];
  var CLUB3 = 0;
  function rankOf(id) { return Math.floor(id / 4) + 3; }
  function suitOf(id) { return id % 4; }
  function cardId(rank, suit) { return (rank - 3) * 4 + suit; }
  function rankLabel(rank) {
    return rank === 15 ? '2' : rank === 14 ? 'A' : rank === 13 ? 'K' :
      rank === 12 ? 'Q' : rank === 11 ? 'J' : String(rank);
  }
  function cardName(id) { return SUITS[suitOf(id)] + rankLabel(rankOf(id)); }
  function cardOf(id) {
    var suit = suitOf(id);
    return { id: id, rank: rankOf(id), suit: suit, label: rankLabel(rankOf(id)),
      suitChar: SUITS[suit], red: suit === 1 || suit === 2 };
  }
  function buildDeck(rng) {
    var deck = [];
    for (var i = 0; i < 52; i++) deck.push(i);
    rng = rng || Math.random;
    for (var j = deck.length - 1; j > 0; j--) {
      var k = Math.floor(rng() * (j + 1));
      var t = deck[j]; deck[j] = deck[k]; deck[k] = t;
    }
    return deck;
  }
  function deal(rng) {
    var deck = buildDeck(rng), hands = [[], [], [], []];
    deck.forEach(function (c, i) { hands[i % 4].push(c); });
    hands.forEach(function (h) { h.sort(cmpCardAsc); });
    return hands;
  }
  // 手牌顯示由小到大：3..K,A,2；同點數花色小到大
  function cmpCardAsc(a, b) { return rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b); }
  function cmpCardDesc(a, b) { return rankOf(b) - rankOf(a) || suitOf(b) - suitOf(a); }

  /* 順子序列（小到大）：12345, 34567, 45678, ..., 10JQKA, 23456 */
  var SEQUENCES = [[14, 15, 3, 4, 5]];
  for (var s0 = 3; s0 <= 10; s0++) SEQUENCES.push([s0, s0 + 1, s0 + 2, s0 + 3, s0 + 4]);
  SEQUENCES.push([15, 3, 4, 5, 6]); // 23456 最大
  function straightInfo(ranks) {
    var key = ranks.slice().sort(function (a, b) { return a - b; }).join(',');
    for (var i = 0; i < SEQUENCES.length; i++) {
      var seq = SEQUENCES[i];
      if (seq.slice().sort(function (a, b) { return a - b; }).join(',') === key)
        return { index: i, order: seq.slice() };
    }
    return null;
  }
  var CAT = { straight: 0, fullhouse: 2, four: 3, straightflush: 4 };
  var CAT_LABEL = { straight: '順子', fullhouse: '葫蘆', four: '鐵支', straightflush: '同花順' };

  function classify(cards) {
    if (!cards || !cards.length) return null;
    var cs = cards.slice();
    if (new Set(cs).size !== cs.length) return null;
    var ranks = cs.map(rankOf), suits = cs.map(suitOf);
    if (cs.length === 1) {
      return { type: 'single', count: 1, cards: cs, key: [ranks[0], suits[0]],
        label: '單張', detail: cardName(cs[0]) };
    }
    if (cs.length === 2) {
      if (ranks[0] !== ranks[1]) return null;
      var sorted = cs.slice().sort(cmpCardDesc);
      return { type: 'pair', count: 2, cards: sorted,
        key: [ranks[0], Math.max(suits[0], suits[1]), Math.min(suits[0], suits[1])],
        label: '對' + rankLabel(ranks[0]), detail: '對' + rankLabel(ranks[0]) };
    }
    if (cs.length === 3) { // 只有最後一手能出，能不能出由 validate*/legal* 把關
      if (ranks[0] !== ranks[1] || ranks[0] !== ranks[2]) return null;
      return { type: 'trip', count: 3, cards: cs.sort(cmpCardDesc), key: [ranks[0]],
        label: '三條', detail: '三條' + rankLabel(ranks[0]) };
    }
    if (cs.length !== 5) return null;
    var counts = {};
    ranks.forEach(function (r) { counts[r] = (counts[r] || 0) + 1; });
    var groups = Object.keys(counts).map(function (r) {
      return { rank: Number(r), n: counts[r] };
    }).sort(function (a, b) { return b.n - a.n || b.rank - a.rank; });
    var isFlush = suits.every(function (s) { return s === suits[0]; });
    var st = straightInfo(ranks);
    function orderBySeq() {
      return st.order.map(function (r) {
        return cs.filter(function (c) { return rankOf(c) === r; })[0];
      });
    }
    if (st && isFlush) {
      return { type: 'straightflush', count: 5, cards: orderBySeq(),
        key: [CAT.straightflush, st.index, suits[0]],
        label: '同花順', detail: '同花順' };
    }
    if (groups[0].n === 4) {
      var quad = cs.filter(function (c) { return rankOf(c) === groups[0].rank; }).sort(cmpCardDesc);
      var kick = cs.filter(function (c) { return rankOf(c) !== groups[0].rank; });
      return { type: 'four', count: 5, cards: quad.concat(kick),
        key: [CAT.four, groups[0].rank], label: '鐵支',
        detail: '鐵支' + rankLabel(groups[0].rank) + '帶' + rankLabel(rankOf(kick[0])) };
    }
    if (groups[0].n === 3 && groups[1] && groups[1].n === 2) {
      var trip = cs.filter(function (c) { return rankOf(c) === groups[0].rank; }).sort(cmpCardDesc);
      var pair = cs.filter(function (c) { return rankOf(c) === groups[1].rank; }).sort(cmpCardDesc);
      return { type: 'fullhouse', count: 5, cards: trip.concat(pair),
        key: [CAT.fullhouse, groups[0].rank, groups[1].rank], label: '葫蘆',
        detail: '葫蘆' + rankLabel(groups[0].rank) + '帶' + rankLabel(groups[1].rank) };
    }
    if (st) {
      var ordered = orderBySeq();
      // 比花色：只有 23456 看老二（2）的花色，其他看最後一張
      var tieCard = st.index === SEQUENCES.length - 1
        ? ordered.filter(function (c) { return rankOf(c) === 15; })[0]
        : ordered[ordered.length - 1];
      return { type: 'straight', count: 5, cards: ordered,
        key: [CAT.straight, st.index, suitOf(tieCard)],
        label: '順子', detail: '順子' + st.order.map(rankLabel).join('') };
    }
    return null;
  }
  function compareCombo(a, b) { // a 大於 b 回傳正數（同張數才可比）
    if (!a || !b || a.count !== b.count) return null;
    for (var i = 0; i < Math.max(a.key.length, b.key.length); i++) {
      var d = (a.key[i] || 0) - (b.key[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  function isBomb(combo) {
    return !!combo && (combo.type === 'four' || combo.type === 'straightflush');
  }
  function beats(combo, current) {
    if (!combo) return false; // 選的牌不成牌型
    if (!current) return true;
    if (isBomb(combo) && current.count <= 2) return true; // 鐵支/同花順壓單張、對子
    // 順子只能壓順子、葫蘆只能壓葫蘆；鐵支/同花順照大小壓
    if (current.count === 5 && !isBomb(combo) && combo.type !== current.type) return false;
    var d = compareCombo(combo, current);
    return d != null && d > 0;
  }
  function combinations(arr, n) {
    var out = [];
    (function rec(start, picked) {
      if (picked.length === n) { out.push(picked.slice()); return; }
      for (var i = start; i <= arr.length - (n - picked.length); i++) {
        picked.push(arr[i]); rec(i + 1, picked); picked.pop();
      }
    })(0, []);
    return out;
  }
  /* 5 張先快速看點數：不是連號、也不是只有兩種點數，就不可能成牌（電腦試打要算很多次） */
  var SEQ_MASK = {};
  SEQUENCES.forEach(function (q) { SEQ_MASK[q.reduce(function (m, r) { return m | 1 << r; }, 0)] = true; });
  function maybeFive(a, b) {
    var m = 0, n = 0, i;
    for (i = 0; i < a.length; i++) m |= 1 << rankOf(a[i]);
    if (b) for (i = 0; i < b.length; i++) m |= 1 << rankOf(b[i]);
    for (i = m; i; i &= i - 1) n++;
    return n === 2 || (n === 5 && !!SEQ_MASK[m]);
  }
  /* 所有合法出法（不含不要）。current=null 表示領出。
     first=true 表示本局第一手，必須帶梅花 3。 */
  function legalPlays(hand, current, first) {
    var sizes = current ? [current.count] : [1, 2, 5];
    if (current && current.count <= 2) sizes.push(5); // 鐵支/同花順
    if (!current && hand.length === 3) sizes.push(3); // 最後一手三條
    var out = [], seen = {};
    sizes.forEach(function (n) {
      combinations(hand, n).forEach(function (cards) {
        if (first && cards.indexOf(CLUB3) < 0) return;
        if (n === 5 && !maybeFive(cards)) return;
        var combo = classify(cards);
        if (!combo || !beats(combo, current)) return;
        var sig = combo.cards.slice().sort(function (a, b) { return a - b; }).join(',');
        if (seen[sig]) return;
        seen[sig] = 1; out.push(combo);
      });
    });
    out.sort(function (a, b) {
      return a.count - b.count || compareCombo(a, b) || 0;
    });
    return out;
  }
  function comboCost(combo, handCount) {
    // 提示/AI 排序成本：越小越先建議。保留老二與大牌型（鐵支/同花順）。
    var twos = combo.cards.filter(function (c) { return rankOf(c) === 15; }).length;
    var cost = 0;
    if (combo.count === 5) cost += [0, 6, 10, 60, 80][CAT[combo.type]] + combo.key[1];
    else cost += combo.key[0]; // 單張/對子點數
    cost += twos * 45;
    if (combo.cards.length === handCount) cost -= 200; // 能一次出完最優先
    return cost;
  }
  /* 提示選項：跟牌時由小到大；領出時建議低成本組合（先出五張低牌型、
     低對子、低單張），再按提示換下一組。 */
  function hintOptions(hand, current, first) {
    var plays = legalPlays(hand, current, first);
    if (current) {
      // 張數不同時（鐵支/同花順壓單張、對子）排在最後
      plays.sort(function (a, b) { return a.count - b.count || compareCombo(a, b); });
    } else {
      plays.sort(function (a, b) {
        var d = comboCost(a, hand.length) - comboCost(b, hand.length);
        if (d) return d;
        return b.count - a.count || compareCombo(a, b) || 0;
      });
      // 領出提示只留每種張數/牌型的代表，避免按很多次都在換花色
      var seen = {}, filtered = [];
      plays.forEach(function (p) {
        var sig = p.type + ':' + (p.count === 5 ? p.key[1] : p.key[0]);
        if (seen[sig] && filtered.length > 6) return;
        seen[sig] = 1; filtered.push(p);
      });
      plays = filtered;
    }
    return plays;
  }
  /* ---------- 白癡大老二：接牌（2026-12-22 使用者定版） ----------
     輪到自己時，桌上那組還沒滿 5 張就能接，不管是哪一家出的、中間有沒有人喊不要；自己的牌加上桌上那組
     要湊成大老二本來就有的牌型，最多 5 張：單張→對子或 5 張、對子→葫蘆/鐵支等。
     接完那一整組就是桌上的牌，不用比大小；下一家照樣可以壓、再接（湊到 5 張為止）或不要。 */
  function comboCallName(combo) { // 喊出來的名字：3-7 順子、對 3、葫蘆 3 帶 4…
    if (!combo) return '';
    if (combo.type === 'straight' || combo.type === 'straightflush') {
      var cs = combo.cards;
      return rankLabel(rankOf(cs[0])) + '-' + rankLabel(rankOf(cs[cs.length - 1])) +
        (combo.type === 'straight' ? ' 順子' : ' 同花順');
    }
    if (combo.type === 'pair') return '對' + rankLabel(rankOf(combo.cards[0]));
    if (combo.type === 'single') return cardName(combo.cards[0]);
    return combo.detail;
  }
  function connectAllowed(current, currentSeat, seat) {
    return !!current && current.count < 5 && currentSeat >= 0 &&
      currentSeat !== seat;
  }
  function validateConnect(hand, selected, current) {
    if (!current || current.count >= 5)
      return { ok: false, reason: '現在沒有可以接的牌' };
    if (!selected || !selected.length)
      return { ok: false, reason: '先點選要接上去的牌' };
    if (new Set(selected).size !== selected.length)
      return { ok: false, reason: '選的牌重複了' };
    var inHand = selected.every(function (c) { return hand.indexOf(c) >= 0; });
    if (!inHand) return { ok: false, reason: '選的牌不在手牌裡' };
    var total = current.count + selected.length;
    if (total > 5)
      return { ok: false, reason: '接完最多 5 張，桌上已經 ' + current.count +
        ' 張，你最多只能接 ' + (5 - current.count) + ' 張' };
    var combo = classify(current.cards.concat(selected));
    if (combo && combo.type === 'trip' && selected.length !== hand.length)
      return { ok: false, reason: '三條只有最後一手才能出' };
    if (!combo)
      return { ok: false, reason: total === 2
        ? '這張跟桌上的牌接不成一對'
        : total === 5 ? '接完這 5 張不是順子、葫蘆、鐵支或同花順'
        : '接完是 ' + total + ' 張，大老二沒有這種牌型（要接成對子或 5 張）' };
    combo.connect = { base: current.cards.slice(),
      added: selected.slice().sort(cmpCardAsc) };
    combo.detail = comboCallName(combo);
    return { ok: true, combo: combo };
  }
  function legalConnects(hand, current) {
    if (!current || current.count >= 5) return [];
    var needs = current.count === 1 ? [1, 4] : [5 - current.count];
    if (hand.length === 3 - current.count) needs.push(hand.length); // 接成三條出完
    var out = [], seen = {};
    needs.forEach(function (n) {
      if (n > hand.length) return;
      combinations(hand, n).forEach(function (cards) {
        if (n + current.count === 5 && !maybeFive(cards, current.cards)) return;
        var v = validateConnect(hand, cards, current);
        if (!v.ok) return;
        var sig = v.combo.connect.added.join(',');
        if (seen[sig]) return;
        seen[sig] = 1; out.push(v.combo);
      });
    });
    return out;
  }
  function maxRankOf(cards) {
    return cards.reduce(function (m, c) { return Math.max(m, rankOf(c)); }, 0);
  }
  /* 提示用：接最多張、用的牌越小越先建議 */
  function connectHintOptions(hand, current) {
    return legalConnects(hand, current).sort(function (a, b) {
      var aa = a.connect.added, bb = b.connect.added;
      return bb.length - aa.length || maxRankOf(aa) - maxRankOf(bb) ||
        compareCombo(a, b);
    });
  }

  function validateSelection(hand, selected, current, first, currentName) {
    if (!selected || !selected.length)
      return { ok: false, reason: '先點選要出的牌' };
    var inHand = selected.every(function (c) { return hand.indexOf(c) >= 0; });
    if (!inHand) return { ok: false, reason: '選的牌不在手牌裡' };
    if (first && selected.indexOf(CLUB3) < 0)
      return { ok: false, reason: '第一手要帶梅花 3' };
    var combo = classify(selected);
    if (current && selected.length !== current.count && !beats(combo, current))
      return { ok: false, reason: '要出跟' + (currentName || '上一家') +
        '一樣張數的牌（' + current.count + ' 張）' +
        (current.count <= 2 ? '，或用鐵支、同花順壓' : '') };
    if (combo && combo.type === 'trip' && hand.length !== 3)
      return { ok: false, reason: '三條只有最後一手才能出' };
    if (!combo)
      return { ok: false, reason: selected.length === 5
        ? '這 5 張不是順子、葫蘆、鐵支或同花順'
        : selected.length === 2 ? '這兩張不是一對'
        : '只能出 1 張、1 對，或 5 張的組合' };
    if (current && current.count === 5 && !isBomb(combo) && !isBomb(current) &&
        combo.type !== current.type)
      return { ok: false, reason: current.label + '只能用更大的' + current.label +
        '壓，或用鐵支、同花順' };
    if (current && !beats(combo, current))
      return { ok: false, reason: '這組沒有大過' + current.detail };
    return { ok: true, combo: combo };
  }

  /* ---------- 牌局狀態（房主裁判用；客人只收到自己的 view） ---------- */
  function createGame(hands, opts) {
    var first = 0;
    hands.forEach(function (h, i) { if (h.indexOf(CLUB3) >= 0) first = i; });
    return {
      variant: opts && opts.variant === 'idiot' ? 'idiot' : 'normal',
      hands: hands.map(function (h) { return h.slice().sort(cmpCardAsc); }),
      turn: first, leader: first, current: null, currentSeat: -1,
      passCount: 0, firstPlay: true, history: [[], [], [], []],
      lastAction: null, winner: -1, finished: false
    };
  }
  /* opts.connect=true：白癡大老二接牌，cards 只放自己出的那幾張 */
  function applyPlay(game, seat, cards, opts) {
    if (game.finished) return { ok: false, reason: '這一局已經結束了' };
    if (seat !== game.turn) return { ok: false, reason: '還沒輪到你' };
    var isConnect = !!(opts && opts.connect);
    var v;
    if (isConnect) {
      if (game.variant !== 'idiot') return { ok: false, reason: '這個遊戲不能接牌' };
      if (game.current && game.current.count >= 5)
        return { ok: false, reason: '桌上已經是 5 張，不能再接了' };
      if (!connectAllowed(game.current, game.currentSeat, seat))
        return { ok: false, reason: '現在沒有可以接的牌' };
      v = validateConnect(game.hands[seat], cards, game.current);
    } else {
      v = validateSelection(game.hands[seat], cards, game.current,
        game.firstPlay, null);
    }
    if (!v.ok) return v;
    var combo = v.combo;
    var mine = isConnect ? combo.connect.added : combo.cards;
    if (isConnect) combo.connect.fromSeat = game.currentSeat;
    game.hands[seat] = game.hands[seat].filter(function (c) {
      return mine.indexOf(c) < 0;
    });
    game.history[seat].push(isConnect
      ? { cards: mine.slice(), label: '接成' + combo.detail, detail: combo.detail,
          pass: false, connect: true, combined: combo.cards.slice(),
          fromSeat: combo.connect.fromSeat }
      : { cards: combo.cards.slice(), label: combo.label,
          detail: combo.detail, pass: false });
    game.current = combo; game.currentSeat = seat; game.leader = seat;
    game.passCount = 0; game.firstPlay = false; game.lastTrick = null;
    game.lastAction = { seat: seat, pass: false, combo: combo };
    if (game.hands[seat].length === 0) {
      game.finished = true; game.winner = seat;
    } else {
      game.turn = (seat + 1) % 4;
    }
    return { ok: true, combo: combo, finished: game.finished, winner: game.winner };
  }
  function applyPass(game, seat) {
    if (game.finished) return { ok: false, reason: '這一局已經結束了' };
    if (seat !== game.turn) return { ok: false, reason: '還沒輪到你' };
    if (!game.current) return { ok: false, reason: '領出不能過，要出一組牌' };
    game.history[seat].push({ cards: [], label: '我過', detail: '我過', pass: true });
    game.passCount++;
    game.lastAction = { seat: seat, pass: true, combo: null };
    if (game.passCount >= 3) {
      // 三家都不要：這手牌留給畫面看（只供顯示，不影響規則），下一手出了才清掉
      game.lastTrick = { seat: game.currentSeat, combo: game.current };
      game.turn = game.currentSeat; game.leader = game.currentSeat;
      game.current = null; game.currentSeat = -1; game.passCount = 0;
      game.lastAction.newLead = true;
    } else {
      game.turn = (seat + 1) % 4;
    }
    return { ok: true };
  }

  /* ---------- 觀戰換位（下一局開始前，房主呼叫） ----------
     seats：4 格，null 或 {clientId,name,avatar,ai,connected,money,rest,left,gone}
       rest=他按了「下一局改觀戰」、left=自己按離開、gone=斷線很久
     specs：觀戰名單 {clientId,name,avatar,connected,watch,want,money}，want=排隊號碼（0=沒排）
     先讓要休息的人下來，再照排隊先後坐空位→電腦→離開→斷線很久的位子。 */
  function openSeatOrder(seats) {
    var rank = seats.map(function (s, i) {
      var r = !s || (s.rest && !s.ai) ? 0 : s.ai ? 1 : s.left ? 2 : s.gone ? 3 : -1;
      return { i: i, r: r };
    }).filter(function (x) { return x.r >= 0; });
    rank.sort(function (a, b) { return a.r - b.r || a.i - b.i; });
    return rank.map(function (x) { return x.i; });
  }
  function rotateSeats(seats, specs) {
    var out = [], up = [], down = [];
    var open = openSeatOrder(seats);
    var next = seats.map(function (s, i) {
      if (!s || s.ai || !s.rest) return s;
      out.push(asSpectator(s, i, 0)); down.push(s.name);
      return null;
    });
    var queue = specs.filter(function (x) { return x.want && x.connected; })
      .sort(function (a, b) { return a.want - b.want; });
    queue.slice(0, open.length).forEach(function (x, k) {
      var i = open[k], old = next[i];
      // 斷線很久的人位子讓出來，但還留在觀戰名單並排隊，回來能再上場
      if (old && !old.ai && !old.left) out.push(asSpectator(old, i, x.want));
      next[i] = { clientId: x.clientId, name: x.name, avatar: x.avatar, ai: false,
        connected: true, money: x.money || 0 };
      up.push(x.name);
    });
    var seated = next.map(function (s) { return s && !s.ai ? s.clientId : ''; });
    return { seats: next, up: up, down: down,
      specs: specs.filter(function (x) { return seated.indexOf(x.clientId) < 0; }).concat(out) };
  }
  /* 結算後還在等誰按「再來一局」：電腦、離開、斷線、開代打的都不用等（傳回座位號碼） */
  function nextWaiting(seats) {
    return [0, 1, 2, 3].filter(function (i) {
      var s = seats[i];
      return s && !s.ai && !s.empty && s.connected && !s.left && !s.auto && !s.ready;
    });
  }
  /* 房主不在時由誰接手：先打牌的人（自己在打的優先、開代打的其次），再來觀戰的人。
     able 是新版手機的名單（舊版不會當房主）；所有人用同一份資料算，順序一定一樣。 */
  function heirOrder(seats, specs, hostId, able) {
    function ok(s) {
      return s && !s.ai && s.connected && !s.left && s.clientId !== hostId && !!(able || {})[s.clientId];
    }
    var on = seats.filter(ok);
    return on.filter(function (s) { return !s.auto; })
      .concat(on.filter(function (s) { return s.auto; }), specs.filter(ok))
      .map(function (s) { return s.clientId; });
  }
  /* 開場抓位：order[新座位]=舊座位。人、頭像、輸贏整個搬過去，觀戰的人繼續看原本那個人 */
  function drawSeats(seats, specs, order) {
    return {
      seats: order.map(function (old, i) {
        var s = seats[old];
        if (s && s.ai) s.clientId = 'ai-seat-' + i; // 電腦的代號跟著座位，之後補電腦才不會重複
        return s;
      }),
      specs: specs.map(function (x) { x.watch = Math.max(0, order.indexOf(x.watch)); return x; })
    };
  }
  function asSpectator(s, seat, want) {
    return { clientId: s.clientId, name: s.name, avatar: s.avatar, connected: !!s.connected,
      watch: seat, want: want, money: s.money || 0 };
  }

  /* ---------- 結算 ---------- */
  function scoreHand(cards) {
    var count = cards.length, extras = [];
    var twos = cards.filter(function (c) { return rankOf(c) === 15; }).length;
    if (count >= 8) extras.push({ label: '8張以上', times: 1 });
    if (count >= 10) extras.push({ label: '10張以上', times: 1 });
    if (twos) extras.push({ label: '老二' + twos + '張', times: twos });
    var top = cards.length ? cards.slice().sort(cmpCardAsc)[count - 1] : -1;
    return { count: count, twos: twos, top: top, extras: extras,
      doubles: extras.reduce(function (n, x) { return n + x.times; }, 0),
      // 排名用：先比張數，再比最大那張的點數、花色（牌號越大越大），不會同分
      score: count * 100 + top + 1 };
  }
  var TIER_AMOUNTS = [50, 30, 20];
  var TIER_LABELS = ['大頭', '中頭', '小頭'];
  /* 金額設定清理：網路/存檔來的資料都先過這裡。
     非陣列或長度不對用預設；每格取整、夾 0..1000，並強制大頭≥中頭≥小頭。 */
  function sanitizeAmounts(a) {
    if (!Array.isArray(a) || a.length !== 3) return TIER_AMOUNTS.slice();
    var out = a.map(function (x, i) {
      var n = Math.round(Number(x));
      if (!isFinite(n)) n = TIER_AMOUNTS[i];
      return Math.max(0, Math.min(1000, n));
    });
    out[1] = Math.min(out[1], out[0]);
    out[2] = Math.min(out[2], out[1]);
    return out;
  }
  function settle(hands, winner, amounts) {
    var tierAmounts = sanitizeAmounts(amounts);
    var losers = [0, 1, 2, 3].filter(function (s) { return s !== winner; })
      .map(function (seat) {
        var sc = scoreHand(hands[seat]);
        return { seat: seat, cards: hands[seat].slice().sort(cmpCardAsc),
          count: sc.count, twos: sc.twos, top: sc.top, score: sc.score,
          extras: sc.extras, doubles: sc.doubles, base: 0, tie: false, pay: 0, tier: '' };
      }).sort(function (a, b) { return b.score - a.score || a.seat - b.seat; });
    losers.forEach(function (l, i) {
      l.tier = TIER_LABELS[i]; l.base = tierAmounts[i];
      l.pay = l.base * (1 + l.doubles); // 每加倍一次，多付一份自己那一級的金額
      l.extras.forEach(function (x) { x.pay = x.times * l.base; });
      l.tie = losers.some(function (x) { return x !== l && x.count === l.count; }); // 張數一樣，比了最大張
    });
    var gain = losers.reduce(function (sum, l) { return sum + l.pay; }, 0);
    var bySeat = {};
    losers.forEach(function (l) { bySeat[l.seat] = l; });
    return { winner: winner, losers: losers, bySeat: bySeat, winnerGain: gain,
      amounts: tierAmounts };
  }

  /* ---------- AI ---------- */
  /* opts.canConnect=true（白癡大老二、桌上那組還沒滿 5 張）：電腦也會接牌。
     回傳的組合帶 connect 就是接牌（connect.added 是要出的牌）。 */
  function aiChoose(hand, current, first, opts) {
    opts = opts || {};
    var normal = aiChooseNormal(hand, current, first, opts);
    if (!opts.canConnect || !current) return normal;
    var connects = legalConnects(hand, current);
    if (!connects.length) return normal;
    var finish = connects.filter(function (c) { return c.connect.added.length === hand.length; });
    if (finish.length) return finish[0];
    if (normal && normal.cards.length === hand.length) return normal;
    var oppMin = opts.oppMinRemaining == null ? 13 : opts.oppMinRemaining;
    var nextRemaining = opts.nextRemaining == null ? 13 : opts.nextRemaining;
    var danger = oppMin <= 2 || nextRemaining <= 2;
    // 手上的鐵支不拆來接；早盤不拿老二來接
    var counts = {};
    hand.forEach(function (c) { counts[rankOf(c)] = (counts[rankOf(c)] || 0) + 1; });
    var ok = connects.filter(function (c) {
      var added = c.connect.added;
      if (c.type !== 'four' && added.some(function (x) { return counts[rankOf(x)] === 4; }))
        return false;
      var twos = added.filter(function (x) { return rankOf(x) === 15; }).length;
      return !twos || danger || hand.length <= 5;
    });
    if (!ok.length) return normal;
    ok.sort(function (a, b) {
      var aa = a.connect.added, bb = b.connect.added;
      if (danger) return compareCombo(b, a) || bb.length - aa.length;
      return bb.length - aa.length || maxRankOf(aa) - maxRankOf(bb);
    });
    var best = ok[0], added = best.connect.added;
    if (!normal) return best;
    // 接得起來就先接，不急著拿鐵支/同花順壓單張、對子
    if (!danger && isBomb(normal) && current.count <= 2) return best;
    // 接牌出的張數比較多就接；一樣多就看哪個用的牌比較小
    if (added.length > normal.cards.length) return best;
    if (added.length === normal.cards.length &&
        maxRankOf(added) <= maxRankOf(normal.cards)) return best;
    return normal;
  }
  function aiChooseNormal(hand, current, first, opts) {
    var plays = legalPlays(hand, current, first);
    if (!plays.length) return null; // 只能不要
    var finish = plays.filter(function (p) { return p.cards.length === hand.length; });
    if (finish.length) return finish[0];
    if (!current) {
      var leads = hintOptions(hand, null, first);
      // 領出避免一開始就丟鐵支/同花順（hint 排序已把成本拉高，這裡再擋）
      var soft = leads.filter(function (p) {
        return p.type !== 'four' && p.type !== 'straightflush';
      });
      return (soft.length ? soft : leads)[0];
    }
    plays.sort(function (a, b) { return a.count - b.count || compareCombo(a, b); });
    var best = plays[0];
    var oppMin = opts.oppMinRemaining == null ? 13 : opts.oppMinRemaining;
    var nextRemaining = opts.nextRemaining == null ? 13 : opts.nextRemaining;
    var danger = oppMin <= 2 || nextRemaining <= 2;
    var usesTwo = best.cards.some(function (c) { return rankOf(c) === 15; });
    var bomb = isBomb(best);
    if (!danger && hand.length > 6) {
      if (bomb) return null; // 早盤保留大牌型
      if (usesTwo && current.count === 1 && rankOf(current.cards[0]) <= 13)
        return null; // 對方出小單張，不用老二去壓
      if (usesTwo && best.count === 2 && hand.length > 9) return null;
    }
    return best;
  }

  /* ---------- 會試打的 AI（兩種大老二都用，2026-12-26） ----------
     只用看得到的：自己的牌、桌上出過的牌、別家剩幾張。沒看到的牌隨機分給別家，
     幾種出法各試打到完，挑平均輸贏最好的。試打時四家都用上面的 aiChoose。 */
  function aiObserve(game, seat) {
    var seen = [];
    game.history.forEach(function (h) { h.forEach(function (e) { if (!e.pass) seen = seen.concat(e.cards); }); });
    return { variant: game.variant, seat: seat, hand: game.hands[seat].slice(), seen: seen,
      counts: game.hands.map(function (h) { return h.length; }), current: game.current,
      currentSeat: game.currentSeat, passCount: game.passCount, first: game.firstPlay };
  }
  function aiOpts(game, seat) {
    var min = 13;
    game.hands.forEach(function (h, i) { if (i !== seat) min = Math.min(min, h.length); });
    return { oppMinRemaining: min, nextRemaining: game.hands[(seat + 1) % 4].length,
      canConnect: game.variant === 'idiot' && connectAllowed(game.current, game.currentSeat, seat) };
  }
  function aiApply(game, seat, choice) {
    return !choice ? applyPass(game, seat) : choice.connect
      ? applyPlay(game, seat, choice.connect.added, { connect: true }) : applyPlay(game, seat, choice.cards);
  }
  /* 先憑直覺把出法排名：出完這手後，剩下的牌還要幾手、難不難出去（分數越小越好） */
  function aiRank(o, unseen) {
    var hand = o.hand, cur = o.current, next = o.counts[(o.seat + 1) % 4], left = {}, bit = {}, memo = {}, full = (1 << hand.length) - 1;
    var min = Math.min.apply(null, o.counts.filter(function (_, i) { return i !== o.seat; }));
    unseen.forEach(function (c) { left[rankOf(c)] = (left[rankOf(c)] || 0) + 1; });
    hand.forEach(function (c, i) { bit[c] = 1 << i; });
    function mask(cards) { return cards.reduce(function (m, c) { return m | bit[c]; }, 0); }
    function one(c) { // 這張單張多容易沒人壓
      var n = unseen.filter(function (x) { return x > c; }).length; return Math.pow(1 - n / (unseen.length || 1), 3);
    }
    function two(rank) { var n = 0; for (var r = rank + 1; r < 16; r++) if (left[r] > 1) n++; return Math.pow(1 - n / 12, 3) * 0.98; }
    function strength(k) {
      return k.count === 1 ? one(k.cards[0]) : k.count === 2 ? two(rankOf(k.cards[0])) :
        k.type === 'straight' ? 0.45 + 0.04 * k.key[1] : k.type === 'fullhouse' ? 0.6 + 0.02 * k.key[1] : 1;
    }
    var fives = legalPlays(hand, null, false).filter(function (k) { return k.count === 5; }).map(function (k) {
      return { m: mask(k.cards), c: k.type === 'straight' ? 0.72 - 0.02 * k.key[1] : k.type === 'fullhouse' ? 0.61 - 0.02 * k.key[1] : -0.25 };
    });
    function loose(m) { // 不湊 5 張：單張和對子 [總難度, 最難的那手（留到最後出，不用怕被壓）]
      var by = {}, sum = 0, max = 0, r, a;
      function add(c) { sum += c; if (c > max) max = c; }
      hand.forEach(function (c) { if (m & bit[c]) (by[rankOf(c)] = by[rankOf(c)] || []).push(c); });
      for (r in by) {
        a = by[r]; if (a.length > 1) add(1 - two(+r)); if (a.length > 3) add(1 - two(+r));
        if (a.length % 2) add(1 - one(Math.max.apply(null, a)));
      }
      return [sum, max];
    }
    function split(m) { // 剩下的牌怎麼拆最好出
      if (memo[m]) return memo[m]; var best = loose(m);
      fives.forEach(function (f) {
        if ((m & f.m) !== f.m) return; var t = split(m & ~f.m), s = t[0] + f.c, x = Math.max(t[1], f.c);
        if (s - x < best[0] - best[1]) best = [s, x];
      });
      return memo[m] = best;
    }
    function rest(m) { var t = split(m), n = 0, x; for (x = m; x; x &= x - 1) n++; return t[0] - t[1] + 0.05 * n + (n ? 0.35 : 0); }
    var list = legalPlays(hand, cur, o.first).map(function (k) { return { k: k, a: k.cards }; });
    if (o.variant === 'idiot' && connectAllowed(cur, o.currentSeat, o.seat))
      list = list.concat(legalConnects(hand, cur).map(function (k) { return { k: k, a: k.connect.added }; }));
    var finish = list.filter(function (x) { return x.a.length === hand.length; });
    if (finish.length) return finish.slice(0, 1);
    // 下家剩 1 張、又只能領單張：固定出最大的，別送他贏
    if (!cur && next === 1 && !o.first && list.every(function (x) { return x.k.count === 1; }))
      return [list.reduce(function (a, b) { return b.a[0] > a.a[0] ? b : a; })];
    list.forEach(function (x) {
      var s = strength(x.k); x.s = rest(full & ~mask(x.a)) - 0.15 * s;
      if (x.k.count === 1) x.s += (next === 1 ? 2.2 : min === 1 ? 1.1 : 0) * (1 - s);
      if (x.k.count <= 2 && next === 2) x.s += 0.5 * (1 - s);
    });
    if (cur) list.push({ k: null, a: [], s: rest(full) + (min <= 2 ? 0.62 : 0.12) }); // 不要
    return list.sort(function (a, b) { return a.s - b.s; });
  }
  /* 分段想：step() 每次只走試打裡的一手，畫面才不會卡；想夠了回 false。隨時可以拿 best() */
  function aiThinker(o, worlds, rng) {
    var known = {}, unseen = [], i, KEEP = 5; rng = rng || Math.random; worlds = worlds || 16;
    o.seen.concat(o.hand).forEach(function (c) { known[c] = true; });
    for (i = 0; i < 52; i++) if (!known[i]) unseen.push(i);
    var picks = aiRank(o, unseen).slice(0, KEEP), sum = picks.map(function () { return 0; }), done = 0, at = 0, hands, game = null, part = [];
    function shuffle() {
      for (var j = unseen.length - 1; j > 0; j--) { var k = Math.floor(rng() * (j + 1)), t = unseen[j]; unseen[j] = unseen[k]; unseen[k] = t; }
      var p = 0; hands = o.counts.map(function (n, s) { if (s === o.seat) return o.hand.slice(); p += n; return unseen.slice(p - n, p).sort(cmpCardAsc); });
    }
    function step() {
      if (picks.length < 2 || done >= worlds) return false;
      if (!game) {
        if (!at) shuffle();
        game = { variant: o.variant, hands: hands.slice(), turn: o.seat, leader: o.seat, current: o.current, currentSeat: o.currentSeat,
          passCount: o.passCount, firstPlay: o.first, history: [[], [], [], []], lastAction: null, winner: -1, finished: false };
        aiApply(game, o.seat, picks[at].k);
      } else aiApply(game, game.turn, aiChoose(game.hands[game.turn], game.current, game.firstPlay, aiOpts(game, game.turn)));
      if (game.finished) {
        var z = settle(game.hands, game.winner); part[at] = game.winner === o.seat ? z.winnerGain : -z.bySeat[o.seat].pay; game = null;
        if (++at === picks.length) { at = 0; done++; part.forEach(function (v, n) { sum[n] += v; }); } // 每種出法都打過才算一輪，比較才公平
      }
      return done < worlds;
    }
    function best() { var b = 0; sum.forEach(function (v, n) { if (v > sum[b]) b = n; }); return picks[b].k; } // 一輪都沒打完就用直覺
    return { step: step, best: best, done: function () { return done; } };
  }

  /* ---------- 理牌 ---------- */
  var SORT_MODES = [
    { id: 'size', label: '照大小排' },
    { id: 'combo', label: '組合排' },
    { id: 'suit', label: '照花色排' }
  ];
  function sortHand(cards, mode) {
    var cs = cards.slice();
    if (mode === 'suit') {
      return cs.sort(function (a, b) {
        return suitOf(b) - suitOf(a) || rankOf(a) - rankOf(b);
      });
    }
    if (mode === 'combo') {
      var counts = {};
      cs.forEach(function (c) { counts[rankOf(c)] = (counts[rankOf(c)] || 0) + 1; });
      return cs.sort(function (a, b) {
        var ga = counts[rankOf(a)] >= 2 ? 0 : 1;
        var gb = counts[rankOf(b)] >= 2 ? 0 : 1;
        return ga - gb || rankOf(a) - rankOf(b) || suitOf(b) - suitOf(a);
      });
    }
    return cs.sort(cmpCardAsc);
  }

  return {
    SUITS: SUITS, CLUB3: CLUB3, SEQUENCES: SEQUENCES, SORT_MODES: SORT_MODES,
    rankOf: rankOf, suitOf: suitOf, cardId: cardId, rankLabel: rankLabel,
    cardName: cardName, cardOf: cardOf, buildDeck: buildDeck, deal: deal,
    cmpCardAsc: cmpCardAsc, classify: classify, compareCombo: compareCombo,
    beats: beats, legalPlays: legalPlays, hintOptions: hintOptions,
    validateSelection: validateSelection, createGame: createGame,
    applyPlay: applyPlay, applyPass: applyPass,
    scoreHand: scoreHand, settle: settle, sanitizeAmounts: sanitizeAmounts,
    TIER_AMOUNTS: TIER_AMOUNTS, aiChoose: aiChoose, aiObserve: aiObserve, aiOpts: aiOpts, aiThinker: aiThinker,
    comboCallName: comboCallName, connectAllowed: connectAllowed,
    validateConnect: validateConnect, legalConnects: legalConnects,
    connectHintOptions: connectHintOptions,
    openSeatOrder: openSeatOrder, rotateSeats: rotateSeats, drawSeats: drawSeats, heirOrder: heirOrder, nextWaiting: nextWaiting, asSpectator: asSpectator,
    sortHand: sortHand
  };
});
