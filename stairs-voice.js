/* 小朋友下樓梯 stairs-voice.js — 播放真人叫聲
   叫聲資料在 stairs-cries.js（約 1MB），進下樓梯或後台才載入；用哪一種由後台決定。 */
(function (root) {
'use strict';
var KINDS = [['hurt', '阿～', '被刺到'], ['dead', '阿阿～～', '死掉']], COUNT = 3, RATE = 24000;
var DUP = [1, 1.12, .89, 1.24]; // 選到相同人物的人，聲音稍微錯開
var INDEX = [-1, -1, -1, -1, 2, 4, 6, 8], STEPS = [7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
/* IMA ADPCM → -1～1 的聲音；每支手機都能播，不靠瀏覽器支援哪種音檔 */
function decode(b64) {
  var s = atob(b64), out = new Float32Array(s.length * 2), v = 0, ix = 0;
  for (var i = 0; i < out.length; i++) {
    var c = (s.charCodeAt(i >> 1) >> (i & 1 ? 4 : 0)) & 15, st = STEPS[ix], q = st >> 3;
    if (c & 4) q += st; if (c & 2) q += st >> 1; if (c & 1) q += st >> 2;
    v = Math.max(-32768, Math.min(32767, c & 8 ? v - q : v + q));
    ix = Math.max(0, Math.min(88, ix + INDEX[c & 7]));
    out[i] = v / 32768;
  }
  return out;
}
var loading = null, buffers = {}, live = {};
/* 載入叫聲資料；失敗回 false，下次再試 */
function load(src) {
  if (root.StairsCries) return Promise.resolve(true);
  return loading || (loading = new Promise(function (res) {
    var s = document.createElement('script');
    s.src = src;
    s.onload = function () { loading = null; res(!!root.StairsCries); };
    s.onerror = function () { loading = null; s.remove(); res(false); };
    document.head.appendChild(s);
  }));
}
/* 播一聲。who：誰叫的，同一個人叫下一聲時上一聲會停；回傳有沒有播 */
function play(ctx, dest, t, avatar, kind, no, dup, who) {
  var key = avatar + '_' + kind + no, data = root.StairsCries && root.StairsCries[key];
  if (!data) return false;
  if (!buffers[key]) {
    var d = decode(data); buffers[key] = ctx.createBuffer(1, d.length, RATE); buffers[key].getChannelData(0).set(d);
  }
  var s = ctx.createBufferSource(); s.buffer = buffers[key]; s.playbackRate.value = DUP[dup || 0] || 1;
  if (live[who]) { try { live[who].stop(t); } catch (e) {} }
  live[who] = s; s.connect(dest); s.start(t);
  return true;
}
function stopAll() { Object.keys(live).forEach(function (k) { try { live[k].stop(); } catch (e) {} }); live = {}; }
var api = { KINDS: KINDS, COUNT: COUNT, DUP: DUP, STEPS: STEPS, decode: decode, load: load, play: play, stopAll: stopAll };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.StairsVoice = api;
})(typeof self !== 'undefined' ? self : this);
