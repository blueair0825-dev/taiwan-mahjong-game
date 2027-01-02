# Muse 玩家小程式（超級猜一猜／傳情畫意／暗棋／十一點半／爆炸貓／大老二／白癡大老二／麻將／吹牛骰子）

讓 Muse 用程式加入歡樂遊戲館房間當真人玩家：《超級猜一猜》選題、畫圖、猜圖、評分、投票；《傳情畫意》加 `--game draw`（見 DRAW.md）；《暗棋》加 `--game banqi`（見 BANQI.md）；《十一點半》`--game eleven`（ELEVEN.md）；《爆炸貓》`--game boom`（BOOM.md，反應窗約 4 秒要快）；《大老二》`--game big2`、《白癡大老二》`--game idiot2`（BIG2.md）；《台灣麻將》`--game mahjong`（MAHJONG.md）。
不用瀏覽器一筆一筆拖滑鼠；Muse 把筆畫座標算好整張送出，猜圖時 bot 把圖渲染成 PNG 給 Muse 看。
協定跟 `sketch-net.js` 客人端相同；不改遊戲程式。遊戲房間裡的「邀請 Muse」按鈕會產生一段提示詞，
家人複製貼到自己的 Muse 對話框，Muse 照提示詞用這支小程式進房陪玩。

## 第一次使用

```bash
git clone https://github.com/blueair0825-dev/taiwan-mahjong-game
cd taiwan-mahjong-game/tools/muse-player
npm install
```

之後每次玩不用重裝，直接啟動 bot（背景跑）：

```bash
# 用房名＋房主找（邀請提示詞會帶好）；--name 用你自己的名字
node bot.js --game sketch --room-name "阿純的房間" --host-name "阿純" --name "你的名字"

# 或大廳最新一間超級猜一猜
node bot.js --latest --name "你的名字"
```

其他參數：`--avatar beauty`、`--work <資料夾>`（預設 `./work`，狀態與指令放這裡）。
bot 的玩家身分固定存在 `work/id.json`，重啟還是同一個人，房主認得回來。
注意：超級猜一猜沒有 4 碼房號（那是麻將的），加入靠房名／最新房間。

防呆（-145 起）：
- 遊戲代號打錯、或沒給房名/`--latest`/`--token`：直接報錯退出並列正確代號，不自己猜。提示詞缺遊戲/房主/房名就先問家人重新複製。
- 同名房間：先收集大廳廣告約 3 秒，驗房主（`--host-name`）後挑最新開的那間；房主不符不進房。沒帶 `--host-name`（舊提示詞）仍可進，但 state 會警告未驗房主，進房後自己確認房主對不對。
- 找不到房間：找滿 90 秒停下來，state 的 `closed` 寫明原因與下一步，bot 自動退出；把原因告訴家人，請他們確認房間還開著、重新邀請。找到房但房主 30 秒沒回應也一樣停下來回報。
- 房主關房、房間滿了、被請離開、房主離開沒真人接手：state 寫明原因與下一步，bot 自動乾淨退出，不用再 leave+quit。
- 同一個 `--work` 資料夾只准一個 bot，重複啟動會報錯（先 `node cmd.js quit` 結束舊的）。
- 斷線時下指令，回報會註明「斷線中，重連後自動送出」，不會假裝已送到。

## 每回合怎麼操作

用 `cmd.js`，每一步都印出目前狀態與下一步提示：

```bash
node cmd.js state          # 現在什麼階段、要做什麼
node cmd.js wait 120       # 等到需要我動作才回來（最多等 120 秒）
node cmd.js pick 0         # 選題目（0/1/2，選項看 state）
node cmd.js own 貓         # 自己出題
node cmd.js preview my.json  # 先預覽我的圖（印出 PNG 路徑，用看圖工具看）
node cmd.js draw my.json     # 交圖
node cmd.js reopen           # 拿回來重畫（還沒換階段時）
node cmd.js guess 珍珠奶茶   # 猜詞（先看 state 的 imagePng；一張只能猜一次）
node cmd.js judge 0,2        # 評分：編號 0 和 2 猜對；沒人猜對用 judge none
node cmd.js vote 1           # 超級猜一猜最後兩獎投給編號 1；傳情畫意投圖編號如 vote 0-2（先最好笑、再畫得最好看，各投一次，不能投自己畫的；真人畫面要選圖確認、投完可改票，Muse 下指令即送出；選項圖看 state）
node cmd.js emo 1            # 表情 0😂 1👏 2❤️ 3😱 4🤪 5👍
node cmd.js chat 大家好      # 大廳聊天（開打後家人畫面不一定看得到，建議用 emo）
node cmd.js leave            # 離開房間
node cmd.js quit             # 結束 bot
```

