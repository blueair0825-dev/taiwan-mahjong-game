/* 歡樂台灣麻將 engine.js — Taiwan 16-tile mahjong engine (browser + Node UMD) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MJ = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Tile ids: 0-8 萬, 9-17 筒, 18-26 條, 27-30 東南西北, 31-33 中發白, 34-41 花(春夏秋冬梅蘭菊竹)
  var WINDS = ['東', '南', '西', '北'];
  // 台灣打法：牌牆最後 16 張保留不摸，摸到剩 16 張就流局。
  // 畫面「剩 X 張」顯示可摸張數（牌牆張數－16），不是牌牆全部張數。
  var WALL_RESERVE = 16;
  /* 頭像目錄：8 款原創漫畫人物＋4 款動物。只同步 id，不傳圖片；
     房主會用白名單驗證客人送來的 id，避免任意字串進畫面。 */
  var AVATARS = [
    { id: 'handsome', label: '帥哥' }, { id: 'beauty', label: '美女' },
    { id: 'uncle', label: '阿伯' }, { id: 'aunt', label: '阿姨' },
    { id: 'brother', label: '阿弟' }, { id: 'sister', label: '阿妹' },
    { id: 'glasses', label: '眼鏡男' }, { id: 'cap', label: '帽子男' },
    { id: 'cat', label: '貓咪' }, { id: 'dog', label: '狗狗' },
    { id: 'panda', label: '熊貓' }, { id: 'rabbit', label: '兔子' },
    // 小鳥：圖在 birds.js；voice＝小朋友下樓梯借用哪個人物的叫聲
    { id: 'birda', label: '紅眼鳥', voice: 'cat' },
    { id: 'birdb', label: '黑頭鳥', voice: 'panda' },
    { id: 'birdc', label: '藍鳥', voice: 'dog' },
    { id: 'birdd', label: '山雀', voice: 'rabbit' },
    { id: 'birde', label: '灰黃鳥', voice: 'cat' },
    { id: 'birdf', label: '綠鳩', voice: 'panda' },
    { id: 'birdg', label: '白臉鳥', voice: 'rabbit' },
    { id: 'birdh', label: '唱歌鳥', voice: 'dog' },
    { id: 'birdi', label: '五色鳥', voice: 'cat' },
    { id: 'birdj', label: '瞇眼鳥', voice: 'rabbit' },
    { id: 'birdk', label: '蜂虎', voice: 'panda' },
    { id: 'birdl', label: '藍頭鳥', voice: 'dog' },
    { id: 'birdm', label: '鴨子', voice: 'panda' },
    { id: 'birdn', label: '晚安鳥', voice: 'rabbit' },
    { id: 'birdo', label: '八色鳥', voice: 'cat' },
    // 主人家的狗狗：圖在 dogs.js
    { id: 'doga', label: '舞獅狗', voice: 'dog' },
    { id: 'dogb', label: '福氣狗', voice: 'dog' },
    { id: 'dogc', label: '紅帽狗', voice: 'dog' },
    { id: 'dogd', label: '趴趴狗', voice: 'dog' },
    { id: 'doge', label: '大笑狗', voice: 'dog' },
    { id: 'dogf', label: '乖乖狗', voice: 'dog' },
    { id: 'dogg', label: '藍帽狗', voice: 'dog' },
    { id: 'dogh', label: '橘子狗', voice: 'dog' },
    { id: 'dogi', label: '圍巾狗', voice: 'dog' },
    { id: 'dogj', label: '睡覺狗', voice: 'dog' },
    { id: 'dogk', label: '草地狗', voice: 'dog' },
    { id: 'dogl', label: '麋鹿狗', voice: 'dog' },
    { id: 'dogm', label: '娃娃狗', voice: 'dog' },
    { id: 'dogn', label: '夕陽狗', voice: 'dog' },
    { id: 'dogo', label: '微笑狗', voice: 'dog' }
  ];
  var AVATAR_IDS = AVATARS.map(function (a) { return a.id; });
  /* 所有遊戲的電腦名字與頭像都看這裡：用三國人物，老人家一聽就知道是電腦、不是家人。
     唸起來差別大，播報好分辨；趙雲是備用的第四位。這幾個頭像不放進選頭像的清單。 */
  var AI_IDENTITIES = [
    { name: '張飛', avatar: 'zhangfei' }, { name: '關公', avatar: 'guangong' },
    { name: '劉備', avatar: 'liubei' }, { name: '趙雲', avatar: 'zhaoyun' }
  ];
  function isAIAvatar(id) { return AI_IDENTITIES.some(function (a) { return a.avatar === id; }); }
  // 以前存的牌局裡電腦叫媽媽、弟弟、妹妹、爸爸：接著玩時換成新名字，真人不動
  var OLD_AI_NAMES = ['媽媽', '弟弟', '妹妹', '爸爸'];
  function renameOldAI(players) {
    (players || []).forEach(function (p) {
      var k = p && (p.isAI || p.ai) ? OLD_AI_NAMES.indexOf(p.name) : -1;
      if (k < 0) return;
      p.name = AI_IDENTITIES[k].name; p.avatar = AI_IDENTITIES[k].avatar;
    });
    return players;
  }
  // 自己的照片：代號 ph-xxxx，圖由 photos.js 管理
  function isPhotoAvatar(id) { return typeof id === 'string' && /^ph-[0-9a-z]{6,14}$/.test(id); }
  function normalizeAvatarId(id, fallback) {
    if (AVATAR_IDS.indexOf(id) >= 0 || isPhotoAvatar(id) || isAIAvatar(id)) return id;
    if (AVATAR_IDS.indexOf(fallback) >= 0 || isAIAvatar(fallback)) return fallback;
    return 'handsome';
  }
  function defaultAvatarForName(name) {
    name = String(name || '');
    var ai = AI_IDENTITIES.filter(function (a) { return a.name === name; })[0];
    if (ai) return ai.avatar;
    if (name.indexOf('媽媽') >= 0 || name.indexOf('阿姨') >= 0) return 'aunt';
    if (name.indexOf('弟弟') >= 0 || name.indexOf('阿弟') >= 0) return 'brother';
    if (name.indexOf('妹妹') >= 0 || name.indexOf('阿妹') >= 0) return 'sister';
    if (name.indexOf('爸爸') >= 0 || name.indexOf('阿伯') >= 0) return 'uncle';
    if (name.indexOf('老婆') >= 0) return 'beauty';
    return 'handsome';
  }
  var NUM_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  var FLOWER_NAMES = ['春', '夏', '秋', '冬', '梅', '蘭', '菊', '竹'];
  function tileName(t) {
    if (t < 9) return NUM_CN[t] + '萬';
    if (t < 18) return NUM_CN[t - 9] + '筒';
    if (t < 27) return NUM_CN[t - 18] + '條';
    if (t < 31) return WINDS[t - 27];
    if (t < 34) return ['中', '發', '白'][t - 31];
    return FLOWER_NAMES[t - 34];
  }
  function isFlower(t) { return t >= 34; }
  function isHonor(t) { return t >= 27 && t < 34; }
  function isTerminalOrHonor(t) { return t >= 27 || t % 9 === 0 || t % 9 === 8; }
  function suitOf(t) { return t < 9 ? 0 : t < 18 ? 1 : t < 27 ? 2 : 3; }
  function buildWall(rng) {
    var wall = [];
    for (var t = 0; t < 34; t++) for (var i = 0; i < 4; i++) wall.push(t);
    for (var f = 34; f < 42; f++) wall.push(f);
    rng = rng || Math.random;
    for (var j = wall.length - 1; j > 0; j--) {
      var k = Math.floor(rng() * (j + 1));
      var tmp = wall[j]; wall[j] = wall[k]; wall[k] = tmp;
    }
    return wall;
  }
  function countsOf(tiles) {
    var c = new Array(34).fill(0);
    tiles.forEach(function (t) { if (t < 34) c[t]++; });
    return c;
  }
  function sortTiles(tiles) { return tiles.slice().sort(function (a, b) { return a - b; }); }
  /* 手牌排列（每人自己選、記在自己手機）：四類順序可拖拉/箭頭調整，
     預設 萬子(0) -> 餅子(1) -> 條子(2) -> 字牌(3)；同類內照數字小到大，
     字牌照東南西北中發白。只影響自己畫面手牌顯示，不影響牌局與其他人。 */
  var HAND_SORT_DEFAULT = [0, 1, 2, 3];
  function normalizeHandSortOrder(value) {
    var raw = [];
    if (Array.isArray(value)) raw = value;
    else if (typeof value === 'string') raw = value.split(/[^0-3]+/);
    var out = [];
    raw.forEach(function (x) {
      var n = Number(x);
      if (n >= 0 && n <= 3 && Math.floor(n) === n && out.indexOf(n) < 0) out.push(n);
    });
    HAND_SORT_DEFAULT.forEach(function (n) { if (out.indexOf(n) < 0) out.push(n); });
    return out;
  }
  function sortTilesByHandOrder(tiles, order) {
    var ord = normalizeHandSortOrder(order);
    var rank = {};
    ord.forEach(function (suit, i) { rank[suit] = i; });
    return (tiles || []).slice().sort(function (a, b) {
      return (rank[suitOf(a)] - rank[suitOf(b)]) || (a - b);
    });
  }
  // 拖拉放下：把 from 位置的類別移到 to 位置（其餘依序補位）
  function moveHandSortGroup(order, from, to) {
    var ord = normalizeHandSortOrder(order);
    from = Math.max(0, Math.min(3, Math.floor(Number(from) || 0)));
    to = Math.max(0, Math.min(3, Math.floor(Number(to) || 0)));
    var item = ord.splice(from, 1)[0];
    ord.splice(to, 0, item);
    return ord;
  }
  // 左右箭頭備用：跟旁邊那類交換位置（到邊不動）
  function swapHandSortGroup(order, index, dir) {
    var ord = normalizeHandSortOrder(order);
    index = Math.floor(Number(index));
    var j = index + (dir < 0 ? -1 : 1);
    if (!(index >= 0 && index <= 3) || j < 0 || j > 3) return ord;
    var tmp = ord[index]; ord[index] = ord[j]; ord[j] = tmp;
    return ord;
  }

  /* ---------- win detection / decomposition ---------- */
  // Enumerate decompositions of counts into `setsNeeded` sets + 1 pair.
  function decompositions(counts, setsNeeded, limit) {
    var results = [];
    limit = limit || 24;
    var c = counts.slice();
    for (var pair = 0; pair < 34 && results.length < limit; pair++) {
      if (c[pair] < 2) continue;
      c[pair] -= 2;
      extractSets(c, setsNeeded, [], pair, results, limit);
      c[pair] += 2;
    }
    return results;
  }
  function extractSets(c, needed, acc, pair, results, limit) {
    if (results.length >= limit) return;
    if (needed === 0) {
      if (c.every(function (x) { return x === 0; }))
        results.push({ pair: pair, sets: acc.slice() });
      return;
    }
    var i = 0;
    while (i < 34 && c[i] === 0) i++;
    if (i >= 34) return;
    // triplet
    if (c[i] >= 3) {
      c[i] -= 3; acc.push({ type: 'triplet', tile: i });
      extractSets(c, needed - 1, acc, pair, results, limit);
      acc.pop(); c[i] += 3;
    }
    // sequence
    if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--; c[i + 1]--; c[i + 2]--;
      acc.push({ type: 'sequence', tile: i });
      extractSets(c, needed - 1, acc, pair, results, limit);
      acc.pop(); c[i]++; c[i + 1]++; c[i + 2]++;
    }
  }
  function isWinningCounts(counts, meldCount) {
    return decompositions(counts, 5 - meldCount, 1).length > 0;
  }
  function isWinningHand(handTiles, meldCount) {
    return isWinningCounts(countsOf(handTiles), meldCount);
  }
  // Tiles that would complete the hand (hand currently 3n+1 concealed tiles)
  function waitingTiles(handTiles, meldCount) {
    var c = countsOf(handTiles), waits = [];
    for (var t = 0; t < 34; t++) {
      if (c[t] >= 4) continue;
      c[t]++;
      if (isWinningCounts(c, meldCount)) waits.push(t);
      c[t]--;
    }
    return waits;
  }

  /* ---------- shanten (standard hand, no seven pairs) ----------
     Per-suit decomposition: each suit yields Pareto (mentsu, taatsu, pair)
     options; combining 3 suits + honors is tiny and fast enough for AI. */
  // 聽牌瞇牌判定：摸牌前（手牌去掉摸進那張）是否已聽牌、摸進後是否自摸。
  // 前端（單人/房主/連線客人）都只用自己的手牌本地判定，不需別人資料。
  function peekDrawInfo(handTiles, drawnTile, meldCount) {
    var hand = (handTiles || []).slice();
    var idx = hand.indexOf(drawnTile);
    if (idx < 0 || drawnTile == null)
      return { tenpai: false, waits: [], tsumo: false };
    var before = hand.slice();
    before.splice(idx, 1);
    var waits = waitingTiles(before, meldCount || 0);
    return {
      tenpai: waits.length > 0,
      waits: waits,
      tsumo: waits.indexOf(drawnTile) >= 0 && isWinningHand(hand, meldCount || 0)
    };
  }

  var suitPatternCache = {};
  function suitPatterns(c9) {
    var key = c9.join('');
    if (suitPatternCache[key]) return suitPatternCache[key];
    var seen = {}, out = [], visited = {};
    var c = c9.slice();
    (function dfs(i, m, t, p) {
      var vk = c.join('') + '|' + i + ',' + m + ',' + t + ',' + p;
      if (visited[vk]) return; visited[vk] = 1;
      while (i < 9 && c[i] === 0) i++;
      if (i >= 9) {
        var k = m + ',' + t + ',' + p;
        if (!seen[k]) { seen[k] = 1; out.push([m, t, p]); }
        return;
      }
      if (c[i] >= 3) { c[i] -= 3; dfs(i, m + 1, t, p); c[i] += 3; }
      if (i <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--; c[i + 1]--; c[i + 2]--; dfs(i, m + 1, t, p); c[i]++; c[i + 1]++; c[i + 2]++;
      }
      if (!p && c[i] >= 2) { c[i] -= 2; dfs(i, m, t, 1); c[i] += 2; }
      if (c[i] >= 2) { c[i] -= 2; dfs(i, m, t + 1, p); c[i] += 2; }
      if (i <= 7 && c[i + 1] > 0) { c[i]--; c[i + 1]--; dfs(i, m, t + 1, p); c[i]++; c[i + 1]++; }
      if (i <= 6 && c[i + 2] > 0) { c[i]--; c[i + 2]--; dfs(i, m, t + 1, p); c[i]++; c[i + 2]++; }
      c[i]--; dfs(i, m, t, p); c[i]++;
    })(0, 0, 0, 0);
    // pareto prune: drop dominated
    out = out.filter(function (a) {
      return !out.some(function (b) {
        return b !== a && b[0] >= a[0] && b[1] >= a[1] && b[2] >= a[2] &&
          (b[0] > a[0] || b[1] > a[1] || b[2] > a[2]);
      });
    });
    suitPatternCache[key] = out;
    return out;
  }
  function honorPatterns(c7) {
    var seen = {}, out = [];
    (function dfs(i, m, t, p) {
      if (i >= 7) {
        var k = m + ',' + t + ',' + p;
        if (!seen[k]) { seen[k] = 1; out.push([m, t, p]); }
        return;
      }
      var n = c7[i];
      if (n >= 3) dfs(i + 1, m + 1, t, p);
      if (n >= 2) { if (!p) dfs(i + 1, m, t, 1); dfs(i + 1, m, t + 1, p); }
      dfs(i + 1, m, t, p);
    })(0, 0, 0, 0);
    return out;
  }
  // 每門花色的組合只算一次；四門逐一合併成「幾組面子＋有沒有眼 → 最多幾個搭子」，
  // 不必展開全部組合（厲害版電腦往後試算要呼叫很多次）。
  var suitPatternByCode = {}, honorPatternByCode = {};
  function groupPatterns(counts, from, len) {
    var code = 0;
    for (var i = from; i < from + len; i++) code = code * 5 + counts[i];
    var cache = len === 9 ? suitPatternByCode : honorPatternByCode;
    return cache[code] || (cache[code] = len === 9
      ? suitPatterns(counts.slice(from, from + 9)) : honorPatterns(counts.slice(from, from + 7)));
  }
  function mergePatterns(table, patterns) {
    var out = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1]; // [面子 × 2 + 眼] = 搭子
    for (var i = 0; i < 12; i++) {
      if (table[i] < 0) continue;
      for (var j = 0; j < patterns.length; j++) {
        var p = patterns[j], m = (i >> 1) + p[0];
        if (m > 5) continue;
        var k = m * 2 + ((i & 1) | p[2]), t = table[i] + p[1];
        if (t > out[k]) out[k] = t;
      }
    }
    return out;
  }
  function shantenCounts(counts, meldCount) {
    var table = [0, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1], best = 99;
    table = mergePatterns(table, groupPatterns(counts, 0, 9));
    table = mergePatterns(table, groupPatterns(counts, 9, 9));
    table = mergePatterns(table, groupPatterns(counts, 18, 9));
    table = mergePatterns(table, groupPatterns(counts, 27, 7));
    for (var i = 0; i < 12; i++) {
      var m = (i >> 1) + meldCount;
      if (table[i] < 0 || m > 5) continue;
      var s = 10 - 2 * m - Math.min(table[i], 5 - m) - (i & 1);
      if (s < best) best = s;
    }
    return best;
  }
  function shanten(handTiles, meldCount) { return shantenCounts(countsOf(handTiles), meldCount); }
  function ukeire(handTiles, meldCount, visibleCounts) {
    var base = shanten(handTiles, meldCount), total = 0, kinds = 0;
    var c = countsOf(handTiles);
    var candidates = {};
    handTiles.forEach(function (t) {
      if (t >= 27) candidates[t] = 1;
      else for (var d = -2; d <= 2; d++) {
        var r = t % 9 + d;
        if (r >= 0 && r <= 8) candidates[t - t % 9 + r] = 1;
      }
    });
    Object.keys(candidates).map(Number).forEach(function (t) {
      if (c[t] >= 4) return;
      c[t]++;
      if (shantenCounts(c, meldCount) < base) {
        kinds++;
        total += Math.max(0, 4 - c[t] + 1 - (visibleCounts ? visibleCounts[t] : 0));
      }
      c[t]--;
    });
    return { kinds: kinds, count: total };
  }
  /* ---------- scoring ---------- */
  // opts: handTiles (concealed incl winning tile), melds, flowers, seatWind,
  // prevailingWind, isDealer, dealerStreak, selfDraw, winTile, haitei, houtei,
  // kongDraw （槓上開花）, robKong （搶槓）, dealerTai （莊家台適用：
  // 莊家胡牌、或閒家胡莊家打出的牌時，結算列莊家台；連莊算法
  // 2×連數+1（含莊家台）：沒連莊 1 台、連一 3 台、連二 5 台）
  function dealerTaiCount(streak) { return 2 * Math.max(0, streak || 0) + 1; }
  function dealerTaiName(streak) {
    var n = Math.max(0, streak || 0);
    if (!n) return '莊家';
    var cn = ['','一','二','三','四','五','六','七','八','九'][n] || String(n);
    return '莊家連' + cn;
  }
  function scoreHand(opts) {
    var melds = opts.melds || [];
    var counts = countsOf(opts.handTiles);
    var decomps = decompositions(counts, 5 - melds.length, 48);
    if (!decomps.length) return null;
    var best = null;
    decomps.forEach(function (d) {
      var r = scoreDecomp(d, opts);
      if (!best || r.total > best.total) best = r;
    });
    return best;
  }
  // 只聽一張時分清楚聽法：單釣（等將眼）/中洞（等順子中間）/邊張（等一二三的三、七八九的七）
  function singleWaitName(d, winTile) {
    if (winTile === d.pair) return '單釣';
    var seqs = d.sets.filter(function (s) {
      return s.type === 'sequence' && winTile >= s.tile && winTile <= s.tile + 2;
    });
    for (var i = 0; i < seqs.length; i++)
      if (winTile - seqs[i].tile === 1) return '中洞';
    for (var j = 0; j < seqs.length; j++) {
      var rank = seqs[j].tile % 9 + 1, pos = winTile - seqs[j].tile;
      if ((pos === 2 && rank === 1) || (pos === 0 && rank === 7)) return '邊張';
    }
    return '單釣';
  }
  function scoreDecomp(d, opts) {
    var melds = opts.melds || [];
    var items = [];
    function add(name, tai) { if (tai) items.push({ name: name, tai: tai }); }
    var sets = d.sets.map(function (s) { return { type: s.type, tile: s.tile, concealed: true }; });
    melds.forEach(function (m) {
      sets.push({
        type: (m.type === 'chi') ? 'sequence' : 'triplet',
        tile: m.type === 'chi' ? Math.min.apply(null, m.tiles) : m.tiles[0],
        kong: m.type.indexOf('kong') >= 0,
        concealed: m.type === 'ankong'
      });
    });
    var exposedMelds = melds.filter(function (m) { return m.type !== 'ankong'; }).length;
    var menqing = exposedMelds === 0;
    // suits
    var suits = {};
    sets.forEach(function (s) {
      var n = s.type === 'sequence' ? 3 : 1;
      for (var i = 0; i < n; i++) suits[suitOf(s.tile + (s.type === 'sequence' ? i : 0))] = true;
    });
    suits[suitOf(d.pair)] = true;
    var suitKeys = Object.keys(suits).map(Number);
    var numSuits = suitKeys.filter(function (s) { return s < 3; });
    var hasHonor = suitKeys.indexOf(3) >= 0;
    var allTriplet = sets.every(function (s) { return s.type === 'triplet'; });
    var allSequence = sets.every(function (s) { return s.type === 'sequence'; });

    // wait analysis
    var before = opts.handTiles.slice();
    var wi = before.indexOf(opts.winTile);
    if (wi >= 0) before.splice(wi, 1);
    var waits = waitingTiles(before, melds.length);
    var singleWait = waits.length === 1;

    if (opts.isDealer || opts.dealerTai)
      add(dealerTaiName(opts.dealerStreak), dealerTaiCount(opts.dealerStreak));
    // 天胡/地胡/人胡 8 台，取代門清自摸/自摸/門清不重複算
    var specialWin = opts.tianHu ? '天胡' : opts.diHu ? '地胡' : opts.renHu ? '人胡' : null;
    if (specialWin) add(specialWin, 8);
    else if (menqing && opts.selfDraw) add('門清自摸', 3);
    else {
      if (opts.selfDraw) add('自摸', 1);
      if (menqing) add('門清', 1);
    }
    if (exposedMelds === 5 || (melds.length === 5 && exposedMelds >= 4)) {
      if (opts.selfDraw) add('半求人', 1); else add('全求人', 2);
    }
    var pairIsValue = d.pair >= 31 || d.pair === 27 + opts.seatWind || d.pair === 27 + opts.prevailingWind;
    if (allSequence && !pairIsValue && !singleWait && melds.every(function (m) { return m.type === 'chi'; }))
      add('平胡', 2);
    if (allTriplet) add('碰碰胡', 4);
    if (numSuits.length === 0) add('字一色', 8);
    else if (numSuits.length === 1 && !hasHonor) add('清一色', 8);
    else if (numSuits.length === 1 && hasHonor) add('混一色', 4);
    // dragons：白話名稱逐項列（紅中/發財/白皮各 1 台），大/小三元維持合併一行
    var dragonTiles = sets.filter(function (s) { return s.type === 'triplet' && s.tile >= 31; })
      .map(function (s) { return s.tile; }).sort(function (a, b) { return a - b; });
    var dragonTriplets = dragonTiles.length;
    var dragonPair = d.pair >= 31;
    if (dragonTriplets === 3) add('大三元', 8);
    else if (dragonTriplets === 2 && dragonPair) add('小三元', 4);
    else dragonTiles.forEach(function (t) {
      add(['紅中', '發財', '白皮'][t - 31], 1);
    });
    // winds
    var windTriplets = sets.filter(function (s) { return s.type === 'triplet' && s.tile >= 27 && s.tile < 31; })
      .map(function (s) { return s.tile - 27; });
    // 風牌台用台灣常見叫法：碰到這一圈的風或自己座位的風叫「東風」1 台，
    // 兩個都符合時合併一行叫「東風東」2 台（南西北同理）。
    var windPair = d.pair >= 27 && d.pair < 31 && windTriplets.indexOf(d.pair - 27) < 0;
    if (windTriplets.length === 4) add('大四喜', 8);
    else if (windTriplets.length === 3 && windPair) add('小四喜', 4);
    else {
      var hasPrevailingWind = windTriplets.indexOf(opts.prevailingWind) >= 0;
      var hasSeatWind = windTriplets.indexOf(opts.seatWind) >= 0;
      if (hasPrevailingWind && hasSeatWind && opts.prevailingWind === opts.seatWind) {
        add(WINDS[opts.prevailingWind] + '風' + WINDS[opts.seatWind], 2);
      } else {
        if (hasPrevailingWind) add(WINDS[opts.prevailingWind] + '風', 1);
        if (hasSeatWind) add(WINDS[opts.seatWind] + '風', 1);
      }
    }
    // flowers：對到自己座位的花逐張列（一花/二花/三花/四花各 1 台）
    var flowers = opts.flowers || [];
    flowers.filter(function (f) { return (f - 34) % 4 === opts.seatWind; })
      .sort(function (a, b) { return a - b; })
      .forEach(function (f) { add(['一花', '二花', '三花', '四花'][(f - 34) % 4], 1); });
    var seasons = flowers.filter(function (f) { return f < 38; }).length;
    var plants = flowers.filter(function (f) { return f >= 38; }).length;
    if (seasons === 4 || plants === 4) add('花槓', 2);
    // 暗刻：手裡的刻子＋暗槓才算；碰/明槓/加槓不算。
    // 胡別人打的牌湊成的刻子算明刻（胡牌前手裡已有兩張、等第三張），要扣掉；
    // 若胡牌張是湊將眼（手裡原本一張），同牌的刻子本來就是暗刻不扣；
    // 手裡原本就有三張、胡的第四張是拿去湊順子，也一樣不扣。
    var ankongCount = melds.filter(function (m) { return m.type === 'ankong'; }).length;
    var concealedTriplets = d.sets.filter(function (x) { return x.type === 'triplet'; }).length + ankongCount;
    if (!opts.selfDraw && d.pair !== opts.winTile &&
        d.sets.some(function (x) { return x.type === 'triplet' && x.tile === opts.winTile; }) &&
        before.filter(function (t) { return t === opts.winTile; }).length === 2)
      concealedTriplets--;
    if (concealedTriplets >= 5) add('五暗刻', 8);
    else if (concealedTriplets === 4) add('四暗刻', 5);
    else if (concealedTriplets === 3) add('三暗刻', 2);
    if (singleWait) add(singleWaitName(d, opts.winTile), 1);
    if (opts.haitei) add('海底撈月', 1);
    if (opts.houtei) add('河底撈魚', 1);
    if (opts.kongDraw) add('槓上開花', 1);
    if (opts.robKong) add('搶槓', 1);
    var total = items.reduce(function (a, b) { return a + b.tai; }, 0);
    return { items: items, total: total };
  }

  /* ---------- 開局擲骰決定莊家 ----------
     台灣麻將常用三顆骰子：由房主（單人時為自己）擲骰，
     從擲骰者座位算第 1 個，依出牌方向（逆時針）數總點數，
     數到的那一家當莊家。例：總點數 5 -> 數回擲骰者自己做莊；
     總點數 6 -> 擲骰者的下家做莊。各家座位風再依莊家重排
     （莊家東、下家南、對家西、上家北，見 seatWind）。 */
  function rollDealerDice(rng, startSeat) {
    rng = rng || Math.random;
    startSeat = ((startSeat || 0) % 4 + 4) % 4;
    var dice = [0, 1, 2].map(function () { return 1 + Math.floor(rng() * 6); });
    var total = dice[0] + dice[1] + dice[2];
    return {
      dice: dice, total: total, startSeat: startSeat,
      dealer: (startSeat + total - 1) % 4
    };
  }
  // 打亂座位順序：回傳身分編號的排列（order[新座位] = 身分編號）。
  // 盡量避免跟原本順序一模一樣（不然看起來像沒打亂），四人不重複。
  function shuffleOrder(rng, n) {
    rng = rng || Math.random;
    n = n || 4;
    var order = [], i, j, tmp, tries = 0;
    do {
      order = [];
      for (i = 0; i < n; i++) order.push(i);
      for (i = n - 1; i > 0; i--) {
        j = Math.floor(rng() * (i + 1));
        tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
      tries++;
    } while (n > 1 && tries < 20 && order.every(function (v, k) { return v === k; }));
    return order;
  }
  /* 比賽開始規劃（房主/單人端執行，結果同步給所有人）：
     1) 先打亂四家座位（暱稱/真人/AI 跟著身分走）
     2) 再由擲骰者（房主/自己）在新座位擲三顆骰子抓莊家
     players: [{name,isAI}...] 以身分編號為索引；rollerIdentity: 擲骰者身分編號
     回傳 order（新座位->身分）、seatOfIdentity（身分->新座位）、
     players（新座位順序）、dice（擲骰結果，dealer 為新座位編號） */
  function planMatchStart(players, rng, rollerIdentity) {
    rng = rng || Math.random;
    rollerIdentity = rollerIdentity || 0;
    var order = shuffleOrder(rng, players.length);
    var seatOfIdentity = [];
    order.forEach(function (identity, seat) { seatOfIdentity[identity] = seat; });
    var dice = rollDealerDice(rng, seatOfIdentity[rollerIdentity]);
    return {
      order: order,
      seatOfIdentity: seatOfIdentity,
      players: order.map(function (identity) { return players[identity]; }),
      dice: dice
    };
  }

  /* ---------- game state machine (host-authoritative core) ---------- */
  // 金額設定：預設底 50 元、一台 20 元、每人初始資金 1000 元；房主可自訂底與一台。
  var BASE = 50, PER_TAI = 20, START_SCORE = 1000;
  var MONEY_LIMITS = { baseMin: 0, baseMax: 10000, perTaiMin: 1, perTaiMax: 1000, startScore: START_SCORE };
  function normalizeMoneySettings(input) {
    input = input || {};
    var base = input.base == null ? BASE : Number(input.base);
    var perTai = input.perTai == null ? PER_TAI : Number(input.perTai);
    if (!Number.isInteger(base) || base < MONEY_LIMITS.baseMin || base > MONEY_LIMITS.baseMax)
      return { ok: false, error: '底要填 0 到 10000 的整數喔' };
    if (!Number.isInteger(perTai) || perTai < MONEY_LIMITS.perTaiMin || perTai > MONEY_LIMITS.perTaiMax)
      return { ok: false, error: '一台要填 1 到 1000 的整數喔' };
    return { ok: true, base: base, perTai: perTai, startScore: START_SCORE };
  }
  function moneyAmount(money, totalTai) {
    var m = normalizeMoneySettings(money);
    if (!m.ok) m = normalizeMoneySettings(null);
    return m.base + m.perTai * totalTai;
  }
  // 比賽長度：一風 = 只打東圈（roundsTotal 1），一圈 = 東南西北四圈（4）。
  // 舊版房主/舊廣告沒帶這個值時預設一風。
  function normalizeRoundsTotal(v) { return Number(v) === 4 ? 4 : 1; }
  function roundsTotalLabel(v) { return normalizeRoundsTotal(v) === 4 ? '一圈' : '一風'; }
  // 電腦難度：easy 簡單 / normal 普通（預設）/ hard 厲害；不認得的值一律普通。
  function normalizeAiLevel(v) {
    return (v === 'easy' || v === 'hard') ? v : 'normal';
  }
  function aiLevelLabel(v) {
    var lv = normalizeAiLevel(v);
    return lv === 'easy' ? '簡單' : lv === 'hard' ? '厲害' : '普通';
  }

  /* ---------- 4 碼房號 ----------
     房主開房時把「房號 -> 房間密鑰 token」以 MQTT retained 訊息發布，
     客人輸入 4 碼查到 token 後走與邀請連結相同的加入流程。
     房主每 30 秒更新紀錄時間（心跳），離開時清除 retained；
     紀錄超過 ROOM_RECORD_FRESH_MS 沒更新視為房間已結束。
     注意：4 碼只有 9000 種組合、比較好猜，適合家人朋友；邀請連結的長密鑰較安全。 */
  var ROOM_RECORD_FRESH_MS = 180000; // 3 分鐘沒心跳 = 房間結束
  function normalizeRoomCode(input) {
    var s = String(input == null ? '' : input).replace(/[\s-]/g, '');
    return /^[1-9]\d{3}$/.test(s) ? s : null; // 1000-9999，不用開頭 0 避免唸錯
  }
  function randomRoomCode(rng) {
    rng = rng || Math.random;
    return String(1000 + Math.floor(rng() * 9000));
  }
  // record: {token, roomCode, humans, started, ts}；savedToken: 這台裝置上次加入的房間密鑰
  // 回傳 ok / missing / stale / started / full。已在房內的人（savedToken 相符）重連不受 started/full 擋。
  function roomRecordStatus(record, now, savedToken) {
    if (!record || !record.token || !normalizeRoomCode(record.roomCode)) return 'missing';
    if (!record.ts || now - record.ts > ROOM_RECORD_FRESH_MS) return 'stale';
    if (savedToken && savedToken === record.token) return 'ok';
    if (record.started) return 'started';
    if ((record.humans || 0) >= 4) return 'full';
    return 'ok';
  }

  // 房主搶房號時判斷 retained 紀錄是不是別的房間正在用（新鮮紀錄才算佔用；
  // 自己的紀錄、已結束房間的殘留紀錄都不算，可以直接覆寫發布）
  function roomRecordTaken(record, now, myToken) {
    if (!record || !record.token || record.token === myToken) return false;
    var st = roomRecordStatus(record, now, null);
    return st !== 'missing' && st !== 'stale';
  }

  // 房主回覆客人房號加入請求的判定：已在座位上的人斷線重連不受已開局/已滿擋；
  // 觀戰加入不受已開局/座位已滿擋（房滿或已開局都能觀戰），只擋觀戰人數上限。
  var MAX_SPECTATORS = 12;
  function codeJoinStatus(opts) {
    opts = opts || {};
    if (opts.alreadySeated || opts.alreadySpectator) return 'ok';
    if (opts.spectator)
      return (opts.spectators || 0) >= MAX_SPECTATORS ? 'spectator-full' : 'ok';
    if (opts.started) return 'started';
    if ((opts.humans || 0) >= 4) return 'full';
    return 'ok';
  }

  /* ---------- 觀戰模式（20261219-30） ----------
     觀戰者不佔座位：加入房間後點玩家頭像選觀看對象，房主只把該玩家的
     畫面（viewFor 該座位，含手牌與聽牌瞇牌判定所需資訊）傳給觀戰者，
     其他人的暗手牌不傳。觀戰者可文字聊天與語音，但不能出牌操作；
     看得到手牌，請不要報牌。房主隨時可踢觀戰者（大廳與對局中皆可）。 */
  function canKickSpectator(opts) {
    opts = opts || {};
    return opts.mode === 'host' && !!opts.hasSpectator;
  }
  // 觀戰觀看對象：以身分編號記（座位打亂後跟著人走），換算成遊戲座位；
  // 身分不合法（非 0-3 整數）回傳 -1，呼叫端不切換。
  function spectatorWatchSeat(watchIdentity, gameSeatOfIdentity) {
    if (!Number.isInteger(watchIdentity) || watchIdentity < 0 || watchIdentity > 3) return -1;
    var seat = (gameSeatOfIdentity || [])[watchIdentity];
    return Number.isInteger(seat) && seat >= 0 && seat <= 3 ? seat : watchIdentity;
  }
  // 觀戰「接管電腦上場」只在看的那一家是電腦時顯示（20261219-54）：
  // 看真人玩家時不顯示，就算其他位置還有電腦也不顯示。
  // opts: {spectator, spectatorTest, mode, players, watchedSeat}
  // 房主把離線真人改由電腦代打（20261219-55）：名字與頭像換回電腦名
  // （張飛／關公／劉備，唸起來差別大），不再沿用離線者的名字播報。
  // 優先用該身分原本的電腦名（身分1張飛、2關公、3劉備）；已被其他家
  // 用掉就依序換沒被用到的，最後備用趙雲，避免兩家同名播報分不清。
  function convertedAIIdentity(players, seat, identity) {
    var used = {};
    (players || []).forEach(function (pl, i) {
      if (i !== seat && pl && pl.name) used[pl.name] = true;
    });
    var preferred = Number.isInteger(identity) && identity >= 1 && identity <= 3
      ? identity - 1 : 0;
    for (var k = 0; k < AI_IDENTITIES.length; k++) {
      var cand = AI_IDENTITIES[(preferred + k) % AI_IDENTITIES.length];
      if (!used[cand.name]) return { name: cand.name, avatar: cand.avatar };
    }
    return { name: AI_IDENTITIES[preferred].name, avatar: AI_IDENTITIES[preferred].avatar };
  }
  function spectatorTakeoverVisible(opts) {
    opts = opts || {};
    if (!opts.spectator || opts.spectatorTest || opts.mode !== 'guest') return false;
    var watched = (opts.players || [])[opts.watchedSeat];
    return !!(watched && watched.isAI);
  }

  /* ---------- 房主踢人（只限大廳、開局前） ----------
     房主在大廳座位列表每個客人旁邊有紅色 X，確認後把人移出房間；
     不封鎖：被踢的人可以再用房號/連結重新進來（例如測試重新連線）。
     對局中不提供踢人（使用者 2026-12-19 修正）。 */
  // opts: {mode, identity, hasSeat, inMatch}；identity 0 是房主自己，不能踢
  function canKickPlayer(opts) {
    opts = opts || {};
    return opts.mode === 'host' && !opts.inMatch &&
      Number.isInteger(opts.identity) && opts.identity >= 1 && opts.identity <= 3 &&
      !!opts.hasSeat;
  }

  /* ---------- 語音連線穩定性（純判定，app.js 執行） ----------
     ICE restart 退避：一輪最多重試 VOICE_MAX_RESTARTS 次，間隔越來越長，
     用完改整條連線重建；重建也失敗就先顯示連不上，過一段時間再自動試，
     不要無限緊密重試把網路和信令塞爆，也不要一次失敗就放棄。 */
  var VOICE_MAX_RESTARTS = 5;
  var VOICE_RESTART_DELAYS = [1000, 2000, 4000, 8000, 15000];
  function voiceRestartDelayMs(attempt) {
    if (!Number.isInteger(attempt) || attempt < 0 || attempt >= VOICE_MAX_RESTARTS) return null;
    return VOICE_RESTART_DELAYS[attempt];
  }
  // 是否該（重新）發 offer：已連通絕對不要再 offer（舊版每 4 秒 hello 就
  // 重新協商一次，是聲音突然中斷的可能原因）；沒拿到對方描述且上次
  // offer 已超過 4 秒（信令可能遺失）才重發。
  function voiceNeedsOffer(opts) {
    opts = opts || {};
    if (!opts.isOfferer) return false;
    if (opts.connectionState === 'connected' || opts.iceState === 'connected' ||
        opts.iceState === 'completed') return false;
    if (opts.hasRemoteDescription) return false;
    if (!opts.msSinceOffer) return true;
    return opts.msSinceOffer >= 4000;
  }
  // 每對語音連線的修復判定（mesh 部分連通修復，20261219-24）：
  // 三人語音是三條獨立連線，某一對卡在 connecting/checking（例如老婆與
  // 外面朋友那一對 NAT 穿不過去）時，舊版看門狗只修 failed/disconnected
  // 或沒拿到 remoteDescription 的，卡住那一對永遠沒人修，其他兩對卻正常。
  // 這裡依「這條連線活了多久還沒連通」升級：先 ICE restart，仍不行整條
  // 重建，再不行強制走 TURN 中繼重建（relayOnly），不要無限等下去。
  // opts: {connectionState, iceState, trackMuted, ageMs（這條 pc 的年齡）,
  //        totalAgeMs（這位朋友第一次出現至今，跨重建累計）,
  //        restartAttempts, recreations, relayOnly, gaveUp}
  // 回傳 'none' | 'restart' | 'recreate' | 'recreate-relay'
  function voicePairRepairAction(opts) {
    opts = opts || {};
    var st = opts.connectionState, ice = opts.iceState;
    // 路通了（ice）但還沒完成加密交握（st 停在 connecting）：聲音其實過不來。
    // 舊版當成已連通永遠不修；等 8 秒還沒好就整條重接。
    if (st === 'connecting' && (ice === 'connected' || ice === 'completed')) {
      if (opts.gaveUp || (opts.halfOpenMs || 0) < 8000) return 'none';
      return (opts.recreations || 0) < 1 ? 'recreate' : !opts.relayOnly ? 'recreate-relay' : 'restart';
    }
    var connected = st === 'connected' || ice === 'connected' || ice === 'completed';
    if (connected && !opts.trackMuted) return 'none';
    if (connected && opts.trackMuted)
      return (opts.trackMutedMs || 0) >= 25000 ? 'restart' : 'none'; // 播報搶音訊短暫mute不要修成真斷線
    if (opts.gaveUp) return 'none'; // gaveUp 到期後由看門狗重置再試
    var age = opts.ageMs || 0;
    var totalAge = opts.totalAgeMs == null ? age : opts.totalAgeMs;
    var attempts = opts.restartAttempts || 0;
    var recreations = opts.recreations || 0;
    // 已明確失敗/關閉：照既有退避 restart，次數用完由 schedule 改重建
    if (st === 'failed' || ice === 'failed' || st === 'closed') return 'restart';
    // 卡在 connecting/new/checking 太久（有沒有 remoteDescription 都算）：
    // 第一次先 restart；restart 過還卡就重建；重建過還卡就強制中繼。
    var stuckMs = totalAge > 30000 ? 6000 : 12000;
    if (!connected && age >= stuckMs) {
      if (recreations >= 1 && !opts.relayOnly) return 'recreate-relay';
      if (attempts >= 2 && recreations < 2) return 'recreate';
      return 'restart';
    }
    return 'none';
  }
  // hello 要不要回覆（20261219-24 退回部分抑制，連通優先）：
  // 流暢度優化曾抑制 hello 回覆省訊息，但新朋友配對不能被擋：
  // 新朋友、這對還沒連通、對方名單裡還沒有我（他還沒發現我）、
  // 或久沒回覆，都要回；只有已連通且對方知道我時才抑制。
  // opts: {isNewPeer, peerConnected, senderKnowsMe, msSinceReply}
  function voiceHelloShouldReply(opts) {
    opts = opts || {};
    if (opts.isNewPeer) return true;
    if (!opts.peerConnected) return true;
    if (!opts.senderKnowsMe) return true;
    return (opts.msSinceReply || 0) > 20000;
  }
  // 每位玩家的語音狀態白話標籤，讓使用者知道發生什麼事
  function voiceStatusLabel(opts) {
    opts = opts || {};
    var st = opts.connectionState, ice = opts.iceState;
    if (opts.gaveUp) return '連不上，請檢查網路';
    if (st === 'connecting') return opts.restarting ? '重新連線中' : '連線中';
    if (st === 'connected' || ice === 'connected' || ice === 'completed') {
      if (opts.audioBlocked) return '已連通，聲音被擋，請點開啟聲音';
      if (opts.trackMuted) return '聲音中斷，重新連線中';
      if (opts.silent) return '已接通，但沒收到聲音';
      return '已連通';
    }
    if (opts.restarting || st === 'disconnected' || ice === 'disconnected' ||
        st === 'failed' || ice === 'failed') return '重新連線中';
    return '連線中';
  }

  // 每人名牌旁的語音狀態牌（純判定，app.js 顯示）：一眼知道誰正常、誰出問題。
  // 只讀既有連線狀態做顯示，不參與連通/修復邏輯。AI 不顯示（回 null）。
  // cat 供總覽計數：ok=連通（含靜音）、warn=重連/被擋、bad=連不上、off=自己未開。
  function voiceSeatBadge(opts) {
    opts = opts || {};
    if (opts.isAI) return null;
    if (opts.isSelf) {
      if (!opts.voiceOn) return { text: '未開語音', cls: 'off', cat: 'off' };
      if (opts.speaking) return { text: '說話中', cls: 'ok speaking', cat: 'ok' };
      if (opts.muted) return { text: '已靜音', cls: 'warn', cat: 'ok' };
      return { text: opts.anyConnected ? '已連通' : '語音已開', cls: 'ok', cat: 'ok' };
    }
    if (!opts.hasPeer) return { text: '未連通', cls: 'bad', cat: 'bad' };
    var label = opts.statusLabel || '';
    if (label === '已連通') {
      var conn = opts.connLabel ? '・' + opts.connLabel : '';
      return opts.speaking
        ? { text: '說話中' + conn, cls: 'ok speaking', cat: 'ok' }
        : { text: '已連通' + conn, cls: 'ok', cat: 'ok' };
    }
    if (label.indexOf('連不上') === 0) return { text: '連不上', cls: 'bad', cat: 'bad' };
    if (label.indexOf('聲音被擋') >= 0) return { text: '聲音被擋', cls: 'warn', cat: 'warn' };
    if (label.indexOf('重新連線') >= 0) return { text: '重新連線中', cls: 'warn', cat: 'warn' };
    return { text: '連線中', cls: 'warn', cat: 'warn' };
  }
  /* ---------- 回音消除＋按住說話（純判定，app.js 執行） ----------
     家人坐太近時喇叭聲音被對方麥克風收回去放大，會尖叫回授。
     麥克風約束用進階寫法要求瀏覽器開啟回音消除/降噪/自動增益，
     再由 app.js 把麥克風增益降到約六成；偵測到持續大聲回授就
     自動降低遠端音量與麥克風增益保護。按住說話模式平常不收音。 */
  function voiceMicConstraints() {
    return {
      echoCancellation: { ideal: true },
      noiseSuppression: { ideal: true },
      autoGainControl: { ideal: true },
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
      // 舊版 Chrome 的進階開關（不支援的瀏覽器會忽略）
      googEchoCancellation: true,
      googEchoCancellation2: true,
      googNoiseSuppression: true,
      googNoiseSuppression2: true,
      googAutoGainControl: true,
      googAutoGainControl2: true,
      googHighpassFilter: true,
      googTypingNoiseDetection: true
    };
  }
  function normalizeVoiceMode(mode) { return mode === 'ptt' ? 'ptt' : 'free'; }
  // 麥克風此刻該不該收音：自由聊天看靜音；按住說話要按住才收；
  // 回授保護期間短暫不收音，先把尖叫壓下來。
  function voiceMicEnabled(opts) {
    opts = opts || {};
    if (!opts.on || opts.muted || opts.feedbackGuard) return false;
    if (normalizeVoiceMode(opts.mode) === 'ptt') return !!opts.pttHeld;
    return true;
  }
  // 回授偵測：自己麥克風持續很大聲、同時遠端也有聲音（喇叭在播），
  // 連續約 0.5 秒就判定尖叫回授，遠端音量與麥克風增益各砍半（有下限）。
  function voiceFeedbackGuard(opts) {
    opts = opts || {};
    var selfLevel = opts.selfLevel || 0, remoteLevel = opts.remoteLevel || 0;
    var hot = (selfLevel > 0.45 && remoteLevel > 0.12) || selfLevel > 0.7; // 門檻提高，遊戲播報/音效不要誤觸發
    var streak = hot ? (opts.streak || 0) + 1 : 0;
    var trigger = streak >= 8;
    var volume = opts.volume == null ? 1 : opts.volume;
    var micGain = opts.micGain == null ? 0.6 : opts.micGain;
    if (trigger) {
      volume = Math.max(0.5, volume * 0.7); // 不把對方壓太小聲
      micGain = Math.max(0.35, micGain * 0.7);
      streak = 0;
    }
    return { trigger: trigger, streak: streak, volume: volume, micGain: micGain };
  }

  /* ---------- 語音 SDP（純函式，app.js 執行） ----------
     低延遲參數（強制 ptime/碼率、縮小播放緩衝）實測造成雜音，
     已退回瀏覽器預設，只保留 FEC 抗遺失；連線方式由 ICE
     選到的候選類型判定直連/中繼。 */
  // 預設平衡（緩衝約120ms、音質不壓）；房主選過的音質/速度會記住沿用
  function normalizeVoiceQuality(mode) {
    return (mode === 'speed' || mode === 'quality' || mode === 'balance') ? mode : 'balance';
  }
  // 各模式播放緩衝（ms）；null=瀏覽器預設（音質優先）
  function voiceBufferMs(mode) {
    mode = normalizeVoiceQuality(mode);
    return mode === 'speed' ? 60 : (mode === 'balance' ? 120 : null);
  }
  // mode: 'quality' 音質優先（瀏覽器預設，只保留 FEC）；
  //       'balance' 平衡（音質不壓同音質優先，只把播放緩衝壓到約120ms）；
  //       'speed' 速度優先（小封包/固定碼率，可能雜音，房主選）
  function voiceLowLatencySdp(sdp, mode) {
    mode = normalizeVoiceQuality(mode);
    if (!sdp || typeof sdp !== 'string') return sdp;
    return sdp.replace(/a=fmtp:(\d+) ([^\r\n]*)/g, function (line, pt, params) {
      // 只改 opus 的 fmtp（同段有 rtpmap opus 才算，這裡用參數特徵判斷：
      // opus fmtp 含 minptime/useinbandfec/stereo 之一）
      if (!/(minptime|useinbandfec|stereo|usedtx|maxaveragebitrate)/.test(params)) return line;
      var map = {};
      params.split(';').forEach(function (kv) {
        var i = kv.indexOf('=');
        if (i > 0) map[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
      });
      if (mode === 'speed') {
        map.minptime = '20'; map.ptime = '20';
        map.maxaveragebitrate = '64000'; map.usedtx = '0'; map.stereo = '0';
      } else {
        delete map.ptime; delete map.maxaveragebitrate; delete map.usedtx;
      }
      map.useinbandfec = '1';
      var out = Object.keys(map).map(function (k) { return k + '=' + map[k]; }).join(';');
      return 'a=fmtp:' + pt + ' ' + out;
    });
  }
  // ICE 選到的候選類型 -> 白話連線方式（relay=中繼，其餘直連）
  function voiceConnLabel(localType, remoteType) {
    if (!localType && !remoteType) return '';
    if (localType === 'relay' || remoteType === 'relay') return '中繼';
    return '直連';
  }

  /* ---------- 語音播報看門狗（純判定，app.js 執行） ----------
     Chrome speechSynthesis 已知會無聲卡住（speaking 卻沒聲音、onend
     不觸發），使用者得一直開關播報才恢復。播報超過預估時間就 cancel
     重播一次；被 cancel/interrupted 的錯誤不重試，避免無限循環。 */
  function speechWatchdogMs(text, rate) {
    var len = String(text || '').length;
    var ms = Math.round(1800 + len * 500 / (rate || 1.15));
    return Math.max(3500, Math.min(8000, ms));
  }
  function speechShouldRetry(error, isRetry) {
    if (isRetry) return false;
    return error !== 'canceled' && error !== 'cancelled' && error !== 'interrupted';
  }
  /* 播報方式（每人自己選、記在自己手機）：
     name=名稱加動作（先唸名字、間隔 0.3 秒、再唸動作，語速加快）
     tile=只喊牌名（打牌只快速喊牌名；吃碰槓胡喊動作＋牌名） */
  function normalizeAnnounceStyle(style) {
    return style === 'tile' ? 'tile' : 'name';
  }
  /* 喊話速度五格（每人自己選、記在自己手機）：xslow 很慢 / slow 慢 /
     medium 中（預設，原速度）/ fast 快 / xfast 很快，中間上下各兩格。
     倍率同時套用到換誰打牌、名稱加動作與只喊牌名；名稱與動作間隔也跟著伸縮。 */
  function normalizeAnnounceSpeed(speed) {
    return speed === 'xslow' || speed === 'slow' || speed === 'fast' || speed === 'xfast'
      ? speed : 'medium';
  }
  /* 每家打完停頓（記在自己手機）：不停/1/2/3 秒，預設 1 秒。
     停頓依房主設定全桌（單人依自己），不用等播報講完；
     房主選不停就照原來速度一直往下打。 */
  function normalizeDiscardPauseMs(value) {
    if (value == null || value === '') return 1000;
    var n = Number(value);
    return n === 0 || n === 1000 || n === 2000 || n === 3000 ? n : 1000;
  }
  function announceSpeedMultiplier(speed) {
    speed = normalizeAnnounceSpeed(speed);
    return speed === 'xslow' ? 0.72 : speed === 'slow' ? 0.85
      : speed === 'fast' ? 1.18 : speed === 'xfast' ? 1.39 : 1;
  }
  function announceRate(baseRate, speed) {
    return Math.round((baseRate || 1.15) * announceSpeedMultiplier(speed) * 100) / 100;
  }
  function announceParts(style, name, action, tileName, speed) {
    var act = String(action || '');
    var tile = String(tileName || '');
    var actionText = act + tile;
    if (normalizeAnnounceStyle(style) === 'tile') {
      if (act === '打') return [{ text: tile, rate: announceRate(1.55, speed), delayBeforeMs: 0 }];
      return [{ text: actionText, rate: announceRate(1.45, speed), delayBeforeMs: 0 }];
    }
    var sp = normalizeAnnounceSpeed(speed);
    var gap = sp === 'xslow' ? 550 : sp === 'slow' ? 425
      : sp === 'fast' ? 225 : sp === 'xfast' ? 150 : 300;
    var parts = [];
    if (name) parts.push({ text: String(name), rate: announceRate(1.5, speed), delayBeforeMs: 0 });
    parts.push({ text: actionText, rate: announceRate(1.5, speed), delayBeforeMs: name ? gap : 0 });
    return parts;
  }

  /* 播報排隊（20261219-37，-60 智慧合併）：依序唸完、不打斷正在唸的。
     估計一句要唸多久只供顯示/看門狗，不再擋 AI 下一步（20261219-57）；
     牌局依房主停頓走，每支手機自己處理自己的播報佇列。
     智慧合併：換人提示還排隊未開始唸、同一個人就已打牌/吃碰，
     不唸過期換人，直接在原位置唸喊牌一句（妹妹打北風）；
     換人已開始/唸完，喊牌排下一句。喊牌永遠不丟，
     只合併/丟過期換人提示，佇列上限也只丟換人。 */
  function announceEstimateMs(item) {
    if (!item) return 0;
    var parts = item.parts && item.parts.length ? item.parts
      : [{ text: item.text || '', rate: item.rate || 1.15, delayBeforeMs: 0 }];
    return Math.round(parts.reduce(function (sum, part) {
      var len = String(part.text || '').length;
      return sum + (part.delayBeforeMs || 0) + 150 + len * 260 / (part.rate || 1.15); // 貼近實際語速估計，舊估計每段多加 450ms 讓 AI 每回合多等近 2 秒
    }, 0));
  }
  /* 塞車短句（61）：排隊等超過 0.4 秒、或後面還有喊牌在等，
     「弟弟…打五萬」改唸「弟弟五萬」一口氣唸完；人和牌都照唸、語速不變。
     吃碰槓胡保留動作字。只喊牌名與單句播報本來就短，不變。 */
  var ANNOUNCE_JAM_WAIT_MS = 400;
  function announceForPlay(item, queue, now) {
    if (!item || item.kind !== 'tile' || !item.parts || item.parts.length !== 2) return item;
    var jammed = (queue || []).some(function (x) { return x && x.kind === 'tile'; }) ||
      (item.queuedAt != null && now - item.queuedAt > ANNOUNCE_JAM_WAIT_MS);
    if (!jammed) return item;
    var say = String(item.parts[1].text || '');
    if (item.action === '打') say = say.replace(/^打/, '');
    var text = String(item.parts[0].text || '') + say;
    return Object.assign({}, item, { text: text, shortened: true,
      parts: [{ text: text, rate: item.parts[1].rate, delayBeforeMs: 0 }] });
  }
  // 還沒唸完的喊牌句數（正在唸的也算）；2 句以上＝落後超過一句
  function announceBehind(current, queue) {
    return [current].concat(queue || []).filter(function (x) {
      return x && x.kind === 'tile';
    }).length;
  }
  function announceQueuePush(queue, item, cap) {
    var q = (Array.isArray(queue) ? queue : []).slice();
    if (!item) return q;
    var samePerson = function (x) {
      if (!x || x.kind !== 'turn') return false;
      if (item.seat != null && x.seat != null) return item.seat === x.seat;
      return !!(item.name && x.name && item.name === x.name);
    };
    if (item.kind === 'tile') {
      // 智慧合併：同一個人的換人提示還排隊未唸，他就已打牌/吃碰，
      // 喊牌取代換人提示排在原位置，只唸一句喊牌，不唸過期換人，
      // 也不把喊牌往後推到下一家的換人提示後面。
      var mergeIdx = q.findIndex(samePerson);
      // 其他排隊中的換人提示都已過期（牌局已往下走），丟掉；
      // 排隊中的喊牌一律保留、順序不變，永遠不跳過。
      q = q.filter(function (x, i) {
        return !x || x.kind !== 'turn' || i === mergeIdx;
      });
      if (mergeIdx >= 0) {
        var at = q.findIndex(samePerson);
        var merged = Object.assign({}, item, { mergedTurn: true });
        q.splice(at, 1, merged);
      } else q.push(item);
    } else if (item.kind === 'turn') {
      // 新的換人提示取代排隊中的舊換人提示；喊牌不丟、不被蓋掉，
      // 換人提示排在既有喊牌後面依序唸。
      q = q.filter(function (x) { return !x || x.kind !== 'turn'; });
      q.push(item);
    } else q.push(item);
    cap = cap || 12;
    // 佇列上限只丟換人提示；全是喊牌時寧可超過上限也不跳過喊牌。
    while (q.length > cap) {
      var idx = q.findIndex(function (x) { return x && x.kind === 'turn'; });
      if (idx < 0) break;
      q.splice(idx, 1);
    }
    return q;
  }
  function Game(opts) {
    opts = opts || {};
    var money = normalizeMoneySettings(opts.money || { base: opts.base, perTai: opts.perTai });
    this.money = money.ok ? { base: money.base, perTai: money.perTai, startScore: START_SCORE }
                          : { base: BASE, perTai: PER_TAI, startScore: START_SCORE };
    this.rng = opts.rng || Math.random;
    this.roundsTotal = normalizeRoundsTotal(opts.roundsTotal);
    // 電腦難度：easy 簡單（會犯錯、不防守）/ normal 普通（預設）/ hard 厲害。
    // AI 座位與代打共用；個別座位可用 players[i].aiLevel 覆寫（模擬對照用）。
    this.aiLevel = normalizeAiLevel(opts.aiLevel);
    this.players = [];
    for (var i = 0; i < 4; i++) {
      var p = (opts.players || [])[i] || {};
      this.players.push({
        name: p.name || ('玩家' + (i + 1)), isAI: !!p.isAI,
        avatar: normalizeAvatarId(p.avatar, defaultAvatarForName(p.name)),
        // 代打（託管）：真人暫時離開時由電腦代打，isAI 維持 false（身分不變）
        autoplay: !!p.autoplay,
        aiLevel: p.aiLevel ? normalizeAiLevel(p.aiLevel) : null,
        hand: [], melds: [], flowers: [], discards: [],
        score: this.money.startScore, connected: true
      });
    }
    // 起始莊家由開局擲骰決定（opts.startDealer）；一圈打完回到起始莊家才換下一圈
    this.dealer = ((opts.startDealer || 0) % 4 + 4) % 4;
    this.prevailingWind = 0; this.dealerStreak = 0;
    this.roundStartDealer = this.dealer; this.handNumber = 0;
    this.diceResult = opts.dice || null; // 開局擲骰結果（同步給客人看同一結果）
    this.phase = 'idle'; // discard | claim | robkong | over | matchOver
    this.current = 0; this.wall = []; this.lastDiscard = null;
    this.drawnTile = null; this.kongDraw = false; this.lastDrawHaitei = false;
    this.claimOptions = {}; this.claimResponses = {};
    this.pendingRobKong = null; this.settlement = null; this.lastEvent = null;
    this.discardCount = 0;
    this.drawCounts = [0, 0, 0, 0]; this.handStarted = false;
    // 胡牌測試局（主選單「胡牌測試」）：安排好的大三元聽牌，兩輪內必自摸，
    // 用來測試瞇牌/心跳/胡牌動畫與結算；不計戰績（前端擋下），正式對局不用。
    this.testMode = !!opts.testMode;
    this.testSeat = opts.testSeat || 0;
    this.testDrawCount = 0;
  }
  Game.prototype.seatWind = function (seat) { return (seat - this.dealer + 4) % 4; };
  // 中央徽章字眼：圈別＋莊家風位（東風東、東風南、南風西…；連莊不跳號，另顯示連莊數）
  Game.prototype.roundHandNumber = function () {
    return ((this.dealer - this.roundStartDealer) % 4 + 4) % 4 + 1;
  };
  Game.prototype.roundLabel = function () {
    return WINDS[this.prevailingWind] + '風' + WINDS[this.roundHandNumber() - 1];
  };
  // 胡牌測試局是安排好的流程，不受留 16 張影響（保留 0 張，行為與之前相同）
  Game.prototype.wallReserve = function () { return this.testMode ? 0 : WALL_RESERVE; };
  // 還能摸幾張：牌牆扣掉保留的最後 16 張
  Game.prototype.drawableRemaining = function () {
    return Math.max(0, this.wall.length - this.wallReserve());
  };
  Game.prototype.event = function (type, seat, tile, text) {
    this.lastEvent = { type: type, seat: seat, tile: tile, text: text || '' };
  };
  Game.prototype.startHand = function () {
    this.testMode = false; this.testDrawCount = 0; // 正式新局不沿用測試安排
    this.handNumber++;
    this.wall = buildWall(this.rng);
    this.settlement = null; this.lastDiscard = null; this.discardCount = 0;
    this.drawCounts = [0, 0, 0, 0]; this.handStarted = true;
    var self = this;
    this.players.forEach(function (p) { p.hand = []; p.melds = []; p.flowers = []; p.discards = []; });
    for (var r = 0; r < 4; r++)
      for (var s = 0; s < 4; s++)
        for (var k = 0; k < 4; k++) this.players[s].hand.push(this.wall.pop());
    this.players[this.dealer].hand.push(this.wall.pop());
    // flower replacement for everyone (dealer first), repeat until none in hand
    var order = [0, 1, 2, 3].map(function (i) { return (self.dealer + i) % 4; });
    var changed = true, guard = 0;
    while (changed && guard++ < 40) {
      changed = false;
      order.forEach(function (seat) {
        var p = self.players[seat];
        for (var i = p.hand.length - 1; i >= 0; i--) {
          if (isFlower(p.hand[i])) {
            p.flowers.push(p.hand.splice(i, 1)[0]);
            changed = true;
            if (self.wall.length > WALL_RESERVE) p.hand.push(self.wall.pop());
          }
        }
      });
    }
    this.players.forEach(function (p) { p.hand = sortTiles(p.hand); p.flowers.sort(function (a, b) { return a - b; }); });
    this.current = this.dealer;
    this.drawnTile = null; this.kongDraw = false; this.lastDrawHaitei = false;
    this.phase = 'discard';
    this.event('start', this.dealer, null, this.roundLabel() + '・' + this.players[this.dealer].name + ' 做莊');
  };
  /* 胡牌測試局安排（自己做莊）：
     門前已碰中、發、白（大三元），手牌二三四萬、二三四筒、東風＋九條，
     打掉九條就單聽東風。牌牆安排好：自己第一輪摸五條（瞇牌沒自摸，
     打掉五條續聽），第二輪摸東風必自摸。AI 手牌沒有東風/中發白/花牌，
     測試局也不吃碰槓胡攔截（computeClaims/stepAI 有擋），保證流程不被打斷。
     結算：大三元 8＋莊家 1＋自摸 1＋單釣 1＝11 台。 */
  Game.prototype.startHuTestHand = function (seat) {
    seat = ((seat || 0) % 4 + 4) % 4;
    this.testMode = true; this.testSeat = seat; this.testDrawCount = 0;
    this.dealer = seat; this.prevailingWind = 0; this.dealerStreak = 0;
    this.roundStartDealer = seat; this.handNumber = 1;
    this.settlement = null; this.lastDiscard = null; this.discardCount = 0;
    this.drawCounts = [0, 0, 0, 0]; this.handStarted = false;
    this.drawnTile = null; this.kongDraw = false; this.lastDrawHaitei = false;
    this.claimOptions = {}; this.claimResponses = {}; this.pendingRobKong = null;
    this.players.forEach(function (p) { p.hand = []; p.melds = []; p.flowers = []; p.discards = []; });
    // 整副牌池，逐張扣掉安排好的牌，保證 144 張守恆、不重複超量
    var pool = [];
    for (var t = 0; t < 34; t++) for (var i = 0; i < 4; i++) pool.push(t);
    for (var f = 34; f < 42; f++) pool.push(f);
    function take(tile) {
      var idx = pool.indexOf(tile);
      if (idx < 0) throw new Error('hu test tile unavailable: ' + tile);
      pool.splice(idx, 1);
      return tile;
    }
    var me = this.players[seat];
    [31, 32, 33].forEach(function (dragon, k) { // 中、發、白碰在門前
      take(dragon); take(dragon); take(dragon);
      me.melds.push({ type: 'pong', tiles: [dragon, dragon, dragon],
        from: (seat + k + 1) % 4, claimed: dragon });
    });
    // 二三四萬、二三四筒、東風、九條（打九條單聽東風）
    me.hand = sortTiles([1, 2, 3, 10, 11, 12, 27, 26].map(take));
    // 之後摸牌順序（pop 順序）：AI、AI、AI、自己五條、AI、AI、AI、自己東風
    var scripted = [8, 17, 26, 22, 8, 17, 26, 27].map(take);
    // AI 手牌只用剩下的萬筒條（沒有東風/中發白/花牌，不會搶先胡或補花亂序）
    var suited = pool.filter(function (x) { return x < 27; });
    var rest = pool.filter(function (x) { return x >= 27; });
    for (var j = suited.length - 1; j > 0; j--) {
      var k2 = Math.floor(this.rng() * (j + 1));
      var tmp = suited[j]; suited[j] = suited[k2]; suited[k2] = tmp;
    }
    for (var s = 0; s < 4; s++) {
      if (s === seat) continue;
      this.players[s].hand = sortTiles(suited.splice(0, 16));
    }
    var wall = suited.concat(rest);
    for (var w = wall.length - 1; w > 0; w--) {
      var k3 = Math.floor(this.rng() * (w + 1));
      var tmp2 = wall[w]; wall[w] = wall[k3]; wall[k3] = tmp2;
    }
    this.wall = wall.concat(scripted.slice().reverse()); // pop 先拿到 scripted[0]
    this.current = seat;
    this.phase = 'discard';
    this.event('start', seat, null, '胡牌測試：大三元聽牌，兩輪內自摸');
    return this;
  };
  /* 聽牌測試局：自己做莊先出牌，打掉南風就聽一、四、六、七條四個洞。
     只安排起手牌，之後照一般規則進行（testMode 關閉，不會強制換牌或自摸）。 */
  Game.prototype.startTingTestHand = function (seat) {
    this.startHuTestHand(seat); // 借用開局欄位重設
    seat = this.testSeat;
    this.testMode = false;
    var pool = [], rng = this.rng;
    for (var t = 0; t < 34; t++) for (var i = 0; i < 4; i++) pool.push(t);
    var mine = [0, 1, 2, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 22, 22, 23, 28];
    mine.forEach(function (tile) { pool.splice(pool.indexOf(tile), 1); });
    function shuffle(a) {
      for (var j = a.length - 1; j > 0; j--) {
        var k = Math.floor(rng() * (j + 1)), tmp = a[j]; a[j] = a[k]; a[k] = tmp;
      }
      return a;
    }
    shuffle(pool);
    this.players.forEach(function (p, s) {
      p.melds = []; p.flowers = []; p.discards = [];
      p.hand = sortTiles(s === seat ? mine : pool.splice(0, 16)); // 花牌都留在牌牆，開局不用補花
    });
    for (var f = 34; f < 42; f++) pool.push(f);
    this.wall = shuffle(pool);
    this.event('start', seat, null, '聽牌測試：打南風聽四個洞');
    return this;
  };
  // 測試局摸牌安排：把想要的牌移到牌牆頂（陣列尾端，pop 會拿到）
  Game.prototype.arrangeTestDraw = function (seat) {
    if (!this.testMode || !this.wall.length) return;
    var wall = this.wall;
    function moveToTop(pred) {
      for (var i = wall.length - 1; i >= 0; i--) {
        if (pred(wall[i])) {
          var t = wall.splice(i, 1)[0];
          wall.push(t);
          return true;
        }
      }
      return false;
    }
    if (seat !== this.testSeat) {
      // AI 不摸花牌（免補花亂序）、不摸東風（免自己被迫胡牌攔截）
      if (isFlower(wall[wall.length - 1]) || wall[wall.length - 1] === 27)
        moveToTop(function (t) { return t < 27; });
      return;
    }
    this.testDrawCount++;
    var p = this.players[seat];
    var waits = waitingTiles(p.hand, p.melds.length);
    if (!waits.length) {
      // 玩家打錯破聽（-71 修）：把暗手換回大三元聽東風的形狀，
      // 跟牌牆/AI 手牌等量交換守恆，保證之後必自摸，不靠玩家打對。
      var want = [1, 2, 3, 10, 11, 12, 27];
      var cur = p.hand.slice();
      // 先把現有暗手放回牌牆，再逐張從牌牆或 AI 手牌拿需要的牌
      cur.forEach(function (t) { wall.push(t); });
      p.hand = [];
      var self = this;
      want.forEach(function (t) {
        var wi = wall.indexOf(t);
        if (wi >= 0) { wall.splice(wi, 1); p.hand.push(t); return; }
        for (var s2 = 0; s2 < 4; s2++) {
          if (s2 === seat) continue;
          var hi = self.players[s2].hand.indexOf(t);
          if (hi >= 0) {
            self.players[s2].hand.splice(hi, 1);
            // 從牌牆拿一張花色牌補給 AI，張數守恆
            var fill = -1;
            for (var w2 = 0; w2 < wall.length; w2++) if (wall[w2] < 27) { fill = w2; break; }
            if (fill >= 0) self.players[s2].hand.push(wall.splice(fill, 1)[0]);
            p.hand.push(t);
            return;
          }
        }
        p.hand.push(t); // 理論上不會發生（東風共 4 張、手上最多 1 張）
      });
      p.hand = sortTiles(p.hand);
      waits = waitingTiles(p.hand, p.melds.length);
    }
    if (this.testDrawCount >= 2 && waits.length) {
      // 第二輪起必摸到胡牌（優先東風）；聽的牌不在牌牆就從 AI 手牌換進來
      var got = moveToTop(function (t) { return t === 27 && waits.indexOf(t) >= 0; }) ||
        moveToTop(function (t) { return waits.indexOf(t) >= 0; });
      if (!got) {
        for (var s3 = 0; s3 < 4 && !got; s3++) {
          if (s3 === seat) continue;
          var hand3 = this.players[s3].hand;
          for (var h3 = 0; h3 < hand3.length; h3++) {
            if (waits.indexOf(hand3[h3]) >= 0) {
              var winTile = hand3.splice(h3, 1)[0];
              for (var w3 = 0; w3 < wall.length; w3++) {
                if (wall[w3] < 27 && waits.indexOf(wall[w3]) < 0) {
                  hand3.push(wall.splice(w3, 1)[0]); break;
                }
              }
              wall.push(winTile); got = true; break;
            }
          }
        }
      }
    } else if (this.testDrawCount === 1) {
      // 第一輪摸沒胡的牌（優先五條），讓玩家先看一次瞇牌沒自摸
      if (!moveToTop(function (t) { return t === 22 && waits.indexOf(t) < 0; }))
        moveToTop(function (t) { return t < 27 && waits.indexOf(t) < 0; });
    }
  };
  // draw one tile for seat (handles flowers); returns tile or null when only
  // the reserved last 16 tiles remain (補花/槓補牌也不可摸進保留的 16 張，
  // 摸到邊界回傳 null，呼叫端以流局處理)
  Game.prototype.drawFor = function (seat, isKongReplacement) {
    if (this.testMode && !isKongReplacement) this.arrangeTestDraw(seat);
    var p = this.players[seat];
    while (true) {
      if (this.wall.length <= this.wallReserve()) return null;
      var t = this.wall.pop();
      if (isFlower(t)) {
        p.flowers.push(t); p.flowers.sort(function (a, b) { return a - b; });
        this.event('flower', seat, t, p.name + ' 補花 ' + tileName(t));
        continue;
      }
      p.hand.push(t);
      this.drawCounts[seat]++;
      this.drawnTile = t;
      this.kongDraw = !!isKongReplacement;
      // 海底撈月：摸到最後一張可摸的牌（摸完只剩保留的 16 張）
      this.lastDrawHaitei = this.drawableRemaining() === 0;
      return t;
    }
  };
  Game.prototype.visibleCounts = function () {
    var c = new Array(34).fill(0);
    this.players.forEach(function (p) {
      p.discards.forEach(function (t) { c[t]++; });
      p.melds.forEach(function (m) { if (m.type !== 'ankong') m.tiles.forEach(function (t) { c[t]++; }); });
    });
    return c;
  };
  Game.prototype.selfOptions = function (seat) {
    var p = this.players[seat], opts = { hu: false, ankong: [], addkong: [] };
    if (this.phase !== 'discard' || this.current !== seat) return opts;
    if (this.drawnTile !== null && isWinningHand(p.hand, p.melds.length)) opts.hu = true;
    // 天胡：莊家起手 17 張就胡（還沒打任何牌、沒摸牌）
    if (this.handStarted && seat === this.dealer && this.discardCount === 0 &&
        this.drawCounts[seat] === 0 && p.melds.length === 0 &&
        isWinningHand(p.hand, 0)) opts.hu = true;
    var c = countsOf(p.hand);
    // 沒有可摸的牌就不能槓（槓後要補摸，不可摸進保留的 16 張）
    if (this.drawableRemaining() > 0) {
      for (var t = 0; t < 34; t++) if (c[t] === 4) opts.ankong.push(t);
      p.melds.forEach(function (m, idx) {
        if (m.type === 'pong' && c[m.tiles[0]] >= 1) opts.addkong.push(idx);
      });
    }
    return opts;
  };
  Game.prototype.declareSelfHu = function (seat) {
    var o = this.selfOptions(seat);
    if (!o.hu) return false;
    var p = this.players[seat];
    this.finishWin(seat, this.drawnTile !== null ? this.drawnTile : p.hand[p.hand.length - 1],
      true, null, {});
    return true;
  };
  Game.prototype.declareAnkong = function (seat, tile) {
    var o = this.selfOptions(seat);
    if (o.ankong.indexOf(tile) < 0) return false;
    var p = this.players[seat];
    p.hand = p.hand.filter(function (t) { return t !== tile; });
    p.melds.push({ type: 'ankong', tiles: [tile, tile, tile, tile], from: seat, claimed: null });
    this.event('ankong', seat, tile, p.name + ' 暗槓');
    this.afterKong(seat);
    return true;
  };
  Game.prototype.declareAddkong = function (seat, meldIdx) {
    var o = this.selfOptions(seat);
    if (o.addkong.indexOf(meldIdx) < 0) return false;
    var p = this.players[seat], tile = p.melds[meldIdx].tiles[0];
    // others may rob the kong
    this.pendingRobKong = { seat: seat, meldIdx: meldIdx, tile: tile };
    this.claimOptions = {}; this.claimResponses = {};
    var any = false;
    for (var s = 0; s < 4; s++) {
      if (s === seat) continue;
      var q = this.players[s];
      if (isWinningHand(q.hand.concat([tile]), q.melds.length)) {
        this.claimOptions[s] = { hu: true }; any = true;
      }
    }
    if (any) { this.phase = 'robkong'; this.event('robkong-ask', seat, tile, p.name + ' 加槓 ' + tileName(tile)); }
    else this.completeAddkong();
    return true;
  };
  Game.prototype.completeAddkong = function () {
    var pk = this.pendingRobKong, p = this.players[pk.seat];
    var i = p.hand.indexOf(pk.tile);
    if (i >= 0) p.hand.splice(i, 1);
    p.melds[pk.meldIdx] = { type: 'addkong', tiles: [pk.tile, pk.tile, pk.tile, pk.tile], from: p.melds[pk.meldIdx].from, claimed: p.melds[pk.meldIdx].claimed != null ? p.melds[pk.meldIdx].claimed : pk.tile };
    this.pendingRobKong = null;
    this.event('kong', pk.seat, pk.tile, p.name + ' 加槓 ' + tileName(pk.tile));
    this.current = pk.seat; this.phase = 'discard';
    this.afterKong(pk.seat);
  };
  Game.prototype.afterKong = function (seat) {
    var t = this.drawFor(seat, true);
    if (t === null) { this.finishDraw(); return; }
    this.current = seat; this.phase = 'discard';
  };

  Game.prototype.discard = function (seat, tile) {
    if (this.phase !== 'discard' || this.current !== seat) return false;
    var p = this.players[seat], i = p.hand.indexOf(tile);
    if (i < 0) return false;
    p.hand.splice(i, 1);
    p.hand = sortTiles(p.hand);
    p.discards.push(tile);
    this.discardCount++;
    // 河底撈魚：已經沒有可摸的牌（只剩保留 16 張）時打出的牌被胡
    this.lastDiscard = { tile: tile, from: seat, houtei: this.drawableRemaining() === 0 };
    this.drawnTile = null; this.kongDraw = false; this.lastDrawHaitei = false;
    this.event('discard', seat, tile, p.name + ' 打 ' + tileName(tile));
    this.computeClaims();
    if (Object.keys(this.claimOptions).length === 0) this.advanceTurn();
    else this.phase = 'claim';
    return true;
  };
  Game.prototype.computeClaims = function () {
    this.claimOptions = {}; this.claimResponses = {};
    if (this.testMode) return; // 胡牌測試：不吃碰槓胡攔截，保證兩輪內自摸流程
    var tile = this.lastDiscard.tile, from = this.lastDiscard.from;
    for (var s = 0; s < 4; s++) {
      if (s === from) continue;
      var p = this.players[s], c = countsOf(p.hand), o = {};
      if (isWinningHand(p.hand.concat([tile]), p.melds.length)) o.hu = true;
      // 明槓別人打的牌：上家的牌不能槓；已經聽牌也不能槓別人的牌
      // （自己摸到的照樣可以暗槓、加槓）；沒牌可補就不能槓
      if (c[tile] >= 3 && this.drawableRemaining() > 0 && s !== (from + 1) % 4 &&
          !waitingTiles(p.hand, p.melds.length).length) o.kong = true;
      if (c[tile] >= 2) o.pong = true;
      if (s === (from + 1) % 4 && tile < 27) {
        var chi = [];
        var r = tile % 9, base = tile - r;
        [[r - 2, r - 1], [r - 1, r + 1], [r + 1, r + 2]].forEach(function (pr) {
          if (pr[0] >= 0 && pr[1] <= 8 && c[base + pr[0]] > 0 && c[base + pr[1]] > 0)
            chi.push([base + pr[0], base + pr[1]]);
        });
        if (chi.length) o.chi = chi;
      }
      if (Object.keys(o).length) this.claimOptions[s] = o;
    }
  };
  // action: {kind:'hu'|'pong'|'kong'|'chi'|'pass', chiTiles:[a,b]}
  Game.prototype.respondClaim = function (seat, action) {
    if (this.phase !== 'claim' && this.phase !== 'robkong') return false;
    if (!this.claimOptions[seat]) return false;
    if (this.claimResponses[seat]) return false;
    var o = this.claimOptions[seat];
    if (action.kind === 'hu' && !o.hu) return false;
    if (action.kind === 'pong' && !o.pong) return false;
    if (action.kind === 'kong' && !o.kong) return false;
    if (action.kind === 'chi') {
      if (!o.chi) return false;
      var ok = o.chi.some(function (pr) {
        return action.chiTiles && pr[0] === action.chiTiles[0] && pr[1] === action.chiTiles[1];
      });
      if (!ok) return false;
    }
    this.claimResponses[seat] = action;
    if (this.canResolveClaims()) this.resolveClaims();
    return true;
  };
  // 吃碰胡優先順序：胡 > 碰/槓 > 吃。
  // 胡牌機會不可被吃碰搶先結案：只要還有能胡的人沒決定，就不能結案，
  // 先按碰/吃的人只是先登記，要等胡牌者決定（胡或不要）才輪到碰吃。
  // 多人可胡要等全部可胡者決定，取最接近放槍者；有人胡就立即結案，
  // 不必等碰/吃的人回應。同理碰/槓未決定前，吃也不能搶先結案。
  Game.prototype.canResolveClaims = function () {
    var options = this.claimOptions, resp = this.claimResponses;
    var seats = Object.keys(options).map(Number);
    if (!seats.length) return false;
    function pendingWith(kind) {
      return seats.some(function (s) { return options[s][kind] && !resp[s]; });
    }
    function respondedWith(kind) {
      return seats.some(function (s) { return resp[s] && resp[s].kind === kind; });
    }
    if (pendingWith('hu')) return false; // 等胡牌者決定
    if (respondedWith('hu')) return true; // 有人胡，立即結案
    if (!pendingWith('pong') && !pendingWith('kong') &&
        (respondedWith('pong') || respondedWith('kong'))) return true; // 碰/槓贏吃
    return seats.every(function (s) { return !!resp[s]; });
  };
  Game.prototype.resolveClaims = function () {
    var self = this;
    if (this.phase === 'robkong') {
      var pk = this.pendingRobKong;
      var robbers = Object.keys(this.claimResponses).filter(function (s) {
        return self.claimResponses[s].kind === 'hu';
      }).map(Number);
      this.claimOptions = {}; this.claimResponses = {};
      if (robbers.length) {
        robbers.sort(function (a, b) { return ((a - pk.seat + 4) % 4) - ((b - pk.seat + 4) % 4); });
        var winner = robbers[0];
        // winning tile moves from kong declarer's hand to winner
        var dp = this.players[pk.seat], i = dp.hand.indexOf(pk.tile);
        if (i >= 0) dp.hand.splice(i, 1);
        this.players[winner].hand.push(pk.tile);
        this.pendingRobKong = null;
        this.finishWin(winner, pk.tile, false, pk.seat, { robKong: true });
      } else this.completeAddkong();
      return;
    }
    var tile = this.lastDiscard.tile, from = this.lastDiscard.from;
    var resp = this.claimResponses;
    this.claimOptions = {}; this.claimResponses = {};
    function seatsWith(kind) {
      return Object.keys(resp).filter(function (s) { return resp[s].kind === kind; }).map(Number);
    }
    var hus = seatsWith('hu');
    if (hus.length) {
      hus.sort(function (a, b) { return ((a - from + 4) % 4) - ((b - from + 4) % 4); });
      var w = hus[0];
      this.players[from].discards.pop();
      this.players[w].hand.push(tile);
      this.finishWin(w, tile, false, from, { houtei: this.lastDiscard.houtei });
      return;
    }
    var kongs = seatsWith('kong'), pongs = seatsWith('pong'), chis = seatsWith('chi');
    var claimSeat = kongs.length ? kongs[0] : pongs.length ? pongs[0] : chis.length ? chis[0] : null;
    if (claimSeat === null) { this.advanceTurn(); return; }
    var p = this.players[claimSeat];
    this.players[from].discards.pop();
    function removeTiles(tiles) {
      tiles.forEach(function (t) { p.hand.splice(p.hand.indexOf(t), 1); });
    }
    if (kongs.length) {
      removeTiles([tile, tile, tile]);
      p.melds.push({ type: 'kong', tiles: [tile, tile, tile, tile], from: from, claimed: tile });
      this.event('kong', claimSeat, tile, p.name + ' 槓 ' + tileName(tile));
      this.current = claimSeat; this.phase = 'discard';
      this.afterKong(claimSeat);
    } else if (pongs.length) {
      removeTiles([tile, tile]);
      p.melds.push({ type: 'pong', tiles: [tile, tile, tile], from: from, claimed: tile });
      this.event('pong', claimSeat, tile, p.name + ' 碰 ' + tileName(tile));
      p.hand = sortTiles(p.hand);
      this.current = claimSeat; this.drawnTile = null; this.phase = 'discard';
    } else {
      var ct = resp[claimSeat].chiTiles;
      removeTiles(ct);
      p.melds.push({ type: 'chi', tiles: sortTiles(ct.concat([tile])), from: from, claimed: tile });
      this.event('chi', claimSeat, tile, p.name + ' 吃 ' + tileName(tile));
      p.hand = sortTiles(p.hand);
      this.current = claimSeat; this.drawnTile = null; this.phase = 'discard';
    }
    this.lastDiscard = null;
  };
  Game.prototype.advanceTurn = function () {
    var next = (this.lastDiscard.from + 1) % 4;
    this.lastDiscard = null;
    var t = this.drawFor(next, false);
    if (t === null) { this.finishDraw(); return; }
    this.current = next; this.phase = 'discard';
    this.event('draw', next, null, '輪到 ' + this.players[next].name);
  };
  /* 結算公開四家牌（-70）：只在 finishWin/finishDraw 產生並放進 settlement，
     隨 view 傳給客人/觀戰；局中 settlement 為 null，不會提前洩漏手牌。
     wall 照摸牌順序（下一張在最前面；牌牆用 pop 摸牌，所以反轉）。 */
  Game.prototype.buildReveal = function (winnerWaits) {
    var players = this.players.map(function (p) {
      var waits = [];
      if (p.hand.length % 3 === 1) waits = waitingTiles(p.hand, p.melds.length);
      return {
        hand: sortTiles(p.hand),
        melds: JSON.parse(JSON.stringify(p.melds)),
        flowers: p.flowers.slice(),
        waits: waits
      };
    });
    if (winnerWaits && winnerWaits.seat != null)
      players[winnerWaits.seat].waits = winnerWaits.waits.slice();
    return { players: players, wall: this.wall.slice().reverse() };
  };
  Game.prototype.finishWin = function (winner, winTile, selfDraw, discarder, flags) {
    var p = this.players[winner];
    // 莊家台 2×連數+1（含莊家台，連一 3 台、連二 5 台）：莊家胡牌、
    // 閒家胡莊家打出的牌都算進台數；閒家自摸時不算進總台數
    // （其他閒家正常付），只有莊家多付這幾台的金額。
    var dealerTaiTotal = dealerTaiCount(this.dealerStreak);
    var dealerTaiInItems = winner === this.dealer ||
      (!selfDraw && discarder === this.dealer);
    var dealerExtraTai = (selfDraw && winner !== this.dealer) ? dealerTaiTotal : 0;
    var dealerExtraAmount = dealerExtraTai * this.money.perTai;
    // 天胡：莊家起手就胡；地胡：閒家第一摸自摸；人胡：第一圈還沒摸牌就胡別人打的。
    // 都要全桌還沒吃碰槓（第一圈沒被打斷）才算。
    var noMeldsYet = this.players.every(function (q) { return q.melds.length === 0; });
    var tianHu = this.handStarted && selfDraw && winner === this.dealer &&
      this.discardCount === 0 && this.drawCounts[winner] === 0 && this.drawnTile === null && noMeldsYet;
    var diHu = this.handStarted && selfDraw && winner !== this.dealer &&
      this.drawCounts[winner] === 1 && this.discardCount <= 3 && noMeldsYet && !this.kongDraw;
    var renHu = this.handStarted && !selfDraw && winner !== this.dealer &&
      this.drawCounts[winner] === 0 && this.discardCount <= 3 && noMeldsYet && !flags.robKong;
    var scored = scoreHand({
      tianHu: tianHu, diHu: diHu, renHu: renHu,
      handTiles: p.hand, melds: p.melds, flowers: p.flowers,
      seatWind: this.seatWind(winner), prevailingWind: this.prevailingWind,
      isDealer: winner === this.dealer, dealerTai: dealerTaiInItems,
      dealerStreak: this.dealerStreak,
      selfDraw: selfDraw, winTile: winTile,
      haitei: selfDraw && this.lastDrawHaitei,
      houtei: !!flags.houtei, kongDraw: selfDraw && this.kongDraw,
      robKong: !!flags.robKong
    });
    var amount = moneyAmount(this.money, scored.total);
    var payments = [0, 0, 0, 0];
    if (selfDraw) {
      for (var s = 0; s < 4; s++) if (s !== winner) {
        var pay = amount + (s === this.dealer ? dealerExtraAmount : 0);
        payments[s] = -pay; payments[winner] += pay;
      }
    } else {
      payments[discarder] = -amount; payments[winner] = amount;
    }
    var self = this;
    payments.forEach(function (v, i) { self.players[i].score += v; });
    // 結算顯示胡牌人聽什麼：胡牌張拿掉後，剩下的手牌聽哪幾張
    var beforeWin = p.hand.slice();
    var wi = beforeWin.indexOf(winTile);
    if (wi >= 0) beforeWin.splice(wi, 1);
    var waits = tianHu ? [winTile] : waitingTiles(beforeWin, p.melds.length);
    this.settlement = {
      type: 'win', winner: winner, winTile: winTile, waits: waits, selfDraw: selfDraw,
      discarder: discarder, items: scored.items, totalTai: scored.total,
      amount: amount, payments: payments,
      dealer: this.dealer, dealerStreak: this.dealerStreak, dealerExtraTai: dealerExtraTai,
      dealerExtraAmount: dealerExtraAmount,
      money: { base: this.money.base, perTai: this.money.perTai, startScore: this.money.startScore },
      hand: sortTiles(p.hand), melds: JSON.parse(JSON.stringify(p.melds)),
      flowers: p.flowers.slice(),
      reveal: this.buildReveal({ seat: winner, waits: waits })
    };
    this.phase = 'over';
    this.event('hu', winner, winTile, p.name + (selfDraw ? ' 自摸！' : ' 胡了！'));
  };
  Game.prototype.finishDraw = function () {
    this.settlement = { type: 'draw', payments: [0, 0, 0, 0], reveal: this.buildReveal(null) };
    this.phase = 'over';
    this.event('drawgame', null, null, '流局');
  };
  // returns 'next' or 'matchOver'
  Game.prototype.nextHand = function () {
    var dealerStays = this.settlement &&
      (this.settlement.type === 'draw' || this.settlement.winner === this.dealer);
    if (dealerStays) this.dealerStreak++;
    else {
      this.dealerStreak = 0;
      this.dealer = (this.dealer + 1) % 4;
      if (this.dealer === this.roundStartDealer) {
        this.prevailingWind++;
        if (this.prevailingWind >= this.roundsTotal) {
          this.phase = 'matchOver';
          return 'matchOver';
        }
      }
    }
    this.startHand();
    return 'next';
  };

  /* ---------- AI ----------
     三段難度（Game.aiLevel，個別座位可覆寫）：
     - easy 簡單：像新手，不防守，偶爾打錯牌、漏掉吃碰（給家人練手）。
     - normal 普通：看進張、台數價值、聽牌品質與基本防守。
     - hard 厲害：快聽牌時往後多算一步估胡牌機會，扣掉放槍損失後選期望值最高的打法，
       危險又沒機會時會放棄胡牌；吃碰槓也先比較划不划算。
     所有判斷只用自己的手牌＋公開資訊（棄牌、門前牌、花牌、剩餘牌牆），
     絕不偷看別人的暗手牌。 */
  function aiLevelFor(game, seat) {
    var p = game.players[seat];
    return normalizeAiLevel((p && p.aiLevel) || game.aiLevel);
  }
  // 簡單版像新手：偶爾打錯牌、漏看可以吃碰的牌（胡牌不會漏）
  var AI_EASY = { wrongDiscard: 0.15, missClaim: 0.4 };
  // 簡單版出牌：向聽最優先，其次進張，孤張字牌先打；沒聽牌時偶爾隨手打一張。
  function aiChooseDiscardEasy(game, seat) {
    var p = game.players[seat], visible = game.visibleCounts();
    var uniq = Array.from(new Set(p.hand));
    var evaluated = uniq.map(function (t) {
      var rest = p.hand.slice(); rest.splice(rest.indexOf(t), 1);
      return { tile: t, rest: rest, sh: shanten(rest, p.melds.length) };
    });
    var minSh = Math.min.apply(null, evaluated.map(function (e) { return e.sh; }));
    if (minSh > 0 && game.rng() < AI_EASY.wrongDiscard)
      return uniq[Math.floor(game.rng() * uniq.length)];
    var best = null, bestScore = -1e9;
    evaluated.forEach(function (e) {
      var t = e.tile;
      var uk = e.sh <= minSh ? ukeire(e.rest, p.melds.length, visible) : { kinds: 0, count: 0 };
      var score = -e.sh * 1000 + uk.count * 4 + uk.kinds * 6;
      var c = countsOf(p.hand);
      if (isHonor(t) && c[t] === 1) score += 14;
      if (t >= 31 && c[t] >= 2) score -= 30;
      if ((t === 27 + game.seatWind(seat) || t === 27 + game.prevailingWind) && c[t] >= 2) score -= 18;
      if (isTerminalOrHonor(t) && c[t] === 1) score += 5;
      if (visible[t] >= 2) score += 4;
      score += game.rng() * 6; // 簡單版隨機多一點，比較像新手
      if (score > bestScore) { bestScore = score; best = t; }
    });
    return best;
  }
  // 手牌（打掉一張後）＋門前牌的台數潛力：三元/風牌、混一色、碰碰胡。
  function aiValuePotential(game, seat, handTiles, melds) {
    var c = countsOf(handTiles), score = 0;
    var seatWindTile = 27 + game.seatWind(seat), prevWindTile = 27 + game.prevailingWind;
    for (var t = 27; t < 34; t++) {
      var meldTriplet = melds.some(function (m) {
        return m.type !== 'chi' && m.tiles[0] === t;
      });
      if (meldTriplet) score += t >= 31 ? 34 : (t === seatWindTile || t === prevWindTile) ? 26 : 4;
      else if (c[t] >= 3) score += t >= 31 ? 30 : (t === seatWindTile || t === prevWindTile) ? 22 : 3;
      else if (c[t] === 2) score += t >= 31 ? 24 : (t === seatWindTile || t === prevWindTile) ? 16 : 2;
    }
    // 混一色/清一色潛力：門前花色一致、手牌雜色越少越值錢
    var suitCount = [0, 0, 0], honorCount = 0, meldSuits = {};
    handTiles.forEach(function (x) {
      if (x >= 27) honorCount++; else suitCount[suitOf(x)]++;
    });
    melds.forEach(function (m) {
      m.tiles.forEach(function (x) { if (x < 27) meldSuits[suitOf(x)] = true; });
    });
    var meldSuitList = Object.keys(meldSuits).map(Number);
    if (meldSuitList.length <= 1) {
      var dom = meldSuitList.length ? meldSuitList[0]
        : suitCount.indexOf(Math.max.apply(null, suitCount));
      var offSuit = 0;
      for (var s = 0; s < 3; s++) if (s !== dom) offSuit += suitCount[s];
      if (offSuit <= 5 && suitCount[dom] + honorCount >= 9)
        score += (6 - offSuit) * 9 + (honorCount === 0 && offSuit <= 2 ? 18 : 0);
    }
    // 碰碰胡潛力：對子＋刻子多
    var pairs = 0;
    for (var u = 0; u < 34; u++) if (c[u] >= 2) pairs++;
    var tripletMelds = melds.filter(function (m) { return m.type !== 'chi'; }).length;
    if (pairs + tripletMelds >= 4) score += (pairs + tripletMelds - 3) * 8;
    // 門清價值（還沒吃碰槓開門）：離聽牌近時比較值錢
    if (!melds.some(function (m) { return m.type !== 'ankong'; })) score += 7;
    return score;
  }
  // 對手威脅（公開資訊）：門前組數、已打張數、莊家連莊、門前台數。
  function aiThreats(game, seat) {
    var wall = game.drawableRemaining();
    var progress = Math.max(0, Math.min(1, (68 - wall) / 68)); // 0 開局 → 1 尾盤
    var threats = [];
    for (var i = 0; i < 4; i++) {
      if (i === seat) continue;
      var p = game.players[i], m = p.melds.length;
      var threat = [0.06, 0.22, 0.55, 1.0, 1.35, 1.6][Math.min(m, 5)];
      // 門前少但打很久了，也可能門清聽牌
      threat += progress * progress * (m === 0 ? 0.30 : m === 1 ? 0.22 : 0.10);
      if (i === game.dealer) threat *= 1.25 + Math.min(game.dealerStreak, 3) * 0.18;
      // 門前台數高（混一色/三元/風牌）放槍更痛。
      // 暗槓牌面是隱藏資訊：只算組數（上面的 threat），不讀牌算台數/花色。
      var tai = 0, suits = {}, exposed = 0;
      p.melds.forEach(function (md) {
        if (md.type === 'ankong') return;
        exposed++;
        if (md.type !== 'chi') {
          var t0 = md.tiles[0];
          if (t0 >= 31) tai += 1;
          if (t0 === 27 + game.seatWind(i)) tai += 1;
          if (t0 === 27 + game.prevailingWind) tai += 1;
        }
        md.tiles.forEach(function (x) { if (x < 27) suits[suitOf(x)] = true; });
      });
      if (exposed >= 2 && Object.keys(suits).length === 1) tai += 2; // 疑似混一色（只看明牌）
      threats.push({ seat: i, threat: threat, tai: tai, melds: m, discards: p.discards });
    }
    return { list: threats, progress: progress, wall: wall };
  }
  // 一張牌對某位對手的危險度 0（絕對安全）～1（很危險）。
  function aiDangerVs(tile, opp, visible, game) {
    if (opp.discards.indexOf(tile) >= 0) return 0; // 現物：他打過，胡不了這張
    var seen = visible[tile];
    if (seen >= 3) return 0.03; // 壁：外面已見 3 張，幾乎不可能等這張
    var d;
    if (tile >= 27) {
      // 字牌：三元與圈風/門風最危險（可能對碰聽），生張字牌也危險
      d = tile >= 31 ? 0.62
        : (tile === 27 + game.seatWind(opp.seat) || tile === 27 + game.prevailingWind) ? 0.58 : 0.42;
      if (seen === 2) d *= 0.35;
      else if (seen === 1) d *= 0.7;
      return d;
    }
    var rank = tile % 9 + 1, suitBase = tile - tile % 9;
    d = [0, 0.30, 0.42, 0.55, 0.68, 0.78, 0.68, 0.55, 0.42, 0.30][rank];
    // 筋牌：對手打過 ±3 的牌，兩面聽的可能下降
    var suji = 0;
    if (rank >= 4 && opp.discards.indexOf(suitBase + rank - 4) >= 0) suji++;
    if (rank <= 6 && opp.discards.indexOf(suitBase + rank + 2) >= 0) suji++;
    if (suji === 2) d *= 0.45;
    else if (suji === 1) d *= 0.72;
    if (seen === 2) d *= 0.55;
    else if (seen === 1) d *= 0.85;
    return d;
  }
  // 聽牌品質：等幾種、還剩幾張、是不是值錢的等牌。
  function aiWaitQuality(game, seat, rest, meldCount, visible) {
    var c = countsOf(rest), kinds = 0, count = 0, bonus = 0;
    var candidates = {};
    rest.forEach(function (t) {
      if (t >= 27) candidates[t] = 1;
      else for (var d = -2; d <= 2; d++) {
        var r = t % 9 + d;
        if (r >= 0 && r <= 8) candidates[t - t % 9 + r] = 1;
      }
    });
    Object.keys(candidates).map(Number).forEach(function (t) {
      if (c[t] >= 4) return;
      c[t]++;
      if (shantenCounts(c, meldCount) < 0) {
        var left = Math.max(0, 4 - (c[t] - 1) - visible[t]);
        kinds++; count += left;
        if (t >= 31) bonus += 5;
        if (t === 27 + game.seatWind(seat) || t === 27 + game.prevailingWind) bonus += 4;
      }
      c[t]--;
    });
    return { kinds: kinds, count: count, score: count * 4 + kinds * 5 + bonus };
  }
  // 普通出牌：進攻骨架與簡單版相同（台灣 16 張速度優先，實測亂加權
  // 反而胡得慢），再疊小幅修正：台數價值、聽牌品質、放槍風險。
  // 修正量刻意小於一向聽的差距，只在同速選項間做取捨、尾盤才明顯棄和。
  function aiChooseDiscardSmart(game, seat) { return aiSmartBest(game, seat).tile; }
  function aiSmartBest(game, seat) {
    var p = game.players[seat], visible = game.visibleCounts();
    var uniq = Array.from(new Set(p.hand));
    var threats = aiThreats(game, seat);
    var maxThreat = Math.max.apply(null, threats.list.map(function (x) { return x.threat; }));
    var evaluated = uniq.map(function (t) {
      var rest = p.hand.slice(); rest.splice(rest.indexOf(t), 1);
      return { tile: t, rest: rest, sh: shanten(rest, p.melds.length) };
    });
    var minSh = Math.min.apply(null, evaluated.map(function (e) { return e.sh; }));
    var handCounts = countsOf(p.hand);
    var best = null, bestScore = -1e18;
    evaluated.forEach(function (e) {
      var t = e.tile, score = -e.sh * 1000;
      if (e.sh <= minSh) {
        var uk = ukeire(e.rest, p.melds.length, visible);
        score += uk.count * 4 + uk.kinds * 6;
        if (e.sh === 0)
          score += aiWaitQuality(game, seat, e.rest, p.melds.length, visible).score * 0.9;
      }
      score += aiValuePotential(game, seat, e.rest, p.melds) * 0.38;
      if (handCounts[t] === 1) {
        if (isHonor(t)) score += 14;
        if (isTerminalOrHonor(t)) score += 5;
      }
      if (visible[t] >= 2) score += 4;
      // 防守：威脅越大、自己離聽牌越遠、越尾盤，越要打安全牌
      var risk = 0;
      threats.list.forEach(function (opp) {
        risk += opp.threat * aiDangerVs(t, opp, visible, game) * (1 + opp.tai * 0.35);
      });
      var push = e.sh === 0 ? 0.25 : e.sh === 1 ? 0.55 : e.sh === 2 ? 0.95 : 1.25;
      var defWeight = 28 * push *
        (0.3 + threats.progress * 0.95) * (maxThreat > 0.5 ? 1 : 0.4);
      score -= risk * defWeight;
      score += game.rng() * 3;
      e.ev = score;
      if (score > bestScore) { bestScore = score; best = t; }
    });
    return { tile: best, sh: minSh, list: evaluated };
  }
  /* ---------- 厲害版（20261221-67）：用「胡牌機會 × 金額 − 放槍損失」選牌 ----------
     聽牌率與放槍率的數字，是用電腦對打統計出來的；只看自己的手牌與公開資訊。 */
  var AI_HARD = {
    drawBoost: 1.5,  // 沒聽牌時，除了自己摸，還能吃碰上家/別家的牌
    waitBoost: 2.5,  // 聽牌時，別家打出來也能胡
    hazard: 0.2,   // 每巡被別家先胡走的機會
    winMoney: 150, valueMoney: 0.3, lossMoney: 110,
    backStep: 0.3,   // 退一步（向聽變遠）時保留的胡牌機會
    loneTile: 1.5,   // 差不多時先丟孤張的加分
    deepAt: 1,       // 離聽牌一步以內才往後多算；更早照普通版打（實測較快也不輸）
    claimEdge: 0.7   // 吃碰能加快聽牌時，略為優先（少摸一張牌也划算）
  };
  // 對手已經聽牌的機率：[門前組數][剩餘可摸牌 ÷ 12]
  var AI_TENPAI_RATE = [
    [0.45, 0.25, 0.10, 0.02, 0.002, 0],
    [0.49, 0.36, 0.20, 0.07, 0.013, 0.001],
    [0.63, 0.53, 0.36, 0.19, 0.07, 0.02],
    [0.77, 0.70, 0.58, 0.42, 0.25, 0.15],
    [0.92, 0.92, 0.87, 0.81, 0.71, 0.6],
    [1, 1, 1, 1, 1, 1]
  ];
  // 對手聽牌時，這張剛好被胡的機率：[牌的位置][自己手上＋場上已見張數 1～4]
  var AI_HIT_RATE = [
    [0.071, 0.039, 0.018, 0.011], // 一、九
    [0.091, 0.051, 0.029, 0.017], // 二、八
    [0.118, 0.075, 0.048, 0.033], // 三、七
    [0.108, 0.072, 0.050, 0.036], // 四、六
    [0.113, 0.074, 0.049, 0.042]  // 五
  ];
  var AI_HIT_HONOR = [0.034, 0.026, 0, 0];
  // 對手 i 已聽牌、而且剛好胡這張的機率
  function aiDealInRate(game, i, tile, seenAll) {
    var bucket = Math.min(5, Math.floor(game.drawableRemaining() / 12));
    var opp = game.players[i], r = tile % 9, seen = Math.max(1, Math.min(4, seenAll)) - 1, hit;
    if (tile >= 27) hit = AI_HIT_HONOR[seen];
    else {
      hit = AI_HIT_RATE[Math.min(r, 8 - r)][seen];
      var suji = (r >= 3 && opp.discards.indexOf(tile - 3) >= 0 ? 1 : 0) +
        (r <= 5 && opp.discards.indexOf(tile + 3) >= 0 ? 1 : 0);
      if (suji) hit *= (r >= 3 && r <= 5) ? (suji === 2 ? 0.6 : 0.85) : 0.55;
    }
    if (opp.discards.indexOf(tile) >= 0) hit *= 0.1;
    return AI_TENPAI_RATE[Math.min(5, opp.melds.length)][bucket] * hit;
  }
  // 每張牌的放槍損失（金額）。對手打過的牌很安全但不是零：台灣麻將可以胡自己打過的牌。
  function aiDealInCost(game, seat, tile, visible, own) {
    var cost = 0;
    for (var i = 0; i < 4; i++) {
      if (i === seat) continue;
      var loss = AI_HARD.lossMoney;
      if (i === game.dealer || seat === game.dealer)
        loss += game.money.perTai * dealerTaiCount(game.dealerStreak);
      cost += aiDealInRate(game, i, tile, visible[tile] + own[tile]) * loss;
    }
    return cost;
  }
  // 一次決策共用的資料：進張結果有快取，兩步試算才不會重複算
  function aiHardContext(game, seat) {
    var visible = game.visibleCounts(), own = countsOf(game.players[seat].hand);
    var unseen = 136;
    for (var t = 0; t < 34; t++) unseen -= visible[t] + own[t];
    return { visible: visible, own: own, unseen: Math.max(1, unseen),
      turns: Math.max(1, Math.round(game.drawableRemaining() / 4)), cache: {} };
  }
  // 手牌（3n+1 張）會讓向聽前進的牌與剩餘張數
  function aiAdvances(ctx, c, meldCount) {
    var key = c.join('') + '|' + meldCount;
    if (ctx.cache[key]) return ctx.cache[key];
    var base = shantenCounts(c, meldCount), tiles = [], count = 0;
    for (var t = 0; t < 34; t++) {
      var left = 4 - c[t] - ctx.visible[t];
      if (left <= 0) continue;
      var r = t % 9;
      if (t >= 27 ? !c[t] : !(c[t] || (r > 0 && c[t - 1]) || (r > 1 && c[t - 2]) ||
          (r < 8 && c[t + 1]) || (r < 7 && c[t + 2]))) continue;
      c[t]++;
      if (shantenCounts(c, meldCount) < base) { tiles.push([t, left]); count += left; }
      c[t]--;
    }
    return (ctx.cache[key] = { sh: base, tiles: tiles, count: count });
  }
  // 摸進有用的牌、再打掉最好的一張後，下一步平均還有幾張有用的牌
  function aiNextCount(ctx, c, meldCount, adv) {
    var sum = 0;
    adv.tiles.forEach(function (x) {
      var best = 0;
      c[x[0]]++;
      for (var d = 0; d < 34; d++) {
        if (!c[d]) continue;
        c[d]--;
        if (shantenCounts(c, meldCount) === adv.sh - 1)
          best = Math.max(best, aiAdvances(ctx, c, meldCount).count);
        c[d]++;
      }
      c[x[0]]--;
      sum += best * x[1];
    });
    return adv.count ? sum / adv.count : 0;
  }
  // 這副牌在剩下的巡數內胡牌的機會（0～1）
  function aiWinChance(ctx, c, meldCount, deep) {
    var adv = aiAdvances(ctx, c, meldCount), sh = adv.sh;
    var counts = [6, 18, 30, 42]; // 還沒走到的步驟先用一般手牌的平均
    var need = [];
    for (var s = 0; s <= sh; s++) need.push(counts[Math.min(s, 3)]);
    need[sh] = adv.count;
    if (deep && (sh === 1 || sh === 2)) need[sh - 1] = aiNextCount(ctx, c, meldCount, adv);
    var prob = need.map(function (_, i) { return i === sh ? 1 : 0; }), win = 0;
    for (var n = 0; n < ctx.turns; n++) {
      for (var k = 0; k <= sh; k++) {
        var rate = Math.min(0.9, need[k] / ctx.unseen *
          (k === 0 ? AI_HARD.waitBoost : AI_HARD.drawBoost));
        var go = prob[k] * rate;
        prob[k] = (prob[k] - go) * (1 - AI_HARD.hazard);
        if (k === 0) win += go; else prob[k - 1] += go;
      }
    }
    return win;
  }
  // 打掉一張後的期望值；withRisk 才扣放槍損失。回傳 { tile, ev }
  function aiHardBest(game, seat, ctx, hand, melds, withRisk) {
    var c = countsOf(hand), list = [], minSh = 99;
    for (var t = 0; t < 34; t++) {
      if (!c[t]) continue;
      c[t]--;
      var sh = shantenCounts(c, melds.length);
      list.push({ tile: t, sh: sh, count: 0 });
      if (sh < minSh) minSh = sh;
      c[t]++;
    }
    var near = list.filter(function (e) { return e.sh === minSh; });
    near.forEach(function (e) {
      c[e.tile]--; e.count = aiAdvances(ctx, c, melds.length).count; c[e.tile]++;
    });
    near.sort(function (a, b) { return b.count - a.count; });
    var topWin = 0;
    near.forEach(function (e, i) {
      c[e.tile]--;
      // 只有前幾名才往後多算一步，手機才不會卡
      e.win = aiWinChance(ctx, c, melds.length, i < (minSh === 2 ? 4 : 7));
      if (i >= (minSh === 2 ? 4 : 7)) e.win = Math.min(e.win, topWin * 0.9);
      c[e.tile]++;
      topWin = Math.max(topWin, e.win);
    });
    var best = null;
    list.forEach(function (e) {
      var win = e.sh === minSh ? e.win : e.sh === minSh + 1 ? topWin * AI_HARD.backStep : 0;
      var rest = hand.slice(); rest.splice(rest.indexOf(e.tile), 1);
      var ev = win * (AI_HARD.winMoney +
        aiValuePotential(game, seat, rest, melds) * AI_HARD.valueMoney);
      // 差不多時先丟孤張字牌、么九，以及場上已經見過兩張的牌
      if (c[e.tile] === 1 && e.tile >= 27) ev += AI_HARD.loneTile;
      if (c[e.tile] === 1 && isTerminalOrHonor(e.tile)) ev += AI_HARD.loneTile * 0.35;
      if (ctx.visible[e.tile] >= 2) ev += AI_HARD.loneTile * 0.28;
      if (withRisk) ev -= aiDealInCost(game, seat, e.tile, ctx.visible, ctx.own);
      ev += game.rng() * 0.05;
      e.ev = ev;
      if (!best || ev > best.ev) best = { tile: e.tile, ev: ev, sh: minSh };
    });
    if (best) best.list = list;
    return best;
  }
  // 厲害版吃碰槓：比較「吃碰後打一張」和「不吃碰」哪個期望值高
  function aiClaimHard(game, seat, o, tile) {
    var p = game.players[seat], ctx = aiHardContext(game, seat);
    function value(hand, melds) {
      return aiWinChance(ctx, countsOf(hand), melds.length, true) * (AI_HARD.winMoney +
        aiValuePotential(game, seat, hand, melds) * AI_HARD.valueMoney);
    }
    function without(tiles) {
      var rest = p.hand.slice();
      tiles.forEach(function (t) { rest.splice(rest.indexOf(t), 1); });
      return rest;
    }
    var best = { kind: 'pass' }, bestEv = value(p.hand, p.melds) * AI_HARD.claimEdge;
    var baseSh = shanten(p.hand, p.melds.length);
    var valueTile = tile >= 31 || tile === 27 + game.seatWind(seat) || tile === 27 + game.prevailingWind;
    function consider(action, r) {
      // 要能更接近聽牌才吃碰；三元牌與自己的風牌有台數，沒變慢就可以碰
      if (r.sh > baseSh || (r.sh === baseSh && !(action.kind === 'pong' && valueTile))) return;
      if (r.ev > bestEv) { bestEv = r.ev; best = action; }
    }
    if (o.pong) consider({ kind: 'pong' }, aiHardBest(game, seat, ctx, without([tile, tile]),
      p.melds.concat([{ type: 'pong', tiles: [tile, tile, tile] }]), false));
    (o.chi || []).forEach(function (ct) {
      consider({ kind: 'chi', chiTiles: ct }, aiHardBest(game, seat, ctx, without(ct),
        p.melds.concat([{ type: 'chi', tiles: sortTiles(ct.concat([tile])) }]), false));
    });
    // 槓完會多補一張牌，所以持平也划算
    if (o.kong) {
      var kongEv = value(without([tile, tile, tile]),
        p.melds.concat([{ type: 'kong', tiles: [tile, tile, tile, tile] }]));
      if (kongEv * 1.1 >= bestEv) best = { kind: 'kong' };
    }
    return best;
  }
  function aiChooseDiscard(game, seat) {
    var level = aiLevelFor(game, seat);
    if (level === 'easy') return aiChooseDiscardEasy(game, seat);
    if (level === 'hard') {
      var p = game.players[seat];
      if (shanten(p.hand, p.melds.length) > AI_HARD.deepAt) return aiChooseDiscardSmart(game, seat);
      return aiHardBest(game, seat, aiHardContext(game, seat), p.hand, p.melds, true).tile;
    }
    return aiChooseDiscardSmart(game, seat);
  }
  /* ---------- 單人「提示」：建議打哪張、為什麼 ----------
     只吃 viewFor 給自己的畫面資料（自己的手牌、大家的棄牌與明牌），
     拿不到別人的手牌、暗槓牌面和牌牆；判斷跟厲害版電腦同一套，但不加亂數。 */
  function hintTable(view) {
    var ps = view.players.map(function (p) { return { melds: p.melds, discards: p.discards, hand: [] }; });
    ps[view.seat].hand = view.myHand.slice();
    return {
      players: ps, dealer: view.dealer, dealerStreak: view.dealerStreak || 0,
      prevailingWind: view.prevailingWind, money: view.money, rng: function () { return 0; },
      seatWind: function (i) { return view.players[i].seatWind; },
      drawableRemaining: function () { return view.wallRemaining; },
      visibleCounts: function () {
        var c = new Array(34).fill(0);
        ps.forEach(function (p) {
          p.discards.forEach(function (t) { c[t]++; });
          p.melds.forEach(function (m) { m.tiles.forEach(function (t) { if (t != null && t < 34) c[t]++; }); });
        });
        return c;
      }
    };
  }
  var HINT_POS = ['', '下家', '對家', '上家'], HINT_SUIT = ['萬', '筒', '條'];
  // 打掉 tile 之後的客觀數字：差幾步、進哪些牌、外面還有幾張、放槍機率
  function hintFacts(g, seat, ctx, tile) {
    var c = ctx.own.slice(), n = g.players[seat].melds.length, risk = 0, by = [];
    c[tile]--;
    var adv = aiAdvances(ctx, c, n);
    for (var k = 1; k < 4; k++) {
      var i = (seat + k) % 4;
      risk += aiDealInRate(g, i, tile, ctx.visible[tile] + ctx.own[tile]);
      if (g.players[i].discards.indexOf(tile) >= 0) by.push(HINT_POS[k]);
    }
    return { tile: tile, sh: adv.sh, gets: adv.tiles.map(function (x) { return x[0]; }), count: adv.count,
      risk: risk, level: risk < 0.01 ? 0 : risk < 0.03 ? 1 : risk < 0.06 ? 2 : 3, by: by, seen: ctx.visible[tile] };
  }
  function discardHint(view) {
    if (!view || !view.myTurn || view.myHand.length % 3 !== 2) return null;
    if (view.selfOptions && view.selfOptions.hu) return { hu: true };
    var g = hintTable(view), seat = view.seat, me = g.players[seat], ctx = aiHardContext(g, seat);
    var r = shanten(me.hand, me.melds.length) > AI_HARD.deepAt ? aiSmartBest(g, seat)
      : aiHardBest(g, seat, ctx, me.hand, me.melds, true);
    var rank = r.list.slice().sort(function (a, b) { return b.ev - a.ev; });
    var f = hintFacts(g, seat, ctx, r.tile), t = r.tile, own = ctx.own;
    var same = r.list.filter(function (e) { return e.sh === f.sh && e.tile !== t; })
      .map(function (e) { return hintFacts(g, seat, ctx, e.tile); });
    var fastest = same.slice().sort(function (a, b) { return b.count - a.count; })[0];
    var x = t % 9, base = t - x, near = 0, d;
    if (t < 27) for (d = -2; d <= 2; d++) if (d && x + d >= 0 && x + d <= 8) near += own[base + x + d];
    // 為什麼打這張：從最明顯的理由開始找，每一句都是照手牌算出來的
    var why;
    if (f.sh > r.sh) why = '先求安全，寧可慢一步聽牌';
    else if (fastest && fastest.count > f.count && fastest.risk > f.risk * 1.5 && fastest.risk - f.risk > 0.01)
      why = '比打' + tileName(fastest.tile) + '安全，只少 ' + (fastest.count - f.count) + ' 張可進';
    else if (own[t] === 1 && t >= 27) why = '單張字牌，湊不成順子';
    else if (own[t] === 1 && !near) why = '單張，旁邊沒有牌可以湊';
    else if (!fastest || f.count >= fastest.count)
      why = (own[t] >= 3 ? '這張有多，' : own[t] === 2 ? '拆掉這對，' : '打這張，') + (f.sh <= 0 ? '能胡的牌最多' : '聽牌最快') +
        (fastest && f.count === fastest.count ? '（打' + tileName(fastest.tile) + '也一樣）' : '');
    else {
      var keep = function (x2) { var h2 = me.hand.slice(); h2.splice(h2.indexOf(x2), 1); return aiValuePotential(g, seat, h2, me.melds); };
      why = (keep(t) > keep(fastest.tile) + 5 ? '留下的牌台數機會比較高' : '接下來幾步比較好湊') +
        '，只少 ' + (fastest.count - f.count) + ' 張可進';
    }
    // 要小心誰：門前三組以上，或兩組以上同一門花色
    var warn = '', top = 0;
    for (var k = 1; k < 4; k++) {
      var i = (seat + k) % 4, p = g.players[i], open = p.melds.filter(function (m) { return m.type !== 'ankong'; });
      var suits = {}, honors = 0;
      open.forEach(function (m) { if (m.tiles[0] >= 27) honors++; else suits[suitOf(m.tiles[0])] = 1; });
      var one = Object.keys(suits), sameSuit = one.length === 1 && open.length - honors >= 2;
      var lv = p.melds.length * 2 + (sameSuit ? 3 : 0);
      if ((p.melds.length < 3 && !sameSuit) || lv <= top) continue;
      top = lv;
      warn = HINT_POS[k] + view.players[i].name + ' ' + p.melds.length + ' 組' +
        (p.melds.length >= 3 ? '，可能快聽了' : '') +
        (sameSuit ? '，' + (t < 27 && suitOf(t) === +one[0]
          ? '都是' + HINT_SUIT[one[0]] + '子，這張' + (f.level <= 1 ? '還算安全' : '有風險') : HINT_SUIT[one[0]] + '子小心打') : '');
    }
    if (!warn && view.wallRemaining <= 20) warn = '只剩 ' + view.wallRemaining + ' 張可摸，別家可能快聽了';
    var second = null, e2 = rank.filter(function (e) { return e.tile !== t; })[0];
    if (e2) {
      second = hintFacts(g, seat, ctx, e2.tile);
      second.slower = second.sh > f.sh;
      second.riskier = second.risk > f.risk * 1.5 && second.risk - f.risk > 0.01;
      second.safer = second.risk < f.risk * 0.6 && f.risk - second.risk > 0.01;
    }
    return { tile: t, why: why, facts: f, warn: warn, second: second };
  }
  // 吃碰後（還要打一張）的最佳向聽與進張，評估要不要喊牌用。
  function aiAfterClaim(game, seat, removeTiles, extraMeld) {
    var p = game.players[seat], rest = p.hand.slice();
    removeTiles.forEach(function (t) { rest.splice(rest.indexOf(t), 1); });
    var melds = p.melds.concat([extraMeld]);
    var visible = game.visibleCounts();
    var best = null;
    Array.from(new Set(rest)).forEach(function (t) {
      var r2 = rest.slice(); r2.splice(r2.indexOf(t), 1);
      var sh = shanten(r2, melds.length);
      var uk = ukeire(r2, melds.length, visible);
      var val = aiValuePotential(game, seat, r2, melds);
      var score = -sh * 400 + Math.min(uk.count, 48) * 4 + uk.kinds * 6 + val * 0.38 +
        (sh === 0 ? aiWaitQuality(game, seat, r2, melds.length, visible).score : 0);
      if (!best || score > best.score) best = { sh: sh, score: score, uk: uk };
    });
    return best;
  }
  function aiClaimResponse(game, seat) {
    var o = game.claimOptions[seat];
    if (!o) return null;
    if (o.hu) return { kind: 'hu' };
    var level = aiLevelFor(game, seat);
    var p = game.players[seat], tile = game.phase === 'robkong'
      ? game.pendingRobKong.tile : game.lastDiscard.tile;
    var baseShanten = shanten(p.hand, p.melds.length);
    function shantenAfter(removeTiles) {
      var rest = p.hand.slice();
      removeTiles.forEach(function (t) { rest.splice(rest.indexOf(t), 1); });
      var best = 99;
      Array.from(new Set(rest)).forEach(function (t) {
        var r2 = rest.slice(); r2.splice(r2.indexOf(t), 1);
        best = Math.min(best, shanten(r2, p.melds.length + 1));
      });
      return best;
    }
    if (level === 'easy') {
      if (game.rng() < AI_EASY.missClaim) return { kind: 'pass' };
      if (o.kong) return { kind: 'kong' };
      if (o.pong) {
        var valueE = tile >= 31 || tile === 27 + game.seatWind(seat) || tile === 27 + game.prevailingWind;
        if (valueE || shantenAfter([tile, tile]) < baseShanten || baseShanten <= 1)
          return { kind: 'pong' };
      }
      if (o.chi) {
        for (var i = 0; i < o.chi.length; i++)
          if (shantenAfter(o.chi[i]) < baseShanten)
            return { kind: 'chi', chiTiles: o.chi[i] };
      }
      return { kind: 'pass' };
    }
    if (level === 'hard') return aiClaimHard(game, seat, o, tile);
    var threats = aiThreats(game, seat);
    var maxThreat = Math.max.apply(null, threats.list.map(function (x) { return x.threat; }));
    var valueTile = tile >= 31 || tile === 27 + game.seatWind(seat) ||
      tile === 27 + game.prevailingWind;
    var closed = !p.melds.some(function (m) { return m.type !== 'ankong'; });
    var curValue = aiValuePotential(game, seat, p.hand, p.melds);
    // 混一色成形中（價值高）時，非本門花色的吃碰會破壞牌型，除非直接聽牌
    var flushChase = closed && curValue >= 42;
    var tileSuit = tile < 27 ? suitOf(tile) : -1;
    var suitCount = [0, 0, 0];
    p.hand.forEach(function (x) { if (x < 27) suitCount[suitOf(x)]++; });
    var domSuit = suitCount.indexOf(Math.max.apply(null, suitCount));
    var offSuitTile = tileSuit >= 0 && tileSuit !== domSuit;
    if (o.kong) return { kind: 'kong' };
    if (o.pong) {
      var pongSh = shantenAfter([tile, tile]);
      var pongOk = valueTile || pongSh < baseShanten || baseShanten <= 1;
      if (pongOk && !(flushChase && offSuitTile && pongSh >= 1 && !valueTile))
        return { kind: 'pong' };
    }
    if (o.chi) {
      var bestChi = null;
      o.chi.forEach(function (ct) {
        var after = aiAfterClaim(game, seat, ct,
          { type: 'chi', tiles: sortTiles(ct.concat([tile])) });
        if (after.sh < baseShanten && (!bestChi || after.score > bestChi.after.score))
          bestChi = { tiles: ct, after: after };
      });
      if (bestChi && !(flushChase && offSuitTile && bestChi.after.sh >= 1))
        return { kind: 'chi', chiTiles: bestChi.tiles };
    }
    return { kind: 'pass' };
  }
  // 電腦控制的座位：AI 玩家，或開啟代打（託管）的真人。代打用同一套 AI 邏輯，
  // 只看自己的手牌與公開資訊，不偷看別人的牌。
  function isAutoSeat(game, seat) {
    var p = game.players[seat];
    return !!(p && (p.isAI || p.autoplay || p.away)); // away：離開畫面，回來就清掉
  }
  /* 換房主：誰能接手（上場中、連線中、新版手機），依座位順序 */
  function hostHeirs(seats, hostId) {
    return (seats || []).filter(function (s) {
      return s && s.clientId && s.clientId !== hostId && s.connected && !s.left && !s.converted && s.hv;
    }).map(function (s) { return s.clientId; });
  }
  /* 房主固定是身分 0：把接手的人和原房主的身分對調，牌桌座位、手牌、分數都不動 */
  function swapHostIdentity(snap, clientId) {
    var s = JSON.parse(JSON.stringify(snap)), k = -1;
    (s.lobbySeats || []).forEach(function (x, i) { if (x && x.clientId === clientId) k = i; });
    if (k <= 0) return null; // 還在等待房間時沒有 game，一樣可以換
    var sw = function (i) { return i === 0 ? k : i === k ? 0 : i; };
    var t = s.lobbySeats[0]; s.lobbySeats[0] = s.lobbySeats[k]; s.lobbySeats[k] = t;
    s.identityOfGameSeat = s.identityOfGameSeat.map(sw);
    s.gameSeatOfIdentity = [];
    s.identityOfGameSeat.forEach(function (id, seat) { s.gameSeatOfIdentity[id] = seat; });
    (s.spectators || []).forEach(function (x) { x.watchIdentity = sw(x.watchIdentity || 0); });
    s.oldHostIdentity = k;
    return s;
  }
  // 開關代打；回傳是否成功（AI 座位不需要代打）
  Game.prototype.setAutoplay = function (seat, on) {
    var p = this.players[seat];
    if (!p || p.isAI) return false;
    p.autoplay = !!on;
    return true;
  };
  // 自摸槓的取捨：暗槓多半划算，但聽牌好等時不亂槓改等牌；
  // 加槓有搶槓風險，尾盤/有人威脅大時普通以上會忍住。
  function aiShouldKong(game, seat, kind, tile) {
    var level = aiLevelFor(game, seat);
    if (level === 'easy') return game.rng() < (kind === 'ankong' ? 0.85 : 0.8);
    var p = game.players[seat];
    var threats = aiThreats(game, seat);
    var maxThreat = Math.max.apply(null, threats.list.map(function (x) { return x.threat; }));
    if (kind === 'addkong') {
      // 搶槓：別人正好等這張就被胡，還多一台
      if (level === 'hard' && maxThreat > 0.85 && threats.progress > 0.45) return false;
      if (maxThreat > 1.25 && threats.progress > 0.7) return false;
      return game.rng() < 0.9;
    }
    // 暗槓：聽牌中先看槓完等牌有沒有變差
    var rest = p.hand.filter(function (t) { return t !== tile; });
    if (shanten(p.hand, p.melds.length) === 0 || shanten(rest, p.melds.length + 1) === 0) {
      var before = aiWaitQuality(game, seat, p.hand, p.melds.length, game.visibleCounts());
      var after = aiWaitQuality(game, seat, rest, p.melds.length + 1, game.visibleCounts());
      if (after.count < before.count) return false;
    }
    return game.rng() < 0.95;
  }
  // Perform one AI action if the game is waiting on an AI seat. Returns true if acted.
  // eligibleSeat(seat) 可選：打完停頓還沒完的座位先跳過。
  function stepAI(game, eligibleSeat) {
    if (game.phase === 'claim' || game.phase === 'robkong') {
      var seats = Object.keys(game.claimOptions).map(Number);
      for (var i = 0; i < seats.length; i++) {
        var s = seats[i];
        if (isAutoSeat(game, s) && !game.claimResponses[s] &&
            (!eligibleSeat || eligibleSeat(s))) {
          game.respondClaim(s, aiClaimResponse(game, s));
          return true;
        }
      }
      return false;
    }
    if (game.phase === 'discard' && isAutoSeat(game, game.current) &&
        (!eligibleSeat || eligibleSeat(game.current))) {
      var seat = game.current, o = game.selfOptions(seat);
      if (game.testMode && seat !== game.testSeat) {
        // 胡牌測試：AI 正常打牌，但不自摸/槓搶先結束測試
        game.discard(seat, aiChooseDiscard(game, seat));
        return true;
      }
      if (o.hu) { game.declareSelfHu(seat); return true; }
      if (o.ankong.length && aiShouldKong(game, seat, 'ankong', o.ankong[0])) {
        game.declareAnkong(seat, o.ankong[0]); return true;
      }
      if (o.addkong.length) {
        var meld = game.players[seat].melds[o.addkong[0]];
        if (aiShouldKong(game, seat, 'addkong', meld.tiles[0])) {
          game.declareAddkong(seat, o.addkong[0]); return true;
        }
      }
      game.discard(seat, aiChooseDiscard(game, seat));
      return true;
    }
    return false;
  }
  /* ---------- per-seat view (never leaks other concealed hands) ---------- */
  Game.prototype.viewFor = function (seat) {
    var self = this;
    var revealAll = this.phase === 'over' || this.phase === 'matchOver';
    var players = this.players.map(function (p, i) {
      return {
        name: p.name, isAI: p.isAI, avatar: p.avatar, autoplay: !!p.autoplay, away: !!p.away,
        connected: p.connected, score: p.score,
        seatWind: self.seatWind(i), isDealer: i === self.dealer,
        // 連莊數只標在莊家身上（名牌「連N」徽章用），其他人為 0
        dealerStreak: i === self.dealer ? self.dealerStreak : 0,
        handCount: p.hand.length,
        // 別人的暗槓在資料層就遮蔽牌面（結算才公開），不可只在 UI 蓋住
        melds: p.melds.map(function (m) {
          if (m.type === 'ankong' && i !== seat && !revealAll)
            return { type: 'ankong', tiles: [null, null, null, null], from: m.from, claimed: null, hidden: true };
          return { type: m.type, tiles: m.tiles.slice(), from: m.from, claimed: m.claimed };
        }),
        flowers: p.flowers.slice(),
        discards: p.discards.slice()
      };
    });
    var lastEvent = this.lastEvent;
    if (lastEvent && lastEvent.type === 'ankong' && lastEvent.seat !== seat && !revealAll)
      lastEvent = { type: 'ankong', seat: lastEvent.seat, tile: null, text: lastEvent.text };
    var me = this.players[seat];
    var view = {
      seat: seat, phase: this.phase, current: this.current,
      dealer: this.dealer, prevailingWind: this.prevailingWind,
      dealerStreak: this.dealerStreak, handNumber: this.handNumber,
      roundHand: this.roundHandNumber(), roundLabel: this.roundLabel(),
      roundsTotal: this.roundsTotal, aiLevel: this.aiLevel,
      money: { base: this.money.base, perTai: this.money.perTai, startScore: this.money.startScore },
      wallRemaining: this.drawableRemaining(), players: players, // 可摸張數（已扣保留 16 張）
      myHand: sortTiles(me.hand), drawnTile: this.current === seat ? this.drawnTile : null,
      lastDiscard: this.lastDiscard, lastEvent: lastEvent,
      settlement: this.settlement,
      myTurn: this.phase === 'discard' && this.current === seat,
      selfOptions: this.selfOptions(seat),
      // 已回應過吃碰槓就不要再給按鈕（舊版按了「不要」按鈕又跳回來）
      claimOptions: (this.claimOptions[seat] && !this.claimResponses[seat])
        ? this.claimOptions[seat] : null,
      claimTile: this.phase === 'robkong' && this.pendingRobKong ? this.pendingRobKong.tile
        : this.lastDiscard ? this.lastDiscard.tile : null
    };
    // tenpai hint when it's my discard or after claim (16-tile-equivalent hand)
    if (view.myTurn || (this.phase === 'claim' && !this.claimOptions[seat])) {
      var handForWait = view.myHand.slice();
      if (view.myTurn && handForWait.length % 3 === 2) {
        // show waits achievable by discarding drawn/best tile: use waits after removing each candidate is heavy;
        // simpler: if removing any single tile leaves tenpai, list union of waits
        var waitSet = {}, visible = this.visibleCounts();
        Array.from(new Set(handForWait)).forEach(function (t) {
          var rest = handForWait.slice(); rest.splice(rest.indexOf(t), 1);
          waitingTiles(rest, me.melds.length).forEach(function (w) { waitSet[w] = true; });
        });
        view.waitHint = Object.keys(waitSet).map(Number).sort(function (a, b) { return a - b; })
          .map(function (w) {
            var seen = visible[w] + countsOf(view.myHand)[w];
            return { tile: w, remaining: Math.max(0, 4 - seen) };
          });
      }
    }
    return view;
  };
  Game.prototype.tileConservation = function () {
    var total = this.wall.length;
    this.players.forEach(function (p) {
      total += p.hand.length + p.flowers.length + p.discards.length;
      p.melds.forEach(function (m) { total += m.tiles.length; });
    });
    // claimed discard tile lives in meld; robkong tile still in hand until resolved.
    // A discard currently pending claim is already counted in discards.
    return total;
  };


  // 門前顯示順序：吃牌被吃的那張放中間（如四條+五條吃三條 -> 四、三、五）；
  // 碰/槓被碰的那張依來源家位置擺（上家最左、對家中間、下家最右）並標記 claimedIndex。
  function meldDisplayTiles(m, ownerSeat) {
    var tiles = m.tiles.slice();
    if (m.type === 'chi' && m.claimed != null) {
      var others = tiles.slice();
      others.splice(others.indexOf(m.claimed), 1);
      others = sortTiles(others);
      return { tiles: [others[0], m.claimed, others[1]], claimedIndex: 1 };
    }
    if ((m.type === 'pong' || m.type === 'kong' || m.type === 'addkong') &&
        m.from != null && ownerSeat != null && m.from !== ownerSeat) {
      var rel = (m.from - ownerSeat + 4) % 4; // 3=上家 2=對家 1=下家
      var idx = rel === 3 ? 0 : rel === 2 ? 1 : tiles.length - 1;
      return { tiles: tiles, claimedIndex: idx };
    }
    return { tiles: tiles, claimedIndex: -1 };
  }

  /* 家人排行榜（20261219-35）：依名字累計，AI 也記；名字一樣算在一起。
     entries: [{name, net, hu, matches}]；results: [{name, net, hu}] 一場四家。
     同一場同名（例如兩個 AI 同名）先合併再累計，場次只加 1。回傳依輸贏排序的新陣列，不改原陣列。 */
  function normalizeLeaderboard(entries) {
    var out = [], seen = {};
    (Array.isArray(entries) ? entries : []).forEach(function (e) {
      if (!e) return;
      var name = String(e.name || '').trim();
      if (!name) return;
      var row = seen[name];
      if (!row) { row = seen[name] = { name: name, net: 0, hu: 0, matches: 0 }; out.push(row); }
      row.net += Number(e.net) || 0;
      row.hu += Math.max(0, Number(e.hu) || 0);
      row.matches += Math.max(0, Number(e.matches) || 0);
    });
    return out.sort(function (a, b) {
      return b.net - a.net || b.hu - a.hu || b.matches - a.matches;
    });
  }
  function leaderboardApply(entries, results) {
    var merged = {}, order = [];
    (Array.isArray(results) ? results : []).forEach(function (r) {
      if (!r) return;
      var name = String(r.name || '').trim();
      if (!name) return;
      if (!merged[name]) { merged[name] = { name: name, net: 0, hu: 0 }; order.push(name); }
      merged[name].net += Number(r.net) || 0;
      merged[name].hu += Math.max(0, Number(r.hu) || 0);
    });
    var next = normalizeLeaderboard(entries).map(function (e) {
      return { name: e.name, net: e.net, hu: e.hu, matches: e.matches };
    });
    order.forEach(function (name) {
      var row = null;
      next.forEach(function (e) { if (e.name === name) row = e; });
      if (!row) { row = { name: name, net: 0, hu: 0, matches: 0 }; next.push(row); }
      row.net += merged[name].net;
      row.hu += merged[name].hu;
      row.matches += 1;
    });
    return normalizeLeaderboard(next);
  }

  /* 共同大廳（20261219-37）：房間列表純邏輯。
     房名預設開房人名稱（可改）；房間廣告過期就從列表消失；
     等待中且有空位可上場，遊戲中/滿座改觀戰。 */
  var HALL_ROOM_FRESH_MS = 15000;
  function defaultRoomName(hostName) {
    var n = String(hostName || '').trim().slice(0, 10);
    return (n || '家人') + '的房間';
  }
  function normalizeRoomName(name, hostName) {
    var n = String(name || '').trim().slice(0, 16);
    return n || defaultRoomName(hostName);
  }
  function normalizeHallRoom(room, now) {
    if (!room || !room.roomId || !room.hostClientId) return null;
    var ts = Number(room.ts) || 0;
    if (now != null && now - ts > HALL_ROOM_FRESH_MS) return null;
    var humans = Math.max(0, Math.min(4, Number(room.humans) || 0));
    var spectators = Math.max(0, Number(room.spectators) || 0);
    var playing = room.status === 'playing';
    // 大老二房間金額（大頭/中頭/小頭）；舊廣告沒帶就用預設 50/30/20
    var amounts = [50, 30, 20];
    if (Array.isArray(room.amounts) && room.amounts.length === 3) {
      amounts = room.amounts.map(function (x, i) {
        var n = Math.round(Number(x));
        if (!isFinite(n)) n = amounts[i];
        return Math.max(0, Math.min(1000, n));
      });
      amounts[1] = Math.min(amounts[1], amounts[0]);
      amounts[2] = Math.min(amounts[2], amounts[1]);
    }
    return {
      roomId: String(room.roomId), game: room.game === 'big2' ? 'big2' : 'mahjong',
      // 白癡大老二房間：game 一樣是 big2（訊息同一條路），variant 分開列
      variant: room.game === 'big2' && room.variant === 'idiot' ? 'idiot' : '',
      seatClientIds: Array.isArray(room.seatClientIds)
        ? room.seatClientIds.slice(0, 4).map(function (x) { return String(x || ''); }) : [],
      roomCode: String(room.roomCode || ''),
      name: normalizeRoomName(room.name, room.hostName),
      hostName: String(room.hostName || '').trim().slice(0, 10),
      hostClientId: String(room.hostClientId),
      humans: humans, spectators: spectators, amounts: amounts,
      // 麻將比賽長度與電腦難度；舊廣告沒帶就預設一風/普通
      roundsTotal: normalizeRoundsTotal(room.roundsTotal),
      aiLevel: normalizeAiLevel(room.aiLevel),
      status: playing ? 'playing' : 'waiting', ts: ts
    };
  }
  function hallRoomJoinAction(room, myClientId) {
    var r = normalizeHallRoom(room, null);
    if (!r) return 'none';
    if (r.hostClientId === myClientId) return 'mine';
    if (r.humans >= 4) return 'spectate';
    if (r.status === 'playing') return 'takeover'; // 遊戲中還有電腦位置：可接管上場，也可觀戰
    return 'join';
  }
  function sortHallRooms(rooms, now) {
    return (Array.isArray(rooms) ? rooms : [])
      .map(function (r) { return normalizeHallRoom(r, now); })
      .filter(Boolean)
      .sort(function (a, b) {
        return (a.status === b.status ? 0 : a.status === 'waiting' ? -1 : 1) ||
          b.ts - a.ts || a.name.localeCompare(b.name);
      });
  }

  /* 雲端排行榜（20261221-67）：麻將榜/大老二榜完全分開，各有真人榜/單人榜；
     麻將單人再分簡單/普通/厲害三份，大老二單人不分難度。榜上只列真人。
     麻將每一局照胡牌台數給分（胡 +(5+台數) 封頂 +20、放槍 -(5+台數) 封頂 -20；
     自摸其他三家各 -(2+台數一半) 封頂 -10、胡牌者得三家扣分總和；沒輸沒贏/流局 +1），
     大老二照名次給分；不用金額大小，避免開大金額刷分，輸了扣分可能掉頭銜。
     資料是一筆筆對戰紀錄（Firebase /leaderboard/matches），前端自己算榜。 */
  var LB_TIERS = [
    { name: '新手', min: 0 }, { name: '青銅', min: 100 }, { name: '白銀', min: 250 },
    { name: '黃金', min: 450 }, { name: '白金', min: 700 }, { name: '鑽石', min: 1000 },
    { name: '大師', min: 1400 }, { name: '宗師', min: 1900 }, { name: '傳說', min: 2500 }
  ];
  function lbTitleOf(points) {
    var p = Number(points) || 0, idx = 0;
    for (var i = 0; i < LB_TIERS.length; i++) if (p >= LB_TIERS[i].min) idx = i;
    var cur = LB_TIERS[idx], next = LB_TIERS[idx + 1] || null;
    var pct = next ? Math.max(0, Math.min(100,
      Math.round((p - cur.min) / (next.min - cur.min) * 100))) : 100;
    return {
      index: idx, name: cur.name, min: cur.min,
      nextName: next ? next.name : null, nextMin: next ? next.min : null,
      toNext: next ? next.min - p : 0, pct: pct
    };
  }
  // 依金額名次給積分（table 由第一名到最後一名）；同分者平分那幾名的積分。
  function lbPlacementPoints(moneys, table) {
    var order = moneys.map(function (m, seat) { return { seat: seat, money: Number(m) || 0 }; })
      .sort(function (a, b) { return b.money - a.money || a.seat - b.seat; });
    var points = moneys.map(function () { return 0; });
    var ranks = moneys.map(function () { return 1; });
    var i = 0;
    while (i < order.length) {
      var j = i;
      while (j + 1 < order.length && order[j + 1].money === order[i].money) j++;
      var total = 0;
      for (var k = i; k <= j; k++) total += table[k] || 0;
      var each = total / (j - i + 1);
      for (var m = i; m <= j; m++) { points[order[m].seat] = each; ranks[order[m].seat] = i + 1; }
      i = j + 1;
    }
    return { points: points, ranks: ranks };
  }
  // 麻將每一局照台數給分（20261221-68）：info 為結算資訊
  // {type:'win'|'draw', winner, discarder, selfDraw, totalTai}，
  // totalTai 是引擎結算的最終總台數（連莊/莊家台已含在內）。
  // 胡牌 +(5+台數) 封頂 +20；放槍 -(5+台數) 封頂 -20；自摸其他三家
  // 各 -(2+floor(台數/2)) 封頂 -10，胡牌者得三家扣分總和；
  // 沒輸沒贏（旁觀他人胡牌）與流局 +1。
  // 一炮多響（info.winners=[{seat,totalTai},...]，目前引擎不產生）：
  // 每位胡牌者照自己台數加分，放槍者扣各家總和封頂 -20，其餘 +1。
  // 沒帶 info 時退回舊版淨輸贏給分（相容舊測試呼叫）。
  // rank 仍照該局金額排名，供個人頁紀錄顯示；電腦也算分但不上榜。
  function lbMahjongPoints(moneys, info) {
    var ranked = lbPlacementPoints(moneys, [0, 0, 0, 0]);
    if (!info || (info.type !== 'win' && info.type !== 'draw')) {
      return {
        points: moneys.map(function (m) {
          var money = Number(m) || 0;
          return money > 0 ? 8 : money < 0 ? -8 : 1;
        }),
        ranks: ranked.ranks
      };
    }
    var points = [1, 1, 1, 1]; // 沒輸沒贏/流局 +1
    if (info.type === 'win') {
      var winners = Array.isArray(info.winners) && info.winners.length
        ? info.winners
        : [{ seat: info.winner, totalTai: info.totalTai }];
      if (info.selfDraw && winners.length === 1) {
        var w = winners[0], tai = Math.max(0, Number(w.totalTai) || 0);
        var each = Math.min(10, 2 + Math.floor(tai / 2));
        var gain = 0;
        for (var s = 0; s < 4; s++) if (s !== w.seat) { points[s] = -each; gain += each; }
        points[w.seat] = gain;
      } else {
        var discarderLoss = 0;
        winners.forEach(function (wn) {
          var t = Math.max(0, Number(wn.totalTai) || 0);
          var pts = Math.min(20, 5 + t);
          points[wn.seat] = pts;
          discarderLoss += pts;
        });
        if (info.discarder != null && points[info.discarder] === 1)
          points[info.discarder] = -Math.min(20, discarderLoss);
      }
    }
    return { points: points, ranks: ranked.ranks };
  }
  // 大老二／白癡大老二一局：贏家 +15、小頭 +5、中頭 0、大頭 -10，輸家同分平分。
  // 名次：1 贏家、2 大頭、3 中頭、4 小頭（輸最多的排前面，雲端舊紀錄也是這樣存）。
  var LB_BIG2_TABLE = [15, -10, 0, 5];
  // 雲端上的舊紀錄照名次用新規則重算；名次不完整的就留原本的分數。
  function lbBig2Rescore(players) {
    var ranks = players.map(function (p) { return p.rank; });
    if (!/^1(222|224|233|234)$/.test(ranks.slice().sort().join(''))) return;
    players.forEach(function (p) {
      var n = ranks.filter(function (r) { return r === p.rank; }).length, sum = 0;
      for (var i = 0; i < n; i++) sum += LB_BIG2_TABLE[p.rank - 1 + i];
      p.points = sum / n;
    });
  }
  function lbBig2Points(winner, losers) {
    var points = [0, 0, 0, 0], ranks = [0, 0, 0, 0];
    ranks[winner] = 1;
    var sorted = (losers || []).slice().sort(function (a, b) {
      return (Number(b.score) || 0) - (Number(a.score) || 0) || a.seat - b.seat;
    });
    var table = LB_BIG2_TABLE.slice(1), i = 0;
    while (i < sorted.length) {
      var j = i;
      while (j + 1 < sorted.length &&
        (Number(sorted[j + 1].score) || 0) === (Number(sorted[i].score) || 0)) j++;
      var total = 0;
      for (var k = i; k <= j; k++) total += table[k] || 0;
      var each = total / (j - i + 1);
      for (var m = i; m <= j; m++) {
        points[sorted[m].seat] = each; ranks[sorted[m].seat] = i + 2;
      }
      i = j + 1;
    }
    points[winner] = LB_BIG2_TABLE[0];
    return { points: points, ranks: ranks };
  }
  // 駱駝大賽一局：照金幣排名給積分（人數不同積分表不同，整局零和）；
  // 同金幣者平分那幾名的積分平均、名次相同。order 是座位照金幣高到低的
  // 順序（camel-engine final.order），coins 是各座位金幣；回傳的 points／
  // ranks 照座位順序（跟 lbMahjongPoints／lbBig2Points 一樣）。
  // order 缺漏或跟 coins 對不起來時，改用 coins 自己排序。
  var LB_CAMEL_TABLES = {
    2: [10, -10], 3: [12, 0, -12], 4: [15, 5, -5, -15],
    5: [15, 8, 0, -8, -15], 6: [15, 9, 3, -3, -9, -15]
  };
  function lbCamelPoints(order, coins) {
    if (!Array.isArray(coins) && Array.isArray(order)) { coins = order; order = null; }
    coins = Array.isArray(coins) ? coins.map(function (c) { return Number(c) || 0; }) : [];
    var n = coins.length, table = LB_CAMEL_TABLES[n] || [];
    var seats = coins.map(function (_, i) { return i; });
    var validOrder = Array.isArray(order) && order.length === n &&
      order.every(function (s) { return seats.indexOf(s) >= 0; }) &&
      new Set(order).size === n;
    var sorted = validOrder ? order.slice()
      : seats.sort(function (a, b) { return coins[b] - coins[a] || a - b; });
    var points = coins.map(function () { return 0; });
    var ranks = coins.map(function () { return 1; });
    var i = 0;
    while (i < n) {
      var j = i;
      while (j + 1 < n && coins[sorted[j + 1]] === coins[sorted[i]]) j++;
      var total = 0;
      for (var k = i; k <= j; k++) total += table[k] || 0;
      var each = total / (j - i + 1);
      for (var m = i; m <= j; m++) {
        points[sorted[m]] = each; ranks[sorted[m]] = i + 1;
      }
      i = j + 1;
    }
    return { points: points, ranks: ranks };
  }
  function lbBoardKey(game, type, difficulty) {
    if (game === 'big2') return type === 'solo' ? 'big2-solo' : 'big2-human';
    if (game === 'idiot2') return type === 'solo' ? 'idiot2-solo' : 'idiot2-human';
    if (game === 'camel') return type === 'solo'
      ? 'camel-solo-' + normalizeAiLevel(difficulty) : 'camel-human';
    if (type === 'solo') return 'mahjong-solo-' + normalizeAiLevel(difficulty);
    return 'mahjong-human';
  }
  var LB_BOARDS = ['mahjong-human', 'mahjong-solo-easy', 'mahjong-solo-normal',
    'mahjong-solo-hard', 'big2-human', 'big2-solo', 'idiot2-human', 'idiot2-solo',
    'camel-human', 'camel-solo-easy', 'camel-solo-normal', 'camel-solo-hard'];
  // 排行榜遊戲名稱（紀錄裡的 game 值 → 中文）
  var LB_GAME_LABELS = { mahjong: '麻將', big2: '大老二', idiot2: '白癡大老二', camel: '駱駝大賽' };
  function lbGameLabel(game) { return LB_GAME_LABELS[game] || '麻將'; }
  function lbBoardLabel(key) {
    var labels = {
      'mahjong-human': '麻將真人榜', 'mahjong-solo-easy': '麻將單人榜（簡單）',
      'mahjong-solo-normal': '麻將單人榜（普通）', 'mahjong-solo-hard': '麻將單人榜（厲害）',
      'big2-human': '大老二真人榜', 'big2-solo': '大老二單人榜',
      'idiot2-human': '白癡大老二真人榜', 'idiot2-solo': '白癡大老二單人榜',
      'camel-human': '駱駝真人榜', 'camel-solo-easy': '駱駝單人榜（簡單）',
      'camel-solo-normal': '駱駝單人榜（普通）', 'camel-solo-hard': '駱駝單人榜（厲害）'
    };
    return labels[key] || key;
  }
  // 雲端紀錄防呆正規化：格式不對的整筆丟掉，數字夾範圍，名字去空白。
  function lbNormalizeMatch(m) {
    if (!m || typeof m !== 'object') return null;
    var game = m.game === 'big2' ? 'big2' : m.game === 'idiot2' ? 'idiot2' :
      m.game === 'camel' ? 'camel' : m.game === 'mahjong' ? 'mahjong' : null;
    if (!game) return null;
    var type = m.type === 'solo' ? 'solo' : m.type === 'human' ? 'human' : null;
    if (!type) return null;
    // 駱駝大賽 2–6 人，其他遊戲固定 4 人
    if (!Array.isArray(m.players)) return null;
    if (game === 'camel'
      ? (m.players.length < 2 || m.players.length > 6)
      : m.players.length !== 4) return null;
    function clampStat(v, max) {
      var n = Math.round(Number(v) || 0);
      return Math.max(0, Math.min(max, n));
    }
    var players = [];
    for (var i = 0; i < m.players.length; i++) {
      var p = m.players[i];
      if (!p || typeof p !== 'object') return null;
      var name = String(p.name || '').trim().slice(0, 10);
      if (!name) return null;
      var money = Number(p.money), points = Number(p.points), rank = Number(p.rank);
      if (!isFinite(money) || !isFinite(points)) return null;
      players.push({
        name: name, human: !!p.human,
        avatar: normalizeAvatarId(p.avatar, defaultAvatarForName(name)),
        money: Math.max(-100000, Math.min(100000, Math.round(money))),
        points: Math.max(-100, Math.min(100, points)),
        rank: Math.max(1, Math.min(game === 'camel' ? 6 : 4, Math.round(rank) || 1)),
        // 駱駝選填統計（猜中冠軍／墊底次數、該局金幣）；其他遊戲不帶也相容，缺了補 0
        champHits: clampStat(p.champHits, 99),
        loserHits: clampStat(p.loserHits, 99),
        coins: clampStat(p.coins, 999)
      });
    }
    if (!players.some(function (p) { return p.human; })) return null;
    if ((game === 'big2' || game === 'idiot2') && !m.leave) lbBig2Rescore(players);
    return {
      ts: Math.max(0, Number(m.ts) || 0), game: game, type: type,
      leave: !!m.leave,
      difficulty: (game === 'mahjong' || game === 'camel') && type === 'solo'
        ? normalizeAiLevel(m.difficulty) : null,
      players: players
    };
  }
  function lbMatchList(matchesObj) {
    var out = [];
    if (!matchesObj || typeof matchesObj !== 'object') return out;
    Object.keys(matchesObj).forEach(function (id) {
      var m = lbNormalizeMatch(matchesObj[id]);
      if (m) { m.id = id; out.push(m); }
    });
    return out.sort(function (a, b) { return a.ts - b.ts; });
  }
  // 某一個榜的排名：只算真人；同名合併（名字一樣算同一人）。
  function lbStandings(matches, boardKey) {
    var rows = {}, order = [];
    (matches || []).forEach(function (m) {
      if (lbBoardKey(m.game, m.type, m.difficulty) !== boardKey) return;
      m.players.forEach(function (p) {
        if (!p.human) return;
        var row = rows[p.name];
        if (!row) {
          row = rows[p.name] = {
            name: p.name, avatar: p.avatar, points: 0, wins: 0, losses: 0,
            matches: 0, moneyNet: 0, lastTs: 0,
            small: 0, mid: 0, big: 0, // 大老二、白癡大老二：當過幾次小頭、中頭、大頭
            champHits: 0, loserHits: 0, coinsTotal: 0, coins: 0
          };
          order.push(row);
        }
        row.points += p.points;
        row.matches += 1;
        row.champHits += Number(p.champHits) || 0;
        row.loserHits += Number(p.loserHits) || 0;
        row.coinsTotal += Number(p.coins) || 0;
        row.coins = row.coinsTotal;
        if (m.game === 'camel') {
          // 駱駝 money 是金幣（恆正），不能用 money>0 判贏，照名次算；
          // 中途離開紀錄不給其他人勝場，只記離開的人一場輸
          if (m.leave) { if (p.points < 0) row.losses += 1; }
          else if (p.rank === 1) row.wins += 1;
          else row.losses += 1;
        } else if ((m.game === 'big2' || m.game === 'idiot2') && !m.leave) {
          // 照名次算，不看金額：付 0 元的局也有贏輸
          if (p.rank === 1) row.wins += 1;
          else { row.losses += 1; row[p.rank === 2 ? 'big' : p.rank === 3 ? 'mid' : 'small'] += 1; }
        } else if (p.money > 0) row.wins += 1;
        else if (p.money < 0 || (m.leave && p.points < 0)) row.losses += 1;
        row.moneyNet += p.money;
        if (m.ts >= row.lastTs) { row.lastTs = m.ts; row.avatar = p.avatar; }
      });
    });
    order.forEach(function (r) { r.points = Math.round(r.points * 10) / 10; });
    return order.sort(function (a, b) {
      return b.points - a.points || b.wins - a.wins || b.moneyNet - a.moneyNet ||
        a.name.localeCompare(b.name);
    });
  }
  // 個人頁：對誰戰績（真人對打，照金額比輸贏）＋最近對戰紀錄（該遊戲全部）。
  function lbPersonal(matches, name, game) {
    var vs = {}, vsOrder = [], recent = [];
    var sorted = (matches || []).slice().sort(function (a, b) { return b.ts - a.ts; });
    sorted.forEach(function (m) {
      if (m.game !== game) return;
      var me = null;
      m.players.forEach(function (p) { if (p.human && p.name === name) me = p; });
      if (!me) return;
      recent.push({
        ts: m.ts, game: m.game, type: m.type, difficulty: m.difficulty,
        leave: !!m.leave,
        money: me.money, points: me.points, rank: me.rank,
        champHits: Number(me.champHits) || 0, loserHits: Number(me.loserHits) || 0,
        coins: Number(me.coins) || 0,
        others: m.players.filter(function (p) { return p !== me; })
          .map(function (p) { return { name: p.name, human: p.human }; })
      });
      if (m.type !== 'human') return;
      m.players.forEach(function (p) {
        if (p === me || !p.human || p.name === name) return;
        var row = vs[p.name];
        if (!row) { row = vs[p.name] = { name: p.name, w: 0, l: 0, net: 0, matches: 0 }; vsOrder.push(row); }
        row.matches += 1;
        // 付 0 元的大老二金額都一樣，改比那一局的積分（贏、小頭、中頭、大頭）
        var diff = me.money - p.money;
        if (!diff && !m.leave && (m.game === 'big2' || m.game === 'idiot2')) diff = me.points - p.points;
        if (diff > 0) row.w += 1;
        else if (diff < 0) row.l += 1;
        // 淨額＝跟他同桌的場次裡自己總共贏/輸多少（四人局金額不是兩兩結算，
        // 這樣標示最直觀：對老婆淨輸 = 跟老婆同桌時總共輸的錢）
        row.net += me.money;
      });
    });
    vsOrder.sort(function (a, b) { return b.matches - a.matches || a.name.localeCompare(b.name); });
    return { vs: vsOrder, recent: recent.slice(0, 30) };
  }


  return {
    WINDS: WINDS, meldDisplayTiles: meldDisplayTiles, tileName: tileName, isFlower: isFlower, buildWall: buildWall,
    countsOf: countsOf, sortTiles: sortTiles, normalizeHandSortOrder: normalizeHandSortOrder,
    sortTilesByHandOrder: sortTilesByHandOrder, moveHandSortGroup: moveHandSortGroup,
    swapHandSortGroup: swapHandSortGroup, isWinningHand: isWinningHand,
    waitingTiles: waitingTiles, peekDrawInfo: peekDrawInfo, shanten: shanten, ukeire: ukeire,
    scoreHand: scoreHand, dealerTaiCount: dealerTaiCount, dealerTaiName: dealerTaiName, Game: Game, stepAI: stepAI, isAutoSeat: isAutoSeat, hostHeirs: hostHeirs, swapHostIdentity: swapHostIdentity,
    rollDealerDice: rollDealerDice,
    shuffleOrder: shuffleOrder, planMatchStart: planMatchStart,
    aiChooseDiscard: aiChooseDiscard, discardHint: discardHint, aiClaimResponse: aiClaimResponse,
    normalizeRoundsTotal: normalizeRoundsTotal, roundsTotalLabel: roundsTotalLabel,
    normalizeAiLevel: normalizeAiLevel, aiLevelLabel: aiLevelLabel, aiLevelFor: aiLevelFor,
    aiValuePotential: aiValuePotential, aiThreats: aiThreats, aiDangerVs: aiDangerVs,
    BASE: BASE, PER_TAI: PER_TAI, START_SCORE: START_SCORE, WALL_RESERVE: WALL_RESERVE,
    MONEY_LIMITS: MONEY_LIMITS, normalizeMoneySettings: normalizeMoneySettings,
    moneyAmount: moneyAmount,
    ROOM_RECORD_FRESH_MS: ROOM_RECORD_FRESH_MS,
    normalizeRoomCode: normalizeRoomCode, randomRoomCode: randomRoomCode,
    roomRecordStatus: roomRecordStatus, roomRecordTaken: roomRecordTaken,
    codeJoinStatus: codeJoinStatus,
    canKickPlayer: canKickPlayer,
    MAX_SPECTATORS: MAX_SPECTATORS,
    canKickSpectator: canKickSpectator,
    spectatorWatchSeat: spectatorWatchSeat,
    spectatorTakeoverVisible: spectatorTakeoverVisible,
    convertedAIIdentity: convertedAIIdentity, AI_IDENTITIES: AI_IDENTITIES, renameOldAI: renameOldAI,
    VOICE_MAX_RESTARTS: VOICE_MAX_RESTARTS,
    voiceRestartDelayMs: voiceRestartDelayMs,
    voiceNeedsOffer: voiceNeedsOffer,
    voicePairRepairAction: voicePairRepairAction,
    voiceHelloShouldReply: voiceHelloShouldReply,
    voiceStatusLabel: voiceStatusLabel, voiceSeatBadge: voiceSeatBadge,
    voiceMicConstraints: voiceMicConstraints,
    normalizeVoiceMode: normalizeVoiceMode,
    voiceMicEnabled: voiceMicEnabled,
    voiceFeedbackGuard: voiceFeedbackGuard,
    voiceLowLatencySdp: voiceLowLatencySdp, normalizeVoiceQuality: normalizeVoiceQuality,
    voiceBufferMs: voiceBufferMs,
    voiceConnLabel: voiceConnLabel,
    speechWatchdogMs: speechWatchdogMs,
    speechShouldRetry: speechShouldRetry,
    normalizeAnnounceStyle: normalizeAnnounceStyle,
    normalizeAnnounceSpeed: normalizeAnnounceSpeed,
    normalizeDiscardPauseMs: normalizeDiscardPauseMs,
    announceSpeedMultiplier: announceSpeedMultiplier, announceRate: announceRate,
    announceParts: announceParts, announceEstimateMs: announceEstimateMs,
    announceQueuePush: announceQueuePush,
    announceForPlay: announceForPlay, announceBehind: announceBehind,
    normalizeLeaderboard: normalizeLeaderboard, leaderboardApply: leaderboardApply,
    LB_TIERS: LB_TIERS, LB_BOARDS: LB_BOARDS, lbTitleOf: lbTitleOf,
    lbPlacementPoints: lbPlacementPoints, lbMahjongPoints: lbMahjongPoints,
    lbBig2Points: lbBig2Points, lbCamelPoints: lbCamelPoints,
    lbBoardKey: lbBoardKey, lbBoardLabel: lbBoardLabel,
    lbGameLabel: lbGameLabel,
    lbNormalizeMatch: lbNormalizeMatch, lbMatchList: lbMatchList,
    lbStandings: lbStandings, lbPersonal: lbPersonal,
    HALL_ROOM_FRESH_MS: HALL_ROOM_FRESH_MS, defaultRoomName: defaultRoomName,
    normalizeRoomName: normalizeRoomName, normalizeHallRoom: normalizeHallRoom,
    hallRoomJoinAction: hallRoomJoinAction, sortHallRooms: sortHallRooms,
    AVATARS: AVATARS, AVATAR_IDS: AVATAR_IDS,
    normalizeAvatarId: normalizeAvatarId, isPhotoAvatar: isPhotoAvatar, defaultAvatarForName: defaultAvatarForName
  };
});
