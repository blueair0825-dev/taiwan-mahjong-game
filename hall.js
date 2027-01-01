/* 歡樂遊戲館 hall.js — 共同大廳：誰在線上、房間清單、大廳聊天、選遊戲與開房間（由 app.js 拆出）
   大廳語音、連線、進出麻將房間仍在 app.js；大老二、下樓梯、暗棋、傳情畫意、超級猜一猜、吹牛骰子、誰是臥底、爆炸貓、阿瓦隆、妙語說書人的房間各在 big2.js、stairs-net.js、banqi-net.js、draw-net.js、sketch-net.js、bluff-net.js、spy-net.js、boom-net.js、avalon-net.js。
   app.js 啟動時呼叫 MJHall.init(state, {…主程式的功能…})，畫面準備好後呼叫 bindUI()。
   要在 engine.js、sound.js、leaderboard.js 之後、app.js 之前載入。 */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MJ = root.MJ, sfx = root.MJSound.sfx, ensureAudio = root.MJSound.ensureAudio,
    lbFetch = root.MJLeaderboard.lbFetch;
  var state = null;
  // 主程式提供的功能，由 init 接上
  var currentName, saveNickname, syncNameInputs, resetVoiceMode, showScreen, mqttConnect,
    ensureSubscriptions, maybeAutoEnableHallVoice, toast, mqttPublish, stickerById, appendChat,
    avatarSVG, esc, updateVoiceUI, matchSettingsText, startHost, startGuest, cancelJoinSearch,
    openSingleSetup, openTestMenu, refreshToggles, stopVoice;
  function init(s, h) {
    state = s;
    currentName = h.currentName;
    saveNickname = h.saveNickname;
    syncNameInputs = h.syncNameInputs;
    resetVoiceMode = h.resetVoiceMode;
    showScreen = h.showScreen;
    mqttConnect = h.mqttConnect;
    ensureSubscriptions = h.ensureSubscriptions;
    maybeAutoEnableHallVoice = h.maybeAutoEnableHallVoice;
    toast = h.toast;
    mqttPublish = h.mqttPublish;
    stickerById = h.stickerById;
    appendChat = h.appendChat;
    avatarSVG = h.avatarSVG;
    esc = h.esc;
    updateVoiceUI = h.updateVoiceUI;
    matchSettingsText = h.matchSettingsText;
    startHost = h.startHost;
    startGuest = h.startGuest;
    cancelJoinSearch = h.cancelJoinSearch;
    openSingleSetup = h.openSingleSetup;
    openTestMenu = h.openTestMenu;
    refreshToggles = h.refreshToggles;
    stopVoice = h.stopVoice;
  }

  /* ---------------- 共同大廳（20261219-37） ----------------
     進入網址先輸入姓名選頭像（記住）-> 共同大廳：大家同一個大廳，
     可開啟語音聊天、打字聊天，再從麻將房間列表選一間進入（可開多間，
     房名預設開房人名稱可改）。大廳開過語音，進房間自動開啟語音、
     等待房間跟大廳互通，開打後只剩同房間的人（語音範圍切換，麥克風不重開）。
     原單人／4 碼房號／邀請連結玩法保留在主畫面。 */
  var HALL_BASE = 'catmj-family-hall-v1';
  function topicHallPresence() { return HALL_BASE + '/presence'; }
  function topicHallRooms() { return HALL_BASE + '/rooms'; }
  function topicHallChat() { return HALL_BASE + '/chat'; }
  function topicHallVoice() { return HALL_BASE + '/voice'; }
  function topicPhoto() { return HALL_BASE + '/photo'; } // 自己的照片：誰缺圖就問，有的人傳給他
  /* multi：麻將、大老二、白癡大老二按了「多人遊玩」，看房間清單那一頁 */
  function setHallMulti(on) {
    state.hallMulti = state.hallView !== 'games' && !!on;
    try { sessionStorage.setItem('catmj-hall-multi', state.hallMulti ? '1' : ''); } catch (e) {}
  }
  function setHallView(view, multi) {
    state.hallView = (view === 'mahjong' || view === 'big2' || view === 'idiot2') ? view : 'games';
    try { sessionStorage.setItem('catmj-hall-view', state.hallView); } catch (e) {}
    setHallMulti(multi);
    state.hallRenderSig = null; // 切層強制重繪標題/面板/房間數
    if (state.screen === 'hall') renderHall();
  }
  /* ---------- 同名不能進大廳（20261224-101） ----------
     排行榜用名字認人，兩個人同名成績會混在一起，所以在線上的人不能同名。
     沒有伺服器，由大家的手機互相確認：
     1. 進大廳前先問「有沒有人叫這個名字」，用這個名字的人馬上回報，就留在姓名頁請他改。
     2. 兩人同時進來、或打開網頁自動回大廳：先用這個名字的人留著，後來的退回姓名頁。
     只在大廳／主畫面才會請人改名，打到一半不打斷。連不上線時照樣能進（單人可以玩）。 */
  var NAME_ASK_MS = 1500, NAME_OFFLINE_MS = 4000, NAME_GONE_MS = 15000;
  var nameKeyNow = '', nameSince = 0, lastPresenceAt = 0, lastNameReplyAt = 0, nameClash = null, nameAsk = null;
  function nameKey(name) {
    return String(name || '').normalize('NFKC').replace(/\s/g, '').toLowerCase();
  }
  // 這個名字我用了多久。太久沒回報，別人已經當我離開，就要重新算
  function nameAge() {
    var now = Date.now(), key = nameKey(state.nickname);
    if (key !== nameKeyNow || (lastPresenceAt && now - lastPresenceAt > NAME_GONE_MS)) {
      nameKeyNow = key; nameSince = now; nameClash = null;
    }
    return now - nameSince;
  }
  function nameHolder(name) {
    var key = nameKey(name), now = Date.now(), found = null;
    Object.keys(state.hallPeople).forEach(function (id) {
      var x = state.hallPeople[id];
      if (now - x.ts <= NAME_GONE_MS && nameKey(x.name) === key) found = x;
    });
    return found;
  }
  function showNameError(name) {
    var el = $('entry-name-error');
    el.textContent = name ? '「' + name + '」已經有人在用了，請換一個名字。如果是你自己的另一支手機，先把那邊關掉，等 15 秒再進來。' : '';
    el.classList.toggle('hidden', !name);
  }
  function askNewName(name) {
    showScreen('entry');
    $('entry-nickname').value = name;
    showNameError(name);
    $('entry-nickname').focus();
  }
  function endNameAsk() {
    if (!nameAsk) return;
    clearTimeout(nameAsk.timer);
    var btn = $('btn-enter-hall');
    btn.disabled = false; btn.textContent = nameAsk.label;
    nameAsk = null; state.nameAsking = false;
  }
  // 名字可以用才執行 go；被用走就留在姓名頁
  function withFreeName(name, go) {
    if (nameAsk) return; // 正在確認，連按不重來
    showNameError('');
    if (state.hallJoined) { // 已經在大廳：名單是現成的
      if (nameKey(name) !== nameKey(state.nickname) && nameHolder(name)) askNewName(name); else go();
      return;
    }
    var btn = $('btn-enter-hall'), ask = nameAsk = { name: name, label: btn.textContent, timer: null, sent: false };
    btn.disabled = true; btn.textContent = '確認名字中…';
    state.nameAsking = true;
    function free() { if (nameAsk === ask) { endNameAsk(); go(); } }
    ask.timer = setTimeout(free, NAME_OFFLINE_MS);
    mqttConnect(function () {
      if (nameAsk !== ask || ask.sent) return;
      ask.sent = true;
      ensureSubscriptions();
      mqttPublish(topicHallPresence(), { type: 'name-check', clientId: state.clientId, name: name }, 1);
      clearTimeout(ask.timer); ask.timer = setTimeout(free, NAME_ASK_MS);
    });
  }
  // 收到別人的在線回報：同名的話決定誰留下
  function checkSameName(x, theirAge) {
    if (nameAsk) {
      if (nameKey(x.name) === nameKey(nameAsk.name)) { var n = nameAsk.name; endNameAsk(); askNewName(n); }
      return;
    }
    if (!state.hallJoined) return;
    if (nameKey(x.name) !== nameKey(state.nickname)) {
      if (nameClash && nameClash.id === x.clientId) nameClash = null;
      return;
    }
    var now = Date.now(), mine = nameAge();
    if (!nameClash || nameClash.id !== x.clientId) nameClash = { id: x.clientId, at: now };
    var clashed = now - nameClash.at, yields;
    // 舊版沒有回報用了多久：我剛進來就看到他，算他先
    if (theirAge == null) yields = mine - clashed < 6000;
    else {
      yields = theirAge > mine;
      // 幾乎同時進來、兩邊都覺得自己先：10 秒後用代號決定
      if (!yields && clashed > 10000 && mine - theirAge < 3000) yields = state.clientId > x.clientId;
    }
    if (yields) {
      if (state.mode || (state.screen !== 'hall' && state.screen !== 'home')) return; // 打到一半不打斷
      var name = state.nickname;
      state.hallJoined = false;
      clearInterval(state.hallTimer); state.hallTimer = null;
      nameClash = null; nameKeyNow = '';
      cancelJoinSearch(); closeHallMenu();
      stopVoice(true);
      ensureSubscriptions();
      askNewName(name);
    } else if (now - lastNameReplyAt > 1500) { // 馬上告訴對方這個名字有人用
      lastNameReplyAt = now;
      publishHallPresence();
    }
  }
  // 從主畫面開局／加入時改成別人正在用的名字：換回原本的
  function keepOwnName() {
    var name = currentName('');
    if (!state.hallJoined || !state.nickname || nameKey(name) === nameKey(state.nickname) || !nameHolder(name)) return;
    syncNameInputs(state.nickname);
    toast('「' + name + '」已經有人在用，先用你原本的「' + state.nickname + '」');
  }

  function enterHall(opts) {
    opts = opts || {};
    if (!opts.auto) ensureAudio();
    var name = currentName('主人');
    if (opts.auto) { goInHall(name, opts); return; } // 自動回大廳不用等；同名會再請他改
    withFreeName(name, function () { goInHall(name, opts); });
  }
  function goInHall(name, opts) {
    saveNickname(name); syncNameInputs(name);
    state.hallJoined = true;
    // 手動進大廳先選遊戲；頁面重載自動回來時，回到重載前的大廳層級
    state.hallView = (opts.view === 'mahjong' || opts.view === 'big2' || opts.view === 'idiot2')
      ? opts.view : 'games';
    try { sessionStorage.setItem('catmj-hall-view', state.hallView); } catch (e) {}
    setHallMulti(opts.multi);
    if (!state.mode && !state.big2Active) { state.voice.scope = 'hall'; resetVoiceMode(); }
    showScreen('hall');
    renderHall();
    lbFetch(false); // 進大廳更新排行榜＋補送排隊紀錄＋檢查升階
    mqttConnect(function () {
      ensureSubscriptions();
      publishHallPresence();
    });
    startHallTimer();
    maybeAutoEnableHallVoice();
    if (!opts.auto && !readBack()) toast(state.voice.auto ? '進大廳了，語音預設打開，選要玩的遊戲'
      : '進大廳了，選要玩的遊戲');
  }
  function startHallTimer() {
    if (state.hallTimer) return;
    state.hallTimer = setInterval(function () {
      if (!state.hallJoined) return;
      publishHallPresence();
      if (state.mode === 'host' || (window.Big2 && Big2.isHost())) publishHallRoomAd();
      pruneHall();
    }, 4000);
  }
  function hallStatus() {
    if (state.big2Active || state.stairsRoom || state.banqiRoom || state.drawRoom || state.sketchRoom || state.bluffRoom || state.camelRoom || state.richmanRoom || state.elevenRoom || state.spyRoom || state.boomRoom || state.avalonRoom || state.taleRoom || state.bangRoom) return 'room';
    if (state.mode === 'host' || state.mode === 'guest')
      return (state.game || state.inMatch) ? 'game' : 'room';
    // 下樓梯自己玩：仍算在大廳，家人看得到、語音也不斷
    return state.screen === 'stairs' || state.screen === 'banqi' || state.screen === 'draw' || state.screen === 'sketch' || state.screen === 'bluff' || state.screen === 'camel' || state.screen === 'richman' || state.screen === 'eleven' || state.screen === 'spy' || state.screen === 'boom' || state.screen === 'avalon' || state.screen === 'tale' || state.screen === 'bang' ? 'hall' : state.screen;
  }
  function publishHallPresence() {
    if (!state.hallJoined) return;
    var age = nameAge();
    var sent = mqttPublish(topicHallPresence(), {
      type: 'presence', nameAge: age, clientId: state.clientId, name: state.nickname || '家人',
      avatar: state.avatarId, status: hallStatus(), roomName: state.roomName || '',
      voiceOn: !!state.voice.on && state.voice.scope === 'hall',
      speaking: !!state.voice.speakingSelf, ts: Date.now()
    }, 0);
    if (sent) lastPresenceAt = Date.now();
  }
  function publishHallRoomAd() {
    if (window.Big2 && Big2.isHost()) { Big2.publishRoomAd(); return; }
    if (!state.hallJoined || state.mode !== 'host' || !state.token) return;
    mqttPublish(topicHallRooms(), {
      type: 'room', game: 'mahjong', roomId: state.token, roomCode: state.roomCode || '',
      name: state.roomName || MJ.defaultRoomName(state.nickname),
      hostName: state.nickname, hostClientId: state.clientId, createdAt: state.roomCreatedAt || 0,
      humans: state.lobbySeats.filter(function (x) { return !!x; }).length,
      spectators: state.spectators.length,
      status: (state.game || state.dicePending || state.inMatch) ? 'playing' : 'waiting',
      roundsTotal: state.roomRounds, aiLevel: state.roomAiLevel,
      ts: Date.now()
    }, 0);
  }
  function publishHallRoomClosed() {
    if (!state.hallJoined || !state.token) return;
    if (state.mode !== 'host' && !(window.Big2 && Big2.isHost())) return;
    mqttPublish(topicHallRooms(), { type: 'room-closed', roomId: state.token,
      hostClientId: state.clientId, ts: Date.now() }, 1);
  }
  /* 大廳聊天在大廳與等待房間（還沒開打）都能用；開打後只剩同房聊天 */
  function inWaitingRoom() {
    return !!state.hallJoined && ((!!state.mode && state.screen === 'lobby' &&
        !state.game && !state.dicePending && !state.inMatch) ||
      (state.big2Active && !!window.Big2 && Big2.inWaitingRoom()));
  }
  function hallChatOn() {
    return !!state.hallJoined && ((state.screen === 'hall' && !state.mode) || inWaitingRoom());
  }
  // 麻將等待房間同一句話會從大廳和房間各來一次，用 id 只顯示一次
  function chatSeen(id) {
    if (!id) return false;
    if (state.hallChatSeen[id]) return true;
    state.hallChatSeen[id] = 1;
    return false;
  }
  function publishHallChat(extra) {
    var msg = { type: 'hall-chat', id: state.clientId + '-' + Date.now().toString(36) +
        Math.random().toString(36).slice(2, 6),
      clientId: state.clientId, name: state.nickname, avatar: state.avatarId, ts: Date.now() };
    Object.keys(extra || {}).forEach(function (k) { msg[k] = extra[k]; });
    state.hallChatSeen[msg.id] = 1;
    if (inWaitingRoom()) msg.room = String(state.roomName || '').slice(0, 16);
    mqttPublish(topicHallChat(), msg, 1);
    return msg.id;
  }
  function pruneHall() {
    var now = Date.now(), changed = false;
    Object.keys(state.hallPeople).forEach(function (id) {
      if (now - (state.hallPeople[id].ts || 0) > 15000) { delete state.hallPeople[id]; changed = true; }
    });
    Object.keys(state.hallRooms).forEach(function (id) {
      if (!MJ.normalizeHallRoom(state.hallRooms[id], now)) { delete state.hallRooms[id]; changed = true; }
    });
    if (changed && state.screen === 'hall') renderHall(); else renderHot();
  }
  function hallOnMessage(topic, msg) {
    onHallMessage(topic, msg);
    if (state.screen === 'hall' && topic === topicHallRooms()) renderHot();
  }
  function onHallMessage(topic, msg) {
    if (!msg) return;
    var senderId = msg.clientId || msg.hostClientId; // 房間廣告用 hostClientId
    if (!senderId || senderId === state.clientId) return;
    // 是否過期一律以「自己手機收到的時間」計算，不看對方送來的 ts：
    // 兩支手機時鐘差超過 15 秒時，開著的房間和在線的人才不會消失。
    var receivedAt = Date.now();
    if (topic === topicHallPresence() && msg.type === 'presence') {
      state.hallPeople[msg.clientId] = {
        clientId: msg.clientId, name: String(msg.name || '家人').slice(0, 10),
        avatar: MJ.normalizeAvatarId(msg.avatar, MJ.defaultAvatarForName(msg.name || '')),
        status: msg.status || 'hall', roomName: String(msg.roomName || '').slice(0, 16),
        voiceOn: !!msg.voiceOn, speaking: !!msg.speaking, ts: receivedAt
      };
      if (state.screen === 'hall') renderHall();
      checkSameName(state.hallPeople[msg.clientId],
        typeof msg.nameAge === 'number' && isFinite(msg.nameAge) ? msg.nameAge : null);
    } else if (topic === topicHallPresence() && msg.type === 'name-check') {
      if (state.hallJoined && nameKey(msg.name) === nameKey(state.nickname)) publishHallPresence();
    } else if (topic === topicHallRooms()) {
      if (/^stairs-/.test(msg.type)) { if (window.StairsNet) StairsNet.onRoom(msg); return; }
      if (/^banqi-/.test(msg.type)) { if (window.BanqiNet) BanqiNet.onRoom(msg); return; }
      if (/^draw-/.test(msg.type)) { if (window.DrawNet) DrawNet.onRoom(msg); return; }
      if (/^tale-/.test(msg.type)) { if (window.TaleNet) TaleNet.onRoom(msg); return; }
      if (/^avalon-/.test(msg.type)) { if (window.AvalonNet) AvalonNet.onRoom(msg); return; }
      if (/^spy-/.test(msg.type)) { if (window.SpyNet) SpyNet.onRoom(msg); return; }
      if (/^eleven-/.test(msg.type)) { if (window.ElevenNet) ElevenNet.onRoom(msg); return; }
      if (/^bluff-/.test(msg.type)) { if (window.BluffNet) BluffNet.onRoom(msg); return; }
      if (/^camel-/.test(msg.type)) { if (window.CamelNet) CamelNet.onRoom(msg); return; }
      if (/^richman-/.test(msg.type)) { if (window.RichmanNet) RichmanNet.onRoom(msg); return; }
      if (/^bang-/.test(msg.type)) { if (window.BangNet) BangNet.onRoom(msg); return; }
      if (/^boom-/.test(msg.type)) { if (window.BoomNet) BoomNet.onRoom(msg); return; }
      if (/^sketch-/.test(msg.type)) { if (window.SketchNet) SketchNet.onRoom(msg); return; }
      if (msg.type === 'room-closed') {
        if (state.hallRooms[msg.roomId]) { delete state.hallRooms[msg.roomId]; renderHall(); }
      } else if (msg.type === 'room') {
        var room = MJ.normalizeHallRoom(msg, null);
        if (room) { room.ts = receivedAt; state.hallRooms[room.roomId] = room; if (state.screen === 'hall') renderHall(); }
      }
    } else if (topic === topicHallChat() && msg.type === 'hall-chat') {
      if (!hallChatOn()) return; // 開打後不打擾
      if (chatSeen(msg.id)) return;
      var sticker = stickerById(msg.sticker);
      if (!state.chatOpen) toast('💬 ' + String(msg.name || '家人').slice(0, 10) + '：' +
        (sticker ? sticker.emoji + sticker.label : String(msg.text || '').trim().slice(0, 80)));
      appendChat({ seat: -2, hall: true, name: String(msg.name || '家人').slice(0, 10),
        room: String(msg.room || '').slice(0, 16),
        avatar: msg.avatar, sticker: sticker ? sticker.id : null,
        emoji: sticker ? sticker.emoji : null,
        text: sticker ? sticker.label : String(msg.text || '').trim().slice(0, 80),
        ts: msg.ts || Date.now() });
    }
  }
  /* ---------- 分類與「有人開房間等你」 ---------- */
  // [遊戲, 名稱, 牌面上字, 下字, 房間模組, 遊戲模組, 坐滿人數]；麻將與大老二的房間在 state.hallRooms
  var HOT = [['mahjong', '台灣麻將', '中', '發'], ['big2', '大老二', '2', '♠'], ['idiot2', '白癡大老二', '2', '🤪'],
    ['banqi', '暗棋', '帥', '將', 'BanqiNet', 'Banqi', 2], ['draw', '傳情畫意', '畫', '猜', 'DrawNet', 'DrawGame', 8],
    ['sketch', '超級猜一猜', '畫', '猜', 'SketchNet', 'SketchGame', 8], ['tale', '妙語說書人', '妙', '語', 'TaleNet', 'Tale', 8],
    ['spy', '誰是臥底', '臥', '底', 'SpyNet', 'Spy', 8], ['avalon', '阿瓦隆', '阿', '隆', 'AvalonNet', 'Avalon', 8],
    ['eleven', '十一點半', '11', '半', 'ElevenNet', 'Eleven', 6], ['bluff', '吹牛骰子', '吹', '牛', 'BluffNet', 'Bluff', 8], ['camel', '駱駝大賽', '駱', '🐪', 'CamelNet', 'Camel', 6], ['richman', '地產大亨', '地', '🏙️', 'RichmanNet', 'Richman', 4], ['boom', '爆炸貓', '爆', '貓', 'BoomNet', 'Boom', 5],
    ['stairs', '小朋友下樓梯', '下', '↓', 'StairsNet', 'Stairs', 4], ['bang', '砰砰大作戰', '砰', '💣', 'BangNet', 'Bang', 4]];
  var hotSig = '';
  function waitingRooms() { // 還沒開始、還有位子、不是自己開的
    var now = Date.now(), base = MJ.sortHallRooms(Object.keys(state.hallRooms).map(function (id) { return state.hallRooms[id]; }), now), out = [];
    HOT.forEach(function (g) {
      var list = g[4] ? (window[g[4]] ? window[g[4]].rooms() : []) : base.filter(function (r) {
        return (r.game !== 'big2' ? 'mahjong' : r.variant === 'idiot' ? 'idiot2' : 'big2') === g[0];
      });
      list.forEach(function (r) {
        var host = r.hostClientId || r.hostId || '', p = state.hallPeople[host];
        if (r.playing || r.status === 'playing' || r.humans >= (g[6] || 4) || host === state.clientId || r.roomId === backId) return;
        out.push({ g: g, id: r.roomId, n: r.humans, who: r.hostName || (p && p.name) || '', name: r.name });
      });
    });
    return out;
  }
  function renderHot() {
    renderBack();
    var box = $('hall-hot'), listEl = $('hall-hot-list');
    if (!box || !listEl) return;
    var list = waitingRooms(), sig = JSON.stringify(list.map(function (r) { return [r.g[0], r.id, r.n, r.who, r.name]; }));
    if (sig === hotSig) return; // 沒變就不重畫，免得按到一半按鈕被換掉
    hotSig = sig;
    var hall = $('hall'), cats = $('hall-cats'), canMove = hall.getBoundingClientRect && state.screen === 'hall';
    // 捲到下面看遊戲時，上面多一間或少一間房，畫面不要跳
    var above = canMove && $('hall-games').getBoundingClientRect().top + cats.offsetHeight + box.offsetHeight < cats.getBoundingClientRect().bottom;
    var before = canMove ? hall.scrollHeight : 0, at = hall.scrollTop;
    listEl.innerHTML = list.map(function (r) {
      return '<div class="hall-game-card">' + tile(r.g) + '<div class="hall-game-main"><div class="hall-game-name">' + r.g[1] + '</div>' +
        '<div class="hall-hot-who"><span>' + esc(r.who ? r.who + '開的' : r.name) + '</span> <span>' + r.n + ' 人在等</span></div></div>' +
        '<button class="btn btn-pink hall-game-enter" data-hot="' + r.g[0] + '" data-room="' + esc(r.id) + '">加入</button></div>';
    }).join('');
    box.classList.toggle('hidden', !list.length);
    if (above) hall.scrollTop = at + hall.scrollHeight - before;
  }
  /* ---------- 回去繼續玩（全部連線遊戲共用） ----------
     在連線房間裡時，每秒把「哪個遊戲、哪一間」記在自己手機。
     自己按離開、房間關掉：忘記。重新整理、把遊戲滑掉：網頁直接沒了，記的還在，下次進大廳就問要不要回去。
     客人要等到房間還在報平安才能按；房主的房間在自己手機，直接接回，接不回來的就用同一間房重開。 */
  var BACK = 'catmj-back', BACK_MS = 30 * 60000, SEEK_MS = 12000, here = null, seekAt = 0, backSig = '', reopen = null, sureTill = 0;
  var KEEPS = ['round', 'game', 'wins', 'score', 'total', 'time', 'theme', 'speed', 'level', 'per', 'ai', 'hearts', 'heal']; // 重開同一間房時留著的設定和戰績
  function hotOf(game) { return HOT.filter(function (x) { return x[0] === game; })[0]; }
  function whereNow() { // 我現在在哪間連線房間
    var b = window.Big2 && Big2._state, i, N, r = null;
    if (b && b.active && (b.mode === 'host' || b.mode === 'guest')) return { g: b.variant === 'idiot' ? 'idiot2' : 'big2', id: b.token, name: b.roomName, host: b.mode === 'host', spec: !!b.spectator,
      alone: b.mode === 'host' && !b.specs.length && b.seats.filter(function (s) { return s && !s.ai; }).length < 2, variant: b.variant, amounts: b.amounts };
    if (state.token && (state.mode === 'host' || state.mode === 'guest')) return { g: 'mahjong', id: state.token, name: state.roomName, host: state.mode === 'host', spec: !!state.spectator,
      alone: state.mode === 'host' && !state.spectators.length && state.lobbySeats.filter(Boolean).length < 2 };
    for (i = 0; i < HOT.length; i++) {
      N = HOT[i][4] && window[HOT[i][4]] && window[HOT[i][4]].state; if (!N || !N.token || (N.mode !== 'host' && N.mode !== 'guest')) continue;
      r = { g: HOT[i][0], id: N.token, name: N.roomName, host: N.mode === 'host', rev: N.rev, live: N.phase !== 'room' && N.phase !== 'over', keep: {} };
      if (r.host) KEEPS.forEach(function (k) { if (N[k] != null) r.keep[k] = N[k]; }); return r;
    }
    return null;
  }
  function readBack() {
    try { var r = JSON.parse(localStorage.getItem(BACK)); return r && r.me === state.clientId && hotOf(r.g) && /^[0-9a-f]{20,80}$/.test(r.id) && Date.now() - r.ts < BACK_MS ? r : null; } catch (e) { return null; }
  }
  function dropBack() { try { localStorage.removeItem(BACK); } catch (e) {} }
  function trackBack() {
    var r = whereNow();
    if (r) { r.me = state.clientId; r.ts = Date.now(); here = r.id; try { localStorage.setItem(BACK, JSON.stringify(r)); } catch (e) {} return; }
    if (!here) return;
    if (state.hostLost !== here) dropBack(); // 房主不見才被送回大廳的：先記著，他回來就能回去
    here = null; seekAt = 0;
  }
  function backRoom(r) { // 回得去嗎：resume 接回自己開的那局、reopen 用同一間房重開、join 走進去、seek 還在找
    var g = hotOf(r.g), s, list, room;
    if (r.host && g[4]) { if (!window[g[4]]) return null;
      room = window[g[4]].rooms().filter(function (x) { return x.roomId === r.id && x.hostId && x.hostId !== state.clientId; })[0]; if (room) return { how: 'join', room: room }; // 我不在時已經換別人當房主
      s = window[g[4]].saved && window[g[4]].saved(); return { how: s && s.token === r.id ? 'resume' : 'reopen' }; }
    if (r.host && r.alone) return { how: 'reopen' };
    list = g[4] ? (window[g[4]] ? window[g[4]].rooms() : []) : MJ.sortHallRooms(Object.keys(state.hallRooms).map(function (k) { return state.hallRooms[k]; }), Date.now());
    room = list.filter(function (x) { return x.roomId === r.id; })[0]; if (room) return { how: 'join', room: room };
    if (!seekAt) seekAt = Date.now(); return Date.now() - seekAt < SEEK_MS ? { how: 'seek' } : null;
  }
  function tile(g) { return '<div class="hall-game-tile hall-game-tile-' + g[0].replace('idiot2', 'idiot') + '" aria-hidden="true"><span class="hall-game-tile-top">' + g[2] + '</span><span class="hall-game-tile-bottom">' + g[3] + '</span></div>'; }
  var backId = ''; // 卡片上那一間：下面「有人開房間等你」就不重複列
  function renderBack() {
    var box = $('hall-again'); if (!box || !box.classList) return;
    var r = !here && state.hallJoined ? readBack() : null, w = r && backRoom(r); backId = w ? r.id : '';
    var sig = w ? JSON.stringify([r.id, r.name, w.how, r.live]) : ''; if (sig === backSig) return; backSig = sig;
    box.classList.toggle('hidden', !w); if (!w) { box.innerHTML = ''; return; }
    var g = hotOf(r.g), note = w.how === 'seek' ? '正在找這間房…' : w.how === 'reopen' && (r.live || !g[4]) ? '那一局沒有留下來，可以重新開始' : '';
    box.innerHTML = '<div class="hall-again-top">' + tile(g) + '<div class="hall-again-main"><b>你剛剛在玩</b><strong>' + g[1] + '</strong><span>' + esc(r.name || '') + '</span></div></div>' + (note ? '<p>' + note + '</p>' : '') +
      '<div class="hall-again-row"><button type="button" class="btn btn-mint" data-again="go"' + (w.how === 'seek' ? ' disabled' : '') + '>▶ ' + (w.how === 'reopen' ? '回到房間' : '回去繼續玩') + '</button><button type="button" class="btn btn-cream" data-again="no">' + (Date.now() < sureTill ? '再按一次' : '不玩了') + '</button></div>';
  }
  /* 開新房間都來這裡拿房號：平常給新的；「重開同一間」就給原本的，戰績和設定也放回去 */
  function newRoom(name) {
    var r = reopen; reopen = null;
    return { token: r ? r.id : window.MJHall.randomToken(), name: r && r.name || (name + '的房間').slice(0, 16),
      fill: function (N) { if (!r) return; N.rev = (r.rev || 0) + 5; Object.keys(r.keep || {}).forEach(function (k) { if (KEEPS.indexOf(k) >= 0 && k in N) N[k] = r.keep[k]; }); } };
  }
  function goBack() {
    var r = readBack(), w = r && backRoom(r), g = r && hotOf(r.g); if (!w || w.how === 'seek') { renderBack(); return; }
    if (w.how === 'join') {
      if (g[5]) window[g[5]].joinRoom(r.id); else if (r.g === 'mahjong') joinHallRoom(r.id, !!r.spec); else Big2.joinRoom(w.room, !!r.spec);
    } else {
      if (w.how === 'reopen') reopen = r;
      if (g[5]) window[g[5]].back(w.how === 'resume'); else if (r.g === 'mahjong') startHost({ fromHall: true, roomName: r.name }); else Big2.createRoom(r.name, r.amounts, r.variant);
      reopen = null;
    }
    trackBack(); renderBack();
  }
  function noBack() { // 不玩了：跟房間裡的人說一聲，免得他們一直等
    var r = readBack(), w = r && backRoom(r), g = r && hotOf(r.g), net = g && g[4] && window[g[4]];
    if (net && w && w.how !== 'seek') {
      if (w.how === 'join') net.join(w.room); else if (w.how === 'resume') net.resume(); else { reopen = r; net.create(); reopen = null; }
      net.leave();
    }
    dropBack(); renderBack(); renderHot();
  }
  function onAgain(e) {
    var b = e.target.closest && e.target.closest('[data-again]'); if (!b || b.disabled) return; ensureAudio(); sfx('click');
    if (b.getAttribute('data-again') === 'go') { goBack(); return; }
    if (Date.now() < sureTill) { sureTill = 0; noBack(); return; }
    sureTill = Date.now() + 5000; backSig = ''; renderBack(); // 先問一次，5 秒沒按就恢復
    setTimeout(function () { if (sureTill && Date.now() >= sureTill) { sureTill = 0; backSig = ''; renderBack(); } }, 5100);
  }
  function joinHot(game, id) {
    var g = HOT.filter(function (x) { return x[0] === game; })[0]; if (!g) return;
    if (g[5]) { if (window[g[5]]) window[g[5]].joinRoom(id); return; }
    if (game === 'mahjong') { joinHallRoom(id, false); return; }
    var r = state.hallRooms[id];
    if (r) Big2.joinRoom(r, false); else { toast('這間房間好像結束了，請看其他房間'); renderHall(); }
  }
  function setCat(cat) {
    var games = $('hall-games'), hall = $('hall');
    Array.prototype.forEach.call(games.querySelectorAll('[data-cat]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-cat') === cat)); });
    Array.prototype.forEach.call(games.querySelectorAll('[data-group]'), function (x) { x.classList.toggle('hidden', cat !== 'all' && x.getAttribute('data-group') !== cat); });
    var up = games.getBoundingClientRect().top - hall.getBoundingClientRect().top;
    if (up < 0) hall.scrollTop += up; // 捲到下面才換分類：回到那一類的開頭
  }
  function renderHall() {
    renderHot();
    var me = $('hall-me'), people = $('hall-people'), roomsEl = $('hall-rooms');
    if (!me || !people || !roomsEl) return;
    var inMahjong = state.hallView === 'mahjong';
    var inBig2 = state.hallView === 'big2';
    var inIdiot2 = state.hallView === 'idiot2';
    var inList = inMahjong || inBig2 || inIdiot2;
    var hallCard = document.querySelector('.hall-card');
    if (hallCard) hallCard.dataset.view = inList ? 'mahjong' : 'games';
    // 語音區塊：選遊戲時在遊戲卡片上方；進麻將清單後移到「開新房間」下面，
    // 單人遊玩與目前已開的房間因此往上（主人指定）。
    var voiceBar = $('voice-bar-hall');
    if (voiceBar) {
      // 語音列插在底部打字聊天列之前，聊天鈕永遠在最底下右邊（-75）
      if (inList) {
        var panel = $(inMahjong ? 'hall-mahjong' : inBig2 ? 'hall-big2' : 'hall-idiot2');
        var chatRow = panel.querySelector('.hall-lobby-chat-row');
        if (chatRow) panel.insertBefore(voiceBar, chatRow); else panel.appendChild(voiceBar);
      }
      else $('hall-games').parentNode.insertBefore(voiceBar, $('hall-games'));
    }
    $('hall-games').classList.toggle('hidden', inList);
    $('hall-mahjong').classList.toggle('hidden', !inMahjong);
    $('hall-big2').classList.toggle('hidden', !inBig2);
    $('hall-idiot2').classList.toggle('hidden', !inIdiot2);
    ['hall-mahjong', 'hall-big2', 'hall-idiot2'].forEach(function (id) { $(id).classList.toggle('multi', !!state.hallMulti); });
    $('btn-hall-back').classList.toggle('hidden', !inList);
    $('btn-hall-profile').classList.toggle('hidden', inList);
    $('hall-title').textContent = inMahjong ? '台灣麻將' : inBig2 ? '大老二' :
      inIdiot2 ? '白癡大老二' : '家人遊戲大廳';
    me.textContent = '你是「' + (state.nickname || '家人') + '」';
    var now = Date.now();
    var list = [{ clientId: state.clientId, name: state.nickname || '家人', avatar: state.avatarId,
      status: 'hall', voiceOn: state.voice.on && state.voice.scope === 'hall',
      speaking: state.voice.speakingSelf, me: true }];
    Object.keys(state.hallPeople).forEach(function (id) {
      var x = state.hallPeople[id];
      // 等待房間裡開著語音的人也列出來：大廳聽得到他們說話
      if ((x.status === 'hall' || (x.status === 'room' && x.voiceOn)) && now - x.ts <= 15000) list.push(x);
    });
    people.innerHTML = list.map(function (x) {
      var st = x.speaking ? '說話中' : x.status === 'room' ? '在房間等' : x.voiceOn ? '語音開啟' : '在大廳';
      return '<div class="hall-person' + (x.speaking ? ' speaking' : '') + '">' +
        avatarSVG(x.avatar, 56, x.name) +
        '<span class="hall-person-name">' + esc(x.name) + (x.me ? '（你）' : '') + '</span>' +
        '<span class="hall-person-st">' + st + '</span></div>';
    }).join('');
    var rooms = MJ.sortHallRooms(Object.keys(state.hallRooms).map(function (id) {
      return state.hallRooms[id];
    }), now);
    // 在線/房間廣告每 4 秒來一次：內容沒變就不重繪，避免按鈕被換掉點不到
    var sig = list.map(function (x) {
      return [x.clientId, x.name, x.avatar, x.status, x.voiceOn, x.speaking].join(':');
    }).join(',') + '|' + rooms.map(function (r) {
      return [r.roomId, r.game, r.variant || '', r.name, r.humans, r.spectators, r.status, r.roundsTotal, r.aiLevel, (r.seatClientIds || []).join('/')].join(':');
    }).join(',') + '|' + state.nickname + '|' + state.mode + '|' + state.token + '|' + state.roomName + '|' + state.voice.on + '|' + state.voice.speakingSelf + '|' + state.hallView;
    if (sig === state.hallRenderSig) { updateVoiceUI(); return; }
    state.hallRenderSig = sig;
    var mjRooms = rooms.filter(function (r) { return r.game !== 'big2'; });
    var b2Rooms = rooms.filter(function (r) { return r.game === 'big2' && r.variant !== 'idiot'; });
    var i2Rooms = rooms.filter(function (r) { return r.game === 'big2' && r.variant === 'idiot'; });
    // 自己開的房間也列出來（廣告是自己發的，不會收到自己的）
    if (state.mode === 'host' && state.token && !state.hallRooms[state.token]) {
      mjRooms.unshift({ roomId: state.token, game: 'mahjong', roomCode: state.roomCode || '',
        name: state.roomName || MJ.defaultRoomName(state.nickname), hostName: state.nickname,
        hostClientId: state.clientId,
        humans: state.lobbySeats.filter(function (x) { return !!x; }).length,
        spectators: state.spectators.length,
        roundsTotal: state.roomRounds, aiLevel: state.roomAiLevel,
        status: (state.game || state.inMatch) ? 'playing' : 'waiting', ts: now });
    }
    rooms = mjRooms;
    roomsEl.dataset.count = rooms.length;
    var roomsTitle = $('hall-rooms-title');
    if (roomsTitle) roomsTitle.textContent = '目前已開的房間' +
      (rooms.length ? '（' + rooms.length + ' 間）' : '');
    var metaEl = $('hall-mahjong-meta');
    if (metaEl) metaEl.textContent = !rooms.length ? ''
      : rooms.length + ' 間房間' + (rooms.some(function (r) { return r.status === 'playing'; })
        ? '・可以觀戰' : '・等待開始');
    // 大老二館與白癡大老二館：各算各的房間數（自己開的房間只算進自己那一館）
    var b2OwnAd = window.Big2 ? Big2.ownRoomAd() : null;
    [['big2', b2Rooms, 'big2'], ['idiot2', i2Rooms, 'idiot']].forEach(function (cfg) {
      var list = cfg[1];
      var own = b2OwnAd && (b2OwnAd.variant === 'idiot') === (cfg[2] === 'idiot') ? b2OwnAd : null;
      var count = list.length + (own && !list.some(function (r) {
        return r.roomId === own.roomId; }) ? 1 : 0);
      var metaEl2 = $('hall-' + cfg[0] + '-meta');
      if (metaEl2) metaEl2.textContent = !count ? ''
        : count + ' 間房間' + (list.some(function (r) { return r.status === 'playing'; })
          ? '・遊戲中' : '・等待開始');
      var titleEl2 = $('hall-' + cfg[0] + '-rooms-title');
      if (titleEl2) titleEl2.textContent = '目前已開的房間' + (count ? '（' + count + ' 間）' : '');
      if (window.Big2) Big2.renderRooms(list, $('hall-' + cfg[0] + '-rooms'), cfg[2]);
    });
    if (!rooms.length) {
      roomsEl.innerHTML = '<p class="waiting-note">還沒有房間，開一間邀大家進來吧。</p>';
    } else {
      roomsEl.innerHTML = rooms.map(function (r) {
        var act = MJ.hallRoomJoinAction(r, state.clientId);
        var playing = r.status === 'playing';
        var meta = r.humans + '/4 人・' + (playing ? '遊戲中' + (r.humans < 4 ? '・電腦 ' + (4 - r.humans) + ' 位可接管' : '') : '等待開始') +
          '・' + matchSettingsText(r.roundsTotal, r.aiLevel) +
          (r.spectators ? '・觀戰 ' + r.spectators + ' 人' : '');
        var btn = act === 'mine'
          ? '<button class="btn btn-cream" disabled>你的房間</button>'
          : act === 'spectate'
            ? '<button class="btn btn-blue" data-hall-room="' + esc(r.roomId) + '" data-hall-spectate="1">👀 觀戰</button>'
            : act === 'takeover'
              ? '<span class="hall-room-btns">' +
                '<button class="btn btn-pink" data-hall-room="' + esc(r.roomId) + '" title="接管電腦上場">接管上場</button>' +
                '<button class="btn btn-blue" data-hall-room="' + esc(r.roomId) + '" data-hall-spectate="1">👀 觀戰</button></span>'
              : '<button class="btn btn-pink" data-hall-room="' + esc(r.roomId) + '">進入房間</button>';
        return '<div class="hall-room"><div class="hall-room-main">' +
          '<div class="hall-room-name">' + esc(r.name) + '</div>' +
          '<div class="hall-room-meta ' + (playing ? 'playing' : 'waiting') + '">' + meta + '</div></div>' +
          btn + '</div>';
      }).join('');
      Array.prototype.forEach.call(roomsEl.querySelectorAll('[data-hall-room]'), function (btn) {
        btn.addEventListener('click', function () {
          joinHallRoom(btn.getAttribute('data-hall-room'),
            btn.getAttribute('data-hall-spectate') === '1');
        });
      });
    }
    updateVoiceUI();
  }
  function createRoomFromHall() {
    ensureAudio();
    keepOwnName();
    var name = currentName('主人'); saveNickname(name); syncNameInputs(name);
    var roomName = MJ.normalizeRoomName($('hall-room-name').value, name);
    startHost({ fromHall: true, roomName: roomName });
  }
  function joinHallRoom(roomId, spectator) {
    var room = state.hallRooms[roomId];
    if (!room) { toast('這間房間好像結束了，請看其他房間'); renderHall(); return; }
    ensureAudio();
    keepOwnName();
    var name = currentName(''); saveNickname(name); syncNameInputs(name);
    startGuest(room.roomId, room.roomCode, !!spectator, room.name);
  }

  /* ---------- 大廳選單與按鈕 ---------- */
  function closeHallMenu() { $('hall-menu').classList.add('hidden'); }
  function bindUI() {
    $('btn-enter-hall').addEventListener('click', function () {
      ensureAudio(); sfx('click');
      if (state.pendingInvite) {
        withFreeName(currentName('老婆'), function () {
          var inv = state.pendingInvite; state.pendingInvite = null;
          state.hallJoined = true; // 離開邀請房間後回共同大廳
          startHallTimer();
          startGuest(inv.token, inv.roomCode, false);
        });
      } else enterHall();
    });
    $('entry-nickname').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') $('btn-enter-hall').click();
    });
    $('entry-nickname').addEventListener('input', function () {
      showNameError('');
      var rn = $('hall-room-name');
      if (rn && !rn.dataset.edited) rn.value = MJ.defaultRoomName(this.value.trim() || '家人');
    });
    $('btn-home-hall').addEventListener('click', function () { cancelJoinSearch(); enterHall(); });
    $('btn-hall-profile').addEventListener('click', function () {
      ensureAudio(); sfx('click'); syncNameInputs(state.nickname); showScreen('entry');
    });
    $('btn-hall-single').addEventListener('click', function () {
      ensureAudio(); sfx('click'); cancelJoinSearch();
      syncNameInputs(state.nickname || currentName('主人'));
      openSingleSetup();
    });
    $('btn-hall-code').addEventListener('click', function () {
      ensureAudio(); sfx('click'); showScreen('home');
      $('join-box').classList.remove('hidden');
      $('join-code').focus();
    });
    $('btn-hall-create').addEventListener('click', createRoomFromHall);
    $('btn-enter-mahjong').addEventListener('click', function () {
      ensureAudio(); sfx('click'); setHallView('mahjong');
    });
    $('btn-enter-big2').addEventListener('click', function () {
      ensureAudio(); sfx('click'); setHallView('big2');
    });
    $('btn-enter-idiot2').addEventListener('click', function () {
      ensureAudio(); sfx('click'); setHallView('idiot2');
    });
    [['btn-hall-multi', 'mahjong'], ['btn-hall-big2-multi', 'big2'], ['btn-hall-idiot2-multi', 'idiot2']].forEach(function (x) {
      $(x[0]).addEventListener('click', function () { ensureAudio(); sfx('click'); setHallView(x[1], true); });
    });
    $('hall-games').addEventListener('click', function (e) {
      var b = e && e.target && e.target.closest && e.target.closest('[data-cat],[data-hot]'); if (!b) return;
      ensureAudio(); sfx('click');
      if (b.getAttribute('data-cat')) setCat(b.getAttribute('data-cat')); else joinHot(b.getAttribute('data-hot'), b.getAttribute('data-room'));
    });
    if (window.addEventListener) {
      $('hall-again').addEventListener('click', onAgain); setInterval(function () { trackBack(); if (state.screen === 'hall') renderHot(); }, 1000);
      window.addEventListener('pagehide', trackBack);
    }
    $('btn-hall-back').addEventListener('click', function () {
      ensureAudio(); sfx('click'); setHallView('games');
    });
    $('btn-hall-test-menu').addEventListener('click', function () { cancelJoinSearch(); openTestMenu(); });
    window.__closeHallMenu = closeHallMenu;
    $('btn-hall-menu').addEventListener('click', function () {
      ensureAudio(); sfx('click'); refreshToggles();
      $('hall-menu').classList.toggle('hidden');
    });
    document.addEventListener('pointerdown', function (e) {
      var menu = $('hall-menu');
      if (!menu || menu.classList.contains('hidden')) return;
      var t = e.target;
      if (t.closest && (t.closest('#hall-menu') || t.closest('#btn-hall-menu'))) return;
      closeHallMenu();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeHallMenu();
    });
    $('hall-room-name').addEventListener('input', function () { this.dataset.edited = '1'; });
  }

  root.MJHall = {
    init: init, bindUI: bindUI,
    topicHallPresence: topicHallPresence, topicHallRooms: topicHallRooms,
    topicHallChat: topicHallChat, topicHallVoice: topicHallVoice, topicPhoto: topicPhoto,
    setHallView: setHallView, enterHall: enterHall, keepOwnName: keepOwnName, startHallTimer: startHallTimer,
    publishHallPresence: publishHallPresence, publishHallRoomAd: publishHallRoomAd,
    publishHallRoomClosed: publishHallRoomClosed, hallChatOn: hallChatOn, chatSeen: chatSeen,
    publishHallChat: publishHallChat, pruneHall: pruneHall, hallOnMessage: hallOnMessage,
    newRoom: newRoom, randomToken: null,
    renderHall: renderHall, closeHallMenu: closeHallMenu
  };
})(window);
