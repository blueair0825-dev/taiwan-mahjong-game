/* 砰砰大作戰 bang-music.js — 背景音樂：自編曲，用瀏覽器即時演奏，不用音檔。
   一格是八分音符，一小節 8 格；改 TEMPO 調快慢，改 VOLUME 調大小聲。
   緊張程度 lv：0 平常、1 剩 30 秒（轉小調、低音連打、滴答聲，RUSH 從慢到快）、2 決戰（再高兩個半音、最快） */
(function () {
  'use strict';
  var TEMPO = 132, RUSH = [154, 174], FINAL = 184, VOLUME = 0.65;
  /* 每行一小節：和弦 | 旋律（. 是延續或休息） */
  var A = ['C  | G4 . C5 E5 . D5 C5 .', 'Am | A4 . C5 E5 . C5 A4 .', 'F  | F4 A4 C5 . D5 C5 A4 .', 'G  | B4 . D5 . G4 . . .'];
  var A2 = ['C  | G4 . C5 E5 . G5 E5 .', 'Am | A5 . G5 E5 . C5 D5 .', 'Dm | F5 . E5 D5 . A4 D5 .', 'G  | D5 . B4 . G4 . A4 B4'];
  var B = ['F  | C5 . A4 C5 F5 . E5 .', 'G  | D5 . B4 D5 G5 . F5 .', 'Em | E5 . B4 E5 G5 . E5 .', 'Am | C5 . E5 . A4 . . .',
    'F  | A4 C5 F5 . E5 . D5 .', 'G  | B4 D5 G5 . F5 . D5 .', 'C  | E5 . G5 . C5 . E5 .', 'G  | D5 . . . G4 . B4 .'];
  var END = ['C  | G4 . C5 E5 . G5 E5 .', 'F  | A5 . G5 F5 . D5 C5 .', 'G  | B4 . D5 G5 . F5 D5 .', 'C  | C5 . G4 . C5 . . .'];
  var CH = { C: ['C3', 'G2', 'E4 G4 C5'], Am: ['A2', 'E3', 'E4 A4 C5'], F: ['F2', 'C3', 'F4 A4 C5'], G: ['G2', 'D3', 'D4 G4 B4'], Dm: ['D3', 'A2', 'F4 A4 D5'], Em: ['E3', 'B2', 'E4 G4 B4'] };
  var SONG = A.concat(A2, B, A, END).map(function (l) { var p = l.split('|'); return { c: CH[p[0].trim()], m: p[1].trim().split(/\s+/) }; });
  var STEPS = SONG.length * 8;
  function pitch(n) { return 440 * Math.pow(2, ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[n[0]] + (+n[1] + 1) * 12 - 69) / 12); }

  function note(ac, out, f, t, len, type, vol) {
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + len + 0.02);
  }
  var hiss = null;
  function shake(ac, out, t, vol) {
    if (!hiss || hiss.sampleRate !== ac.sampleRate) {
      hiss = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.06), ac.sampleRate);
      for (var d = hiss.getChannelData(0), i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    }
    var s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = hiss; f.type = 'highpass'; f.frequency.value = 6000; g.gain.value = vol;
    s.connect(f); f.connect(g); g.connect(out); s.start(t);
  }
  /* 演奏第 n 格：木琴旋律、彈跳低音、反拍和弦、沙鈴、木魚 */
  function play(ac, out, n, t, lv) {
    lv = lv || 0;
    /* 同一首旋律把 E、A 降半音就變小調，聽得出是同一首但變緊張 */
    function hz(x) { return pitch(x) * Math.pow(2, ((lv && (x[0] === 'E' || x[0] === 'A') ? -1 : 0) + (lv === 2 ? 2 : 0)) / 12); }
    var bar = SONG[Math.floor(n / 8) % SONG.length], k = n % 8, m = bar.m[k];
    if (m !== '.') { note(ac, out, hz(m), t, lv ? 0.26 : 0.38, 'triangle', 0.3); note(ac, out, hz(m) * 4, t, 0.09, 'sine', 0.06); }
    if (lv) {
      note(ac, out, hz(bar.c[0]), t, 0.13, 'sawtooth', k % 4 ? 0.09 : 0.15); note(ac, out, hz(bar.c[0]), t, 0.15, 'triangle', k % 4 ? 0.2 : 0.32);
      note(ac, out, k % 2 ? 1250 : 1700, t, 0.035, 'square', 0.045);
      if (k % 4 === 2) shake(ac, out, t, 0.4);
    } else if (k === 0 || k === 4) note(ac, out, hz(bar.c[k ? 1 : 0]), t, 0.3, 'triangle', 0.36);
    if (!lv && k === 7 && n % 16 === 15) note(ac, out, hz(bar.c[1]), t, 0.16, 'triangle', 0.24);
    if (k === 2 || k === 6) bar.c[2].split(' ').forEach(function (c, i) { note(ac, out, hz(c), t + i * 0.012, 0.15, 'triangle', 0.085); });
    shake(ac, out, t, k % 2 ? 0.14 : 0.07);
    if (k === 2 || k === 6) note(ac, out, k === 2 ? 900 : 760, t, 0.05, 'sine', 0.1);
  }

  var now = null;
  function stop(fade) {
    if (!now) return;
    var o = now; now = null; clearInterval(o.timer);
    var t = o.ac.currentTime; o.out.gain.cancelScheduledValues(t);
    o.out.gain.setValueAtTime(VOLUME * o.level, t); o.out.gain.linearRampToValueAtTime(0, t + (fade || 0.15));
    setTimeout(function () { o.out.disconnect(); }, (fade || 0.15) * 1000 + 300);
  }
  /* out：接到遊戲館的總音量；level：開語音、有人講話時自動變小 */
  function start(ac, out) {
    if (!ac || now) return;
    var o = now = { ac: ac, out: ac.createGain(), n: 0, at: ac.currentTime + 0.1, lv: 0, want: 0, bpm: TEMPO, level: 1 };
    o.out.gain.value = VOLUME; o.out.connect(out);
    function tick() {
      if (o.at < ac.currentTime) o.at = ac.currentTime + 0.05; /* 手機卡一下時不會一次補一堆音 */
      while (o.at < ac.currentTime + 0.4) {
        if (o.n % 4 === 0) o.lv = o.want; /* 在拍子上換，才不會突兀 */
        play(ac, o.out, o.n, o.at, o.lv); o.n = (o.n + 1) % STEPS;
        o.at += 30 / (o.lv === 2 ? FINAL : o.lv ? o.bpm : TEMPO);
      }
    }
    o.timer = setInterval(tick, 100); tick();
  }
  window.BangMusic = { start: start, stop: stop,
    level: function (v) {
      if (!now || now.level === v) return;
      var g = now.out.gain, t = now.ac.currentTime;
      g.cancelScheduledValues(t); g.setValueAtTime(VOLUME * now.level, t); g.linearRampToValueAtTime(VOLUME * v, t + 0.3); now.level = v;
    },
    get ctx() { return now && now.ac; }, /* left：離時間到還有幾秒；final：是否決戰 */
    mood: function (left, final) {
      if (!now) return;
      now.want = final ? 2 : left <= 30 ? 1 : 0;
      now.bpm = RUSH[0] + (RUSH[1] - RUSH[0]) * Math.min(1, Math.max(0, (30 - left) / 30));
    },
    get lv() { return now && now.lv; }, get on() { return !!now; }, get step() { return now && now.n; }, play: play, STEPS: STEPS, TEMPO: TEMPO, VOLUME: VOLUME, SONG: SONG, hz: pitch };
})();
