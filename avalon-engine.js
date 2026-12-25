/* 阿瓦隆 avalon-engine.js — 規則和電腦的判斷（不碰畫面、不碰連線，node 可以直接測）
   view() 是大家都看得到的，secret() 只能給本人。電腦只准用這兩樣來想，不能偷看 g.roles。 */
(function (root) {
  'use strict';
  var MIN = 5, MAX = 8, REJECTS = 5;
  var SIZES = { 5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4], 8: [3, 4, 4, 5, 5] };
  var CAST = ['merlin', 'percival', 'assassin', 'morgana', 'loyal', 'loyal', 'minion', 'loyal']; // 前 n 個就是 n 人局的角色
  var ROLES = {
    merlin: { name: '梅林', evil: false }, percival: { name: '派西維爾', evil: false }, loyal: { name: '忠臣', evil: false },
    assassin: { name: '刺客', evil: true }, morgana: { name: '莫甘娜', evil: true }, minion: { name: '爪牙', evil: true }
  };
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function fill(n, v) { var a = []; while (a.length < n) a.push(v); return a; }
  function evil(g, i) { return ROLES[g.roles[i]].evil; }
  function size(g) { return SIZES[g.n][g.quest]; }
  function need(n, quest) { return n >= 7 && quest === 3 ? 2 : 1; } // 幾張失敗才算失敗

  function newGame(n) {
    return { n: n, roles: shuffle(CAST.slice(0, n)), leader: Math.floor(Math.random() * n), quest: 0, rejects: 0, phase: 'look', team: [], acts: fill(n, -1), log: [], results: [], ply: 0, winner: '', why: '', target: -1 };
  }
  function to(g, phase) { g.phase = phase; g.acts = fill(g.n, -1); g.ply++; }
  function finish(g, who, why) { g.winner = who; g.why = why; to(g, 'over'); }
  /* 誰還沒動 */
  function waiting(g) {
    var all = g.acts.map(function (_, i) { return i; });
    if (g.phase === 'look' || g.phase === 'vote') return all.filter(function (i) { return g.acts[i] < 0; });
    if (g.phase === 'quest') return g.team.filter(function (i) { return g.acts[i] < 0; });
    if (g.phase === 'pick') return [g.leader];
    if (g.phase === 'kill') return [g.roles.indexOf('assassin')];
    return [];
  }
  function ready(g, p) { if (g.phase !== 'look' || g.acts[p] !== -1) return false; g.acts[p] = 1; if (!waiting(g).length) to(g, 'pick'); return true; }
  function goodTeam(g, t) { return Array.isArray(t) && t.length <= size(g) && t.every(function (x, i) { return x >= 0 && x < g.n && x % 1 === 0 && t.indexOf(x) === i; }); }
  function pick(g, team) { if (g.phase !== 'pick' || !goodTeam(g, team)) return false; g.team = team.slice().sort(function (a, b) { return a - b; }); return true; }
  function call(g) { if (g.phase !== 'pick' || g.team.length !== size(g)) return false; to(g, 'vote'); return true; }
  function vote(g, p, yes) {
    if (g.phase !== 'vote' || g.acts[p] !== -1) return false; g.acts[p] = yes ? 1 : 0; if (waiting(g).length) return true;
    var v = g.acts.slice(), ok = v.filter(Boolean).length * 2 > g.n;
    g.log.push({ q: g.quest, leader: g.leader, team: g.team.slice(), votes: v, ok: ok }); to(g, 'voted'); return true;
  }
  function act(g, p, ok) { // 出任務：好人只能出成功
    if (g.phase !== 'quest' || g.team.indexOf(p) < 0 || g.acts[p] !== -1 || (!ok && !evil(g, p))) return false;
    g.acts[p] = ok ? 1 : 0; if (waiting(g).length) return true;
    var f = g.team.filter(function (i) { return g.acts[i] === 0; }).length; g.results.push({ team: g.team.slice(), fails: f, ok: f < need(g.n, g.quest) }); to(g, 'quested'); return true;
  }
  function pass(g) { g.leader = (g.leader + 1) % g.n; g.team = []; }
  function count(g, ok) { return g.results.filter(function (r) { return r.ok === ok; }).length; }
  function next(g) { // 看完投票或任務結果，往下走
    if (g.phase === 'voted') {
      if (g.log[g.log.length - 1].ok) { to(g, 'quest'); return true; }
      g.rejects++; if (g.rejects >= REJECTS) finish(g, 'evil', 'reject'); else { pass(g); to(g, 'pick'); } return true;
    }
    if (g.phase !== 'quested') return false;
    if (count(g, false) >= 3) finish(g, 'evil', 'quest'); else if (count(g, true) >= 3) { g.team = []; to(g, 'kill'); } else { g.quest++; g.rejects = 0; pass(g); to(g, 'pick'); }
    return true;
  }
  function kill(g, p, t) {
    if (g.phase !== 'kill' || g.roles[p] !== 'assassin' || !(t >= 0 && t < g.n && t % 1 === 0) || evil(g, t)) return false;
    g.target = t; if (g.roles[t] === 'merlin') finish(g, 'evil', 'kill'); else finish(g, 'good', 'miss'); return true;
  }

  /* 大家都看得到的。投票中只說誰投了；出任務只說幾張失敗 */
  function view(g) {
    var v = { n: g.n, leader: g.leader, quest: g.quest, rejects: g.rejects, phase: g.phase, team: g.team.slice(), done: g.acts.map(function (x) { return x < 0 ? 0 : 1; }), ply: g.ply, winner: g.winner, why: g.why, target: g.target, log: g.log, results: g.results };
    if (g.phase === 'kill' || g.phase === 'over') v.evils = g.roles.map(function (_, i) { return i; }).filter(function (i) { return evil(g, i); }); // 最後刺殺：壞人可以亮身分一起討論
    if (g.phase === 'kill') v.killer = g.roles.indexOf('assassin'); if (g.phase === 'over') v.roles = g.roles.slice(); return JSON.parse(JSON.stringify(v));
  }
  /* 只給本人：我的角色，和我知道的人 */
  function secret(g, p) {
    var r = g.roles[p], see = [], how = ROLES[r].evil ? 'mate' : r === 'merlin' ? 'evil' : r === 'percival' ? 'maybe' : '';
    if (how) g.roles.forEach(function (x, i) { if (i !== p && (how === 'maybe' ? x === 'merlin' || x === 'morgana' : ROLES[x].evil)) see.push(i); });
    return { role: r, how: how, see: see };
  }

  /* ---------- 電腦 ---------- */
  function combos(list, k) { if (!k) return [[]]; if (list.length < k) return []; var h = list[0], r = list.slice(1); return combos(r, k - 1).map(function (c) { return [h].concat(c); }).concat(combos(r, k)); }
  function hit(team, set) { return team.filter(function (x) { return set.indexOf(x) >= 0; }).length; }
  function binom(k, f, p) { var c = 1; for (var i = 0; i < f; i++) c = c * (k - i) / (i + 1); return c * Math.pow(p, f) * Math.pow(1 - p, k - f); }
  /* 每一種「誰是壞人」的可能性有多大：看任務結果、誰挑了誰、誰投了什麼 */
  function worlds(v, me, s) {
    var all = [], bad = Math.ceil(v.n / 3), sum = 0, list; for (var i = 0; i < v.n; i++) all.push(i);
    list = combos(all, bad).map(function (set) {
      var w = 1; if (s) {
        if (s.how === 'mate' || s.how === 'evil') { var known = s.how === 'mate' ? s.see.concat(me) : s.see; return { set: set, w: hit(set, known) === bad ? 1 : 0 }; }
        if (set.indexOf(me) >= 0 || (s.how === 'maybe' && hit(s.see, set) !== 1)) w = 0;
      }
      v.results.forEach(function (r, q) { var k = hit(r.team, set); w *= k < r.fails ? 0 : binom(k, r.fails, need(v.n, q) > 1 ? 0.5 : q ? 0.7 : 0.45); });
      v.log.forEach(function (l) {
        var k = hit(l.team, set), early = l.q === 0; if (set.indexOf(l.leader) >= 0) w *= k ? 1.1 : 0.5; if (early) return;
        l.votes.forEach(function (y, p) { if (set.indexOf(p) < 0) return; var a = k ? 0.65 : 0.38; w *= (y ? a : 1 - a) / 0.5; });
      });
      return { set: set, w: w };
    });
    list.forEach(function (x) { sum += x.w; }); if (!sum) { list.forEach(function (x) { x.w = !s || set0(x.set, me) ? 1 : 0; sum += x.w; }); }
    list.forEach(function (x) { x.w /= sum; }); return list;
  }
  function set0(set, me) { return set.indexOf(me) < 0; }
  function clean(ws, team, allow) { var p = 0; ws.forEach(function (x) { if (hit(team, x.set) <= allow) p += x.w; }); return p; }
  function doubt(ws, i) { var p = 0; ws.forEach(function (x) { if (x.set.indexOf(i) >= 0) p += x.w; }); return p; }
  function top(list, score) { var best = -1e9, out = null; shuffle(list).forEach(function (x) { var s = score(x); if (s > best + 1e-9) { best = s; out = x; } }); return out; }
  function chance(p) { return Math.random() < p; }
  /* v = view、s = secret。回傳這一步要做的：pick → 隊伍、vote／quest → true/false、kill → 目標 */
  function think(v, me, s) {
    var bad = !!ROLES[s.role].evil, k = SIZES[v.n][v.quest], nd = need(v.n, v.quest), all = v.done.map(function (_, i) { return i; }), won = v.results.filter(function (r) { return r.ok; }).length, lost = v.results.length - won;
    var mates = bad ? s.see.concat(me) : [], on = hit(v.team, mates), ws;
    if (v.phase === 'look') return true;
    if (v.phase === 'quest') {
      if (!bad) return true; if (nd > 1 && on < nd) return true; if (won === 2 || lost === 2 || nd > 1) return false;
      return !chance((v.quest ? 0.8 : 0.45) / (on > 1 ? 1.5 : 1));
    }
    if (v.phase === 'kill') { // 誰好像早就知道答案
      return top(all.filter(function (i) { return mates.indexOf(i) < 0; }), function (i) {
        var pt = 0; v.log.forEach(function (l) { var dirty = hit(l.team, mates) > 0, w = l.q === 0 ? 1.2 : 1; pt += (dirty ? !l.votes[i] : l.votes[i]) ? w : -w; if (l.leader === i) pt += dirty ? -1.5 : 1; }); return pt + Math.random() * 7;
      });
    }
    if (bad) {
      ws = worlds(v, me, null); // 別人眼中誰可疑
      if (v.phase === 'pick') {
        var want = Math.min(nd, mates.length), teams = combos(all, k).filter(function (t) { return t.indexOf(me) >= 0 && hit(t, mates) === want; });
        return top(teams, function (t) { return -t.reduce(function (a, i) { return a + doubt(ws, i); }, 0) + Math.random() * 0.3; });
      }
      if (v.rejects === REJECTS - 1) return chance(0.6); if (on >= nd) return lost === 2 || won === 2 || chance(0.85); return chance(won === 2 ? 0.1 : 0.4);
    }
    ws = worlds(v, me, s); var spy = s.role === 'merlin';
    if (spy && chance(won === 2 || lost === 2 ? 0.2 : 0.5)) ws = worlds(v, me, { how: '', see: [] }); // 梅林偶爾裝不知道，免得被刺客看穿
    var mine = combos(all, k).filter(function (t) { return t.indexOf(me) >= 0; });
    if (v.phase === 'pick') return top(mine, function (t) { return clean(ws, t, nd - 1) + Math.random() * 0.02; });
    if (v.rejects === REJECTS - 1) return true; // 再否決就輸了
    var p = clean(ws, v.team, nd - 1), best = Math.max.apply(null, combos(all, k).map(function (t) { return clean(ws, t, nd - 1); }));
    if (!v.results.length && !spy) return chance(v.team.indexOf(me) >= 0 ? 0.8 : 0.5); return p >= best * (0.75 - v.rejects * 0.1);
  }
  /* 幫 p 做這一步（電腦，或人不在） */
  function auto(g, p) {
    var t = think(view(g), p, secret(g, p));
    if (g.phase === 'look') return ready(g, p); if (g.phase === 'pick') return p === g.leader && pick(g, t); if (g.phase === 'vote') return vote(g, p, t); if (g.phase === 'quest') return act(g, p, t); return g.phase === 'kill' && kill(g, p, t);
  }

  /* ---------- 排行榜 ---------- */
  var WIN = 2, BONUS = 1; // 贏 2 分；梅林躲過、刺客猜中各多 1 分
  function points(role, winner, why) { if ((winner === 'evil') !== ROLES[role].evil) return 0; return WIN + ((role === 'merlin' || (role === 'assassin' && why === 'kill')) ? BONUS : 0); }
  /* who[i].skip：電腦，或中途離開由電腦代打到最後的人。真人不到兩個就不記 */
  function record(g, who, ts) {
    if (g.phase !== 'over') return null; var ps = []; who.forEach(function (w, i) { if (!w.skip) ps.push({ n: w.name, a: w.avatar, r: g.roles[i] }); }); return ps.length < 2 ? null : { ts: ts, n: g.n, w: g.winner, y: g.why, ps: ps };
  }
  function normRecord(r) { // 分數照身分和輸贏重算，不相信存的數字
    if (!r || typeof r !== 'object' || !(r.ts > 0) || !Array.isArray(r.ps) || (r.w !== 'good' && r.w !== 'evil')) return null;
    var ps = r.ps.slice(0, MAX).map(function (p) { return p && typeof p.n === 'string' && p.n.trim() && Object.prototype.hasOwnProperty.call(ROLES, p.r) ? { n: p.n.trim().slice(0, 10), a: String(p.a || '').slice(0, 60), r: p.r, p: points(p.r, r.w, r.y) } : null; }).filter(Boolean);
    return ps.length >= 2 ? { ts: r.ts, ps: ps } : null;
  }
  function standings(list) {
    var by = Object.create(null);
    list.slice().sort(function (a, b) { return a.ts - b.ts; }).forEach(function (r) { r.ps.forEach(function (p) {
      var x = by[p.n] = by[p.n] || { name: p.n, games: 0, wins: 0, points: 0, good: 0, evil: 0, hid: 0, hits: 0 }; x.avatar = p.a; x.games++; x.points += p.p; if (!p.p) return;
      x.wins++; if (ROLES[p.r].evil) x.evil++; else x.good++; if (p.r === 'merlin') x.hid++; if (p.r === 'assassin' && p.p > WIN) x.hits++; }); });
    var rows = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.points - a.points || a.games - b.games || (a.name < b.name ? -1 : 1); });
    rows.forEach(function (r, i) { var p = rows[i - 1]; r.rank = p && p.points === r.points && p.games === r.games ? p.rank : i + 1; }); return rows;
  }

  var API = { MIN: MIN, MAX: MAX, REJECTS: REJECTS, SIZES: SIZES, CAST: CAST, ROLES: ROLES, newGame: newGame, waiting: waiting, size: size, need: need, ready: ready, pick: pick, call: call, vote: vote, act: act, next: next, kill: kill, view: view, secret: secret, think: think, auto: auto, points: points, record: record, normRecord: normRecord, standings: standings };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.AvalonEngine = API;
})(typeof window !== 'undefined' ? window : this);
