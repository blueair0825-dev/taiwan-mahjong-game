#!/usr/bin/env node
'use strict';
/* Muse 操作 bot 的指令工具。用法見 README.md。
   node cmd.js state            看現在狀態與要做什麼
   node cmd.js wait [秒]        等到需要我動作（或局勢變化）才回來
   node cmd.js pick 0|1|2       選題目      node cmd.js own <題目>   自己出題
   node cmd.js preview <檔>     預覽我的圖  node cmd.js draw <檔>    交圖
   node cmd.js reopen           拿回來重畫  node cmd.js guess <詞>   猜詞
   node cmd.js judge 1,3|none   超級猜一猜評分  node cmd.js vote <編號>  最後兩獎（先最好笑、再畫得最好）／傳情畫意 vote yes|no 翻本評分
   node cmd.js move flip b3     暗棋翻棋    node cmd.js move a1 a2  暗棋走棋/吃棋（move stop 連吃停手）
   node cmd.js bet 10|50|100 / hit / open / stand / ready / refill   十一點半
   node cmd.js play <牌> [對象] [想要的牌] / drawcard / nope / give <牌> / place <位置>  爆炸貓
   node cmd.js play ♠3 ♥3 / pass / connect ♠3   大老二／白癡大老二（connect 接牌）
   node cmd.js discard 三條 / chi 二條 四條 / pong / kong / hu / pass / ankong <牌> / addkong <組號> / autoplay off  麻將
   node cmd.js roll / free / buy / decline / upgrade / end / bail / pardon / card <卡> [參數] / discard <卡>  地產大亨（見 RICHMAN.md）
   node cmd.js emo 0-5          表情        node cmd.js chat <文字>  聊天
   node cmd.js leave / quit     離開房間 / 結束 bot */
