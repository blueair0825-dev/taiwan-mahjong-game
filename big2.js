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
    // 換房主：epoch 每換一次加 1，大家只聽編號最新的房主；canHost=新版手機名單
    epoch: 0, canHost: {}, lastTick: 0, echoAt: 0, hostNote: '',
    // 等待房間／打牌中房主不見：每秒檢查，hostGoneAt=從什麼時候開始不見的（0=房主還在）
    awayTimer: null, awayTickAt: 0, hostGoneAt: 0, selfHiddenAt: 0,
    // 大家都按「再來一局」才開始：myReady=我按了沒；forceOk=等超過 60 秒，可以先開始
    myReady: false, readyTimer: null, forceOk: false,
    // 開場抓位：drawing=房主／單人正在抓位（不能出牌）；drawAt、drawRoll、drawHide 是畫面用的
    drawing: false, drawTimer: null, drawAt: 0, drawRoll: null, drawHide: null,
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
    var names = MJ.AI_IDENTITIES.map(function (a) { return a.name; }), avatars = MJ.AI_IDENTITIES.map(function (a) { return a.avatar; });
    var used = B2.seats.map(function (s) { return s ? s.name : ''; }); // 也不能跟家人同名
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
      '<div class="pip">' + c.suitChar + '</div>' + window.PokerCards.face(c.label, c.suitChar) + '</div>';
  }
  /* 頭像：帶 clientId，說話時才知道要亮哪一個 */
  function faceHTML(s, seat, extra) {
    return '<div class="avatar b2-face" data-b2-cid="' + esc(s.cid || '') + '">' +
      BR.avatarSVG(s.avatar) + (seat == null ? '' : watchersHTML(seat)) + (extra || '') + '</div>';
  }
  /* 頭像正下方的「房主」「代打」牌子，跟其他遊戲共用；兩個可以同時出現 */
  function isKing(cid) { return !!cid && (B2.mode === 'host' ? cid === BR.state.clientId : B2.mode === 'guest' && !!B2.view && cid === B2.view.hostId); }
  function tagFace(s, seat, extra) { return window.__stairsBridge.hostAvatar(faceHTML(s, seat, extra), isKing(s.cid), seat != null && isProxied(s)); }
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
  // 電腦正在幫這位真人打：自己開代打、按離開、斷線都算（跟 scheduleAI 的條件一致）
  function isProxied(s) { return !!s && !s.ai && !s.empty && (!!s.auto || !s.connected); }
  function plateHTML(seat, count) {
    var money = seat.money || 0;
    return '<div class="b2-plate"><div class="nm">' + esc(seat.name) +
      (seat.ai ? '（電腦）' : '') + '</div>' +
      (count != null ? '<div class="ct">剩 ' + count + ' 張</div>' : '') +
      '<div class="money' + (money < 0 ? ' neg' : '') + '">' + moneyText(money) + '</div></div>';
  }

  /* ---------- 遮蔽後的畫面資料（客人只拿到自己的手牌） ---------- */
  function viewFor(seatIdx) {
    var g = B2.game;
    var seats = B2.seats.map(function (s, i) {
      if (!s) return { name: '空位', avatar: 'cat', ai: true, connected: false, money: 0, count: 0, empty: true };
      return { name: s.name, avatar: s.avatar, ai: !!s.ai, connected: !!s.connected,
        cid: s.ai ? '' : s.clientId, auto: !s.ai && !!s.auto, ready: !s.ai && !!s.ready, rest: !s.ai && !!s.rest,
        money: s.money || 0, count: g ? g.hands[i].length : 0 };
    });
    return {
      no: B2.viewNo, phase: B2.phase, round: B2.round, roomName: B2.roomName, mySeat: seatIdx, draw: B2.drawing,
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
      lastTrick: g && !g.current && g.lastTrick ? { seat: g.lastTrick.seat,
        cards: g.lastTrick.combo.cards.slice(),
        detail: g.lastTrick.combo.detail || g.lastTrick.combo.label } : null,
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
      }),
      forceOk: B2.forceOk,
      hostId: B2.mode === 'host' ? BR.state.clientId : '',
      // 整桌備份：房主突然斷線，別人才能接手接著打。裡面有四家的牌，畫面上絕對不能顯示。
      snap: B2.mode === 'host' ? roomSnap() : null
    };
  }
  function specView(watch) {
    var v = viewFor(watch);
    v.spectator = true;
    return v;
  }
  function toGuest(clientId, obj, qos) {
    obj.epoch = B2.epoch;
    return BR.mqttPublish(BR.topicGuest(clientId), obj, qos);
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
    toGuest(clientId, { game: 'big2', type: 'b2-view',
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
        toGuest(msg.clientId,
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
    toGuest(clientId, { game: 'big2', type: 'b2-kicked' });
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
        tagFace(x) + '<div class="who">' + esc(x.name) +
        (x.cid === BR.state.clientId ? '（你）' : '') + '</div><div class="st">' + esc(st) + '</div>' +
        (B2.mode === 'host' && x.cid !== BR.state.clientId
          ? '<button class="b2-kick" data-b2-kick="' + esc(x.cid) + '">' +
            (B2.kickAsk === x.cid ? '確定？' : '請出去') + '</button>' : '') + '</div>';
    }).join('');
  }
  function renderSpecs() {
    if (!B2.active) return;
    var v = B2.view, room = B2.mode === 'host' || B2.mode === 'guest';
    $('b2-menu-specs').innerHTML = room ? (v ? '<div class="b2-spec-title">房主：' + (B2.mode === 'host' ? '我' : esc(hostNameOf(v))) + '</div>' : '') + specsHTML(v) : '';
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
      MJ.renameOldAI(data.seats); MJ.renameOldAI(data.lbSeats);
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
    B2.specs = []; setMyRole(false, true); stopDraw();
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
    B2.viewNo = Math.max(B2.viewNo || 0, B2.view && B2.view.no || 0) + 1; // 第幾版畫面：客人漏掉會自己來要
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
      hostName: BR.currentName('家人'), hostClientId: BR.state.clientId, createdAt: B2.roomCreatedAt || 0,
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
    clearReady();
    B2.hostNote = ''; stopHold();
    $('b2-settle').classList.add('hidden');
    B2.seats.forEach(function (s) { if (s) s.ready = false; });
    rotateNow(); // 排隊的上場、要休息的下來，剩下的空位電腦補
    fillAI();
    // 每一局開始都重新抓位（輸贏跟著人走）
    var drawn = B.drawSeats(B2.seats, B2.specs, BR.MJ.shuffleOrder(Math.random, 4));
    B2.seats = drawn.seats; B2.specs = drawn.specs;
    syncHostRole();
    B2.amounts = B.sanitizeAmounts(B2.pendingAmounts);
    B2.round++;
    // 雲端排行榜快照：座位身分以開局為準；id 固定重送不重複計分
    B2.lbSeats = B2.seats.map(function (s) {
      return { name: s.name, ai: !!s.ai, avatar: s.avatar };
    });
    B2.lbRoundId = (isIdiot() ? 'i2-' : 'b2-') + (B2.mode === 'host' && B2.token
      ? B2.token + (B2.epoch ? '-e' + B2.epoch : '') + '-r' + B2.round
      : 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    B2.game = B.createGame(B.deal(), { variant: isIdiot() ? 'idiot' : 'normal' });
    B2.phase = 'playing'; B2.settle = null;
    if (B2.mode === 'host') BR.syncVoiceScope(); // 開打了：語音只剩同房間
    B2.selected = {}; B2.hintIdx = -1; B2.lastTurnSeat = -1;
    B2.warnedOne = {};
    stopDraw();
    B2.drawing = true;
    B2.drawTimer = setTimeout(endDraw, DRAW_MS);
    refreshView(); render(); broadcast();
    soloSaveWrite(); // 抓完位由 endDraw 開打
  }
  function beginPlay() {
    toast('第 ' + B2.round + ' 局開始，' + B2.seats[B2.game.turn].name + ' 有梅花3，先出！');
    BR.sfx('b2-deal');
    scheduleAI();
  }
  /* ---------- 每局抓位：大家看完座位才開始打 ---------- */
  var DRAW_MS = 4000, DRAW_ROLL_MS = 1200;
  function stopDraw() { clearTimeout(B2.drawTimer); B2.drawTimer = null; B2.drawing = false; }
  function endDraw() { // 時間到，或房主／單人點一下畫面
    if (!B2.drawing) return;
    stopDraw();
    if (B2.mode === 'guest' || B2.phase !== 'playing' || !B2.game) return;
    refreshView(); render(); broadcast();
    beginPlay();
  }
  function hideDraw() {
    clearInterval(B2.drawRoll); clearTimeout(B2.drawHide); B2.drawRoll = B2.drawHide = null;
    $('b2-draw').classList.add('hidden');
  }
  function drawSeatsHTML(v, order) {
    var pos = v.spectator ? ['正在看・下方', '下家・右邊', '對家・上方', '上家・左邊']
      : ['你・下方', '下家・右邊', '對家・上方', '上家・左邊'];
    return [0, 1, 2, 3].map(function (rel) {
      var s = v.seats[(v.mySeat + order[rel]) % 4];
      return '<div class="b2-draw-seat p' + rel + '"><span class="pos">' + pos[rel] + '</span>' +
        '<span class="av">' + BR.avatarSVG(s.avatar, 54, s.name) + '</span>' +
        '<span class="nm">' + esc(s.name) + (s.ai ? '（電腦）' : '') + '</span></div>';
    }).join('');
  }
  // 每次更新畫面都會呼叫：抓位剛開始就播動畫，抓完就收掉
  function renderDraw(v) {
    var on = !!v && v.phase === 'playing' && !!v.draw;
    if (!on) { if (B2.drawAt) { B2.drawAt = 0; hideDraw(); } return; }
    if (B2.drawAt) return;
    B2.drawAt = Date.now();
    var box = $('b2-draw-seats'), msg = $('b2-draw-msg'), still = [0, 1, 2, 3];
    $('b2-draw-title').textContent = '抓位中…';
    msg.textContent = '看看誰坐哪裡';
    $('b2-draw-note').textContent = B2.mode === 'guest' ? '看完座位就自動開始' : '點一下畫面馬上開始，不點也會自動開始';
    box.classList.add('rolling');
    box.innerHTML = drawSeatsHTML(v, still);
    $('b2-draw').classList.remove('hidden');
    BR.sfx('b2-deal');
    B2.drawRoll = setInterval(function () {
      var cur = B2.view;
      if (!cur || !cur.draw) return;
      var done = Date.now() - B2.drawAt >= DRAW_ROLL_MS;
      box.innerHTML = drawSeatsHTML(cur, done ? still : BR.MJ.shuffleOrder(Math.random, 4));
      if (!done) return;
      clearInterval(B2.drawRoll); B2.drawRoll = null;
      box.classList.remove('rolling');
      $('b2-draw-title').textContent = '座位抓好了！';
      msg.textContent = cur.seats[cur.turn].name + ' 有梅花3，先出';
      BR.sfx('turn-mine');
    }, 110);
    // 房主剛好斷線、沒收到「抓完了」：自己收掉，不要一直蓋著
    if (B2.mode === 'guest') B2.drawHide = setTimeout(hideDraw, DRAW_MS + 5000);
  }
  /* 有人出完牌：牌桌先留 3 秒看最後一手，再出結算表；點牌桌可以馬上看 */
  var HOLD_MS = 3000;
  function holdTable() {
    clearTimeout(B2.holdTimer); B2.holdAt = Date.now(); B2.holdTimer = setTimeout(endHold, HOLD_MS);
  }
  function stopHold() { clearTimeout(B2.holdTimer); B2.holdTimer = null; }
  function endHold() {
    stopHold(); if (!B2.active || B2.phase !== 'settled') return;
    render(); showSettle();
  }
  function finishRound() {
    var g = B2.game;
    var st = B.settle(g.hands, g.winner, B2.amounts);
    B2.settle = {
      winner: g.winner, winnerGain: st.winnerGain, amounts: st.amounts,
      losers: st.losers.map(function (l) {
        return { seat: l.seat, cards: l.cards, count: l.count, score: l.score, top: l.top,
          extras: l.extras, base: l.base, tie: l.tie, tier: l.tier, pay: l.pay };
      })
    };
    B2.seats[g.winner].money = (B2.seats[g.winner].money || 0) + st.winnerGain;
    st.losers.forEach(function (l) {
      B2.seats[l.seat].money = (B2.seats[l.seat].money || 0) - l.pay;
    });
    B2.phase = 'settled';
    holdTable(); refreshView(); render(); broadcast();
    soloSaveWrite();
    BR.sfx(B2.spectator || g.winner === B2.mySeat ? 'b2-win' : 'b2-lose');
    showSettle();
    lbScoreBig2(st);
  }
  /* ---------- 大家都按「再來一局」才開始（房主裁判） ---------- */
  var FORCE_WAIT = 60000; // 第一個人按好後等 60 秒，還有人沒按就能先開始
  function clearReady() {
    clearTimeout(B2.readyTimer); B2.readyTimer = null;
    B2.forceOk = false; B2.myReady = false;
  }
  function setReady(seat, on) {
    var s = B2.seats[seat];
    if (B2.phase !== 'settled' || !s || s.ai || !!s.ready === !!on) return;
    s.ready = !!on;
    if (seat === B2.mySeat && !B2.spectator) B2.myReady = !!on;
    if (on && s.idle) { s.auto = false; s.idle = false; } // 因為太久沒按才被代打的，人回來了
    if (checkReady()) return;
    refreshView(); render(); broadcast();
  }
  /* 沒有人要等了就開始，傳回 true。byDrop=因為有人斷線才檢查：
     別人全都不見多半是我自己網路壞了，不能自動開始，等房主自己按 */
  function checkReady(byDrop) {
    if (B2.mode !== 'host' || B2.phase !== 'settled') return false;
    var any = B2.seats.some(function (s) { return s && !s.ai && s.connected && s.ready; });
    if (!any) {
      clearTimeout(B2.readyTimer); B2.readyTimer = null; B2.forceOk = false;
      return false;
    }
    if (!B.nextWaiting(B2.seats).length) {
      var others = B2.seats.concat(B2.specs).some(function (s) {
        return s && !s.ai && s.connected && s.clientId !== BR.state.clientId;
      });
      if (byDrop && !others) return false;
      startRound(); return true;
    }
    if (!B2.forceOk && !B2.readyTimer) B2.readyTimer = setTimeout(function () {
      B2.readyTimer = null;
      if (B2.mode !== 'host' || B2.phase !== 'settled') return;
      B2.forceOk = true;
      refreshView(); render(); broadcast();
    }, FORCE_WAIT);
    return false;
  }
  function forceStart(seat) { // 「不等了，先開始」：還沒按的人先由電腦代打
    if (B2.mode !== 'host' || B2.phase !== 'settled' || !B2.forceOk) return;
    if (!B2.seats[seat] || !B2.seats[seat].ready) return;
    B.nextWaiting(B2.seats).forEach(function (i) {
      B2.seats[i].auto = true; B2.seats[i].idle = true;
    });
    startRound();
  }
  /* ---------- 代打：暫時離開由電腦打，隨時可以接手（房主裁判） ---------- */
  function myAuto() {
    var v = B2.view;
    return !!(v && !v.spectator && v.phase !== 'lobby' && v.seats[v.mySeat] && v.seats[v.mySeat].auto);
  }
  function setSeatAuto(seat, on) { // 只有房主/單人會呼叫
    if (B2.phase === 'lobby' || !B2.seats[seat] || B2.seats[seat].ai) return;
    B2.seats[seat].auto = !!on; B2.seats[seat].idle = false;
    refreshView(); render(); broadcast(); soloSaveWrite();
    scheduleAI();
    if (checkReady()) return;
    if (B2.phase === 'settled') showSettle();
  }
  function showMyAuto(on) { if (B2.view && !B2.view.spectator && B2.view.seats[B2.view.mySeat]) { B2.view.seats[B2.view.mySeat].auto = on; render(); } }
  var wish = BR.autoWish(function (on) { BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-auto', clientId: BR.state.clientId, on: on }); }, showMyAuto); // 沒送到會補送（共用）
  function toggleAuto() {
    var v = B2.view;
    if (!v || v.phase === 'lobby') { toast('開始遊戲後才能代打喔'); return; }
    if (v.spectator) { toast('觀戰中不能代打喔'); return; }
    BR.ensureAudio(true); BR.sfx('click');
    var on = !myAuto();
    B2.selected = {}; B2.hintIdx = -1;
    if (B2.mode === 'guest') {
      var sent = wish.set(on, !on); showMyAuto(on); // 先顯示，房主的畫面資料隨後確認
      if (!sent) return;
    } else setSeatAuto(B2.mySeat, on);
    toast(on ? '代打開啟，電腦幫你打；回來按「換我打」接手' : '取消代打，換你自己打了');
  }
  /* 雲端排行榜（20261221-67）：一局計分，房主/單人寫入。
     贏家 +15、小頭 +5、中頭 0、大頭 -10；真人 >=2 進真人榜，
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
    if (B2.drawing) return { ok: false, error: '抓位中，等一下就開始' };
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
    if (B2.drawing) return { ok: false, error: '抓位中，等一下就開始' };
    var r = B.applyPass(B2.game, seat);
    if (!r.ok) return r;
    BR.sfx('b2-pass');
    afterAction();
    return r;
  }
  function scheduleAI() {
    clearTimeout(B2.aiTimer);
    if (B2.mode === 'guest' || B2.phase !== 'playing' || B2.drawing || !B2.game || B2.game.finished) return;
    var seat = B2.game.turn, s = B2.seats[seat];
    if (!s) return;
    var aiPlays = s.ai || !s.connected || s.auto;
    if (!aiPlays) return;
    var sig = B2.round + ':' + seat + ':' + B2.game.history.flat().length;
    var brain = B.aiThinker(B.aiObserve(B2.game, seat), 24); // 兩種大老二都會先試打
    var due = Date.now() + 900 + Math.random() * 500;
    B2.aiTimer = setTimeout(function tick() {
      if (!B2.active || B2.phase !== 'playing' || !B2.game || B2.game.finished) return;
      if (B2.game.turn !== seat) return;
      if (sig !== B2.round + ':' + seat + ':' + B2.game.history.flat().length) return;
      if (Date.now() < due) { // 趁停頓時想，一次只想一下下，畫面才不會卡
        var until = Date.now() + 10, more = true;
        while (more && Date.now() < until) more = brain.step();
        B2.aiTimer = setTimeout(tick, more ? 6 : Math.max(0, due - Date.now()));
        return;
      }
      var g = B2.game;
      var choice = brain.best();
      if (choice && choice.connect) doPlay(seat, choice.connect.added, true);
      else if (choice) doPlay(seat, choice.cards); else doPass(seat);
    }, 30);
  }

  /* ---------- 進入/離開 ---------- */
  function enterScreen() {
    B2.active = true;
    BR.state.big2Active = true;
    BR.showScreen('big2'); window.PokerCards.preload(); // 先抓好牌面，發牌才不會慢慢冒出來
    BR.updateVoiceUI();
    render();
  }
  function startSingle(variant) {
    B2.variant = normVariant(variant);
    // 有未打完的續玩存檔卻開新場＝放棄上一局（-73）：警告後扣 10 分
    var save = soloSaveLoad();
    if (save && save.phase === 'playing' && save.lbSeats &&
        save.lbSeats.length === 4 && BR.confirmLeavePenalty) {
      BR.confirmLeavePenalty(
        '上一局還沒打完，開始新的一場等於放棄上一局，會扣排行榜積分 10 分喔。想繼續打上一局請按「繼續上一局」。',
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
        }, lbGameKey());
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
    B2.mode = 'host'; B2.token = BR.newRoom(m.name).token; B2.roomCreatedAt = Date.now();
    B2.roomName = roomName || (m.name + '的房間'); B2.mySeat = 0;
    B2.specs = []; B2.wantSeq = 0; setMyRole(false, true); resetHostInfo();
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
    BR.waitingRoomVoice();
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
    B2.specs = []; B2.lbSeats = null; setMyRole(!!spectate, true); resetHostInfo();
    var askedAt = Date.now();
    B2.lastCurrentSig = undefined; // 剛加入/回座位不重播別人之前的接牌大字
    B2.chat = []; B2.chatUnread = 0; B2.lastHostSeen = askedAt - 4000; // 進不去時早一點檢查是不是自己聽不見
    BR.state.token = B2.token; BR.state.roomName = B2.roomName;
    enterScreen();
    BR.mqttConnect();
    BR.waitingRoomVoice();
    BR.ensureSubscriptions();
    sendJoin();
    clearInterval(B2.joinTimer);
    B2.joinTimer = setInterval(function () {
      if (B2.mode === 'guest' && !B2.view) {
        if (guestEar.bad()) askedAt = Date.now(); // 是我聽不見，修好再算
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
      type: B2.spectator ? 'b2-spectate' : 'b2-join', canSpec: true, canHost: true,
      clientId: m.clientId, name: m.name, avatar: m.avatar });
  }
  /* 按離開（-73）：這一局進行中先警告扣 10 分，確認才扣分離開；
     等待房間/結算後直接離開不扣。房主中途離開也扣。 */
  function big2LeavePenaltyInfo() {
    if (B2.spectator) return null; // 觀戰隨時可以走
    if (B2.mode === 'guest' && B2.hostGoneAt) return null; // 被不見的房主卡住，離開不扣分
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
      '這一局還沒打完，中途離開會扣排行榜積分 10 分喔。只是休息一下的話，把畫面滑掉就好，單人回來可以繼續打。',
      function (yes) {
        if (!yes) return;
        if (!big2LeavePenaltyInfo()) { leaveToHall(); return; } // 詢問的時候打完了，或房主不見了
        if (BR.lbSubmitLeave) BR.lbSubmitLeave(info);
        if (B2.mode === 'single') soloSaveClear();
        leaveToHall('中途離開，排行榜扣 10 分');
      }, lbGameKey());
  }
  function leaveToHall(msg) {
    clearTimeout(B2.aiTimer); clearReady(); clearInterval(B2.pingTimer);
    clearInterval(B2.joinTimer); clearInterval(B2.watchdog); stopAway();
    stopDraw(); renderDraw(null);
    if (B2.mode === 'host') {
      if (!handOff()) { // 離開會交給別人；沒人能接才關房間
        guestIds().forEach(function (id) {
          toGuest(id, { game: 'big2', type: 'b2-closed' });
        });
        BR.publishHallRoomClosed();
      }
    } else if (B2.mode === 'guest') {
      BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-leave', clientId: BR.state.clientId });
    }
    B2.spectator = false; B2.specs = []; BR.state.spectator = false;
    if (BR.state.hallJoined) BR.switchVoiceScope('hall');
    else { BR.stopVoice(true); BR.state.voice.scope = 'hall'; }
    var wasOnline = B2.mode === 'host' || B2.mode === 'guest';
    wish.clear(); B2.active = false; B2.mode = null; B2.game = null; B2.view = null; B2.phase = 'lobby';
    BR.state.big2Active = false;
    BR.state.token = null; BR.state.roomName = '';
    hideOverlays();
    BR.ensureSubscriptions();
    BR.setHallView(hallViewOf(), wasOnline); // 連線離開回房間清單，單人回第一頁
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
      sendPing();
    }, 4000);
    startAway();
  }
  function sendPing() { // 順便帶「按好了沒」，漏掉的會自動補上；bg=我切到桌面了
    BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-ping', clientId: BR.state.clientId,
      ready: B2.view ? B2.myReady : undefined, round: B2.round, bg: document.hidden || undefined }, 0);
  }
  /* ---------- 房主不見了：時間、輪到誰、框都跟其他遊戲共用（app.js 的 heirWatch、boxOwner）。等待房間、打牌中、結算都一樣 ---------- */
  var HOST_HINT_MS = 9000, HOST_LOST_MS = 15000, heirs = BR.heirWatch(), box = BR.boxOwner();
  function stopAway() {
    clearInterval(B2.awayTimer); B2.awayTimer = null; B2.hostGoneAt = 0; box.reset(); heirs.clear();
  }
  function startAway() { clearInterval(B2.awayTimer); B2.awayTickAt = Date.now(); B2.hostGoneAt = 0; B2.awayTimer = setInterval(awayTick, 1000); }
  /* 我聽不見房間（app.js 的 roomEar，共用）：自己修，修好後補拿畫面，不怪別人 */
  var hostEar = BR.roomEar(heardAgain), guestEar = BR.roomEar(askView);
  function heardAgain() { var now = Date.now(); Object.keys(B2.guestLastSeen).forEach(function (id) { if (now - B2.guestLastSeen[id] < 300000) B2.guestLastSeen[id] = now; }); }
  function askView() { B2.askAt = Date.now(); BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-sync', clientId: BR.state.clientId }); }
  function pong(id) { toGuest(id, { game: 'big2', type: 'b2-pong', no: B2.viewNo }, 0); }
  function awayTick() {
    if (B2.active && B2.view && B2.view.phase === 'playing' && B2.view.turn !== B2.view.mySeat) renderStatus();
    var now = Date.now(), slept = now - B2.awayTickAt > 5000;
    B2.awayTickAt = now;
    var up = BR.state.mqtt && BR.state.mqtt.connected, leave = function () { leaveToHall(); };
    if (B2.mode === 'host') {
      if (!box.meLost(now, B2.seats.concat(B2.specs).some(function (s) { return s && !s.ai && !s.left && s.connected && s.clientId !== BR.state.clientId; }), hostEar, leave)) box.set(null);
      return;
    }
    if (B2.mode === 'guest') {
      if (slept || !up || document.hidden) guestEar.reset();
      else if (now - B2.lastHostSeen > 5000 && now - (B2.echoAskAt || 0) > 1900) { // 寄一封給自己：收得到才證明是房主不在，不是自己的網路壞了
        B2.echoAskAt = now; guestEar.ask(now, function () { BR.mqttPublish(BR.topicGuest(BR.state.clientId), { game: 'big2', type: 'b2-echo' }, 0); });
      }
    }
    if (B2.mode !== 'guest' || !B2.view) { B2.hostGoneAt = 0; box.set(null); return; }
    var mine = !slept && box.meLost(now, true, guestEar, leave);
    // 自己在背景、剛醒來或自己斷線：不能怪房主，重新計時
    if (slept || !up || document.hidden) {
      B2.lastHostSeen = now; B2.hostGoneAt = 0; if (!mine) box.set(null); return;
    }
    var silent = now - B2.lastHostSeen, snap = B2.view.snap;
    B2.hostGoneAt = silent > HOST_HINT_MS && now - B2.echoAt < 6000 ? B2.lastHostSeen : 0;
    if (!B2.hostGoneAt || silent <= HOST_LOST_MS || !snap) { heirs.calm(); if (!mine) box.set(null); return; }
    box.keep();
    if (heirs.tick({ quiet: silent, order: heirsOf(snap), host: { id: snap.hostId, name: hostNameOf(B2.view) }, leave: leave,
      seats: snap.seats.concat(snap.specs).filter(function (s) { return s && !s.ai && !s.left; }).map(function (s) { return { id: s.clientId, name: s.name, on: s.connected }; }),
      say: function () { BR.mqttPublish(BR.topicGuest('all'), { game: 'big2', type: 'b2-here', id: BR.state.clientId }, 0); } })) becomeHost(snap, B2.epoch + 1, false);
  }
  /* ---------- 換房主 ---------- */
  function resetHostInfo() {
    B2.epoch = 0; B2.canHost = {}; B2.lastTick = 0; B2.echoAt = 0;
    B2.hostNote = ''; B2.selfHiddenAt = 0; hostEar.reset(); guestEar.reset(); clearReady(); stopAway();
  }
  function roomSnap() {
    var able = Object.assign({}, B2.canHost);
    able[BR.state.clientId] = true;
    return JSON.parse(JSON.stringify({ hostId: BR.state.clientId, seats: B2.seats, specs: B2.specs,
      wantSeq: B2.wantSeq, game: B2.game, settle: B2.settle, amounts: B2.amounts,
      pendingAmounts: B2.pendingAmounts, round: B2.round, roomName: B2.roomName,
      variant: B2.variant, lbSeats: B2.lbSeats || null, lbRoundId: B2.lbRoundId || null,
      phase: B2.phase, canHost: able }));
  }
  function heirsOf(snap) {
    return B.heirOrder(snap.seats, snap.specs, snap.hostId, snap.canHost);
  }
  function handOff() { // 房主要離開：交給下一位，成功交出去回傳 true
    var snap = roomSnap(), all = heirsOf(snap), now = Date.now();
    var heir = all.filter(function (id) { return now - (B2.guestLastSeen[id] || 0) < 10000; })[0] || (box.lostAt() ? all[0] : ''); // 要最近還有聲音的人；我自己斷線時分不出來，就給第一個
    if (!heir) return false;
    BR.mqttPublish(BR.topicGuest(heir), { game: 'big2', type: 'b2-handoff',
      epoch: B2.epoch + 1, snap: snap });
    return true;
  }
  function becomeHost(snap, epoch, left) {
    var id = BR.state.clientId, now = Date.now(), oldName = '', myWish = wish.take();
    function mine(x) { return x && x.clientId === id; }
    if (!snap || !(snap.seats.some(mine) || snap.specs.some(mine))) return;
    var phase = snap.phase || 'settled', quiet = {}; // quiet：房主不見時也一直沒聲音的人，馬上由電腦代打，不用再等一次
    if (!left) snap.seats.concat(snap.specs).forEach(function (s) { if (s && !s.ai && s.clientId !== id && !heirs.fresh(s.clientId, now)) quiet[s.clientId] = 1; });
    clearInterval(B2.pingTimer); clearInterval(B2.joinTimer); clearTimeout(B2.aiTimer);
    stopAway(); stopDraw(); // 抓位抓到一半換房主：座位照舊，直接開始
    B2.mode = 'host'; B2.epoch = epoch;
    clearTimeout(B2.readyTimer); B2.readyTimer = null; B2.forceOk = !!(B2.view && B2.view.forceOk);
    B2.seats = snap.seats; B2.specs = snap.specs; B2.wantSeq = snap.wantSeq || 0;
    B2.game = snap.game; B2.settle = snap.settle; B2.round = snap.round; B2.phase = phase;
    B2.selfHiddenAt = document.hidden ? now : 0;
    B2.amounts = B.sanitizeAmounts(snap.amounts);
    B2.pendingAmounts = B.sanitizeAmounts(snap.pendingAmounts);
    B2.roomName = snap.roomName; B2.variant = normVariant(snap.variant);
    B2.lbSeats = snap.lbSeats; B2.lbRoundId = snap.lbRoundId || B2.lbRoundId; // 同一局同一個編號，不會重複計分
    B2.canHost = snap.canHost || {};
    B2.guestLastSeen = {};
    B2.seats.concat(B2.specs).forEach(function (s) {
      if (!s || s.ai) return;
      B2.guestLastSeen[s.clientId] = quiet[s.clientId] ? now - 15000 : now; if (quiet[s.clientId]) s.connected = false;
      if (s.clientId === id) { if (myWish !== null) s.auto = myWish; s.connected = true; s.left = false; s.ready = phase === 'settled' && B2.myReady; }
      if (s.clientId === snap.hostId) {
        oldName = s.name; s.connected = false; s.auto = false; s.left = left;
      }
    });
    if (left) B2.specs = B2.specs.filter(function (x) { return x.clientId !== snap.hostId; });
    if (left && phase === 'lobby') { // 還沒開打就離開：位子空出來
      B2.seats = B2.seats.map(function (s) { return s && s.clientId === snap.hostId ? null : s; });
      B2.seats = B.rotateSeats(markGone(), B2.specs).seats;
    }
    syncHostRole();
    B2.hostNote = (oldName || '房主') + (left ? ' 離開了' : ' 斷線了') + '，現在換你當房主';
    BR.ensureSubscriptions();
    startWatchdog();
    refreshView(); render(); broadcast(); claimHost();
    BR.publishHallPresence();
    toast(B2.hostNote + (phase === 'playing' ? '，牌局繼續' : ''));
    if (phase === 'settled') { showSettle(); checkReady(); return; }
    B2.hostNote = '';
    if (phase !== 'playing') return;
    if (B2.game.finished) finishRound(); // 剛好出完最後一張就斷線：補結算
    else scheduleAI();
  }
  function claimHost() { // 告訴可能還活著的另一位房主：我是第幾任
    if (B2.mode === 'host') BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-host',
      clientId: BR.state.clientId, epoch: B2.epoch }, 0);
  }
  function onOtherHost(msg) {
    if (msg.clientId === BR.state.clientId) { hostEar.heard(); return; }
    var e = msg.epoch || 0;
    if (e < B2.epoch || (e === B2.epoch && msg.clientId > BR.state.clientId)) { claimHost(); return; }
    // 我斷線時已經有人接手：退回一般玩家，重新加入
    var boss = B2.seats.concat(B2.specs).filter(function (s) { return s && s.clientId === msg.clientId; })[0];
    clearTimeout(B2.aiTimer); clearReady(); clearInterval(B2.watchdog); stopDraw();
    hideOverlays();
    joinRoom({ roomId: B2.token, name: B2.roomName, variant: B2.variant, amounts: B2.amounts },
      B2.spectator);
    B2.epoch = e;
    toast('你剛剛斷線了，現在換 ' + (boss ? boss.name : '家人') + ' 當房主');
  }
  function hostNameOf(v) {
    var h = v.seats.concat(v.specs).filter(function (x) { return x.cid && x.cid === v.hostId; })[0];
    return h ? h.name : '家人';
  }
  /* 「再來一局」：每個在打牌的人都能按；房主自己觀戰時，沒有別人能按才由他按 */
  function canAskNext() {
    if (!B2.spectator) return true;
    return B2.mode === 'host' && !B2.seats.some(function (s) {
      return s && !s.ai && s.connected && !s.auto;
    });
  }
  function askNext() {
    if (!canAskNext()) return;
    // 單人，或房主在觀戰而桌上沒有家人：直接開始
    if (B2.mode !== 'guest' && (B2.mode !== 'host' || B2.spectator)) { startRound(); return; }
    if (B2.mode === 'host') {
      if (B2.myReady && checkReady()) return; // 已經沒有人要等了
      setReady(B2.mySeat, !B2.myReady); return;
    }
    B2.myReady = !B2.myReady;
    BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-ready',
      clientId: BR.state.clientId, on: B2.myReady, round: B2.round });
    showSettle();
  }
  function askForce() {
    if (B2.mode === 'host') { forceStart(B2.mySeat); return; }
    BR.mqttPublish(BR.topicToHost(), { game: 'big2', type: 'b2-force',
      clientId: BR.state.clientId, round: B2.round });
  }
  /* 我自己按了沒以手機上的為準（房主的畫面資料會慢一點點） */
  function settleSeats() {
    return B2.view.seats.map(function (s, i) {
      return !B2.spectator && i === B2.mySeat ? Object.assign({}, s, { ready: B2.myReady }) : s;
    });
  }
  function settleNote() {
    if (B2.mode !== 'guest' && B2.mode !== 'host') return '';
    var seats = settleSeats(), waits = B.nextWaiting(seats);
    var names = waits.map(function (i) { return seats[i].name; }).join('、');
    var me = !B2.spectator && waits.indexOf(B2.mySeat) >= 0;
    var line = B2.spectator && canAskNext() ? ''
      : !waits.length ? (B2.myReady && B2.mode === 'guest' ? '馬上開始下一局…' : '按「再來一局」就開始')
      : !me || B2.spectator ? '還在等：' + names
      : waits.length === 1 && seats.some(function (s) { return s.ready; }) ? '大家都好了，只等你按「再來一局」'
      : '大家都按「再來一局」才會開始';
    return (B2.hostNote ? B2.hostNote + '\n' : '') + line;
  }

  /* 房主自己跳回桌面、但手機還在跑：15 秒後自己的牌也由電腦代打，回來就換回來 */
  function checkSelfHidden(now) {
    var seat = seatOfClient(BR.state.clientId), s = B2.seats[seat];
    if (!s || B2.phase === 'lobby') return false;
    var on = !(B2.selfHiddenAt && now - B2.selfHiddenAt > 14000);
    if (s.connected === on) return false;
    s.connected = on; return true;
  }
  function startWatchdog() {
    clearInterval(B2.watchdog); startAway();
    B2.watchdog = setInterval(function () {
      if (B2.mode !== 'host') return;
      var now = Date.now(), slept = B2.lastTick && now - B2.lastTick > 9000;
      B2.lastTick = now;
      var cut = slept || !BR.state.mqtt || !BR.state.mqtt.connected;
      if (cut) { hostEar.reset(); claimHost(); } else if (hostEar.ask(now, claimHost)) { heardAgain(); return; } // 收得到自己報的名才算聽得見
      if (cut) {
        // 是我自己斷線或手機剛醒來，不能當成別人離開：重新計時
        Object.keys(B2.guestLastSeen).forEach(function (id) {
          if (now - B2.guestLastSeen[id] < 300000 || slept) B2.guestLastSeen[id] = now;
        });
        return;
      }
      var changed = checkSelfHidden(now);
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
      if (changed) { refreshView(); render(); broadcast(); scheduleAI(); checkReady(true); }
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
    else if (B2.mode === 'guest' && msg.type === 'b2-here') heirs.hear(msg.id);
    else if (B2.mode === 'guest' && topic === BR.topicGuest(BR.state.clientId)) guestOnMessage(msg);
  }
  function hostOnMessage(msg) {
    if (msg.type === 'b2-host') { onOtherHost(msg); return; }
    if (msg.canHost) B2.canHost[msg.clientId] = true;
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
          toGuest(msg.clientId,
            { game: 'big2', type: 'b2-reject', reason: '房間滿了（最多4個人）' });
          return;
        }
        seat = empty;
        B2.seats[seat] = { clientId: msg.clientId, name: String(msg.name || '家人').slice(0, 12),
          avatar: msg.avatar || 'cat', ai: false, connected: true, money: 0 };
        toast(B2.seats[seat].name + ' 加入房間了');
        BR.sfx('chat');
      } else {
        toGuest(msg.clientId,
          { game: 'big2', type: 'b2-reject', reason: '遊戲已經開始了，等下一局再加入' });
        return;
      }
      B2.guestLastSeen[msg.clientId] = Date.now();
      refreshView(); render(); broadcast();
      toGuest(msg.clientId,
        { game: 'big2', type: 'b2-view', view: viewFor(seat) });
      scheduleAI();
      return;
    }
    if (seat < 0 && !sp) return;
    if (msg.type === 'b2-ping' && msg.bg) { // 他跳回桌面了：有回應但不算在場，14 秒後電腦代打
      pong(msg.clientId);
      return;
    }
    B2.guestLastSeen[msg.clientId] = Date.now();
    if (msg.type === 'b2-sync') { sendView(msg.clientId); return; }
    if (msg.type === 'b2-role') { roleRequest(msg.clientId, !!msg.on); return; }
    if (seat < 0) { specMessage(sp, msg); return; }
    if (msg.type === 'b2-ping') {
      if (B2.phase === 'settled' && msg.round === B2.round && typeof msg.ready === 'boolean')
        setReady(seat, msg.ready);
      if (!B2.seats[seat].connected) {
        B2.seats[seat].connected = true;
        refreshView(); render(); broadcast();
      }
      pong(msg.clientId);
    } else if (msg.type === 'b2-play') {
      if (B2.phase === 'playing' && B2.game.turn === seat) doPlay(seat, msg.cards || []);
      else toGuest(msg.clientId,
        { game: 'big2', type: 'b2-view', view: viewFor(seat) });
    } else if (msg.type === 'b2-connect') { // 白癡大老二：客人接牌
      var cr = B2.phase === 'playing' && B2.game.turn === seat
        ? doPlay(seat, msg.cards || [], true) : null;
      if (!cr || !cr.ok) toGuest(msg.clientId,
        { game: 'big2', type: 'b2-view', view: viewFor(seat) });
    } else if (msg.type === 'b2-pass') {
      if (B2.phase === 'playing' && B2.game.turn === seat) doPass(seat);
    } else if (msg.type === 'b2-ready') { // 按「再來一局」／取消；局數不對＝已經開過了
      if (msg.round === B2.round) setReady(seat, !!msg.on);
    } else if (msg.type === 'b2-force') {
      if (msg.round === B2.round) forceStart(seat);
    } else if (msg.type === 'b2-auto') { // 客人開關代打
      if (!!B2.seats[seat].auto === !!msg.on && !B2.seats[seat].idle) sendView(msg.clientId); // 補送的：已經是了，回他一聲就好
      else setSeatAuto(seat, !!msg.on);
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
      refreshView(); render(); broadcast(); scheduleAI(); checkReady();
    }
  }
  function specMessage(sp, msg) { // 觀戰者傳來的：不能出牌
    if (msg.type === 'b2-ping') {
      if (!sp.connected) { sp.connected = true; refreshView(); render(); broadcast(); }
      pong(sp.clientId);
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
    guestEar.heard();
    if (msg.type === 'b2-echo') { B2.echoAt = Date.now(); return; }
    if ((msg.epoch || 0) < B2.epoch) return; // 已經換人當房主，舊房主的話不算
    if (msg.type === 'b2-handoff') { becomeHost(msg.snap, msg.epoch, true); return; }
    var newHost = (msg.epoch || 0) > B2.epoch;
    B2.epoch = msg.epoch || 0;
    B2.lastHostSeen = Date.now();
    if (msg.type === 'b2-view' && msg.view) {
      var wasPhase = B2.phase, firstView = !B2.view, wasDraw = !!(B2.view && B2.view.draw);
      if (!Array.isArray(msg.view.specs)) msg.view.specs = []; // 房主是舊版
      B2.view = msg.view; var mySt = !msg.view.spectator && msg.view.phase !== 'lobby' && msg.view.seats[msg.view.mySeat]; if (mySt) mySt.auto = wish.seen(!!mySt.auto);
      setMyRole(!!msg.view.spectator, firstView);
      if (firstView && msg.view.spectator) toast('進來觀戰了，點頭像換看誰，請不要報牌喔');
      B2.variant = normVariant(msg.view.variant || B2.variant);
      var newAmounts = B.sanitizeAmounts(msg.view.amounts);
      var newPending = B.sanitizeAmounts(msg.view.pendingAmounts || msg.view.amounts);
      var pendingChanged = !sameAmounts(newPending, B2.pendingAmounts);
      B2.amounts = newAmounts; B2.pendingAmounts = newPending;
      B2.mySeat = msg.view.mySeat;
      B2.phase = msg.view.phase; BR.syncVoiceScope();
      if (msg.view.round !== B2.round) B2.myReady = false; // 背景太久，整局都錯過了
      B2.round = msg.view.round;
      B2.roomName = msg.view.roomName;
      if (firstView && !msg.view.spectator && msg.view.phase === 'settled') // 斷線回來，接回自己按過的
        B2.myReady = !!msg.view.seats[msg.view.mySeat].ready;
      // 清掉已經不在手牌的選取
      Object.keys(B2.selected).forEach(function (id) {
        if (msg.view.hand.indexOf(Number(id)) < 0) delete B2.selected[id];
      });
      // 房主開下一局：客人的結算表自動收掉，不然會一直蓋住牌桌
      if (B2.phase !== 'settled') {
        stopHold(); $('b2-settle').classList.add('hidden');
        B2.myReady = false; B2.hostNote = '';
      }
      if (newHost && !firstView) {
        B2.hostNote = '現在換 ' + hostNameOf(msg.view) + ' 當房主';
        toast(B2.hostNote);
      }
      render();
      var curSig = msg.view.current ? msg.view.currentSeat + ':' + msg.view.current.cards.join(',') : '';
      if (msg.view.draw) B2.warnedOne = {}; // 抓位中：聲音由抓位畫面播
      else if (B2.phase === 'playing' && (wasPhase !== 'playing' || wasDraw)) { B2.warnedOne = {}; BR.sfx('b2-deal'); }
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
        if (wasPhase === 'playing' && !firstView) { holdTable(); render(); } else showSettle();
        // 房主剛寫入排行榜，客人延遲抓最新榜檢查升階
        if (BR.lbFetch) {
          setTimeout(function () { BR.lbFetch(true); }, 1500);
          setTimeout(function () { BR.lbFetch(true); }, 5000);
        }
      }
      if (!B2.spectator && B2.phase === 'playing' && !msg.view.draw && B2.view.turn === B2.mySeat &&
          B2.lastTurnSeat !== B2.mySeat && !myAuto()) BR.sfx('turn-mine');
      B2.lastTurnSeat = msg.view.draw ? -1 : B2.view.turn;
      if (B2.phase === 'settled' && wasPhase === 'settled' && newHost) showSettle();
    } else if (msg.type === 'b2-pong') {
      if (msg.no && B2.view && B2.view.no !== msg.no && Date.now() - (B2.askAt || 0) > 3000) askView(); // 漏了一版畫面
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
      toGuest(id, { game: 'big2', type: 'b2-chat', chat: chat });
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
    if (!v.current && v.lastTrick && v.phase === 'playing') // 大家都不要：三家的「不要」留著
      return [0, 1, 2, 3].reduce(function (o, s) { if (s !== v.lastTrick.seat) o[s] = true; return o; }, {});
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
  /* 自己頭像旁那一列：大字＝輪到誰，小字＝要做什麼、剩幾張、輸贏。
     放在牌桌外面，不可以蓋到棄牌。 */
  function statusHTML(v) {
    var msg = B2.statusMsg ? '<div class="msg">' + esc(B2.statusMsg) + '</div>' : '';
    if (!v || v.phase === 'lobby') return msg || '<div class="msg">等家人加入，房主按「開始遊戲」</div>';
    if (v.phase === 'settled')
      return msg || (B2.holdTimer ? '<div class="big">這局結束！</div><div class="sm">點一下牌桌看結算</div>'
        : '<div class="big"><span>' + esc(v.seats[v.winner].name) + '</span> 出完牌了！</div>');
    if (myAuto())
      return '<div class="sm">' + esc(B2.statusMsg || '電腦幫你打牌中') + '</div>' +
        '<button class="b2-takeover">代打中・換我打</button>';
    if (msg) return msg;
    var me = v.seats[v.mySeat];
    var turnBig = '<div class="big"><span>輪到 ' + esc(v.seats[v.turn].name) + '</span>' +
      (isProxied(v.seats[v.turn]) ? '<small>（電腦代打）</small>'
        : v.turn !== v.mySeat && BR.thinkSecs ? '<small>' + (BR.paceThink ? BR.paceThink() : '思考中') + '…已等 ' + BR.thinkSecs('big2/' + v.round + '/' + v.turn + '/' + (v.current ? v.current.cards.join(',') : '-')) + ' 秒</small>' : '') + '</div>';
    var info = '剩' + me.count + '張 <span class="money">' + moneyText(me.money) + '</span>';
    if (v.spectator)
      return turnBig + '<div class="sm">正在看 ' + esc(me.name) +
        (isProxied(me) ? '（代打）' : '') + '・' + info + '</div>';
    if (v.turn !== v.mySeat)
      return turnBig + '<div class="sm">你' + info + '</div>';
    var combo = v.current ? esc(v.current.detail || v.current.label) : '';
    var todo = !v.current ? (v.firstPlay ? '第一手要帶梅花3'
        : v.lastTrick ? '大家都過，隨便出' : '換你領出')
      : viewCanConnect(v) ? '可接' + combo + '或壓過' : '要大過' + combo;
    return '<div class="big">👉 輪到你了！</div><div class="sm">' + todo + '・' + info + '</div>';
  }
  function renderStatus(warn) {
    if (BR.seatWatch && B2.view) BR.seatWatch(B2.view.seats.map(function (x) { return { id: x.cid, name: x.name, on: !x.ai && !!x.connected && !x.empty }; }));
    var el = $('b2-status'), v = B2.view;
    if (!el || !v) return;
    var myTurn = v.phase === 'playing' && v.turn === v.mySeat;
    el.innerHTML = statusHTML(v);
    el.classList.toggle('mine', myTurn && !v.spectator && !myAuto());
    el.classList.toggle('warn', !!warn);
    $('b2-me-row').classList.toggle('turn', myTurn);
  }
  function selectedIds() {
    return Object.keys(B2.selected).map(Number).sort(function (a, b) { return a - b; });
  }
  function render() {
    if (!B2.active) return;
    // 結算表開著時跟著更新「還在等誰」
    if (B2.view && B2.view.phase === 'settled' && !$('b2-settle').classList.contains('hidden')) showSettle();
    var v = B2.view;
    var titleEl = $('b2-title');
    if (titleEl) titleEl.textContent = isIdiot() ? '🤪 白癡大老二' : '♠ 歡樂大老二';
    $('big2').classList.toggle('b2-idiot', isIdiot());
    $('big2').classList.toggle('b2-spec', B2.spectator);
    var wl = $('b2-watch-label'), ws = B2.spectator && B2.view && B2.view.phase !== 'lobby' && B2.view.seats[B2.view.mySeat];
    wl.classList.toggle('hidden', !ws); // 觀戰：手牌正上方大字標示正在看誰
    if (ws) wl.innerHTML = BR.avatarSVG(ws.avatar, 34) + '<span><small>正在看</small><b>' + esc(ws.name) + '</b>的牌</span>';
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
    renderDraw(v);
    var inLobby = !v || v.phase === 'lobby';
    $('b2-lobby').classList.toggle('hidden', !inLobby);
    $('b2-game').classList.toggle('hidden', inLobby);
    if (!inLobby && B2.hallChatOpen) BR.closeHallChat(); // 開打了，大廳聊天收起來
    B2.hallChatOpen = inLobby;
    if (inLobby) { renderSpecs(); if (!v) renderLobby(); return; }
    // 三家座位：右=下家、上=對家、左=上家
    var passes = passSeats(v);
    [[1, 'b2-seat-right'], [2, 'b2-seat-top'], [3, 'b2-seat-left']].forEach(function (pair) {
      var seat = relSeat(pair[0]), s = v.seats[seat], el = $(pair[1]);
      var backs = '';
      var n = Math.min(s.count, 13);
      for (var i = 0; i < n; i++) backs += '<div class="b2-back"></div>';
      el.className = 'b2-seat ' + pair[1] + (v.turn === seat && v.phase === 'playing' ? ' turn' : '') +
        (passes[seat] ? ' passed' : '') + (isProxied(s) || isKing(s.cid) ? ' tagged' : '');
      el.dataset.seat = seat;
      // 「不要」貼在頭像下緣，不佔牌桌中間棄牌的位置
      el.innerHTML = tagFace(s, seat,
        (passes[seat] ? '<div class="b2-pass">我過</div>' : '')) +
        plateHTML(s, s.count) + '<div class="b2-backs">' + backs + '</div>';
    });
    // 中央最後一手
    var center = $('b2-center');
    var hold = v.phase === 'settled' && !!B2.holdTimer && !!v.current;
    center.classList.toggle('b2-ending', hold);
    if (hold) {
      // 有人出完牌：最後一手留在桌上，贏家名字放大
      var cn2 = v.current.connect;
      center.innerHTML = '<div class="who" id="b2-finish">🎉 ' + esc(v.seats[v.winner].name) + ' 出完牌了！</div><div class="cards">' +
        v.current.cards.map(function (id) {
          return cardHTML(id, 'b2-center-card' + (cn2 && cn2.added.indexOf(id) < 0 ? ' b2-base' : ' b2-added'));
        }).join('') + '</div><div class="b2-sellabel">最後一手：' + esc(v.current.detail || v.current.label) + '</div>';
    } else if (v.current && v.current.connect) {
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
    } else if (v.lastTrick && v.phase === 'playing') {
      // 大家都不要、還沒重新出牌：上一手留在桌上（變淡），免得突然不見
      center.innerHTML = '<div class="who">上一輪：' + esc(v.seats[v.lastTrick.seat].name) + ' 出的 ' +
        esc(v.lastTrick.detail) + '</div><div class="cards">' + v.lastTrick.cards.map(function (id) {
          return cardHTML(id, 'b2-center-card b2-old');
        }).join('') + '</div>';
    } else {
      center.innerHTML = '<div class="who">' + (v.phase === 'playing'
        ? esc(v.seats[v.turn].name) + ' 領出中 <small>（點這裡看打過的牌）</small>' : '') + '</div>';
    }
    renderStatus();
    // 自己的頭像（名字、剩幾張、輸贏寫在旁邊的 b2-status）
    $('b2-me-plate').innerHTML = tagFace(v.seats[v.mySeat], v.mySeat);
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
        '<div class="pip">' + c.suitChar + '</div>' + window.PokerCards.face(c.label, c.suitChar) + '</div>';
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
    var W = handEl.clientWidth, cw = cards[0].offsetWidth, ch = cards[0].offsetHeight;
    var n = cards.length;
    // 手機直拿：超過 7 張分兩排，每張露出來的部分才夠寬好點
    var phone = window.matchMedia('(orientation:portrait) and (max-width:620px)').matches;
    var two = phone && n > 7, perRow = two ? 7 : n;
    var step = perRow > 1 ? Math.min(cw + 4, (W - cw) / (perRow - 1)) : 0;
    var x0 = two ? 0 : Math.max(0, (W - cw - step * (n - 1)) / 2);
    // 上排往上靠（留 16px 給選到的牌升高）；一排時放中間。手牌區高度不變，按鈕才不會跳
    var topRow = Math.max(0, handEl.clientHeight - ch - 16);
    for (var i = 0; i < n; i++) {
      var lower = two && i >= 7;
      cards[i].style.left = (x0 + (lower ? i - 7 : i) * step) + 'px';
      cards[i].style.bottom = (two ? (lower ? 0 : topRow) : phone ? topRow / 2 : 0) + 'px';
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
    document.querySelector('.b2-actions').classList.toggle('mine', !!myTurn && !v.draw);
    nudge(v, myTurn);
  }
  /* 輪到我 8 秒都沒碰畫面：再響一次。每次輪到只提醒一次，碰一下就不提醒 */
  function nudge(v, myTurn) {
    var key = myTurn && !v.draw ? B2.round + ':' + v.history.map(function (h) { return h.length; }).join() : '';
    if (key === B2.nudgeKey) return;
    B2.nudgeKey = key; clearTimeout(B2.nudge);
    if (key) B2.nudge = setTimeout(function () {
      if (B2.active && B2.nudgeKey === key && !document.hidden) { B2.nudges = (B2.nudges || 0) + 1; BR.sfx('turn-mine'); }
    }, 8000);
  }

  /* 邀請 Muse：提示詞講清楚哪一款（大老二／白癡大老二）、房主、房間名稱，Muse 靠房名從大廳加入。 */
  function inviteText() {
    var v = B2.view, host = v ? v.seats.concat(v.specs).filter(function (x) { return x.cid && x.cid === v.hostId; })[0] : null;
    var hostName = B2.mode === 'host' ? BR.currentName('家人') : host ? host.name : String(B2.roomName || '').replace(/的房間$/, '');
    var code = isIdiot() ? 'idiot2' : 'big2';
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：' + gameName() + '\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + B2.roomName + '\n陪玩速度：' + (BR.invitePace && BR.invitePace() === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n' +
      '做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game ' + code + ' --room-name "' + B2.roomName + '" --host-name "' + hostName + '" --pace ' + (BR.invitePace ? BR.invitePace() : 'fast') + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的手牌、桌上牌與合法牌型，自己決定出牌（cmd play <牌，例如 ♠3 ♥3>）、不要（cmd pass）' + (isIdiot() ? '、接牌（cmd connect <牌>）' : '') + '。細節看 tools/muse-player/BIG2.md。\n' +
      '4. 每一步自己想，不要把你的手牌告訴別人。' + (isIdiot() ? '白癡大老二可以接桌上的牌（不到 5 張就能接）。' : '順子沒有 JQKA2，A2345 最小、23456 最大。') + '\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    var slot = $('b2-pace-slot'); if (slot && !slot.innerHTML && BR.paceHTML) slot.innerHTML = BR.paceHTML();
    if (BR.bindPace) BR.bindPace(function () { $('b2-invite-text').value = inviteText(); });
    $('b2-invite-text').value = inviteText();
    $('b2-invite-note').textContent = '';
    $('b2-invite-copy').textContent = '複製提示詞';
    $('b2-invite').classList.remove('hidden');
  }
  function copyInvite() {
    var ta = $('b2-invite-text'), note = $('b2-invite-note'), b = $('b2-invite-copy'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; toast('提示詞複製好了'); if (BR.inviteWait) BR.inviteWait(note, function () { var v = B2.view; return v ? v.seats.concat(v.specs || []).map(function (x) { return x.cid; }).filter(Boolean) : B2.seats.filter(Boolean).map(function (x) { return x.clientId; }); }); else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function renderLobby() {
    if (BR.seatWatch) BR.seatWatch(B2.seats.filter(Boolean).map(function (x) { return { id: x.clientId, name: x.name, on: !x.ai && !!x.connected }; }));
    var title = $('b2-lobby-title'), list = $('b2-lobby-seats'), note = $('b2-lobby-note');
    title.textContent = B2.roomName || (gameName() + '房間');
    $('b2-lobby-amounts').textContent = '輸家付：' + amountsText(B2.pendingAmounts);
    var seats;
    if (B2.mode === 'host') {
      var aiIdx = 0;
      seats = B2.seats.map(function (s, i) {
        if (s) return { name: s.name, avatar: s.avatar, cid: s.clientId,
          st: s.clientId === BR.state.clientId ? '你' : (s.connected ? '已加入' : '斷線中') };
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
      note.textContent = '等房主按「開始遊戲」，語音跟大廳是通的，可以先聊天。';
      $('b2-btn-start').classList.add('hidden');
    }
    list.innerHTML = seats.map(function (s) {
      return '<div class="b2-seat-row">' + tagFace(s) +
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
        if (e.pass) return '<div class="b2-passchip">我過</div>';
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
  function readyMark(s) { return s.ready ? '<span class="b2-ready" title="準備好了">✓</span>' : ''; }
  /* 結算明細：剩幾張、為什麼付這麼多；張數一樣時寫出比哪一張 */
  function payDetail(l, total) {
    if (!l.extras) return '剩' + l.count + '張' + total; // 舊版存檔
    var text = '剩' + l.count + '張' + (l.tie ? '（同張數，比最大張 ' + esc(B.cardName(l.top)) + '）' : '') + total;
    if (!l.extras.length) return text;
    return text + '<br>' + [l.tier + l.base].concat(l.extras.map(function (x) {
      return x.label + ' +' + x.pay;
    })).map(esc).join('、') + ' = ' + l.pay + ' 元';
  }
  function lastHandHTML(v, seat) { // 贏家最後一手；接牌的話整組都列，接上去的金框
    var h = v.history && v.history[seat] || [], e = h[h.length - 1]; if (!e || e.pass || !e.cards) return '';
    return '<div class="b2-settle-detail">最後一手：' + esc(e.detail || e.label) + '</div><div class="b2-settle-cards b2-last">' +
      (e.connect && e.combined ? e.combined : e.cards).map(function (id) {
        return cardHTML(id, 'b2-mini' + (e.connect && e.cards.indexOf(id) < 0 ? ' b2-base' : ' b2-added'));
      }).join('') + '</div>';
  }
  function showSettle() {
    var v = B2.view;
    if (!v || !v.settle || B2.holdTimer) return; // 牌桌還在給大家看最後一手
    var st = v.settle, seats = settleSeats();
    $('b2-settle-title').textContent = v.seats[st.winner].name + ' 贏了！';
    var rows = ['<div class="b2-settle-row winner"><div class="b2-settle-head">' +
      '<div class="avatar">' + BR.avatarSVG(v.seats[st.winner].avatar) + '</div>' +
      esc(v.seats[st.winner].name) + '（贏家）' + readyMark(seats[st.winner]) +
      '<span class="amt plus">+' + st.winnerGain + '</span></div>' +
      '<div class="b2-settle-detail">累計 ' + moneyText(v.seats[st.winner].money) + '</div>' + lastHandHTML(v, st.winner) + '</div>'];
    st.losers.forEach(function (l) {
      var s = v.seats[l.seat];
      rows.push('<div class="b2-settle-row"><div class="b2-settle-head">' +
        '<div class="avatar">' + BR.avatarSVG(s.avatar) + '</div>' +
        esc(s.name) + '（' + esc(l.tier) + '）' + readyMark(seats[l.seat]) +
        '<span class="amt minus">-' + l.pay + '</span></div>' +
        '<div class="b2-settle-detail">' + payDetail(l, '・累計 ' + moneyText(s.money)) + '</div>' +
        '<div class="b2-settle-cards">' + l.cards.map(function (id) {
          return cardHTML(id, 'b2-mini');
        }).join('') + '</div></div>');
    });
    var list = $('b2-settle-list');
    var same = !$('b2-settle').classList.contains('hidden'), top = list.scrollTop;
    list.innerHTML =
      '<div class="b2-amt-note">這一局金額：' + amountsText(st.amounts || B2.amounts) + '</div>' +
      rows.join('');
    list.scrollTop = same ? top : 0; // 別人按好時重畫，不要把正在看的人捲回最上面
    $('b2-btn-next').classList.toggle('hidden', !canAskNext());
    var on = B2.myReady && !B2.spectator &&
      !(B2.mode === 'host' && !B.nextWaiting(seats).length);
    $('b2-btn-next').textContent = on ? '✓ 準備好了，等其他人' : '再來一局';
    $('b2-btn-next').classList.toggle('on', on);
    $('b2-btn-force').classList.toggle('hidden', !(on && v.forceOk && B.nextWaiting(seats).length));
    $('b2-settle-note').textContent = settleNote();
    $('b2-settle').classList.remove('hidden');
  }
  function hideOverlays() {
    stopHold(); clearTimeout(B2.nudge); B2.nudgeKey = '';
    ['b2-history', 'b2-settle', 'b2-chat', 'b2-menu', 'b2-rules', 'b2-invite'].forEach(function (id) {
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
    if (!opts.length) { setStatus('沒有能出的牌，可以按「我過」', true); return; }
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
    $('b2-menu-leave').textContent = B2.mode === 'host' && heirsOf({ seats: B2.seats, specs: B2.specs, hostId: BR.state.clientId, canHost: B2.canHost }).length ? '回大廳（換別人當房主）' : '回大廳';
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
      { clientId: 'ai1', name: '劉備', avatar: 'liubei', ai: true, connected: true, money: -50 },
      { clientId: 'ai2', name: '張飛', avatar: 'zhangfei', ai: true, connected: true, money: -30 },
      { clientId: 'ai3', name: '關公', avatar: 'guangong', ai: true, connected: true, money: -20 }
    ];
    B2.chat = []; B2.selected = {}; B2.sortMode = 'size';
    B2.amounts = [50, 30, 20]; B2.pendingAmounts = [50, 30, 20];
    B2.variant = kind.indexOf('idiot') >= 0 ? 'idiot' : 'big2';
    if (kind === 'big2-idiot') {
      // 白癡大老二示範：上家（關公）剛出梅花3，自己有 4567 可以接成 3-7 順子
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
    $('b2-draw').addEventListener('click', function () { // 客人點了不會怎樣，等房主
      if (Date.now() - B2.drawAt > 800) endDraw(); // 連點「開始遊戲」不算
    });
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
    $('b2-btn-invite').addEventListener('click', function () { BR.ensureAudio(true); BR.sfx('click'); showInvite(); });
    $('b2-btn-settle-invite').addEventListener('click', function () { BR.ensureAudio(true); BR.sfx('click'); showInvite(); });
    $('b2-invite-close').addEventListener('click', function () { $('b2-invite').classList.add('hidden'); });
    $('b2-invite-copy').addEventListener('click', copyInvite);
    $('b2-btn-play').addEventListener('click', onPlay);
    $('b2-btn-connect').addEventListener('click', onConnect);
    $('b2-btn-pass').addEventListener('click', onPass);
    $('b2-btn-hint').addEventListener('click', onHint);
    $('b2-btn-sort').addEventListener('click', onSort);
    $('b2-table').addEventListener('click', function (e) { // 留著看最後一手時，點牌桌＝看結算（剛出完那一下不算）
      if (!B2.holdTimer) return;
      e.stopPropagation(); if (Date.now() - B2.holdAt > 500) { BR.ensureAudio(true); BR.sfx('click'); endHold(); }
    }, true);
    $('big2').addEventListener('pointerdown', function () { clearTimeout(B2.nudge); }, true);
    $('b2-center').addEventListener('click', openHistory);
    $('b2-btn-hist').addEventListener('click', openHistory);
    $('b2-btn-hallchat').addEventListener('click', function () { BR.ensureAudio(true); BR.sfx('click'); BR.openHallChat(); });
    $('b2-history-close').addEventListener('click', function () {
      $('b2-history').classList.add('hidden');
    });
    $('b2-btn-next').addEventListener('click', function () { BR.ensureAudio(true);
      BR.sfx('click'); askNext();
    });
    $('b2-btn-force').addEventListener('click', function () { BR.ensureAudio(true); askForce(); });
    $('b2-btn-settle-leave').addEventListener('click', function () { BR.confirmGoHome(requestLeaveBig2); });
    $('b2-btn-chat').addEventListener('click', function () {
      // 還沒開打：上面這顆也開大廳聊天（同房間的人一樣收得到），免得有兩個聊天室
      if (B2.phase === 'lobby') { BR.openHallChat(); return; }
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
    $('b2-me-row').addEventListener('click', function (e) {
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
    joinRoom: joinRoom, createRoom: createRoom,
    isActive: function () { return B2.active; },
    isHost: function () { return B2.active && B2.mode === 'host'; },
    variant: function () { return B2.variant; },
    // 背景省電（-71）：單人 AI 暫停/恢復；連線房主 AI 照常（客人還在打）
    powerSave: function (on) {
      if (!B2.active) return;
      if (on && B2.mode === 'single') clearTimeout(B2.aiTimer);
      if (!on && B2.mode === 'single') scheduleAI();
      B2.selfHiddenAt = on ? Date.now() : 0;
      if (B2.mode === 'guest') sendPing(); // 馬上告訴房主我離開／回來了
      if (B2.mode !== 'host' || on) return;
      claimHost(); // 背景回來先確認有沒有人接手當房主
      if (checkSelfHidden(Date.now())) { refreshView(); render(); broadcast(); scheduleAI(); checkReady(true); }
    },
    ownRoomAd: ownRoomAd,
    publishRoomAd: publishRoomAd,
    renderRooms: renderRooms,
    refreshSpeaking: refreshSpeaking,
    onMessage: onMessage,
    // 在等待房間（還沒開打）：這時可以跟大廳聊天
    inWaitingRoom: function () {
      return B2.active && (B2.mode === 'host' || B2.mode === 'guest') && B2.phase === 'lobby';
    },
    demo: demo,
    onMqttConnect: function () {
      if (B2.mode === 'host') { claimHost(); publishRoomAd(); broadcast(); }
      else if (B2.mode === 'guest') sendJoin();
    },
    onBeforeUnload: function () { // 回傳 true＝已經交給別人，房間還在
      if (B2.mode !== 'host') return false;
      if (handOff()) return true;
      guestIds().forEach(function (id) {
        toGuest(id, { game: 'big2', type: 'b2-closed' });
      });
      return false;
    },
    _render: render, _refresh: refreshView, // 測試用
    _state: B2
  };
})();
