#!/usr/bin/env node
'use strict';
/* Muse 操作 bot 的指令工具。用法見 README.md。
   node cmd.js state            看現在狀態與要做什麼
   node cmd.js wait [秒]        等到需要我動作（或局勢變化）才回來
   node cmd.js pick 0|1|2       選題目      node cmd.js own <題目>   自己出題
   node cmd.js preview <檔>     預覽我的圖  node cmd.js draw <檔>    交圖
   node cmd.js reopen           拿回來重畫  node cmd.js guess <詞>   猜詞
   node cmd.js judge 1,3|none   評分        node cmd.js vote <編號>  最好笑
   node cmd.js emo 0-5          表情        node cmd.js chat <文字>  大廳聊天
   node cmd.js leave / quit     離開房間 / 結束 bot */
const fs = require('fs'), path = require('path');
const WORK = path.resolve(process.env.RIN_WORK || path.join(__dirname, 'work'));
const [op, ...rest] = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function readState() { try { return JSON.parse(fs.readFileSync(path.join(WORK, 'state.json'), 'utf8')); } catch (e) { return null; } }
function showState(s) {
  if (!s) { console.log('還沒有 state.json，bot 有啟動嗎？'); return; }
  console.log([s.name, s.connected ? '已連線' : '未連線', s.room ? '房間「' + s.room.name + '」' : '找房間中',
    '階段 ' + s.phase, s.secondsLeft != null ? '剩 ' + s.secondsLeft + ' 秒' : ''].filter(Boolean).join('｜'));
  if (s.players.length) console.log('玩家：' + s.players.map(p => p.index + '.' + p.name + ' ' + p.score + '分' + (p.done ? '✓' : '')).join('　'));
  console.log('現在：' + (s.task.hint || s.task.kind));
  const t = s.task;
  if (t.choices) console.log('選項：' + t.choices.map((c, i) => i + '=' + c).join('　'));
  if (t.myWord) console.log('我的題目：' + t.myWord);
  if (t.imagePng) console.log('要看的圖：' + t.imagePng);
  if (t.guesses) console.log('大家猜的：' + t.guesses.map(g => g.index + '.' + g.name + '「' + g.text + '」' + (g.preMarked ? '（先勾猜對）' : '') + (g.correct ? '✓' : '')).join('　'));
  if (t.options) console.log('投票選項：' + t.options.map(o => o.index + '.' + o.name + ' ' + o.imagePng).join('\n　'));
  if (t.word) console.log('公布答案：' + t.word);
  if (t.standings) console.log('名次：' + t.standings.map(x => x.name + ' ' + x.score + '分').join('　'));
  const chat = (s.chatLog || []).slice(-3);
  if (chat.length) console.log('最近聊天：' + chat.map(c => c.from + '：' + c.text).join('／'));
}
async function send(cmd) {
  fs.mkdirSync(path.join(WORK, 'cmd'), { recursive: true });
  cmd.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const tmp = path.join(WORK, 'cmd', cmd.id + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(cmd));
  fs.renameSync(tmp, path.join(WORK, 'cmd', cmd.id + '.json'));
  const resultFile = path.join(WORK, 'result-' + cmd.id + '.json');
  for (let i = 0; i < 80; i++) {
    await sleep(100);
    try {
      const r = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      console.log((r.ok ? '✓ ' : '✗ ') + r.msg + '（' + r.ms + 'ms）');
      if (r.previewPng) console.log('圖：' + r.previewPng);
      await sleep(250); showState(readState());
      return r;
    } catch (e) {}
  }
  console.log('等不到 bot 回應，確認 bot 有在跑'); process.exit(1);
}
(async () => {
  switch (op) {
    case 'state': showState(readState()); break;
    case 'wait': {
      const limit = (Number(rest[0]) || 120) * 1000, t0 = Date.now(), before = readState();
      const sig = s => s && [s.phase, s.round, s.task.kind, s.task.imagePng || ''].join('|');
      while (Date.now() - t0 < limit) {
        const s = readState();
        if (s && (s.needAction || s.phase === 'over' || s.closed || sig(s) !== sig(before))) { showState(s); return; }
        await sleep(400);
      }
      console.log('等太久了，目前狀態：'); showState(readState()); break;
    }
    case 'pick': await send({ cmd: 'pick', c: Number(rest[0]) }); break;
    case 'own': await send({ cmd: 'pick', own: rest.join(' ') }); break;
    case 'preview': await send({ cmd: 'preview', file: path.resolve(rest[0]) }); break;
    case 'draw': await send({ cmd: 'draw', file: path.resolve(rest[0]) }); break;
    case 'reopen': await send({ cmd: 'reopen' }); break;
    case 'guess': await send({ cmd: 'guess', text: rest.join(' ') }); break;
    case 'judge': await send({ cmd: 'judge', correct: rest[0] === 'none' || !rest[0] ? [] : rest[0].split(',').map(Number) }); break;
    case 'vote': await send({ cmd: 'vote', b: Number(rest[0]) }); break;
    case 'emo': await send({ cmd: 'emo', e: Number(rest[0]) }); break;
    case 'chat': await send({ cmd: 'chat', text: rest.join(' ') }); break;
    case 'sync': case 'leave': case 'quit': await send({ cmd: op }); break;
    default: console.log('用法：node cmd.js state|wait|pick|own|preview|draw|reopen|guess|judge|vote|emo|chat|leave|quit，詳見 README.md');
  }
})();