const fs = require('fs'), path = require('path');
const WORK = path.resolve(process.env.RIN_WORK || path.join(__dirname, 'work'));
const [op, ...rest] = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function readState() { try { return JSON.parse(fs.readFileSync(path.join(WORK, 'state.json'), 'utf8')); } catch (e) { return null; } }
function showState(s) {
  if (!s) { console.log('還沒有 state.json，bot 有啟動嗎？'); return; }
  console.log([s.name, s.gameName || '', s.paceLabel || '', s.connected ? '已連線' : '未連線', s.room ? '房間「' + s.room.name + '」' : '找房間中',
    '階段 ' + s.phase, s.secondsLeft != null ? '剩 ' + s.secondsLeft + ' 秒' : ''].filter(Boolean).join('｜'));
  if (s.players.length) console.log('玩家：' + s.players.map(p => p.index + '.' + p.name + ' ' + p.score + (s.game === 'banqi' ? '勝' : '分') + (p.done ? '✓' : '')).join('　'));
  if (s.warning) console.log('⚠ ' + s.warning);
  if (s.closed) console.log('已結束：' + s.closed);
  console.log('現在：' + (s.task.hint || s.task.kind));
  if (s.task.paceSummary && s.task.paceSummary.text) console.log(s.task.paceSummary.text);
  const t = s.task;
  if (t.choices) console.log('選項：' + t.choices.map((c, i) => i + '=' + c).join('　'));
  if (t.myWord) console.log('我的題目：' + t.myWord);
  if (t.promptText) console.log('要畫的：' + t.promptText);
  if (t.guessText != null && t.kind !== 'guess') console.log('猜的是：' + (t.guesser || '') + '「' + t.guessText + '」');
  if (t.imagePng) console.log('要看的圖：' + t.imagePng);
  if (t.guesses) console.log('大家猜的：' + t.guesses.map(g => g.index + '.' + g.name + '「' + g.text + '」' + (g.preMarked ? '（先勾猜對）' : '') + (g.correct ? '✓' : '')).join('　'));
  if (t.options) console.log('投票選項：' + t.options.map(o => o.index + '.' + o.name + ' ' + o.imagePng).join('\n　'));
  if (t.boardText && s.game !== 'richman') console.log(t.boardText); // 地產大亨地圖太長，留在 state.json 看
  if (t.myDice) console.log('你的骰子：' + t.myDice.join('、') + (t.bid ? '；目前喊 ' + t.bid.q + ' 個 ' + t.bid.f + '（' + t.bid.by + '）' : ''));
  if (t.myHandText) console.log('你的手牌：' + t.myHandText);
  if (t.myCards && typeof t.myCards[0] === 'string') console.log('你的牌：' + t.myCards.join(' ') + '（' + t.myPoints + '）');
  if (t.options && t.options.length && typeof t.options[0] === 'string') console.log('可以出：' + t.options.join('；'));
  if (t.legalPlays) console.log('合法牌型：' + t.legalPlays.map(o => o.cmd + '（' + o.label + '）').join('；') || '（無，只能不要）');
  if (t.legalConnects && t.legalConnects.length) console.log('合法接牌：' + t.legalConnects.map(o => o.cmd + '（' + o.label + '）').join('；'));
  if (t.myColor) console.log('你是' + t.myColor + '棋，對方' + t.oppColor + '棋；你吃掉：' + (t.capturedByMe.join(' ') || '無') + '；對方吃掉：' + (t.capturedByOpp.join(' ') || '無') + '；還蓋著 ' + t.hiddenLeft + ' 顆');
  if (t.legalMoves) console.log('合法步：' + t.legalMoves.map(m => m.cmd.replace('move ', '')).join('、'));
  if (s.game === 'richman' && t.players) {
    console.log('局面：第 ' + t.gameRound + '／' + t.roundsTotal + ' 回合，輪到 ' + t.turnName);
    console.log(t.players.map(p => p.index + '.' + p.name + ' 現金$' + p.cash + ' 資產$' + p.assets + ' 在' + p.pos + '.' + p.posName +
      (p.god ? ' ' + p.god : '') + (p.jail ? ' 監獄' + p.jail : '') + (p.hospital ? ' 醫院' : '') + (p.bankrupt ? ' 破產' : '') + ' 手牌' + p.cardCount + '張').join('\n'));
    if (t.myCash != null) console.log('你：現金 $' + t.myCash + '、資產 $' + t.myAssets + '、在 ' + t.myPos + '.' + t.myPosName +
      (t.myGod ? '、' + t.myGod : '') + '、手牌：' + t.myCardsText +
      (t.myLands && t.myLands.length ? '、地產：' + t.myLands.map(x => x.pos + '.' + x.name + (x.level ? x.level + '級' : '')).join('、') : ''));
    if (t.pending) console.log('待決定：' + (t.pending.kind === 'buy'
      ? '買 ' + t.pending.tile + '.' + t.pending.name + ' $' + t.pending.price + '（買下過路費 $' + t.pending.rentAfterBuy + '，' +
        t.pending.district.name + ' ' + t.pending.district.mine + '／' + t.pending.district.total + '）'
      : '在 ' + t.pending.tile + '.' + t.pending.name + ' 蓋一級房 $' + t.pending.cost + '（過路費 $' + t.pending.rentNow + ' → $' + t.pending.rentAfterBuild + '）'));
    if (t.godsOnMap && t.godsOnMap.length) console.log('地圖上的神明：' + t.godsOnMap.map(g => g.god + '在' + g.pos + '.' + g.posName).join('、'));
    if (t.legalCmds && t.legalCmds.length) console.log('可以：' + t.legalCmds.join('；'));
    if (t.recentEvents && t.recentEvents.length) console.log('最近：' + t.recentEvents.join('；'));
  }
  if (t.word) console.log('公布答案：' + t.word);
  if (t.standings) console.log('名次：' + t.standings.map(x => x.name + ' ' + x.score + (s.game === 'banqi' ? '勝' : '分')).join('　'));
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
      const sig = s => s && [s.phase, s.round, s.task.kind, s.task.step, s.task.page, s.task.book, s.task.ply, s.task.imagePng || '', s.task.promptText || '', s.task.myHandText || '', s.task.hint || ''].join('|');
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
    case 'vote': await send(rest[0] === 'yes' || rest[0] === 'no' ? { cmd: 'vote', y: rest[0] } : { cmd: 'vote', b: /-/.test(rest[0] || '') ? rest[0] : Number(rest[0]) }); break; // 傳情畫意投圖編號如 0-2，超級猜一猜投人編號
    case 'move':
      if (rest[0] === 'flip') await send({ cmd: 'move', flip: rest[1] });
      else if (rest[0] === 'stop') await send({ cmd: 'move', stop: true });
      else await send({ cmd: 'move', from: rest[0], to: rest[1] });
      break;
    case 'resign': case 'back': await send({ cmd: op }); break;
    case 'bid': case 'call':
    case 'bet': case 'hit': case 'open': case 'stand': case 'ready': case 'refill':
    case 'drawcard': case 'nope': case 'give': case 'place': case 'play': case 'pass': case 'connect':
    case 'discard': case 'chi': case 'pong': case 'kong': case 'hu': case 'ankong': case 'addkong': case 'autoplay':
    case 'roll': case 'free': case 'buy': case 'decline': case 'upgrade': case 'end': case 'bail': case 'pardon': case 'card':
      await send({ cmd: 'do', action: op, args: rest }); break;
    case 'emo': await send({ cmd: 'emo', e: Number(rest[0]) }); break;
    case 'chat': await send({ cmd: 'chat', text: rest.join(' ') }); break;
    case 'sync': case 'leave': case 'quit': await send({ cmd: op }); break;
    default: console.log('用法：node cmd.js state|wait|pick|own|preview|draw|reopen|guess|judge|vote|move|bet|hit|open|stand|play|drawcard|nope|give|place|pass|connect|discard|chi|pong|kong|hu|ankong|addkong|bid|call|ready|roll|buy|decline|upgrade|end|bail|pardon|card|emo|chat|leave|quit，詳見 README.md');
  }
})();
