/* 歡樂遊戲館 announcer.js — 語音播報：喊牌、換人、擲骰、試聽（由 app.js 拆出）
   播報文字與速度的規則在 engine.js（announceParts、announceRate…）；這裡負責排隊、
   開口、卡住重唸、開關與設定按鈕。要唸哪一張牌由 app.js 的 observeView 決定。
   app.js 啟動時呼叫 MJAnnouncer.init(state, { refreshToggles, onChange })，
   播報狀態一變就呼叫 onChange。要在 engine.js、sound.js 之後、app.js 之前載入。 */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MJ = root.MJ, ensureAudio = root.MJSound.ensureAudio;
  var state = null, refreshToggles = null, notifyAnnouncerChanged = null;
  function init(s, h) {
    state = s; refreshToggles = h.refreshToggles; notifyAnnouncerChanged = h.onChange;
  }

  /* ---------------- 語音播報：喊牌＋換人提示 (speechSynthesis) ---------------- */
  var ann = {
    unlocked: false, speaking: false, speakStartedAt: 0, queue: [], pending: [],
    voice: null,
    utteranceSeq: 0, currentId: 0, watchdogTimer: null, resumeTimer: null, resumeCount: 0,
    partTimer: null, currentItem: null, itemStartedAt: 0,
    diceScheduled: false, diceTimer: null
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
      if (!voices.length) return; // 語音清單還沒載入，等 voiceschanged 再選
      // 每次都重選最好的：清單晚到時 zh-TW 可能後來才出現，要換過去
      ann.voice = voices.filter(function (v) { return /^zh[-_]TW/i.test(v.lang); })[0] ||
        voices.filter(function (v) { return /^zh[-_](Hant|HK)/i.test(v.lang); })[0] ||
        voices.filter(function (v) { return /^zh/i.test(v.lang); })[0] || null;
    } catch (e) { ann.voice = null; }
  }
  function announceEnabled(kind) {
    return kind === 'turn' ? state.turnAnnounceOn : state.announceOn;
  }
  function anyAnnounceOn() { return state.announceOn || state.turnAnnounceOn; }
  function speechSupported() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance === 'function';
  }
  function resumeSpeech() {
    if (!speechSupported()) return;
    try {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    } catch (e) {}
  }
  // Chrome 已知 bug：speechSynthesis 會自己進入 paused 或無聲卡住，
  // 定期 resume 喚醒；同時偵測「我們以為在唸、瀏覽器卻沒在唸」的卡死。
  function startSpeechKeepAlive() {
    if (ann.resumeTimer || !speechSupported()) return;
    ann.resumeTimer = setInterval(function () {
      if (!announcerBusy()) return;
      ann.resumeCount++;
      resumeSpeech();
      var synth = window.speechSynthesis;
      if (ann.speaking && !synth.speaking && !synth.pending &&
          Date.now() - ann.speakStartedAt > 1200) {
        // onend 遺失：當作唸完了，播下一句，不要卡死佇列
        ann.currentId = ++ann.utteranceSeq;
        ann.speaking = false; ann.currentItem = null;
        clearTimeout(ann.watchdogTimer);
        var next = nextAnnounceItem();
        if (next) speakNow(next); else notifyAnnouncerChanged();
      }
    }, 4000);
  }
  // 取下一句來唸：塞車時自動換成短句（弟弟五萬），每一張都還是會唸到
  function nextAnnounceItem() {
    var item = ann.queue.shift();
    return item ? MJ.announceForPlay(item, ann.queue, Date.now()) : null;
  }
  // 這支手機還有幾句喊牌沒唸完；沒開語音／未解鎖算 0，不會讓大家等
  function announcerBehind() {
    if (!ann.unlocked || !speechSupported() || !state.announceOn) return 0;
    return MJ.announceBehind(ann.currentItem, ann.queue);
  }
  function speakNow(item, isRetry, partIdx) {
    // 瞇牌心跳期間所有播報都不開口（-70）：排隊下一句、失敗重播、
    // 名稱與動作間隔等任何路徑走到這裡都直接丟掉，不排隊等瞇完再唸
    // 過期內容；播報一開口 iPhone 就把遊戲音效壓下去，心跳會聽不到。
    if (state.peek.active) {
      ann.speaking = false; ann.currentItem = null;
      clearTimeout(ann.watchdogTimer); clearTimeout(ann.partTimer);
      notifyAnnouncerChanged();
      return;
    }
    partIdx = partIdx || 0;
    var part = item.parts ? item.parts[partIdx] : null;
    if (item.parts && !part) { ann.speaking = false; ann.currentItem = null; var nx = nextAnnounceItem(); if (nx) speakNow(nx); else notifyAnnouncerChanged(); return; }
    var id = ++ann.utteranceSeq;
    ann.currentId = id;
    ann.speaking = true; ann.speakStartedAt = Date.now();
    ann.currentItem = item;
    if (partIdx === 0 && !isRetry) ann.itemStartedAt = Date.now();
    var u;
    try { u = new window.SpeechSynthesisUtterance(part ? part.text : item.text); }
    catch (e) { ann.speaking = false; ann.currentItem = null; notifyAnnouncerChanged(); return; }
    u.lang = 'zh-TW'; u.rate = (part && part.rate) || item.rate || 1.15; u.pitch = 1; u.volume = 1;
    pickZhVoice();
    if (ann.voice) { try { u.voice = ann.voice; } catch (e) { ann.voice = null; } }
    var finish = function () {
      if (ann.currentId !== id) return; // 已被取消/取代，舊事件不理
      clearTimeout(ann.watchdogTimer);
      // 名稱加動作：唸完名字間隔 0.3 秒再唸動作（delayBeforeMs）
      if (item.parts && partIdx + 1 < item.parts.length) {
        var delay = item.parts[partIdx + 1].delayBeforeMs || 0;
        ann.speaking = true; ann.speakStartedAt = Date.now();
        clearTimeout(ann.partTimer);
        ann.partTimer = setTimeout(function () {
          if (ann.currentId === id) speakNow(item, false, partIdx + 1);
        }, delay);
        return;
      }
      ann.speaking = false; ann.currentItem = null;
      var next = nextAnnounceItem();
      if (next) speakNow(next); else notifyAnnouncerChanged();
    };
    var retryOrFinish = function () {
      if (ann.currentId !== id) return;
      clearTimeout(ann.watchdogTimer);
      ann.speaking = false;
      try { window.speechSynthesis.cancel(); } catch (e) {}
      resumeSpeech();
      if (!isRetry && (item.forcePreview || announceEnabled(item.kind))) {
        setTimeout(function () {
          if (state.peek.active) { ann.currentItem = null; notifyAnnouncerChanged(); return; } // 瞇牌中重播也丟掉
          if ((item.forcePreview || announceEnabled(item.kind)) && !ann.speaking) speakNow(item, true, partIdx);
          else if (item.forcePreview || announceEnabled(item.kind)) ann.queue.unshift(item); // 重播排最前，不可覆寫佇列把其他播報弄丟
        }, 150);
      } else {
        ann.currentItem = null;
        var next = nextAnnounceItem();
        if (next) speakNow(next); else notifyAnnouncerChanged();
      }
      notifyAnnouncerChanged();
    };
    u.onend = finish;
    u.onerror = function (ev) {
      var err = ev && ev.error;
      if (MJ.speechShouldRetry(err, isRetry)) retryOrFinish();
      else finish();
    };
    // 看門狗：超過預估時間還沒唸完 = 卡住，cancel 後重播一次
    clearTimeout(ann.watchdogTimer);
    ann.watchdogTimer = setTimeout(function () {
      if (ann.currentId === id && ann.speaking) retryOrFinish();
    }, MJ.speechWatchdogMs(part ? part.text : item.text, (part && part.rate) || item.rate));
    resumeSpeech();
    try { window.speechSynthesis.speak(u); } catch (e) { retryOrFinish(); }
    notifyAnnouncerChanged();
  }
  // 播報依序排隊唸完：不打斷正在唸的，唸完一句才唸下一句。
  // 智慧合併（20261219-60）：換人提示還排隊未唸、同一個人已打牌，
  // 喊牌取代換人提示只唸一句；喊牌永遠不丟，只丟過期換人提示。
  // meta 帶座位/名字讓佇列認得出同一個人（換你打牌也算自己）。
  function speak(text, kind, parts, forcePreview, meta) {
    // 瞇牌心跳 2.5 秒期間所有播報都不唸（-70，取代 -66 只擋換你打牌）：
    // 播報一開口 iPhone 就把遊戲音效壓下去蓋掉心跳（沒開播報的家人
    // 聽得到、開播報的聽不到）。換人/喊牌/打牌全部直接丟掉不排隊，
    // 瞇完也不補唸過期內容。語音通話不受影響。
    if (state.peek.active) return;
    if ((!forcePreview && !announceEnabled(kind)) || !speechSupported()) return;
    var item = { text: text, kind: kind,
      rate: MJ.announceRate(kind === 'tile' ? 1.5 : 1.25, state.announceSpeed),
      parts: parts || null, forcePreview: !!forcePreview, queuedAt: Date.now(),
      seat: meta && meta.seat != null ? meta.seat : null,
      name: meta && meta.name ? meta.name : null,
      action: meta && meta.action ? meta.action : null };
    if (!ann.unlocked) { ann.pending = MJ.announceQueuePush(ann.pending, item); return; }
    startSpeechKeepAlive();
    if (!ann.speaking && !ann.queue.length && !ann.currentItem) { speakNow(item); return; }
    ann.queue = MJ.announceQueuePush(ann.queue, item);
    notifyAnnouncerChanged();
  }
  // 本機播報是否還沒講完：正在唸、名稱與動作間隔、重播等待、佇列與
  // 已排定的擲骰播報都算忙；未解鎖 pending 不算（不會播，不能卡住牌局）。
  function announcerBusy() {
    return !!(ann.unlocked && speechSupported() &&
      (ann.speaking || ann.currentItem || ann.queue.length || ann.diceScheduled));
  }
  // 播報還要多久唸完（估計）：只供除錯顯示，不再拿來擋下一個動作；
  // 是否放行只看房主設定的打完停頓秒數（20261219-57）。
  function announcerRemainingMs() {
    if (!announcerBusy()) return 0;
    var total = 0;
    if (ann.diceScheduled) total += 1800;
    if (ann.currentItem) {
      var est = MJ.announceEstimateMs(ann.currentItem);
      var elapsed = Date.now() - (ann.itemStartedAt || ann.speakStartedAt);
      total += Math.max(0, est - elapsed);
      if (total === 0) total += 300; // 估計到了但還在唸，繼續等真正結束
    }
    ann.queue.forEach(function (q) { total += MJ.announceEstimateMs(q); });
    return total;
  }
  function stopSpeech() {
    ann.queue = []; ann.pending = []; ann.speaking = false; ann.currentItem = null;
    ann.diceScheduled = false; clearTimeout(ann.diceTimer); ann.diceTimer = null;
    ann.currentId = ++ann.utteranceSeq;
    clearTimeout(ann.watchdogTimer); clearTimeout(ann.partTimer);
    if (speechSupported()) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    notifyAnnouncerChanged();
  }
  function stopSpeechKind(kind) {
    if (kind === 'turn') { ann.diceScheduled = false; clearTimeout(ann.diceTimer); ann.diceTimer = null; }
    ann.queue = ann.queue.filter(function (q) { return q.kind !== kind; });
    ann.pending = ann.pending.filter(function (q) { return q.kind !== kind; });
    if (ann.currentItem && ann.currentItem.kind === kind) {
      ann.speaking = false; ann.currentItem = null;
      ann.currentId = ++ann.utteranceSeq;
      clearTimeout(ann.watchdogTimer); clearTimeout(ann.partTimer);
      if (speechSupported()) { try { window.speechSynthesis.cancel(); } catch (e) {} }
      var next = nextAnnounceItem();
      if (next) speakNow(next);
    }
    notifyAnnouncerChanged();
  }

  function unlockSpeech() {
    pickZhVoice();
    startSpeechKeepAlive();
    if (ann.unlocked) { resumeSpeech(); return; }
    ann.unlocked = true;
    // 在使用者手勢當下真的唸一句（靜音）解鎖，iOS/Chrome 之後才肯播；
    // 只設旗標不唸，第一次播報常被擋或無聲卡住。
    // 使用者關閉播報就不播（連靜音解鎖也不做），開關由使用者決定。
    if (speechSupported() && anyAnnounceOn()) {
      try {
        var u = new window.SpeechSynthesisUtterance(' ');
        u.volume = 0; u.rate = 2;
        window.speechSynthesis.speak(u);
        resumeSpeech();
      } catch (e) {}
    }
    var p = ann.pending; ann.pending = [];
    p.forEach(function (item) { speak(item.text, item.kind, item.parts, item.forcePreview); });
    notifyAnnouncerChanged();
  }
  function toggleAnnounce() {
    state.announceOn = !state.announceOn;
    localStorage.setItem('catmj-announce', state.announceOn ? '1' : '0');
    ensureAudio(); unlockSpeech(); refreshToggles();
    if (state.announceOn) {
      stopSpeechKind('tile'); resumeSpeech();
      speak('喊話打牌播報開啟', 'tile');
    } else stopSpeechKind('tile');
  }
  function toggleTurnAnnounce() {
    state.turnAnnounceOn = !state.turnAnnounceOn;
    localStorage.setItem('catmj-announce-turn', state.turnAnnounceOn ? '1' : '0');
    ensureAudio(); unlockSpeech(); refreshToggles();
    if (state.turnAnnounceOn) {
      stopSpeechKind('turn'); resumeSpeech();
      speak('換誰打牌播報開啟', 'turn');
    } else stopSpeechKind('turn');
  }
  // 依播報方式播報一個動作：name 名稱加動作（名字…間隔0.3秒…動作）/ tile 只喊牌名
  function speakAction(name, action, tileId, seat) {
    var tileName = tileId != null ? spokenTileName(tileId) : '';
    var parts = MJ.announceParts(state.announceStyle, name, action, tileName, state.announceSpeed);
    speak(parts.map(function (p) { return p.text; }).join(' '), 'tile', parts, false,
      { seat: seat, name: name, action: action });
  }
  function refreshAnnounceStyle() {
    [['announce-style-name', 'name'], ['announce-style-tile', 'tile'],
     ['announce-style-name-hall', 'name'], ['announce-style-tile-hall', 'tile']].forEach(function (x) {
      var el = $(x[0]); if (!el) return;
      var on = state.announceStyle === x[1];
      el.classList.toggle('selected', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function setAnnounceStyle(style) {
    state.announceStyle = MJ.normalizeAnnounceStyle(style);
    localStorage.setItem('catmj-announce-style', state.announceStyle);
    refreshAnnounceStyle();
    ensureAudio(); unlockSpeech();
    if (state.announceOn) { stopSpeech(); speakAction('老媽', '打', 20); } // 試聽：老媽…打三條 / 三條
  }
  function refreshAnnounceSpeed() {
    [['announce-speed-xslow', 'xslow'], ['announce-speed-slow', 'slow'], ['announce-speed-medium', 'medium'],
     ['announce-speed-fast', 'fast'], ['announce-speed-xfast', 'xfast'],
     ['announce-speed-xslow-hall', 'xslow'], ['announce-speed-slow-hall', 'slow'],
     ['announce-speed-medium-hall', 'medium'], ['announce-speed-fast-hall', 'fast'],
     ['announce-speed-xfast-hall', 'xfast']]
      .forEach(function (x) {
        var el = $(x[0]); if (!el) return;
        var on = state.announceSpeed === x[1];
        el.classList.toggle('selected', on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
  }
  function setAnnounceSpeed(speed) {
    state.announceSpeed = MJ.normalizeAnnounceSpeed(speed);
    localStorage.setItem('catmj-announce-speed', state.announceSpeed);
    refreshAnnounceSpeed();
    ensureAudio(); unlockSpeech();
    // 試聽兩句代表句（換人＋名稱加動作），點了就唸，不受兩個播報開關影響；
    // 只喊牌名時第二句照該方式唸「三條」。
    stopSpeech();
    speak('換弟弟打牌', 'turn', null, true);
    var parts = MJ.announceParts(state.announceStyle, '弟弟', '打', '三條', state.announceSpeed);
    speak(parts.map(function (p) { return p.text; }).join(' '), 'tile', parts, true);
  }
  // 瞇牌開始：播報全部停掉（app.js 開始瞇牌時呼叫）
  function suppressAnnounceForPeek() {
    ann.queue = []; ann.pending = [];
    ann.diceScheduled = false; clearTimeout(ann.diceTimer); ann.diceTimer = null;
    ann.speaking = false; ann.currentItem = null;
    ann.currentId = ++ann.utteranceSeq;
    clearTimeout(ann.watchdogTimer); clearTimeout(ann.partTimer);
    if (speechSupported()) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    notifyAnnouncerChanged();
  }
  // 測試/除錯掛鉤
  window.__speechTest = function (text) { unlockSpeech(); speak(text || '三萬', 'tile'); };
  // 測試掛鉤：模擬換人播報進佇列、看佇列內容（驗證瞇牌全播報抑制與合併不壞）
  window.__turnAnnounceTest = function (seat, name) {
    unlockSpeech();
    speak(seat === state.mySeat ? '換你打牌' : '換' + (name || '媽媽') + '打牌',
      'turn', null, false, { seat: seat, name: name || null });
  };
  window.__announceQueueDebug = function () {
    return { current: ann.currentItem ? ann.currentItem.text : null,
      queue: ann.queue.map(function (q) { return q.text; }),
      pending: ann.pending.map(function (q) { return q.text; }) };
  };
  window.__speechActionTest = function (name, action, tileId) {
    unlockSpeech(); speakAction(name, action, tileId);
  };
  /* ---------- 給 app.js 用的小功能 ---------- */
  function keepAliveOn() { return !!ann.resumeTimer; }
  function stopKeepAlive() {
    if (ann.resumeTimer) { clearInterval(ann.resumeTimer); ann.resumeTimer = null; }
  }
  function clearForBackground() {
    ann.queue = []; ann.speaking = false; ann.currentItem = null;
    clearTimeout(ann.watchdogTimer);
  }
  // 結算了：排隊中的換人提示過期，不唸
  function dropTurnQueue() {
    ann.queue = ann.queue.filter(function (q) { return q.kind !== 'turn'; });
    notifyAnnouncerChanged();
  }
  // 擲骰：等骰子定格（run 會更新畫面並唸點數），這段時間算播報忙碌
  function scheduleDice(run, ms) {
    ann.diceScheduled = !!(state.turnAnnounceOn && speechSupported() && ann.unlocked);
    clearTimeout(ann.diceTimer);
    ann.diceTimer = setTimeout(function () {
      ann.diceScheduled = false; ann.diceTimer = null;
      run();
      notifyAnnouncerChanged();
    }, ms);
    notifyAnnouncerChanged();
  }
  function watchVoices() {
    pickZhVoice();
    if (window.speechSynthesis.addEventListener)
      window.speechSynthesis.addEventListener('voiceschanged', pickZhVoice);
    else window.speechSynthesis.onvoiceschanged = pickZhVoice;
  }
  function debug() {
    return {
      unlocked: ann.unlocked, speaking: ann.speaking, queue: ann.queue.length,
      currentText: ann.currentItem ? ann.currentItem.text : null,
      queueTexts: ann.queue.map(function (q) { return q.text; }),
      remainingMs: announcerRemainingMs(), busy: announcerBusy(),
      voice: ann.voice ? (ann.voice.lang + ' ' + ann.voice.name) : null,
      resumeCount: ann.resumeCount, style: state.announceStyle, speed: state.announceSpeed,
      turnOn: state.turnAnnounceOn, shoutOn: state.announceOn,
      synthSpeaking: speechSupported() ? !!window.speechSynthesis.speaking : null,
      synthPaused: speechSupported() ? !!window.speechSynthesis.paused : null
    };
  }

  root.MJAnnouncer = {
    init: init, spokenTileName: spokenTileName,
    speechSupported: speechSupported,
    startSpeechKeepAlive: startSpeechKeepAlive,
    announcerBusy: announcerBusy,
    announcerBehind: announcerBehind,
    announcerRemainingMs: announcerRemainingMs,
    speak: speak,
    speakAction: speakAction,
    stopSpeech: stopSpeech,
    unlockSpeech: unlockSpeech,
    suppressAnnounceForPeek: suppressAnnounceForPeek,
    toggleAnnounce: toggleAnnounce,
    toggleTurnAnnounce: toggleTurnAnnounce,
    refreshAnnounceStyle: refreshAnnounceStyle,
    setAnnounceStyle: setAnnounceStyle,
    refreshAnnounceSpeed: refreshAnnounceSpeed,
    setAnnounceSpeed: setAnnounceSpeed,
    keepAliveOn: keepAliveOn,
    stopKeepAlive: stopKeepAlive,
    clearForBackground: clearForBackground,
    dropTurnQueue: dropTurnQueue,
    scheduleDice: scheduleDice,
    watchVoices: watchVoices,
    debug: debug
  };
})(window);
