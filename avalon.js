/* 阿瓦隆 avalon.js — 畫面：大家圍著營火坐、挑人、投票、出任務、刺殺、紀錄。規則在 avalon-engine.js，房間在 avalon-net.js */
(function () {
  'use strict';
  var E = window.AvalonEngine, NET = window.AvalonNet, BR = window.__avalonBridge;
  if (!E || !NET || !BR) return;
  var N = NET.state, S = { active: false, page: '', panel: false, team: [], to: -1, key: '', over: 0, game: 0, open: false };
  function face(r) { return '<i class="av-face av-r-' + r + '"></i>'; } // 角色的小圓頭像
  function seal(k, t) { return '<i class="av-seal s' + k + '"></i><span>' + t + '</span>'; } // 0 同意 1 反對 2 成功 3 失敗
  var TELL = {
    merlin: '你知道誰是壞人。偷偷帶好人贏，不要被刺客看出來！', percival: '你看到的兩個人，一個是梅林、一個是莫甘娜假扮的。保護真的梅林！', loyal: '你不知道誰是誰。看投票和任務結果，找出壞人！',
    assassin: '好人贏三次任務後，你可以猜誰是梅林，猜中就逆轉獲勝！', morgana: '派西維爾會看到你和梅林，假裝你是梅林騙他！', minion: '幫隊友搞破壞，不要被發現！'
  };
  var SEE = { mate: '你的壞人隊友', evil: '這些人是壞人', maybe: '梅林就在這兩個人裡' };
  function $(id) { return document.getElementById(id); }
  function name(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function names(a) { return a.map(name).join('、'); }
  function card() { return N.card && E.ROLES[N.card.role] ? N.card : null; }
  function isEvil() { var c = card(); return !!c && E.ROLES[c.role].evil; }
  function want() { return E.SIZES[N.v.n][N.v.quest]; }
  function mine(phase) { return N.phase === 'playing' && N.v && N.v.phase === phase && N.me >= 0; }
  function picking() { return mine('pick') && N.v.leader === N.me; }
  function voting() { return mine('vote') && !N.v.done[N.me] && N.mine == null; }
  function going() { return mine('quest') && N.v.team.indexOf(N.me) >= 0 && !N.v.done[N.me] && N.mine == null; }
  function killing() { return mine('kill') && N.v.killer === N.me; }
  function team() { return picking() ? S.team : N.v.team; }

  /* ---------- 桌面 ---------- */
  function draw() {
    var v = N.v; if (!v || !S.active) return; var key = N.game + '/' + v.ply, last = v.log[v.log.length - 1], res = v.results[v.results.length - 1];
    if (key !== S.key) {
      S.key = key; S.to = -1; S.team = v.phase === 'pick' ? v.team.slice() : [];
      if (picking() || voting() || going() || killing()) BR.sfx('turn-mine'); else if (v.phase === 'quested') BR.sfx(res.ok ? 'b2-win' : 'b2-lose'); else if (v.phase === 'voted') BR.sfx('st-ten');
    }
    var root = $('avalon'); root.dataset.mode = v.phase; root.dataset.mood = v.phase === 'quested' ? (res.ok ? 'good' : 'bad') : v.phase === 'kill' ? 'dark' : v.phase === 'over' ? (v.winner === 'good' ? 'good' : 'bad') : '';
    $('av-track').innerHTML = E.SIZES[v.n].map(function (k, q) { var r = v.results[q]; return '<span class="' + (r ? (r.ok ? 'ok' : 'no') : q === v.quest ? 'now' : '') + '"><b>' + (r ? (r.ok ? '✓' : '✗') : k) + '</b><small>' + (r ? (r.fails ? r.fails + ' 失敗' : '成功') : k + ' 人' + (E.need(v.n, q) > 1 ? '★' : '')) + '</small></span>'; }).join('') +
      '<em>否決<br>' + v.rejects + '／' + E.REJECTS + '</em>';
    seats(v, last); middle(v, last, res); buttons(v); place(); // 說明的高度會變，最後才排座位
  }
  function mark(i) { // 只有打開「我的身分」時才標出來，免得旁邊的人看到
    var v = N.v, c = card(); if (v.phase === 'over') return face(v.roles[i]); if (v.evils && v.evils.indexOf(i) >= 0) return '😈'; if (!S.open || !c) return '';
    if (i === N.me) return face(c.role); return c.see.indexOf(i) < 0 ? '' : c.how === 'maybe' ? '❓' : '😈';
  }
  function seats(v, last) {
    var t = team(), me = N.me < 0 ? 0 : N.me, pick = picking(), kill = killing();
    $('av-seats').innerHTML = N.who.map(function (w, i) {
      var on = t.indexOf(i) >= 0, ok = pick || (kill && v.evils.indexOf(i) < 0), m = mark(i), s = '', y = v.phase === 'voted' ? last.votes[i] : -1;
      if (v.phase === 'over') s = E.ROLES[v.roles[i]].name; else if (v.phase === 'voted') s = y ? '同意' : '反對'; else if (v.phase === 'look') s = v.done[i] ? '看好了' : '看身分'; else if (v.phase === 'vote') s = v.done[i] ? '投好了' : '想一下'; else if (v.phase === 'quest' && on) s = v.done[i] ? '出好了' : '任務中'; else if (on) s = '出任務'; else if (i === v.leader && v.phase === 'pick') s = '挑人中';
      return '<button type="button" class="av-seat' + (lead(i) ? ' lead' : '') + (i === N.me ? ' me' : '') + (on ? ' on' : t.length && !pick && (v.phase === 'pick' || v.phase === 'vote' || v.phase === 'quest') ? ' dim' : '') + (ok ? ' can' : '') + (kill && S.to === i ? ' aim' : '') + (y === 1 ? ' yes' : y === 0 ? ' nay' : '') + (v.phase === 'over' ? (E.ROLES[v.roles[i]].evil ? ' evil' : ' good') : '') + (v.target === i ? ' aim' : '') + '" data-seat="' + i + '" data-at="' + ((i - me + N.who.length) % N.who.length) + '"' + (ok ? ' aria-pressed="' + (on || S.to === i) + '"' : ' disabled') + '>' +
        (lead(i) ? '<i class="crown"><u>👑</u>隊長</i>' : '') + (m ? '<i class="mark' + (m.charAt(0) === '<' ? ' pic' : '') + '">' + m + '</i>' : '') + (on ? '<i class="sword">⚔️</i>' : '') + BR.hostAvatar(BR.avatarSVG(w.avatar, 44, w.name), w.id === N.hostId, N.phase === 'playing' && NET.off(i)) + '<b>' + name(i) + '</b><small>' + (s || '&nbsp;') + '</small></button>';
    }).join('');
  }
  /* 出任務的名單：挑人時還沒選到的先空著 */
  function goHTML(t, k) { var h = t.map(function (i) { return '<span>' + name(i) + '</span>'; }); while (h.length < k) h.push('<span class="empty">？</span>'); return '<div class="av-go"><em>⚔️ 出任務</em>' + h.join('') + '</div>'; }
  /* 營火插畫：把畫裡的火對準大家圍坐的中心，再放大到蓋滿。直的時候下面說明區淡出，橫的時候右邊淡出 */
  function scene() {
    var A = window.AvalonArt, root = $('avalon'), ring = $('av-ring'), W = root.clientWidth, H = root.clientHeight; if (!A || !W || !ring.clientWidth) return;
    var cx = ring.offsetLeft + ring.clientWidth / 2, cy = ring.offsetTop + ring.clientHeight / 2, wide = ring.clientWidth < W * 0.8, R = wide ? ring.offsetLeft + ring.clientWidth + 30 : W;
    var h = Math.max(cy / A.y, cx / A.x * A.h / A.w, (R - cx) / (1 - A.x) * A.h / A.w, wide ? (H - cy) / (1 - A.y) : 0), w = h * A.w / A.h;
    [].forEach.call(document.querySelectorAll('.av-camp'), function (e) { e.style.width = Math.ceil(w) + 'px'; e.style.height = Math.ceil(h) + 'px'; e.style.left = Math.round(cx - w * A.x) + 'px'; e.style.top = Math.round(cy - h * A.y) + 'px'; });
    root.classList.toggle('wide', wide);
  }
  /* 圍成一圈，自己坐最下面。先試大的，擠到了就縮小 */
  function lead(i) { var v = N.v; return i === v.leader && v.phase !== 'over' && v.phase !== 'kill'; }
  function place() {
    scene(); var ring = $('av-ring'), W = ring.clientWidth, H = ring.clientHeight, list = [].slice.call(document.querySelectorAll('.av-seat')), n = list.length, size, spots, up, bend = 0.8, tags = [], heads = []; if (!W || !n) return;
    list.forEach(function (e) { var k = +e.dataset.at; tags[k] = e.querySelectorAll('.host-tag').length; heads[k] = e.classList.contains('lead'); });
    /* 頭像下面有牌子的人：頭像縮小讓出位置，還是不夠才把那一格加高。傳回 [頭像大小, 那一格的高度] */
    function box(k, s, small) {
      var a = avatar(s), t = tags[k] ? tags[k] * 17 + 1 : 0, room = heads[k] ? (small ? a - 20 : a - font(s) * 0.45) : a, face; if (!t) return [a, tall(s)];
      face = small && heads[k] ? 0 : Math.floor(room - t); if (face < (small ? 16 : 24)) face = small ? 0 : 24;
      return [face, tall(s) + Math.max(0, Math.ceil(t + face - room))];
    }
    function spot(k, w, h) { var a = Math.PI / 2 + k * 2 * Math.PI / n, c = Math.cos(a), s = Math.sin(a), f = function (x) { return Math.abs(x) < 1e-6 ? 0 : (x < 0 ? -1 : 1) * Math.pow(Math.abs(x), bend); }; return [W / 2 + f(c) * (Math.min(W, H * 1.7) - w) / 2, up + (H - up) / 2 + f(s) * (H - up - h) / 2]; }
    function grow(min, gap) { for (size = W > 600 && H > 420 ? 150 : 104; size > min; size -= 4) {
      var w = wide(size), h = [], bad = false; for (var j = 0; j < n; j++) h.push(box(j, size, !!gap)[1]); up = gap ? gap : flag(size); spots = []; for (var k = 0; k < n; k++) spots.push(spot(k, w, h[k]));
      for (var a = 0; a < n && !bad; a++) for (var b = 0; b < a; b++) if (Math.abs(spots[a][0] - spots[b][0]) < w + 2 && Math.abs(spots[a][1] - spots[b][1]) < (h[a] + h[b]) / 2 + up) { bad = true; break; }
      if (!bad) return true;
    } return false; }
    function stack() {
      size = 44; [-1, 1].forEach(function (side) {
        var col = spots.map(function (p, k) { return k; }).filter(function (k) { return (spots[k][0] - W / 2) * side > 1; }).sort(function (a, b) { return spots[a][1] - spots[b][1]; }), hs = col.map(function (k) { return box(k, size, true)[1]; });
        var gap = (H - up - hs.reduce(function (a, b) { return a + b; }, 0)) / Math.max(1, col.length - 1), y = up; col.forEach(function (k, j) { spots[k][1] = y + hs[j] / 2; y += hs[j] + gap; });
      });
    }
    var tight = !grow(68, 0); if (tight && ![0.8, 0.5, 0.25, 0].some(function (p) { bend = p; return grow(40, 2); })) stack(); /* 還是擠：圓圈排得方一點，再不行就左右各排一直排 */ ring.classList.toggle('tight', tight); // 太小就不留布條的位置，隊長那格用布條代替頭像
    ring.style.setProperty('--w', wide(size) + 'px'); ring.style.setProperty('--h', tall(size) + 'px'); ring.style.setProperty('--a', avatar(size) + 'px'); ring.style.setProperty('--f', font(size) + 'px');
    list.forEach(function (e) { var p = spots[+e.dataset.at], q = box(+e.dataset.at, size, tight); e.style.height = q[1] + 'px'; e.style.setProperty('--ta', q[0] + 'px'); e.classList.toggle('noface', !q[0]); e.classList.toggle('tagged', !!tags[+e.dataset.at]); e.style.left = Math.round(p[0] - wide(size) / 2) + 'px'; e.style.top = Math.round(p[1] - q[1] / 2) + 'px'; });
  }
  function flag(s) { return Math.round(font(s) * 0.7) + 3; } // 「隊長」布條露在座位上面的高度，每個座位都先留好
  function wide(s) { return Math.max(s, 64); } // 很小的螢幕：縮頭像，名字的寬度留著
  function avatar(s) { return Math.round(s * 0.5); }
  function font(s) { return Math.max(14, Math.min(26, Math.round(s * 0.2))); }
  function tall(s) { return avatar(s) + Math.ceil(font(s) * 2.35) + 8; }
  function middle(v, last, res) {
    var h = '', k = want(), t = team(), c = card(), who = name(v.leader);
    if (N.phase === 'playing' && v.phase === 'look') h = '<p class="big">天黑了，營火升起…</p><p>' + (N.me < 0 ? '大家正在看自己的身分' : v.done[N.me] || N.mine != null ? '等大家看完自己的身分' : '先看自己的身分') + '</p>';
    else if (v.phase === 'pick') h = picking() ? '<p class="big">你是隊長！點 ' + k + ' 個人</p>' + goHTML(t, k) + '<p>討論好就按開始投票</p>' : '<p class="big">👑 ' + who + (t.length === k ? ' 選了這 ' + k + ' 個人' : ' 正在挑人') + '</p>' + goHTML(t, k) + '<p>' + (t.length === k && NET.noLeader() ? '隊長' + (N.who[v.leader].ai ? '是電腦' : '不在') + '，討論好誰按開始都可以' : '大家討論，等隊長開始投票') + '</p>';
    else if (v.phase === 'vote') h = '<p class="big">' + (voting() ? '同意這一隊嗎？' : '投票中…') + '</p>' + goHTML(v.team, k) + (v.rejects === E.REJECTS - 1 ? '<p><b class="warn">再否決一次，壞人就贏了！</b></p>' : '');
    else if (v.phase === 'voted') { var y = last.votes.filter(Boolean).length; h = '<p class="big">' + (last.ok ? '通過，出發！' : '否決，換人當隊長') + '</p><p>同意 ' + y + '・反對 ' + (v.n - y) + '</p>'; }
    else if (v.phase === 'quest') h = '<p class="big">' + (going() ? '你要讓任務…' : '任務進行中…') + '</p>' + goHTML(v.team, k) + (going() ? '<p>' + (isEvil() ? '出什麼不會有人知道是你' : '好人只能出成功') + '</p>' : '');
    else if (v.phase === 'quested') h = '<p class="big ' + (res.ok ? 'good' : 'bad') + '">任務' + (res.ok ? '成功！' : '失敗…') + '</p><p>' + (res.fails ? res.fails + ' 張失敗' + (res.ok ? '，但這次要兩張才算' : '') : '全部都是成功') + '</p>';
    else if (v.phase === 'kill') h = '<p class="big">' + (killing() ? '誰是梅林？' : name(v.killer) + ' 正在找梅林…') + '</p><p>' + (killing() ? '點一個人，猜中就逆轉獲勝' : c && c.role === 'merlin' ? '不要露出馬腳！' : '好人完成三個任務，只剩最後一關') + '</p>';
    else if (v.phase === 'over') h = '<p class="big">' + (v.winner === 'good' ? '好人贏了！' : '壞人贏了！') + '</p><p>' + why(v) + '</p>';
    $('av-mid').innerHTML = h;
  }
  function why(v) { return v.why === 'reject' ? '連續否決五次' : v.why === 'quest' ? '三個任務失敗' : v.why === 'kill' ? '刺客猜中了，' + name(v.target) + ' 就是梅林' : '刺客猜 ' + name(v.target) + '，猜錯了'; }
  function lostText() { return BR.lostText(N.lost); }
  function buttons(v) {
    var foot = '', yes = '', no = '', dis = NET.sending(), dim = false, yb = $('av-yes'), nb = $('av-no');
    var gone = NET.offNames(), warn = N.lost || gone.length;
    if (N.lost) foot = lostText(); else if (gone.length) foot = gone.length > 1 ? gone[0] + ' 等 ' + gone.length + ' 個人斷線了' : gone[0] + ' 斷線了，等他回來'; else if (NET.sending()) foot = '送出中…'; else if (N.me < 0) foot = '👀 觀戰中，下一局就能玩';
    else if (N.mine != null && v.phase === 'vote' && !v.done.every(Boolean)) foot = '你投了' + (N.mine ? '同意' : '反對') + '，等其他人'; else if (N.mine != null && v.phase === 'quest') foot = '出好了，等其他人';
    if (picking()) { yes = S.team.length === want() ? '開始投票' : '還差 ' + (want() - S.team.length) + ' 個人'; dim = S.team.length !== want(); }
    else if (mine('pick') && NET.noLeader() && v.team.length === want()) yes = '討論好了，開始投票';
    else if (voting()) { yes = seal(0, '同意'); no = seal(1, '反對'); } else if (going()) { yes = seal(2, '成功'); no = seal(3, '失敗'); }
    else if (killing()) { yes = S.to >= 0 ? '就是 ' + BR.esc((N.who[S.to] || {}).name || '') : '先點一個人'; dim = S.to < 0; }
    else if (mine('look') && !v.done[N.me] && N.mine == null) yes = '看我的身分'; else if (N.phase === 'playing' && NET.isHost() && (v.phase === 'voted' || v.phase === 'quested')) yes = '下一步 ▶'; else if (N.phase === 'over') yes = '看結果';
    $('av-foot').textContent = foot; $('av-foot').classList.toggle('hidden', !foot); $('av-foot').classList.toggle('warn', !!warn);
    yb.innerHTML = yes; yb.disabled = dis || dim; yb.classList.toggle('hidden', !yes); nb.innerHTML = no; nb.disabled = dis; nb.classList.toggle('hidden', !no);
    $('av-id').classList.toggle('hidden', !card() || v.phase === 'over' || v.phase === 'look'); $('av-id').innerHTML = '<i class="av-back"></i><span>' + (S.open ? '蓋起來' : '身分') + '</span>';
  }
  function press(yes) {
    BR.ensureAudio(); var v = N.v; if (!v) return; if (N.phase === 'over') { BR.sfx('click'); showOver(); return; } BR.sfx('b2-select');
    if (picking()) { if (S.team.length === want()) NET.act('call', { team: S.team }); } else if (mine('pick')) NET.act('call');
    else if (voting()) NET.act('vote', { yes: yes }); else if (going()) { if (!yes && !isEvil()) { BR.toast('好人只能出成功'); return; } NET.act('quest', { yes: yes }); }
    else if (killing()) { if (S.to >= 0) NET.act('kill', { to: S.to }); } else if (mine('look')) { showCard(); return; } else if (v.phase === 'voted' || v.phase === 'quested') NET.skip(); draw();
  }
  function tap(i) {
    if (picking()) { var k = S.team.indexOf(i); if (k >= 0) S.team.splice(k, 1); else if (S.team.length < want()) S.team.push(i); else { BR.toast('只能選 ' + want() + ' 個人，先點掉一個'); return; } BR.sfx('click'); NET.act('pick', { team: S.team.slice() }); draw(); }
    else if (killing()) { S.to = i; BR.sfx('click'); draw(); }
  }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-avalon'); $('av-voice-home').appendChild(bar); $('av-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('av-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar); $('av-panel').classList.remove('hidden'); S.panel = true;
  }
  function hidePanel() { $('av-voice-home').appendChild($('voice-bar-avalon')); $('av-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function blank() { if (N.v && N.mode) return; ['av-seats', 'av-mid', 'av-track'].forEach(function (i) { $(i).innerHTML = ''; }); ['av-foot', 'av-yes', 'av-no', 'av-id'].forEach(function (i) { $(i).classList.add('hidden'); }); S.key = ''; $('avalon').dataset.mood = ''; }
  function showReady() {
    S.page = 'ready'; blank();
    showPanel('<h2>阿瓦隆</h2><p>圍著營火，找出誰是壞人。5～8 個人玩，人不夠電腦會補。</p>' + (NET.saved() ? '<button class="btn btn-mint" data-av="resume">▶ 回到剛剛的房間</button>' : '') + '<button class="btn btn-mint btn-multi" data-av="rooms">多人遊玩</button>' +
      '<div class="st-sub"><button data-av="help">玩法說明</button><button data-av="avatar">換人物</button></div><div class="st-sub"><button data-av="hall">回大廳</button></div>');
  }
  function help(back) {
    S.page = 'help';
    showPanel('<h2>玩法說明</h2><div class="st-help av-help"><p><b>好人</b>要完成 3 個任務；<b>壞人</b>要弄失敗 3 個。壞人彼此認識，好人不知道誰是誰。</p><p><b>1. 隊長挑人</b>出任務，討論好由隊長按開始投票（隊長是電腦時，誰按都可以）。</p><p><b>2. 全部人投票</b>，超過一半同意才出發。平手算否決，連續否決 5 次壞人贏。</p>' +
      '<p><b>3. 出任務</b>的人偷偷選成功或失敗，好人只能選成功。有一張失敗就失敗（7 人以上的第 4 個任務 ★ 要兩張）。</p><p><b>4. 最後刺殺：</b>好人完成 3 個任務後，刺客猜誰是梅林，猜中就變壞人贏。</p>' +
      '' + [['merlin', '梅林</b>知道誰是壞人。'], ['percival', '派西維爾</b>看得到梅林和莫甘娜，但分不出來。'], ['loyal', '忠臣</b>什麼都不知道。'], ['assassin', '刺客</b>最後猜梅林。'], ['morgana', '莫甘娜</b>假扮梅林。'], ['minion', '爪牙</b>（7 人以上）普通的壞人。']].map(function (x) { return '<p class="who">' + face(x[0]) + '<span><b>' + x[1] + '</span></p>'; }).join('') + '<p>不要把手機給別人看！斷線的人，電腦會先代打。</p></div><button class="btn btn-pink" data-av="' + back + '">知道了</button>');
  }
  function showCard() {
    var c = card(); if (!c || !N.v) return; S.page = 'card'; var r = E.ROLES[c.role];
    showPanel('<div class="av-cardbox"><div class="av-card av-r-' + c.role + (r.evil ? ' evil' : ' good') + '"><div><small>' + (r.evil ? '壞人' : '好人') + '</small><b>' + r.name + '</b></div></div><div class="av-tell"><p>' + TELL[c.role] + '</p>' +
      (c.see.length ? '<div class="av-see"><p><b>' + SEE[c.how] + '</b></p>' + c.see.map(function (i) { return '<span>' + BR.avatarSVG((N.who[i] || {}).avatar, 44, (N.who[i] || {}).name) + name(i) + '</span>'; }).join('') + '</div>' : '') + '</div></div><button class="btn btn-pink" data-av="seen">記住了，蓋起來</button>');
  }
  /* 每個人每一次投什麼：一人一列、一次投票一欄 */
  function voteTable(v) {
    var turn = {}, cols = v.log.map(function (l) { turn[l.q] = (turn[l.q] || 0) + 1; return { l: l, k: turn[l.q] }; });
    return '<div class="av-votes"><table><thead><tr><th>誰</th>' + cols.map(function (c) { return '<th>任務 ' + (c.l.q + 1) + '<br>第 ' + c.k + ' 次</th>'; }).join('') + '</tr></thead><tbody>' + N.who.map(function (_, i) {
      return '<tr><th>' + name(i) + '</th>' + cols.map(function (c) { var y = c.l.votes[i]; return '<td class="' + (y ? 'yes' : 'nay') + '"><b>' + (y ? '贊成' : '反對') + '</b><small>' + (c.l.leader === i ? '👑' : '') + (c.l.team.indexOf(i) >= 0 ? '⚔️' : '') + '&nbsp;</small></td>'; }).join('') + '</tr>';
    }).join('') + '<tr class="sum"><th>結果</th>' + cols.map(function (c) { return '<td>' + (c.l.ok ? '通過' : '否決') + '</td>'; }).join('') + '</tr></tbody></table></div><p class="av-key">👑 隊長　⚔️ 出任務' + (cols.length > 3 ? '　左右滑看更多' : '') + '</p>';
  }
  function showLog() {
    var v = N.v; if (!v) return; S.page = 'log';
    showPanel('<h2>投票紀錄</h2>' + (v.log.length ? voteTable(v) : '') + '<div class="av-log">' + (v.log.length ? v.log.map(function (l, k) { var r = l.ok && v.results[l.q]; return '<div><p><b>任務 ' + (l.q + 1) + '</b>・隊長 ' + name(l.leader) + ' 選了 ' + names(l.team) + '</p>' +
      '<p class="' + (l.ok ? (r ? (r.ok ? 'good' : 'bad') : '') : '') + '">' + (!l.ok ? '否決' : !r ? '通過，出任務中' : r.ok ? '任務成功' + (r.fails ? '（' + r.fails + ' 張失敗）' : '') : '任務失敗（' + r.fails + ' 張失敗）') + '</p></div>'; }).reverse().join('') : '<p>還沒投過票</p>') + '</div><button class="btn btn-pink" data-av="back">返回</button>');
    var box = $('av-panel').querySelector('.av-votes'); if (box) box.scrollLeft = box.scrollWidth; // 先看最新的
  }
  function menu() {
    if (N.phase !== 'playing') return; S.page = 'menu'; var lazy = NET.lazy();
    showPanel('<h2>選單</h2>' + BR.hostLine(N) + '<button class="btn btn-pink" data-av="close">繼續玩</button>' + (lazy.length ? '<p>在等：' + names(lazy) + '</p><div class="st-sub"><button data-av="hurry">一直沒動？請電腦幫他按</button></div>' : '') + '<div class="st-voice"></div><div class="st-sub"><button data-av="music">音樂：' + (window.AvalonMusic && window.AvalonMusic.on() ? '開' : '關') + '</button><button data-av="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-av="help">玩法說明</button>' + (NET.isHost() ? '<button data-av="stop">結束這一局</button>' : '') + '</div><div class="st-sub"><button data-av="hall">' + (!NET.isHost() ? '離開房間' : BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間') + '</button></div>'); BR.updateVoiceUI();
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>自己玩也可以，開新房間後電腦會補滿。</p><div class="st-rooms">' + (list.length ? list.map(function (r) { var full = r.humans >= E.MAX;
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button data-av="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button class="btn btn-mint" data-av="create">開新房間</button><div class="st-sub"><button data-av="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-avalon-meta'); if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return; var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    return '<div class="st-seats av-list">' + N.seats.map(function (s) { return '<div class="' + (s.on ? '' : 'off') + '">' + BR.hostAvatar(BR.avatarSVG(s.avatar, 34, s.name), s.id === N.hostId) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + '</small></div>'; }).join('') + (NET.bots() ? '<div><i>🤖</i><span>電腦</span><small>補 ' + NET.bots() + ' 個</small></div>' : '') + '</div>';
  }
  function startHTML(text) {
    var n = N.seats.length + NET.bots(); if (!NET.isHost()) return '<p class="st-wait">' + (!N.joined ? '正在進房間…' : N.lost ? lostText() : n + ' 個人玩・等房主按開始') + '</p>';
    return '<p>幾個人玩？真人不夠，電腦會補</p><div class="st-choices av-total">' + [5, 6, 7, 8].map(function (k) { return '<button data-av="total" data-v="' + k + '" aria-pressed="' + (n === k) + '"' + (k < N.seats.length ? ' disabled' : '') + '>' + k + ' 人</button>'; }).join('') + '</div><button class="btn btn-pink" data-av="start">' + text + '</button>' + BR.awakeHint();
  }
  function showRoom() { S.page = 'room'; blank(); showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + '<div class="st-voice"></div><div class="st-sub"><button data-av="help">玩法說明</button><button data-av="avatar">換人物</button></div><div class="st-sub"><button data-av="hall">離開房間</button></div>'); BR.updateVoiceUI(); }
  function showOver() {
    var v = N.v; if (!v || v.phase !== 'over') return; S.page = 'over';
    var rows = N.who.map(function (_, i) { return i; }).sort(function (a, b) { return E.ROLES[v.roles[a]].evil - E.ROLES[v.roles[b]].evil || a - b; });
    showPanel('<h2>' + (v.winner === 'good' ? '⚔️ 好人贏了！' : '😈 壞人贏了！') + '</h2><p>' + why(v) + '</p><div class="st-rank av-rank">' + rows.map(function (i) { var r = E.ROLES[v.roles[i]]; return '<div class="' + (r.evil ? 'evil' : 'good') + (i === N.me ? ' me' : '') + '">' + face(v.roles[i]) + '<span>' + name(i) + '</span><small>' + r.name + '</small></div>'; }).join('') + '</div>' +
      startHTML('再玩一局') + '<div class="st-voice"></div><div class="st-sub"><button data-av="log">看紀錄</button><button data-av="hall">離開房間</button></div>'); BR.updateVoiceUI();
  }
  function onNet(why) {
    if (!S.active || !N.mode) return; if (why === 'closed') { NET.leave(); showReady(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    if (N.phase === 'room') { if (S.page !== 'help') showRoom(); return; }
    if (N.phase === 'playing') {
      if (S.game !== N.game) { S.game = N.game; S.open = false; S.dealt = false; hidePanel(); } else if (S.page === 'menu') menu(); else if (S.page === 'room' || S.page === 'over') hidePanel();
      draw(); if (!S.dealt && card() && N.v.phase === 'look' && !N.v.done[N.me]) { S.dealt = true; showCard(); } return;
    }
    draw(); if (S.over !== N.game) { S.over = N.game; BR.sfx(N.me >= 0 && E.ROLES[N.v.roles[N.me]].evil === (N.v.winner === 'evil') ? 'b2-win' : 'b2-lose'); showOver(); } else if (S.page === 'over') showOver();
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() { S.active = true; BR.showScreen('avalon'); S.over = 0; S.game = 0; S.key = ''; showReady(); scene(); }
  function leave() { NET.leave(); hidePanel(); blank(); S.active = false; BR.backToHall(); }
  function goBack() { if (!N.mode) showReady(); else if (N.phase === 'room') showRoom(); else if (N.phase === 'over') showOver(); else { hidePanel(); draw(); } }
  function onPanel(b) {
    var a = b.dataset.av, v = b.dataset.v;
    if (a === 'avatar') { BR.openAvatarPicker(); return; } if (a === 'music') { if (window.AvalonMusic) window.AvalonMusic.toggle(); menu(); return; } if (a === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'rooms') { S.roomSig = ''; showRooms(); } else if (a === 'create') { S.game = 0; S.over = 0; NET.create(); }
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { S.game = 0; S.over = 0; NET.join(r); } }
    else if (a === 'resume') { S.game = 0; S.over = 0; if (!NET.resume()) showReady(); }
    else if (a === 'total') NET.setTotal(+v); else if (a === 'start') NET.start(); else if (a === 'close') { hidePanel(); draw(); } else if (a === 'ready') showReady(); else if (a === 'menu') menu(); else if (a === 'back') goBack(); else if (a === 'log') showLog();
    else if (a === 'help') help(S.page === 'menu' ? 'menu' : 'back');
    else if (a === 'seen') { hidePanel(); S.open = false; if (mine('look') && !N.v.done[N.me]) NET.act('ready'); draw(); }
    else if (a === 'hurry') { NET.hurry(); hidePanel(); draw(); }
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && N.phase === 'playing' && (N.me >= 0 || NET.isHost()) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '不算輸贏，再按一次' : NET.isHost() ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次'; return; }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function bind() {
    $('btn-enter-avalon').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('av-menu').addEventListener('click', function () { BR.sfx('click'); if (N.phase === 'over') showOver(); else menu(); }); $('av-log').addEventListener('click', function () { BR.sfx('click'); showLog(); });
    $('av-id').addEventListener('click', function () { BR.sfx('click'); S.open = !S.open; draw(); if (S.open) showCard(); });
    $('av-seats').addEventListener('click', function (e) { var b = e.target.closest('[data-seat]'); if (b && !b.disabled) tap(Number(b.dataset.seat)); });
    $('av-yes').addEventListener('click', function () { press(true); }); $('av-no').addEventListener('click', function () { press(false); });
    $('av-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-av]'); if (b) onPanel(b); });
    window.addEventListener('resize', function () { if (S.active) place(); });
    setInterval(function () { if (!S.active || N.phase !== 'playing') return; if (N.sent && !NET.sending()) { N.sent = ''; if (N.v && !N.v.done[N.me]) N.mine = null; draw(); } }, 250); // 送出去沒回音：讓他可以再按一次
    setInterval(function () { if (!N.mode) onRooms(); }, 2000); N.onChange = onNet; N.onRooms = onRooms;
    for (var i = 0, h = ''; i < 16; i++) h += '<i style="left:' + (18 + (i * 37) % 64) + '%;animation-delay:-' + (i * 0.83).toFixed(2) + 's;animation-duration:' + (4 + (i * 7) % 5) + 's"></i>'; $('av-sparks').innerHTML = h;
  }
  bind();
  if (window.AvalonArt) {
    var A = window.AvalonArt, css = document.createElement('style'); css.textContent = Object.keys(A.role || {}).map(function (r) { return '#avalon .av-r-' + r + '{background-image:url(' + A.role[r] + ')}'; }).join('') + '#avalon .av-back{background-image:url(' + A.back + ')}#avalon .av-seal{background-image:url(' + A.seal + ')}'; document.head.appendChild(css);
    $('avalon').style.setProperty('--wood', 'url(' + A.wood + ')'); $('avalon').classList.add('art'); [].forEach.call(document.querySelectorAll('.av-camp'), function (e) { e.style.backgroundImage = 'url(' + window.AvalonArt.camp + ')'; }); if (document.querySelector('link[href*="old-ipad"]')) $('avalon').classList.add('still'); } // 舊 iPad：火焰不動，免得卡
  window.Avalon = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { av: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { av: same ? 'resume' : 'create' } }); }, onAvatarChange: function () { if (S.active && N.mode) NET.updateMe(); }, debug: function () { return S; } };
})();
