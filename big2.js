/* 歡樂大老二 big2.js — UI + 連線（房主裁判制，走既有 MQTT/語音） */
(function () {
  'use strict';
  var B = window.Big2Engine;
  var BR = window.__big2Bridge || null; // app.js bridge（app.js 先載入）
  var B2 = {
    active: false, mode: null, // single | host | guest
    token: null, roomName: '', mySeat: 0,
    seats: [null, null, null, null], // host/single 權威座位 {clientId,name,avatar,ai,connected,money}
    game: null, phase: 'lobby', round: 0, settle: null,
    view: null, selected: {}, sortMode: 'size',
    hintIdx: -1, hintSig: '', statusMsg: '', statusTimer: null,
    aiTimer: null, pingTimer: null, joinTimer: null, watchdog: null,
    guestLastSeen: {}, lastHostSeen: 0, chat: [], chatUnread: 0,
    amounts: [50, 30, 20], pendingAmounts: [50, 30, 20], draftAmounts: [50, 30, 20],
    lastTurnSeat: -1, lastSfxKey: '',
    // 觀戰：spectator=自己在觀戰（這時 mySeat 是正在看的那家）；specs=房主的權威名單
    spectator: false, specs: [], wantSeq: 0, kickAsk: '',
    variant: 'big2' // big2 一般大老二 | idiot 白癡大老二（可以接桌上的牌）
  };
  function isIdiot(v) { return (v || B2.variant) === 'idiot'; }
  function normVariant(x) { return x === 'idiot' ? 'idiot' : 'big2'; }
  function gameName(v) { return isIdiot(v) ? '白癡大老二' : '大老二'; }
  function lbGameKey(v) { return isIdiot(v) ? 'idiot2' : 'big2'; } // 排行榜分開算
  function hallViewOf(v) { return isIdiot(v) ? 'idiot2' : 'big2'; }
  /* 白癡大老二：現在輪到的人能不能接桌上的牌（不到 5 張就能接，不管哪一家出的） */
  function viewCanConnect(v) {
    return !!v && isIdiot(v.variant) && v.phase === 'playing' && !!v.current &&
      B.connectAllowed({ count: v.current.cards.length }, v.currentSeat, v.turn);
  }
  var SORT_LABEL = { size: '照大小排', combo: '組合排', suit: '照花色排' };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return BR.esc(s); }
  function toast(m) { BR.toast(m); }
  function me() {
    return { clientId: BR.state.clientId, name: BR.currentName('家人'), avatar: BR.state.avatarId };
  }
  function aiSeat(i) {
    return { clientId: 'ai-' + i, name: BR.AI_NAMES[i % 3], avatar: BR.AI_AVATARS[i % 3],
      ai: true, connected: true, money: 0 };
  }
  /* 新來的電腦挑一個桌上沒人用的名字 */
  function newAiSeat(slot) {
    var names = BR.AI_NAMES.concat('爸爸'), avatars = BR.AI_AVATARS.concat('uncle');
    var used = B2.seats.map(function (s) { return s && s.ai ? s.name : ''; });
    var k = 0;
    while (k < names.length - 1 && used.indexOf(names[k]) >= 0) k++;
    return { clientId: 'ai-seat-' + slot, name: names[k], avatar: avatars[k],
      ai: true, connected: true, money: 0 };
  }
  function moneyText(m) { return (m > 0 ? '+' : '') + m; }

  /* ---------- 金額設定（大頭/中頭/小頭） ---------- */
  var AMT_KEY = 'catmj-big2-amounts';
  var AMT_LABELS = ['大頭', '中頭', '小頭'];
  function loadAmounts() {
    try {
      var a = JSON.parse(localStorage.getItem(AMT_KEY) || 'null');
      return B.sanitizeAmounts(a);
    } catch (e) { return [50, 30, 20]; }
  }
  function saveAmounts(a) {
    try { localStorage.setItem(AMT_KEY, JSON.stringify(B.sanitizeAmounts(a))); } catch (e) {}
  }
  function amountsText(a) {
    a = B.sanitizeAmounts(a);
    return '大頭' + a[0] + '・中頭' + a[1] + '・小頭' + a[2];
  }
  function amountsShort(a) {
    a = B.sanitizeAmounts(a);
    return '大' + a[0] + '・中' + a[1] + '・小' + a[2];
  }
  function sameAmounts(a, b) {
    a = B.sanitizeAmounts(a); b = B.sanitizeAmounts(b);
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  }
  /* 加減一格並自動夾順序：大頭≥中頭≥小頭，被擠到的跟著動，不讓老人家卡住 */
  function stepAmounts(a, idx, delta) {
    var out = B.sanitizeAmounts(a);
    out[idx] = Math.max(0, Math.min(1000, out[idx] + delta));
    for (var i = idx + 1; i < 3; i++) out[i] = Math.min(out[i], out[i - 1]);
    for (var j = idx - 1; j >= 0; j--) out[j] = Math.max(out[j], out[j + 1]);
    return out;
  }
  function amountsRowsHTML(a, editable) {
    a = B.sanitizeAmounts(a);
    return a.map(function (v, i) {
      return '<div class="b2-amt-row"><div class="lbl">' + AMT_LABELS[i] + '付</div>' +
        '<button class="b2-amt-btn" data-amt-idx="' + i + '" data-amt-delta="-10"' +
        (editable && v > 0 ? '' : ' disabled') + ' aria-label="' + AMT_LABELS[i] + '減少">－</button>' +
        '<div class="val">' + v + ' 元</div>' +
        '<button class="b2-amt-btn" data-amt-idx="' + i + '" data-amt-delta="10"' +
        (editable && v < 1000 ? '' : ' disabled') + ' aria-label="' + AMT_LABELS[i] + '增加">＋</button></div>';
    }).join('');
  }
  function bindAmountSteppers(box, onStep) {
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('[data-amt-idx]'), function (btn) {
      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        BR.ensureAudio(true); BR.sfx('click');
        onStep(Number(btn.dataset.amtIdx), Number(btn.dataset.amtDelta));
      });
    });
  }
  function renderDraftAmounts() {
    // 大老二館與白癡大老二館各一個金額框，共用同一份設定
    ['hall-big2-amounts', 'hall-idiot2-amounts'].forEach(function (id) {
      var box = $(id);
      if (!box) return;
      box.innerHTML = amountsRowsHTML(B2.draftAmounts, true);
      bindAmountSteppers(box, function (idx, delta) {
        B2.draftAmounts = stepAmounts(B2.draftAmounts, idx, delta);
        saveAmounts(B2.draftAmounts);
        renderDraftAmounts();
      });
    });
  }
  /* 房主/單人改金額：等待房間立刻生效；打到一半下一局生效並同步客人 */
  function changeAmounts(idx, delta) {
    if (B2.mode === 'guest') return;
    B2.pendingAmounts = stepAmounts(B2.pendingAmounts, idx, delta);
    B2.draftAmounts = B2.pendingAmounts.slice();
    saveAmounts(B2.pendingAmounts);
    if (B2.phase === 'lobby') B2.amounts = B2.pendingAmounts.slice();
    refreshView(); render(); broadcast(); refreshMenu();
    if (B2.phase !== 'lobby')
      setStatus('金額改好了，下一局生效：' + amountsText(B2.pendingAmounts));
  }

  /* ---------- 牌面 HTML ---------- */
  function cardHTML(id, cls) {
    var c = B.cardOf(id);
    return '<div class="b2-card ' + cls + (c.red ? ' red' : '') + '">' +
      '<div class="corner"><div class="r">' + c.label + '</div><div class="s">' + c.suitChar + '</div></div>' +
      '<div class="pip">' + c.suitChar + '</div></div>';
  }
  /* 頭像：帶 clientId，說話時才知道要亮哪一個 */
  function faceHTML(s, seat) {
    return '<div class="avatar b2-face" data-b2-cid="' + esc(s.cid || '') + '">' +
      BR.avatarSVG(s.avatar) + (seat == null ? '' : watchersHTML(seat)) + '</div>';
  }
  function watchersHTML(seat) {
    var list = ((B2.view && B2.view.specs) || []).filter(function (x) {
      return x.connected && x.watch === seat;
    });
    if (!list.length) return '';
    return '<div class="b2-watchers">' + list.slice(0, list.length > 3 ? 2 : 3).map(function (x) {
      return '<span title="' + esc(x.name) + ' 觀戰中">' + BR.avatarSVG(x.avatar, 18) + '</span>';
    }).join('') + (list.length > 3 ? '<span class="more">+' + (list.length - 2) + '</span>' : '') + '</div>';
  }
  function refreshSpeaking() {
    Array.prototype.forEach.call(document.querySelectorAll('#big2 .b2-face'), function (el) {
      el.classList.toggle('speaking', BR.isClientSpeaking(el.getAttribute('data-b2-cid')));
    });
  }
  function plateHTML(seat, count) {
    var money = seat.money || 0;
    return '<div class="b2-plate"><div class="nm">' + esc(seat.name) +
      (seat.ai ? '（電腦）' : '') + '</div>' +
      (count != null ? '<div class="ct">剩 ' + count + ' 張' + (seat.auto ? '・代打中' : '') + '</div>' : '') +
      '<div class="money' + (money < 0 ? ' neg' : '') + '">' + moneyText(money) + '</div></div>';
  }

  /* ---------- 遮蔽後的畫面資料（客人只拿到自己的手牌） ---------- */
  function viewFor(seatIdx) {
    var g = B2.game;
    var seats = B2.seats.map(function (s, i) {
      if (!s) return { name: '空位', avatar: 'cat', ai: true, connected: false, money: 0, count: 0, empty: true };
      return { name: s.name, avatar: s.avatar, ai: !!s.ai, connected: !!s.connected,
        cid: s.ai ? '' : s.clientId, auto: !s.ai && !!s.auto, rest: !s.ai && !!s.rest,
        money: s.money || 0, count: g ? g.hands[i].length : 0 };
    });
    return {
      phase: B2.phase, round: B2.round, roomName: B2.roomName, mySeat: seatIdx,
      variant: B2.variant,
      amounts: B2.amounts.slice(), pendingAmounts: B2.pendingAmounts.slice(),
      seats: seats,
      hand: g ? g.hands[seatIdx].slice() : [],
      turn: g ? g.turn : -1, leader: g ? g.leader : -1,
      currentSeat: g ? g.currentSeat : -1,
      current: g && g.current ? { cards: g.current.cards.slice(), label: g.current.label,
        detail: g.current.detail,
        connect: g.current.connect ? { fromSeat: g.current.connect.fromSeat,
          base: g.current.connect.base.slice(), added: g.current.connect.added.slice() } : null
      } : null,
      firstPlay: g ? g.firstPlay : false,
      history: g ? g.history.map(function (h) {
        return h.map(function (e) {
          return e.pass ? { pass: true } : e.connect
            ? { cards: e.cards.slice(), label: e.label, connect: true,
                combined: (e.combined || e.cards).slice(), fromSeat: e.fromSeat }
            : { cards: e.cards.slice(), label: e.label };
        });
      }) : [[], [], [], []],
      winner: g ? g.winner : -1,
      settle: B2.settle,
      openSeats: B.openSeatOrder(markGone()).length,
      specs: B2.specs.map(function (x) {
        return { cid: x.clientId, name: x.name, avatar: x.avatar, connected: !!x.connected,
          watch: x.watch, want: x.want || 0 };
      })
    };
  }
  function specView(watch) {
    var v = viewFor(watch);
    v.spectator = true;
    return v;
  }
  function refreshView() { B2.view = B2.spectator ? specView(B2.mySeat) : viewFor(B2.mySeat); }

  /* ---------- 觀戰（房主裁判） ---------- */
  function specOf(clientId) {
    return B2.specs.filter(function (x) { return x.clientId === clientId; })[0] || null;
  }
  function markGone() { // 斷線超過 60 秒，有人排隊時可以讓出位子
    B2.seats.forEach(function (s) {
      if (s && !s.ai) s.gone = !s.connected && s.clientId !== BR.state.clientId &&
        Date.now() - (B2.guestLastSeen[s.clientId] || 0) > 60000;
    });
    return B2.seats;
  }
  function guestIds() { // 房間裡除了房主以外的真人（打牌的＋觀戰的）
    return B2.seats.filter(function (s) { return s && !s.ai; }).concat(B2.specs)
      .map(function (x) { return x.clientId; })
      .filter(function (id) { return id !== BR.state.clientId; });
  }
  function sendView(clientId) {
    var seat = seatOfClient(clientId), sp = specOf(clientId);
    if (seat < 0 && !sp) return;
    BR.mqttPublish(BR.topicGuest(clientId), { game: 'big2', type: 'b2-view',
      view: seat >= 0 ? viewFor(seat) : specView(sp.watch) });
  }
  /* 自己的身分變了：上場／觀戰 */
  function setMyRole(spec, quiet) {
    if (B2.spectator === !!spec) return;
    B2.spectator = !!spec;
    B2.selected = {}; B2.hintIdx = -1;
    BR.setBig2Spectator(B2.spectator);
    if (quiet) return;
    if (spec) toast('換你觀戰了，點頭像可以換看誰');
    else { toast('換你上場了！'); BR.sfx('turn-mine'); }
  }
  function syncHostRole() { // 房主自己的位子以名單為準
    var seat = seatOfClient(BR.state.clientId), sp = specOf(BR.state.clientId);
    if (seat >= 0) { B2.mySeat = seat; setMyRole(false); }
    else if (sp) { B2.mySeat = sp.watch; setMyRole(true); }
  }
  /* 換位：等待房間隨時換；打牌中只在下一局開始時換 */
  function rotateNow() {
    var r = B.rotateSeats(markGone(), B2.specs);
    B2.seats = r.seats; B2.specs = r.specs;
    syncHostRole();
    var msg = (r.up.length ? r.up.join('、') + ' 上場' : '') +
      (r.up.length && r.down.length ? '，' : '') +
      (r.down.length ? r.down.join('、') + ' 改觀戰' : '');
    if (msg) toast(msg);
  }
  function addSpectator(msg, want) {
    var sp = specOf(msg.clientId);
    if (!sp) {
      if (B2.specs.length >= BR.MJ.MAX_SPECTATORS) {
        BR.mqttPublish(BR.topicGuest(msg.clientId),
          { game: 'big2', type: 'b2-reject', reason: '觀戰的人已經滿了' });
        return;
      }
      var first = 0;
      for (var i = 3; i >= 0; i--) if (B2.seats[i] && !B2.seats[i].ai) first = i;
      sp = { clientId: msg.clientId, watch: first, want: 0, money: 0 };
      B2.specs.push(sp);
      toast(String(msg.name || '家人').slice(0, 12) + ' 進來觀戰了');
      BR.sfx('chat');
      if (want) sp.want = ++B2.wantSeq;
    }
    sp.name = String(msg.name || '家人').slice(0, 12); sp.avatar = msg.avatar || 'cat';
    sp.connected = true;
  }
  /* 「我要打」／「下一局改觀戰」：on=true 按下、false 取消 */
  function roleRequest(clientId, on) {
    var seat = seatOfClient(clientId), sp = specOf(clientId);
    if (sp) sp.want = on ? (sp.want || ++B2.wantSeq) : 0;
    else if (seat >= 0) B2.seats[seat].rest = !!on;
    else return;
    if (B2.phase === 'lobby') rotateNow();
    refreshView(); render(); broadcast();
  }
  function toggleRole() {
    var v = B2.view;
    if (!v || (B2.mode !== 'host' && B2.mode !== 'guest')) return;
    BR.ensureAudio(true); BR.sfx('click');
    var on = v.spectator ? !myQueue(v) : !v.seats[v.mySeat].rest;
    if (B2.mode === 'guest') BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-role',
      clientId: BR.state.clientId, on: on });
    else roleRequest(BR.state.clientId, on);
    if (v.phase === 'lobby') return;
    toast(v.spectator ? (on ? '排好了，輪到你會自動上場' : '取消排隊，繼續觀戰')
      : on ? '打完這一局，下一局換你觀戰' : '取消了，下一局繼續打');
  }
  function myQueue(v) { // 我排第幾個；0＝沒排
    var q = v.specs.filter(function (x) { return x.want && x.connected; })
      .sort(function (a, b) { return a.want - b.want; });
    for (var i = 0; i < q.length; i++) if (q[i].cid === BR.state.clientId) return i + 1;
    return 0;
  }
  function watchSeat(seat) {
    if (!B2.spectator || seat === B2.mySeat || !(seat >= 0 && seat < 4)) return;
    BR.ensureAudio(true); BR.sfx('click');
    if (B2.mode === 'guest') {
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-watch',
        clientId: BR.state.clientId, seat: seat });
      return;
    }
    specOf(BR.state.clientId).watch = seat;
    syncHostRole(); refreshView(); render(); broadcast();
  }
  function kickSpectator(clientId) {
    var sp = specOf(clientId);
    if (B2.mode !== 'host' || !sp || clientId === BR.state.clientId) return;
    B2.specs = B2.specs.filter(function (x) { return x !== sp; });
    BR.mqttPublish(BR.topicGuest(clientId), { game: 'big2', type: 'b2-kicked' });
    toast('已經請 ' + sp.name + ' 離開');
    refreshView(); render(); broadcast();
  }
  function onKickClick(id) { // 按兩下才請出去，免得誤按
    if (B2.kickAsk === id) { B2.kickAsk = ''; kickSpectator(id); return; }
    B2.kickAsk = id;
    clearTimeout(B2.kickTimer);
    B2.kickTimer = setTimeout(function () { B2.kickAsk = ''; renderSpecs(); }, 4000);
    renderSpecs();
  }
  function specsHTML(v) {
    var list = (v && v.specs) || [];
    if (!list.length) return '';
    return '<div class="b2-spec-title">👀 觀戰的人（' + list.length + '）</div>' + list.map(function (x) {
      var st = !x.connected ? '斷線中' : x.want ? '排隊等上場'
        : v.phase !== 'lobby' && v.seats[x.watch] ? '在看 ' + v.seats[x.watch].name : '觀戰中';
      return '<div class="b2-seat-row b2-spec-row' + (x.connected ? '' : ' off') + '">' +
        faceHTML(x) + '<div class="who">' + esc(x.name) +
        (x.cid === BR.state.clientId ? '（你）' : '') + '</div><div class="st">' + esc(st) + '</div>' +
        (B2.mode === 'host' && x.cid !== BR.state.clientId
          ? '<button class="b2-kick" data-b2-kick="' + esc(x.cid) + '">' +
            (B2.kickAsk === x.cid ? '確定？' : '請出去') + '</button>' : '') + '</div>';
    }).join('');
  }
  function renderSpecs() {
    if (!B2.active) return;
    var v = B2.view, room = B2.mode === 'host' || B2.mode === 'guest';
    $('b2-menu-specs').innerHTML = room ? specsHTML(v) : '';
    if (v && v.phase === 'lobby') { renderLobby(); return; }
    var on = room && !!v, text = '', q = 0;
    if (on) {
      q = v.spectator ? myQueue(v) : 0;
      text = !v.spectator ? (v.seats[v.mySeat].rest ? '取消觀戰，下一局繼續打' : '👀 下一局改觀戰')
        : !q ? '🙋 我要打（下一局上場）'
        : q <= v.openSeats ? '已排隊，下一局上場（按這裡取消）'
        : '排隊第 ' + q + ' 位，等有空位（按這裡取消）';
    }
    ['b2-menu-role', 'b2-btn-settle-role', 'b2-btn-role'].forEach(function (id) {
      var b = $(id);
      b.textContent = text;
      b.classList.toggle('hidden', !on || (id === 'b2-btn-role' && !v.spectator));
      b.classList.toggle('queued', q > 0);
    });
    refreshSpeaking();
  }

  /* 單人續玩（-70）：每一步自動存 localStorage，回大廳可繼續上一局。
     版本不符/壞掉就丟掉。結算已計分，續玩只顯示結算不重複計分。 */
  // 大老二與白癡大老二各存一份，互不覆蓋
  function soloKey(variant) {
    return isIdiot(variant || B2.variant) ? 'catmj-idiot2-solo-save-v1' : 'catmj-big2-solo-save-v70';
  }
  function soloSaveClear(variant) { try { localStorage.removeItem(soloKey(variant)); } catch (e) {} }
  function soloSaveWrite() {
    if (B2.mode !== 'single' || !B2.game) return;
    if (/[?&]demo=/.test(location.search)) return;
    if (B2.phase !== 'playing' && B2.phase !== 'settled') return;
    try {
      localStorage.setItem(soloKey(), JSON.stringify({
        v: 'v70-1', savedAt: Date.now(), variant: B2.variant,
        summary: '第' + B2.round + '局・' + (B2.phase === 'settled' ? '已結算' :
          '你剩 ' + B2.game.hands[B2.mySeat].length + ' 張'),
        seats: B2.seats, game: B2.game, phase: B2.phase, round: B2.round,
        settle: B2.settle, amounts: B2.amounts, pendingAmounts: B2.pendingAmounts,
        mySeat: B2.mySeat, sortMode: B2.sortMode,
        lbSeats: B2.lbSeats || null, lbRoundId: B2.lbRoundId || null,
        warnedOne: B2.warnedOne || {}
      }));
    } catch (e) {}
  }
  function soloSaveLoad(variant) {
    try {
      var raw = localStorage.getItem(soloKey(variant));
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || data.v !== 'v70-1' || !data.game ||
          !Array.isArray(data.game.hands) || data.game.hands.length !== 4 ||
          !Array.isArray(data.seats) || data.seats.length !== 4 ||
          ['playing', 'settled'].indexOf(data.phase) < 0) {
        soloSaveClear(variant); return null;
      }
      return data;
    } catch (e) { soloSaveClear(variant); return null; }
  }
  function refreshResumeUI() {
    ['big2', 'idiot'].forEach(function (variant) {
      var btn = $('btn-hall-' + hallViewOf(variant) + '-resume');
      var note = $('hall-' + hallViewOf(variant) + '-resume-note');
      if (!btn || !note) return;
      var data = soloSaveLoad(variant);
      btn.classList.toggle('hidden', !data);
      note.classList.toggle('hidden', !data);
      if (data) {
        btn.textContent = '▶ 繼續上一局（' + data.summary + '）';
        note.textContent = '按下面「單人遊玩」會開始新的一場，上一局就不見了喔。';
      }
    });
  }
  function resumeSingle(variant) {
    variant = normVariant(variant);
    var data = soloSaveLoad(variant);
    if (!data) { toast('上一局的紀錄不見了，開始新的一場吧'); refreshResumeUI(); return; }
    BR.ensureAudio(true); BR.sfx('click');
    B2.variant = variant;
    if (isIdiot(variant)) data.game.variant = 'idiot';
    B2.mode = 'single'; B2.token = null; B2.roomName = '單人遊玩';
    B2.specs = []; setMyRole(false, true);
    B2.mySeat = data.mySeat || 0;
    B2.seats = data.seats; B2.seats.forEach(function (s) { s.auto = false; }); // 回來就是自己打
    B2.game = data.game; B2.phase = data.phase;
    B2.round = data.round || 1; B2.settle = data.settle || null;
    B2.amounts = B.sanitizeAmounts(data.amounts);
    B2.pendingAmounts = B.sanitizeAmounts(data.pendingAmounts || data.amounts);
    B2.draftAmounts = B2.pendingAmounts.slice();
    B2.sortMode = data.sortMode || 'size';
    B2.lbSeats = data.lbSeats; B2.lbRoundId = data.lbRoundId;
    B2.warnedOne = data.warnedOne || {};
    B2.selected = {}; B2.hintIdx = -1; B2.lastTurnSeat = -1; B2.chat = []; B2.chatUnread = 0;
    enterScreen();
    refreshView(); render();
    if (B2.phase === 'settled') showSettle();
    else scheduleAI();
    BR.publishHallPresence();
    toast('繼續上一局：' + data.summary);
  }
  function broadcast() {
    if (B2.mode !== 'host') return;
    guestIds().forEach(sendView);
    publishRoomAd();
  }
  // 房間廣告 game 一律 big2（訊息走同一條路），白癡大老二多帶 variant: 'idiot'
  function publishRoomAd() {
    var ad = ownRoomAd();
    if (!ad) return;
    ad.type = 'room';
    BR.mqttPublish(BR.topicHallRooms(), ad, 0);
  }
  function ownRoomAd() {
    if (B2.mode !== 'host') return null;
    var humans = B2.seats.filter(function (s) { return s && !s.ai; }).length;
    return { roomId: B2.token, game: 'big2', variant: B2.variant, roomCode: '', name: B2.roomName,
      hostName: BR.currentName('家人'), hostClientId: BR.state.clientId,
      humans: humans, spectators: B2.specs.filter(function (x) { return x.connected; }).length,
      status: B2.phase === 'lobby' ? 'waiting' : 'playing',
      amounts: B2.pendingAmounts.slice(),
      seatClientIds: B2.seats.map(function (s) { return s && !s.ai ? s.clientId : ''; }),
      ts: Date.now() };
  }

  /* ---------- 開始/下一局 ---------- */
  function fillAI() {
    for (var i = 0; i < 4; i++) if (!B2.seats[i]) B2.seats[i] = newAiSeat(i);
  }
  function startRound() {
    clearTimeout(B2.autoNextTimer);
    rotateNow(); // 排隊的上場、要休息的下來，剩下的空位電腦補
    fillAI();
    B2.amounts = B.sanitizeAmounts(B2.pendingAmounts);
    B2.round++;
    // 雲端排行榜快照：座位身分以開局為準；id 固定重送不重複計分
    B2.lbSeats = B2.seats.map(function (s) {
      return { name: s.name, ai: !!s.ai, avatar: s.avatar };
    });
    B2.lbRoundId = (isIdiot() ? 'i2-' : 'b2-') + (B2.mode === 'host' && B2.token
      ? B2.token + '-r' + B2.round
      : 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    B2.game = B.createGame(B.deal(), { variant: isIdiot() ? 'idiot' : 'normal' });
    B2.phase = 'playing'; B2.settle = null;
    B2.selected = {}; B2.hintIdx = -1; B2.lastTurnSeat = -1;
    refreshView(); render(); broadcast();
    toast('第 ' + B2.round + ' 局開始，' + B2.seats[B2.game.turn].name + ' 有梅花3，先出！');
    B2.warnedOne = {}; BR.sfx('b2-deal');
    soloSaveWrite();
    scheduleAI();
  }
  function finishRound() {
    var g = B2.game;
    var st = B.settle(g.hands, g.winner, B2.amounts);
    B2.settle = {
      winner: g.winner, winnerGain: st.winnerGain, amounts: st.amounts,
      losers: st.losers.map(function (l) {
        return { seat: l.seat, cards: l.cards, count: l.count, score: l.score,
          reasons: l.reasons, tier: l.tier, pay: l.pay };
      })
    };
    B2.seats[g.winner].money = (B2.seats[g.winner].money || 0) + st.winnerGain;
    st.losers.forEach(function (l) {
      B2.seats[l.seat].money = (B2.seats[l.seat].money || 0) - l.pay;
    });
    B2.phase = 'settled';
    refreshView(); render(); broadcast();
    soloSaveWrite();
    BR.sfx(B2.spectator || g.winner === B2.mySeat ? 'b2-win' : 'b2-lose');
    showSettle();
    lbScoreBig2(st);
    scheduleAutoNext();
  }
  /* 房主代打中：結算停留 8 秒自動下一局，家人不用等他回來。
     單人、或桌上沒有別的真人自己在打，就停在結算，不會一直自己打下去。 */
  function scheduleAutoNext() {
    clearTimeout(B2.autoNextTimer);
    if (!hostAutoNext()) return;
    B2.autoNextTimer = setTimeout(function () {
      if (!hostAutoNext()) return;
      hideOverlays();
      startRound();
    }, 8000);
  }
  function hostAutoNext() {
    return B2.active && B2.mode === 'host' && B2.phase === 'settled' && !B2.spectator &&
      !!B2.seats[B2.mySeat].auto && B2.seats.some(function (s, i) {
        return i !== B2.mySeat && s && !s.ai && s.connected && !s.auto;
      });
  }
  /* ---------- 代打：暫時離開由電腦打，隨時可以接手（房主裁判） ---------- */
  function myAuto() {
    var v = B2.view;
    return !!(v && !v.spectator && v.phase !== 'lobby' && v.seats[v.mySeat] && v.seats[v.mySeat].auto);
  }
  function setSeatAuto(seat, on) { // 只有房主/單人會呼叫
    if (B2.phase === 'lobby' || !B2.seats[seat] || B2.seats[seat].ai) return;
    B2.seats[seat].auto = !!on;
    refreshView(); render(); broadcast(); soloSaveWrite();
    scheduleAI(); scheduleAutoNext();
    if (B2.phase === 'settled') showSettle();
  }
  function toggleAuto() {
    var v = B2.view;
    if (!v || v.phase === 'lobby') { toast('開始遊戲後才能代打喔'); return; }
    if (v.spectator) { toast('觀戰中不能代打喔'); return; }
    BR.ensureAudio(true); BR.sfx('click');
    var on = !myAuto();
    B2.selected = {}; B2.hintIdx = -1;
    if (B2.mode === 'guest') {
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-auto',
        clientId: BR.state.clientId, on: on });
      v.seats[v.mySeat].auto = on; // 先顯示，房主的畫面資料隨後確認
      render();
    } else setSeatAuto(B2.mySeat, on);
    toast(on ? '代打開啟，電腦幫你打；回來按「換我打」接手' : '取消代打，換你自己打了');
  }
  /* 雲端排行榜（20261221-67）：一局計分，房主/單人寫入。
     大頭 -15/中頭 -10/小頭 -5（同分平分），贏家拿三家扣分總和（通常 +30）；真人 >=2 進真人榜，
     只有 1 個真人進單人榜（大老二不分難度），榜上只列真人。 */
  function lbScoreBig2(st) {
    if (!BR.lbSubmit || !B2.lbSeats || !B2.lbRoundId) return;
    var g = B2.game;
    var scored = BR.MJ.lbBig2Points(g.winner, st.losers);
    var moneys = [0, 0, 0, 0];
    moneys[g.winner] = st.winnerGain;
    st.losers.forEach(function (l) { moneys[l.seat] = -l.pay; });
    var humans = B2.lbSeats.filter(function (s) { return !s.ai; }).length;
    BR.lbSubmit(B2.lbRoundId, {
      ts: Date.now(), game: lbGameKey(), type: humans >= 2 ? 'human' : 'solo',
      difficulty: null,
      players: B2.lbSeats.map(function (s, seat) {
        return {
          name: s.name, human: !s.ai, avatar: s.avatar,
          money: moneys[seat], points: scored.points[seat], rank: scored.ranks[seat]
        };
      })
    });
  }
  function afterAction() {
    refreshView(); render(); broadcast();
    soloSaveWrite();
    if (B2.game.finished) { finishRound(); return; }
    if (!B2.spectator && B2.game.turn === B2.mySeat && B2.lastTurnSeat !== B2.mySeat && !myAuto()) BR.sfx('turn-mine');
    B2.lastTurnSeat = B2.game.turn;
    scheduleAI();
  }
  function playSfx(cards) {
    var c = B.classify(cards);
    BR.sfx('b2-play-' + (c ? c.type : 'single'));
  }
  function warnOneSfx(counts) {
    B2.warnedOne = B2.warnedOne || {};
    counts.forEach(function (n, seat) {
      if (n === 1 && (B2.spectator || seat !== B2.mySeat) && !B2.warnedOne[seat]) {
        B2.warnedOne[seat] = true; BR.sfx('b2-warn-one');
      }
      if (n > 1) delete B2.warnedOne[seat];
    });
  }
  function doPlay(seat, cards, connect) {
    var r = B.applyPlay(B2.game, seat, cards, connect ? { connect: true } : null);
    if (!r.ok) return r;
    playSfx(B2.game.current ? B2.game.current.cards : cards);
    if (connect) showConnectCallout(B2.seats[seat].name, r.combo.detail);
    warnOneSfx(B2.game.hands.map(function (h) { return h.length; }));
    afterAction();
    return r;
  }
  /* 白癡大老二接牌：桌子中間跳大字「3-7 順子！」，開播報的話唸出來 */
  function showConnectCallout(name, detail) {
    var el = $('b2-callout');
    if (el) {
      el.innerHTML = '<small>' + esc(name) + ' 接成</small>' + esc(detail) + '！';
      el.classList.remove('hidden', 'pop');
      void el.offsetWidth; // 重播動畫
      el.classList.add('pop');
      clearTimeout(B2.calloutTimer);
      B2.calloutTimer = setTimeout(function () { el.classList.add('hidden'); }, 1800);
    }
    if (BR.speak) BR.speak(name + '，接成' + detail.replace(/-/g, '到'));
  }
  function doPass(seat) {
    var r = B.applyPass(B2.game, seat);
    if (!r.ok) return r;
    BR.sfx('b2-pass');
    afterAction();
    return r;
  }
  function scheduleAI() {
    clearTimeout(B2.aiTimer);
    if (B2.mode === 'guest' || B2.phase !== 'playing' || !B2.game || B2.game.finished) return;
    var seat = B2.game.turn, s = B2.seats[seat];
    if (!s) return;
    var aiPlays = s.ai || !s.connected || s.auto;
    if (!aiPlays) return;
    var sig = B2.round + ':' + seat + ':' + B2.game.history.flat().length;
    B2.aiTimer = setTimeout(function () {
      if (!B2.active || B2.phase !== 'playing' || !B2.game || B2.game.finished) return;
      if (B2.game.turn !== seat) return;
      if (sig !== B2.round + ':' + seat + ':' + B2.game.history.flat().length) return;
      var g = B2.game;
      var oppMin = Math.min.apply(null, g.hands.filter(function (_, i) { return i !== seat; })
        .map(function (h) { return h.length; }));
      var choice = B.aiChoose(g.hands[seat], g.current, g.firstPlay,
        { oppMinRemaining: oppMin, nextRemaining: g.hands[(seat + 1) % 4].length,
          canConnect: g.variant === 'idiot' && B.connectAllowed(g.current, g.currentSeat, seat) });
      if (choice && choice.connect) doPlay(seat, choice.connect.added, true);
      else if (choice) doPlay(seat, choice.cards); else doPass(seat);
    }, 900 + Math.random() * 500);
  }

  /* ---------- 進入/離開 ---------- */
  function enterScreen() {
    B2.active = true;
    BR.state.big2Active = true;
    BR.showScreen('big2');
    BR.updateVoiceUI();
    render();
  }
  function startSingle(variant) {
    B2.variant = normVariant(variant);
    // 有未打完的續玩存檔卻開新場＝放棄上一局（-73）：警告後扣 2 分
    var save = soloSaveLoad();
    if (save && save.phase === 'playing' && save.lbSeats &&
        save.lbSeats.length === 4 && BR.confirmLeavePenalty) {
      BR.confirmLeavePenalty(
        '上一局還沒打完，開始新的一場等於放棄上一局，會扣排行榜積分 2 分喔。想繼續打上一局請按「繼續上一局」。',
        function (yes) {
          if (!yes) return;
          if (BR.lbSubmitLeave) BR.lbSubmitLeave({
            game: lbGameKey(), difficulty: null, myIndex: save.mySeat || 0,
            id: (isIdiot() ? 'i2' : 'b2') + '-leave-' + (save.lbRoundId || 'save') + '-' +
              (save.mySeat || 0) + '-' + Date.now().toString(36),
            players: save.lbSeats.map(function (s, i) {
              return i === (save.mySeat || 0)
                ? { name: (BR.lbMyName && BR.lbMyName()) || s.name,
                    human: true, avatar: s.avatar }
                : { name: s.name, human: !s.ai, avatar: s.avatar };
            })
          });
          soloSaveClear();
          startSingleNow();
        });
      return;
    }
    startSingleNow();
  }
  function startSingleNow() {
    soloSaveClear(); // 開始新的一場，舊存檔清掉
    BR.ensureAudio(true); BR.sfx('click');
    var m = me();
    B2.mode = 'single'; B2.token = null; B2.roomName = '單人遊玩'; B2.mySeat = 0;
    B2.specs = []; setMyRole(false, true);
    B2.pendingAmounts = loadAmounts(); B2.amounts = B2.pendingAmounts.slice();
    B2.draftAmounts = B2.pendingAmounts.slice();
    B2.seats = [{ clientId: m.clientId, name: m.name, avatar: m.avatar, ai: false, connected: true, money: 0 },
      null, null, null];
    B2.round = 0; B2.chat = []; B2.chatUnread = 0;
    enterScreen();
    startRound();
    BR.publishHallPresence();
  }
  function createRoom(roomName, amounts, variant) {
    BR.ensureAudio(true); BR.sfx('click');
    var m = me();
    B2.variant = normVariant(variant);
    B2.mode = 'host'; B2.token = BR.randomToken();
    B2.roomName = roomName || (m.name + '的房間'); B2.mySeat = 0;
    B2.specs = []; B2.wantSeq = 0; setMyRole(false, true);
    B2.seats = [{ clientId: m.clientId, name: m.name, avatar: m.avatar, ai: false, connected: true, money: 0 },
      null, null, null];
    B2.pendingAmounts = B.sanitizeAmounts(amounts || B2.draftAmounts);
    B2.amounts = B2.pendingAmounts.slice();
    B2.draftAmounts = B2.pendingAmounts.slice();
    saveAmounts(B2.pendingAmounts);
    B2.phase = 'lobby'; B2.game = null; B2.round = 0; B2.settle = null;
    B2.chat = []; B2.chatUnread = 0; B2.guestLastSeen = {};
    BR.state.token = B2.token; BR.state.roomName = B2.roomName;
    enterScreen();
    BR.mqttConnect();
    BR.switchVoiceScope('room');
    BR.ensureSubscriptions();
    publishRoomAd();
    BR.publishHallPresence();
    startWatchdog();
    toast('房間開好了，家人點' + gameName() + '房間清單就能加入');
  }
  function joinRoom(room, spectate) {
    BR.ensureAudio(true); BR.sfx('click');
    B2.variant = normVariant(room.variant);
    B2.mode = 'guest'; B2.token = room.roomId; B2.roomName = room.name || (gameName() + '房間');
    B2.amounts = B.sanitizeAmounts(room.amounts);
    B2.pendingAmounts = B2.amounts.slice();
    B2.mySeat = -1; B2.phase = 'lobby'; B2.game = null; B2.view = null;
    B2.specs = []; B2.lbSeats = null; setMyRole(!!spectate, true);
    var askedAt = Date.now();
    B2.lastCurrentSig = undefined; // 剛加入/回座位不重播別人之前的接牌大字
    B2.chat = []; B2.chatUnread = 0; B2.lastHostSeen = Date.now();
    BR.state.token = B2.token; BR.state.roomName = B2.roomName;
    enterScreen();
    BR.mqttConnect();
    BR.switchVoiceScope('room');
    BR.ensureSubscriptions();
    sendJoin();
    clearInterval(B2.joinTimer);
    B2.joinTimer = setInterval(function () {
      if (B2.mode === 'guest' && !B2.view) {
        if (spectate && Date.now() - askedAt > 11000)
          leaveToHall('進不去觀戰，請房主先更新到新版再試');
        else sendJoin();
      }
      else clearInterval(B2.joinTimer);
    }, 2000);
    BR.publishHallPresence();
    startPing();
  }
  function sendJoin() {
    var m = me();
    BR.mqttPublish(BR.topicToHost(), { game: 'big2',
      type: B2.spectator ? 'b2-spectate' : 'b2-join', canSpec: true,
      clientId: m.clientId, name: m.name, avatar: m.avatar });
  }
  /* 按離開（-73）：這一局進行中先警告扣 2 分，確認才扣分離開；
     等待房間/結算後直接離開不扣。房主中途離開也扣。 */
  function big2LeavePenaltyInfo() {
    if (B2.spectator) return null; // 觀戰隨時可以走
    var phase = B2.mode === 'guest' ? (B2.view && B2.view.phase) : B2.phase;
    if (phase !== 'playing') return null;
    if (['single', 'host', 'guest'].indexOf(B2.mode) < 0) return null;
    var seats = null;
    if (B2.lbSeats && B2.lbSeats.length === 4) {
      seats = B2.lbSeats.map(function (s) {
        return { name: s.name, human: !s.ai, avatar: s.avatar };
      });
    } else if (B2.view && Array.isArray(B2.view.seats) && B2.view.seats.length === 4) {
      seats = B2.view.seats.map(function (s) {
        return { name: s.name, human: !s.ai, avatar: s.avatar };
      });
    } else if (Array.isArray(B2.seats) && B2.seats.length === 4 &&
        B2.seats.every(function (s) { return !!s; })) {
      seats = B2.seats.map(function (s) {
        return { name: s.name, human: !s.ai, avatar: s.avatar };
      });
    }
    if (!seats || B2.mySeat < 0) return null;
    seats[B2.mySeat] = {
      name: (BR.lbMyName && BR.lbMyName()) || seats[B2.mySeat].name,
      human: true, avatar: seats[B2.mySeat].avatar
    };
    return { game: lbGameKey(), difficulty: null, players: seats, myIndex: B2.mySeat,
      id: (isIdiot() ? 'i2' : 'b2') + '-leave-' + (B2.lbRoundId || B2.token || 'x') + '-' + B2.mySeat +
        '-' + Date.now().toString(36) };
  }
  function requestLeaveBig2() {
    var info = big2LeavePenaltyInfo();
    if (!info || !BR.confirmLeavePenalty) { leaveToHall(); return; }
    BR.confirmLeavePenalty(
      '這一局還沒打完，中途離開會扣排行榜積分 2 分喔。只是休息一下的話，把畫面滑掉就好，單人回來可以繼續打。',
      function (yes) {
        if (!yes) return;
        if (BR.lbSubmitLeave) BR.lbSubmitLeave(info);
        if (B2.mode === 'single') soloSaveClear();
        leaveToHall('中途離開，排行榜扣 2 分');
      });
  }
  function leaveToHall(msg) {
    clearTimeout(B2.aiTimer); clearTimeout(B2.autoNextTimer); clearInterval(B2.pingTimer);
    clearInterval(B2.joinTimer); clearInterval(B2.watchdog);
    if (B2.mode === 'host') {
      guestIds().forEach(function (id) {
        BR.mqttPublish(BR.topicGuest(id), { game: 'big2', type: 'b2-closed' });
      });
      BR.publishHallRoomClosed();
    } else if (B2.mode === 'guest') {
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-leave', clientId: BR.state.clientId });
    }
    B2.spectator = false; B2.specs = []; BR.state.spectator = false;
    if (BR.state.hallJoined) BR.switchVoiceScope('hall');
    else { BR.stopVoice(true); BR.state.voice.scope = 'hall'; }
    B2.active = false; B2.mode = null; B2.game = null; B2.view = null; B2.phase = 'lobby';
    BR.state.big2Active = false;
    BR.state.token = null; BR.state.roomName = '';
    hideOverlays();
    BR.ensureSubscriptions();
    BR.setHallView(hallViewOf());
    BR.showScreen('hall');
    BR.renderHall();
    BR.publishHallPresence();
    BR.maybeAutoEnableHallVoice();
    if (msg) toast(msg);
  }
  function startPing() {
    clearInterval(B2.pingTimer);
    B2.pingTimer = setInterval(function () {
      if (B2.mode !== 'guest') return;
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-ping', clientId: BR.state.clientId }, 0);
      if (B2.view && Date.now() - B2.lastHostSeen > 30000)
        setStatus('房主好像離線了，可以按選單回大廳', true);
    }, 4000);
  }
  function startWatchdog() {
    clearInterval(B2.watchdog);
    B2.watchdog = setInterval(function () {
      if (B2.mode !== 'host') return;
      var changed = false;
      B2.seats.forEach(function (s, i) {
        if (!s || s.ai || s.clientId === BR.state.clientId) return;
        var last = B2.guestLastSeen[s.clientId] || 0;
        if (s.connected && last && Date.now() - last > 14000) {
          s.connected = false; changed = true;
          toast(s.name + ' 斷線了，先由電腦代打');
        }
      });
      B2.specs = B2.specs.filter(function (x) {
        if (x.clientId === BR.state.clientId) return true;
        var idle = Date.now() - (B2.guestLastSeen[x.clientId] || 0);
        if (x.connected && idle > 14000) { x.connected = false; changed = true; }
        if (idle > 300000) { changed = true; return false; } // 五分鐘沒回來就移出名單
        return true;
      });
      if (changed) { refreshView(); render(); broadcast(); scheduleAI(); }
    }, 3000);
  }

  /* ---------- 連線訊息 ---------- */
  function seatOfClient(clientId) {
    for (var i = 0; i < 4; i++)
      if (B2.seats[i] && B2.seats[i].clientId === clientId) return i;
    return -1;
  }
  function onMessage(topic, msg) {
    if (!msg || msg.game !== 'big2') return;
    if (B2.mode === 'host' && topic === BR.topicToHost()) hostOnMessage(msg);
    else if (B2.mode === 'guest' && topic === BR.topicGuest(BR.state.clientId)) guestOnMessage(msg);
  }
  function hostOnMessage(msg) {
    var seat = seatOfClient(msg.clientId), sp = specOf(msg.clientId);
    if (msg.type === 'b2-join' || msg.type === 'b2-spectate') {
      // 觀戰，或想加入但已開打／坐滿：先觀戰，後者順便排隊
      var full = B2.phase !== 'lobby' || B2.seats.every(function (s) { return !!s; });
      if (seat < 0 && (sp || msg.type === 'b2-spectate' || (msg.canSpec && full))) {
        B2.guestLastSeen[msg.clientId] = Date.now();
        addSpectator(msg, msg.type === 'b2-join');
        refreshView(); render(); broadcast();
        return;
      }
      if (seat >= 0) { // 同一支手機回來，恢復座位
        B2.seats[seat].connected = true; B2.seats[seat].left = false;
        B2.seats[seat].name = String(msg.name || B2.seats[seat].name).slice(0, 12);
        B2.seats[seat].avatar = msg.avatar || B2.seats[seat].avatar;
      } else if (B2.phase === 'lobby') {
        var empty = -1;
        for (var i = 0; i < 4; i++) if (!B2.seats[i]) { empty = i; break; }
        if (empty < 0) {
          BR.mqttPublish(BR.topicGuest(msg.clientId),
            { game: 'big2', type: 'b2-reject', reason: '房間滿了（最多4個人）' });
          return;
        }
        seat = empty;
        B2.seats[seat] = { clientId: msg.clientId, name: String(msg.name || '家人').slice(0, 12),
          avatar: msg.avatar || 'cat', ai: false, connected: true, money: 0 };
        toast(B2.seats[seat].name + ' 加入房間了');
        BR.sfx('chat');
      } else {
        BR.mqttPublish(BR.topicGuest(msg.clientId),
          { game: 'big2', type: 'b2-reject', reason: '遊戲已經開始了，等下一局再加入' });
        return;
      }
      B2.guestLastSeen[msg.clientId] = Date.now();
      refreshView(); render(); broadcast();
      BR.mqttPublish(BR.topicGuest(msg.clientId),
        { game: 'big2', type: 'b2-view', view: viewFor(seat) });
      scheduleAI();
      return;
    }
    if (seat < 0 && !sp) return;
    B2.guestLastSeen[msg.clientId] = Date.now();
    if (msg.type === 'b2-role') { roleRequest(msg.clientId, !!msg.on); return; }
    if (seat < 0) { specMessage(sp, msg); return; }
    if (msg.type === 'b2-ping') {
      if (!B2.seats[seat].connected) {
        B2.seats[seat].connected = true;
        refreshView(); render(); broadcast();
      }
      BR.mqttPublish(BR.topicGuest(msg.clientId), { game: 'big2', type: 'b2-pong' }, 0);
    } else if (msg.type === 'b2-play') {
      if (B2.phase === 'playing' && B2.game.turn === seat) doPlay(seat, msg.cards || []);
      else BR.mqttPublish(BR.topicGuest(msg.clientId),
        { game: 'big2', type: 'b2-view', view: viewFor(seat) });
    } else if (msg.type === 'b2-connect') { // 白癡大老二：客人接牌
      var cr = B2.phase === 'playing' && B2.game.turn === seat
        ? doPlay(seat, msg.cards || [], true) : null;
      if (!cr || !cr.ok) BR.mqttPublish(BR.topicGuest(msg.clientId),
        { game: 'big2', type: 'b2-view', view: viewFor(seat) });
    } else if (msg.type === 'b2-pass') {
      if (B2.phase === 'playing' && B2.game.turn === seat) doPass(seat);
    } else if (msg.type === 'b2-auto') { // 客人開關代打
      setSeatAuto(seat, !!msg.on);
    } else if (msg.type === 'b2-chat') {
      relayChat(B2.seats[seat], String(msg.text || '').slice(0, 200));
    } else if (msg.type === 'b2-leave') {
      if (B2.phase === 'lobby') {
        toast(B2.seats[seat].name + ' 離開房間了');
        B2.seats[seat] = null;
        rotateNow(); // 有人排隊就直接補上
      } else {
        B2.seats[seat].connected = false; B2.seats[seat].auto = false;
        B2.seats[seat].left = true;
        toast(B2.seats[seat].name + ' 離開了，先由電腦代打');
      }
      refreshView(); render(); broadcast(); scheduleAI();
    }
  }
  function specMessage(sp, msg) { // 觀戰者傳來的：不能出牌
    if (msg.type === 'b2-ping') {
      if (!sp.connected) { sp.connected = true; refreshView(); render(); broadcast(); }
      BR.mqttPublish(BR.topicGuest(sp.clientId), { game: 'big2', type: 'b2-pong' }, 0);
    } else if (msg.type === 'b2-watch') {
      var to = Number(msg.seat);
      if (!(to >= 0 && to < 4)) return;
      sp.watch = Math.floor(to);
      refreshView(); render(); broadcast();
    } else if (msg.type === 'b2-chat') {
      relayChat({ name: sp.name + '（觀戰）', avatar: sp.avatar }, String(msg.text || '').slice(0, 200));
    } else if (msg.type === 'b2-leave') {
      B2.specs = B2.specs.filter(function (x) { return x !== sp; });
      refreshView(); render(); broadcast();
    }
  }
  function guestOnMessage(msg) {
    B2.lastHostSeen = Date.now();
    if (msg.type === 'b2-view' && msg.view) {
      var wasPhase = B2.phase, firstView = !B2.view;
      if (!Array.isArray(msg.view.specs)) msg.view.specs = []; // 房主是舊版
      B2.view = msg.view;
      setMyRole(!!msg.view.spectator, firstView);
      if (firstView && msg.view.spectator) toast('進來觀戰了，點頭像換看誰，請不要報牌喔');
      B2.variant = normVariant(msg.view.variant || B2.variant);
      var newAmounts = B.sanitizeAmounts(msg.view.amounts);
      var newPending = B.sanitizeAmounts(msg.view.pendingAmounts || msg.view.amounts);
      var pendingChanged = !sameAmounts(newPending, B2.pendingAmounts);
      B2.amounts = newAmounts; B2.pendingAmounts = newPending;
      B2.mySeat = msg.view.mySeat;
      B2.phase = msg.view.phase;
      B2.round = msg.view.round;
      B2.roomName = msg.view.roomName;
      // 清掉已經不在手牌的選取
      Object.keys(B2.selected).forEach(function (id) {
        if (msg.view.hand.indexOf(Number(id)) < 0) delete B2.selected[id];
      });
      // 房主開下一局：客人的結算表自動收掉，不然會一直蓋住牌桌
      if (B2.phase !== 'settled') $('b2-settle').classList.add('hidden');
      render();
      var curSig = msg.view.current ? msg.view.currentSeat + ':' + msg.view.current.cards.join(',') : '';
      if (B2.phase === 'playing' && wasPhase !== 'playing') { B2.warnedOne = {}; BR.sfx('b2-deal'); }
      else if (curSig && curSig !== B2.lastCurrentSig && (B2.spectator || msg.view.currentSeat !== B2.mySeat))
        playSfx(msg.view.current.cards);
      if (curSig && curSig !== B2.lastCurrentSig && msg.view.current.connect &&
          B2.lastCurrentSig !== undefined)
        showConnectCallout(msg.view.seats[msg.view.currentSeat].name, msg.view.current.detail);
      B2.lastCurrentSig = curSig;
      if (B2.phase === 'playing')
        warnOneSfx(msg.view.seats.map(function (s) { return s.count; }));
      if (pendingChanged && B2.phase !== 'lobby')
        setStatus('房主改了金額，下一局生效：' + amountsText(B2.pendingAmounts));
      if (B2.phase === 'settled' && wasPhase !== 'settled') {
        BR.sfx(B2.spectator || B2.view.winner === B2.mySeat ? 'b2-win' : 'b2-lose');
        showSettle();
        // 房主剛寫入排行榜，客人延遲抓最新榜檢查升階
        if (BR.lbFetch) {
          setTimeout(function () { BR.lbFetch(true); }, 1500);
          setTimeout(function () { BR.lbFetch(true); }, 5000);
        }
      }
      if (!B2.spectator && B2.phase === 'playing' && B2.view.turn === B2.mySeat &&
          B2.lastTurnSeat !== B2.mySeat && !myAuto()) BR.sfx('turn-mine');
      B2.lastTurnSeat = B2.view.turn;
    } else if (msg.type === 'b2-chat' && msg.chat) {
      appendChat(msg.chat);
    } else if (msg.type === 'b2-reject') {
      leaveToHall(msg.reason || '進不了這個房間');
    } else if (msg.type === 'b2-kicked') {
      leaveToHall('房主請你先離開觀戰了');
    } else if (msg.type === 'b2-closed') {
      leaveToHall('房主離開了，房間結束了');
    }
  }
  function relayChat(s, text) {
    if (!text.trim()) return;
    var chat = { name: s.name, avatar: s.avatar, text: text, ts: Date.now() };
    appendChat(chat);
    guestIds().forEach(function (id) {
      BR.mqttPublish(BR.topicGuest(id), { game: 'big2', type: 'b2-chat', chat: chat });
    });
  }
  function appendChat(chat) {
    B2.chat.push(chat);
    if (B2.chat.length > 80) B2.chat.shift();
    renderChat();
    if ($('b2-chat').classList.contains('hidden')) {
      B2.chatUnread++;
      renderChatBadge();
      BR.sfx('chat');
    }
  }
  function renderChatBadge() {
    var b = $('b2-chat-badge');
    if (!b) return;
    b.textContent = B2.chatUnread;
    b.classList.toggle('hidden', !B2.chatUnread);
  }

  /* ---------- 畫面 ---------- */
  function relSeat(offset) { return (B2.mySeat + offset) % 4; }
  function passSeats(v) {
    var set = {};
    if (!v.current || v.turn < 0) return set;
    var s = (v.currentSeat + 1) % 4;
    while (s !== v.turn) { set[s] = true; s = (s + 1) % 4; }
    return set;
  }
  function setStatus(msg, warn) {
    B2.statusMsg = msg;
    clearTimeout(B2.statusTimer);
    B2.statusTimer = setTimeout(function () { B2.statusMsg = ''; renderStatus(); }, 2600);
    renderStatus(warn);
  }
  function statusHTML(v) {
    if (B2.statusMsg) return esc(B2.statusMsg);
    if (!v || v.phase === 'lobby') return '等家人加入，房主按「開始遊戲」';
    if (v.phase === 'settled') return '<b>' + esc(v.seats[v.winner].name) + '</b> 出完牌了！';
    var turnName = v.seats[v.turn].name;
    var mine = v.turn === v.mySeat && !v.spectator;
    if (mine && myAuto()) return '電腦幫<b>你</b>打牌中，按「換我打」就接手';
    if (!v.current) {
      if (v.firstPlay)
        return mine
          ? '輪到<b>你</b>了！第一手要帶<b>梅花3</b>'
          : '輪到<b>' + esc(turnName) + '</b>，第一手要帶梅花3';
      return mine
        ? '輪到<b>你</b>領出，選牌後按「出牌」'
        : '輪到<b>' + esc(turnName) + '</b>領出';
    }
    var who = v.seats[v.currentSeat].name;
    var combo = v.current.detail || v.current.label;
    if (mine && viewCanConnect(v))
      return '輪到<b>你</b>！可以<b>接</b>' + esc(who) + '的<b>' + esc(combo) +
        '</b>（選牌按「接牌」），或壓過它，或按不要';
    if (mine)
      return '輪到<b>你</b>！要大過' + esc(who) + '的<b>' + esc(combo) + '</b>，或按不要';
    return '輪到<b>' + esc(turnName) + '</b>，要大過' + esc(who) + '的<b>' + esc(combo) + '</b>';
  }
  function renderStatus(warn) {
    var el = $('b2-status');
    if (!el || !B2.view) return;
    el.innerHTML = statusHTML(B2.view);
    el.classList.toggle('warn', !!warn);
  }
  function selectedIds() {
    return Object.keys(B2.selected).map(Number).sort(function (a, b) { return a - b; });
  }
  function render() {
    if (!B2.active) return;
    var v = B2.view;
    var titleEl = $('b2-title');
    if (titleEl) titleEl.textContent = isIdiot() ? '🤪 白癡大老二' : '♠ 歡樂大老二';
    $('big2').classList.toggle('b2-idiot', isIdiot());
    $('big2').classList.toggle('b2-spec', B2.spectator);
    $('b2-round').textContent = B2.mode === 'single' ? '單人遊玩' :
      (B2.roomName || (gameName() + '房間')) + (B2.round ? '・第' + B2.round + '局' : '');
    var chip = $('b2-amounts-chip');
    if (chip) {
      var cur = v && v.amounts ? v.amounts : B2.amounts;
      var pend = v && v.pendingAmounts ? v.pendingAmounts : B2.pendingAmounts;
      chip.textContent = amountsShort(cur) +
        (!sameAmounts(cur, pend) ? '（下一局 ' + amountsShort(pend) + '）' : '');
      chip.title = amountsText(cur);
    }
    var inLobby = !v || v.phase === 'lobby';
    $('b2-lobby').classList.toggle('hidden', !inLobby);
    $('b2-game').classList.toggle('hidden', inLobby);
    if (inLobby) { renderSpecs(); if (!v) renderLobby(); return; }
    // 三家座位：右=下家、上=對家、左=上家
    var passes = passSeats(v);
    [[1, 'b2-seat-right'], [2, 'b2-seat-top'], [3, 'b2-seat-left']].forEach(function (pair) {
      var seat = relSeat(pair[0]), s = v.seats[seat], el = $(pair[1]);
      var backs = '';
      var n = Math.min(s.count, 13);
      for (var i = 0; i < n; i++) backs += '<div class="b2-back"></div>';
      el.className = 'b2-seat ' + pair[1] + (v.turn === seat && v.phase === 'playing' ? ' turn' : '');
      el.dataset.seat = seat;
      el.innerHTML = faceHTML(s, seat) +
        plateHTML(s, s.count) +
        (passes[seat] ? '<div class="b2-pass">不要</div>' :
          '<div class="b2-backs">' + backs + '</div>');
    });
    // 中央最後一手
    var center = $('b2-center');
    if (v.current && v.current.connect) {
      // 接牌：整組都放中間，原本桌上的牌淡一點，接上去的牌金框
      var cn = v.current.connect, fromName = v.seats[cn.fromSeat] ? v.seats[cn.fromSeat].name : '';
      center.innerHTML = '<div class="who">' + esc(v.seats[v.currentSeat].name) + ' 接' +
        esc(fromName) + '的牌，接成 <b>' + esc(v.current.detail) + '</b>' +
        ' <small>（點這裡看打過的牌）</small></div>' +
        '<div class="cards">' + v.current.cards.map(function (id) {
          return cardHTML(id, 'b2-center-card' + (cn.added.indexOf(id) >= 0 ? ' b2-added' : ' b2-base'));
        }).join('') + '</div>' +
        '<div class="b2-sellabel">' + esc(v.current.detail) + '</div>';
    } else if (v.current) {
      center.innerHTML = '<div class="who">' + esc(v.seats[v.currentSeat].name) + ' 出了 ' +
        esc(v.current.detail || v.current.label) + ' <small>（點這裡看打過的牌）</small></div>' +
        '<div class="cards">' + v.current.cards.map(function (id) {
          return cardHTML(id, 'b2-center-card');
        }).join('') + '</div>' +
        '<div class="b2-sellabel">' + esc(v.current.label) + '</div>';
    } else {
      center.innerHTML = '<div class="who">' + (v.phase === 'playing'
        ? esc(v.seats[v.turn].name) + ' 領出中 <small>（點這裡看打過的牌）</small>' : '') + '</div>';
    }
    renderStatus();
    // 自己名牌
    var mine = v.seats[v.mySeat];
    $('b2-me-plate').classList.toggle('auto', myAuto());
    $('b2-me-plate').innerHTML = faceHTML(mine, v.mySeat) +
      '<div class="b2-plate"><span class="nm">' + esc(mine.name) + (v.spectator ? '（觀看中）' : '（你）') + '</span>' +
      '<span class="ct">剩 ' + mine.count + ' 張</span>' +
      '<span class="money' + (mine.money < 0 ? ' neg' : '') + '">' + moneyText(mine.money) + '</span>' +
      (v.turn === v.mySeat && v.phase === 'playing' && !mine.auto
        ? '<span class="turn">' + (v.spectator ? '輪到他' : '輪到你') + '</span>' : '') +
      '</div>' + (myAuto() ? '<button class="b2-takeover">代打中・換我打</button>' : '');
    renderHand();
    updateButtons();
    renderChatBadge();
    renderSpecs();
  }
  function renderHand() {
    var v = B2.view;
    var handEl = $('b2-hand');
    if (!v) { handEl.innerHTML = ''; return; }
    var cards = B.sortHand(v.hand, B2.sortMode);
    handEl.innerHTML = cards.map(function (id) {
      var c = B.cardOf(id);
      return '<div class="b2-card b2-hand-card' + (c.red ? ' red' : '') +
        (B2.selected[id] ? ' sel' : '') + '" data-id="' + id + '">' +
        '<div class="corner"><div class="r">' + c.label + '</div><div class="s">' + c.suitChar + '</div></div>' +
        '<div class="pip">' + c.suitChar + '</div></div>';
    }).join('');
    Array.prototype.forEach.call(handEl.children, function (el) {
      el.addEventListener('click', function () {
        if (B2.spectator) return;
        var id = Number(el.dataset.id);
        var wasSel = !!B2.selected[id];
        if (wasSel) delete B2.selected[id]; else B2.selected[id] = true;
        B2.hintIdx = -1;
        BR.ensureAudio(true); BR.sfx(wasSel ? 'b2-deselect' : 'b2-select');
        renderHand(); updateButtons();
      });
    });
    layoutHand();
  }
  function layoutHand() {
    var handEl = $('b2-hand');
    var cards = handEl.children;
    if (!cards.length) return;
    var W = handEl.clientWidth, cw = cards[0].offsetWidth;
    var n = cards.length;
    var step = n > 1 ? Math.min(cw * 0.72, (W - cw) / (n - 1)) : 0;
    var total = cw + step * (n - 1);
    var x0 = Math.max(0, (W - total) / 2);
    for (var i = 0; i < n; i++) {
      cards[i].style.left = (x0 + i * step) + 'px';
      cards[i].style.zIndex = i + 1;
    }
  }
  function updateButtons() {
    var v = B2.view;
    var myTurn = v && !v.spectator && v.phase === 'playing' && v.turn === v.mySeat && !myAuto();
    $('b2-btn-play').disabled = !myTurn || !selectedIds().length;
    // 白癡大老二「接牌」：只有白癡模式顯示；能接時才能按，選的牌接得起來就發亮
    var cbtn = $('b2-btn-connect');
    if (cbtn) {
      var canConn = myTurn && viewCanConnect(v);
      cbtn.classList.toggle('hidden', !isIdiot());
      cbtn.disabled = !canConn || !selectedIds().length;
      cbtn.classList.toggle('ready', canConn && !!selectedIds().length &&
        B.validateConnect(v.hand, selectedIds(), B.classify(v.current.cards)).ok);
    }
    $('b2-btn-pass').disabled = !myTurn || !v.current;
    $('b2-btn-hint').disabled = !myTurn;
    $('b2-btn-sort').disabled = !v || v.phase === 'lobby';
  }
  function renderLobby() {
    var title = $('b2-lobby-title'), list = $('b2-lobby-seats'), note = $('b2-lobby-note');
    title.textContent = B2.roomName || (gameName() + '房間');
    $('b2-lobby-amounts').textContent = '輸家付：' + amountsText(B2.pendingAmounts);
    var seats;
    if (B2.mode === 'host') {
      var aiIdx = 0;
      seats = B2.seats.map(function (s, i) {
        if (s) return { name: s.name, avatar: s.avatar, cid: s.clientId,
          st: s.clientId === BR.state.clientId ? '房主（你）' : (s.connected ? '已加入' : '斷線中') };
        var a = aiSeat(aiIdx++);
        return { name: a.name, avatar: a.avatar, st: '沒人坐就由電腦打' };
      });
      note.textContent = '家人從大廳點「' + gameName() + '」就能看到這個房間，點一下就加入。';
      $('b2-btn-start').classList.remove('hidden');
    } else {
      seats = (B2.view ? B2.view.seats : []).map(function (s, i) {
        return { name: s.empty ? '等待加入' : s.name, avatar: s.avatar, cid: s.cid,
          st: i === B2.mySeat && !B2.spectator ? '你' : (s.empty ? '沒人坐就由電腦打' : '已加入') };
      });
      if (!seats.length) seats = [{ name: '加入房間中…', avatar: 'cat', st: '' }];
      note.textContent = '等房主按「開始遊戲」，語音已經可以講話了。';
      $('b2-btn-start').classList.add('hidden');
    }
    list.innerHTML = seats.map(function (s) {
      return '<div class="b2-seat-row">' + faceHTML(s) +
        '<div class="who">' + esc(s.name) + '</div><div class="st">' + esc(s.st) + '</div></div>';
    }).join('') + specsHTML(B2.view);
    var role = $('b2-btn-lobby-role');
    role.classList.toggle('hidden', !B2.view);
    role.textContent = !B2.spectator ? '👀 改成觀戰'
      : B2.view && myQueue(B2.view) ? '已排隊，有空位就上場（按這裡取消）' : '🙋 我要打';
    refreshSpeaking();
  }

  /* ---------- 打過的牌 ---------- */
  function openHistory() {
    var v = B2.view;
    if (!v) return;
    BR.ensureAudio(true); BR.sfx('click');
    var rels = [[1, '下家'], [2, '對家'], [3, '上家'], [0, '自己']];
    var latestSeat = v.currentSeat;
    $('b2-hist-grid').innerHTML = rels.map(function (pair) {
      var seat = relSeat(pair[0]), s = v.seats[seat];
      var plays = v.history[seat].map(function (e, idx) {
        if (e.pass) return '<div class="b2-passchip">不要</div>';
        var latest = seat === latestSeat && v.current &&
          idx === v.history[seat].length - 1;
        // 接牌：整組都列出來，自己接上去的金框、別人的牌淡一點
        var shown = e.connect && e.combined ? e.combined : e.cards;
        return '<div class="b2-play' + (latest ? ' latest' : '') + (e.connect ? ' connect' : '') +
          '"><div class="cards">' +
          shown.map(function (id) {
            return cardHTML(id, 'b2-mini' + (e.connect
              ? (e.cards.indexOf(id) >= 0 ? ' b2-added' : ' b2-base') : ''));
          }).join('') +
          '</div><div class="lbl">' + esc(e.label) + '</div></div>';
      }).join('');
      return '<div class="b2-hist-sec"><div class="b2-hist-head"><span class="b2-rel">' +
        pair[1] + '</span>' + esc(s.name) + '<span class="ct">剩 ' + s.count + ' 張</span></div>' +
        '<div class="b2-hist-plays">' + (plays || '<span class="b2-panel-sub">還沒出過牌</span>') +
        '</div></div>';
    }).join('');
    $('b2-history').classList.remove('hidden');
  }

  /* ---------- 結算 ---------- */
  function showSettle() {
    var v = B2.view;
    if (!v || !v.settle) return;
    var st = v.settle;
    $('b2-settle-title').textContent = v.seats[st.winner].name + ' 贏了！';
    var rows = ['<div class="b2-settle-row winner"><div class="b2-settle-head">' +
      '<div class="avatar">' + BR.avatarSVG(v.seats[st.winner].avatar) + '</div>' +
      esc(v.seats[st.winner].name) + '（贏家）' +
      '<span class="amt plus">+' + st.winnerGain + '</span></div>' +
      '<div class="b2-settle-detail">累計 ' + moneyText(v.seats[st.winner].money) + '</div></div>'];
    st.losers.forEach(function (l) {
      var s = v.seats[l.seat];
      rows.push('<div class="b2-settle-row"><div class="b2-settle-head">' +
        '<div class="avatar">' + BR.avatarSVG(s.avatar) + '</div>' +
        esc(s.name) + '（' + esc(l.tier) + '）' +
        '<span class="amt minus">-' + l.pay + '</span></div>' +
        '<div class="b2-settle-detail">' + esc(l.reasons.join('・')) + ' = ' + l.score +
        ' 分・累計 ' + moneyText(s.money) + '</div>' +
        '<div class="b2-settle-cards">' + l.cards.map(function (id) {
          return cardHTML(id, 'b2-mini');
        }).join('') + '</div></div>');
    });
    $('b2-settle-list').innerHTML =
      '<div class="b2-amt-note">這一局金額：' + amountsText(st.amounts || B2.amounts) + '</div>' +
      rows.join('');
    var canNext = B2.mode !== 'guest';
    $('b2-btn-next').classList.toggle('hidden', !canNext);
    $('b2-settle-note').textContent = hostAutoNext() ? '代打中，8 秒後自動下一局'
      : canNext ? '' : '等房主按「再來一局」';
    $('b2-settle').classList.remove('hidden');
  }
  function hideOverlays() {
    ['b2-history', 'b2-settle', 'b2-chat', 'b2-menu', 'b2-rules'].forEach(function (id) {
      var el = $(id); if (el) el.classList.add('hidden');
    });
  }

  /* ---------- 操作 ---------- */
  function onPlay() {
    var v = B2.view;
    if (!v || v.spectator || v.turn !== v.mySeat || myAuto()) return;
    var ids = selectedIds();
    var current = v.current ? B.classify(v.current.cards) : null;
    var check = B.validateSelection(v.hand, ids, current, v.firstPlay,
      v.current ? v.seats[v.currentSeat].name : '');
    // 白癡大老二：選的牌壓不過、但接得起來，按「出牌」也直接幫你接（不讓老人家卡住）
    if (!check.ok && viewCanConnect(v) && B.validateConnect(v.hand, ids, current).ok) {
      onConnect(); return;
    }
    if (!check.ok) { setStatus(check.reason, true); BR.sfx('click'); return; }
    B2.selected = {}; B2.hintIdx = -1;
    if (B2.mode === 'guest') {
      BR.ensureAudio(true);
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-play',
        clientId: BR.state.clientId, cards: ids });
      playSfx(ids);
      renderHand(); updateButtons();
    } else doPlay(B2.mySeat, ids);
  }
  function onConnect() {
    var v = B2.view;
    if (!v || v.spectator || v.turn !== v.mySeat || myAuto()) return;
    if (!viewCanConnect(v)) {
      setStatus(!v.current ? '現在是領出，沒有牌可以接'
        : '桌上已經 5 張，不能再接了', true);
      return;
    }
    var ids = selectedIds();
    var check = B.validateConnect(v.hand, ids, B.classify(v.current.cards));
    if (!check.ok) { setStatus(check.reason, true); BR.sfx('click'); return; }
    B2.selected = {}; B2.hintIdx = -1;
    if (B2.mode === 'guest') {
      BR.ensureAudio(true);
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-connect',
        clientId: BR.state.clientId, cards: ids });
      playSfx(check.combo.cards);
      renderHand(); updateButtons();
    } else doPlay(B2.mySeat, ids, true);
  }
  function onPass() {
    var v = B2.view;
    if (!v || v.spectator || v.turn !== v.mySeat || !v.current || myAuto()) return;
    B2.selected = {}; B2.hintIdx = -1;
    if (B2.mode === 'guest') {
      BR.ensureAudio(true);
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-pass', clientId: BR.state.clientId });
      BR.sfx('b2-pass');
    } else doPass(B2.mySeat);
  }
  function onHint() {
    var v = B2.view;
    if (!v || v.spectator || v.turn !== v.mySeat || myAuto()) return;
    var current = v.current ? B.classify(v.current.cards) : null;
    var opts = B.hintOptions(v.hand, current, v.firstPlay);
    // 白癡大老二：能接的話先提示接牌，再提示壓牌
    if (viewCanConnect(v)) opts = B.connectHintOptions(v.hand, current).concat(opts);
    if (!opts.length) { setStatus('沒有能出的牌，可以按「不要」', true); return; }
    var sig = v.hand.join(',') + '|' + (v.current ? v.current.cards.join(',') : '');
    if (sig !== B2.hintSig) { B2.hintSig = sig; B2.hintIdx = -1; }
    B2.hintIdx = (B2.hintIdx + 1) % opts.length;
    var pick = opts[B2.hintIdx];
    B2.selected = {};
    (pick.connect ? pick.connect.added : pick.cards).forEach(function (id) { B2.selected[id] = true; });
    BR.ensureAudio(true); BR.sfx('b2-select');
    setStatus(pick.connect
      ? '提示：按「接牌」接成' + pick.detail + '（再按提示換一組）'
      : '提示：出' + pick.detail + '（再按提示換一組）');
    renderHand(); updateButtons();
  }
  function onSort() {
    var order = ['size', 'combo', 'suit'];
    B2.sortMode = order[(order.indexOf(B2.sortMode) + 1) % 3];
    BR.ensureAudio(true); BR.sfx('click');
    setStatus('理牌：' + SORT_LABEL[B2.sortMode]);
    renderHand();
  }
  function renderChat() {
    var el = $('b2-chat-list');
    if (!el) return;
    el.innerHTML = B2.chat.map(function (c) {
      return '<div class="b2-chat-msg"><div class="avatar">' + BR.avatarSVG(c.avatar) + '</div>' +
        '<div class="bubble"><div class="who">' + esc(c.name) + '</div>' + esc(c.text) + '</div></div>';
    }).join('');
    el.scrollTop = el.scrollHeight;
  }
  function sendChat() {
    var input = $('b2-chat-input');
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    if (B2.mode === 'guest') {
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-chat',
        clientId: BR.state.clientId, text: text });
    } else if (B2.mode === 'host') {
      var self = me();
      if (B2.spectator) self.name += '（觀戰）';
      relayChat(self, text);
    } else {
      var m = me();
      appendChat({ name: m.name, avatar: m.avatar, text: text, ts: Date.now() });
    }
  }
  function refreshMenu() {
    var editable = B2.mode !== 'guest';
    var box = $('b2-menu-amounts');
    if (box) {
      box.innerHTML = amountsRowsHTML(B2.pendingAmounts, editable);
      bindAmountSteppers(box, changeAmounts);
    }
    $('b2-menu-amt-title').textContent = editable
      ? '金額設定（大頭／中頭／小頭）' : '這一間的金額（房主設定）';
    $('b2-menu-amt-note').textContent = !editable
      ? '客人不能改金額，照房主設定的算'
      : (B2.phase === 'lobby' ? '改完立刻生效，全房照這個算'
        : '現在改，下一局生效（這一局照 ' + amountsText(B2.amounts) + ' 算）');
    $('b2-menu-auto').classList.toggle('hidden', !B2.view || B2.view.phase === 'lobby' || B2.spectator);
    $('b2-menu-auto').textContent = myAuto() ? '🤖 取消代打（換我打）' : '🤖 開啟代打';
    $('b2-menu-rules').textContent = gameName() + '規則';
    $('b2-menu-music').textContent = '音樂：' + (BR.state.musicOn ? '開' : '關');
    $('b2-menu-sfx').textContent = '音效：' + (BR.state.sfxOn ? '開' : '關');
  }

  /* ---------- 大廳房間清單 ---------- */
  function renderRooms(rooms, el, variant) {
    variant = normVariant(variant);
    refreshResumeUI();
    var own = ownRoomAd();
    if (own && normVariant(own.variant) !== variant) own = null;
    var list = rooms.slice();
    if (own && !list.some(function (r) { return r.roomId === own.roomId; })) list.unshift(own);
    if (!list.length) {
      el.innerHTML = '<div class="waiting-note">目前沒有' + gameName(variant) +
        '房間，按下面「開新房間」開一間吧！</div>';
      return;
    }
    el.innerHTML = list.map(function (r) {
      var isOwn = r.hostClientId === BR.state.clientId && B2.mode === 'host';
      var iAmSeated = (r.seatClientIds || []).indexOf(BR.state.clientId) >= 0;
      var playing = r.status === 'playing';
      // 開打或坐滿只能觀戰（進去可以排隊）；還有空位就加入、觀戰都能選
      var btn = function (text, cls, spec) {
        return '<button class="btn ' + cls + ' hall-join-btn" data-b2-room="' + esc(r.roomId) + '"' +
          (spec ? ' data-b2-spec="1"' : '') + '>' + text + '</button>';
      };
      var action = isOwn ? btn('回我的房間', 'btn-mint')
        : playing && iAmSeated ? btn('回我的座位', 'btn-mint')
        : playing || r.humans >= 4 ? btn('👀 觀戰', 'btn-blue', true)
        : '<div class="b2-room-btns">' + btn('加入', 'btn-mint') + btn('👀 觀戰', 'btn-blue', true) + '</div>';
      return '<div class="hall-room"><div class="hall-room-main">' +
        '<div class="hall-room-name">' + esc(r.name) + '</div>' +
        '<div class="hall-room-sub">房主 ' + esc(r.hostName) + '・' + r.humans + ' 人' +
        (playing ? '・遊戲中' : '・等家人加入') +
        (r.spectators ? '・觀戰 ' + r.spectators + ' 人' : '') + '</div>' +
        '<div class="hall-room-sub">' + amountsText(r.amounts) + '</div></div>' +
        action + '</div>';
    }).join('');
    Array.prototype.forEach.call(el.querySelectorAll('[data-b2-room]'), function (btn) {
      btn.addEventListener('click', function () {
        var room = list.filter(function (r) { return r.roomId === btn.dataset.b2Room; })[0];
        if (!room) return;
        if (room.hostClientId === BR.state.clientId && B2.mode === 'host') {
          enterScreen(); return;
        }
        joinRoom(room, btn.dataset.b2Spec === '1');
      });
    });
  }

  /* ---------- 示範狀態（截圖/煙霧測試） ---------- */
  function demo(kind) {
    BR.state.nickname = '主人'; BR.state.avatarId = 'handsome';
    BR.syncNameInputs('主人');
    BR.state.hallJoined = true; BR.state.voice.scope = 'hall';
    var C = B.cardId;
    B2.mode = 'single'; B2.mySeat = 0; B2.roomName = '單人遊玩'; B2.round = 1;
    B2.seats = [
      { clientId: 'me', name: '主人', avatar: 'handsome', ai: false, connected: true, money: 100 },
      { clientId: 'ai1', name: '妹妹', avatar: 'sister', ai: true, connected: true, money: -50 },
      { clientId: 'ai2', name: '媽媽', avatar: 'aunt', ai: true, connected: true, money: -30 },
      { clientId: 'ai3', name: '弟弟', avatar: 'brother', ai: true, connected: true, money: -20 }
    ];
    B2.chat = []; B2.selected = {}; B2.sortMode = 'size';
    B2.amounts = [50, 30, 20]; B2.pendingAmounts = [50, 30, 20];
    B2.variant = kind.indexOf('idiot') >= 0 ? 'idiot' : 'big2';
    if (kind === 'big2-idiot') {
      // 白癡大老二示範：上家（弟弟）剛出梅花3，自己有 4567 可以接成 3-7 順子
      var myI = [C(4,1),C(5,2),C(6,3),C(7,1),C(9,0),C(9,2),C(11,0),C(12,1),C(13,2),C(14,3),C(15,2),C(10,0)];
      var usedI = { }; myI.concat([C(3,0)]).forEach(function (id) { usedI[id] = 1; });
      var restI = B.buildDeck().filter(function (id) { return !usedI[id]; });
      B2.game = B.createGame([myI, restI.slice(0,13), restI.slice(13,26), restI.slice(26,38)],
        { variant: 'idiot' });
      B2.game.firstPlay = false;
      B2.game.current = B.classify([C(3,0)]);
      B2.game.currentSeat = 3; B2.game.leader = 3; B2.game.turn = 0; B2.game.passCount = 0;
      B2.game.history = [[], [], [], [{ cards: [C(3,0)], label: '單張', detail: '♣3' }]];
      B2.phase = 'playing'; B2.settle = null;
      B2.lbSeats = null; B2.lbRoundId = null;
    } else if (kind === 'big2-open') {
      var my = [C(3,0),C(4,1),C(5,2),C(6,3),C(7,1),C(8,0),C(9,2),C(10,3),C(11,0),C(12,1),C(13,2),C(14,3),C(15,2)];
      var used = {}; my.forEach(function (id) { used[id] = 1; });
      var rest = B.buildDeck().filter(function (id) { return !used[id]; });
      B2.game = B.createGame([my, rest.slice(0,13), rest.slice(13,26), rest.slice(26,39)]);
      B2.phase = 'playing'; B2.settle = null;
      [C(3,0),C(4,1),C(5,2),C(6,3),C(7,1)].forEach(function (id) { B2.selected[id] = true; });
    } else if (kind === 'big2-settle') {
      var loser1 = [C(3,1),C(5,0),C(6,1),C(8,3),C(9,0),C(11,2),C(12,3),C(13,1),C(14,0),C(15,3)];
      var loser2 = [C(4,0),C(6,2),C(7,3),C(9,1),C(10,2),C(12,0),C(13,3),C(15,0)];
      var loser3 = [C(4,3),C(7,0),C(10,1),C(11,3),C(14,2)];
      B2.game = B.createGame([[], loser1, loser2, loser3]);
      B2.game.winner = 0; B2.game.finished = true; B2.game.turn = 0;
      B2.game.history = [
        [{ cards: [C(15,2)], label: '單張' }],
        [{ pass: true }], [{ pass: true }], [{ pass: true }]
      ];
      B2.phase = 'settled';
      var st = B.settle(B2.game.hands, 0);
      B2.settle = { winner: 0, winnerGain: st.winnerGain, amounts: st.amounts, losers: st.losers };
    } else { // big2-mid / big2-history
      var myHand = [C(4,1),C(5,3),C(6,2),C(8,1),C(10,1),C(10,3),C(11,2),C(13,1),C(14,1),C(15,3)];
      var used2 = {}; myHand.forEach(function (id) { used2[id] = 1; });
      var rest2 = B.buildDeck().filter(function (id) { return !used2[id]; });
      B2.game = B.createGame([myHand, rest2.slice(0,3), rest2.slice(3,8), rest2.slice(8,13)]);
      B2.game.firstPlay = false;
      B2.game.current = B.classify([C(9,2),C(9,3)]);
      B2.game.currentSeat = 1; B2.game.leader = 1; B2.game.turn = 0; B2.game.passCount = 2;
      B2.game.history = [
        [{ cards: [C(3,0),C(4,0),C(5,0),C(6,0),C(7,0)], label: '同花順' },
         { pass: true }],
        [{ cards: [C(8,2),C(8,3)], label: '對子' },
         { cards: [C(9,2),C(9,3)], label: '對子' }],
        [{ cards: [C(13,3)], label: '單張' }, { pass: true }],
        [{ pass: true }, { pass: true }]
      ];
      B2.phase = 'playing'; B2.settle = null;
      B2.selected[C(10,1)] = true; B2.selected[C(10,3)] = true;
    }
    refreshView();
    enterScreen();
    if (kind === 'big2-history') openHistory();
    if (kind === 'big2-settle') showSettle();
    window.__demoReady = true;
  }

  /* ---------- 初始化 ---------- */
  function init() {
    BR = window.__big2Bridge;
    if (!BR) return;
    B2.draftAmounts = loadAmounts();
    B2.amounts = B2.draftAmounts.slice();
    B2.pendingAmounts = B2.draftAmounts.slice();
    renderDraftAmounts();
    // 大老二畫面任何點按都在手勢內解鎖音訊（iOS context 卡住時重建），
    // 避免進大老二後完全沒聲；語音通話中 ensureAudio 內部只 resume 不重建。
    $('big2').addEventListener('pointerdown', function () { BR.ensureAudio(true); }, true);
    // 大老二館（big2）與白癡大老二館（idiot2）各一組按鈕，共用同一套程式
    ['big2', 'idiot'].forEach(function (variant) {
      var hv = hallViewOf(variant);
      var single = $('btn-hall-' + hv + '-single');
      if (!single) return;
      single.addEventListener('click', function () { startSingle(variant); });
      $('btn-hall-' + hv + '-resume').addEventListener('click', function () { resumeSingle(variant); });
      $('btn-hall-' + hv + '-create').addEventListener('click', function () {
        var input = $('hall-' + hv + '-room-name');
        var name = BR.MJ.normalizeRoomName(input.value, BR.currentName('家人'));
        input.value = name;
        createRoom(name, B2.draftAmounts, variant);
      });
      $('hall-' + hv + '-room-name').addEventListener('input', function () { this.dataset.edited = '1'; });
    });
    refreshResumeUI();
    $('b2-btn-start').addEventListener('click', function () {
      if (B2.mode === 'host' && B2.phase === 'lobby') { BR.ensureAudio(true); startRound(); }
    });
    $('b2-btn-lobby-leave').addEventListener('click', function () { leaveToHall(); });
    $('b2-btn-play').addEventListener('click', onPlay);
    $('b2-btn-connect').addEventListener('click', onConnect);
    $('b2-btn-pass').addEventListener('click', onPass);
    $('b2-btn-hint').addEventListener('click', onHint);
    $('b2-btn-sort').addEventListener('click', onSort);
    $('b2-center').addEventListener('click', openHistory);
    $('b2-history-close').addEventListener('click', function () {
      $('b2-history').classList.add('hidden');
    });
    $('b2-btn-next').addEventListener('click', function () { BR.ensureAudio(true);
      $('b2-settle').classList.add('hidden');
      if (B2.mode !== 'guest') startRound();
    });
    $('b2-btn-settle-leave').addEventListener('click', function () { leaveToHall(); });
    $('b2-btn-chat').addEventListener('click', function () {
      $('b2-chat').classList.remove('hidden');
      B2.chatUnread = 0; renderChatBadge(); renderChat();
    });
    $('b2-chat-close').addEventListener('click', function () { $('b2-chat').classList.add('hidden'); });
    $('b2-chat-send').addEventListener('click', sendChat);
    $('b2-chat-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') sendChat(); });
    $('b2-btn-menu').addEventListener('click', function () {
      refreshMenu(); $('b2-menu').classList.remove('hidden');
    });
    $('b2-menu-close').addEventListener('click', function () { $('b2-menu').classList.add('hidden'); });
    $('b2-menu-leave').addEventListener('click', function () {
      $('b2-menu').classList.add('hidden'); requestLeaveBig2();
    });
    ['b2-menu-role', 'b2-btn-settle-role', 'b2-btn-role', 'b2-btn-lobby-role'].forEach(function (id) {
      $(id).addEventListener('click', function () {
        $('b2-menu').classList.add('hidden'); toggleRole();
      });
    });
    $('big2').addEventListener('click', function (e) {
      var kick = e.target.closest('[data-b2-kick]'), seatEl = e.target.closest('.b2-seat');
      if (kick) onKickClick(kick.getAttribute('data-b2-kick'));
      else if (seatEl) watchSeat(Number(seatEl.dataset.seat));
    });
    $('b2-menu-auto').addEventListener('click', function () {
      $('b2-menu').classList.add('hidden'); toggleAuto();
    });
    $('b2-me-plate').addEventListener('click', function (e) {
      if (e.target.closest('.b2-takeover')) toggleAuto();
    });
    $('b2-menu-music').addEventListener('click', function () { BR.toggleMusic(); refreshMenu(); });
    $('b2-menu-sfx').addEventListener('click', function () { BR.toggleSfx(); refreshMenu(); });
    $('b2-menu-voice').addEventListener('click', function () {
      $('b2-menu').classList.add('hidden'); BR.openVoiceMap();
    });
    $('b2-menu-rules').addEventListener('click', function () {
      $('b2-menu').classList.add('hidden');
      $('b2-rules-title').textContent = gameName() + '規則';
      $('b2-rules-idiot').classList.toggle('hidden', !isIdiot());
      $('b2-rules').classList.remove('hidden');
    });
    $('b2-rules-close').addEventListener('click', function () { $('b2-rules').classList.add('hidden'); });
    window.addEventListener('resize', function () { if (B2.active) layoutHand(); });
    window.addEventListener('orientationchange', function () {
      if (!B2.active) return;
      [60, 250, 600].forEach(function (ms) { setTimeout(layoutHand, ms); });
    });
  }
  document.addEventListener('DOMContentLoaded', init);

  window.Big2 = {
    isActive: function () { return B2.active; },
    isHost: function () { return B2.active && B2.mode === 'host'; },
    variant: function () { return B2.variant; },
    // 背景省電（-71）：單人 AI 暫停/恢復；連線房主 AI 照常（客人還在打）
    powerSave: function (on) {
      if (!B2.active) return;
      if (on && B2.mode === 'single') clearTimeout(B2.aiTimer);
      if (!on && B2.mode === 'single') scheduleAI();
    },
    ownRoomAd: ownRoomAd,
    publishRoomAd: publishRoomAd,
    renderRooms: renderRooms,
    refreshSpeaking: refreshSpeaking,
    onMessage: onMessage,
    demo: demo,
    onMqttConnect: function () {
      if (B2.mode === 'host') { publishRoomAd(); broadcast(); }
      else if (B2.mode === 'guest') sendJoin();
    },
    onBeforeUnload: function () {
      if (B2.mode === 'host') {
        guestIds().forEach(function (id) {
          BR.mqttPublish(BR.topicGuest(id), { game: 'big2', type: 'b2-closed' });
        });
      }
    },
    _state: B2
  };
})();