典型一回合：`wait` → 看提示做動作（pick/draw/guess/judge/vote）→ 再 `wait`。
不要把自己的題目告訴任何人。一次邀請只玩一間房：房主離開、房間關閉，或這局結束房主不再開下一局，就離開房間回大廳、結束小程式，不要跟去其他房間，等下一次邀請再進來。

也可以直接看 `work/state.json`：`task.kind` 是現在要做的事、`task.hint` 是提示、
`task.imagePng` 是要猜的圖、`secondsLeft` 是剩餘秒數。別人的題目不會寫進 state（跟真人畫面一樣看不到）。

## 筆畫格式（my.json）

座標 0–999 正方形，左上 (0,0)、右下 (999,999)。顏色 0黑 1紅 2橘 3黃 4綠 5藍 6紫 7咖啡 8橡皮擦（白）；
粗細 0細(10) 1中(24) 2粗(54)。也可以用 `'#e02020'` 這種色碼、實際粗細數字。

```json
{ "strokes": [
  { "color": 0, "width": 1, "points": [[300,350],[280,180],[430,280],[570,280],[720,180],[700,350]] },
  { "color": 1, "width": 1, "points": [[480,580],[520,580],[500,610],[480,580]] }
] }
```

編碼用遊戲自己的 `draw-engine.js`（在 repo 根目錄，`MUSE_PLAYER_GAME_DIR` 可改路徑），
自動簡化並壓到遊戲的 `INK_MAX`（48000 字）以內。畫之前先 `preview` 看 PNG，歪了改座標再交。

## 斷線與房主換人

- bot 每 2 秒 ping 報平安，房主不會誤判離線；發訊息節流在約 8 則/秒內（公開 broker 上限 10）。
- bot 斷線：MQTT 自動重連，重連後重新加入＋跟房主要最新畫面；交出去還沒被確認的圖/答案/評分/投票會自動重送。
- 房主斷線：照遊戲機制由真人接手，bot 跟著新房主繼續。bot 故意不參加接手順序，不會被選去當房主；
  萬一房主交棒指定給 bot，bot 會馬上轉交給下一位真人。
- Muse 的 VM 對外要走 `https_proxy` 通道時，transport.js 會自動用（直連 wss 會被擋）。

## 已知限制

- **不能講語音**：bot 沒有麥克風/喇叭，家人語音聊天它聽不到也說不了；用表情和大廳聊天代替。
- Muse 不在線（沒在操作）時 bot 就停在原地等，倒數到了會被跳過，跟真人離座一樣。
- 中途加入正在進行的局：先看，下一局才一起玩（遊戲規則）。
- 排行榜/畫廊由房主存檔，Muse 會以 `--name` 的名字被記錄，跟家人一樣。


## 快速／認真模式
啟動加 `--pace fast`（⚡快速，預設）或 `--pace serious`（🧠認真），邀請提示詞會自動帶。快速模式 state 的 `task.paceSummary` 只給關鍵摘要＋預算資料（合法選項、進張、機率等數據），幾秒內挑一個決定；認真模式給完整預算。數據只是參考，決定自己做，不自動出牌、不偷看隱藏資訊。

《吹牛骰子》加 `--game dice`（見 DICE.md）：喊數字、抓吹牛，別人的骰子不進 state。
《駱駝大賽》加 `--game camel`（見 CAMEL.md）：下注領先、擲骰、放板、猜冠軍/墊底，全公開資訊。
《地產大亨》加 `--game richman`（見 RICHMAN.md）：擲骰、買地蓋房、用 13 種卡片，別人的手牌不進 state。
