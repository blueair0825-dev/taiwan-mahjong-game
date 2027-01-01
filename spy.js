/* 誰是臥底 spy.js — 畫面：我的詞、輪流講、投票、公布、房間、寫題目。規則在 spy-engine.js，房間在 spy-net.js */
(function () {
  'use strict';
  var E = window.SpyEngine, W = window.SpyWords, NET = window.SpyNet, BR = window.__spyBridge;
  if (!E || !NET || !BR) return;
  var N = NET.state, S = { active: false, page: '', panel: false, pick: -1, key: '', over: 0, game: 0, hide: false, guessKey: '', guessSent: '' };
  function $(id) { return document.getElementById(id); }
  function name(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function names(a) { return a.map(name).join('、'); }
  function alive() { return N.me >= 0 && N.v && !!N.v.alive[N.me]; }
  function speaker() { return N.v && N.v.phase === 'talk' ? N.v.order[N.v.at] : -1; }
  function canVote() { var v = N.v; return N.phase === 'playing' && v && v.phase === 'vote' && alive() && !v.done[N.me] && N.myVote == null && v.cands.some(function (c) { return c !== N.me; }); }
  function spyOut() { return N.v && N.v.show ? N.v.show.out : -1; }
  function isSpy() { return N.me >= 0 && N.me === spyOut() && N.v && (N.v.phase === 'guess' || N.v.phase === 'judge'); }
  function canJudge() { var v = N.v; return N.phase === 'playing' && v && v.phase === 'judge' && N.me >= 0 && N.me !== spyOut() && v.guess && !v.guess.judgeDone[N.me]; }
  function myJudge() { try { var x = JSON.parse(localStorage.getItem('catmj-spy-judge') || 'null'); return x && N.v && x.game === N.game && x.text === N.v.guess.text ? x.v : null; } catch (e) { return null; } }
  function setMyJudge(v) { try { if (v == null) localStorage.removeItem('catmj-spy-judge'); else localStorage.setItem('catmj-spy-judge', JSON.stringify({ game: N.game, text: N.v.guess.text, v: v })); } catch (e) {} }

  /* ---------- 桌面 ---------- */
  function draw() {
    var v = N.v; if (!v || !S.active) return;
    var key = N.game + '/' + v.ply, sp = speaker(), vote = canVote(), s = v.phase === 'show' || v.phase === 'guess' || v.phase === 'judge' || v.phase === 'over' ? v.show : null, h = '', foot = '';
    if (key !== S.key) {
      S.key = key; S.pick = -1;
      if (v.phase === 'talk' && sp === N.me) BR.sfx('turn-mine'); else if (v.phase === 'vote') BR.sfx('st-ten'); else if (v.phase === 'show') BR.sfx(s.spy ? 'b2-win' : 'b2-lose'); else if ((v.phase === 'guess' && isSpy()) || (v.phase === 'judge' && canJudge())) BR.sfx('turn-mine');
    }
    $('spy').dataset.mode = v.phase; $('spy').dataset.n = v.n > 6 ? 'many' : 'few';
    var off = function (i) { return NET.off(i) === 2 ? '斷線' : NET.off(i) ? '不在' : ''; }; // 斷線＝還在等他
    $('sp-seats').innerHTML = N.who.map(function (w, i) {
      var at = v.order.indexOf(i), small = !v.alive[i] ? (s && s.out === i ? (s.spy ? '是臥底！' : '不是臥底') : '出局') : off(i) ? off(i) :
        v.phase === 'talk' ? (i === sp ? '🎤 正在講' : at < 0 ? '等一下' : at < v.at ? '講過了' : '第 ' + (at + 1) + ' 個講') : v.phase === 'vote' ? (v.done[i] ? '投好了' : '想一下…') : s && s.votes[i] >= 0 ? '投給 ' + name(s.votes[i]) : '沒投';
      if (v.phase === 'guess') small = i === spyOut() ? (off(i) || '猜詞中') : off(i) || '等臥底猜詞';
      else if (v.phase === 'judge') small = i === spyOut() ? '是臥底！' : off(i) ? off(i) : v.guess.judgeDone[i] ? '認定投好了' : '認定中…';
      else if (s && !v.alive[i] && s.votes[i] >= 0 && s.out !== i) small = '出局';
      var ok = vote && i !== N.me && v.cands.indexOf(i) >= 0, cls = 'sp-seat' + (i === N.me ? ' me' : '') + (i === sp ? ' turn' : '') + (!v.alive[i] && !(s && s.out === i) ? ' dead' : '') + (s && s.out === i ? ' out' : '') + (ok ? ' can' : '') + (ok && S.pick === i ? ' pick' : '') + (w.name.length > 4 ? ' long' : '');
      return '<button type="button" class="' + cls + '" data-seat="' + i + '"' + (ok ? ' aria-pressed="' + (S.pick === i) + '"' : ' disabled') + '>' + BR.hostAvatar(BR.avatarSVG(w.avatar, 38, w.name), w.id === N.hostId) + '<span><b>' + name(i) + '</b><small>' + small + '</small></span>' + (s && s.count[i] ? '<em>' + s.count[i] + ' 票</em>' : '') + '</button>';
    }).join('');
    var card = $('sp-word'); card.classList.toggle('hidden', N.me < 0);
    card.innerHTML = S.hide ? '<small>我的詞蓋住了</small><b>點一下看</b>' : '<small>我的詞（點一下蓋住）</small><b>' + (N.word ? BR.esc(N.word) : '發詞中…') + '</b>'; card.classList.toggle('cover', S.hide);
    if (v.phase === 'talk') h = '<p>第 ' + v.round + ' 輪' + (v.again ? '・' + names(v.cands) + ' 同票，再講一句' : '') + '</p>' + (sp === N.me ? '<p class="big">輪到你！</p><p>講一句話形容你的詞，不能把詞講出來</p>' : '<p class="big">' + name(sp) + ' 正在講</p><p class="sp-tip">仔細聽，誰的詞跟你不一樣？</p>');
    else if (v.phase === 'vote') h = '<p class="big">' + (v.again ? '重投一次：誰是臥底？' : '誰是臥底？') + '</p><p>' + (vote ? '點一個人，再按投票' : !alive() ? '等大家投票' : N.myVote != null ? '你投給 ' + name(N.myVote) + '，等其他人' : v.done[N.me] ? '投好了，等其他人' : '這次由其他人投') + '</p>';
    else if (v.phase === 'guess') {
      if (isSpy()) h = '<p class="big">你是臥底！最後機會</p><p>猜大家的詞，60 秒、只能送出一次</p><input id="sp-guess" type="text" maxlength="16" placeholder="打大家的詞" aria-label="猜大家的詞" autocomplete="off"><p class="sp-tip">你的詞是「' + BR.esc(N.word || '') + '」，不要猜自己的詞</p>';
      else h = '<p class="big">' + name(spyOut()) + ' 是臥底！</p><p>' + (NET.off(spyOut()) === 2 ? '臥底斷線了，等他回來猜詞…' : '臥底猜詞中，大家先不要出聲、不要給提示') + '</p><p class="sp-tip">猜中大家的詞，臥底就翻盤贏了</p>';
    }
    else if (v.phase === 'judge') {
      var mj = myJudge(), done = N.me >= 0 && v.guess.judgeDone[N.me];
      h = '<p>臥底猜的是</p><p class="big sp-guess-word">「' + BR.esc(v.guess.text || '') + '」</p>' +
        (canJudge() ? '<p>這樣算猜中大家的詞嗎？</p><div class="sp-judge"><button type="button" data-judge="1">算對</button><button type="button" data-judge="0">不算</button></div>'
          : N.me === spyOut() ? '<p>等平民認定，大家先不要出聲</p>'
          : done ? '<p>你投了「' + (mj === 1 ? '算對' : mj === 0 ? '不算' : '認定') + '」，等其他人</p>'
          : '<p>等平民認定</p>');
    }
    else if (s) h = s.out >= 0 ? '<p class="big">' + name(s.out) + ' 出局</p><p class="' + (s.spy ? 'good' : 'bad') + '">' + (s.spy ? '抓到了，就是臥底！' + (v.phase === 'show' ? '但他還有猜詞翻盤的機會' : '') : '不是臥底…') + '</p>' : '<p class="big">' + (s.tie.length ? '同票！' : '沒有人投票') + '</p><p>' + (s.tie.length && !s.again ? names(s.tie) + ' 再講一句，重投一次' : '這次沒有人出局') + '</p>';
    if (!(v.phase === 'guess' && isSpy() && S.guessKey === key && $('sp-guess'))) { $('sp-mid').innerHTML = h; S.guessKey = v.phase === 'guess' && isSpy() ? key : ''; } // 打字中不要重畫輸入框，免得字不見
    if (N.lost) foot = BR.lostText(N.lost); else if (NET.sending()) foot = '送出中…'; else if (v.phase === 'guess') foot = isSpy() ? '想好再送，送出不能改' : '大家先不要出聲'; else if (v.phase === 'judge') foot = canJudge() ? '只能投一次，不能改' : '等認定結果'; else if (N.me < 0) foot = '👀 觀戰中，下一局就能玩'; else if (!alive() && N.phase === 'playing') foot = '你出局了，先不要講出你的詞喔！';
    $('sp-foot').textContent = foot; $('sp-foot').classList.toggle('hidden', !foot); $('sp-foot').classList.toggle('room-lost', !!N.lost);
    var b = $('sp-act'), t = '', play = N.phase === 'playing'; b.disabled = NET.sending();
    if (play && sp >= 0 && sp === N.me) t = '我講完了'; else if (vote) { t = S.pick >= 0 ? '投給 ' + (N.who[S.pick] || {}).name : '先點一個人'; if (S.pick < 0) b.disabled = true; }
    else if (play && v.phase === 'guess' && isSpy()) { t = S.guessSent === key ? '送出中…' : '送出答案'; if (S.guessSent === key) b.disabled = true; }
    else if (play && NET.isHost() && v.phase === 'show') t = s && s.spy ? '臥底猜詞 ▶' : '下一步 ▶'; else if (N.phase === 'over') t = '看結果';
    b.textContent = t; b.classList.toggle('hidden', !t); $('sp-skip').classList.toggle('hidden', !(play && NET.isHost() && sp >= 0 && sp !== N.me)); clock();
  }
  function clock() {
    var t = Math.ceil(NET.left() / 1000), on = N.phase === 'playing' && N.v && N.v.phase !== 'show' && t > 0; $('sp-time').textContent = on ? t : ''; $('sp-time').classList.toggle('low', on && t <= 10);
    if (on && (t === 8 || t === 3) && (speaker() === N.me || canVote() || (N.v.phase === 'guess' && isSpy()) || canJudge()) && S.beep !== S.key + '/' + t) { S.beep = S.key + '/' + t; BR.sfx('turn-mine'); }
  }
  function press() {
    BR.ensureAudio(); if (N.phase === 'over') { BR.sfx('click'); showOver(); return; } var v = N.v; if (N.phase !== 'playing' || !v) return;
    if (v.phase === 'talk' && speaker() === N.me) { BR.sfx('b2-select'); NET.act('said'); }
    else if (v.phase === 'guess' && isSpy()) { var inp = $('sp-guess'), txt = inp ? inp.value.trim() : ''; if (!txt) { BR.toast('先打大家的詞'); return; } S.guessSent = N.game + '/' + v.ply; BR.sfx('b2-select'); NET.act('guess', { text: txt }); }
    else if (canVote() && S.pick >= 0) { BR.sfx('b2-select'); NET.act('vote', { to: S.pick }); }
    else if (v.phase === 'show') { BR.sfx('click'); NET.skip(); } draw();
  }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-spy'); $('sp-voice-home').appendChild(bar); $('sp-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('sp-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar); $('sp-panel').classList.remove('hidden'); S.panel = true;
  }
  function hidePanel() { $('sp-voice-home').appendChild($('voice-bar-spy')); $('sp-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function blank() { if (N.v && N.mode) return; ['sp-seats', 'sp-mid', 'sp-word', 'sp-time'].forEach(function (i) { $(i).innerHTML = ''; }); ['sp-word', 'sp-act', 'sp-skip', 'sp-foot'].forEach(function (i) { $(i).classList.add('hidden'); }); S.key = ''; }
  function showReady() {
    S.page = 'ready'; blank();
    showPanel('<h2>誰是臥底</h2><p>4～8 個真人一起玩。坐在一起，或開遊戲裡的語音。</p>' + (NET.saved() ? '<button class="btn btn-mint" data-sp="resume">▶ 回到剛剛的房間</button>' : '') + '<button class="btn btn-mint btn-multi" data-sp="rooms">多人遊玩</button>' +
      '<div class="st-sub"><button data-sp="help">玩法說明</button><button data-sp="avatar">換人物</button></div><div class="st-sub"><button data-sp="words">✏️ 我們家的題目</button></div><div class="st-sub"><button data-sp="hall">回大廳</button></div>');
  }
  function help(back) {
    S.page = 'help';
    showPanel('<h2>玩法說明</h2><div class="st-help sp-help"><p>大家的詞都一樣，只有<b>一個人（臥底）</b>拿到很像的另一個詞。<b>沒有人知道自己是不是臥底。</b></p><p><b>1. 輪流講一句</b>形容自己的詞，不能把詞講出來，講完按「我講完了」。</p>' +
      '<p><b>2. 投票</b>，最高票出局。同票的人再講一句，重投一次；還是同票就沒人出局。</p><p><b>3. 臥底猜詞：</b>臥底被抓到還沒結束！他有 60 秒打字猜大家的詞，只能猜一次，大家先不要出聲。猜中臥底翻盤得 3 分；答案接近就由平民投票認定（60 秒，算對的人多就算猜中）；猜錯其他人每人 1 分。</p><p><b>4. 輸贏：</b>剩 3 個人（4 人玩是剩 2 個）臥底還在，臥底得 3 分。</p><p>講話 60 秒、投票 45 秒，時間到就跳過。有人斷線會停下來等他，房主可以按「不等了」跳過。出局的人先不要講出自己的詞。</p></div><button class="btn btn-pink" data-sp="' + back + '">知道了</button>');
  }
  function menu() {
    if (N.phase !== 'playing') return; S.page = 'menu';
    showPanel('<h2>選單</h2>' + BR.hostLine(N) + '<button class="btn btn-pink" data-sp="close">繼續玩</button><div class="st-voice"></div><div class="st-sub"><button data-sp="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-sp="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-sp="help">玩法說明</button>' + (NET.isHost() ? '<button data-sp="stop">結束這一局</button>' : '') + '</div><div class="st-sub"><button data-sp="hall">' + (!NET.isHost() ? '離開房間' : BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間') + '</button></div>'); BR.updateVoiceUI();
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>要 4～8 個人。</p><div class="st-rooms">' + (list.length ? list.map(function (r) { var full = r.humans >= E.MAX;
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button data-sp="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button class="btn btn-mint" data-sp="create">開新房間</button><div class="st-sub"><button data-sp="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-spy-meta'); if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return; var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    return '<div class="st-seats sp-list">' + N.seats.map(function (s) { var p = N.score[s.id]; return '<div class="' + (s.on ? '' : 'off') + '">' + BR.hostAvatar(BR.avatarSVG(s.avatar, 34, s.name), s.id === N.hostId) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + (p ? '・' + p + ' 分' : '') + '</small></div>'; }).join('') + '</div>';
  }
  function startHTML(text) {
    var n = N.seats.filter(function (s) { return s.on; }).length;
    if (!NET.isHost()) return '<p class="st-wait">' + (!N.joined ? '正在進房間…' : '題目：' + W[N.theme].name + '・' + (N.lost ? BR.lostText(N.lost) : n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : '等房主按開始')) + '</p>';
    return '<div class="st-choices sp-themes">' + Object.keys(W).map(function (k) { return '<button data-sp="theme" data-v="' + k + '" aria-pressed="' + (N.theme === k) + '">' + W[k].name + '</button>'; }).join('') + '</div>' + (N.theme === 'home' ? '<p class="sp-note">能用的有 ' + NET.homePairs().length + ' 題（寫的人在玩，就不會抽到他寫的）</p>' : '') +
      '<button class="btn btn-pink" data-sp="start"' + (n < E.MIN ? ' disabled' : '') + '>' + (n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : text) + '</button>' + BR.awakeHint();
  }
  function showRoom() { S.page = 'room'; blank(); showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + '<div class="st-voice"></div><div class="st-sub"><button data-sp="help">玩法說明</button><button data-sp="words">✏️ 寫題目</button></div><div class="st-sub"><button data-sp="avatar">換人物</button><button data-sp="hall">離開房間</button></div>'); BR.updateVoiceUI(); }
  function showOver() {
    var v = N.v; if (!v || v.phase !== 'over') return; S.page = 'over'; var spy = v.winner === 'spy';
    var rows = N.who.map(function (w, i) { return { i: i, p: N.score[w.id] || 0 }; }).sort(function (a, b) { return b.p - a.p; });
    var gu = v.guess, gtxt = '';
    if (gu && gu.result) {
      var yes = (gu.judge || []).filter(function (x) { return x === 1; }).length, no = (gu.judge || []).filter(function (x) { return x === 0; }).length;
      gtxt = '<p>臥底猜「<b>' + BR.esc(gu.text || '（沒猜）') + '</b>」：' +
        (gu.result === 'right' ? '猜中了，臥底翻盤！' : gu.result === 'pass' ? '平民認定算對（算對 ' + yes + ' 票、不算 ' + no + ' 票），臥底翻盤！' :
         gu.result === 'fail' ? '平民認定不算（算對 ' + yes + ' 票、不算 ' + no + ' 票）' : gu.result === 'timeout' ? '時間到沒猜，平民贏' : '猜錯了，平民贏') + '</p>' +
        (gu.judge && gu.judge.some(function (x) { return x >= 0; }) ? '<p class="sp-judge-list">' + N.who.map(function (w, i) { return i === v.spy ? '' : name(i) + '：' + (gu.judge[i] === 1 ? '算對' : gu.judge[i] === 0 ? '不算' : '沒投'); }).filter(Boolean).join('・') + '</p>' : '');
    }
    showPanel('<h2>' + (spy ? (gu && gu.result ? '🕵️ 臥底猜中，翻盤贏了！' : '🕵️ 臥底贏了！') : '🎉 抓到臥底了！') + '</h2><div class="sp-answer"><p>臥底是 <b>' + name(v.spy) + '</b></p>' + gtxt + '<div><span><small>大家的詞</small><b>' + BR.esc(E.normWord(v.words[0])) + '</b></span><span class="spy"><small>臥底的詞</small><b>' + BR.esc(E.normWord(v.words[1])) + '</b></span></div></div>' +
      '<div class="st-rank sp-rank">' + rows.map(function (r) { var plus = (r.i === v.spy) === spy ? (spy ? E.SPYWIN : E.WIN) : 0; return '<div' + (r.i === N.me ? ' class="me"' : '') + '>' + BR.avatarSVG(N.who[r.i].avatar, 28, N.who[r.i].name) + '<span>' + name(r.i) + '</span><small>' + (plus ? '+' + plus + '・' : '') + r.p + ' 分</small></div>'; }).join('') + '</div>' +
      startHTML('再玩一局') + '<div class="st-voice"></div><div class="st-sub"><button data-sp="peek">看投票</button><button data-sp="hall">離開房間</button></div>'); BR.updateVoiceUI();
  }
  function showWords(a, b) { // 只列自己寫的：別人寫的看到就不好玩了
    S.page = 'words'; var me = String(BR.state.nickname || '').trim(), all = NET.words(), mine = all.filter(function (p) { return p.by === me; });
    showPanel('<h2>我們家的題目</h2><p>寫兩個很像的詞，題目選「我們家」就會抽到。<b>你在玩的時候，不會抽到你寫的。</b><br>網路上沒有密碼，不要寫電話、地址。</p><form class="sp-form" autocomplete="off"><input id="sp-a" type="text" maxlength="' + E.LEN + '" placeholder="例：豆漿" aria-label="第一個詞" value="' + BR.esc(a || '') + '"><input id="sp-b" type="text" maxlength="' + E.LEN + '" placeholder="例：牛奶" aria-label="很像的詞" value="' + BR.esc(b || '') + '"><button>加入</button></form>' +
      '<p class="sp-note">全家共有 ' + all.length + ' 題，下面是你寫的</p><div class="sp-words">' + (mine.length ? mine.map(function (p) { return '<div><span>' + BR.esc(p.a) + '／' + BR.esc(p.b) + '</span><button data-sp="del" data-v="' + BR.esc(p.id) + '">刪除</button></div>'; }).join('') : '<p>你還沒寫題目</p>') + '</div><div class="st-sub"><button data-sp="back">返回</button></div>');
  }
  function reWords() { if (S.page === 'words' && S.panel) { var a = $('sp-a').value, b = $('sp-b').value, f = document.activeElement && document.activeElement.id; showWords(a, b); if (f === 'sp-a' || f === 'sp-b') $(f).focus(); } }
  function addWord() {
    var a = E.normWord($('sp-a').value), b = E.normWord($('sp-b').value), k = E.key([a, b]); if (!a || !b || a === b) { BR.toast('要寫兩個不一樣的詞'); return; }
    if (NET.words().some(function (p) { return E.key([p.a, p.b]) === k; })) { BR.toast('這題已經有了'); return; } if (NET.words().length >= E.WORDS) { BR.toast('題目滿了，先刪掉幾題'); return; }
    if (S.adding) return; S.adding = true; NET.addWord(a, b, function (ok) { S.adding = false; BR.toast(ok ? '加好了' : '連不上，沒有加成功'); if (ok && S.page === 'words' && S.panel) showWords(); });
  }
  function onNet(why) {
    if (!S.active || !N.mode) return; if (why === 'closed') { NET.leave(); showReady(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    if (N.phase === 'room') { if (S.page !== 'help' && S.page !== 'words') showRoom(); return; }
    if (N.phase === 'playing') { if (S.game !== N.game || (S.page && S.page !== 'menu' && S.page !== 'help')) { if (S.game !== N.game) S.hide = false; S.game = N.game; hidePanel(); } draw(); return; }
    draw(); if (S.over !== N.game) { S.over = N.game; BR.sfx(((N.me === N.v.spy) === (N.v.winner === 'spy')) ? 'b2-win' : 'b2-lose'); showOver(); } else if (S.page === 'over') showOver();
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() { S.active = true; BR.showScreen('spy'); S.over = 0; S.game = 0; S.key = ''; showReady(); }
  function leave() { NET.leave(); hidePanel(); blank(); S.active = false; BR.backToHall(); }
  function goBack() { if (!N.mode) showReady(); else if (N.phase === 'room') showRoom(); else if (N.phase === 'over') showOver(); else hidePanel(); }
  function onPanel(b) {
    var a = b.dataset.sp, v = b.dataset.v;
    if (a === 'avatar') { BR.openAvatarPicker(); return; } if (a === 'music') { BR.toggleMusic(); menu(); return; } if (a === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'rooms') { S.roomSig = ''; showRooms(); } else if (a === 'create') { S.game = 0; S.over = 0; NET.create(); }
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { S.game = 0; S.over = 0; NET.join(r); } }
    else if (a === 'resume') { S.game = 0; S.over = 0; if (!NET.resume()) showReady(); }
    else if (a === 'theme') NET.setTheme(v); else if (a === 'start') NET.start(); else if (a === 'close' || a === 'peek') { hidePanel(); draw(); }
    else if (a === 'ready') showReady(); else if (a === 'menu') menu(); else if (a === 'back') goBack();
    else if (a === 'help') help(S.page === 'menu' ? 'menu' : 'back');
    else if (a === 'words') { showWords(); NET.loadWords(reWords); }
    else if (a === 'del') { if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '刪掉？'; return; } NET.delWord(v, function (ok) { if (!ok) BR.toast('連不上，沒有刪成功'); reWords(); }); }
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && N.phase === 'playing' && (N.me >= 0 || NET.isHost()) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '不算輸贏，再按一次' : NET.isHost() ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次'; return; }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function bind() {
    $('btn-enter-spy').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('sp-menu').addEventListener('click', function () { BR.sfx('click'); if (N.phase === 'over') showOver(); else menu(); });
    $('sp-word').addEventListener('click', function () { S.hide = !S.hide; BR.sfx('click'); draw(); });
    $('sp-seats').addEventListener('click', function (e) { var b = e.target.closest('[data-seat]'); if (b && !b.disabled && canVote()) { S.pick = Number(b.dataset.seat); BR.sfx('click'); draw(); } });
    $('sp-act').addEventListener('click', press); $('sp-skip').addEventListener('click', function () { BR.sfx('click'); NET.skip(); });
    $('sp-mid').addEventListener('click', function (e) { var b = e.target.closest('[data-judge]'); if (!b || !canJudge()) return; var ok = Number(b.dataset.judge); setMyJudge(ok); BR.ensureAudio(); BR.sfx('b2-select'); NET.act('judge', { ok: ok }); draw(); });
    $('sp-mid').addEventListener('keydown', function (e) { if (e.target.id === 'sp-guess' && e.key === 'Enter') { e.preventDefault(); press(); } });
    $('sp-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-sp]'); if (b) onPanel(b); });
    $('sp-panel').addEventListener('submit', function (e) { e.preventDefault(); addWord(); });
    setInterval(function () { if (!S.active || N.phase !== 'playing') return; clock(); if (N.sent && !NET.sending()) { N.sent = ''; if (N.v && N.v.phase === 'vote' && !N.v.done[N.me]) N.myVote = null; if (N.v && N.v.phase === 'judge' && N.me >= 0 && !N.v.guess.judgeDone[N.me]) setMyJudge(null); if (N.v && N.v.phase === 'guess') S.guessSent = ''; draw(); } }, 250); // 送出去沒回音：讓他可以再按一次
    setInterval(function () { if (!N.mode) onRooms(); }, 2000); N.onChange = onNet; N.onRooms = onRooms;
  }
  bind();
  window.Spy = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { sp: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { sp: same ? 'resume' : 'create' } }); }, onAvatarChange: function () { if (S.active && N.mode) NET.updateMe(); }, debug: function () { return S; } };
})();
