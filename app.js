/* 歡樂台灣麻將 app.js — UI, MQTT multiplayer, chat, audio */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MJ = window.MJ;
  /* 42 張牌面以 base64 data URI 內嵌在 tiles-data.js（上傳工具只接受文字檔），
     啟動時寫成 .tf0～.tf41 樣式供 .tile-sprite 使用，不依賴圖檔 */
  /* 網路不穩時牌面檔可能沒載到，牌會變成一片空白（-84 真機回報）：
     沒載到就自動重新下載，載好立刻補上；載到後先解碼，進牌桌不用等。 */
  var tilesPreload = null;
  /* 牌面是 42 張小圖，每張牌只解自己那一張（以前是一整張大圖，舊 iPad 每畫一張牌就要解一次，
     點一張牌要等一兩秒）。換成短的 blob: 網址寫成 .tf0～.tf41 的樣式；萬一讀不到就退回原本的。 */
  function shortTileUrl(data) {
    try {
      var m = /^data:([^;]+);base64,(.*)$/.exec(data), s = window.atob(m[2]), b = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      return window.URL.createObjectURL(new window.Blob([b], { type: m[1] }));
    } catch (e) { return data; }
  }
  function applyTiles(whole) {
    var data = window.TILES_DATA, urls = whole === true ? data : data.map(shortTileUrl);
    var el = $('tile-faces');
    if (!el) { el = document.createElement('style'); el.id = 'tile-faces'; document.head.appendChild(el); }
    el.textContent = urls.map(function (u, t) { return '.tf' + t + '{background-image:url("' + u + '")}'; }).join('\n');
    tilesPreload = urls.map(function (u, t) { // 先解好，進牌桌不用等
      var m = new Image();
      if (u !== data[t]) m.onerror = function () { if (!applyTiles.whole) { applyTiles.whole = true; applyTiles(true); } };
      m.src = u;
      if (m.decode) m.decode().catch(function () {});
      return m;
    });
  }
  function loadTiles(tries) {
    if (window.TILES_DATA) { applyTiles(); return; }
    var old = document.querySelector('script[src*="tiles-data.js"]');
    var s = document.createElement('script');
    s.src = (old ? old.getAttribute('src').split('&')[0] : 'tiles-data.js?v=0') + '&retry=' + tries;
    s.onload = s.onerror = function () {
      s.remove();
      if (window.TILES_DATA) { applyTiles(); return; }
      toast('牌面圖片下載中，請稍等…');
      setTimeout(function () { loadTiles(tries + 1); }, Math.min(8000, 1000 * tries));
    };
    document.head.appendChild(s);
  }
  loadTiles(1);
  /* Chrome 橫向工具列/鍵盤收起後 100dvh 有時沒跟上，遊戲下方留一大段空白：
     用 visualViewport 實際可見高度校正 --app-h，旋轉與工具列變化都即時跟上。 */
  /* iPhone 主畫面 App 橫轉直後，visualViewport 高度會跟著 --app-h 改變而變，
     兩個高度來回切換、每格畫面都重排 → 瘋狂閃爍（真機錄影確認）。
     對策：合併到下一格才量、忽略 1px 抖動、偵測到 A→B→A→B 來回跳就
     鎖定較高的那個，直到下次轉向（或高度大變，例如鍵盤）才解鎖。 */
  var appH = { cur: 0, lock: 0, orient: '', hist: [], raf: 0, baseScale: 0, safeTop: 0 };
  /* iPhone 把網頁放大（例如 115%）時，visualViewport 換算出來會比網頁可用高度還高，
     整個畫面變成可以上下滑、手牌掉到螢幕外（-79 起，-83 修正）。
     上限用螢幕實際高度換算網頁縮放。不要用 body 或 100% 的高度：
     iPhone 主畫面 App 會少算上方狀態列 59 點，底部變成一塊白色（-83 的錯，-86 修正）。 */
  function viewportHeightLimit() {
    var sc = window.screen;
    if (!navigator.maxTouchPoints || !sc || !(sc.width > 0 && sc.height > 0)) return Infinity;
    var small = Math.min(sc.width, sc.height), big = Math.max(sc.width, sc.height);
    // iPhone 轉橫後 screen 寬高不會對調，要自己依方向取
    return window.innerWidth > window.innerHeight
      ? Math.ceil(small * window.innerWidth / big) : Math.ceil(big * window.innerWidth / small);
  }
  /* iPhone 主畫面 App 開啟那一瞬間，visualViewport 有時少算上方狀態列
     （15 Pro Max 少 59 點），--app-h 短一截、底部露白條，上下滑才恢復。
     校正條件收得很窄：主畫面 standalone＋直向＋量到的高度剛好比螢幕
     全高少約一個 safe-area-inset-top（±2px），才補成全高。鍵盤彈出
     落差遠大於狀態列、橫向、瀏覽器分頁、安卓/電腦量到正確高度，
     都不會進來，行為跟以前一樣。狀態列高度讀 --safe-t，不寫死機型。 */
  function safeAreaTop() {
    if (appH.safeTop > 0) return appH.safeTop;
    if (typeof getComputedStyle !== 'function' || !document.documentElement) return 0;
    var v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-t'));
    if (v > 0) appH.safeTop = v;
    return appH.safeTop;
  }
  function isStandaloneApp() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      navigator.standalone === true;
  }
  function applyAppViewportHeight() {
    appH.raf = 0;
    var vv = window.visualViewport;
    // 一開始的 scale 是手機設定的網頁縮放（不能乘進高度），之後變動的才是手指縮放
    if (vv && !appH.baseScale) appH.baseScale = vv.scale || 1;
    var h = Math.round(vv ? vv.height * (vv.scale || 1) / appH.baseScale : window.innerHeight);
    if (!(h > 0)) return;
    var limit = viewportHeightLimit();
    h = Math.min(h, limit);
    var orient = window.innerWidth > window.innerHeight ? 'L' : 'P';
    if (orient !== appH.orient) { appH.orient = orient; appH.lock = 0; appH.hist = []; appH.safeTop = 0; }
    if (orient === 'P' && isFinite(limit) && isStandaloneApp()) {
      var top = safeAreaTop();
      if (top > 0 && Math.abs((limit - h) - top) <= 2) h = Math.min(limit, h + Math.round(top));
    }
    if (appH.lock) {
      if (Math.abs(h - appH.lock) < 150) return; // 鎖定中，小幅變動不理
      appH.lock = 0; appH.hist = [];
    }
    if (Math.abs(h - appH.cur) <= 1) return;
    var now = Date.now();
    appH.hist = appH.hist.filter(function (e) { return now - e.t < 1500; });
    appH.hist.push({ h: h, t: now });
    var n = appH.hist.length, s = appH.hist;
    if (n >= 4 && s[n - 1].h === s[n - 3].h && s[n - 2].h === s[n - 4].h) {
      h = Math.max(s[n - 1].h, s[n - 2].h);
      appH.lock = h;
    }
    appH.cur = h;
    document.documentElement.style.setProperty('--app-h', h + 'px');
  }
  function syncAppViewportHeight() {
    if (appH.raf) return;
    appH.raf = window.requestAnimationFrame
      ? window.requestAnimationFrame(applyAppViewportHeight)
      : setTimeout(applyAppViewportHeight, 16);
  }
  applyAppViewportHeight();
  window.addEventListener('resize', syncAppViewportHeight);
  window.addEventListener('orientationchange', function () {
    syncAppViewportHeight(); setTimeout(syncAppViewportHeight, 120);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncAppViewportHeight);
    window.visualViewport.addEventListener('scroll', syncAppViewportHeight);
  }
  /* 開 App／回前景那一瞬間量到的高度可能還沒穩定（少算狀態列），
     之後 iOS 不一定再發 resize，要自己延遲重測幾次。走既有 sync
     （下一格合併、高度沒變就跳過），不會新增閃爍路徑。 */
  function recheckAppViewportHeight() {
    [100, 300, 800, 1500].forEach(function (ms) { setTimeout(syncAppViewportHeight, ms); });
  }
  recheckAppViewportHeight();
  window.addEventListener('load', recheckAppViewportHeight);
  window.addEventListener('pageshow', recheckAppViewportHeight);
  window.addEventListener('focus', recheckAppViewportHeight);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) recheckAppViewportHeight();
  });
  var AI_NAMES = MJ.AI_IDENTITIES.slice(0, 3).map(function (a) { return a.name; }); // 張飛、關公、劉備，在 engine.js 改
  var AI_AVATARS = MJ.AI_IDENTITIES.slice(0, 3).map(function (a) { return a.avatar; });
  var AVATAR_OPTIONS = MJ.AVATARS;
  var QUICK = ['好牌！', '等我一下', '哈哈哈', '不要打我啦', '碰！', '快胡了喔'];
  var STICKERS = [
    { id: 'laugh', emoji: '😂', label: '哈哈哈' },
    { id: 'please', emoji: '🙏', label: '不要打我' },
    { id: 'good', emoji: '👍', label: '好牌' },
    { id: 'wait', emoji: '✋', label: '等我一下' },
    { id: 'pong', emoji: '💥', label: '碰！' },
    { id: 'almost', emoji: '🔥', label: '快胡了' }
  ];
  function stickerById(id) {
    return STICKERS.filter(function (s) { return s.id === id; })[0] || null;
  }
  var AI_LINES = ['這張我不要啦', '嘿嘿，我聽牌了喔', '好牌好牌！', '不要打我啦', '阿娘喂…', '穩住穩住', '這把我很有感覺喔'];
  var SEAT_COLORS = ['#f06292', '#3d9b7f', '#5aa9dd', '#9d7bd8'];

  var state = {
    mode: null, // single | host | guest
    mySeat: 0, game: null, view: null,
    nickname: localStorage.getItem('catmj-name') || '',
    avatarId: MJ.normalizeAvatarId(localStorage.getItem('catmj-avatar'),
      MJ.defaultAvatarForName(localStorage.getItem('catmj-name') || '')),
    clientId: localStorage.getItem('catmj-client-id') || '',
    mqtt: null, token: null, roomCode: null, roomName: '',
    // 共同大廳（20261219-37）：姓名頁 -> 共同大廳（語音/打字）-> 麻將房間列表
    screen: 'entry', hallJoined: false, hallPeople: {}, hallRooms: {},
    hallView: 'games', hallMulti: false, big2Active: false, stairsRoom: false, banqiRoom: false, drawRoom: false, sketchRoom: false, bluffRoom: false, camelRoom: false, richmanRoom: false, elevenRoom: false, spyRoom: false, boomRoom: false, avalonRoom: false, taleRoom: false, bangRoom: false, // 大廳第一層 games 選遊戲 / 第二層 mahjong 房間清單
    hallTimer: null, hallChatSeen: {}, pendingInvite: null, mqttReadyCallbacks: [],
    subscribedTopics: {},
    roomCodeReady: false, // 4 碼房號：請求頻道已定案可加入
    roomCodeClaim: null, // 房主搶房號進行中 {code, token, attempt, timer}
    joinSearch: null, // 客人輸入房號尋找中 {code, cancel}
    lobbySeats: [], // host: [{clientId,name,connected}] index=身分編號(大廳順序), null=empty/AI
    // 觀戰模式：觀戰者不佔座位，點頭像切換觀看對象（以身分編號記，座位打亂跟著人走），
    // 畫面跟該玩家一樣（含手牌、聽牌瞇牌），可聊天語音、不能出牌；看得到手牌不要報牌。
    spectator: false, // 自己是不是觀戰者（mode 仍是 guest）
    watchIdentity: 0, // 自己觀戰時看的身分編號
    spectators: [], // 房主/客人同步的觀戰名單 [{clientId,name,avatar,connected,watchIdentity}]
    joinAsSpectator: false, // 主畫面加入方式選擇：false 上場玩 / true 觀戰
    kickConfirm: null, // 待確認踢人 {identity, clientId, name}
    // 開局打亂座位後：identityOfGameSeat[遊戲座位]=身分編號，gameSeatOfIdentity[身分]=遊戲座位
    // 身分編號：連線=大廳座位序（房主0），單人=0自己/1-3 AI。聊天/語音/連線都靠身分對照，不會亂。
    identityOfGameSeat: [0, 1, 2, 3], gameSeatOfIdentity: [0, 1, 2, 3],
    diceTimer: null, diceRollTimer: null, dicePending: false, inMatch: false,
    guestSeat: null, lastHostSeen: 0, guestLastSeen: {},
    chatHistory: [], unread: 0, chatOpen: false, lastChatAt: 0,
    selectedTileIdx: -1, aiTimer: null, pingTimer: null,
    // 流暢度（20261219-18）：客人動作樂觀更新＋未確認重送、view 序號補同步、連線提示
    pendingAction: null, pendingTimer: null, actionSeq: 0, pendingOwnDiscardAnnounce: null,
    viewSeq: 0, lastViewSeq: -1, processedActions: {}, connectingShown: false,
    myAutoplay: false, autoplayNextTimer: null, // 代打（託管）：自己座位由電腦代打
    autoDraw: false, autoDrawTimer: null, autoDrawKey: null, // 自動摸牌（聽牌時）
    peek: { active: false, timer: null, key: null, tsumo: false, tile: null, revealing: false }, // 聽牌瞇牌動畫
    huAnim: { active: false, timer: null, key: null, doneKey: null, frozen: false },
    matchId: null, matchHuCounts: [0, 0, 0, 0], lastSettlementKey: null,
    recordSavedFor: null,
    huTest: false, // 胡牌測試局：大三元聽牌兩輪內自摸，不計戰績、不影響正式對局
    layoutTest: false, // 測試版面：固定牌況看畫面，不能出牌、不計戰績
    spectatorTest: false, // 觀戰測試局：本機 4 個 AI 對局，自己觀戰切換四家，不用連線、不計戰績
    infoSeat: null, infoMode: null, infoStartSeat: null, infoPrevClaim: false, // 資訊面板：座位/'all'＋'pool'(四家棄牌)/'melds'(四家門前牌)/'player'(牌背吃碰)
    discardHistory: [[], [], [], []], histKey: null, histPrevPools: null,
    musicOn: localStorage.getItem('catmj-music') !== '0',
    sfxOn: localStorage.getItem('catmj-sfx') !== '0',
    announceOn: localStorage.getItem('catmj-announce') !== '0', // 喊話打牌播報
    turnAnnounceOn: localStorage.getItem('catmj-announce-turn') !== '0', // 換誰打牌播報（各自記住）
    announceStyle: MJ.normalizeAnnounceStyle(localStorage.getItem('catmj-announce-style')), // 播報方式：name 名稱加動作 / tile 只喊牌名
    announceSpeed: MJ.normalizeAnnounceSpeed(localStorage.getItem('catmj-announce-speed')), // 喊話速度五格：xslow 很慢 / slow 慢 / medium 中（預設）/ fast 快 / xfast 很快
    discardPauseMs: MJ.normalizeDiscardPauseMs(localStorage.getItem('catmj-discard-pause')), // 每家打完停頓：不停/1秒（預設）/2秒/3秒，依房主設定全桌（單人依自己）
    hostDiscardPauseMs: null, // 客人/觀戰者看到的房主停頓秒數（只能看、不能改）
    // 每家打完停頓 gate（20261219-57）：不再等播報講完，停頓依房主
    // 設定全桌（單人依自己）；房主選不停就照原速。
    annGate: null, annGateSeq: 0, annGateTimer: null, annGateBroadcastAt: 0,
    clientAnnGate: null, clientAnnGateTimer: null, annStatusTimer: null, annStatusSig: '', annStatusAt: 0,
    pendingNextHand: false, pendingRematch: false,
    handSortOrder: MJ.normalizeHandSortOrder(localStorage.getItem('catmj-hand-sort')), // 手牌排列：萬子/餅子/條子/字牌順序，選單第一個拖拉或箭頭調整、記住
    zoomOn: localStorage.getItem('catmj-discard-zoom') !== '0',
    moneySettings: null, roomMoney: null, // 金額設定：底/一台（預設50/20），每人初始1000元
    voice: {
      on: false, muted: false, stream: null, rawStream: null, sid: null, peers: {},
      // 固定「自由聊天」：家人常誤點「切換按住說話」就以為不能講話，按鈕先藏起來（SHOW_PTT）
      mode: 'free',
      pttHeld: false,
      // 連線圖：大家回報的狀態、剛重接過的時間、收不到聲音自動重接的次數
      reports: {}, rebuildAt: {}, silentFix: {},
      // 回授保護：偵測尖叫自動降遠端音量/麥克風增益並短暫不收音
      micGainNode: null, micGain: 0.75, remoteVolume: 1,
      feedbackStreak: 0, feedbackGuardUntil: 0,
      speakingSelf: false, selfAnalyser: null, selfSource: null,
      helloTimer: null, levelTimer: null, watchdogTimer: null, note: '', uiSig: '', unlockBound: false, audioBlocked: false,
      scope: 'hall', // 語音範圍：hall 共同大廳＋等待房間 / room 開打後只跟同房講
      // 大廳語音預設打開：第一次進大廳請允許麥克風，成功後記住自動開；
      // 自己按「離開語音」這次就不再自動開，下次打開網頁又是預設開；
      // 只有麥克風被拒絕／不支援才一直記住，免得每次都跳錯誤。
      auto: localStorage.getItem('catmj-voice-blocked') !== '1', enabling: false,
      barExpanded: false // 橫向對局語音列平常縮起，點狀態小牌才展開（20261219-58）
    }
  };
  // 每家名牌上的固定顯示槽：喊牌（優先）與聊天泡泡，誰打牌/說話就顯示在誰的名牌上
  var seatOverlay = [0, 1, 2, 3].map(function () { return { callout: null, chat: null, timer: null }; });
  if (!state.clientId) {
    state.clientId = 'c' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem('catmj-client-id', state.clientId);
  }
  /* 連線中提示：網路/broker 卡住時大字顯示「連線中…」，不要像當機。
     pointer-events:none 不擋操作；恢復（收到 view/pong/連上）自動消失。 */
  function showConnecting(text) {
    var el = $('connecting-hint');
    if (!el) return;
    $('connecting-text').textContent = text || '連線中…';
    el.classList.remove('hidden');
    state.connectingShown = true;
  }
  function hideConnecting() {
    var el = $('connecting-hint');
    if (el) el.classList.add('hidden');
    state.connectingShown = false;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 2600);
  }

  /* ---------------- 金額設定：底／一台／初始資金 ----------------
     預設底 50 元、一台 20 元、每人初始資金 1000 元。
     單人由自己設定；連線由房主設定，大廳與開局同步給客人，客人不可改。 */
  function defaultMoney() {
    return { base: MJ.BASE, perTai: MJ.PER_TAI, startScore: MJ.START_SCORE };
  }
  function loadMoneySettings() {
    var m = MJ.normalizeMoneySettings({
      base: localStorage.getItem('catmj-money-base'),
      perTai: localStorage.getItem('catmj-money-per-tai')
    });
    // localStorage 沒存過時 getItem 回 null，normalize 會用預設 50/20
    return m.ok ? { base: m.base, perTai: m.perTai, startScore: m.startScore } : defaultMoney();
  }
  state.moneySettings = loadMoneySettings();
  state.roomMoney = state.moneySettings;
  function moneyText(money) {
    var m = MJ.normalizeMoneySettings(money || state.roomMoney || state.moneySettings);
    if (!m.ok) m = defaultMoney();
    return '底 ' + m.base + ' 元・一台 ' + m.perTai + ' 元・每人初始資金 ' + m.startScore + ' 元';
  }
  function setMoneyInputs(prefix, money) {
    var m = MJ.normalizeMoneySettings(money);
    if (!m.ok) m = defaultMoney();
    var baseEl = $(prefix + 'money-base'), perTaiEl = $(prefix + 'money-per-tai');
    if (baseEl) baseEl.value = m.base;
    if (perTaiEl) perTaiEl.value = m.perTai;
  }
  function showMoneyError(prefix, msg) {
    var el = $(prefix + 'money-error');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }
  // prefix: ''=主畫面、'lobby-'=大廳房主設定。錯誤時白話提示並聚焦該欄位。
  function readMoneySettings(prefix, focusOnError) {
    var baseEl = $(prefix + 'money-base'), perTaiEl = $(prefix + 'money-per-tai');
    var baseRaw = baseEl ? String(baseEl.value).trim() : '';
    var perTaiRaw = perTaiEl ? String(perTaiEl.value).trim() : '';
    var result;
    if (!/^\d+$/.test(baseRaw))
      result = { ok: false, error: '底要填 0 到 10000 的整數喔，例如 50', field: baseEl };
    else if (!/^\d+$/.test(perTaiRaw))
      result = { ok: false, error: '一台要填 1 到 1000 的整數喔，例如 20', field: perTaiEl };
    else {
      result = MJ.normalizeMoneySettings({ base: Number(baseRaw), perTai: Number(perTaiRaw) });
      if (!result.ok)
        result.field = result.error.indexOf('一台') === 0 ? perTaiEl : baseEl;
    }
    showMoneyError(prefix, result.ok ? '' : result.error);
    if (!result.ok && focusOnError && result.field) result.field.focus();
    return result;
  }
  function saveMoneySettings(money) {
    var m = MJ.normalizeMoneySettings(money);
    if (!m.ok) return null;
    var saved = { base: m.base, perTai: m.perTai, startScore: m.startScore };
    state.moneySettings = saved;
    localStorage.setItem('catmj-money-base', String(saved.base));
    localStorage.setItem('catmj-money-per-tai', String(saved.perTai));
    setMoneyInputs('', saved);
    setMoneyInputs('lobby-', saved);
    return saved;
  }
  function updateLobbyMoneyUI() {
    var summary = $('lobby-money-summary');
    if (summary) summary.textContent = moneyText(state.roomMoney);
    var hostBox = $('lobby-money-host');
    if (hostBox) hostBox.classList.toggle('hidden', state.mode !== 'host');
    if (state.mode === 'host') setMoneyInputs('lobby-', state.roomMoney);
  }
  function applyRoomMoney(money) {
    var m = MJ.normalizeMoneySettings(money);
    if (!m.ok) return;
    state.roomMoney = { base: m.base, perTai: m.perTai, startScore: m.startScore };
    updateLobbyMoneyUI();
  }
  function onMoneyInput(prefix) {
    var result = readMoneySettings(prefix, false);
    if (!result.ok) return;
    var saved = saveMoneySettings(result);
    state.roomMoney = saved;
    updateLobbyMoneyUI();
    if (prefix === 'lobby-' && state.mode === 'host') broadcastLobby();
  }

  /* ---------------- 比賽長度（一風/一圈）與電腦難度 ----------------
     一風 = 東圈四局、一圈 = 東南西北十六局；電腦簡單/普通（預設）/厲害。
     單人開局前在面板選；連線房主在等待房間選、同步給客人與大廳房間卡，
     開局後不能改（再來一場沿用）。選過記在自己手機，下次預選。 */
  state.matchRounds = MJ.normalizeRoundsTotal(localStorage.getItem('catmj-match-rounds'));
  state.aiLevel = MJ.normalizeAiLevel(localStorage.getItem('catmj-ai-level'));
  state.roomRounds = state.matchRounds; // 本房間設定（房主決定，客人看同步值）
  state.roomAiLevel = state.aiLevel;
  function matchSettingsText(rounds, aiLevel) {
    return '打' + MJ.roundsTotalLabel(rounds) + '・電腦' + MJ.aiLevelLabel(aiLevel);
  }
  function saveMatchSettings() {
    try {
      localStorage.setItem('catmj-match-rounds', String(state.matchRounds));
      localStorage.setItem('catmj-ai-level', state.aiLevel);
    } catch (e) {}
    var sel = $('match-length');
    if (sel) sel.value = String(state.matchRounds);
  }
  function updateMatchSettingsUI() {
    var summary = $('lobby-match-summary');
    if (summary) summary.textContent = matchSettingsText(state.roomRounds, state.roomAiLevel) +
      (state.mode === 'guest' ? '（房主設定）' : '');
    var hostBox = $('lobby-match-host');
    if (hostBox) hostBox.classList.toggle('hidden', state.mode !== 'host');
    Array.prototype.forEach.call(document.querySelectorAll('.match-rounds-btn'), function (b) {
      b.classList.toggle('selected', Number(b.dataset.rounds) === state.roomRounds);
      b.setAttribute('aria-pressed', Number(b.dataset.rounds) === state.roomRounds ? 'true' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.match-ai-btn'), function (b) {
      b.classList.toggle('selected', b.dataset.ai === state.roomAiLevel);
      b.setAttribute('aria-pressed', b.dataset.ai === state.roomAiLevel ? 'true' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.single-rounds-btn'), function (b) {
      b.classList.toggle('selected', Number(b.dataset.rounds) === state.matchRounds);
      b.setAttribute('aria-pressed', Number(b.dataset.rounds) === state.matchRounds ? 'true' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.single-ai-btn'), function (b) {
      b.classList.toggle('selected', b.dataset.ai === state.aiLevel);
      b.setAttribute('aria-pressed', b.dataset.ai === state.aiLevel ? 'true' : 'false');
    });
  }
  function applyRoomMatchSettings(rounds, aiLevel) {
    state.roomRounds = MJ.normalizeRoundsTotal(rounds);
    state.roomAiLevel = MJ.normalizeAiLevel(aiLevel);
    updateMatchSettingsUI();
  }
  function setRoomMatchSettings(rounds, aiLevel) { // 房主在等待房間選
    if (state.mode !== 'host') return;
    state.matchRounds = MJ.normalizeRoundsTotal(rounds);
    state.aiLevel = MJ.normalizeAiLevel(aiLevel);
    saveMatchSettings();
    applyRoomMatchSettings(state.matchRounds, state.aiLevel);
    broadcastLobby(); // 內含大廳房間廣告更新
    toast(matchSettingsText(state.roomRounds, state.roomAiLevel));
  }
  function openSingleSetup() {
    updateMatchSettingsUI();
    refreshSingleResumeUI();
    $('single-setup-overlay').classList.remove('hidden');
  }
  function closeSingleSetup() {
    $('single-setup-overlay').classList.add('hidden');
  }

  /* 單人續玩（-70）：每一步自動存 localStorage，關掉頁面回來可繼續上一局。
     存完整引擎狀態＋座位對照＋排行榜去重狀態；版本不符/壞掉就丟掉不還原。 */
  var SOLO_SAVE_KEY = 'catmj-solo-save-v70';
  function soloSaveClear() { try { localStorage.removeItem(SOLO_SAVE_KEY); } catch (e) {} }
  function soloSaveWrite() {
    if (state.mode !== 'single' || state.huTest || state.spectatorTest ||
        state.layoutTest || state.spectator || !state.inMatch || !state.game) return;
    if (/[?&]demo=/.test(location.search)) return;
    var g = state.game;
    if (g.phase === 'matchOver') { soloSaveClear(); return; }
    if (g.phase === 'idle') return; // 還在擲骰、沒發牌不存
    try {
      localStorage.setItem(SOLO_SAVE_KEY, JSON.stringify({
        v: 'v70-1', savedAt: Date.now(),
        summary: g.roundLabel() + '・第' + g.handNumber + '局・' +
          MJ.aiLevelLabel(g.aiLevel) + '電腦',
        game: JSON.parse(JSON.stringify(g)),
        mySeat: state.mySeat,
        identityOfGameSeat: state.identityOfGameSeat,
        gameSeatOfIdentity: state.gameSeatOfIdentity,
        matchId: state.matchId, matchHuCounts: state.matchHuCounts,
        lastSettlementKey: state.lastSettlementKey,
        lbSeatPlayers: state.lbSeatPlayers || null,
        lbHandSeq: state.lbHandSeq || 0,
        lbHandScored: state.lbHandScored || {},
        roomRounds: state.roomRounds, roomAiLevel: state.roomAiLevel,
        roomMoney: state.roomMoney, myAutoplay: !!state.myAutoplay
      }));
    } catch (e) {}
  }
  function soloSaveLoad() {
    try {
      var raw = localStorage.getItem(SOLO_SAVE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      var g = data && data.game;
      if (!data || data.v !== 'v70-1' || !g || !Array.isArray(g.players) ||
          g.players.length !== 4 || !Array.isArray(g.wall) ||
          ['discard', 'claim', 'robkong', 'over'].indexOf(g.phase) < 0 ||
          g.players.some(function (p) { return !p || !Array.isArray(p.hand) || !Array.isArray(p.melds); })) {
        soloSaveClear(); return null;
      }
      MJ.renameOldAI(g.players); MJ.renameOldAI(data.lbSeatPlayers);
      return data;
    } catch (e) { soloSaveClear(); return null; }
  }
  function refreshSingleResumeUI() {
    var btn = $('btn-single-resume'), note = $('single-resume-note');
    if (!btn || !note) return;
    var data = soloSaveLoad();
    btn.classList.toggle('hidden', !data);
    note.classList.toggle('hidden', !data);
    if (data) {
      btn.textContent = '▶ 繼續上一局（' + data.summary + '）';
      note.textContent = '按下面「開始打牌」會開始新的一場，上一局就不見了喔。';
    }
  }
  function resumeSingle() {
    var data = soloSaveLoad();
    if (!data) { toast('上一局的紀錄不見了，開始新的一場吧'); refreshSingleResumeUI(); return; }
    ensureAudio(); sfx('click');
    stopVoice(true); state.voice.scope = 'hall';
    resetAnnouncer(); cancelPeek(); state.peek.key = null; cancelHuAnimation();
    clearTimeout(state.aiTimer); clearTimeout(state.autoplayNextTimer);
    state.mode = 'single'; state.spectator = false; state.spectatorTest = false;
    state.huTest = false; state.layoutTest = false; state.spectators = [];
    state.hostDiscardPauseMs = null; refreshDiscardPause();
    state.identityOfGameSeat = data.identityOfGameSeat || [0, 1, 2, 3];
    state.gameSeatOfIdentity = data.gameSeatOfIdentity || [0, 1, 2, 3];
    state.mySeat = data.mySeat || 0;
    state.matchId = data.matchId; state.matchHuCounts = data.matchHuCounts || [0, 0, 0, 0];
    state.lastSettlementKey = data.lastSettlementKey || null;
    state.recordSavedFor = null; state.huAnim.doneKey = null;
    state.lbSeatPlayers = data.lbSeatPlayers;
    state.lbHandSeq = data.lbHandSeq || 0;
    state.lbHandScored = data.lbHandScored || {};
    state.lbLastScoredSettlement = null;
    state.roomRounds = MJ.normalizeRoundsTotal(data.roomRounds);
    state.roomAiLevel = MJ.normalizeAiLevel(data.roomAiLevel);
    state.roomMoney = data.roomMoney || state.moneySettings;
    state.myAutoplay = !!data.myAutoplay;
    state.chatHistory = []; $('chat-history').innerHTML = '';
    var g = new MJ.Game({
      players: data.game.players, roundsTotal: data.game.roundsTotal,
      aiLevel: data.game.aiLevel, money: data.game.money
    });
    Object.assign(g, data.game); // rng 函數不在存檔裡，保留新建的 Math.random
    state.game = g;
    // 存檔時結算已計過排行榜，標記避免續玩重複計分
    if (g.settlement) state.lbLastScoredSettlement = g.settlement;
    state.dicePending = false; state.inMatch = true;
    state.pendingFirstHand = false; state.pendingNextHand = false; state.pendingRematch = false;
    state.selectedTileIdx = -1;
    closeSingleSetup();
    hideDiceOverlay();
    afterStateChange({ newAnnGate: true });
    pumpAI();
    toast('繼續上一局：' + data.summary);
  }

  /* ---------------- 語音模式：房主選音質/平衡/速度，同步全房 ----------------
     音質優先：瀏覽器預設參數，無雜音但緩衝大、延遲較高。
     平衡（預設）：音質不壓，播放緩衝壓到約 120ms，延遲明顯變小。
     速度優先：小播放緩衝＋Opus 小封包，延遲最低但可能雜音。
     房主選過的模式記住沿用。 */
  state.voiceQuality = MJ.normalizeVoiceQuality(localStorage.getItem('catmj-voice-quality'));
  state.roomVoiceQuality = state.voiceQuality;
  function voiceQualityText(mode) {
    var m = MJ.normalizeVoiceQuality(mode);
    return m === 'speed' ? '語音模式：速度優先（低延遲・可能雜音）'
      : m === 'balance' ? '語音模式：平衡（音質好・延遲小）'
      : '語音模式：音質優先（無雜音）';
  }
  function updateLobbyVoiceUI() {
    var summary = $('lobby-voice-summary');
    if (summary) summary.textContent = voiceQualityText(state.roomVoiceQuality) +
      (state.mode === 'guest' ? '（房主設定）' : '');
    var hostBox = $('lobby-voice-host');
    if (hostBox) hostBox.classList.toggle('hidden', state.mode !== 'host');
    ['quality', 'balance', 'speed'].forEach(function (m) {
      var btn = $('vq-' + m);
      if (btn) btn.classList.toggle('selected', state.roomVoiceQuality === m);
    });
  }
  function applyVoiceQualityToReceivers() {
    // 播放緩衝即時套用；Opus 參數下次建立連線（重新開啟語音）時套用
    Object.keys(state.voice.peers).forEach(function (id) {
      var pc = state.voice.peers[id].pc;
      if (!pc || !pc.getReceivers) return;
      pc.getReceivers().forEach(function (r) { setReceiverBuffer(r); });
    });
  }
  function setReceiverBuffer(receiver) {
    try {
      if (!receiver) return;
      var bufMs = MJ.voiceBufferMs(state.roomVoiceQuality);
      if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = bufMs;
      if ('playoutDelayHint' in receiver)
        receiver.playoutDelayHint = bufMs == null ? null : bufMs / 1000;
    } catch (e) {}
  }
  function applyRoomVoiceQuality(mode) {
    var m = MJ.normalizeVoiceQuality(mode);
    if (m === state.roomVoiceQuality) { updateLobbyVoiceUI(); return; }
    state.roomVoiceQuality = m;
    updateLobbyVoiceUI();
    applyVoiceQualityToReceivers();
  }
  function setVoiceQuality(mode) { // 房主在大廳選
    if (state.mode !== 'host') return;
    var m = MJ.normalizeVoiceQuality(mode);
    state.voiceQuality = m;
    try { localStorage.setItem('catmj-voice-quality', m); } catch (e) {}
    applyRoomVoiceQuality(m);
    broadcastLobby();
    toast(m === 'speed' ? '語音改速度優先（可能有雜音）'
      : m === 'balance' ? '語音改平衡模式（音質好、延遲小）' : '語音改音質優先（無雜音）');
  }

  /* ---------------- 聲音：音樂、音效、聲音狀態都在 sound.js ----------------
     這裡只對接；要改音樂或音效請改 sound.js。 */
  var SND = window.MJSound;
  SND.init(state, { toast: toast, refreshToggles: refreshToggles });
  /* 舊 iPad 卡住時記下是哪一段最久，點大廳版號看得到（只在舊 iPad 記） */
  var slowest = {};
  function watchSlow(name, fn) {
    if (!window.__oldIpad) return fn;
    return function () {
      var t = performance.now();
      try { return fn.apply(this, arguments); }
      finally { t = Math.round(performance.now() - t); if (t > (slowest[name] || 0)) slowest[name] = t; }
    };
  }
  function startSlowWatch() {
    if (!window.__oldIpad) return;
    render = watchSlow('重畫', render); layoutTable = watchSlow('排版', layoutTable);
    soloSaveWrite = watchSlow('存檔', soloSaveWrite); MJ.stepAI = watchSlow('電腦', MJ.stepAI);
    ensureAudio = watchSlow('喇叭', ensureAudio); sfx = watchSlow('音效', sfx);
    try {
      var sy = window.speechSynthesis;
      ['speak', 'cancel', 'getVoices', 'resume'].forEach(function (k) { if (sy && sy[k]) sy[k] = watchSlow('唸牌', sy[k]); });
    } catch (e) {}
    var last = performance.now();
    setInterval(function () { // 整個畫面停住多久（不管是誰造成的）
      var now = performance.now(), gap = Math.round(now - last - 200);
      last = now;
      if (gap > (slowest['卡住'] || 0) && gap < 20000 && !document.hidden && state.screen === 'game') slowest['卡住'] = gap;
    }, 200);
    document.addEventListener('visibilitychange', function () { last = performance.now() + 1000; });
  }
  var ensureAudio = SND.ensureAudio,
    sfx = SND.sfx,
    startBGM = SND.startBGM,
    updateAudioStatus = SND.updateAudioStatus,
    testSound = SND.testSound,
    setAudioSessionType = SND.setAudioSessionType,
    duckBGM = SND.duckBGM,
    toggleMusic = SND.toggleMusic,
    toggleSfx = SND.toggleSfx,
    makeAnalyser = SND.makeAnalyser;
  window.__audioDebug = SND.debug;

  /* ---------------- 喊牌播報都在 announcer.js ----------------
     這裡只對接；要改怎麼唸、開關、喊話方式或速度請改 announcer.js。
     「每家打完停頓」跟連線有關，留在本檔。 */
  var ANN = window.MJAnnouncer;
  ANN.init(state, { refreshToggles: refreshToggles, onChange: notifyAnnouncerChanged });
  var spokenTileName = ANN.spokenTileName,
    speechSupported = ANN.speechSupported,
    startSpeechKeepAlive = ANN.startSpeechKeepAlive,
    announcerBusy = ANN.announcerBusy,
    announcerBehind = ANN.announcerBehind,
    announcerRemainingMs = ANN.announcerRemainingMs,
    speak = ANN.speak,
    speakAction = ANN.speakAction,
    stopSpeech = ANN.stopSpeech,
    unlockSpeech = ANN.unlockSpeech,
    suppressAnnounceForPeek = ANN.suppressAnnounceForPeek,
    toggleAnnounce = ANN.toggleAnnounce,
    toggleTurnAnnounce = ANN.toggleTurnAnnounce,
    refreshAnnounceStyle = ANN.refreshAnnounceStyle,
    setAnnounceStyle = ANN.setAnnounceStyle,
    refreshAnnounceSpeed = ANN.refreshAnnounceSpeed,
    setAnnounceSpeed = ANN.setAnnounceSpeed;

  /* ---------------- 排行榜、戰績、中途離開扣分都在 leaderboard.js ----------------
     這裡只對接；要改積分、頭銜或榜單畫面請改 leaderboard.js（計分公式在 engine.js）。 */
  var LB = window.MJLeaderboard;
  LB.init(state, { esc: esc, avatarSVG: avatarSVG, currentName: currentName });
  var saveRecords = LB.saveRecords,
    loadLeaderboard = LB.loadLeaderboard,
    saveLeaderboard = LB.saveLeaderboard,
    renderLeaderboard = LB.renderLeaderboard,
    openLeaderboard = LB.openLeaderboard,
    closeLeaderboard = LB.closeLeaderboard,
    lbMatches = LB.lbMatches,
    lbFetch = LB.lbFetch,
    lbSubmit = LB.lbSubmit,
    lbSubmitLeave = LB.lbSubmitLeave,
    confirmLeavePenalty = LB.confirmLeavePenalty,
    closeLeaveConfirm = LB.closeLeaveConfirm,
    lbMyName = LB.lbMyName,
    lbPromoWatch = LB.lbPromoWatch,
    showLbPromo = LB.showLbPromo,
    renderLb = LB.renderLb,
    bindLbUI = LB.bindLbUI,
    lbScoreMahjongHand = LB.lbScoreMahjongHand,
    lbSeatBecameHuman = LB.lbSeatBecameHuman,
    recordMatch = LB.recordMatch,
    renderRecords = LB.renderRecords,
    openRecords = LB.openRecords,
    closeRecords = LB.closeRecords;

  /* ---------------- 共同大廳都在 hall.js ----------------
     這裡只對接；要改大廳畫面、房間清單、大廳聊天請改 hall.js。
     大廳語音跟房間語音是同一套，留在本檔。 */
  var HALL = window.MJHall;
  HALL.init(state, {
    currentName: currentName, saveNickname: saveNickname, syncNameInputs: syncNameInputs,
    resetVoiceMode: resetVoiceMode, showScreen: showScreen, mqttConnect: mqttConnect,
    ensureSubscriptions: ensureSubscriptions, maybeAutoEnableHallVoice: maybeAutoEnableHallVoice,
    toast: toast, mqttPublish: mqttPublish, stickerById: stickerById, appendChat: appendChat,
    avatarSVG: avatarSVG, esc: esc, updateVoiceUI: updateVoiceUI,
    matchSettingsText: matchSettingsText, startHost: startHost, startGuest: startGuest,
    cancelJoinSearch: cancelJoinSearch, openSingleSetup: openSingleSetup,
    openTestMenu: openTestMenu, refreshToggles: refreshToggles, stopVoice: stopVoice
  });
  HALL.randomToken = function () { return randomToken(); };
  var topicHallPresence = HALL.topicHallPresence, topicHallRooms = HALL.topicHallRooms,
    topicHallChat = HALL.topicHallChat, topicHallVoice = HALL.topicHallVoice,
    topicPhoto = HALL.topicPhoto, setHallView = HALL.setHallView, enterHall = HALL.enterHall,
    startHallTimer = HALL.startHallTimer, publishHallPresence = HALL.publishHallPresence,
    publishHallRoomAd = HALL.publishHallRoomAd,
    publishHallRoomClosed = HALL.publishHallRoomClosed, hallChatOn = HALL.hallChatOn,
    chatSeen = HALL.chatSeen, publishHallChat = HALL.publishHallChat, pruneHall = HALL.pruneHall,
    hallOnMessage = HALL.hallOnMessage, renderHall = HALL.renderHall,
    closeHallMenu = HALL.closeHallMenu;

  /* ---------- 背景省電（-71）----------
     縮到背景：停 BGM 排程、非必要計時器（大廳刷新/播報喚醒/音訊看門狗/
     升階慶祝檢查）、單人 AI 暫停、播報佇列清空；語音沒開才 suspend
     AudioContext。語音通話中完全不碰麥克風/WebRTC/音訊工作階段。
     連線房間不斷線：客人 ping、房主看門狗與房間廣告照常（房主背景時
     房間還在清單上、客人不會被誤判離線），MQTT 連線保持。
     回前景：全部恢復＋大廳刷新＋單人 AI 續打。 */
  var powerSaveOn = false;
  function enterPowerSave() {
    if (powerSaveOn) return;
    powerSaveOn = true;
    tellHidden(true);
    SND.pause();
    ANN.stopKeepAlive();
    LB.pausePromo(); // 慶祝佇列保留，回前景再跳
    var isHost = state.mode === 'host' || (window.Big2 && window.Big2.isHost && window.Big2.isHost());
    if (!isHost && state.hallTimer) { clearInterval(state.hallTimer); state.hallTimer = null; }
    if (state.mode === 'single' || state.spectatorTest) clearTimeout(state.aiTimer);
    if (window.Big2 && window.Big2.powerSave) window.Big2.powerSave(true);
    // 播報不要在背景繼續唸：停掉正在唸的、清掉排隊（回來唸舊的沒意義）
    try {
      if (speechSupported()) window.speechSynthesis.cancel();
      ANN.clearForBackground();
    } catch (e) {}
    SND.suspendIfNoVoice();
  }
  function exitPowerSave() {
    if (!powerSaveOn) return;
    powerSaveOn = false;
    tellHidden(false);
    SND.unpause();
    if (typeof startSpeechKeepAlive === 'function') startSpeechKeepAlive();
    lbPromoWatch();
    if (state.hallJoined) {
      startHallTimer();
      publishHallPresence();
      if (state.mode === 'host' || (window.Big2 && window.Big2.isHost())) publishHallRoomAd();
      pruneHall();
      if (state.screen === 'hall') renderHall();
    }
    startBGM(true); // 沒開音樂或還沒有聲音時會自己略過
    if (state.mode === 'single' || state.spectatorTest) pumpAI();
    if (window.Big2 && window.Big2.powerSave) window.Big2.powerSave(false);
    // 客人回前景主動要求房主補送最新畫面（背景期間漏掉的 view）
    if (state.mode === 'guest' && state.inMatch) {
      mqttPublish(topicToHost(), { type: 'resync', clientId: state.clientId });
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) enterPowerSave(); else exitPowerSave();
  });
  window.addEventListener('pagehide', enterPowerSave);
  window.addEventListener('pageshow', function () { if (!document.hidden) exitPowerSave(); });
  window.__powerSaveDebug = function () {
    var snd = SND.debug();
    return { on: powerSaveOn, bgm: snd.bgmTimer, audioWatchdog: snd.watchdog,
      annResume: ANN.keepAliveOn(),
      hall: !!state.hallTimer, acState: snd.state,
      voiceOn: !!(state.voice && state.voice.on) };
  };
  function refreshToggles() {
    [['toggle-music', state.musicOn, '音樂'], ['toggle-music-home', state.musicOn, '音樂'], ['toggle-music-hall', state.musicOn, '音樂'],
     ['toggle-sfx', state.sfxOn, '音效'], ['toggle-sfx-home', state.sfxOn, '音效'], ['toggle-sfx-hall', state.sfxOn, '音效'],
     ['toggle-turn-announce', state.turnAnnounceOn, '換誰打牌播報'], ['toggle-turn-announce-hall', state.turnAnnounceOn, '換誰打牌播報'],
     ['toggle-announce', state.announceOn, '喊話打牌播報'], ['toggle-announce-home', state.announceOn, '喊話打牌播報'], ['toggle-announce-hall', state.announceOn, '喊話打牌播報'],
     ['toggle-zoom', state.zoomOn, '出牌特寫'], ['toggle-zoom-home', state.zoomOn, '出牌特寫'], ['toggle-zoom-hall', state.zoomOn, '出牌特寫']].forEach(function (x) {
      var el = $(x[0]); if (!el) return;
      el.textContent = x[2] + '：' + (x[1] ? '開' : '關');
      el.classList.toggle('off', !x[1]);
    });
    if (typeof refreshAnnounceStyle === 'function') refreshAnnounceStyle();
    if (typeof refreshAnnounceSpeed === 'function') refreshAnnounceSpeed();
    if (typeof refreshHandSort === 'function') refreshHandSort();
  }
  /* 畫面方向（-73）：跟隨手機/固定直向/固定橫向，每支手機自己記住。
     固定方向跟目前擺法不合就全屏提示請轉手機，擺好自動消失；
     不做旋轉/縮放版面。 */
  var ORIENTATION_KEY = 'catmj-orientation';
  function orientationSetting() {
    var v = null;
    try { v = localStorage.getItem(ORIENTATION_KEY); } catch (e) {}
    return (v === 'portrait' || v === 'landscape') ? v : 'auto';
  }
  function applyOrientation() {
    var setting = orientationSetting();
    document.querySelectorAll('.orientation-btn').forEach(function (b) {
      b.setAttribute('aria-pressed',
        b.dataset.orientation === setting ? 'true' : 'false');
    });
    var overlay = $('orientation-overlay');
    if (!overlay) return;
    var isLandscape = window.innerWidth > window.innerHeight;
    var mismatch = (setting === 'landscape' && !isLandscape) ||
      (setting === 'portrait' && isLandscape);
    if (mismatch) {
      $('orientation-text').textContent =
        setting === 'landscape' ? '請把手機擺橫的' : '請把手機擺直的';
      $('orientation-icon').textContent = '📱';
      overlay.classList.remove('hidden');
    } else {
      overlay.classList.add('hidden');
    }
  }
  function setOrientation(v) {
    try { localStorage.setItem(ORIENTATION_KEY, v); } catch (e) {}
    ensureAudio(); sfx('click');
    applyOrientation();
  }
  window.addEventListener('resize', applyOrientation);
  window.addEventListener('orientationchange', function () {
    setTimeout(applyOrientation, 60);
  });
  /* ---------------- 出牌放大特寫（老人家看清誰打什麼） ----------------
     任何人打牌，中央顯示大牌＋「XX 打出」，時間見 discardZoomMs。
     同時只顯示一張；顯示中又有人打牌，只保留最新一張排隊，不積壓、不亂序。
     特寫 pointer-events:none，吃碰槓胡按鈕同時出現且可點；有人吃碰槓胡就提前結束。 */
  /* 特寫多久＝下一家等多久：照「每家打完停頓」的設定；自己開代打沒有要看牌，更短 */
  function discardZoomMs() {
    if (state.myAutoplay) return 700;
    var p = state.mode === 'guest' && state.hostDiscardPauseMs != null ? state.hostDiscardPauseMs : state.discardPauseMs;
    return p >= 2000 ? p : p >= 1000 ? 1200 : 800;
  }
  var discardZoom = { current: null, pending: null, timer: null };
  function renderDiscardZoom() {
    var el = $('discard-zoom');
    if (!el) return;
    var z = discardZoom.current;
    if (!z || !state.zoomOn) {
      el.classList.add('hidden');
      el.removeAttribute('data-seat'); el.removeAttribute('data-tile');
      return;
    }
    el.innerHTML = '<div class="discard-zoom-label">' + esc(z.name) + ' 打出</div>' +
      '<div class="tile sz-zoom">' + tileFace(z.tile) + '</div>';
    el.setAttribute('data-seat', z.seat);
    el.setAttribute('data-tile', z.tile);
    el.classList.remove('hidden');
    // 重播彈出動畫（同一元素換內容時）
    el.classList.remove('zoom-pop'); void el.offsetWidth; el.classList.add('zoom-pop');
  }
  function scheduleDiscardZoom() {
    clearTimeout(discardZoom.timer);
    if (!discardZoom.current) return;
    discardZoom.timer = setTimeout(function () {
      discardZoom.current = discardZoom.pending;
      discardZoom.pending = null;
      if (discardZoom.current) discardZoom.current.until = Date.now() + discardZoomMs();
      renderDiscardZoom();
      scheduleDiscardZoom();
    }, Math.max(30, discardZoom.current.until - Date.now()));
  }
  function showDiscardZoom(seat, tile, name) {
    if (!state.zoomOn) return;
    var item = { seat: seat, tile: tile, name: name || '', until: 0 };
    if (discardZoom.current && discardZoom.current.until > Date.now()) {
      discardZoom.pending = item; // 只留最新一張，不積壓
      return;
    }
    item.until = Date.now() + discardZoomMs();
    discardZoom.current = item;
    renderDiscardZoom();
    scheduleDiscardZoom();
  }
  function hideDiscardZoom() {
    clearTimeout(discardZoom.timer);
    discardZoom.current = null; discardZoom.pending = null;
    renderDiscardZoom();
  }
  function discardZoomRemaining() {
    if (!state.zoomOn || !discardZoom.current) return 0;
    var remain = discardZoom.current.until - Date.now();
    if (discardZoom.pending) remain += discardZoomMs();
    return Math.max(0, remain);
  }
  function toggleZoom() {
    state.zoomOn = !state.zoomOn;
    localStorage.setItem('catmj-discard-zoom', state.zoomOn ? '1' : '0');
    if (!state.zoomOn) hideDiscardZoom();
    refreshToggles();
    if (state.game && state.mode !== 'guest') pumpAI(); // 關閉後 AI 不必再等特寫
  }


  /* ---------- 每家打完停頓 gate（20261219-57） ----------
     平常不等播報講完；只有某支手機的喊牌落後超過一句時，下一個動作
     才等語音追上（最多 3 秒，見 laggingClients，61 起）。
     停頓依房主設定全桌（不停/1/2/3 秒，預設 1 秒），單人依自己：
     每家打完一張牌，全桌先停房主設定的秒數才換下一個動作（吃碰
     回應、下一家出牌、電腦與代打都一樣）；客人與觀戰者自己的設定
     不影響這桌（他們單人或自己開房時才用）。房主選不停就完全不擋，
     照原來速度一直往下打。播報照常依序唸，只是唸歸唸、打歸打。 */
  function gateActorSeats() {
    var g = state.game;
    if (!g || state.dicePending) return [];
    if (g.phase === 'discard') return [g.current];
    if (g.phase === 'claim' || g.phase === 'robkong')
      return Object.keys(g.claimOptions).map(Number)
        .filter(function (seat) { return !g.claimResponses[seat]; });
    return [];
  }
  function createAnnGate(opts) {
    if (state.mode === 'guest') return null;
    clearTimeout(state.annGateTimer); state.annGateTimer = null;
    var now = Date.now();
    var pauseMs = opts && opts.pauseAfterDiscard ? state.discardPauseMs : 0;
    state.annGate = {
      id: 'g' + (++state.annGateSeq) + '-' + now.toString(36),
      createdAt: now, startedAt: now, pauseMs: pauseMs,
      pauseAfterDiscard: !!(opts && opts.pauseAfterDiscard),
      pauseUntil: now + pauseMs,
      lastAnyWaiting: null, lastBroadcastAt: 0
    };
    scheduleAnnGateCheck();
    return state.annGate;
  }
  function gatePauseRemainingMs() {
    var gate = state.annGate;
    if (!gate) return 0;
    return Math.max(0, (gate.pauseUntil || 0) - Date.now());
  }
  /* 落後才等（61）：有人的手機喊牌落後超過一句（2 句以上沒唸完），
     下一個動作先等語音追上；平常不等。落後的人自己要打牌時不擋自己。
     每個動作最多多等 3 秒；等到逾時的手機先不算，追上後才再算。
     超過 2.5 秒沒回報（斷線、切到背景）也不算；房主選「不停」就完全不等。 */
  var ANN_LAG_MAX_MS = 3000, ANN_LAG_FRESH_MS = 2500;
  var annLagStuck = {};
  function laggingClients() {
    if (state.mode === 'guest' || !state.discardPauseMs) return [];
    var now = Date.now(), list = [];
    if (announcerBehind() >= 2)
      list.push({ key: 'self', seat: state.spectatorTest ? -1 : state.mySeat });
    else delete annLagStuck.self;
    if (state.mode === 'host') state.lobbySeats.forEach(function (s, identity) {
      if (s && identity !== 0 && s.connected && !s.converted && s.annBehind >= 2 &&
          now - (s.annBehindAt || 0) < ANN_LAG_FRESH_MS)
        list.push({ key: s.clientId, seat: gameSeatOfIdentity(identity) });
    });
    return list.filter(function (x) { return !annLagStuck[x.key]; });
  }
  function lagBlocksSeat(seat) {
    return laggingClients().some(function (x) { return x.seat !== seat; });
  }
  function lagDeadlineRemainingMs() {
    var gate = state.annGate;
    return gate ? Math.max(0, (gate.pauseUntil || 0) + ANN_LAG_MAX_MS - Date.now()) : 0;
  }
  function actorPauseRemainingMs(seat) {
    if (gateActorSeats().indexOf(seat) < 0) return 0;
    return lagBlocksSeat(seat) ? lagDeadlineRemainingMs() : gatePauseRemainingMs();
  }
  function annGateLagging() {
    if (state.mode === 'guest') return !!(state.clientAnnGate && state.clientAnnGate.lag);
    return gateActorSeats().some(lagBlocksSeat) && lagDeadlineRemainingMs() > 0;
  }
  function annGatePauseRemainingMs() { return gatePauseRemainingMs(); }
  function annGateAnyWaiting() {
    if (state.mode === 'guest')
      return !!(state.clientAnnGate && state.clientAnnGate.anyWaiting);
    return gateActorSeats().some(function (seat) { return actorPauseRemainingMs(seat) > 0; });
  }
  function annGateWaiting() {
    var g = state.game;
    if (!g) return [];
    return gateActorSeats().filter(function (seat) {
      return actorPauseRemainingMs(seat) > 0;
    }).map(function (seat) { return g.players[seat].name; });
  }
  function annGateInfoForSeat(seat) {
    var gate = state.annGate;
    if (!gate) return { id: null, open: true, waiting: [], remainingMs: 0,
      pauseMs: state.discardPauseMs, pauseRemainingMs: 0, anyWaiting: false };
    var remain = Math.max(gatePauseRemainingMs(), actorPauseRemainingMs(seat));
    return { id: gate.id, open: actorPauseRemainingMs(seat) <= 0, lag: annGateLagging(),
      waiting: annGateWaiting(), remainingMs: Math.round(remain),
      pauseMs: state.discardPauseMs, pauseRemainingMs: Math.round(remain),
      anyWaiting: annGateAnyWaiting(), actorSeats: gateActorSeats(), takeNow: true };
  }
  function annGateInfo() { return annGateInfoForSeat(state.mySeat); }
  function broadcastAnnGate(force) {
    if (state.mode !== 'host') return;
    var now = Date.now();
    if (state.annGate) {
      if (!force && now - state.annGate.lastBroadcastAt < 300) return;
      state.annGate.lastBroadcastAt = now;
    }
    state.lobbySeats.forEach(function (seat, identity) {
      if (seat && identity !== 0 && !seat.converted)
        mqttPublish(topicGuest(seat.clientId),
          { type: 'ann-gate', gate: annGateInfoForSeat(gameSeatOfIdentity(identity)) }, 0);
    });
    state.spectators.forEach(function (x) {
      mqttPublish(topicGuest(x.clientId),
        { type: 'ann-gate', gate: annGateInfoForSeat(gameSeatOfIdentity(x.watchIdentity)) }, 0);
    });
  }
  function scheduleAnnGateCheck() {
    clearTimeout(state.annGateTimer); state.annGateTimer = null;
    var gate = state.annGate;
    if (!gate) return;
    var wait = gatePauseRemainingMs();
    if (laggingClients().length) // 語音落後中：定時複查，回報中斷也會放行
      wait = wait > 0 ? Math.min(wait, 500) : Math.min(lagDeadlineRemainingMs(), 500);
    else if (wait <= 0) return;
    state.annGateTimer = setTimeout(function () {
      if (state.annGate === gate) evaluateAnnGate();
    }, wait + 60);
  }
  function evaluateAnnGate(justRendered) { // justRendered：剛剛才整桌畫過，不用再畫一次
    var gate = state.annGate;
    if (!gate) return true;
    if (lagDeadlineRemainingMs() <= 0)
      laggingClients().forEach(function (x) { annLagStuck[x.key] = true; });
    var anyWaiting = annGateAnyWaiting();
    // 每個座位能不能動作、是停頓還是等語音，有變才廣播重畫
    var waitKey = (annGateLagging() ? 'lag:' : 'pause:') + gateActorSeats().map(function (seat) {
      return actorPauseRemainingMs(seat) > 0 ? seat : '-';
    }).join(',');
    if (gate.lastAnyWaiting !== waitKey) {
      gate.lastAnyWaiting = waitKey;
      broadcastAnnGate(true);
      if (state.view && !justRendered) render();
      pumpAI();
    }
    scheduleAnnGateCheck();
    return !anyWaiting;
  }
  function addAnnGateClient(clientId, supported) {
    if (state.annGate) { broadcastAnnGate(true); evaluateAnnGate(); }
  }
  function removeAnnGateClient(clientId) {
    if (state.annGate) { broadcastAnnGate(true); evaluateAnnGate(); }
  }
  function recordAnnStatus(clientId, msg) {
    if (!msg || !clientId) return;
    // 客人停頓設定只記著（他單人/開房時用），不影響這桌；這桌看房主。
    var pauseMs = MJ.normalizeDiscardPauseMs(msg.discardPauseMs);
    var known = false;
    state.lobbySeats.forEach(function (seat) {
      if (seat && seat.clientId === clientId) {
        known = true; seat.annPauseMs = pauseMs;
        if (msg.behind != null) {
          seat.annBehind = Math.max(0, Number(msg.behind) || 0);
          seat.annBehindAt = Date.now();
          if (seat.annBehind < 2) delete annLagStuck[clientId];
        }
      }
    });
    state.spectators.forEach(function (x) {
      if (x.clientId === clientId) { known = true; x.annPauseMs = pauseMs; }
    });
    if (known) state.guestLastSeen[clientId] = Date.now();
    if (msg.behind != null && state.annGate) evaluateAnnGate();
    // msg.busy 只剩相容舊版回報用：只看落後幾句，正常在唸不擋動作。
  }
  function annGateOpenForAction(seat) {
    // 看房主設定的打完停頓，以及有沒有人的語音落後超過一句。
    if (state.mode === 'guest') {
      var info = state.clientAnnGate;
      if (!info || info.open) return true;
      var left = Number(info.pauseRemainingMs) || 0;
      return Date.now() - (info.receivedAt || 0) >= left;
    }
    return actorPauseRemainingMs(seat == null ? state.mySeat : seat) <= 0;
  }
  function annGateWaitingText() {
    return annGateLagging() ? '等語音唸完' : '每家打完停一下';
  }
  function sendAnnStatus(force, qos) {
    if (state.mode !== 'guest' || !state.token) return;
    var gateId = state.clientAnnGate ? state.clientAnnGate.id : null;
    var busy = announcerBusy();
    var behind = announcerBehind();
    var sig = gateId + '|' + busy + '|' + behind + '|' + state.announceSpeed + '|' +
      state.discardPauseMs + '|' + state.announceOn + '|' + state.turnAnnounceOn;
    if (!force && sig === state.annStatusSig &&
        Date.now() - state.annStatusAt < 700) return;
    state.annStatusSig = sig; state.annStatusAt = Date.now();
    mqttPublish(topicToHost(), {
      type: 'ann-status', clientId: state.clientId, gateId: gateId,
      busy: busy, behind: behind, remainingMs: Math.round(announcerRemainingMs()),
      speed: state.announceSpeed, discardPauseMs: state.discardPauseMs,
      announceOn: state.announceOn,
      turnAnnounceOn: state.turnAnnounceOn, annSync: true
    }, qos == null ? 1 : qos);
  }
  function setClientAnnGate(info) {
    if (!info) return;
    var changed = !state.clientAnnGate || state.clientAnnGate.id !== info.id ||
      state.clientAnnGate.open !== info.open;
    info.receivedAt = Date.now();
    state.clientAnnGate = info;
    if (info.pauseMs != null) {
      state.hostDiscardPauseMs = MJ.normalizeDiscardPauseMs(info.pauseMs);
      refreshDiscardPause();
    }
    if (changed) state.annStatusSig = '';
    sendAnnStatus(true);
    if (changed && state.view) render();
    // 停頓到時自己重畫把按鈕放行（房主廣播晚到也不卡住畫面）
    clearTimeout(state.clientAnnGateTimer);
    if (!info.open && (Number(info.pauseRemainingMs) || 0) > 0) {
      state.clientAnnGateTimer = setTimeout(function () {
        if (state.view) render();
      }, Number(info.pauseRemainingMs) + 60);
    }
  }
  // 播報狀態有變（announcer.js 會呼叫）：客人回報房主，房主／單人重算停頓
  var annLagging = false;
  function notifyAnnouncerChanged() {
    var busy = announcerBusy();
    if (state.mode === 'guest') {
      sendAnnStatus(false);
      if (busy && !state.annStatusTimer) {
        state.annStatusTimer = setInterval(function () {
          if (!announcerBusy()) {
            clearInterval(state.annStatusTimer); state.annStatusTimer = null;
            sendAnnStatus(true);
          } else sendAnnStatus(true, 0);
        }, 800);
      } else if (!busy && state.annStatusTimer) {
        clearInterval(state.annStatusTimer); state.annStatusTimer = null;
        sendAnnStatus(true);
      }
    }
    // 房主／單人自己的手機：只有「落後超過一句」的狀態變了才重算放行。
    // 用 setTimeout 避開正在 render 的流程。
    if (state.mode !== 'guest') {
      var lagNow = announcerBehind() >= 2;
      if (lagNow !== annLagging) {
        annLagging = lagNow;
        setTimeout(function () { if (state.annGate) evaluateAnnGate(); }, 0);
      }
    }
  }
  // 測試/除錯用：播報狀態與手動觸發一句（不含牌局資訊）
  window.__speechDebug = function () {
    return Object.assign(ANN.debug(), {
      discardPauseMs: state.discardPauseMs,
      hostDiscardPauseMs: state.hostDiscardPauseMs,
      canChangeDiscardPause: state.mode !== 'guest',
      gate: state.mode === 'guest' ? state.clientAnnGate : annGateInfo(),
      gateOpenForAction: annGateOpenForAction()
    });
  };
  // 流暢度量測/截圖用除錯掛鉤（只暴露自己這台的狀態與操作）
  window.__mjPerf = { state: state, sendAction: sendAction, render: render,
    showConnecting: showConnecting, hideConnecting: hideConnecting };
  function discardPauseLabel(ms) {
    return ms == null ? '房主設定' : ms === 0 ? '不停' : (ms / 1000) + ' 秒';
  }
  function refreshDiscardPause() {
    var isGuest = state.mode === 'guest';
    var displayMs = isGuest ? state.hostDiscardPauseMs : state.discardPauseMs;
    [0, 1000, 2000, 3000].forEach(function (ms) {
      ['discard-pause-' + ms, 'discard-pause-' + ms + '-hall'].forEach(function (id) {
        var el = $(id); if (!el) return;
        var on = displayMs === ms;
        el.classList.toggle('selected', on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
        el.disabled = isGuest;
        el.setAttribute('aria-disabled', isGuest ? 'true' : 'false');
        el.title = isGuest ? '停頓只有房主能改，現在房主設定' + discardPauseLabel(displayMs) : '';
      });
    });
    ['discard-pause-title', 'discard-pause-title-hall'].forEach(function (id) {
      var el = $(id); if (!el) return;
      el.textContent = isGuest
        ? '每家打完停頓：房主設定 ' + discardPauseLabel(displayMs) + '（只有房主能改）'
        : '每家打完停頓（依房主設定）';
    });
  }
  function setDiscardPause(ms) {
    if (state.mode === 'guest') {
      refreshDiscardPause();
      toast('停頓只有房主能改，現在房主設定 ' + discardPauseLabel(state.hostDiscardPauseMs));
      return;
    }
    state.discardPauseMs = MJ.normalizeDiscardPauseMs(ms);
    localStorage.setItem('catmj-discard-pause', String(state.discardPauseMs));
    refreshDiscardPause();
    ensureAudio(); sfx('click');
    if (state.annGate && state.annGate.pauseAfterDiscard) {
      state.annGate.pauseMs = state.discardPauseMs;
      state.annGate.pauseUntil = state.annGate.createdAt + state.discardPauseMs;
    }
    if (state.mode === 'host') {
      broadcastLobby();
      broadcastAnnGate(true);
    }
    if (state.annGate) {
      if (state.view) render();
      evaluateAnnGate(); pumpAI();
    }
    toast(state.discardPauseMs === 0
      ? '每家打完不停頓，照原來速度打'
      : '每家打完停 ' + (state.discardPauseMs / 1000) + ' 秒再下一個動作');
  }
  /* 手牌排列（選單第一個）：四張卡片可拖拉換順序，左右箭頭備用，
     預設萬子->餅子->條子->字牌；每人自己選、記在自己手機，
     只改自己手牌顯示順序（摸牌仍隔半張在最右），不影響牌局。 */
  var HAND_SORT_NAMES = ['萬子', '餅子', '條子', '字牌'];
  function renderedHandFor(v, order) {
    var hand = MJ.sortTilesByHandOrder(v.myHand || [], order || state.handSortOrder);
    var drawnIdx = -1;
    if (v.drawnTile !== null && v.myTurn) {
      drawnIdx = hand.lastIndexOf(v.drawnTile);
      if (drawnIdx >= 0) { hand.splice(drawnIdx, 1); hand.push(v.drawnTile); drawnIdx = hand.length - 1; }
    }
    return { hand: hand, drawnIdx: drawnIdx };
  }
  function setHandSortOrder(order) {
    var prevHand = state.renderedHand || [];
    var selTile = state.selectedTileIdx >= 0 ? prevHand[state.selectedTileIdx] : null;
    var selOccurrence = selTile == null ? -1 :
      prevHand.slice(0, state.selectedTileIdx + 1).filter(function (t) { return t === selTile; }).length - 1;
    state.handSortOrder = MJ.normalizeHandSortOrder(order);
    localStorage.setItem('catmj-hand-sort', state.handSortOrder.join(','));
    refreshHandSort();
    if (state.view) {
      if (selTile != null) {
        var nh = renderedHandFor(state.view).hand, seen = -1;
        state.selectedTileIdx = -1;
        for (var i = 0; i < nh.length; i++) {
          if (nh[i] === selTile && ++seen === selOccurrence) { state.selectedTileIdx = i; break; }
        }
      }
      render(); // 手牌立刻照新順序重排（選中的牌跟著走）
    }
  }
  function refreshHandSort() {
    ['hand-sort-row', 'hand-sort-row-hall'].forEach(function (rowId) {
      var row = $(rowId); if (!row) return;
      row.innerHTML = state.handSortOrder.map(function (suit, i) {
        return '<div class="hand-sort-card" data-suit="' + suit + '" data-index="' + i +
          '" aria-label="' + HAND_SORT_NAMES[suit] + '，目前第' + (i + 1) + '，拖拉換順序">' +
          '<span class="hand-sort-pos">' + (i + 1) + '</span>' +
          '<span class="hand-sort-name">' + HAND_SORT_NAMES[suit] + '</span>' +
          '<span class="hand-sort-arrows">' +
          '<button type="button" class="hand-sort-arrow" data-dir="-1" data-index="' + i +
          '" aria-label="' + HAND_SORT_NAMES[suit] + '往左移"' + (i === 0 ? ' disabled' : '') + '>◀</button>' +
          '<button type="button" class="hand-sort-arrow" data-dir="1" data-index="' + i +
          '" aria-label="' + HAND_SORT_NAMES[suit] + '往右移"' + (i === 3 ? ' disabled' : '') + '>▶</button>' +
          '</span></div>';
      }).join('');
      var now = $(rowId === 'hand-sort-row' ? 'hand-sort-now' : 'hand-sort-now-hall');
      if (now) now.textContent = '現在：' + state.handSortOrder.map(function (suit) {
        return HAND_SORT_NAMES[suit];
      }).join(' → ');
      Array.prototype.forEach.call(row.querySelectorAll('.hand-sort-arrow'), function (btn) {
        btn.addEventListener('click', function () {
          ensureAudio(); sfx('click');
          setHandSortOrder(MJ.swapHandSortGroup(state.handSortOrder,
            Number(btn.getAttribute('data-index')), Number(btn.getAttribute('data-dir'))));
        });
      });
      Array.prototype.forEach.call(row.querySelectorAll('.hand-sort-card'), function (card) {
        bindHandSortDrag(card, row);
      });
    });
  }
  // 拖拉：按住卡片左右拖，旁邊卡片讓位，放開定案；箭頭是備用方式
  function bindHandSortDrag(card, row) {
    card.addEventListener('pointerdown', function (e) {
      if (e.target.closest && e.target.closest('.hand-sort-arrow')) return;
      if (e.button !== undefined && e.button !== 0) return;
      var cards = Array.prototype.slice.call(row.querySelectorAll('.hand-sort-card'));
      var index = Number(card.getAttribute('data-index'));
      var step = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft : card.offsetWidth + 6;
      var startX = e.clientX, target = index, dragging = false;
      try { card.setPointerCapture(e.pointerId); } catch (err) {}
      function onMove(ev) {
        var dx = ev.clientX - startX;
        if (!dragging && Math.abs(dx) < 4) return;
        dragging = true;
        card.classList.add('dragging');
        row.classList.add('dragging');
        var clamped = Math.max(-index * step, Math.min((3 - index) * step, dx));
        card.style.transform = 'translateX(' + clamped + 'px)';
        target = Math.max(0, Math.min(3, index + Math.round(clamped / step)));
        cards.forEach(function (c, i) {
          if (c === card) return;
          var shift = 0;
          if (index < target && i > index && i <= target) shift = -step;
          else if (index > target && i >= target && i < index) shift = step;
          c.style.transform = shift ? 'translateX(' + shift + 'px)' : '';
        });
        if (ev.cancelable) ev.preventDefault();
      }
      function cleanup() {
        card.removeEventListener('pointermove', onMove);
        card.removeEventListener('pointerup', onUp);
        card.removeEventListener('pointercancel', onCancel);
      }
      function onUp() {
        cleanup();
        if (dragging && target !== index) {
          ensureAudio(); sfx('click');
          setHandSortOrder(MJ.moveHandSortGroup(state.handSortOrder, index, target));
        } else refreshHandSort(); // 沒拖動/原位放開：清掉位移
      }
      function onCancel() { cleanup(); refreshHandSort(); }
      card.addEventListener('pointermove', onMove);
      card.addEventListener('pointerup', onUp);
      card.addEventListener('pointercancel', onCancel);
    });
  }
  // 上次看到的牌局：用來比對誰打了牌、換誰了（要唸什麼在這裡決定，怎麼唸在 announcer.js）
  var seenView = { prevDiscards: null, prevMeldCount: 0, discardSeq: 0, meldSeq: 0,
    lastTurnKey: null, lastHandKey: null, lastEventKey: null };
  function resetAnnouncer() {
    hideDiscardZoom();
    cancelPeek(); state.peek.key = null;
    seenView.prevDiscards = null; seenView.prevMeldCount = 0;
    seenView.discardSeq = 0; seenView.meldSeq = 0;
    seenView.lastTurnKey = null; seenView.lastHandKey = null; seenView.lastEventKey = null;
  }
  // 從 view 差異偵測「有人打牌」與「換人」，單人/房主/客人共用；同一 view 重複 render 不重複播報
  function observeView(v) {
    if (!v || !v.players) return;
    updateDiscardHistory(v);
    var handKey = v.prevailingWind + '|' + v.handNumber;
    var discards = v.players.map(function (p) { return p.discards.slice(); });
    var meldCount = v.players.reduce(function (a, p) { return a + p.melds.length; }, 0);
    var totalDiscards = discards.reduce(function (a, d) { return a + d.length; }, 0);
    if (seenView.lastHandKey !== handKey) {
      hideDiscardZoom();
      var firstViewMidGame = seenView.lastHandKey === null && (totalDiscards > 0 || v.phase !== 'discard');
      seenView.lastHandKey = handKey;
      seenView.prevDiscards = discards; seenView.prevMeldCount = meldCount;
      seenView.lastTurnKey = null;
      if (firstViewMidGame) { // 中途加入/重連：只建基準，不補唸歷史
        if (v.phase === 'discard')
          seenView.lastTurnKey = handKey + '|' + v.current + '|' + seenView.discardSeq;
        return;
      }
    } else {
      // 新打出的牌：某家棄牌池尾端新增
      for (var seat = 0; seat < 4; seat++) {
        var prev = seenView.prevDiscards[seat], now = discards[seat];
        if (now.length > prev.length && prev.every(function (t, i) { return now[i] === t; })) {
          for (var i = prev.length; i < now.length; i++) {
            seenView.discardSeq++;
            var name = spokenTileName(now[i]);
            showBubble({ seat: seat, text: name }, { tile: true, tileId: now[i] });
            showDiscardZoom(seat, now[i], v.players[seat].name);
            // 客人樂觀出牌先不唸：若先唸，忙碌回報會讓房主把已開放的
            // gate 重新關上並拒絕這張牌；房主確認後再補唸自己的出牌。
            if (!(state.mode === 'guest' && seat === state.mySeat &&
                  state.pendingOwnDiscardAnnounce &&
                  state.pendingOwnDiscardAnnounce.tile === now[i]))
              speakAction(v.players[seat].name, '打', now[i], seat);
          }
        }
      }
      if (meldCount > seenView.prevMeldCount) {
        seenView.meldSeq += meldCount - seenView.prevMeldCount;
        hideDiscardZoom(); // 有人吃碰槓：特寫提前結束，讓動作進行
      }
      // 吃碰槓胡播報：用 lastEvent 判定，同一事件只唸一次（meldCount/discardSeq 防重）
      var ev = v.lastEvent;
      if (ev && ev.seat != null && v.players[ev.seat] &&
          ['chi', 'pong', 'kong', 'ankong', 'hu', 'flower'].indexOf(ev.type) >= 0) {
        var evKey = handKey + '|' + ev.type + '|' + ev.seat + '|' + ev.tile + '|' +
          meldCount + '|' + seenView.discardSeq;
        if (evKey !== seenView.lastEventKey) {
          seenView.lastEventKey = evKey;
          var evName = v.players[ev.seat].name;
          if (ev.type === 'chi') speakAction(evName, '吃', ev.tile, ev.seat);
          else if (ev.type === 'pong') speakAction(evName, '碰', ev.tile, ev.seat);
          else if (ev.type === 'kong')
            speakAction(evName, /加槓/.test(ev.text || '') ? '加槓' : '槓', ev.tile, ev.seat);
          else if (ev.type === 'ankong') speakAction(evName, '暗槓', ev.tile, ev.seat);
          else if (ev.type === 'flower') speakAction(evName, '補花', ev.tile, ev.seat);
          else if (ev.type === 'hu')
            speakAction(evName, /自摸/.test(ev.text || '') ? '自摸' : '胡了', null, ev.seat);
        }
      }
      seenView.prevDiscards = discards; seenView.prevMeldCount = meldCount;
    }
    if (v.phase === 'over' || v.phase === 'matchOver') {
      hideDiscardZoom(); // 胡牌/結算：特寫結束，不擋結算畫面
      ANN.dropTurnQueue();
      return;
    }
    if (v.phase !== 'discard') return; // 吃碰槓等待中不報換人
    var turnKey = handKey + '|' + v.current + '|' + seenView.discardSeq;
    if (turnKey === seenView.lastTurnKey) return;
    seenView.lastTurnKey = turnKey;
    var mine = v.current === state.mySeat && !state.spectator;
    // 代打中輪到自己：電腦會打，不用語音催自己
    if (mine && state.myAutoplay) return;
    // 換人不顯示文字橫幅（避免擋畫面）：靠語音、提示音、頭像名牌高亮與狀態文字
    sfx(mine ? 'turn-mine' : 'turn');
    speak(mine ? '換你打牌' : '換' + v.players[v.current].name + '打牌', 'turn', null, false,
      { seat: v.current, name: v.players[v.current].name });
  }

  /* ---------------- 門前牌資訊面板（點玩家/牌池查看） ----------------
     只用公開資訊：吃碰槓牌組、花牌、棄牌；不顯示別人暗手牌。
     棄牌歷史由前端依 view 差異追蹤，被吃碰拿走的棄牌也會留下並標記。 */
  function updateDiscardHistory(v) {
    var handKey = v.prevailingWind + '|' + v.handNumber;
    var pools = v.players.map(function (p) { return p.discards.slice(); });
    if (state.histKey !== handKey || !state.histPrevPools) {
      state.histKey = handKey;
      state.discardHistory = pools.map(function (pool) {
        return pool.map(function (t) { return { tile: t, claimed: false }; });
      });
      state.histPrevPools = pools;
      return;
    }
    for (var seat = 0; seat < 4; seat++) {
      var prev = state.histPrevPools[seat], now = pools[seat], hist = state.discardHistory[seat];
      var prefixSame = prev.slice(0, Math.min(prev.length, now.length))
        .every(function (t, i) { return now[i] === t; });
      if (now.length > prev.length && prefixSame) {
        for (var i = prev.length; i < now.length; i++) hist.push({ tile: now[i], claimed: false });
      } else if (now.length < prev.length) {
        // 棄牌被吃/碰/槓/胡拿走：歷史保留，標記已拿走
        for (var j = hist.length - 1; j >= 0; j--) {
          if (!hist[j].claimed && hist[j].tile === prev[prev.length - 1]) { hist[j].claimed = true; break; }
        }
      }
    }
    state.histPrevPools = pools;
  }
  var MELD_LABEL = { chi: '吃', pong: '碰', kong: '明槓', ankong: '暗槓', addkong: '加槓' };
  function infoMeldHTML(m, seat, compact, opts) {
    opts = opts || {};
    var cls = opts.tileCls || (compact ? 'sz-info-sm' : 'sz-info');
    var tiles;
    if (m.type === 'ankong' && seat !== state.mySeat) {
      // 別人的暗槓：只顯示蓋牌，不洩漏牌面
      tiles = [0, 1, 2, 3].map(function () {
        return '<div class="tile-back info-back' + (compact ? ' sm' : '') + (opts.tileCls ? ' ' + opts.tileCls + '-back' : '') + '">' + pawSVG() + '</div>';
      }).join('');
    } else {
      var disp = MJ.meldDisplayTiles(m, seat);
      tiles = disp.tiles.map(function (t, i) {
        return tileHTML(t, cls + (i === disp.claimedIndex ? ' claimed' : ''));
      }).join('');
    }
    var from = (!opts.noFrom && m.from != null && m.from !== seat && state.view)
      ? '（' + esc(state.view.players[m.from].name) + '的牌）' : '';
    return '<div class="info-meld"><span class="info-meld-label">' +
      (MELD_LABEL[m.type] || m.type) + from + '</span><div class="meld">' + tiles + '</div></div>';
  }
  // 相對位置標籤：以自己（觀戰時以被看的那一家）為基準，
  // 出手順序下一家是下家、再來對家、再來上家。門前牌與棄牌面板都標。
  function relSeatLabelHTML(seat) {
    var diff = (seat - state.mySeat + 4) % 4;
    var label = ['自己', '下家', '對家', '上家'][diff];
    return '<span class="info-rel-label' + (diff === 0 ? ' self' : '') +
      '" data-rel-label="' + label + '">' + label + '</span>';
  }
  function playerInfoSectionHTML(seat, compact, mode) {
    var v = state.view, p = v.players[seat];
    var cls = compact ? 'sz-info-sm' : 'sz-info';
    var html = '<div class="info-player' + (compact ? ' compact' : '') + '">';
    html += '<button class="info-player-head" data-info-open="' + seat + '" title="點看這一家詳細">' +
      seatAvatarHTML(seat, compact ? 44 : 56, p) +
      relSeatLabelHTML(seat) +
      '<span class="info-name">' + esc(p.name) + (seat === state.mySeat && !state.spectator ? '（你）' : '') + '</span>' +
      '<span class="info-meta">' + MJ.WINDS[p.seatWind] + '風' +
      (p.isDealer ? '・莊家' + (p.dealerStreak ? '連' + p.dealerStreak : '') : '') +
      '・' + p.score + ' 元</span>' +
      '<span class="info-hand-count">手牌 ' + p.handCount + ' 張</span></button>';
    // 手牌張數連牌背一起顯示：N 張綠色牌背排兩排，張數與實際一致；
    // 自己的面板顯示自己牌面，別人的只顯示牌背、不洩漏牌面
    html += '<div class="info-sec-title">手牌（共 ' + p.handCount + ' 張）</div>';
    var handTiles = '';
    if (seat === state.mySeat) {
      handTiles = MJ.sortTilesByHandOrder(v.myHand || [], state.handSortOrder).map(function (t) { return tileHTML(t, cls); }).join('');
    } else {
      for (var bi = 0; bi < p.handCount; bi++)
        handTiles += '<div class="tile-back info-hand-back">' + pawSVG() + '</div>';
    }
    html += '<div class="info-hand-backs" data-hand-count="' + p.handCount + '">' + handTiles + '</div>';
    html += '<div class="info-sec-title">門前牌（吃碰槓）</div>';
    if (p.melds.length)
      html += '<div class="info-melds">' + p.melds.map(function (m) { return infoMeldHTML(m, seat, compact); }).join('') + '</div>';
    else html += '<p class="info-empty">還沒有吃、碰、槓，門前是空的。</p>';
    html += '<div class="info-sec-title">花牌</div>';
    if (p.flowers.length)
      html += '<div class="info-flowers">' + p.flowers.map(function (t) { return tileHTML(t, cls); }).join('') + '</div>';
    else html += '<p class="info-empty">還沒有補到花牌。</p>';
    if (mode === 'player') { html += '</div>'; return html; }
    var hist = state.discardHistory[seat] || [];
    html += '<div class="info-sec-title">打過的牌（依順序，共 ' + hist.length + ' 張）</div>';
    if (hist.length) {
      html += '<div class="info-discards">' + hist.map(function (d, i) {
        var isLatest = i === hist.length - 1;
        return '<span class="info-discard' + (d.claimed ? ' claimed' : '') + (isLatest ? ' latest' : '') + '">' +
          tileHTML(d.tile, cls + (isLatest ? ' last' : '')) +
          '<span class="info-discard-no">' + (i + 1) + '</span>' +
          (d.claimed ? '<span class="info-discard-tag">已拿走</span>' : '') +
          (isLatest && !d.claimed ? '<span class="info-discard-tag latest-tag">最新</span>' : '') +
          '</span>';
      }).join('') + '</div>';
    } else html += '<p class="info-empty">還沒有打過牌。</p>';
    html += '</div>';
    return html;
  }
  function poolInfoSectionHTML(seat) {
    var v = state.view, p = v.players[seat];
    var hist = state.discardHistory[seat] || [];
    var html = '<div class="info-player pool-player">';
    html += '<button class="info-player-head" data-info-open="' + seat + '" title="點看' + esc(p.name) + '的牌背與吃碰牌">' +
      seatAvatarHTML(seat, 48, p) +
      relSeatLabelHTML(seat) +
      '<span class="info-name">' + esc(p.name) + (seat === state.mySeat && !state.spectator ? '（你）' : '') + '</span>' +
      '<span class="info-meta">' + MJ.WINDS[p.seatWind] + '風' +
      (p.isDealer ? '・莊家' + (p.dealerStreak ? '連' + p.dealerStreak : '') : '') +
      '・打過 ' + hist.length + ' 張</span></button>';
    if (hist.length) {
      html += '<div class="info-discards pool-discards">' + hist.map(function (d, i) {
        var isLatest = i === hist.length - 1;
        return '<span class="info-discard' + (d.claimed ? ' claimed' : '') + (isLatest ? ' latest' : '') + '">' +
          tileHTML(d.tile, 'sz-info-pool' + (isLatest ? ' last' : '')) +
          '<span class="info-discard-no">' + (i + 1) + '</span>' +
          (d.claimed ? '<span class="info-discard-tag">已拿走</span>' : '') +
          (isLatest && !d.claimed ? '<span class="info-discard-tag latest-tag">最新</span>' : '') +
          '</span>';
      }).join('') + '</div>';
    } else html += '<p class="info-empty">還沒有打過牌。</p>';
    html += '</div>';
    return html;
  }
  function meldsInfoSectionHTML(seat) {
    var v = state.view, p = v.players[seat];
    var html = '<div class="info-player melds-player">';
    html += '<button class="info-player-head" data-info-open="' + seat + '" title="點看' + esc(p.name) + '的牌背與吃碰牌">' +
      seatAvatarHTML(seat, 48, p) +
      relSeatLabelHTML(seat) +
      '<span class="info-name">' + esc(p.name) + (seat === state.mySeat && !state.spectator ? '（你）' : '') + '</span>' +
      '<span class="info-meta">' + MJ.WINDS[p.seatWind] + '風' +
      (p.isDealer ? '・莊家' + (p.dealerStreak ? '連' + p.dealerStreak : '') : '') +
      '・' + p.score + ' 元</span></button>';
    var groups = p.melds.map(function (m) {
      return infoMeldHTML(m, seat, false, { tileCls: 'sz-info-melds', noFrom: true });
    });
    if (p.flowers.length) {
      groups.push('<div class="info-meld info-flower-group"><span class="info-meld-label">花牌</span>' +
        '<div class="meld">' + p.flowers.map(function (t) { return tileHTML(t, 'sz-info-melds'); }).join('') + '</div></div>');
    }
    if (groups.length) html += '<div class="all-melds">' + groups.join('') + '</div>';
    else html += '<p class="info-empty">還沒有吃、碰、槓，門前是空的。</p>';
    html += '</div>';
    return html;
  }
  function renderPlayerInfo() {
    if (state.infoSeat === null || !state.view) return;
    var body = $('player-info-body');
    var scroll = body.scrollTop;
    var panel = $('player-info');
    panel.dataset.infoMode = state.infoMode || 'player';
    var allBtn = $('btn-player-info-all');
    allBtn.classList.remove('hidden');
    if (state.infoMode === 'pool') {
      allBtn.textContent = '四家門前牌';
      $('player-info-hint').textContent = state.infoStartSeat === (state.mySeat + 1) % 4
        ? '點棄牌池：下家排第一，依出手順序往下；點「四家門前牌」看吃碰槓與花牌。'
        : '依出手順序往下，標籤是上家／對家／下家／自己；點「四家門前牌」看吃碰槓與花牌。';
    } else if (state.infoMode === 'melds') {
      allBtn.textContent = '四家棄牌';
      $('player-info-hint').textContent = '依出手順序往下，標籤是上家／對家／下家／自己；點「四家棄牌」看打過的牌。';
    } else {
      allBtn.textContent = '四家棄牌';
      $('player-info-hint').textContent = '點「四家棄牌」看四家打過的牌；點外面或按 Esc 關閉。';
    }
    if (state.infoMode === 'pool' || state.infoMode === 'melds' || state.infoSeat === 'all') {
      var startSeat = state.infoStartSeat != null ? state.infoStartSeat : state.mySeat;
      var order = [0, 1, 2, 3].map(function (o) { return (startSeat + o) % 4; });
      if (state.infoMode === 'melds') {
        $('player-info-title').textContent = '四家門前牌';
        var maxGroups = Math.max.apply(null, order.map(function (seat) {
          var pp = state.view.players[seat];
          return pp.melds.length + (pp.flowers.length ? 1 : 0);
        }).concat([0]));
        body.dataset.density = maxGroups >= 6 ? 'xmany' : (maxGroups >= 5 ? 'many' : 'normal');
        body.innerHTML = '<div class="pool-grid melds-grid">' + order.map(function (seat) {
          return meldsInfoSectionHTML(seat);
        }).join('') + '</div>';
      } else {
        $('player-info-title').textContent = '四家打過的牌';
        var maxHist = Math.max.apply(null, order.map(function (seat) {
          return (state.discardHistory[seat] || []).length;
        }).concat([0]));
        body.dataset.density = maxHist >= 16 ? 'xmany' : (maxHist >= 11 ? 'many' : 'normal');
        body.innerHTML = '<div class="pool-grid">' + order.map(function (seat) {
          return poolInfoSectionHTML(seat);
        }).join('') + '</div>';
      }
    } else {
      var p = state.view.players[state.infoSeat];
      $('player-info-title').textContent = p.name + ' 的手牌與吃碰牌';
      body.dataset.density = 'normal';
      body.innerHTML = playerInfoSectionHTML(state.infoSeat, false, 'player');
    }
    body.scrollTop = scroll;
  }
  function openPlayerInfo(seat, mode, startSeat) {
    if (!state.view) return;
    ensureAudio(); sfx('click');
    state.infoMode = mode || (seat === 'all' ? 'pool' : 'player');
    if (state.infoMode === 'melds' && typeof seat === 'number') {
      // 點頭像/門前牌：四家門前牌，被點的那一家排第一，依出手順序往下
      state.infoStartSeat = seat;
      state.infoSeat = 'all';
    } else {
      state.infoSeat = seat;
      // 點棄牌池（或中央）開四家棄牌：一律下家排第一，依出手順序往下
      // （下家→對家→上家→自己）；面板內按鈕切換時傳入 startSeat 保持順序不跳。
      state.infoStartSeat = startSeat != null ? startSeat
        : (seat === 'all' ? (state.mySeat + 1) % 4 : seat);
    }
    $('player-info').classList.remove('hidden');
    $('player-info-body').scrollTop = 0;
    renderPlayerInfo();
  }
  function closePlayerInfo() {
    state.infoSeat = null; state.infoMode = null; state.infoStartSeat = null;
    $('player-info').classList.add('hidden');
  }

  /* ---------------- 頭像：12 款原創漫畫人物＋動物（inline SVG） ----------------
     真人可在主畫面暱稱旁選頭像，localStorage 記住；連線只同步 avatar id，
     大廳、擲骰、對局名牌、資訊面板、聊天與結算都用同一個 id 顯示。
     AI 角色：張飛、關公、劉備、趙雲，只給電腦用。 */
  function avatarLabel(id) {
    if (MJ.isPhotoAvatar(id)) return '我的照片';
    var found = AVATAR_OPTIONS.filter(function (a) { return a.id === id; })[0];
    var ai = MJ.AI_IDENTITIES.filter(function (a) { return a.avatar === id; })[0];
    return found ? found.label : ai ? ai.name : '帥哥';
  }
  function resolveAvatarId(avatar, name) {
    if (typeof avatar === 'string') return MJ.normalizeAvatarId(avatar, MJ.defaultAvatarForName(name));
    if (typeof avatar === 'number') {
      var legacy = ['handsome', 'beauty', 'uncle', 'brother', 'aunt'];
      return MJ.defaultAvatarForName(name) === 'handsome' && legacy[avatar]
        ? legacy[avatar] : MJ.defaultAvatarForName(name);
    }
    return MJ.defaultAvatarForName(name);
  }
  function humanAvatarInner(id) {
    var cfg = {
      handsome: { skin: '#ffd9b3', shirt: '#2456a6', hair: '#263238', bg: '#ffe9b8' },
      beauty: { skin: '#ffe3c2', shirt: '#c62828', hair: '#212121', bg: '#ffe0e6' },
      uncle: { skin: '#f2c894', shirt: '#7fb3d5', hair: '#616161', bg: '#e3f2fd' },
      aunt: { skin: '#ffe0bd', shirt: '#8e44ad', hair: '#4e342e', bg: '#f3e5f5' },
      brother: { skin: '#ffd9b3', shirt: '#00897b', hair: '#5d4037', bg: '#d7f5e8' },
      sister: { skin: '#ffe3c2', shirt: '#ec407a', hair: '#6d4c41', bg: '#ffe0ec' },
      glasses: { skin: '#ffd9b3', shirt: '#2e7d32', hair: '#263238', bg: '#e0f2e3' },
      cap: { skin: '#f2c894', shirt: '#37474f', hair: '#263238', bg: '#fff0c2' },
      zhangfei: { skin: '#c98d62', shirt: '#263a8f', hair: '#111', bg: '#cfe3ff' },
      guangong: { skin: '#dc5a48', shirt: '#1b7a3a', hair: '#111', bg: '#d8f0d0' },
      liubei: { skin: '#ffe0bd', shirt: '#d9a400', hair: '#1c1c1c', bg: '#fff3c0' },
      zhaoyun: { skin: '#ffd9b3', shirt: '#90a4ae', hair: '#1c1c1c', bg: '#e8eef2' }
    }[id];
    var behind = '', hair = '', extra = '';
    if (id === 'beauty') {
      behind = '<path d="M23 84 Q14 28 38 16 Q50 9 62 16 Q86 28 77 84 L63 84 Q70 45 61 33 Q50 25 39 33 Q30 45 37 84Z" fill="' + cfg.hair + '"/>';
      hair = '<path d="M27 39 Q31 17 50 16 Q69 17 73 39 Q64 27 50 28 Q36 27 27 39Z" fill="' + cfg.hair + '"/>';
      extra = '<circle cx="24" cy="58" r="3.4" fill="#f4b942"/><circle cx="76" cy="58" r="3.4" fill="#f4b942"/>' +
        '<path d="M40 79 Q50 86 60 79" fill="none" stroke="#f4b942" stroke-width="2.8"/><circle cx="50" cy="84" r="3.2" fill="#f4b942"/>';
    } else if (id === 'sister') {
      behind = '<ellipse cx="20" cy="58" rx="11" ry="27" fill="' + cfg.hair + '" transform="rotate(10 20 58)"/>' +
        '<ellipse cx="80" cy="58" rx="11" ry="27" fill="' + cfg.hair + '" transform="rotate(-10 80 58)"/>';
      hair = '<path d="M27 41 Q28 17 50 16 Q72 17 73 41 Q65 29 55 31 Q50 25 44 31 Q34 29 27 41Z" fill="' + cfg.hair + '"/>';
      extra = '<g fill="#ff80ab" stroke="#c2185b" stroke-width="1.6">' +
        '<path d="M25 25 L12 17 Q10 31 24 32Z"/><path d="M27 25 L39 16 Q42 30 28 32Z"/>' +
        '<path d="M75 25 L88 17 Q90 31 76 32Z"/><path d="M73 25 L61 16 Q58 30 72 32Z"/></g>' +
        '<circle cx="26" cy="26" r="4" fill="#ffd54f"/><circle cx="74" cy="26" r="4" fill="#ffd54f"/>';
    } else if (id === 'uncle') {
      hair = '<path d="M28 40 Q30 19 50 18 Q70 19 72 40 Q64 29 50 29 Q36 29 28 40Z" fill="' + cfg.hair + '"/>';
      extra = '<path d="M33 63 Q50 79 67 63 L64 76 Q50 85 36 76Z" fill="#9e9e9e"/>' +
        '<path d="M37 58 Q50 52 63 58 Q56 64 50 61 Q44 64 37 58Z" fill="#616161"/>';
    } else if (id === 'aunt') {
      hair = '<circle cx="50" cy="14" r="10" fill="' + cfg.hair + '"/>' +
        '<path d="M27 42 Q27 19 50 18 Q73 19 73 42 Q65 29 50 29 Q35 29 27 42Z" fill="' + cfg.hair + '"/>';
      extra = '<circle cx="25" cy="59" r="3.2" fill="#f4b942"/><circle cx="75" cy="59" r="3.2" fill="#f4b942"/>' +
        '<circle cx="50" cy="82" r="3.6" fill="#f4b942"/>';
    } else if (id === 'brother') {
      hair = '<path d="M27 42 L31 22 L40 31 L45 15 L53 29 L61 16 L66 31 L74 24 L73 43 Q62 31 50 32 Q37 31 27 42Z" fill="' + cfg.hair + '"/>';
      extra = '<path d="M38 84 L62 84" stroke="#b2dfdb" stroke-width="4" stroke-linecap="round"/>';
    } else if (id === 'glasses') {
      hair = '<path d="M27 41 Q28 17 52 16 Q74 18 73 40 Q66 27 49 28 Q35 29 27 41Z" fill="' + cfg.hair + '"/>' +
        '<path d="M31 31 Q48 20 69 29" fill="none" stroke="#546e7a" stroke-width="3" stroke-linecap="round"/>';
      extra = '<path d="M43 78 L50 87 L57 78" fill="none" stroke="#c8e6c9" stroke-width="3"/>';
    } else if (id === 'cap') {
      hair = '<path d="M27 45 Q27 31 36 27 L36 45Z M73 45 Q73 31 64 27 L64 45Z" fill="' + cfg.hair + '"/>' +
        '<path d="M25 38 Q27 13 50 12 Q73 13 75 38Z" fill="#1565c0"/>' +
        '<path d="M25 38 Q50 30 75 38 L88 43 Q90 50 80 50 L25 45Z" fill="#f9a825"/>' +
        '<circle cx="50" cy="14" r="4" fill="#f9a825"/>';
      extra = '<path d="M36 88 L64 88" stroke="#90caf9" stroke-width="4" stroke-linecap="round"/>';
    } else if (id === 'zhangfei') { // 黑臉、大黑鬍子、藍頭巾
      hair = '<path d="M25 40 Q25 14 50 13 Q75 14 75 40 Q62 30 50 30 Q38 30 25 40Z" fill="#1e4fb0"/>' +
        '<path d="M25 38 Q50 25 75 38" fill="none" stroke="#ffd54f" stroke-width="4"/>';
      extra = '<path d="M30 43 L46 39 M70 43 L54 39" stroke="#111" stroke-width="5.5" stroke-linecap="round"/>' +
        '<path d="M23 52 Q24 62 33 58 Q42 54 50 58 Q58 54 67 58 Q76 62 77 52 L80 70 L72 76 L70 86 L60 83 L50 92 L40 83 L30 86 L28 76 L20 70Z" fill="#111"/>' +
        '<path d="M40 64 Q50 76 60 64 Q50 67 40 64Z" fill="#e23b3b"/><path d="M42 65.3 Q50 68 58 65.3 L56 68 Q50 70 44 68Z" fill="#fff"/>';
    } else if (id === 'guangong') { // 紅臉、長鬍子、綠頭巾
      hair = '<path d="M24 41 Q22 13 50 9 Q78 13 76 41 Q63 30 50 30 Q37 30 24 41Z" fill="#14803c"/>' +
        '<path d="M25 38 Q50 25 75 38" fill="none" stroke="#ffd54f" stroke-width="4"/><circle cx="50" cy="22" r="5" fill="#e53935" stroke="#ffd54f" stroke-width="2"/>';
      extra = '<path d="M30 38 L46 43 M70 38 L54 43" stroke="#111" stroke-width="5" stroke-linecap="round"/>' +
        '<path d="M27 58 Q36 66 50 59 Q64 66 73 58 Q74 80 62 93 L56 86 L50 98 L44 86 L38 93 Q26 80 27 58Z" fill="#111"/>' +
        '<path d="M43 66 Q50 71 57 66" fill="none" stroke="#ff8a80" stroke-width="3.4" stroke-linecap="round"/>';
    } else if (id === 'liubei') { // 金冠、小鬍子
      hair = '<path d="M27 42 Q26 18 50 17 Q74 18 73 42 Q64 29 50 29 Q36 29 27 42Z" fill="' + cfg.hair + '"/>' +
        '<path d="M34 23 L32 7 L42 14 L50 3 L58 14 L68 7 L66 23Z" fill="#ffc107" stroke="#b8860b" stroke-width="2"/><circle cx="50" cy="16" r="3.6" fill="#e53935"/>';
      extra = '<path d="M50 59 Q42 57 36 65 M50 59 Q58 57 64 65" fill="none" stroke="#1c1c1c" stroke-width="3.4" stroke-linecap="round"/>' +
        '<path d="M45 71 L50 87 L55 71Z" fill="#1c1c1c"/>';
    } else if (id === 'zhaoyun') { // 銀盔紅纓
      hair = '<path d="M50 14 Q44 2 60 1 Q56 7 53 14Z" fill="#e53935"/>' +
        '<path d="M22 56 L24 34 Q28 12 50 11 Q72 12 76 34 L78 56 L70 48 Q70 34 50 32 Q30 34 30 48Z" fill="#b0bec5" stroke="#607d8b" stroke-width="2"/>' +
        '<path d="M29 33 Q50 24 71 33" fill="none" stroke="#ffd54f" stroke-width="3.4"/>';
    } else { // handsome
      hair = '<path d="M27 42 Q25 17 50 15 Q75 17 73 42 Q68 27 52 28 Q36 29 27 42Z" fill="' + cfg.hair + '"/>' +
        '<path d="M34 27 Q50 18 67 27" fill="none" stroke="#546e7a" stroke-width="3" stroke-linecap="round"/>';
      extra = '<path d="M34 92 L66 92" stroke="#f4b942" stroke-width="3.4" stroke-linecap="round"/>';
    }
    var glasses = (id === 'uncle' || id === 'aunt' || id === 'glasses')
      ? '<g fill="rgba(255,255,255,.18)" stroke="#263238" stroke-width="3"><circle cx="39" cy="48" r="9.5"/><circle cx="61" cy="48" r="9.5"/><path d="M48.5 46 L51.5 46" fill="none"/></g>' : '';
    var eyes = (id === 'beauty' || id === 'sister')
      ? '<path d="M32 48 Q39 43 46 48" fill="none" stroke="#263238" stroke-width="3.4" stroke-linecap="round"/>' +
        '<ellipse cx="61" cy="48" rx="3.6" ry="4.6" fill="#263238"/><circle cx="62.4" cy="46.2" r="1.3" fill="#fff"/>'
      : '<ellipse cx="39" cy="48" rx="3.6" ry="4.6" fill="#263238"/><ellipse cx="61" cy="48" rx="3.6" ry="4.6" fill="#263238"/>' +
        '<circle cx="40.4" cy="46.2" r="1.3" fill="#fff"/><circle cx="62.4" cy="46.2" r="1.3" fill="#fff"/>';
    var mouth = (id === 'uncle' || id === 'brother' || id === 'cap')
      ? '<path d="M36 61 Q50 75 64 61 Q50 67 36 61Z" fill="#c24040"/><path d="M39 62.5 Q50 67 61 62.5 L59 66 Q50 69.5 41 66Z" fill="#fff"/>'
      : '<path d="M38 61 Q50 72 62 61 Q50 66 38 61Z" fill="#e11d48"/>';
    return '<circle cx="50" cy="50" r="48" fill="' + cfg.bg + '" stroke="#b8860b" stroke-width="3"/>' +
      '<ellipse cx="38" cy="28" rx="25" ry="16" fill="#fff" opacity=".38"/>' + behind +
      '<path d="M13 100 Q17 78 50 76 Q83 78 87 100Z" fill="' + cfg.shirt + '"/>' +
      '<path d="M42 76 L50 86 L58 76 L54 74 L50 79 L46 74Z" fill="#fff" opacity=".88"/>' +
      '<rect x="43" y="64" width="14" height="14" rx="5" fill="' + cfg.skin + '"/>' +
      '<ellipse cx="25" cy="50" rx="4.5" ry="6.5" fill="' + cfg.skin + '"/><ellipse cx="75" cy="50" rx="4.5" ry="6.5" fill="' + cfg.skin + '"/>' +
      '<ellipse cx="50" cy="47" rx="25" ry="27" fill="' + cfg.skin + '"/>' + hair +
      '<path d="M32 40 Q39 36.5 46 40 M54 40 Q61 36.5 68 40" fill="none" stroke="#4e342e" stroke-width="3" stroke-linecap="round"/>' +
      eyes + glasses +
      '<path d="M50 50 Q47.5 56.5 51.5 57.5" fill="none" stroke="#d99a63" stroke-width="2.2" stroke-linecap="round"/>' +
      mouth + extra +
      '<ellipse cx="33" cy="58" rx="5" ry="3" fill="#ff9e9e" opacity=".6"/><ellipse cx="67" cy="58" rx="5" ry="3" fill="#ff9e9e" opacity=".6"/>';
  }
  function animalAvatarInner(id) {
    if (id === 'cat') return '<circle cx="50" cy="50" r="48" fill="#ffe0b2" stroke="#b8860b" stroke-width="3"/>' +
      '<path d="M24 38 L20 12 L43 25Z M76 38 L80 12 L57 25Z" fill="#fb8c00"/>' +
      '<path d="M27 33 L25 20 L38 27Z M73 33 L75 20 L62 27Z" fill="#ffccbc"/>' +
      '<ellipse cx="50" cy="55" rx="31" ry="29" fill="#ffa726"/>' +
      '<path d="M38 29 L41 39 M50 27 L50 38 M62 29 L59 39" stroke="#e65100" stroke-width="4" stroke-linecap="round"/>' +
      '<ellipse cx="38" cy="52" rx="4" ry="5.5" fill="#263238"/><ellipse cx="62" cy="52" rx="4" ry="5.5" fill="#263238"/>' +
      '<circle cx="39.5" cy="50" r="1.4" fill="#fff"/><circle cx="63.5" cy="50" r="1.4" fill="#fff"/>' +
      '<ellipse cx="50" cy="68" rx="15" ry="10" fill="#fff3e0"/><path d="M45 63 Q50 60 55 63 Q52 68 50 68 Q48 68 45 63Z" fill="#e91e63"/>' +
      '<path d="M50 68 Q50 73 43 74 M50 68 Q50 73 57 74" fill="none" stroke="#6d4c41" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M12 62 L31 65 M14 73 L31 70 M88 62 L69 65 M86 73 L69 70" stroke="#8d6e63" stroke-width="2.4" stroke-linecap="round"/>' +
      '<path d="M28 88 Q50 98 72 88 L72 100 L28 100Z" fill="#00897b"/><circle cx="50" cy="93" r="5" fill="#ffd54f" stroke="#b8860b" stroke-width="2"/>';
    if (id === 'dog') return '<circle cx="50" cy="50" r="48" fill="#d7ccc8" stroke="#b8860b" stroke-width="3"/>' +
      '<ellipse cx="22" cy="52" rx="12" ry="28" fill="#6d4c41" transform="rotate(12 22 52)"/>' +
      '<ellipse cx="78" cy="52" rx="12" ry="28" fill="#6d4c41" transform="rotate(-12 78 52)"/>' +
      '<ellipse cx="50" cy="54" rx="30" ry="30" fill="#d7a86e"/>' +
      '<ellipse cx="65" cy="42" rx="11" ry="13" fill="#8d6e63" opacity=".75"/>' +
      '<ellipse cx="38" cy="50" rx="4" ry="5.5" fill="#263238"/><ellipse cx="62" cy="50" rx="4" ry="5.5" fill="#263238"/>' +
      '<circle cx="39.5" cy="48" r="1.4" fill="#fff"/><circle cx="63.5" cy="48" r="1.4" fill="#fff"/>' +
      '<ellipse cx="50" cy="68" rx="17" ry="12" fill="#fff8e1"/><ellipse cx="50" cy="62" rx="7" ry="5" fill="#263238"/>' +
      '<path d="M50 67 L50 72 M50 72 Q42 78 36 73 M50 72 Q58 78 64 73" fill="none" stroke="#6d4c41" stroke-width="2.8" stroke-linecap="round"/>' +
      '<path d="M43 76 Q50 80 57 76 L55 87 Q50 91 45 87Z" fill="#ff80ab"/>' +
      '<path d="M27 90 Q50 100 73 90 L73 100 L27 100Z" fill="#c62828"/><circle cx="50" cy="95" r="4.5" fill="#ffd54f"/>';
    if (id === 'panda') return '<circle cx="50" cy="50" r="48" fill="#e8f5e9" stroke="#b8860b" stroke-width="3"/>' +
      '<circle cx="25" cy="25" r="14" fill="#263238"/><circle cx="75" cy="25" r="14" fill="#263238"/>' +
      '<ellipse cx="50" cy="55" rx="33" ry="31" fill="#fff"/>' +
      '<ellipse cx="37" cy="50" rx="9" ry="13" fill="#263238" transform="rotate(-18 37 50)"/>' +
      '<ellipse cx="63" cy="50" rx="9" ry="13" fill="#263238" transform="rotate(18 63 50)"/>' +
      '<circle cx="38" cy="49" r="3.6" fill="#fff"/><circle cx="62" cy="49" r="3.6" fill="#fff"/>' +
      '<circle cx="38" cy="49" r="1.8" fill="#263238"/><circle cx="62" cy="49" r="1.8" fill="#263238"/>' +
      '<ellipse cx="50" cy="64" rx="6" ry="4.5" fill="#263238"/>' +
      '<path d="M50 68 Q50 73 43 74 M50 68 Q50 73 57 74" fill="none" stroke="#455a64" stroke-width="2.8" stroke-linecap="round"/>' +
      '<ellipse cx="31" cy="65" rx="5" ry="3" fill="#ffab91" opacity=".75"/><ellipse cx="69" cy="65" rx="5" ry="3" fill="#ffab91" opacity=".75"/>' +
      '<path d="M24 100 Q30 84 50 84 Q70 84 76 100Z" fill="#263238"/>' +
      '<path d="M72 82 Q84 72 88 58 Q76 62 70 74Z" fill="#43a047"/><path d="M73 84 Q82 76 87 64" fill="none" stroke="#2e7d32" stroke-width="3"/>';
    return '<circle cx="50" cy="50" r="48" fill="#fce4ec" stroke="#b8860b" stroke-width="3"/>' + // rabbit
      '<ellipse cx="35" cy="24" rx="10" ry="24" fill="#eceff1" transform="rotate(-9 35 24)"/>' +
      '<ellipse cx="65" cy="24" rx="10" ry="24" fill="#eceff1" transform="rotate(9 65 24)"/>' +
      '<ellipse cx="35" cy="25" rx="5" ry="17" fill="#f8bbd0" transform="rotate(-9 35 25)"/>' +
      '<ellipse cx="65" cy="25" rx="5" ry="17" fill="#f8bbd0" transform="rotate(9 65 25)"/>' +
      '<ellipse cx="50" cy="62" rx="30" ry="27" fill="#fafafa"/>' +
      '<ellipse cx="38" cy="58" rx="4" ry="5.5" fill="#263238"/><ellipse cx="62" cy="58" rx="4" ry="5.5" fill="#263238"/>' +
      '<circle cx="39.5" cy="56" r="1.4" fill="#fff"/><circle cx="63.5" cy="56" r="1.4" fill="#fff"/>' +
      '<path d="M45 67 Q50 64 55 67 Q52 71 50 71 Q48 71 45 67Z" fill="#ec407a"/>' +
      '<path d="M50 71 L50 75 M50 75 Q43 79 38 75 M50 75 Q57 79 62 75" fill="none" stroke="#8d6e63" stroke-width="2.5" stroke-linecap="round"/>' +
      '<rect x="45" y="76" width="10" height="9" rx="2" fill="#fff" stroke="#b0bec5" stroke-width="1.6"/><path d="M50 76 L50 85" stroke="#b0bec5" stroke-width="1.6"/>' +
      '<ellipse cx="32" cy="69" rx="5" ry="3" fill="#ffab91" opacity=".8"/><ellipse cx="68" cy="69" rx="5" ry="3" fill="#ffab91" opacity=".8"/>' +
      '<g fill="#ff80ab" stroke="#c2185b" stroke-width="1.5"><path d="M68 39 L55 31 Q53 44 67 45Z"/><path d="M70 39 L83 31 Q85 44 71 45Z"/></g><circle cx="69" cy="39" r="4" fill="#ffd54f"/>';
  }
  function birdAvatarInner(id) {
    var b = window.MJBirds && window.MJBirds[id];
    if (!b) return animalAvatarInner('rabbit'); // birds.js 沒載到也有頭像
    return '<circle cx="50" cy="50" r="48" fill="' + b.bg + '"/>' +
      '<use href="#img-' + id + '" clip-path="url(#bird-clip)"/>' +
      '<circle cx="50" cy="50" r="48" fill="none" stroke="#b8860b" stroke-width="3"/>';
  }
  function photoAvatarInner(id) { // 圖還沒到之前先畫人影，到了會自己蓋上去
    if (window.MJPhotos) MJPhotos.want(id);
    return '<circle cx="50" cy="50" r="48" fill="#dfe7ee"/>' +
      '<circle cx="50" cy="40" r="16" fill="#90a4ae"/><path d="M20 84 Q24 58 50 58 Q76 58 80 84 Q66 96 50 96 Q34 96 20 84Z" fill="#90a4ae"/>' +
      '<use href="#img-' + id + '" clip-path="url(#photo-clip)"/>' +
      '<circle cx="50" cy="50" r="48" fill="none" stroke="#b8860b" stroke-width="3"/>';
  }
  function avatarSVG(avatar, size, name) {
    var id = resolveAvatarId(avatar, name);
    var inner = MJ.isPhotoAvatar(id) ? photoAvatarInner(id) : /^(bird|dog[a-o])/.test(id) ? birdAvatarInner(id)
      : ['cat', 'dog', 'panda', 'rabbit'].indexOf(id) >= 0 ? animalAvatarInner(id) : humanAvatarInner(id);
    return '<svg class="avatar" data-avatar="' + id + '" viewBox="0 0 100 100" width="' +
      (size || 48) + '" height="' + (size || 48) + '" role="img" aria-label="' + avatarLabel(id) + '頭像">' +
      inner + '</svg>';
  }
  function catSVG(styleIdx, size, name) { return avatarSVG(styleIdx, size, name); }
  function renderAvatarPicker() {
    var grid = $('avatar-grid');
    if (!grid) return;
    var mine = window.MJPhotos ? MJPhotos.own() : [];
    var opts = mine.map(function (id) { return { id: id, label: '我的照片', own: true }; }).concat(AVATAR_OPTIONS);
    grid.innerHTML = '<button type="button" class="avatar-option avatar-photo-btn" id="btn-pick-photo"><b>📷</b><span>' +
      (mine.length ? '加新照片' : '用我的照片') + '</span></button>' + opts.map(function (opt) {
      var selected = opt.id === state.avatarId;
      var btn = '<button type="button" class="avatar-option' + (selected ? ' selected' : '') +
        '" data-avatar-option="' + opt.id + '" aria-pressed="' + selected + '" aria-label="選' + opt.label + '頭像">' +
        avatarSVG(opt.id, 92) + '<span>' + opt.label + '</span></button>';
      return !opt.own ? btn : '<div class="own-photo">' + btn +
        '<button type="button" class="own-photo-x" data-photo-del="' + opt.id + '" aria-label="刪除這張照片">✕ 刪除</button>' +
        '<div class="own-photo-ask hidden"><b>刪除這張？</b><button type="button" class="own-photo-yes">刪除</button>' +
        '<button type="button" class="own-photo-no">不要</button></div></div>';
    }).join('');
    Array.prototype.forEach.call(grid.querySelectorAll('.own-photo'), function (box) { // 按 ✕ 先問一次，才真的刪
      var ask = box.querySelector('.own-photo-ask'), id = box.querySelector('[data-photo-del]').getAttribute('data-photo-del');
      box.querySelector('.own-photo-x').addEventListener('click', function () {
        ensureAudio(); sfx('click');
        Array.prototype.forEach.call(grid.querySelectorAll('.own-photo-ask'), function (a) { a.classList.toggle('hidden', a !== ask); });
      });
      box.querySelector('.own-photo-no').addEventListener('click', function () { ask.classList.add('hidden'); });
      box.querySelector('.own-photo-yes').addEventListener('click', function () {
        var using = state.avatarId === id;
        MJPhotos.remove(id);
        if (using) selectAvatar(MJ.defaultAvatarForName(state.nickname)); else { ensureAudio(); sfx('click'); }
        renderAvatarPicker();
        toast(using ? '刪除了，頭像先換成「' + avatarLabel(state.avatarId) + '」' : '照片刪除了');
      });
    });
    $('btn-pick-photo').addEventListener('click', function () { ensureAudio(); sfx('click'); MJPhotos.pick(); });
    Array.prototype.forEach.call(grid.querySelectorAll('[data-avatar-option]'), function (btn) {
      btn.addEventListener('click', function () { selectAvatar(btn.getAttribute('data-avatar-option')); });
    });
  }
  function updateSelectedAvatarUI() {
    var ep = $('entry-avatar-preview'), el2 = $('entry-avatar-label');
    if (ep) ep.innerHTML = avatarSVG(state.avatarId, 56, state.nickname);
    if (el2) el2.textContent = avatarLabel(state.avatarId);
    var preview = $('selected-avatar-preview'), label = $('selected-avatar-label');
    if (preview) preview.innerHTML = avatarSVG(state.avatarId, 72);
    if (label) label.textContent = avatarLabel(state.avatarId);
    Array.prototype.forEach.call(document.querySelectorAll('[data-avatar-option]'), function (btn) {
      var selected = btn.getAttribute('data-avatar-option') === state.avatarId;
      btn.classList.toggle('selected', selected);
      btn.setAttribute('aria-pressed', selected);
    });
  }
  function selectAvatar(id) {
    state.avatarId = MJ.normalizeAvatarId(id, state.avatarId);
    localStorage.setItem('catmj-avatar', state.avatarId);
    if (window.MJPhotos) MJPhotos.useOwn(state.avatarId);
    updateSelectedAvatarUI();
    // 排行榜自己那列跟著目前選的頭像走（舊紀錄存的是舊頭像），換了立刻重畫
    var lb = $('lb-overlay');
    if (lb && !lb.classList.contains('hidden')) renderLb();
    if (window.Stairs) window.Stairs.onAvatarChange();
    if (window.Banqi) window.Banqi.onAvatarChange();
    if (window.Bluff) window.Bluff.onAvatarChange();
    if (window.Camel) window.Camel.onAvatarChange();
    if (window.Richman) window.Richman.onAvatarChange();
    if (window.Eleven) window.Eleven.onAvatarChange();
    if (window.Spy) window.Spy.onAvatarChange();
    if (window.Boom) window.Boom.onAvatarChange();
    if (window.Bang) window.Bang.onAvatarChange();
    if (window.Avalon) window.Avalon.onAvatarChange();
    if (window.Tale) window.Tale.onAvatarChange();
    if (window.DrawGame) window.DrawGame.onAvatarChange();
    if (window.SketchGame) window.SketchGame.onAvatarChange();
    ensureAudio(); sfx('click');
  }
  function openAvatarPicker() {
    ensureAudio(); sfx('click');
    renderAvatarPicker(); updateSelectedAvatarUI();
    $('avatar-overlay').classList.remove('hidden');
    var on = $('avatar-grid').querySelector('.selected'); // 頭像變多，直接捲到目前選的那個
    if (on) on.scrollIntoView({ block: 'center' });
  }
  function closeAvatarPicker() { $('avatar-overlay').classList.add('hidden'); }
  function seatClientId(seat) {
    // seat 是遊戲座位；連線身分在大廳順序裡，要先換算（打亂座位後才對得上）
    if (seat === state.mySeat && state.mode !== 'single') return state.clientId;
    var identity = state.identityOfGameSeat[seat];
    var s = state.lobbySeats[identity == null ? seat : identity];
    return s ? s.clientId : null;
  }
  function gameSeatOfIdentity(identity) {
    var s = state.gameSeatOfIdentity[identity];
    return s == null ? identity : s;
  }
  function findSpectator(clientId) {
    return state.spectators.filter(function (x) { return x.clientId === clientId; })[0] || null;
  }
  function spectatorPayloadList() {
    return state.spectators.map(function (x) {
      return { clientId: x.clientId, name: x.name, avatar: x.avatar,
        connected: x.connected, watchIdentity: x.watchIdentity };
    });
  }
  // 觀戰小提醒（一行）：沒有「看誰」按鈕列，直接點牌桌上玩家頭像切換觀看對象；
  // 點棄牌池/名牌仍看資訊面板，互不衝突。保留不要報牌提醒。
  function renderSpectatorBar() {
    var bar = $('spectator-bar');
    if (!bar) return;
    $('game').classList.toggle('spectating', state.spectator && !!state.view);
    if (!state.spectator || !state.view) { bar.classList.add('hidden'); bar.innerHTML = ''; bar._mjHtml = ''; return; }
    var v = state.view;
    // 手機橫向只顯示「👀 看「媽媽」・點頭像切換」，spec-extra 由 style.css 收起
    var html = '👀 <span class="spec-extra">觀戰中：</span>看「' + esc(v.players[state.mySeat].name) +
      '」・點頭像切換<span class="spec-extra">・不要報牌喔</span>';
    bar.classList.remove('hidden');
    if (bar._mjHtml === html) return;
    bar._mjHtml = html;
    bar.textContent = '';
    bar.innerHTML = html;
  }
  /* 觀戰時在手牌正上方大字標示「正在看：誰的牌」（不蓋棄牌、不蓋手牌） */
  function renderWatchLabel() {
    var el = $('watch-label'); if (!el) return;
    var on = state.spectator && state.view && state.view.players[state.mySeat];
    el.classList.toggle('hidden', !on);
    if (!on) return;
    var p = state.view.players[state.mySeat];
    setHTMLIfChanged(el, avatarSVG(p.avatar, 32, p.name) + '<span>正在看：<b>' + esc(p.name) + '</b> 的牌</span>');
    placeWatchLabel(); requestAnimationFrame(placeWatchLabel); setTimeout(placeWatchLabel, 350);
  }
  function placeWatchLabel() {
    var el = $('watch-label'), tile = document.querySelector('#hand .tile');
    if (!el || el.classList.contains('hidden') || !tile) return;
    var t = $('table').getBoundingClientRect(), pl = $('own-plate').getBoundingClientRect();
    var hy = tile.getBoundingClientRect().top, st = el.style;
    if (window.innerHeight > window.innerWidth) {
      var h = Math.max(32, Math.min(46, hy - pl.bottom - 6));
      st.left = '50%'; st.width = Math.min(420, window.innerWidth - 16) + 'px';
      st.height = h + 'px'; st.top = (hy - 3 - h) + 'px';
    } else {
      var x0 = pl.right + 8, w = Math.min(340, window.innerWidth - 8 - x0), hh = Math.max(36, Math.min(48, hy - t.bottom - 6));
      st.left = (x0 + w / 2) + 'px'; st.width = w + 'px'; st.height = hh + 'px'; st.top = (hy - 3 - hh) + 'px';
    }
  }
  // 觀戰切換觀看對象：通知房主改送該玩家的畫面；切換時取消進行中的瞇牌
  function setWatchIdentity(identity) {
    if (!state.spectator) return;
    if (MJ.spectatorWatchSeat(identity, state.gameSeatOfIdentity) < 0) return;
    if (identity === state.watchIdentity && state.view) return;
    ensureAudio(); sfx('click');
    state.watchIdentity = identity;
    var selfSpec = findSpectator(state.clientId);
    if (selfSpec) selfSpec.watchIdentity = identity; // 小頭像標示立刻跟著移
    cancelPeek(); state.peek.key = null;
    state.selectedTileIdx = -1;
    closePlayerInfo();
    if (state.spectatorTest && state.game) {
      // 觀戰測試（本機 AI 對局）：直接換成該家的畫面，含手牌與瞇牌判定
      state.mySeat = MJ.spectatorWatchSeat(identity, state.gameSeatOfIdentity);
      state.view = state.game.viewFor(state.mySeat);
      state.view.matchId = state.matchId;
      state.view.spectator = true; state.view.watchIdentity = identity;
      render(); pumpAI();
      return;
    }
    if (state.mode === 'guest')
      mqttPublish(topicToHost(), { type: 'watch', clientId: state.clientId, watchIdentity: identity });
    renderSpectatorBar();
  }
  // 大廳觀戰名單（房主可踢觀戰者，大廳與對局中皆可；客人只看名單）
  function renderSpectatorList() {
    var box = $('spectator-box'), list = $('spectator-list');
    if (!box || !list) return;
    if (!state.spectators.length) { box.classList.add('hidden'); list.innerHTML = ''; return; }
    box.classList.remove('hidden');
    list.innerHTML = state.spectators.map(function (x) {
      var kick = MJ.canKickSpectator({ mode: state.mode, hasSpectator: true })
        ? '<button type="button" class="kick-btn" data-kick-spectator="' + esc(x.clientId) +
          '" aria-label="踢掉觀戰者' + esc(x.name) + '" title="踢掉觀戰者' + esc(x.name) + '">✕</button>' : '';
      var me = x.clientId === state.clientId ? '（你）' : '';
      return '<div class="seat-row">' + avatarHTML(-1, 48, x.name, x.avatar) +
        '<div class="who">' + esc(x.name) + me + '（觀戰）</div>' +
        '<div class="st">' + (x.connected ? '觀戰中' : '離線中') + '</div>' + kick + '</div>';
    }).join('');
    Array.prototype.forEach.call(list.querySelectorAll('[data-kick-spectator]'), function (btn) {
      btn.addEventListener('click', function () {
        openKickSpectatorConfirm(btn.getAttribute('data-kick-spectator'));
      });
    });
  }
  function updateJoinRoleUI() {
    [['join-role-player', !state.joinAsSpectator], ['join-role-spectator', state.joinAsSpectator]]
      .forEach(function (pair) {
        var el = $(pair[0]); if (!el) return;
        el.classList.toggle('selected', pair[1]);
        el.setAttribute('aria-pressed', pair[1] ? 'true' : 'false');
      });
    var btn = $('btn-join-code');
    if (btn && !state.joinSearch)
      btn.textContent = state.joinAsSpectator ? '👀 加入觀戰' : '加入房間';
  }
  // 大廳切換上場/觀戰按鈕（客人）：開局前可互換，開局後觀戰者不能上場
  function updateSwitchRoleUI() {
    var btn = $('btn-switch-role');
    if (!btn) return;
    var show = state.mode === 'guest' && !state.inMatch;
    btn.classList.toggle('hidden', !show);
    if (show) btn.textContent = state.spectator ? '改成上場玩' : '👀 改成觀戰';
  }
  function voiceSeatFlags(seat) {
    var v = state.voice, flags = [];
    if (seat === state.mySeat) {
      if (v.on) flags.push('voice-on');
      if (v.on && (v.muted || (v.mode === 'ptt' && !v.pttHeld))) flags.push('muted');
      else if (v.speakingSelf) flags.push('speaking');
    } else {
      var cid = seatClientId(seat), peer = cid ? v.peers[cid] : null;
      if (peer && peer.pc && peer.pc.connectionState === 'connected') flags.push('voice-on');
      if (peer && (peer.speaking || peer.pttSpeaking)) flags.push('speaking');
    }
    return flags.join(' ');
  }
  // 每人名牌旁語音狀態牌（20261219-48）：只讀既有 peer 狀態顯示，
  // 不碰連通/修復邏輯。觀戰者看的那家照該玩家本人判定，不算觀戰者自己。
  function voiceBadgeForSeat(seat) {
    var v = state.voice;
    if (!state.view || (state.mode !== 'host' && state.mode !== 'guest')) return null;
    var p = state.view.players[seat];
    if (!p) return null;
    var isSelf = seat === state.mySeat && !state.spectator;
    if (isSelf) {
      return MJ.voiceSeatBadge({ isAI: p.isAI, isSelf: true, voiceOn: v.on,
        speaking: v.speakingSelf,
        muted: v.muted || (v.mode === 'ptt' && !v.pttHeld),
        anyConnected: voiceCounts().connected > 0 });
    }
    var identity = state.identityOfGameSeat[seat];
    var lobbySeat = state.lobbySeats[identity == null ? seat : identity];
    var cid = lobbySeat ? lobbySeat.clientId : null;
    var peer = cid && cid !== state.clientId ? v.peers[cid] : null;
    return MJ.voiceSeatBadge({ isAI: p.isAI, isSelf: false, hasPeer: !!peer,
      statusLabel: peer ? peerVoiceStatus(peer) : '',
      connLabel: peer ? peer.connLabel : '',
      speaking: !!(peer && (peer.speaking || peer.pttSpeaking)) });
  }
  function refreshVoiceSeatBadges() {
    Array.prototype.forEach.call(document.querySelectorAll('.voice-seat-badge'), function (el) {
      var badge = voiceBadgeForSeat(Number(el.getAttribute('data-voice-seat')));
      var text = badge ? badge.text : '';
      var cls = 'voice-seat-badge' + (badge ? ' ' + badge.cls : '');
      if (el.textContent !== text) el.textContent = text;
      if (el.className !== cls) el.className = cls;
      el.setAttribute('data-voice-cat', badge ? badge.cat : '');
    });
  }
  // 語音總覽文字：幾人連通/重連/連不上（AI 不算；自己未開就直說）
  function voiceOverviewText() {
    var v = state.voice;
    // 縮起狀態小牌只顯示短狀態文字（20261219-58）：未開啟／開啟／
    // 靜音／按住說話／重連／聲音被擋一眼看懂，不只剩圖示。
    if (!v.on) return voiceNet.down ? '🎙 沒有網路' : v.enabling ? '🎙 語音開啟中' : '🎙 語音未開啟';
    if (v.audioBlocked) return '🎙 聲音被擋';
    if (v.muted) return '🎙 已靜音';
    if (v.mode === 'ptt') return v.pttHeld ? '🎙 說話中' : '🎙 按住說話';
    var warn = 0, bad = 0;
    if (state.view) {
      state.view.players.forEach(function (p, seat) {
        var badge = voiceBadgeForSeat(seat);
        if (!badge) return;
        if (badge.cat === 'warn') warn++;
        else if (badge.cat === 'bad') bad++;
      });
    }
    if (bad) return '🎙 有人連不上';
    if (warn) return '🎙 重新連線中';
    return '🎙 語音開啟';
  }
  /* 麻將對局語音小牌：平常只有一顆，用顏色＋文字看連線狀況。
     ok 綠＝連上（人數含自己）、warn 黃＝等人/重連、bad 紅＝連不上/聲音被擋、off 灰＝未開。
     short 給橫向「按住說話」模式用（小牌旁還要放說話按鈕）。 */
  function voiceChip() {
    var v = state.voice;
    if (!v.on) return voiceNet.down ? { cat: 'off', full: '沒有網路', short: '沒網路' } : v.enabling ? { cat: 'warn', full: '語音開啟中', short: '開啟中' }
      : { cat: 'off', full: '語音未開啟', short: '未開啟' };
    if (v.audioBlocked) return { cat: 'bad', full: '聲音被擋', short: '被擋' };
    var counts = voiceCounts(), bad = Object.keys(v.peers).some(function (id) {
      return peerVoiceStatus(v.peers[id]).indexOf('連不上') === 0;
    });
    var chip = bad ? { cat: 'bad', full: '有人連不上', short: '連不上' }
      : counts.connecting ? { cat: 'warn', full: '重新連線中', short: '重連中' }
      : counts.connected ? { cat: 'ok', full: '已連線 ' + (counts.connected + 1) + ' 人',
        short: (counts.connected + 1) + ' 人' }
      : { cat: 'warn', full: '等待其他人', short: '等待中' };
    if (v.muted && v.mode !== 'ptt')
      chip.full = (chip.cat === 'ok' ? chip.short : chip.full) + '・已靜音';
    return chip;
  }
  // 麻將語音按鈕展開/縮起：展開後點旁邊、點完按鈕或 5 秒沒按都會自動縮回
  var voiceCollapseTimer = null;
  function setVoiceExpanded(on) {
    clearTimeout(voiceCollapseTimer);
    state.voice.barExpanded = !!on;
    state.voice.uiSig = ''; updateVoiceUI();
    if (on) voiceCollapseTimer = setTimeout(function () { setVoiceExpanded(false); }, 5000);
  }
  // 觀戰者小頭像標示：出現在被看玩家頭像旁邊，所有人看得到（名單經 view 同步）
  function spectatorBadgesHTML(seat) {
    if (!state.view || !state.inMatch || !state.spectators.length) return '';
    var identity = state.identityOfGameSeat[seat];
    var watchers = state.spectators.filter(function (x) {
      return x.connected !== false && x.watchIdentity === identity;
    });
    if (!watchers.length) return '';
    return '<span class="spec-watchers">' + watchers.map(function (x) {
      return '<span class="spec-watcher" title="' + esc(x.name) + ' 觀戰中" aria-label="' +
        esc(x.name) + ' 觀戰中">' + avatarSVG(x.avatar, 22, x.name) + '</span>';
    }).join('') + '</span>';
  }
  function avatarHTML(seat, size, name, avatar) {
    var turnNow = state.view && state.view.phase === 'discard' && state.view.current === seat;
    var avatarId = resolveAvatarId(avatar, name);
    return '<span class="avatar-wrap ' + voiceSeatFlags(seat) + (turnNow ? ' turn-now' : '') +
      '" data-seat="' + seat + '" data-avatar="' + avatarId + '">' +
      avatarSVG(avatarId, size, name) + spectatorBadgesHTML(seat) + '</span>';
  }
  /* 牌桌上的頭像＋正下方的「房主」「代打」牌子（代打：自己開的或離開由電腦打） */
  function seatAvatarHTML(seat, size, p) {
    var king = (state.mode === 'host' || state.mode === 'guest') && state.gameSeatOfIdentity[0] === seat;
    return window.__stairsBridge.hostAvatar(avatarHTML(seat, size, p.name, p.avatar), king, !!(p.autoplay || p.away));
  }
  /* 牌子佔的高度從頭像扣，牌桌才不會被擠：放得下就只縮一點，縮到太小就收起頭像、只留牌子 */
  function fitSeatTags() {
    var H = window.innerHeight, wide = window.innerWidth > H, key = window.innerWidth + 'x' + H;
    document.querySelectorAll('#game .host-av').forEach(function (h) {
      if (h.dataset.fit === key) return; h.dataset.fit = key;
      var av = h.querySelector('.avatar'), n = h.querySelectorAll('.host-tag').length; if (!av) return;
      h.classList.remove('no-face'); h.style.marginBottom = ''; av.style.removeProperty('width'); av.style.removeProperty('height');
      var a = parseFloat(getComputedStyle(av).width) || 0, own = h.closest('#own-bar'), low = wide ? H <= 520 && !h.closest('.side-opp') : own && H > 620 && window.innerWidth < 600, more = low ? !wide ? 24 : own ? 9 : 18 : h.closest('.side-opp') ? (wide ? H > 330 : H > 620) ? 17 : 0 : wide ? 12 : H > 620 ? 10 : 0; // more：這個位置還可以長高多少
      var w = Math.min(a, Math.floor(a + more - n * (H > 490 ? 16 : 13) - 2)); h.classList.toggle('no-face', w < 18);
      h.dataset.small = Math.floor(a - n * (H > 490 ? 16 : 13) - 2);
      if (low && w >= 18) h.style.marginBottom = (wide ? Math.min(0, a - w - n * 13 - 2) : Math.max(-14, Math.min(0, a - w - n * 16 - 2))) + 'px'; // 矮畫面：往下面的空位借，不要把整列撐高
      if (w >= 18 && w < a) { av.style.setProperty('width', w + 'px', 'important'); av.style.setProperty('height', w + 'px', 'important'); }
    });
  }
  window.addEventListener('resize', fitSeatTags);
  /* 牌排好後，對面那家往下借的位置若被牌用掉了，就收起頭像、牌子回到自己那一列 */
  function clearTopTag() {
    var h = document.querySelector('#opp-top .host-av'), last = h && h.lastElementChild;
    if (!h || !h.style.marginBottom || h.classList.contains('no-face')) return;
    var q = last.getBoundingClientRect(), hit = [].some.call(document.querySelectorAll('#field .tile, #opp-top .tile, #opp-top .tile-back, #opp-left .tile, #opp-left .tile-back, #opp-left .host-av, #opp-left .nameplate'), function (e) { return rectsHit(q, e.getBoundingClientRect(), 0); });
    if (hit) { h.classList.add('no-face'); h.style.marginBottom = ''; }
  }
  function pawSVG() {
    return '<svg viewBox="0 0 40 40" aria-hidden="true"><g fill="none" stroke="#dff5e3" stroke-width="2"><path d="M20 5 L33 20 L20 35 L7 20Z"/><path d="M20 13 L26 20 L20 27 L14 20Z"/></g></svg>';
  }

  /* ---------------- tile faces ---------------- */
  /* 牌面直接裁切使用者提供的傳統牌面參考圖（內嵌於 tiles-data.js 的
     window.TILES_DATA，依牌號 0-41 一張一張排），照抄原圖不重繪。牌背維持綠色。 */
  function tileFace(t) {
    return '<span class="tile-sprite tf' + t + '"></span>';
  }
  function tileHTML(t, cls, extra, inner) {
    return '<div class="tile ' + (cls || '') + '" ' + (extra || '') + ' title="' + MJ.tileName(t) + '">' + tileFace(t) + (inner || '') + '</div>';
  }
  function meldHTML(m, ownerSeat, reveal) {
    // 別人的暗槓四張全部蓋牌；自己的暗槓顯示牌面方便確認；結算 reveal 時公開
    if (m.type === 'ankong' && ownerSeat !== state.mySeat && !reveal) {
      var backs = [0, 1, 2, 3].map(function () {
        return '<div class="tile-back" style="width:21px;height:29px" title="暗槓">' + pawSVG() + '</div>';
      }).join('');
      return '<div class="meld" title="暗槓">' + backs + '</div>';
    }
    var disp = MJ.meldDisplayTiles(m, ownerSeat);
    var tiles = disp.tiles.map(function (t, i) {
      return tileHTML(t, 'sz-meld' + (i === disp.claimedIndex ? ' claimed' : ''));
    }).join('');
    return '<div class="meld">' + tiles + '</div>';
  }
  function flowersHTML(flowers) {
    if (!flowers.length) return '';
    return '<div class="flowers">' + flowers.map(function (t) { return tileHTML(t, 'sz-meld'); }).join('') + '</div>';
  }
  function backsHTML(n, vertical) {
    // 牌背張數與實際剩餘手牌一致（16 張起、摸牌 17、吃碰槓後減少），不截斷
    var out = '';
    for (var i = 0; i < n; i++) out += '<div class="tile-back">' + pawSVG() + '</div>';
    return '<div class="backs" data-hand-count="' + n + '" title="手牌 ' + n + ' 張">' + out + '</div>';
  }
  function plateHTML(p, seat, view) {
    var turn = view.current === seat && (view.phase === 'discard');
    var off = !p.isAI && !p.away && p.connected === false;
    var relCls = ['rel-bottom', 'rel-right', 'rel-top', 'rel-left'][(seat - state.mySeat + 4) % 4];
    // 連莊徽章：莊家連莊時名牌上大字「連N」，自己與其他人視角都看得到；
    // 徽章在名牌文字流內（不絕對定位），喊牌特寫蓋名牌時不互相擠壓版面。
    var streak = (p.isDealer && p.dealerStreak > 0)
      ? '<span class="streak-badge" title="莊家連莊 ' + p.dealerStreak + ' 次">連' + p.dealerStreak + '</span>' : '';
    return '<div class="nameplate ' + relCls + (turn ? ' turn' : '') + '" data-plate-seat="' + seat + '">' +
      '<span class="wind' + (p.isDealer ? ' dealer' : '') + '">' + MJ.WINDS[p.seatWind] + '</span>' +
      '<span>' + esc(p.name) + (p.isDealer ? '・莊' : '') + (off ? '（離線）' : '') + '</span>' + streak +
      '<span class="score">' + p.score + ' 元</span>' +
      '<span class="voice-seat-badge" data-voice-seat="' + seat + '" role="status"></span>' +
      '<span class="plate-overlay" data-overlay-seat="' + seat + '">' + plateOverlayHTML(seat) + '</span></div>';
  }

  /* ---------------- 聽牌瞇牌動畫 ----------------
     自己聽牌時摸牌：一開始牌面整張蓋住完全看不到，大拇指從最下方
     慢慢往上滑約 2.5 秒，牌面才由下往上慢慢露出全貌，
     全程搭配一開始就快、音量漸強的心跳聲（J 快版漸強）；
     自摸金光＋「自摸！」＋畫面震動。未聽牌不播，不拖慢節奏。
     代打中不播。連線客人用自己的手牌本地判定（view 已含 myHand/drawnTile）。 */
  function vibrateDevice(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) { /* iPhone Safari 不支援震動：靠畫面震動＋音效代替 */ }
  }
  function hidePeekOverlay() {
    var el = $('peek-overlay');
    if (el) { el.classList.add('hidden'); el.classList.remove('tsumo', 'frozen', 'revealed'); }
    $('game').classList.remove('screen-shake');
  }
  function cancelPeek() {
    clearTimeout(state.peek.timer);
    state.peek.active = false; state.peek.tsumo = false; state.peek.revealing = false;
    hidePeekOverlay();
  }
  function finishPeek() {
    if (!state.peek.active || state.peek.revealing) return;
    state.peek.revealing = true;
    var el = $('peek-overlay');
    if (el) el.classList.add('revealed');
    if (state.peek.tsumo && el) {
      el.classList.add('tsumo');
      var label = el.querySelector('.peek-label');
      if (label) label.innerHTML = '<span class="peek-ting">聽</span>自摸！';
      var game = $('game');
      game.classList.remove('screen-shake'); void game.offsetWidth;
      game.classList.add('screen-shake');
      vibrateDevice([180, 80, 280]);
      sfx('tsumo-burst');
      state.peek.timer = setTimeout(function () {
        state.peek.active = false; state.peek.tsumo = false; state.peek.revealing = false;
        hidePeekOverlay();
        if (state.view) render(); // 金光結束後顯示「自摸」按鈕讓玩家按
      }, 1150);
    } else {
      var label2 = el && el.querySelector('.peek-label');
      if (label2) label2.innerHTML = '<span class="peek-ting">聽</span>摸到' + waitTileName(state.peek.tile);
      sfx('draw');
      state.peek.timer = setTimeout(function () {
        state.peek.active = false; state.peek.revealing = false;
        hidePeekOverlay();
        if (state.view) render(); // 完整翻開停一下，再歸位正常打牌
      }, 320);
    }
  }
  // 瞇牌開始時，所有播報全部停掉（-70）：正在唸的立刻 cancel、
  // 排隊未唸的與未解鎖 pending 全清、已排定的擲骰播報也取消，
  // 心跳 2.5 秒內不讓任何播報開口蓋掉心跳；瞇牌中新進來的播報
  // 由 speak()/speakNow() 直接丟掉。語音通話不動。
  window.__suppressAnnounceForPeekTest = function () { suppressAnnounceForPeek(); };
  window.__dropOwnTurnAnnounceTest = window.__suppressAnnounceForPeekTest; // 舊測試掛鉤相容
  function maybeStartPeek(v) {
    if (state.myAutoplay) { if (state.peek.active) cancelPeek(); return; }
    if (!v || !v.myTurn || v.phase !== 'discard' || v.drawnTile == null) return;
    var key = v.prevailingWind + '|' + v.handNumber + '|' + v.wallRemaining + '|' +
      v.drawnTile + '|' + v.myHand.join(',');
    if (state.peek.key === key) return; // 同一次摸牌重複 render 不重播
    state.peek.key = key;
    var meldCount = v.players[state.mySeat].melds.length;
    var info = MJ.peekDrawInfo(v.myHand, v.drawnTile, meldCount);
    if (!info.tenpai) return; // 未聽牌：一般速度，不瞇牌
    state.peek.active = true;
    state.peek.tsumo = info.tsumo;
    state.peek.tile = v.drawnTile;
    state.peek.revealing = false;
    state.selectedTileIdx = -1;
    var el = $('peek-overlay');
    el.classList.remove('hidden', 'tsumo', 'frozen', 'revealed');
    el.style.removeProperty('--peek-delay');
    el.setAttribute('data-tile', v.drawnTile);
    // 牌面直接用遊戲同一張 tileHTML / tiles-data.js sprite，不另外畫圖示；
    // 大拇指指尖朝左橫壓牌面，一開始在牌下方慢慢往上滑，牌面由下往上露出，像真人瞇牌特寫。
    el.innerHTML = '<div class="peek-label"><span class="peek-ting">聽</span>聽牌中，摸牌！</div>' +
      '<div class="peek-stage"><div class="peek-fingers"></div>' +
      tileHTML(v.drawnTile, 'sz-peek') +
      '<div class="peek-veil"></div><div class="peek-glint"></div>' +
      '<div class="peek-thumb"><span class="peek-nail"></span></div></div>' +
      '<div class="peek-caption">慢慢瞇…</div>';
    suppressAnnounceForPeek();
    ensureAudio();
    sfx('heartbeat'); // J 快版漸強：一開始就快（恆定約150bpm）、音量漸強到翻開
    vibrateDevice([50, 350, 50, 350, 50, 350, 50, 350, 60, 340, 60, 340, 80]); // 跟心跳恆定快節奏同步
    clearTimeout(state.peek.timer);
    state.peek.timer = setTimeout(finishPeek, 2500);
  }

  /* ---------------- 自己聽牌提示（只有自己畫面，不進 view 同步） ---------------- */
  function waitTileName(tile) {
    if (tile >= 27 && tile <= 30) return MJ.WINDS[tile - 27] + '風';
    if (tile === 31) return '紅中';
    if (tile === 32) return '發財';
    if (tile === 33) return '白板';
    return MJ.tileName(tile);
  }
  function ownTenpaiInfo(v) {
    if (!v || v.phase === 'over' || v.phase === 'matchOver') return null;
    var me = v.players[state.mySeat];
    if (!me) return null;
    var waits = null;
    if (v.myTurn && v.drawnTile != null) {
      var peekInfo = MJ.peekDrawInfo(v.myHand, v.drawnTile, me.melds.length);
      if (peekInfo.tenpai) waits = peekInfo.waits;
    } else if (v.myHand.length % 3 === 1) {
      waits = MJ.waitingTiles(v.myHand, me.melds.length);
    }
    if (!waits || !waits.length) return null;
    var seen = new Array(34).fill(0);
    v.myHand.forEach(function (t) { if (t < 34) seen[t]++; });
    v.players.forEach(function (p) {
      p.discards.forEach(function (t) { if (t < 34) seen[t]++; });
      p.melds.forEach(function (m) {
        (m.tiles || []).forEach(function (t) { if (t != null && t < 34) seen[t]++; });
      });
    });
    return waits.map(function (tile) {
      return { tile: tile, remaining: Math.max(0, 4 - seen[tile]) };
    });
  }
  /* ---------- 聽牌預覽（20261222-78）：打哪張聽幾洞、吃碰槓後能不能聽 ----------
     只用自己的手牌＋桌上看得到的牌在本機算，房主/客人/單人都一樣，不進 view 同步。 */
  function tingSeenCounts(v) {
    var seen = new Array(34).fill(0);
    v.myHand.forEach(function (t) { if (t < 34) seen[t]++; });
    v.players.forEach(function (p) {
      p.discards.forEach(function (t) { if (t < 34) seen[t]++; });
      p.melds.forEach(function (m) {
        (m.tiles || []).forEach(function (t) { if (t != null && t < 34) seen[t]++; });
      });
    });
    return seen;
  }
  function tingWithout(hand, tiles) {
    var rest = hand.slice();
    for (var i = 0; i < tiles.length; i++) {
      var k = rest.indexOf(tiles[i]);
      if (k < 0) return null;
      rest.splice(k, 1);
    }
    return rest;
  }
  function tingWaitInfo(waits, seen) {
    var list = waits.map(function (w) { return { tile: w, remaining: Math.max(0, 4 - seen[w]) }; });
    var total = list.reduce(function (s, w) { return s + w.remaining; }, 0);
    return { waits: list, total: total };
  }
  // 手上 3n+2 張：每一種牌打出去後聽什麼。回傳 { 牌: {waits, total} }
  function tingDiscardMap(hand, meldCount, seen) {
    var map = {}, done = {};
    hand.forEach(function (t) {
      if (done[t] || t >= 34) return;
      done[t] = true;
      var waits = MJ.waitingTiles(tingWithout(hand, [t]), meldCount);
      if (waits.length) map[t] = tingWaitInfo(waits, seen);
    });
    return map;
  }
  function tingBest(map) { // 聽最多張的打法（同張數比洞數）
    var best = null;
    Object.keys(map).forEach(function (k) {
      var e = map[k];
      if (!best || e.total > best.total ||
          (e.total === best.total && e.waits.length > best.waits.length))
        best = { discard: Number(k), waits: e.waits, total: e.total };
    });
    return best;
  }
  var tingDiscardCache = { key: '', map: null };
  function tingDiscardInfo(v) {
    if (!v || state.spectator || state.myAutoplay || state.peek.active ||
        !v.myTurn || v.phase !== 'discard' || v.myHand.length % 3 !== 2) return null;
    var me = v.players[state.mySeat];
    if (!me) return null;
    var seen = tingSeenCounts(v);
    var key = v.myHand.join(',') + '|' + me.melds.length + '|' + seen.join('');
    if (tingDiscardCache.key !== key)
      tingDiscardCache = { key: key, map: tingDiscardMap(v.myHand, me.melds.length, seen) };
    return tingDiscardCache.map;
  }
  // 別人打牌、自己可以吃碰槓時：每個動作做了之後最好能聽什麼
  var tingClaimCache = { key: '', info: null };
  function tingClaimInfo(v) {
    if (!v || !v.claimOptions || v.phase !== 'claim' || v.claimTile == null ||
        state.spectator || state.myAutoplay || state.peek.active) return null;
    var me = v.players[state.mySeat], o = v.claimOptions, c = v.claimTile;
    if (!me) return null;
    var seen = tingSeenCounts(v), m = me.melds.length;
    var key = v.myHand.join(',') + '|' + m + '|' + c + '|' + JSON.stringify(o) + '|' + seen.join('');
    if (tingClaimCache.key === key) return tingClaimCache.info;
    var info = { pong: null, kong: null, chi: [], chiBest: null }, any = false;
    if (o.pong) {
      var pr = tingWithout(v.myHand, [c, c]);
      if (pr) info.pong = tingBest(tingDiscardMap(pr, m + 1, seen));
    }
    if (o.kong) {
      var kr = tingWithout(v.myHand, [c, c, c]);
      var kw = kr ? MJ.waitingTiles(kr, m + 1) : [];
      if (kw.length) { info.kong = tingWaitInfo(kw, seen); info.kong.discard = null; }
    }
    (o.chi || []).forEach(function (pair, i) {
      var cr = tingWithout(v.myHand, pair);
      var best = cr ? tingBest(tingDiscardMap(cr, m + 1, seen)) : null;
      info.chi[i] = best;
      if (best && (!info.chiBest || best.total > info.chiBest.total ||
          (best.total === info.chiBest.total && best.waits.length > info.chiBest.waits.length))) {
        info.chiBest = best; info.chiBest.pair = pair;
      }
    });
    any = !!(info.pong || info.kong || info.chiBest);
    tingClaimCache = { key: key, info: any ? info : null };
    return tingClaimCache.info;
  }
  // 已經聽牌時：吃或碰之後還是聽牌，而且能胡的牌一樣多或更多張（自動摸牌遇到這種要停下來問）
  function claimKeepsTing(v) {
    var info = tingClaimInfo(v);
    if (!info) return false;
    var now = tingWaitInfo(MJ.waitingTiles(v.myHand, v.players[state.mySeat].melds.length), tingSeenCounts(v)).total;
    return [info.pong, info.chiBest].some(function (e) { return !!e && e.total >= now; });
  }
  function tingWaitsHTML(waits) {
    var shown = waits.slice(0, 5);
    return shown.map(function (w) {
      return '<span class="ting-wait">' + tileHTML(w.tile, 'sz-wait ting-mini') +
        '<span class="ting-left">剩' + w.remaining + '</span></span>';
    }).join('') + (waits.length > shown.length ? '<span class="ting-left">…</span>' : '');
  }
  function tingClaimLines(info) {
    var lines = [];
    if (info.chiBest) lines.push('吃<span class="ting-arrow">→</span>打' + esc(MJ.tileName(info.chiBest.discard)) +
      ' 聽' + info.chiBest.waits.length + '洞 ' + tingWaitsHTML(info.chiBest.waits));
    if (info.pong) lines.push('碰<span class="ting-arrow">→</span>打' + esc(MJ.tileName(info.pong.discard)) +
      ' 聽' + info.pong.waits.length + '洞 ' + tingWaitsHTML(info.pong.waits));
    if (info.kong) lines.push('槓<span class="ting-arrow">→</span>直接聽' + info.kong.waits.length + '洞 ' +
      tingWaitsHTML(info.kong.waits));
    return lines;
  }
  function tingLandscapePhone() {
    return window.innerWidth > window.innerHeight && window.innerHeight <= 520;
  }
  var tenpaiCache = { key: '', html: null, cls: '' }; // 紅底橫幅已移除，只留圖示聽牌列
  function renderTenpaiHint(v) {
    var hint = $('wait-hint');
    if (!hint) return;
    // 聽牌判定（waitingTiles）不便宜：手牌/門前/可見牌沒變就用快取
    var cacheKey = v.myHand.join(',') + '|' + v.myTurn + '|' + v.drawnTile + '|' +
      v.players.map(function (p) {
        return p.discards.join('.') + '/' + p.melds.map(function (m) { return (m.tiles || []).join('.'); }).join('.');
      }).join('|') + '|' + v.phase + '|' + v.claimTile + '|' + JSON.stringify(v.claimOptions || null) +
      '|' + (state.selectedTileIdx >= 0) + '|' + tingLandscapePhone() + '|' + !!state.spectator +
      !!state.myAutoplay + !!state.autoDraw + !!state.peek.active;
    if (tenpaiCache.key === cacheKey && tenpaiCache.html !== null) {
      if (hint._mjHtml !== tenpaiCache.html) { hint.className = tenpaiCache.cls; setHTMLIfChanged(hint, tenpaiCache.html); }
      return;
    }
    var waits = ownTenpaiInfo(v);
    if (waits && waits.length) {
      hint.className = 'tenpai-hint';
      hint.innerHTML = '<span class="tenpai-badge">聽牌</span><span class="tenpai-waits">' +
        waits.map(function (w) {
          return '<span class="tenpai-wait">' + tileHTML(w.tile, 'sz-wait') +
            '<span>' + waitTileName(w.tile) + '<br>剩 ' + w.remaining + ' 張</span></span>';
        }).join('') + '</span>';
      tenpaiCache = { key: cacheKey, html: hint.innerHTML, cls: hint.className };
      hint._mjHtml = hint.innerHTML;
      return;
    }
    hint.className = '';
    var tingMap = tingDiscardInfo(v), tingClaim = tingClaimInfo(v);
    if (tingClaim && tingLandscapePhone()) {
      // 橫向手機：吃碰槓後能聽什麼放在自己名牌右邊（狀態列變兩行會蓋到自己的棄牌）
      hint.innerHTML = '<div class="ting-claim">' + tingClaimLines(tingClaim).map(function (l) {
        return '<div>' + l + '</div>';
      }).join('') + '</div>';
    } else if (tingMap) {
      // 打牌：手牌上紅圈標聽幾洞；選了牌後細節顯示在狀態列，這裡只留說明
      hint.innerHTML = Object.keys(tingMap).length && (state.selectedTileIdx < 0 || oldTablet()) // 舊 iPad 選牌後也留著，按鈕寬度才不會變
        ? '<span class="ting-legend"><span class="ting-badge-demo">2</span>打有紅圈的牌就能聽，數字是聽幾洞</span>'
        : '';
    } else if (v.waitHint && v.waitHint.length && v.phase === 'discard' && v.myTurn) {
      hint.innerHTML = '<span>打一張可聽：</span>' + v.waitHint.slice(0, 6).map(function (w) {
        return tileHTML(w.tile, 'sz-wait') + '<span>×' + w.remaining + '</span>';
      }).join('');
    } else hint.innerHTML = '';
    tenpaiCache = { key: cacheKey, html: hint.innerHTML, cls: hint.className };
    hint._mjHtml = hint.innerHTML;
  }


  /* ---------------- 自動摸牌（66，聽牌時） ----------------
     開啟後：吃/碰/槓自動不要（不跳操作打斷），但吃碰後還聽牌、能胡的牌沒變少時停下來問；自己回合摸牌瞇牌照常、
     沒自摸就自動打出摸到的那張。可以胡（放槍/自摸）一律停下來
     顯示胡/不要，絕不自動放過。隨時可取消（含瞇牌中）；
     不再聽牌或這局結束自動關閉。觀戰/代打中不顯示。 */
  function setAutoDraw(on, silent) {
    state.autoDraw = !!on;
    state.autoDrawKey = null;
    clearTimeout(state.autoDrawTimer);
    if (!silent) toast(on ? '🤖 自動摸牌開啟，可轉聽時會問你' : '自動摸牌取消');
    if (state.view) render();
  }
  window.__autoDrawTest = function () { return state.autoDraw; };
  function renderAutoDraw(v) {
    var btn = $('btn-autodraw');
    if (!btn) return;
    var tenpai = $('wait-hint') && $('wait-hint').classList.contains('tenpai-hint');
    if (state.autoDraw && (!tenpai || v.phase === 'over' || v.phase === 'matchOver' ||
        state.spectator || state.myAutoplay)) {
      state.autoDraw = false; state.autoDrawKey = null;
      clearTimeout(state.autoDrawTimer);
    }
    var show = !state.spectator && !state.myAutoplay && tenpai &&
      v.phase !== 'over' && v.phase !== 'matchOver';
    btn.classList.toggle('hidden', !show);
    btn.classList.toggle('on', state.autoDraw);
    btn.innerHTML = state.autoDraw
      ? '<span><span class="autodraw-extra">🤖 </span>自動<span class="autodraw-extra">摸牌中</span></span><span class="autodraw-cancel">✕<span class="autodraw-word"> 取消</span></span>'
      : '<span><span class="autodraw-extra">🤖 </span>自動摸牌<span class="autodraw-extra">・開啟</span></span>';
    if (!state.autoDraw || !show) return;
    // 可以胡就停：不自動不要、不自動打出，顯示胡/不要給玩家決定
    if (v.claimOptions && v.claimOptions.hu) return;
    if (v.myTurn && v.selfOptions && v.selfOptions.hu) return;
    // 吃碰後能胡的牌一樣多或更多：停下來讓玩家選，按「不要」就繼續自動摸牌
    if (v.claimOptions && claimKeepsTing(v)) { clearTimeout(state.autoDrawTimer); return; }
    var action = null, key = null;
    if (v.claimOptions) { action = { kind: 'pass' }; key = 'pass|' + v.wallRemaining + '|' + v.claimTile; }
    else if (v.myTurn && v.phase === 'discard' && v.drawnTile != null && !state.peek.active) {
      action = { kind: 'discard', tile: v.drawnTile };
      key = 'discard|' + v.wallRemaining + '|' + v.drawnTile;
    }
    if (!action || state.autoDrawKey === key) return;
    state.autoDrawKey = key;
    clearTimeout(state.autoDrawTimer);
    var trySend = function () {
      if (!state.autoDraw) return;
      if (!annGateOpenForAction()) { // 停頓中先等，不跳 toast
        state.autoDrawTimer = setTimeout(trySend, 300); return;
      }
      if (state.peek.active) { state.autoDrawTimer = setTimeout(trySend, 300); return; }
      sendAction(action);
    };
    state.autoDrawTimer = setTimeout(trySend, 350);
  }

  /* ---------------- 胡牌大動畫：煙火金光約2秒，點一下跳過進結算 ---------------- */
  function settlementKey(v) {
    if (!v || !v.settlement) return null;
    var s = v.settlement;
    return [state.matchId || '', v.prevailingWind, v.handNumber, v.dealer,
      s.type, s.winner, s.amount, v.players.map(function (p) { return p.score; }).join(',')].join('|');
  }
  function observeSettlement(v) {
    var key = settlementKey(v);
    if (!key || key === state.lastSettlementKey) return;
    state.lastSettlementKey = key;
    if (v.settlement.type === 'win' && v.settlement.winner != null)
      state.matchHuCounts[v.settlement.winner] = (state.matchHuCounts[v.settlement.winner] || 0) + 1;
    if (v.phase === 'matchOver') recordMatch(v);
  }
  function cancelHuAnimation() {
    clearTimeout(state.huAnim.timer);
    (state.huAnim.popTimers || []).forEach(clearTimeout);
    state.huAnim.active = false; state.huAnim.popTimers = [];
    var el = $('hu-overlay');
    if (el) el.classList.add('hidden');
  }
  function finishHuAnimation() {
    if (!state.huAnim.active) return;
    state.huAnim.doneKey = state.huAnim.key;
    cancelHuAnimation();
    if (state.view) render();
  }
  function startHuAnimation(v, key) {
    var s = v.settlement, winner = v.players[s.winner];
    var selfDraw = !!s.selfDraw;
    state.huAnim.active = true; state.huAnim.key = key;
    var colors = ['#ffd54f', '#ff7043', '#4fc3f7', '#81c784', '#f48fb1', '#fff176'];
    var count = oldTablet() ? 12 : selfDraw ? 64 : 40; // 舊 iPad 煙火少一點，不然整個卡住
    var sparks = '';
    for (var i = 0; i < count; i++) {
      var left = (i * 37 + 11) % 100, top = (i * 53 + 7) % 88;
      var delay = ((i * 29) % 110) / 100, size = 7 + (i % 4) * 3;
      sparks += '<span class="hu-spark" style="left:' + left + '%;top:' + top +
        '%;width:' + size + 'px;height:' + size + 'px;background:' + colors[i % colors.length] +
        ';animation-delay:' + delay + 's"></span>';
    }
    var el = $('hu-overlay');
    el.className = selfDraw ? 'tsumo' : '';
    el.innerHTML = '<div class="hu-rays"></div>' + sparks +
      '<div class="hu-card">' + avatarSVG(winner.avatar, selfDraw ? 118 : 96, winner.name) +
      '<div class="hu-title">' + (selfDraw ? '自摸！' : '胡牌！') + '</div>' +
      '<div class="hu-winner">' + esc(winner.name) + (selfDraw ? ' 自摸' : ' 胡牌') +
      '・' + s.totalTai + ' 台・' + s.amount + ' 元</div>' +
      '<div class="hu-skip">點一下跳過，看結算</div></div>';
    el.classList.remove('hidden');
    ensureAudio(); sfx('hu');
    vibrateDevice(selfDraw ? [180, 80, 280] : [90, 60, 140]);
    state.huAnim.popTimers = [250, 650, 1100, 1550].map(function (ms, i) {
      return setTimeout(function () {
        if (state.huAnim.active) { sfx('firework'); if (selfDraw && i % 2 === 0) sfx('hu'); }
      }, ms);
    });
    clearTimeout(state.huAnim.timer);
    if (!state.huAnim.frozen)
      state.huAnim.timer = setTimeout(finishHuAnimation, 2000);
  }
  function maybeShowHuAnimation(v) {
    if ((v.phase === 'over' || v.phase === 'matchOver') &&
        v.settlement && v.settlement.type === 'win') {
      var key = settlementKey(v);
      if (state.huAnim.doneKey === key) return false;
      if (!(state.huAnim.active && state.huAnim.key === key)) startHuAnimation(v, key);
      return true;
    }
    if (state.huAnim.active) cancelHuAnimation();
    return false;
  }

  /* ---------------- rendering ---------------- */
  // 只在 HTML 真的變了才寫 DOM：點選手牌等小變化不必整桌重建
  // （頭像 SVG、牌背、棄牌池沒變就保留原 DOM，手機重繪便宜很多）。
  function setHTMLIfChanged(el, html) {
    if (!el || el._mjHtml === html) return false;
    el._mjHtml = html;
    el.innerHTML = html;
    return true;
  }
  function showScreen(id) {
    state.screen = id;
    ['entry', 'hall', 'home', 'lobby', 'game', 'big2', 'stairs', 'banqi', 'draw', 'sketch', 'bluff', 'camel', 'richman', 'eleven', 'spy', 'boom', 'avalon', 'tale', 'bang'].forEach(function (s) {
      var el = $(s); if (el) el.classList.toggle('hidden', s !== id);
    });
    updateVoiceUI();
  }
  /* 橫向棄牌動態大小（20261219-58）：每家依自己目前棄牌張數重算，
     目的永遠盡量最大。左右家一排最多 8 張（9～16 第二排維持基本
     尺寸、17～24 第三排才縮）；對家/自己門前寬，一排擺更長。
     只寫 CSS 變數；直向走 layoutPortraitPools（61）。 */
  function layoutDiscardPools(counts) {
    var field = $('field'), badge = $('center-badge');
    if (!field) return;
    var ids = ['pool-left', 'pool-right', 'pool-top', 'pool-bottom'];
    var landscape = window.matchMedia &&
      window.matchMedia('(orientation: landscape)').matches;
    if (!counts) {
      counts = {};
      ids.forEach(function (id) {
        var el = $(id);
        counts[id] = el ? Number(el.dataset.count || 0) : 0;
      });
    }
    var fr = field.getBoundingClientRect();
    fr = { width: fr.width, height: fr.height - (parseFloat(field.style.paddingBottom) || 0) };
    var br = badge ? badge.getBoundingClientRect() : { width: 60, height: 60 };
    if (!landscape) { layoutPortraitPools(ids, counts, fr, br); return; }
    if (fr.width < 200 || fr.height < 70 || !isFinite(fr.width) || !isFinite(fr.height)) {
      // 旋轉當下量到未穩定尺寸：不要留著舊的壓扁變數，先給基本尺寸，
      // 之後 scheduleActionLayout 的多次延遲重算會再精算放大。
      ids.forEach(function (id) {
        var el = $(id);
        if (!el) return;
        var side = id === 'pool-left' || id === 'pool-right';
        el.style.setProperty('--pool-tile-w', side ? '21px' : '24px');
        el.style.setProperty('--pool-max-w', side ? '176px' : '100%');
      });
      return;
    }
    var sideAvail = Math.max(120, (fr.width - br.width) / 2 - 11);
    var wideAvail = Math.max(220, fr.width - 52);
    var scale = Math.min(1.13, sideAvail / 248,
      Math.max(0.6, (window.innerHeight - 210) / 180));
    var sideWidth = function (n) {
      if (n <= 0) return 30 * scale;
      var cap = n <= 3 ? 47 : n === 4 ? 44 : n === 5 ? 41 : n === 6 ? 37 :
        n === 7 ? 33.5 : n <= 16 ? 30 : 21;
      var perRow = Math.min(n, 8);
      return Math.min(cap * scale, (sideAvail - (perRow - 1)) / perRow);
    };
    var wideWidth = function (n) {
      if (n <= 0) return 41 * scale;
      var cap = n <= 8 ? 41 : n <= 16 ? 31.9 : 30;
      return Math.min(cap * scale, (wideAvail - (n - 1)) / n);
    };
    var widths = {
      'pool-left': sideWidth(counts['pool-left'] || 0),
      'pool-right': sideWidth(counts['pool-right'] || 0),
      'pool-top': wideWidth(counts['pool-top'] || 0),
      'pool-bottom': wideWidth(counts['pool-bottom'] || 0)
    };
    var rowsOf = function (id) {
      var n = counts[id] || 0;
      if (n <= 0) return 0;
      return (id === 'pool-left' || id === 'pool-right') ? Math.ceil(n / 8) : 1;
    };
    var heightOf = function (id) {
      var rows = rowsOf(id);
      return rows ? widths[id] * 41 / 30 * rows + (rows - 1) : 0;
    };
    var poolH = heightOf('pool-top') + heightOf('pool-bottom');
    var sideH = Math.max(heightOf('pool-left'), heightOf('pool-right'));
    var totalH = poolH + Math.max(sideH, br.height);
    var availH = Math.min(fr.height - 2,
      window.innerHeight * (window.innerHeight <= 520 ? 0.45 : 0.4));
    var extraH = window.innerHeight > 520 ? 34 : 4; // 下池 padding/列間距
    if (totalH + extraH > availH && totalH > 0) {
      // 中央徽章不會跟著縮：徽章比左右池高時，只縮上下池的預算
      var factor = sideH >= br.height
        ? (availH - extraH) / totalH
        : (availH - extraH - br.height) / Math.max(1, poolH);
      factor = Math.max(0.5, Math.min(1, factor));
      ids.forEach(function (id) { widths[id] *= factor; });
    }
    ids.forEach(function (id) {
      var el = $(id), n = counts[id] || 0, w = widths[id];
      if (!el) return;
      if (!isFinite(w) || w < 12) w = 15; // 量測異常 fallback，不壓扁
      if (w > 47) w = 47;
      el.style.setProperty('--pool-tile-w', w.toFixed(2) + 'px');
      var maxW = (id === 'pool-left' || id === 'pool-right')
        ? Math.min(sideAvail + 4, 8 * w + 11)
        : Math.min(wideAvail + 4, Math.max(w + 4, n * w + Math.max(0, n - 1) + 4));
      el.style.setProperty('--pool-max-w', maxW.toFixed(2) + 'px');
      el.dataset.rows = rowsOf(id);
    });
  }
  /* 直向棄牌（66 改版，照核准示意圖）：上家／下家兩直行，第一張在
     上方往下排、一直行最多 8 張，第 9 張起第二直行（靠中央徽章）；
     自己／對家橫排一排最多 8 張、一律左靠（對家在直行上方、自己在
     直行下方）。四家共同牌寬依張數動態重算：棄牌少放大、進第二
     直行／第二排縮小，保證不壓名牌／徽章／狀態列。 */
  function layoutPortraitPools(ids, counts, fr, br) {
    var gap = 1;
    var colsOf = function (n) { return Math.max(1, Math.ceil(n / 8)); };
    var rowsOf = function (n) { return Math.ceil(n / 8); };
    var set = function (id, w) {
      var el = $(id), n = counts[id] || 0;
      if (!el) return;
      var h = w * 41 / 30;
      el.style.setProperty('--pool-tile-w', w.toFixed(2) + 'px');
      if (id === 'pool-left' || id === 'pool-right') {
        var cols = colsOf(n), rows = Math.max(1, Math.min(8, n));
        el.style.setProperty('--pool-max-w', (cols * w + (cols - 1) * gap + 0.9).toFixed(2) + 'px');
        el.style.setProperty('--pool-col-h', (rows * h + (rows - 1) * gap + 0.9).toFixed(2) + 'px');
        el.dataset.rows = cols;
      } else {
        el.style.setProperty('--pool-max-w', (8 * w + 7 * gap + 0.9).toFixed(2) + 'px');
        el.dataset.rows = rowsOf(n);
      }
    };
    if (!(fr.width >= 120) || !(fr.height >= 120)) { // 旋轉當下還沒量穩
      ids.forEach(function (id) { set(id, 15); });
      return;
    }
    var nL = counts['pool-left'] || 0, nR = counts['pool-right'] || 0;
    var nT = counts['pool-top'] || 0, nB = counts['pool-bottom'] || 0;
    var sideRows = Math.max(1, Math.min(8, Math.max(nL, nR)));
    // 自己／對家照實際最多那家的張數留寬度（最多 8 張），棄牌少時不先空出 8 張的位置
    var rowTiles = Math.max(1, Math.min(8, Math.max(nT, nB)));
    var badgeW = Math.max(br.width, 84);
    var fits = function (w) {
      var h = w * 41 / 30;
      var height = rowsOf(nT) * (h + gap) + sideRows * (h + gap) +
        rowsOf(nB) * (h + gap) + 10;
      var width = colsOf(nL) * (w + gap) + badgeW + colsOf(nR) * (w + gap) + 8;
      var rowWidth = 4 + rowTiles * w + (rowTiles - 1) * gap; // 自己／對家左靠固定起點 4px
      return height <= fr.height && width + 4 <= fr.width && rowWidth + 8 <= fr.width;
    };
    var w = window.innerWidth > 700 ? 46 : fr.width >= 420 ? 34 : 30; // 平板直拿地方大，牌放大
    while (w > 13 && !fits(w)) w -= 0.5;
    ids.forEach(function (id) { set(id, w); });
    $('field').dataset.poolTileW = w.toFixed(1);
  }
  /* 直向語音小牌：平常放在自己名牌右邊的空位，不另外佔一排；
     會碰到名牌、聽牌提示或自動摸牌按鈕時，才退回自己一排。 */
  function layoutVoiceBar() {
    var own = $('own-bar'), bar = $('voice-bar-game');
    if (!own || !bar) return;
    own.classList.remove('voice-row');
    if (window.innerWidth > window.innerHeight || !bar.children.length) return;
    var rects = [];
    Array.prototype.forEach.call(bar.children, function (el) {
      if (!el.classList.contains('voice-actions')) rects.push(el.getBoundingClientRect());
    });
    var hit = Array.prototype.some.call(
      own.querySelectorAll('.nameplate, #wait-hint > *, #btn-autodraw'), function (el) {
        var q = el.getBoundingClientRect();
        return q.width > 1 && rects.some(function (r) {
          return r.left < q.right + 4 && r.right > q.left - 4 && r.top < q.bottom + 2 && r.bottom > q.top - 2;
        });
      });
    if (hit) own.classList.add('voice-row');
  }
  /* 左右兩家門前牌：吃碰槓和花牌多到會伸進狀態列（或超出牌桌）時才縮小排緊，
     牌少維持 style.css 原本大小。先縮牌，縮到 14px 還放不下才連頭像、名牌一起縮。 */
  // 內容、位置都跟上次一樣就沿用上次的大小，不從頭試（舊 iPad 每試一次都很慢，按鈕會等）
  var sideMeldsDone = {};
  function layoutSideMelds() {
    var table = $('table'), status = $('status-line');
    if (!table) return;
    var tr = table.getBoundingClientRect(), sr = status.getBoundingClientRect();
    ['opp-left', 'opp-right'].forEach(function (id) {
      var el = $(id), melds = el && el.querySelector('.melds');
      if (!el) return;
      var gm = $('game'), keyOf = function () { return [window.innerWidth, window.innerHeight, tr.left, tr.top, tr.right, tr.bottom,
        sr.left, sr.top, sr.right, sr.height, el.className, gm.className, JSON.stringify(gm.dataset), JSON.stringify(document.documentElement.style.cssText), el.innerHTML].join('|'); }, key = keyOf();
      var done = sideMeldsDone[id], now = function () { // 目前套用的大小與量到的位置
        var b = el.getBoundingClientRect();
        return [el.getAttribute('data-fit'), el.style.getPropertyValue('--side-tile-w'), b.left, b.top, b.right, b.bottom].join('|');
      };
      if (done && done.key === key && done.now === now()) return;
      var finish = function () { sideMeldsDone[id] = { key: keyOf(), now: now() }; };
      el.removeAttribute('data-fit');
      el.style.removeProperty('--side-tile-w');
      var first = melds && melds.querySelector('.tile,.tile-back');
      if (!first) { finish(); return; }
      var fits = function () {
        var box = el.getBoundingClientRect(), limit = tr.bottom - 8;
        if (sr.height > 2 && sr.left < box.right && sr.right > box.left)
          limit = Math.min(limit, sr.top - 2);
        return Array.prototype.every.call(melds.children, function (m) {
          var r = m.getBoundingClientRect();
          return r.bottom <= limit && r.left >= box.left - 3 && r.right <= box.right + 3;
        });
      };
      if (fits()) { finish(); return; }
      // 有「房主」「代打」牌子又放不下：先縮小頭像，不行就收起頭像、只留牌子，還不夠才縮牌
      var tag = el.querySelector('.host-av');
      if (tag && tag.dataset.small >= 18) { var face = tag.querySelector('.avatar').style; face.setProperty('width', tag.dataset.small + 'px', 'important'); face.setProperty('height', tag.dataset.small + 'px', 'important'); if (fits()) { finish(); return; } }
      if (tag) { tag.classList.add('no-face'); if (fits()) { finish(); return; } }
      var base = Math.floor(first.offsetWidth), steps = [], w;
      for (w = base; w >= 14; w--) steps.push(['tiles', w]);
      for (w = base; w >= 11; w--) steps.push(['compact', w]);
      for (w = base; w >= 8; w--) steps.push(['mini', w]);
      steps.some(function (step) {
        el.setAttribute('data-fit', step[0]);
        el.style.setProperty('--side-tile-w', step[1] + 'px');
        return fits();
      });
      finish();
    });
  }
  /* 手機橫向自己門前牌：吃碰槓＋花牌一排超出畫面右邊時，逐 1px 縮到剛好放得下。 */
  function layoutOwnMelds() {
    var melds = $('own-melds'), own = $('own-bar');
    if (!melds || !own) return;
    melds.removeAttribute('data-fit');
    melds.style.removeProperty('--own-tile-w');
    own.classList.remove('autodraw-short', 'autodraw-tiny');
    var first = melds.querySelector('.tile');
    if (!first || window.innerWidth <= window.innerHeight || window.innerHeight > 520) return;
    var fits = function () {
      var limit = own.getBoundingClientRect().right -
        (parseFloat(window.getComputedStyle(own).paddingRight) || 0);
      return melds.lastElementChild.getBoundingClientRect().right <= limit + 1;
    };
    // 先縮短「自動摸牌」文字讓位，還放不下才縮門前牌
    if (!fits()) own.classList.add('autodraw-short');
    for (var w = Math.floor(first.offsetWidth) - 1; !fits() && w >= 10; w--) {
      melds.setAttribute('data-fit', '1');
      melds.style.setProperty('--own-tile-w', w + 'px');
      if (w <= 14) own.classList.add('autodraw-tiny'); // 牌快太小了：取消只留 ✕
    }
  }
  /* 手機橫向觀戰提示：排在牌桌下緣、狀態列右邊的空位，不壓頭像、棄牌與門前牌。 */
  function layoutSpectatorBar() {
    var bar = $('spectator-bar');
    if (!bar) return;
    ['left', 'top', 'max-width'].forEach(function (p) { bar.style.removeProperty(p); });
    if (bar.classList.contains('hidden') ||
        window.innerWidth <= window.innerHeight || window.innerHeight > 520) return;
    var host = bar.offsetParent;
    if (!host) return;
    var hr = host.getBoundingClientRect(), tr = $('table').getBoundingClientRect();
    var sr = $('status-line').getBoundingClientRect();
    var left = sr.width > 2 ? sr.right + 8 : tr.left + 14, right = tr.right - 14;
    Array.prototype.forEach.call($('action-bar').children, function (c) {
      var r = c.getBoundingClientRect();
      if (r.width > 2 && r.top < tr.bottom && r.left > left) right = Math.min(right, r.left - 8);
    });
    var side = $('opp-right').getBoundingClientRect();
    right = Math.min(right, side.left - 4);
    var mid = sr.height > 2 ? (sr.top + sr.bottom) / 2 : tr.bottom - 24;
    bar.style.setProperty('left', Math.round(left - hr.left) + 'px');
    bar.style.setProperty('max-width', Math.max(0, Math.round(right - left)) + 'px');
    bar.style.setProperty('top', Math.round(mid - bar.offsetHeight / 2 - hr.top) + 'px');
  }
  /* 直向手機的浮動按鈕：貼著手牌上緣排一排，高度剛好塞在門前牌下面，
     不蓋門前牌、選起來的牌和棄牌。按鈕和字依手機寬度、按鈕數量一起縮放，一律一排。 */
  function rectsHit(a, b, pad) {
    return b.width > 1 && b.height > 1 && a.left < b.right + pad && a.right > b.left - pad &&
      a.top < b.bottom + pad && a.bottom > b.top - pad;
  }
  /* 直向：聽牌提示被行動按鈕蓋到時，改顯示在牌桌下緣的提示字那一列（按鈕收起就還原）。 */
  function layoutCoveredWait() {
    var hint = $('wait-hint'), st = $('status-line'), old = st.querySelector('.status-wait');
    if (old) old.remove();
    hint.classList.remove('wait-covered');
    if ($('game').dataset.actionPlacement !== 'float') return;
    if (st.querySelector('.ting-detail')) return; // 狀態列已寫打這張聽什麼，不再重複
    var br = $('action-bar').getBoundingClientRect();
    var covered = Array.prototype.some.call(hint.querySelectorAll('.tile'), function (t) {
      return rectsHit(br, t.getBoundingClientRect(), -1);
    });
    if (!covered) return;
    var box = document.createElement('div'), inner = document.createElement('div');
    box.className = 'status-wait'; inner.className = 'status-wait-in';
    inner.innerHTML = hint.innerHTML;
    box.appendChild(inner); st.appendChild(box);
    var k = Math.min(1, (box.clientWidth - 8) / Math.max(1, inner.offsetWidth));
    if (k < 1) inner.style.transform = 'scale(' + k.toFixed(3) + ')';
    hint.classList.add('wait-covered');
  }
  /* 橫向手機：吃牌選項浮在自己頭像名牌上，不蓋棄牌、門前牌和按鈕。 */
  function layoutLandscapeChi(chi) {
    chi.classList.remove('chi-own');
    $('wait-hint').classList.remove('ting-under-chi');
    if (window.innerWidth <= window.innerHeight || window.innerHeight > 520 ||
        chi.classList.contains('hidden') || !chi.children.length) return;
    var gr = $('game').getBoundingClientRect(), own = $('own-bar').getBoundingClientRect();
    var right = own.right - 6, h = own.height - 2;
    var meld = $('own-melds').querySelector('.tile');
    if (meld) right = Math.min(right, meld.getBoundingClientRect().left - 8);
    Array.prototype.forEach.call($('action-bar').querySelectorAll('button'), function (b) {
      var r = b.getBoundingClientRect();
      if (r.top < own.bottom && r.bottom > own.top) right = Math.min(right, r.left - 8);
    });
    var n = chi.children.length, each = (right - own.left - 4 - (n - 1) * 6) / n;
    var tileW = Math.max(14, Math.min((h - 10) * 0.72, (each - 20) / 3));
    chi.classList.add('chi-own');
    // 吃牌選擇框蓋在名牌那一列：名牌旁的吃碰聽牌細節先藏起來（每個吃法框頂已標打哪張聽幾洞）
    $('wait-hint').classList.add('ting-under-chi');
    chi.style.setProperty('--chi-w', tileW.toFixed(1) + 'px');
    chi.style.setProperty('--chi-h', h + 'px');
    chi.style.setProperty('top', Math.round(own.top - gr.top) + 'px');
    chi.style.setProperty('left', Math.round(own.left + 4 - gr.left) + 'px');
  }
  /* 媽媽的平板：按鈕放在手牌上方、名牌右邊的空位，牌桌不用縮小讓位。
     先放門前牌右邊（高）；門前牌太長放不下，就放門前牌下面一整排（寬）。
     選牌前後位置一樣：算的時候一律留好選牌跳起來的高度。 */
  function layoutDock(bar) {
    var on = oldTablet() && !!bar.querySelector('button');
    bar.classList.toggle('own-dock', on);
    if (!on) return;
    var gr = $('game').getBoundingClientRect(), own = $('own-bar').getBoundingClientRect(), hand = $('hand'), first = hand.querySelector('.tile');
    var bottom = hand.getBoundingClientRect().top + (parseFloat(window.getComputedStyle(hand).paddingTop) || 0) - 3;
    if (first) bottom -= Math.round(first.offsetHeight * 0.4) + 20; // 選起來的牌會跳高、變大
    // 吃法選擇浮在牌桌最下面那行提示字上，牌桌也不縮
    $('chi-options').style.setProperty('--dock-chi', Math.round(gr.bottom - own.top + 8) + 'px');
    var side = own.right, low = bottom, right = own.left + 70, end = own.top;
    Array.prototype.forEach.call(document.querySelectorAll('#voice-bar-game > *'), function (el) {
      var r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) { side = Math.min(side, r.left - 8); low = Math.min(low, r.top - 4); }
    });
    Array.prototype.forEach.call(document.querySelectorAll('#own-plate, #wait-hint, #btn-autodraw, #own-melds > *'), function (el) {
      var r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) { right = Math.max(right, r.right); end = Math.max(end, r.bottom); }
    });
    var btns = bar.querySelectorAll('button'), units = 0, gap = 10;
    Array.prototype.forEach.call(btns, function (b) { units += b.classList.contains('act-discard') ? 1.5 : 1; });
    var fit = function (l, t, r, b) {
      var h = Math.min(72, b - t), u = Math.min(210, (r - l - gap * (btns.length - 1)) / units);
      return { r: r, b: b, h: h, u: u, w: u * units + gap * (btns.length - 1), font: Math.min(34, h * 0.5, (u - 12) / 2.1, (u * 1.5 - 12) / 4.1) };
    };
    var a = fit(right + 14, own.top, own.right, low), b = fit(own.left + 72, end + 4, side, bottom);
    var s = a.h >= 44 && a.font >= Math.min(24, b.font) ? a : b;
    bar.style.setProperty('--dock-l', Math.round(s.r - s.w - gr.left) + 'px');
    bar.style.setProperty('--dock-t', Math.round(s.b - s.h - gr.top) + 'px');
    bar.style.setProperty('--dock-w', Math.floor(s.w) + 'px');
    bar.style.setProperty('--dock-h', Math.floor(s.h) + 'px');
    bar.style.setProperty('--dock-font', s.font.toFixed(1) + 'px');
  }
  function layoutFloatActions() {
    layoutDock($('action-bar'));
    var bar = $('action-bar'), game = $('game'), chi = $('chi-options'), hand = $('hand');
    var mic = $('float-ptt');
    if (mic) mic.classList.add('hidden');
    ['top', 'right', '--float-h', '--float-gap', '--float-font', '--float-font-wide'].forEach(function (p) { bar.style.removeProperty(p); });
    ['top', 'left', '--chi-h', '--chi-w'].forEach(function (p) { chi.style.removeProperty(p); });
    layoutLandscapeChi(chi);
    layoutCoveredWait();
    if (game.dataset.actionPlacement !== 'float') return;
    var first = hand.querySelector('.tile');
    if (!first) return;
    var gr = game.getBoundingClientRect();
    // 用 offset 算，不受選牌跳起動畫影響，按鈕才不會在手指下移動
    var limit = hand.getBoundingClientRect().top + (parseFloat(window.getComputedStyle(hand).paddingTop) || 0) - 5;
    if (state.selectedTileIdx >= 0) limit -= Math.round(first.offsetHeight * 0.34) + 13;
    var meldTile = $('own-melds').querySelector('.tile');
    var from = meldTile ? $('own-melds').getBoundingClientRect().bottom + 3 :
      $('table').getBoundingClientRect().bottom - 2;
    // 有聽牌提示時，按鈕矮一點放得下就連提示也不蓋
    var wait = $('wait-hint').getBoundingClientRect();
    if (wait.height > 2 && limit - wait.bottom - 3 >= 40) from = Math.max(from, wait.bottom + 3);
    var maxH = Math.max(50, Math.min(66, Math.round(gr.width * 0.155))); // 大手機按鈕也大
    var h = Math.max(36, Math.min(maxH, Math.floor(limit - from)));
    var top = limit - h;
    // 按住說話模式：原本的說話按鈕被這排蓋到時，最右邊補一顆小麥克風
    var ptt = document.querySelector('#voice-bar-game>.voice-ptt'), micW = 0;
    if (ptt) {
      var pr = ptt.getBoundingClientRect();
      if (pr.height > 2 && pr.bottom > top + 2 && pr.top < limit - 2) {
        if (!mic) {
          mic = document.createElement('button');
          mic.id = 'float-ptt'; mic.type = 'button'; mic.textContent = '🎤';
          mic.setAttribute('data-voice-act', 'ptt');
          mic.setAttribute('aria-label', '按住說話');
          // 放開一樣由 document 的 pointerup／pointercancel 處理
          mic.addEventListener('pointerdown', function (e) { e.preventDefault(); ensureAudio(); setPttHeld(true); });
          mic.addEventListener('contextmenu', function (e) { e.preventDefault(); });
          game.appendChild(mic);
        }
        micW = Math.max(36, Math.min(h, Math.round(gr.width * 0.13)));
        mic.style.width = micW + 'px'; mic.style.height = h + 'px';
        mic.style.top = Math.round(top - gr.top) + 'px';
        mic.classList.toggle('held', !!state.voice.pttHeld);
        mic.setAttribute('aria-pressed', state.voice.pttHeld ? 'true' : 'false');
        mic.classList.remove('hidden');
      }
    }
    var btns = bar.querySelectorAll('button'), units = 0;
    Array.prototype.forEach.call(btns, function (b) { units += b.classList.contains('act-discard') ? 2 : 1; });
    var gap = btns.length > 5 ? 3 : 5;
    var unit = (gr.width - 12 - (micW ? micW + 5 : 0) - (btns.length - 1) * gap) / Math.max(1, units);
    var fontFor = function (width, chars) {
      return Math.max(13, Math.min(30, h * 0.46, (width - 9) / chars)).toFixed(1) + 'px';
    };
    bar.style.setProperty('right', (micW ? micW + 11 : 6) + 'px');
    bar.style.setProperty('--float-gap', gap + 'px');
    bar.style.setProperty('--float-font', fontFor(unit, 2));
    bar.style.setProperty('--float-font-wide', fontFor(unit * 2, 4));
    bar.style.setProperty('--float-h', h + 'px');
    bar.style.setProperty('top', Math.round(top - gr.top) + 'px');
    // 吃牌有多種吃法時，選項浮在牌桌下緣的提示字上，不蓋棄牌
    var bottom = $('table').getBoundingClientRect().bottom;
    var sr = $('status-line').getBoundingClientRect();
    var chiH = Math.max(38, Math.min(64, bottom - (sr.height > 2 ? sr.top : bottom - 56)));
    chi.style.setProperty('--chi-h', Math.floor(chiH) + 'px');
    chi.style.setProperty('top', Math.round(bottom - chiH - gr.top) + 'px');
    layoutCoveredWait();
  }
  /* 橫向手機「誰打出」的大牌：在牌桌上找最靠近右下角的空位；真的沒空位就不顯示
     （棄牌池有黃框、提示字也有寫），不蓋任何牌。 */
  function layoutLandscapeLastDiscard(ld) {
    var fr = $('field').getBoundingClientRect(), tr = $('table').getBoundingClientRect();
    var block = Array.prototype.map.call(document.querySelectorAll(
      '#field .pool .tile, #center-badge, #table .opp-bar .tile, #table .opp-bar .tile-back, #table .side-opp .tile, ' +
      '#table .side-opp .tile-back, #table .nameplate, #table .avatar-wrap, #table .host-tag, #status-line, #spectator-bar, ' +
      '#action-bar button, #btn-game-menu, #voice-bar-game > *'), function (el) { return el.getBoundingClientRect(); })
      .filter(function (q) { return q.width > 1 && q.height > 3; });
    var best = null;
    ld.style.setProperty('right', 'auto'); ld.style.setProperty('bottom', 'auto');
    [44, 38, 33].some(function (w) {
      ld.style.setProperty('--ld-w', w + 'px');
      var box = ld.getBoundingClientRect(), bw = box.width + 4, bh = box.height + 4;
      for (var y = tr.bottom - 10 - bh; y >= tr.top + 8; y -= 8)
        for (var x = tr.right - 12 - bw; x >= tr.left + 10; x -= 8) {
          var d = Math.abs(x + bw - fr.right) + Math.abs(y + bh - fr.bottom);
          if (best && d >= best.d) continue;
          var a = { left: x, top: y, right: x + bw, bottom: y + bh };
          if (!block.some(function (q) { return rectsHit(a, q, 0); })) best = { x: x + 2, y: y + 2, d: d };
        }
      return !!best;
    });
    ld.classList.toggle('no-room', !best);
    if (!best) return;
    ld.style.setProperty('left', Math.round(best.x - fr.left) + 'px');
    ld.style.setProperty('top', Math.round(best.y - fr.top) + 'px');
  }
  /* 直向「誰打出」的大牌：放在中央徽章下方、左右棄牌中間，不蓋任何棄牌。 */
  function layoutLastDiscard() {
    var ld = $('last-discard'), field = $('field');
    ['left', 'top', 'right', 'bottom', '--ld-w'].forEach(function (p) { ld.style.removeProperty(p); });
    ld.classList.remove('no-room');
    if (ld.classList.contains('hidden')) return;
    if (window.innerWidth > window.innerHeight) {
      if (window.innerHeight <= 520) layoutLandscapeLastDiscard(ld);
      return;
    }
    var fr = field.getBoundingClientRect(), br = $('center-badge').getBoundingClientRect();
    var own = $('pool-bottom').querySelector('.tile');
    var end = own ? own.getBoundingClientRect().top - 3 : fr.bottom - 2;
    // 徽章下面放不下就先縮小，再不夠才往上疊到徽章（徽章不是棄牌）
    var w = Math.max(32, Math.min(44, Math.floor((end - br.bottom - 20) * 44 / 60)));
    ld.style.setProperty('--ld-w', w + 'px');
    ld.style.setProperty('right', 'auto');
    ld.style.setProperty('bottom', 'auto');
    var box = ld.getBoundingClientRect();
    ld.style.setProperty('left', Math.round(br.left + br.width / 2 - box.width / 2 - fr.left) + 'px');
    ld.style.setProperty('top', Math.round(Math.min(br.bottom + 3, end - box.height) - fr.top) + 'px');
  }
  /* 橫向手機的提示字：左下或右下有空位就浮著，棄牌不用縮；會碰到牌就照舊佔一行。 */
  function layoutStatusFloat() {
    $('field').style.removeProperty('padding-bottom');
    placeStatusFloat();
    if (window.innerWidth <= window.innerHeight || window.innerHeight > 520) return;
    // 牌桌下緣的按鈕還是會碰到棄牌：棄牌往上讓、稍微縮小
    layoutDiscardPools();
    var field = $('field'), fb = field.getBoundingClientRect().bottom, need = 0;
    var tiles = Array.prototype.map.call(field.querySelectorAll('.pool .tile'), function (t) { return t.getBoundingClientRect(); });
    Array.prototype.forEach.call($('action-bar').querySelectorAll('button'), function (b) {
      var r = b.getBoundingClientRect();
      if (tiles.some(function (t) { return rectsHit(r, t, 1); })) need = Math.max(need, fb - r.top + 4);
    });
    if (need > 0) field.style.setProperty('padding-bottom', Math.min(60, Math.ceil(need)) + 'px');
  }
  function placeStatusFloat() {
    var st = $('status-line');
    st.classList.remove('status-float', 'status-float-right');
    if (window.innerWidth <= window.innerHeight || window.innerHeight > 520 ||
        state.spectator || st.getBoundingClientRect().height < 3) return;
    var clear = function () {
      layoutDiscardPools();
      var hits = function (box, sel) {
        var a = box.getBoundingClientRect();
        return Array.prototype.some.call(document.querySelectorAll(sel), function (el) {
          var b = el.getBoundingClientRect();
          return b.width > 1 && a.left < b.right + 2 && a.right > b.left - 2 && a.top < b.bottom + 2 && a.bottom > b.top - 2;
        });
      };
      // 棄牌放大後也不能伸到牌桌下緣的按鈕底下
      if (Array.prototype.some.call($('action-bar').querySelectorAll('button'), function (btn) {
        return hits(btn, '#field .pool .tile');
      })) return false;
      return !hits(st,
        '#field .pool .tile, #center-badge, #last-discard, #table .side-opp .tile, #table .side-opp .tile-back, ' +
        '#table .side-opp .nameplate, #table .side-opp .avatar, #action-bar button');
    };
    st.classList.add('status-float');
    if (clear()) return;
    st.classList.add('status-float-right');
    if (clear()) return;
    st.classList.remove('status-float', 'status-float-right');
  }
  function layoutTable() {
    layoutStatusFloat(); layoutVoiceBar(); layoutDiscardPools(); layoutSideMelds(); clearTopTag(); layoutOwnMelds();
    layoutSpectatorBar(); layoutFloatActions(); layoutLastDiscard(); layoutHint();
  }
  // 輪到自己：狀態列寫「點牌」還是「選好哪一張」
  function pickStatusHTML(v) {
    return (state.selectedTileIdx >= 0 && state.renderedHand && state.renderedHand[state.selectedTileIdx] != null
        ? (function () {
          var selTile = state.renderedHand[state.selectedTileIdx];
          var ting = (tingDiscardInfo(v) || {})[selTile];
          // 選的牌打出去會聽：狀態列直接寫聽幾洞、聽哪幾張、各剩幾張
          if (ting) return '<span class="ting-detail' + (ting.waits.length > 3 ? ' ting-many' : '') +
            (ting.waits.length > 4 ? ' ting-more' : '') +
            '"><span>打 <span class="hl">' + MJ.tileName(selTile) +
            '</span> 聽 ' + ting.waits.length + ' 洞：</span>' + tingWaitsHTML(ting.waits) + '</span>';
          return '選好 <span class="hl">' + MJ.tileName(selTile) +
            '</span>，按 <span class="status-discard-box">打出這張</span>';
        })()
        : '輪到你了，點牌按 <span class="status-discard-box">打出這張</span>');
  }
  function gateSuffixHTML(v) {
    return (!annGateOpenForAction() || annGateAnyWaiting()) &&
      (v.phase === 'discard' || v.phase === 'claim' || v.phase === 'robkong') ? '・' + esc(earlyAction(v) ? '好，馬上' + ({ chi: '吃', pong: '碰', kong: '槓', hu: '胡', pass: '跳過', discard: '打出', selfhu: '自摸' }[state.earlyAction.kind] || '槓') : annGateWaitingText()) : '';
  }
  function render() {
    var v = state.view;
    if (!v) return;
    if (v.money) applyRoomMoney(v.money);
    if (v.voiceQuality) applyRoomVoiceQuality(v.voiceQuality);
    if (v.matchId && v.matchId !== state.matchId) {
      state.matchId = v.matchId; state.matchHuCounts = [0, 0, 0, 0];
      state.lastSettlementKey = null; state.recordSavedFor = null;
    }
    observeSettlement(v);
    showScreen('game');
    var roundLabel = v.roundLabel || (MJ.WINDS[v.prevailingWind] + '風東');
    $('round-info').textContent = roundLabel +
      (v.dealerStreak ? '・連莊 ' + v.dealerStreak : '') +
      '・' + matchSettingsText(v.roundsTotal, v.aiLevel);
    $('pw-char').textContent = roundLabel;
    $('remain').textContent = '剩 ' + v.wallRemaining + ' 張';
    // 中央只放「誰莊」，連莊數在名牌紅徽章與上方標籤顯示，避免圓框切字
    $('dealer-info').textContent = v.players[v.dealer].name + '莊';
    var rel = function (offset) { return (state.mySeat + offset) % 4; };
    var top = rel(2), left = rel(3), right = rel(1);
    // 門前牌張數寫進 data-meld-tiles，CSS 依張數縮小（4～5 組加花牌也完整顯示）
    var meldTiles = function (p) {
      return p.melds.reduce(function (a, m) { return a + (m.tiles ? m.tiles.length : 3); }, 0) + p.flowers.length;
    };
    // top opponent
    var tp = v.players[top];
    $('opp-top').dataset.meldTiles = meldTiles(tp);
    $('opp-top').setAttribute('data-info-seat', top);
    $('opp-top').title = '點頭像或門前牌看四家門前牌（' + tp.name + '排第一）';
    setHTMLIfChanged($('opp-top'), seatAvatarHTML(top, 64, tp) + plateHTML(tp, top, v) +
      '<div class="opp-stack">' + backsHTML(tp.handCount) +
      '<div class="melds">' + tp.melds.map(function (m) { return meldHTML(m, top); }).join('') + flowersHTML(tp.flowers) + '</div></div>');
    [ ['opp-left', left], ['opp-right', right] ].forEach(function (pair) {
      var p = v.players[pair[1]];
      $(pair[0]).dataset.meldTiles = meldTiles(p);
      $(pair[0]).setAttribute('data-info-seat', pair[1]);
      $(pair[0]).title = '點頭像或門前牌看四家門前牌（' + p.name + '排第一）';
      setHTMLIfChanged($(pair[0]), seatAvatarHTML(pair[1], 68, p) + plateHTML(p, pair[1], v) +
        backsHTML(p.handCount, true) +
        '<div class="melds">' + p.melds.map(function (m) { return meldHTML(m, pair[1]); }).join('') + flowersHTML(p.flowers) + '</div>');
    });
    // discard pools
    var poolMap = [['pool-bottom', state.mySeat], ['pool-right', right], ['pool-top', top], ['pool-left', left]];
    poolMap.forEach(function (pair) {
      var p = v.players[pair[1]];
      $(pair[0]).setAttribute('data-info-seat', pair[1]);
      $(pair[0]).title = '點看四家打過的牌';
      $(pair[0]).setAttribute('data-info-pool', pair[1]);
      // 棄牌越多牌自動縮小換行，完整顯示不被切掉（密度分級見 style.css）
      var n = p.discards.length;
      $(pair[0]).dataset.count = n;
      $(pair[0]).dataset.density = n >= 16 ? 'xmany' : (n >= 11 ? 'many' : 'normal');
      setHTMLIfChanged($(pair[0]), p.discards.map(function (t, i) {
        var isLast = v.lastDiscard && v.lastDiscard.from === pair[1] && i === p.discards.length - 1;
        return tileHTML(t, 'sz-pool' + (isLast ? ' last' : ''));
      }).join(''));
    });
    // 左右家任一家棄牌進第二排（9 張起）就標記牌桌中央，
    // CSS 據此把上下家大牌面先縮小，避免中央重疊（20261219-56 續）
    $('field').dataset.sideSecondRow =
      (v.players[left].discards.length >= 9 || v.players[right].discards.length >= 9) ? '1' : '0';
    layoutDiscardPools({
      'pool-bottom': v.players[state.mySeat].discards.length,
      'pool-right': v.players[right].discards.length,
      'pool-top': v.players[top].discards.length,
      'pool-left': v.players[left].discards.length
    });
    var ld = $('last-discard');
    if (v.lastDiscard && (v.phase === 'claim')) {
      ld.classList.remove('hidden');
      ld.innerHTML = '<span class="cap">' + esc(v.players[v.lastDiscard.from].name) + ' 打出</span>' +
        tileHTML(v.lastDiscard.tile, 'sz-big last');
    } else ld.classList.add('hidden');
    // status
    var status = '';
    var statusIncludesEvent = false; // 狀態本身已寫誰打了什麼牌，就不要再疊 lastEvent
    if (v.phase === 'over' && v.settlement) status = v.settlement.type === 'draw' ? '流局了，莊家連莊' :
      esc(v.players[v.settlement.winner].name) + (v.settlement.selfDraw ? ' 自摸！' : ' 胡牌！');
    else if (v.phase === 'matchOver') status = '比賽結束，看看誰是歡樂麻將王';
    else if (state.myAutoplay && (v.phase === 'discard' || v.phase === 'claim' || v.phase === 'robkong'))
      status = '電腦代打中，按「取消代打」接手';
    else if (v.claimOptions) {
      // 狀態列只寫一次：誰打了什麼牌，你要嗎？（不要再疊「有人打出…」重複）
      var claimFrom = v.phase === 'robkong'
        ? (v.lastEvent && v.lastEvent.seat != null ? v.lastEvent.seat : null)
        : (v.lastDiscard ? v.lastDiscard.from : null);
      var claimWho = claimFrom != null && v.players[claimFrom]
        ? esc(v.players[claimFrom].name) : '有人';
      var claimVerb = v.phase === 'robkong' ? ' 加槓 ' : ' 打了';
      var claimTileHtml = v.claimTile != null
        ? '<span class="hl">' + MJ.tileName(v.claimTile) + '</span>' : '一張牌';
      status = state.spectator
        ? claimWho + claimVerb + claimTileHtml + '，等' +
          esc(v.players[state.mySeat].name) + '決定要不要…'
        : claimWho + claimVerb + claimTileHtml + '，你要嗎？';
      statusIncludesEvent = true;
    }
    else if (state.pendingAction && state.mode === 'guest' && !state.spectator)
      status = '已經送出去了，等大家決定要不要…';
    else if (v.myTurn) status = state.spectator
      ? '輪到 ' + esc(v.players[state.mySeat].name) + ' 出牌（觀戰中）'
      : pickStatusHTML(v);
    else if (v.phase === 'claim' || v.phase === 'robkong') status = '等大家決定要不要…';
    else { status = '輪到 ' + esc(v.players[v.current].name) + ' 出牌';
      if (!v.players[v.current].isAI && !v.players[v.current].autoplay) {
        state.thinkKeyMj = 'mj/' + v.current + '/' + (v.lastDiscard ? v.lastDiscard.tile + '/' + v.lastDiscard.from : '-');
        status += '（' + paceThink() + '…<span id="mj-think">已等 ' + thinkSecs(state.thinkKeyMj) + ' 秒</span>）';
      } }
    if (v.lastEvent && v.lastEvent.text && v.phase !== 'over' && !statusIncludesEvent &&
        v.lastEvent.type !== 'draw' && v.lastEvent.type !== 'start' &&
        !(v.myTurn && !state.spectator)) {
      // 牌名金字再放大，老人家一眼看清「XXX 打了什麼牌」
      var evText = v.lastEvent.text, evTile = v.lastEvent.tile;
      var evName = (evTile != null) ? MJ.tileName(evTile) : '';
      var evHtml = (evName && evText.slice(-evName.length) === evName)
        ? esc(evText.slice(0, -evName.length)) + '<span class="hl">' + esc(evName) + '</span>'
        : esc(evText);
      status = evHtml + '・' + status;
    }
    status += gateSuffixHTML(v);
    var tingClaimSt = tingClaimInfo(v);
    if (tingClaimSt && !tingLandscapePhone()) // 直向：吃碰槓後能聽什麼寫在狀態列下面幾行
      status += '<span class="ting-claim ting-claim-status">' + tingClaimLines(tingClaimSt).map(function (l) {
        return '<span class="ting-line">' + l + '</span>';
      }).join('') + '</span>';
    $('status-line').innerHTML = status;
    // 橫向輪到自己未選牌時不顯示「輪到你了，點牌…」提示列，牌桌往下延伸（直向保留大字提示）。
    // 停頓中保留狀態列，讓老人家知道為什麼按鈕還不能按。
    $('status-line').classList.toggle('own-discard-prompt',
      !!(v.myTurn && !state.spectator && state.selectedTileIdx < 0 &&
        annGateOpenForAction()));
    // own area
    var me = v.players[state.mySeat];
    ['own-avatar', 'own-plate', 'own-melds'].forEach(function (id) {
      $(id).setAttribute('data-info-seat', state.mySeat);
      $(id).title = id === 'own-plate' ? '點看自己的手牌與吃碰牌' : '點看四家門前牌（自己排第一）';
    });
    setHTMLIfChanged($('own-avatar'), seatAvatarHTML(state.mySeat, 56, me));
    setHTMLIfChanged($('own-plate'), plateHTML(me, state.mySeat, v));
    $('own-melds').dataset.meldTiles = meldTiles(me);
    $('own-melds').dataset.meldGroups = me.melds.length;
    $('own-melds').dataset.flowers = me.flowers.length;
    setHTMLIfChanged($('own-melds'), me.melds.map(function (m) { return meldHTML(m, state.mySeat); }).join('') + flowersHTML(me.flowers));
    fitSeatTags();
    renderTenpaiHint(v);
    renderAutoDraw(v);
    flushEarlyAction(v);
    maybeStartPeek(v);
    renderHand(v);
    renderActions(v);
    renderSpectatorBar(); renderWatchLabel(); renderHint(v);
    $('btn-menu-layout-test').classList.toggle('hidden', !state.layoutTest);
    var ab = $('btn-autoplay');
    ab.textContent = state.myAutoplay ? '取消代打' : '開啟代打';
    ab.classList.toggle('on', state.myAutoplay);
    ab.classList.toggle('hidden', state.spectator); // 觀戰者不能操作，沒有代打
    var huShowing = maybeShowHuAnimation(v);
    if (!huShowing && (v.phase === 'over' || v.phase === 'matchOver') && v.settlement) showSettlement(v);
    else { $('settle-overlay').classList.add('hidden'); $('reveal-overlay').classList.add('hidden'); }
    updateVoiceUI();
    layoutStatusFloat();
    // 版面定版後再量一次棄牌池（狀態列/操作列/語音列高度定下來後
    // 中央可用高寬才準），避免大牌面跟上下家棄牌重疊。
    layoutDiscardPools({
      'pool-bottom': v.players[state.mySeat].discards.length,
      'pool-right': v.players[right].discards.length,
      'pool-top': v.players[top].discards.length,
      'pool-left': v.players[left].discards.length
    });
    layoutSideMelds(); clearTopTag();
    layoutOwnMelds();
    layoutSpectatorBar();
    layoutFloatActions();
    layoutLastDiscard();
    renderHint(v); // 按鈕可能剛由 updateVoiceUI 重畫
    if (window.requestAnimationFrame && !state.poolLayoutQueued) {
      state.poolLayoutQueued = true;
      window.requestAnimationFrame(function () {
        state.poolLayoutQueued = false;
        if (state.view) layoutTable();
      });
    }
    clearTimeout(state.poolLayoutTimer);
    state.poolLayoutTimer = setTimeout(function () {
      if (state.view) layoutTable();
    }, 400);
    observeView(v);
    // 門前牌面板：內容即時更新；出現吃碰槓胡選項或結算時自動關閉，不擋操作
    var hasClaim = !!v.claimOptions;
    if (state.infoSeat !== null && ((hasClaim && !state.infoPrevClaim) ||
        v.phase === 'over' || v.phase === 'matchOver')) closePlayerInfo();
    state.infoPrevClaim = hasClaim;
    if (state.infoSeat !== null) renderPlayerInfo();
  }
  /* ---------- 單人「💡 提示」：分析在 engine.js 的 discardHint，這裡只管畫面 ----------
     按鈕放在語音小牌的位置（單人沒有語音）；說明框貼在牌桌和手牌中間，不蓋棄牌和手牌。 */
  function hintKeyOf(v) { return v.handNumber + '|' + v.wallRemaining + '|' + v.drawnTile + '|' + v.myHand.join(); }
  function hintReady(v) {
    return !!(v && state.mode === 'single' && !state.spectator && v.myTurn && !state.myAutoplay && !state.peek.active);
  }
  function hintTile() { var h = state.hint; return h && h.data && !h.data.hu ? h.data.tile : -1; }
  function hintHTML(h) {
    var b = function (t) { return '<b>' + MJ.tileName(t) + '</b>'; };
    if (h.hu) return '<div class="hint-main"><strong>可以胡牌了！</strong></div><p>按「自摸」就贏了。</p>';
    var f = h.facts, far = f.sh <= 0 ? '' : '差 ' + f.sh + ' 張聽牌';
    var after = f.sh <= 0
      ? (f.count ? '<b class="hint-good">聽牌</b>，等' + f.gets.map(MJ.tileName).join('、') + '，剩 ' + f.count + ' 張'
        : '聽牌，但要的牌外面都沒有了')
      : far + '，' + f.gets.length + ' 種牌可進（剩 ' + f.count + ' 張）';
    var safe = ['很安全', '還算安全', '有點危險', '危險'][f.level] +
      (f.by.length ? '，' + f.by.join('、') + '打過這張' : f.seen ? '，桌上已經有 ' + f.seen + ' 張' : f.level ? '，桌上還沒出現過' : '，別家應該還沒聽牌');
    var s = h.second;
    return '<div class="hint-main">' + tileHTML(h.tile, 'sz-meld') + '<strong>建議打 ' + MJ.tileName(h.tile) + '</strong></div>' +
      '<p><i>為什麼</i>' + esc(h.why) + '</p>' +
      '<p><i>打完後</i>' + after + '</p>' +
      '<p><i>安全嗎</i>' + safe + '</p>' +
      (h.warn ? '<p><i>要小心</i>' + esc(h.warn) + '</p>' : '') +
      (s ? '<p><i>也可打</i>' + b(s.tile) + '（' + (s.slower ? '會慢一步聽牌' : s.sh <= 0 ? '也是聽牌，剩 ' + s.count + ' 張' : '可進 ' + s.count + ' 張') +
        (s.safer ? '，比較安全' : s.riskier ? '，但比較危險' : '') + '）</p>' : '');
  }
  function renderHint(v) {
    var box = $('hint-box'), btn = $('btn-hint'), ready = hintReady(v);
    if (btn) { btn.disabled = !ready; btn.setAttribute('aria-expanded', !!(state.hint && state.hint.open)); }
    if (state.hint && (!ready || state.hint.key !== hintKeyOf(v))) state.hint = null; // 牌變了，舊建議作廢
    if (state.hint && state.selectedTileIdx >= 0) state.hint.open = false; // 選牌了：收起說明，讓出「打出這張」
    var on = !!(state.hint && state.hint.open);
    box.classList.toggle('hidden', !on);
    Array.prototype.forEach.call($('hand').children, function (el) {
      el.classList.toggle('hinted', !!state.hint && state.renderedHand[Number(el.getAttribute('data-idx'))] === hintTile());
    });
    if (on) { setHTMLIfChanged(box, hintHTML(state.hint.data)); layoutHint(); }
  }
  function layoutHint() {
    var box = $('hint-box');
    if (!box || box.classList.contains('hidden')) return;
    var game = $('game').getBoundingClientRect(), hand = $('hand'), top = 1e9, side = 6;
    Array.prototype.forEach.call(hand.children, function (el) { top = Math.min(top, el.getBoundingClientRect().top); });
    var pool = 0; // 自己那排棄牌的下緣，說明框不能超過這裡
    Array.prototype.forEach.call(document.querySelectorAll('#field .pool .tile'), function (el) { pool = Math.max(pool, el.getBoundingClientRect().bottom); });
    var status = $('status-line').getBoundingClientRect(), own = $('own-bar').getBoundingClientRect();
    var from = Math.max(pool + 3, status.height > 2 ? status.top : own.top);
    if (window.innerWidth > window.innerHeight) { // 橫向空間矮：往上用到牌桌最下面那排牌為止
      var low = pool;
      Array.prototype.forEach.call(document.querySelectorAll('#table .tile, #table .nameplate, #table .tile-back'), function (el) { low = Math.max(low, el.getBoundingClientRect().bottom); });
      from = Math.min(from, low + 3);
    }
    var room = Math.max(40, top - 5 - from);
    box.style.left = box.style.right = side + 'px';
    box.style.maxHeight = room + 'px';
    var fit = false;
    ['', 'hint-wide'].some(function (cls) { // 先一行一句；放不下改成一句接一句
      box.classList.toggle('hint-wide', !!cls);
      for (var size = 18; size >= (cls ? 11 : 13); size -= 0.5) {
        box.style.fontSize = size + 'px';
        if (box.scrollHeight + 6 <= room && box.scrollWidth <= box.clientWidth + 1) return (fit = true);
      }
      return false;
    });
    box.style.top = Math.round(top - 5 - Math.min(room, box.offsetHeight) - game.top) + 'px';
    box.dataset.fit = fit ? '1' : '0';
  }
  function onHintClick() {
    var v = state.view;
    ensureAudio(); sfx('click');
    if (!hintReady(v)) return;
    if (state.hint && state.hint.open) { state.hint.open = false; render(); return; }
    if (!state.hint) state.hint = { key: hintKeyOf(v), data: MJ.discardHint(v) };
    if (!state.hint.data) { state.hint = null; return; }
    state.hint.open = true; state.selectedTileIdx = -1;
    render();
  }
  function renderHand(v) {
    var rendered = renderedHandFor(v); // 照自己選的手牌排列，摸牌仍在最右隔半張
    var hand = rendered.hand, drawnIdx = rendered.drawnIdx;
    state.renderedHand = hand;
    var handChanged = setHTMLIfChanged($('hand'), handHTML(v, hand, drawnIdx));
    if (handChanged) Array.prototype.forEach.call($('hand').children, function (el) {
      el.addEventListener('click', function () { onTileTap(Number(el.getAttribute('data-idx'))); });
    });
  }
  function handHTML(v, hand, drawnIdx) {
    var tingMap = tingDiscardInfo(v) || {}; // 打這張會聽幾洞：牌頂紅圈
    return hand.map(function (t, i) {
      var ting = tingMap[t];
      return tileHTML(t, 'sz-hand' + (i === drawnIdx ? ' drawn' : '') +
        (i === drawnIdx && state.peek.active ? ' peek-concealed' : '') +
        (i === state.selectedTileIdx ? ' selected' : '') + (ting ? ' has-ting' : ''), 'data-idx="' + i + '"',
        ting ? '<span class="ting-badge">' + ting.waits.length + '</span>' : '');
    }).join('');
  }
  // 橫向動作按鈕（20261219-60 A 方案）：自己門前牌固定一排靠右後，
  // 按鈕不能再疊在門前牌上。手牌短、右邊空位夠寬時，按鈕移到手牌
  // 那一列右邊空位（打出這張／取消、吃碰槓胡都一樣）；手牌 16～17
  // 張或空位不夠時維持牌桌下緣右邊原位，並在自己那排預留按鈕寬，
  // 門前牌與聽牌提示不鑽進按鈕底下。直向維持牌桌下方大按鈕排法。
  function layoutActionBar(v) {
    var bar = $('action-bar'), game = $('game');
    if (!bar || !game || !v) return;
    game.dataset.handCount = v.myHand ? v.myHand.length : 0;
    var buttons = Array.prototype.slice.call(bar.querySelectorAll('button'));
    var hint = bar.querySelector('.rail-hint:not(.spec-idle)'); // 橫向不顯示重複的「觀戰中」
    bar.style.removeProperty('--action-left');
    bar.style.removeProperty('--act-w');
    bar.style.removeProperty('--discard-w');
    bar.style.removeProperty('--cancel-w');
    game.style.removeProperty('--action-reserve');
    var ownMelds = $('own-melds');
    if (ownMelds) ownMelds.style.marginLeft = '';
    if (window.innerWidth <= window.innerHeight || window.innerHeight > 520) {
      // 直向手機：打出／取消、吃碰槓胡浮在自己頭像名牌上，牌桌不被往上擠
      var floating = window.innerWidth <= 700 && window.innerWidth <= window.innerHeight &&
        !bar.querySelector('.rail-hint') && !!bar.querySelector('.act-btn');
      game.dataset.actionPlacement = floating ? 'float' : 'flow';
      layoutFloatActions();
      return;
    }
    if (!buttons.length && !hint) {
      game.dataset.actionPlacement = 'none';
      return;
    }
    // 每顆按鈕需要的寬度（跟 CSS 同一組分級；打出這張特別寬）
    var count = buttons.length;
    var baseW = count <= 1 ? 160 : count === 2 ? 110 : count === 3 ? 92 :
      count === 4 ? 84 : count === 5 ? 68 : count === 6 ? 62 :
      count === 7 ? 56 : 52;
    var widths = buttons.map(function (btn) {
      var act = btn.getAttribute('data-act');
      if (act === 'discard') return 150;
      if (act === 'cancel-select' || act === 'cancel-kong') return 110;
      if (act === 'takeover') return 150;
      if (act === 'toai') return Math.min(190, 92 + btn.textContent.trim().length * 13);
      return baseW;
    });
    var gap = 6;
    var needW = widths.reduce(function (a, b) { return a + b; }, 0) +
      Math.max(0, count - 1) * gap + (hint ? 92 + gap : 0);
    // 手牌實際右緣（用 offset 不受選中放大 transform 影響，含摸牌半張間隔）
    var hand = $('hand'), gameRect = game.getBoundingClientRect();
    var handRight = gameRect.left + 8;
    if (hand && hand.children.length) {
      var last = hand.children[hand.children.length - 1];
      handRight = hand.getBoundingClientRect().left + last.offsetLeft + last.offsetWidth;
      // 選中牌跳高放大會往右多佔一點，空位計算先扣掉
      if (state.selectedTileIdx === hand.children.length - 1) handRight += 30;
    }
    var availRight = gameRect.right - 8 - handRight - 12;
    var minFactor = count >= 6 ? 0.6 : 0.8; // 多顆時寧可縮小排一排，也不要兩排蓋到牌
    bar.style.removeProperty('--act-font'); bar.style.removeProperty('--discard-font');
    var setFonts = function (actW, discardW) {
      if (count < 6) return;
      bar.style.setProperty('--act-font', Math.max(12, Math.min(20, (actW - 9) / 2)).toFixed(1) + 'px');
      bar.style.setProperty('--discard-font', Math.max(12, Math.min(22, (discardW - 10) / 4)).toFixed(1) + 'px');
    };
    if (count >= 6 && availRight >= 210 && availRight < needW * minFactor) {
      // 6～8 顆一排塞不進手牌右空位：兩排四欄排在手牌右邊，
      // 不蓋門前牌/選中牌/手牌（底部一排會蓋住自己那排）。
      game.dataset.actionPlacement = 'right2';
      bar.style.setProperty('--action-left',
        Math.round(handRight + 12 - gameRect.left) + 'px');
      var colW = Math.floor((availRight - 18) / 4);
      bar.style.setProperty('--act-w', colW + 'px');
      bar.style.setProperty('--discard-w', colW + 'px');
      bar.style.setProperty('--cancel-w', colW + 'px');
    } else if (count && availRight >= Math.max(200, needW * minFactor)) {
      game.dataset.actionPlacement = 'right';
      bar.style.setProperty('--action-left',
        Math.round(handRight + 12 - gameRect.left) + 'px');
      // 空位比需求大很多時按鈕適度放大（上限 100，單顆上限 30），
      // 老人家好按；打出這張／取消維持示意圖的 150／110。
      // 空位略小於需求時整組等比縮小（最多縮兩成）仍排手牌右邊。
      var factor = Math.min(1, availRight / needW);
      var extra = factor >= 1
        ? Math.min(count === 1 ? 30 : 100,
            Math.floor((availRight - needW) / Math.max(1, count))) : 0;
      var actW = Math.round(baseW * factor) + Math.max(0, extra);
      bar.style.setProperty('--act-w', actW + 'px');
      bar.style.setProperty('--discard-w', Math.round(150 * factor) + 'px');
      bar.style.setProperty('--cancel-w', Math.round(110 * factor) + 'px');
      setFonts(actW, 150 * factor);
    } else {
      game.dataset.actionPlacement = 'bottom';
      // 按鈕在牌桌下緣右邊：自己那排右邊預留同寬，門前牌靠右排在
      // 預留區左邊，聽牌提示在自己範圍內縮小，兩者都不被按鈕蓋住。
      // 6 顆以上也排一排，依畫面寬縮小，左邊留給自己的頭像名牌
      var gaps = Math.max(0, count - 1) * gap;
      var fit = count >= 6 ? Math.min(1, (gameRect.width - 266 - gaps) / Math.max(1, needW - gaps)) : 1;
      game.style.setProperty('--action-reserve',
        Math.round((needW - gaps) * fit + gaps + 16) + 'px');
      bar.style.setProperty('--act-w', Math.floor(baseW * fit) + 'px');
      bar.style.setProperty('--discard-w', Math.floor(150 * fit) + 'px');
      bar.style.setProperty('--cancel-w', Math.floor(110 * fit) + 'px');
      setFonts(baseW * fit, 150 * fit);
    }
  }
  // 暗槓／加槓按「取消」只對這一手有效：手牌或門前牌一變（下一輪摸牌）就會再問
  function selfKongKey(v) {
    return [v.matchId, v.handNumber, v.wallRemaining, v.drawnTile, v.myHand.join(','),
      v.players[state.mySeat].melds.length].join('|');
  }
  function renderActions(v) {
    var bar = $('action-bar'), html = '';
    $('chi-options').classList.add('hidden');
    if (state.spectator) {
      // 觀戰者不能出牌操作：只顯示大字提示，瞇牌動畫照常同步播放
      html = '<span class="rail-hint">' + (state.peek.active
        ? '👀 觀戰瞇牌中…'
        : '👀 觀戰中') + '</span>';
      if (!state.peek.active) html = html.replace('rail-hint', 'rail-hint spec-idle');
      // 看的那一家是電腦才顯示接管（接手牌和分數）；看真人玩家不顯示，
      // 就算其他位置還有電腦也不顯示（20261219-54）
      if (MJ.spectatorTakeoverVisible({ spectator: state.spectator,
          spectatorTest: state.spectatorTest, mode: state.mode,
          players: v.players, watchedSeat: state.mySeat }))
        html += '<button class="act-btn act-discard" data-act="takeover" data-watch-identity="' +
          state.watchIdentity + '">接管電腦上場</button>';
    } else if (state.peek.active) {
      html = '<span class="rail-hint">聽牌中，摸牌…</span>';
    } else if (state.myAutoplay && v.phase !== 'over' && v.phase !== 'matchOver') {
      // 代打中不顯示吃碰槓胡按鈕，電腦會自己判定；取消代打立即接手
      html = '<span class="rail-hint">電腦代打中…</span>';
    } else if (v.claimOptions) {
      // 只顯示真的能做的動作＋「不要」，沒有的動作不顯示灰按鈕，
      // 按鈕因此能做得很大，老人家看得清（20261219-11）
      var o = v.claimOptions, ti = tingClaimInfo(v) || {};
      // 吃碰槓後能聽：按鈕裡加一行小紅字「可聽 N 洞」
      var tingSub = function (e) { return e ? '<span class="ting-sub">可聽 ' + e.waits.length + ' 洞</span>' : ''; };
      if (o.chi) html += '<button class="act-btn act-chi" data-act="chi">吃牌' + tingSub(ti.chiBest) + '</button>';
      if (o.pong) html += '<button class="act-btn act-pong" data-act="pong">碰牌' + tingSub(ti.pong) + '</button>';
      if (o.kong) html += '<button class="act-btn act-kong" data-act="kong">槓牌' + tingSub(ti.kong) + '</button>';
      if (o.hu) html += '<button class="act-btn act-hu ready" data-act="hu">胡牌</button>';
      html += '<button class="act-btn act-pass" data-act="pass">不要</button>';
    } else if (v.myTurn) {
      var so = v.selfOptions || {};
      if (so.hu) html += '<button class="act-btn act-hu ready" data-act="selfhu">自摸</button>';
      var kongDeclined = state.declinedKongKey === selfKongKey(v);
      var ankongs = kongDeclined ? [] : (so.ankong || []);
      var addkongs = kongDeclined ? [] : (so.addkong || []);
      ankongs.forEach(function (t) {
        html += '<button class="act-btn act-kong" data-act="ankong" data-tile="' + t + '">暗槓</button>';
      });
      addkongs.forEach(function (idx) {
        html += '<button class="act-btn act-kong" data-act="addkong" data-idx="' + idx + '">加槓</button>';
      });
      // 舊 iPad：按鈕先排好、藏著，點牌時只要顯示出來，不用整桌重排（見 quickPick）
      if (state.selectedTileIdx >= 0 || (oldTablet() && !ankongs.length && !addkongs.length))
        html += '<button class="act-btn act-discard" data-act="discard">打出這張</button>' +
          '<button class="act-btn act-cancel" data-act="cancel-select">取消</button>';
      else if (ankongs.length || addkongs.length)
        html += '<button class="act-btn act-cancel" data-act="cancel-kong">取消</button>';
      // 未選牌不顯示「點一張手牌」佔操作列（狀態列已提示）；沒按鈕時整排收起，牌桌往下延伸。
    } else if (state.mode === 'host' && v.phase !== 'over') {
      // host can convert disconnected human seats to AI
      v.players.forEach(function (p, i) {
        if (i !== state.mySeat && !p.isAI && !p.away && p.connected === false)
          html += '<button class="small-btn" data-act="toai" data-seat="' + i + '">' + esc(p.name) + ' 離線，改由 AI 代打</button>';
      });
    }
    renderKickSpectators(v);
    var barChanged = setHTMLIfChanged(bar, html);
    // 按鈕數量寫進 data-count，CSS 依數量決定大小與排法：
    // 少顆就做得特別大，多顆自動排兩排（20261219-11）
    bar.classList.toggle('pick-wait', !!(oldTablet() && v.myTurn && !state.spectator && state.selectedTileIdx < 0));
    var btnCount = bar.querySelectorAll('button').length;
    bar.setAttribute('data-count', btnCount);
    // 橫向按鈕固定牌桌下緣同一列（打出與吃碰同列），門前牌不被按鈕蓋
    $('game').dataset.actionCount = btnCount;
    layoutActionBar(v);
    // 沒吃碰/沒按鈕時操作列整排收起不佔位，高度全給牌桌；
    // 有吃碰槓胡/打出這張等按鈕才出現（20261219-38）
    bar.classList.toggle('collapsed', btnCount === 0);
    // 操作按鈕堆高時（4 顆以上直排會碰到浮動聊天鈕），
    // 小橫向版面讓聊天鈕暫時滑出讓位；2～3 顆大按鈕高度還碰不到，
    // 聊天鈕留在原地。操作結束聊天鈕自動滑回。CSS 只在小橫向套用。
    $('game').classList.toggle('actions-open', btnCount >= 4);
    if (barChanged) Array.prototype.forEach.call(bar.querySelectorAll('button'), function (btn) {
      btn.addEventListener('click', function () { onActionButton(btn); });
    });
    // 停頓中按鈕照樣亮著、可以先按（sendAction 會記住，停完自動送出）；以前變暗，老人家會以為壞掉
    if (barChanged) state.actionBarAt = Date.now();
    var gateOpen = annGateOpenForAction(), early = earlyAction(v);
    $('game').dataset.annGate = gateOpen ? 'open' : 'waiting';
    Array.prototype.forEach.call(bar.querySelectorAll('button'), function (btn) {
      var act = btn.getAttribute('data-act');
      btn.classList.toggle('early-picked', !!early && act === early.kind);
    });
  }
  // 踢掉觀戰者：手機直向、橫向都收進「☰ 選單」最下面；
  // 只有電腦／平板橫向留在頂列（style.css 依方向切換）。
  function renderKickSpectators(v) {
    var bar = $('kick-spectator-bar');
    if (!bar) return;
    var html = '';
    if ((state.mode === 'host' || (state.layoutTest && !state.spectator)) &&
        state.spectators.length && v && v.phase !== 'matchOver') {
      html = state.spectators.map(function (x) {
        return '<button type="button" class="kick-spec-btn" data-kick-spec="' + esc(x.clientId) +
          '">踢掉觀戰者 ' + esc(x.name) + '</button>';
      }).join('');
    }
    [bar, $('kick-spectator-menu')].forEach(function (box) {
      if (!box || !setHTMLIfChanged(box, html)) return;
      Array.prototype.forEach.call(box.querySelectorAll('[data-kick-spec]'), function (btn) {
        btn.addEventListener('click', function () {
          if (window.__closeGameMenu) window.__closeGameMenu();
          openKickSpectatorConfirm(btn.getAttribute('data-kick-spec'));
        });
      });
    });
    bar.classList.toggle('has-kick', !!html);
  }
  function onTileTap(idx) {
    if (state.spectator) return; // 觀戰者不能出牌
    var v = state.view, old = oldTablet();
    if (old) afterPaint(function () { ensureAudio(); sfx('click'); }); // 舊 iPad：先讓牌跳起來，再出聲音
    else { ensureAudio(); sfx('click'); }
    if (!v || !v.myTurn || state.myAutoplay || state.peek.active) return;
    // 取消連點打出（防老人家誤觸）：點牌只選牌，
    // 一定要按黃色「打出這張」才會打出去；再點同一張也只是保持選中。
    var began = performance.now();
    if (!quickPick(v, idx)) { state.selectedTileIdx = idx; state.earlyAction = null; render(); }
    timeTap(began);
  }
  function oldTablet() { return !!window.__oldIpad && Math.min(window.innerWidth, window.innerHeight) >= 600; }
  function afterPaint(fn) { window.requestAnimationFrame(function () { setTimeout(fn, 0); }); }
  /* 舊 iPad 選牌／取消：只動手牌、按鈕、狀態列。整桌重畫在那台要一兩秒。
     回傳 false 表示情況比較複雜（暗槓、加槓…），改走一般的 render。 */
  function quickPick(v, idx) {
    var bar = $('action-bar'), hand = $('hand');
    if (!oldTablet() || v.phase !== 'discard' || !v.myTurn || state.pendingAction || state.earlyAction ||
        !bar.querySelector('.act-discard') || bar.querySelector('.act-kong') || !state.renderedHand ||
        hand.children.length !== state.renderedHand.length || state.renderedHand.length !== v.myHand.length) return false;
    window.__oldIpad.quick(function () {
      var was = hand.querySelector('.tile.selected'), now = hand.children[idx];
      if (was && was !== now) was.classList.remove('selected');
      if (now) now.classList.add('selected');
      state.selectedTileIdx = now ? idx : -1;
      hand._mjHtml = handHTML(v, state.renderedHand, renderedHandFor(v).drawnIdx); // 之後的 render 才不會重做一次
      bar.classList.toggle('pick-wait', !now);
      if (state.hint) { state.hint.open = false; $('hint-box').classList.add('hidden'); }
      $('status-line').innerHTML = pickStatusHTML(v) + gateSuffixHTML(v);
      $('status-line').classList.toggle('own-discard-prompt', !now && annGateOpenForAction());
    }, $('status-line'));
    return true;
  }
  /* 點牌到畫面真的跳出來花多久：大廳點版號會顯示，家人說慢的時候直接看數字 */
  var tapTimes = [];
  function timeTap(began) {
    var done = performance.now(), wait = tapTimes.touch ? began - tapTimes.touch : 0;
    tapTimes.touch = 0;
    if (!(wait >= 0 && wait < 20000)) wait = 0;
    afterPaint(function () { // 等＝手指碰到後輪到我們處理，算＝改畫面，畫＝真的畫出來
      tapTimes.push('等' + Math.round(wait) + ' 算' + Math.round(done - began) + ' 畫' + Math.round(performance.now() - done));
      if (tapTimes.length > 5) tapTimes.shift();
    });
  }
  function showTapTimes() {
    var worst = Object.keys(slowest).sort(function (a, b) { return slowest[b] - slowest[a]; }).slice(0, 5).map(function (k) { return k + slowest[k]; }).join(' ');
    toast(tapTimes.length ? '最近點牌花的時間（毫秒）：' + tapTimes.join('｜') + (tapTimes.take ? '｜吃碰胡' + tapTimes.take : '') + (worst ? '｜最久：' + worst : '') : '還沒有點牌紀錄，先打幾張牌再回來點版號', 15000);
  }
  /* 手指點擊（20261225-109）：瀏覽器的 click 要「按得短、沒滑動、只有一根手指」才算，
     老人家按得久一點、扶著平板就整個沒反應，尤其舊 iPad。改成自己判斷：
     手牌：手指一碰到就選（只是選，還要按「打出這張」）；按到牌的邊緣、下面也算最近的那張。
     按鈕、大老二的牌、暗棋的棋：放開就算，按多久都可以，稍微滑動也可以。
     自己處理過的就擋掉瀏覽器的 click，不會按到兩次；滑動捲選單照舊。 */
  var TAP_BUTTONS = 'button,.b2-hand-card,#bq-board [data-i]';
  var TAP_SKIP = '[data-voice-act],.voice-ptt,#stairs,#btn-test-stairs';
  function handTileAt(target, x, y) {
    var hand = $('hand');
    if (state.screen !== 'game' || !hand || !target.closest) return null;
    var direct = target.closest('#hand .tile');
    if (direct) return direct;
    if (!target.closest('#game') || target.closest('button,input,#game-menu,#chat-panel,#player-info,#table,#own-bar,#action-bar')) return null;
    var best = null, bestD = 24;
    Array.prototype.forEach.call(hand.children, function (el) {
      var r = el.getBoundingClientRect();
      var dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
      if (y < r.top) dy *= 2; // 上面離按鈕近，抓緊一點
      var d = Math.max(dx, dy);
      if (d < bestD) { bestD = d; best = el; }
    });
    return best;
  }
  function bindFingerTaps() {
    var scrolls = []; // 只看按鈕自己在的那一塊有沒有在捲；別的地方（聊天室）捲動不算
    document.addEventListener('scroll', function (e) {
      scrolls = scrolls.filter(function (s) { return s.el !== e.target; }).slice(-7);
      scrolls.push({ el: e.target, at: Date.now() });
    }, { capture: true, passive: true });
    function scrolledSince(el, since) {
      return scrolls.some(function (s) { return s.at >= since && s.el.contains && s.el.contains(el); });
    }
    document.addEventListener('touchstart', function (e) {
      Array.prototype.forEach.call(e.changedTouches, function (t) {
        var target = t.target, x = t.clientX, y = t.clientY, id = t.identifier, began = Date.now();
        if (!target.closest || scrolledSince(target, began - 120)) return;
        var tile = handTileAt(target, x, y);
        var btn = tile ? null : target.closest(TAP_BUTTONS);
        if (!tile && (!btn || btn.closest(TAP_SKIP))) return;
        var label = btn && btn.textContent;
        // 監聽加在碰到的元件上：中途畫面重畫、元件被換掉，放開時一樣收得到
        function done(ev) {
          var up = Array.prototype.filter.call(ev.changedTouches, function (c) { return c.identifier === id; })[0];
          if (!up) return;
          target.removeEventListener('touchend', done); target.removeEventListener('touchcancel', done);
          if (ev.type !== 'touchend') return;
          if (tile) { if (ev.cancelable) ev.preventDefault(); return; }
          if (!ev.cancelable || scrolledSince(target, began)) return;
          if (Math.abs(up.clientX - x) > 28 || Math.abs(up.clientY - y) > 28) return;
          ev.preventDefault();
          if (!document.contains(btn)) { // 按著的時候換了一批按鈕：同一個字的才算
            var now = document.elementFromPoint(up.clientX, up.clientY);
            btn = now && now.closest(TAP_BUTTONS);
            if (!btn || btn.textContent !== label) return;
          }
          if (!btn.disabled) btn.click();
        }
        target.addEventListener('touchend', done, { passive: false }); target.addEventListener('touchcancel', done);
        if (tile) { tapTimes.touch = e.timeStamp; onTileTap(Number(tile.getAttribute('data-idx'))); }
      });
    }, { passive: true });
  }
  /* 舊 iPad：按了吃碰槓胡，先讓按到的按鈕亮起來、其他收掉，畫面更新後才去算 */
  function sendFromButton(btn, action) {
    var bar = $('action-bar'), v = state.view;
    if (!oldTablet() || !(annGateOpenForAction() || takeNow(action)) || Date.now() - (state.actionBarAt || 0) < 350) { sendAction(action); return; }
    if (bar.classList.contains('act-sent')) return; // 已經按過，正在處理
    var began = performance.now();
    bar.classList.add('act-sent'); btn.classList.add('act-hit');
    $('chi-options').classList.add('hidden');
    afterPaint(function () {
      try { if (state.view === v || (state.view && earlyKey(state.view) === earlyKey(v))) sendAction(action); }
      finally { bar.classList.remove('act-sent'); btn.classList.remove('act-hit'); }
      afterPaint(function () { tapTimes.take = Math.round(performance.now() - began); });
    });
  }
  function onActionButton(btn, drawn) { // drawn：舊 iPad 收好按鈕、畫面更新後的第二趟
    if (btn.getAttribute('data-act') === 'takeover') {
      ensureAudio(); sfx('click');
      mqttPublish(topicToHost(), { type: 'switch-role', clientId: state.clientId,
        spectator: false, takeoverIdentity: state.watchIdentity });
      toast('接管電腦位置中…');
      return;
    }
    if (state.spectator) return; // 觀戰者不能出牌操作
    if (btn.getAttribute('data-act') === 'kickspec') {
      openKickSpectatorConfirm(btn.getAttribute('data-client')); return;
    }
    if (state.peek.active) return;
    if (oldTablet()) afterPaint(function () { ensureAudio(); sfx('click'); });
    else { ensureAudio(); sfx('click'); }
    var act = btn.getAttribute('data-act'), v = state.view;
    if (act === 'cancel-select') {
      // 取消選牌：牌放回去，重新點一張（防老人家選錯牌）
      if (!quickPick(v, -1)) { state.earlyAction = null; state.selectedTileIdx = -1; render(); }
    } else if (act === 'cancel-kong') {
      // 先不槓：收起槓牌按鈕，繼續選牌打出
      state.declinedKongKey = selfKongKey(v);
      render();
    } else if (act === 'discard') {
      if (state.selectedTileIdx < 0 || (btn.sent && !drawn)) return; // 沒選牌、或已經按過了
      if (oldTablet() && !drawn && v && v.myTurn && !state.earlyAction) { // 舊 iPad：按鈕先收起來，讓人知道有按到，再去打牌
        btn.sent = true; $('action-bar').classList.add('pick-wait');
        var picked = state.selectedTileIdx;
        afterPaint(function () {
          btn.sent = false;
          var bar = $('action-bar');
          if (state.view !== v && !(state.view && state.view.myTurn)) return;
          state.selectedTileIdx = picked;
          onActionButton(btn, true);
          // 沒打出去（或停頓中先記住了）：按鈕要再出現
          if (state.selectedTileIdx >= 0 && state.view && state.view.myTurn) bar.classList.remove('pick-wait');
        });
        return;
      }
      var tile = state.renderedHand[state.selectedTileIdx];
      if (annGateOpenForAction()) state.selectedTileIdx = -1;
      sendAction({ kind: 'discard', tile: tile });
    } else if (act === 'selfhu') sendFromButton(btn, { kind: 'selfhu' });
    else if (act === 'ankong') sendFromButton(btn, { kind: 'ankong', tile: Number(btn.getAttribute('data-tile')) });
    else if (act === 'addkong') sendFromButton(btn, { kind: 'addkong', meldIdx: Number(btn.getAttribute('data-idx')) });
    else if (act === 'chi') {
      if (!v.claimOptions || !v.claimOptions.chi) return; // 連點：已經吃了
      var options = v.claimOptions.chi;
      if (options.length === 1) sendFromButton(btn, { kind: 'chi', chiTiles: options[0] });
      else {
        var box = $('chi-options');
        box.classList.remove('hidden');
        var chiTing = (tingClaimInfo(v) || {}).chi || [];
        box.innerHTML = options.map(function (pr, i) {
          var e = chiTing[i];
          return '<button class="chi-opt" data-i="' + i + '">' +
            tileHTML(pr[0], 'sz-meld') + tileHTML(v.claimTile, 'sz-meld last') + tileHTML(pr[1], 'sz-meld') +
            (e ? '<span class="ting-sub">打' + esc(MJ.tileName(e.discard)) + '聽' + e.waits.length + '洞</span>' : '') +
            '</button>';
        }).join('');
        Array.prototype.forEach.call(box.children, function (el) {
          el.addEventListener('click', function () {
            sendFromButton(btn, { kind: 'chi', chiTiles: options[Number(el.getAttribute('data-i'))] });
          });
        });
        layoutFloatActions();
      }
    }
    else if (act === 'pong' || act === 'kong' || act === 'hu' || act === 'pass')
      sendFromButton(btn, { kind: act });
    else if (act === 'toai') convertSeatToAI(Number(btn.getAttribute('data-seat')));
  }

  function showSettlement(v) {
    var s = v.settlement, card = $('settle-card'), html = '';
    if (v.phase === 'matchOver') {
      var ranked = v.players.map(function (p, i) { return { p: p, i: i }; })
        .sort(function (a, b) { return b.p.score - a.p.score; });
      html += '<h2>比賽結束</h2><div style="text-align:center">' + avatarSVG(ranked[0].p.avatar, 84, ranked[0].p.name) +
        '<div style="font-weight:900;font-size:1.15rem">歡樂麻將王：' + esc(ranked[0].p.name) + '</div></div>';
      html += ranked.map(function (r, i) {
        return '<div class="pay-row"><span>第 ' + (i + 1) + ' 名 ' + esc(r.p.name) + '</span><span>' + r.p.score + ' 元</span></div>';
      }).join('');
    } else if (s.type === 'draw') {
      html += '<h2>流局</h2><p class="waiting-note">牌牆只剩最後 16 張了，這局不算錢，莊家連莊再打一局。</p>';
    } else {
      var winner = v.players[s.winner];
      html += '<h2>' + esc(winner.name) + (s.selfDraw ? ' 自摸！' : ' 胡牌！') + '</h2>';
      html += '<div style="text-align:center">' + avatarSVG(winner.avatar, 72, winner.name) + '</div>';
      html += '<div class="settle-hand">' + s.hand.map(function (t) {
        return tileHTML(t, t === s.winTile ? 'last' : '');
      }).join('') + '</div>';
      if (s.melds.length) html += '<div class="melds">' + s.melds.map(function (m) { return meldHTML(m, s.winner, true); }).join('') + '</div>';
      if (s.flowers.length) html += '<div class="melds">' + flowersHTML(s.flowers) + '</div>';
      // 結算顯示胡牌人聽什麼＋最後胡的那一張（大牌圖金框標記）
      var waits = s.waits;
      if (!waits) { // 舊版房主沒帶 waits 時，自己由手牌算
        var beforeWin = s.hand.slice(), wi = beforeWin.indexOf(s.winTile);
        if (wi >= 0) beforeWin.splice(wi, 1);
        waits = MJ.waitingTiles(beforeWin, s.melds.length);
      }
      html += '<div class="settle-waits">' +
        '<div class="settle-waits-col"><div class="settle-waits-title">🎯 ' + esc(winner.name) + ' 聽</div>' +
        '<div class="settle-waits-tiles">' + waits.map(function (t) {
          return tileHTML(t, 'sz-settle-wait' + (t === s.winTile ? ' last' : ''));
        }).join('') + '</div>' +
        '<div class="settle-waits-names">' + waits.map(waitTileName).join('・') + '</div></div>' +
        '<div class="settle-waits-col settle-wintile-col"><div class="settle-waits-title">🏆 胡牌張</div>' +
        '<div class="settle-waits-tiles">' + tileHTML(s.winTile, 'sz-settle-win last') + '</div>' +
        '<div class="settle-wintile-name">' + waitTileName(s.winTile) +
        (s.selfDraw ? '（自摸）' : '（胡 ' + esc(v.players[s.discarder].name) + ' 打的）') + '</div></div>' +
        '</div>';
      var money = s.money || v.money || state.roomMoney || defaultMoney();
      html += '<table class="tai-table"><tr><th>項目</th><th>台數</th><th>金額</th></tr>' +
        '<tr><td>底</td><td>—</td><td>' + money.base + ' 元</td></tr>' +
        s.items.map(function (it) {
          return '<tr><td>' + esc(it.name) + '</td><td>' + it.tai + ' 台</td><td>' +
            (it.tai * money.perTai) + ' 元</td></tr>';
        }).join('') +
        '<tr class="money-total"><td>合計（底 ' + money.base + '＋' + s.totalTai +
        ' 台×' + money.perTai + '）</td><td>' + s.totalTai + ' 台</td><td>' +
        s.amount + ' 元</td></tr>' +
        (s.dealerExtraTai
          ? '<tr><td>莊家多付（' + esc(MJ.dealerTaiName(s.dealerStreak)) +
            '，只有莊家）</td><td>' +
            s.dealerExtraTai + ' 台</td><td>' + s.dealerExtraAmount + ' 元</td></tr>'
          : '') +
        '</table>' +
        '<p class="waiting-note">' + (s.selfDraw
          ? (s.dealerExtraTai
            ? '自摸：莊家 ' + esc(v.players[s.dealer].name) + ' 付 ' +
              (s.amount + s.dealerExtraAmount) + ' 元，其他兩家每人 ' + s.amount + ' 元'
            : '自摸：其他三家每人付 ' + s.amount + ' 元')
          : '放槍的人付 ' + s.amount + ' 元') + '</p>';
      html += v.players.map(function (p, i) {
        var pay = s.payments[i];
        return '<div class="pay-row"><span>' + esc(p.name) +
          (v.next && v.next.ready[i] ? ' <b class="next-ok">✓ 好了</b>' : '') + '</span><span class="' +
          (pay > 0 ? 'plus' : pay < 0 ? 'minus' : '') + '">' + (pay > 0 ? '+' : '') + pay +
          ' 元（共 ' + p.score + ' 元）</span></div>';
      }).join('');
    }
    // -70：結算後看四家的牌（房主結算時才公開，客人/觀戰從 settlement 拿）
    var revealBtn = s.reveal
      ? '<button class="btn btn-blue btn-reveal-hands" id="btn-reveal-hands">👀 看四家的牌</button>' : '';
    if (state.huTest) {
      html += '<p class="waiting-note">這是測試局，不計入戰績喔。</p>' +
              '<div class="settle-actions">' + revealBtn +
              '<button class="btn btn-pink" id="btn-hutest-again">再測一次</button>' +
              '<button class="btn btn-cream" id="btn-settle-home">回首頁</button></div>';
    } else if (state.spectatorTest) {
      html += '<p class="waiting-note">這是觀戰測試局，不計入戰績喔。</p>' +
              '<div class="settle-actions">' + revealBtn +
              (v.phase === 'matchOver'
                ? '<button class="btn btn-pink" id="btn-spectest-again">再測一次</button>'
                : '<button class="btn btn-pink" id="btn-spectest-next">下一局繼續觀戰</button>') +
              '<button class="btn btn-cream" id="btn-settle-home">回首頁</button></div>';
    } else if (v.next) {
      html += nextPanelHTML(v, revealBtn);
    } else if (state.mode === 'guest') {
      var guestOver = v.phase === 'matchOver';
      html += '<p class="waiting-note">' + (state.spectator ? '👀 觀戰中，' : '') +
        (guestOver ? '等房主按「再來一場」就會一起開始，不玩了可以回大廳。' : '等房主開始下一局喔…') + '</p>';
      html += '<div class="settle-actions">' + revealBtn +
              '<button class="btn btn-cream" id="btn-settle-home">回首頁</button></div>';
    } else if (v.phase === 'matchOver') {
      html += '<div class="settle-actions">' + revealBtn +
               '<button class="btn btn-pink" id="btn-rematch">' +
              '再來一場' + '</button>' +
              '<button class="btn btn-cream" id="btn-settle-home">回首頁</button></div>';
    } else {
      html += '<div class="settle-actions">' + revealBtn +
               '<button class="btn btn-pink" id="btn-next-hand">' +
              '再來一局' + '</button>' +
              '<button class="btn btn-cream" id="btn-settle-home">回首頁</button></div>';
    }
    var keepTop = !$('settle-overlay').classList.contains('hidden') ? card.scrollTop : 0;
    card.innerHTML = html;
    $('settle-overlay').classList.remove('hidden');
    card.scrollTop = keepTop; // 別人按好時重畫，不要把正在看的人捲回最上面
    var rd = $('btn-next-ready');
    if (rd) rd.addEventListener('click', function () { askNext(!v.next.ready[state.mySeat]); });
    var fc = $('btn-next-force');
    if (fc) fc.addEventListener('click', askForce);
    var nb = $('btn-next-hand');
    if (nb) nb.addEventListener('click', function () { ensureAudio(); hostNextHand(); });
    var rb = $('btn-rematch');
    if (rb) rb.addEventListener('click', function () { ensureAudio(); hostRematch(); });
    var tb = $('btn-hutest-again');
    if (tb) tb.addEventListener('click', function () { ensureAudio(); startHuTest(state.huTestKind); });
    var snb = $('btn-spectest-next');
    if (snb) snb.addEventListener('click', function () { ensureAudio(); hostNextHand(); });
    var sab = $('btn-spectest-again');
    if (sab) sab.addEventListener('click', function () { ensureAudio(); startSpectatorTest(); });
    var hb = $('btn-settle-home');
    if (hb) { hb.textContent = state.hallJoined ? '回大廳' : '回首頁'; hb.addEventListener('click', function () { confirmGoHome(requestLeaveMahjong); }); }
    var rvb = $('btn-reveal-hands');
    if (rvb) rvb.addEventListener('click', function () { ensureAudio(); openReveal(v); });
  }
  /* -70 結算後公開四家牌：資料來自 settlement.reveal（房主結算時產生，
     客人/觀戰者從 view 收到；局中沒有這份資料）。順序：自己→下家→對家→上家。 */
  function openReveal(v) {
    var s = v.settlement, r = s && s.reveal;
    if (!r || !Array.isArray(r.players)) return;
    var meSeat = v.seat;
    var order = [0, 1, 2, 3].map(function (k) { return (meSeat + k) % 4; });
    var html = '<div class="reveal-head"><h2>👀 四家的牌</h2>' +
      '<button class="reveal-close" id="btn-reveal-close">關閉</button></div>' +
      '<div class="reveal-grid">';
    order.forEach(function (seat) {
      var p = v.players[seat], rp = r.players[seat] || { hand: [], melds: [], flowers: [], waits: [] };
      var tag;
      if (s.type === 'win' && seat === s.winner)
        tag = '<span class="reveal-tag tag-win">' + (s.selfDraw ? '自摸 ' : '胡牌 ') + s.totalTai + '台</span>';
      else if (s.type === 'win' && !s.selfDraw && seat === s.discarder)
        tag = '<span class="reveal-tag tag-lose">放槍</span>';
      else if (rp.waits && rp.waits.length)
        tag = '<span class="reveal-tag tag-wait">聽' + rp.waits.map(waitTileName).join('、') + '</span>';
      else
        tag = '<span class="reveal-tag tag-none">沒聽牌</span>';
      var hand = (rp.hand || []).slice(), winTileHTML = '';
      if (s.type === 'win' && seat === s.winner) {
        var wi = hand.indexOf(s.winTile);
        if (wi >= 0) hand.splice(wi, 1);
        winTileHTML = tileHTML(s.winTile, 'sz-reveal reveal-win-tile');
      }
      html += '<div class="reveal-player' + (seat === meSeat ? ' me' : '') + '" data-reveal-seat="' + seat + '">' +
        '<div class="reveal-row">' + avatarSVG(p.avatar, 34, p.name) +
        '<span class="reveal-name">' + esc(p.name) +
        (seat === meSeat ? (state.spectator ? '（觀看中）' : '（你）') : '') + '</span>' + tag + '</div>' +
        '<div class="reveal-tiles">' +
        hand.map(function (t) { return tileHTML(t, 'sz-reveal'); }).join('') + winTileHTML +
        (rp.melds || []).map(function (m) { return meldHTML(m, seat, true); }).join('') +
        (rp.flowers && rp.flowers.length
          ? '<span class="reveal-flowers">' + rp.flowers.map(function (t) {
              return tileHTML(t, 'sz-meld reveal-flower'); }).join('') + '</span>' : '') +
        '</div></div>';
    });
    html += '</div>';
    var wall = Array.isArray(r.wall) ? r.wall : [];
    html += '<div class="reveal-wall"><h3>🌊 海底還沒摸的牌（' + wall.length + '張，照摸牌順序）</h3>' +
      '<div class="reveal-tiles">' + wall.map(function (t, i) {
        return i === 0
          ? '<span class="reveal-next-col">' + tileHTML(t, 'sz-reveal-wall reveal-next') +
            '<span class="reveal-next-lbl">下一張</span></span>'
          : tileHTML(t, 'sz-reveal-wall');
      }).join('') + '</div></div>';
    $('reveal-card').innerHTML = html;
    $('reveal-overlay').classList.remove('hidden');
    $('btn-reveal-close').addEventListener('click', closeReveal);
    $('reveal-overlay').onclick = function (e) { if (e.target === this) closeReveal(); };
  }
  function closeReveal() { $('reveal-overlay').classList.add('hidden'); }
  function rulesHTML() {
    var money = state.roomMoney || state.moneySettings || defaultMoney();
    return     '<b>共同大廳</b>：進入網址先輸入姓名選頭像（會記住），大家進同一個大廳，語音預設打開（第一次請允許麥克風，之後記住自動開；自己按離開語音就不會自動開），先聊天再選要玩的遊戲；點進台灣麻將選單人遊玩或多人遊玩，按多人遊玩會看到目前已開的房間清單與開新房間，房間可開多間，房名預設開房人名稱、可以改。在等待房間還能跟大廳的人講話，開始玩以後只有同房間的人聽得到。<br>' +
    '<b>開局</b>：比賽開始先把四家座位打亂，再由房主（單人時是你）擲三顆骰子，' +
    '從擲骰的人算起依點數數，數到的人當莊家；之後座位固定，莊家連莊時名牌會顯示「連1、連2…」；牌桌中央大字顯示目前局數（例如東風東、東風南、南風西），連莊不跳號。' +
    '<b>怎麼玩</b>：台灣 16 張麻將，每人 16 張、莊家 17 張，湊滿 5 組面子＋1 對將眼就胡牌。' +
    '上家打出的牌可以「吃」，任何人打出的牌可以「碰／胡」，對家和下家打出的牌還可以「槓」，優先順序是胡＞碰槓＞吃；' +
    '兩個人同時胡時，離放槍者最近的人胡。摸到花牌會自動補花，槓牌後會補摸一張。加槓的牌可以被搶槓胡。' +
    '上家打的牌不能槓（可以碰、吃、胡）。聽牌之後，自己摸到的牌可以暗槓或加槓，但別人打的牌不能槓。' +
    '牌牆最後 16 張留著不摸，畫面中間「剩幾張」是還能摸的張數；摸到只剩 16 張還沒人胡就是流局，莊家連莊。<br>' +
    '<b>模式</b>：單人跟張飛、關公、劉備開打；開房間最多 4 個真人一起玩，空位由 AI 補。單人（麻將和大老二）會自動存檔，關掉頁面回來按「▶ 繼續上一局」可以接著打。' +
    '有人跳出畫面約 15 秒，電腦會先幫他打，回來就換回本人；房主離開 60 秒會自動換下一位當房主，同一局接著打。一局結束後，打牌的人都按「再來一局」才開始。加入房間有兩種方式：輸入房主給的 4 碼房號，或點邀請連結；' +
    '房號只有 4 碼比較好猜，適合家人朋友，想更安全就傳邀請連結（裡面有長密鑰）；' +
    '開局前房主可以在大廳座位旁按紅色 X 把人移出房間（例如有人離線卡住），被踢的人可以再輸入房號或點連結重新進來；對局開始後就不能踢人了。' +
    '但連線走的是公開的訊息通道，請不要在聊天室講私人秘密喔。' +
    '主畫面暱稱旁可以選頭像（帥哥、美女、阿伯、阿姨、阿弟、阿妹、眼鏡男、帽子男、貓咪、狗狗、熊貓、兔子），會記住選擇；連線時大家都看得到你的頭像，AI 是張飛、關公、劉備（名字唸起來差別大，播報好分辨）。' +
    '點任意玩家的頭像、名牌、門前牌或中央牌池，可以放大查看那一家的吃碰槓、花牌和打過的牌；點牌池中央空白處看四家總覽。' +
    '進大廳、進遊戲房間語音都預設打開「自由聊天」，對局中自動延續邊打邊聊（要允許麥克風，建議戴耳機避免回音）；家人坐太近容易回音尖叫，可以戴耳機，或其中一個人先按「靜音」；' +
    '語音斷線會自動重新連線，語音列會顯示每個人連通還是重新連線中；網路環境不同，語音偶爾可能連不上，那就先用文字聊天。喊牌和換人的語音播報卡住也會自動修復，不用一直開關。選單播報順序：「換誰打牌播報」開關、「喊話打牌播報」開關、「如何喊話」選「名稱加動作」（先唸名字、停一下再唸動作，如「老媽…打三條」）或「只喊牌名」（快速喊「三條」），下面「喊話速度」可選很慢／慢／中／快／很快五格（中是預設，點了會試聽「換弟弟打牌」「弟弟…打三條」），再下面「每家打完停頓」可選不停／1秒／2秒／3秒（預設1秒）。停頓依房主設定全桌（單人依自己）：每家打完先停房主設定的秒數才下一個動作，不用等播報講完；房主選不停就照原來速度一直往下打，客人與觀戰者只能看房主設定的秒數、不能改（自己單人或自己開房時才能改）。兩個開關與速度各自記住、每個人自己決定；停頓由房主決定並記在房主手機。' +
    '自己聽牌時，手牌上方會大字顯示「聽牌！聽哪幾張、各剩幾張」，名牌旁也有提示，只有自己看得到，不會洩漏給連線其他人（觀戰者看你的畫面時看得到）。' +
    '手牌排列在選單第一個：萬子、餅子、條子、字牌四張卡片可以拖拉換順序（左右箭頭也可以），預設萬子→餅子→條子→字牌，會記住你的選擇，只改自己手牌顯示。' +
    '出牌方式：點手牌選牌（選中的牌會跳高放大），再按黃色「打出這張」才打出去，選錯按「取消」重選，連點兩下不會打出，防誤觸。摸進來的牌跟手牌隔半張牌的距離，一眼分得出來。音樂、音效、換誰打牌播報、喊話打牌播報、出牌特寫、代打、規則、離開都在右上角「☰ 選單」裡，離開牌局固定在選單底部。' +
    '<b>觀戰／接管電腦</b>：加入房間時可選「👀 觀戰」，不佔座位，房間滿了或已經開始打也能進去看；已經開始的遊戲如果還有電腦位置，大廳房間會顯示「接管電腦上場」，點了就接管電腦的手牌和分數上場打，也可以先觀戰，點頭像看到電腦那一家時按「接管電腦上場」接管那個位置（看真人玩家時不顯示接管按鈕）。' +
    '觀戰者直接點牌桌上玩家頭像切換觀看對象（點棄牌池或名牌看打過的牌資訊），畫面跟該玩家一樣，含手牌、聽牌提示與瞇牌動畫；可以文字聊天和語音，但不能出牌操作。' +
    '觀戰者看得到手牌，請不要報牌；被看的玩家頭像旁會出現觀戰者的小頭像，大家都知道觀戰者在看誰。房主可以踢掉觀戰者（手機橫向時在「☰ 選單」最下面）。觀戰語音預設自由聊天，怕吵到牌局可以切換「按住說話」（按住大按鈕才收音）。房主在大廳可選語音模式：音質優先（無雜音、延遲較高）、平衡（預設，音質好延遲小）、速度優先（低延遲、可能有雜音），全房同步。' +
    '自己聽牌時摸牌會有瞇牌動畫：一開始牌面整張蓋住看不到，大拇指指尖朝左、從牌下方慢慢往上滑約 2.5 秒，牌面才慢慢露出全貌，全程有急促、越來越大聲的心跳聲，自摸會金光大字加震動；未聽牌不播，不拖慢節奏，代打中也不播。' +
    '<b>聲音</b>：主畫面有大顆「🔊 測試聲音」按鈕，一按會播叮咚聲確認聽不聽得到，旁邊會顯示聲音狀態；音樂/音效切到開也會立刻播確認聲。iPhone 請注意側邊靜音開關與媒體音量，靜音開著網頁聲音也會聽不到。' +
    '主畫面最下面有「測試用」：裡面有「測試胡牌」（自己跟 3 個 AI，自己大三元聽牌、兩輪內必自摸，測試瞇牌、心跳、胡牌動畫與結算）與「測試觀戰者模式」（不用連線，看 4 個 AI 打牌，可切換看四家與瞇牌），測試局都不計入戰績。' +
    '有人胡牌會全畫面大字加煙火金光約 2 秒（自摸更盛大），點一下可跳過進結算。聊天室有大表情貼圖，點一下就送出，會顯示在發送者名牌上約 2 秒。' +
    '打完整場後，戰績會記在本機（主畫面「戰績」可看日期、模式、名次、輸贏金額、胡牌次數和總輸贏）。' +
    '一局打完結算畫面有「👀 看四家的牌」：看每家手牌、門前牌（暗槓公開）、聽哪幾張，還有海底還沒摸上來的牌照順序排出來，下一張有標記。' +
    '大廳「🏆 排行榜」是全家人共用一份的雲端排行榜：麻將榜和大老二榜分開，各有真人榜和單人榜（麻將單人再分簡單/普通/厲害），榜上只列真人。麻將每一局照胡牌台數給分（胡牌 +(5+台數) 最多 +20、放槍 -(5+台數) 最多 -20、自摸其他三家各扣 (2+台數一半) 最多 -10 且胡牌者拿三家總和、沒輸沒贏/流局 +1，台數越大分越多）；大老二和白癡大老二贏家 +15、小頭 +5、中頭 0、大頭 -10；這一局還沒打完就離開，麻將扣 2 分、大老二扣 10 分；頭銜從新手、青銅、白銀、黃金、白金、鑽石、大師、宗師到傳說，輸了扣分可能掉頭銜，升階會跳慶祝畫面。點名字可以看到他跟誰玩過、對誰贏輸多少。名字一樣才算同一人，家人固定用同一個暱稱就好。' +
    '暫時離開位置時可按「☰ 選單」裡的「開啟代打」，電腦會幫你出牌、吃碰槓胡，名牌會顯示「代打中」；回來按「取消代打」立即接手。單人與連線都可以用，連線時由房主的電腦代打。<br>' +
    '<b>計分</b>：每人初始資金 1000 元。底和一台多少錢可以自己設定，預設底 50 元、一台 20 元；' +
    '本局設定是底 ' + money.base + ' 元、一台 ' + money.perTai + ' 元。' +
    '胡牌金額＝底＋台數×一台金額。自摸三家都付，放槍只有放槍的人付。' +
    '莊家台：沒連莊 1 台、連一共 3 台、連二共 5 台（每連一次多 2 台）。莊家胡牌算莊家台；閒家胡莊家打出的牌也算；閒家自摸時莊家多付莊家台的金額（其他閒家正常）。' +
    '台數：莊家 1（連一 3、連二 5）、自摸 1、門清 1、門清自摸 3、平胡 2、碰碰胡 4、混一色 4、清一色 8、字一色 8、' +
    '天胡（莊家起手就胡）8、地胡（閒家第一摸自摸）8、人胡（第一圈還沒摸牌就胡別人打的）8，這三種不再另外算門清/自摸；' +
    '大四喜 8、小四喜 4（取代風牌台）；三暗刻 2、四暗刻 5、五暗刻 8（暗槓算暗刻，碰的跟胡牌湊成的刻子不算）；' +
    '紅中/發財/白皮每組 1 台（結算逐項列出）、小三元 4、大三元 8、風牌（碰到這一圈的風或自己座位的風，如「東風」1 台；' +
    '兩個都符合如「東風東」2 台）、' +
    '一花/二花/三花/四花（對到自己座位的花，每張 1 台，結算逐張列）、花槓 2、全求人 2、半求人 1、' +
    '單釣/中洞/邊張（只聽一張）1、海底撈月 1、河底撈魚 1、槓上開花 1、搶槓 1。結算時會逐項列出來。<br>' +
    '<b>牌面圖片</b>：傳統台灣麻將南部牌，裁切自 Wikimedia Commons《Mahjong eg TW South》（作者 Cangjie6，CC BY-SA 4.0）。';
  }

  /* ---------------- chat ---------------- */
  var CHAT_BADGES = ['chat-badge', 'menu-chat-badge', 'menu-chat-item-badge',
    'lobby-chat-badge', 'b2-hallchat-badge'];
  function appendChat(msg, silent) {
    var sticker = stickerById(msg.sticker);
    if (sticker) { msg.sticker = sticker.id; msg.text = sticker.label; msg.emoji = sticker.emoji; }
    msg.avatar = resolveAvatarId(msg.avatar, msg.name);
    state.chatHistory.push(msg);
    if (state.chatHistory.length > 120) state.chatHistory.shift();
    var hist = $('chat-history');
    var div = document.createElement('div');
    div.className = 'chat-msg' + (sticker ? ' sticker-msg' : '');
    div.setAttribute('data-avatar', msg.avatar);
    if (sticker) div.setAttribute('data-sticker', sticker.id);
    div.innerHTML = avatarSVG(msg.avatar, 36, msg.name) +
      '<div class="bubble"><div class="who" style="color:' +
      (msg.seat >= 0 ? SEAT_COLORS[msg.seat % 4] : '#8a5a1e') + '">' +
      esc(msg.name) + (msg.spectator ? '（觀戰）' : '') +
      (msg.room ? '<small>（在 ' + esc(msg.room) + '）</small>' : '') + '</div>' + (sticker
        ? '<span class="chat-sticker-emoji">' + sticker.emoji + '</span>' +
          '<span class="chat-sticker-label">' + esc(sticker.label) + '</span>'
        : esc(msg.text)) + '</div>';
    hist.appendChild(div);
    hist.scrollTop = hist.scrollHeight;
    showBubble(msg);
    if (!state.chatOpen && !msg.own && msg.seat !== state.mySeat && !silent && state.screen !== 'hall') {
      state.unread++;
      // 未讀紅點：聊天鈕（直向）、選單鈕與選單內聊天項（橫向聊天併入選單）同步顯示
      CHAT_BADGES.forEach(function (id) {
        var badge = $(id);
        if (badge) { badge.textContent = state.unread; badge.classList.remove('hidden'); }
      });
      var fb = $('btn-float-chat'); if (fb) fb.classList.add('has-unread');
      var mb = $('btn-game-menu'); if (mb) mb.classList.add('has-unread');
    }
    if (!silent && !msg.own && msg.seat !== state.mySeat && state.screen !== 'hall') sfx('chat');
    if (state.screen === 'hall' && !silent && !msg.own) sfx('chat');
  }
  /* 喊牌/聊天固定顯示在該玩家自己的名牌上（暫時蓋住名字與分數），位置不飄移。
     喊牌優先：聊天若與喊牌同時，排在喊牌消失後才顯示；喊牌插進來時聊天順延。 */
  function plateOverlayHTML(seat) {
    var o = seatOverlay[seat], now = Date.now();
    if (o.callout && o.callout.until > now)
      return '<span class="callout-overlay">' +
        (o.callout.tileId != null ? '<span class="tile sz-callout">' + tileFace(o.callout.tileId) + '</span>' : '') +
        '<span class="callout-text">' + esc(o.callout.text) + '</span></span>';
    if (o.chat && o.chat.until > now) {
      var sticker = stickerById(o.chat.sticker);
      if (sticker) return '<span class="sticker-overlay" data-sticker="' + sticker.id + '">' +
        '<span class="sticker-emoji">' + sticker.emoji + '</span>' +
        '<span class="sticker-label">' + esc(sticker.label) + '</span></span>';
      return '<span class="chat-overlay">' + esc(o.chat.text) + '</span>';
    }
    return '';
  }
  function refreshSeatOverlay(seat) {
    var html = plateOverlayHTML(seat);
    document.querySelectorAll('[data-overlay-seat="' + seat + '"]').forEach(function (el) {
      el.innerHTML = html;
    });
  }
  function scheduleSeatOverlay(seat) {
    var o = seatOverlay[seat];
    clearTimeout(o.timer);
    var now = Date.now(), next = Infinity;
    if (o.callout) next = Math.min(next, o.callout.until);
    if (o.chat) next = Math.min(next, o.chat.until);
    if (!isFinite(next)) return;
    o.timer = setTimeout(function () {
      var t = Date.now();
      if (o.callout && o.callout.until <= t) o.callout = null;
      if (o.chat && o.chat.until <= t) o.chat = null;
      refreshSeatOverlay(seat);
      scheduleSeatOverlay(seat);
    }, Math.max(30, next - now + 20));
  }
  function showBubble(msg, opts) {
    var seat = msg.seat;
    if (seat == null || seat < 0 || seat > 3) return;
    var o = seatOverlay[seat], now = Date.now();
    if (opts && opts.tile) {
      o.callout = { text: msg.text, tileId: opts.tileId != null ? opts.tileId : null, until: now + 1500 };
      if (o.chat && o.chat.until > now) o.chat.until += 1500; // 聊天被喊牌蓋住，順延顯示
    } else {
      var start = (o.callout && o.callout.until > now) ? o.callout.until : now;
      var sticker = stickerById(msg.sticker);
      o.chat = { text: sticker ? sticker.label : msg.text, sticker: sticker ? sticker.id : null,
        until: start + (sticker ? 2000 : 3600) };
    }
    refreshSeatOverlay(seat);
    scheduleSeatOverlay(seat);
  }
  // 麻將等待房間：點邀請連結進來的人不在大廳，房間裡也送一份
  function sendWaitingRoomChat(msg) {
    if (state.mode === 'host') relayChat(msg, null);
    else if (state.mode === 'guest') mqttPublish(topicToHost(), { type: 'chat',
      clientId: state.clientId, id: msg.id, text: msg.text, sticker: msg.sticker });
  }
  function sendChat(text) {
    text = String(text || '').trim().slice(0, 80);
    if (!text) return;
    var now = Date.now();
    if (now - state.lastChatAt < 600) { toast('說太快了，休息一下下'); return; }
    state.lastChatAt = now;
    var myName = state.spectator ? state.nickname
      : state.view ? state.view.players[state.mySeat].name : state.nickname;
    var myAvatar = state.spectator ? state.avatarId
      : state.view ? state.view.players[state.mySeat].avatar : state.avatarId;
    var msg = { seat: state.spectator ? -1 : state.mySeat, spectator: state.spectator,
      own: true, name: myName, avatar: myAvatar, text: text, ts: now };
    if (hallChatOn()) {
      msg.seat = -2; msg.hall = true;
      appendChat(msg);
      msg.id = publishHallChat({ text: text });
      sendWaitingRoomChat(msg);
      return;
    }
    appendChat(msg);
    if (state.mode === 'host') relayChat(msg, null);
    else if (state.mode === 'guest') mqttPublish(topicToHost(), { type: 'chat', clientId: state.clientId, text: text });
    else maybeAIReply();
  }
  function sendSticker(stickerId) {
    var sticker = stickerById(stickerId);
    if (!sticker) return;
    var now = Date.now();
    if (now - state.lastChatAt < 600) { toast('說太快了，休息一下下'); return; }
    state.lastChatAt = now;
    ensureAudio(); sfx('click');
    var myName = state.spectator ? state.nickname
      : state.view ? state.view.players[state.mySeat].name : state.nickname;
    var myAvatar = state.spectator ? state.avatarId
      : state.view ? state.view.players[state.mySeat].avatar : state.avatarId;
    var msg = { seat: state.spectator ? -1 : state.mySeat, spectator: state.spectator,
      own: true, name: myName, avatar: myAvatar,
      sticker: sticker.id, emoji: sticker.emoji, text: sticker.label, ts: now };
    if (hallChatOn()) {
      msg.seat = -2; msg.hall = true;
      appendChat(msg);
      msg.id = publishHallChat({ sticker: sticker.id });
      sendWaitingRoomChat(msg);
      return;
    }
    appendChat(msg);
    if (state.mode === 'host') relayChat(msg, null);
    else if (state.mode === 'guest')
      mqttPublish(topicToHost(), { type: 'chat', clientId: state.clientId, sticker: sticker.id });
    else maybeAIReply();
  }
  function relayChat(msg, exceptClientId) {
    state.lobbySeats.forEach(function (s, seat) {
      if (s && seat !== 0 && s.clientId !== exceptClientId)
        mqttPublish(topicGuest(s.clientId), { type: 'chat', msg: msg });
    });
    state.spectators.forEach(function (x) {
      if (x.clientId !== exceptClientId)
        mqttPublish(topicGuest(x.clientId), { type: 'chat', msg: msg });
    });
  }
  function maybeAIReply() {
    if (Math.random() < 0.45) return;
    setTimeout(function () {
      if (!state.view || state.mode !== 'single') return;
      var aiSeats = [0, 1, 2, 3].filter(function (s) { return state.view.players[s].isAI; });
      if (!aiSeats.length) return;
      var seat = aiSeats[Math.floor(Math.random() * aiSeats.length)];
      var ai = state.view.players[seat];
      if (Math.random() < 0.55) {
        var sticker = STICKERS[Math.floor(Math.random() * STICKERS.length)];
        appendChat({ seat: seat, name: ai.name, avatar: ai.avatar, sticker: sticker.id,
          emoji: sticker.emoji, text: sticker.label, ts: Date.now() });
      } else {
        appendChat({ seat: seat, name: ai.name, avatar: ai.avatar,
          text: AI_LINES[Math.floor(Math.random() * AI_LINES.length)], ts: Date.now() });
      }
    }, 900 + Math.random() * 1200);
  }

  /* ---------------- 開局：打亂座位 -> 擲骰決定莊家 ----------------
     比賽一開始先把四家座位打亂（上下家不再固定），再由房主/自己
     擲三顆骰子抓莊家。連線由房主規劃並同步，客人看到相同座位與骰子；
     之後整場座位固定，輪莊/連莊照引擎規則，不再擲骰。 */
  var DICE_PIPS = {
    1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8]
  };
  function dieHTML(n, rolling) {
    var pips = '';
    for (var i = 0; i < 9; i++)
      pips += '<span class="pip' + (DICE_PIPS[n].indexOf(i) >= 0 ? ' on' : '') +
        (n === 1 && i === 4 ? ' big-red' : '') + '"></span>';
    return '<div class="die' + (rolling ? ' rolling' : '') + '" data-face="' + n + '">' + pips + '</div>';
  }
  function hideDiceOverlay() {
    clearTimeout(state.diceTimer); clearInterval(state.diceRollTimer);
    state.diceTimer = null; state.diceRollTimer = null;
    var el = $('dice-overlay');
    if (el) el.classList.add('hidden');
  }
  // seating: 遊戲座位順序 [{name,isAI}]；dice: {dice:[a,b,c],total,dealer,startSeat}
  function showDiceOverlay(dice, seating, opts) {
    opts = opts || {};
    hideDiceOverlay();
    var dealerName = seating[dice.dealer].name;
    var relLabels = ['你・下方', '下家・右邊', '對家・上方', '上家・左邊'];
    var seatRows = [0, 1, 2, 3].map(function (rel) {
      var seat = (state.mySeat + rel) % 4;
      var wind = MJ.WINDS[(seat - dice.dealer + 4) % 4];
      return '<div class="dice-seat' + (seat === dice.dealer ? ' is-dealer' : '') + '">' +
        '<span class="dice-seat-pos">' + relLabels[rel] + '</span>' +
        '<span class="dice-seat-name">' + avatarSVG(seating[seat].avatar, 38, seating[seat].name) + esc(seating[seat].name) +
        (seating[seat].isAI ? '（AI）' : '') + '</span>' +
        '<span class="dice-seat-wind">' + wind + '風' + (seat === dice.dealer ? '・莊家' : '') + '</span></div>';
    }).join('');
    $('dice-card').innerHTML =
      '<h2>座位打亂了，擲骰決定莊家</h2>' +
      '<div class="dice-row" id="dice-row">' +
        dice.dice.map(function (n) { return dieHTML(n, !opts.demo); }).join('') + '</div>' +
      '<div class="dice-result" id="dice-result">' +
        (opts.demo ? '共 ' + dice.total + ' 點，由「' + esc(dealerName) + '」當莊家' : '擲骰中…') + '</div>' +
      '<div class="dice-seats">' + seatRows + '</div>' +
      '<p class="waiting-note">' + (opts.canStart
        ? '點一下畫面馬上開始，不點也會自動開始。'
        : '等房主開始喔，點一下可以先關閉這個畫面。') + '</p>';
    $('dice-overlay').classList.remove('hidden');
    $('dice-overlay').onclick = function () {
      ensureAudio();
      if (opts.canStart) startFirstHand();
      else if (!opts.demo) hideDiceOverlay();
    };
    if (opts.demo) return;
    sfx('kong');
    // 骰子滾動約 0.95 秒後定格，顯示總點數與莊家
    state.diceRollTimer = setInterval(function () {
      var row = $('dice-row');
      if (!row) return;
      row.innerHTML = [0, 1, 2].map(function () {
        return dieHTML(1 + Math.floor(Math.random() * 6), true);
      }).join('');
    }, 90);
    // 擲骰播報在 0.95 秒後才唸；只標記播報忙碌，不再擋發牌
    ANN.scheduleDice(function () {
      clearInterval(state.diceRollTimer); state.diceRollTimer = null;
      var row = $('dice-row'), res = $('dice-result');
      if (row) row.innerHTML = dice.dice.map(function (n) { return dieHTML(n, false); }).join('');
      if (res) res.textContent = '共 ' + dice.total + ' 點，由「' + dealerName + '」當莊家';
      sfx('hu');
      speak('擲骰共' + dice.total + '點，由' + dealerName + '當莊家', 'turn');
    }, 950);
    if (opts.canStart) {
      // 停留約 2.5 秒自動發牌開打（點一下可提前）
      state.diceTimer = setTimeout(function () { startFirstHand(); }, 2500);
    }
  }
  function startFirstHand() {
    if (!state.dicePending || !state.game) { hideDiceOverlay(); return; }
    // 發牌不被停頓擋；打完第一張後才開始停頓。
    state.pendingFirstHand = false;
    state.dicePending = false;
    hideDiceOverlay();
    $('settle-overlay').classList.add('hidden');
    state.game.startHand();
    afterStateChange({ newAnnGate: true }); pumpAI();
  }
  function dicePayloadFor(identity) {
    return {
      type: 'dice', backup: state.mode === 'host' ? roomBackup() : undefined, dice: state.game.diceResult, money: state.game.money,
      matchId: state.matchId, yourSeat: gameSeatOfIdentity(identity),
      annGate: annGateInfoForSeat(gameSeatOfIdentity(identity)),
      seating: state.game.players.map(function (p, seat) {
        return { name: p.name, isAI: p.isAI, avatar: p.avatar, identity: state.identityOfGameSeat[seat] };
      })
    };
  }
  function broadcastDice() {
    state.lobbySeats.forEach(function (s, identity) {
      if (s && identity !== 0) mqttPublish(topicGuest(s.clientId), dicePayloadFor(identity));
    });
    // 觀戰者也看擲骰：yourSeat 是他觀看對象的座位，畫面跟該玩家一樣
    state.spectators.forEach(function (x) {
      var payload = dicePayloadFor(x.watchIdentity);
      payload.spectator = true; payload.watchIdentity = x.watchIdentity;
      mqttPublish(topicGuest(x.clientId), payload);
    });
  }
  // 聊天紀錄的座位跟著人走：舊座位 -> 身分 -> 新座位
  function remapChatSeats(prevIdentityOfSeat, seatOfIdentity) {
    state.chatHistory.forEach(function (m) {
      var identity = prevIdentityOfSeat[m.seat];
      if (identity != null && seatOfIdentity[identity] != null) m.seat = seatOfIdentity[identity];
    });
    seatOverlay.forEach(function (o) { o.callout = null; o.chat = null; clearTimeout(o.timer); });
  }
  // playersByIdentity: 以身分編號為索引（0=自己/房主）；connectedByIdentity 可省略
  function beginMatch(playersByIdentity, roundsTotal, connectedByIdentity, money, aiLevel) {
    state.huTest = false; state.spectatorTest = false; state.layoutTest = false; // 正式比賽不是測試局
    state.matchId = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    state.matchHuCounts = [0, 0, 0, 0]; state.lastSettlementKey = null;
    state.recordSavedFor = null; state.huAnim.doneKey = null; cancelHuAnimation();
    var prevIdentityOfSeat = state.identityOfGameSeat.slice();
    var plan = MJ.planMatchStart(playersByIdentity, Math.random, 0);
    remapChatSeats(prevIdentityOfSeat, plan.seatOfIdentity);
    state.identityOfGameSeat = plan.order.slice();
    state.gameSeatOfIdentity = plan.seatOfIdentity.slice();
    state.mySeat = plan.seatOfIdentity[0];
    var moneySettings = MJ.normalizeMoneySettings(money || state.roomMoney || state.moneySettings);
    state.roomMoney = moneySettings.ok
      ? { base: moneySettings.base, perTai: moneySettings.perTai, startScore: moneySettings.startScore }
      : defaultMoney();
    state.roomRounds = MJ.normalizeRoundsTotal(roundsTotal);
    state.roomAiLevel = MJ.normalizeAiLevel(aiLevel);
    state.game = new MJ.Game({
      players: plan.players, roundsTotal: state.roomRounds, aiLevel: state.roomAiLevel,
      startDealer: plan.dice.dealer, dice: plan.dice, money: state.roomMoney
    });
    if (connectedByIdentity) {
      state.game.players.forEach(function (p, seat) {
        p.connected = connectedByIdentity[state.identityOfGameSeat[seat]] !== false;
      });
    }
    // 雲端排行榜快照：座位身分以開局為準（中途轉電腦代打仍照原真人算，
    // 接管電腦位置則更新成接管者）；每一局結算就計分，局號用來去重。
    state.lbSeatPlayers = state.game.players.map(function (p) {
      return { name: p.name, isAI: !!p.isAI, avatar: p.avatar };
    });
    state.lbHandSeq = 0;
    state.lbHandScored = {};
    state.lbLastScoredSettlement = null;
    state.dicePending = true; clearReady();
    state.inMatch = true; syncVoiceScope();
    state.myAutoplay = !!state.game.players[state.mySeat].autoplay;
    clearTimeout(state.autoplayNextTimer);
    state.pendingFirstHand = false; state.pendingNextHand = false; state.pendingRematch = false;
    $('settle-overlay').classList.add('hidden');
    createAnnGate();
    if (state.mode === 'host') broadcastDice();
    showDiceOverlay(plan.dice, plan.players, { canStart: true });
  }

  /* ---------------- host / single-player driver ---------------- */
  // 「只是登記吃碰槓回應、還沒結案」的變化：其他家畫面不用更新，
  // 不必全量廣播 view（舊版每按一次「不要」就廣播給所有人，還重播音效）。
  function waitingSnapshot(g) {
    return { phase: g.phase, current: g.current, lastEvent: g.lastEvent };
  }
  function isWaitingOnly(g, snap) {
    return (snap.phase === 'claim' || snap.phase === 'robkong') &&
      g.phase === snap.phase && g.current === snap.current && g.lastEvent === snap.lastEvent;
  }
  /* 「每家打完停頓」是讓大家看清楚牌用的；自己已經決定要吃碰槓胡，就不用再等（「不要」和打牌照舊） */
  function isTakeKind(kind) {
    return ['chi', 'pong', 'kong', 'hu', 'selfhu', 'ankong', 'addkong'].indexOf(kind) >= 0;
  }
  function takeNow(action) { // 連線客人：房主也是新版才可以不等
    return isTakeKind(action.kind) && (state.mode !== 'guest' || !!(state.clientAnnGate && state.clientAnnGate.takeNow));
  }
  function applyAction(seat, action, ackIdentity, ackId) {
    var g = state.game;
    // 連線客人的按鈕在他自己畫面已依停頓／語音落後鎖住；這裡只硬擋停頓，
    // 落後回報跟按牌剛好交錯時照收，不會跳「沒送成功」。
    if (!g || !(isTakeKind(action.kind) || (ackIdentity != null ? gatePauseRemainingMs() <= 0 ||
        gateActorSeats().indexOf(seat) < 0 : annGateOpenForAction(seat)))) return false;
    var snap = waitingSnapshot(g), ok = false;
    if (action.kind === 'discard') ok = g.discard(seat, action.tile);
    else if (action.kind === 'selfhu') ok = g.declareSelfHu(seat);
    else if (action.kind === 'ankong') ok = g.declareAnkong(seat, action.tile);
    else if (action.kind === 'addkong') ok = g.declareAddkong(seat, action.meldIdx);
    else ok = g.respondClaim(seat, action);
    if (ok) {
      var waitingOnly = isWaitingOnly(g, snap);
      // 要等別家決定（例如別人能碰、能胡）：停頓提前結束，讓他們馬上決定
      if (waitingOnly && isTakeKind(action.kind) && state.annGate) state.annGate.pauseUntil = Math.min(state.annGate.pauseUntil, Date.now());
      afterStateChange({ waitingOnly: waitingOnly, newAnnGate: !waitingOnly,
        pauseAfterDiscard: action.kind === 'discard',
        ackIdentity: ackIdentity, ackId: ackId });
      pumpAI();
    }
    return ok;
  }
  /* 客人樂觀更新：點牌/按鈕立刻在自己畫面反應，不等房主回覆（公開 broker
     來回常要幾百毫秒，卡住時更久，舊版客人打牌後牌還留在手上像沒按到）。
     動作帶 id 送出；房主 view/ack 確認前不接受下一個動作（防連點重送），
     超過 1.2 秒沒確認顯示「連線中…」並自動重送（房主以 id 去重，不會打兩次）。 */
  function optimisticApply(action) {
    var v = state.view;
    if (!v) return;
    if (action.kind === 'discard') {
      var idx = v.myHand.indexOf(action.tile);
      if (idx >= 0) v.myHand.splice(idx, 1);
      var me = v.players[state.mySeat];
      if (me) { me.discards.push(action.tile); me.handCount = v.myHand.length; }
      v.myTurn = false; v.phase = 'claim'; v.drawnTile = null;
      v.claimOptions = null; v.selfOptions = {};
      v.lastDiscard = { from: state.mySeat, tile: action.tile };
      v.claimTile = action.tile;
      v.lastEvent = { type: 'discard', seat: state.mySeat, tile: action.tile, text: '' };
      state.pendingOwnDiscardAnnounce = { tile: action.tile };
    } else if (action.kind === 'pass' || action.kind === 'chi' || action.kind === 'pong' ||
               action.kind === 'kong' || action.kind === 'hu') {
      v.claimOptions = null;
    } else { // selfhu / ankong / addkong
      v.selfOptions = {}; v.myTurn = false;
    }
    render();
  }
  function clearPendingAction() {
    state.pendingAction = null;
    clearTimeout(state.pendingTimer);
    state.pendingTimer = null;
    if (state.mqtt && state.mqtt.connected) hideConnecting();
  }
  function schedulePendingCheck() {
    clearTimeout(state.pendingTimer);
    state.pendingTimer = setTimeout(function () {
      var pend = state.pendingAction;
      if (!pend || state.mode !== 'guest') return;
      pend.tries++;
      showConnecting('連線中…正在等回覆');
      mqttPublish(topicToHost(), { type: 'action', clientId: state.clientId,
        id: pend.id, action: pend.action });
      schedulePendingCheck();
    }, state.pendingAction && state.pendingAction.tries ? 2000 : 1200);
  }
  /* 停頓中先按的動作：同一張牌、同一個回合才算數，情況變了就作廢 */
  function earlyKey(v) {
    return v ? [v.matchId, v.phase, v.current, v.wallRemaining, v.claimTile, v.drawnTile, state.mySeat].join('|') : '';
  }
  function earlyAction(v) {
    var e = state.earlyAction;
    if (e && (state.spectator || state.myAutoplay || e.key !== earlyKey(v))) e = state.earlyAction = null;
    return e;
  }
  function flushEarlyAction(v) {
    var e = earlyAction(v);
    if (!e || !annGateOpenForAction()) return;
    setTimeout(function () { // 等這次畫完再送
      if (state.earlyAction !== e || earlyAction(state.view) !== e || !annGateOpenForAction()) return;
      state.earlyAction = null;
      if (e.kind === 'discard') state.selectedTileIdx = -1;
      sendAction(e.action);
    }, 0);
  }
  function sendAction(action) {
    if (state.spectator) return; // 觀戰者不能出牌操作（房主端也會擋）
    if (state.layoutTest) { toast('測試版面只看畫面，不能真的出牌'); return; }
    if (!annGateOpenForAction()) {
      // 停頓中先記住，停完自動送出；按鈕剛跳出來 0.35 秒內不算，免得連點誤碰
      // （舊 iPad 的「打出這張」是自己選了牌才出現，不會誤碰）
      if (!(oldTablet() && action.kind === 'discard') && Date.now() - (state.actionBarAt || 0) < 350) return;
    }
    if (!annGateOpenForAction() && !takeNow(action)) {
      state.earlyAction = { action: action, kind: action.kind, key: earlyKey(state.view) };
      if (state.view) render();
      return;
    }
    state.earlyAction = null;
    if (state.mode === 'guest') {
      if (state.pendingAction) return; // 上一個動作還沒確認，防連點/重複送
      var id = 'a' + (++state.actionSeq) + '-' + Date.now().toString(36);
      state.pendingAction = { id: id, action: action, tries: 0 };
      optimisticApply(action);
      mqttPublish(topicToHost(), { type: 'action', clientId: state.clientId,
        id: id, action: action });
      schedulePendingCheck();
    } else {
      applyAction(state.mySeat, action);
    }
  }
  function afterStateChange(opts) {
    opts = opts || {};
    var g = state.game;
    if (state.nextReady && checkReady(true)) return; // 沒按的人離開了，剩下的都按好就開始
    if (opts.newAnnGate && !opts.waitingOnly)
      createAnnGate({ pauseAfterDiscard: !!opts.pauseAfterDiscard });
    if (!opts.waitingOnly && g.lastEvent) {
      var t = g.lastEvent.type;
      if (t === 'discard') sfx('discard');
      else if (t === 'pong' || t === 'chi') sfx('pong');
      else if (t === 'kong') sfx('kong');
      else if (t === 'hu') sfx('hu');
      else if (t === 'draw') sfx('draw');
    }
    state.view = g.viewFor(state.mySeat); state.view.matchId = state.matchId;
    state.view.annGate = annGateInfo(); state.view.next = nextInfo();
    if (state.spectatorTest) { state.view.spectator = true; state.view.watchIdentity = state.watchIdentity; }
    // 雲端排行榜：這一局結算了就計分（同一局只記一次），不用等下一局/一風
    if ((g.phase === 'over' || g.phase === 'matchOver') && g.settlement)
      lbScoreMahjongHand();
    render();
    soloSaveWrite(); // render 後存，結算去重狀態（lastSettlementKey）才是最新
    if (state.mode === 'host') {
      if (opts.waitingOnly) {
        // 只有登記回應：只回 ack 給操作的人，不廣播全量 view 給所有人
        if (opts.ackIdentity != null && state.lobbySeats[opts.ackIdentity])
          mqttPublish(topicGuest(state.lobbySeats[opts.ackIdentity].clientId),
            { type: 'ack', id: opts.ackId, ok: true }, 0);
      } else broadcastViews(opts.ackIdentity, opts.ackId);
    }
    evaluateAnnGate(true);
    // 房主/單人自己代打中：結算停留 4 秒自動下一局，不會卡在結算畫面
    clearTimeout(state.autoplayNextTimer);
    var selfAuto = function () { return state.myAutoplay || !!g.players[state.mySeat].away; };
    if (selfAuto() && !state.huTest && state.mode !== 'guest' && g.phase === 'over') {
      state.autoplayNextTimer = setTimeout(function () {
        if (selfAuto() && state.game === g && g.phase === 'over' &&
            (state.mode !== 'host' || !waitingSeats().length)) hostNextHand();
      }, 4000);
    }
  }
  // 代打（託管）開關：暫時離開時電腦幫忙打（出牌、吃碰槓胡判定），回來取消立即接手。
  // 連線客人通知房主，由房主端 AI 代打該座位；狀態經 view 同步到所有人名牌。
  function showMyAuto(on) {
    state.myAutoplay = on; if (state.view && state.view.players[state.mySeat]) state.view.players[state.mySeat].autoplay = on;
    if (state.view) render();
  }
  var mjWish = autoWish(function (on) { mqttPublish(topicToHost(), { type: 'autoplay', clientId: state.clientId, on: on }); }, showMyAuto);
  function toggleAutoplay() {
    if (state.spectator) { toast('觀戰中不能代打喔'); return; }
    ensureAudio(); sfx('click');
    if (!state.inMatch || (!state.view && !state.dicePending && !state.game)) {
      toast('開始比賽後才能代打喔'); return;
    }
    var on = !state.myAutoplay;
    if (on) { cancelPeek(); state.autoDraw = false; clearTimeout(state.autoDrawTimer); } // 代打中不播瞇牌動畫，直接打
    state.myAutoplay = on;
    state.selectedTileIdx = -1;
    if (state.mode === 'guest') {
      var sent = mjWish.set(on, !on); showMyAuto(on); // 先本地顯示，房主 view 隨後確認
      if (!sent) return;
    } else if (state.game) {
      state.game.setAutoplay(state.mySeat, on);
      afterStateChange();
      pumpAI();
    }
    toast(on ? '代打開啟，電腦幫你打；回來按「取消代打」接手'
             : '取消代打，換你自己打了');
  }
  function pumpAI() {
    clearTimeout(state.aiTimer);
    if (state.layoutTest) return; // 測試版面：牌局凍結
    if (state.mode === 'host' && state.hostHoldUntil > Date.now()) { // 剛睡醒，先確認有沒有人接手
      state.aiTimer = setTimeout(pumpAI, state.hostHoldUntil - Date.now() + 50); return;
    }
    var g = state.game;
    if (!g || g.phase === 'over' || g.phase === 'matchOver') return;
    var needsAI = false;
    if (g.phase === 'claim' || g.phase === 'robkong') {
      needsAI = Object.keys(g.claimOptions).some(function (s) {
        return MJ.isAutoSeat(g, Number(s)) && !g.claimResponses[s];
      });
    } else if (g.phase === 'discard' && MJ.isAutoSeat(g, g.current)) needsAI = true;
    if (!needsAI) return;
    // 觀戰測試：看的那家聽牌瞇牌中，先等瞇牌播完 AI 才出牌，看得完整
    if (state.spectatorTest && state.peek.active) {
      state.aiTimer = setTimeout(function () {
        if (state.game === g) pumpAI();
      }, 350);
      return;
    }
    // 出牌特寫節奏：AI 要打牌前等特寫接近結束；
    // 吃碰槓回應維持原速度，人類操作按鈕也不受特寫影響。
    // 每家打完停頓：依房主設定全桌，播報唸多慢都不擋；
    // 房主選不停時這裡不加延遲，電腦照原來速度打。
    var aiSeats = g.phase === 'discard' ? [g.current]
      : Object.keys(g.claimOptions).map(Number).filter(function (seat) {
          return MJ.isAutoSeat(g, seat) && !g.claimResponses[seat];
        });
    var remains = aiSeats.map(function (seat) { return actorPauseRemainingMs(seat); });
    var ready = aiSeats.some(function (seat, i) { return remains[i] <= 0; });
    var elapsed = state.annGate ? Date.now() - state.annGate.createdAt : 0;
    var delay = Math.max(50, 450 - elapsed); // AI 吃碰槓回應原速度
    if (g.phase === 'discard' && discardZoomRemaining() > 0)
      delay = Math.max(delay, discardZoomRemaining() + 80); // 出牌特寫節奏
    if (!ready) delay = Math.max(delay, Math.min.apply(null, remains) + 60);
    state.aiTimer = setTimeout(function () {
      if (state.game !== g) return;
      if (g.phase === 'discard' && MJ.isAutoSeat(g, g.current) && discardZoomRemaining() > 120) {
        pumpAI(); return; // 特寫還在（例如排隊的下一張），再等它結束
      }
      var snap = waitingSnapshot(g), prevDiscardCount = g.discardCount;
      if (MJ.stepAI(g, function (seat) { return actorPauseRemainingMs(seat) <= 0; })) {
        var waitingOnly = isWaitingOnly(g, snap);
        afterStateChange({ waitingOnly: waitingOnly, newAnnGate: !waitingOnly,
          pauseAfterDiscard: g.discardCount > prevDiscardCount });
        pumpAI();
      } else pumpAI(); // 還沒輪到停頓完的座位，排下一個到期時間
    }, delay);
  }
  function convertSeatToAI(seat) {
    var g = state.game;
    if (!g || seat === state.mySeat || !g.players[seat]) return;
    var oldName = g.players[seat].name;
    var identity = state.identityOfGameSeat[seat];
    // 轉電腦後名字頭像換回電腦名（張飛／關公／劉備等），播報不再唸離線者名字
    var ai = MJ.convertedAIIdentity(g.players, seat, identity);
    g.players[seat].isAI = true;
    g.players[seat].autoplay = false; g.players[seat].away = false;
    g.players[seat].name = ai.name;
    g.players[seat].avatar = ai.avatar;
    toast(oldName + ' 改由電腦「' + ai.name + '」代打');
    if (state.lobbySeats[identity]) {
      state.lobbySeats[identity].converted = true;
      removeAnnGateClient(state.lobbySeats[identity].clientId);
    }
    afterStateChange(); pumpAI();
  }
  /* ---------- 結算後「再來一局」：打牌的人都按了才開始（比照大老二） ----------
     離開、代打、電腦座位不用等；第一個人按好後 60 秒還有人沒按，
     按好的人就能「不等了，先開始」，沒按的人先由電腦代打，按了就接手。 */
  var NEXT_FORCE_MS = 60000;
  function settledPhase() {
    return !!(state.game && state.inMatch && !state.dicePending &&
      (state.game.phase === 'over' || state.game.phase === 'matchOver'));
  }
  function clearReady() {
    clearTimeout(state.readyTimer); state.readyTimer = null;
    state.nextReady = {}; state.nextForce = false;
  }
  function humanSeats() { // 有真人、連得上、自己在打的座位
    return [0, 1, 2, 3].filter(function (seat) {
      var p = state.game.players[seat], s = state.lobbySeats[state.identityOfGameSeat[seat]];
      return s && !p.isAI && !p.away && !s.converted && !s.left && s.connected;
    });
  }
  function readyOf(seat) {
    var s = state.lobbySeats[state.identityOfGameSeat[seat]];
    return !!(s && state.nextReady && state.nextReady[s.clientId]);
  }
  function waitingSeats() {
    return humanSeats().filter(function (seat) {
      return !state.game.players[seat].autoplay && !readyOf(seat);
    });
  }
  function nextInfo() { // 給大家的畫面：誰按好了、還在等誰、能不能先開始
    if (state.mode !== 'host' || !settledPhase()) return null;
    return { ready: [0, 1, 2, 3].map(readyOf), waiting: waitingSeats(), force: !!state.nextForce };
  }
  function startNext() {
    clearReady();
    if (state.game.phase === 'matchOver') hostRematch(); else hostNextHand();
  }
  function setReady(clientId, on) {
    var i = seatOfClient(clientId);
    if (i < 0 || !settledPhase()) return;
    var seat = gameSeatOfIdentity(i), p = state.game.players[seat], s = state.lobbySeats[i];
    if (p.isAI || s.converted) return;
    if (on && s.idle) { // 太久沒按才被代打的，人回來了
      s.idle = false; p.autoplay = false; if (i === 0) state.myAutoplay = false;
    }
    if (on) state.nextReady[clientId] = true; else delete state.nextReady[clientId];
    if (!checkReady(false)) afterStateChange();
  }
  /* 沒有人要等就開始。byDrop＝因為有人離開才檢查：別人全都不見時
     多半是我自己網路壞了，不自動開始，等房主自己按 */
  function checkReady(byDrop) {
    if (state.mode !== 'host' || !settledPhase()) return false;
    var humans = humanSeats();
    if (!humans.some(readyOf)) {
      clearTimeout(state.readyTimer); state.readyTimer = null; state.nextForce = false;
      return false;
    }
    if (!waitingSeats().length) {
      if (byDrop && !humans.some(function (x) { return x !== state.mySeat; })) return false;
      startNext(); return true;
    }
    if (!state.nextForce && !state.readyTimer) state.readyTimer = setTimeout(function () {
      state.readyTimer = null;
      if (state.mode !== 'host' || !settledPhase()) return;
      state.nextForce = true; afterStateChange();
    }, NEXT_FORCE_MS);
    return false;
  }
  function forceNext(clientId) {
    if (state.mode !== 'host' || !settledPhase() || !state.nextForce || !state.nextReady[clientId]) return;
    waitingSeats().forEach(function (seat) {
      var identity = state.identityOfGameSeat[seat], s = state.lobbySeats[identity];
      s.idle = true; state.game.players[seat].autoplay = true;
      if (identity === 0) state.myAutoplay = true;
      else mqttPublish(topicGuest(s.clientId), { type: 'idle-auto' });
    });
    startNext();
  }
  function askNext(on) {
    ensureAudio(); sfx('click');
    if (state.mode === 'host') { setReady(state.clientId, on); return; }
    mqttPublish(topicToHost(), { type: 'ready', clientId: state.clientId, on: on,
      hand: state.view.handNumber, match: state.matchId });
    if (state.view.next) { // 自己畫面先反應
      var w = state.view.next.waiting.filter(function (x) { return x !== state.mySeat; });
      state.view.next.ready[state.mySeat] = on;
      state.view.next.waiting = on ? w : w.concat(state.mySeat);
      showSettlement(state.view);
    }
  }
  function askForce() {
    ensureAudio(); sfx('click');
    if (state.mode === 'host') forceNext(state.clientId);
    else mqttPublish(topicToHost(), { type: 'ready-force', clientId: state.clientId });
  }
  function nextPanelHTML(v, revealBtn) {
    var n = v.next, again = v.phase === 'matchOver' ? '再來一場' : '再來一局', line;
    var mine = !state.spectator && n.ready[state.mySeat];
    var me = !state.spectator && n.waiting.indexOf(state.mySeat) >= 0;
    var names = n.waiting.map(function (i) { return esc(v.players[i].name); }).join('、');
    if (!n.waiting.length) line = mine ? '馬上開始…' : '按「' + again + '」就開始';
    else if (!me) line = '還在等：' + names;
    else if (n.waiting.length === 1 && n.ready.some(Boolean)) line = '大家都好了，只等你按「' + again + '」';
    else line = '大家都按「' + again + '」才會開始';
    return '<p class="waiting-note next-note">' + (state.spectator ? '👀 觀戰中，' : '') + line + '</p>' +
      '<div class="settle-actions next-actions">' +
      (state.spectator ? '' : '<button class="btn ' + (mine ? 'btn-cream next-on' : 'btn-pink') + '" id="btn-next-ready">' +
        (mine ? '✓ 好了，等其他人' : again) + '</button>') +
      (mine && n.force && n.waiting.length ? '<button class="btn btn-pink" id="btn-next-force">不等了，先開始</button>' : '') + revealBtn +
      '<button class="btn btn-cream" id="btn-settle-home">回首頁</button></div>';
  }

  function hostNextHand() {
    var g = state.game;
    if (!g) return;
    // 下一局不被停頓擋；新局打完第一張後才開始停頓。
    state.pendingNextHand = false; clearReady();
    $('settle-overlay').classList.add('hidden');
    // 雲端排行榜：保險再呼叫一次（結算當下已計分，同一局會自動去重）
    if (g.settlement) lbScoreMahjongHand();
    var r = g.nextHand();
    createAnnGate();
    if (r === 'matchOver') {
      if (state.mode === 'single') soloSaveClear();
      state.view = g.viewFor(state.mySeat); state.view.matchId = state.matchId;
      state.view.annGate = annGateInfo(); state.view.next = nextInfo(); render();
      if (state.mode === 'host') broadcastViews();
      evaluateAnnGate();
    } else { afterStateChange(); evaluateAnnGate(); pumpAI(); }
  }
  function hostRematch() {
    var old = state.game;
    if (!old) return;
    state.pendingRematch = false;
    // 身分不變（房主/自己仍是身分0），座位重新打亂、重新擲骰抓莊家
    var playersByIdentity = [], connectedByIdentity = [];
    old.players.forEach(function (p, seat) {
      var identity = state.identityOfGameSeat[seat];
      playersByIdentity[identity] = { name: p.name, isAI: p.isAI, avatar: p.avatar, autoplay: p.autoplay };
      connectedByIdentity[identity] = p.connected;
    });
    resetAnnouncer();
    beginMatch(playersByIdentity, old.roundsTotal, connectedByIdentity, old.money, old.aiLevel);
  }
  function startSingle() {
    // 有未打完的續玩存檔卻開新場＝放棄上一局（-73）：警告後扣 2 分
    var save = soloSaveLoad();
    if (save && save.game && save.game.phase !== 'over' &&
        save.lbSeatPlayers && save.lbSeatPlayers.length === 4) {
      confirmLeavePenalty(
        '上一局還沒打完，開始新的一場等於放棄上一局，會扣排行榜積分 2 分喔。想繼續打上一局請按「繼續上一局」。',
        function (yes) {
          if (!yes) { openSingleSetup(); return; }
          lbSubmitLeave({
            game: 'mahjong', difficulty: save.roomAiLevel,
            myIndex: save.mySeat || 0,
            id: 'mj-leave-' + (save.matchId || 'save') + '-' +
              (save.mySeat || 0) + '-' + Date.now().toString(36),
            players: save.lbSeatPlayers.map(function (p, i) {
              return i === (save.mySeat || 0)
                ? { name: lbMyName() || p.name, human: true, avatar: p.avatar }
                : { name: p.name, human: !p.isAI, avatar: p.avatar };
            })
          });
          soloSaveClear();
          startSingleNow();
        });
      return;
    }
    startSingleNow();
  }
  function startSingleNow() {
    soloSaveClear(); // 開始新的一場，舊存檔清掉
    var money = readMoneySettings('', true);
    if (!money.ok) { toast(money.error); return; }
    state.roomMoney = saveMoneySettings(money);
    ensureAudio();
    stopVoice(true); state.voice.scope = 'hall';
    resetAnnouncer();
    state.mode = 'single'; state.spectator = false; state.spectatorTest = false; state.spectators = [];
    state.layoutTest = false;
    state.hostDiscardPauseMs = null; refreshDiscardPause();
    state.identityOfGameSeat = [0, 1, 2, 3];
    state.gameSeatOfIdentity = [0, 1, 2, 3];
    HALL.keepOwnName();
    var name = currentName('主人');
    saveNickname(name); syncNameInputs(name);
    state.chatHistory = []; $('chat-history').innerHTML = '';
    beginMatch(
      [{ name: name, isAI: false, avatar: state.avatarId }].concat(
        AI_NAMES.map(function (n, i) { return { name: n, isAI: true, avatar: AI_AVATARS[i] }; })),
      state.matchRounds, null, state.roomMoney, state.aiLevel);
    toast('座位打亂了，先擲骰決定莊家');
  }
  /* 胡牌測試：自己＋3 AI，自己做莊、門前中發白大三元聽東風，
     先打九條，第一輪摸五條瞇牌沒自摸（打掉續聽），第二輪摸東風必自摸。
     不擲骰不打亂座位、不計戰績，結算可再測一次或回首頁。 */
  function startHuTest(kind) { // kind='ting4'：聽牌測試，打南風聽四個洞
    state.huTestKind = kind || '';
    var money = readMoneySettings('', true);
    if (!money.ok) { toast(money.error); return; }
    state.roomMoney = saveMoneySettings(money);
    ensureAudio();
    stopVoice(true);
    resetAnnouncer();
    cancelPeek(); state.peek.key = null; cancelHuAnimation();
    clearTimeout(state.aiTimer); clearTimeout(state.autoplayNextTimer);
    state.mode = 'single'; state.spectator = false; state.spectatorTest = false; state.spectators = [];
    state.layoutTest = false;
    state.huTest = true;
    state.mySeat = 0;
    state.identityOfGameSeat = [0, 1, 2, 3];
    state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.matchId = 'hutest-' + Date.now().toString(36);
    state.matchHuCounts = [0, 0, 0, 0]; state.lastSettlementKey = null;
    state.recordSavedFor = null; state.huAnim.doneKey = null;
    state.dicePending = false; state.inMatch = true; state.myAutoplay = false;
    var name = currentName('主人');
    saveNickname(name); syncNameInputs(name);
    state.chatHistory = []; $('chat-history').innerHTML = '';
    state.game = new MJ.Game({
      players: [{ name: name, isAI: false, avatar: state.avatarId }].concat(
        AI_NAMES.map(function (n, i) { return { name: n, isAI: true, avatar: AI_AVATARS[i] }; })),
      roundsTotal: 1, startDealer: 0, money: state.roomMoney, testMode: !kind, testSeat: 0
    });
    if (kind === 'ting4') state.game.startTingTestHand(0); else state.game.startHuTestHand(0);
    $('settle-overlay').classList.add('hidden');
    afterStateChange({ newAnnGate: true });
    toast(kind === 'ting4' ? '聽牌測試：點南風，看聽哪 4 個洞' : '胡牌測試：先打九條聽東風，兩輪內必自摸');
  }
  /* 觀戰測試：不用連線，本機 4 個 AI 對局，自己以觀戰者身分看，
     點頭像或上方按鈕切換看四家，畫面跟該玩家一樣（含手牌、聽牌瞇牌），
     不能出牌；聊天 AI 會回覆。不擲骰、不計戰績，結算可下一局繼續觀戰。 */
  function startSpectatorTest() {
    var money = readMoneySettings('', true);
    if (!money.ok) { toast(money.error); return; }
    state.roomMoney = saveMoneySettings(money);
    ensureAudio();
    stopVoice(true);
    resetAnnouncer();
    cancelPeek(); state.peek.key = null; cancelHuAnimation();
    clearTimeout(state.aiTimer); clearTimeout(state.autoplayNextTimer);
    closeTestMenu();
    state.mode = 'single'; state.spectator = true; state.spectatorTest = true;
    state.huTest = false; state.layoutTest = false;
    state.watchIdentity = 0; state.mySeat = 0;
    state.identityOfGameSeat = [0, 1, 2, 3];
    state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.matchId = 'spectest-' + Date.now().toString(36);
    state.matchHuCounts = [0, 0, 0, 0]; state.lastSettlementKey = null;
    state.recordSavedFor = null; state.huAnim.doneKey = null;
    state.dicePending = false; state.inMatch = true; state.myAutoplay = false;
    state.selectedTileIdx = -1;
    var name = currentName('主人');
    saveNickname(name); syncNameInputs(name);
    state.spectators = [{ clientId: state.clientId, name: name, avatar: state.avatarId,
      connected: true, watchIdentity: 0 }];
    state.chatHistory = []; $('chat-history').innerHTML = '';
    state.game = new MJ.Game({
      players: MJ.AI_IDENTITIES.map(function (a) {
        return { name: a.name, isAI: true, avatar: a.avatar };
      }),
      roundsTotal: 1, startDealer: 0, money: state.roomMoney
    });
    state.game.startHand();
    $('settle-overlay').classList.add('hidden');
    afterStateChange({ newAnnGate: true }); pumpAI();
    toast('觀戰測試：看 4 個 AI 打牌，點頭像切換看誰');
  }
  /* 測試版面：自己選海底張數、門前牌組數、觀戰者人數、自己是玩家或觀戰者，
     擺出固定牌況檢查畫面。牌從一副 144 張扣，同一種牌不會超過 4 張；
     牌局凍結（電腦不打、自己不能出牌），不連線、不計戰績。 */
  var LAYOUT_TEST_CHOICES = { pool: ['4', '8', '16', 'mix'], melds: ['0', '3', '5'],
    specs: ['0', '1', '2', '3', '4'], role: ['player', 'spectator'] };
  var layoutTestOpts = { pool: '16', melds: '5', specs: '1', role: 'player' };
  try {
    var savedLayoutTest = JSON.parse(localStorage.getItem('catmj-layout-test') || '{}') || {};
    Object.keys(LAYOUT_TEST_CHOICES).forEach(function (k) {
      if (LAYOUT_TEST_CHOICES[k].indexOf(savedLayoutTest[k]) >= 0) layoutTestOpts[k] = savedLayoutTest[k];
    });
  } catch (e) {}
  function refreshLayoutTestOpts() {
    // 自己就是觀戰者時，至少有自己 1 位
    if (layoutTestOpts.role === 'spectator' && layoutTestOpts.specs === '0') layoutTestOpts.specs = '1';
    Array.prototype.forEach.call(document.querySelectorAll('[data-lt]'), function (btn) {
      var key = btn.getAttribute('data-lt'), v = btn.getAttribute('data-v');
      var on = layoutTestOpts[key] === v;
      btn.classList.toggle('selected', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.disabled = key === 'specs' && v === '0' && layoutTestOpts.role === 'spectator';
    });
    $('lt-note').textContent = layoutTestOpts.role === 'spectator'
      ? '觀戰者人數包含你自己；進去後點頭像切換看誰。'
      : '只看畫面，不能出牌；在「☰ 選單」可以回來改設定。';
  }
  function openLayoutTest() {
    ensureAudio(); sfx('click');
    closeTestMenu(); refreshLayoutTestOpts();
    $('layout-test-overlay').classList.remove('hidden');
  }
  function closeLayoutTest() { $('layout-test-overlay').classList.add('hidden'); }
  function setLayoutTestOpt(key, value) {
    if (!LAYOUT_TEST_CHOICES[key] || LAYOUT_TEST_CHOICES[key].indexOf(value) < 0) return;
    layoutTestOpts[key] = value;
    refreshLayoutTestOpts();
    try { localStorage.setItem('catmj-layout-test', JSON.stringify(layoutTestOpts)); } catch (e) {}
  }
  function startLayoutTest() {
    var opts = layoutTestOpts, spec = opts.role === 'spectator';
    closeLayoutTest();
    ensureAudio();
    stopVoice(true);
    resetAnnouncer();
    cancelPeek(); state.peek.key = null; cancelHuAnimation();
    clearTimeout(state.aiTimer); clearTimeout(state.autoplayNextTimer);
    closePlayerInfo();
    state.mode = 'single'; state.layoutTest = true; state.huTest = false;
    state.spectator = spec; state.spectatorTest = spec;
    state.watchIdentity = 0; state.mySeat = 0;
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.matchId = 'layouttest-' + Date.now().toString(36);
    state.matchHuCounts = [0, 0, 0, 0]; state.lastSettlementKey = null;
    state.recordSavedFor = null; state.huAnim.doneKey = null;
    state.dicePending = false; state.inMatch = true; state.myAutoplay = false;
    state.selectedTileIdx = -1; state.annGate = null;
    var name = currentName('主人');
    saveNickname(name); syncNameInputs(name);
    var me = { clientId: state.clientId, name: name, avatar: state.avatarId };
    var watchers = (spec ? [me] : []).concat([
      { clientId: 'lt-1', name: '阿靜', avatar: 'beauty' }, { clientId: 'lt-2', name: '阿明', avatar: 'glasses' },
      { clientId: 'lt-3', name: '阿純', avatar: 'cat' }, { clientId: 'lt-4', name: '小寶', avatar: 'panda' }]);
    state.spectators = watchers.slice(0, Number(opts.specs)).map(function (x, i) {
      return { clientId: x.clientId, name: x.name, avatar: x.avatar, connected: true, watchIdentity: i % 4 };
    });
    state.chatHistory = []; $('chat-history').innerHTML = '';
    var money = MJ.normalizeMoneySettings(state.moneySettings || defaultMoney());
    state.roomMoney = { base: money.base, perTai: money.perTai };
    var others = AI_NAMES.map(function (n, i) { return { name: n, isAI: true, avatar: AI_AVATARS[i] }; });
    var g = state.game = new MJ.Game({
      players: [spec ? { name: '趙雲', isAI: true, avatar: 'zhaoyun' }
        : { name: name, isAI: false, avatar: state.avatarId }].concat(others),
      roundsTotal: 1, startDealer: 0, money: state.roomMoney });
    g.handNumber = 1;
    // 從一副牌扣：先拿碰牌，再拿海底，最後是手牌與花牌
    var deck = MJ.buildWall(), melds = Number(opts.melds), kind = 0;
    var take = function (tile) { deck.splice(deck.indexOf(tile), 1); return tile; };
    var takeNormal = function () {
      for (var i = deck.length - 1; i >= 0; i--) if (!MJ.isFlower(deck[i])) return deck.splice(i, 1)[0];
    };
    g.players.forEach(function (p, seat) {
      for (var m = 0; m < melds; m++) {
        var t = (kind * 7) % 34; kind++; // 20 組碰牌都用不同的牌
        p.melds.push({ type: 'pong', tiles: [take(t), take(t), take(t)],
          from: (seat + 1 + m % 3) % 4, claimed: t });
      }
      p.flowers = [34 + seat, 38 + seat].map(take);
    });
    var pools = opts.pool === 'mix' ? [8, 4, 8, 16]
      : [0, 1, 2, 3].map(function () { return Number(opts.pool); });
    g.players.forEach(function (p, seat) {
      for (var d = 0; d < pools[seat]; d++) p.discards.push(takeNormal());
    });
    g.players.forEach(function (p, seat) {
      for (var h = 0; h < 16 - melds * 3 + (seat === 0 ? 1 : 0); h++) p.hand.push(takeNormal());
      p.hand = MJ.sortTiles(p.hand);
    });
    g.wall = deck; g.current = 0; g.phase = 'discard';
    $('settle-overlay').classList.add('hidden');
    afterStateChange();
    toast(spec ? '點頭像切換看誰' : '只看畫面，不能出牌');
  }
  function openTestMenu() {
    ensureAudio(); sfx('click');
    $('test-overlay').classList.remove('hidden');
  }
  function closeTestMenu() {
    var el = $('test-overlay');
    if (el) el.classList.add('hidden');
  }
  function saveNickname(name) {
    state.nickname = name;
    localStorage.setItem('catmj-name', name);
  }


  /* ---------------- 名字與大廳語音（大廳本身在 hall.js） ---------------- */
  function syncNameInputs(name) {
    ['nickname', 'entry-nickname'].forEach(function (id) {
      var el = $(id); if (el && el.value !== name) el.value = name;
    });
    var rn = $('hall-room-name');
    if (rn && !rn.dataset.edited) rn.value = MJ.defaultRoomName(name);
    ['hall-big2-room-name', 'hall-idiot2-room-name'].forEach(function (id) {
      var rn2 = $(id);
      if (rn2 && !rn2.dataset.edited) rn2.value = MJ.defaultRoomName(name);
    });
    updateSelectedAvatarUI();
  }
  function currentName(fallback) {
    var entry = $('entry-nickname'), home = $('nickname');
    var name = (state.screen === 'entry' && entry ? entry.value :
      home ? home.value : state.nickname) || '';
    name = String(name).trim().slice(0, 10);
    return name || fallback || state.nickname || '主人';
  }
  // 大廳語音預設打開：進大廳自動開啟（第一次瀏覽器會跳麥克風允許，
  // 成功後記住）；自己按過「離開語音」或拒絕過麥克風就不自動開，
  // 改按「開啟語音聊天」手動開，成功後又會記住自動開。
  function voiceAllowed() { // 大廳，或任何一種連線房間（單人不行）
    return state.mode === 'host' || state.mode === 'guest' ||
      (!!state.token && (state.big2Active || state.stairsRoom || state.banqiRoom || state.drawRoom || state.sketchRoom || state.bluffRoom || state.camelRoom || state.richmanRoom || state.elevenRoom || state.spyRoom || state.boomRoom || state.avalonRoom || state.taleRoom || state.bangRoom)) ||
      (state.hallJoined && state.screen === 'hall');
  }
  /* 沒網路就自動關語音（麥克風一起關），連上再自動打開。
     飛航／沒 Wi-Fi 等 4 秒，連不到伺服器又沒有人通話中等 20 秒（一進來就連不上等 8 秒），短暫斷一下不會關。
     自己按「離開語音」的不會自動打開；關掉前是靜音，打開後還是靜音。 */
  var voiceNet = { down: false, since: 0, muted: false, seen: false }; // seen：這次打開網頁有連上過

  function voiceNetTick() {
    var v = state.voice, off = navigator.onLine === false;
    var cut = !!state.mqtt && !state.mqtt.connected && !voiceCounts().connected;
    if (state.mqtt && state.mqtt.connected) voiceNet.seen = true;
    if (!off && !cut) {
      voiceNet.since = 0;
      if (voiceNet.down) { voiceNet.down = false; v.uiSig = ''; updateVoiceUI(); maybeAutoEnableHallVoice(); }
      return;
    }
    if (!voiceNet.since) voiceNet.since = Date.now();
    if (!voiceNet.down && Date.now() - voiceNet.since >= (off ? 4000 : voiceNet.seen ? 20000 : 8000)) { voiceNet.down = true; v.uiSig = ''; updateVoiceUI(); }
    if (voiceNet.down && v.on) {
      voiceNet.muted = v.muted;
      stopVoice(false);
      toast('沒有網路，語音先關掉，連上會自動打開');
    }
  }
  setInterval(voiceNetTick, 1000);
  function maybeAutoEnableHallVoice() {
    var v = state.voice;
    if (!v.auto || v.on || v.enabling) return;
    if (!voiceAllowed()) return;
    if (navigator.onLine === false) voiceNet.down = true;
    if (voiceNet.down) { v.uiSig = ''; updateVoiceUI(); return; } // 連上時 voiceNetTick 會再開
    // 重載自動回大廳時還沒點過畫面：等第一次點按再開麥克風，不一載入就跳允許視窗
    if (window.navigator && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      if (!v.autoUnlockBound) {
        v.autoUnlockBound = true;
        document.addEventListener('pointerdown', function () { maybeAutoEnableHallVoice(); }, { once: true });
      }
      return;
    }
    enableVoice();
  }
  /* 語音範圍切換：大廳 <-> 房間。麥克風串流保留、不用再點開啟語音；
     先跟舊範圍說 bye 關掉舊 peer，再到新範圍打招呼，只跟新範圍的人講話。 */
  // 進大廳、進房間（含觀戰）都預設自由聊天
  function resetVoiceMode() {
    var v = state.voice;
    v.mode = 'free';
    v.pttHeld = false;
    applyMicState();
  }
  // 大老二：上場／觀戰互換（語音不斷線，只換說話方式與名字後面的「觀戰」）
  function setBig2Spectator(on) {
    if (state.spectator === !!on) return;
    state.spectator = !!on;
    if (state.voice.scope === 'room' && state.voice.on) publishVoiceHello();
    state.voice.uiSig = ''; updateVoiceUI();
  }
  /* 等待房間（還沒開打）留在大廳語音，房間裡的人和大廳互相聽得到；
     一開打每個人各自切到房間語音，只剩同房間的人聽得到。離開房間才回大廳。
     中途進來的人先待在大廳語音，收到牌局畫面就切過去。 */
  function inOnlineRoom() {
    return state.mode === 'host' || state.mode === 'guest' || (!!state.token && !!(state.big2Active || state.stairsRoom || state.banqiRoom || state.drawRoom || state.sketchRoom || state.bluffRoom || state.camelRoom || state.richmanRoom || state.elevenRoom || state.spyRoom || state.boomRoom || state.avalonRoom || state.taleRoom || state.bangRoom));
  }
  function roomPlaying() {
    if (state.mode === 'host' || state.mode === 'guest') return !!(state.inMatch || state.game || state.dicePending);
    if (!state.token) return false;
    if (state.big2Active) return !!window.Big2 && !Big2.inWaitingRoom();
    if (state.banqiRoom) return !!window.BanqiNet && BanqiNet.state.round > 0;
    if (state.drawRoom) return !!window.DrawNet && DrawNet.state.round > 0;
    if (state.sketchRoom) return !!window.SketchNet && SketchNet.state.round > 0;
    if (state.bluffRoom) return !!window.BluffNet && BluffNet.state.round > 0;
    if (state.camelRoom) return !!window.CamelNet && CamelNet.state.round > 0;
    if (state.richmanRoom) return !!window.RichmanNet && RichmanNet.state.round > 0;
    if (state.elevenRoom) return !!window.ElevenNet && ElevenNet.state.round > 0;
    if (state.boomRoom) return !!window.BoomNet && BoomNet.state.round > 0;
    if (state.bangRoom) return !!window.BangNet && BangNet.state.round > 0;
    if (state.spyRoom) return !!window.SpyNet && SpyNet.state.game > 0;
    if (state.avalonRoom) return !!window.AvalonNet && AvalonNet.state.game > 0;
    if (state.taleRoom) return !!window.TaleNet && TaleNet.state.game > 0;
    return !!state.stairsRoom && !!window.StairsNet && StairsNet.state.round > 0;
  }
  function syncVoiceScope() {
    if (state.voice.scope === 'hall' && roomPlaying()) switchVoiceScope('room');
  }
  function waitingRoomVoice() {
    ensureSubscriptions(); updateVoiceUI(); publishHallPresence();
    maybeAutoEnableHallVoice(); // 沒經過大廳（點邀請連結）也預設開語音
  }
  function switchVoiceScope(scope) {
    var v = state.voice;
    if (v.scope === scope) { ensureSubscriptions(); updateVoiceUI(); return; }
    if (v.on) {
      publishVoice({ kind: 'bye' }); // 舊範圍 topic
      Object.keys(v.peers).slice().forEach(closeVoicePeer);
      v.sid = 'v' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    }
    v.reports = {}; v.rebuildAt = {}; v.silentFix = {};
    v.scope = scope;
    ensureSubscriptions();
    resetVoiceMode();
    if (v.on) {
      publishVoiceHello(); voiceHelloSoon(); // 大家切換有先後，1 秒後再打一次招呼，不用等 5 秒
      toast(scope === 'room' ? '開始玩了，語音只有同房間的人聽得到' : '回到大廳語音了');
    }
    v.uiSig = ''; updateVoiceUI();
    publishHallPresence();
    if (scope === 'room') maybeAutoEnableHallVoice(); // 沒經過大廳（點邀請連結）也預設開語音
  }
  async function ensureMicForVoice() {
    var v = state.voice;
    if (!v.on || v.stream) return;
    try {
      var raw = await getMicStream();
      if (!v.on) { raw.getTracks().forEach(function (t) { t.stop(); }); return; }
      v.stream = processMicStream(raw);
      applyMicState(); watchMicTracks(raw);
      var made = makeAnalyser(raw);
      if (made) { v.selfAnalyser = made.analyser; v.selfSource = made.source; }
      publishVoiceHello();
    } catch (e) {
      v.note = '麥克風沒有開啟，請按「離開語音」再重新開啟語音';
      v.uiSig = ''; updateVoiceUI();
    }
  }

  /* ---------------- MQTT multiplayer ---------------- */
  var BROKER = 'wss://broker.emqx.io:8084/mqtt';
  function topicBase() { return 'catmj/' + state.token; }
  function topicToHost() { return topicBase() + '/tohost'; }
  function topicGuest(clientId) { return topicBase() + '/guest/' + clientId; }
  function topicVoice() {
    return state.voice.scope === 'hall' ? topicHallVoice() : topicBase() + '/voice';
  }
  /* 4 碼房號（請求/回覆，不依賴 retained）：
     房主開房後訂閱 catmj-roomcode/<房號>/req；客人輸入房號後往該頻道
     發加入請求並每 1.5 秒重試（最長約 18 秒），房主收到就回覆房間
     token（或已開局/已滿/被踢），客人拿到 token 走與邀請連結相同流程。
     retained 在真機上曾發生房主發布了客人卻一直查不到，改即時請求/回覆。
     房號只在房主頁面開著時有效。4 碼比較好猜，適合家人朋友（README 有說明）。 */
  function topicRoomCodeReq(code) { return 'catmj-roomcode/' + code + '/req'; }
  function topicRoomCodeReply(code, clientId) { return 'catmj-roomcode/' + code + '/reply/' + clientId; }
  function stopRoomCodeChannel() {
    if (state.roomCodeClaim) { clearTimeout(state.roomCodeClaim.timer); state.roomCodeClaim = null; }
    if (state.mode === 'host' && state.mqtt && state.mqtt.connected && state.roomCode) {
      try { state.mqtt.unsubscribe(topicRoomCodeReq(state.roomCode)); } catch (e) {}
      try { state.mqtt.unsubscribe(topicRoomCodeReply(state.roomCode, state.clientId)); } catch (e) {}
    }
    state.roomCodeReady = false;
  }
  /* 房主搶房號：訂閱房號請求頻道＋自己的回覆頻道，發 probe 問有沒有
     別的房主正在用這組房號；800ms 沒人回「佔用」就定案顯示房號。
     之後持續訂閱請求頻道回覆客人加入請求（重連時重新訂閱）。 */
  function claimRoomCode(attempt) {
    if (state.mode !== 'host' || state.roomCodeReady || !state.mqtt) return;
    if (state.roomCodeClaim) clearTimeout(state.roomCodeClaim.timer);
    var claim = { code: state.roomCode, token: state.token, attempt: attempt, timer: null };
    state.roomCodeClaim = claim;
    state.mqtt.subscribe([topicRoomCodeReq(claim.code),
      topicRoomCodeReply(claim.code, state.clientId)], { qos: 1 }, function () {
      if (state.roomCodeClaim !== claim || !state.mqtt || !state.mqtt.connected) return;
      state.mqtt.publish(topicRoomCodeReq(claim.code), JSON.stringify({
        type: 'code-probe', clientId: state.clientId
      }), { qos: 1 });
      claim.timer = setTimeout(function () { finishClaimRoomCode(claim); }, 800);
    });
  }
  function finishClaimRoomCode(claim) {
    if (state.roomCodeClaim !== claim || state.mode !== 'host' || state.token !== claim.token) return;
    state.roomCodeClaim = null;
    state.roomCodeReady = true;
    if (state.mqtt) {
      try { state.mqtt.unsubscribe(topicRoomCodeReply(claim.code, state.clientId)); } catch (e) {}
    }
    $('room-code').textContent = state.roomCode;
    $('room-code-status').textContent = '輸入這 4 碼就能進來，也可以傳邀請連結';
    toast('房間開好了，房號 ' + state.roomCode + '，告訴大家吧');
  }
  function switchRoomCodeAfterCollision(claim) {
    clearTimeout(claim.timer);
    if (state.mqtt) {
      try { state.mqtt.unsubscribe(topicRoomCodeReq(claim.code)); } catch (e) {}
      try { state.mqtt.unsubscribe(topicRoomCodeReply(claim.code, state.clientId)); } catch (e) {}
    }
    if (claim.attempt >= 12) {
      state.roomCodeClaim = null;
      $('room-code').textContent = '----';
      $('room-code-status').textContent = '房號產生失敗，請改傳邀請連結給大家';
      return;
    }
    state.roomCode = MJ.randomRoomCode();
    $('invite-link').value = inviteLink();
    $('room-code-status').textContent = '房號產生中，馬上就好…';
    claimRoomCode(claim.attempt + 1);
  }
  // 房主收到房號頻道訊息：probe（別人搶同一房號）或客人加入請求
  function hostOnRoomCodeMessage(topic, payload) {
    if (state.mode !== 'host' || !state.roomCode) return;
    var msg;
    try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
    if (!msg || !msg.clientId || msg.clientId === state.clientId) return;
    if (topic === topicRoomCodeReply(state.roomCode, state.clientId)) {
      // probe 回覆：這組房號別的房主正在用，換一組
      if (msg.type === 'code-probe-reply' && state.roomCodeClaim &&
          state.roomCodeClaim.code === state.roomCode)
        switchRoomCodeAfterCollision(state.roomCodeClaim);
      return;
    }
    if (topic !== topicRoomCodeReq(state.roomCode)) return;
    if (!state.mqtt || !state.mqtt.connected) return;
    if (msg.type === 'code-probe') {
      state.mqtt.publish(topicRoomCodeReply(state.roomCode, msg.clientId), JSON.stringify({
        type: 'code-probe-reply', status: 'taken'
      }), { qos: 1 });
      return;
    }
    if (msg.type !== 'code-join-request') return;
    var status = MJ.codeJoinStatus({
      started: !!(state.game || state.dicePending || state.inMatch),
      humans: state.lobbySeats.filter(function (s) { return !!s; }).length,
      spectator: !!msg.spectator,
      spectators: state.spectators.length,
      alreadySpectator: !!findSpectator(msg.clientId),
      alreadySeated: state.lobbySeats.some(function (s) { return s && s.clientId === msg.clientId; })
    });
    state.mqtt.publish(topicRoomCodeReply(state.roomCode, msg.clientId), JSON.stringify({
      type: 'code-join-reply', status: status, roomCode: state.roomCode,
      token: status === 'ok' ? state.token : null
    }), { qos: 1 });
  }
  /* 客人用房號加入：訂閱自己的回覆頻道，往房號請求頻道發加入請求，
     每 1.5 秒重試、最長等 waitMs（房主剛開房還沒訂閱好也等得到）。
     done(reply, err)：reply 為房主回覆，逾時 reply=null。回傳 cancel。 */
  function requestRoomCodeJoin(code, waitMs, done, spectator) {
    if (typeof mqtt === 'undefined') { done(null, 'no-mqtt'); return function () {}; }
    var finished = false, client = null, retryTimer = null;
    var timer = setTimeout(function () { finish(null); }, waitMs);
    function finish(reply, err) {
      if (finished) return; finished = true;
      clearTimeout(timer); clearInterval(retryTimer);
      if (client) { try { client.end(true); } catch (e) {} }
      done(reply, err);
    }
    try {
      client = mqtt.connect(BROKER, {
        clientId: 'catmj-lookup-' + state.clientId + '-' + Math.random().toString(36).slice(2, 8),
        clean: true, reconnectPeriod: 2000, connectTimeout: 10000
      });
    } catch (e) { finish(null, 'no-mqtt'); return function () {}; }
    var sendRequest = function () {
      if (client.connected)
        client.publish(topicRoomCodeReq(code), JSON.stringify({
          type: 'code-join-request', clientId: state.clientId, spectator: !!spectator
        }), { qos: 1 });
    };
    client.on('connect', function () {
      client.subscribe(topicRoomCodeReply(code, state.clientId), { qos: 1 }, sendRequest);
    });
    retryTimer = setInterval(sendRequest, 1500);
    client.on('message', function (topic, payload) {
      if (topic !== topicRoomCodeReply(code, state.clientId)) return;
      var msg;
      try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
      if (msg && msg.type === 'code-join-reply') finish(msg);
    });
    client.on('error', function () { /* reconnectPeriod 會自動重連，逾時統一處理 */ });
    return function () { finish(null, 'cancelled'); };
  }
  /* QoS 分級（20261219-18）：QoS1 每則都要 broker 回 PUBACK，封包量翻倍、
     卡住時還會排隊重送。view 是全量快照（最新一份就夠、遺失有序號補同步）、
     ping/pong/hello 是週期訊息（下一則就補上）、ack 遺失客人會重送動作——
     這些用 QoS0；動作/加入/聊天/大廳/擲骰/語音 offer-answer-ice 遺失會卡局，
     維持 QoS1。 */
  function mqttPublish(topic, obj, qos) {
    // 房主送給大家的訊息都帶「第幾任房主」，換人後舊房主的訊息才分得出來
    if (state.mode === 'host' && topic.indexOf(topicBase() + '/guest/') === 0) {
      obj.he = state.hostEpoch || 0; obj.hid = state.clientId;
    }
    if (state.mqtt && state.mqtt.connected) {
      state.mqtt.publish(topic, JSON.stringify(obj), { qos: qos == null ? 1 : qos });
      return true;
    }
    return false;
  }
  /* MQTT 一條連線多工：共同大廳（在線/房間列表/聊天/大廳語音）與
     麻將房間（tohost/guest/房間語音/房號）共用同一條連線，切換大廳/房間
     不斷線。訂閱依目前狀態自動增減（ensureSubscriptions），重連自動補訂。 */
  function desiredSubscriptions() {
    var want = {};
    want[topicPhoto()] = 1;
    if (state.hallJoined || state.nameAsking) want[topicHallPresence()] = 0; // 進大廳前先問有沒有同名
    if (state.hallJoined) {
      want[topicHallRooms()] = 0;
      want[topicHallChat()] = 1;
    }
    if (state.voice.scope === 'hall' && (state.hallJoined || inOnlineRoom())) want[topicHallVoice()] = 1;
    if (state.token && state.voice.scope === 'room') want[topicVoice()] = 1;
    if (state.mode === 'host') {
      want[topicToHost()] = 1;
      if (state.roomCode && (state.roomCodeReady || state.roomCodeClaim))
        want[topicRoomCodeReq(state.roomCode)] = 1;
      if (state.roomCodeClaim)
        want[topicRoomCodeReply(state.roomCodeClaim.code, state.clientId)] = 1;
    }
    if (state.mode === 'guest') { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 0; } // all：房主不見時大家互相報到
    if (state.stairsRoom && window.StairsNet) {
      if (StairsNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.banqiRoom && window.BanqiNet) {
      if (BanqiNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.taleRoom && window.TaleNet) {
      if (TaleNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.avalonRoom && window.AvalonNet) {
      if (AvalonNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.spyRoom && window.SpyNet) {
      if (SpyNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.elevenRoom && window.ElevenNet) {
      if (ElevenNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.bluffRoom && window.BluffNet) {
      if (BluffNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.camelRoom && window.CamelNet) {
      if (CamelNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.richmanRoom && window.RichmanNet) {
      if (RichmanNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.bangRoom && window.BangNet) {
      if (BangNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.boomRoom && window.BoomNet) {
      if (BoomNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.sketchRoom && window.SketchNet) {
      if (SketchNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.drawRoom && window.DrawNet) {
      if (DrawNet.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 1; }
    }
    if (state.big2Active && window.Big2) {
      if (Big2.isHost()) want[topicToHost()] = 1;
      else if (state.token) { want[topicGuest(state.clientId)] = 1; want[topicGuest('all')] = 0; } // all：房主不見時大家互相報到
    }
    return want;
  }
  function ensureSubscriptions() {
    if (!state.mqtt || !state.mqtt.connected) return;
    var want = desiredSubscriptions();
    Object.keys(want).forEach(function (topic) {
      if (!state.subscribedTopics[topic]) {
        state.subscribedTopics[topic] = 1;
        try { state.mqtt.subscribe(topic, { qos: want[topic] }); } catch (e) {}
      }
    });
    Object.keys(state.subscribedTopics).forEach(function (topic) {
      if (!(topic in want)) { // 注意 qos 0 也是要訂閱，不能用 !want[topic]
        delete state.subscribedTopics[topic];
        try { state.mqtt.unsubscribe(topic); } catch (e) {}
      }
    });
  }
  /* 手機關過螢幕、切去別的 App 回來，連線常常已經死了，程式卻還以為連著（最久 45 秒），
     這段時間看不到房間、別人也看不到我開的房間。
     在大廳時每 4 秒會報一次在線，自己也會收到；太久什麼都沒收到就是假連線，馬上重連。 */
  var linkAt = 0, linkTick = Date.now(), linkBack = false, linkCutAt = 0;
  function checkLink() {
    var now = Date.now(), slept = now - linkTick > 6000, c = state.mqtt;
    linkTick = now;
    if (document.hidden) { linkBack = true; return; }
    if (slept || linkBack) { linkBack = false; linkAt = now - 8000; publishHallPresence(); return; } // 剛回來：5 秒內要有回音
    if (!state.hallJoined || !c || !c.connected || !c.stream) return;
    if (now - linkAt < 13000 || now - linkCutAt < 15000) return;
    linkCutAt = linkAt = now;
    try { c.stream.destroy(); } catch (e) {} // 斷掉後會自己重連、補訂閱
  }
  setInterval(checkLink, 1500);
  /* 大廳的消息收得到、房間的收不到：重新登記房間；還是不行就整條重連（給各遊戲的房間用） */
  function resubRoom() {
    Object.keys(state.subscribedTopics).forEach(function (t) { if (t.indexOf(topicBase() + '/') === 0) delete state.subscribedTopics[t]; });
    ensureSubscriptions();
  }
  function relink() {
    var c = state.mqtt; if (!c || !c.connected || !c.stream) return;
    linkCutAt = linkAt = Date.now(); try { c.stream.destroy(); } catch (e) {}
  }
  /* 自己修房間連線：先重新登記，再整條重連，輪流試（所有連線遊戲共用）。傳回這次做了什麼 */
  function roomFixer() {
    var n = 0, at = 0;
    return { count: function () { return n; }, clear: function () { n = at = 0; },
      fix: function (now, hard, every) {
        if (!(state.mqtt && state.mqtt.connected) || now - at < (every || 6000)) return ''; at = now; n++;
        if (n % 2 || !hard) { resubRoom(); return 'sub'; } relink(); return 'cut';
      } };
  }
  /* 是不是我收不到房間消息？寄一封給自己，6 秒都沒收到就是我的問題：寫「重新連線」、自己修，不要怪別人。
     麻將、大老二、砰砰大作戰、下樓梯共用。back＝修好以後要做的事（補拿畫面） */
  function roomEar(back, quiet, soon) { // soon：即時遊戲要快一點發現
    // quiet：遊戲自己會寫字，不用出「連線中」
    var asked = 0, bad = false, fixer = roomFixer();
    function good() { asked = 0; if (!bad) return false; bad = false; fixer.clear(); if (!quiet && state.mqtt && state.mqtt.connected) hideConnecting(); return true; }
    return { bad: function () { return bad; }, reset: good,
      heard: function () { if (good() && back) back(); },
      ask: function (now, send) {
        if (!asked) asked = now; send();
        if (now - asked < (soon || 6000)) return bad;
        bad = true; if (!quiet) showConnecting('連線中…正在重新連線'); fixer.fix(now, true, soon); return true;
      } };
  }
  /* 在房間裡不要自動關螢幕。舊手機沒有這功能、省電模式會拒絕：failed() 會是 true，請他自己去設定 */
  var awake = { want: false, lock: null, asking: false, failed: false, then: null };
  function grabAwake() {
    if (!awake.want || awake.lock || awake.asking || document.hidden) return;
    var done = function (bad) { var was = awake.failed; awake.asking = false; awake.failed = bad; if (was !== bad && awake.want && awake.then) awake.then(); };
    if (!navigator.wakeLock) { done(true); return; }
    awake.asking = true;
    navigator.wakeLock.request('screen').then(function (l) {
      if (!awake.want) { awake.asking = false; l.release(); return; }
      awake.lock = l; l.addEventListener('release', function () { if (awake.lock === l) awake.lock = null; }); done(false);
    }, function () { done(true); });
  }
  function keepAwake(on, then) {
    awake.want = !!on; awake.then = then || null; if (on) { grabAwake(); return; }
    awake.failed = false; if (awake.lock) { var l = awake.lock; awake.lock = null; l.release(); }
  }
  document.addEventListener('visibilitychange', grabAwake); // 切出去再回來，手機會自己放掉，要再要一次
  document.addEventListener('click', grabAwake);
  document.addEventListener('visibilitychange', function () { if (document.hidden) linkBack = true; else checkLink(); });
  window.addEventListener('online', function () { linkBack = true; checkLink(); });
  function mqttConnect(onReady) {
    if (typeof mqtt === 'undefined') { toast('連線元件載入失敗，請檢查網路後重新整理'); return; }
    if (onReady) state.mqttReadyCallbacks.push(onReady);
    if (state.mqtt) {
      if (state.mqtt.connected) {
        ensureSubscriptions();
        state.mqttReadyCallbacks.slice().forEach(function (cb) { try { cb(); } catch (e) {} });
      }
      return;
    }
    var opts = {
      clientId: 'catmj-' + state.clientId + '-' + Math.random().toString(36).slice(2, 6),
      clean: true, reconnectPeriod: 2000, connectTimeout: 10000,
      keepalive: 30, // 手機網路 NAT 容易默默斷線，30 秒心跳較快發現
      queueQoSZero: false // 斷線期間的舊 view/hello 不要排隊，重連後補同步最新狀態
    };
    var client = mqtt.connect(BROKER, opts);
    state.mqtt = client;
    client.on('connect', function () {
      hideConnecting(); linkAt = Date.now();
      state.subscribedTopics = {};
      ensureSubscriptions();
      if (state.hallJoined) { publishHallPresence(); if (state.mode === 'host' || (window.Big2 && Big2.isHost())) publishHallRoomAd(); }
      if (window.Big2 && Big2.isActive()) Big2.onMqttConnect();
      if (state.stairsRoom && window.StairsNet) StairsNet.onConnect();
      if (state.banqiRoom && window.BanqiNet) BanqiNet.onConnect();
      if (state.drawRoom && window.DrawNet) DrawNet.onConnect();
      if (state.sketchRoom && window.SketchNet) SketchNet.onConnect();
      if (state.bluffRoom && window.BluffNet) BluffNet.onConnect();
      if (state.camelRoom && window.CamelNet) CamelNet.onConnect();
      if (state.richmanRoom && window.RichmanNet) RichmanNet.onConnect();
      if (state.elevenRoom && window.ElevenNet) ElevenNet.onConnect();
      if (state.boomRoom && window.BoomNet) BoomNet.onConnect();
      if (state.bangRoom && window.BangNet) BangNet.onConnect();
      if (state.spyRoom && window.SpyNet) SpyNet.onConnect();
      if (state.avalonRoom && window.AvalonNet) AvalonNet.onConnect();
      if (state.taleRoom && window.TaleNet) TaleNet.onConnect();
      if (state.voice.on) publishVoiceHello();
      state.mqttReadyCallbacks.slice().forEach(function (cb) { try { cb(); } catch (e) {} });
    });
    ['close', 'offline', 'reconnect'].forEach(function (ev) {
      client.on(ev, function () {
        if (state.mqtt === client && (state.mode === 'host' || state.mode === 'guest' || state.hallJoined))
          showConnecting('連線中…正在重新連線');
      });
    });
    client.on('message', function (topic, payload) {
      linkAt = Date.now();
      if (topic.indexOf('catmj-roomcode/') === 0) { hostOnRoomCodeMessage(topic, payload); return; }
      var msg;
      try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
      if (topic === topicPhoto()) { if (window.MJPhotos) MJPhotos.onMessage(msg); return; }
      if (topic === topicHallPresence() || topic === topicHallRooms() || topic === topicHallChat()) {
        hallOnMessage(topic, msg); return;
      }
      if (topic === topicHallVoice() || (state.token && topic === topicBase() + '/voice')) {
        // 只收目前語音範圍的信令：大廳語音與房間語音互不干擾
        if (topic !== topicVoice()) return;
        onVoiceMessage(msg); return;
      }
      if (msg.game === 'big2' && window.Big2) { Big2.onMessage(topic, msg); return; }
      if (msg.game === 'stairs') { if (window.StairsNet) StairsNet.onMessage(topic, msg); return; }
      if (msg.game === 'banqi') { if (window.BanqiNet) BanqiNet.onMessage(topic, msg); return; }
      if (msg.game === 'draw') { if (window.DrawNet) DrawNet.onMessage(topic, msg); return; }
      if (msg.game === 'sketch') { if (window.SketchNet) SketchNet.onMessage(topic, msg); return; }
      if (msg.game === 'eleven') { if (window.ElevenNet) ElevenNet.onMessage(topic, msg); return; }
      if (msg.game === 'bluff') { if (window.BluffNet) BluffNet.onMessage(topic, msg); return; }
      if (msg.game === 'camel') { if (window.CamelNet) CamelNet.onMessage(topic, msg); return; }
      if (msg.game === 'richman') { if (window.RichmanNet) RichmanNet.onMessage(topic, msg); return; }
      if (msg.game === 'bang') { if (window.BangNet) BangNet.onMessage(topic, msg); return; }
      if (msg.game === 'boom') { if (window.BoomNet) BoomNet.onMessage(topic, msg); return; }
      if (msg.game === 'tale') { if (window.TaleNet) TaleNet.onMessage(topic, msg); return; }
      if (msg.game === 'avalon') { if (window.AvalonNet) AvalonNet.onMessage(topic, msg); return; }
      if (msg.game === 'spy') { if (window.SpyNet) SpyNet.onMessage(topic, msg); return; }
      if (state.mode === 'host') hostOnMessage(msg);
      else if (state.mode === 'guest') guestOnMessage(msg);
    });
    client.on('error', function () { /* reconnect handles it */ });
  }
  function randomToken() {
    var a = new Uint8Array(18);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a)
      : a.forEach(function (_, i) { a[i] = Math.floor(Math.random() * 256); });
    return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function inviteLink() {
    var base = location.origin && location.origin !== 'null'
      ? location.origin + location.pathname : location.href.split('?')[0];
    return base + '?room=' + state.roomCode + '&k=' + state.token;
  }
  function startHost(opts) {
    opts = opts || {};
    var money = readMoneySettings('', true);
    if (!money.ok) { toast(money.error); return; }
    state.roomMoney = saveMoneySettings(money);
    ensureAudio();
    HALL.keepOwnName();
    var name = currentName('主人');
    saveNickname(name); syncNameInputs(name);
    state.roomName = MJ.normalizeRoomName(opts.roomName, name);
    state.mode = 'host'; state.mySeat = 0; state.inMatch = false; state.game = null; state.view = null;
    state.roomRounds = state.matchRounds; state.roomAiLevel = state.aiLevel;
    state.spectator = false; state.spectatorTest = false; state.spectators = []; state.watchIdentity = 0; state.layoutTest = false;
    state.annGate = null; state.clientAnnGate = null; state.hostDiscardPauseMs = null; refreshDiscardPause(); state.pendingFirstHand = false;
    state.pendingNextHand = false; state.pendingRematch = false;
    state.processedActions = {};
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.token = HALL.newRoom(name).token; state.roomCreatedAt = Date.now();
    state.roomCode = MJ.randomRoomCode();
    state.roomCodeReady = false;
    state.lobbySeats = [{ clientId: state.clientId, name: name, avatar: state.avatarId, connected: true, hv: true }, null, null, null];
    closeKickConfirm();
    state.chatHistory = []; $('chat-history').innerHTML = '';
    showScreen('lobby');
    $('host-tools').classList.remove('hidden');
    $('guest-wait-note').classList.add('hidden');
    $('lobby-title').textContent = state.roomName;
    if ($('room-name-input')) $('room-name-input').value = state.roomName;
    $('invite-link').value = inviteLink();
    $('room-code').textContent = '----'; // 房號定案才顯示，避免家人太早輸入找不到
    $('room-code-status').textContent = '房號產生中，馬上就好…';
    renderLobby();
    updateLobbyMoneyUI();
    waitingRoomVoice(); // 等待房間：語音跟大廳是通的，開打才只剩同房
    connectHostMain();
    resetAway(); clearReady(); startHostWatchdog(); startAwayWatch();
    publishHallPresence(); publishHallRoomAd();
  }
  /* 房主正式連線：一連上就訂閱 tohost 並搶房號（probe 碰撞檢查），
     定案後持續訂閱房號請求頻道回覆客人；重連時重新訂閱。 */
  function connectHostMain() {
    var token = state.token;
    mqttConnect(function () {
      if (state.mode !== 'host' || state.token !== token) return;
      state.mqtt.subscribe(topicToHost(), { qos: 1 });
      // 重連後補送最新狀態：斷線期間客人可能漏掉 view，不要讓大家卡在舊畫面
      if (state.game && !state.dicePending) broadcastViews();
      else if (state.lobbySeats.some(function (x) { return !!x; }) || state.spectators.length) broadcastLobby();
      if (state.roomCodeReady)
        state.mqtt.subscribe(topicRoomCodeReq(state.roomCode), { qos: 1 });
      else claimRoomCode(state.roomCodeClaim ? state.roomCodeClaim.attempt : 0);
    });
  }

  /* 邀請 Muse（麻將）：提示詞帶遊戲、房主、房間名稱與房號，Muse 靠房名從大廳加入。 */
  function mjInviteText() {
    var host = state.lobbySeats && state.lobbySeats[0];
    var hostName = state.mode === 'host' ? (state.nickname || '房主') : host ? host.name : String(state.roomName || '').replace(/的房間$/, '');
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：台灣麻將\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + (state.roomName || '') + '\n陪玩速度：' + paceLabel(invitePace()) + '（--pace ' + invitePace() + '）\n' +
      (state.roomCode ? '房號：' + state.roomCode + '\n' : '') +
      '\n做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game mahjong --room-name "' + (state.roomName || '') + '" --host-name "' + hostName + '" --pace ' + invitePace() + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的文字局面（你的手牌、四家門前與棄牌、合法動作），自己決定打牌（cmd discard <牌，例如 三條>）、吃（cmd chi <兩張>）、碰（cmd pong）、槓（cmd kong）、胡（cmd hu）、不要（cmd pass）。細節看 tools/muse-player/MAHJONG.md。\n' +
      '4. 每一手自己想，不要偷看別人的手牌，也不要把你的牌告訴別人。吃碰槓胡的反應沒有倒數，但大家都在等你，請盡快決定。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }

  /* 邀請 Muse 快速／認真模式（8 款共用）：選擇記在這台裝置，預設快速 */
  function invitePace() { try { return localStorage.getItem('catmj-invite-pace') === 'serious' ? 'serious' : 'fast'; } catch (e) { return 'fast'; } }
  function paceLabel(p) { return p === 'serious' ? '🧠 認真' : '⚡ 快速'; }
  function paceDesc(p) { return p === 'serious'
    ? '🧠 認真：每手完整分析，比較強，但等待久、token 用得多。'
    : '⚡ 快速：每手幾秒內決定，家人等待短、token 用得少（預設）。'; }
  function paceHTML() {
    var p = invitePace();
    var btn = function (v, label) {
      var on = p === v;
      return '<button type="button" class="pace-btn" data-pace="' + v + '" aria-pressed="' + on + '" style="flex:1;padding:12px 8px;border-radius:12px;font-size:1.05rem;font-weight:700;cursor:pointer;border:2px solid ' +
        (on ? '#e2547a;background:#e2547a;color:#fff' : '#ccc;background:#fff;color:#333') + '">' + label + '</button>';
    };
    return '<div style="margin:10px 0"><div style="font-weight:700;margin-bottom:6px">Muse 陪玩速度</div>' +
      '<div style="display:flex;gap:8px">' + btn('fast', '⚡ 快速') + btn('serious', '🧠 認真') + '</div>' +
      '<p class="pace-desc" style="margin:8px 0 0;font-size:.92rem">' + paceDesc(p) + '</p></div>';
  }
  function bindPace(refresh) {
    var paint = function () {
      var p = invitePace();
      Array.prototype.forEach.call(document.querySelectorAll('.pace-btn'), function (b) {
        var on = b.getAttribute('data-pace') === p;
        b.setAttribute('aria-pressed', on);
        b.style.borderColor = on ? '#e2547a' : '#ccc';
        b.style.background = on ? '#e2547a' : '#fff';
        b.style.color = on ? '#fff' : '#333';
      });
      Array.prototype.forEach.call(document.querySelectorAll('.pace-desc'), function (d) { d.textContent = paceDesc(p); });
    };
    Array.prototype.forEach.call(document.querySelectorAll('.pace-btn'), function (b) {
      b.addEventListener('click', function () {
        try { localStorage.setItem('catmj-invite-pace', b.getAttribute('data-pace')); } catch (e) {}
        paint(); if (refresh) refresh();
      });
    });
    paint();
  }
  function paceThink() { return '思考中（' + paceLabel(invitePace()) + '）'; }
  /* 邀請 Muse 防呆（8 款共用）：複製後顯示等 Muse 進房＋已等秒數；有人進房就報喜；
     等滿 60 秒給白話檢查步驟。getIds 回傳目前房間裡的玩家 id 陣列，拿來比對新人。 */
  function inviteWait(note, getIds) {
    if (!note) return;
    if (note._inviteTimer) clearInterval(note._inviteTimer);
    var before = {};
    try { (getIds() || []).forEach(function (id) { before[id] = 1; }); } catch (e) {}
    var t0 = Date.now();
    var tick = function () {
      if (!document.contains(note) || !note.getClientRects().length) { clearInterval(note._inviteTimer); note._inviteTimer = 0; return; }
      var joined = false;
      try { joined = (getIds() || []).some(function (id) { return !before[id]; }); } catch (e) {}
      if (joined) {
        note.textContent = '🎉 Muse 進房了！關掉這個面板就可以開始玩。';
        clearInterval(note._inviteTimer); note._inviteTimer = 0; return;
      }
      var sec = Math.round((Date.now() - t0) / 1000);
      note.textContent = sec < 60
        ? '✅ 複製好了，去貼給你的 Muse。等 Muse 進房中…已等 ' + sec + ' 秒（第一次安裝會久一點）'
        : '⏰ 等了 ' + sec + ' 秒 Muse 還沒進來。檢查一下：1. 有沒有把提示詞貼到 Muse 對話框並送出？2. 這個房間還開著嗎？3. Muse 那邊有沒有回覆找不到房間？都沒問題就再複製一次貼給它。';
    };
    tick();
    note._inviteTimer = setInterval(tick, 1000);
  }

  /* 思考中秒數（8 款共用）：key 變了重新計時；同一 key 回傳已等秒數 */
  var thinkKey = '', thinkAt = 0;
  function thinkSecs(key) {
    if (key !== thinkKey) { thinkKey = key; thinkAt = Date.now(); }
    return Math.round((Date.now() - thinkAt) / 1000);
  }
  /* 座位防呆提醒（8 款共用）：同名不同 id 重複進房提醒；斷線的人回來顯示重新連線。
     list = [{id, name, on}]；只在狀態變化時 toast，不擋不同名字的多個 Muse。 */
  var seatPrevOn = {}, seatDupSig = '';
  function seatWatch(list) {
    var counts = {}, dups = [];
    (list || []).forEach(function (p) {
      if (!p || !p.id) return;
      if (seatPrevOn[p.id] === false && p.on) toast(p.name + ' 重新連線了');
      seatPrevOn[p.id] = !!p.on;
      if (p.on) { counts[p.name] = (counts[p.name] || 0) + 1; if (counts[p.name] === 2) dups.push(p.name); }
    });
    var sig = dups.sort().join('、');
    if (sig && sig !== seatDupSig)
      toast('⚠ 房間裡有兩個同名玩家「' + sig + '」，分不出誰是誰；如果是重複邀請同一個 Muse，請其中一個離開');
    seatDupSig = sig;
  }
  function showMjInvite() {
    var slot = $('mj-pace-slot'); if (slot && !slot.innerHTML) slot.innerHTML = paceHTML();
    bindPace(function () { $('mj-invite-text').value = mjInviteText(); });
    $('mj-invite-text').value = mjInviteText();
    $('mj-invite-note').textContent = '';
    $('mj-invite-copy').textContent = '複製提示詞';
    $('mj-invite').style.display = 'flex';
  }
  function copyMjInvite() {
    var ta = $('mj-invite-text'), note = $('mj-invite-note'), b = $('mj-invite-copy'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; toast('提示詞複製好了');
      inviteWait(note, function () { return state.lobbySeats.filter(Boolean).map(function (x) { return x.clientId; })
        .concat((state.spectators || []).map(function (x) { return x.clientId; })); }); };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function renderLobby() {
    seatWatch(state.lobbySeats.filter(Boolean).map(function (x) { return { id: x.clientId, name: x.name, on: !!x.connected }; }));
    var html = state.lobbySeats.map(function (s, i) {
      var label, st;
      if (s) { label = s.name; st = s.connected ? '已加入' : '離線中'; }
      else { label = AI_NAMES[i - 1] || 'AI'; st = '空位，開始後由 AI 補'; }
      // 房主大廳限定：每個客人旁邊紅色大 X 可踢人（房主自己與空位沒有 X；
      // 客人畫面走 guestOnMessage 的座位列表，不會看到 X；對局中不顯示 X）
      var kick = (s && MJ.canKickPlayer({ mode: state.mode, identity: i, hasSeat: true,
        inMatch: !!(state.game || state.dicePending || state.inMatch) }))
        ? '<button type="button" class="kick-btn" data-kick-identity="' + i +
          '" aria-label="踢掉' + esc(s.name) + '" title="踢掉' + esc(s.name) + '">✕</button>' : '';
      return '<div class="seat-row">' + window.__stairsBridge.hostAvatar(avatarHTML(i, 48, label, s ? s.avatar : AI_AVATARS[i - 1]), i === 0) +
        '<div class="who">' + esc(label) + '</div><div class="st">' + st + '</div>' + kick + '</div>';
    }).join('');
    $('seat-list').innerHTML = html;
    Array.prototype.forEach.call($('seat-list').querySelectorAll('[data-kick-identity]'), function (btn) {
      btn.addEventListener('click', function () {
        openKickConfirm(Number(btn.getAttribute('data-kick-identity')));
      });
    });
    updateLobbyMoneyUI();
    updateLobbyVoiceUI();
    updateMatchSettingsUI();
    renderSpectatorList();
    updateSwitchRoleUI();
  }
  /* 房主踢人（只限大廳、開局前）：點紅 X 先跳確認防誤按，確定後座位空出、
     被踢者收到通知回主畫面；不封鎖，被踢的人可以再輸入房號/點連結重新進來。 */
  function openKickConfirm(identity) {
    var s = state.lobbySeats[identity];
    if (!MJ.canKickPlayer({ mode: state.mode, identity: identity, hasSeat: !!s,
        inMatch: !!(state.game || state.dicePending || state.inMatch) })) return;
    ensureAudio(); sfx('click');
    state.kickConfirm = { identity: identity, clientId: s.clientId, name: s.name };
    $('kick-title').textContent = '確定要踢掉「' + s.name + '」嗎？';
    $('kick-overlay').classList.remove('hidden');
  }
  function openKickSpectatorConfirm(clientId) {
    var x = findSpectator(clientId);
    if (!MJ.canKickSpectator({ mode: state.layoutTest ? 'host' : state.mode, hasSpectator: !!x })) return;
    ensureAudio(); sfx('click');
    state.kickConfirm = { spectator: true, clientId: x.clientId, name: x.name };
    $('kick-title').textContent = '確定要踢掉觀戰者「' + x.name + '」嗎？';
    $('kick-overlay').classList.remove('hidden');
  }
  function closeKickConfirm() {
    state.kickConfirm = null;
    $('kick-overlay').classList.add('hidden');
  }
  function confirmKick() {
    var k = state.kickConfirm;
    closeKickConfirm();
    if (!k) return;
    if (k.spectator) {
      var spec = findSpectator(k.clientId);
      if (!spec) { toast('這位觀戰者已經不在房間了'); return; }
      if (state.layoutTest) { // 測試版面沒有連線，只從畫面移除
        state.spectators = state.spectators.filter(function (x) { return x.clientId !== k.clientId; });
        render(); toast('已把觀戰者「' + k.name + '」移出（測試）');
        return;
      }
      mqttPublish(topicGuest(k.clientId), { type: 'kicked', spectator: true });
      closeVoicePeer(k.clientId);
      delete state.guestLastSeen[k.clientId];
      removeAnnGateClient(k.clientId);
      state.spectators = state.spectators.filter(function (x) { return x.clientId !== k.clientId; });
      syncSpectatorBadges();
      toast('已把觀戰者「' + k.name + '」移出房間');
      sfx('pong');
      return;
    }
    var s = state.lobbySeats[k.identity];
    // 確認期間座位可能已變（對方離開/換人）：clientId 對不上就不踢，避免踢錯人
    if (!s || s.clientId !== k.clientId) { toast('這個人已經不在房間了'); return; }
    if (!MJ.canKickPlayer({ mode: state.mode, identity: k.identity, hasSeat: true,
        inMatch: !!(state.game || state.dicePending || state.inMatch) })) return;
    mqttPublish(topicGuest(k.clientId), { type: 'kicked' });
    closeVoicePeer(k.clientId);
    delete state.guestLastSeen[k.clientId];
    removeAnnGateClient(k.clientId);
    state.lobbySeats[k.identity] = null; // 座位空出，可再讓別人加入
    broadcastLobby(); // 同步座位列表＋房號紀錄人數
    toast('已把「' + k.name + '」移出房間');
    sfx('pong');
  }
  function lobbyPayload() {
    return {
      type: 'lobby', roomCode: state.roomCode, roomName: state.roomName, money: state.roomMoney, voiceQuality: state.roomVoiceQuality, discardPauseMs: state.discardPauseMs, roundsTotal: state.roomRounds, aiLevel: state.roomAiLevel,
      seats: state.lobbySeats.map(function (s, i) {
        return s ? { name: s.name, avatar: s.avatar, connected: s.connected, isHost: i === 0, clientId: s.clientId }
                 : { name: AI_NAMES[i - 1] || 'AI', avatar: AI_AVATARS[i - 1], ai: true };
      }),
      backup: inWaitingLobby() ? roomBackup() : undefined,
      spectators: spectatorPayloadList()
    };
  }
  // 觀戰名單/觀看對象變了：同步給所有人，小頭像標示立刻移到正確玩家旁
  function syncSpectatorBadges() {
    broadcastLobby();
    if (state.game && !state.dicePending) {
      if (state.view) render();
      broadcastViews();
    }
  }
  function broadcastLobby() {
    renderLobby();
    publishHallRoomAd();
    state.lobbySeats.forEach(function (s, i) {
      if (s && i !== 0) mqttPublish(topicGuest(s.clientId), lobbyPayload());
    });
    state.spectators.forEach(function (x) {
      mqttPublish(topicGuest(x.clientId), lobbyPayload());
    });
  }
  function viewForIdentity(identity, spectator) {
    // 觀戰者只收到觀看對象那一家的畫面（含該家手牌），其他人的暗手牌不傳
    var view = state.game.viewFor(gameSeatOfIdentity(identity));
    view.matchId = state.matchId;
    view.seating = state.identityOfGameSeat.slice(); // 客人重連時還原座位身分對照
    view.voiceQuality = state.roomVoiceQuality;
    view.spectators = spectatorPayloadList();
    view.annGate = annGateInfoForSeat(gameSeatOfIdentity(identity));
    view.next = nextInfo() || undefined;
    if (spectator) { view.spectator = true; view.watchIdentity = identity; }
    return view;
  }
  function sendViewToSpectator(spec) {
    if (!spec || !state.game) return;
    mqttPublish(topicGuest(spec.clientId), { type: 'view', seq: state.viewSeq,
      force: true, view: viewForIdentity(spec.watchIdentity, true) }, 0);
  }
  function broadcastViews(ackIdentity, ackId) {
    var g = state.game;
    if (!g) return;
    state.viewSeq++;
    var backup = matchRunning() ? roomBackup() : undefined;
    state.lobbySeats.forEach(function (s, identity) {
      if (s && identity !== 0 && !s.converted)
        mqttPublish(topicGuest(s.clientId), { type: 'view', seq: state.viewSeq,
          ack: identity === ackIdentity ? ackId : undefined, backup: backup,
          view: viewForIdentity(identity) }, 0);
    });
    state.spectators.forEach(function (x) {
      mqttPublish(topicGuest(x.clientId), { type: 'view', seq: state.viewSeq,
        view: viewForIdentity(x.watchIdentity, true) }, 0);
    });
  }
  // 補送目前畫面給單一客人（重連/漏掉 view/動作被拒時還原樂觀更新）
  function sendViewTo(identity, ackId) {
    var s = state.lobbySeats[identity];
    if (!s || !state.game) return;
    mqttPublish(topicGuest(s.clientId), { type: 'view', seq: state.viewSeq,
      force: true, ack: ackId, view: viewForIdentity(identity),
      backup: matchRunning() ? roomBackup() : undefined }, 0);
  }
  function seatOfClient(clientId) {
    for (var i = 0; i < 4; i++)
      if (state.lobbySeats[i] && state.lobbySeats[i].clientId === clientId) return i;
    return -1;
  }
  function hostOnMessage(msg) {
    if (!msg || !msg.clientId) return;
    if (msg.type === 'ready') {
      if (state.game && (msg.match == null || msg.match === state.matchId) && msg.hand === state.game.handNumber)
        setReady(msg.clientId, !!msg.on);
      return;
    }
    if (msg.type === 'ready-force') { forceNext(msg.clientId); return; }
    if (msg.type === 'host-claim') { onHostClaim(msg); return; }
    if (msg.type === 'bg') { guestIsBack(msg.clientId, !!msg.on); awayTick(); return; }
    if (['join', 'ping', 'action', 'resync'].indexOf(msg.type) >= 0) guestIsBack(msg.clientId, !!msg.bg);
    if (msg.type === 'join') {
      var seat = seatOfClient(msg.clientId);
      var existingSpec = findSpectator(msg.clientId);
      if (seat < 0 && (msg.spectator || existingSpec)) {
        // 觀戰加入：不佔座位，房滿/已開局都能進；重連沿用原本觀看對象
        if (!existingSpec && state.spectators.length >= MJ.MAX_SPECTATORS) {
          mqttPublish(topicGuest(msg.clientId), { type: 'reject', reason: 'spectator-full' });
          return;
        }
        var specName = String(msg.name || (existingSpec && existingSpec.name) || '觀戰者').slice(0, 10);
        if (!existingSpec) {
          existingSpec = { clientId: msg.clientId, name: specName,
            avatar: MJ.normalizeAvatarId(msg.avatar, MJ.defaultAvatarForName(specName)),
            connected: true, watchIdentity: 0, annSync: !!msg.annSync,
            annPauseMs: MJ.normalizeDiscardPauseMs(msg.discardPauseMs) };
          state.spectators.push(existingSpec);
          toast(specName + ' 進來觀戰了');
          sfx('pong');
        } else {
          existingSpec.connected = true; existingSpec.name = specName;
          existingSpec.annSync = !!msg.annSync;
          existingSpec.annPauseMs = MJ.normalizeDiscardPauseMs(msg.discardPauseMs);
          existingSpec.avatar = MJ.normalizeAvatarId(msg.avatar,
            existingSpec.avatar || MJ.defaultAvatarForName(specName));
        }
        state.guestLastSeen[msg.clientId] = Date.now();
        addAnnGateClient(msg.clientId, existingSpec.annSync);
        mqttPublish(topicGuest(msg.clientId), {
          type: 'welcome', spectator: true, watchIdentity: existingSpec.watchIdentity,
          roomCode: state.roomCode, roomName: state.roomName,
          annGate: annGateInfoForSeat(gameSeatOfIdentity(existingSpec.watchIdentity)),
          chatHistory: state.chatHistory.slice(-40)
        });
        if (state.game && state.dicePending) {
          broadcastLobby();
          var dp = dicePayloadFor(existingSpec.watchIdentity);
          dp.spectator = true; dp.watchIdentity = existingSpec.watchIdentity;
          mqttPublish(topicGuest(msg.clientId), dp);
        } else syncSpectatorBadges();
        return;
      }
      if (seat < 0) {
        // 新客人：遊戲已開始但還有電腦位置 -> 接管電腦位置上場（手牌/分數接著打）；
        // 電腦位置被接管完才不能上場（改觀戰）。已在房內重連走 seat>=0。
        seat = state.lobbySeats.findIndex(function (s) { return !s; });
        if (seat < 0) {
          mqttPublish(topicGuest(msg.clientId), { type: 'reject',
            reason: (state.game || state.dicePending || state.inMatch) ? 'started' : 'full' });
          return;
        }
        var name = String(msg.name || '客人').slice(0, 10);
        if (seat === 1 && !msg.name) name = '老婆';
        state.lobbySeats[seat] = { clientId: msg.clientId, name: name,
          avatar: MJ.normalizeAvatarId(msg.avatar, MJ.defaultAvatarForName(name)),
          connected: true, annSync: !!msg.annSync,
          annPauseMs: MJ.normalizeDiscardPauseMs(msg.discardPauseMs) };
        if (state.game) {
          var gpTake = state.game.players[gameSeatOfIdentity(seat)];
          gpTake.name = name; gpTake.avatar = state.lobbySeats[seat].avatar;
          gpTake.isAI = false; gpTake.autoplay = false; gpTake.away = false; gpTake.connected = true;
          lbSeatBecameHuman(gameSeatOfIdentity(seat), name, gpTake.avatar);
          toast(name + ' 接管電腦位置上場了');
        } else toast(name + ' 進房間了');
        sfx('pong');
      } else {
        state.lobbySeats[seat].connected = true;
        state.lobbySeats[seat].annSync = !!msg.annSync;
        state.lobbySeats[seat].annPauseMs = MJ.normalizeDiscardPauseMs(msg.discardPauseMs);
        var joinName = String(msg.name || state.lobbySeats[seat].name || '客人').slice(0, 10);
        if (seat === 1 && !msg.name) joinName = '老婆';
        state.lobbySeats[seat].name = joinName;
        state.lobbySeats[seat].avatar = MJ.normalizeAvatarId(msg.avatar,
          state.lobbySeats[seat].avatar || MJ.defaultAvatarForName(joinName));
        if (state.game) {
          var gp = state.game.players[gameSeatOfIdentity(seat)];
          gp.connected = true;
          // 已被房主轉成電腦的座位維持電腦名（張飛／關公／劉備），
          // 原玩家重連也不把名字改回真人，避免播報唸錯。
          if (!state.lobbySeats[seat].converted) {
            gp.name = joinName; gp.avatar = state.lobbySeats[seat].avatar;
          }
        }
      }
      state.guestLastSeen[msg.clientId] = Date.now();
      state.lobbySeats[seat].hv = !!msg.hv; // 新版手機才能接手當房主
      addAnnGateClient(msg.clientId, state.lobbySeats[seat].annSync);
      mqttPublish(topicGuest(msg.clientId), {
        type: 'welcome', seat: seat, roomCode: state.roomCode,
          annGate: annGateInfoForSeat(gameSeatOfIdentity(seat)),
        chatHistory: state.chatHistory.slice(-40)
      });
      broadcastLobby();
      if (state.game) {
        // 擲骰中重連：補送同一份座位打亂＋骰子結果；已開打：補送牌局畫面
        if (state.dicePending) mqttPublish(topicGuest(msg.clientId), dicePayloadFor(seat));
        else sendViewTo(seat);
        if (!state.dicePending) { afterStateChange(); pumpAI(); }
      }
    } else if (msg.type === 'watch') {
      // 觀戰者點頭像切換觀看對象：只改送該玩家的畫面
      var specW = findSpectator(msg.clientId);
      if (specW && MJ.spectatorWatchSeat(msg.watchIdentity, state.gameSeatOfIdentity) >= 0) {
        specW.watchIdentity = msg.watchIdentity;
        state.guestLastSeen[msg.clientId] = Date.now();
        syncSpectatorBadges(); // 所有人畫面小頭像立刻移到新觀看對象旁
      }
    } else if (msg.type === 'switch-role') {
      // 互換上場/觀戰：玩家開局後不能離座改觀戰；觀戰者開局後有電腦位置可接管上場
      if ((state.game || state.dicePending || state.inMatch) && msg.spectator) {
        mqttPublish(topicGuest(msg.clientId),
          { type: 'role-reject', text: '已經開始比賽了，不能離座改觀戰喔。' });
        return;
      }
      var seatR = seatOfClient(msg.clientId), specR = findSpectator(msg.clientId);
      if (msg.spectator && seatR > 0) {
        var moved = state.lobbySeats[seatR];
        state.lobbySeats[seatR] = null;
        state.spectators.push({ clientId: msg.clientId, name: moved.name,
          avatar: moved.avatar, connected: true, watchIdentity: 0,
          annSync: !!moved.annSync, annPauseMs: moved.annPauseMs });
        mqttPublish(topicGuest(msg.clientId), { type: 'welcome', spectator: true,
          watchIdentity: 0, roomCode: state.roomCode, roomName: state.roomName,
          annGate: annGateInfoForSeat(gameSeatOfIdentity(0)) });
        toast(moved.name + ' 改成觀戰了');
        broadcastLobby();
      } else if (!msg.spectator && specR) {
        // 對局中按「接管電腦上場」帶著看的那家身分：只接管那個電腦位置，
        // 那個位置已被真人接走就拒絕，不會跳去接管別家（20261219-54）。
        // 沒帶身分（大廳改上場）維持找第一個空位。
        var freeSeat;
        if (Number.isInteger(msg.takeoverIdentity) &&
            msg.takeoverIdentity >= 0 && msg.takeoverIdentity <= 3) {
          freeSeat = msg.takeoverIdentity;
          var watchedPlayer = state.game ?
            state.game.players[gameSeatOfIdentity(freeSeat)] : null;
          if (state.lobbySeats[freeSeat] || (watchedPlayer && !watchedPlayer.isAI)) {
            mqttPublish(topicGuest(msg.clientId),
              { type: 'role-reject', text: '你看的那個位置已經有人了，先繼續觀戰吧。' });
            return;
          }
        } else {
          freeSeat = state.lobbySeats.findIndex(function (x) { return !x; });
          if (freeSeat < 0) {
            mqttPublish(topicGuest(msg.clientId),
              { type: 'role-reject', text: '電腦位置都被接管了，先繼續觀戰吧。' });
            return;
          }
        }
        state.spectators = state.spectators.filter(function (x) { return x.clientId !== msg.clientId; });
        state.lobbySeats[freeSeat] = { clientId: msg.clientId, name: specR.name,
          avatar: specR.avatar, connected: true, annSync: !!specR.annSync,
          annPauseMs: specR.annPauseMs };
        if (state.game) {
          var gpSpec = state.game.players[gameSeatOfIdentity(freeSeat)];
          gpSpec.name = specR.name; gpSpec.avatar = specR.avatar;
          gpSpec.isAI = false; gpSpec.autoplay = false; gpSpec.away = false; gpSpec.connected = true;
          lbSeatBecameHuman(gameSeatOfIdentity(freeSeat), specR.name, gpSpec.avatar);
        }
        addAnnGateClient(msg.clientId, specR.annSync);
        mqttPublish(topicGuest(msg.clientId), { type: 'welcome', seat: freeSeat,
          roomCode: state.roomCode, roomName: state.roomName,
          annGate: annGateInfoForSeat(gameSeatOfIdentity(freeSeat)) });
        toast(specR.name + (state.game ? ' 接管電腦位置上場了' : ' 上場玩了'));
        broadcastLobby();
        if (state.game) {
          if (state.dicePending) mqttPublish(topicGuest(msg.clientId), dicePayloadFor(freeSeat));
          else { sendViewTo(freeSeat); afterStateChange(); pumpAI(); }
        }
      }
    } else if (msg.type === 'ann-status') {
      recordAnnStatus(msg.clientId, msg);
    } else if (msg.type === 'ping') {
      state.guestLastSeen[msg.clientId] = Date.now();
      var s2 = seatOfClient(msg.clientId);
      if (s2 > 0 && !state.lobbySeats[s2].connected) {
        state.lobbySeats[s2].connected = true;
        if (state.game) { state.game.players[gameSeatOfIdentity(s2)].connected = true; afterStateChange(); }
        broadcastLobby();
      }
      var specP = findSpectator(msg.clientId);
      if (specP && !specP.connected) { specP.connected = true; broadcastLobby(); }
      if (msg.annGateId) recordAnnStatus(msg.clientId, {
        gateId: msg.annGateId, busy: msg.annBusy,
        remainingMs: msg.annRemainingMs, speed: msg.annSpeed,
        discardPauseMs: msg.annDiscardPauseMs, behind: msg.annBehind
      });
      mqttPublish(topicGuest(msg.clientId),
        { type: 'pong', seq: state.viewSeq, on: state.game && !state.dicePending ? 1 : undefined,
          annGate: annGateInfoForSeat(gameSeatOfIdentity(seatOfClient(msg.clientId))) }, 0);
    } else if (msg.type === 'resync') {
      var s7 = seatOfClient(msg.clientId);
      if (s7 > 0 && state.game && !state.dicePending) sendViewTo(s7);
      var specS = findSpectator(msg.clientId);
      if (specS && state.game && !state.dicePending) sendViewToSpectator(specS);
    } else if (msg.type === 'action') {
      var s3 = seatOfClient(msg.clientId);
      if (s3 <= 0 || !state.game) return;
      // 客人沒收到確認會重送同一 id：去重，只回 ack，不會打兩次
      var dedupeKey = msg.id ? msg.clientId + ':' + msg.id : null;
      if (dedupeKey && state.processedActions[dedupeKey]) {
        mqttPublish(topicGuest(msg.clientId),
          { type: 'ack', id: msg.id, ok: state.processedActions[dedupeKey].ok }, 0);
        return;
      }
      var okAct = false;
      // 代打中的座位由房主端 AI 操作，忽略客人端手動動作避免衝突
      if (!state.lobbySeats[s3].converted &&
          !state.game.players[gameSeatOfIdentity(s3)].autoplay)
        okAct = applyAction(gameSeatOfIdentity(s3), msg.action || {}, s3, msg.id);
      if (dedupeKey) {
        state.processedActions[dedupeKey] = { ok: okAct, at: Date.now() };
        var keys = Object.keys(state.processedActions);
        if (keys.length > 200) keys.slice(0, keys.length - 200)
          .forEach(function (k) { delete state.processedActions[k]; });
      }
      if (!okAct) {
        // 動作沒成立（例如畫面已過期）：回 ack 並補送正確畫面，還原樂觀更新
        mqttPublish(topicGuest(msg.clientId),
          { type: 'ack', id: msg.id, ok: false,
            annGate: annGateInfoForSeat(gameSeatOfIdentity(s3)) }, 0);
        if (!state.dicePending) sendViewTo(s3);
      }
    } else if (msg.type === 'autoplay') {
      // 客人開關代打：房主端設定該座位，view 同步給所有人（名牌顯示代打中）
      var s6 = seatOfClient(msg.clientId);
      if (s6 > 0 && state.game && !state.lobbySeats[s6].converted) {
        var gseat = gameSeatOfIdentity(s6);
        if (!!state.game.players[gseat].autoplay === !!msg.on) sendViewTo(s6); // 補送的：已經是了，回他一聲就好
        else if (state.game.setAutoplay(gseat, !!msg.on)) {
          toast(state.game.players[gseat].name + (msg.on ? ' 開啟代打' : ' 取消代打，自己打了'));
          afterStateChange();
          pumpAI();
        }
      }
    } else if (msg.type === 'chat') {
      var s4 = seatOfClient(msg.clientId);
      var specC = s4 < 0 ? findSpectator(msg.clientId) : null;
      if (s4 < 0 && !specC) return;
      var sticker = stickerById(msg.sticker);
      var text = sticker ? sticker.label : String(msg.text || '').trim().slice(0, 80);
      if (!text) return;
      var chatMsg = specC
        ? { seat: -1, spectator: true, name: specC.name, avatar: specC.avatar,
            sticker: sticker ? sticker.id : null, emoji: sticker ? sticker.emoji : null,
            text: text, ts: Date.now() }
        : { seat: state.game ? gameSeatOfIdentity(s4) : s4,
            name: state.lobbySeats[s4].name, avatar: state.lobbySeats[s4].avatar,
            sticker: sticker ? sticker.id : null, emoji: sticker ? sticker.emoji : null,
            text: text, ts: Date.now() };
      if (msg.id) { chatMsg.id = String(msg.id).slice(0, 80); if (!state.game) chatMsg.seat = -2; }
      if (!chatSeen(chatMsg.id)) appendChat(chatMsg);
      relayChat(chatMsg, msg.clientId);
    } else if (msg.type === 'leave') {
      closeVoicePeer(msg.clientId);
      removeAnnGateClient(msg.clientId);
      var s5 = seatOfClient(msg.clientId);
      if (s5 > 0) {
        if (!state.game) { state.lobbySeats[s5] = null; broadcastLobby(); }
        else if (state.game.phase === 'over' || state.game.phase === 'matchOver') {
          // 結算時離開：座位直接換電腦，下一局才不會停在他那邊等；
          // 位置空出來，他或別人之後可以再進來接管電腦上場。
          convertSeatToAI(gameSeatOfIdentity(s5));
          state.lobbySeats[s5] = null;
          broadcastLobby(); publishHallRoomAd();
        } else {
          state.lobbySeats[s5].connected = false; state.lobbySeats[s5].left = true;
          state.game.players[gameSeatOfIdentity(s5)].connected = false;
          afterStateChange();
        }
      }
      var specL = findSpectator(msg.clientId);
      if (specL) {
        if (!state.game) {
          state.spectators = state.spectators.filter(function (x) { return x.clientId !== msg.clientId; });
        } else specL.connected = false;
        syncSpectatorBadges();
      }
    }
  }
  /* ---------- 有人跳出畫面：大字倒數、電腦代打、換房主 ----------
     玩家離開約 15 秒由電腦先代打，回來立刻換回本人。
     房主不見滿 60 秒由下一位上場的家人接手，同一局接著打；時間、輪到誰、畫面的框跟其他遊戲共用（heirWatch、waitBox）；
     房主固定是身分 0，所以接手時新舊房主「對調身分」，牌桌座位不動。
     hostEpoch 每換一次房主加 1，舊房主醒來送出的舊畫面大家都不理。 */
  var AWAY_HINT_MS = 7000, AWAY_AUTO_MS = 15000, HOST_LOST_MS = 15000, heirs = heirWatch(), hostBox = boxOwner();
  function resetAway() {
    hostEar.reset(); guestEar.reset(); hostBox.reset(); heirs = heirWatch();
    state.hostEpoch = 0; state.hostCid = null; state.hostBackup = null;
    state.hiddenAt = {}; state.selfHiddenAt = document.hidden ? Date.now() : 0;
    state.awayList = []; state.awaySig = ''; state.awaySentAt = 0; state.claimAt = 0;
    state.hostBgAt = 0; state.hostGoneAt = 0; state.echoAt = 0; state.hostHoldUntil = 0;
    state.awayTickAt = Date.now(); state.hostTickAt = Date.now();
    renderAwayBanner();
  }
  function startAwayWatch() {
    clearInterval(state.awayTimer);
    state.awayTimer = setInterval(awayTick, 1000);
  }
  function stopAwayWatch() { clearInterval(state.awayTimer); resetAway(); }
  function awayTick() {
    var th = $('mj-think'); if (th && state.thinkKeyMj) th.textContent = '已等 ' + thinkSecs(state.thinkKeyMj) + ' 秒';
    if (state.mode === 'host') hostAwayTick();
    else if (state.mode === 'guest') guestAwayTick();
    renderAwayBanner();
  }
  function inWaitingLobby() { return state.mode === 'host' && !state.game && !state.inMatch; }
  // 等待房間、擲骰子、打牌中、結算：房主離開都能交給別人
  function canHandOver() {
    return state.mode === 'host' && (inWaitingLobby() || matchRunning() || !!(state.game && state.dicePending));
  }
  function matchRunning() {
    return !!(state.game && state.inMatch && !state.dicePending && state.game.phase !== 'idle');
  }
  // 我自己剛睡醒或斷線：不能把別人當成離開，全部重新計時。回傳 false＝這次先不要判斷
  function hostClockOk() {
    var now = Date.now(), gap = now - (state.hostTickAt || now);
    state.hostTickAt = now;
    var up = state.mqtt && state.mqtt.connected;
    if (up && gap <= 5000) return true;
    state.lobbySeats.concat(state.spectators).forEach(function (s) {
      if (s && s.clientId) state.guestLastSeen[s.clientId] = now;
    });
    if (gap > 20000) state.hostHoldUntil = now + 2500; // 先問有沒有人接手，再讓電腦動作
    claimHost();
    return false;
  }
  function claimHost() {
    state.claimAt = Date.now();
    if (state.mode === 'host') mqttPublish(topicToHost(), { type: 'host-claim',
      clientId: state.clientId, epoch: state.hostEpoch }, 0);
  }
  function onHostClaim(msg) {
    if (msg.clientId === state.clientId) { hostEar.heard(); return; }
    var e = msg.epoch || 0;
    if (e < state.hostEpoch || (e === state.hostEpoch && msg.clientId > state.clientId)) { claimHost(); return; }
    // 我離開時已經有人接手：退回一般玩家，重新加入拿回自己的牌
    var token = state.token, code = state.roomCode, room = state.roomName, boss = state.lobbySeats.filter(function (s) { return s && s.clientId === msg.clientId; })[0];
    clearTimeout(state.aiTimer); clearTimeout(state.autoplayNextTimer); clearTimeout(state.annGateTimer);
    stopRoomCodeChannel();
    $('settle-overlay').classList.add('hidden');
    state.game = null; state.dicePending = false; state.pendingNextHand = false;
    startGuest(token, code, false, room);
    state.hostEpoch = e; state.hostCid = msg.clientId;
    toast('你剛剛斷線了，現在換 ' + (boss ? boss.name : '家人') + ' 當房主');
  }
  /* 房主每 4 秒報一次「我是房主」，自己也會收到；收不到就是我聽不見大家，不能當成大家離開 */
  var hostEar = roomEar(function () { heardAgain(); }), guestEar = roomEar(function () { mqttPublish(topicToHost(), { type: 'resync', clientId: state.clientId }); });
  function heardAgain() {
    var now = Date.now();
    state.lobbySeats.concat(state.spectators).forEach(function (s) { if (s && s.clientId) state.guestLastSeen[s.clientId] = now; });
  }
  function hostAwayTick() {
    if (!hostBox.meLost(Date.now(), state.lobbySeats.concat(state.spectators).some(function (s) { return s && s.clientId !== state.clientId && s.connected !== false && !s.left && !s.converted; }), hostEar, leaveToHome)) hostBox.set(null);
    if (!hostClockOk()) { hostEar.reset(); return; }
    var now = Date.now(), list = [], changed = false;
    if (now - state.claimAt > 4000) hostEar.ask(now, claimHost);
    if (hostEar.bad()) { heardAgain(); return; }
    if (matchRunning()) {
      var playing = ['discard', 'claim', 'robkong'].indexOf(state.game.phase) >= 0;
      state.lobbySeats.forEach(function (s, identity) {
        var seat = gameSeatOfIdentity(identity), p = state.game.players[seat];
        if (!s || s.converted || !p || p.isAI) return;
        var since = 0, seen = state.guestLastSeen[s.clientId] || 0;
        if (identity === 0) since = document.hidden ? (state.selfHiddenAt || now) : 0;
        else if (s.left) since = now - AWAY_AUTO_MS;
        else {
          since = state.hiddenAt[s.clientId] || 0;
          if (now - seen > AWAY_HINT_MS) since = since ? Math.min(since, seen) : seen;
        }
        var away = !!since && now - since >= AWAY_AUTO_MS;
        if (away !== !!p.away) {
          p.away = away; changed = true;
          toast(p.name + (away ? ' 離開了，電腦先幫忙打' : ' 回來了，換自己打'));
        }
        if (since && !away && playing && !p.autoplay)
          list.push({ seat: seat, name: p.name, ms: AWAY_AUTO_MS - (now - since) });
      });
    }
    setAwayList(list);
    var sig = list.map(function (x) { return x.seat; }).join();
    if (sig !== state.awaySig || (sig && now - state.awaySentAt > 4000)) {
      state.awaySig = sig; state.awaySentAt = now;
      toAllGuests({ type: 'away', list: list });
    }
    if (changed) { afterStateChange(); pumpAI(); }
  }
  function toAllGuests(msg) {
    state.lobbySeats.forEach(function (s, i) {
      if (s && i !== 0) mqttPublish(topicGuest(s.clientId), msg, 0);
    });
    state.spectators.forEach(function (x) { mqttPublish(topicGuest(x.clientId), msg, 0); });
  }
  function setAwayList(list) {
    var now = Date.now();
    state.awayList = (list || []).map(function (x) {
      return { seat: x.seat, name: String(x.name || '家人').slice(0, 10), until: now + (Number(x.ms) || 0) };
    });
  }
  // 房主端：客人有動靜（不是在背景）就算回來，馬上把牌交還給他
  function guestIsBack(clientId, hidden) {
    state.guestLastSeen[clientId] = Date.now();
    if (hidden) { if (!state.hiddenAt[clientId]) state.hiddenAt[clientId] = Date.now(); return; }
    delete state.hiddenAt[clientId];
    var i = seatOfClient(clientId);
    if (i <= 0) return;
    state.lobbySeats[i].left = false;
    var p = state.game && state.game.players[gameSeatOfIdentity(i)];
    if (p && p.away) {
      p.away = false; toast(p.name + ' 回來了，換自己打');
      afterStateChange(); pumpAI();
    }
  }
  function tellHidden(hidden) { // 自己切到桌面／回來：趁還沒被手機暫停，先告訴大家
    state.selfHiddenAt = hidden ? Date.now() : 0;
    if (state.mode === 'guest')
      mqttPublish(topicToHost(), { type: 'bg', clientId: state.clientId, on: hidden }, 0);
    else if (state.mode === 'host') {
      if (matchRunning()) toAllGuests({ type: 'host-bg', on: hidden });
      if (!hidden) claimHost();
    }
    if (!hidden) awayTick();
  }
  /* ----- 換房主 ----- */
  function roomBackup() {
    return JSON.parse(JSON.stringify({ hostId: state.clientId, lobbySeats: state.lobbySeats,
      spectators: state.spectators, game: state.game || null, dice: !!state.dicePending,
      identityOfGameSeat: state.identityOfGameSeat, gameSeatOfIdentity: state.gameSeatOfIdentity,
      matchId: state.matchId, lbSeatPlayers: state.lbSeatPlayers || null,
      lbHandSeq: state.lbHandSeq || 0, lbHandScored: state.lbHandScored || {},
      roomRounds: state.roomRounds, roomAiLevel: state.roomAiLevel, roomMoney: state.roomMoney,
      voiceQuality: state.roomVoiceQuality, roomCode: state.roomCode,
      roomCodeReady: !!state.roomCodeReady, roomName: state.roomName, viewSeq: state.viewSeq,
      nextReady: state.nextReady || {} }));
  }
  function handOffHost() { // 房主自己離開：直接交給下一位，交得出去回傳 true
    if (!canHandOver()) return false;
    var snap = roomBackup(), all = MJ.hostHeirs(snap.lobbySeats, snap.hostId), now = Date.now();
    var heir = all.filter(function (id) { return now - (state.guestLastSeen[id] || 0) < 10000; })[0] || (hostBox.lostAt() ? all[0] : ''); // 要最近還有聲音的人；我自己斷線時分不出來，就給第一個
    if (!heir) return false;
    return mqttPublish(topicGuest(heir), { type: 'handoff', epoch: state.hostEpoch + 1, snap: snap });
  }
  function guestAwayTick() {
    var now = Date.now(), slept = now - (state.awayTickAt || now) > 5000;
    state.awayTickAt = now;
    var up = state.mqtt && state.mqtt.connected;
    var mine = !slept && hostBox.meLost(now, state.inMatch || state.hostBackup || state.guestWelcomed, guestEar, leaveToHome);
    if (!mine && !state.hostGoneAt) hostBox.set(null);
    // 自己在背景、剛醒來或自己斷線：不能怪房主，重新計時
    if (slept || !up || document.hidden) { state.lastHostSeen = now; state.hostBgAt = 0; state.hostGoneAt = 0; guestEar.reset(); return; }
    var silent = now - state.lastHostSeen;
    // 寄一封給自己：收得到才證明是房主不在，不是自己的網路壞了
    if (silent > 4000 && now - (state.echoAskAt || 0) > 1900) { state.echoAskAt = now; guestEar.ask(now, function () { mqttPublish(topicGuest(state.clientId), { type: 'echo' }, 0); }); }
    if (!state.inMatch && !state.hostBackup) { state.hostBgAt = 0; state.hostGoneAt = 0; return; }
    var since = state.hostBgAt || (silent > AWAY_HINT_MS ? state.lastHostSeen : 0);
    var netOk = silent < 6000 || now - state.echoAt < 6000;
    state.hostGoneAt = since && netOk ? since : 0;
    if (!state.hostGoneAt || now - since <= HOST_LOST_MS) { heirs.calm(); if (!mine) hostBox.set(null); return; }
    var bak = state.hostBackup, seats = (bak ? bak.lobbySeats.concat(bak.spectators || []) : state.lobbySeats.concat(state.spectators)).filter(function (s) { return s && s.clientId && !s.converted && !s.left; });
    var host = state.lobbySeats[0] || {}, order = bak && !state.spectator ? MJ.hostHeirs(bak.lobbySeats, bak.hostId) // 觀戰的人沒有備份，不能接手，只看得到換誰
      : state.lobbySeats.filter(function (s, i) { return i && s && s.connected; }).map(function (s) { return s.clientId; });
    hostBox.keep();
    if (heirs.tick({ quiet: now - since, order: order, host: { id: bak ? bak.hostId : host.clientId, name: host.name || '房主' }, leave: leaveToHome,
      seats: seats.map(function (s) { return { id: s.clientId, name: s.name, on: s.connected !== false }; }),
      say: function () { mqttPublish(topicGuest('all'), { type: 'here', id: state.clientId }, 0); } })) becomeHost(bak, state.hostEpoch + 1, false);
  }
  function becomeHost(snap, epoch, left) {
    var swapped = snap && MJ.swapHostIdentity(snap, state.clientId);
    if (!swapped || state.mode !== 'guest') return;
    var now = Date.now(), old = swapped.lobbySeats[swapped.oldHostIdentity], quiet = {}; // quiet：房主不見時也一直沒聲音的人，不用再等一次
    if (!left) swapped.lobbySeats.concat(swapped.spectators || []).forEach(function (s) { if (s && s.clientId !== state.clientId && !heirs.fresh(s.clientId, now)) quiet[s.clientId] = 1; });
    clearInterval(state.pingTimer); clearInterval(state.annStatusTimer); state.annStatusTimer = null;
    clearTimeout(state.clientAnnGateTimer); state.clientAnnGate = null;
    clearPendingAction(); state.pendingOwnDiscardAnnounce = null; hideConnecting();
    var lastSeq = Math.max(state.lastViewSeq, swapped.viewSeq || 0);
    resetAway();
    state.mode = 'host'; state.hostEpoch = epoch; state.hostCid = state.clientId;
    state.spectator = false; state.watchIdentity = 0; // 能接手的一定在桌上打牌；「換你上場」的消息剛好漏收時，不改會一直以為在觀戰、整桌卡住
    state.lobbySeats = swapped.lobbySeats; state.spectators = swapped.spectators || [];
    state.identityOfGameSeat = swapped.identityOfGameSeat;
    state.gameSeatOfIdentity = swapped.gameSeatOfIdentity;
    state.mySeat = state.gameSeatOfIdentity[0];
    state.guestLastSeen = {}; state.processedActions = {};
    state.lobbySeats.concat(state.spectators).forEach(function (s) {
      if (s && s.clientId) state.guestLastSeen[s.clientId] = quiet[s.clientId] ? now - AWAY_AUTO_MS : now;
    });
    state.matchId = swapped.matchId; state.lbSeatPlayers = swapped.lbSeatPlayers;
    state.lbHandSeq = swapped.lbHandSeq; state.lbHandScored = swapped.lbHandScored;
    state.roomRounds = MJ.normalizeRoundsTotal(swapped.roomRounds);
    state.roomAiLevel = MJ.normalizeAiLevel(swapped.roomAiLevel);
    state.roomMoney = swapped.roomMoney;
    if (swapped.voiceQuality) state.roomVoiceQuality = swapped.voiceQuality;
    state.roomCode = swapped.roomCode; state.roomCodeReady = swapped.roomCodeReady;
    state.roomName = swapped.roomName; state.viewSeq = lastSeq + 1;
    if (!swapped.game) { becomeLobbyHost(old, swapped.oldHostIdentity, left); return; }
    var g = new MJ.Game({ players: swapped.game.players, roundsTotal: swapped.game.roundsTotal,
      aiLevel: swapped.game.aiLevel, money: swapped.game.money });
    Object.assign(g, swapped.game); // 亂數函數不在備份裡，保留新建的
    state.game = g; state.lbLastScoredSettlement = g.settlement || null;
    var me = g.players[state.mySeat];
    me.away = false; me.connected = true; state.lobbySeats[0].connected = true; state.lobbySeats[0].left = false;
    var wish = mjWish.take(); if (wish !== null) me.autoplay = wish;
    state.myAutoplay = !!me.autoplay;
    if (old) {
      var oldSeat = state.gameSeatOfIdentity[swapped.oldHostIdentity];
      old.connected = false; old.left = true; // 醒來重新加入時會清掉
      g.players[oldSeat].connected = false; g.players[oldSeat].away = true;
    }
    state.dicePending = false; state.inMatch = true;
    clearReady(); state.nextReady = swapped.nextReady || {}; // 已經按好的不用重按
    if (old) delete state.nextReady[old.clientId];
    state.pendingFirstHand = false; state.pendingNextHand = false; state.pendingRematch = false;
    $('host-tools').classList.remove('hidden'); $('guest-wait-note').classList.add('hidden');
    if (left && old && (g.phase === 'over' || g.phase === 'matchOver')) { // 結算時離開：和一般玩家一樣，座位換電腦
      convertSeatToAI(state.gameSeatOfIdentity[swapped.oldHostIdentity]);
      state.lobbySeats[swapped.oldHostIdentity] = null;
    }
    createAnnGate();
    startHostWatchdog(); startAwayWatch();
    if (swapped.dice) { state.dicePending = true; startFirstHand(); } // 擲骰子時換人：骰子結果照舊，直接發牌
    else afterStateChange(); // 先更新自己的畫面，再接上房主的頻道
    ensureSubscriptions(); connectHostMain(); broadcastLobby(); claimHost();
    pumpAI(); publishHallPresence(); publishHallRoomAd();
    toast((old ? old.name : '房主') + (left ? ' 離開了' : ' 斷線了') + '，現在換你當房主，牌局繼續');
  }
  function becomeLobbyHost(old, oldIdentity, left) { // 還在等待房間就換房主
    state.game = null; state.view = null; state.dicePending = false; state.inMatch = false;
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3]; state.mySeat = 0;
    state.lobbySeats[0].connected = true; state.lobbySeats[0].left = false;
    if (left) state.lobbySeats[oldIdentity] = null; // 位子空出來
    else if (old) old.connected = false;
    clearReady();
    $('host-tools').classList.remove('hidden'); $('guest-wait-note').classList.add('hidden');
    $('lobby-title').textContent = state.roomName;
    if ($('room-name-input')) $('room-name-input').value = state.roomName;
    $('invite-link').value = inviteLink();
    if (state.roomCodeReady) { $('room-code').textContent = state.roomCode; $('room-code-status').textContent = '輸入這 4 碼就能進來，也可以傳邀請連結'; }
    renderLobby(); startHostWatchdog(); startAwayWatch();
    ensureSubscriptions(); connectHostMain(); broadcastLobby(); claimHost();
    publishHallPresence(); publishHallRoomAd();
    toast((old ? old.name : '房主') + (left ? ' 離開了' : ' 斷線了') + '，現在換你當房主，人到齊就能開始');
  }
  /* ----- 其他人離開：浮在牌桌空位上的倒數（不擋按鈕，牌局還在打） ----- */
  function awayBannerInfo() {
    var now = Date.now();
    var x = state.awayList && state.awayList.filter(function (a) {
      return a.until > now && (state.spectator || a.seat !== state.mySeat);
    }).sort(function (a, b) { return a.until - b.until; })[0];
    if (!x || (state.mode !== 'host' && state.mode !== 'guest') || !state.inMatch) return null;
    return { title: x.name + ' 離開了', num: Math.ceil((x.until - now) / 1000), sub: '秒後電腦代打' };
  }
  function renderAwayBanner() {
    var el = $('away-banner'); if (!el) return;
    var info = state.screen === 'game' && !hostBox.on() ? awayBannerInfo() : null;
    el.classList.toggle('hidden', !info);
    if (!info) return;
    $('away-title').textContent = info.title;
    $('away-num').textContent = info.num; $('away-num').classList.toggle('hidden', info.num === '');
    $('away-sub').textContent = info.sub;
    placeAwayBanner(el);
  }
  /* 倒數不能蓋住棄牌：放在牌桌正中央、四家棄牌圍起來的空位。 */
  function placeAwayBanner(el) {
    var box = function (id) { var e = $(id); return e ? e.getBoundingClientRect() : null; };
    var table = box('table'), st = el.style;
    if (!table || !table.width) return;
    el.classList.remove('is-strip', 'is-line');
    var badge = box('center-badge'), last = box('last-discard'), cx = badge.left + badge.width / 2;
    var L = table.left, R = table.right;
    document.querySelectorAll('#pool-left .tile').forEach(function (t) { L = Math.max(L, t.getBoundingClientRect().right); });
    document.querySelectorAll('#pool-right .tile').forEach(function (t) { R = Math.min(R, t.getBoundingClientRect().left); });
    var w = Math.min(170, 2 * Math.min(cx - L, R - cx) - 6), T = table.top, B = table.bottom;
    document.querySelectorAll('#pool-top .tile').forEach(function (t) { T = Math.max(T, t.getBoundingClientRect().bottom); });
    document.querySelectorAll('#pool-bottom .tile').forEach(function (t) { B = Math.min(B, t.getBoundingClientRect().top); });
    if (last && last.height) B = Math.min(B, last.top);
    var tall = window.innerHeight > window.innerWidth;
    if (w < (tall ? 92 : 108) || B - T < 100) { // 中央沒空位：改放牌桌下緣和手牌中間的空白
      var tile = document.querySelector('#hand .tile'), plate = box('own-plate');
      var hy = tile ? tile.getBoundingClientRect().top : window.innerHeight - 70;
      var x0 = (plate && plate.width ? plate.right : table.left) + 8, x1 = window.innerWidth - 8;
      var btnBottom = 0;
      document.querySelectorAll('#action-bar button').forEach(function (b) {
        var r = b.getBoundingClientRect(); if (!r.width) return;
        if (!tall) x1 = Math.min(x1, r.left - 6);
        btnBottom = Math.max(btnBottom, r.bottom);
      });
      if (tall) { // 直拿：整條橫的；有按鈕時擠在按鈕和手牌中間，縮成一行
        var y0 = Math.max(table.bottom + 3, btnBottom + 3), hh = Math.max(32, Math.min(84, hy - 3 - y0));
        el.classList.add(hh < 50 ? 'is-line' : 'is-strip');
        st.left = '50%'; st.width = Math.min(320, window.innerWidth - 16) + 'px';
        st.top = Math.min(y0, hy - 1 - hh) + 'px'; st.height = hh + 'px';
        st.setProperty('--away-num', Math.round(Math.min(72, hh * 0.86)) + 'px');
        return;
      }
      var sw = Math.min(300, x1 - x0), sh = Math.max(50, Math.min(84, hy - table.bottom - 4));
      el.classList.add('is-strip');
      st.left = (x0 + sw / 2) + 'px'; st.width = sw + 'px'; st.height = sh + 'px';
      st.top = (hy - 2 - sh) + 'px'; st.setProperty('--away-num', Math.round(sh * 0.86) + 'px');
      return;
    }
    var h = Math.min(128, B - T - 4), mid = badge.top + badge.height / 2;
    var y = Math.max(T + 2, Math.min(B - 2 - h, mid - h / 2));
    st.left = cx + 'px'; st.width = Math.max(84, w) + 'px'; st.top = y + 'px'; st.height = Math.max(70, h) + 'px';
    st.setProperty('--away-num', Math.round(Math.min(66, Math.max(34, h * 0.5))) + 'px');
  }
  function startHostWatchdog() {
    clearInterval(state.pingTimer);
    state.pingTimer = setInterval(function () {
      if (state.mode !== 'host' || !hostClockOk()) return;
      var now = Date.now(), changed = false;
      state.lobbySeats.forEach(function (s, identity) {
        if (s && identity !== 0 && s.connected && now - (state.guestLastSeen[s.clientId] || 0) > 14000) {
          s.connected = false; changed = true;
          closeVoicePeer(s.clientId); removeAnnGateClient(s.clientId);
          if (state.game) state.game.players[gameSeatOfIdentity(identity)].connected = false;
          if (!matchRunning()) toast(s.name + ' 好像離線了');
        }
      });
      state.spectators.forEach(function (x) {
        if (x.connected && now - (state.guestLastSeen[x.clientId] || 0) > 14000) {
          x.connected = false; changed = true;
          closeVoicePeer(x.clientId); removeAnnGateClient(x.clientId);
          toast('觀戰者 ' + x.name + ' 好像離線了');
        }
      });
      if (changed) { broadcastLobby(); if (state.game) afterStateChange(); }
    }, 4000);
  }
  function hostStartMatch() {
    var money = readMoneySettings('lobby-', true);
    if (!money.ok) { toast(money.error); return; }
    state.roomMoney = saveMoneySettings(money);
    broadcastLobby();
    var playersByIdentity = state.lobbySeats.map(function (s, i) {
      return s ? { name: s.name, isAI: false, avatar: s.avatar }
               : { name: AI_NAMES[i - 1] || 'AI', isAI: true, avatar: AI_AVATARS[i - 1] };
    });
    var connectedByIdentity = state.lobbySeats.map(function (s) { return s ? s.connected : true; });
    resetAnnouncer();
    beginMatch(playersByIdentity, state.roomRounds, connectedByIdentity, state.roomMoney, state.roomAiLevel);
    publishHallRoomAd(); publishHallPresence();
    toast('座位打亂了，先擲骰決定莊家');
  }

  function showJoinError(text) {
    $('join-box').classList.remove('hidden');
    var el = $('join-error');
    el.textContent = text;
    el.classList.remove('hidden');
    toast(text);
  }
  function hideJoinError() { $('join-error').classList.add('hidden'); }
  function showJoinSearching(code) {
    $('join-searching-text').textContent = '正在找房間…';
    $('join-searching-sub').textContent = '房號 ' + code + '，找到了會自己進去，請等一下下';
    $('join-searching').classList.remove('hidden');
    $('join-searching').scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function hideJoinSearching() { $('join-searching').classList.add('hidden'); }
  function cancelJoinSearch() {
    if (state.joinSearch) { var s = state.joinSearch; state.joinSearch = null; s.cancel(); }
  }
  /* 輸入 4 碼房號加入：往房號頻道發加入請求並重試等房主回覆（最長約
     18 秒，房主剛開房還沒準備好也等得到），拿到 token 後與邀請連結
     完全相同的流程。 */
  function joinByRoomCode() {
    var code = MJ.normalizeRoomCode($('join-code').value);
    if (!code) {
      showJoinError('房號要打 4 個數字喔（例如 1234），請再確認一次。');
      $('join-code').focus();
      return;
    }
    if (state.joinSearch) return; // 正在找了，不要重複按
    hideJoinError();
    ensureAudio();
    var btn = $('btn-join-code');
    btn.disabled = true; btn.textContent = '正在找房間…';
    showJoinSearching(code);
    var wantSpectator = state.joinAsSpectator;
    var cancel = requestRoomCodeJoin(code, 18000, function (reply, err) {
      state.joinSearch = null;
      btn.disabled = false; updateJoinRoleUI();
      hideJoinSearching();
      if (err === 'cancelled' || state.mode) return; // 已取消/已用其他方式進房
      if (err === 'no-mqtt') {
        showJoinError('連線元件載入失敗，請檢查網路後重新整理再試。');
        return;
      }
      if (!reply) {
        showJoinError('找不到房號 ' + code + ' 的房間。請確認數字有沒有打錯，或請房主看一下房號再告訴你；房主關掉頁面房間也會結束喔。');
      } else if (reply.status === 'started') {
        showJoinError('房號 ' + code + ' 的房間已經開始比賽了，不能中途上場。改選「👀 觀戰」就能進去看喔。');
      } else if (reply.status === 'full') {
        showJoinError('房號 ' + code + ' 的房間座位滿了。改選「👀 觀戰」就能進去看喔。');
      } else if (reply.status === 'spectator-full') {
        showJoinError('房號 ' + code + ' 的房間觀戰的人太多了，請等一下再試。');
      } else if (reply.status === 'ok' && reply.token) {
        startGuest(reply.token, code, wantSpectator);
      } else {
        showJoinError('找不到房號 ' + code + ' 的房間。請確認數字有沒有打錯，或請房主看一下房號再告訴你。');
      }
    }, wantSpectator);
    state.joinSearch = { code: code, cancel: cancel };
  }
  function parseInvite(text) {
    try {
      var u = new URL(text.trim());
      var k = u.searchParams.get('k'), room = u.searchParams.get('room');
      if (k) return { token: k, roomCode: room || '' };
    } catch (e) {}
    var m = String(text).match(/[?&]k=([0-9a-f]+)/i);
    return m ? { token: m[1], roomCode: '' } : null;
  }
  function startGuest(token, roomCode, spectator, roomName) {
    ensureAudio();
    HALL.keepOwnName();
    var name = currentName('');
    if (!name) name = spectator ? '觀戰者' : '老婆'; // 姓名頁輸入的名字照用（含「主人」），不擅自改名
    saveNickname(name); syncNameInputs(name);
    state.roomName = roomName || '';
    resetAnnouncer();
    state.mode = 'guest'; state.token = token; state.roomCode = roomCode;
    state.annGate = null; state.clientAnnGate = null; state.hostDiscardPauseMs = null; refreshDiscardPause(); state.annStatusSig = '';
    state.pendingOwnDiscardAnnounce = null;
    state.spectator = !!spectator; state.spectatorTest = false; state.watchIdentity = 0; state.spectators = []; state.layoutTest = false;
    state.lastViewSeq = -1; clearPendingAction(); hideConnecting();
    state.inMatch = false; state.view = null; state.guestWelcomed = false;
    // 記住這間房：之後用房號重連時，已開局/已滿不擋已在房內的人
    try { localStorage.setItem('catmj-last-room', JSON.stringify({ token: token, roomCode: roomCode })); } catch (e) {}
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.chatHistory = []; $('chat-history').innerHTML = '';
    showScreen('lobby');
    $('host-tools').classList.add('hidden');
    $('lobby-money-host').classList.add('hidden');
    $('lobby-voice-host').classList.add('hidden');
    $('lobby-match-host').classList.add('hidden');
    updateLobbyVoiceUI();
    $('guest-wait-note').classList.remove('hidden');
    $('guest-wait-note').textContent = state.spectator
      ? '👀 你是觀戰者，可以聊天和語音，點玩家頭像切換看誰的牌。看得到手牌，請不要報牌喔。'
      : roomCode
        ? '房號 ' + roomCode + '，你已經進房間了，等房主開始比賽喔。'
        : '你已經進房間了，等房主開始比賽喔。';
    updateSwitchRoleUI();
    $('lobby-title').textContent = state.roomName || '加入房間中…';
    $('seat-list').innerHTML = '<p class="waiting-note">連線中，請等一下下</p>';
    var sendJoin = function () {
      mqttPublish(topicToHost(), { type: 'join', clientId: state.clientId, name: name,
        avatar: state.avatarId, spectator: state.spectator, annSync: true, hv: 1,
        bg: document.hidden ? 1 : undefined, discardPauseMs: state.discardPauseMs });
    };
    waitingRoomVoice(); // 等待房間：語音跟大廳是通的，開打才只剩同房
    var guestToken = token;
    mqttConnect(function () {
      if (state.mode !== 'guest' || state.token !== guestToken) return;
      ensureSubscriptions();
      sendJoin(); // 重連也重送 join，房主會補送最新畫面
      if (state.pendingAction)
        mqttPublish(topicToHost(), { type: 'action', clientId: state.clientId,
          id: state.pendingAction.id, action: state.pendingAction.action });
    });
    publishHallPresence();
    state.lastHostSeen = Date.now();
    resetAway(); startAwayWatch();
    clearInterval(state.pingTimer);
    state.pingTimer = setInterval(function () {
      if (state.mode !== 'guest') return;
      // 房主還沒回 welcome 就重送 join（房主剛開房還沒訂閱時訊息會遺失）
      if (!state.guestWelcomed) sendJoin();
      mqttPublish(topicToHost(), { type: 'ping', clientId: state.clientId,
        bg: document.hidden ? 1 : undefined,
        annGateId: state.clientAnnGate ? state.clientAnnGate.id : null,
        annBusy: announcerBusy(), annRemainingMs: Math.round(announcerRemainingMs()),
        annDiscardPauseMs: state.discardPauseMs, annBehind: announcerBehind(),
        annSpeed: state.announceSpeed }, 0);
      if (!state.inMatch && !state.hostBackup && Date.now() - state.lastHostSeen > 20000)
        toast('房主好像離線了，房間可能結束了');
    }, 3000);
  }
  function guestOnMessage(msg) {
    if (msg.type === 'here') { heirs.hear(msg.id); return; }
    guestEar.heard();
    if (msg.type === 'echo') { state.echoAt = Date.now(); return; }
    if (msg.he != null) {
      // 已經換過房主：舊房主醒來送的舊畫面不理；同一任有兩位時只聽編號小的
      if (msg.he < state.hostEpoch || (msg.he === state.hostEpoch && state.hostCid &&
          msg.hid > state.hostCid)) return;
      if (msg.he > state.hostEpoch || msg.hid !== state.hostCid) {
        if (state.hostCid) state.lastViewSeq = -1;
        if (state.hostCid && msg.he > state.hostEpoch) { var boss = state.lobbySeats.filter(function (s) { return s && s.clientId === msg.hid; })[0]; if (boss) toast('現在換 ' + boss.name + ' 當房主'); }
        state.hostEpoch = msg.he; state.hostCid = msg.hid; state.hostBackup = null;
      }
    }
    state.lastHostSeen = Date.now();
    if (msg.type === 'host-bg') {
      state.hostBgAt = msg.on ? Date.now() : 0;
      if (msg.on) setAwayList([]);
      awayTick(); return;
    }
    // 房主切到背景後還有訊息進來：他的手機還在跑，牌局沒停
    if (state.hostBgAt && Date.now() - state.hostBgAt > 1500) { state.hostBgAt = 0; }
    if (!state.hostBgAt) state.hostGoneAt = 0;
    if (msg.type === 'away') { setAwayList(msg.list); renderAwayBanner(); return; }
    if (msg.type === 'handoff') { becomeHost(msg.snap, msg.epoch, true); return; }
    if (msg.type === 'idle-auto') { toast('你還沒按，電腦先幫你打；按選單的「取消代打」就能接手'); return; }
    if (msg.backup || msg.type === 'dice') { state.hostBackup = msg.backup || null; delete msg.backup; }
    if (msg.type === 'pong') {
      if (msg.annGate) setClientAnnGate(msg.annGate);
      // 房主序號比我新 = 我漏掉 view（QoS0 遺失）：主動要求補送，不用等下一動作
      if ((msg.on || (state.inMatch && state.view)) && msg.seq != null && msg.seq > state.lastViewSeq &&
          Date.now() - (state.lastResyncAt || 0) > 3000) {
        state.lastResyncAt = Date.now();
        mqttPublish(topicToHost(), { type: 'resync', clientId: state.clientId });
      }
      return;
    }
    if (msg.type === 'ack') {
      if (msg.annGate) setClientAnnGate(msg.annGate);
      if (state.pendingAction && msg.id === state.pendingAction.id) {
        clearPendingAction();
        if (msg.ok === false) {
          state.pendingOwnDiscardAnnounce = null;
          toast('剛才那步沒送成功，畫面已經更新');
        }
      }
      return;
    }
    if (msg.type === 'ann-gate') {
      setClientAnnGate(msg.gate);
    } else if (msg.type === 'welcome') {
      state.guestWelcomed = true;
      if (msg.roomCode) state.roomCode = msg.roomCode;
      if (msg.roomName) { state.roomName = msg.roomName; $('lobby-title').textContent = msg.roomName; }
      state.spectator = !!msg.spectator;
      if (msg.spectator) {
        state.watchIdentity = msg.watchIdentity || 0;
        state.mySeat = gameSeatOfIdentity(state.watchIdentity);
        state.guestSeat = null;
        $('lobby-title').textContent = '👀 觀戰中，等房主開始比賽';
        $('guest-wait-note').textContent =
          '👀 你是觀戰者，可以聊天和語音，點玩家頭像切換看誰的牌。看得到手牌，請不要報牌喔。';
      } else {
        state.mySeat = msg.seat; state.guestSeat = msg.seat;
        $('lobby-title').textContent = '等待房主開始比賽';
        $('guest-wait-note').textContent = '你已經進房間了，等房主開始比賽喔。';
      }
      updateSwitchRoleUI();
      if (msg.chatHistory) {
        $('chat-history').innerHTML = ''; state.chatHistory = [];
        msg.chatHistory.forEach(function (m) { appendChat(m, true); });
      }
      if (msg.annGate) setClientAnnGate(msg.annGate);
      toast(msg.spectator ? '進房間觀戰了，點頭像切換看誰，請不要報牌喔'
        : '進房間了，你是第 ' + (msg.seat + 1) + ' 位');
    } else if (msg.type === 'role-reject') {
      toast(msg.text || '現在不能換上場/觀戰喔');
    } else if (msg.type === 'lobby') {
      if (msg.roomName) { state.roomName = msg.roomName; if (!state.inMatch) $('lobby-title').textContent = msg.roomName; }
      if (msg.money) applyRoomMoney(msg.money);
      if (msg.voiceQuality) applyRoomVoiceQuality(msg.voiceQuality);
      applyRoomMatchSettings(msg.roundsTotal, msg.aiLevel); // 舊版房主沒帶就預設一風/普通
      if (msg.discardPauseMs != null) {
        state.hostDiscardPauseMs = MJ.normalizeDiscardPauseMs(msg.discardPauseMs);
        refreshDiscardPause();
      }
      state.lobbySeats = msg.seats.map(function (s) {
        return s.ai ? null : { clientId: s.clientId, name: s.name, avatar: s.avatar, connected: s.connected };
      });
      state.spectators = msg.spectators || [];
      if (!state.view && !state.inMatch) {
        $('seat-list').innerHTML = msg.seats.map(function (s, i) {
          return '<div class="seat-row">' + window.__stairsBridge.hostAvatar(avatarHTML(i, 48, s.name, s.avatar), s.isHost) +
            '<div class="who">' + esc(s.name) +
            (!state.spectator && i === state.mySeat ? '（你）' : '') +
            '</div><div class="st">' + (s.ai ? '空位，AI 補' : s.connected ? '已加入' : '離線中') + '</div></div>';
        }).join('');
        renderSpectatorList();
        updateSwitchRoleUI();
      }
    } else if (msg.type === 'dice') {
      if (msg.money) applyRoomMoney(msg.money);
      if (msg.matchId && msg.matchId !== state.matchId) {
        state.matchId = msg.matchId; state.matchHuCounts = [0, 0, 0, 0];
        state.lastSettlementKey = null; state.recordSavedFor = null;
        state.huAnim.doneKey = null; cancelHuAnimation();
      }
      // 房主打亂座位＋擲骰結果同步：所有人看到相同座位安排與莊家，客人不能自己擲
      var prevIdentityOfSeat = state.identityOfGameSeat.slice();
      state.identityOfGameSeat = msg.seating.map(function (s) { return s.identity; });
      state.gameSeatOfIdentity = [];
      state.identityOfGameSeat.forEach(function (identity, seat) {
        state.gameSeatOfIdentity[identity] = seat;
      });
      remapChatSeats(prevIdentityOfSeat, state.gameSeatOfIdentity);
      if (msg.spectator) { state.spectator = true; state.watchIdentity = msg.watchIdentity || 0; }
      state.mySeat = msg.yourSeat;
      state.inMatch = true; syncVoiceScope();
      updateSwitchRoleUI();
      showDiceOverlay(msg.dice, msg.seating, { canStart: false });
      if (msg.annGate) setClientAnnGate(msg.annGate);
      toast('座位打亂了，擲骰決定莊家');
    } else if (msg.type === 'view') {
      if (msg.seq != null && !msg.force && state.view && msg.seq <= state.lastViewSeq)
        return; // 舊畫面晚到，不要蓋掉新畫面
      if (msg.seq != null) state.lastViewSeq = Math.max(state.lastViewSeq, msg.seq);
      if (msg.ack && state.pendingAction && msg.ack === state.pendingAction.id)
        clearPendingAction();
      hideConnecting();
      hideDiceOverlay();
      state.inMatch = true; syncVoiceScope();
      // 雲端排行榜：客人看到這一局結算，代表房主剛計分，延遲抓最新榜檢查升階
      var lbPrevView = state.view;
      if (lbPrevView && !state.spectator &&
          ((msg.view.phase === 'over' || msg.view.phase === 'matchOver') &&
           lbPrevView.phase !== 'over' && lbPrevView.phase !== 'matchOver')) {
        setTimeout(function () { lbFetch(true); }, 1500);
        setTimeout(function () { lbFetch(true); }, 5000);
      }
      state.view = msg.view;
      state.mySeat = msg.view.seat;
      if (msg.view.spectator) {
        state.spectator = true;
        if (msg.view.watchIdentity != null) state.watchIdentity = msg.view.watchIdentity;
      }
      if (msg.view.spectators) state.spectators = msg.view.spectators;
      updateSwitchRoleUI();
      if (msg.view.seating) {
        state.identityOfGameSeat = msg.view.seating.slice();
        state.gameSeatOfIdentity = [];
        state.identityOfGameSeat.forEach(function (identity, seat) {
          state.gameSeatOfIdentity[identity] = seat;
        });
      }
      if (state.selectedTileIdx >= state.view.myHand.length) state.selectedTileIdx = -1;
      // 代打狀態以房主 view 為準（重連也正確還原）；觀戰者永遠不代打，
      // 瞇牌動畫要跟觀看對象同步播放（render -> maybeStartPeek）
      state.myAutoplay = state.spectator ? false
        : mjWish.seen(!!(state.view.players[state.mySeat] && state.view.players[state.mySeat].autoplay));
      if (!state.spectator && state.view.players[state.mySeat]) state.view.players[state.mySeat].autoplay = state.myAutoplay;
      var ev = msg.view.lastEvent;
      if (ev) {
        if (ev.type === 'hu') sfx('hu');
        else if (ev.type === 'pong' || ev.type === 'chi') sfx('pong');
        else if (ev.type === 'kong') sfx('kong');
        else if (ev.type === 'discard' && (state.spectator || ev.seat !== state.mySeat)) sfx('discard');
      }
      render();
      if (msg.view.annGate) setClientAnnGate(msg.view.annGate);
      if (state.pendingOwnDiscardAnnounce && msg.ack &&
          msg.view.players[state.mySeat] &&
          msg.view.players[state.mySeat].discards.indexOf(
            state.pendingOwnDiscardAnnounce.tile) >= 0) {
        var ownTile = state.pendingOwnDiscardAnnounce.tile;
        state.pendingOwnDiscardAnnounce = null;
        speakAction(msg.view.players[state.mySeat].name, '打', ownTile, state.mySeat);
      } else if (state.pendingOwnDiscardAnnounce && msg.force &&
          !(msg.view.players[state.mySeat] &&
            msg.view.players[state.mySeat].discards.indexOf(
              state.pendingOwnDiscardAnnounce.tile) >= 0)) {
        state.pendingOwnDiscardAnnounce = null; // 房主拒絕還原畫面，不補唸
      }
    } else if (msg.type === 'chat') {
      if (!chatSeen(msg.msg && msg.msg.id)) appendChat(msg.msg);
    } else if (msg.type === 'kicked') {
      // 被房主移出房間：回主畫面並大字提示；不封鎖，可以再輸入房號重新進來
      var wasSpectator = msg.spectator || state.spectator;
      var kickText = wasSpectator
        ? '你被房主移出觀戰了。可以再進來觀戰，或自己開房間。'
        : '你被房主移出房間了。可以再進來，或自己開房間。';
      leaveToHome();
      if (state.hallJoined) toast(kickText); else showJoinError(kickText);
    } else if (msg.type === 'reject' || msg.type === 'full') {
      var reason = msg.type === 'full' ? 'full' : msg.reason;
      var text = reason === 'started'
        ? '這個房間電腦位置都被接管了，不能上場。改選「👀 觀戰」就能進去看喔。'
        : reason === 'spectator-full'
          ? '這個房間觀戰的人太多了，請等一下再試。'
          : '房間座位滿了。改選「👀 觀戰」就能進去看喔。';
      leaveToHome();
      if (state.hallJoined) toast(text); else showJoinError(text);
    }
  }
  /* 按「離開牌局」（-73）：對局進行中（這一局還沒結算）先警告扣 2 分，
     確認才扣分離開；等待房間/結算後/整場打完/觀戰/測試局直接離開不扣。 */
  function mahjongLeavePenaltyInfo() {
    if (state.huTest || state.spectatorTest || state.layoutTest || state.spectator)
      return null;
    if (!state.inMatch || ['single', 'host', 'guest'].indexOf(state.mode) < 0)
      return null;
    var phase = state.mode === 'guest'
      ? (state.view && state.view.phase)
      : (state.game && state.game.phase);
    if (['discard', 'claim', 'robkong'].indexOf(phase) < 0) return null;
    if (state.mode === 'guest' && state.hostGoneAt) return null; // 房主不在、牌局卡住：離開不扣分
    var seats = null;
    if (state.lbSeatPlayers && state.lbSeatPlayers.length === 4) {
      seats = state.lbSeatPlayers.map(function (p) {
        return { name: p.name, human: !p.isAI, avatar: p.avatar };
      });
    } else if (state.view && Array.isArray(state.view.players) &&
        state.view.players.length === 4) {
      seats = state.view.players.map(function (p) {
        return { name: p.name, human: !p.isAI, avatar: p.avatar };
      });
    }
    if (!seats) return null;
    seats[state.mySeat] = {
      name: lbMyName() || seats[state.mySeat].name, human: true,
      avatar: seats[state.mySeat].avatar
    };
    return { game: 'mahjong', difficulty: state.roomAiLevel,
      players: seats, myIndex: state.mySeat,
      id: 'mj-leave-' + (state.matchId || 'x') + '-' + state.mySeat + '-' +
        Date.now().toString(36) };
  }
  /* 結算畫面按「回大廳」：再問一次才離開（麻將、大老二共用） */
  var homeConfirmCb = null;
  function confirmGoHome(go) {
    ensureAudio(); sfx('click');
    var place = state.hallJoined ? '回大廳' : '回首頁';
    $('home-confirm-title').textContent = '確定要' + place + '嗎？';
    $('btn-home-confirm-yes').textContent = place;
    homeConfirmCb = go;
    $('home-confirm-overlay').classList.remove('hidden');
  }
  function closeHomeConfirm(yes) {
    ensureAudio(); sfx('click');
    $('home-confirm-overlay').classList.add('hidden');
    var go = homeConfirmCb; homeConfirmCb = null;
    if (yes && go) go(); // 這時下一局已經開打的話，會走原本的扣分提醒
  }
  function requestLeaveMahjong() {
    var info = mahjongLeavePenaltyInfo();
    if (!info) {
      var stuck = state.mode === 'guest' && state.inMatch && state.hostGoneAt;
      leaveToHome();
      if (stuck) toast('房主不在，這次離開不扣分');
      return;
    }
    confirmLeavePenalty(
      '這一局還沒打完，中途離開會扣排行榜積分 2 分喔。只是休息一下的話，把畫面滑掉就好，單人回來可以繼續打。',
      function (yes) {
        if (!yes) return;
        lbSubmitLeave(info);
        if (state.mode === 'single') soloSaveClear();
        leaveToHome();
        toast('中途離開，排行榜扣 2 分');
      });
  }
  function leaveToHome() {
    // 離開房間/牌局：有進過共同大廳就回大廳（語音自動切回大廳範圍，
    // 大廳開過語音不用再點），否則回主畫面（單人/房號/邀請連結舊流程）。
    var wasMode = state.mode;
    stopSpeech(); resetAnnouncer();
    if (wasMode === 'host') { if (!handOffHost()) publishHallRoomClosed(); stopRoomCodeChannel(); }
    stopAwayWatch(); clearReady();
    if (wasMode === 'guest')
      mqttPublish(topicToHost(), { type: 'leave', clientId: state.clientId });
    if (state.hallJoined && (wasMode === 'host' || wasMode === 'guest')) {
      switchVoiceScope('hall'); // 語音開著就自動回大廳語音；沒開就只是切範圍
    } else {
      stopVoice(true); state.voice.scope = 'hall';
    }
    clearTimeout(state.aiTimer); clearInterval(state.pingTimer);
    clearTimeout(state.annGateTimer); clearInterval(state.annStatusTimer);
    state.annGate = null; state.clientAnnGate = null; state.annStatusTimer = null;
    state.pendingFirstHand = false; state.pendingNextHand = false; state.pendingRematch = false;
    clearPendingAction(); hideConnecting(); state.lastViewSeq = -1;
    clearTimeout(state.autoplayNextTimer); mjWish.clear(); state.myAutoplay = false; cancelPeek(); state.peek.key = null; cancelHuAnimation();
    var wasOnline = state.mode === 'host' || state.mode === 'guest';
    state.mode = null; state.game = null; state.view = null; state.mySeat = 0;
    state.hostDiscardPauseMs = null; refreshDiscardPause();
    state.token = null; state.roomCode = null; state.roomName = '';
    state.spectator = false; state.spectators = []; state.watchIdentity = 0;
    renderSpectatorBar();
    closeKickConfirm();
    state.huTest = false; state.spectatorTest = false; state.layoutTest = false; closeTestMenu();
    state.dicePending = false; state.inMatch = false;
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    hideDiceOverlay();
    $('settle-overlay').classList.add('hidden');
    if (state.hallJoined) {
      ensureSubscriptions(); // 退訂房間頻道，保留大廳頻道
      showScreen('hall');
      setHallView('mahjong', wasOnline); // 離開房間回麻將房間清單，可再選房或回大廳；單人打完回第一頁
      publishHallPresence();
      maybeAutoEnableHallVoice();
    } else {
      if (state.mqtt) { try { state.mqtt.end(true); } catch (e) {} state.mqtt = null; state.subscribedTopics = {}; }
      showScreen('home');
    }
  }

  /* ---------------- 即時語音通話 (WebRTC mesh, MQTT signaling) ---------------- */
  // 信令只含 clientId / 語音 session id / SDP / ICE candidate，不含任何牌局資訊。
  // 直連用的公開 STUN（免費、不用金鑰）
  var VOICE_STUN = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];
  // 中繼（TURN）改用自己的 Metered 帳號（20261221-61）：舊的公開 openrelay 已失效。
  // 設定在 voice-config.js；沒填或抓不到時只用直連，語音其他功能照常。
  var TURN_CACHE_KEY = 'catmj-turn-cache';
  var TURN_REFRESH_MS = 30 * 60 * 1000;
  var turnInfo = { servers: [], fetchedAt: 0, error: 'unset', pending: null };
  function turnConfig() {
    var c = window.MJ_VOICE_CONFIG || {};
    return { app: String(c.meteredApp || '').trim(), key: String(c.meteredApiKey || '').trim() };
  }
  function voiceIceServers() { return VOICE_STUN.concat(turnInfo.servers); }
  function pickTurnServers(list) {
    return (Array.isArray(list) ? list : []).filter(function (s) {
      return s && s.username && s.credential && /^turns?:/.test(String([].concat(s.urls)[0]));
    }).map(function (s) {
      return { urls: s.urls, username: s.username, credential: s.credential };
    });
  }
  function loadTurnServers(force) {
    var cfg = turnConfig();
    if (!cfg.app || !cfg.key) { turnInfo.error = 'unset'; return Promise.resolve(false); }
    if (turnInfo.pending) return turnInfo.pending;
    if (!force && turnInfo.servers.length && Date.now() - turnInfo.fetchedAt < TURN_REFRESH_MS)
      return Promise.resolve(true);
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    turnInfo.pending = fetch('https://' + cfg.app + '.metered.live/api/v1/turn/credentials?apiKey=' +
      encodeURIComponent(cfg.key), ctrl ? { signal: ctrl.signal } : {}).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('key');
      if (!r.ok) throw new Error('network');
      return r.json();
    }).then(function (list) {
      var servers = pickTurnServers(list);
      if (!servers.length) throw new Error('empty');
      turnInfo.servers = servers; turnInfo.fetchedAt = Date.now(); turnInfo.error = '';
      try { localStorage.setItem(TURN_CACHE_KEY, JSON.stringify({ app: cfg.app, key: cfg.key, servers: servers })); } catch (e) {}
      // 語音已經開著才拿到中繼資料：補進現有連線，下次重新協商就用得到
      Object.keys(state.voice.peers).forEach(function (id) {
        var pc = state.voice.peers[id].pc;
        try {
          var conf = pc.getConfiguration(); conf.iceServers = voiceIceServers();
          pc.setConfiguration(conf);
        } catch (e) {}
      });
      return true;
    }).catch(function (e) {
      var why = e && e.message;
      turnInfo.error = why === 'key' || why === 'empty' ? why : 'network';
      if (why === 'key') turnInfo.servers = [];
      else if (!turnInfo.servers.length) {
        // 一時抓不到就先用上次成功的資料
        try {
          var c = JSON.parse(localStorage.getItem(TURN_CACHE_KEY) || 'null');
          if (c && c.app === cfg.app && c.key === cfg.key) turnInfo.servers = pickTurnServers(c.servers);
        } catch (e2) {}
      }
      return turnInfo.servers.length > 0;
    }).then(function (ok) { clearTimeout(timer); turnInfo.pending = null; return ok; });
    return turnInfo.pending;
  }
  // 最多等幾秒就先開語音，不要因為中繼服務慢而卡住
  function waitTurnServers(ms) {
    return Promise.race([loadTurnServers(), new Promise(function (res) { setTimeout(res, ms); })]);
  }

  /* 語音檢測：麥克風、遊戲連線、直連、中繼、每個人的連線，給家人截圖用 */
  var voiceCheckRun = 0;
  function probeDirect() {
    return new Promise(function (resolve) {
      var pc = new RTCPeerConnection({ iceServers: VOICE_STUN }), done = false;
      function finish(ok) {
        if (done) return; done = true; clearTimeout(timer);
        try { pc.close(); } catch (e) {}
        resolve(ok);
      }
      var timer = setTimeout(function () { finish(false); }, 8000);
      pc.onicecandidate = function (ev) {
        if (!ev.candidate) finish(false);
        else if (/ typ srflx/.test(ev.candidate.candidate)) finish(true);
      };
      pc.createDataChannel('check');
      pc.createOffer().then(function (o) { return pc.setLocalDescription(o); })
        .catch(function () { finish(false); });
    });
  }
  // 真的讓兩條連線經過中繼站互通，不只看拿不拿得到位址
  function probeRelay() {
    return new Promise(function (resolve) {
      var conf = { iceServers: turnInfo.servers, iceTransportPolicy: 'relay' };
      var a = new RTCPeerConnection(conf), b = new RTCPeerConnection(conf), done = false;
      function finish(ok) {
        if (done) return; done = true; clearTimeout(timer);
        try { a.close(); b.close(); } catch (e) {}
        resolve(ok);
      }
      var timer = setTimeout(function () { finish(false); }, 15000);
      function link(from, to) {
        var queue = [];
        from.onicecandidate = function (ev) {
          if (!ev.candidate) return;
          if (to.remoteDescription) to.addIceCandidate(ev.candidate).catch(function () {});
          else queue.push(ev.candidate);
        };
        return function () { queue.splice(0).forEach(function (c) { to.addIceCandidate(c).catch(function () {}); }); };
      }
      var flushToB = link(a, b), flushToA = link(b, a);
      a.createDataChannel('check').onopen = function () { finish(true); };
      a.createOffer().then(function (o) { return a.setLocalDescription(o); })
        .then(function () { return b.setRemoteDescription(a.localDescription); })
        .then(function () { flushToB(); return b.createAnswer(); })
        .then(function (an) { return b.setLocalDescription(an); })
        .then(function () { return a.setRemoteDescription(b.localDescription); })
        .then(flushToA).catch(function () { finish(false); });
    });
  }
  async function checkMic() {
    var v = state.voice;
    if (v.on && v.stream) {
      var live = v.stream.getAudioTracks().some(function (t) { return t.readyState === 'live' && !t.muted; });
      return live ? ['ok', v.muted ? '正常（目前是靜音）' : '正常'] : ['bad', '麥克風中斷了，請離開語音再開一次'];
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return ['bad', '這個瀏覽器不支援麥克風'];
    try {
      var s = await getMicStream();
      s.getTracks().forEach(function (t) { t.stop(); });
      return ['ok', '正常'];
    } catch (e) {
      return ['bad', e && e.name === 'NotAllowedError' ? '沒有允許麥克風，請到瀏覽器設定開啟' : '找不到或打不開麥克風'];
    }
  }
  async function checkRelay() {
    await loadTurnServers(true);
    if (!turnInfo.servers.length) {
      return ['bad', turnInfo.error === 'unset' ? '還沒設定 API Key（voice-config.js）'
        : turnInfo.error === 'key' ? 'API Key 不正確'
        : turnInfo.error === 'empty' ? '中繼站沒有給連線資料' : '連不到中繼服務，請檢查網路'];
    }
    return await probeRelay() ? ['ok', '正常'] : ['bad', '中繼不通，可能本月免費額度用完，或網路擋住'];
  }
  async function runVoiceCheck() {
    var run = ++voiceCheckRun, box = $('voice-check-list');
    var rows = [['麥克風'], ['遊戲連線'], ['直連'], ['中繼（備援）']];
    function draw() {
      if (run !== voiceCheckRun) return;
      drawVoiceMap();
      box.innerHTML = rows.map(function (r) {
        var res = r[1] || ['wait', '檢測中…'];
        var icon = { ok: '✅', bad: '❌', warn: '⚠️', wait: '⏳' }[res[0]];
        return '<div class="voice-check-row voice-check-' + res[0] + '"><b>' + icon + ' ' + esc(r[0]) +
          '</b><span>' + esc(res[1]) + '</span></div>';
      }).join('');
    }
    function put(i, p) {
      return p.catch(function () { return ['bad', '檢測失敗']; }).then(function (res) { rows[i][1] = res; draw(); });
    }
    var live = setInterval(function () {
      if (run !== voiceCheckRun) { clearInterval(live); return; }
      draw();
    }, 1000);
    state.voice.mapHTML = '';
    $('btn-voice-check-again').disabled = true;
    $('voice-check-overlay').classList.remove('hidden');
    $('voice-check-summary').textContent = '檢測中，請等一下下…';
    draw();
    var online = !!(state.mqtt && state.mqtt.connected);
    rows[1][1] = online ? ['ok', '正常'] : ['warn', '目前沒有連線（單人遊玩不需要）'];
    if (!window.RTCPeerConnection) {
      rows[2][1] = rows[3][1] = ['bad', '這個瀏覽器不支援語音'];
      await put(0, checkMic());
    } else {
      await Promise.all([
        put(0, checkMic()),
        put(2, probeDirect().then(function (ok) {
          return ok ? ['ok', '正常'] : ['warn', '這個網路不容易直連，要靠中繼'];
        })),
        put(3, checkRelay())
      ]);
    }
    if (run !== voiceCheckRun) return;
    draw();
    var mic = rows[0][1][0], direct = rows[2][1][0], relay = rows[3][1][0];
    $('voice-check-summary').textContent = mic === 'bad' ? '麥克風要先處理，別人才聽得到你。'
      : relay === 'ok' ? '語音功能正常，直連不通時會自動走中繼。'
      : direct === 'ok' ? '可以試直連，但備援不通，有些人可能會聽不到。'
      : '直連和備援都有問題，換個網路（例如改用 WiFi）再試。';
    $('btn-voice-check-again').disabled = false;
    // 開著視窗時每秒更新每個人的狀態，關閉或重測就停
    // （連線圖打開就每秒更新，見 runVoiceCheck 開頭）
  }
  function closeVoiceCheck() {
    voiceCheckRun++;
    $('voice-check-overlay').classList.add('hidden');
  }
  function publishVoice(obj) {
    obj.from = state.clientId;
    obj.sid = state.voice.sid;
    // 廣播 hello 是週期訊息用 QoS0；但指定給某人的 hello 回覆是新朋友
    // 配對的關鍵（20261219-24 連通優先退回抑制），遺失會讓那一對連不起來，
    // 改 QoS1；offer/answer/ice 遺失會斷語音，維持 QoS1。
    mqttPublish(topicVoice(), obj,
      obj.kind === 'hello' && !obj.to ? 0 : 1);
  }
  function publishVoiceHello(to) {
    var msg = { kind: 'hello', name: (state.nickname || '玩家') + (state.spectator && state.voice.scope === 'room' ? '（觀戰）' : ''),
      seat: state.voice.scope === 'hall' ? -2 : state.spectator ? -1 : state.mySeat,
      voiceMode: state.voice.mode,
      speaking: !!(state.voice.speakingSelf ||
        (state.voice.mode === 'ptt' && state.voice.pttHeld && !state.voice.muted)) };
    // 帶上我這邊看到的連線狀態：對方發現兩邊看法不一致（我說連通、
    // 他沒連上，或反過來）就能主動修復，不用等聲音消失才發現。
    msg.peers = Object.keys(state.voice.peers);
    // 每對連線我這邊的狀態一起帶上：對方能看出「他跟我這對」在我這邊
    // 是不是連通，兩邊看法不一致就主動修那一對（mesh 部分連通修復）。
    msg.pcStates = {};
    Object.keys(state.voice.peers).forEach(function (id) {
      msg.pcStates[id] = state.voice.peers[id].pc.connectionState;
    });
    // 連線圖用：我的麥克風、每條線有沒有收到聲音、走直連還是中繼
    msg.mic = myMicState(); msg.rx = {}; msg.cl = {};
    Object.keys(state.voice.peers).forEach(function (id) {
      msg.rx[id] = peerRxState(state.voice.peers[id]);
      msg.cl[id] = state.voice.peers[id].connLabel || '';
    });
    if (to) {
      msg.to = to;
      var peer = state.voice.peers[to];
      if (peer) msg.pc = peer.pc.connectionState;
    }
    publishVoice(msg);
  }
  /* ---------- 連線圖（畫圖與判斷在 voice-map.js） ---------- */
  function myMicState() {
    var v = state.voice, tracks = v.stream ? v.stream.getAudioTracks() : [];
    if (!tracks.some(function (t) { return t.readyState === 'live' && !t.muted; })) return 'dead';
    if (v.muted) return 'muted';
    return v.mode === 'ptt' && !v.pttHeld ? 'ptt' : 'ok';
  }
  // 我有沒有真的收到這個人的聲音資料（不是只看線有沒有接上）
  function peerRxState(peer) {
    if (peer.gaveUp) return 'giveup';
    if (peer.pc.connectionState !== 'connected') return '';
    if (peer.audioBlocked) return 'blocked';
    var now = Date.now(), last = peer.rxAt || 0;
    if (last && now - last < 7000) return 'ok';
    // 對方說他麥克風開著、線也接通一陣子了，卻一個封包都沒來，才算收不到；
    // 對方靜音、沒按住說話、舊版沒回報，都不亂判斷。
    var rep = state.voice.reports[peer.id];
    if (rep && rep.mic === 'ok' && now - rep.ts < 12000 && now - rep.micOkSince > 7000 &&
        peer.connectedAt && now - peer.connectedAt > 8000 && peer.statsOk) return 'none';
    return '';
  }
  // 線剛接通或剛收到聲音：1 秒後報告一次，大家的圖才不用等 5 秒（多條一起通只報一次）
  function voiceHelloSoon() {
    var v = state.voice;
    if (v.soonTimer) return;
    v.soonTimer = setTimeout(function () { v.soonTimer = null; if (v.on) publishVoiceHello(); }, 1000);
  }
  function recordVoiceReport(msg) {
    var old = state.voice.reports[msg.from], now = Date.now();
    var mic = typeof msg.mic === 'string' ? msg.mic : '';
    state.voice.reports[msg.from] = {
      ts: now, name: String(msg.name || '').slice(0, 20), sid: msg.sid, mic: mic,
      micOkSince: mic === 'ok' ? (old && old.mic === 'ok' && old.sid === msg.sid ? old.micOkSince : now) : 0,
      pcStates: msg.pcStates || {}, rx: msg.rx || {}, cl: msg.cl || {}
    };
  }
  // 開著語音的人＋同房間（大廳）還沒開語音的人
  function voiceMapPeople() {
    var v = state.voice, now = Date.now(), people = [], seen = {};
    function linksOfReport(r) {
      var o = {};
      Object.keys(r.pcStates).forEach(function (id) {
        o[id] = { st: r.pcStates[id], rx: r.rx[id] || '', cl: r.cl[id] || '' };
      });
      return o;
    }
    var mine = {};
    Object.keys(v.peers).forEach(function (id) {
      var p = v.peers[id];
      mine[id] = { st: p.pc.connectionState, rx: peerRxState(p), cl: p.connLabel || '' };
    });
    people.push({ id: state.clientId, name: state.nickname || '你', avatar: state.avatarId, me: true,
      voiceOn: v.on, mic: v.on ? myMicState() : '', links: mine });
    seen[state.clientId] = 1;
    var hall = v.scope === 'hall', roster = {};
    if (hall) Object.keys(state.hallPeople).forEach(function (id) {
      var x = state.hallPeople[id];
      if ((x.status === 'hall' || x.voiceOn) && now - x.ts <= 15000) roster[id] = x;
    });
    if ((!hall || inOnlineRoom()) && !state.big2Active && !state.stairsRoom && !state.banqiRoom && !state.drawRoom && !state.sketchRoom && !state.bluffRoom && !state.elevenRoom && !state.spyRoom && !state.boomRoom && !state.avalonRoom && !state.taleRoom && !state.bangRoom) state.lobbySeats.concat(state.spectators).forEach(function (s) {
      if (s && s.clientId && s.connected !== false && !s.converted) roster[s.clientId] = s;
    });
    Object.keys(v.reports).forEach(function (id) {
      var r = v.reports[id];
      if (now - r.ts > 20000) { delete v.reports[id]; return; }
      if (seen[id]) return;
      seen[id] = 1;
      people.push({ id: id, name: r.name || '家人', avatar: roster[id] && roster[id].avatar,
        voiceOn: true, mic: r.mic, links: linksOfReport(r) });
    });
    Object.keys(roster).forEach(function (id) {
      if (seen[id]) return;
      people.push({ id: id, name: roster[id].name || '家人', avatar: roster[id].avatar, voiceOn: false, mic: '', links: {} });
    });
    return people;
  }
  function drawVoiceMap() {
    var box = $('voice-map-box');
    if (!box) return;
    var model = window.MJVoiceMap.build(voiceMapPeople()), waiting = {}, now = Date.now();
    Object.keys(state.voice.rebuildAt).forEach(function (id) {
      var left = Math.ceil((state.voice.rebuildAt[id] + 10000 - now) / 1000);
      if (left > 0) waiting[id] = left;
    });
    var html = '<p class="vmap-summary vmap-sum-' + model.summary.state + '">' + esc(model.summary.text) + '</p>' +
      window.MJVoiceMap.listHTML(model, waiting, 'mine') +
      '<div class="vmap-wrap"><div>' + window.MJVoiceMap.graphHTML(model, function (p) {
        return avatarSVG(p.avatar || MJ.defaultAvatarForName(p.name), 48, p.name);
      }) + '</div><div class="vmap-list">' + window.MJVoiceMap.listHTML(model, waiting, 'rest') + '</div></div>';
    if (state.voice.mapHTML === html && box.firstChild) return; // 沒變就不重畫，按鈕才不會按到一半被換掉
    state.voice.mapHTML = html; box.innerHTML = html;
  }
  /* 只重接一條線：請對方一起把這條整個換新，再重新配對；其他人完全不動。
     對方是舊版不認得這個通知也沒關係，會照原本的修復流程接回來。 */
  function rebuildVoicePair(id, manual) {
    var v = state.voice, now = Date.now(), last = v.rebuildAt[id] || 0;
    if (!v.on || now - last < (manual ? 5000 : 10000)) return false;
    if (!v.peers[id]) {
      if (!v.reports[id]) return false;
      ensureVoicePeer(id, v.reports[id].sid);
    }
    // 一分鐘內又按一次＝上次沒救回來，這次改走中繼試試
    var relay = !!(manual && last && now - last < 60000 && !v.peers[id].relayOnly && turnInfo.servers.length);
    v.rebuildAt[id] = now;
    publishVoice({ kind: 'rebuild', to: id });
    // 新版對方收到通知會自己配合；舊版不認得，才另外請他重新配對
    freshVoicePeer(id, relay, !!(v.reports[id] && v.reports[id].mic));
    return true;
  }
  function freshVoicePeer(id, relay, quiet) {
    var old = state.voice.peers[id];
    if (!old) return;
    old.recreations = -1; old.relayOnly = false; old.firstSeenAt = Date.now();
    recreateVoicePeer(id, { relayOnly: !!relay, quiet: !!quiet });
  }
  function onVoiceFixClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-voice-fix]') : null;
    if (!btn) return;
    var id = btn.getAttribute('data-voice-fix');
    unlockAudioPlayback();
    if (rebuildVoicePair(id, true)) toast('正在重接你們兩個的語音，大約等 10 秒');
    else toast('剛剛才重接過，請等幾秒再按');
    drawVoiceMap();
  }
  // 出問題時貼給開發的人看：只有名字與連線狀態，沒有網路位址、沒有牌局
  function voiceDiagText() {
    var v = state.voice;
    return JSON.stringify({
      ver: String((document.querySelector('script[src*="app.js"]') || {}).src || '').split('v=')[1] || '',
      time: new Date().toString().slice(0, 24), scope: v.scope, on: v.on, mode: v.mode, mic: v.on ? myMicState() : '',
      relay: { ready: turnInfo.servers.length, error: turnInfo.error },
      device: (navigator.userAgent.match(/iPhone OS [\d_]+|iPad|Android [\d.]+|Windows|Mac OS X/) || [''])[0],
      mine: Object.keys(v.peers).map(function (id) {
        var p = v.peers[id];
        return { name: peerDisplayName(p), pc: p.pc.connectionState, ice: p.pc.iceConnectionState, sig: p.pc.signalingState,
          rx: peerRxState(p), way: p.connLabel, blocked: !!p.audioBlocked, muted: !!p.trackMuted, restarts: p.restartAttempts,
          rebuilt: p.recreations, relayOnly: p.relayOnly, silentFix: (v.silentFix[id] || {}).n || 0, iceError: p.lastIceError };
      }),
      others: window.MJVoiceMap.build(voiceMapPeople()).links.map(function (l) {
        return l.aName + '-' + l.bName + '：' + l.text + (l.cl ? '（' + l.cl + '）' : '');
      })
    }, null, 1);
  }
  function peerDisplayName(peer) {
    if (peer.name) return peer.name;
    if (peer.seat != null && state.view && state.view.players[peer.seat])
      return state.view.players[peer.seat].name;
    return '隊友';
  }
  function peerVoiceStatus(peer) {
    return MJ.voiceStatusLabel({
      connectionState: peer.pc.connectionState,
      iceState: peer.pc.iceConnectionState,
      audioBlocked: !!peer.audioBlocked,
      trackMuted: !!peer.trackMuted,
      restarting: !!peer.restarting,
      gaveUp: !!peer.gaveUp,
      silent: peerRxState(peer) === 'none'
    });
  }
  function voiceCounts() {
    var connected = 0, connecting = 0;
    Object.keys(state.voice.peers).forEach(function (id) {
      var p = state.voice.peers[id], st = p.pc.connectionState;
      if (st === 'connected' && !p.trackMuted) connected++;
      else connecting++; // 連線中/重新連線中/聲音中斷都算還沒好
    });
    return { connected: connected, connecting: connecting };
  }
  function updateVoiceUI() {
    var v = state.voice, voiceChanged = false;
    var bars = [$('voice-bar-hall'), $('voice-bar-lobby'), $('voice-bar-game'), $('voice-bar-big2'), $('voice-bar-stairs'), $('voice-bar-banqi'), $('voice-bar-draw'), $('voice-bar-sketch'), $('voice-bar-bluff'), $('voice-bar-camel'), $('voice-bar-richman'), $('voice-bar-eleven'), $('voice-bar-spy'), $('voice-bar-boom'), $('voice-bar-bang'), $('voice-bar-avalon'), $('voice-bar-tale')].filter(Boolean);
    if (!bars.length) return;
    var inHall = state.screen === 'hall' && state.hallJoined && !state.mode;
    var inRoom = state.mode === 'host' || state.mode === 'guest' || inHall || state.big2Active || state.stairsRoom || state.banqiRoom || state.drawRoom || state.sketchRoom || state.bluffRoom || state.camelRoom || state.richmanRoom || state.elevenRoom || state.spyRoom || state.boomRoom || state.avalonRoom || state.taleRoom || state.bangRoom;
    var counts = voiceCounts();
    var peerSig = Object.keys(v.peers).sort().map(function (id) {
      var p = v.peers[id];
      return id + ':' + peerDisplayName(p) + ':' + peerVoiceStatus(p) + ':' + (p.connLabel || '');
    }).join(',');
    var sig = [state.mode, state.big2Active, state.stairsRoom, state.banqiRoom, state.drawRoom, state.sketchRoom, state.bluffRoom, state.camelRoom, state.richmanRoom, state.elevenRoom, state.spyRoom, state.boomRoom, state.avalonRoom, state.taleRoom, state.bangRoom, state.screen, v.scope, state.spectator, voiceNet.down, v.on, v.enabling, v.auto, v.muted, v.mode, v.pttHeld, counts.connected, counts.connecting, v.note,
      v.audioBlocked, v.barExpanded, peerSig].join('|');
    if (sig !== v.uiSig) {
      v.uiSig = sig; voiceChanged = true;
      var html = '';
      if (inRoom) {
        var status;
        if (!v.on) status = voiceNet.down ? (v.auto ? '沒有網路，語音先關著，連上會自動打開' : '沒有網路，語音未開啟')
          : inHall && v.enabling ? '語音開啟中…第一次請允許麥克風'
          : inHall ? '大廳語音未開啟，開啟後大家就能聊天'
          : state.spectator ? '觀戰語音未開啟'
          : '語音未開啟' + (v.mode === 'ptt' ? '（按住說話模式）' : '');
        else if (counts.connected > 0) status = '語音共 ' + (counts.connected + 1) + ' 人' +
          (counts.connecting ? '（有人重新連線中…）' : '');
        else if (counts.connecting > 0) status = '語音重新連線中…';
        else status = inHall ? '大廳語音已開啟，等大家進來' : '語音已開啟，等其他人';
        if (v.on && v.mode === 'ptt')
          status += v.pttHeld ? '。說話中，放開就關麥克風' : '。按住說話：按住大按鈕才收音';
        if (v.on && !inHall && v.scope === 'hall') status += '。大廳也聽得到';
        if (v.note) status += '。' + v.note;
        html = '<span class="voice-status">' + esc(status) + '</span>';
        if (v.on && Object.keys(v.peers).length) {
          html += '<span class="voice-peers">' + Object.keys(v.peers).sort().map(function (id) {
            var p = v.peers[id], st = peerVoiceStatus(p);
            return '<span class="voice-peer' + (st === '已連通' ? ' ok' :
              st.indexOf('連不上') === 0 ? ' bad' : ' warn') + '">' +
              esc(peerDisplayName(p)) + '：' + st +
              (st === '已連通' && p.connLabel ? '（' + p.connLabel + '）' : '') + '</span>';
          }).join('') + '</span>';
        }
        var buttonsHtml = '', modeBtn = !SHOW_PTT && v.mode !== 'ptt' ? ''
          : '<button class="voice-btn voice-mode" data-voice-act="mode">' +
            (v.mode === 'ptt' ? '切換自由聊天' : '切換按住說話') + '</button>';
        if (v.on && v.audioBlocked)
          buttonsHtml += '<button class="voice-btn voice-unblock" data-voice-act="unblock">點這裡開啟聲音</button>';
        if (!v.on) {
          {
            buttonsHtml += '<button class="voice-btn" data-voice-act="enable">' +
              (inHall ? '🎙 開啟語音聊天' : '開啟語音') + '</button>';
            buttonsHtml += modeBtn;
          }
        } else {
          if (v.mode === 'ptt')
            buttonsHtml += '<button type="button" class="voice-btn voice-ptt' + (v.pttHeld ? ' voice-ptt-held' : '') +
              '" data-voice-act="ptt" aria-pressed="' + (v.pttHeld ? 'true' : 'false') + '">' +
              (v.pttHeld ? '🎙 說話中…放開關閉' : '🎙 按住說話') + '</button>';
          else
            buttonsHtml += '<button class="voice-btn voice-mute' + (v.muted ? ' voice-muted-on' : '') +
              '" data-voice-act="mute">' + (v.muted ? '取消靜音' : '靜音') + '</button>';
          buttonsHtml += modeBtn;
          buttonsHtml += '<button class="voice-btn voice-leave" data-voice-act="leave">離開語音</button>';
        }
        html += buttonsHtml;
        var mapBtn = v.on ? '<button class="voice-btn voice-map-btn" data-voice-act="map">連線圖</button>' : '';
        buttonsHtml += mapBtn; if (!inHall) html += mapBtn; // 每個連線遊戲的選單和房間都看得到（大廳放在大廳選單裡）
        // 對局中改顯示總覽（幾人連通/重連/連不上）＋按鈕；
        // 每個人細節看名牌旁狀態牌，不再擠一排逐人小牌。
        var gameHtml = '<button type="button" class="voice-overview voice-toggle" ' +
          'data-voice-act="toggle" aria-expanded="' + (v.barExpanded ? 'true' : 'false') +
          '" aria-label="語音狀態，點一下展開或收起語音按鈕">' +
          esc(voiceOverviewText()) + '</button>' +
          '<span class="voice-actions">' + buttonsHtml + '</span>';
        // 麻將：平常一顆狀態小牌；按住說話模式旁邊多留一顆說話按鈕，不用展開就能講
        var chip = voiceChip(), pttOn = v.on && v.mode === 'ptt';
        var mjHtml = '<button type="button" class="voice-overview voice-toggle voice-chip-' + chip.cat + '" ' +
          'data-voice-act="toggle" aria-expanded="' + (v.barExpanded ? 'true' : 'false') +
          '" aria-label="' + esc(chip.full) + '，點一下打開語音按鈕">' +
          '<span class="chip-full">' + esc(chip.full) + '</span><span class="chip-short">' + esc(chip.short) + '</span></button>' +
          (pttOn ? '<button type="button" class="voice-btn voice-ptt' + (v.pttHeld ? ' voice-ptt-held' : '') +
            '" data-voice-act="ptt" aria-pressed="' + (v.pttHeld ? 'true' : 'false') + '">' +
            (v.pttHeld ? '🎙 說話中' : '🎙 按住說話') + '</button>' : '') +
          '<span class="voice-actions">' + (pttOn ? buttonsHtml.replace(/<button type="button" class="voice-btn voice-ptt.*?<\/button>/, '') : buttonsHtml) + '</span>';
        bars.forEach(function (bar) {
          bar.innerHTML = bar.id === 'voice-bar-game' ? mjHtml : bar.id === 'voice-bar-big2' ? gameHtml : html;
          if (bar.id === 'voice-bar-game') bar.classList.toggle('voice-has-ptt', pttOn);
          if (bar.id === 'voice-bar-game' || bar.id === 'voice-bar-big2') {
            bar.classList.toggle('voice-expanded', !!v.barExpanded);
            bar.classList.toggle('voice-collapsed', !v.barExpanded);
          }
        });
      } else {
        bars.forEach(function (bar) {
          bar.innerHTML = bar.id === 'voice-bar-game' && state.mode === 'single' && !state.spectator
            ? '<button type="button" class="voice-overview hint-btn" id="btn-hint" aria-controls="hint-box">💡 提示</button>' : '';
          if (bar.id === 'voice-bar-game' || bar.id === 'voice-bar-big2') {
            bar.classList.remove('voice-expanded');
            bar.classList.add('voice-collapsed');
          }
        });
      }
    }
    refreshAvatarVoiceClasses();
    refreshVoiceSeatBadges();
    // 語音小牌文字長短改變後重排（展開是浮在上層，不影響牌桌）
    if (voiceChanged && state.view && !$('game').classList.contains('hidden')) layoutTable();
  }
  // 大老二名牌用：這個人現在是不是在說話（自己看麥克風、別人看語音連線）
  function isClientSpeaking(clientId) {
    var v = state.voice;
    if (!clientId || !v.on) return false;
    if (clientId === state.clientId)
      return !!v.speakingSelf && !v.muted && !(v.mode === 'ptt' && !v.pttHeld);
    var peer = v.peers[clientId];
    return !!(peer && (peer.speaking || peer.pttSpeaking));
  }
  function refreshAvatarVoiceClasses() {
    if (state.big2Active && window.Big2) window.Big2.refreshSpeaking();
    Array.prototype.forEach.call(document.querySelectorAll('.avatar-wrap'), function (el) {
      var seat = Number(el.getAttribute('data-seat'));
      var turnNow = state.view && state.view.phase === 'discard' && state.view.current === seat;
      el.className = 'avatar-wrap ' + voiceSeatFlags(seat) + (turnNow ? ' turn-now' : '');
    });
  }
  function analyserLevel(analyser) {
    if (!analyser) return 0;
    var data = new Float32Array(analyser.fftSize);
    if (analyser.getFloatTimeDomainData) analyser.getFloatTimeDomainData(data);
    else {
      var bytes = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(bytes);
      for (var i = 0; i < bytes.length; i++) data[i] = (bytes[i] - 128) / 128;
    }
    var sum = 0;
    for (var j = 0; j < data.length; j++) sum += data[j] * data[j];
    return Math.sqrt(sum / data.length);
  }
  function voiceLevelTick() {
    var v = state.voice;
    if (!v.on) return;
    var changed = false;
    var selfLevel = analyserLevel(v.selfAnalyser);
    var remoteLevel = 0;
    Object.keys(v.peers).forEach(function (id) {
      remoteLevel = Math.max(remoteLevel, analyserLevel(v.peers[id].analyser));
    });
    // 回授尖叫保護：自己麥克風持續大聲＋喇叭同時有聲，自動降音量、
    // 降麥克風增益並短暫不收音約 2.5 秒，先把尖叫壓下來。
    var guardActive = Date.now() < v.feedbackGuardUntil;
    if (micCurrentlyEnabled() && !guardActive) {
      var fb = MJ.voiceFeedbackGuard({
        selfLevel: selfLevel, remoteLevel: remoteLevel,
        streak: v.feedbackStreak, volume: v.remoteVolume, micGain: v.micGain
      });
      v.feedbackStreak = fb.streak;
      if (fb.trigger) {
        v.remoteVolume = fb.volume; v.micGain = fb.micGain;
        v.feedbackGuardUntil = Date.now() + 2500;
        applyMicState(); applyRemoteVolume();
        v.note = '回音太大，已自動降低音量。家人坐太近建議戴耳機，或其中一個人先靜音';
        v.uiSig = ''; updateVoiceUI();
        guardActive = true;
      }
    } else if (!guardActive && v.feedbackStreak) v.feedbackStreak = 0;
    if (!guardActive && v.feedbackGuardUntil) {
      // 保護結束恢復收音（依模式/靜音），遠端音量慢慢回升
      v.feedbackGuardUntil = 0;
      if (v.remoteVolume < 1) v.remoteVolume = Math.min(1, v.remoteVolume + 0.25);
      applyMicState(); applyRemoteVolume();
    }
    var selfSpeaking = micCurrentlyEnabled() && selfLevel > 0.04;
    if (selfSpeaking !== v.speakingSelf) {
      v.speakingSelf = selfSpeaking; changed = true;
      publishVoiceHello(); // 說話中標記同步給大家
      if (state.voice.scope === 'hall') { publishHallPresence(); if (state.screen === 'hall') renderHall(); }
    }
    Object.keys(v.peers).forEach(function (id) {
      var peer = v.peers[id];
      var speaking = analyserLevel(peer.analyser) > 0.04;
      if (speaking !== peer.speaking) { peer.speaking = speaking; changed = true; }
    });
    if (changed) { refreshAvatarVoiceClasses(); refreshVoiceSeatBadges(); }
  }
  // 麥克風此刻該不該收音（自由聊天/按住說話/靜音/回授保護統一判定）
  function micCurrentlyEnabled() {
    var v = state.voice;
    if (v.hush) return false; // 妙語說書人正在錄音或重聽
    return MJ.voiceMicEnabled({
      on: v.on, muted: v.muted, mode: v.mode, pttHeld: v.pttHeld,
      feedbackGuard: Date.now() < v.feedbackGuardUntil
    });
  }
  function applyMicState() {
    var v = state.voice;
    var enabled = micCurrentlyEnabled();
    if (v.stream) v.stream.getAudioTracks().forEach(function (t) { t.enabled = enabled; });
    if (v.micGainNode) {
      try { v.micGainNode.gain.value = v.micGain; } catch (e) {}
    }
    if (!enabled && v.speakingSelf) v.speakingSelf = false;
    refreshAvatarVoiceClasses();
  }
  function applyRemoteVolume() {
    var v = state.voice;
    Object.keys(v.peers).forEach(function (id) {
      var peer = v.peers[id];
      if (peer.audio) peer.audio.volume = v.remoteVolume;
    });
  }
  // 麥克風直接用原始串流送出：WebAudio 處理鏈（高通/增益/重新取樣）
  // 實測會帶來雜音，退回瀏覽器原生回音消除/降噪/自動增益。
  // 回授尖叫保護仍在（自動降對方音量＋短暫不收音）。
  function processMicStream(rawStream) {
    var v = state.voice;
    v.rawStream = rawStream;
    v.micGainNode = null;
    return rawStream;
  }
  var SHOW_PTT = false; // 要恢復「切換按住說話」按鈕，改成 true
  function setVoiceMode(mode) {
    var v = state.voice;
    v.mode = SHOW_PTT ? MJ.normalizeVoiceMode(mode) : 'free';
    v.pttHeld = false;
    applyMicState();
    v.uiSig = ''; updateVoiceUI();
    publishVoiceHello();
    toast(v.mode === 'ptt' ? '按住說話模式：按住大按鈕才收音' : '自由聊天模式');
  }
  function setPttHeld(held) {
    var v = state.voice;
    if (v.mode !== 'ptt' || !v.on) return;
    held = !!held;
    if (v.pttHeld === held) return;
    v.pttHeld = held;
    applyMicState();
    v.uiSig = ''; updateVoiceUI();
    publishVoiceHello(); // 說話中標記立刻同步
  }
  function refreshAudioBlocked() {
    var blocked = Object.keys(state.voice.peers).some(function (id) {
      return state.voice.peers[id].audioBlocked;
    });
    if (blocked !== state.voice.audioBlocked) {
      state.voice.audioBlocked = blocked;
      if (!blocked && state.voice.note.indexOf('聽不到聲音') === 0) state.voice.note = '';
      state.voice.uiSig = ''; updateVoiceUI();
    }
  }
  function playRemoteAudio(peer, force) {
    if (!peer.audio || peer.playPending) return;
    // 自動重試要節流：被瀏覽器擋住時一直呼叫 play 只會一直被拒絕，
    // 每 10 秒試一次就好，同時顯示「點這裡開啟聲音」大按鈕。
    var now = Date.now();
    if (!force && peer.audioRetryAt && now < peer.audioRetryAt) return;
    peer.audioRetryAt = now + (peer.audioBlocked ? 10000 : 1500);
    peer.audio.muted = !!state.voice.hush;
    peer.audio.volume = state.voice.remoteVolume;
    peer.playPending = true;
    var p;
    try { p = peer.audio.play(); } catch (e) { p = Promise.reject(e); }
    if (p && p.then) p.then(function () {
      peer.playPending = false;
      peer.audioBlocked = false; refreshAudioBlocked();
    }).catch(function () {
      peer.playPending = false;
      // 行動瀏覽器自動播放被擋：顯示大按鈕讓使用者一按開啟，不要默默沒聲音
      peer.audioBlocked = true;
      state.voice.note = '聽不到聲音嗎？按「點這裡開啟聲音」';
      refreshAudioBlocked();
      state.voice.uiSig = ''; updateVoiceUI();
    });
    else peer.playPending = false;
  }
  function unlockAllRemoteAudio() {
    ensureAudio();
    Object.keys(state.voice.peers).forEach(function (id) {
      playRemoteAudio(state.voice.peers[id], true);
    });
  }
  // 在使用者按「開啟語音」的手勢當下先解鎖音訊播放，之後遠端聲音才不會被擋
  var unlockAudioEl = null;
  function unlockAudioPlayback() {
    ensureAudio();
    try {
      if (!unlockAudioEl) {
        unlockAudioEl = document.createElement('audio');
        unlockAudioEl.playsInline = true;
        unlockAudioEl.setAttribute('playsinline', '');
        // 極短靜音 wav，純粹用來取得播放許可
        unlockAudioEl.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
        $('voice-audios').appendChild(unlockAudioEl);
      }
      var p = unlockAudioEl.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
    unlockAllRemoteAudio();
  }
  function isVoiceOfferer(remoteId) { return state.clientId < remoteId; }
  // 請對方（指定發起方）做 ICE restart；自己不是發起方時用這個，
  // 不然只有一邊發現斷線、另一邊沒動作，聲音就一直回不來。
  function requestVoiceRestart(peer, relay) {
    var now = Date.now();
    if (peer.lastRestartRequestAt && now - peer.lastRestartRequestAt < 4000 && !relay) return;
    peer.lastRestartRequestAt = now;
    publishVoice({ kind: 'restart-request', to: peer.id, relay: !!relay });
    publishVoiceHello(peer.id);
  }
  // 安排 ICE restart 重新協商：退避間隔、一輪上限次數；
  // 用完就整條連線重建，重建也失敗先顯示連不上，30 秒後自動再試一輪。
  function scheduleVoiceRestart(peer, immediate, force) {
    var v = state.voice;
    if (!v.on || v.peers[peer.id] !== peer || peer.restartTimer) return;
    // force：對方說他那邊沒連通（不對稱狀態）時，就算我這邊顯示已連通
    // 也要修；舊版在這裡直接 return，老婆與朋友那一對就永遠修不回來。
    if (!force && peer.pc.connectionState === 'connected' && !peer.trackMuted) return;
    var delay = MJ.voiceRestartDelayMs(peer.restartAttempts);
    if (delay === null) {
      if (peer.recreations < 2) {
        // 第二次重建直接強制走 TURN 中繼：直連穿不過去的那一對
        // （例如同 WiFi 的老婆與外面的朋友）不要再試直連了。
        recreateVoicePeer(peer.id, { relayOnly: peer.recreations >= 1 });
        return;
      }
      if (peer.gaveUp) return; // 已經在等 30 秒重試；對方每 5 秒報到一次，不能一直重新算
      peer.gaveUp = true;
      peer.gaveUpUntil = Date.now() + 30000;
      peer.restarting = false;
      v.note = '有人的語音連不上，可能是網路環境擋住，30 秒後會自動再試，先用文字聊天也可以';
      v.uiSig = ''; updateVoiceUI();
      return;
    }
    peer.restartAttempts++;
    peer.restarting = true;
    peer.restartTimer = setTimeout(function () {
      peer.restartTimer = null;
      if (!state.voice.on || state.voice.peers[peer.id] !== peer) return;
      if (!force && peer.pc.connectionState === 'connected' && !peer.trackMuted) {
        peer.restarting = false; return;
      }
      if (isVoiceOfferer(peer.id)) makeVoiceOffer(peer, true);
      else requestVoiceRestart(peer);
    }, immediate ? Math.min(delay, 500) : delay);
    v.uiSig = ''; updateVoiceUI();
  }
  function teardownVoicePeer(peer) {
    clearTimeout(peer.disconnectTimer);
    clearTimeout(peer.restartTimer);
    peer.disconnectTimer = null; peer.restartTimer = null;
    try {
      peer.pc.onicecandidate = null; peer.pc.ontrack = null;
      peer.pc.onconnectionstatechange = null; peer.pc.oniceconnectionstatechange = null;
      peer.pc.onicecandidateerror = null;
    } catch (e) {}
    try { peer.pc.close(); } catch (e) {}
    if (peer.source) { try { peer.source.disconnect(); } catch (e) {} }
    if (peer.audio) {
      try { peer.audio.pause(); peer.audio.srcObject = null; peer.audio.remove(); } catch (e) {}
    }
  }
  // 整條連線重建（ICE restart 修不回來時）：保留名字/座位/session，
  // 新的 RTCPeerConnection 重新協商；對方收到新 offer 會照常回覆，
  // 若對方舊連線卡住，他那邊的看門狗也會重建。
  function recreateVoicePeer(remoteId, opts) {
    var v = state.voice, old = v.peers[remoteId];
    if (!v.on || !old) return;
    opts = opts || {};
    var keep = {
      sid: old.sid, name: old.name, seat: old.seat,
      recreations: (old.recreations || 0) + 1, lastHelloAt: old.lastHelloAt,
      firstSeenAt: old.firstSeenAt || old.createdAt,
      relayOnly: !!(opts.relayOnly || old.relayOnly)
    };
    delete v.peers[remoteId];
    teardownVoicePeer(old);
    var peer = ensureVoicePeer(remoteId, keep.sid,
      { relayOnly: keep.relayOnly, firstSeenAt: keep.firstSeenAt });
    peer.name = keep.name; peer.seat = keep.seat;
    peer.recreations = keep.recreations; peer.lastHelloAt = keep.lastHelloAt;
    peer.restarting = true;
    if (isVoiceOfferer(remoteId)) makeVoiceOffer(peer);
    else if (!opts.quiet) requestVoiceRestart(peer, keep.relayOnly);
    v.uiSig = ''; updateVoiceUI();
  }
  function handleVoiceStateChange(peer) {
    var v = state.voice, pc = peer.pc;
    var st = pc.connectionState, ice = pc.iceConnectionState;
    // 路通了但加密交握還沒好：不算接通，記下時間讓看門狗判斷要不要重接
    if (st === 'connecting' && (ice === 'connected' || ice === 'completed')) {
      if (!peer.halfOpenSince) peer.halfOpenSince = Date.now();
      v.uiSig = ''; updateVoiceUI();
      return;
    }
    peer.halfOpenSince = null;
    if (st === 'connected' && !peer.connectedAt) { peer.connectedAt = Date.now(); peer.statsAt = 0; voiceHelloSoon(); }
    else if (st !== 'connected') peer.connectedAt = 0;
    if (st === 'connected' || ice === 'connected' || ice === 'completed') {
      peer.restartAttempts = 0; peer.recreations = 0;
      peer.gaveUp = false; peer.restarting = false; peer.disconnectSince = null;
      clearTimeout(peer.disconnectTimer); peer.disconnectTimer = null;
      clearTimeout(peer.restartTimer); peer.restartTimer = null;
      if (v.note.indexOf('連不上') >= 0) v.note = '';
      playRemoteAudio(peer);
    } else if (st === 'failed' || ice === 'failed') {
      scheduleVoiceRestart(peer, true);
    } else if (st === 'disconnected' || ice === 'disconnected') {
      // disconnected 常常自己會恢復，先等 3 秒，沒恢復才 ICE restart；
      // 舊版等 6 秒直接把連線砍掉，是突然聽不到聲音的主因之一。
      if (!peer.disconnectSince) peer.disconnectSince = Date.now();
      peer.restarting = true;
      clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = setTimeout(function () {
        peer.disconnectTimer = null;
        if (v.peers[peer.id] !== peer) return;
        var s2 = pc.connectionState, i2 = pc.iceConnectionState;
        if (s2 === 'disconnected' || s2 === 'failed' || i2 === 'disconnected' || i2 === 'failed')
          scheduleVoiceRestart(peer, true);
      }, 3000);
    } else if (st === 'closed') {
      if (v.on && v.peers[peer.id] === peer) recreateVoicePeer(peer.id);
      return;
    }
    v.uiSig = ''; updateVoiceUI();
  }
  // 看門狗：每 2 秒巡檢，補上事件沒觸發/信令遺失/音訊被暫停的情況
  function voiceWatchdogTick() {
    var v = state.voice;
    if (!v.on) return;
    syncVoiceScope();
    SND.wakeIfSuspended();
    var now = Date.now();
    if (now - (turnInfo.triedAt || 0) > 60000) { turnInfo.triedAt = now; loadTurnServers(); }
    Object.keys(v.peers).slice().forEach(function (id) {
      var peer = v.peers[id];
      if (!peer) return;
      var pc = peer.pc, st = pc.connectionState, ice = pc.iceConnectionState;
      // 遠端音訊被瀏覽器暫停（切換 App、來電、省電）就自動播回來
      if (peer.audio && peer.audio.paused && peer.remoteStream &&
          peer.remoteStream.getAudioTracks().some(function (t) { return t.readyState === 'live'; }))
        playRemoteAudio(peer);
      if (peer.gaveUp) {
        if (now >= (peer.gaveUpUntil || 0)) {
          // 真的再試一輪：兩邊一起換新的線，不沿用壞掉的
          peer.gaveUpUntil = now + 30000;
          rebuildVoicePair(id);
        }
        return;
      }
      // 線確定壞了：先直接兩邊一起換新（一分鐘最多一次），救不回來再走下面的逐步修復
      if ((st === 'failed' || st === 'closed') && now - (v.rebuildAt[id] || 0) > 60000 && rebuildVoicePair(id)) return;
      if (st === 'failed' || ice === 'failed') { scheduleVoiceRestart(peer); return; }
      if ((st === 'disconnected' || ice === 'disconnected') &&
          peer.disconnectSince && now - peer.disconnectSince > 3000) {
        scheduleVoiceRestart(peer); return;
      }
      // 連通但軌道 mute：多半是播報/音效搶 iOS 音訊的短暫沒聲，
      // 先嘗試播回來，超過 25 秒才視同斷線修復，不要修成真斷線。
      if (peer.trackMuted && peer.trackMutedSince) {
        if (peer.audio && peer.audio.paused) playRemoteAudio(peer);
        if (now - peer.trackMutedSince > 25000) {
          peer.trackMutedSince = now;
          scheduleVoiceRestart(peer, true);
          return;
        }
      }
      // 每對獨立監控（mesh 部分連通修復）：某一對卡在 connecting/checking
      // 太久（有 remoteDescription 也算，舊版這種卡住永遠沒人修），
      // 依序 ICE restart -> 整條重建 -> 強制 TURN 中繼重建。
      var repair = MJ.voicePairRepairAction({
        connectionState: st, iceState: ice, trackMuted: !!peer.trackMuted, trackMutedMs: peer.trackMutedSince ? Date.now() - peer.trackMutedSince : 0,
        halfOpenMs: peer.halfOpenSince ? now - peer.halfOpenSince : 0,
        ageMs: now - (peer.createdAt || now),
        totalAgeMs: now - (peer.firstSeenAt || peer.createdAt || now),
        restartAttempts: peer.restartAttempts, recreations: peer.recreations,
        relayOnly: !!peer.relayOnly, gaveUp: !!peer.gaveUp
      });
      if (repair === 'recreate-relay') { recreateVoicePeer(id, { relayOnly: true }); return; }
      if (repair === 'recreate') { recreateVoicePeer(id); return; }
      if (repair === 'restart' && st !== 'connected') {
        // failed 已在上面處理；這裡處理 connecting 卡住，節奏由退避控制
        if (!peer.restartTimer && now - (peer.lastRepairAt || 0) > 4000) {
          peer.lastRepairAt = now;
          scheduleVoiceRestart(peer, true);
        }
        return;
      }
      // 信令遺失補救：一直沒拿到對方描述就重發 offer / 請對方發
      if (st !== 'connected' && !pc.remoteDescription &&
          now - (peer.createdAt || now) > 8000) {
        if (isVoiceOfferer(id)) {
          if (MJ.voiceNeedsOffer({
            isOfferer: true, connectionState: st, iceState: ice,
            hasRemoteDescription: false,
            msSinceOffer: peer.lastOfferAt ? now - peer.lastOfferAt : 0
          })) makeVoiceOffer(peer);
        } else if (now - (peer.createdAt || now) > 12000) requestVoiceRestart(peer);
      }
      // 連線方式（直連/中繼）顯示：同 WiFi 應該直連，走中繼會比較慢
      if (st === 'connected' && pc.getStats && now - (peer.statsAt || 0) > 3500) {
        peer.statsAt = now;
        pc.getStats().then(function (stats) {
          var pair = null, cands = {}, packets = 0;
          stats.forEach(function (r) {
            if (r.type === 'inbound-rtp' && (r.kind || r.mediaType) === 'audio') packets += r.packetsReceived || 0;
            if (r.type === 'candidate-pair' && (r.selected || r.state === 'succeeded') &&
                (!pair || r.selected)) pair = r;
            if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands[r.id] = r;
          });
          // 收到的封包有增加＝聲音資料真的有送到
          peer.statsOk = true;
          if (packets > (peer.rxPackets || 0)) {
            if (!peer.rxAt) voiceHelloSoon();
            peer.rxAt = Date.now();
            if (peer.connectedAt && Date.now() - peer.connectedAt > 15000) delete v.silentFix[id];
          }
          peer.rxPackets = packets;
          if (pair) {
            var label = MJ.voiceConnLabel(
              cands[pair.localCandidateId] && cands[pair.localCandidateId].candidateType,
              cands[pair.remoteCandidateId] && cands[pair.remoteCandidateId].candidateType);
            if (label && label !== peer.connLabel) {
              peer.connLabel = label;
              state.voice.uiSig = ''; updateVoiceUI();
            }
          }
        }).catch(function () {});
      }
      // 顯示已連通、對方麥克風也開著，卻收不到聲音資料：只重接這一條
      if (peerRxState(peer) === 'none') {
        var fix = v.silentFix[id] || (v.silentFix[id] = { n: 0, since: now });
        if (!fix.since) fix.since = now;
        if (now - fix.since > window.MJVoiceMap.silentRepairWaitMs(fix.n) && rebuildVoicePair(id)) {
          fix.n++; fix.since = now;
          return;
        }
      } else if (v.silentFix[id] && !v.silentFix[id].n) delete v.silentFix[id];
      // 對方很久沒 hello 又沒連通，多半已離開語音，清掉避免假狀態
      if (st !== 'connected' && peer.lastHelloAt && now - peer.lastHelloAt > 20000)
        closeVoicePeer(id);
    });
  }
  function ensureVoicePeer(remoteId, sid, opts) {
    var v = state.voice;
    opts = opts || {};
    var peer = v.peers[remoteId];
    if (peer && sid && peer.sid && sid !== peer.sid) { closeVoicePeer(remoteId); peer = null; }
    if (peer) return peer;
    // TURN 備援由 loadTurnServers 取得（Metered）。
    // 不要設 iceCandidatePoolSize（預先收集路徑）：重接時約一半機率會卡成
    // 「一邊說接通、另一邊還在找路」，兩個人互相聽不到；不設就每次都接得起來。
    // relayOnly：這一對直連修不回來時強制走 TURN 中繼（只影響這一對）。
    var pcConfig = {
      iceServers: voiceIceServers(),
      bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require'
    };
    // 沒有可用的中繼站時不能強制 relay，否則這一對一定連不上
    if (opts.relayOnly && turnInfo.servers.length) pcConfig.iceTransportPolicy = 'relay';
    var pc = new RTCPeerConnection(pcConfig);
    peer = {
      id: remoteId, sid: sid || null, pc: pc, audio: null, analyser: null, source: null,
      speaking: false, makingOffer: false, makingOfferAt: 0, pendingIce: [],
      remoteStream: null, name: null, seat: null, audioBlocked: false,
      createdAt: Date.now(), firstSeenAt: opts.firstSeenAt || Date.now(),
      relayOnly: !!opts.relayOnly, lastRepairAt: 0, lastForcedRestartAt: 0,
      lastHelloAt: 0, lastOfferAt: 0,
      restartAttempts: 0, recreations: 0, restarting: false, restartTimer: null,
      disconnectTimer: null, disconnectSince: null, gaveUp: false, gaveUpUntil: 0,
      trackMuted: false, trackMutedSince: null, playPending: false, audioRetryAt: 0,
      lastRestartRequestAt: 0, lastIceError: null, connLabel: ''
    };
    v.peers[remoteId] = peer;
    if (v.stream) v.stream.getTracks().forEach(function (track) {
      pc.addTrack(track, v.stream); // 瀏覽器預設編碼參數，不強制碼率（強制曾造成雜音）
    });
    pc.onicecandidate = function (ev) {
      if (ev.candidate) publishVoice({ kind: 'ice', to: remoteId, candidate: ev.candidate.toJSON() });
    };
    pc.onicecandidateerror = function (ev) {
      peer.lastIceError = (ev && (ev.errorText || ev.errorCode)) || 'ice-error';
    };
    pc.ontrack = function (ev) {
      setReceiverBuffer(ev.receiver); // 音質優先=瀏覽器預設緩衝；速度優先=小緩衝
      peer.remoteStream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      peer.trackMuted = !!(ev.track && ev.track.muted);
      peer.trackMutedSince = peer.trackMuted ? Date.now() : null;
      if (!peer.audio) {
        peer.audio = document.createElement('audio');
        peer.audio.autoplay = true;
        peer.audio.playsInline = true;
        peer.audio.setAttribute('playsinline', '');
        peer.audio.muted = !!state.voice.hush;
        peer.audio.volume = state.voice.remoteVolume;
        peer.audio.addEventListener('playing', function () {
          peer.audioBlocked = false; refreshAudioBlocked();
        });
        // 被系統暫停（切 App/來電/省電）或串流卡住就自動播回來
        ['pause', 'stalled', 'waiting', 'error'].forEach(function (evt) {
          peer.audio.addEventListener(evt, function () {
            if (state.voice.on && v.peers[remoteId] === peer) playRemoteAudio(peer);
          });
        });
        $('voice-audios').appendChild(peer.audio);
      }
      if (peer.audio.srcObject !== peer.remoteStream) peer.audio.srcObject = peer.remoteStream;
      if (ev.track) {
        ev.track.onmute = function () {
          peer.trackMuted = true; peer.trackMutedSince = Date.now();
          state.voice.uiSig = ''; updateVoiceUI();
        };
        ev.track.onunmute = function () {
          peer.trackMuted = false; peer.trackMutedSince = null;
          playRemoteAudio(peer, true);
          state.voice.uiSig = ''; updateVoiceUI();
        };
        ev.track.onended = function () {
          peer.trackMuted = false; peer.trackMutedSince = null;
          peer.audioBlocked = false; refreshAudioBlocked();
          // 對方還在語音（hello 還新鮮）就修復連線；已離開等 bye/看門狗清理
          if (state.voice.on && v.peers[remoteId] === peer &&
              Date.now() - (peer.lastHelloAt || 0) < 12000)
            scheduleVoiceRestart(peer, true);
          state.voice.uiSig = ''; updateVoiceUI();
        };
      }
      playRemoteAudio(peer, true);
      if (!peer.analyser) {
        var made = makeAnalyser(peer.remoteStream);
        if (made) { peer.analyser = made.analyser; peer.source = made.source; }
      }
      state.voice.uiSig = ''; updateVoiceUI();
    };
    pc.onconnectionstatechange = function () { handleVoiceStateChange(peer); };
    pc.oniceconnectionstatechange = function () { handleVoiceStateChange(peer); };
    return peer;
  }
  function closeVoicePeer(remoteId) {
    var peer = state.voice.peers[remoteId];
    if (!peer) return;
    delete state.voice.peers[remoteId];
    teardownVoicePeer(peer);
    state.voice.uiSig = '';
    updateVoiceUI();
  }
  async function makeVoiceOffer(peer, iceRestart) {
    var v = state.voice;
    if (!v.on || v.peers[peer.id] !== peer) return;
    if (peer.makingOffer && Date.now() - peer.makingOfferAt < 10000) return;
    peer.makingOffer = true;
    peer.makingOfferAt = Date.now();
    try {
      // 上次 offer 沒等到 answer（信令遺失）卡在 have-local-offer：
      // 先 rollback 再重新 offer，不然這條連線永遠修不回來。
      if (peer.pc.signalingState === 'have-local-offer' &&
          Date.now() - (peer.lastOfferAt || 0) > 8000)
        await peer.pc.setLocalDescription({ type: 'rollback' });
      if (peer.pc.signalingState !== 'stable') { peer.makingOffer = false; return; }
      var offer = await peer.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      offer = { type: offer.type, sdp: MJ.voiceLowLatencySdp(offer.sdp, state.roomVoiceQuality) };
      await peer.pc.setLocalDescription(offer);
      peer.lastOfferAt = Date.now();
      peer.offerId = Math.random().toString(36).slice(2, 9);
      publishVoice({ kind: 'offer', to: peer.id, oid: peer.offerId, sdp: peer.pc.localDescription });
    } catch (e) { /* 連線狀態會反映在 UI，看門狗會再試 */ }
    peer.makingOffer = false;
  }
  async function flushPendingIce(peer) {
    var queued = peer.pendingIce.splice(0);
    for (var i = 0; i < queued.length; i++) {
      try { await peer.pc.addIceCandidate(queued[i]); } catch (e) {}
    }
  }
  async function onVoiceMessage(msg) {
    var v = state.voice;
    if (!v.on || !msg || !msg.from || msg.from === state.clientId) return;
    if (msg.to && msg.to !== state.clientId) return;
    if (msg.kind === 'hello') {
      var isNewPeer = !state.voice.peers[msg.from];
      var peer = ensureVoicePeer(msg.from, msg.sid);
      recordVoiceReport(msg);
      peer.lastHelloAt = Date.now();
      if (msg.name) peer.name = String(msg.name).slice(0, 20);
      if (msg.seat != null) peer.seat = msg.seat;
      peer.pttSpeaking = !!msg.speaking;
      refreshAvatarVoiceClasses();
      // hello 回覆（20261219-24 連通優先，退回部分抑制）：新朋友、這對
      // 還沒連通、或對方名單裡還沒有我（他還沒發現我）都要回，抑制
      // 只用在已連通且對方知道我的情況，避免新朋友配對被擋住。
      var peerConnected = peer.pc.connectionState === 'connected';
      var senderKnowsMe = !Array.isArray(msg.peers) ||
        msg.peers.indexOf(state.clientId) >= 0;
      if (!msg.to && MJ.voiceHelloShouldReply({
        isNewPeer: isNewPeer, peerConnected: peerConnected,
        senderKnowsMe: senderKnowsMe,
        msSinceReply: Date.now() - (peer.lastHelloReplyAt || 0)
      })) {
        peer.lastHelloReplyAt = Date.now();
        publishVoiceHello(msg.from);
      }
      var st = peer.pc.connectionState, ice = peer.pc.iceConnectionState;
      var connected = st === 'connected' || ice === 'connected' || ice === 'completed';
      // 對方那邊看這對的狀態（廣播 pcStates 或指定 hello 的 pc）
      var senderPc = msg.pc ||
        (msg.pcStates && msg.pcStates[state.clientId]) || null;
      // 剛連通時兩邊狀態可能差幾秒（connecting/new 先不算壞），
      // 明確 failed/disconnected/closed 或卡超過 12 秒才算不對稱要修。
      var senderNotConnected = senderPc && senderPc !== 'connected' &&
        (senderPc === 'failed' || senderPc === 'disconnected' ||
         senderPc === 'closed' ||
         Date.now() - (peer.createdAt || Date.now()) > 12000);
      if (connected && !peer.trackMuted && !senderNotConnected) {
        // 兩邊都連通就什麼都不做，不要每收到 hello 就重新 offer。
      } else if (connected && senderNotConnected) {
        // 不對稱：我這邊連通、對方說沒連通。舊版直接忽略，對方永遠
        // 聽不到。節流後強制修復這一對（發起方 ICE restart，
        // 非發起方請對方 restart）。
        if (Date.now() - (peer.lastForcedRestartAt || 0) > 30000) { // 拉長，避免播報期間反覆重連
          peer.lastForcedRestartAt = Date.now();
          if (isVoiceOfferer(msg.from)) scheduleVoiceRestart(peer, true, true);
          else requestVoiceRestart(peer);
        }
      } else if (connected && peer.trackMuted && !senderNotConnected) {
        // 連通但短暫 mute（播報搶音訊）：先播回來，不重連；看門狗 25 秒才修
        if (peer.audio && peer.audio.paused) playRemoteAudio(peer);
      } else if (st === 'failed' || st === 'disconnected' || st === 'closed' ||
                 ice === 'failed' || ice === 'disconnected' ||
                 senderNotConnected) {
        // 我這邊或對方那邊連線壞了：安排 ICE restart 修復
        scheduleVoiceRestart(peer);
      } else if (MJ.voicePairRepairAction({
        connectionState: st, iceState: ice, trackMuted: !!peer.trackMuted, trackMutedMs: peer.trackMutedSince ? Date.now() - peer.trackMutedSince : 0,
        halfOpenMs: peer.halfOpenSince ? Date.now() - peer.halfOpenSince : 0,
        ageMs: Date.now() - (peer.createdAt || Date.now()),
        totalAgeMs: Date.now() - (peer.firstSeenAt || peer.createdAt || Date.now()),
        restartAttempts: peer.restartAttempts, recreations: peer.recreations,
        relayOnly: !!peer.relayOnly, gaveUp: !!peer.gaveUp
      }) !== 'none') {
        // 卡在 connecting 太久：看門狗也會處理，hello 先觸發一輪
        var act = MJ.voicePairRepairAction({
          connectionState: st, iceState: ice, trackMuted: !!peer.trackMuted, trackMutedMs: peer.trackMutedSince ? Date.now() - peer.trackMutedSince : 0,
          halfOpenMs: peer.halfOpenSince ? Date.now() - peer.halfOpenSince : 0,
          ageMs: Date.now() - (peer.createdAt || Date.now()),
          totalAgeMs: Date.now() - (peer.firstSeenAt || peer.createdAt || Date.now()),
          restartAttempts: peer.restartAttempts, recreations: peer.recreations,
          relayOnly: !!peer.relayOnly, gaveUp: !!peer.gaveUp
        });
        if (act === 'recreate-relay') recreateVoicePeer(msg.from, { relayOnly: true });
        else if (act === 'recreate') recreateVoicePeer(msg.from);
        else scheduleVoiceRestart(peer, true);
      } else if (MJ.voiceNeedsOffer({
        isOfferer: isVoiceOfferer(msg.from), connectionState: st, iceState: ice,
        hasRemoteDescription: !!peer.pc.remoteDescription,
        msSinceOffer: peer.lastOfferAt ? Date.now() - peer.lastOfferAt : 0
      })) {
        // clientId 較小者發起 offer；信令遺失時 4 秒後 hello 會再觸發重發
        makeVoiceOffer(peer);
      } else if (!isVoiceOfferer(msg.from) && !peer.pc.remoteDescription &&
                 Date.now() - peer.createdAt > 12000) {
        requestVoiceRestart(peer); // 等不到 offer，請發起方重新發
      }
      v.uiSig = ''; updateVoiceUI();
    } else if (msg.kind === 'rebuild') {
      // 對方請我一起把這條線換新。兩邊同時按的話，剛換過的就不再換，避免互相拆掉
      if (Date.now() - (v.rebuildAt[msg.from] || 0) < 4000) return;
      v.rebuildAt[msg.from] = Date.now();
      ensureVoicePeer(msg.from, msg.sid).lastHelloAt = Date.now();
      freshVoicePeer(msg.from, false, true);
    } else if (msg.kind === 'restart-request') {
      var pr = ensureVoicePeer(msg.from, msg.sid);
      pr.lastHelloAt = Date.now();
      if (msg.relay && !pr.relayOnly) {
        // 對方那邊判定直連修不回來，請我這邊重建強制中繼這一對
        recreateVoicePeer(msg.from, { relayOnly: true });
      } else if (isVoiceOfferer(msg.from)) {
        // 對方明確說他那邊沒連通：就算我這邊顯示已連通也要強制修，
        // 舊版被 connected 檢查擋下，是部分連通修不回來的原因之一。
        if (Date.now() - (pr.lastForcedRestartAt || 0) > 4000) {
          pr.lastForcedRestartAt = Date.now();
          scheduleVoiceRestart(pr, true, true);
        }
      }
    } else if (msg.kind === 'bye') {
      // 舊 session 的 bye 不要誤殺新 session 的連線
      var pb = v.peers[msg.from];
      if (pb && msg.sid && pb.sid && msg.sid !== pb.sid) return;
      delete v.reports[msg.from];
      closeVoicePeer(msg.from);
    } else if (msg.kind === 'offer' && msg.sdp) {
      // 舊 session 遲到的 offer/ice 不要誤殺新連線（ensureVoicePeer 會因
      // sid 不同先關掉現有 peer）：sid 對不上就忽略這則舊訊息。
      var pOld = v.peers[msg.from];
      if (pOld && msg.sid && pOld.sid && msg.sid !== pOld.sid) return;
      var p2 = ensureVoicePeer(msg.from, msg.sid);
      p2.lastHelloAt = Date.now();
      var collision = p2.makingOffer || p2.pc.signalingState !== 'stable';
      // 我是指定發起方且我的 offer 還新鮮：忽略對方 offer；
      // 我的 offer 已卡住超過 8 秒就讓步接受，避免雙方僵持。
      if (collision && isVoiceOfferer(msg.from) &&
          Date.now() - (p2.lastOfferAt || 0) < 8000) return;
      try {
        if (collision) await p2.pc.setLocalDescription({ type: 'rollback' });
        await p2.pc.setRemoteDescription(msg.sdp);
        await flushPendingIce(p2);
        var answer = await p2.pc.createAnswer();
        answer = { type: answer.type, sdp: MJ.voiceLowLatencySdp(answer.sdp, state.roomVoiceQuality) };
        await p2.pc.setLocalDescription(answer);
        publishVoice({ kind: 'answer', to: msg.from, oid: msg.oid, sdp: p2.pc.localDescription });
      } catch (e) { scheduleVoiceRestart(p2); }
    } else if (msg.kind === 'answer' && msg.sdp) {
      var p3 = v.peers[msg.from];
      if (!p3) return;
      if (msg.sid && p3.sid && msg.sid !== p3.sid) return; // 舊 session 忽略
      if (msg.oid && p3.offerId && msg.oid !== p3.offerId) return; // 上一條線的回覆晚到
      p3.lastHelloAt = Date.now();
      try {
        if (p3.pc.signalingState === 'have-local-offer') {
          await p3.pc.setRemoteDescription(msg.sdp);
          await flushPendingIce(p3);
        }
      } catch (e) { scheduleVoiceRestart(p3); }
    } else if (msg.kind === 'ice' && msg.candidate) {
      var p4old = v.peers[msg.from];
      if (p4old && msg.sid && p4old.sid && msg.sid !== p4old.sid) return;
      var p4 = ensureVoicePeer(msg.from, msg.sid);
      p4.lastHelloAt = Date.now();
      if (p4.pc.remoteDescription) {
        try { await p4.pc.addIceCandidate(msg.candidate); } catch (e) {}
      } else {
        p4.pendingIce.push(msg.candidate);
        if (p4.pendingIce.length > 100) p4.pendingIce.splice(0, p4.pendingIce.length - 100);
      }
    }
  }
  // 麥克風被系統中斷（來電、切換裝置、iOS 回收）時自動重抓並換到每條連線，
  // 不然別人會突然聽不到我、我自己完全不知道。
  var micReacquiring = false;
  function watchMicTracks(stream) {
    stream.getAudioTracks().forEach(function (track) {
      track.onended = function () {
        if (state.voice.on && state.voice.stream === stream) reacquireMic();
      };
    });
  }
  async function reacquireMic() {
    var v = state.voice;
    if (micReacquiring || !v.on) return;
    micReacquiring = true;
    try {
      var raw = await getMicStream();
      if (!v.on) { raw.getTracks().forEach(function (t) { t.stop(); }); return; }
      var old = v.stream, oldRaw = v.rawStream;
      var stream = processMicStream(raw);
      v.stream = stream;
      applyMicState();
      watchMicTracks(raw);
      var newTrack = stream.getAudioTracks()[0];
      Object.keys(v.peers).forEach(function (id) {
        var peer = v.peers[id];
        peer.pc.getSenders().forEach(function (sender) {
          if (sender.track && sender.track.kind === 'audio' && newTrack)
            sender.replaceTrack(newTrack).catch(function () { scheduleVoiceRestart(peer, true); });
        });
      });
      if (v.selfSource) { try { v.selfSource.disconnect(); } catch (e) {} }
      var made = makeAnalyser(raw);
      if (made) { v.selfAnalyser = made.analyser; v.selfSource = made.source; }
      if (oldRaw && oldRaw !== raw) oldRaw.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      publishVoiceHello();
    } catch (e) {
      v.note = '麥克風中斷了，請按「離開語音」再重新開啟語音';
      v.uiSig = ''; updateVoiceUI();
    }
    micReacquiring = false;
  }
  // 回到前景/網路恢復時主動修復：解鎖音訊、播回遠端聲音、打招呼觸發檢查
  function bindVoiceRecoveryEvents() {
    var v = state.voice;
    if (v.unlockBound) return;
    v.unlockBound = true;
    function recover() {
      if (!state.voice.on) return;
      unlockAllRemoteAudio();
      publishVoiceHello();
      voiceWatchdogTick();
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) recover();
    });
    window.addEventListener('pageshow', recover);
    window.addEventListener('online', recover);
  }
  // 麥克風三段退回：進階約束被某些瀏覽器拒絕（Overconstrained/TypeError）
  // 時自動退回基本約束、再退回 audio:true，不要直接開不起來。
  // 權限被拒（NotAllowed）不重試，避免一直跳權限視窗。
  async function getMicStream() {
    var attempts = [
      { audio: MJ.voiceMicConstraints(), video: false },
      { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false },
      { audio: true, video: false }
    ];
    var lastErr = null;
    for (var i = 0; i < attempts.length; i++) {
      try { return await navigator.mediaDevices.getUserMedia(attempts[i]); }
      catch (err) {
        lastErr = err;
        if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) throw err;
      }
    }
    throw lastErr;
  }
  async function enableVoice() {
    var v = state.voice;
    if (v.on || v.enabling) return;
    if (!voiceAllowed()) {
      toast('單人模式沒有語音，進大廳或開房間跟大家玩才能語音喔');
      return;
    }
    if (voiceNet.down || navigator.onLine === false) {
      voiceNet.down = true; v.auto = true; voiceNet.muted = false;
      try { localStorage.removeItem('catmj-voice-blocked'); } catch (e) {}
      v.uiSig = ''; updateVoiceUI();
      toast('現在沒有網路，連上後語音會自動打開');
      return;
    }
    if (!window.RTCPeerConnection || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      v.auto = false;
      try { localStorage.setItem('catmj-voice-blocked', '1'); } catch (e) {}
      v.note = '這個瀏覽器不支援語音通話，先用文字聊天也可以';
      v.uiSig = ''; updateVoiceUI();
      toast('這個瀏覽器不支援語音通話');
      return;
    }
    unlockAudioPlayback();
    v.enabling = true; v.uiSig = ''; updateVoiceUI();
    var stream = null;
    var turnReady = waitTurnServers(3000); // 跟麥克風權限同時進行，不多等
    try {
      stream = await getMicStream();
    } catch (err) {
      var name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError')
        v.note = '麥克風權限被拒絕，請在瀏覽器設定允許這個網站使用麥克風後再按一次開啟語音';
      else if (name === 'NotFoundError' || name === 'OverconstrainedError')
        v.note = '找不到麥克風（' + name + '），請確認裝置有麥克風後再試一次';
      else
        v.note = '麥克風開啟失敗（' + (name || '未知錯誤') + '），請再按一次開啟語音；還是不行請重新整理頁面再試';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        // 拒絕過麥克風就不要每次進大廳都跳權限；手動按開啟成功後會重新記住
        v.auto = false;
        try { localStorage.setItem('catmj-voice-blocked', '1'); } catch (e) {}
      }
      v.enabling = false;
      v.uiSig = ''; updateVoiceUI();
      toast('語音沒有開啟，遊戲可以照常玩');
      return;
    }
    await turnReady;
    if (!state.hallJoined && !state.mode && !state.token) { // 等允許的時候因為同名退回姓名頁
      if (stream) stream.getTracks().forEach(function (track) { track.stop(); });
      v.enabling = false; v.uiSig = ''; updateVoiceUI();
      return;
    }
    v.on = true; v.enabling = false;
    v.auto = true;
    try { localStorage.removeItem('catmj-voice-blocked'); } catch (e) {}
    v.muted = voiceNet.muted; voiceNet.muted = false;
    v.pttHeld = false;
    v.feedbackStreak = 0; v.feedbackGuardUntil = 0;
    v.stream = stream ? processMicStream(stream) : null;
    applyMicState();
    v.note = '';
    v.sid = 'v' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    duckBGM(true);
    setAudioSessionType(); ensureAudio(); // 開麥可能中斷 WebAudio，立刻 resume，音樂音效不要跟著消失
    if (stream) {
      var made = makeAnalyser(stream);
      if (made) { v.selfAnalyser = made.analyser; v.selfSource = made.source; }
      watchMicTracks(stream);
    }
    applyMicState();
    bindVoiceRecoveryEvents();
    publishVoiceHello();
    clearInterval(v.helloTimer);
    v.helloTimer = setInterval(function () { if (v.on) publishVoiceHello(); }, 5000);
    clearInterval(v.levelTimer);
    v.levelTimer = setInterval(voiceLevelTick, 120);
    clearInterval(v.watchdogTimer);
    v.watchdogTimer = setInterval(voiceWatchdogTick, 2000);
    v.uiSig = ''; updateVoiceUI();
    toast(v.mode === 'ptt' ? '語音開啟了，按住大按鈕說話' : v.scope === 'hall' ? (inOnlineRoom() ? '語音開啟了，大廳的人也聽得到' : '大廳語音開啟了，跟大家聊天吧') : '語音開啟了，邊打邊聊吧');
    publishHallPresence(); if (state.screen === 'hall') renderHall();
  }
  function toggleVoiceMute() {
    var v = state.voice;
    if (!v.on || !v.stream) return;
    v.muted = !v.muted;
    applyMicState();
    if (v.muted) v.speakingSelf = false;
    publishVoiceHello();
    v.uiSig = ''; updateVoiceUI();
  }
  function stopVoice(publishBye) {
    var v = state.voice;
    if (!v.on && !v.stream && !Object.keys(v.peers).length) { updateVoiceUI(); return; }
    if (publishBye && v.on) publishVoice({ kind: 'bye' });
    Object.keys(v.peers).slice().forEach(closeVoicePeer);
    clearInterval(v.helloTimer); clearInterval(v.levelTimer); clearInterval(v.watchdogTimer);
    v.helloTimer = null; v.levelTimer = null; v.watchdogTimer = null;
    if (v.selfSource) { try { v.selfSource.disconnect(); } catch (e) {} }
    v.selfSource = null; v.selfAnalyser = null;
    if (v.rawStream) v.rawStream.getTracks().forEach(function (track) { track.stop(); });
    if (v.stream && v.stream !== v.rawStream)
      v.stream.getTracks().forEach(function (track) { try { track.stop(); } catch (e) {} });
    v.stream = null; v.rawStream = null; v.micGainNode = null;
    v.on = false; v.muted = false; v.pttHeld = false; v.speakingSelf = false;
    v.feedbackStreak = 0; v.feedbackGuardUntil = 0;
    v.sid = null; v.note = ''; v.audioBlocked = false;
    v.reports = {}; v.rebuildAt = {}; v.silentFix = {};
    duckBGM(false);
    v.uiSig = ''; updateVoiceUI();
    publishHallPresence(); if (state.screen === 'hall') renderHall();
  }
  // 測試/除錯用：只回報連線狀態，不含任何牌局資訊
  window.__voiceDebug = function () {
    var v = state.voice;
    return {
      on: v.on, auto: v.auto, enabling: v.enabling, hallView: state.hallView,
      scope: v.scope, screen: state.screen, hallJoined: state.hallJoined,
      muted: v.muted, speakingSelf: v.speakingSelf,
      mode: v.mode, pttHeld: v.pttHeld, micEnabled: micCurrentlyEnabled(),
      micGain: v.micGain, remoteVolume: v.remoteVolume,
      feedbackGuard: Date.now() < v.feedbackGuardUntil,
      selfLevel: Math.round(analyserLevel(v.selfAnalyser) * 1000) / 1000,
      micTracks: v.stream ? v.stream.getAudioTracks().map(function (t) {
        return { enabled: t.enabled, readyState: t.readyState };
      }) : [],
      peers: Object.keys(v.peers).map(function (id) {
        var p = v.peers[id];
        return {
          id: id, connectionState: p.pc.connectionState, iceState: p.pc.iceConnectionState,
          signalingState: p.pc.signalingState, speaking: p.speaking,
          hasRemoteStream: !!p.remoteStream, name: peerDisplayName(p),
          status: peerVoiceStatus(p), audioBlocked: !!p.audioBlocked,
          restartAttempts: p.restartAttempts || 0, recreations: p.recreations || 0,
          restarting: !!p.restarting, gaveUp: !!p.gaveUp, trackMuted: !!p.trackMuted,
          lastIceError: p.lastIceError || null,
          audioPaused: p.audio ? p.audio.paused : null,
          audioMuted: p.audio ? p.audio.muted : null,
          audioVolume: p.audio ? p.audio.volume : null,
          remoteTracks: p.remoteStream ? p.remoteStream.getAudioTracks().map(function (t) {
            return { readyState: t.readyState, muted: t.muted };
          }) : []
        };
      })
    };
  };

  /* ---------------- init ---------------- */
  function init() {
    $('home-cat').innerHTML = avatarSVG('handsome', 88, '主人') + avatarSVG('beauty', 88, '老婆');
    if ($('entry-cat')) $('entry-cat').innerHTML = avatarSVG('handsome', 88, '主人') + avatarSVG('beauty', 88, '老婆');
    $('rules-text').innerHTML = rulesHTML();
    setMoneyInputs('', state.moneySettings);
    setMoneyInputs('lobby-', state.moneySettings);
    updateLobbyMoneyUI();
    renderAvatarPicker(); updateSelectedAvatarUI();
    $('sticker-row').innerHTML = STICKERS.map(function (st) {
      return '<button type="button" class="sticker-btn" data-sticker="' + st.id +
        '" aria-label="送出表情 ' + st.label + '"><span class="sticker-btn-emoji">' + st.emoji +
        '</span><span>' + st.label + '</span></button>';
    }).join('');
    Array.prototype.forEach.call($('sticker-row').children, function (btn) {
      btn.addEventListener('click', function () { sendSticker(btn.getAttribute('data-sticker')); });
    });
    $('quick-row').innerHTML = QUICK.map(function (q) {
      return '<button class="quick-btn">' + esc(q) + '</button>';
    }).join('');
    Array.prototype.forEach.call($('quick-row').children, function (btn) {
      btn.addEventListener('click', function () { ensureAudio(); sendChat(btn.textContent); });
    });
    if (state.nickname) { $('nickname').value = state.nickname; $('entry-nickname').value = state.nickname; }
    syncNameInputs(state.nickname || $('nickname').value || '主人');
    showScreen('entry'); // 已記住姓名者稍後在 init 尾端自動回大廳（邀請連結/示意圖除外）
    refreshToggles();
    // 每次點按都喚醒播報（不只第一次）：Chrome 卡住後使用者點任何地方就能恢復
    document.addEventListener('pointerdown', function () {
      var wake = function () { ensureAudio(); unlockSpeech(); };
      if (window.__oldIpad && SND.isRunning()) afterPaint(wake); else wake(); // 舊 iPad：聲音本來就開著，先顧畫面
    });
    document.addEventListener('touchend', function () { ensureAudio(); }, { passive: true });
    bindFingerTaps();
    document.querySelectorAll('.version-tag').forEach(function (el) { el.addEventListener('click', showTapTimes); });
    document.addEventListener('keydown', function () { ensureAudio(); unlockSpeech(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) ensureAudio(); });
    window.addEventListener('pageshow', function () { ensureAudio(); });
    window.addEventListener('focus', function () { ensureAudio(); });
    if ($('btn-test-sound')) $('btn-test-sound').addEventListener('click', testSound);
    updateAudioStatus();
    if (speechSupported()) {
      ANN.watchVoices();
    }
    ['money-base', 'money-per-tai'].forEach(function (id) {
      $(id).addEventListener('input', function () { onMoneyInput(''); });
      $(id).addEventListener('change', function () { onMoneyInput(''); });
    });
    ['lobby-money-base', 'lobby-money-per-tai'].forEach(function (id) {
      $(id).addEventListener('input', function () { onMoneyInput('lobby-'); });
      $(id).addEventListener('change', function () { onMoneyInput('lobby-'); });
    });
    $('vq-quality').addEventListener('click', function () { setVoiceQuality('quality'); });
    $('vq-balance').addEventListener('click', function () { setVoiceQuality('balance'); });
    $('vq-speed').addEventListener('click', function () { setVoiceQuality('speed'); });
    if (window.MJPhotos) {
      MJPhotos.init({ toast: toast, connected: function () { return !!(state.mqtt && state.mqtt.connected); },
        publish: function (msg) { mqttPublish(topicPhoto(), msg); }, arrived: function () {},
        chosen: function (id) { selectAvatar(id); renderAvatarPicker(); $('avatar-grid').scrollIntoView({ block: 'start' }); toast('換成你的照片了'); } });
      MJPhotos.bind();
    }
    $('btn-avatar-select').addEventListener('click', openAvatarPicker);
    $('btn-entry-avatar').addEventListener('click', openAvatarPicker);
    HALL.bindUI(); // 姓名頁、選遊戲、開房間、大廳選單的按鈕
    $('room-name-input').addEventListener('change', function () {
      if (state.mode !== 'host') return;
      state.roomName = MJ.normalizeRoomName(this.value, state.nickname);
      this.value = state.roomName;
      $('lobby-title').textContent = state.roomName;
      broadcastLobby(); publishHallRoomAd();
      toast('房間名稱改成「' + state.roomName + '」了');
    });
    $('btn-close-avatar').addEventListener('click', closeAvatarPicker);
    $('avatar-overlay').addEventListener('click', function (e) {
      if (e.target === $('avatar-overlay')) closeAvatarPicker();
    });
    $('btn-records').addEventListener('click', openRecords);
    $('btn-close-records').addEventListener('click', closeRecords);
    $('records-overlay').addEventListener('click', function (e) {
      if (e.target === $('records-overlay')) closeRecords();
    });
    $('btn-clear-records').addEventListener('click', function () {
      if (window.confirm('確定要清除全部戰績嗎？')) { saveRecords([]); renderRecords(); toast('戰績清除了'); }
    });
    bindLbUI();
    $('btn-leaderboard').addEventListener('click', openLeaderboard);
    $('btn-close-leaderboard').addEventListener('click', closeLeaderboard);
    $('leaderboard-overlay').addEventListener('click', function (e) {
      if (e.target === $('leaderboard-overlay')) closeLeaderboard();
    });
    $('btn-clear-leaderboard').addEventListener('click', function () {
      if (window.confirm('確定要清除家人排行榜嗎？')) {
        saveLeaderboard({ entries: [], counted: loadLeaderboard().counted });
        renderLeaderboard(); toast('排行榜清除了');
      }
    });
    $('hu-overlay').addEventListener('click', finishHuAnimation);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeAvatarPicker(); closeRecords(); closeLeaderboard(); closeKickConfirm(); closeTestMenu(); }
    });
    $('btn-single').addEventListener('click', function () { cancelJoinSearch(); openSingleSetup(); });
    $('btn-test-menu').addEventListener('click', function () { cancelJoinSearch(); openTestMenu(); });
    $('btn-test-hu').addEventListener('click', function () { closeTestMenu(); startHuTest(); });
    $('btn-test-ting4').addEventListener('click', function () { closeTestMenu(); startHuTest('ting4'); });
    $('btn-test-spectator').addEventListener('click', function () { startSpectatorTest(); });
    $('btn-test-layout').addEventListener('click', openLayoutTest);
    $('btn-menu-layout-test').addEventListener('click', function () { window.__closeGameMenu(); openLayoutTest(); });
    $('btn-layout-test-start').addEventListener('click', startLayoutTest);
    $('btn-layout-test-close').addEventListener('click', function () { sfx('click'); closeLayoutTest(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-lt]'), function (btn) {
      btn.addEventListener('click', function () {
        ensureAudio(); sfx('click');
        setLayoutTestOpt(btn.getAttribute('data-lt'), btn.getAttribute('data-v'));
      });
    });
    $('btn-close-test').addEventListener('click', function () { ensureAudio(); sfx('click'); closeTestMenu(); });
    $('test-overlay').addEventListener('click', function (e) {
      if (e.target === $('test-overlay')) closeTestMenu();
    });
    $('btn-host').addEventListener('click', function () { cancelJoinSearch(); startHost(); });
    $('btn-join-show').addEventListener('click', function () {
      $('join-box').classList.toggle('hidden');
      if (!$('join-box').classList.contains('hidden')) $('join-code').focus();
    });
    $('btn-join-code').addEventListener('click', joinByRoomCode);
    $('join-role-player').addEventListener('click', function () {
      ensureAudio(); sfx('click'); state.joinAsSpectator = false; updateJoinRoleUI();
    });
    $('join-role-spectator').addEventListener('click', function () {
      ensureAudio(); sfx('click'); state.joinAsSpectator = true; updateJoinRoleUI();
      toast('觀戰模式：房滿或已開局也能進去看');
    });
    updateJoinRoleUI();
    $('btn-switch-role').addEventListener('click', function () {
      ensureAudio(); sfx('click');
      if (state.mode !== 'guest') return;
      mqttPublish(topicToHost(), { type: 'switch-role', clientId: state.clientId,
        spectator: !state.spectator });
    });
    $('btn-join-cancel').addEventListener('click', function () { ensureAudio(); cancelJoinSearch(); });
    $('join-code').addEventListener('input', function () {
      this.value = this.value.replace(/\D/g, '').slice(0, 4);
      hideJoinError();
    });
    $('join-code').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') joinByRoomCode();
    });
    $('btn-join').addEventListener('click', function () {
      var inv = parseInvite($('join-link').value);
      if (!inv) { showJoinError('連結看不懂，請貼上完整的邀請連結，或改輸入 4 碼房號。'); return; }
      cancelJoinSearch();
      hideJoinError();
      startGuest(inv.token, inv.roomCode, state.joinAsSpectator);
    });
    $('btn-copy-code').addEventListener('click', function () {
      if (!state.roomCodeReady) { toast('房號產生中，馬上就好，請等一下下'); return; }
      var code = state.roomCode || '';
      if (navigator.clipboard) navigator.clipboard.writeText(code).then(function () { toast('房號 ' + code + ' 複製好了，告訴大家吧'); });
      else toast('房號是 ' + code);
    });
    $('btn-copy-link').addEventListener('click', function () {
      var link = $('invite-link').value;
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () { toast('連結複製好了，傳給大家吧'); });
      else { $('invite-link').select(); document.execCommand('copy'); toast('連結複製好了'); }
    });
    $('btn-start-match').addEventListener('click', hostStartMatch);
    // 單人面板：一風/一圈＋電腦難度，選好按開始；選過記住
    Array.prototype.forEach.call(document.querySelectorAll('.single-rounds-btn'), function (b) {
      b.addEventListener('click', function () {
        ensureAudio(); sfx('click');
        state.matchRounds = MJ.normalizeRoundsTotal(b.dataset.rounds);
        saveMatchSettings(); updateMatchSettingsUI();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.single-ai-btn'), function (b) {
      b.addEventListener('click', function () {
        ensureAudio(); sfx('click');
        state.aiLevel = MJ.normalizeAiLevel(b.dataset.ai);
        saveMatchSettings(); updateMatchSettingsUI();
      });
    });
    $('btn-single-resume').addEventListener('click', resumeSingle);
    $('btn-single-start').addEventListener('click', function () {
      ensureAudio(); sfx('click'); closeSingleSetup(); startSingle();
    });
    $('btn-single-cancel').addEventListener('click', function () {
      ensureAudio(); sfx('click'); closeSingleSetup();
    });
    $('single-setup-overlay').addEventListener('click', function (e) {
      if (e.target === $('single-setup-overlay')) closeSingleSetup();
    });
    // 等待房間房主設定：一風/一圈＋電腦難度，同步客人與大廳房間卡
    Array.prototype.forEach.call(document.querySelectorAll('.match-rounds-btn'), function (b) {
      b.addEventListener('click', function () {
        ensureAudio(); sfx('click');
        setRoomMatchSettings(Number(b.dataset.rounds), state.roomAiLevel);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.match-ai-btn'), function (b) {
      b.addEventListener('click', function () {
        ensureAudio(); sfx('click');
        setRoomMatchSettings(state.roomRounds, b.dataset.ai);
      });
    });
    var matchLengthSel = $('match-length');
    if (matchLengthSel) {
      matchLengthSel.value = String(state.matchRounds);
      matchLengthSel.addEventListener('change', function () {
        state.matchRounds = MJ.normalizeRoundsTotal(matchLengthSel.value);
        saveMatchSettings(); updateMatchSettingsUI();
      });
    }
    updateMatchSettingsUI();
    $('btn-kick-confirm').addEventListener('click', function () { ensureAudio(); confirmKick(); });
    $('btn-kick-cancel').addEventListener('click', function () { ensureAudio(); sfx('click'); closeKickConfirm(); });
    $('kick-overlay').addEventListener('click', function (e) {
      if (e.target === $('kick-overlay')) closeKickConfirm();
    });
    $('btn-leave-lobby').addEventListener('click', leaveToHome);
    $('btn-lobby-invite').addEventListener('click', function () { ensureAudio(); sfx('click'); showMjInvite(); });
    $('mj-invite-close').addEventListener('click', function () { $('mj-invite').style.display = 'none'; });
    $('mj-invite-copy').addEventListener('click', copyMjInvite);
    $('btn-leave-confirm-yes').addEventListener('click', function () {
      ensureAudio(); sfx('click'); closeLeaveConfirm(true);
    });
    $('btn-home-confirm-yes').addEventListener('click', function () { closeHomeConfirm(true); });
    $('btn-home-confirm-no').addEventListener('click', function () { closeHomeConfirm(false); });
    $('btn-leave-confirm-no').addEventListener('click', function () {
      ensureAudio(); sfx('click'); closeLeaveConfirm(false);
    });
    $('btn-exit').addEventListener('click', function () { closeGameMenu(); requestLeaveMahjong(); });
    $('btn-autoplay').addEventListener('click', function () { toggleAutoplay(); closeGameMenu(); });
    $('btn-autodraw').addEventListener('click', function () { ensureAudio(true); sfx('click'); setAutoDraw(!state.autoDraw); });
    // 頂欄收進「☰ 選單」：代打/音樂/音效/播報/特寫/規則/離開都在裡面，
    // 省下高度給牌桌與手牌；選單按鈕大字，老人家好找。
    function closeGameMenu() { $('game-menu').classList.add('hidden'); }
    window.__closeGameMenu = closeGameMenu;
    $('btn-game-menu').addEventListener('click', function () {
      ensureAudio(); sfx('click');
      $('btn-exit').textContent = state.mode === 'host' && canHandOver() && MJ.hostHeirs(state.lobbySeats, state.clientId).length ? '離開（換別人當房主）' : '離開牌局';
      $('game-menu').classList.toggle('hidden');
    });
    document.addEventListener('pointerdown', function (e) {
      var menu = $('game-menu');
      if (menu.classList.contains('hidden')) return;
      var t = e.target;
      if (t.closest && (t.closest('#game-menu') || t.closest('#btn-game-menu'))) return;
      closeGameMenu();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeGameMenu();
    });
    function openRules() {
      closeGameMenu();
      $('rules-text').innerHTML = rulesHTML();
      $('rules-overlay').classList.remove('hidden');
    }
    $('btn-voice-check').addEventListener('click', function () { closeGameMenu(); runVoiceCheck(); });
    $('btn-voice-check-hall').addEventListener('click', function () { closeHallMenu(); runVoiceCheck(); });
    $('btn-voice-check-again').addEventListener('click', runVoiceCheck);
    $('voice-map-box').addEventListener('click', onVoiceFixClick);
    $('btn-voice-copy').addEventListener('click', function () {
      var text = voiceDiagText();
      (navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
        toast('診斷資料複製好了，可以貼上傳給我');
      }).catch(function () { window.prompt('請長按全選後複製', text); });
    });
    $('btn-voice-check-close').addEventListener('click', closeVoiceCheck);
    $('btn-rules').addEventListener('click', openRules);
    $('btn-rules-home').addEventListener('click', openRules);
    var installBtn = $('btn-install-hall');
    if (installBtn) installBtn.addEventListener('click', function () { closeHallMenu(); openInstallHelp(); });
    $('btn-close-rules').addEventListener('click', function () { $('rules-overlay').classList.add('hidden'); });
    ['toggle-music', 'toggle-music-home'].forEach(function (id) { $(id).addEventListener('click', toggleMusic); });
    document.querySelectorAll('.orientation-btn').forEach(function (b) {
      b.addEventListener('click', function () { setOrientation(b.dataset.orientation); });
    });
    applyOrientation();
    ['toggle-sfx', 'toggle-sfx-home', 'toggle-sfx-hall'].forEach(function (id) { $(id).addEventListener('click', toggleSfx); });
    ['toggle-announce', 'toggle-announce-home'].forEach(function (id) { $(id).addEventListener('click', toggleAnnounce); });
    ['toggle-turn-announce'].forEach(function (id) { $(id).addEventListener('click', toggleTurnAnnounce); });
    ['announce-style-name'].forEach(function (id) { $(id).addEventListener('click', function () { setAnnounceStyle('name'); }); });
    ['announce-style-tile'].forEach(function (id) { $(id).addEventListener('click', function () { setAnnounceStyle('tile'); }); });
    refreshAnnounceStyle();
    ['xslow', 'slow', 'medium', 'fast', 'xfast'].forEach(function (speed) {
      ['announce-speed-' + speed].forEach(function (id) {
        $(id).addEventListener('click', function () { setAnnounceSpeed(speed); });
      });
    });
    refreshAnnounceSpeed();
    [0, 1000, 2000, 3000].forEach(function (ms) {
      ['discard-pause-' + ms].forEach(function (id) {
        $(id).addEventListener('click', function () { setDiscardPause(ms); });
      });
    });
    refreshDiscardPause();
    refreshHandSort();
    ['toggle-zoom', 'toggle-zoom-home'].forEach(function (id) { $(id).addEventListener('click', toggleZoom); });
    function openChat() {
      state.chatOpen = true; state.unread = 0;
      CHAT_BADGES.forEach(function (id) {
        var badge = $(id); if (badge) badge.classList.add('hidden');
      });
      $('btn-float-chat').classList.remove('has-unread');
      $('btn-game-menu').classList.remove('has-unread');
      $('chat-title').textContent = hallChatOn() ? '大廳聊天' : '聊天室';
      $('chat-panel').classList.add('open');
      var hist = $('chat-history'); hist.scrollTop = hist.scrollHeight;
    }
    function closeChat() {
      state.chatOpen = false;
      $('chat-panel').classList.remove('open');
    }
    window.__openChat = openChat; window.__closeChat = closeChat;
    $('btn-float-chat').addEventListener('click', function () {
      if (state.chatOpen) closeChat(); else openChat();
    });
    // 聊天併入選單（橫向只留選單鈕）：選單第一項開聊天室
    $('btn-menu-chat').addEventListener('click', function () {
      ensureAudio(); sfx('click'); closeGameMenu(); openChat();
    });
    document.addEventListener('pointerdown', function (e) {
      if (!state.chatOpen) return;
      var t = e.target;
      if (t.closest && (t.closest('#chat-panel') || t.closest('#btn-float-chat') || t.closest('#btn-menu-chat') || t.closest('#btn-lobby-chat') || t.closest('#b2-btn-hallchat') || t.closest('#b2-btn-chat') || t.closest('#btn-hall-chat') || t.closest('#btn-hall-chat-mahjong') || t.closest('#btn-hall-chat-big2') || t.closest('#btn-hall-chat-idiot2'))) return;
      closeChat();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.chatOpen) closeChat();
    });
    $('btn-send-chat-panel').addEventListener('click', function () {
      sendChat($('chat-panel-input').value); $('chat-panel-input').value = '';
    });
    $('chat-panel-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { sendChat($('chat-panel-input').value); $('chat-panel-input').value = ''; }
    });
    $('btn-lobby-chat').addEventListener('click', openChat);
    $('btn-hall-chat').addEventListener('click', openChat);
    $('btn-hall-chat-mahjong').addEventListener('click', openChat);
    $('btn-hall-chat-big2').addEventListener('click', openChat);
    $('btn-hall-chat-idiot2').addEventListener('click', openChat);
    $('btn-close-chat').addEventListener('click', closeChat);
    // 點玩家頭像/名牌/門前牌/棄牌池 -> 該家資訊；點中央牌池空白/中央風向徽章 -> 四家總覽
    $('game').addEventListener('click', function (e) {
      if (!state.view) return;
      var t = e.target;
      if (!t.closest) return;
      if (t.closest('#hand') || t.closest('#action-bar') || t.closest('#chi-options') ||
          t.closest('#btn-float-chat') || t.closest('#float-ptt') || t.closest('.voice-bar') || t.closest('#topbar') ||
          t.closest('#btn-game-menu') || t.closest('#game-menu') ||
          t.closest('#spectator-bar')) return;
      // 觀戰者點玩家頭像 = 切換觀看對象（點名牌/門前牌/棄牌池仍看資訊）
      if (state.spectator) {
        var avatarEl = t.closest('.avatar-wrap');
        if (avatarEl) {
          var watchSeat = Number(avatarEl.getAttribute('data-seat'));
          if (watchSeat >= 0 && watchSeat <= 3)
            setWatchIdentity(state.identityOfGameSeat[watchSeat]);
          return;
        }
      }
      // 點棄牌池（任一家）或中央牌桌 -> 四家棄牌滿屏；點頭像/名牌/門前牌 -> 該家牌背+吃碰
      if (t.closest('[data-info-pool]') || t.closest('#pool-bottom') || t.closest('#pool-top') ||
          t.closest('#pool-left') || t.closest('#pool-right')) { openPlayerInfo('all', 'pool'); return; }
      var seatEl = t.closest('[data-info-seat]');
      if (seatEl) {
        var clickSeat = Number(seatEl.getAttribute('data-info-seat'));
        // 點頭像或門前牌：四家門前牌，被點的第一個、依出手順序往下；
        // 點名牌/牌背：該家牌背與吃碰牌（觀戰者點頭像已在上面切換觀看）
        if (t.closest('.avatar-wrap') || t.closest('#own-avatar') ||
            t.closest('.melds') || t.closest('#own-melds'))
          openPlayerInfo(clickSeat, 'melds');
        else openPlayerInfo(clickSeat, 'player');
        return;
      }
      if (t.closest('#field') || t.closest('#center-badge')) openPlayerInfo('all', 'pool');
    });
    $('player-info').addEventListener('click', function (e) {
      var head = e.target.closest ? e.target.closest('[data-info-open]') : null;
      if (head) openPlayerInfo(Number(head.getAttribute('data-info-open')), 'player');
    });
    $('btn-close-player-info').addEventListener('click', closePlayerInfo);
    $('btn-player-info-all').addEventListener('click', function () { openPlayerInfo('all', state.infoMode === 'pool' ? 'melds' : 'pool', state.infoStartSeat); });
    document.addEventListener('pointerdown', function (e) {
      if (state.infoSeat === null) return;
      var t = e.target;
      if (t.closest && (t.closest('#player-info') || t.closest('[data-info-seat]') || t.closest('[data-info-pool]') ||
          t.closest('#field') || t.closest('#center-badge'))) return;
      closePlayerInfo();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.infoSeat !== null) closePlayerInfo();
    });
    $('voice-bar-game').addEventListener('click', function (e) { if (e.target.closest('#btn-hint')) onHintClick(); });
    $('hint-box').addEventListener('click', function () { if (state.hint) { state.hint.open = false; render(); } });
    window.__openPlayerInfo = openPlayerInfo; window.__closePlayerInfo = closePlayerInfo;
    ['voice-bar-hall', 'voice-bar-lobby', 'voice-bar-game', 'voice-bar-big2', 'voice-bar-stairs', 'voice-bar-banqi', 'voice-bar-draw', 'voice-bar-sketch', 'voice-bar-bluff', 'voice-bar-camel', 'voice-bar-richman', 'voice-bar-eleven', 'voice-bar-spy', 'voice-bar-boom', 'voice-bar-bang', 'voice-bar-avalon', 'voice-bar-tale'].forEach(function (id) {
      $(id).addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-voice-act]') : null;
        if (!btn) {
          if (e.target.closest && e.target.closest('.voice-peers')) runVoiceCheck(); // 點每個人的狀態也能打開連線圖
          return;
        }
        ensureAudio();
        var act = btn.getAttribute('data-voice-act');
        if (act === 'toggle') {
          if (id === 'voice-bar-game') setVoiceExpanded(!state.voice.barExpanded);
          else if (id === 'voice-bar-big2') {
            state.voice.barExpanded = !state.voice.barExpanded;
            state.voice.uiSig = ''; updateVoiceUI();
          }
          return;
        }
        if (act === 'enable') enableVoice();
        else if (act === 'map') runVoiceCheck();
        else if (act === 'unblock') { unlockAudioPlayback(); toast('聲音開啟了，應該聽得到了'); }
        else if (act === 'mute') toggleVoiceMute();
        else if (act === 'mode')
          setVoiceMode(state.voice.mode === 'ptt' ? 'free' : 'ptt');
        else if (act === 'leave') {
          state.voice.auto = false; // 自己離開語音：這次不再自動開
          stopVoice(true); toast('離開語音了');
        }
        // 操作後自動收起不擋牌局。麻將切換模式也收起（說話按鈕一直都在）；
        // 大老二切換模式先保持展開，讓玩家能接著按住說話。
        if (id === 'voice-bar-game' && act !== 'ptt') setVoiceExpanded(false);
        if (id === 'voice-bar-big2' && act !== 'mode' && act !== 'ptt') {
          state.voice.barExpanded = false;
          state.voice.uiSig = ''; updateVoiceUI();
        }
        // ptt 按鈕用 pointer 事件（按住/放開），click 不處理
      });
      // 按住說話：pointerdown 開始收音；放開在 document 監聽，
      // 按鈕因狀態更新重繪也不會卡住收音。
      $(id).addEventListener('pointerdown', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-voice-act="ptt"]') : null;
        if (!btn) return;
        e.preventDefault();
        ensureAudio();
        setPttHeld(true);
      });
      $(id).addEventListener('contextmenu', function (e) {
        if (e.target.closest && e.target.closest('[data-voice-act="ptt"]')) e.preventDefault();
      });
    });
    document.addEventListener('pointerdown', function (e) {
      if (!state.voice.barExpanded || state.big2Active) return;
      if (e.target.closest && e.target.closest('#voice-bar-game')) return;
      setVoiceExpanded(false);
    });
    ['pointerup', 'pointercancel'].forEach(function (evt) {
      document.addEventListener(evt, function () {
        if (state.voice.pttHeld) setPttHeld(false);
      });
    });
    window.addEventListener('blur', function () {
      if (state.voice.pttHeld) setPttHeld(false);
    });
    // 旋轉/改視窗大小後重算按鈕位置與棄牌大小。iPhone 旋轉當下
    // viewport/safe-area 會分幾步穩定，只算一次可能量到未穩定尺寸、
    // 棄牌被壓扁不恢復（老婆真機回報），所以 rAF＋多次延遲重算，
    // 並自檢棄牌高度，被壓扁就強制基本尺寸再精算。
    var actionLayoutTimers = [];
    function relayoutAfterResize() {
      if (!state.view) return;
      layoutActionBar(state.view);
      layoutTable();
      var landscape = window.matchMedia &&
        window.matchMedia('(orientation: landscape)').matches;
      if (!landscape) return;
      var flat = false;
      ['pool-left', 'pool-right', 'pool-top', 'pool-bottom'].forEach(function (id) {
        var el = $(id), t = el && el.querySelector('.tile.sz-pool');
        if (!t) return;
        var r = t.getBoundingClientRect();
        if (r.width > 4 && r.height < r.width * 1.15) flat = true;
      });
      if (flat) {
        ['pool-left', 'pool-right', 'pool-top', 'pool-bottom'].forEach(function (id) {
          var el = $(id);
          if (!el) return;
          var side = id === 'pool-left' || id === 'pool-right';
          el.style.setProperty('--pool-tile-w', side ? '21px' : '24px');
          el.style.setProperty('--pool-max-w', side ? '176px' : '100%');
        });
        setTimeout(function () { if (state.view) layoutDiscardPools(); }, 120);
      }
    }
    function scheduleActionLayout() {
      actionLayoutTimers.forEach(clearTimeout);
      actionLayoutTimers = [0, 80, 300, 700, 1300].map(function (ms) {
        return setTimeout(function () {
          if (window.requestAnimationFrame)
            window.requestAnimationFrame(relayoutAfterResize);
          else relayoutAfterResize();
        }, ms);
      });
    }
    window.addEventListener('resize', scheduleActionLayout);
    window.addEventListener('resize', function () { setTimeout(placeWatchLabel, 300); });
    window.addEventListener('orientationchange', scheduleActionLayout);
    if (window.visualViewport)
      window.visualViewport.addEventListener('resize', scheduleActionLayout);
    window.addEventListener('beforeunload', function () {
      if (state.voice.on) publishVoice({ kind: 'bye' });
      if (state.mode === 'host') { if (!handOffHost()) publishHallRoomClosed(); stopRoomCodeChannel(); }
      if (window.Big2 && Big2.isHost() && !Big2.onBeforeUnload()) publishHallRoomClosed();
    });
    updateVoiceUI();
    // invite link in URL -> guest join screen prefilled
    var params = new URLSearchParams(location.search);
    if (params.get('k')) {
      if (!state.nickname || state.nickname === '主人') {
        $('nickname').value = '老婆';
        if (!localStorage.getItem('catmj-avatar')) { state.avatarId = 'beauty'; updateSelectedAvatarUI(); }
      }
      $('join-box').classList.remove('hidden');
      $('join-link').value = location.href;
      state.pendingInvite = { token: params.get('k'), roomCode: params.get('room') || '' };
      $('btn-enter-hall').textContent = '進入邀請房間';
      if (!state.nickname || state.nickname === '主人') $('entry-nickname').value = '老婆';
      toast('收到邀請了！確認姓名後按「進入邀請房間」');
    }
    if (params.get('demo')) demoHook(params.get('demo'));
    else if (!state.pendingInvite && state.nickname) {
      // 頁面被 Chrome/自動更新重載：姓名已記住就直接回大廳，不停在輸入姓名頁；
      // 重載前在麻將房間清單就回清單，否則回選遊戲。
      var savedView = null, savedMulti = false;
      try { savedView = sessionStorage.getItem('catmj-hall-view'); savedMulti = !!sessionStorage.getItem('catmj-hall-multi'); } catch (e) {}
      enterHall({ auto: true, view: savedView, multi: savedMulti });
    }
  }
  // scripted states for screenshots / smoke tests: ?demo=game|action|chat|settle
  function demoHook(demo) {
    if (!demo) return;
    if (demo.indexOf('big2') === 0 && window.Big2) { Big2.demo(demo); return; }
    function mulberry32(a) {
      return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        var t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      };
    }
    if (demo === 'entry') {
      state.nickname = '主人'; syncNameInputs('主人'); showScreen('entry');
      window.__demoReady = true; return;
    }
    if (demo === 'hall' || demo === 'hallrooms' || demo === 'hallbig2') {
      state.nickname = '主人'; state.avatarId = 'handsome'; syncNameInputs('主人');
      state.hallJoined = true; state.voice.scope = 'hall';
      var nowD = Date.now();
      state.hallPeople = {
        'demo-wife': { clientId: 'demo-wife', name: '老婆', avatar: 'beauty', status: 'hall', voiceOn: true, speaking: true, ts: nowD },
        'demo-mom': { clientId: 'demo-mom', name: '媽媽', avatar: 'aunt', status: 'hall', voiceOn: false, speaking: false, ts: nowD },
        'demo-dad': { clientId: 'demo-dad', name: '爸爸', avatar: 'uncle', status: 'hall', voiceOn: true, speaking: false, ts: nowD }
      };
      state.hallRooms = {
        'demo-room-1': { roomId: 'demo-room-1', roomCode: '1234', name: '老婆的房間', hostName: '老婆', hostClientId: 'demo-wife', humans: 3, spectators: 1, status: 'waiting', roundsTotal: 4, aiLevel: 'hard', ts: nowD },
        'demo-room-2': { roomId: 'demo-room-2', roomCode: '5678', name: '媽媽的房間', hostName: '媽媽', hostClientId: 'demo-mom', humans: 4, spectators: 0, status: 'playing', ts: nowD - 1000 },
        'demo-room-3': { roomId: 'demo-room-3', roomCode: '9012', name: '阿純的房間', hostName: '阿純', hostClientId: 'demo-pure', humans: 2, spectators: 0, status: 'waiting', ts: nowD - 2000 },
        'demo-room-4': { roomId: 'demo-room-4', roomCode: '3456', name: '爸爸的房間', hostName: '爸爸', hostClientId: 'demo-dad', humans: 1, spectators: 0, status: 'playing', ts: nowD - 3000 },
        'demo-big2-1': { roomId: 'demo-big2-1', game: 'big2', roomCode: '', name: '老婆的房間', hostName: '老婆', hostClientId: 'demo-wife', humans: 2, spectators: 0, status: 'waiting', seatClientIds: ['demo-wife', 'demo-mom', '', ''], ts: nowD }
      };
      state.hallView = demo === 'hallrooms' ? 'mahjong' : demo === 'hallbig2' ? 'big2' : 'games'; state.hallMulti = demo !== 'hall';
      showScreen('hall'); renderHall();
      window.__demoReady = true; return;
    }
    if (demo === 'avatar') {
      state.avatarId = 'panda'; renderAvatarPicker(); updateSelectedAvatarUI();
      $('avatar-overlay').classList.remove('hidden');
      window.__demoReady = true; return;
    }
    if (demo === 'records') {
      renderRecords([
        { id: 'demo1', date: '2026-12-19T19:30:00+08:00', mode: '連線（房主）', rank: 1, net: 690, huCount: 3 },
        { id: 'demo2', date: '2026-12-18T21:05:00+08:00', mode: '單人', rank: 2, net: 120, huCount: 2 },
        { id: 'demo3', date: '2026-12-17T20:12:00+08:00', mode: '連線（客人）', rank: 4, net: -450, huCount: 1 }
      ]);
      $('records-overlay').classList.remove('hidden');
      window.__demoReady = true; return;
    }
    if (demo === 'leaderboard') {
      renderLeaderboard([
        { name: '老婆', net: 1250, hu: 18, matches: 12 },
        { name: '主人', net: 640, hu: 12, matches: 12 },
        { name: '媽媽', net: -320, hu: 9, matches: 10 },
        { name: '爸爸', net: -1570, hu: 6, matches: 11 },
        { name: '阿伯', net: -2100, hu: 4, matches: 12 }
      ]);
      $('leaderboard-overlay').classList.remove('hidden');
      window.__demoReady = true; return;
    }
    if (demo.indexOf('lb') === 0) {
      // 雲端排行榜示意：種子假資料只進本機快取，不碰真 Firebase
      LB.setDemoMode();
      state.nickname = '隆正'; state.avatarId = 'handsome'; syncNameInputs('隆正');
      state.hallJoined = true; showScreen('hall'); renderHall();
      var lbAvatars = { '隆正': 'handsome', '老婆': 'beauty', '媽媽': 'aunt', '姊姊': 'sister' };
      var lbSeed = {}, lbSeq = 0, lbNow = Date.now();
      // 逐人生成勝/負紀錄湊出示意圖的積分與勝負場（其他家 0 分不影響其榜分）
      function lbSeedPlayer(game, type, difficulty, name, target, wins, losses) {
        var lossPts = game === 'big2' ? -15 : -8;
        var winSum = target - lossPts * losses;
        var others = type === 'human'
          ? Object.keys(lbAvatars).filter(function (n) { return n !== name; })
            .map(function (n) {
              return { name: n, human: true, avatar: lbAvatars[n], money: 0, points: 0, rank: 2 };
            })
          : AI_NAMES.map(function (n, i) {
              return { name: n, human: false, avatar: AI_AVATARS[i], money: 0, points: 0, rank: i + 2 };
            });
        function addRecord(pts, rank) {
          lbSeed['demo-lb-' + (lbSeq++)] = {
            ts: lbNow - (400 - lbSeq) * 3600000, game: game, type: type,
            difficulty: difficulty,
            players: [{ name: name, human: true, avatar: lbAvatars[name],
              money: pts * 8, points: pts, rank: rank }].concat(
              others.map(function (o) {
                return { name: o.name, human: o.human, avatar: o.avatar,
                  money: -Math.round(pts * 8 / 3), points: 0, rank: o.rank };
              }))
          };
        }
        for (var w = 0; w < wins; w++) {
          var pts = Math.round(winSum / (wins - w));
          winSum -= pts;
          addRecord(pts, 1);
        }
        for (var l = 0; l < losses; l++) addRecord(lossPts, 4);
      }
      function lbSeedBoard(game, type, difficulty, spec) {
        Object.keys(spec).forEach(function (name) {
          lbSeedPlayer(game, type, difficulty, name, spec[name][0], spec[name][1], spec[name][2]);
        });
      }
      lbSeedBoard('mahjong', 'human', null,
        { '老婆': [512, 21, 14], '隆正': [318, 16, 15], '媽媽': [186, 11, 13], '姊姊': [64, 4, 6] });
      lbSeedBoard('mahjong', 'solo', 'hard',
        { '隆正': [486, 24, 21], '老婆': [352, 19, 20], '媽媽': [214, 14, 18], '姊姊': [96, 8, 13] });
      lbSeedBoard('mahjong', 'solo', 'normal',
        { '老婆': [402, 20, 16], '隆正': [288, 18, 17], '媽媽': [150, 12, 15], '姊姊': [72, 7, 11] });
      lbSeedBoard('big2', 'human', null,
        { '媽媽': [428, 26, 15], '老婆': [264, 20, 17], '隆正': [152, 15, 19], '姊姊': [58, 9, 12] });
      lbSeedBoard('big2', 'solo', null,
        { '隆正': [210, 18, 12], '老婆': [165, 15, 13], '媽媽': [90, 10, 14], '姊姊': [45, 6, 9] });
      var lbUI = LB.demoSeed(lbSeed, lbNow, { game: 'mahjong', type: 'human', difficulty: 'hard', person: null });
      if (demo === 'lb-b') { lbUI.type = 'solo'; }
      if (demo === 'lb-e') { lbUI.game = 'big2'; }
      if (demo === 'lb-c') { lbUI.person = '隆正'; }
      renderLb();
      $('lb-overlay').classList.remove('hidden');
      if (demo === 'lb-d') {
        showLbPromo({ boardKey: 'mahjong-human', name: '隆正', points: 462,
          fromIdx: 2, toIdx: 3, toNext: 238, nextName: '白金' });
      }
      window.__lbDemo = { submit: lbSubmit, matches: lbMatches, ui: lbUI };
      window.__demoReady = true; return;
    }
    if (demo === 'singlesetup') {
      state.nickname = '主人'; state.avatarId = 'handsome'; syncNameInputs('主人');
      state.hallJoined = true; state.hallView = 'mahjong';
      showScreen('hall'); renderHall(); openSingleSetup();
      window.__demoReady = true; return;
    }
    if (demo === 'lobbyvq') {
      state.mode = 'host'; state.mySeat = 0; state.roomCode = '8888';
      state.roomRounds = 4; state.roomAiLevel = 'hard';
      state.lobbySeats = [
        { clientId: state.clientId, name: '主人', avatar: 'handsome', connected: true },
        { clientId: 'demo-wife', name: '老婆', avatar: 'beauty', connected: true },
        null, null];
      showScreen('lobby'); renderLobby();
      window.__demoReady = true; return;
    }
    if (demo === 'voiceptt') {
      // 語音列示意：連線對局中、按住說話模式（截圖用，不真的開麥克風）
      state.mode = 'host'; state.mySeat = 0;
      state.voice.on = true; state.voice.mode = 'ptt'; state.voice.pttHeld = false;
      state.lobbySeats = [
        { clientId: state.clientId, name: '主人', avatar: 'handsome', connected: true },
        { clientId: 'demo-wife', name: '老婆', avatar: 'beauty', connected: true },
        null, null];
      state.game = new MJ.Game({
        rng: mulberry32(20261219), roundsTotal: 1, money: state.moneySettings,
        players: [
          { name: '主人', isAI: false, avatar: 'handsome' },
          { name: '張飛', isAI: true, avatar: 'zhangfei' },
          { name: '老婆', isAI: false, avatar: 'beauty' },
          { name: '關公', isAI: true, avatar: 'guangong' }]
      });
      state.game.startHand();
      state.view = state.game.viewFor(0);
      showScreen('game');
      render();
      state.voice.uiSig = ''; updateVoiceUI();
      window.__demoReady = true;
      return;
    }
    if (demo === 'spectator' || demo === 'spectatorpeek') {
      // 觀戰示意：自己是觀戰者，看老婆（座位2）的畫面，含手牌；
      // spectatorpeek=老婆聽牌摸牌，觀戰同步瞇牌動畫
      state.mode = 'guest'; state.spectator = true; state.inMatch = true;
      state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
      state.watchIdentity = 2; state.mySeat = 2;
      state.nickname = '阿靜'; state.avatarId = 'beauty';
      state.spectators = [{ clientId: state.clientId, name: '阿靜', avatar: 'beauty',
        connected: true, watchIdentity: 2 }];
      state.game = new MJ.Game({
        rng: mulberry32(20261219), roundsTotal: 1, money: state.moneySettings,
        players: [
          { name: '主人', isAI: false, avatar: 'handsome' },
          { name: '張飛', isAI: true, avatar: 'zhangfei' },
          { name: '老婆', isAI: false, avatar: 'beauty' },
          { name: '關公', isAI: true, avatar: 'guangong' }]
      });
      var sg = state.game;
      sg.startHand();
      sg.dealer = 0; sg.prevailingWind = 0; sg.dealerStreak = 0;
      sg.players[2].melds = []; sg.players[2].flowers = [];
      sg.players[0].discards = [19, 4, 28];
      sg.players[1].discards = [22, 13];
      sg.players[3].discards = [30, 16];
      if (demo === 'spectatorpeek') {
        sg.players[2].hand = [0,1,2,3,4,5,6,7,8,9,10,11,22,23,24,27,26]; // 聽東風、摸九條
        sg.current = 2; sg.phase = 'discard'; sg.drawnTile = 26;
      } else {
        sg.players[2].hand = [0,2,4,6,8,10,12,14,16,18,20,22,24,27,28,30,26];
        sg.current = 2; sg.phase = 'discard'; sg.drawnTile = 26;
      }
      state.view = sg.viewFor(2); state.view.spectator = true; state.view.watchIdentity = 2;
      state.view.spectators = spectatorPayloadList();
      render();
      if (demo === 'spectatorpeek') {
        clearTimeout(state.peek.timer);
        var pel = $('peek-overlay');
        pel.style.setProperty('--peek-delay', '-1.45s');
        pel.classList.add('frozen');
      }
      appendChat({ seat: -1, spectator: true, name: '阿靜', avatar: 'beauty',
        text: '我來觀戰啦', ts: Date.now() }, true);
      window.__demoReady = true;
      return;
    }
    state.mode = 'single'; state.mySeat = 0;
    state.matchId = 'demo-' + demo; state.matchHuCounts = [0, 0, 0, 0];
    state.lastSettlementKey = null; state.huAnim.doneKey = null;
    state.game = new MJ.Game({
      rng: mulberry32(20261219), roundsTotal: 1, money: state.moneySettings,
      players: [
        { name: '主人', isAI: false, avatar: ['avatargame','hu','hutsumo','tenpai','sticker'].indexOf(demo) >= 0 ? 'panda' : state.avatarId },
        { name: '張飛', isAI: true, avatar: 'zhangfei' },
        { name: '老婆', isAI: demo !== 'avatargame', avatar: ['avatargame','hu','hutsumo','sticker'].indexOf(demo) >= 0 ? 'cat' : 'beauty' },
        { name: '關公', isAI: true, avatar: 'guangong' }]
    });
    var g = state.game;
    g.startHand();
    if (demo === 'roundlabel') {
      // 局數示意：南風西、莊家連1，中央大字與上方標籤都顯示
      g.prevailingWind = 1; g.roundStartDealer = 0; g.dealer = 2; g.dealerStreak = 1;
      g.current = 2; g.phase = 'discard'; g.drawnTile = null;
      g.event('start', 2, null, g.roundLabel() + '・老婆 做莊');
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'pools20') {
      // 每家 20 張棄牌：驗證左右家棄牌池自動縮小完整顯示、不被切掉
      g.players.forEach(function (p, s) {
        p.discards = [];
        for (var i = 0; i < 20; i++) p.discards.push((s * 7 + i * 3) % 34);
      });
      g.current = 0; g.phase = 'discard'; g.drawnTile = null;
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'tingdiscard' || demo === 'tingdiscardsel' || demo === 'tingclaim' || demo === 'tingclaim2') {
      // 聽牌預覽示意（20261222-78）：tingdiscard＝打牌紅圈；tingdiscardsel＝選牌後狀態列；
      // tingclaim＝別人打七筒可吃可碰，按鈕「可聽 N 洞」＋細節；tingclaim2＝兩種吃法的選擇框
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0; g.roundStartDealer = 1;
      g.players[0].melds = []; g.players[0].flowers = [];
      g.players[1].discards = [19, 4, 28];
      g.players[2].discards = [22, 13];
      g.players[3].discards = [30, 16];
      if (demo === 'tingclaim' || demo === 'tingclaim2') {
        g.players[0].hand = demo === 'tingclaim2' ? [0,1,2,3,4,5,9,10,11,27,27,13,14,16,17,31]
          : [0,1,2,3,4,5,9,10,11,27,27,15,15,16,17,31];
        g.players[3].discards.push(15);
        g.lastDiscard = { tile: 15, from: 3, houtei: false };
        g.current = 3; g.phase = 'claim'; g.drawnTile = null;
        g.claimOptions = { 0: demo === 'tingclaim2' ? { chi: [[13, 14], [16, 17]] }
          : { chi: [[16, 17]], pong: true } }; g.claimResponses = {};
      } else {
        g.players[0].hand = [0,1,2,3,4,5,9,10,11,13,14,15,27,27,24,25,28];
        g.current = 0; g.phase = 'discard'; g.drawnTile = 24; // 摸牌前未聽，不觸發瞇牌
      }
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      state.selectedTileIdx = -1;
      render();
      if (demo === 'tingdiscardsel') {
        state.selectedTileIdx = state.renderedHand.indexOf(28);
        render();
      }
      window.__demoReady = true;
      return;
    }
    if (demo === 'selected') {
      // 選中牌示意：輪到自己、選中一張手牌（跳高放大金框），打出按鈕同時出現
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0; g.roundStartDealer = 1;
      g.players[0].melds = []; g.players[0].flowers = [];
      g.players[0].hand = [0,2,4,6,8,10,12,14,16,18,20,22,24,27,28,30,26]; // 未聽牌，不觸發瞇牌
      g.players[1].discards = [19, 4, 28];
      g.players[2].discards = [22, 13];
      g.players[3].discards = [30, 16];
      g.current = 0; g.phase = 'discard'; g.drawnTile = 26;
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      state.selectedTileIdx = 13;
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'layout45claim' || demo === 'layout45discard' || demo === 'layout45many' ||
        demo === 'layout45portrait' || demo === 'layout45portraitclaim' ||
        demo === 'voicestatus' || demo === 'voicestatusportrait' || demo === 'voicestatusoff' ||
        demo === 'ainames' || demo === 'ainamesportrait' ||
        demo === 'handsort' || demo === 'handsortportrait' ||
        demo === 'spectakehuman' || demo === 'spectakeai' || demo === 'ownmelds5' || demo === 'convertai' ||
        demo === 'layout54pools20' || demo === 'layout56pools15' || demo === 'layout56pools5' ||
        demo.indexOf('layout58') === 0 || demo.indexOf('layout60') === 0) {
      // -45 版面示意：三家各 3 組吃碰、棄牌 8/9/10 張（主人規定示意圖標準）
      if (demo === 'ainames' || demo === 'ainamesportrait') {
        g.players[2].name = '劉備'; g.players[2].isAI = true; g.players[2].avatar = 'liubei';
      }
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0; g.roundStartDealer = 1;
      g.wall = new Array(77).fill(0); // 中央顯示剩 61 張
      var mk45 = function (type, tiles, from) {
        return { type: type, tiles: tiles, from: from, claimed: tiles[0] };
      };
      g.players[1].melds = [mk45('pong', [30,30,30], 0), mk45('pong', [13,13,13], 2), mk45('pong', [5,5,5], 3)];
      g.players[1].flowers = [37];
      g.players[1].hand = [0, 3, 6, 10, 15, 20, 24];
      g.players[1].discards = [0, 10, 18, 5, 13, 22, 27, 8, 16, 26];
      g.players[2].melds = [mk45('pong', [29,29,29], 3), mk45('chi', [3,4,5], 3), mk45('kong', [32,32,32,32], 1)];
      g.players[2].flowers = [35, 40];
      g.players[2].hand = [1, 4, 7, 11, 16, 21, 25];
      g.players[2].discards = [1, 9, 19, 6, 14, 23, 28, 7, 17];
      g.players[3].melds = [mk45('pong', [28,28,28], 2), mk45('chi', [6,7,8], 2), mk45('pong', [14,14,14], 0)];
      g.players[3].flowers = [41];
      g.players[3].hand = [2, 5, 8, 12, 17, 22, 26];
      g.players[3].discards = [2, 11, 20, 4, 15, 24, 29, 3];
      g.players[0].discards = [0, 9, 18, 5, 13, 21, 27, 8, 16];
      if (demo === 'layout54pools20' || demo === 'layout56pools15' || demo === 'layout56pools5' ||
        demo.indexOf('layout58') === 0) {
        // 橫向棄牌示意：三家各 3 組吃碰、四家各 20／15 張棄牌，
        // 左右家一排 8～9 張再換下一排、完整顯示不被截（20261219-56）
        var poolN = demo === 'layout56pools15' ? 15 : (demo === 'layout56pools5' ? 5 : 20);
        g.players.forEach(function (p, seat) {
          p.discards = [];
          for (var di = 0; di < poolN; di++) p.discards.push((seat * 7 + di * 3) % 34);
        });
      }
      if (demo.indexOf('layout58') === 0) {
        // -58 橫向棄牌動態大小/語音縮起示意：三家各3組吃碰，
        // 四家同張數 3/5/8/9/16/24 或混合左3上5右8下9。
        var counts58 = { 0: 9, 1: 8, 2: 5, 3: 3 };
        var m58 = demo.match(/^layout58pools(3|5|8|9|16|24)$/);
        if (m58) counts58 = { 0: +m58[1], 1: +m58[1], 2: +m58[1], 3: +m58[1] };
        g.players.forEach(function (p, seat) {
          p.discards = [];
          for (var di = 0; di < counts58[seat]; di++) p.discards.push((seat * 7 + di * 3) % 34);
        });
      }
      if (demo === 'handsort' || demo === 'handsortportrait') {
        // 手牌排列示意：自己四類都有、沒門前，改順序一眼看得出來；摸牌九萬在最右
        g.players[2].name = '劉備'; g.players[2].isAI = true; g.players[2].avatar = 'liubei';
        g.players[0].melds = []; g.players[0].flowers = [];
        g.players[0].hand = [0, 2, 4, 9, 11, 13, 15, 18, 20, 22, 24, 26, 27, 29, 31, 33, 8];
      } else if (demo === 'layout45portrait' || demo === 'layout45portraitclaim' || demo === 'voicestatusportrait' || demo === 'ainamesportrait' ||
          demo === 'spectakehuman' || demo === 'spectakeai' || demo === 'ownmelds5') {
        g.players[0].melds = [mk45('pong', [27,27,27], 3), mk45('chi', [18,19,20], 3), mk45('pong', [31,31,31], 1)];
        g.players[0].flowers = [34, 38];
        g.players[0].hand = [0, 2, 4, 9, 12, 14, 16, 25];
      } else if (demo === 'layout45many') {
        g.players[0].melds = [];
        g.players[0].flowers = [34, 38];
        g.players[0].hand = [0,2,4,6,8,10,12,14,16,18,20,22,24,27,28,30,26];
      } else {
        g.players[0].melds = [mk45('pong', [27,27,27], 3), mk45('chi', [18,19,20], 3),
          mk45('kong', [31,31,31,31], 1), mk45('pong', [9,9,9], 2)];
        g.players[0].flowers = [34, 38, 39];
        g.players[0].hand = [0, 2, 4, 6, 25];
      }
      if (demo === 'layout45claim' || demo === 'layout45portraitclaim' || demo === 'voicestatus' || demo === 'voicestatusoff' || demo === 'ainames' || demo === 'ainamesportrait') {
        g.current = 1; g.phase = 'claim'; g.drawnTile = null;
        g.lastDiscard = { tile: 22, from: 1, houtei: false };
        g.claimOptions = { 0: { chi: [[24, 25], [23, 24]], pong: true, kong: true, hu: true } };
        g.claimResponses = {};
        g.event('discard', 1, 26, '張飛 打了九條');
      } else {
        g.current = 0; g.phase = 'discard';
        g.drawnTile = demo === 'layout45many' ? 26 :
          (demo === 'handsort' || demo === 'handsortportrait' ? 8 : 25);
        g.lastDiscard = null; g.claimOptions = {}; g.claimResponses = {};
        state.selectedTileIdx = demo === 'layout45many' ? 16 :
          (demo === 'handsort' || demo === 'handsortportrait' ? -1 :
          (demo === 'layout45portrait' ? 2 : 4));
      }
      if (demo.indexOf('voicestatus') === 0) {
        // 語音狀態牌示意（截圖用，不真的開麥克風）：四真人，
        // 老婆說話中直連、媽媽重新連線中、弟弟連不上、自己已連通
        state.mode = 'host'; state.inMatch = true;
        g.players.forEach(function (p) { p.isAI = false; });
        state.lobbySeats = g.players.map(function (p, i) {
          return { clientId: i === 0 ? state.clientId : 'demo-voice-' + i,
            name: p.name, avatar: p.avatar, connected: true };
        });
        state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
        state.voice.scope = 'room';
        if (demo !== 'voicestatusoff') {
          state.voice.on = true; state.voice.muted = false; state.voice.mode = 'free';
          var fakePeer = function (seat, connState, extra) {
            var peer = { id: 'demo-voice-' + seat, name: g.players[seat].name, seat: seat,
              pc: { connectionState: connState, iceConnectionState: connState },
              speaking: false, pttSpeaking: false, audioBlocked: false,
              trackMuted: false, restarting: false, gaveUp: false, connLabel: '' };
            Object.keys(extra || {}).forEach(function (k) { peer[k] = extra[k]; });
            return peer;
          };
          state.voice.peers = {
            'demo-voice-1': fakePeer(1, 'disconnected', { restarting: true }),
            'demo-voice-2': fakePeer(2, 'connected', { speaking: true, connLabel: '直連' }),
            'demo-voice-3': fakePeer(3, 'failed', { gaveUp: true })
          };
        }
      }
      if (demo.indexOf('layout58') === 0) {
        state.mode = 'host'; state.inMatch = true; state.spectator = false;
        state.lobbySeats = g.players.map(function (p, i) {
          return { clientId: i === 0 ? state.clientId : 'demo-58-' + i,
            name: p.name, avatar: p.avatar, connected: true };
        });
        state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
        state.voice.scope = 'room';
        state.voice.barExpanded = demo === 'layout58voiceexpanded';
        state.voice.on = demo === 'layout58voiceon' || demo === 'layout58voicemuted';
        state.voice.muted = demo === 'layout58voicemuted';
        state.voice.mode = 'free';
        state.voice.audioBlocked = false; state.voice.peers = {};
      }
      if (demo === 'convertai') {
        // 房主轉電腦示意：阿純/阿明離線，房主按改由 AI 代打後
        // 名字頭像換回電腦名（媽媽/妹妹），三家3組吃碰、棄牌8/9/10。
        state.mode = 'host'; state.inMatch = true; state.spectator = false;
        g.players[0].name = '主人'; g.players[0].isAI = false;
        g.players[1].name = '阿純'; g.players[1].isAI = false; g.players[1].avatar = 'beauty';
        g.players[1].connected = false;
        g.players[2].name = '老婆'; g.players[2].isAI = false; g.players[2].avatar = 'beauty';
        g.players[2].connected = true;
        g.players[3].name = '阿明'; g.players[3].isAI = false; g.players[3].avatar = 'glasses';
        g.players[3].connected = false;
        state.lobbySeats = g.players.map(function (p, i) {
          return { clientId: i === 0 ? state.clientId : 'demo-convert-' + i,
            name: p.name, avatar: p.avatar, connected: p.connected !== false };
        });
        state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
        state.voice.scope = 'room'; state.voice.on = false;
        g.current = 2; g.phase = 'discard'; g.drawnTile = null;
        g.lastDiscard = null; g.claimOptions = {}; g.claimResponses = {};
        state.selectedTileIdx = -1;
        state.view = g.viewFor(0); state.view.matchId = state.matchId;
        render(); state.voice.uiSig = ''; updateVoiceUI();
        window.__demoReady = true;
        return;
      }
      if (demo.indexOf('layout60') === 0) {
        // -60 自己門前牌 A 方案示意：layout60own{0-5}[f{花牌數}][act{1-8}][tenpai|nohint]
        // 三家對手各 3 組吃碰、棄牌左8/右10/上9/下9，長「打一張可聽」提示。
        var m60 = demo.match(/^layout60own([0-5])(?:f([0-8]))?(?:act([1-8]))?(tenpai|nohint)?$/);
        var ownGroups60 = m60 ? +m60[1] : 3;
        var ownFlowers60 = m60 && m60[2] ? +m60[2] : 0;
        var act60 = m60 && m60[3] ? +m60[3] : 2;
        var hintMode60 = m60 && m60[4] ? m60[4] : 'wait';
        var meldDefs60 = [
          mk45('chi', [1, 2, 3], 3), mk45('pong', [13, 13, 13], 1),
          mk45('pong', [22, 22, 22], 2), mk45('pong', [27, 27, 27], 3),
          mk45('pong', [31, 31, 31], 1)];
        g.players[0].name = '隆隆'; g.players[0].isAI = false;
        g.players[0].melds = meldDefs60.slice(0, ownGroups60);
        g.players[0].flowers = [34, 35, 36, 37, 38, 39, 40, 41].slice(0, ownFlowers60);
        var claim60 = act60 >= 3 && act60 <= 5;
        var handCount60 = (claim60 || hintMode60 === 'tenpai' ? 16 : 17) - ownGroups60 * 3;
        if (hintMode60 === 'tenpai') {
          g.players[0].hand = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
            .slice(0, Math.max(0, handCount60 - 1)).concat([27]);
        } else {
          g.players[0].hand = [0, 3, 6, 10, 15, 20, 24, 27, 28, 30, 33, 2, 5, 8, 12, 17, 22]
            .slice(0, handCount60);
        }
        g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0; g.roundStartDealer = 1;
        state.mode = 'host'; state.inMatch = true; state.spectator = false;
        state.lobbySeats = g.players.map(function (p, i) {
          return { clientId: i === 0 ? state.clientId : 'demo-60-' + i,
            name: p.name, avatar: p.avatar, connected: true };
        });
        state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
        state.voice.scope = 'room'; state.voice.on = true; state.voice.muted = false;
        state.voice.mode = 'free';
        state.voice.barExpanded = false; state.voice.audioBlocked = false;
        state.voice.peers = { 'demo-60-2': { id: 'demo-60-2', name: '老婆', seat: 2,
          pc: { connectionState: 'connected', iceConnectionState: 'connected' },
          speaking: false, pttSpeaking: false, audioBlocked: false, trackMuted: false,
          restarting: false, gaveUp: false, connLabel: '直連' } };
        if (claim60) {
          g.current = 1; g.phase = 'claim'; g.drawnTile = null;
          g.lastDiscard = { tile: 22, from: 1, houtei: false };
          g.claimOptions = { 0: act60 === 3 ? { chi: [[20, 21], [21, 23], [23, 24]], pong: true } :
            act60 === 4 ? { chi: [[20, 21], [21, 23], [23, 24]], pong: true, kong: true } :
            { chi: [[20, 21], [21, 23], [23, 24]], pong: true, kong: true, hu: true } };
          g.claimResponses = {};
          state.selectedTileIdx = -1;
        } else {
          g.current = hintMode60 === 'tenpai' ? 1 : 0;
          g.phase = 'discard';
          g.drawnTile = hintMode60 === 'tenpai' ? null :
            g.players[0].hand[g.players[0].hand.length - 1];
          g.lastDiscard = null; g.claimOptions = {}; g.claimResponses = {};
          state.selectedTileIdx = (act60 === 1 || hintMode60 === 'tenpai') ? -1 :
            g.players[0].hand.length - 1;
        }
        state.view = g.viewFor(0); state.view.matchId = state.matchId;
        state.view.waitHint = hintMode60 === 'wait' && !claim60 ? [
          { tile: 13, remaining: 3 }, { tile: 16, remaining: 2 },
          { tile: 22, remaining: 3 }, { tile: 24, remaining: 2 }] : [];
        if (!claim60 && hintMode60 !== 'tenpai') {
          state.view.selfOptions = act60 === 1 ? { hu: true, ankong: [], addkong: [] } :
            act60 >= 6 ? { hu: true, ankong: [27, 28, 29, 30, 31].slice(0, act60 - 3), addkong: [] } :
            { hu: false, ankong: [], addkong: [] };
        }
        render(); cancelPeek();
        if (!claim60 && hintMode60 !== 'tenpai' && act60 !== 1)
          state.selectedTileIdx = g.players[0].hand.length - 1;
        render();
        state.voice.uiSig = ''; updateVoiceUI();
        window.__demoReady = true;
        return;
      }
      if (demo === 'ownmelds5') {
        g.players[0].melds = [mk45('pong', [27,27,27], 3), mk45('chi', [18,19,20], 3),
          mk45('pong', [31,31,31], 1), mk45('pong', [9,9,9], 2), mk45('kong', [14,14,14,14], 1)];
        g.players[0].flowers = [34, 38];
        g.players[0].hand = [17, 24];
        state.mode = 'host'; state.inMatch = true; state.spectator = false;
        g.players[0].name = '主人'; g.players[0].isAI = false;
        g.players[2].name = '老婆'; g.players[2].isAI = false; g.players[2].avatar = 'beauty';
        state.lobbySeats = g.players.map(function (p, i) {
          return { clientId: i === 0 ? state.clientId : 'demo-own-' + i,
            name: p.name, avatar: p.avatar, connected: true };
        });
        state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
        state.spectators = [{ clientId: 'demo-spec-longzheng', name: '隆正', avatar: 'handsome',
          connected: true, watchIdentity: 0 }];
        state.voice.scope = 'room'; state.voice.on = true; state.voice.muted = false;
        state.voice.mode = 'free';
        state.voice.peers = { 'demo-own-2': { id: 'demo-own-2', name: '老婆', seat: 2,
          pc: { connectionState: 'connected', iceConnectionState: 'connected' },
          speaking: false, pttSpeaking: false, audioBlocked: false, trackMuted: false,
          restarting: false, gaveUp: false, connLabel: '直連' } };
        g.current = 0; g.phase = 'discard'; g.drawnTile = 24;
        state.selectedTileIdx = -1;
        state.view = g.viewFor(0); state.view.matchId = state.matchId;
        state.view.spectators = spectatorPayloadList();
        render(); cancelPeek(); render();
        state.voice.uiSig = ''; updateVoiceUI();
        window.__demoReady = true;
        return;
      }
      if (demo === 'spectakehuman' || demo === 'spectakeai') {
        // 觀戰接管示意（20261219-54）：主人/老婆真人、媽媽/弟弟電腦，
        // 三家各 3 組吃碰、棄牌 8/9/10 張；看老婆（真人）不顯示接管，
        // 看媽媽（電腦）才顯示。身分與座位同號方便截圖驗證。
        g.players[0].name = '主人'; g.players[0].isAI = false; g.players[0].avatar = 'handsome';
        g.players[1].name = '張飛'; g.players[1].isAI = true; g.players[1].avatar = 'zhangfei';
        g.players[2].name = '老婆'; g.players[2].isAI = false; g.players[2].avatar = 'beauty';
        g.players[3].name = '關公'; g.players[3].isAI = true; g.players[3].avatar = 'guangong';
        state.mode = 'guest'; state.spectator = true; state.spectatorTest = false;
        state.inMatch = true;
        state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
        state.watchIdentity = demo === 'spectakeai' ? 1 : 2;
        state.mySeat = state.watchIdentity;
        state.nickname = '阿靜'; state.avatarId = 'beauty';
        state.spectators = [{ clientId: state.clientId, name: '阿靜', avatar: 'beauty',
          connected: true, watchIdentity: state.watchIdentity }];
        state.selectedTileIdx = -1;
        state.view = g.viewFor(state.mySeat); state.view.matchId = state.matchId;
        state.view.spectator = true; state.view.watchIdentity = state.watchIdentity;
        state.view.spectators = spectatorPayloadList();
        render();
        window.__demoReady = true;
        return;
      }
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      render();
      state.voice.uiSig = ''; updateVoiceUI();
      window.__demoReady = true;
      return;
    }
    if (demo === 'manymelds') {
      // 多門前示意：四家 4～5 組吃碰加花牌、棄牌各 12 張，驗證橫向縮小後完整顯示
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0; g.roundStartDealer = 1;
      var mk = function (type, tiles, from) { return { type: type, tiles: tiles, from: from, claimed: tiles[0] }; };
      g.players[0].melds = [mk('pong', [27,27,27], 3), mk('chi', [18,19,20], 3), mk('kong', [31,31,31,31], 1), mk('pong', [9,9,9], 2)];
      g.players[0].flowers = [34, 38, 39];
      g.players[0].hand = [0, 2, 4, 26, 8];
      g.players[1].melds = [mk('pong', [30,30,30], 0), mk('chi', [10,11,12], 0), mk('pong', [5,5,5], 2), mk('chi', [21,22,23], 0), mk('pong', [28,28,28], 3)];
      g.players[1].flowers = [35];
      g.players[1].hand = [1, 3];
      g.players[2].melds = [mk('pong', [29,29,29], 1), mk('chi', [3,4,5], 1), mk('kong', [32,32,32,32], 3), mk('chi', [12,13,14], 1), mk('pong', [17,17,17], 0)];
      g.players[2].flowers = [36, 40];
      g.players[2].hand = [6, 7];
      g.players[3].melds = [mk('pong', [28,28,28], 2), mk('chi', [6,7,8], 2), mk('pong', [13,13,13], 0), mk('chi', [15,16,17], 2)];
      g.players[3].flowers = [37, 41];
      g.players[3].hand = [24, 25, 26, 27];
      g.players.forEach(function (p, s) {
        p.discards = [];
        for (var i = 0; i < 12; i++) p.discards.push((s * 5 + i * 2) % 34);
      });
      g.current = 0; g.phase = 'discard'; g.drawnTile = 8;
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      state.selectedTileIdx = 4;
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'backs') {
      // 剛發完牌：對手牌背應為 16 張（莊家 17 張），驗證牌背張數正確
      state.view = g.viewFor(0);
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'dice') {
      // 擲骰畫面示意：座位已打亂（老婆在對家），三骰 3+5+6=14 點，老婆當莊家
      state.view = g.viewFor(0);
      render();
      showDiceOverlay(
        { dice: [3, 5, 6], total: 14, dealer: 2, startSeat: 0 },
        g.players.map(function (p) { return { name: p.name, isAI: p.isAI, avatar: p.avatar }; }),
        { canStart: true, demo: true });
      window.__demoReady = true;
      return;
    }
    if (demo === 'windsettle') {
      // 結算風牌叫法示意：東圈、自己坐東風位（莊家）碰東風自摸，結算顯示「東風東」2 台
      g.dealer = 0; g.prevailingWind = 0; g.dealerStreak = 0;
      g.players[0].melds = [{ type: 'pong', tiles: [27, 27, 27], from: 3, claimed: 27 }];
      g.players[0].hand = [1, 2, 3, 13, 14, 15, 20, 21, 22, 23, 24, 25, 17, 17];
      g.players[0].flowers = [];
      g.current = 0; g.phase = 'discard'; g.drawnTile = 17;
      g.declareSelfHu(0);
      state.view = g.viewFor(0);
      render(); finishHuAnimation();
      window.__demoReady = true;
      return;
    }
    if (demo === 'dealertai') {
      // 結算莊家台示意：媽媽做莊連1、自己閒家自摸，莊家多付莊家連一 3 台
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 1;
      g.players[0].melds = []; g.players[0].flowers = [];
      g.players[0].hand = [0,1,2,3,4,5,6,7,8,9,10,11,22,23,24,27,27];
      g.current = 0; g.phase = 'discard'; g.drawnTile = 27;
      g.declareSelfHu(0);
      state.view = g.viewFor(0);
      render(); finishHuAnimation();
      window.__demoReady = true;
      return;
    }
    if (demo === 'reveal' || demo === 'revealguest' || demo === 'revealspec') {
      // -70 結算看四家牌示意：媽媽胡弟弟放槍、自己聽四/七筒、海底下一張正是七筒
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0;
      g.players[0].name = '隆正';
      g.players[0].melds = []; g.players[0].flowers = [37];
      g.players[0].hand = [0,1,2,3,4,5,9,10,11,18,19,20,27,27,13,14];
      g.players[1].melds = [
        { type: 'pong', tiles: [31,31,31], from: 0, claimed: 31 },
        { type: 'ankong', tiles: [17,17,17,17], from: 1, claimed: null }];
      g.players[1].flowers = [34];
      g.players[1].hand = [0,1,2,12,13,14,27,27,27,8,8];
      g.players[2].name = '劉備'; g.players[2].avatar = 'liubei';
      g.players[2].melds = []; g.players[2].flowers = [35, 40];
      g.players[2].hand = [9,10,11,13,14,22,23,24,30,30,33,33,1,6,7,25];
      g.players[3].melds = [{ type: 'chi', tiles: [18,19,20], from: 2, claimed: 20 }];
      g.players[3].flowers = [];
      g.players[3].hand = [6,7,8,15,16,17,24,25,26,29,29,2,3];
      g.wall = [15,26,2,14,28,33,7,20,11,31,23,4,16,27,9,21,32,6,18,12,29,3,24,30,19,13,25,10,22,1].reverse();
      g.finishWin(1, 8, false, 3, {});
      if (demo === 'revealguest') state.mode = 'guest';
      if (demo === 'revealspec') { state.mode = 'guest'; state.spectator = true; state.watchIdentity = 0; }
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      render(); finishHuAnimation();
      window.__demoReady = true;
      return;
    }
    if (demo === 'hu' || demo === 'hutsumo') {
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0;
      g.players[0].melds = []; g.players[0].flowers = [];
      g.players[0].hand = [0,1,2,3,4,5,6,7,8,9,10,11,22,23,24,27,27];
      g.current = 0; g.phase = 'discard'; g.drawnTile = 27;
      state.huAnim.frozen = true;
      if (demo === 'hutsumo') g.declareSelfHu(0);
      else g.finishWin(0, 27, false, 3, {});
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'tenpai') {
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0;
      g.players[0].melds = [
        { type: 'pong', tiles: [27, 27, 27], from: 3, claimed: 27 },
        { type: 'pong', tiles: [28, 28, 28], from: 1, claimed: 28 }];
      g.players[0].flowers = [34];
      g.players[0].hand = [0,1,2,3,4,5,20,21,30,30]; // 聽二條、五條，門前牌完整露出
      g.players[1].discards = [19, 4, 28];
      g.players[2].discards = [22, 13];
      g.players[3].discards = [30, 16];
      g.current = 1; g.phase = 'discard'; g.drawnTile = null;
      state.view = g.viewFor(0); state.view.matchId = state.matchId;
      render();
      window.__demoReady = true;
      return;
    }
    if (demo === 'peek' || demo === 'peekstart' || demo === 'peekopen' || demo === 'peektsumo' || demo === 'peeknone' || demo === 'peekauto') {
      // 聽牌瞇牌示意：摸牌前只聽東風；peek=摸九條沒自摸，peektsumo=摸東風自摸
      g.dealer = 1; g.prevailingWind = 0; g.dealerStreak = 0;
      g.players[0].melds = []; g.players[0].flowers = [];
      var drawn = demo === 'peektsumo' ? 27 : 26;
      g.players[0].hand = demo === 'peeknone'
        ? [0,2,4,6,8,10,12,14,16,18,20,22,24,27,28,30,drawn] // 未聽牌：不瞇牌
        : [0,1,2,3,4,5,6,7,8,9,10,11,22,23,24,27,drawn];
      if (demo === 'peekauto') { g.setAutoplay(0, true); state.myAutoplay = true; } // 代打中不播
      g.current = 0; g.phase = 'discard'; g.drawnTile = drawn;
      state.view = g.viewFor(0);
      render(); // render 觸發瞇牌動畫
      if (demo === 'peek' || demo === 'peekstart') {
        // 凍結截圖：peekstart=起始幀整張蓋住、拇指在最下方；
        // peek=中間幀拇指往上推到一半、牌面下半露出（全程約2.5秒）
        clearTimeout(state.peek.timer);
        var el = $('peek-overlay');
        el.style.setProperty('--peek-delay', demo === 'peekstart' ? '0s' : '-1.45s');
        el.classList.add('frozen');
      } else if (demo === 'peekopen') {
        clearTimeout(state.peek.timer);
        finishPeek(); // 完整翻開幀
        clearTimeout(state.peek.timer);
        $('peek-overlay').classList.add('frozen');
      } else {
        clearTimeout(state.peek.timer);
        finishPeek(); // 直接進自摸金光幀
        clearTimeout(state.peek.timer); // 停在金光畫面方便截圖
      }
      window.__demoReady = true;
      return;
    }
    // auto-play: human discards via AI heuristic until pools look mid-game
    var guard = 0;
    while (guard++ < 400) {
      var discards = g.players.reduce(function (a, p) { return a + p.discards.length; }, 0);
      if (demo === 'settle') {
        if (g.phase === 'over') break;
      } else if (discards >= 22 && g.phase === 'discard' && g.current === 0) break;
      if (g.phase === 'discard' && g.current === 0) {
        var o = g.selfOptions(0);
        if (o.hu && demo === 'settle') { g.declareSelfHu(0); break; }
        g.discard(0, MJ.aiChooseDiscard(g, 0));
      } else if (g.phase === 'claim' || g.phase === 'robkong') {
        if (g.claimOptions[0] && !g.claimResponses[0]) g.respondClaim(0, MJ.aiClaimResponse(g, 0));
        else if (!MJ.stepAI(g)) break;
      } else if (!MJ.stepAI(g)) break;
      if (g.phase === 'over' && demo !== 'settle') { g.nextHand(); }
    }
    if (demo === 'action' || demo === 'pong' || demo === 'claim3' || demo === 'claim5') {
      // force a claim prompt for the human: pretend right player discarded a tile human can pong
      // pong=只能碰（碰牌＋不要兩顆大按鈕）；claim3=吃碰＋不要；claim5=吃碰槓胡＋不要五顆
      var p0 = g.players[0];
      var counts = MJ.countsOf(p0.hand);
      var pairTile = counts.findIndex(function (c) { return c >= 2; });
      if (pairTile < 0) { p0.hand[1] = p0.hand[0]; pairTile = p0.hand[0]; counts = MJ.countsOf(p0.hand); }
      if (pairTile >= 0) {
        g.phase = 'claim';
        g.lastDiscard = { tile: pairTile, from: 3, houtei: false };
        g.players[3].discards.push(pairTile);
        g.claimOptions = {};
        if (demo === 'pong') g.claimOptions[0] = { pong: true };
        else if (demo === 'claim3') g.claimOptions[0] = { chi: [[0, 1]], pong: true };
        else if (demo === 'claim5') g.claimOptions[0] = { chi: [[0, 1]], pong: true, kong: true, hu: true };
        else g.claimOptions[0] = { pong: true, kong: counts[pairTile] >= 3 };
        g.claimResponses = {};
      }
    }
    if (demo === 'ankong' || demo === 'voice') {
      g.players[2].melds = [{ type: 'ankong', tiles: [30, 30, 30, 30], from: 2, claimed: null }];
      g.players[0].melds = [
        { type: 'pong', tiles: [28, 28, 28], from: 2, claimed: 28 },
        { type: 'ankong', tiles: [27, 27, 27, 27], from: 0, claimed: null }
      ];
      g.players[0].flowers = [40];
      g.current = 0; g.phase = 'discard';
    }
    if (demo === 'streak') {
      // 連莊徽章示意：對家老婆做莊連2，名牌與中央莊家資訊都顯示「連2」
      g.dealer = 2; g.dealerStreak = 2;
    }
    if (demo === 'autoplay') {
      // 代打示意：自己＋對家老婆代打中，名牌藍色「代打中」徽章、按鈕變「取消代打」
      g.setAutoplay(0, true); g.players[2].isAI = false; g.setAutoplay(2, true);
      state.myAutoplay = true; state.inMatch = true;
    }
    if (demo === 'avatargame' || demo === 'sticker') { g.current = 0; g.phase = 'discard'; }
    state.view = g.viewFor(0); state.view.matchId = state.matchId;
    render();
    if (demo === 'settle') finishHuAnimation();
    if (demo === 'info') openPlayerInfo(2, 'player');
    if (demo === 'infoall') openPlayerInfo('all', 'pool');
    if (demo === 'discard') {
      // 「打出這張」寬大按鈕示意：輪到自己且已選一張手牌
      state.selectedTileIdx = state.renderedHand.length - 1;
      render();
    }
    if (demo === 'voice') {
      state.mode = 'host';
      state.voice.on = true; state.voice.audioBlocked = true;
      state.voice.note = '聽不到聲音嗎？按「點這裡開啟聲音」';
      state.voice.peers = {
        demo1: { id: 'demo1', name: '老婆', seat: 2, audioBlocked: true,
          pc: { connectionState: 'connected' } },
        demo2: { id: 'demo2', name: '阿靜', seat: 1, audioBlocked: false,
          pc: { connectionState: 'connected' } },
        demo3: { id: 'demo3', name: '矮咪', seat: 3, audioBlocked: false,
          pc: { connectionState: 'connecting' } }
      };
      state.voice.uiSig = ''; updateVoiceUI();
    }
    if (demo === 'sticker') {
      appendChat({ seat: 2, name: '老婆', avatar: 'cat', sticker: 'laugh', text: '哈哈哈', ts: Date.now() }, true);
      appendChat({ seat: 0, name: '主人', avatar: 'panda', sticker: 'good', text: '好牌', ts: Date.now() }, true);
    } else if (demo !== 'autoplay' && demo !== 'avatargame') {
      appendChat({ seat: 2, name: '老婆', avatar: g.players[2].avatar, text: '好牌！', ts: Date.now() }, true);
      appendChat({ seat: 1, name: '張飛', avatar: 'zhangfei', text: '阿娘喂，不要打我啦', ts: Date.now() }, true);
    }
    if (demo === 'chat') { state.chatOpen = true; $('chat-panel').classList.add('open'); }
    window.__demoReady = true;
  }
  /* 大老二橋接：big2.js 只透過這裡用既有大廳/MQTT/語音，不改麻將路徑 */
  window.__big2Bridge = {
    state: state, MJ: MJ, esc: esc, toast: toast, sfx: sfx,
    ensureAudio: ensureAudio, avatarSVG: avatarSVG, showScreen: showScreen,
    currentName: currentName, syncNameInputs: syncNameInputs,
    mqttConnect: mqttConnect, mqttPublish: mqttPublish,
    switchVoiceScope: switchVoiceScope, syncVoiceScope: syncVoiceScope, waitingRoomVoice: waitingRoomVoice, ensureSubscriptions: ensureSubscriptions,
    renderHall: renderHall, setHallView: setHallView,
    publishHallPresence: publishHallPresence,
    openHallChat: function () { window.__openChat(); },
    closeHallChat: function () { // 開打：收起來、清掉大廳的未讀
      window.__closeChat(); state.unread = 0;
      CHAT_BADGES.forEach(function (id) { var b = $(id); if (b) b.classList.add('hidden'); });
    },
    publishHallRoomClosed: publishHallRoomClosed,
    maybeAutoEnableHallVoice: maybeAutoEnableHallVoice, openVoiceMap: runVoiceCheck,
    updateVoiceUI: updateVoiceUI, stopVoice: stopVoice, isClientSpeaking: isClientSpeaking,
    setBig2Spectator: setBig2Spectator,
    toggleMusic: toggleMusic, toggleSfx: toggleSfx,
    roomEar: roomEar, autoWish: autoWish, heirWatch: heirWatch, boxOwner: boxOwner, randomToken: randomToken, newRoom: HALL.newRoom, topicToHost: topicToHost, topicGuest: topicGuest,
    topicHallRooms: topicHallRooms, AI_NAMES: AI_NAMES, AI_AVATARS: AI_AVATARS,
    lbSubmit: lbSubmit, lbFetch: lbFetch,
    lbSubmitLeave: lbSubmitLeave, confirmLeavePenalty: confirmLeavePenalty,
    lbMyName: lbMyName, confirmGoHome: confirmGoHome,
    // 白癡大老二喊接牌（跟麻將喊牌同一個「喊話打牌播報」開關）
    speak: function (text) { speak(String(text || ''), 'shout'); },
    inviteWait: inviteWait, thinkSecs: thinkSecs, seatWatch: seatWatch, invitePace: invitePace, paceHTML: paceHTML, bindPace: bindPace, paceThink: paceThink
  };

  /* 小朋友下樓梯橋接：stairs.js 只透過這裡用大廳的頭像、名字、音效與切換畫面 */
  window.__stairsBridge = {
    state: state, esc: esc, sfx: sfx, ensureAudio: ensureAudio, avatarSVG: avatarSVG,
    showScreen: showScreen, openAvatarPicker: openAvatarPicker, toast: toast,
    playSound: SND.playSound, toggleMusic: toggleMusic, toggleSfx: toggleSfx,
    closeTestMenu: closeTestMenu, AI_NAMES: AI_NAMES, AI_AVATARS: AI_AVATARS,
    backToHall: function () { showScreen('hall'); setHallView('games'); publishHallPresence(); maybeAutoEnableHallVoice(); },
    AVATAR_IDS: MJ.AVATAR_IDS, normalizeAvatarId: MJ.normalizeAvatarId, randomToken: randomToken, newRoom: HALL.newRoom, mqttPublish: mqttPublish,
    roomEar: roomEar, topicToHost: topicToHost, topicGuest: topicGuest, topicHallRooms: topicHallRooms,
    iceServers: voiceIceServers, loadTurnServers: loadTurnServers,
    // 進出下樓梯房間：房間訊息與語音都跟著 token 走
    syncVoiceScope: syncVoiceScope,
    enterRoom: function (token, name) {
      state.stairsRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () {
      state.stairsRoom = false;
      if (state.hallJoined) switchVoiceScope('hall'); else { stopVoice(true); state.voice.scope = 'hall'; }
      state.token = null; state.roomName = '';
      ensureSubscriptions(); updateVoiceUI(); publishHallPresence();
    }
  };

  /* 連線房間的斷線照顧，各遊戲共用。只負責三件事：發現斷線、自動重連、分清楚是誰斷線；
     停下來等、代打、出局、換房主，都由遊戲收到通知後自己決定。
     N：那個遊戲的房間狀態，N.lost 是 ''、'me'（我自己斷線）、'host'（房主斷線）或 'all'（房主一次聯絡不到所有人，多半是房主收不到消息）。通知有四種：
     o.sync()          重新登記房間後，請遊戲跟房主要最新畫面
     o.lost(who, was)  N.lost 變了；who 是 '' 就是連回來了
     o.away(人)        （房主）有人斷線了，一次一個
     o.woke(從幾點睡)  手機睡著剛醒 */
  function roomCare(N, o) {
    var OFF = 15000, QUIET = 8000, fixer = roomFixer(), beatAt = 0, wokeAt = 0, deafAt = 0, deafN = 0;
    function host() { return N.mode === 'host'; }
    /* 收不到消息是誰的問題？自己沒連上、什麼都收不到，或房主還在大廳報平安（只有我收不到）：是我。其他：房主 */
    function myFault(now) { var ad = N.rooms[N.token], c = state.mqtt; return !(c && c.connected) || now - linkAt > 10000 || (!host() && !!ad && now - ad.ts < 6000); }
    /* 自己修：先重新登記房間；6 秒後還是不行，整條重連。輪流試 */
    function heal(now, hard) {
      if (fixer.fix(now, hard, host() && fixer.count() >= 6 ? 20000 : 6000) === 'sub' && !host() && N.joined) o.sync();
    }
    function lost(who) {
      if (N.lost === who) return; var was = N.lost; N.lost = who; o.lost(who, was);
    }
    function woke(now) { wokeAt = now; if (host()) N.seats.forEach(function (s) { s.seen = now; }); else N.lastHost = now; }
    /* 房間每 2 秒動一次，隔太久就是手機睡著剛醒：先不要說別人斷線 */
    function slept(now) {
      var last = beatAt; beatAt = now; if (!last || now - last < 6000) return false; woke(now); if (!N.lost) o.woke(last); return true;
    }
    return {
      enter: function () { fixer.clear(); beatAt = deafAt = 0; keepAwake(true, function () { if (N.phase === 'room') N.onChange(); }); },
      reset: function () { N.lost = ''; fixer.clear(); beatAt = deafAt = 0; keepAwake(false); },
      beat: function (now) { slept(now); },
      swap: function () { N.lost = ''; fixer.clear(); beatAt = deafAt = 0; }, // 換房主了：重新算
      guest: function (now) { var quiet = now - N.lastHost, me = quiet > QUIET && myFault(now); if (quiet > QUIET) heal(now, me); lost(me ? 'me' : quiet > OFF ? 'host' : ''); if (N.lost !== 'host' || quiet <= 25000) return false; state.hostLost = N.token; return true; }, // 房主不見：大廳記得這間，他回來就能回去
      /* 房主看誰斷線，傳回幾個人；-1 是我自己斷線，不要當成大家都斷線。
         所有人一起沒聲音（deafAt）：多半是我收不到，一直修到真的聽到有人為止；玩到一半就先停著等，不要把大家當成離開 */
      host: function (now) {
        var n = 0, every = N.seats.filter(function (s) { return s.id !== state.clientId; }), others = every.filter(function (s) { return s.on; });
        if (!deafAt && others.length && others.every(function (s) { return now - s.seen > QUIET; })) { deafAt = now; deafN = every.length; }
        else if (deafAt && others.some(function (s) { return s.seen > wokeAt && now - s.seen <= QUIET; })) { deafAt = 0; fixer.clear(); woke(now); }
        var idle = N.phase === 'room' || N.phase === 'over', all = deafAt && deafN > 1 && (!idle || now - deafAt < 25000);
        lost(N.seats.length > 1 && myFault(now) ? 'me' : all ? 'all' : ''); if (deafAt) heal(now, deafN > 1 || now - deafAt > 20000); if (N.lost) return N.lost === 'me' ? -1 : 0;
        others.forEach(function (s) { if (now - s.seen > OFF) { s.on = false; n++; o.away(s); } }); return n;
      },
      heard: function () { var was = N.lost; N.lost = ''; fixer.clear(); N.lastHost = Date.now(); return was; },
      /* 時間到要換下一步之前先問：我斷線了、或手機剛睡醒，就先不要動 */
      wait: function () { if (!host()) return false; var now = Date.now(); if (N.lost) return true; if (N.seats.length > 1 && myFault(now)) { lost('me'); return true; } return !!beatAt && now - beatAt >= 6000 && slept(now); },
      back: function () { var now = Date.now(); slept(now); woke(now); },
      online: function () { var now = Date.now(); if (host()) woke(now); else N.lastHost = Math.max(N.lastHost, now - QUIET); } // 剛接上：給對方幾秒回話
    };
  }
  /* 房主不見時蓋在遊戲上面的框（全部遊戲共用同一種樣子）：寫在等誰、倒數、「離開」。離開要先問一次。
     傳 null 就收起來，確認視窗也一起收（房主剛好回來時，才不會按下去變成真的離開） */
  var waitEl = null, waitLeave = null, waitMore = null; // o.more { text, go }：多一顆按鈕（暗棋的「不等了」）
  function waitBox(o) {
    if (!o) { waitLeave = waitMore = null; if (waitEl) { waitEl.classList.add('hidden'); waitEl.lastChild.classList.add('hidden'); } return; }
    if (!waitEl) {
      waitEl = document.createElement('div'); waitEl.id = 'wait-box';
      waitEl.innerHTML = '<div class="wait-card" role="status"><p></p><b></b><p></p><button type="button" class="wait-more" data-wait="more"></button><button type="button" class="wait-leave" data-wait="ask">離開</button></div>' +
        '<div class="wait-ask"><div class="wait-card" role="alertdialog" aria-modal="true" aria-label="你確定要離開嗎？"><strong>你確定要離開嗎？</strong><p>現在離開不扣分。</p>' +
        '<button type="button" class="wait-stay" data-wait="stay">繼續等</button><button type="button" class="wait-go" data-wait="go">確定離開</button></div></div>';
      waitEl.addEventListener('click', function (e) {
        var b = e.target.closest('[data-wait]'), a = b && b.getAttribute('data-wait'), go = a === 'more' ? waitMore : waitLeave; if (!a) return; sfx('click');
        waitEl.lastChild.classList.toggle('hidden', a !== 'ask'); if ((a === 'go' || a === 'more') && go) { waitBox(null); go(); }
      });
      waitEl.lastChild.classList.add('hidden'); document.body.appendChild(waitEl);
    }
    var k = waitEl.firstChild.children; waitLeave = o.leave; waitMore = o.more ? o.more.go : null; waitEl.classList.remove('hidden');
    [o.title, o.num > 0 ? String(o.num) : '', o.sub || '', o.more ? o.more.text : ''].forEach(function (t, i) { if (k[i].textContent !== t) k[i].textContent = t; k[i].classList.toggle('hidden', !t); });
  }
  /* 換房主，各遊戲共用。房主不見滿 HEIR_AT 換下一個人，最後 HEIR_SHOW 開始倒數；房主自己離開馬上換。
     平常房主每次送畫面都附一份整局備份（裡面有大家的牌，畫面上絕對不能顯示），接手的人從備份接著玩。
     每換一次 N.epoch（第幾任）加 1，訊息都帶著 he（第幾任）和 hid（房主是誰）：大家只聽最新那一任，舊房主回來聽到就變一般玩家。
     o.game 遊戲代號；o.care 那個遊戲的 roomCare；o.leave() 玩家在框裡按了離開
     o.snap() 整局備份，要有 seats（房裡的人）和 who（這局在玩的人，照座位）
     o.take(備份) 換我當房主：放回進度、接著玩；o.down() 我不是房主了：停掉自動的事，重新加入
     o.sync() 換了新房主，跟他要最新畫面
     o.hold()（可以不給）連線都正常，但遊戲停著在等某個玩家：傳回 { title, more }，用同一個框說；沒在等就傳回 null */
  var HEIR_AT = 60000, HEIR_SHOW = 30000;
  /* 房主不見時：還有誰在、輪到誰接、框裡寫什麼。roomHeir 和麻將共用。
     tick(x)：quiet 房主多久沒聲音；seats 房裡的人 { id, name, on }；order 接手順序（人的編號）；host 房主 { id, name }；say() 告訴大家我還在；leave() 按了離開。
     傳回 true：時間到，換我接 */
  /* 兩個人各寫一行，三個人以上接在一起，框才放得下 */
  function offText(l) { return l.length < 3 ? l.map(function (n) { return n + ' 斷線了'; }).join('\n') : l.slice(0, 3).map(function (n) { var a = Array.from(n); return a.length > 5 ? a.slice(0, 4).join('') + '…' : n; }).join('、') + (l.length > 3 ? ' 等 ' + l.length + ' 人' : '') + ' 斷線了'; }
  function heirWatch() {
    var here = {}, saidAt = 0, lostAt = 0, FRESH = 7000;
    function fresh(id, now) { return now - (here[id] || 0) < FRESH; }
    return {
      hear: function (id) { here[id] = Date.now(); }, fresh: fresh,
      calm: function () { lostAt = 0; }, clear: function () { here = {}; saidAt = lostAt = 0; },
      tick: function (x) {
        var now = Date.now(), me = state.clientId; if (!lostAt) lostAt = now;
        if (!document.hidden && now - saidAt >= 2000) { saidAt = now; x.say(); }
        /* 輪到誰接：要最近還有聲音的人（連我自己也要真的收得到房間消息，才不會我斷線卻以為是房主斷線） */
        var next = x.order.filter(function (id) { return fresh(id, now); })[0], id = next || x.order[0], left = Math.ceil((HEIR_AT - x.quiet) / 1000);
        if (id && left <= 0 && next === me) return true;
        /* 除了房主，還有誰也不在：本來就斷線的，或房主不見後一直沒聲音的（剛開始先等大家報到，免得誤認） */
        var off = [x.host.name].concat(x.seats.filter(function (s) { return s.id !== x.host.id && s.id !== me && !fresh(s.id, now) && (!s.on || now - lostAt > FRESH + 1000); }).map(function (s) { return s.name; }));
        var late = id && x.quiet >= HEIR_AT - HEIR_SHOW, to = x.seats.filter(function (s) { return s.id === id; })[0];
        waitBox({ title: offText(off) + (late || off.length > 1 ? '' : '，等他回來…'), num: late ? left : 0,
          sub: !late ? off.length > 1 ? '等他們回來…' : '' : left > 0 ? '秒後換' + (id === me ? '你' : ' ' + (to ? to.name : '家人') + ' ') + '當房主' : '正在換人當房主…', leave: x.leave });
        return false;
      }
    };
  }
  /* 那個框：誰開的誰收，別的遊戲開的不要動；我自己斷線也在這裡發現，不要怪別人。麻將和大老二共用 */
  function boxOwner() {
    var on = false, at = 0;
    function set(o) { if (o) { on = true; waitBox(o); hideConnecting(); } else if (on) { on = false; waitBox(null); } }
    return { set: set, on: function () { return on; }, keep: function () { on = true; hideConnecting(); },
      reset: function () { at = 0; set(null); }, lostAt: function () { return at; },
      /* 傳回 true＝現在就是我斷線，已經寫在框裡。others：房裡還有別的真人（沒有就不用說） */
      meLost: function (now, others, ear, leave) {
        var cut = !(state.mqtt && state.mqtt.connected);
        if (document.hidden || !others || !cut && !ear.bad()) { at = 0; return false; }
        if (!at) at = now; if (cut && now - at < 8000) return false;
        set({ title: window.__stairsBridge.lostText('me'), leave: leave }); return true;
      } };
  }
  /* 客人按代打：剛好在重新連線會沒送到。先記住，一直補送到房主的畫面真的改了為止；換房主也照樣送給新房主。麻將和大老二共用。
     send(on)：送給房主。show(on)：60 秒都沒送到，畫面改回真正的樣子 */
  function autoWish(send, show) {
    var want = null, at = 0, real = false, timer = null;
    function up() { return !!(state.mqtt && state.mqtt.connected); }
    function clear() { want = null; clearInterval(timer); timer = null; }
    function go() {
      if (Date.now() - at > 60000) { clear(); show(real); toast('代打沒有送到，請再按一次'); return; }
      if (up()) send(want);
    }
    return { clear: clear,
      set: function (on, now) { if (want === null) real = now; want = on; at = Date.now(); clearInterval(timer); timer = setInterval(go, 1500); go();
        if (!up()) toast(on ? '正在重新連線，連上就幫你開代打' : '正在重新連線，連上就換你打'); return up(); },
      /* 房主的畫面來了：還沒收到我按的，就先照我按的顯示 */
      seen: function (now) { if (want === null) return now; if (now === want) { clear(); return now; } real = now; return want; },
      take: function () { var w = want; clear(); return w; } }; // 換我當房主：直接照我按的
  }
  /* 自己開代打，吹牛骰子和爆炸貓共用。N.seats[].auto＝這個人開了代打；補送用 autoWish。
     o.send(on)：客人送給房主。o.can()：現在能不能開。o.turned(id)：房主改完，重新排這一步並送畫面 */
  function roomAuto(N, o) {
    var wish = autoWish(o.send, function (on) { show(on); N.onChange(); });
    function me() { return N.seats.filter(function (s) { return s.id === state.clientId; })[0]; }
    function show(on) { var s = me(), w = N.who[N.me]; if (s) s.auto = on; if (w) w.off = on; }
    function put(s, on) { s.auto = !!on; o.turned(s.id); }
    return { clear: wish.clear,
      mine: function () { var s = me(); return !!(o.can() && s && s.auto); },
      set: function (on) {
        if (!o.can()) { toast('現在不能代打喔'); return; }
        if (N.mode === 'guest') { var sent = wish.set(on, !on); show(on); N.onChange(); if (!sent) return; } else put(me(), on);
        toast(on ? '代打開啟，電腦幫你玩；回來按「換我玩」接手' : '取消代打，換你自己玩了');
      },
      hear: function (s, on) { if (N.phase !== 'playing' || !!s.auto === !!on) return false; put(s, on); toast(s.name + (on ? ' 開啟代打' : ' 取消代打，自己玩了')); return true; }, // 房主收到；false＝本來就是了，回他畫面就好
      seen: function () { var s = me(); if (N.phase !== 'playing' || !s) { wish.clear(); return; } var on = wish.seen(!!s.auto); if (on !== !!s.auto) show(on); }, // 客人收到畫面
      take: function () { var w = wish.take(), s = me(); if (w !== null && s) s.auto = w; } }; // 換我當房主
  }
  /* 有人斷線就停住倒數等他，回來接著數；房主可以按「不等了」。各遊戲共用。
     輪流的遊戲：輪到他才停。大家一起做的（投票、出圖、畫圖…）：其他人照做，只剩斷線的人還沒做完才停。自己開代打、自己離開的人不等。
     o.step()：現在這一步 { key 哪一步（換一步就不一樣）, ids 還沒做完的人, full 這一步原本多少時間（0＝不限時） }；不用等人的時候傳 null
     o.due()：倒數到幾點，沒在倒數給 0。o.text：按鈕寫「不等了，」後面的字。o.go()：按了之後，遊戲重新排下一步並送畫面
     N.pause { key, left, late }＝每個斷線的人在這一步還剩多少時間（遊戲要放進備份，換房主才接得下去）；N.seats[].skip＝房主按過「不等了」，他回來就取消 */
  function roomPause(N, o) {
    var MIN = 10000, GAP = 5000; // 回來至少給 10 秒；超過 5 秒沒聲音就當作可能斷線（每 2 秒報一次平安）
    function seat(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
    function waiting(id) { var s = seat(id); return !!s && !s.on && !s.auto && !s.skip; }
    function gone(id) { var s = seat(id); return !s || !!s.auto || (!s.on && !!s.skip); }
    function quiet(id) { var s = seat(id); return !!s && id !== state.clientId && s.on && !s.auto && Date.now() - s.seen > GAP; }
    function book(st) { if (!N.pause || N.pause.key !== st.key) N.pause = { key: st.key, left: {}, used: {} }; return N.pause.left; }
    /* 記下他還剩多少：從最後一次聽到他算起，斷線還沒發現的那段不算他的 */
    function note(id, st, due) { var l = book(st), s = seat(id); if (!(id in l)) l[id] = due && s ? Math.max(0, Math.min(st.full, due - s.seen)) : st.full; }
    /* 現在停下來在等誰；還有在線上的人沒做完就不用停 */
    function held() {
      var st = N.mode === 'host' ? o.step() : null, off = st ? st.ids.filter(waiting) : [];
      if (!off.length || (N.pause && N.pause.key === st.key && N.pause.late)) return off; // late：時間到了，在線上的人不再等
      return st.ids.some(function (id) { return !waiting(id) && !gone(id); }) ? [] : off;
    }
    function pick() { // 剛回來的人該給多少時間；沒有就 0
      var st = o.step(), t = 0, l; if (!st || !N.pause || N.pause.key !== st.key) return 0; l = N.pause.left;
      Object.keys(l).forEach(function (id) { var s = seat(id); if (!s || !s.on) return; if (!s.auto && st.full && st.ids.indexOf(id) >= 0) t = Math.max(t, MIN, l[id]); delete l[id]; }); return t;
    }
    return {
      held: held, pick: pick, step: o.step,
      reset: function () { N.pause = null; N.held = []; },
      start: function () { N.pause = null; N.seats.forEach(function (s) { s.skip = false; }); }, // 新的一局：大家都重新等
      /* 給大家看的：0 在線上、1 不等他了（離開、代打、按過不等了）、2 斷線了在等他 */
      off: function (id) { return gone(id) ? 1 : seat(id).on ? 0 : 2; },
      away: function (s, text) { toast(s.name + ' 斷線了' + (s.auto ? '，電腦代打中' : text || '')); },
      /* 排下一步之前先問：true＝只剩斷線的人，倒數停住 */
      stuck: function (due) { var st = o.step(); if (st) st.ids.filter(waiting).forEach(function (id) { note(id, st, due); }); return held().length > 0; },
      /* 還有要等的人沒做完嗎（離開的、不等了的不算） */
      left: function () { var st = o.step(); return st ? st.ids.filter(function (id) { return !gone(id); }) : []; },
      /* 沒停住：設好倒數，有人剛回來就補足他的時間 */
      clock: function (fresh, full) { var t = pick(), now = Date.now(), st = o.step(); if (st && N.pause && N.pause.key === st.key && N.pause.late) N.due = now; else if (t) N.due = Math.max(fresh ? 0 : N.due, now + t); else if (fresh || !N.due) N.due = now + full; },
      /* 時間到要幫大家決定之前先問：true＝先不要，有人可能斷線了（等確定），或有人斷線了（停住等他） */
      expire: function () {
        var st = o.step(), off; if (!st) return false; if (st.ids.some(quiet)) return true; off = st.ids.filter(waiting); if (!off.length) return false;
        off.forEach(function (id) { note(id, st, o.due()); }); N.pause.late = true; return true;
      },
      quiet: quiet,
      /* 房主聽到他的消息，要在改 s.seen、s.on 之前問。again＝他重新整理進來。傳回 true：他回來了，要重新排這一步 */
      heard: function (s, again) {
        var st = o.step(), off = !s.on || !!s.skip || !!again, back = off || Date.now() - s.seen > GAP; s.skip = false;
        if (!back || !st || st.ids.indexOf(s.id) < 0) return back;
        book(st); if (!off && N.pause.used[s.id]) return false; // 訊號差、一直斷一小下：每一步只補一次時間，不然永遠數不完
        N.pause.used[s.id] = 1; note(s.id, st, o.due()); N.pause.late = false; return true;
      },
      /* 剛接手當房主：舊房主不見時這一步還剩多少 */
      carry: function (ms) { var st = o.step(); if (st) st.ids.filter(waiting).forEach(function (id) { var l = book(st); if (!(id in l)) l[id] = ms > 0 ? Math.min(st.full, ms) : st.full; }); },
      skip: function (all) { var st = all && o.step(), l = st ? st.ids.filter(waiting) : held(); l.forEach(function (id) { seat(id).skip = true; }); return l.length; },
      read: function (l) { N.held = Array.isArray(l) ? l.slice(0, 16).map(String) : []; }, // 客人收到畫面：房主說在等誰
      /* 框裡寫的；沒在等就是 null。只有房主有「不等了」 */
      box: function () {
        var host = N.mode === 'host', l = (host ? held() : N.held || []).filter(function (id) { return id !== state.clientId; }).map(function (id) { return N.who.filter(function (w) { return w.id === id; })[0]; }).filter(Boolean).map(function (w) { return w.name; });
        if (!l.length) return null; thinkSecs('pause'); // 他回來後「已等幾秒」重新算
        return { title: l.length > 1 ? offText(l) + '\n等他們回來…' : l[0] + ' 斷線了，等他回來…',
          more: host ? { text: '不等了，' + (l.length > 1 ? o.text.replace('他', '他們') : o.text), go: function () { if ((N.mode === 'host') && this.skip()) o.go(); }.bind(this) } : null };
      }
    };
  }
  function roomHeir(N, o) {
    var timer = null, bak = null, saidAt = 0, watch = heirWatch();
    function me() { return state.clientId; }
    function say(topic, m) { return mqttPublish(topic, Object.assign({ game: o.game, he: N.epoch, hid: N.hostId }, m), m.type === 'handoff' ? 1 : 0); }
    function nameOf(id) { var s = (bak && bak.seats || []).concat(N.seats).filter(function (x) { return x.id === id; })[0]; return s ? s.name : '家人'; }
    /* 接手順序：正在玩的人照座位，再來觀戰的人；電腦和不在線上的不算 */
    function order(b, host) {
      var on = b.seats.filter(function (s) { return s.on && s.id !== host; }).map(function (s) { return s.id; }), play = b.who.map(function (w) { return w.id; }).filter(function (id) { return on.indexOf(id) >= 0; });
      return play.concat(on.filter(function (id) { return play.indexOf(id) < 0; }));
    }
    function swap(mode, host) { bak = null; watch.clear(); saidAt = 0; state.hostLost = null; N.mode = mode; N.hostId = host; o.care.swap(); ensureSubscriptions(); waitBox(null); }
    function take(epoch, left) {
      var b = bak, old = N.hostId, who = nameOf(old), now = Date.now(); N.epoch = epoch;
      b.seats = b.seats.filter(function (s) { return !left || s.id !== old; }); b.seats.forEach(function (s) { s.seen = now; if (s.id === old || (!left && !watch.fresh(s.id, now))) s.on = false; }); // 剛剛沒聲音的人先當作不在，他一回來就恢復
      swap('host', me()); o.take(b); toast(who + (left ? ' 離開了' : ' 斷線了') + '，現在換你當房主'); syncVoiceScope();
    }
    function down(epoch, host) { N.epoch = epoch; N.joined = false; N.lastHost = Date.now(); swap('guest', host); o.down(); toast('你剛剛斷線了，現在換 ' + nameOf(host) + ' 當房主'); }
    function follow(epoch, host, left) {
      var tell = N.joined && epoch > N.epoch, was = nameOf(N.hostId); N.epoch = epoch; N.hostId = host; N.rev = 0; N.sent = 0; watch.clear(); state.hostLost = null;
      if (tell) toast((left ? was + ' 離開了，' : '') + '現在換 ' + nameOf(host) + ' 當房主');
    }
    function tick() {
      var now = Date.now(), quiet = now - N.lastHost;
      if (N.mode === 'host') {
        if (N.epoch && now - saidAt >= 2000) { saidAt = now; say(topicToHost(), { type: 'newhost', id: me() }); } // 舊房主回來時聽得到
        if (N.lost) waitBox({ title: BR().lostText(N.lost), leave: o.leave }); else calm(); return;
      }
      if (N.mode !== 'guest' || !N.joined || !N.lost) { watch.calm(); calm(); return; }
      if (N.lost !== 'host') { watch.calm(); waitBox({ title: BR().lostText(N.lost), leave: o.leave }); return; }
      if (watch.tick({ quiet: quiet, seats: bak ? bak.seats : [], order: bak ? order(bak, N.hostId) : [], host: { id: N.hostId, name: nameOf(N.hostId) }, say: function () { say(topicGuest('all'), { type: 'here', id: me() }); }, leave: o.leave })) take(N.epoch + 1, false);
    }
    function calm() { var w = o.hold && N.joined ? o.hold() : null; if (w) w.leave = o.leave; waitBox(w); }
    function BR() { return window.__stairsBridge; }
    return {
      enter: function () { clearInterval(timer); timer = setInterval(tick, 500); },
      reset: function () { clearInterval(timer); timer = null; bak = null; watch.clear(); saidAt = 0; N.epoch = 0; waitBox(null); },
      stamp: function (m) { m.he = N.epoch; m.hid = N.hostId; return m; }, // 送出去的每一則都要蓋章
      can: function () { return !!bak && order(bak, N.hostId).length > 0; }, // 房主不見了有人接得了嗎
      /* 房主自己要離開：交給下一個人。交得出去回傳 true，就不用關房間 */
      give: function () {
        var b = JSON.parse(JSON.stringify(o.snap())), now = Date.now(), seen = {}, to;
        N.seats.forEach(function (s) { seen[s.id] = s.seen; });
        to = order(b, me()).filter(function (id) { return N.lost || now - (seen[id] || 0) < 10000; })[0]; if (!to) return false;
        return say(topicGuest('all'), { type: 'handoff', he: N.epoch + 1, hid: me(), to: to, b: b });
      },
      /* 客人收到房間消息先問這裡；true 就是不用再理它 */
      hear: function (m) {
        var he = Math.floor(m.he) || 0, hid = String(m.hid || '');
        if (m.type === 'here') { watch.hear(m.id); return true; }
        if (m.type === 'handoff') {
          if (he <= N.epoch || !m.b || !Array.isArray(m.b.seats) || !Array.isArray(m.b.who)) return true;
          bak = m.b; if (m.to === me()) { N.hostId = hid; take(he, true); return true; }
          follow(he, String(m.to || ''), true); bak.seats = bak.seats.filter(function (s) { return s.id !== hid; }); N.lastHost = Date.now(); return true;
        }
        if (he < N.epoch) return true;
        if (hid && (he > N.epoch || hid !== N.hostId)) { if (he === N.epoch && he && hid > N.hostId) return true; follow(he, hid, false); o.sync(); } // 兩個人同時接手：編號小的算數
        if (m.b && Array.isArray(m.b.seats) && Array.isArray(m.b.who)) bak = m.b;
        return false;
      },
      /* 房主收到消息先問這裡 */
      hostHear: function (m) {
        var he = Math.floor(m.he) || 0, hid = String(m.hid || ''), mine = m.type === 'newhost'; if (mine && m.id === me()) return true;
        if (hid && he > N.epoch) { if (hid !== me()) { down(he, hid); return true; } N.epoch = he; } // 我重開同一間房：接回原本的任數
        else if (hid && he && he === N.epoch && hid < me()) { down(he, hid); return true; }
        return mine;
      }
    };
  }
  /* 換房主時保住大家的圖，傳情畫意、超級猜一猜共用（接手的人用自己手上存的，少的跟大家要）。
     N.g.pages[第幾本][第幾頁]：{ v, d 圖 或 t 字 }、沒交 { v, skip }、我手上沒有 { v, lost }；N.pages['本-頁']：客人手上存的
     o.toHost(種類, 內容)、o.toGuest(誰, 種類, 內容)；o.good(p) 檢查別人給的，壞的回 null；o.keep(本, 頁, p) 存進手機；o.send(本, 頁) 轉給大家
     o.changed()；o.none(本, 頁)（可以不給）大家都沒有這張；o.tick() 接著往下走 */
  var USED_WORDS = 'catmj-draw-used';
  function roomPages(N, o) {
    var timer = 0, asked = 0, GAP = 260;
    function gaps() { var l = []; if (N.g) N.g.pages.forEach(function (row, b) { row.forEach(function (p, i) { if (p && p.lost) l.push([b, i, p.v]); }); }); return l; }
    /* 一次問一個人，問完兩輪還是沒有就當作沒交，免得大家卡在「收圖中」。晚點有人回來再問一次 */
    function chase() {
      clearTimeout(timer); var l = N.mode === 'host' ? gaps() : [], on; if (!l.length) return;
      on = N.seats.filter(function (s) { return s.on && s.id !== state.clientId; });
      if (!N.lost) {
        if (asked >= Math.max(6, on.length * 2)) { l.forEach(function (x) { N.g.pages[x[0]][x[1]] = { v: x[2], skip: 1, lost: 1 }; if (o.none) o.none(x[0], x[1]); }); o.changed(); o.tick(); return; }
        if (on.length) o.toGuest(on[asked % on.length].id, 'lack', { r: N.round, l: l.slice(0, 8) }); asked++;
      }
      timer = setTimeout(chase, 900);
    }
    return {
      stop: function () { clearTimeout(timer); asked = 0; },
      again: function () { asked = 0; chase(); },
      take: function (ver, have) { // 我接手：手上有的直接用，少的先記成 lost
        return ver.map(function (row, b) { return row.map(function (v, i) {
          var p = have[b + '-' + i]; p = !v ? null : v < 0 ? { v: -v, skip: 1 } : p && p.v === v ? p : { v: v, lost: 1 }; if (p && !p.lost) o.keep(b, i, p); return p;
        }); });
      },
      down: function (g) { var out = {}; if (g) g.pages.forEach(function (row, b) { row.forEach(function (x, i) { if (x && !x.skip && !x.lost) out[b + '-' + i] = x; }); }); return out; }, // 我不是房主了：手上的圖留著，新房主可能會要
      own: function (b, s, m) { var p = o.good(m), row = N.v && N.v.ver[b]; if (p && (p.d || p.t) && row && row[s] === p.v) N.pages[b + '-' + s] = p; }, // 房主收到我交的了：自己也留一份
      lack: function (m) { // 房主少圖，我有就給
        if (m.r !== N.round || !Array.isArray(m.l)) return;
        m.l.slice(0, 8).filter(function (x) { var p = Array.isArray(x) && N.pages[x[0] + '-' + x[1]]; return p && p.v === x[2]; }).forEach(function (x, i) {
          setTimeout(function () { var p = N.pages[x[0] + '-' + x[1]]; if (p && N.mode === 'guest' && N.round === m.r) o.toHost('page', { r: m.r, b: x[0], s: x[1], p: p }); }, i * GAP);
        });
      },
      found: function (m) {
        var old = N.g && m.r === N.round && N.g.pages[m.b] && N.g.pages[m.b][m.s], p = old && old.lost && o.good(m.p); if (!p || p.v !== old.v) return;
        N.g.pages[m.b][m.s] = p; o.keep(m.b, m.s, p); o.send(m.b, m.s); o.changed();
      },
      page: function (b, s) { // 那一頁；還沒收到回 null，沒交回 { skip: 1 }
        if (N.mode === 'host') { var h = N.g && N.g.pages[b] && N.g.pages[b][s]; return h && (h.skip || !h.lost) ? h : null; }
        var v = N.v && N.v.ver[b] && N.v.ver[b][s], p = N.pages[b + '-' + s];
        return v < 0 ? { skip: 1 } : v > 0 && p && p.v === v ? p : null;
      },
      flush: function () { // 我要離開了：還在排隊的圖先送完再交棒
        N.out.splice(0, 8).forEach(function (x) { var p = N.g && N.g.pages[x[1]] && N.g.pages[x[1]][x[2]]; if (p && (p.d || p.t)) o.toGuest('all', 'page', { r: N.round, b: x[1], s: x[2], p: p }); });
      },
      used: function () { try { var l = JSON.parse(localStorage.getItem(USED_WORDS)); return Array.isArray(l) ? l : []; } catch (e) { return []; } },
      remember: function (words) { // 看過的題目每支手機都記，換房主也不會馬上抽到一樣的
        var l = [].concat.apply([], words.map(function (w) { return w.slice(0, 3); }));
        try { localStorage.setItem(USED_WORDS, JSON.stringify(this.used().filter(function (w) { return l.indexOf(w) < 0; }).concat(l).slice(-1000))); } catch (e) {}
      }
    };
  }
  /* 即時遊戲（砰砰大作戰、下樓梯）玩到一半的斷線照顧，兩個遊戲共用：先暫停等人，回來接著玩。
     N：房間狀態。房主每一格先問 host()，客人問 guest()；傳回 true 就是先停著。
     o.game      遊戲代號
     o.waitAll   有一個人斷線就全部停下來等（下樓梯）；false 只有全部人都沒聲音才停（砰砰，平常是電腦代打）
     o.limit     最多等一個人多久；o.players() 傳回還在玩的真人 [{ i, name, seen, idle }]（idle＝已經出局，不用等他）
     o.out(i)    等不到了；o.fresh() 大家重新計時；o.end() 這局不玩了；o.tell(w) 告訴客人為什麼停 */
  var LIVE_END = 60000, liveBox = null;
  function showLive(text, num) {
    if (!text) { if (liveBox) liveBox.classList.add('hidden'); return; }
    if (!liveBox) { liveBox = document.createElement('div'); liveBox.id = 'live-hold'; liveBox.setAttribute('role', 'status'); liveBox.innerHTML = '<span></span><b></b>'; document.body.appendChild(liveBox); }
    liveBox.classList.remove('hidden'); liveBox.firstChild.textContent = text; liveBox.lastChild.textContent = num > 0 ? num : ''; liveBox.lastChild.classList.toggle('hidden', !(num > 0));
  }
  function liveCare(N, o) {
    var QUIET = 2000, BACK = 1500, ear = roomEar(null, true, 4000), last = 0, from = 0, backAt = 0, askAt = 0, toldAt = 0, spent = {}, w = null, stAt = 0;
    function linkOk() { return !!(state.mqtt && state.mqtt.connected); }
    function ask(now, send) { if (now - askAt < 1000) return; askAt = now; if (linkOk()) ear.ask(now, send); }
    function sec(ms) { return Math.max(1, Math.ceil(ms / 1000)); }
    function stop(now, next) { // 房主：停著，每 0.25 秒告訴客人一次
      var same = w && w.t === next.t; w = next; if (!from) from = now; backAt = now + BACK;
      if (!same || now - toldAt > 250) { toldAt = now; showLive(next.t, next.n); o.tell({ t: next.g || next.t, n: next.n }); }
      return true;
    }
    return {
      start: function () { last = from = backAt = askAt = toldAt = 0; spent = {}; w = null; stAt = Date.now(); ear.reset(); showLive(''); },
      stop: function () { last = 0; w = null; ear.reset(); showLive(''); },
      heard: function () { ear.heard(); },
      wait: function () { return w; },
      got: function (x) { stAt = Date.now(); w = x && typeof x.t === 'string' ? { t: x.t.slice(0, 40), n: Math.floor(x.n) || 0 } : null; }, // 客人：收到一格畫面
      host: function () {
        var now = Date.now(), gap = last ? now - last : 0; last = now;
        if (gap > QUIET) { // 我自己切出去或手機睡著，剛回來
          if (gap > LIVE_END) { o.end(); return true; }
          o.fresh(); ear.reset(); backAt = now + BACK; if (!from) from = now;
        }
        var ps = o.players(), silent = ps.filter(function (p) { return now - p.seen > QUIET; }), all = ps.length > 0 && silent.length === ps.length;
        if (all) ask(now, function () { mqttPublish(topicToHost(), { game: o.game, type: 'echo', id: state.clientId }, 0); });
        else if (ear.bad()) ear.reset();
        if (all && (!linkOk() || ear.bad())) {
          if (from && now - from > LIVE_END) { o.end(); return true; }
          N.selfLost = true; return stop(now, { t: '你的連線斷了，正在重連…', g: '房主連線不穩，等他回來…', n: 0 });
        }
        if (N.selfLost) { N.selfLost = false; o.fresh(); return stop(now, { t: '連回來了，馬上繼續', n: 0 }); }
        var wait = silent.filter(function (p) { return !p.idle; }).filter(function (p) {
          var most = o.waitAll ? Math.min(o.limit, Math.max(3000, 2 * o.limit - (spent[p.i] || 0))) : all ? 9000 : o.limit; // 全部人都沒聲音：多等一下，先確定不是我自己斷線
          p.left = most - (now - p.seen);
          if (o.waitAll) spent[p.i] = (spent[p.i] || 0) + Math.min(gap, 1000);
          if (p.left > 0) return true;
          if (!all || linkOk()) o.out(p.i); return false;
        });
        if (wait.length && (o.waitAll || all)) {
          wait.sort(function (a, b) { return b.left - a.left; });
          return stop(now, { t: '等 ' + wait.map(function (p) { return p.name; }).join('、').slice(0, 24) + ' 回來…', n: sec(wait[0].left) });
        }
        if (now < backAt) { if (from) { w = null; if (now - toldAt > 250) { toldAt = now; showLive('準備，馬上繼續！', 0); o.tell({ t: '準備，馬上繼續！', n: 0 }); } return true; } }
        if (from) { from = 0; o.fresh(); showLive(''); toldAt = 0; }
        return false;
      },
      guest: function () {
        var now = Date.now(), gap = last ? now - last : 0, quiet; last = now;
        if (gap > QUIET) stAt = Math.max(stAt, now - 1000);     // 我自己剛回來，先給房主一點時間
        quiet = now - stAt;
        if (now - N.lastHost > QUIET) ask(now, function () { mqttPublish(topicGuest(state.clientId), { game: o.game, type: 'echo' }, 0); }); else if (ear.bad()) ear.reset();
        if (quiet < QUIET + 500) { showLive(w ? w.t : '', w ? w.n : 0); return !!w; }
        if (quiet > LIVE_END) { o.end(); return true; }
        var me = !linkOk() || ear.bad();
        showLive(me ? '你的連線斷了，正在重連…' : quiet < 6000 ? '連線不穩，等一下…' : now - N.lastHost < 6000 ? '房主切出去了，等他回來' : '房主斷線了，等他回來', me || quiet < 6000 ? 0 : sec(LIVE_END - quiet));
        return !!w;
      }
    };
  }
  Object.assign(window.__stairsBridge, {
    /* 頭像正下方的小牌子，不蓋到頭像（全部連線遊戲共用）：房主寫「房主」；off＝電腦代打中，頭像變暗、寫「代打」；都不是就是原本的頭像 */
    hostAvatar: function (svg, yes, off) { return yes || off ? '<span class="host-av' + (off ? ' off-av' : '') + (yes && off ? ' two-av' : '') + '">' + svg + (yes ? '<mark class="host-tag">房主</mark>' : '') + (off ? '<mark class="host-tag off-tag">' + (off === 2 ? '斷線' : '代打') + '</mark>' : '') + '</span>' : svg; },
    /* 選單用：房主是誰（可能只是在觀戰，座位上看不到牌子）、還有沒有別的真人在 */
    hostLine: function (N) { var s = N.seats.filter(function (x) { return x.id === N.hostId; })[0]; return N.mode === 'solo' ? '' : '<p>房主：' + (N.mode === 'host' ? '我' : s ? esc(s.name) : '') + '</p>'; },
    hasOthers: function (N) { return N.seats.filter(function (s) { return s.on; }).length > 1; },
    roomCare: roomCare, roomHeir: roomHeir, roomAuto: roomAuto, roomPause: roomPause, roomPages: roomPages, liveCare: liveCare, LIVE_END: LIVE_END,
    lostText: function (who) { return who === 'me' ? '你的連線斷了，正在重連…' : who === 'all' ? '聯絡不到大家，正在重連…' : '房主斷線了，請他打開遊戲'; },
    awakeHint: function () { return awake.failed ? '<p class="room-awake">這支手機會自己關螢幕，你是房主，請先把「自動鎖定」改成「永不」</p>' : ''; },
    linked: function () { return !!(state.mqtt && state.mqtt.connected); },
    inviteWait: inviteWait, thinkSecs: thinkSecs, seatWatch: seatWatch, invitePace: invitePace, paceHTML: paceHTML, bindPace: bindPace, paceThink: paceThink,
    updateVoiceUI: updateVoiceUI
  });
  /* 暗棋橋接：功能跟下樓梯一樣，只有房間各自一間 */
  window.__banqiBridge = Object.assign({}, window.__stairsBridge, {
    enterRoom: function (token, name) {
      state.banqiRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.banqiRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 傳情畫意橋接：同上 */
  window.__drawBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.drawRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.drawRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 超級猜一猜橋接：同上 */
  window.__sketchBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.sketchRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.sketchRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 吹牛骰子橋接：同上 */
  window.__bluffBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.bluffRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.bluffRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 駱駝大賽橋接：同上 */
  window.__camelBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.camelRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.camelRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 地產大亨橋接：同上 */
  window.__richmanBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.richmanRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.richmanRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 十一點半橋接：同上 */
  window.__elevenBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.elevenRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.elevenRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 爆炸貓橋接：同上 */
  window.__boomBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.boomRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.boomRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 砰砰大作戰橋接：同上 */
  window.__bangBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.bangRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.bangRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 誰是臥底橋接：同上 */
  window.__spyBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.spyRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.spyRoom = false; window.__stairsBridge.leaveRoom(); }
  });
  /* 阿瓦隆橋接：同上 */
  window.__avalonBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.avalonRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.avalonRoom = false; window.__stairsBridge.leaveRoom(); }
  });

  /* 妙語說書人橋接：同上，多了錄音和重聽要用的 */
  window.__taleBridge = Object.assign({}, window.__banqiBridge, {
    enterRoom: function (token, name) {
      state.taleRoom = true; state.token = token; state.roomName = name;
      mqttConnect(); waitingRoomVoice();
    },
    leaveRoom: function () { state.taleRoom = false; window.__stairsBridge.leaveRoom(); },
    openVoiceMap: runVoiceCheck,
    /* 聊天暫時靜音：'rec' 自己是說書人、正在錄音；'play' 重聽中；'' 恢復。
       兩種都是別人的聲音、自己送出去的麥克風一起關（錄音用的是另外複製的一份，不受影響）。
       只多蓋一層，語音有沒有開、有沒有按靜音都照原本的。 */
    hush: function (kind) {
      var v = state.voice; if ((v.hush || '') === kind) return; v.hush = kind;
      Object.keys(v.peers).forEach(function (id) { if (v.peers[id].audio) v.peers[id].audio.muted = !!kind; });
      SND.hushMusic(!!kind); applyMicState();
    },
    /* 錄音用的麥克風：語音開著就共用同一支（複製一份，按了靜音也錄得到），沒開才另外開 */
    tapMic: function () {
      var v = state.voice, t = v.on && v.stream && v.stream.getAudioTracks()[0];
      if (t && t.readyState === 'live' && t.clone) {
        var c = t.clone(); c.enabled = true;
        return Promise.resolve({ stream: new MediaStream([c]), stop: function () { c.stop(); } });
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('沒有麥克風'));
      return getMicStream().then(function (s) { return { stream: s, stop: function () { s.getTracks().forEach(function (x) { x.stop(); }); } }; });
    }
  });

  /* ---------- PWA：service worker 註冊＋加到主畫面 ---------- */
  var deferredInstallPrompt = null;
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstallPrompt = e;
  });
  window.addEventListener('appinstalled', function () {
    deferredInstallPrompt = null;
    toast('安裝好了，以後點主畫面圖示就能玩');
    refreshInstallButton();
  });
  function refreshInstallButton() {
    var b = $('btn-install-hall');
    if (b) b.classList.toggle('hidden', isStandalone());
  }
  // 在 LINE、FB、IG 裡面打開的網頁不能加入主畫面
  function inAppBrowser() { return /\bLine\/|FBAN|FBAV|Instagram|; wv\)/.test(navigator.userAgent); }
  function openInstallHelp() {
    var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var inApp = !deferredInstallPrompt && inAppBrowser();
    $('install-browser').textContent = isIOS ? 'Safari' : 'Chrome';
    $('install-inapp').classList.toggle('hidden', !inApp);
    $('install-ios').classList.toggle('hidden', !isIOS || inApp);
    $('install-android').classList.toggle('hidden', isIOS || inApp || !!deferredInstallPrompt);
    $('btn-install-now').classList.toggle('hidden', !deferredInstallPrompt);
    $('install-overlay').classList.remove('hidden');
  }
  function initPWA() {
    refreshInstallButton();
    var close = $('btn-install-close');
    if (close) close.addEventListener('click', function () { $('install-overlay').classList.add('hidden'); });
    var now = $('btn-install-now');
    if (now) now.addEventListener('click', function () {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      deferredInstallPrompt.userChoice.then(function () {
        deferredInstallPrompt = null;
        $('install-overlay').classList.add('hidden');
      }).catch(function () {});
    });
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      /* 回到前景時順便檢查新版 service worker */
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) reg.update().catch(function () {});
      });
    }).catch(function () { /* 註冊失敗就當一般網頁玩，不擋遊戲 */ });
  }
  document.addEventListener('DOMContentLoaded', initPWA);
  document.addEventListener('DOMContentLoaded', startSlowWatch);
  document.addEventListener('DOMContentLoaded', init);
})();
