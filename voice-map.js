/* 歡樂遊戲館 voice-map.js — 語音連線圖（純判定＋畫圖，browser + Node UMD）
   只負責「把大家回報的狀態變成一張圖和白話建議」，不碰麥克風、不碰連線；
   連線、修復、收送資料都在 app.js 的語音區。
   people: [{ id, name, avatar, me, voiceOn, mic, links: { 對方id: { st, rx, cl } } }]
   - mic：ok 正常 / muted 靜音 / ptt 沒按住 / dead 麥克風壞了 / '' 不知道（舊版）
   - st ：這個人看到的連線狀態（RTCPeerConnection.connectionState）
   - rx ：這個人有沒有收到對方聲音資料 ok / none / blocked 被擋 / giveup 放棄 / '' 不知道
   - cl ：直連 / 中繼 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MJVoiceMap = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var MIC_TEXT = { ok: '麥克風正常', muted: '靜音中', ptt: '沒按住說話', dead: '麥克風沒聲音' };
  function micText(p) {
    if (!p.voiceOn) return '沒開語音';
    return MIC_TEXT[p.mic] || '語音已開';
  }
  function broken(l) {
    return l && (l.rx === 'giveup' || l.st === 'failed' || l.st === 'disconnected' || l.st === 'closed');
  }
  /* 兩個人之間的線。la＝a 看 b，lb＝b 看 a；沒回報就是 null。
     state：ok 通 / warn 連線中或只有單邊通 / bad 不通 */
  function pairState(a, b, la, lb) {
    var A = a.me ? '你' : a.name, B = b.name;
    var ca = !!la && la.st === 'connected', cb = !!lb && lb.st === 'connected';
    var cl = (la && la.cl) || (lb && lb.cl) || '';
    if (ca && cb) {
      // a 聽 b、b 聽 a 兩個方向分開看
      var aDeaf = la.rx === 'none', bDeaf = lb.rx === 'none';
      if (la.rx === 'blocked' || lb.rx === 'blocked') {
        var who = la.rx === 'blocked' && lb.rx === 'blocked' ? A + ' 和 ' + B : la.rx === 'blocked' ? A : B;
        return { state: 'warn', kind: 'blocked', cl: cl, text: who + ' 的手機擋住聲音',
          tip: '請 ' + who + ' 按「點這裡開啟聲音」' };
      }
      if (aDeaf && bDeaf) return { state: 'bad', kind: 'silent', cl: cl, text: '線有接通，但兩邊都沒收到聲音' };
      if (aDeaf) return { state: 'warn', kind: 'oneway', cl: cl, text: A + ' 收不到 ' + B + ' 的聲音' };
      if (bDeaf) return { state: 'warn', kind: 'oneway', cl: cl, text: B + ' 收不到 ' + A + ' 的聲音' };
      // 沒確認到聲音資料之前不畫綠線；對方靜音或沒按住說話時沒資料是正常的
      if ((la.rx !== 'ok' && (b.mic === 'ok' || !b.mic)) || (lb.rx !== 'ok' && (a.mic === 'ok' || !a.mic)))
        return { state: 'warn', kind: 'unsure', cl: cl, text: '線已接通，還沒確認有沒有聲音' +
          (!a.mic || !b.mic ? '（有人還沒更新到新版）' : '') };
      return { state: 'ok', kind: 'ok', cl: cl, text: '互相連通' };
    }
    if ((la && la.rx === 'giveup') || (lb && lb.rx === 'giveup'))
      return { state: 'bad', kind: 'giveup', cl: '', text: '連不上，每 30 秒會自動再試' };
    if ((ca && broken(lb)) || (cb && broken(la)))
      return { state: 'warn', kind: 'half', cl: '', text: '只有 ' + (ca ? A : B) + ' 那邊接通' };
    if (ca || cb) return { state: 'warn', kind: 'connecting', cl: '', text: '快好了，等另一邊確認' };
    if (broken(la) || broken(lb)) return { state: 'bad', kind: 'broken', cl: '', text: '斷線了，重新連線中' };
    return { state: 'warn', kind: 'connecting', cl: '', text: '連線中' };
  }
  function build(people) {
    people = people.slice().sort(function (a, b) {
      return (b.me ? 1 : 0) - (a.me ? 1 : 0) || (a.id < b.id ? -1 : 1);
    });
    var links = [];
    var on = people.filter(function (p) { return p.voiceOn; });
    for (var i = 0; i < on.length; i++) for (var j = i + 1; j < on.length; j++) {
      var a = on[i], b = on[j];
      var s = pairState(a, b, (a.links || {})[b.id] || null, (b.links || {})[a.id] || null);
      s.a = a.id; s.b = b.id; s.aName = a.me ? '你' : a.name; s.bName = b.name;
      s.mine = !!a.me; // 自己排第一個，跟自己有關的線 a 一定是自己
      links.push(s);
    }
    return { people: people, links: links, summary: summary(people, on, links) };
  }
  function summary(people, on, links) {
    var me = people[0] && people[0].me ? people[0] : null;
    if (me && !me.voiceOn) return { state: 'warn', text: '你還沒開語音，開了才會連線' };
    if (on.length < 2) return { state: 'warn', text: '目前只有你開語音' };
    var unsure = links.filter(function (l) { return l.kind === 'unsure'; }).length;
    var bad = links.filter(function (l) { return l.state !== 'ok' && l.kind !== 'unsure'; });
    if (!bad.length && unsure) return { state: 'warn', text: '線都接通了，有 ' + unsure + ' 條還沒確認有沒有聲音' };
    if (!bad.length) return { state: 'ok', text: on.length + ' 個人都互相連通' };
    // 某個人跟每個人都不通：問題多半在他那邊
    var alone = on.length > 2 && on.filter(function (p) {
      return links.filter(function (l) { return l.a === p.id || l.b === p.id; })
        .every(function (l) { return l.state === 'bad' || l.kind === 'half'; });
    });
    if (alone && alone.length === 1)
      return { state: 'bad', text: alone[0].me ? '你跟大家都還沒通，問題可能在你的手機或網路'
        : alone[0].name + ' 跟大家都還沒通，問題可能在那支手機或網路' };
    if (bad.length === 1)
      return { state: bad[0].state, text: bad[0].aName + ' 和 ' + bad[0].bName + '：' + bad[0].text };
    return { state: 'bad', text: '有 ' + bad.length + ' 條線還沒通' };
  }
  function positions(n) { // 以百分比排一圈，自己固定在正上方
    var out = [];
    for (var i = 0; i < n; i++) {
      var t = -Math.PI / 2 + i * 2 * Math.PI / n;
      out.push({ x: 50 + 37 * Math.cos(t), y: 48 + 36 * Math.sin(t) });
    }
    return out;
  }
  var LINE = { ok: '', warn: '2 3', bad: '6 4' };
  function graphHTML(model, avatarHTML) {
    var pos = positions(model.people.length), at = {};
    model.people.forEach(function (p, i) { at[p.id] = pos[i]; });
    return '<div class="vmap" data-n="' + model.people.length + '">' +
      '<svg class="vmap-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
      model.links.map(function (l) {
        var p = at[l.a], q = at[l.b];
        return '<line class="vmap-' + l.state + '" x1="' + p.x.toFixed(1) + '" y1="' + p.y.toFixed(1) +
          '" x2="' + q.x.toFixed(1) + '" y2="' + q.y.toFixed(1) + '" stroke-dasharray="' +
          LINE[l.state].split(' ').filter(Boolean).map(function (n) { return n * 2; }).join(' ') + '"/>';
      }).join('') + '</svg>' +
      model.people.map(function (p, i) {
        return '<div class="vmap-node' + (p.voiceOn ? '' : ' vmap-off') + (p.mic === 'dead' ? ' vmap-dead' : '') +
          '" style="left:' + pos[i].x.toFixed(1) + '%;top:' + pos[i].y.toFixed(1) + '%">' + avatarHTML(p) +
          '<b>' + esc(p.name) + (p.me ? '（你）' : '') + '</b><span>' + micText(p) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="vmap-legend"><span class="vmap-key vmap-ok">通</span><span class="vmap-key vmap-warn">連線中／單邊</span>' +
      '<span class="vmap-key vmap-bad">不通</span></div>';
  }
  /* 圖下面的清單：不通的排前面。跟自己有關的給「重新連線」按鈕，
     別人之間的只說明請他們自己按（他們的手機上會有按鈕）。
     waiting：{ 對方id: 剩幾秒 } 剛按過、正在重接 */
  // part：'mine' 只要自己不通的（放圖上面，按鈕一打開就看得到）、'rest' 其餘、不給就全部
  function listHTML(model, waiting, part) {
    waiting = waiting || {};
    if (part) model = { links: model.links.filter(function (l) {
      return (part === 'mine') === (l.mine && l.state !== 'ok');
    }) };
    var rank = { bad: 0, warn: 1, ok: 2 };
    // 別人之間都通的線不一條一條列，六個人有 15 條會太長
    var quiet = model.links.filter(function (l) { return l.state === 'ok' && !l.mine; }).length;
    if (quiet < 2) quiet = 0;
    return model.links.filter(function (l) { return !quiet || l.mine || l.state !== 'ok'; }).map(function (l, i) { return { l: l, i: i }; }).sort(function (x, y) {
      return rank[x.l.state] - rank[y.l.state] || (y.l.mine ? 1 : 0) - (x.l.mine ? 1 : 0) || x.i - y.i;
    }).map(function (o) {
      var l = o.l, html = '<div class="vmap-row vmap-row-' + l.state + '"><div class="vmap-row-main"><b>' +
        esc(l.aName) + ' ↔ ' + esc(l.bName) + '</b><span>' +
        esc(l.text) + (l.cl ? '（' + l.cl + '）' : '') + '</span>';
      if (l.state !== 'ok') html += '<span class="vmap-tip">' + esc(l.tip ? l.tip
        : l.kind === 'unsure' ? '聽得到就不用管' : l.mine ? '按重新連線，只會重接你們兩個'
        : l.kind === 'connecting' ? '先等一下' : '請 ' + l.aName + ' 或 ' + l.bName + ' 打開這張圖，按重新連線') + '</span>';
      html += '</div>';
      if (l.mine && l.state !== 'ok') html += '<button type="button" class="btn btn-pink vmap-fix" data-voice-fix="' + esc(l.b) + '"' +
        (waiting[l.b] ? ' disabled>重接中…' + waiting[l.b] : '>重新連線') + '</button>';
      return html + '</div>';
    }).join('') + (quiet ? '<div class="vmap-row vmap-row-ok"><b>其他 ' + quiet + ' 條線都互相連通</b></div>' : '');
  }
  /* 收不到聲音時，多久自動重接一次：第一次等 12 秒，之後越等越久，不要一直斷 */
  function silentRepairWaitMs(times) { return times < 1 ? 12000 : times < 3 ? 40000 : 120000; }

  return { build: build, pairState: pairState, graphHTML: graphHTML, listHTML: listHTML,
    micText: micText, silentRepairWaitMs: silentRepairWaitMs };
});
