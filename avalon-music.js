/* 阿瓦隆 avalon-music.js — 播營火配樂 avalon-song.mp3（魯特琴、木笛、柴火、蟲鳴，沒有人聲；曲子自己寫的）
   要很輕：沒人講話時聽得到，開語音就小一點，有人講話再更小。音量只改 LEVEL。開關自己記，沒按過就跟著大廳的音樂設定
   開局才下載，sw.js 會另外存起來，之後不用再下載。音樂檔有換，SONG 和 sw.js 的 SONG_CACHE 數字都要加 1 */
(function (root) {
  'use strict';
  var LEVEL = { normal: 0.18, voice: 0.12, talk: 0.04 }, KEY = 'catmj-avalon-music';
  var SONG = 'avalon-song.mp3?v=1', LOOP = [0.3, 59.82]; // 一圈 59.52 秒；檔案前後各多錄半秒，避開 mp3 頭尾的空白，循環才接得起來
  function level(voice) { // voice 是 app.js 的語音狀態
    if (!voice || !voice.on) return LEVEL.normal;
    var p = voice.peers || {}, talk = voice.speakingSelf || Object.keys(p).some(function (k) { return p[k] && (p[k].speaking || p[k].pttSpeaking); });
    return talk ? LEVEL.talk : LEVEL.voice;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { level: level, LEVEL: LEVEL, SONG: SONG, LOOP: LOOP }; return; }

  var BR = root.__avalonBridge, NET = root.AvalonNet, SND = root.MJSound; if (!BR || !NET || !SND) return;
  var loading = false, buffer = null, now = null, quiet = 0; // now：正在播的 { ctx, src, gain, to }
  function on() { var v = null; try { v = localStorage.getItem(KEY); } catch (e) {} return v == null ? !!BR.state.musicOn : v === '1'; }
  function wanted() { return on() && BR.state.screen === 'avalon' && (NET.state.phase === 'playing' || NET.state.phase === 'over') && !document.hidden; }
  function load(ctx) {
    if (loading) return; loading = true; var fail = function () { setTimeout(function () { loading = false; }, 20000); }; // 沒網路：安靜，等一下再試，不影響遊戲
    fetch(SONG).then(function (r) { if (!r.ok) throw 0; return r.arrayBuffer(); }).then(function (b) { return new Promise(function (yes, no) { ctx.decodeAudioData(b, yes, no); }); }).then(function (x) { buffer = x; tick(); }).catch(fail);
  }
  function fade(g, ctx, to, sec) { var t = ctx.currentTime, v = g.gain.value; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(v, t); g.gain.linearRampToValueAtTime(to, t + sec); }
  function stop() { if (!now) return; var n = now; now = null; try { fade(n.gain, n.ctx, 0, 0.6); n.src.stop(n.ctx.currentTime + 0.7); } catch (e) {} }
  function tick() {
    var a = wanted() ? SND.output() : null; if (now && (!a || now.ctx !== a.ctx)) stop(); if (!a) return; if (!buffer) { load(a.ctx); return; }
    if (!now) {
      var src = a.ctx.createBufferSource(), g = a.ctx.createGain(); src.buffer = buffer; src.loop = true; src.loopStart = LOOP[0]; src.loopEnd = LOOP[1]; g.gain.value = 0; src.connect(g); g.connect(a.out); src.start(0, 0.5); now = { ctx: a.ctx, src: src, gain: g, to: 0 };
    }
    var to = level(BR.state.voice), t = Date.now(); if (to === LEVEL.talk) quiet = t + 1500; else if (t < quiet) to = LEVEL.talk; // 一句話中間停一下，不要忽大忽小
    if (to !== now.to) { fade(now.gain, now.ctx, to, now.to === 0 ? 3 : to < now.to ? 0.25 : 2); now.to = to; }
  }
  function toggle() { try { localStorage.setItem(KEY, on() ? '0' : '1'); } catch (e) {} SND.ensureAudio().then(tick); tick(); }
  setInterval(tick, 300); document.addEventListener('visibilitychange', tick);
  root.AvalonMusic = { on: on, toggle: toggle, debug: function () { return { ready: !!buffer, sec: buffer ? buffer.duration : 0, playing: !!now, to: now ? now.to : 0, gain: now ? now.gain.gain.value : 0 }; } };
})(typeof window !== 'undefined' ? window : this);
