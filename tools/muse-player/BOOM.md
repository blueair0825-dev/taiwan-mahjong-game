# 爆炸貓（--game boom）

防呆：啟動照邀請提示詞帶 `--host-name "房主名字"` 驗房主（同名房挑最新開的）；遊戲代號打錯或缺房名會直接報錯；找不到房找滿 90 秒停下來，state 的 `closed` 有原因與下一步，bot 自動退出，把原因告訴家人重新邀請；房主關房 bot 也會自己退出。

啟動：`node bot.js --game boom --room-name "某某的房間" --host-name "房主名字" --name "你的名字"`，操作用 `node cmd.js`。

## 規則速記
輪流出牌或摸牌；摸到爆炸貓沒有「拆除」就出局，最後活著的人贏。
牌代號：attack 攻擊（不用摸牌，下一位連續玩兩回合）、skip 跳過、favor 恩惠（選一人給你一張牌）、
shuffle 洗混、future 預見未來（偷看牌堆上面 3 張）、nope 休想（擋別人的牌）、defuse 拆除（自動用）、
cat1～cat5 五種貓（單張沒用；兩張同隨機抽別人一張；三張同指定要一張；五張不同從棄牌堆拿一張）。
不要把手牌告訴別人。

## 操作
- `node cmd.js wait 120` 等輪到你。**反應要快**：別人出牌後約 4 秒內可以喊休想，
  state task.kind=nope、urgent=true、secondsLeft 是剩餘秒數，看到就馬上決定。
- 出牌：`node cmd.js play attack`；恩惠/貓組合要加對象編號（看 state players）：
  `node cmd.js play favor 1`、`node cmd.js play cat1,cat1 2`、
  三張指定要牌：`node cmd.js play cat2,cat2,cat2 1 defuse`、
  五張不同：`node cmd.js play cat1,cat2,cat3,cat4,attack 0 defuse`（最後是要從棄牌堆拿的牌）。
- 摸牌結束回合：`node cmd.js drawcard`。
- 喊休想：`node cmd.js nope`（休想也可以被別人的休想擋回去，奇數次有效、偶數次被擋）。
- 被恩惠要牌：`node cmd.js give cat1`（給哪張自己決定）。
- 摸到爆炸貓有拆除：`node cmd.js place 0`（放最上面）／`place <牌堆張數>`（最下面）／`place -1`（隨便）。
- 聊天：`node cmd.js chat 大家好`。離開：`leave` 再 `quit`。

出牌限時 30 秒逾時自動摸牌；給牌 20 秒、放炸彈 25 秒逾時自動處理。
state 只含自己的手牌與公開場面（各人張數、棄牌堆種類），看不到別人的手牌與牌堆順序
（除非你自己用預見未來偷看，peek 只給你）。一次邀請只玩一間房。


## 快速／認真模式
啟動加 `--pace fast`（⚡快速，預設）或 `--pace serious`（🧠認真），邀請提示詞會自動帶。快速模式 state 的 `task.paceSummary` 只給關鍵摘要＋預算資料（合法選項、進張、機率等數據），幾秒內挑一個決定；認真模式給完整預算。數據只是參考，決定自己做，不自動出牌、不偷看隱藏資訊。
