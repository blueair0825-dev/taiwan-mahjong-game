#!/usr/bin/env node
/* 暗棋整局亂斷線：兩個人下、一個人觀戰。用法：node tests/banqi-storm.js（SEED=數字 可以重演） */
'use strict';
var T = require('./banqi-online.js'), STORM = require('./storm.js'), until = T.until, bad = 0;
function ok(c, n, m) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || m == null ? '' : ' — ' + JSON.stringify(m).slice(0, 1200))); if (!c) bad++; return !!c; }
function all(ps, f) { return Promise.all(ps.map(f)); }
T.main(async function (mk) {
  var ps = await all(['阿公', '阿嬤', '小孫'], async function (n) {
    var P = await mk(n, 390, 760, 8, true); P.name = n; await P.pre(STORM.inject); P.do = function (f) { return P.ev('__T.' + f); }; P.reload = async function () { await P.go(); await P.open(); };
    await P.go(); await P.ev('__T.enter(' + JSON.stringify(n) + ')'); await P.open(); return P;
  }), infos = function () { return all(ps, function (p) { return p.info(); }); }, tag = '亂斷線：';
  await ps[0].press('rooms'); await ps[0].press('create'); for (var k of [1, 2]) { await ps[k].press('rooms'); await until(function () { return ps[k].press('join'); }); await until(async function () { return (await ps[0].info()).seats.length === k + 1; }); }
  await ps[0].press('net-start'); await until(async function () { return (await infos()).every(function (x) { return x.phase === 'playing'; }); });
  await STORM.test({ ps: ps, net: 'BanqiNet', ok: ok, tag: tag, rest: 70000, info: infos, home: async function (P, k) { if (await P.ev('BanqiNet.state.phase&&BanqiNet.state.phase!=="room"&&BanqiNet.state.joined') === true) return true; if (k === 0) await P.press('resume-net'); else if (!await P.press('join')) await P.press('rooms'); return false; },
    play: function (ms) { return until(async function () { var is = await infos(); if (is.every(function (x) { return x.phase === 'over'; })) return true; await all(ps, function (p) { return p.do('step(true)'); }); return null; }, ms); } });
  ok(await until(async function () { var is = await infos(); return is.every(function (x) { return x.v && JSON.stringify(x.v) === JSON.stringify(is[0].v); }); }), tag + '大家的結果一樣'); (await infos()).forEach(function (x, i) { ok(x.errs && !x.errs.length, tag + ps[i].name + ' 沒有程式錯誤', x.errs || x); });
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
}).catch(function (e) { console.error(e); process.exit(1); });
