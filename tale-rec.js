/* 妙語說書人 tale-rec.js — 說書人錄音（最多 10 秒）和重聽。聊天靜音由 app.js 的 hush 處理：只蓋上一層，不動大家原本的設定
   錄音、重聽：把聊天和自己送出去的麥克風都先停掉，完了自動恢復。其他人不受影響，可以繼續聊天。 */
(function () {
  'use strict';
  var BR = window.__taleBridge; if (!BR) return;
  var LIMIT = 10000, RATE = 12000, R = { state: '', clip: null, playing: '', at: 0, onChange: function () {} }, mic = null, mr = null, timer = null, run = 0, el = null, node = null, playRun = 0, playTimer = null, playCtx = null;
  // state：'' 還沒說 / ask 等麥克風 / on 錄音中 / free 沒有麥克風，直接說 / work 整理中 / done 說完了（clip 可能是空的）
  function set(s) { R.state = s; R.onChange(); }
  function hush(k) { BR.hush(k); }
  function closeMic() { if (mic) { try { mic.stop(); } catch (e) {} } mic = null; mr = null; clearTimeout(timer); if (!R.playing) hush(''); }
  function dropMine() { if (R.clip && R.clip.url) { try { URL.revokeObjectURL(R.clip.url); } catch (e) {} } R.clip = null; }
  function kind() {
    if (typeof MediaRecorder !== 'function') return null; var a = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'], ok = MediaRecorder.isTypeSupported;
    for (var i = 0; i < a.length; i++) if (ok && MediaRecorder.isTypeSupported(a[i])) return a[i]; return '';
  }
  function start() {
    stopPlay(); if (R.state === 'on' || R.state === 'ask' || R.state === 'work') return; dropMine(); var id = ++run, type = kind(), chunks = [];
    if (type === null) { free(); return; }
    hush('rec'); set('ask');
    BR.tapMic().then(function (m) {
      if (id !== run) { m.stop(); return; } mic = m;
      var o = { audioBitsPerSecond: 32000 }; if (type) o.mimeType = type; var rec; try { rec = new MediaRecorder(m.stream, o); } catch (e) { rec = new MediaRecorder(m.stream); } mr = rec;
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onerror = function () { if (id === run) { closeMic(); free(); } };
      rec.onstop = function () {
        if (id !== run) return; closeMic(); set('work'); var t = String(rec.mimeType || type || 'audio/mp4').split(';')[0];
        pack(new Blob(chunks, { type: t }), t).then(function (c) { if (id !== run) return; R.clip = c; set('done'); }, function () { if (id === run) { R.clip = null; set('done'); } });
      };
      rec.start(); R.at = Date.now(); timer = setTimeout(stop, LIMIT); set('on');
    }).catch(function () { if (id !== run) return; closeMic(); free(); });
  }
  function free() { R.at = Date.now(); hush(''); set('free'); }
  function stop() { // 我說完了
    if (R.state === 'free') { set('done'); return; } if (R.state !== 'on' || !mr) return; clearTimeout(timer); try { mr.stop(); } catch (e) { closeMic(); set('done'); }
  }
  function reset() { run++; if (mr && mr.state === 'recording') { try { mr.stop(); } catch (e) {} } closeMic(); stopPlay(); dropMine(); if (R.state) set(''); }
  function left() { return R.state === 'on' ? Math.max(0, Math.ceil((LIMIT - (Date.now() - R.at)) / 1000)) : 0; }

  /* 蘋果錄的是 mp4，大家都能播；其他手機錄的蘋果可能播不了，先轉成 wav（小聲的順便放大） */
  function pack(blob, type) {
    if (blob.size < 200) return Promise.resolve(null); var apple = /apple/i.test(navigator.vendor || '') && type === 'audio/mp4';
    return (apple ? Promise.reject() : toWav(blob)).catch(function () { return blob; }).then(function (b) {
      return bytes(b).then(function (buf) { return { data: base64(new Uint8Array(buf)), type: b === blob ? type : 'audio/wav', url: URL.createObjectURL(b) }; });
    });
  }
  function bytes(b) { return new Promise(function (ok, no) { var f = new FileReader(); f.onload = function () { ok(f.result); }; f.onerror = no; f.readAsArrayBuffer(b); }); }
  function base64(u) { var s = ''; for (var i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); }
  function decode(ctx, buf) { return new Promise(function (ok, no) { var p = ctx.decodeAudioData(buf, ok, no); if (p && p.catch) p.catch(no); }); }
  function toWav(blob) {
    var OC = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!OC) return Promise.reject();
    return bytes(blob).then(function (buf) { return decode(new OC(1, 1, 44100), buf); }).then(function (a) {
      var n = Math.min(Math.ceil(a.duration * RATE), RATE * (LIMIT / 1000 + 0.5)); if (!(n > 0)) throw new Error('空的'); var c = new OC(1, n, RATE), s = c.createBufferSource(); s.buffer = a; s.connect(c.destination); s.start();
      return new Promise(function (ok, no) { c.oncomplete = function (e) { ok(e.renderedBuffer); }; var p = c.startRendering(); if (p && p.catch) p.catch(no); });
    }).then(function (r) { return wav(r.getChannelData(0)); });
  }
  function wav(d) {
    var n = d.length, v = new DataView(new ArrayBuffer(44 + n * 2)), top = 0.01, i, txt = function (o, s) { for (var k = 0; k < s.length; k++) v.setUint8(o + k, s.charCodeAt(k)); };
    for (i = 0; i < n; i++) top = Math.max(top, Math.abs(d[i])); var g = Math.min(5, 0.9 / top);
    txt(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); txt(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); txt(36, 'data'); v.setUint32(40, n * 2, true);
    for (i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i] * g)) * 32767, true); return new Blob([v.buffer], { type: 'audio/wav' });
  }

  /* ---------- 重聽 ---------- */
  function play(url, blob) {
    if (!url) return; if (R.playing === url) { stopPlay(); return; } if (R.state === 'on' || R.state === 'ask') return; stopPlay(); var id = ++playRun; R.playing = url; hush('play');
    if (!el) { el = document.createElement('audio'); el.setAttribute('playsinline', ''); el.preload = 'auto'; }
    el.onended = el.onpause = function () { if (id === playRun) stopPlay(); }; el.onerror = function () { if (id === playRun) second(id, blob); };
    playTimer = setTimeout(function () { if (id === playRun) stopPlay(); }, LIMIT + 5000); // 保險：再怎樣聊天都會恢復
    el.src = url; var p; try { p = el.play(); } catch (e) { second(id, blob); } if (p && p.catch) p.catch(function () { if (id === playRun) second(id, blob); }); R.onChange();
  }
  function second(id, blob) { // 直接播不行就換另一種播法，再不行才說
    if (node === id) return; node = id; el.onended = el.onpause = el.onerror = null; var C = window.AudioContext || window.webkitAudioContext, fail = function () { if (id !== playRun) return; stopPlay(); BR.toast('這支手機播不出來，請他再說一次'); }; if (!C || !blob) { fail(); return; }
    var c; try { c = playCtx = playCtx || new C(); c.resume(); } catch (e) { fail(); return; }
    bytes(blob).then(function (b) { return decode(c, b); }).then(function (a) { if (id !== playRun) return; var s = c.createBufferSource(); s.buffer = a; s.connect(c.destination); s.onended = function () { if (id === playRun) stopPlay(); }; R.src = s; s.start(); }).catch(fail);
  }
  function stopPlay() {
    if (!R.playing) return; playRun++; clearTimeout(playTimer); R.playing = ''; if (R.src) { try { R.src.stop(); } catch (e) {} R.src = null; }
    if (el) { el.onended = el.onpause = el.onerror = null; try { el.pause(); } catch (e) {} } hush(''); R.onChange();
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) return; stopPlay(); if (R.state === 'on') stop(); });
  window.addEventListener('pagehide', function () { stopPlay(); if (mic) closeMic(); });
  window.TaleRec = { state: R, start: start, stop: stop, reset: reset, left: left, play: play, stopPlay: stopPlay };
})();
