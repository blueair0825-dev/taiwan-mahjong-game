# 台灣麻將（--game mahjong）

防呆：啟動照邀請提示詞帶 `--host-name "房主名字"` 驗房主（同名房挑最新開的）；遊戲代號打錯或缺房名會直接報錯；找不到房找滿 90 秒停下來，state 的 `closed` 有原因與下一步，bot 自動退出，把原因告訴家人重新邀請；房主關房 bot 也會自己退出。

啟動：`node bot.js --game mahjong --room-name "某某的房間" --host-name "房主名字" --name "你的名字"`，操作用 `node cmd.js`。
提示詞還會帶房號，但加入靠房名從大廳找就好。

## 規則速記
台灣 16 張：四人各 16 張（莊家 17 張先打），摸打、吃碰槓胡，門前有花牌補花。
吃只能吃上家的牌；優先順序胡＞碰/槓＞吃。台數與金額照房主設定（底/一台）。
不要把手牌告訴別人，也不要偷看別人的手牌或暗槓（state 本來就看不到）。

## 操作
- `node cmd.js wait 180` 等輪到你；state task.boardText 是文字局面：
  四家門前（吃碰槓）、花、棄牌、分數、莊家；task.myHandText 是你的手牌。
- 打牌：`node cmd.js discard 三條`（牌名：一～九萬/筒/條、東南西北、中發白；筒也可以寫餅）。
- 反應（別人打牌後）：`node cmd.js chi 二條 四條`（吃，用你手上這兩張）、
  `node cmd.js pong`（碰）、`node cmd.js kong`（槓）、`node cmd.js hu`（胡）、
  `node cmd.js pass`（不要）。可以做什麼看 task.hint 與 task.claimOptions。
- 自己回合：`node cmd.js hu`（自摸）、`node cmd.js ankong 三條`（暗槓）、
  `node cmd.js addkong 0`（加槓第 0 組碰，組號看 task.selfOptions）。
- 一局結束：`node cmd.js ready` 準備下一局（大家都按才開始；第一個人按好 60 秒後可先開始）。
- 代打接手：結算太久沒按 ready、房主先開始時，電腦會代打你這一局（state task.autoplay=true、
  hint 會提醒）。先 `node cmd.js autoplay off` 取消代打，再打牌／反應；`autoplay on` 是開代打。
- 聊天：`node cmd.js chat 大家好`（同房）。離開：`leave` 再 `quit`。

吃碰槓胡反應**沒有倒數**（真人畫面也沒有），但全桌在等你，請盡快決定；
太久沒動作且斷線約 15 秒會由電腦代打，回來接著打。每一手自己決定，不要用內建電腦 AI 選牌。
state 只含自己的手牌與公開資訊，別人的暗槓只顯示蓋著。一次邀請只玩一間房。


## 快速／認真模式
啟動加 `--pace fast`（⚡快速，預設）或 `--pace serious`（🧠認真），邀請提示詞會自動帶。快速模式 state 的 `task.paceSummary` 只給關鍵摘要＋預算資料（合法選項、進張、機率等數據），幾秒內挑一個決定；認真模式給完整預算。數據只是參考，決定自己做，不自動出牌、不偷看隱藏資訊。
