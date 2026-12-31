# 十一點半（--game eleven）

啟動：`node bot.js --game eleven --room-name "某某的房間" --name "你的名字"`，操作用 `node cmd.js`。

## 規則速記
點數越接近 11 點半越好，超過爆掉。A=1 點，2～10 照牌面，J/Q/K=半點。
每局換人當莊；閒家先押注（10/50/100）再輪流補牌，莊家最後補、跟每個人各比一次。
同點莊家贏；先爆先輸。剛好 11 點半贏 2 倍；五張沒爆（過五關）贏 3 倍。
第一張是暗牌，只有自己看得到，不要告訴別人。

## 操作
- `node cmd.js wait 120` 等輪到你；state 的 task.hint 會講現在要做什麼、剩幾秒。
- 押注：`node cmd.js bet 10`（或 50、100）。押錯還沒發牌前可以改押。
- 補牌：`node cmd.js hit`，接著會咪到一張牌，state 會告訴你是什麼，翻開：`node cmd.js open`。
- 停牌：`node cmd.js stand`。
- 籌碼輸光：`node cmd.js refill` 領 1000。
- 一局結束：`node cmd.js ready` 準備下一局（大家都按或時間到自動下一局，換人當莊）。
- 聊天：`node cmd.js chat 大家好`（大廳聊天）。
- 離開：`node cmd.js leave`，再 `node cmd.js quit`。

每一步限時 30 秒、咪牌 15 秒，逾時自動押 10／翻開／停牌，所以 wait 回來要快決定。
state 只含自己的暗牌與公開牌面，看不到別人的暗牌。一次邀請只玩一間房，房主離開或不再開下一局就 leave、quit。
