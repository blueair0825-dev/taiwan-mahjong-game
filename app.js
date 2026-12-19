/* 歡樂台灣麻將 app.js — UI, MQTT multiplayer, chat, audio */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MJ = window.MJ;
  /* 牌面 sprite 以 base64 data URI 內嵌在 tiles-data.js（上傳工具只接受文字檔），
     啟動時寫入 CSS 變數供 .tile-sprite 使用，不依賴 tiles.jpg 檔案 */
  if (window.TILES_DATA) {
    document.documentElement.style.setProperty('--tiles-img', 'url("' + window.TILES_DATA + '")');
  }
  var AI_NAMES = ['阿伯', '阿弟', '阿姨'];
  var QUICK = ['好牌！', '等我一下', '哈哈哈', '不要打我啦', '碰！', '快胡了喔'];
  var AI_LINES = ['這張我不要啦', '嘿嘿，我聽牌了喔', '好牌好牌！', '不要打我啦', '阿娘喂…', '穩住穩住', '這把我很有感覺喔'];
  var SEAT_COLORS = ['#f06292', '#3d9b7f', '#5aa9dd', '#9d7bd8'];

  var state = {
    mode: null, // single | host | guest
    mySeat: 0, game: null, view: null,
    nickname: localStorage.getItem('catmj-name') || '',
    clientId: localStorage.getItem('catmj-client-id') || '',
    mqtt: null, token: null, roomCode: null,
    lobbySeats: [], // host: [{clientId,name,connected}] index=身分編號(大廳順序), null=empty/AI
    // 開局打亂座位後：identityOfGameSeat[遊戲座位]=身分編號，gameSeatOfIdentity[身分]=遊戲座位
    // 身分編號：連線=大廳座位序（房主0），單人=0自己/1-3 AI。聊天/語音/連線都靠身分對照，不會亂。
    identityOfGameSeat: [0, 1, 2, 3], gameSeatOfIdentity: [0, 1, 2, 3],
    diceTimer: null, diceRollTimer: null, dicePending: false, inMatch: false,
    guestSeat: null, lastHostSeen: 0, guestLastSeen: {},
    chatHistory: [], unread: 0, chatOpen: false, lastChatAt: 0,
    selectedTileIdx: -1, aiTimer: null, pingTimer: null,
    myAutoplay: false, autoplayNextTimer: null, // 代打（託管）：自己座位由電腦代打
    infoSeat: null, infoPrevClaim: false, // 門前牌面板：座位或 'all'
    discardHistory: [[], [], [], []], histKey: null, histPrevPools: null,
    musicOn: localStorage.getItem('catmj-music') !== '0',
    sfxOn: localStorage.getItem('catmj-sfx') !== '0',
    announceOn: localStorage.getItem('catmj-announce') !== '0',
    zoomOn: localStorage.getItem('catmj-discard-zoom') !== '0',
    voice: {
      on: false, muted: false, stream: null, sid: null, peers: {},
      speakingSelf: false, selfAnalyser: null, selfSource: null,
      helloTimer: null, levelTimer: null, note: '', uiSig: '', unlockBound: false, audioBlocked: false
    }
  };
  // 每家名牌上的固定顯示槽：喊牌（優先）與聊天泡泡，誰打牌/說話就顯示在誰的名牌上
  var seatOverlay = [0, 1, 2, 3].map(function () { return { callout: null, chat: null, timer: null }; });
  if (!state.clientId) {
    state.clientId = 'c' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem('catmj-client-id', state.clientId);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  /* ---------------- audio: happy BGM + cute SFX (WebAudio synth) ---------------- */
  var AC = null, masterGain = null, musicGain = null, bgmTimer = null, bgmStep = 0, nextNoteTime = 0;
  function ensureAudio() {
    if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      masterGain = AC.createGain(); masterGain.gain.value = 0.9; masterGain.connect(AC.destination);
      musicGain = AC.createGain(); musicGain.gain.value = 0.16; musicGain.connect(masterGain);
      if (state.musicOn) startBGM();
    } catch (e) { /* no audio */ }
  }
  function tone(freq, t0, dur, type, vol, dest) {
    if (!AC) return;
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'triangle'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest || masterGain);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  // Original cheerful loop: C-major pentatonic melody + bouncy bass (8th notes, 132bpm)
  var MEL = [523, 587, 659, 784, 659, 587, 523, 587, 659, 659, 587, 523, 440, 523, 587, 0,
             523, 587, 659, 784, 880, 784, 659, 587, 659, 587, 523, 587, 523, 0, 0, 0,
             440, 523, 587, 659, 587, 523, 440, 392, 440, 523, 587, 659, 784, 659, 587, 0,
             659, 784, 880, 784, 659, 587, 523, 587, 440, 392, 440, 523, 523, 0, 0, 0];
  var BASS = [131, 0, 196, 0, 175, 0, 196, 0, 131, 0, 196, 0, 147, 0, 196, 0,
              131, 0, 196, 0, 175, 0, 196, 0, 147, 0, 165, 0, 131, 0, 0, 0,
              110, 0, 165, 0, 131, 0, 165, 0, 110, 0, 165, 0, 147, 0, 196, 0,
              131, 0, 196, 0, 175, 0, 196, 0, 147, 0, 131, 0, 131, 0, 0, 0];
  function startBGM() {
    if (!AC || bgmTimer) return;
    bgmStep = 0; nextNoteTime = AC.currentTime + 0.1;
    var spb = 60 / 132 / 2;
    bgmTimer = setInterval(function () {
      if (!state.musicOn) return;
      while (nextNoteTime < AC.currentTime + 0.35) {
        var m = MEL[bgmStep % 64], b = BASS[bgmStep % 64];
        if (m) tone(m, nextNoteTime, spb * 1.7, 'triangle', 0.5, musicGain);
        if (b) tone(b, nextNoteTime, spb * 1.8, 'sine', 0.65, musicGain);
        if (bgmStep % 2 === 0) tone(1568, nextNoteTime, 0.05, 'sine', 0.05, musicGain);
        nextNoteTime += spb; bgmStep++;
      }
    }, 120);
  }
  function sfx(kind) {
    if (!AC || !state.sfxOn) return;
    var t = AC.currentTime;
    if (kind === 'discard') { tone(880, t, 0.09, 'sine', 0.25); tone(1320, t + 0.03, 0.08, 'sine', 0.15); }
    else if (kind === 'draw') tone(1046, t, 0.08, 'sine', 0.14);
    else if (kind === 'pong' || kind === 'chi') { tone(784, t, 0.12, 'triangle', 0.3); tone(1046, t + 0.08, 0.14, 'triangle', 0.3); }
    else if (kind === 'kong') { [659, 784, 1046].forEach(function (f, i) { tone(f, t + i * 0.07, 0.16, 'triangle', 0.3); }); }
    else if (kind === 'hu') { [523, 659, 784, 1046, 1318].forEach(function (f, i) { tone(f, t + i * 0.1, 0.3, 'triangle', 0.32); }); }
    else if (kind === 'chat') tone(1568, t, 0.07, 'sine', 0.1);
    else if (kind === 'turn') { tone(1046, t, 0.12, 'triangle', 0.3); tone(1568, t + 0.1, 0.16, 'triangle', 0.3); }
    else if (kind === 'turn-mine') { [1046, 1318, 1568].forEach(function (f, i) { tone(f, t + i * 0.09, 0.16, 'triangle', 0.34); }); }
    else if (kind === 'click') tone(1175, t, 0.05, 'sine', 0.1);
  }
  function refreshToggles() {
    [['toggle-music', state.musicOn, '音樂'], ['toggle-music-home', state.musicOn, '音樂'],
     ['toggle-sfx', state.sfxOn, '音效'], ['toggle-sfx-home', state.sfxOn, '音效'],
     ['toggle-announce', state.announceOn, '語音播報'], ['toggle-announce-home', state.announceOn, '語音播報'],
     ['toggle-zoom', state.zoomOn, '出牌特寫'], ['toggle-zoom-home', state.zoomOn, '出牌特寫']].forEach(function (x) {
      var el = $(x[0]); if (!el) return;
      el.textContent = x[2] + '：' + (x[1] ? '開' : '關');
      el.classList.toggle('off', !x[1]);
    });
  }
  function toggleMusic() {
    state.musicOn = !state.musicOn;
    localStorage.setItem('catmj-music', state.musicOn ? '1' : '0');
    ensureAudio(); if (state.musicOn) startBGM();
    refreshToggles();
  }
  function toggleSfx() {
    state.sfxOn = !state.sfxOn;
    localStorage.setItem('catmj-sfx', state.sfxOn ? '1' : '0');
    ensureAudio(); refreshToggles();
  }

  /* ---------------- 出牌放大特寫（老人家看清誰打什麼） ----------------
     任何人打牌，中央顯示大牌＋「XX 打出」約 2 秒。
     同時只顯示一張；顯示中又有人打牌，只保留最新一張排隊，不積壓、不亂序。
     特寫 pointer-events:none，吃碰槓胡按鈕同時出現且可點；有人吃碰槓胡就提前結束。 */
  var DISCARD_ZOOM_MS = 2000;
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
      if (discardZoom.current) discardZoom.current.until = Date.now() + DISCARD_ZOOM_MS;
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
    item.until = Date.now() + DISCARD_ZOOM_MS;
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
    if (discardZoom.pending) remain += DISCARD_ZOOM_MS;
    return Math.max(0, remain);
  }
  function toggleZoom() {
    state.zoomOn = !state.zoomOn;
    localStorage.setItem('catmj-discard-zoom', state.zoomOn ? '1' : '0');
    if (!state.zoomOn) hideDiscardZoom();
    refreshToggles();
    if (state.game && state.mode !== 'guest') pumpAI(); // 關閉後 AI 不必再等特寫
  }


  /* ---------------- 語音播報：喊牌＋換人提示 (speechSynthesis) ---------------- */
  var ann = {
    unlocked: false, speaking: false, speakStartedAt: 0, queue: [], pending: [],
    prevDiscards: null, prevMeldCount: 0, discardSeq: 0, meldSeq: 0,
    lastTurnKey: null, lastHandKey: null, voice: null
  };
  function spokenTileName(t) {
    if (t < 27) return MJ.tileName(t); // 一萬..九萬 / 一筒..九筒 / 一條..九條
    if (t < 31) return MJ.WINDS[t - 27] + '風';
    if (t === 31) return '紅中';
    if (t === 32) return '青發';
    if (t === 33) return '白板';
    return MJ.tileName(t) + '花'; // 春花 夏花 … 梅花 蘭花 菊花 竹花
  }
  function pickZhVoice() {
    try {
      var voices = window.speechSynthesis.getVoices() || [];
      ann.voice = voices.filter(function (v) { return /^zh[-_]TW/i.test(v.lang); })[0] ||
        voices.filter(function (v) { return /^zh[-_](Hant|HK)/i.test(v.lang); })[0] ||
        voices.filter(function (v) { return /^zh/i.test(v.lang); })[0] || null;
    } catch (e) { ann.voice = null; }
  }
  function speechSupported() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance === 'function';
  }
  function speakNow(item) {
    ann.speaking = true; ann.speakStartedAt = Date.now();
    var u;
    try { u = new window.SpeechSynthesisUtterance(item.text); }
    catch (e) { ann.speaking = false; return; }
    u.lang = 'zh-TW'; u.rate = item.rate || 1.15; u.pitch = 1; u.volume = 1;
    if (!ann.voice) pickZhVoice();
    if (ann.voice) { try { u.voice = ann.voice; } catch (e) { ann.voice = null; } }
    var done = function () {
      if (!ann.speaking) return;
      ann.speaking = false;
      var next = ann.queue.shift();
      if (next) speakNow(next);
    };
    u.onend = done; u.onerror = done;
    try { window.speechSynthesis.speak(u); } catch (e) { done(); }
  }
  // 佇列最多排一句（新的取代排隊中的舊句），唸太久的直接取消，避免越唸越落後
  function speak(text, kind) {
    if (!state.announceOn || !speechSupported()) return;
    var item = { text: text, kind: kind, rate: kind === 'tile' ? 1.3 : 1.12 };
    if (!ann.unlocked) { ann.pending = [item]; return; } // 解鎖前只留最新一句
    if (!ann.speaking) { speakNow(item); return; }
    if (Date.now() - ann.speakStartedAt > 1500) {
      ann.queue = [];
      try { window.speechSynthesis.cancel(); } catch (e) {}
      ann.speaking = false;
      setTimeout(function () { if (!ann.speaking) speakNow(item); else ann.queue = [item]; }, 40);
      return;
    }
    ann.queue = [item];
  }
  function stopSpeech() {
    ann.queue = []; ann.pending = []; ann.speaking = false;
    if (speechSupported()) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  }
  function unlockSpeech() {
    if (ann.unlocked) return;
    ann.unlocked = true;
    pickZhVoice();
    var p = ann.pending; ann.pending = [];
    if (p.length && state.announceOn) speak(p[p.length - 1].text, p[p.length - 1].kind);
  }
  function toggleAnnounce() {
    state.announceOn = !state.announceOn;
    localStorage.setItem('catmj-announce', state.announceOn ? '1' : '0');
    ensureAudio(); unlockSpeech(); refreshToggles();
    if (state.announceOn) speak('語音播報開啟', 'turn');
    else stopSpeech();
  }
  function resetAnnouncer() {
    hideDiscardZoom();
    ann.prevDiscards = null; ann.prevMeldCount = 0;
    ann.discardSeq = 0; ann.meldSeq = 0;
    ann.lastTurnKey = null; ann.lastHandKey = null;
  }
  // 從 view 差異偵測「有人打牌」與「換人」，單人/房主/客人共用；同一 view 重複 render 不重複播報
  function observeView(v) {
    if (!v || !v.players) return;
    updateDiscardHistory(v);
    var handKey = v.prevailingWind + '|' + v.handNumber;
    var discards = v.players.map(function (p) { return p.discards.slice(); });
    var meldCount = v.players.reduce(function (a, p) { return a + p.melds.length; }, 0);
    var totalDiscards = discards.reduce(function (a, d) { return a + d.length; }, 0);
    if (ann.lastHandKey !== handKey) {
      hideDiscardZoom();
      var firstViewMidGame = ann.lastHandKey === null && (totalDiscards > 0 || v.phase !== 'discard');
      ann.lastHandKey = handKey;
      ann.prevDiscards = discards; ann.prevMeldCount = meldCount;
      ann.lastTurnKey = null;
      if (firstViewMidGame) { // 中途加入/重連：只建基準，不補唸歷史
        if (v.phase === 'discard')
          ann.lastTurnKey = handKey + '|' + v.current + '|' + ann.discardSeq;
        return;
      }
    } else {
      // 新打出的牌：某家棄牌池尾端新增
      for (var seat = 0; seat < 4; seat++) {
        var prev = ann.prevDiscards[seat], now = discards[seat];
        if (now.length > prev.length && prev.every(function (t, i) { return now[i] === t; })) {
          for (var i = prev.length; i < now.length; i++) {
            ann.discardSeq++;
            var name = spokenTileName(now[i]);
            showBubble({ seat: seat, text: name }, { tile: true, tileId: now[i] });
            showDiscardZoom(seat, now[i], v.players[seat].name);
            speak(name, 'tile');
          }
        }
      }
      if (meldCount > ann.prevMeldCount) {
        ann.meldSeq += meldCount - ann.prevMeldCount;
        hideDiscardZoom(); // 有人吃碰槓：特寫提前結束，讓動作進行
      }
      ann.prevDiscards = discards; ann.prevMeldCount = meldCount;
    }
    if (v.phase === 'over' || v.phase === 'matchOver') {
      hideDiscardZoom(); // 胡牌/結算：特寫結束，不擋結算畫面
      ann.queue = ann.queue.filter(function (q) { return q.kind !== 'turn'; });
      return;
    }
    if (v.phase !== 'discard') return; // 吃碰槓等待中不報換人
    var turnKey = handKey + '|' + v.current + '|' + ann.discardSeq;
    if (turnKey === ann.lastTurnKey) return;
    ann.lastTurnKey = turnKey;
    var mine = v.current === state.mySeat;
    // 代打中輪到自己：電腦會打，不用語音催自己
    if (mine && state.myAutoplay) return;
    // 換人不顯示文字橫幅（避免擋畫面）：靠語音、提示音、頭像名牌高亮與狀態文字
    sfx(mine ? 'turn-mine' : 'turn');
    speak(mine ? '換你打牌' : '換' + v.players[v.current].name + '打牌', 'turn');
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
  function infoMeldHTML(m, seat, compact) {
    var cls = compact ? 'sz-info-sm' : 'sz-info';
    var tiles;
    if (m.type === 'ankong' && seat !== state.mySeat) {
      // 別人的暗槓：只顯示蓋牌，不洩漏牌面
      tiles = [0, 1, 2, 3].map(function () {
        return '<div class="tile-back info-back' + (compact ? ' sm' : '') + '">' + pawSVG() + '</div>';
      }).join('');
    } else {
      var disp = MJ.meldDisplayTiles(m, seat);
      tiles = disp.tiles.map(function (t, i) {
        return tileHTML(t, cls + (i === disp.claimedIndex ? ' claimed' : ''));
      }).join('');
    }
    var from = (m.from != null && m.from !== seat && state.view)
      ? '（' + esc(state.view.players[m.from].name) + '的牌）' : '';
    return '<div class="info-meld"><span class="info-meld-label">' +
      (MELD_LABEL[m.type] || m.type) + from + '</span><div class="meld">' + tiles + '</div></div>';
  }
  function playerInfoSectionHTML(seat, compact) {
    var v = state.view, p = v.players[seat];
    var cls = compact ? 'sz-info-sm' : 'sz-info';
    var html = '<div class="info-player' + (compact ? ' compact' : '') + '">';
    html += '<button class="info-player-head" data-info-open="' + seat + '" title="點看這一家詳細">' +
      avatarHTML(seat, compact ? 44 : 56, p.name, seat + 1) +
      '<span class="info-name">' + esc(p.name) + (seat === state.mySeat ? '（你）' : '') + '</span>' +
      '<span class="info-meta">' + MJ.WINDS[p.seatWind] + '風' +
      (p.isDealer ? '・莊家' + (p.dealerStreak ? '連' + p.dealerStreak : '') : '') +
      (p.autoplay ? '・代打中' : '') +
      '・' + p.score + ' 分</span>' +
      '<span class="info-hand-count">手牌 ' + p.handCount + ' 張</span></button>';
    // 手牌張數連牌背一起顯示：N 張綠色牌背排兩排，張數與實際一致；
    // 自己的面板顯示自己牌面，別人的只顯示牌背、不洩漏牌面
    html += '<div class="info-sec-title">手牌（共 ' + p.handCount + ' 張）</div>';
    var handTiles = '';
    if (seat === state.mySeat) {
      handTiles = (v.myHand || []).map(function (t) { return tileHTML(t, cls); }).join('');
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
  function renderPlayerInfo() {
    if (state.infoSeat === null || !state.view) return;
    var body = $('player-info-body');
    var scroll = body.scrollTop;
    if (state.infoSeat === 'all') {
      $('player-info-title').textContent = '四家門前牌總覽';
      body.innerHTML = [0, 1, 2, 3].map(function (seat) {
        return playerInfoSectionHTML(seat, true);
      }).join('');
    } else {
      var p = state.view.players[state.infoSeat];
      $('player-info-title').textContent = p.name + ' 的門前牌';
      body.innerHTML = playerInfoSectionHTML(state.infoSeat, false);
    }
    body.scrollTop = scroll;
  }
  function openPlayerInfo(seat) {
    if (!state.view) return;
    ensureAudio(); sfx('click');
    state.infoSeat = seat;
    $('player-info').classList.remove('hidden');
    $('player-info-body').scrollTop = 0;
    renderPlayerInfo();
  }
  function closePlayerInfo() {
    state.infoSeat = null;
    $('player-info').classList.add('hidden');
  }

  /* ---------------- cute cat avatars (inline SVG) ---------------- */
  /* original comic human portraits: 0 主人 1 老婆 2 阿伯 3 阿弟 4 阿姨 */
  function styleForName(name, fallback) {
    if (!name) return fallback || 0;
    if (name.indexOf('老婆') >= 0) return 1;
    if (name.indexOf('阿伯') >= 0) return 2;
    if (name.indexOf('阿弟') >= 0) return 3;
    if (name.indexOf('阿姨') >= 0) return 4;
    if (name.indexOf('主人') >= 0) return 0;
    return fallback || 0;
  }
  function catSVG(styleIdx, size, name) {
    var st = styleForName(name, styleIdx) % 5;
    var skin = ['#ffd9b3', '#ffe3c2', '#f2c894', '#ffd9b3', '#ffe0bd'][st];
    var shirt = ['#2456a6', '#c62828', '#7fb3d5', '#263238', '#8e44ad'][st];
    var hair = '';
    if (st === 0) hair = '<path d="M28 42 Q26 18 50 16 Q74 18 72 42 Q66 28 50 28 Q34 28 28 42Z" fill="#263238"/>';
    else if (st === 1) hair = '<path d="M24 78 Q16 30 38 18 Q50 10 62 18 Q84 30 76 78 L64 78 Q70 44 62 34 Q50 26 38 34 Q30 44 36 78Z" fill="#212121"/>' +
      '<circle cx="73" cy="56" r="3.4" fill="#f4b942"/>';
    else if (st === 2) hair = '<path d="M28 40 Q30 20 50 19 Q70 20 72 40 Q64 29 50 29 Q36 29 28 40Z" fill="#616161"/>' +
      '<path d="M34 66 Q50 76 66 66 L64 74 Q50 82 36 74Z" fill="#9e9e9e"/>';
    else if (st === 3) hair = '<path d="M26 38 Q28 16 52 15 Q76 17 75 36 L88 40 Q90 46 82 46 L26 42Z" fill="#1565c0"/>' +
      '<path d="M26 38 Q50 30 75 36 L75 42 L26 42Z" fill="#f5f5f5"/>';
    else hair = '<circle cx="50" cy="15" r="9" fill="#4e342e"/>' +
      '<path d="M28 42 Q27 20 50 19 Q73 20 72 42 Q65 29 50 29 Q35 29 28 42Z" fill="#4e342e"/>' +
      '<circle cx="26" cy="58" r="3" fill="#f4b942"/><circle cx="74" cy="58" r="3" fill="#f4b942"/>';
    var glasses = (st === 2 || st === 4)
      ? '<g fill="rgba(255,255,255,.18)" stroke="#263238" stroke-width="3"><circle cx="39" cy="48" r="9.5"/><circle cx="61" cy="48" r="9.5"/><path d="M48.5 46 L51.5 46" fill="none"/></g>' : '';
    var eyes = st === 1
      ? '<path d="M32 48 Q39 43 46 48" fill="none" stroke="#263238" stroke-width="3.4" stroke-linecap="round"/>' +
        '<ellipse cx="61" cy="48" rx="3.6" ry="4.6" fill="#263238"/><circle cx="62.4" cy="46.2" r="1.3" fill="#fff"/>'
      : '<ellipse cx="39" cy="48" rx="3.6" ry="4.6" fill="#263238"/><ellipse cx="61" cy="48" rx="3.6" ry="4.6" fill="#263238"/>' +
        '<circle cx="40.4" cy="46.2" r="1.3" fill="#fff"/><circle cx="62.4" cy="46.2" r="1.3" fill="#fff"/>';
    var mouth = (st === 2 || st === 3)
      ? '<path d="M36 60 Q50 74 64 60 Q50 66 36 60Z" fill="#c24040"/><path d="M39 61.5 Q50 66 61 61.5 L59 65 Q50 68.5 41 65Z" fill="#fff"/>'
      : '<path d="M38 60 Q50 71 62 60 Q50 65 38 60Z" fill="#e11d48"/>';
    var extra = '';
    if (st === 1) extra = '<path d="M40 78 Q50 84 60 78" fill="none" stroke="#f4b942" stroke-width="2.6"/><circle cx="50" cy="82" r="3" fill="#f4b942"/>';
    else if (st === 2) extra = '<path d="M38 57 Q50 52 62 57 Q56 62 50 60 Q44 62 38 57Z" fill="#616161"/>';
    else if (st === 0) extra = '<path d="M34 92 L66 92" stroke="#f4b942" stroke-width="3" stroke-linecap="round"/>';
    else if (st === 4) extra = '<circle cx="50" cy="80" r="3.4" fill="#f4b942"/>';
    return '<svg class="avatar" viewBox="4 0 92 100" width="' + (size || 48) + '" height="' + (size || 48) + '" aria-hidden="true">' +
      '<defs><radialGradient id="pbg' + st + '" cx="50%" cy="35%"><stop offset="0%" stop-color="#fff3d6"/><stop offset="100%" stop-color="#f7c873"/></radialGradient></defs>' +
      '<circle cx="50" cy="50" r="48" fill="url(#pbg' + st + ')" stroke="#b8860b" stroke-width="3"/>' +
      '<path d="M14 100 Q18 78 50 76 Q82 78 86 100Z" fill="' + shirt + '"/>' +
      '<path d="M42 76 L50 86 L58 76 L54 74 L50 79 L46 74Z" fill="#fff" opacity=".85"/>' +
      '<rect x="43" y="64" width="14" height="14" rx="5" fill="' + skin + '"/>' +
      '<ellipse cx="50" cy="47" rx="25" ry="27" fill="' + skin + '"/>' +
      '<ellipse cx="25" cy="50" rx="4.5" ry="6.5" fill="' + skin + '"/><ellipse cx="75" cy="50" rx="4.5" ry="6.5" fill="' + skin + '"/>' +
      hair + eyes + glasses +
      '<path d="M32 40 Q39 36.5 46 40 M54 40 Q61 36.5 68 40" fill="none" stroke="#4e342e" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M50 50 Q47.5 56.5 51.5 57.5" fill="none" stroke="#d99a63" stroke-width="2.2" stroke-linecap="round"/>' +
      mouth + extra +
      '<ellipse cx="33" cy="58" rx="5" ry="3" fill="#ff9e9e" opacity=".65"/><ellipse cx="67" cy="58" rx="5" ry="3" fill="#ff9e9e" opacity=".65"/>' +
      '</svg>';
  }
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
  function voiceSeatFlags(seat) {
    var v = state.voice, flags = [];
    if (seat === state.mySeat) {
      if (v.on) flags.push('voice-on');
      if (v.on && v.muted) flags.push('muted');
      else if (v.speakingSelf) flags.push('speaking');
    } else {
      var cid = seatClientId(seat), peer = cid ? v.peers[cid] : null;
      if (peer && peer.pc && peer.pc.connectionState === 'connected') flags.push('voice-on');
      if (peer && peer.speaking) flags.push('speaking');
    }
    return flags.join(' ');
  }
  function avatarHTML(seat, size, name, styleIdx) {
    var turnNow = state.view && state.view.phase === 'discard' && state.view.current === seat;
    return '<span class="avatar-wrap ' + voiceSeatFlags(seat) + (turnNow ? ' turn-now' : '') + '" data-seat="' + seat + '">' +
      catSVG(styleIdx == null ? seat : styleIdx, size, name) + '</span>';
  }
  function pawSVG() {
    return '<svg viewBox="0 0 40 40" aria-hidden="true"><g fill="none" stroke="#dff5e3" stroke-width="2"><path d="M20 5 L33 20 L20 35 L7 20Z"/><path d="M20 13 L26 20 L20 27 L14 20Z"/></g></svg>';
  }

  /* ---------------- tile faces ---------------- */
  /* 牌面直接裁切使用者提供的傳統牌面參考圖（sprite 內嵌於 tiles-data.js 的
     window.TILES_DATA，9欄x5列，依牌號 0-41 排列），照抄原圖不重繪。牌背維持綠色。 */
  function tileFace(t) {
    var col = t % 9, row = Math.floor(t / 9);
    var x = (col / 8 * 100).toFixed(3), y = (row / 4 * 100).toFixed(3);
    return '<span class="tile-sprite" style="background-position:' + x + '% ' + y + '%"></span>';
  }
  function tileHTML(t, cls, extra) {
    return '<div class="tile ' + (cls || '') + '" ' + (extra || '') + ' title="' + MJ.tileName(t) + '">' + tileFace(t) + '</div>';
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
    var off = !p.isAI && p.connected === false;
    var relCls = ['rel-bottom', 'rel-right', 'rel-top', 'rel-left'][(seat - state.mySeat + 4) % 4];
    // 連莊徽章：莊家連莊時名牌上大字「連N」，自己與其他人視角都看得到；
    // 徽章在名牌文字流內（不絕對定位），喊牌特寫蓋名牌時不互相擠壓版面。
    var streak = (p.isDealer && p.dealerStreak > 0)
      ? '<span class="streak-badge" title="莊家連莊 ' + p.dealerStreak + ' 次">連' + p.dealerStreak + '</span>' : '';
    // 代打徽章：自己與其他人視角都看得到（view 同步 autoplay 旗標）
    var auto = p.autoplay
      ? '<span class="autoplay-badge" title="電腦代打中">代打中</span>' : '';
    return '<div class="nameplate ' + relCls + (turn ? ' turn' : '') + '" data-plate-seat="' + seat + '">' +
      '<span class="wind' + (p.isDealer ? ' dealer' : '') + '">' + MJ.WINDS[p.seatWind] + '</span>' +
      '<span>' + esc(p.name) + (p.isDealer ? '・莊' : '') + (off ? '（離線）' : '') + '</span>' + streak + auto +
      '<span class="score">' + p.score + ' 分</span>' +
      '<span class="plate-overlay" data-overlay-seat="' + seat + '">' + plateOverlayHTML(seat) + '</span></div>';
  }

  /* ---------------- rendering ---------------- */
  function showScreen(id) {
    ['home', 'lobby', 'game'].forEach(function (s) { $(s).classList.toggle('hidden', s !== id); });
    updateVoiceUI();
  }
  function render() {
    var v = state.view;
    if (!v) return;
    showScreen('game');
    $('round-info').textContent = MJ.WINDS[v.prevailingWind] + '圈・第 ' + v.handNumber + ' 局' +
      (v.dealerStreak ? '・連莊 ' + v.dealerStreak : '');
    $('pw-char').textContent = MJ.WINDS[v.prevailingWind];
    $('remain').textContent = '剩 ' + v.wallRemaining + ' 張';
    $('dealer-info').textContent = '莊家 ' + v.players[v.dealer].name +
      (v.dealerStreak ? '・連' + v.dealerStreak : '');
    var rel = function (offset) { return (state.mySeat + offset) % 4; };
    var top = rel(2), left = rel(3), right = rel(1);
    // top opponent
    var tp = v.players[top];
    $('opp-top').setAttribute('data-info-seat', top);
    $('opp-top').title = '點看' + tp.name + '的門前牌';
    $('opp-top').innerHTML = avatarHTML(top, 64, tp.name, top + 1) + plateHTML(tp, top, v) +
      '<div class="opp-stack">' + backsHTML(tp.handCount) +
      '<div class="melds">' + tp.melds.map(function (m) { return meldHTML(m, top); }).join('') + flowersHTML(tp.flowers) + '</div></div>';
    [ ['opp-left', left], ['opp-right', right] ].forEach(function (pair) {
      var p = v.players[pair[1]];
      $(pair[0]).setAttribute('data-info-seat', pair[1]);
      $(pair[0]).title = '點看' + p.name + '的門前牌';
      $(pair[0]).innerHTML = avatarHTML(pair[1], 68, p.name, pair[1] + 1) + plateHTML(p, pair[1], v) +
        backsHTML(p.handCount, true) +
        '<div class="melds">' + p.melds.map(function (m) { return meldHTML(m, pair[1]); }).join('') + flowersHTML(p.flowers) + '</div>';
    });
    // discard pools
    var poolMap = [['pool-bottom', state.mySeat], ['pool-right', right], ['pool-top', top], ['pool-left', left]];
    poolMap.forEach(function (pair) {
      var p = v.players[pair[1]];
      $(pair[0]).setAttribute('data-info-seat', pair[1]);
      $(pair[0]).title = '點看' + p.name + '的門前牌';
      $(pair[0]).innerHTML = p.discards.map(function (t, i) {
        var isLast = v.lastDiscard && v.lastDiscard.from === pair[1] && i === p.discards.length - 1;
        return tileHTML(t, 'sz-pool' + (isLast ? ' last' : ''));
      }).join('');
    });
    var ld = $('last-discard');
    if (v.lastDiscard && (v.phase === 'claim')) {
      ld.classList.remove('hidden');
      ld.innerHTML = '<span class="cap">' + esc(v.players[v.lastDiscard.from].name) + ' 打出</span>' +
        tileHTML(v.lastDiscard.tile, 'sz-big last');
    } else ld.classList.add('hidden');
    // status
    var status = '';
    if (v.phase === 'over' && v.settlement) status = v.settlement.type === 'draw' ? '流局了，莊家連莊' :
      esc(v.players[v.settlement.winner].name) + (v.settlement.selfDraw ? ' 自摸！' : ' 胡牌！');
    else if (v.phase === 'matchOver') status = '比賽結束，看看誰是歡樂麻將王';
    else if (state.myAutoplay && (v.phase === 'discard' || v.phase === 'claim' || v.phase === 'robkong'))
      status = '電腦代打中，回來按「取消代打」就能接手';
    else if (v.claimOptions) status = '有人打出 <span class="hl">' + MJ.tileName(v.claimTile) + '</span>，你要嗎？';
    else if (v.myTurn) status = '輪到你了，點一張牌再點一次打出';
    else if (v.phase === 'claim' || v.phase === 'robkong') status = '等大家決定要不要…';
    else status = '輪到 ' + esc(v.players[v.current].name) + ' 出牌';
    if (v.lastEvent && v.lastEvent.text && v.phase !== 'over')
      status = esc(v.lastEvent.text) + '・' + status;
    $('status-line').innerHTML = status;
    // own area
    var me = v.players[state.mySeat];
    ['own-avatar', 'own-plate', 'own-melds'].forEach(function (id) {
      $(id).setAttribute('data-info-seat', state.mySeat);
      $(id).title = '點看自己的門前牌';
    });
    $('own-avatar').innerHTML = avatarHTML(state.mySeat, 56, me.name);
    $('own-plate').innerHTML = plateHTML(me, state.mySeat, v);
    $('own-melds').innerHTML = me.melds.map(function (m) { return meldHTML(m, state.mySeat); }).join('') + flowersHTML(me.flowers);
    var hint = $('wait-hint');
    if (v.waitHint && v.waitHint.length && v.phase === 'discard') {
      hint.innerHTML = '<span>聽牌等：</span>' + v.waitHint.slice(0, 6).map(function (w) {
        return tileHTML(w.tile, 'sz-wait') + '<span>×' + w.remaining + '</span>';
      }).join('');
    } else hint.innerHTML = '';
    renderHand(v);
    renderActions(v);
    var ab = $('btn-autoplay');
    ab.textContent = state.myAutoplay ? '取消代打' : '開啟代打';
    ab.classList.toggle('on', state.myAutoplay);
    if ((v.phase === 'over' || v.phase === 'matchOver') && v.settlement) showSettlement(v);
    else $('settle-overlay').classList.add('hidden');
    updateVoiceUI();
    observeView(v);
    // 門前牌面板：內容即時更新；出現吃碰槓胡選項或結算時自動關閉，不擋操作
    var hasClaim = !!v.claimOptions;
    if (state.infoSeat !== null && ((hasClaim && !state.infoPrevClaim) ||
        v.phase === 'over' || v.phase === 'matchOver')) closePlayerInfo();
    state.infoPrevClaim = hasClaim;
    if (state.infoSeat !== null) renderPlayerInfo();
  }
  function renderHand(v) {
    var hand = v.myHand.slice();
    var drawnIdx = -1;
    if (v.drawnTile !== null && v.myTurn) {
      drawnIdx = hand.lastIndexOf(v.drawnTile);
      if (drawnIdx >= 0) { hand.splice(drawnIdx, 1); hand.push(v.drawnTile); drawnIdx = hand.length - 1; }
    }
    state.renderedHand = hand;
    $('hand').innerHTML = hand.map(function (t, i) {
      return tileHTML(t, 'sz-hand' + (i === drawnIdx ? ' drawn' : '') +
        (i === state.selectedTileIdx ? ' selected' : ''), 'data-idx="' + i + '"');
    }).join('');
    Array.prototype.forEach.call($('hand').children, function (el) {
      el.addEventListener('click', function () { onTileTap(Number(el.getAttribute('data-idx'))); });
    });
  }
  function renderActions(v) {
    var bar = $('action-bar'), html = '';
    $('chi-options').classList.add('hidden');
    if (state.myAutoplay && v.phase !== 'over' && v.phase !== 'matchOver') {
      // 代打中不顯示吃碰槓胡按鈕，電腦會自己判定；取消代打立即接手
      html = '<span class="rail-hint">電腦代打中…</span>';
    } else if (v.claimOptions) {
      // 只顯示真的能做的動作＋「不要」，沒有的動作不顯示灰按鈕，
      // 按鈕因此能做得很大，老人家看得清（20261219-11）
      var o = v.claimOptions;
      if (o.chi) html += '<button class="act-btn act-chi" data-act="chi">吃牌</button>';
      if (o.pong) html += '<button class="act-btn act-pong" data-act="pong">碰牌</button>';
      if (o.kong) html += '<button class="act-btn act-kong" data-act="kong">槓牌</button>';
      if (o.hu) html += '<button class="act-btn act-hu ready" data-act="hu">胡牌</button>';
      html += '<button class="act-btn act-pass" data-act="pass">不要</button>';
    } else if (v.myTurn) {
      var so = v.selfOptions || {};
      if (so.hu) html += '<button class="act-btn act-hu ready" data-act="selfhu">自摸</button>';
      (so.ankong || []).forEach(function (t) {
        html += '<button class="act-btn act-kong" data-act="ankong" data-tile="' + t + '">暗槓</button>';
      });
      (so.addkong || []).forEach(function (idx) {
        html += '<button class="act-btn act-kong" data-act="addkong" data-idx="' + idx + '">加槓</button>';
      });
      if (state.selectedTileIdx >= 0)
        html += '<button class="act-btn act-discard" data-act="discard">打出這張</button>';
      else html += '<span class="rail-hint">點一張手牌</span>';
    } else if (state.mode === 'host' && v.phase !== 'over') {
      // host can convert disconnected human seats to AI
      v.players.forEach(function (p, i) {
        if (i !== state.mySeat && !p.isAI && p.connected === false)
          html += '<button class="small-btn" data-act="toai" data-seat="' + i + '">' + esc(p.name) + ' 離線，改由 AI 代打</button>';
      });
    }
    bar.innerHTML = html;
    // 按鈕數量寫進 data-count，CSS 依數量決定大小與排法：
    // 少顆就做得特別大，多顆自動排兩排（20261219-11）
    var btnCount = bar.querySelectorAll('button').length;
    bar.setAttribute('data-count', btnCount);
    // 操作按鈕堆高時（4 顆以上直排會碰到浮動聊天鈕），
    // 小橫向版面讓聊天鈕暫時滑出讓位；2～3 顆大按鈕高度還碰不到，
    // 聊天鈕留在原地。操作結束聊天鈕自動滑回。CSS 只在小橫向套用。
    $('game').classList.toggle('actions-open', btnCount >= 4);
    Array.prototype.forEach.call(bar.querySelectorAll('button'), function (btn) {
      btn.addEventListener('click', function () { onActionButton(btn); });
    });
  }
  function onTileTap(idx) {
    ensureAudio(); sfx('click');
    var v = state.view;
    if (!v || !v.myTurn || state.myAutoplay) return;
    if (state.selectedTileIdx === idx) {
      var tile = state.renderedHand[idx];
      state.selectedTileIdx = -1;
      sendAction({ kind: 'discard', tile: tile });
    } else {
      state.selectedTileIdx = idx;
      render();
    }
  }
  function onActionButton(btn) {
    ensureAudio(); sfx('click');
    var act = btn.getAttribute('data-act'), v = state.view;
    if (act === 'discard') {
      var tile = state.renderedHand[state.selectedTileIdx];
      state.selectedTileIdx = -1;
      sendAction({ kind: 'discard', tile: tile });
    } else if (act === 'selfhu') sendAction({ kind: 'selfhu' });
    else if (act === 'ankong') sendAction({ kind: 'ankong', tile: Number(btn.getAttribute('data-tile')) });
    else if (act === 'addkong') sendAction({ kind: 'addkong', meldIdx: Number(btn.getAttribute('data-idx')) });
    else if (act === 'chi') {
      var options = v.claimOptions.chi;
      if (options.length === 1) sendAction({ kind: 'chi', chiTiles: options[0] });
      else {
        var box = $('chi-options');
        box.classList.remove('hidden');
        box.innerHTML = options.map(function (pr, i) {
          return '<button class="chi-opt" data-i="' + i + '">' +
            tileHTML(pr[0], 'sz-meld') + tileHTML(v.claimTile, 'sz-meld last') + tileHTML(pr[1], 'sz-meld') + '</button>';
        }).join('');
        Array.prototype.forEach.call(box.children, function (el) {
          el.addEventListener('click', function () {
            sendAction({ kind: 'chi', chiTiles: options[Number(el.getAttribute('data-i'))] });
          });
        });
      }
    }
    else if (act === 'pong' || act === 'kong' || act === 'hu' || act === 'pass')
      sendAction({ kind: act });
    else if (act === 'toai') convertSeatToAI(Number(btn.getAttribute('data-seat')));
  }

  function showSettlement(v) {
    var s = v.settlement, card = $('settle-card'), html = '';
    if (v.phase === 'matchOver') {
      var ranked = v.players.map(function (p, i) { return { p: p, i: i }; })
        .sort(function (a, b) { return b.p.score - a.p.score; });
      html += '<h2>比賽結束</h2><div style="text-align:center">' + catSVG(ranked[0].i, 84, ranked[0].p.name) +
        '<div style="font-weight:900;font-size:1.15rem">歡樂麻將王：' + esc(ranked[0].p.name) + '</div></div>';
      html += ranked.map(function (r, i) {
        return '<div class="pay-row"><span>第 ' + (i + 1) + ' 名 ' + esc(r.p.name) + '</span><span>' + r.p.score + ' 分</span></div>';
      }).join('');
    } else if (s.type === 'draw') {
      html += '<h2>流局</h2><p class="waiting-note">牌摸完了，這局不算分，莊家連莊再打一局。</p>';
    } else {
      var winner = v.players[s.winner];
      html += '<h2>' + esc(winner.name) + (s.selfDraw ? ' 自摸！' : ' 胡牌！') + '</h2>';
      html += '<div style="text-align:center">' + catSVG(s.winner, 72, winner.name) + '</div>';
      html += '<div class="settle-hand">' + s.hand.map(function (t) {
        return tileHTML(t, t === s.winTile ? 'last' : '');
      }).join('') + '</div>';
      if (s.melds.length) html += '<div class="melds">' + s.melds.map(function (m) { return meldHTML(m, s.winner, true); }).join('') + '</div>';
      if (s.flowers.length) html += '<div class="melds">' + flowersHTML(s.flowers) + '</div>';
      html += '<table class="tai-table">' + s.items.map(function (it) {
        return '<tr><td>' + esc(it.name) + '</td><td>' + it.tai + ' 台</td></tr>';
      }).join('') + '<tr><td><b>合計（底 100＋每台 20）</b></td><td>' + s.totalTai + ' 台・' + s.amount + ' 分</td></tr></table>';
      html += v.players.map(function (p, i) {
        var pay = s.payments[i];
        return '<div class="pay-row"><span>' + esc(p.name) + '</span><span class="' +
          (pay > 0 ? 'plus' : pay < 0 ? 'minus' : '') + '">' + (pay > 0 ? '+' : '') + pay +
          '（共 ' + p.score + '）</span></div>';
      }).join('');
    }
    if (state.mode === 'guest') {
      html += '<p class="waiting-note">等房主開始下一局喔…</p>';
    } else if (v.phase === 'matchOver') {
      html += '<button class="btn btn-pink" id="btn-rematch">再來一場</button>' +
              '<button class="btn btn-cream" id="btn-settle-home">回首頁</button>';
    } else {
      html += '<button class="btn btn-pink" id="btn-next-hand">下一局</button>';
    }
    card.innerHTML = html;
    $('settle-overlay').classList.remove('hidden');
    var nb = $('btn-next-hand');
    if (nb) nb.addEventListener('click', function () { ensureAudio(); hostNextHand(); });
    var rb = $('btn-rematch');
    if (rb) rb.addEventListener('click', function () { ensureAudio(); hostRematch(); });
    var hb = $('btn-settle-home');
    if (hb) hb.addEventListener('click', leaveToHome);
  }
  var RULES_HTML =
    '<b>開局</b>：比賽開始先把四家座位打亂，再由房主（單人時是你）擲三顆骰子，' +
    '從擲骰的人算起依點數數，數到的人當莊家；之後座位固定，莊家連莊時名牌會顯示「連1、連2…」。' +
    '<b>怎麼玩</b>：台灣 16 張麻將，每人 16 張、莊家 17 張，湊滿 5 組面子＋1 對將眼就胡牌。' +
    '上家打出的牌可以「吃」，任何人打出的牌可以「碰／槓／胡」，優先順序是胡＞碰槓＞吃；' +
    '兩個人同時胡時，離放槍者最近的人胡。摸到花牌會自動補花，槓牌後會補摸一張。加槓的牌可以被搶槓胡。' +
    '牌摸完沒人胡就是流局，莊家連莊。<br>' +
    '<b>模式</b>：單人跟阿伯、阿弟、阿姨開打；開房間最多 4 個真人一起玩，空位由 AI 補。' +
    '連線時房主的頁面要一直開著（房主是裁判），關掉房間就結束了。邀請連結裡有長密鑰，沒拿到連結的人進不來；' +
    '但連線走的是公開的訊息通道，請不要在聊天室講私人秘密喔。' +
    '點任意玩家的頭像、名牌、門前牌或中央牌池，可以放大查看那一家的吃碰槓、花牌和打過的牌；點牌池中央空白處看四家總覽。' +
    '大廳和對局中都可以按「開啟語音」邊打邊聊（要允許麥克風，建議戴耳機避免回音）；' +
    '網路環境不同，語音偶爾可能連不上，那就先用文字聊天。' +
    '暫時離開位置時可按上方「開啟代打」，電腦會幫你出牌、吃碰槓胡，名牌會顯示「代打中」；回來按「取消代打」立即接手。單人與連線都可以用，連線時由房主的電腦代打。<br>' +
    '<b>計分</b>：虛擬分數，底 100 分、每台 20 分。自摸三家都付，放槍只有放槍的人付。' +
    '台數：莊家 1、連莊每連 1、自摸 1、門清 1、門清自摸 3、平胡 2、碰碰胡 4、混一色 4、清一色 8、字一色 8、' +
    '三元刻每組 1、小三元 4、大三元 8、風刻（碰到這一圈的風或自己座位的風，如「東風」1 台；' +
    '兩個都符合如「東風東」2 台）、' +
    '正花每張 1、花槓 2、全求人 2、半求人 1、' +
    '獨聽 1、海底撈月 1、河底撈魚 1、槓上開花 1、搶槓 1。結算時會逐項列出來。<br>' +
    '<b>牌面圖片</b>：傳統台灣麻將南部牌，裁切自 Wikimedia Commons《Mahjong eg TW South》（作者 Cangjie6，CC BY-SA 4.0）。';

  /* ---------------- chat ---------------- */
  function appendChat(msg, silent) {
    state.chatHistory.push(msg);
    if (state.chatHistory.length > 120) state.chatHistory.shift();
    var hist = $('chat-history');
    var div = document.createElement('div');
    div.className = 'chat-msg';
    div.innerHTML = catSVG(msg.seat, 32, msg.name) +
      '<div class="bubble"><div class="who" style="color:' + SEAT_COLORS[msg.seat % 4] + '">' +
      esc(msg.name) + '</div>' + esc(msg.text) + '</div>';
    hist.appendChild(div);
    hist.scrollTop = hist.scrollHeight;
    showBubble(msg);
    if (!state.chatOpen && msg.seat !== state.mySeat && !silent) {
      state.unread++;
      var badge = $('chat-badge');
      badge.textContent = state.unread; badge.classList.remove('hidden');
      var fb = $('btn-float-chat'); if (fb) fb.classList.add('has-unread');
    }
    if (!silent && msg.seat !== state.mySeat) sfx('chat');
  }
  /* 喊牌/聊天固定顯示在該玩家自己的名牌上（暫時蓋住名字與分數），位置不飄移。
     喊牌優先：聊天若與喊牌同時，排在喊牌消失後才顯示；喊牌插進來時聊天順延。 */
  function plateOverlayHTML(seat) {
    var o = seatOverlay[seat], now = Date.now();
    if (o.callout && o.callout.until > now)
      return '<span class="callout-overlay">' +
        (o.callout.tileId != null ? '<span class="tile sz-callout">' + tileFace(o.callout.tileId) + '</span>' : '') +
        '<span class="callout-text">' + esc(o.callout.text) + '</span></span>';
    if (o.chat && o.chat.until > now)
      return '<span class="chat-overlay">' + esc(o.chat.text) + '</span>';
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
      o.chat = { text: msg.text, until: start + 3600 };
    }
    refreshSeatOverlay(seat);
    scheduleSeatOverlay(seat);
  }
  function sendChat(text) {
    text = String(text || '').trim().slice(0, 80);
    if (!text) return;
    var now = Date.now();
    if (now - state.lastChatAt < 600) { toast('說太快了，休息一下下'); return; }
    state.lastChatAt = now;
    var myName = state.view ? state.view.players[state.mySeat].name : state.nickname;
    var msg = { seat: state.mySeat, name: myName, text: text, ts: now };
    appendChat(msg);
    if (state.mode === 'host') relayChat(msg, null);
    else if (state.mode === 'guest') mqttPublish(topicToHost(), { type: 'chat', clientId: state.clientId, text: text });
    else maybeAIReply();
  }
  function relayChat(msg, exceptClientId) {
    state.lobbySeats.forEach(function (s, seat) {
      if (s && seat !== 0 && s.clientId !== exceptClientId)
        mqttPublish(topicGuest(s.clientId), { type: 'chat', msg: msg });
    });
  }
  function maybeAIReply() {
    if (Math.random() < 0.45) return;
    setTimeout(function () {
      if (!state.view || state.mode !== 'single') return;
      var aiSeats = [1, 2, 3].filter(function (s) { return state.view.players[s].isAI; });
      var seat = aiSeats[Math.floor(Math.random() * aiSeats.length)];
      appendChat({ seat: seat, name: state.view.players[seat].name,
        text: AI_LINES[Math.floor(Math.random() * AI_LINES.length)], ts: Date.now() });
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
        '<span class="dice-seat-name">' + esc(seating[seat].name) +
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
    setTimeout(function () {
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
    state.dicePending = false;
    hideDiceOverlay();
    $('settle-overlay').classList.add('hidden');
    state.game.startHand();
    afterStateChange(); pumpAI();
  }
  function dicePayloadFor(identity) {
    return {
      type: 'dice', dice: state.game.diceResult, yourSeat: gameSeatOfIdentity(identity),
      seating: state.game.players.map(function (p, seat) {
        return { name: p.name, isAI: p.isAI, identity: state.identityOfGameSeat[seat] };
      })
    };
  }
  function broadcastDice() {
    state.lobbySeats.forEach(function (s, identity) {
      if (s && identity !== 0) mqttPublish(topicGuest(s.clientId), dicePayloadFor(identity));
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
  function beginMatch(playersByIdentity, roundsTotal, connectedByIdentity) {
    var prevIdentityOfSeat = state.identityOfGameSeat.slice();
    var plan = MJ.planMatchStart(playersByIdentity, Math.random, 0);
    remapChatSeats(prevIdentityOfSeat, plan.seatOfIdentity);
    state.identityOfGameSeat = plan.order.slice();
    state.gameSeatOfIdentity = plan.seatOfIdentity.slice();
    state.mySeat = plan.seatOfIdentity[0];
    state.game = new MJ.Game({
      players: plan.players, roundsTotal: roundsTotal,
      startDealer: plan.dice.dealer, dice: plan.dice
    });
    if (connectedByIdentity) {
      state.game.players.forEach(function (p, seat) {
        p.connected = connectedByIdentity[state.identityOfGameSeat[seat]] !== false;
      });
    }
    state.dicePending = true;
    state.inMatch = true;
    state.myAutoplay = !!state.game.players[state.mySeat].autoplay;
    clearTimeout(state.autoplayNextTimer);
    $('settle-overlay').classList.add('hidden');
    if (state.mode === 'host') broadcastDice();
    showDiceOverlay(plan.dice, plan.players, { canStart: true });
  }

  /* ---------------- host / single-player driver ---------------- */
  function applyAction(seat, action) {
    var g = state.game;
    if (!g) return false;
    var ok = false;
    if (action.kind === 'discard') ok = g.discard(seat, action.tile);
    else if (action.kind === 'selfhu') ok = g.declareSelfHu(seat);
    else if (action.kind === 'ankong') ok = g.declareAnkong(seat, action.tile);
    else if (action.kind === 'addkong') ok = g.declareAddkong(seat, action.meldIdx);
    else ok = g.respondClaim(seat, action);
    if (ok) {
      afterStateChange();
      pumpAI();
    }
    return ok;
  }
  function sendAction(action) {
    if (state.mode === 'guest') {
      mqttPublish(topicToHost(), { type: 'action', clientId: state.clientId, action: action });
      // optimistic: clear claim buttons locally until host view arrives
      if (state.view && state.view.claimOptions) { state.view.claimOptions = null; render(); }
    } else {
      applyAction(state.mySeat, action);
    }
  }
  function afterStateChange() {
    var g = state.game;
    if (g.lastEvent) {
      var t = g.lastEvent.type;
      if (t === 'discard') sfx('discard');
      else if (t === 'pong' || t === 'chi') sfx('pong');
      else if (t === 'kong') sfx('kong');
      else if (t === 'hu') sfx('hu');
      else if (t === 'draw') sfx('draw');
    }
    state.view = g.viewFor(state.mySeat);
    render();
    if (state.mode === 'host') broadcastViews();
    // 房主/單人自己代打中：結算停留 4 秒自動下一局，不會卡在結算畫面
    clearTimeout(state.autoplayNextTimer);
    if (state.myAutoplay && state.mode !== 'guest' && g.phase === 'over') {
      state.autoplayNextTimer = setTimeout(function () {
        if (state.myAutoplay && state.game === g && g.phase === 'over') hostNextHand();
      }, 4000);
    }
  }
  // 代打（託管）開關：暫時離開時電腦幫忙打（出牌、吃碰槓胡判定），回來取消立即接手。
  // 連線客人通知房主，由房主端 AI 代打該座位；狀態經 view 同步到所有人名牌。
  function toggleAutoplay() {
    ensureAudio(); sfx('click');
    if (!state.view || !state.inMatch) { toast('開始比賽後才能代打喔'); return; }
    var on = !state.myAutoplay;
    state.myAutoplay = on;
    state.selectedTileIdx = -1;
    if (state.mode === 'guest') {
      mqttPublish(topicToHost(), { type: 'autoplay', clientId: state.clientId, on: on });
      if (state.view.players[state.mySeat])
        state.view.players[state.mySeat].autoplay = on; // 先本地顯示，房主 view 隨後確認
      render();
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
    var g = state.game;
    if (!g || g.phase === 'over' || g.phase === 'matchOver') return;
    var needsAI = false;
    if (g.phase === 'claim' || g.phase === 'robkong') {
      needsAI = Object.keys(g.claimOptions).some(function (s) {
        return MJ.isAutoSeat(g, Number(s)) && !g.claimResponses[s];
      });
    } else if (g.phase === 'discard' && MJ.isAutoSeat(g, g.current)) needsAI = true;
    if (!needsAI) return;
    // 出牌特寫節奏：AI 要打牌前等特寫接近結束（約 2 秒一張）；
    // 吃碰槓回應維持原速度，人類操作按鈕也不受特寫影響。
    var delay = 620;
    if (g.phase === 'discard') delay = Math.max(delay, discardZoomRemaining() + 80);
    state.aiTimer = setTimeout(function () {
      if (state.game !== g) return;
      if (g.phase === 'discard' && MJ.isAutoSeat(g, g.current) && discardZoomRemaining() > 120) {
        pumpAI(); return; // 特寫還在（例如排隊的下一張），再等它結束
      }
      if (MJ.stepAI(g)) { afterStateChange(); pumpAI(); }
    }, delay);
  }
  function convertSeatToAI(seat) {
    var g = state.game;
    if (!g || seat === state.mySeat) return;
    g.players[seat].isAI = true;
    toast(g.players[seat].name + ' 改由 AI 代打');
    var identity = state.identityOfGameSeat[seat];
    if (state.lobbySeats[identity]) state.lobbySeats[identity].converted = true;
    afterStateChange(); pumpAI();
  }
  function hostNextHand() {
    var g = state.game;
    if (!g) return;
    $('settle-overlay').classList.add('hidden');
    var r = g.nextHand();
    if (r === 'matchOver') { state.view = g.viewFor(state.mySeat); render(); if (state.mode === 'host') broadcastViews(); }
    else { afterStateChange(); pumpAI(); }
  }
  function hostRematch() {
    var old = state.game;
    // 身分不變（房主/自己仍是身分0），座位重新打亂、重新擲骰抓莊家
    var playersByIdentity = [], connectedByIdentity = [];
    old.players.forEach(function (p, seat) {
      var identity = state.identityOfGameSeat[seat];
      playersByIdentity[identity] = { name: p.name, isAI: p.isAI, autoplay: p.autoplay };
      connectedByIdentity[identity] = p.connected;
    });
    resetAnnouncer();
    beginMatch(playersByIdentity, old.roundsTotal, connectedByIdentity);
  }
  function startSingle() {
    ensureAudio();
    stopVoice(true);
    resetAnnouncer();
    state.mode = 'single';
    state.identityOfGameSeat = [0, 1, 2, 3];
    state.gameSeatOfIdentity = [0, 1, 2, 3];
    var name = $('nickname').value.trim() || '主人';
    saveNickname(name);
    state.chatHistory = []; $('chat-history').innerHTML = '';
    beginMatch(
      [{ name: name, isAI: false }].concat(AI_NAMES.map(function (n) { return { name: n, isAI: true }; })),
      Number($('match-length').value));
    toast('座位打亂了，先擲骰決定莊家');
  }
  function saveNickname(name) {
    state.nickname = name;
    localStorage.setItem('catmj-name', name);
  }

  /* ---------------- MQTT multiplayer ---------------- */
  var BROKER = 'wss://broker.emqx.io:8084/mqtt';
  function topicBase() { return 'catmj/' + state.token; }
  function topicToHost() { return topicBase() + '/tohost'; }
  function topicGuest(clientId) { return topicBase() + '/guest/' + clientId; }
  function topicVoice() { return topicBase() + '/voice'; }
  function mqttPublish(topic, obj) {
    if (state.mqtt && state.mqtt.connected)
      state.mqtt.publish(topic, JSON.stringify(obj), { qos: 1 });
  }
  function mqttConnect(onReady) {
    if (typeof mqtt === 'undefined') { toast('連線元件載入失敗，請檢查網路後重新整理'); return; }
    if (state.mqtt) { try { state.mqtt.end(true); } catch (e) {} }
    var client = mqtt.connect(BROKER, {
      clientId: 'catmj-' + state.clientId + '-' + Math.random().toString(36).slice(2, 6),
      clean: true, reconnectPeriod: 2500, connectTimeout: 12000
    });
    state.mqtt = client;
    client.on('connect', function () {
      if (state.token) client.subscribe(topicVoice(), { qos: 1 });
      if (state.voice.on) publishVoiceHello();
      onReady && onReady();
    });
    client.on('message', function (topic, payload) {
      var msg;
      try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
      if (topic === topicVoice()) { onVoiceMessage(msg); return; }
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
  function startHost() {
    ensureAudio();
    var name = $('nickname').value.trim() || '主人';
    saveNickname(name);
    state.mode = 'host'; state.mySeat = 0; state.inMatch = false; state.game = null; state.view = null;
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.token = randomToken();
    state.roomCode = String(Math.floor(100000 + Math.random() * 900000));
    state.lobbySeats = [{ clientId: state.clientId, name: name, connected: true }, null, null, null];
    state.chatHistory = []; $('chat-history').innerHTML = '';
    showScreen('lobby');
    $('host-tools').classList.remove('hidden');
    $('guest-wait-note').classList.add('hidden');
    $('lobby-title').textContent = '等待大家進房間';
    $('invite-link').value = inviteLink();
    $('room-code').textContent = state.roomCode;
    renderLobby();
    mqttConnect(function () {
      state.mqtt.subscribe(topicToHost(), { qos: 1 });
      toast('房間開好了，把邀請連結傳給大家');
    });
    startHostWatchdog();
  }
  function renderLobby() {
    var html = state.lobbySeats.map(function (s, i) {
      var label, st;
      if (s) { label = s.name + (i === 0 ? '（房主）' : ''); st = s.connected ? '已加入' : '離線中'; }
      else { label = AI_NAMES[i - 1] || 'AI'; st = '空位，開始後由 AI 補'; }
      return '<div class="seat-row">' + avatarHTML(i, 48, label) +
        '<div class="who">' + esc(label) + '</div><div class="st">' + st + '</div></div>';
    }).join('');
    $('seat-list').innerHTML = html;
  }
  function lobbyPayload() {
    return {
      type: 'lobby', roomCode: state.roomCode,
      seats: state.lobbySeats.map(function (s, i) {
        return s ? { name: s.name, connected: s.connected, isHost: i === 0, clientId: s.clientId }
                 : { name: AI_NAMES[i - 1] || 'AI', ai: true };
      })
    };
  }
  function broadcastLobby() {
    renderLobby();
    state.lobbySeats.forEach(function (s, i) {
      if (s && i !== 0) mqttPublish(topicGuest(s.clientId), lobbyPayload());
    });
  }
  function viewForIdentity(identity) {
    var view = state.game.viewFor(gameSeatOfIdentity(identity));
    view.seating = state.identityOfGameSeat.slice(); // 客人重連時還原座位身分對照
    return view;
  }
  function broadcastViews() {
    var g = state.game;
    if (!g) return;
    state.lobbySeats.forEach(function (s, identity) {
      if (s && identity !== 0 && !s.converted)
        mqttPublish(topicGuest(s.clientId), { type: 'view', view: viewForIdentity(identity) });
    });
  }
  function seatOfClient(clientId) {
    for (var i = 0; i < 4; i++)
      if (state.lobbySeats[i] && state.lobbySeats[i].clientId === clientId) return i;
    return -1;
  }
  function hostOnMessage(msg) {
    if (!msg || !msg.clientId) return;
    if (msg.type === 'join') {
      var seat = seatOfClient(msg.clientId);
      if (seat < 0) {
        seat = state.lobbySeats.findIndex(function (s) { return !s; });
        if (seat < 0) {
          mqttPublish(topicGuest(msg.clientId), { type: 'full' });
          return;
        }
        var name = String(msg.name || '客人').slice(0, 10);
        if (seat === 1 && (!msg.name || msg.name === '主人')) name = '老婆';
        state.lobbySeats[seat] = { clientId: msg.clientId, name: name, connected: true };
        toast(name + ' 進房間了');
        sfx('pong');
      } else {
        state.lobbySeats[seat].connected = true;
        if (state.game) state.game.players[gameSeatOfIdentity(seat)].connected = true;
      }
      state.guestLastSeen[msg.clientId] = Date.now();
      mqttPublish(topicGuest(msg.clientId), {
        type: 'welcome', seat: seat, roomCode: state.roomCode,
        chatHistory: state.chatHistory.slice(-40)
      });
      broadcastLobby();
      if (state.game) {
        // 擲骰中重連：補送同一份座位打亂＋骰子結果；已開打：補送牌局畫面
        if (state.dicePending) mqttPublish(topicGuest(msg.clientId), dicePayloadFor(seat));
        else mqttPublish(topicGuest(msg.clientId), { type: 'view', view: viewForIdentity(seat) });
        if (!state.dicePending) afterStateChange();
      }
    } else if (msg.type === 'ping') {
      state.guestLastSeen[msg.clientId] = Date.now();
      var s2 = seatOfClient(msg.clientId);
      if (s2 > 0 && !state.lobbySeats[s2].connected) {
        state.lobbySeats[s2].connected = true;
        if (state.game) { state.game.players[gameSeatOfIdentity(s2)].connected = true; afterStateChange(); }
        broadcastLobby();
      }
      mqttPublish(topicGuest(msg.clientId), { type: 'pong' });
    } else if (msg.type === 'action') {
      var s3 = seatOfClient(msg.clientId);
      // 代打中的座位由房主端 AI 操作，忽略客人端手動動作避免衝突
      if (s3 > 0 && state.game && !state.lobbySeats[s3].converted &&
          !state.game.players[gameSeatOfIdentity(s3)].autoplay)
        applyAction(gameSeatOfIdentity(s3), msg.action || {});
    } else if (msg.type === 'autoplay') {
      // 客人開關代打：房主端設定該座位，view 同步給所有人（名牌顯示代打中）
      var s6 = seatOfClient(msg.clientId);
      if (s6 > 0 && state.game && !state.lobbySeats[s6].converted) {
        var gseat = gameSeatOfIdentity(s6);
        if (state.game.setAutoplay(gseat, !!msg.on)) {
          toast(state.game.players[gseat].name + (msg.on ? ' 開啟代打' : ' 取消代打，自己打了'));
          afterStateChange();
          pumpAI();
        }
      }
    } else if (msg.type === 'chat') {
      var s4 = seatOfClient(msg.clientId);
      if (s4 < 0) return;
      var text = String(msg.text || '').trim().slice(0, 80);
      if (!text) return;
      var chatMsg = { seat: state.game ? gameSeatOfIdentity(s4) : s4,
        name: state.lobbySeats[s4].name, text: text, ts: Date.now() };
      appendChat(chatMsg);
      relayChat(chatMsg, msg.clientId);
    } else if (msg.type === 'leave') {
      closeVoicePeer(msg.clientId);
      var s5 = seatOfClient(msg.clientId);
      if (s5 > 0) {
        if (!state.game) { state.lobbySeats[s5] = null; broadcastLobby(); }
        else {
          state.lobbySeats[s5].connected = false;
          state.game.players[gameSeatOfIdentity(s5)].connected = false;
          afterStateChange();
        }
      }
    }
  }
  function startHostWatchdog() {
    clearInterval(state.pingTimer);
    state.pingTimer = setInterval(function () {
      if (state.mode !== 'host') return;
      var now = Date.now(), changed = false;
      state.lobbySeats.forEach(function (s, identity) {
        if (s && identity !== 0 && s.connected && now - (state.guestLastSeen[s.clientId] || 0) > 14000) {
          s.connected = false; changed = true;
          closeVoicePeer(s.clientId);
          if (state.game) state.game.players[gameSeatOfIdentity(identity)].connected = false;
          toast(s.name + ' 好像離線了');
        }
      });
      if (changed) { broadcastLobby(); if (state.game) afterStateChange(); }
    }, 4000);
  }
  function hostStartMatch() {
    var playersByIdentity = state.lobbySeats.map(function (s, i) {
      return s ? { name: s.name, isAI: false }
               : { name: AI_NAMES[i - 1] || 'AI', isAI: true };
    });
    var connectedByIdentity = state.lobbySeats.map(function (s) { return s ? s.connected : true; });
    resetAnnouncer();
    beginMatch(playersByIdentity, Number($('match-length').value), connectedByIdentity);
    toast('座位打亂了，先擲骰決定莊家');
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
  function startGuest(token, roomCode) {
    ensureAudio();
    var name = $('nickname').value.trim();
    if (!name || name === '主人') name = '老婆';
    saveNickname(name);
    resetAnnouncer();
    state.mode = 'guest'; state.token = token; state.roomCode = roomCode;
    state.inMatch = false; state.view = null;
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    state.chatHistory = []; $('chat-history').innerHTML = '';
    showScreen('lobby');
    $('host-tools').classList.add('hidden');
    $('guest-wait-note').classList.remove('hidden');
    $('lobby-title').textContent = '加入房間中…';
    $('seat-list').innerHTML = '<p class="waiting-note">連線中，請等一下下</p>';
    mqttConnect(function () {
      state.mqtt.subscribe(topicGuest(state.clientId), { qos: 1 }, function () {
        mqttPublish(topicToHost(), { type: 'join', clientId: state.clientId, name: name });
      });
    });
    state.lastHostSeen = Date.now();
    clearInterval(state.pingTimer);
    state.pingTimer = setInterval(function () {
      if (state.mode !== 'guest') return;
      mqttPublish(topicToHost(), { type: 'ping', clientId: state.clientId });
      if (Date.now() - state.lastHostSeen > 20000)
        toast('房主好像離線了，房間可能結束了');
    }, 5000);
  }
  function guestOnMessage(msg) {
    state.lastHostSeen = Date.now();
    if (msg.type === 'welcome') {
      state.mySeat = msg.seat; state.guestSeat = msg.seat;
      $('lobby-title').textContent = '等待房主開始比賽';
      if (msg.chatHistory) {
        $('chat-history').innerHTML = ''; state.chatHistory = [];
        msg.chatHistory.forEach(function (m) { appendChat(m, true); });
      }
      toast('進房間了，你是第 ' + (msg.seat + 1) + ' 位');
    } else if (msg.type === 'lobby') {
      state.lobbySeats = msg.seats.map(function (s) {
        return s.ai ? null : { clientId: s.clientId, name: s.name, connected: s.connected };
      });
      if (!state.view && !state.inMatch) {
        $('seat-list').innerHTML = msg.seats.map(function (s, i) {
          return '<div class="seat-row">' + avatarHTML(i, 48, s.name) +
            '<div class="who">' + esc(s.name) + (s.isHost ? '（房主）' : '') + (i === state.mySeat ? '（你）' : '') +
            '</div><div class="st">' + (s.ai ? '空位，AI 補' : s.connected ? '已加入' : '離線中') + '</div></div>';
        }).join('');
      }
    } else if (msg.type === 'dice') {
      // 房主打亂座位＋擲骰結果同步：所有人看到相同座位安排與莊家，客人不能自己擲
      var prevIdentityOfSeat = state.identityOfGameSeat.slice();
      state.identityOfGameSeat = msg.seating.map(function (s) { return s.identity; });
      state.gameSeatOfIdentity = [];
      state.identityOfGameSeat.forEach(function (identity, seat) {
        state.gameSeatOfIdentity[identity] = seat;
      });
      remapChatSeats(prevIdentityOfSeat, state.gameSeatOfIdentity);
      state.mySeat = msg.yourSeat;
      state.inMatch = true;
      showDiceOverlay(msg.dice, msg.seating, { canStart: false });
      toast('座位打亂了，擲骰決定莊家');
    } else if (msg.type === 'view') {
      hideDiceOverlay();
      state.inMatch = true;
      state.view = msg.view;
      state.mySeat = msg.view.seat;
      if (msg.view.seating) {
        state.identityOfGameSeat = msg.view.seating.slice();
        state.gameSeatOfIdentity = [];
        state.identityOfGameSeat.forEach(function (identity, seat) {
          state.gameSeatOfIdentity[identity] = seat;
        });
      }
      if (state.selectedTileIdx >= state.view.myHand.length) state.selectedTileIdx = -1;
      // 代打狀態以房主 view 為準（重連也正確還原）
      if (state.view.players[state.mySeat])
        state.myAutoplay = !!state.view.players[state.mySeat].autoplay;
      var ev = msg.view.lastEvent;
      if (ev) {
        if (ev.type === 'hu') sfx('hu');
        else if (ev.type === 'pong' || ev.type === 'chi') sfx('pong');
        else if (ev.type === 'kong') sfx('kong');
        else if (ev.type === 'discard' && ev.seat !== state.mySeat) sfx('discard');
      }
      render();
    } else if (msg.type === 'chat') {
      appendChat(msg.msg);
    } else if (msg.type === 'full') {
      toast('房間滿了，已經有 4 個人');
      leaveToHome();
    }
  }
  function leaveToHome() {
    stopVoice(true); stopSpeech(); resetAnnouncer();
    if (state.mode === 'guest')
      mqttPublish(topicToHost(), { type: 'leave', clientId: state.clientId });
    clearTimeout(state.aiTimer); clearInterval(state.pingTimer);
    clearTimeout(state.autoplayNextTimer); state.myAutoplay = false;
    if (state.mqtt) { try { state.mqtt.end(true); } catch (e) {} state.mqtt = null; }
    state.mode = null; state.game = null; state.view = null; state.mySeat = 0;
    state.dicePending = false; state.inMatch = false;
    state.identityOfGameSeat = [0, 1, 2, 3]; state.gameSeatOfIdentity = [0, 1, 2, 3];
    hideDiceOverlay();
    $('settle-overlay').classList.add('hidden');
    showScreen('home');
  }

  /* ---------------- 即時語音通話 (WebRTC mesh, MQTT signaling) ---------------- */
  // 信令只含 clientId / 語音 session id / SDP / ICE candidate，不含任何牌局資訊。
  var VOICE_ICE = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun1.l.google.com:19302' },
    // 免費公開 TURN 備援（不需註冊）：直連被網路擋住時改走中繼，聲音仍是加密傳輸
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' }
  ];
  function publishVoice(obj) {
    obj.from = state.clientId;
    obj.sid = state.voice.sid;
    mqttPublish(topicVoice(), obj);
  }
  function publishVoiceHello(to) {
    var msg = { kind: 'hello', name: state.nickname || '玩家', seat: state.mySeat };
    if (to) msg.to = to;
    publishVoice(msg);
  }
  function peerDisplayName(peer) {
    if (peer.name) return peer.name;
    if (peer.seat != null && state.view && state.view.players[peer.seat])
      return state.view.players[peer.seat].name;
    return '隊友';
  }
  function peerVoiceStatus(peer) {
    var st = peer.pc.connectionState;
    if (st === 'connected') return peer.audioBlocked ? '已連通，聲音被擋' : '已連通';
    if (st === 'failed') return '連不上';
    if (st === 'disconnected') return '斷線重連中';
    return '連線中';
  }
  function duckBGM(duck) {
    if (musicGain) musicGain.gain.value = duck ? 0.035 : 0.16;
  }
  function voiceCounts() {
    var connected = 0, connecting = 0;
    Object.keys(state.voice.peers).forEach(function (id) {
      var st = state.voice.peers[id].pc.connectionState;
      if (st === 'connected') connected++;
      else if (st === 'new' || st === 'connecting') connecting++;
    });
    return { connected: connected, connecting: connecting };
  }
  function updateVoiceUI() {
    var v = state.voice;
    var bars = [$('voice-bar-lobby'), $('voice-bar-game')];
    if (!bars[0] || !bars[1]) return;
    var inRoom = state.mode === 'host' || state.mode === 'guest';
    var counts = voiceCounts();
    var peerSig = Object.keys(v.peers).sort().map(function (id) {
      var p = v.peers[id];
      return id + ':' + peerDisplayName(p) + ':' + peerVoiceStatus(p);
    }).join(',');
    var sig = [state.mode, v.on, v.muted, counts.connected, counts.connecting, v.note,
      v.audioBlocked, peerSig].join('|');
    if (sig !== v.uiSig) {
      v.uiSig = sig;
      var html = '';
      if (inRoom) {
        var status;
        if (!v.on) status = '語音未開啟';
        else if (counts.connected > 0) status = '語音共 ' + (counts.connected + 1) + ' 人' +
          (counts.connecting ? '（連線中…）' : '');
        else if (counts.connecting > 0) status = '語音連線中…';
        else status = '語音已開啟，等其他人';
        if (v.note) status += '。' + v.note;
        html = '<span class="voice-status">' + esc(status) + '</span>';
        if (v.on && Object.keys(v.peers).length) {
          html += '<span class="voice-peers">' + Object.keys(v.peers).sort().map(function (id) {
            var p = v.peers[id], st = peerVoiceStatus(p);
            return '<span class="voice-peer' + (st === '已連通' ? ' ok' : st === '連不上' ? ' bad' : '') + '">' +
              esc(peerDisplayName(p)) + '：' + st + '</span>';
          }).join('') + '</span>';
        }
        if (v.on && v.audioBlocked)
          html += '<button class="voice-btn voice-unblock" data-voice-act="unblock">點這裡開啟聲音</button>';
        if (!v.on) html += '<button class="voice-btn" data-voice-act="enable">開啟語音</button>';
        else {
          html += '<button class="voice-btn voice-mute' + (v.muted ? ' voice-muted-on' : '') +
            '" data-voice-act="mute">' + (v.muted ? '取消靜音' : '靜音') + '</button>';
          html += '<button class="voice-btn voice-leave" data-voice-act="leave">離開語音</button>';
        }
      }
      bars.forEach(function (bar) { bar.innerHTML = html; });
    }
    refreshAvatarVoiceClasses();
  }
  function refreshAvatarVoiceClasses() {
    Array.prototype.forEach.call(document.querySelectorAll('.avatar-wrap'), function (el) {
      var seat = Number(el.getAttribute('data-seat'));
      var turnNow = state.view && state.view.phase === 'discard' && state.view.current === seat;
      el.className = 'avatar-wrap ' + voiceSeatFlags(seat) + (turnNow ? ' turn-now' : '');
    });
  }
  function makeAnalyser(stream) {
    if (!AC) return null;
    try {
      var analyser = AC.createAnalyser();
      analyser.fftSize = 512;
      var source = AC.createMediaStreamSource(stream);
      source.connect(analyser);
      return { analyser: analyser, source: source };
    } catch (e) { return null; }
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
    var selfSpeaking = !v.muted && analyserLevel(v.selfAnalyser) > 0.04;
    if (selfSpeaking !== v.speakingSelf) { v.speakingSelf = selfSpeaking; changed = true; }
    Object.keys(v.peers).forEach(function (id) {
      var peer = v.peers[id];
      var speaking = analyserLevel(peer.analyser) > 0.04;
      if (speaking !== peer.speaking) { peer.speaking = speaking; changed = true; }
    });
    if (changed) refreshAvatarVoiceClasses();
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
  function playRemoteAudio(peer) {
    if (!peer.audio) return;
    peer.audio.muted = false;
    peer.audio.volume = 1;
    var p;
    try { p = peer.audio.play(); } catch (e) { p = Promise.reject(e); }
    if (p && p.then) p.then(function () {
      peer.audioBlocked = false; refreshAudioBlocked();
    }).catch(function () {
      // 行動瀏覽器自動播放被擋：顯示大按鈕讓使用者一按開啟，不要默默沒聲音
      peer.audioBlocked = true;
      state.voice.note = '聽不到聲音嗎？按「點這裡開啟聲音」';
      refreshAudioBlocked();
      state.voice.uiSig = ''; updateVoiceUI();
    });
  }
  function unlockAllRemoteAudio() {
    ensureAudio();
    if (AC && AC.state === 'suspended') AC.resume();
    Object.keys(state.voice.peers).forEach(function (id) {
      playRemoteAudio(state.voice.peers[id]);
    });
  }
  // 在使用者按「開啟語音」的手勢當下先解鎖音訊播放，之後遠端聲音才不會被擋
  var unlockAudioEl = null;
  function unlockAudioPlayback() {
    ensureAudio();
    if (AC && AC.state === 'suspended') AC.resume();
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
  function ensureVoicePeer(remoteId, sid) {
    var v = state.voice;
    var peer = v.peers[remoteId];
    if (peer && sid && peer.sid && sid !== peer.sid) { closeVoicePeer(remoteId); peer = null; }
    if (peer) return peer;
    var pc = new RTCPeerConnection({ iceServers: VOICE_ICE });
    peer = {
      id: remoteId, sid: sid || null, pc: pc, audio: null, analyser: null, source: null,
      speaking: false, makingOffer: false, pendingIce: [], remoteStream: null, name: null, seat: null, audioBlocked: false,
      restartTried: false, disconnectTimer: null
    };
    v.peers[remoteId] = peer;
    if (v.stream) v.stream.getTracks().forEach(function (track) { pc.addTrack(track, v.stream); });
    pc.onicecandidate = function (ev) {
      if (ev.candidate) publishVoice({ kind: 'ice', to: remoteId, candidate: ev.candidate.toJSON() });
    };
    pc.ontrack = function (ev) {
      peer.remoteStream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      if (!peer.audio) {
        peer.audio = document.createElement('audio');
        peer.audio.autoplay = true;
        peer.audio.playsInline = true;
        peer.audio.setAttribute('playsinline', '');
        peer.audio.muted = false;
        peer.audio.volume = 1;
        peer.audio.addEventListener('playing', function () {
          peer.audioBlocked = false; refreshAudioBlocked();
        });
        $('voice-audios').appendChild(peer.audio);
      }
      peer.audio.srcObject = peer.remoteStream;
      if (ev.track) {
        ev.track.onunmute = function () { playRemoteAudio(peer); };
        ev.track.onended = function () {
          peer.audioBlocked = false; refreshAudioBlocked();
          state.voice.uiSig = ''; updateVoiceUI();
        };
      }
      playRemoteAudio(peer);
      if (!peer.analyser) {
        var made = makeAnalyser(peer.remoteStream);
        if (made) { peer.analyser = made.analyser; peer.source = made.source; }
      }
    };
    pc.onconnectionstatechange = function () {
      var st = pc.connectionState;
      if (st === 'connected') {
        peer.restartTried = false;
        clearTimeout(peer.disconnectTimer);
        if (state.voice.note.indexOf('連不上') >= 0) state.voice.note = '';
      } else if (st === 'failed') {
        state.voice.note = '語音連不上，可能是網路環境擋住，先用文字聊天也可以';
        if (state.clientId < remoteId && !peer.restartTried) {
          peer.restartTried = true;
          try { pc.restartIce(); } catch (e) {}
          makeVoiceOffer(peer, true);
        }
      } else if (st === 'disconnected') {
        clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = setTimeout(function () {
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed')
            closeVoicePeer(remoteId);
        }, 6000);
      } else if (st === 'closed') {
        closeVoicePeer(remoteId);
        return;
      }
      state.voice.uiSig = '';
      updateVoiceUI();
    };
    return peer;
  }
  function closeVoicePeer(remoteId) {
    var peer = state.voice.peers[remoteId];
    if (!peer) return;
    delete state.voice.peers[remoteId];
    clearTimeout(peer.disconnectTimer);
    try { peer.pc.onicecandidate = null; peer.pc.ontrack = null; peer.pc.onconnectionstatechange = null; } catch (e) {}
    try { peer.pc.close(); } catch (e) {}
    if (peer.source) { try { peer.source.disconnect(); } catch (e) {} }
    if (peer.audio) {
      try { peer.audio.pause(); peer.audio.srcObject = null; peer.audio.remove(); } catch (e) {}
    }
    state.voice.uiSig = '';
    updateVoiceUI();
  }
  async function makeVoiceOffer(peer, iceRestart) {
    if (!state.voice.on || peer.makingOffer || peer.pc.signalingState !== 'stable') return;
    peer.makingOffer = true;
    try {
      var offer = await peer.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await peer.pc.setLocalDescription(offer);
      publishVoice({ kind: 'offer', to: peer.id, sdp: peer.pc.localDescription });
    } catch (e) { /* 連線狀態會反映在 UI */ }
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
      var peer = ensureVoicePeer(msg.from, msg.sid);
      if (msg.name) peer.name = String(msg.name).slice(0, 20);
      if (msg.seat != null) peer.seat = msg.seat;
      if (!msg.to) publishVoiceHello(msg.from); // 回應廣播，讓對方知道我在語音裡
      // clientId 較小者發起 offer，避免雙方同時 offer 撞車
      if (state.clientId < msg.from) makeVoiceOffer(peer);
      v.uiSig = ''; updateVoiceUI();
    } else if (msg.kind === 'bye') {
      closeVoicePeer(msg.from);
    } else if (msg.kind === 'offer' && msg.sdp) {
      var p2 = ensureVoicePeer(msg.from, msg.sid);
      var collision = p2.makingOffer || p2.pc.signalingState !== 'stable';
      if (collision && state.clientId < msg.from) return; // 我是指定發起方，忽略對方 offer
      try {
        if (collision) await p2.pc.setLocalDescription({ type: 'rollback' });
        await p2.pc.setRemoteDescription(msg.sdp);
        await flushPendingIce(p2);
        var answer = await p2.pc.createAnswer();
        await p2.pc.setLocalDescription(answer);
        publishVoice({ kind: 'answer', to: msg.from, sdp: p2.pc.localDescription });
      } catch (e) {}
    } else if (msg.kind === 'answer' && msg.sdp) {
      var p3 = v.peers[msg.from];
      if (!p3) return;
      try {
        await p3.pc.setRemoteDescription(msg.sdp);
        await flushPendingIce(p3);
      } catch (e) {}
    } else if (msg.kind === 'ice' && msg.candidate) {
      var p4 = ensureVoicePeer(msg.from, msg.sid);
      if (p4.pc.remoteDescription) {
        try { await p4.pc.addIceCandidate(msg.candidate); } catch (e) {}
      } else p4.pendingIce.push(msg.candidate);
    }
  }
  async function enableVoice() {
    var v = state.voice;
    if (v.on) return;
    if (state.mode !== 'host' && state.mode !== 'guest') {
      toast('單人模式沒有語音，開房間跟大家玩才能語音喔');
      return;
    }
    if (!window.RTCPeerConnection || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      v.note = '這個瀏覽器不支援語音通話，先用文字聊天也可以';
      v.uiSig = ''; updateVoiceUI();
      toast('這個瀏覽器不支援語音通話');
      return;
    }
    unlockAudioPlayback();
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
    } catch (err) {
      var name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError')
        v.note = '麥克風權限被拒絕，請在瀏覽器設定允許這個網站使用麥克風後再按一次開啟語音';
      else if (name === 'NotFoundError' || name === 'OverconstrainedError')
        v.note = '找不到麥克風，請確認裝置有麥克風後再試一次';
      else
        v.note = '麥克風開啟失敗，先用文字聊天也可以';
      v.uiSig = ''; updateVoiceUI();
      toast('語音沒有開啟，遊戲可以照常玩');
      return;
    }
    v.stream = stream;
    v.on = true;
    v.muted = false;
    v.note = '';
    v.sid = 'v' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    duckBGM(true);
    var made = makeAnalyser(stream);
    if (made) { v.selfAnalyser = made.analyser; v.selfSource = made.source; }
    publishVoiceHello();
    clearInterval(v.helloTimer);
    v.helloTimer = setInterval(function () { if (v.on) publishVoiceHello(); }, 4000);
    clearInterval(v.levelTimer);
    v.levelTimer = setInterval(voiceLevelTick, 120);
    v.uiSig = ''; updateVoiceUI();
    toast('語音開啟了，邊打邊聊吧');
  }
  function toggleVoiceMute() {
    var v = state.voice;
    if (!v.on || !v.stream) return;
    v.muted = !v.muted;
    v.stream.getAudioTracks().forEach(function (track) { track.enabled = !v.muted; });
    if (v.muted) v.speakingSelf = false;
    v.uiSig = ''; updateVoiceUI();
  }
  function stopVoice(publishBye) {
    var v = state.voice;
    if (!v.on && !v.stream && !Object.keys(v.peers).length) { updateVoiceUI(); return; }
    if (publishBye && v.on) publishVoice({ kind: 'bye' });
    Object.keys(v.peers).slice().forEach(closeVoicePeer);
    clearInterval(v.helloTimer); clearInterval(v.levelTimer);
    v.helloTimer = null; v.levelTimer = null;
    if (v.selfSource) { try { v.selfSource.disconnect(); } catch (e) {} }
    v.selfSource = null; v.selfAnalyser = null;
    if (v.stream) v.stream.getTracks().forEach(function (track) { track.stop(); });
    v.stream = null;
    v.on = false; v.muted = false; v.speakingSelf = false; v.sid = null; v.note = ''; v.audioBlocked = false;
    duckBGM(false);
    v.uiSig = ''; updateVoiceUI();
  }
  // 測試/除錯用：只回報連線狀態，不含任何牌局資訊
  window.__voiceDebug = function () {
    var v = state.voice;
    return {
      on: v.on, muted: v.muted, speakingSelf: v.speakingSelf,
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
    $('home-cat').innerHTML = catSVG(0, 88, '主人') + catSVG(1, 88, '老婆');
    $('rules-text').innerHTML = RULES_HTML;
    $('quick-row').innerHTML = QUICK.map(function (q) {
      return '<button class="quick-btn">' + esc(q) + '</button>';
    }).join('');
    Array.prototype.forEach.call($('quick-row').children, function (btn) {
      btn.addEventListener('click', function () { ensureAudio(); sendChat(btn.textContent); });
    });
    if (state.nickname) $('nickname').value = state.nickname;
    refreshToggles();
    document.addEventListener('pointerdown', function () { ensureAudio(); unlockSpeech(); }, { once: true });
    document.addEventListener('keydown', function () { unlockSpeech(); }, { once: true });
    if (speechSupported() && window.speechSynthesis.addEventListener)
      window.speechSynthesis.addEventListener('voiceschanged', pickZhVoice);
    $('btn-single').addEventListener('click', startSingle);
    $('btn-host').addEventListener('click', startHost);
    $('btn-join-show').addEventListener('click', function () { $('join-box').classList.toggle('hidden'); });
    $('btn-join').addEventListener('click', function () {
      var inv = parseInvite($('join-link').value);
      if (!inv) { toast('連結看不懂，請貼上完整的邀請連結'); return; }
      startGuest(inv.token, inv.roomCode);
    });
    $('btn-copy-link').addEventListener('click', function () {
      var link = $('invite-link').value;
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () { toast('連結複製好了，傳給大家吧'); });
      else { $('invite-link').select(); document.execCommand('copy'); toast('連結複製好了'); }
    });
    $('btn-start-match').addEventListener('click', hostStartMatch);
    $('btn-leave-lobby').addEventListener('click', leaveToHome);
    $('btn-exit').addEventListener('click', leaveToHome);
    $('btn-autoplay').addEventListener('click', toggleAutoplay);
    $('btn-rules').addEventListener('click', function () { $('rules-overlay').classList.remove('hidden'); });
    $('btn-rules-home').addEventListener('click', function () { $('rules-overlay').classList.remove('hidden'); });
    $('btn-close-rules').addEventListener('click', function () { $('rules-overlay').classList.add('hidden'); });
    ['toggle-music', 'toggle-music-home'].forEach(function (id) { $(id).addEventListener('click', toggleMusic); });
    ['toggle-sfx', 'toggle-sfx-home'].forEach(function (id) { $(id).addEventListener('click', toggleSfx); });
    ['toggle-announce', 'toggle-announce-home'].forEach(function (id) { $(id).addEventListener('click', toggleAnnounce); });
    ['toggle-zoom', 'toggle-zoom-home'].forEach(function (id) { $(id).addEventListener('click', toggleZoom); });
    function openChat() {
      state.chatOpen = true; state.unread = 0;
      $('chat-badge').classList.add('hidden');
      $('btn-float-chat').classList.remove('has-unread');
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
    document.addEventListener('pointerdown', function (e) {
      if (!state.chatOpen) return;
      var t = e.target;
      if (t.closest && (t.closest('#chat-panel') || t.closest('#btn-float-chat') || t.closest('#btn-lobby-chat'))) return;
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
    $('btn-close-chat').addEventListener('click', closeChat);
    // 點玩家頭像/名牌/門前牌/棄牌池 -> 該家資訊；點中央牌池空白/中央風向徽章 -> 四家總覽
    $('game').addEventListener('click', function (e) {
      if (!state.view) return;
      var t = e.target;
      if (!t.closest) return;
      if (t.closest('#hand') || t.closest('#action-bar') || t.closest('#chi-options') ||
          t.closest('#btn-float-chat') || t.closest('.voice-bar') || t.closest('#topbar')) return;
      var seatEl = t.closest('[data-info-seat]');
      if (seatEl) { openPlayerInfo(Number(seatEl.getAttribute('data-info-seat'))); return; }
      if (t.closest('#field') || t.closest('#center-badge')) openPlayerInfo('all');
    });
    $('player-info').addEventListener('click', function (e) {
      var head = e.target.closest ? e.target.closest('[data-info-open]') : null;
      if (head && state.infoSeat === 'all') openPlayerInfo(Number(head.getAttribute('data-info-open')));
    });
    $('btn-close-player-info').addEventListener('click', closePlayerInfo);
    $('btn-player-info-all').addEventListener('click', function () { openPlayerInfo('all'); });
    document.addEventListener('pointerdown', function (e) {
      if (state.infoSeat === null) return;
      var t = e.target;
      if (t.closest && (t.closest('#player-info') || t.closest('[data-info-seat]') ||
          t.closest('#field') || t.closest('#center-badge'))) return;
      closePlayerInfo();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.infoSeat !== null) closePlayerInfo();
    });
    window.__openPlayerInfo = openPlayerInfo; window.__closePlayerInfo = closePlayerInfo;
    ['voice-bar-lobby', 'voice-bar-game'].forEach(function (id) {
      $(id).addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-voice-act]') : null;
        if (!btn) return;
        ensureAudio();
        var act = btn.getAttribute('data-voice-act');
        if (act === 'enable') enableVoice();
        else if (act === 'unblock') { unlockAudioPlayback(); toast('聲音開啟了，應該聽得到了'); }
        else if (act === 'mute') toggleVoiceMute();
        else if (act === 'leave') { stopVoice(true); toast('離開語音了'); }
      });
    });
    window.addEventListener('beforeunload', function () {
      if (state.voice.on) publishVoice({ kind: 'bye' });
    });
    updateVoiceUI();
    // invite link in URL -> guest join screen prefilled
    var params = new URLSearchParams(location.search);
    if (params.get('k')) {
      if (!state.nickname || state.nickname === '主人') $('nickname').value = '老婆';
      $('join-box').classList.remove('hidden');
      $('join-link').value = location.href;
      toast('收到邀請了！確認暱稱後按「加入房間」');
    }
    demoHook(params.get('demo'));
  }
  // scripted states for screenshots / smoke tests: ?demo=game|action|chat|settle
  function demoHook(demo) {
    if (!demo) return;
    function mulberry32(a) {
      return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        var t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      };
    }
    state.mode = 'single'; state.mySeat = 0;
    state.game = new MJ.Game({
      rng: mulberry32(20261219), roundsTotal: 1,
      players: [{ name: '主人', isAI: false }, { name: '阿伯', isAI: true },
                { name: '老婆', isAI: true }, { name: '阿弟', isAI: true }]
    });
    var g = state.game;
    g.startHand();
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
        g.players.map(function (p) { return { name: p.name, isAI: p.isAI }; }),
        { canStart: true, demo: true });
      window.__demoReady = true;
      return;
    }
    if (demo === 'windsettle') {
      // 結算風刻叫法示意：東圈、自己坐東風位（莊家）碰東風自摸，結算顯示「東風東」2 台
      g.dealer = 0; g.prevailingWind = 0; g.dealerStreak = 0;
      g.players[0].melds = [{ type: 'pong', tiles: [27, 27, 27], from: 3, claimed: 27 }];
      g.players[0].hand = [1, 2, 3, 13, 14, 15, 20, 21, 22, 23, 24, 25, 17, 17];
      g.players[0].flowers = [];
      g.current = 0; g.phase = 'discard'; g.drawnTile = 17;
      g.declareSelfHu(0);
      state.view = g.viewFor(0);
      render();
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
    state.view = g.viewFor(0);
    render();
    if (demo === 'info') openPlayerInfo(2);
    if (demo === 'infoall') openPlayerInfo('all');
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
    if (demo !== 'autoplay') {
      appendChat({ seat: 2, name: '老婆', text: '好牌！', ts: Date.now() }, true);
      appendChat({ seat: 1, name: '阿伯', text: '阿娘喂，不要打我啦', ts: Date.now() }, true);
    }
    if (demo === 'chat') { state.chatOpen = true; $('chat-panel').classList.add('open'); }
    window.__demoReady = true;
  }
  document.addEventListener('DOMContentLoaded', init);
})();
