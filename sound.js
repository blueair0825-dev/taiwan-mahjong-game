/* 歡樂遊戲館 sound.js — 音樂、音效、聲音狀態（由 app.js 拆出）
   只管「遊戲聲音」；喊牌播報與語音通話不在這裡。
   app.js 啟動時呼叫 MJSound.init(state, { toast, refreshToggles })，其他檔案只用最下面列出的功能。 */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var state = null, hooks = null, paused = false; // paused：遊戲縮到背景，省電中
  function init(s, h) { state = s; hooks = h; }

  /* ---------------- audio: happy BGM + cute SFX (WebAudio synth) ---------------- */
  var AC = null, masterGain = null, musicGain = null, heartbeatBus = null, bgmTimer = null, bgmStep = 0, nextNoteTime = 0;
  var MUSIC_GAIN = 0.28, MUSIC_DUCK_GAIN = 0.06, bgmDucked = false, heartbeatDuckUntil = 0;
  var audioStatusOverride = '';
  function audioStateText() {
    if (!AC) return '聲音：點「測試聲音」確認聽不聽得到';
    if (AC.state === 'running')
      return '聲音已開啟（音樂' + (state.musicOn ? '開' : '關') + '、音效' + (state.sfxOn ? '開' : '關') + '）';
    return '聲音被瀏覽器擋住了，請點「測試聲音」開啟';
  }
  function updateAudioStatus(text) {
    if (text != null) audioStatusOverride = text;
    var el = $('audio-status'); if (!el) return;
    var now = audioStatusOverride || audioStateText();
    if (el.textContent !== now) el.textContent = now; // 每次點按都會來，一樣就不要動畫面
    el.classList.toggle('audio-ok', !!(AC && AC.state === 'running'));
  }
  var hushed = false;
  function hushMusic(on) { hushed = !!on; restoreMusicGain(); } // 錄音、重聽時音樂先停
  function restoreMusicGain() {
    if (!AC || !musicGain) return;
    if (masterGain) masterGain.gain.value = 0.95;
    // 瞇牌心跳期間的壓低排程不要被一般點按取消；時間過了就恢復。
    if (AC.currentTime < heartbeatDuckUntil) return;
    var target = hushed ? 0 : bgmDucked ? MUSIC_DUCK_GAIN : MUSIC_GAIN;
    try {
      musicGain.gain.cancelScheduledValues(AC.currentTime);
      musicGain.gain.setValueAtTime(target, AC.currentTime);
    } catch (e) { musicGain.gain.value = target; }
  }
  function resumeAudio() {
    if (!AC) return Promise.resolve(false);
    restoreMusicGain();
    if (AC.state === 'running') {
      if (state.musicOn) startBGM();
      updateAudioStatus();
      return Promise.resolve(true);
    }
    // iOS 會出現 suspended / interrupted；兩種都要 resume，不能只處理 suspended。
    var result;
    try { result = AC.resume(); } catch (e) { result = null; }
    return Promise.resolve(result).then(function () {
      restoreMusicGain();
      if (AC && AC.state === 'running' && state.musicOn) startBGM(true);
      updateAudioStatus();
      return !!(AC && AC.state === 'running');
    }).catch(function () { updateAudioStatus(); return false; });
  }
  var audioRebuilds = 0;
  function createAudioContext() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    AC = new Ctx();
    masterGain = AC.createGain(); masterGain.gain.value = 0.95; masterGain.connect(AC.destination);
    musicGain = AC.createGain(); musicGain.gain.value = bgmDucked ? MUSIC_DUCK_GAIN : MUSIC_GAIN;
    musicGain.connect(masterGain);
    heartbeatBus = null; heartbeatDuckUntil = 0; nextNoteTime = 0;
    var ctx = AC;
    if (AC.addEventListener) AC.addEventListener('statechange', function () {
      if (AC !== ctx) return; // 舊 context 的事件不要干擾新的
      if (AC.state === 'running') { restoreMusicGain(); if (state.musicOn) startBGM(true); }
      updateAudioStatus();
    });
    return true;
  }
  function rebuildAudioContext() {
    // iOS 上 context 可能卡在 interrupted/suspended 且 resume() 永遠不成功
    // （開麥通話、切背景後常見），整個 WebAudio 就全死。手勢當下直接關掉重建，
    // 新 context 在手勢內建立＋resume，最有機會真的出聲。
    var old = AC;
    AC = null; masterGain = null; musicGain = null; heartbeatBus = null;
    stopBGM();
    if (old && old.close) { try { old.close(); } catch (e) {} }
    audioRebuilds++;
    return createAudioContext();
  }
  var rebuiltAt = 0;
  function ensureAudio(forceRebuildIfStuck) {
    setAudioSessionType();
    if (AC && AC.state !== 'running' && AC.state !== 'closed' &&
        state.voice && state.voice.on) {
      // 語音期間不重建 AudioContext（analyser 掛在上面，重建會擾動通話），只 resume
    } else if (AC && AC.state !== 'running' &&
        (forceRebuildIfStuck || AC.state === 'interrupted' || AC.state === 'closed') &&
        (forceRebuildIfStuck === 'now' || Date.now() - rebuiltAt > 8000)) { // 重建很慢，救不回來時不要每點一下就重建一次
      rebuiltAt = Date.now();
      try { rebuildAudioContext(); } catch (e) { AC = null; }
    }
    if (AC) { startAudioWatchdog(); return resumeAudio(); }
    try {
      if (!createAudioContext()) {
        updateAudioStatus('這個瀏覽器不支援遊戲聲音，請換 Chrome 或 Safari 試試');
        return Promise.resolve(false);
      }
      startAudioWatchdog();
      return resumeAudio();
    } catch (e) {
      AC = null; masterGain = null; musicGain = null;
      updateAudioStatus('聲音開啟失敗，請點「測試聲音」再試一次');
      return Promise.resolve(false);
    }
  }
  var lastTestSound = null;
  function playConfirmSound() {
    if (!AC) return;
    // 同步排程（呼叫端在手勢當下呼叫）：iOS 需要在手勢內建立/喚醒並播放，
    // 排在 resume() 的 .then 之後可能失去手勢授權而沒聲。
    // 直達 destination 繞過 masterGain，排除 gain 被壓低的因素；音量加大。
    var dest = AC.createGain(); dest.gain.value = 0.9; dest.connect(AC.destination);
    var t = AC.currentTime + 0.02;
    // 明顯叮咚：高音叮＋低音咚，各疊泛音，手機喇叭聽得清楚
    [[1046, 0], [784, 0.22]].forEach(function (n) {
      tone(n[0], t + n[1], 0.38, 'sine', 0.65, dest);
      tone(n[0] * 2, t + n[1], 0.25, 'sine', 0.22, dest);
    });
    lastTestSound = { at: Date.now(), state: AC.state, currentTime: AC.currentTime };
  }
  function testSound() {
    audioStatusOverride = '';
    var p = ensureAudio('now'); // 手勢當下同步建立/resume；舊 context 卡住就直接重建
    if (!AC) {
      updateAudioStatus('聲音開啟失敗：這個瀏覽器不支援遊戲聲音，請換 Chrome 或 Safari 試試');
      return;
    }
    // 不等 resume 的 Promise：立刻在手勢內排叮咚聲（context 若還 suspended，
    // currentTime 凍結，resume 成功後會馬上播出來）。
    restoreMusicGain();
    playConfirmSound(); // 不受音樂/音效開關影響，專門確認裝置聽不聽得到
    p.then(function (running) {
      if (!running || !AC) {
        updateAudioStatus('聲音還沒開啟（狀態：' + (AC ? AC.state : '無') +
          '）：請再點一次「測試聲音」，並確認手機媒體音量有開');
        return;
      }
      if (state.musicOn) startBGM(true);
      updateAudioStatus('聲音已開啟：有聽到叮咚聲就正常。沒聽到請檢查 iPhone 側邊靜音開關與媒體音量' +
        (!state.musicOn || !state.sfxOn ? '；另外目前' + (!state.musicOn ? '音樂' : '') +
          (!state.musicOn && !state.sfxOn ? '和' : '') + (!state.sfxOn ? '音效' : '') + '是關的' : ''));
      hooks.toast('有聽到叮咚聲嗎？沒聽到請檢查靜音開關和媒體音量');
    });
  }
  var audioWatchdogTimer = null, lastAudioSessionType = null;
  function setAudioSessionType() {
    // iOS Safari 17+：語音通話時要 play-and-record，離開語音切回 auto，
    // 不然 WebAudio 可能被系統留在通話音訊路徑、變得很小聲或被中斷。
    try {
      if (navigator.audioSession)
        // 注意：'playback' 在 iPhone 會受側邊靜音開關影響，靜音開著就完全沒聲
        // （語音通話 play-and-record 不受影響，所以會變成聊天有聲、遊戲沒聲）。
        // 非通話時用 'auto' 交給系統，不要用 'playback'。
        var wantType = (state.voice && state.voice.on) ? 'play-and-record' : 'auto';
        if (wantType !== lastAudioSessionType) { // 只在改變時設定，每次點按重設會擾動通話音訊
          navigator.audioSession.type = wantType;
          lastAudioSessionType = wantType;
        }
    } catch (e) {}
  }
  function audioWatchdogTick() {
    if (!AC || paused) return;
    // 語音通話（getUserMedia）可能讓 context 變 interrupted/suspended，
    // ducking 也可能卡住沒恢復：定期檢查並修復，不等使用者開關開關。
    if (AC.state !== 'running') { resumeAudio(); return; }
    restoreMusicGain();
    if (state.musicOn && !bgmTimer) startBGM(true);
    else if (state.musicOn) scheduleBGM();
  }
  function startAudioWatchdog() {
    if (audioWatchdogTimer) return;
    audioWatchdogTimer = setInterval(audioWatchdogTick, 2000);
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
  function scheduleBGM() {
    if (!AC || !state.musicOn || AC.state !== 'running' || paused) return;
    if (state.screen === 'hall' || state.screen === 'entry' || state.screen === 'avalon' || state.screen === 'bang' || state.screen === 'camel' || state.screen === 'richman') { nextNoteTime = 0; return; } // 大廳不播音樂；阿瓦隆、砰砰大作戰、駱駝大賽、地產大亨有自己的配樂，原生 BGM 停掉免得疊在一起
    var spb = 60 / 132 / 2;
    // 關音樂、切背景或 context suspended 後 nextNoteTime 會過期；
    // 舊版 while 會一次排入大量過期音符，造成爆音、卡頓甚至之後沒聲。
    if (!nextNoteTime || nextNoteTime < AC.currentTime + 0.03 || nextNoteTime > AC.currentTime + 1) {
      nextNoteTime = AC.currentTime + 0.06;
    }
    var guard = 0;
    while (nextNoteTime < AC.currentTime + 0.35 && guard++ < 8) {
      var m = MEL[bgmStep % 64], b = BASS[bgmStep % 64];
      if (m) tone(m, nextNoteTime, spb * 1.7, 'triangle', 0.5, musicGain);
      if (b) tone(b, nextNoteTime, spb * 1.8, 'sine', 0.65, musicGain);
      if (bgmStep % 2 === 0) tone(1568, nextNoteTime, 0.05, 'sine', 0.08, musicGain);
      nextNoteTime += spb; bgmStep++;
    }
  }
  function startBGM(resetSchedule) {
    if (!AC || !state.musicOn) return;
    restoreMusicGain();
    if (resetSchedule || !bgmTimer) nextNoteTime = AC.currentTime + 0.06;
    if (!bgmTimer) bgmTimer = setInterval(scheduleBGM, 120);
    scheduleBGM();
  }
  function stopBGM() {
    if (bgmTimer) clearInterval(bgmTimer);
    bgmTimer = null; nextNoteTime = 0;
  }

  var HEARTBEAT_BOOST = 1.4; // 心跳整體加大倍率（實際約比原本 J 大 2dB）
  // 柔和削峰：0.7 以下完全不變，以上慢慢收、最高到 1（輸入先除以 2，所以可吃到 2 倍）
  function heartbeatSoftCurve() {
    var n = 2049, c = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = (i / (n - 1) * 2 - 1) * 2, a = Math.abs(x);
      c[i] = a <= 0.7 ? x : (x < 0 ? -1 : 1) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
    }
    return c;
  }
  // 心跳 J 排程（純計算，測試可直接驗證恆定節奏與漸強）
  function heartbeatSchedule() {
    var pairs = 7, period = 0.4, gap = 0.13, baseVol = 1.35 / 2.2, freq = 64;
    var out = [];
    for (var j = 0; j < pairs; j++) {
      var swell = 0.55 + 1.45 * Math.pow(j / (pairs - 1), 1.3);
      out.push({ at: j * period, vol: baseVol * swell * 1.55, freq: freq,
        decay: 0.16, attack: 0.005, noise: 0.3, accent: true });
      out.push({ at: j * period + gap, vol: baseVol * swell * 0.55,
        freq: freq * 1.18, decay: 0.14, attack: 0.008, noise: 0.15, accent: false });
    }
    return out;
  }
  window.__heartbeatDebug = function () { return heartbeatSchedule(); };
  var sfxLog = [];
  window.__sfxDebug = function () { return sfxLog.slice(); };
  function sfx(kind) {
    sfxLog.push(kind); if (sfxLog.length > 80) sfxLog.shift();
    if (!state.sfxOn) return;
    // 第一次出聲不要丟掉：手勢內建立/重建後照樣排程，
    // context 還 suspended 時 currentTime 凍結，resume 成功立刻播出。
    if (!AC) ensureAudio(true);
    if (!AC) return;
    if (AC.state !== 'running') ensureAudio(true);
    var t = AC.currentTime + 0.02;
    if (kind === 'discard') { tone(880, t, 0.09, 'sine', 0.25); tone(1320, t + 0.03, 0.08, 'sine', 0.15); }
    else if (kind === 'draw') tone(1046, t, 0.08, 'sine', 0.14);
    else if (kind === 'pong' || kind === 'chi') { tone(784, t, 0.12, 'triangle', 0.3); tone(1046, t + 0.08, 0.14, 'triangle', 0.3); }
    else if (kind === 'kong') { [659, 784, 1046].forEach(function (f, i) { tone(f, t + i * 0.07, 0.16, 'triangle', 0.3); }); }
    else if (kind === 'hu') { [523, 659, 784, 1046, 1318].forEach(function (f, i) { tone(f, t + i * 0.1, 0.3, 'triangle', 0.32); }); }
    else if (kind === 'firework') {
      tone(90, t, 0.22, 'sine', 0.42); tone(1568, t + 0.03, 0.16, 'triangle', 0.18);
      tone(2093, t + 0.09, 0.2, 'sine', 0.14);
    }
    else if (kind === 'chat') tone(1568, t, 0.07, 'sine', 0.1);
    else if (kind === 'turn') { tone(1046, t, 0.12, 'triangle', 0.3); tone(1568, t + 0.1, 0.16, 'triangle', 0.3); }
    else if (kind === 'turn-mine') { [1046, 1318, 1568].forEach(function (f, i) { tone(f, t + i * 0.09, 0.16, 'triangle', 0.34); }); }
    else if (kind === 'click') tone(1175, t, 0.07, 'sine', 0.24);
    else if (kind === 'b2-select') tone(1568, t, 0.06, 'sine', 0.22);
    else if (kind === 'b2-deselect') tone(988, t, 0.06, 'sine', 0.18);
    else if (kind === 'b2-pass') { tone(659, t, 0.1, 'triangle', 0.22); tone(494, t + 0.08, 0.12, 'triangle', 0.2); }
    else if (kind === 'b2-deal') { for (var di = 0; di < 6; di++) tone(900 + di * 90, t + di * 0.05, 0.05, 'triangle', 0.16); }
    else if (kind === 'b2-warn-one') { [1318, 1318, 1568].forEach(function (f, i) { tone(f, t + i * 0.13, 0.14, 'square', 0.16); }); }
    else if (kind.indexOf('b2-play-') === 0) {
      // 出牌依牌型遞增爆發：單張<對子<順子<同花<葫蘆<鐵支<同花順
      var tier = { single: 0, pair: 1, trip: 2, straight: 2, flush: 3, fullhouse: 4, four: 5, straightflush: 6 }[kind.slice(8)] || 0;
      tone(700 + tier * 70, t, 0.09, 'triangle', 0.3);
      tone(1050 + tier * 90, t + 0.04, 0.1, 'sine', 0.24);
      for (var bi = 0; bi < tier; bi++)
        tone(784 * Math.pow(1.122, bi + 1), t + 0.07 + bi * 0.06, 0.16, 'triangle', 0.26);
      if (tier >= 5) tone(90, t, 0.3, 'sine', 0.5);
    }
    else if (kind === 'b2-win') { [523, 659, 784, 1046, 1318, 1568].forEach(function (f, i) { tone(f, t + i * 0.11, 0.34, 'triangle', 0.34); }); }
    else if (kind === 'b2-lose') { [659, 587, 494, 392].forEach(function (f, i) { tone(f, t + i * 0.16, 0.3, 'triangle', 0.26); }); }
    // 小朋友下樓梯
    else if (kind === 'st-land') tone(520, t, 0.06, 'triangle', 0.2);
    else if (kind === 'st-spring') { tone(440, t, 0.1, 'sine', 0.26); tone(880, t + 0.07, 0.14, 'sine', 0.26); }
    else if (kind === 'st-flip') { tone(494, t, 0.07, 'triangle', 0.2); tone(330, t + 0.06, 0.1, 'triangle', 0.2); }
    else if (kind === 'st-bump') tone(196, t, 0.08, 'triangle', 0.3);
    else if (kind === 'st-ten') { tone(784, t, 0.1, 'sine', 0.26); tone(1046, t + 0.09, 0.18, 'sine', 0.26); }
    else if (kind === 'st-tick') tone(660, t, 0.1, 'triangle', 0.3);
    else if (kind === 'st-go') tone(1046, t, 0.24, 'triangle', 0.32);
    else if (kind === 'st-over') { [523, 440, 349, 262].forEach(function (f, i) { tone(f, t + i * 0.15, 0.26, 'triangle', 0.28); }); }
    else if (kind === 'st-record') { [659, 784, 988, 1318].forEach(function (f, i) { tone(f, t + i * 0.1, 0.28, 'triangle', 0.32); }); }
    else if (kind === 'heartbeat') {
      // 瞇牌心跳 J「快版漸強」（20261221-66，主人試聽選定）：
      // 一開始就快、恆定約 150bpm 不慢慢加速，重音（第一拍）加重，
      // 音量由小漸強到翻開前最大。參數照 heartbeat-samples/make_samples3.py
      // 的 J：7 組咚—咚、組距 0.4 秒、組內間隔 0.13 秒、基音 64Hz、
      // 漸強倍率 0.55→2.0（指數 1.3）、重音 1.55 倍、第二拍 0.55 倍且
      // 音高 1.18 倍。手機喇叭放不出純低音，疊 2/3/4 倍泛音聽得清楚；
      // 經壓縮器防破音，瞇牌期間背景音樂壓低，心跳不被音樂蓋住。
      // 整體音量除以 2.2 對齊舊版峰值，避免壓縮器把漸強壓平。
      var beats = heartbeatSchedule();
      if (!heartbeatBus || heartbeatBus.context !== AC) {
        var comp = AC.createDynamicsCompressor();
        comp.threshold.value = -13; comp.knee.value = 15; comp.ratio.value = 5;
        comp.attack.value = 0.003; comp.release.value = 0.22;
        // 主人要求比原本 J 大聲一點：壓縮後再推大，只把最尖的峰修圓防破音，漸強不會被壓平
        var boost = AC.createGain(); boost.gain.value = HEARTBEAT_BOOST / 2;
        var soft = AC.createWaveShaper(); soft.curve = heartbeatSoftCurve(); soft.oversample = '2x';
        comp.connect(boost); boost.connect(soft); soft.connect(masterGain);
        heartbeatBus = AC.createGain(); heartbeatBus.gain.value = 1.45;
        heartbeatBus.connect(comp);
      }
      if (musicGain) {
        var mg = musicGain.gain;
        mg.cancelScheduledValues(t);
        mg.setValueAtTime(mg.value, t);
        heartbeatDuckUntil = t + 2.75;
        mg.linearRampToValueAtTime(MUSIC_DUCK_GAIN, t + 0.12);
        mg.setValueAtTime(MUSIC_DUCK_GAIN, t + 2.45);
        mg.linearRampToValueAtTime(bgmDucked ? MUSIC_DUCK_GAIN : MUSIC_GAIN, t + 2.75);
      }
      beats.forEach(function (b) {
        var at = t + b.at;
        [[1, 1], [2, 0.80], [3, 0.50], [4, 0.24]].forEach(function (part) {
          var o = AC.createOscillator(), g = AC.createGain();
          o.type = 'sine';
          o.frequency.setValueAtTime(b.freq * part[0], at);
          o.frequency.exponentialRampToValueAtTime(38 * part[0], at + 0.13);
          g.gain.setValueAtTime(0, at);
          g.gain.linearRampToValueAtTime(b.vol * part[1], at + b.attack);
          g.gain.exponentialRampToValueAtTime(0.0001, at + b.decay);
          o.connect(g); g.connect(heartbeatBus);
          o.start(at); o.stop(at + b.decay + 0.03);
        });
        // 起音敲擊感：短促噪聲（照 J 範例 noise 參數），讓重音更扎實
        if (b.noise > 0) {
          var nb = AC.createBuffer(1, Math.floor(AC.sampleRate * 0.05), AC.sampleRate);
          var nd = nb.getChannelData(0);
          for (var i = 0; i < nd.length; i++)
            nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (AC.sampleRate * 0.02));
          var ns = AC.createBufferSource(); ns.buffer = nb;
          var ng = AC.createGain(); ng.gain.value = b.noise * 0.35;
          ns.connect(ng); ng.connect(heartbeatBus);
          ns.start(at);
        }
      });
    }
    else if (kind === 'tsumo-burst') {
      // 瞇牌翻開自摸的爆發音：低音轟一聲＋上行琶音＋閃亮尾音
      tone(65, t, 0.42, 'sine', 0.85);
      tone(98, t + 0.02, 0.36, 'sine', 0.55);
      [523, 659, 784, 1046, 1318, 1568].forEach(function (f, i) {
        tone(f, t + 0.04 + i * 0.07, 0.34, 'triangle', 0.34);
      });
      tone(2093, t + 0.34, 0.28, 'sine', 0.2);
      tone(2637, t + 0.42, 0.24, 'sine', 0.14);
    }
  }
  /* 給下樓梯的叫聲用：音效關掉就不播 */
  function playSound(fn) {
    if (!state.sfxOn) return;
    if (!AC || AC.state !== 'running') ensureAudio(true);
    if (AC) fn(AC, masterGain, AC.currentTime + 0.02);
  }
  function toggleMusic() {
    state.musicOn = !state.musicOn;
    localStorage.setItem('catmj-music', state.musicOn ? '1' : '0');
    audioStatusOverride = '';
    if (!state.musicOn) stopBGM();
    var pm = ensureAudio();
    if (state.musicOn && AC) playConfirmSound(); // 手勢當下同步播
    pm.then(function (running) {
      if (state.musicOn && running) startBGM(true);
      updateAudioStatus();
    });
    hooks.refreshToggles(); updateAudioStatus();
  }
  function toggleSfx() {
    state.sfxOn = !state.sfxOn;
    localStorage.setItem('catmj-sfx', state.sfxOn ? '1' : '0');
    audioStatusOverride = '';
    var ps = ensureAudio();
    if (state.sfxOn && AC) playConfirmSound(); // 手勢當下同步播
    ps.then(function () { updateAudioStatus(); });
    hooks.refreshToggles(); updateAudioStatus();
  }

  function duckBGM(duck) {
    bgmDucked = !!duck;
    restoreMusicGain();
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
  function debug() {
    return {
      hasContext: !!AC, state: AC ? AC.state : null,
      musicOn: state.musicOn, sfxOn: state.sfxOn,
      bgmTimer: !!bgmTimer, nextNoteTime: nextNoteTime,
      currentTime: AC ? AC.currentTime : null,
      masterGain: masterGain ? masterGain.gain.value : null,
      musicGain: musicGain ? musicGain.gain.value : null,
      bgmDucked: bgmDucked, watchdog: !!audioWatchdogTimer,
      audioSession: (navigator.audioSession && navigator.audioSession.type) || null,
      lastTestSound: lastTestSound, audioRebuilds: audioRebuilds,
      status: $('audio-status') ? $('audio-status').textContent : ''
    };
  }

  /* ---------- 背景省電：app.js 決定時機，這裡處理聲音 ---------- */
  function pause() {
    paused = true;
    stopBGM();
    if (audioWatchdogTimer) { clearInterval(audioWatchdogTimer); audioWatchdogTimer = null; }
  }
  function unpause() {
    paused = false;
    if (AC) { startAudioWatchdog(); resumeAudio(); }
  }
  function suspendIfNoVoice() { // 語音通話中不能停，會斷聲音
    if (AC && !(state.voice && state.voice.on) && AC.state === 'running') {
      try { AC.suspend(); } catch (e) {}
    }
  }
  function wakeIfSuspended() {
    if (AC && AC.state === 'suspended' && !document.hidden) {
      try { AC.resume(); } catch (e) {}
    }
  }

  root.MJSound = {
    init: init,
    ensureAudio: ensureAudio,
    isRunning: function () { return !!(AC && AC.state === 'running'); },
    sfx: sfx, playSound: playSound,
    output: function () { return AC && masterGain && AC.state === 'running' && !paused ? { ctx: AC, out: masterGain } : null; }, // 給自己有配樂的遊戲（阿瓦隆）接
    startBGM: startBGM,
    updateAudioStatus: updateAudioStatus,
    testSound: testSound,
    setAudioSessionType: setAudioSessionType,
    duckBGM: duckBGM,
    hushMusic: hushMusic,
    toggleMusic: toggleMusic,
    toggleSfx: toggleSfx,
    makeAnalyser: makeAnalyser,
    pause: pause,
    unpause: unpause,
    suspendIfNoVoice: suspendIfNoVoice,
    wakeIfSuspended: wakeIfSuspended,
    debug: debug,
    heartbeatSchedule: heartbeatSchedule
  };
})(window);
