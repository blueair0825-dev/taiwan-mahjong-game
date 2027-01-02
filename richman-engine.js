/* 地產大亨 richman-engine.js — 規則、電腦對手、成績整理（沒有畫面，node 也能跑）
   台北地圖買地蓋房：2 人 16 格／3 人 24 格／4 人 32 格（人數＝總座位數，電腦只補到所選人數）。
   狀態 g 全部可 JSON 序列化（換房主備份用）；隨機種子存在 g.seed，rand(g) 步進（view 不給 seed）。

   API：
     RichmanEngine.newGame(opts)
       opts = { players:[{name,avatar,ai:0|1|2|3,bot,color:代表色id（進遊戲前選色、撞色自動錯開）, bankEnabled:要不要銀行（3/4人開房選，預設無銀行；2人恆無銀行）}], rounds:回合數（手動輸入 5–300，0＝不限回合玩到只剩一人未破產；預設 2人30/3人60/4人90）, turnSecs:0|30|60, diceCount:1|2（預設 2人1顆、3/4人2顆）, startCash:每人初始資金（預設 2人1.5萬/3人3萬/4人4.5萬，範圍 $5,000–$200,000；經過/停起點領初始資金15%、四捨五入到十位，財神雙倍、窮神不領）, priceMult:物價起始倍數1|2|3（指數100/200/300起、每10回合漲一成）, godsEnabled:會出現的神明陣列（省略=五位全開、[]=全不開）,
                seed, aiLevel:補位電腦難度(預設2) }
       玩家數 2-4＝總座位數並決定地圖大小；呼叫端先補電腦到所選人數（張飛/關公/劉備/趙雲），引擎不再另外補人。
       開局抓位：g.order 是隨機行動順序（座位 index 陣列），g.turn 是目前行動座位。
     RichmanEngine.apply(g, seat, action) -> {ok:true, events:[...]} | {ok:false, error:'代碼'}
       失敗不改狀態。events 同時進 g.log（UI 大字提示用，每筆有 seq/type 與參數；
       移動事件 type:'move' 含 path 逐格陣列給 UI 動畫）。
     RichmanEngine.view(g, me)   me=座位，-1 觀戰；所有人卡片公開（點玩家看得到），不給 seed。
     RichmanEngine.think(g, seat, level) -> action（level 1 簡單/2 普通/3 厲害，也吃 easy/normal/hard）
     RichmanEngine.auto(g, seat) -> action（逾時/代打，永遠合法：該擲就擲、待選就放棄、否則結束）
     RichmanEngine.record(g, who, ts) / normRecord(r) / standings(list[, type])

   action 種類：
     {type:'roll'}                       擲骰移動結算（顆數 g.diceCount，1顆無同點再擲）（phase:'roll'；在監獄/醫院時 = 服刑/住院一回合）
     {type:'buy', build:true} / {type:'buy'} / {type:'decline'} 買地＋蓋一級 / 只買地 / 不買（g.pending.kind==='buy'，pending.buildCost 為蓋一級費用）
     {type:'upgrade'} / {type:'decline'} 蓋一級房 / 不蓋（g.pending.kind==='upgrade'，停在自己的地）
     {type:'end'}                        結束回合（phase:'act'；有同點/機會再擲時回到 phase:'roll' 同一人）
     {type:'pardon'}                     用免罪卡出監獄/醫院（等同 card pardon）
     {type:'card', card:'dice', steps}              遙控骰子代替擲骰（phase:'roll'；1顆骰1..6步、2顆2..12步）
     {type:'card', card:'roadblock', pos}           在指定格放路障（不可放起點/已有路障格）
     {type:'card', card:'turtle', target}           指定一人（可含自己）連續 3 個自己回合每回合只能走 1 步（監獄/醫院跳過回合不扣、同回合再擲也只走1步不重複扣、停留卡原地停一回合不扣）
     {type:'card', card:'stay'}                     原地停留一回合結束、不擲骰、不觸發腳下格（行動前 phase:'roll'；烏龜不扣、神明照扣）
     {type:'card', card:'demolish', tile}           拆別人一塊有房地一級
     {type:'card', card:'deed', tile}               強買別人一塊地（含房子，付地價＋建築價值給原地主，房子保留）
     {type:'card', card:'seal', tile}               查封別人一塊地 3 回合不收租
     {type:'card', card:'equalize'}                 全場未破產現金平均
     {type:'card', card:'steal', target}            隨機搶別人一張卡
     {type:'card', card:'pardon'}                   免罪出監獄/醫院
     {type:'card', card:'sendgod', mode:'send'} 送走自己窮/衰神；{mode:'invite', god:'wealth'|'fortune'|'land'} 請指定好神（省略 god=隨機一位可請的）
     {type:'card', card:'trap', target}             指定一人進監獄
     （free 免費卡不可手動用：移動停別人地跳出問要不要用）
     開局隨機站位（全人數各自隨機一格不重複、站位不觸發格子效果，UI 亂跑動畫停定公告後第一回合）。
     卡片只能行動前（phase 'roll'）用，
     移動結算完自動結束回合（不用按 end），例外只有觸發型 pending：免費卡抵過路費、免罪卡剛進監獄/醫院。
     停留卡（全人數）行動前用：原地停留這一回合直接結束、不擲骰、不觸發腳下格（站在別人地不重付租、自己地不蓋房、機會命運銀行警察局都不觸發；監獄/醫院中不可用，要服滿或免罪卡）。烏龜沒移動不扣（比照監獄/醫院跳過），神明是自己一回合照扣 1、查封照扣。

   phase：'roll' 等擲骰（可用卡；監獄不能保釋、要做滿，免罪卡除外）→ 移動結算 → 'act' 等買地蓋房選擇/用卡/結束 → 下一位；
          'over' 結算完成（g.standings/g.winner）。
   設計取捨（定版未明說處）：開局每人抽 1 張卡；神明同時最多 2 位在地圖、附身 5 個自己回合、
   離身後隔 3 個玩家回合再隨機出現；搶神明後剩餘回合重置 5；查封以地主自己回合結束扣 1、共 3 回合；
   路障擋所有人前進移動（包含放的人自己，後退不觸發）；神明停在同一格才附身、經過不附身；特殊格：起點/機會（一格）/命運（一格）/警察局；銀行開房可選（2人恆無、3/4人預設無），有銀行時停下可貸款 $3,000（結算扣 $3,300）或還款，
   經過可存/領款（真人暫停選、電腦自動），存款過起點 +10% 利息，存款計入結算、貸款扣結算。醫院只由命運事件觸發、補稅併入命運罰款，卡片靠過起點與停機會格取得。 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.RichmanEngine = make(); })(this, function () {
  'use strict';
  var TILE_COUNTS = { 2: 16, 3: 24, 4: 32 };
  var START_CASH_BY_COUNT = { 2: 15000, 3: 30000, 4: 45000 }; // 初始資金預設依人數（經濟調整：調低讓過路費有壓力，輸入框可改）
  var START_CASH_MIN = 5000, START_CASH_MAX = 200000;
  function defaultStartCash(playerCount) { return START_CASH_BY_COUNT[playerCount] || 45000; }
  function normStartCash(v, playerCount) { // 空值/壞值回該人數預設；有值取整數並夾在合理範圍
    if (v === undefined || v === null || v === '' || !isFinite(Number(v))) return defaultStartCash(playerCount);
    return Math.max(START_CASH_MIN, Math.min(START_CASH_MAX, Math.floor(Number(v))));
  }
  var ROUNDS_BY_COUNT = { 2: 30, 3: 60, 4: 90 }; // 回合數預設依人數（使用者定版）
  var ROUNDS_MIN = 5, ROUNDS_MAX = 300;
  function defaultRounds(playerCount) { return ROUNDS_BY_COUNT[playerCount] || 90; }
  function normRounds(v, playerCount) { // 0＝不限回合；空值/壞值回該人數預設；有值取整數夾 5–300
    if (v === undefined || v === null || v === '' || !isFinite(Number(v))) return defaultRounds(playerCount);
    if (Number(v) === 0) return 0;
    return Math.max(ROUNDS_MIN, Math.min(ROUNDS_MAX, Math.floor(Number(v))));
  }
  var SALARY_RATE = 0.15, HOSPITAL_FEE = 500, HAND_MAX = 10; // 每圈金額＝初始資金15%（使用者定版）
  function defaultDiceCount(playerCount) { return playerCount <= 2 ? 1 : 2; } // 2人小圖預設1顆，3/4人2顆
  function normDiceCount(v, playerCount) { return Number(v) === 1 || Number(v) === 2 ? Number(v) : defaultDiceCount(playerCount); }
  function diceStepsRange(g) { var dc = normDiceCount(g && g.diceCount, g && g.playerCount); return dc === 1 ? { min: 1, max: 6 } : { min: 2, max: 12 }; } // 遙控骰子步數跟房間骰子顆數走
  function normPriceMult(v) { return [1,2,3].indexOf(Number(v)) >= 0 ? Number(v) : 1; } // 物價起始倍數：1倍=指數100起、2倍200、3倍300
  function normBankEnabled(v, playerCount) { return playerCount > 2 && v === true; } // 銀行開房選：2人恆無；3/4人預設無銀行（示意圖定版），明確選有才開
  function normShopEnabled(v) { return v !== false; } // 卡片商店開房選：全人數可選，預設開（使用者定版）
  function normAiShopEnabled(v) { return v !== false; } // 電腦進商店獨立開關：預設開（照難度：簡單不買賣、厲害會買賣）；關掉全部電腦不買賣
  function shopOn(g) { return !!(g && (g.shopEnabled === true || (g.shopEnabled === undefined && g.tiles && g.tiles.some(function (t) { return t.type === 'shop'; })))); } // 舊存檔沒欄位但地圖有商店格：照舊有商店
  function bankOn(g) { return !!(g && (g.bankEnabled === true || (g.bankEnabled === undefined && g.playerCount > 2 && g.tiles && g.tiles.some(function (t) { return t.type === 'bank'; })))); } // 舊存檔沒欄位但地圖有銀行格：照舊有銀行
  var LOAN_AMOUNT = 3000, LOAN_DUE = 3300; // 貸款本金與應還（本金+10%）
  var AI_IDENTITIES = [
    { name: '張飛', avatar: 'zhangfei' }, { name: '關公', avatar: 'guangong' },
    { name: '劉備', avatar: 'liubei' }, { name: '趙雲', avatar: 'zhaoyun' }
  ];
  var PLAYER_COLORS = [ // 代表色（進遊戲前選；hex 深色邊框/名牌，light 整格淡底）
    { id: 'red', name: '紅色', hex: '#d63a2f', light: '#ffd9d4' }, { id: 'blue', name: '藍色', hex: '#2471a3', light: '#d3e9f7' },
    { id: 'green', name: '綠色', hex: '#1e9e57', light: '#d2f2df' }, { id: 'purple', name: '紫色', hex: '#8e44ad', light: '#ecd9f7' },
    { id: 'orange', name: '橘色', hex: '#e67e22', light: '#ffe3c7' }, { id: 'pink', name: '粉紅', hex: '#e91e63', light: '#ffd3e4' },
    { id: 'teal', name: '青色', hex: '#00838f', light: '#c8eff2' }, { id: 'brown', name: '咖啡', hex: '#795548', light: '#e8d9d2' }
  ];
  function normColor(v) { return PLAYER_COLORS.some(function (c) { return c.id === v; }) ? v : ''; }
  function colorOf(p, seat) { var c = PLAYER_COLORS.filter(function (x) { return x.id === (p && p.color); })[0]; return c || PLAYER_COLORS[(seat || 0) % PLAYER_COLORS.length]; }
  var GODS = ['wealth', 'fortune', 'land', 'poor', 'unlucky'];
  var GOD_NAMES = { wealth: '財神', fortune: '福神', land: '土地公', poor: '窮神', unlucky: '衰神' };
  var GOOD_GODS = ['wealth', 'fortune', 'land'];
  function normGodsEnabled(v) { // 省略/壞值=五位全開；陣列照勾選（空陣列=全不開），只收合法神明、去重照固定順序
    if (!Array.isArray(v)) return GODS.slice();
    return GODS.filter(function (t) { return v.indexOf(t) >= 0; });
  }
  function godEnabled(g, type) { return normGodsEnabled(g && g.godsEnabled).indexOf(type) >= 0; }
  var CARDS = ['dice', 'roadblock', 'turtle', 'stay', 'demolish', 'deed', 'seal', 'free', 'equalize', 'steal', 'pardon', 'sendgod', 'trap', 'missile'];
  function normStartCards(v) { if (!Array.isArray(v)) return null; return v.filter(function (c) { return CARDS.indexOf(c) >= 0; }).slice(0, HAND_MAX); } // 開局自選卡：種類+張數展開成陣列，上限10；null=沒自選（隨機1張），[]＝自選0張不發
  var CARD_PRICES = { dice: 1500, roadblock: 1000, turtle: 1500, stay: 1000, demolish: 2000, deed: 3000, seal: 1500, free: 1500, equalize: 2500, steal: 1500, pardon: 1000, sendgod: 2000, trap: 2000, missile: 4000 }; // 商店買價（乘5倍定版），賣出半價，價格跟物價指數漲
  var CARD_NAMES = {
    dice: '遙控骰子', roadblock: '路障', turtle: '烏龜卡', stay: '停留卡', demolish: '拆屋卡',
    deed: '購地卡', seal: '查封卡', free: '免費卡', equalize: '均富卡', steal: '搶奪卡',
    pardon: '免罪卡', sendgod: '請神送神卡', trap: '陷害卡', missile: '飛彈卡'
  };
  var RENT_MULT = [1.5, 4, 7.5, 11, 15]; // 空地/透天厝/小店/大樓/旅館：空地約地價1.5成（經濟調整調高），101旅館 3200*0.1*15=4800（再乘物價指數）
  var LAND_NAMES = ['西門町', '北門', '大稻埕', '寧夏夜市', '中山站', '雙連', '民權西路', '圓山', '士林夜市', '劍潭',
    '芝山', '天母', '石牌', '北投溫泉', '關渡', '淡水河畔', '竹圍', '紅樹林', '內湖', '大直',
    '松山機場', '南京東路', '小巨蛋', '忠孝復興', '大安森林公園', '永康街', '中正紀念堂', '植物園', '公館', '景美',
    '木柵', '動物園', '貓空', '象山', '市政府', '松山文創', '饒河夜市', '南港', '信義101'];
  // 特殊格（不含起點）：機會只一格、命運只一格。土地：2人12、3人有銀行19/無20、4人有銀行27/無28。
  var SPECIAL_AT = {
    2: { 2: 'chance', 6: 'fate', 9: 'shop', 12: 'police' },
    3: { 2: 'chance', 8: 'fate', 10: 'bank', 14: 'shop', 18: 'police' },
    4: { 2: 'chance', 8: 'fate', 11: 'bank', 18: 'shop', 26: 'police' }
  };
  var SPECIAL_NAMES = { start: '起點', chance: '機會', fate: '命運', police: '警察局', bank: '銀行', shop: '卡片商店' };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function round10(v) { return Math.round(v / 10) * 10; }
  function normLevel(v) {
    if (v === 'easy' || v === 1) return 1;
    if (v === 'hard' || v === 3) return 3;
    return 2;
  }

  /* ---------- 隨機：mulberry32，種子存回 g.seed（同種子同結果，可序列化續玩） ---------- */
  function rand(g) {
    g.seed = (g.seed + 0x6D2B79F5) >>> 0;
    var t = g.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function randInt(g, n) { return Math.floor(rand(g) * n); }
  function pick(g, arr) { return arr[randInt(g, arr.length)]; }

  /* ---------- 地圖 ---------- */
  function buildTiles(playerCount, bankEnabled, shopEnabled) {
    var total = TILE_COUNTS[playerCount], specialAt = {};
    Object.keys(SPECIAL_AT[playerCount]).forEach(function (k) { var ty = SPECIAL_AT[playerCount][k]; if ((ty !== 'bank' || normBankEnabled(bankEnabled, playerCount)) && (ty !== 'shop' || normShopEnabled(shopEnabled))) specialAt[k] = ty; }); // 無銀行/無商店：該格變土地
    var landCount = total - 1 - Object.keys(specialAt).length;
    // 地名均勻取樣（101 永遠最後一塊、最貴）；地價隨順序 800→3200
    var names = [];
    for (var i = 0; i < landCount; i++) names.push(LAND_NAMES[Math.round(i * (LAND_NAMES.length - 1) / (landCount - 1))]);
    var tiles = [], landIdx = 0;
    for (var pos = 0; pos < total; pos++) {
      if (pos === 0) { tiles.push({ type: 'start', name: SPECIAL_NAMES.start, district: -1, districtName: '', price: 0, owner: -1, level: 0, sealed: 0, buildCosts: [] }); continue; }
      if (specialAt[pos]) { tiles.push({ type: specialAt[pos], name: SPECIAL_NAMES[specialAt[pos]], district: -1, districtName: '', price: 0, owner: -1, level: 0, sealed: 0, buildCosts: [] }); continue; }
      var frac = landCount === 1 ? 1 : landIdx / (landCount - 1);
      var price = Math.round((800 + 2400 * Math.pow(frac, 1.15)) / 100) * 100;
      tiles.push({ type: 'land', name: names[landIdx], district: -1, districtName: '', price: price, owner: -1, level: 0, sealed: 0, buildCosts: [] });
      landIdx++;
    }
    // 分區：相鄰土地每區 2-3 塊好集滿，區名用該區第一塊地名
    var lands = tiles.filter(function (t) { return t.type === 'land'; }), d = 0;
    for (var s = 0; s < lands.length;) {
      var rem = lands.length - s;
      var size = (rem === 2 || rem === 4) ? 2 : Math.min(3, rem);
      for (var j = 0; j < size; j++) { lands[s + j].district = d; lands[s + j].districtName = lands[s].name + '區'; }
      s += size; d++;
    }
    return tiles;
  }

  /* ---------- 金額/資產 ---------- */
  function salaryOf(g) { return round10(normStartCash(g && g.startCash, g && g.playerCount) * SALARY_RATE); } // 每圈領初始資金15%，四捨五入到十位（舊存檔缺 startCash 照人數預設）
  function priceIndex(g) { return normPriceMult(g && g.priceMult) * Math.pow(1.1, Math.floor((((g && g.round) || 1) - 1) / 10)); } // 物價指數：起始倍數×每10回合漲一成複利（1倍第1-10回合1.0、11-20回合1.1…；2倍從2.0起）
  function priceIndexPct(g) { return Math.round(priceIndex(g) * 100); }
  function priceOf(g, tile) { return round10(tile.price * priceIndex(g)); } // 目前地價（含物價）
  function cardPriceOf(g, card) { return CARD_PRICES[card] ? round10(CARD_PRICES[card] * priceIndex(g)) : 0; } // 商店買價跟物價漲
  function cardSellPriceOf(g, card) { return Math.floor(cardPriceOf(g, card) / 2); } // 賣出半價
  function buildCostOf(tile, g) { var idx = priceIndex(g); return Math.max(round10(500 * idx), Math.min(round10(1500 * idx), round10(tile.price * idx * 0.45))); }
  function deedPriceOf(g, tile) { // 購地卡總價：地價（物價後）＋建築價值（每級目前蓋房費累計，物價後）；空地建築價值 0
    var land = priceOf(g, tile), per = buildCostOf(tile, g), building = per * (tile.level || 0);
    return { land: land, building: building, perLevel: per, level: tile.level || 0, total: land + building };
  }
  function districtComplete(g, tile) {
    if (tile.type !== 'land' || tile.owner < 0) return false;
    return g.tiles.every(function (t) { return t.type !== 'land' || t.district !== tile.district || t.owner === tile.owner; });
  }
  function districtProgress(g, tile, seat) { // 同區進度：total 區內土地數、mine seat 已買數（seat 省略用地主）
    if (!tile || tile.type !== 'land') return { total: 0, mine: 0, complete: false };
    var who = seat === undefined || seat === null ? tile.owner : seat, total = 0, mine = 0;
    g.tiles.forEach(function (t) { if (t.type === 'land' && t.district === tile.district) { total++; if (who >= 0 && t.owner === who) mine++; } });
    return { total: total, mine: mine, complete: total > 0 && mine === total };
  }
  function rentOf(g, tileIdx, payerSeat) { // 不含財神/免費卡/查封（那些在結算時判斷）；含集區加倍與窮神雙倍
    var t = g.tiles[tileIdx];
    if (!t || t.type !== 'land' || t.owner < 0) return 0;
    var rent = priceOf(g, t) * 0.1 * RENT_MULT[t.level];
    if (districtComplete(g, t)) rent *= 2;
    if (payerSeat !== undefined && payerSeat !== null && g.players[payerSeat] && godType(g, payerSeat) === 'poor') rent *= 2;
    return round10(rent);
  }
  function assetsOf(g, seat) {
    var sum = 0;
    g.tiles.forEach(function (t) {
      if (t.type === 'land' && t.owner === seat) sum += deedPriceOf(g, t).total; // 資產估值＝目前地價＋建築價值（與購地卡總價一致；免費蓋的房也算價值）
    });
    return sum;
  }
  function refreshAssets(g) { g.players.forEach(function (p, i) { p.assets = assetsOf(g, i); }); }
  function totalOf(g, seat) { var p = g.players[seat]; return p.cash + assetsOf(g, seat) + (p.deposit || 0) - (p.loan || 0); }
  function godType(g, seat) { var p = g.players[seat]; return p && p.god ? p.god.type : null; }
  function turtleLeft(p) { return p.turtle === true ? 1 : (p.turtle | 0); } // 舊存檔布林相容；數字=剩餘自己回合
  function aliveSeats(g) { return g.players.map(function (p, i) { return i; }).filter(function (i) { return !g.players[i].bankrupt; }); }

  function emit(g, events, ev) {
    ev.seq = (g.log.length ? g.log[g.log.length - 1].seq : 0) + 1;
    g.log.push(ev); if (g.log.length > 2000) g.log.splice(0, g.log.length - 2000); // 歷程記錄用，存檔一起存
    if (events) events.push(ev);
    return ev;
  }
  // 現金進出全走這裡：to=null 是銀行。g.bankFlow = 銀行淨付出，守恆：sum(cash+deposit) = 60000 + bankFlow
  function addCash(g, seat, amount, events, reason) {
    if (!amount) return;
    g.players[seat].cash += amount; g.bankFlow += amount;
    emit(g, events, { type: amount > 0 ? 'gain' : 'pay', seat: seat, amount: amount, reason: reason || '', cash: g.players[seat].cash });
  }
  function sellOne(g, seat, events) { // 賣一級房（半價）優先，沒房賣地（半價）；賣最不值錢的先保集區
    var mine = g.tiles.map(function (t, i) { return { t: t, i: i }; }).filter(function (x) { return x.t.type === 'land' && x.t.owner === seat; });
    if (!mine.length) return false;
    var withHouse = mine.filter(function (x) { return x.t.level > 0; }).sort(function (a, b) { return a.t.price - b.t.price; });
    if (withHouse.length) {
      var x = withHouse[0], cost = x.t.buildCosts.pop() || buildCostOf(x.t);
      x.t.level--; var got = Math.floor(cost / 2);
      emit(g, events, { type: 'sellHouse', seat: seat, tile: x.i, name: x.t.name, level: x.t.level, amount: got });
      addCash(g, seat, got, events, 'sellHouse'); return true;
    }
    var y = mine.sort(function (a, b) { return a.t.price - b.t.price; })[0];
    var got2 = Math.floor(priceOf(g, y.t) / 2);
    emit(g, events, { type: 'sellLand', seat: seat, tile: y.i, name: y.t.name, amount: got2 });
    y.t.owner = -1; y.t.sealed = 0;
    addCash(g, seat, got2, events, 'sellLand'); return true;
  }
  function bankrupt(g, seat, events) {
    var p = g.players[seat];
    if (p.bankrupt) return;
    p.bankrupt = true; p.cards = []; p.jail = 0; p.hospital = 0; p.turtle = 0;
    if (p.god) { g.godCooldown[p.god.type] = 3; p.god = null; }
    g.tiles.forEach(function (t) { if (t.owner === seat) { t.owner = -1; t.level = 0; t.sealed = 0; t.buildCosts = []; } });
    g.roadblocks = g.roadblocks.filter(function (r) { return r.owner !== seat; });
    emit(g, events, { type: 'bankrupt', seat: seat });
  }
  // 付錢：現金不足自動賣房賣地，仍不足破產（剩餘現金給債權人，資產歸銀行變空地）
  function pay(g, from, to, amount, events, reason) {
    amount = Math.max(0, Math.floor(amount));
    if (!amount || from === to) return true;
    var p = g.players[from];
    if (p.cash < amount && p.deposit > 0) { // 現金不夠先自動領存款，不夠再賣房賣地
      var wd = Math.min(p.deposit, amount - p.cash);
      p.deposit -= wd; p.cash += wd;
      emit(g, events, { type: 'bankWithdraw', seat: from, amount: wd, deposit: p.deposit, cash: p.cash, auto: true });
    }
    while (p.cash < amount && sellOne(g, from, events)) { /* 籌錢 */ }
    if (p.cash >= amount) {
      p.cash -= amount;
      if (to === null || to === undefined) g.bankFlow -= amount; else g.players[to].cash += amount;
      emit(g, events, { type: 'pay', seat: from, to: (to === undefined ? null : to), amount: -amount, reason: reason || '', cash: p.cash });
      return true;
    }
    var rest = p.cash; p.cash = 0;
    if (to === null || to === undefined) g.bankFlow -= rest; else g.players[to].cash += rest;
    emit(g, events, { type: 'pay', seat: from, to: (to === undefined ? null : to), amount: -rest, reason: reason || '', cash: 0, short: amount - rest });
    bankrupt(g, from, events);
    return false;
  }

  /* ---------- 神明 ---------- */
  function godAvailable(g, type) {
    if (!godEnabled(g, type)) return false; // 開房沒勾的神明不生成、請神送神卡也請不到
    if (g.godsOnMap.some(function (x) { return x.type === type; })) return false;
    if (g.players.some(function (p) { return p.god && p.god.type === type; })) return false;
    return !(g.godCooldown[type] > 0);
  }
  function godUnavailableReason(g, type) { // 請不到要講清原因（畫面逐位顯示，不靜默）
    if (!godEnabled(g, type)) return '本局沒勾選，不會出現';
    if (g.players.some(function (p) { return p.god && p.god.type === type; })) return '已經附身在玩家身上';
    if (g.godsOnMap.some(function (x) { return x.type === type; })) return '在地圖上，停在同一格請';
    if (g.godCooldown[type] > 0) return '剛離開，冷卻中（剩 ' + g.godCooldown[type] + ' 回合）';
    return '';
  }
  function sendgodOptions(g, seat) { // 請神送神卡選項：送走壞神／逐位好神可請或原因
    var p = g.players[seat];
    return {
      current: p.god ? p.god.type : null,
      canSend: !!(p.god && (p.god.type === 'poor' || p.god.type === 'unlucky')),
      invite: GOOD_GODS.map(function (t) {
        var reason = (p.god && p.god.type === t) ? '已經在你身上' : godUnavailableReason(g, t);
        return { type: t, name: GOD_NAMES[t], ok: !reason, reason: reason };
      })
    };
  }
  function spawnGod(g, events) {
    if (g.godsOnMap.length >= 2) return;
    var pool = GODS.filter(function (t) { return godAvailable(g, t); });
    if (!pool.length) return;
    var type = pick(g, pool), pos = -1;
    for (var tries = 0; tries < 50 && pos < 0; tries++) {
      var cand = 1 + randInt(g, g.tiles.length - 1);
      if (g.godsOnMap.some(function (x) { return x.pos === cand; })) continue;
      if (g.players.some(function (p) { return !p.bankrupt && p.pos === cand; })) continue;
      pos = cand;
    }
    if (pos < 0) return;
    g.godsOnMap.push({ type: type, pos: pos });
    emit(g, events, { type: 'godAppear', god: type, pos: pos });
  }
  function possess(g, seat, type, events, source) {
    if (!godEnabled(g, type)) return false; // 沒勾的神明任何來源都不附身（機會福神/命運窮神/請神送神卡都擋）
    var p = g.players[seat];
    g.godsOnMap = g.godsOnMap.filter(function (x) { return x.type !== type; });
    if (p.god && p.god.type !== type) { g.godCooldown[p.god.type] = 3; emit(g, events, { type: 'godLeave', seat: seat, god: p.god.type, reason: 'replaced' }); }
    p.god = { type: type, left: 5 };
    emit(g, events, { type: 'god', seat: seat, god: type, left: 5, source: source || '' });
    if (type === 'unlucky' && p.cards.length) { // 請到當下遺失一半卡（無條件捨去張數、隨機丟）
      var lose = Math.floor(p.cards.length / 2);
      for (var i = 0; i < lose; i++) p.cards.splice(randInt(g, p.cards.length), 1);
      if (lose) emit(g, events, { type: 'loseCards', seat: seat, count: lose, reason: 'unlucky' });
    }
  }
  function releaseGod(g, seat, events, reason) {
    var p = g.players[seat];
    if (!p.god) return;
    emit(g, events, { type: 'godLeave', seat: seat, god: p.god.type, reason: reason || '' });
    g.godCooldown[p.god.type] = 3; p.god = null;
  }

  /* ---------- 卡片 ---------- */
  function drawCard(g, seat, events, reason, fixed) {
    var p = g.players[seat];
    if (p.cards.length >= HAND_MAX) { emit(g, events, { type: 'cardFull', seat: seat, reason: reason || '' }); return null; }
    var card = fixed || pick(g, CARDS);
    p.cards.push(card);
    emit(g, events, { type: 'cardDraw', seat: seat, count: p.cards.length, reason: reason || '' }); // 不露卡種（log 進 view）
    return card;
  }

  /* ---------- 開局 ---------- */
  function newGame(opts) {
    opts = opts || {};
    var input = Array.isArray(opts.players) ? opts.players.slice(0, 4) : [];
    while (input.length < 2) input.push({ name: '玩家' + (input.length + 1), avatar: 'handsome', ai: 0 });
    var playerCount = input.length;
    var startCash = normStartCash(opts.startCash, playerCount);
    var usedColors = {};
    var players = input.map(function (p, seat) {
      var color = normColor(p && p.color);
      if (!color || usedColors[color]) color = PLAYER_COLORS.filter(function (c) { return !usedColors[c.id]; })[0].id; // 撞色/沒選：自動錯開不撞
      usedColors[color] = 1;
      return {
        name: String((p && p.name) || '玩家').slice(0, 20), avatar: String((p && p.avatar) || 'handsome'), color: color,
        ai: normLevel(p && p.ai) && p && p.ai ? normLevel(p.ai) : 0, bot: !!(p && p.bot),
        cash: startCash, pos: 0, cards: [], god: null, jail: 0, hospital: 0, turtle: 0, bankrupt: false, assets: 0, deposit: 0, loan: 0
      };
    });
    /* 總座位＝playerCount：2 人就是 2 個座位，不再補滿 4 人（電腦由呼叫端補到所選人數） */

    var g = {
      game: 'richman', playerCount: playerCount, n: playerCount, startCash: startCash, diceCount: normDiceCount(opts.diceCount, playerCount),
      rounds: normRounds(opts.rounds, playerCount), priceMult: normPriceMult(opts.priceMult), godsEnabled: normGodsEnabled(opts.godsEnabled), bankEnabled: normBankEnabled(opts.bankEnabled, playerCount), shopEnabled: normShopEnabled(opts.shopEnabled), aiShopEnabled: normAiShopEnabled(opts.aiShopEnabled), startCards: opts.startCardsEnabled === false ? null : normStartCards(opts.startCards),
      turnSecs: [0, 30, 60].indexOf(Number(opts.turnSecs)) >= 0 ? Number(opts.turnSecs) : 0,
      players: players, tiles: buildTiles(playerCount, opts.bankEnabled, opts.shopEnabled),
      order: players.map(function (_, i) { return i; }), turnIdx: 0, turn: 0, round: 1, ply: 0,
      phase: 'roll', dice: null, doubles: 0, extraRolls: 0, pending: null,
      godsOnMap: [], godCooldown: {}, roadblocks: [], log: [], bankFlow: 0,
      winner: -1, standings: null,
      seed: (opts.seed === undefined || opts.seed === null ? Math.floor(Math.random() * 4294967296) : Math.floor(Number(opts.seed)) || 0) >>> 0
    };
    GODS.forEach(function (t) { g.godCooldown[t] = 0; });
    for (var i = g.order.length - 1; i > 0; i--) { var j = randInt(g, i + 1), tmp = g.order[i]; g.order[i] = g.order[j]; g.order[j] = tmp; }
    g.turn = g.order[0];
    { // 開局隨機站位（全人數）：各自停隨機一格（不重複），UI 播亂跑動畫停定公告；站位格不觸發效果
      var used = {};
      g.players.forEach(function (p) { var pos; do { pos = randInt(g, g.tiles.length); } while (used[pos]); used[pos] = 1; p.pos = pos; });
    }
    g.startPositions = g.players.map(function (p) { return p.pos; });
    var events = [];
    if (g.startCards) players.forEach(function (p, seat) { p.cards = g.startCards.slice(); if (p.cards.length) emit(g, events, { type: 'cardDraw', seat: seat, count: p.cards.length, reason: 'startCards' }); }); // 自選：每人同份（含電腦）
    else players.forEach(function (p, seat) { drawCard(g, seat, events, 'start'); }); // 沒自選：原玩法隨機1張
    spawnGod(g, events); spawnGod(g, events);
    emit(g, events, { type: 'start', order: g.order.slice(), positions: g.startPositions.slice(), tiles: g.tiles.length, rounds: g.rounds, startCash: startCash, diceCount: g.diceCount, priceMult: g.priceMult, godsEnabled: g.godsEnabled.slice(), bankEnabled: g.bankEnabled, shopEnabled: g.shopEnabled, aiShopEnabled: g.aiShopEnabled, startCards: g.startCards ? g.startCards.slice() : null });
    refreshAssets(g);
    return g;
  }

  /* ---------- 結算 ---------- */
  function computeStandings(g) {
    refreshAssets(g);
    var rows = g.players.map(function (p, i) {
      return { seat: i, name: p.name, avatar: p.avatar, ai: p.ai, bot: p.bot, cash: p.cash, assets: p.assets, deposit: p.deposit || 0, loan: p.loan || 0, total: p.cash + p.assets + (p.deposit || 0) - (p.loan || 0), bankrupt: p.bankrupt };
    }).sort(function (a, b) { return b.total - a.total || b.cash - a.cash || a.seat - b.seat; });
    rows.forEach(function (r, i) { r.rank = i + 1; });
    return rows;
  }
  function finish(g, events, reason) {
    if (g.phase === 'over') return;
    g.phase = 'over'; g.pending = null;
    g.standings = computeStandings(g);
    g.winner = g.standings[0].seat;
    emit(g, events, { type: 'over', reason: reason || '', winner: g.winner, standings: clone(g.standings) });
  }
  function checkOver(g, events) {
    if (g.phase === 'over') return true;
    if (aliveSeats(g).length <= 1) { finish(g, events, 'lastAlive'); return true; }
    return false;
  }

  /* ---------- 回合推進 ---------- */
  function startTurn(g, seat, events) {
    g.turn = seat; g.turtleCounted = false; g.phase = 'roll'; g.dice = null; g.doubles = 0; g.extraRolls = 0; g.pending = null; g.confinedNow = false;
    emit(g, events, { type: 'turn', seat: seat, round: g.round, jail: g.players[seat].jail, hospital: g.players[seat].hospital });
    if (godType(g, seat) === 'fortune') drawCard(g, seat, events, 'fortune');
  }
  function tickGods(g, events) { // 神明冷卻以玩家回合計；到點且地圖未滿 2 位就隨機出現
    GODS.forEach(function (t) { if (g.godCooldown[t] > 0) g.godCooldown[t]--; });
    spawnGod(g, events);
  }
  function advanceTurn(g, events, skipTick) {
    if (!skipTick) tickGods(g, events);
    for (var step = 0; step < 8; step++) {
      g.turnIdx++;
      if (g.turnIdx >= g.order.length) {
        g.turnIdx = 0; g.round++;
        if (g.rounds > 0 && g.round > g.rounds) { finish(g, events, 'rounds'); return; }
        if ((g.round - 1) % 10 === 0) emit(g, events, { type: 'inflation', round: g.round, index: priceIndexPct(g) }); // 每10回合物價漲一成公告 // rounds=0 不限回合，只剩一人未破產才結算（checkOver）
      }
      var seat = g.order[g.turnIdx];
      if (!g.players[seat].bankrupt) { g.ply++; startTurn(g, seat, events); return; }
    }
    finish(g, events, 'lastAlive');
  }
  function endOwnTurn(g, seat, events) { // 自己回合結束：先結算舊冷卻，再神明扣 1、自己地查封扣 1
    tickGods(g, events);
    var p = g.players[seat];
    if (p.god) { p.god.left--; if (p.god.left <= 0) releaseGod(g, seat, events, 'expired'); }
    g.tiles.forEach(function (t) { if (t.owner === seat && t.sealed > 0) t.sealed--; });
    advanceTurn(g, events, true);
  }

  /* ---------- 移動與落點 ---------- */
  function passStart(g, seat, events) {
    var god = godType(g, seat);
    var base = salaryOf(g);
    var amount = god === 'wealth' ? base * 2 : god === 'poor' ? 0 : base; // 財神雙倍、窮神不領
    emit(g, events, { type: 'passStart', seat: seat, amount: amount, base: base, god: god });
    if (amount) addCash(g, seat, amount, events, 'salary');
    var dep = bankOn(g) ? (g.players[seat].deposit || 0) : 0; // 無銀行：無存款利息
    if (dep > 0) { var interest = round10(dep * 0.1); if (interest > 0) {
      g.players[seat].deposit += interest; g.bankFlow += interest;
      emit(g, events, { type: 'bankInterest', seat: seat, amount: interest, deposit: g.players[seat].deposit });
    } }
    drawCard(g, seat, events, 'passStart');
  }
  function tryPickGod(g, seat, pos, events) {
    var found = g.godsOnMap.filter(function (x) { return x.pos === pos; })[0];
    if (found) possess(g, seat, found.type, events, 'map');
  }
  /* 銀行存領：amount 正數；回傳實際金額。存款/貸款金額公開（view 不遮） */
  function bankDeposit(g, seat, amount, events) {
    var p = g.players[seat], amt = Math.max(0, Math.min(Math.floor(amount) || 0, p.cash));
    if (!amt) return 0;
    p.cash -= amt; p.deposit = (p.deposit || 0) + amt;
    emit(g, events, { type: 'bankDeposit', seat: seat, amount: amt, deposit: p.deposit, cash: p.cash });
    return amt;
  }
  function bankWithdraw(g, seat, amount, events) {
    var p = g.players[seat], amt = Math.max(0, Math.min(Math.floor(amount) || 0, p.deposit || 0));
    if (!amt) return 0;
    p.deposit -= amt; p.cash += amt;
    emit(g, events, { type: 'bankWithdraw', seat: seat, amount: amt, deposit: p.deposit, cash: p.cash });
    return amt;
  }
  function bankAutoPass(g, seat, events) { // 電腦經過銀行：現金多存、現金少領
    var p = g.players[seat];
    if (p.cash >= 6000) bankDeposit(g, seat, 1000, events);
    else if (p.cash < 2000 && (p.deposit || 0) > 0) bankWithdraw(g, seat, Math.min(1000, p.deposit), events);
  }
  function movePlayer(g, seat, steps, events, opts) {
    opts = opts || {};
    var p = g.players[seat], from = p.pos, path = [], blocked = false, paused = false;
    if (opts.teleport !== undefined && opts.teleport !== null) {
      p.pos = opts.teleport; path = [p.pos];
    } else if (steps < 0) { // 後退：不給過起點獎金、路障不觸發（經過銀行不存領）；神明停同格才附身
      for (var b = 0; b < -steps; b++) {
        p.pos = (p.pos - 1 + g.tiles.length) % g.tiles.length; path.push(p.pos);
      }
    } else {
      for (var s2 = 0; s2 < steps; s2++) {
        p.pos = (p.pos + 1) % g.tiles.length; path.push(p.pos);
        if (p.pos === 0) passStart(g, seat, events);
        var rb = g.roadblocks.filter(function (r) { return r.pos === p.pos; })[0]; // 路障擋所有人，包含放的人自己
        if (rb) {
          g.roadblocks = g.roadblocks.filter(function (r) { return r !== rb; });
          blocked = true;
          emit(g, events, { type: 'roadblockHit', seat: seat, pos: p.pos, owner: rb.owner });
          break;
        }
        // 經過銀行（不是停下）：真人暫停選存/領，選完繼續走剩餘步數；電腦自動判斷不暫停
        if (g.tiles[p.pos].type === 'bank' && s2 < steps - 1 && !opts.noBankPass) {
          if (p.ai > 0) bankAutoPass(g, seat, events);
          else {
            paused = true;
            g.pending = { kind: 'bankPass', tile: p.pos, remaining: steps - s2 - 1, depth: opts.depth || 0 };
            break;
          }
        }
      }
    }
    emit(g, events, { type: 'move', seat: seat, from: from, to: p.pos, path: path, steps: steps, blocked: blocked, partial: paused });
    if (paused) { emit(g, events, { type: 'bankPass', seat: seat, tile: p.pos, remaining: g.pending.remaining }); return; }
    // 神明：最終停格與神明同格才附身，經過不附身（被路障擋下停在該格也算停下）
    if (!p.bankrupt) tryPickGod(g, seat, p.pos, events);
    // 移動結束停同格搶神明（路過不搶）
    if (!p.bankrupt) {
      var victim = g.players.map(function (q, i) { return i; }).filter(function (i) {
        return i !== seat && !g.players[i].bankrupt && g.players[i].pos === p.pos && g.players[i].god;
      })[0];
      if (victim !== undefined) {
        var stolen = g.players[victim].god.type;
        g.players[victim].god = null;
        emit(g, events, { type: 'godSteal', seat: seat, from: victim, god: stolen });
        possess(g, seat, stolen, events, 'steal');
      }
    }
    if (opts.trigger !== false && !p.bankrupt) resolveTile(g, seat, events, opts.depth || 0, opts);
  }
  function sendJail(g, seat, events, reason, by) {
    var p = g.players[seat], from = p.pos;
    var jailIdx = g.tiles.map(function (t, i) { return i; }).filter(function (i) { return g.tiles[i].type === 'police'; })[0];
    p.jail = 2; p.hospital = 0; g.extraRolls = 0; if (seat === g.turn) g.confinedNow = true; // 剛被關：觸發免罪卡詢問
    if (jailIdx !== undefined) p.pos = jailIdx; // 真的關進監獄：棋子移到警察局格，不留在原地
    emit(g, events, { type: 'jail', seat: seat, reason: reason || '', from: from, to: p.pos, by: by === undefined ? null : by });
  }
  function sendHospital(g, seat, events, reason) {
    var p = g.players[seat], from = p.pos;
    // 醫院無專屬格：邏輯位置留在原格（出院回原地繼續），畫面棋子由救護車載到中央醫院位置住院
    p.hospital = 1; p.jail = 0; g.extraRolls = 0; if (seat === g.turn) g.confinedNow = true;
    emit(g, events, { type: 'hospital', seat: seat, reason: reason || '', fee: HOSPITAL_FEE, from: from });
  }

  var CHANCE = ['invoice', 'nightmarket', 'easycard', 'stock', 'fortuneGod', 'freeCard', 'dinner', 'go101', 'rollAgain', 'freeBuild', 'taxRefund', 'birthday'];
  var FATE = ['fine', 'taxEvasion', 'cold', 'crash', 'wallet', 'leak', 'police', 'poorGod', 'back3', 'loseCard', 'drinks', 'quake'];
  function drawChance(g, seat, events, depth) {
    var id = pick(g, CHANCE.filter(function (x) { return x !== 'fortuneGod' || godEnabled(g, 'fortune'); })), p = g.players[seat]; // 沒勾福神：機會不抽福神附身
    emit(g, events, { type: 'chance', seat: seat, id: id });
    if (id === 'invoice') addCash(g, seat, 2000, events, 'chance');
    else if (id === 'nightmarket') addCash(g, seat, 1500, events, 'chance');
    else if (id === 'easycard') addCash(g, seat, 800, events, 'chance');
    else if (id === 'stock') addCash(g, seat, 1200, events, 'chance');
    else if (id === 'fortuneGod') possess(g, seat, 'fortune', events, 'chance');
    else if (id === 'freeCard') drawCard(g, seat, events, 'chance', 'free');
    else if (id === 'dinner') addCash(g, seat, 500, events, 'chance');
    else if (id === 'go101') {
      var idx = g.tiles.map(function (t, i) { return i; }).filter(function (i) { return g.tiles[i].name === '信義101'; })[0];
      if (idx !== undefined) movePlayer(g, seat, 0, events, { teleport: idx, depth: (depth || 0) + 1 });
    } else if (id === 'rollAgain') { g.extraRolls++; emit(g, events, { type: 'extraRoll', seat: seat, reason: 'chance' }); }
    else if (id === 'freeBuild') {
      var cands = g.tiles.map(function (t, i) { return { t: t, i: i }; })
        .filter(function (x) { return x.t.type === 'land' && x.t.owner === seat && x.t.level < 4; })
        .sort(function (a, b) { return b.t.price - a.t.price; });
      if (cands.length) { cands[0].t.level++; cands[0].t.buildCosts.push(0); emit(g, events, { type: 'build', seat: seat, tile: cands[0].i, name: cands[0].t.name, level: cands[0].t.level, cost: 0, reason: 'chance' }); }
      else addCash(g, seat, 500, events, 'chanceNoBuild');
    } else if (id === 'taxRefund') addCash(g, seat, 1000, events, 'chance');
    else if (id === 'birthday') {
      aliveSeats(g).filter(function (i) { return i !== seat; }).forEach(function (i) { pay(g, i, seat, 300, events, 'birthday'); });
    }
    return p;
  }
  function drawFate(g, seat, events, depth) {
    if (godType(g, seat) === 'fortune') { emit(g, events, { type: 'fateToChance', seat: seat }); return drawChance(g, seat, events, depth); }
    var id = pick(g, FATE.filter(function (x) { return x !== 'poorGod' || godEnabled(g, 'poor'); })), p = g.players[seat]; // 沒勾窮神：命運不抽窮神附身
    emit(g, events, { type: 'fate', seat: seat, id: id });
    if (id === 'fine') pay(g, seat, null, 800, events, 'fate');
    else if (id === 'taxEvasion') pay(g, seat, null, 1500, events, 'fate');
    else if (id === 'cold') sendHospital(g, seat, events, 'cold');
    else if (id === 'crash') sendHospital(g, seat, events, 'crash');
    else if (id === 'wallet') pay(g, seat, null, 1000, events, 'fate');
    else if (id === 'leak') pay(g, seat, null, 700, events, 'fate');
    else if (id === 'police') sendJail(g, seat, events, 'fate');
    else if (id === 'poorGod') possess(g, seat, 'poor', events, 'fate');
    else if (id === 'back3') movePlayer(g, seat, -3, events, { depth: (depth || 0) + 1 });
    else if (id === 'loseCard') {
      if (p.cards.length) { p.cards.splice(randInt(g, p.cards.length), 1); emit(g, events, { type: 'loseCards', seat: seat, count: 1, reason: 'fate' }); }
    } else if (id === 'drinks') {
      aliveSeats(g).filter(function (i) { return i !== seat; }).forEach(function (i) { if (!p.bankrupt) pay(g, seat, i, 200, events, 'drinks'); });
    } else if (id === 'quake') {
      var cands = g.tiles.map(function (t, i) { return { t: t, i: i }; }).filter(function (x) { return x.t.type === 'land' && x.t.owner === seat && x.t.level > 0; });
      if (cands.length) { var x = pick(g, cands); x.t.level--; x.t.buildCosts.pop(); emit(g, events, { type: 'demolish', seat: seat, tile: x.i, name: x.t.name, level: x.t.level, reason: 'quake' }); }
    }
    return p;
  }

  function resolveTile(g, seat, events, depth, opts) {
    var p = g.players[seat], idx = p.pos, t = g.tiles[idx];
    emit(g, events, { type: 'land', seat: seat, tile: idx, tileType: t.type, name: t.name });
    if (t.type === 'start') {
      /* 停在起點不另外領第二次（移動踏上起點時 passStart 已領，movePlayer 處理） */
    } else if (t.type === 'land') {
      if (t.owner === -1) {
        if (p.cash >= priceOf(g, t)) { var bc = buildCostOf(t, g); if (godType(g, seat) === 'fortune') bc = round10(bc / 2); g.pending = { kind: 'buy', tile: idx, price: priceOf(g, t), buildCost: bc }; }
        else emit(g, events, { type: 'cantAfford', seat: seat, tile: idx, price: priceOf(g, t) });
      } else {
        if (godType(g, seat) === 'land' && t.level < 4) { // 土地公：有地主的地自動免費蓋一級
          t.level++; t.buildCosts.push(0);
          emit(g, events, { type: 'build', seat: seat, tile: idx, name: t.name, level: t.level, cost: 0, reason: 'landGod', owner: t.owner });
        }
        if (t.owner === seat) {
          var cost = buildCostOf(t, g); if (godType(g, seat) === 'fortune') cost = round10(cost / 2);
          if (t.level < 4 && p.cash >= cost) g.pending = { kind: 'upgrade', tile: idx, cost: cost };
          else if (t.level < 4) emit(g, events, { type: 'cantAfford', seat: seat, tile: idx, price: cost });
        } else if (!g.players[t.owner].bankrupt) {
          if (t.sealed > 0) emit(g, events, { type: 'rentSealed', seat: seat, tile: idx, owner: t.owner, sealed: t.sealed });
          else if (godType(g, seat) === 'wealth') emit(g, events, { type: 'rentFree', seat: seat, tile: idx, owner: t.owner, reason: 'wealth' });
          else if (p.cards.indexOf('free') >= 0) {
            g.pending = { kind: 'freeCard', tile: idx, owner: t.owner, rent: rentOf(g, idx, seat) }; // 觸發型：問要不要用免費卡（全人數）
          } else {
            var rent = rentOf(g, idx, seat);
            emit(g, events, { type: 'rent', seat: seat, tile: idx, owner: t.owner, amount: rent, district: districtComplete(g, t) });
            pay(g, seat, t.owner, rent, events, 'rent');
          }
        }
      }
    } else if (t.type === 'chance') {
      drawCard(g, seat, events, 'chanceTile'); // 停機會格先抽 1 張，再抽機會事件
      if (depth < 5) drawChance(g, seat, events, depth);
    }
    else if (t.type === 'fate') { if (depth < 5) drawFate(g, seat, events, depth); }
    else if (t.type === 'police') sendJail(g, seat, events, 'police');
    else if (t.type === 'shop') {
      g.pending = { kind: 'shop', tile: idx, acts: 0 }; // 停留才買賣；買賣多次後按離開結束回合
    } else if (t.type === 'bank') {
      if ((p.loan || 0) > 0) g.pending = { kind: 'bankRepay', tile: idx, due: p.loan };
      else g.pending = { kind: 'bankLoan', tile: idx, amount: LOAN_AMOUNT, due: LOAN_DUE };
    }
  }

  /* ---------- 行動 ---------- */
  function err(code) { return { ok: false, error: code }; }
  function doRoll(g, seat, events, fixedSteps) {
    var p = g.players[seat];
    if (p.jail > 0 || p.hospital > 0) { // 服刑/住院：跳過擲骰
      if (p.jail > 0) { p.jail--; emit(g, events, { type: 'serveJail', seat: seat, left: p.jail }); }
      else { p.hospital--; emit(g, events, { type: 'serveHospital', seat: seat, fee: HOSPITAL_FEE }); pay(g, seat, null, HOSPITAL_FEE, events, 'hospital'); }
      g.phase = 'act'; g.pending = null;
      return;
    }
    var steps;
    if (fixedSteps) { steps = fixedSteps; g.dice = null; }
    else {
      var dc = normDiceCount(g.diceCount, g.playerCount); g.diceCount = dc; // 舊存檔沒欄位：回該人數預設
      var d1 = 1 + randInt(g, 6), d2 = dc === 2 ? 1 + randInt(g, 6) : 0;
      g.dice = dc === 2 ? [d1, d2] : [d1]; steps = d1 + d2;
      emit(g, events, { type: 'dice', seat: seat, dice: g.dice.slice(), steps: steps, doubles: dc === 2 && d1 === d2 });
      if (dc === 2 && d1 === d2) {
        g.doubles++;
        if (g.doubles >= 3) { emit(g, events, { type: 'threeDoubles', seat: seat }); sendJail(g, seat, events, 'threeDoubles'); g.phase = 'act'; return; }
        g.extraRolls++;
      }
    }
    if (turtleLeft(p) > 0) { steps = 1; if (!g.turtleCounted) { p.turtle = turtleLeft(p) - 1; g.turtleCounted = true; } emit(g, events, { type: 'turtleMove', seat: seat, left: turtleLeft(p) }); } // 每自己回合扣1；同回合再擲不重複扣、監獄醫院沒移動不扣
    g.phase = 'act'; g.pending = null;
    movePlayer(g, seat, steps, events, {});
    if (p.jail > 0 || p.hospital > 0) g.extraRolls = 0;
  }

  function validTarget(g, seat, target, allowSelf) {
    return target % 1 === 0 && target >= 0 && target < g.players.length && (allowSelf || target !== seat) && !g.players[target].bankrupt;
  }
  function doCard(g, seat, act, events) {
    var p = g.players[seat], card = act.card;
    if (CARDS.indexOf(card) < 0) return 'badCard';
    if (card === 'free') return 'freeAutoOnly';
    if (p.cards.indexOf(card) < 0) return 'noCard';
    if (g.phase !== 'roll' && !(g.pending && g.pending.kind === 'pardonUse' && card === 'pardon'))
      return 'cardBeforeMoveOnly'; // 卡片只能行動前用；移動後只有觸發型免罪詢問
    var tile = (act.tile !== undefined ? act.tile : act.pos);
    var t = (tile !== undefined && tile !== null) ? g.tiles[tile] : null;
    // 先全部驗證，過了才扣卡（失敗不改狀態）
    if (card === 'dice') {
      if (g.phase !== 'roll' || p.jail > 0 || p.hospital > 0 || turtleLeft(p) > 0) return 'badPhase';
      var steps = act.steps !== undefined ? act.steps : act.param, range = diceStepsRange(g);
      if (!(steps % 1 === 0 && steps >= range.min && steps <= range.max)) return 'badSteps';
    } else if (card === 'stay') {
      if (g.phase !== 'roll' || p.jail > 0 || p.hospital > 0) return 'badPhase'; // 行動前用；監獄/醫院中不可用（服滿或免罪卡）
    } else if (card === 'pardon') {
      if (!(p.jail > 0 || p.hospital > 0)) return 'notConfined';
    } else if (card === 'roadblock') {
      if (!(tile % 1 === 0 && tile > 0 && tile < g.tiles.length)) return 'badTile';
      if (g.roadblocks.some(function (r) { return r.pos === tile; })) return 'roadblockExists';
    } else if (card === 'turtle') {
      if (!validTarget(g, seat, act.target, true)) return 'badTarget'; // 烏龜可對自己用
      if (turtleLeft(g.players[act.target]) > 0) return 'alreadyTurtle';
    } else if (card === 'trap') {
      if (!validTarget(g, seat, act.target)) return 'badTarget';
      if (g.players[act.target].jail > 0) return 'alreadyJail';
    } else if (card === 'steal') {
      if (!validTarget(g, seat, act.target)) return 'badTarget';
      if (!g.players[act.target].cards.length) return 'targetNoCard';
      if (p.cards.length >= HAND_MAX) return 'handFull';
    } else if (card === 'demolish') {
      if (!t || t.type !== 'land' || t.owner < 0 || t.owner === seat || t.level <= 0) return 'badTile';
    } else if (card === 'deed') { // 只能買自己站的當前這塊地（不自動詢問，玩家行動前自己點卡）；有房子連建築價值一起付，查封/原地主在監獄照舊可買
      if (tile !== undefined && tile !== null && tile !== p.pos) return 'deedCurrentOnly';
      tile = p.pos; t = g.tiles[tile];
      if (!t || t.type !== 'land' || t.owner < 0 || t.owner === seat) return 'deedNotStanding';
      if (p.cash < deedPriceOf(g, t).total) return 'cantAfford';
    } else if (card === 'seal') {
      if (!t || t.type !== 'land' || t.owner < 0 || t.owner === seat || t.sealed > 0) return 'badTile';
    } else if (card === 'missile') {
      if (!(tile % 1 === 0 && tile >= 0 && tile < g.tiles.length)) return 'badTile'; // 打任一格（含自己站的格）
    } else if (card === 'sendgod') {
      var mode = act.mode || act.param;
      if (mode === 'send') { if (!(p.god && (p.god.type === 'poor' || p.god.type === 'unlucky'))) return 'noBadGod'; }
      else if (mode === 'invite') {
        if (act.god !== undefined && act.god !== null) { if (GOOD_GODS.indexOf(act.god) < 0 || !godAvailable(g, act.god) || (p.god && p.god.type === act.god)) return 'noGodAvailable'; }
        else if (!GOOD_GODS.some(function (x) { return godAvailable(g, x) && !(p.god && p.god.type === x); })) return 'noGodAvailable';
      }
      else return 'badMode';
    }
    p.cards.splice(p.cards.indexOf(card), 1);
    emit(g, events, { type: 'cardUse', seat: seat, card: card, target: act.target !== undefined ? act.target : null, tile: tile !== undefined ? tile : null });
    if (card === 'dice') doRoll(g, seat, events, act.steps !== undefined ? act.steps : act.param);
    else if (card === 'roadblock') { g.roadblocks.push({ pos: tile, owner: seat }); emit(g, events, { type: 'roadblock', seat: seat, pos: tile }); }
    else if (card === 'turtle') { g.players[act.target].turtle = 3; emit(g, events, { type: 'turtle', seat: seat, target: act.target, left: 3 }); }
    else if (card === 'stay') { // 原地停留一回合結束：不擲骰、不觸發腳下格；烏龜沒移動不扣，神明/查封照自己回合結束扣
      g.pending = null; g.extraRolls = 0; g.dice = null;
      emit(g, events, { type: 'stay', seat: seat, tile: p.pos, name: g.tiles[p.pos].name, turtleLeft: turtleLeft(p), godLeft: p.god ? p.god.left : 0 });
      endOwnTurn(g, seat, events);
    }
    else if (card === 'demolish') { t.level--; t.buildCosts.pop(); emit(g, events, { type: 'demolish', seat: seat, tile: tile, name: t.name, level: t.level, owner: t.owner }); }
    else if (card === 'deed') {
      var oldOwner = t.owner, dp = deedPriceOf(g, t);
      pay(g, seat, oldOwner, dp.total, events, 'deed');
      t.owner = seat; // 房子保留歸買家；建築帳面改記目前每級價值，資產＝剛付的總價
      t.buildCosts = []; for (var bi = 0; bi < t.level; bi++) t.buildCosts.push(dp.perLevel);
      emit(g, events, { type: 'deed', seat: seat, tile: tile, name: t.name, from: oldOwner, price: dp.total, landPrice: dp.land, buildingPrice: dp.building, level: dp.level });
    } else if (card === 'seal') { t.sealed = 3; emit(g, events, { type: 'seal', seat: seat, tile: tile, name: t.name, owner: t.owner, sealed: 3 }); }
    else if (card === 'equalize') {
      var alive = aliveSeats(g), total = alive.reduce(function (s, i) { return s + g.players[i].cash; }, 0);
      var each = Math.floor(total / alive.length), rest = total - each * alive.length;
      alive.forEach(function (i, k) { g.players[i].cash = each + (k < rest ? 1 : 0); });
      emit(g, events, { type: 'equalize', seat: seat, each: each, cash: g.players.map(function (q) { return q.cash; }) });
    } else if (card === 'steal') {
      var hand = g.players[act.target].cards;
      var stolen = hand.splice(randInt(g, hand.length), 1)[0];
      p.cards.push(stolen);
      emit(g, events, { type: 'steal', seat: seat, target: act.target }); // 不露搶到什麼
    } else if (card === 'pardon') {
      p.jail = 0; p.hospital = 0; g.confinedNow = false; if (g.pending && g.pending.kind === 'pardonUse') g.pending = null;
      emit(g, events, { type: 'pardon', seat: seat });
    } else if (card === 'sendgod') {
      var mode2 = act.mode || act.param;
      if (mode2 === 'send') releaseGod(g, seat, events, 'sendgod');
      else {
        var pool = (act.god && GOOD_GODS.indexOf(act.god) >= 0) ? [act.god]
          : GOOD_GODS.filter(function (x) { return godAvailable(g, x) && !(p.god && p.god.type === x); });
        possess(g, seat, pick(g, pool), events, 'sendgod');
      }
    } else if (card === 'trap') sendJail(g, act.target, events, 'trap', seat);
    else if (card === 'missile') { // 飛彈打一格：格上的人送醫院1回合、建築夷為平地（土地保留歸原主變空地）
      var victims = g.players.map(function (q, i) { return i; }).filter(function (i) { return !g.players[i].bankrupt && g.players[i].pos === tile; });
      var lvlBefore = t.level || 0;
      if (t.type === 'land') { t.level = 0; t.buildCosts = []; t.sealed = 0; }
      g.roadblocks = g.roadblocks.filter(function (r) { return r.pos !== tile; });
      emit(g, events, { type: 'missile', seat: seat, tile: tile, name: t.name, levelBefore: lvlBefore, victims: victims });
      victims.forEach(function (i) { sendHospital(g, i, events, 'missile'); });
    }
    return null;
  }

  function maybeAutoEnd(g, seat, events) { // 移動/待選結算完自動結束，不用按結束回合；觸發型卡先問（全人數）
    if (g.phase !== 'act' || g.pending || g.phase === 'over') return;
    var p = g.players[seat];
    if (g.confinedNow && (p.jail > 0 || p.hospital > 0) && p.cards.indexOf('pardon') >= 0 && !p.bankrupt) {
      g.pending = { kind: 'pardonUse', tile: p.pos, jail: p.jail, hospital: p.hospital }; return;
    }
    g.confinedNow = false;
    if (g.extraRolls > 0 && p.jail === 0 && p.hospital === 0 && !p.bankrupt) {
      g.extraRolls--; g.phase = 'roll'; g.dice = null;
      emit(g, events, { type: 'extraRollStart', seat: seat });
    } else endOwnTurn(g, seat, events);
  }
  function apply(g, seat, act) {
    if (!g || g.phase === 'over') return err('over');
    if (!act || typeof act !== 'object' || !act.type) return err('badAction');
    if (seat !== g.turn || seat < 0 || seat > 3 || g.players[seat].bankrupt) return err('notYourTurn');
    var p = g.players[seat], events = [];
    if (act.type === 'roll') {
      if (g.phase !== 'roll') return err('badPhase');
      doRoll(g, seat, events, 0);
    } else if (act.type === 'bankPass') { // 經過銀行選存/領/不動作，選完繼續走剩餘步數（無銀行局拒絕）
      if (!bankOn(g)) return err('noBank');
      if (g.phase !== 'act' || !g.pending || g.pending.kind !== 'bankPass') return err('noPending');
      var bp = g.pending, op = act.op || 'none';
      var amt = act.amount === 'all' ? (op === 'deposit' ? p.cash : (p.deposit || 0)) : Math.floor(Number(act.amount) || 0);
      if (op === 'deposit') { if (!bankDeposit(g, seat, amt, events)) return err('badAmount'); }
      else if (op === 'withdraw') { if (!bankWithdraw(g, seat, amt, events)) return err('badAmount'); }
      else if (op !== 'none') return err('badAction');
      else emit(g, events, { type: 'bankNone', seat: seat, tile: bp.tile });
      g.pending = null;
      if (bp.remaining > 0) movePlayer(g, seat, bp.remaining, events, { depth: bp.depth || 0, noBankPass: true });
      else resolveTile(g, seat, events, bp.depth || 0, {});
    } else if (act.type === 'bankLoan') { // 停在銀行貸款（同時最多一筆；2人無銀行）
      if (!bankOn(g)) return err('noBank');
      if (g.phase !== 'act' || !g.pending || g.pending.kind !== 'bankLoan') return err('noPending');
      if ((p.loan || 0) > 0) return err('hasLoan');
      p.loan = LOAN_DUE;
      emit(g, events, { type: 'bankLoan', seat: seat, amount: LOAN_AMOUNT, due: LOAN_DUE });
      addCash(g, seat, LOAN_AMOUNT, events, 'loan');
      g.pending = null;
    } else if (act.type === 'bankRepay') { // 提前還款：停銀行或自己回合任何時候（現金要夠；2人無銀行）
      if (!bankOn(g)) return err('noBank');
      if (!((p.loan || 0) > 0)) return err('noLoan');
      if (p.cash < p.loan) return err('cantAfford');
      var due = p.loan; p.loan = 0;
      pay(g, seat, null, due, events, 'loanRepay');
      emit(g, events, { type: 'bankRepay', seat: seat, amount: due });
      if (g.pending && g.pending.kind === 'bankRepay') g.pending = null;
    } else if (act.type === 'shopBuy' || act.type === 'shopSell') { // 商店買賣：停商店 pending 期間可多次，離開（decline）才結束
      if (!shopOn(g)) return err('noShop');
      if (g.phase !== 'act' || !g.pending || g.pending.kind !== 'shop') return err('noPending');
      if (CARDS.indexOf(act.card) < 0) return err('badCard');
      if (act.type === 'shopBuy') {
        var bp3 = cardPriceOf(g, act.card);
        if (p.cards.length >= HAND_MAX) return err('handFull');
        if (p.cash < bp3) return err('cantAfford');
        pay(g, seat, null, bp3, events, 'shopBuy'); p.cards.push(act.card); g.pending.acts = (g.pending.acts || 0) + 1;
        emit(g, events, { type: 'shopBuy', seat: seat, card: act.card, amount: bp3, cash: p.cash, count: p.cards.length });
      } else {
        var si = p.cards.indexOf(act.card); if (si < 0) return err('noCard');
        var sp = cardSellPriceOf(g, act.card); p.cards.splice(si, 1); g.pending.acts = (g.pending.acts || 0) + 1;
        emit(g, events, { type: 'shopSell', seat: seat, card: act.card, amount: sp, count: p.cards.length });
        addCash(g, seat, sp, events, 'shopSell');
      }
    } else if (act.type === 'buy') {
      if (g.phase !== 'act' || !g.pending || g.pending.kind !== 'buy') return err('noPending');
      var t = g.tiles[g.pending.tile], bcost = act.build ? (g.pending.buildCost || buildCostOf(t, g)) : 0, buyPrice = g.pending.price || priceOf(g, t);
      if (p.cash < buyPrice + bcost) return err('cantAfford');
      pay(g, seat, null, buyPrice, events, 'buy');
      t.owner = seat;
      emit(g, events, { type: 'buy', seat: seat, tile: g.pending.tile, name: t.name, price: buyPrice, district: t.district, build: !!act.build });
      if (act.build) { // 買地順便蓋一級：福神半價已含在 pending.buildCost，衰神一半失敗錢照扣
        pay(g, seat, null, bcost, events, 'build');
        if (godType(g, seat) === 'unlucky' && rand(g) < 0.5) {
          emit(g, events, { type: 'buildFail', seat: seat, tile: g.pending.tile, name: t.name, cost: bcost, reason: 'unlucky' });
        } else {
          t.level++; t.buildCosts.push(bcost);
          emit(g, events, { type: 'build', seat: seat, tile: g.pending.tile, name: t.name, level: t.level, cost: bcost, reason: 'buyBuild' });
        }
      }
      g.pending = null;
    } else if (act.type === 'upgrade') {
      if (g.phase !== 'act' || !g.pending || g.pending.kind !== 'upgrade') return err('noPending');
      var t2 = g.tiles[g.pending.tile], cost = g.pending.cost;
      if (p.cash < cost) return err('cantAfford');
      pay(g, seat, null, cost, events, 'build');
      if (godType(g, seat) === 'unlucky' && rand(g) < 0.5) {
        emit(g, events, { type: 'buildFail', seat: seat, tile: g.pending.tile, name: t2.name, cost: cost, reason: 'unlucky' });
      } else {
        t2.level++; t2.buildCosts.push(cost);
        emit(g, events, { type: 'build', seat: seat, tile: g.pending.tile, name: t2.name, level: t2.level, cost: cost });
      }
      g.pending = null;
    } else if (act.type === 'freeCard') { // 觸發型：用免費卡抵過路費
      if (g.phase !== 'act' || !g.pending || g.pending.kind !== 'freeCard') return err('noPending');
      var fi = p.cards.indexOf('free'); if (fi < 0) return err('noCard');
      p.cards.splice(fi, 1);
      emit(g, events, { type: 'rentFree', seat: seat, tile: g.pending.tile, owner: g.pending.owner, reason: 'freeCard', rent: g.pending.rent });
      g.pending = null;
    } else if (act.type === 'decline') {
      if (g.phase !== 'act' || !g.pending) return err('noPending');
      if (g.pending.kind === 'bankPass') { // 經過銀行選不動作：照樣走完剩餘步數
        var bp2 = g.pending;
        emit(g, events, { type: 'bankNone', seat: seat, tile: bp2.tile });
        g.pending = null;
        if (bp2.remaining > 0) movePlayer(g, seat, bp2.remaining, events, { depth: bp2.depth || 0, noBankPass: true });
      } else if (g.pending.kind === 'freeCard') { // 不用免費卡：照付過路費
        var fp = g.pending; g.pending = null;
        emit(g, events, { type: 'rent', seat: seat, tile: fp.tile, owner: fp.owner, amount: fp.rent, district: districtComplete(g, g.tiles[fp.tile]) });
        pay(g, seat, fp.owner, fp.rent, events, 'rent');
      } else if (g.pending.kind === 'pardonUse') { // 不用免罪卡：照關/照住院，回合自動結束
        emit(g, events, { type: 'decline', seat: seat, tile: g.pending.tile, kind: 'pardonUse' });
        g.pending = null; g.confinedNow = false;
      } else {
        emit(g, events, { type: 'decline', seat: seat, tile: g.pending.tile, kind: g.pending.kind });
        g.pending = null;
      }
    } else if (act.type === 'bail') {
      return err('noBail'); // 監獄不能保釋，一定要做滿（免罪卡除外）；舊指令明確拒絕、不改狀態
    } else if (act.type === 'pardon') {
      var e1 = doCard(g, seat, { type: 'card', card: 'pardon' }, events);
      if (e1) return err(e1);
    } else if (act.type === 'discard') { // 丟棄手牌：行動前（擲骰前）可丟，不耗回合；滿手丟掉才能再抽
      if (g.phase !== 'roll' || g.pending) return err('discardBeforeMoveOnly');
      var di = p.cards.indexOf(act.card);
      if (CARDS.indexOf(act.card) < 0 || di < 0) return err('noCard');
      p.cards.splice(di, 1);
      emit(g, events, { type: 'cardDiscard', seat: seat, card: act.card, count: p.cards.length });
    } else if (act.type === 'card') {
      var e2 = doCard(g, seat, act, events);
      if (e2) return err(e2);
    } else if (act.type === 'end') {
      if (g.phase !== 'act') return err('badPhase');
      if (g.pending && g.pending.kind === 'bankPass') return err('bankPending'); // 先選存領才能繼續走
      g.pending = null;
      if (g.extraRolls > 0 && p.jail === 0 && p.hospital === 0 && !p.bankrupt) {
        g.extraRolls--; g.phase = 'roll'; g.dice = null;
        emit(g, events, { type: 'extraRollStart', seat: seat });
      } else endOwnTurn(g, seat, events);
    } else return err('badAction');

    if (['roll', 'card', 'pardon', 'buy', 'upgrade', 'decline', 'freeCard', 'bankLoan', 'bankRepay', 'bankPass', 'shopBuy', 'shopSell'].indexOf(act.type) >= 0)
      maybeAutoEnd(g, seat, events);
    refreshAssets(g);
    if (!checkOver(g, events) && g.players[g.turn].bankrupt && g.phase !== 'over') {
      // 目前行動者破產（付租/醫藥等）：自動換下一位，不卡死
      g.pending = null; g.extraRolls = 0;
      advanceTurn(g, events);
      refreshAssets(g);
    }
    return { ok: true, events: events };
  }

  /* ---------- view：卡片公開、不給 seed ---------- */
  function legalActions(g, seat) {
    if (g.phase === 'over' || seat !== g.turn || seat < 0) return [];
    var p = g.players[seat], out = [];
    if (g.phase === 'roll') {
      out.push('roll', 'card');
      if (p.cards.length) out.push('discard');
      if ((p.loan || 0) > 0 && bankOn(g)) out.push('bankRepay');
      if (p.jail > 0 || p.hospital > 0) out.push('pardon');
    } else if (g.phase === 'act') {
      if (g.pending) out.push(g.pending.kind === 'buy' ? 'buy' : g.pending.kind === 'upgrade' ? 'upgrade' : g.pending.kind, 'decline');
      if ((p.loan || 0) > 0 && bankOn(g)) out.push('bankRepay');
      // 移動後不能用卡、自動結束（觸發 pending 除外，全人數）
      if (p.jail > 0 || p.hospital > 0) out.push('pardon');
    }
    return out;
  }
  function view(g, me) {
    var v = clone(g);
    delete v.seed;
    v.me = (me === undefined ? -1 : me);
    v.salary = salaryOf(g); // 每圈金額（初始資金15%），起點格標籤/說明顯示實際金額用
    v.players.forEach(function (p) { p.cardCount = p.cards.length; }); // 卡片全公開：點對手看得到他有哪些卡（使用者定版）
    v.legal = legalActions(g, me);
    return v;
  }

  /* ---------- 電腦 ---------- */
  function think(g, seat, level) {
    level = normLevel(level);
    if (g.phase === 'over' || seat !== g.turn) return { type: 'end' };
    var p = g.players[seat], rnd = Math.random;
    var reserve = level === 3 ? 1500 : level === 2 ? 1000 : 0;
    function districtGain(tile) { // 買下後集區進度
      var mine = 0, total = 0;
      g.tiles.forEach(function (t) { if (t.type === 'land' && t.district === tile.district) { total++; if (t.owner === seat) mine++; } });
      return { mine: mine, total: total };
    }
    function usefulCard() {
      var has = function (c) { return p.cards.indexOf(c) >= 0; };
      if (g.phase === 'roll' && p.cards.length >= HAND_MAX && level > 1) { // 滿手抽不到新卡：丟重複或低用處卡騰位置
        var dup = p.cards.filter(function (c, i) { return p.cards.indexOf(c) !== i; })[0];
        var low = ['stay', 'roadblock', 'pardon'].filter(function (c) { return has(c); })[0];
        if (dup) return { type: 'discard', card: dup };
        if (low && rnd() < 0.5) return { type: 'discard', card: low };
      }
      if (has('sendgod') && p.god && (p.god.type === 'poor' || p.god.type === 'unlucky')) return { type: 'card', card: 'sendgod', mode: 'send' };
      if (level === 1) return null;
      var alive = aliveSeats(g);
      var avgCash = alive.reduce(function (s, i) { return s + g.players[i].cash; }, 0) / alive.length;
      if (has('equalize') && p.cash < avgCash - (level === 3 ? 800 : 1500)) return { type: 'card', card: 'equalize' };
      var leader = alive.filter(function (i) { return i !== seat; })
        .sort(function (a, b) { return totalOf(g, b) - totalOf(g, a); })[0];
      if (has('deed')) { // 腳下地含建築總價評估：集滿區最後一塊優先；或高房級高租、留得住預備金才搶
        var deedCand = [p.pos].map(function (i) { var t = g.tiles[i], dp2 = deedPriceOf(g, t); return { t: t, i: i, total: dp2.total, rent: rentOf(g, i, seat), dg: districtGain(t) }; }).filter(function (x) { // 電腦同理：只買腳下這塊
          if (x.t.type !== 'land' || x.t.owner < 0 || x.t.owner === seat || p.cash < x.total + reserve) return false;
          if (x.dg.mine + 1 === x.dg.total) return true;
          return x.t.level >= 2 && x.rent >= (level === 3 ? 600 : 1000) && x.rent / x.total >= 0.12;
        }).sort(function (a, b) {
          var ac = a.dg.mine + 1 === a.dg.total ? 1 : 0, bc = b.dg.mine + 1 === b.dg.total ? 1 : 0;
          return bc - ac || (b.rent / b.total) - (a.rent / a.total);
        })[0];
        if (deedCand) return { type: 'card', card: 'deed', tile: deedCand.i };
      }
      if (has('missile') && level >= 2) { var mBest = g.tiles.map(function (t, i) { return { t: t, i: i, rent: rentOf(g, i, seat) }; })
          .filter(function (x) { return x.t.type === 'land' && x.t.owner >= 0 && x.t.owner !== seat && x.t.level >= (level === 3 ? 3 : 4); })
          .sort(function (a, b) { return b.rent - a.rent; })[0];
        if (mBest) return { type: 'card', card: 'missile', tile: mBest.i }; }
      if (level === 3 && has('trap') && leader !== undefined && g.players[leader].jail === 0 &&
          totalOf(g, leader) > totalOf(g, seat) + 3000)
        return { type: 'card', card: 'trap', target: leader };
      if (has('demolish') || has('seal')) {
        var worst = g.tiles.map(function (t, i) { return { t: t, i: i, rent: rentOf(g, i, seat) }; })
          .filter(function (x) { return x.t.type === 'land' && x.t.owner >= 0 && x.t.owner !== seat && x.t.level > 0 && x.t.sealed === 0; })
          .sort(function (a, b) { return b.rent - a.rent; })[0];
        if (worst && worst.rent >= (level === 3 ? 600 : 1000)) {
          if (has('seal')) return { type: 'card', card: 'seal', tile: worst.i };
          return { type: 'card', card: 'demolish', tile: worst.i };
        }
      }
      if (has('steal') && p.cards.length < HAND_MAX && leader !== undefined && g.players[leader].cards.length >= 2 && rnd() < 0.5)
        return { type: 'card', card: 'steal', target: leader };
      if (level === 3 && has('turtle') && leader !== undefined && g.players[leader].jail === 0 && turtleLeft(g.players[leader]) === 0 && rnd() < 0.4)
        return { type: 'card', card: 'turtle', target: leader };
      if (has('sendgod') && !p.god && GOOD_GODS.some(function (x) { return godAvailable(g, x); }) && rnd() < 0.5) return { type: 'card', card: 'sendgod', mode: 'invite' };
      if (has('stay') && g.phase === 'roll' && p.jail === 0 && p.hospital === 0) { // 停留卡：原地停一回合不擲（壞神耗回合／前方租金太兇先避一回合）
        if (p.god && (p.god.type === 'poor' || p.god.type === 'unlucky')) return { type: 'card', card: 'stay' };
        var rng = diceStepsRange(g), rentSum = 0, rentN = 0;
        for (var st = rng.min; st <= rng.max; st++) { var pp = (p.pos + st) % g.tiles.length, pt = g.tiles[pp]; if (pt.type === 'land' && pt.owner >= 0 && pt.owner !== seat && pt.sealed === 0) rentSum += rentOf(g, pp, seat); rentN++; }
        var avgRent = rentN ? rentSum / rentN : 0;
        if (turtleLeft(p) === 0 && avgRent >= (level === 3 ? 600 : 900) && p.cash < avgRent * 3) return { type: 'card', card: 'stay' };
      }
      return null;
    }

    if (g.phase === 'act') {
      if (g.pending && g.pending.kind === 'freeCard')
        return (g.pending.rent >= 300 || p.cash < g.pending.rent + reserve) ? { type: 'freeCard' } : { type: 'decline' };
      if (g.pending && g.pending.kind === 'pardonUse')
        return level > 1 ? { type: 'pardon' } : { type: 'decline' };
      if (g.pending && g.pending.kind === 'shop') { // 簡單電腦不買賣；普通只賣重複卡；厲害會買需要的、賣爛卡（最多2筆防無限買）
        if (g.aiShopEnabled === false || level === 1 || (g.pending.acts || 0) >= 2) return { type: 'decline' }; // 電腦進商店開關關掉：全部電腦不買賣直接離開
        var dupS = p.cards.filter(function (c, i) { return p.cards.indexOf(c) !== i && c !== 'missile' && c !== 'deed'; })[0];
        if (level === 3 && p.cards.length < HAND_MAX) {
          var wantCards = ['missile', 'deed', 'trap', 'demolish', 'equalize', 'sendgod'];
          for (var wi = 0; wi < wantCards.length; wi++) {
            var wc = wantCards[wi];
            if (p.cards.indexOf(wc) < 0 && p.cash >= cardPriceOf(g, wc) + reserve + 2000) return { type: 'shopBuy', card: wc };
          }
        }
        if (dupS && (level === 3 || p.cash < 3000)) return { type: 'shopSell', card: dupS };
        if (level === 3 && p.cash < 2000) { var lowS = ['stay', 'roadblock', 'pardon'].filter(function (c) { return p.cards.indexOf(c) >= 0; })[0]; if (lowS) return { type: 'shopSell', card: lowS }; }
        return { type: 'decline' };
      }
      if (g.pending && g.pending.kind === 'bankPass') {
        if (p.cash >= 6000) return { type: 'bankPass', op: 'deposit', amount: 1000 };
        if (p.cash < 2000 && (p.deposit || 0) > 0) return { type: 'bankPass', op: 'withdraw', amount: Math.min(1000, p.deposit) };
        return { type: 'bankPass', op: 'none' };
      }
      if (g.pending && g.pending.kind === 'bankLoan')
        return p.cash < 2500 && !(p.loan > 0) ? { type: 'bankLoan' } : { type: 'decline' };
      if (g.pending && g.pending.kind === 'bankRepay')
        return p.cash >= (p.loan || 0) + 3000 ? { type: 'bankRepay' } : { type: 'decline' };
      if (g.pending && g.pending.kind === 'buy') {
        var t = g.tiles[g.pending.tile], dg = districtGain(t);
        var want = level === 1 ? rnd() < 0.6
          : p.cash - priceOf(g, t) >= reserve || dg.mine + 1 === dg.total || (level === 3 && dg.mine >= 2 && p.cash - priceOf(g, t) >= 500);
        if (!want || p.cash < priceOf(g, t)) return { type: 'decline' };
        var bc2 = g.pending.buildCost || buildCostOf(t);
        var buildWant = godType(g, seat) !== 'unlucky' && (level === 1 ? rnd() < 0.4 : p.cash - priceOf(g, t) - bc2 >= reserve);
        return { type: 'buy', build: !!(buildWant && p.cash >= priceOf(g, t) + bc2) };
      }
      if (g.pending && g.pending.kind === 'upgrade') {
        var cost = g.pending.cost;
        var wantUp = level === 1 ? rnd() < 0.5 : p.cash - cost >= reserve;
        if (godType(g, seat) === 'unlucky' && level > 1) wantUp = false;
        return wantUp && p.cash >= cost ? { type: 'upgrade' } : { type: 'decline' };
      }
      return { type: 'end' }; // 移動後不用卡（行動前已評估），自動結束保底
    }
    // phase roll
    if (p.jail > 0) {
      if (p.cards.indexOf('pardon') >= 0 && (level === 3 || p.cash < 3000)) return { type: 'pardon' };
      return { type: 'roll' }; // 服刑
    }
    if (p.hospital > 0) {
      if (p.cards.indexOf('pardon') >= 0 && level > 1) return { type: 'pardon' };
      return { type: 'roll' };
    }
    var uc2 = usefulCard();
    if (uc2) return uc2;
    if (p.cards.indexOf('dice') >= 0 && level > 1) { // 遙控骰子：挑落點（神明/空地/集區優先，避高租與警察局）
      var best = null;
      var range2 = diceStepsRange(g);
      for (var steps = range2.min; steps <= range2.max; steps++) {
        var pos = (p.pos + steps) % g.tiles.length, tile = g.tiles[pos], score = 0;
        if (g.godsOnMap.some(function (x) { return x.pos === pos && GOOD_GODS.indexOf(x.type) >= 0; })) score += 5;
        if (g.godsOnMap.some(function (x) { return x.pos === pos && GOOD_GODS.indexOf(x.type) < 0; })) score -= 5;
        if (tile.type === 'land' && tile.owner === -1 && p.cash >= priceOf(g, tile)) { var dg2 = districtGain(tile); score += 2 + dg2.mine + (dg2.mine + 1 === dg2.total ? 4 : 0); }
        else if (tile.type === 'land' && tile.owner === seat && tile.level < 4) score += 1.5;
        else if (tile.type === 'land' && tile.owner >= 0) score -= rentOf(g, pos, seat) / 300;
        else if (tile.type === 'police') score -= 4;
        else if (tile.type === 'bank' || tile.type === 'chance') score += 1;
        else if (tile.type === 'fate') score -= 1;
        if (turtleLeft(p) > 0) score = 0;
        if (!best || score > best.score) best = { steps: steps, score: score };
      }
      if (best && best.score >= (level === 3 ? 3 : 5)) return { type: 'card', card: 'dice', steps: best.steps };
    }
    if (level === 1 && p.cards.indexOf('roadblock') >= 0 && rnd() < 0.2) {
      var rp = 1 + Math.floor(rnd() * (g.tiles.length - 1));
      if (!g.roadblocks.some(function (r) { return r.pos === rp; })) return { type: 'card', card: 'roadblock', pos: rp };
    }
    if (level === 3 && p.cards.indexOf('roadblock') >= 0 && rnd() < 0.5) {
      var ahead = (p.pos + 7) % g.tiles.length;
      if (ahead !== 0 && !g.roadblocks.some(function (r) { return r.pos === ahead; })) return { type: 'card', card: 'roadblock', pos: ahead };
    }
    return { type: 'roll' };
  }
  function auto(g, seat) {
    if (g.phase === 'over' || seat !== g.turn) return { type: 'end' };
    if (g.phase === 'roll') return { type: 'roll' };
    if (g.pending && g.pending.kind === 'bankPass') return { type: 'bankPass', op: 'none' };
    if (g.pending) return { type: 'decline' };
    return { type: 'end' };
  }

  /* ---------- 排行榜（仿 bluff：真人/Muse 上榜，電腦不上榜） ---------- */
  function record(g, who, ts) {
    if (!g || g.phase !== 'over') return null;
    var src = Array.isArray(who) && who.length ? who : g.players;
    var standings = g.standings || computeStandings(g);
    var humans = g.players.filter(function (p) { return !p.ai; }).length;
    var ps = standings.map(function (r) {
      var w = src[r.seat] || {};
      return { ai: g.players[r.seat].ai, n: String(w.name || r.name), a: String(w.avatar || r.avatar), w: r.seat === g.winner ? 1 : 0, rank: r.rank, total: r.total, cash: r.cash };
    }).filter(function (x) { return !x.ai; });
    if (!ps.length) return null;
    ps.forEach(function (x) { delete x.ai; });
    return { game: 'richman', type: humans >= 2 ? 'human' : 'solo', ts: ts || 0, rounds: g.rounds, unlimited: g.rounds === 0 ? 1 : 0, startCash: normStartCash(g.startCash, g.playerCount), priceMult: normPriceMult(g.priceMult), godsEnabled: normGodsEnabled(g.godsEnabled), bankEnabled: bankOn(g) ? 1 : 0, shopEnabled: shopOn(g) ? 1 : 0, aiShopEnabled: g.aiShopEnabled === false ? 0 : 1, startCards: g.startCards ? g.startCards.slice() : null, playerCount: g.playerCount, ps: ps };
  }
  function num(v, max) { return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0; }
  function normRecord(r) {
    if (!r || typeof r !== 'object' || !(r.ts > 0) || !Array.isArray(r.ps)) return null;
    var ps = r.ps.slice(0, 4).map(function (p) {
      return p && typeof p.n === 'string' && p.n.trim()
        ? { n: p.n.trim().slice(0, 10), a: String(p.a || '').slice(0, 60), w: p.w ? 1 : 0, rank: Math.max(1, num(p.rank, 4) || 4), total: num(p.total, 999999), cash: num(p.cash, 999999) }
        : null;
    }).filter(Boolean);
    if (!ps.length) return null;
    return { game: 'richman', type: r.type === 'human' ? 'human' : 'solo', ts: r.ts, rounds: (Number(r.rounds) === 0 || r.unlimited) ? 0 : normRounds(r.rounds, 4), unlimited: (Number(r.rounds) === 0 || r.unlimited) ? 1 : 0, startCash: num(r.startCash, START_CASH_MAX), priceMult: normPriceMult(r.priceMult), godsEnabled: normGodsEnabled(r.godsEnabled), bankEnabled: r.bankEnabled ? 1 : 0, shopEnabled: r.shopEnabled === undefined ? 1 : (r.shopEnabled ? 1 : 0), aiShopEnabled: r.aiShopEnabled === undefined ? 1 : (r.aiShopEnabled ? 1 : 0), startCards: normStartCards(r.startCards), playerCount: Math.max(2, Math.min(4, Math.floor(r.playerCount) || 4)), ps: ps };
  }
  function standings(list, type) {
    var by = Object.create(null);
    (list || []).map(normRecord).filter(Boolean)
      .filter(function (r) { return !type || r.type === type; })
      .sort(function (a, b) { return a.ts - b.ts; })
      .forEach(function (r) {
        r.ps.forEach(function (p) {
          var x = by[p.n] = by[p.n] || { name: p.n, games: 0, wins: 0, points: 0, totalAssets: 0, rankSum: 0 };
          x.avatar = p.a; x.games++; x.wins += p.w; x.points += Math.max(0, 5 - p.rank);
          x.totalAssets += p.total; x.rankSum += p.rank;
        });
      });
    var rows = Object.keys(by).map(function (k) { var x = by[k]; x.avgRank = x.rankSum / x.games; return x; })
      .sort(function (a, b) { return b.wins - a.wins || b.points - a.points || a.avgRank - b.avgRank || (a.name < b.name ? -1 : 1); });
    rows.forEach(function (r, i) {
      var prev = rows[i - 1];
      r.rank = prev && prev.wins === r.wins && prev.points === r.points ? prev.rank : i + 1;
    });
    return rows;
  }

  return {
    TILE_COUNTS: TILE_COUNTS, START_CASH_BY_COUNT: START_CASH_BY_COUNT, START_CASH_MIN: START_CASH_MIN, START_CASH_MAX: START_CASH_MAX,
    defaultStartCash: defaultStartCash, normStartCash: normStartCash, ROUNDS_BY_COUNT: ROUNDS_BY_COUNT, ROUNDS_MIN: ROUNDS_MIN, ROUNDS_MAX: ROUNDS_MAX, defaultRounds: defaultRounds, normRounds: normRounds, defaultDiceCount: defaultDiceCount, normDiceCount: normDiceCount, diceStepsRange: diceStepsRange, normPriceMult: normPriceMult, normBankEnabled: normBankEnabled, bankOn: bankOn, normShopEnabled: normShopEnabled, shopOn: shopOn, normAiShopEnabled: normAiShopEnabled, normStartCards: normStartCards, CARD_PRICES: CARD_PRICES, cardPriceOf: cardPriceOf, cardSellPriceOf: cardSellPriceOf, normGodsEnabled: normGodsEnabled, godEnabled: godEnabled, godAvailable: godAvailable, godUnavailableReason: godUnavailableReason, sendgodOptions: sendgodOptions, SALARY_RATE: SALARY_RATE, salaryOf: salaryOf, HOSPITAL_FEE: HOSPITAL_FEE,
    HAND_MAX: HAND_MAX, PLAYER_COLORS: PLAYER_COLORS, normColor: normColor, colorOf: colorOf, LOAN_AMOUNT: LOAN_AMOUNT, LOAN_DUE: LOAN_DUE, AI_IDENTITIES: AI_IDENTITIES, GODS: GODS, GOD_NAMES: GOD_NAMES, GOOD_GODS: GOOD_GODS,
    CARDS: CARDS, CARD_NAMES: CARD_NAMES, RENT_MULT: RENT_MULT, CHANCE: CHANCE, FATE: FATE,
    normLevel: normLevel, rand: rand, buildTiles: buildTiles, buildCostOf: buildCostOf,
    districtComplete: districtComplete, districtProgress: districtProgress, rentOf: rentOf, priceIndex: priceIndex, priceIndexPct: priceIndexPct, priceOf: priceOf, deedPriceOf: deedPriceOf, assetsOf: assetsOf, totalOf: totalOf,
    newGame: newGame, apply: apply, view: view, legalActions: legalActions,
    think: think, auto: auto, record: record, normRecord: normRecord, standings: standings
  };
});
